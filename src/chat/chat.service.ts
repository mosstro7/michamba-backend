import {
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import {
  DesenlaceTrabajo,
  EstadoPedido,
  EstadoPropuesta,
  Prisma,
  Rol,
} from '@prisma/client';
import { direccionDe } from '../calificaciones/calificaciones.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeService } from '../realtime/realtime.service';
import { CreateChatDto } from './dto/create-chat.dto';
import {
  aplanarEspecialista,
  ESPECIALISTA_PUBLICO_SELECT,
  USUARIO_PUBLICO_SELECT,
} from '../users/usuario-publico';

/**
 * Cuándo un chat está cerrado (no se pueden mandar mensajes), según la última
 * propuesta del especialista en el pedido y el estado del pedido:
 * - la propuesta fue RECHAZADA (como antes de la Tanda P);
 * - Tanda P: la propuesta nunca se aceptó (desenlace null) y el pedido ya
 *   terminó (CANCELADO o FINALIZADO). Cubre la CANCELADA sin desenlace (pedido
 *   cancelado o dado de baja estando ABIERTO) y la RETIRADA de un pedido que
 *   después se cerró.
 * Un trabajo aceptado que terminó (desenlace no null) sigue abierto, para
 * coordinar la reseña. Sin propuesta, abierto (como antes).
 */
export function chatCerrado(
  propuesta: { estado: EstadoPropuesta; desenlace: DesenlaceTrabajo | null } | null,
  estadoPedido: EstadoPedido | undefined,
): boolean {
  if (!propuesta) return false;
  if (propuesta.estado === EstadoPropuesta.RECHAZADA) return true;
  return (
    propuesta.desenlace === null &&
    (estadoPedido === EstadoPedido.CANCELADO ||
      estadoPedido === EstadoPedido.FINALIZADO)
  );
}

const PEDIDO_DE_CHAT_SELECT = {
  id: true,
  titulo: true,
  estado: true,
  canceladoPor: true, // Tanda S2 (S2-02), aditivo
  cliente: { select: USUARIO_PUBLICO_SELECT },
} satisfies Prisma.PedidoSelect;

// Mensaje con el remitente público (incluye fotoUrl). Lo usan GET /chats/:id,
// GET /chats/:id/messages y el evento new_message del socket.
const MENSAJE_SELECT = {
  id: true,
  contenido: true,
  leido: true,
  createdAt: true,
  remitenteId: true,
  remitente: { select: USUARIO_PUBLICO_SELECT },
} satisfies Prisma.MensajeSelect;

/**
 * Tanda M: evento a la sala user:<id> para actualizar la tarjeta de un chat
 * sin recargar. Se emite al guardarse un mensaje (a los dos participantes,
 * cada uno con su propio conteo) y cuando un usuario marca leído un chat
 * (solo a él, con mensajesNoLeidos 0, para limpiar sus otras pestañas).
 */
export const CHAT_ACTUALIZADO_EVENT = 'chat:actualizado';

const ULTIMO_MENSAJE_SELECT = {
  contenido: true,
  createdAt: true,
  remitenteId: true,
} satisfies Prisma.MensajeSelect;

export interface ChatActualizadoPayload {
  chatId: string;
  pedidoId: string;
  ultimoMensaje: { contenido: string; createdAt: Date; remitenteId: string } | null;
  mensajesNoLeidos: number;
  /** Notificaciones MENSAJE_NUEVO que este evento marcó leídas (0 al recibir un mensaje). */
  notificacionesLeidas: number;
}

@Injectable()
export class ChatService {
  private readonly logger = new Logger(ChatService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly realtime: RealtimeService,
  ) {}

  async createChat(dto: CreateChatDto, clienteId: string) {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id: dto.pedidoId },
      select: { clienteId: true, titulo: true },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (pedido.clienteId !== clienteId) {
      throw new ForbiddenException('Solo el dueño del pedido puede iniciar un chat');
    }

    const propuesta = await this.prisma.propuesta.findFirst({
      where: { pedidoId: dto.pedidoId, especialistaId: dto.especialistaId },
    });
    if (!propuesta) {
      throw new NotFoundException('El especialista no tiene una propuesta para este pedido');
    }

    const existing = await this.prisma.chat.findUnique({
      where: {
        pedidoId_especialistaId: {
          pedidoId: dto.pedidoId,
          especialistaId: dto.especialistaId,
        },
      },
    });
    if (existing) return existing;

    const chat = await this.prisma.chat.create({
      data: {
        pedidoId: dto.pedidoId,
        clienteId,
        especialistaId: dto.especialistaId,
      },
    });

    // Solo al crear: si el chat ya existía se devolvió arriba sin notificar.
    await this.notifications.notify(
      dto.especialistaId,
      {
        tipo: 'CHAT_NUEVO',
        contenido: `El cliente abrió un chat con vos por el pedido "${pedido.titulo}".`,
        pedidoId: dto.pedidoId,
        chatId: chat.id,
      },
      clienteId,
    );

    return chat;
  }

  private async findChatWithParticipants(chatId: string) {
    const chat = await this.prisma.chat.findUnique({
      where: { id: chatId },
      select: { id: true, pedidoId: true, clienteId: true, especialistaId: true },
    });
    if (!chat) throw new NotFoundException('Chat no encontrado');
    return chat;
  }

  private assertAccess(
    chat: { clienteId: string; especialistaId: string },
    userId: string,
  ) {
    if (chat.clienteId !== userId && chat.especialistaId !== userId) {
      throw new ForbiddenException('No tenés acceso a este chat');
    }
  }

  async isParticipant(chatId: string, userId: string): Promise<boolean> {
    try {
      const chat = await this.findChatWithParticipants(chatId);
      this.assertAccess(chat, userId);
      return true;
    } catch {
      return false;
    }
  }

  async getChat(chatId: string, userId: string) {
    const chat = await this.findChatWithParticipants(chatId);
    this.assertAccess(chat, userId);
    await this.marcarLeidoSinFallar(chatId, userId);

    const [chatData, propuesta, resena] = await Promise.all([
      this.prisma.chat.findUnique({
        where: { id: chatId },
        select: {
          id: true,
          especialistaId: true,
          createdAt: true,
          pedido: { select: PEDIDO_DE_CHAT_SELECT },
          especialista: { select: ESPECIALISTA_PUBLICO_SELECT },
          mensajes: {
            orderBy: { createdAt: 'asc' },
            select: MENSAJE_SELECT,
          },
        },
      }),
      // Puede haber más de una propuesta del especialista en el pedido (una
      // nueva después de retirarse): la del chat es la más reciente.
      this.prisma.propuesta.findFirst({
        where: { pedidoId: chat.pedidoId, especialistaId: chat.especialistaId },
        select: {
          id: true,
          estado: true,
          precioOferta: true,
          descripcion: true,
          desenlace: true,
          desenlaceEn: true,
        },
        orderBy: { createdAt: 'desc' },
      }),
      this.resenaDelChat(chat, userId),
    ]);
    if (!chatData) throw new NotFoundException('Chat no encontrado');

    return {
      ...chatData,
      especialista: aplanarEspecialista(chatData.especialista),
      propuesta,
      resena,
      // Tanda P: la misma regla que frena send_message, para que el front no
      // la repita.
      cerrado: chatCerrado(propuesta, chatData.pedido?.estado),
    };
  }

  /**
   * Acceso a reseñar desde el chat, según quién pide. Mira las propuestas del
   * especialista en el pedido que ya terminaron (con desenlace) y solo las
   * reseñas en la dirección de quien pide: al cliente nunca le dice si el
   * especialista lo calificó. null si no hay ningún trabajo terminado.
   * - disponible: hay una sin reseñar; propuestaId es la última de esas.
   * - si todas están reseñadas: disponible false, yaCalifique true y
   *   propuestaId/desenlace de la última.
   */
  private async resenaDelChat(
    chat: { pedidoId: string; clienteId: string; especialistaId: string },
    userId: string,
  ) {
    const direccion = direccionDe(
      userId === chat.clienteId ? Rol.CLIENTE : Rol.ESPECIALISTA,
    );
    const terminadas = await this.prisma.propuesta.findMany({
      where: {
        pedidoId: chat.pedidoId,
        especialistaId: chat.especialistaId,
        desenlace: { not: null },
      },
      select: {
        id: true,
        desenlace: true,
        calificaciones: { where: { direccion }, select: { id: true } },
      },
      orderBy: { desenlaceEn: 'desc' },
    });
    if (terminadas.length === 0) return null;

    const sinCalificar = terminadas.find((p) => p.calificaciones.length === 0);
    const elegida = sinCalificar ?? terminadas[0];
    return {
      disponible: Boolean(sinCalificar),
      propuestaId: elegida.id,
      desenlace: elegida.desenlace,
      yaCalifique: !sinCalificar,
    };
  }

  async getMessages(chatId: string, userId: string) {
    const chat = await this.findChatWithParticipants(chatId);
    this.assertAccess(chat, userId);
    await this.marcarLeidoSinFallar(chatId, userId);

    return this.prisma.mensaje.findMany({
      where: { chatId },
      orderBy: { createdAt: 'asc' },
      select: MENSAJE_SELECT,
    });
  }

  async isChatClosed(chatId: string): Promise<boolean> {
    const chat = await this.prisma.chat.findUnique({
      where: { id: chatId },
      select: {
        pedidoId: true,
        especialistaId: true,
        pedido: { select: { estado: true } },
      },
    });
    if (!chat) return true;
    const propuesta = await this.prisma.propuesta.findFirst({
      where: { pedidoId: chat.pedidoId, especialistaId: chat.especialistaId },
      select: { estado: true, desenlace: true },
      orderBy: { createdAt: 'desc' },
    });
    return chatCerrado(propuesta, chat.pedido.estado);
  }

  /**
   * Guarda un mensaje y avisa (Tanda M). Mensaje.leido es "lo leyó el
   * destinatario": si el destinatario tiene el chat abierto (está en la sala),
   * el mensaje se guarda ya leído y no se notifica. Los avisos nunca rompen el
   * envío: si fallan, se loguea y el mensaje se devuelve igual.
   */
  async saveMessage(chatId: string, senderId: string, content: string) {
    const chat = await this.prisma.chat.findUnique({
      where: { id: chatId },
      select: {
        id: true,
        pedidoId: true,
        clienteId: true,
        especialistaId: true,
        pedido: { select: { titulo: true } },
      },
    });
    if (!chat) throw new NotFoundException('Chat no encontrado');
    const destinatarioId =
      chat.clienteId === senderId ? chat.especialistaId : chat.clienteId;

    let enSala = false;
    try {
      enSala = await this.realtime.usuarioEnSala(destinatarioId, chatId);
    } catch (e) {
      this.logger.error(`No se pudo ver la sala ${chatId}: ${(e as Error).message}`);
    }

    const mensaje = await this.prisma.mensaje.create({
      data: { chatId, remitenteId: senderId, contenido: content, leido: enSala },
      select: { chatId: true, ...MENSAJE_SELECT },
    });

    try {
      await this.avisarMensaje(chat, mensaje, destinatarioId, enSala);
    } catch (e) {
      this.logger.error(
        `No se pudo avisar el mensaje ${mensaje.id}: ${(e as Error).message}`,
        (e as Error).stack,
      );
    }
    return mensaje;
  }

  private async avisarMensaje(
    chat: { id: string; pedidoId: string; pedido: { titulo: string } },
    mensaje: {
      contenido: string;
      createdAt: Date;
      remitenteId: string;
      remitente: { nombre: string; apellido: string | null };
    },
    destinatarioId: string,
    enSala: boolean,
  ) {
    const ultimoMensaje = {
      contenido: mensaje.contenido,
      createdAt: mensaje.createdAt,
      remitenteId: mensaje.remitenteId,
    };
    for (const usuarioId of [destinatarioId, mensaje.remitenteId]) {
      const payload: ChatActualizadoPayload = {
        chatId: chat.id,
        pedidoId: chat.pedidoId,
        ultimoMensaje,
        mensajesNoLeidos: await this.countUnread(chat.id, usuarioId),
        notificacionesLeidas: 0,
      };
      this.realtime.emitToUser(usuarioId, CHAT_ACTUALIZADO_EVENT, payload);
    }

    if (enSala) return;
    // Una sola MENSAJE_NUEVO no leída por chat y destinatario: si ya hay una,
    // no se crea otra ni se reemite (así la campana no cuenta de más).
    const pendiente = await this.prisma.notificacion.findFirst({
      where: {
        usuarioId: destinatarioId,
        chatId: chat.id,
        tipo: 'MENSAJE_NUEVO',
        leido: false,
      },
      select: { id: true },
    });
    if (pendiente) return;

    const nombre = [mensaje.remitente.nombre, mensaje.remitente.apellido]
      .filter(Boolean)
      .join(' ');
    await this.notifications.notify(
      destinatarioId,
      {
        tipo: 'MENSAJE_NUEVO',
        contenido: `Nuevo mensaje de ${nombre} en «${chat.pedido.titulo}».`,
        pedidoId: chat.pedidoId,
        chatId: chat.id,
      },
      mensaje.remitenteId,
    );
  }

  /**
   * Tanda M: el usuario leyó el chat. Marca leídos los mensajes que le
   * mandaron y sus MENSAJE_NUEVO de ese chat. Si cambió algo, emite
   * chat:actualizado con mensajesNoLeidos 0 a todos sus sockets.
   * El llamador ya validó que es participante.
   */
  async marcarLeido(chatId: string, userId: string) {
    const [mensajes, notificaciones] = await this.prisma.$transaction([
      this.prisma.mensaje.updateMany({
        where: { chatId, leido: false, remitenteId: { not: userId } },
        data: { leido: true },
      }),
      this.prisma.notificacion.updateMany({
        where: { usuarioId: userId, chatId, tipo: 'MENSAJE_NUEVO', leido: false },
        data: { leido: true },
      }),
    ]);
    if (mensajes.count === 0 && notificaciones.count === 0) return;

    const chat = await this.prisma.chat.findUnique({
      where: { id: chatId },
      select: {
        pedidoId: true,
        mensajes: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: ULTIMO_MENSAJE_SELECT,
        },
      },
    });
    if (!chat) return;
    const payload: ChatActualizadoPayload = {
      chatId,
      pedidoId: chat.pedidoId,
      ultimoMensaje: chat.mensajes[0] ?? null,
      mensajesNoLeidos: 0,
      notificacionesLeidas: notificaciones.count,
    };
    this.realtime.emitToUser(userId, CHAT_ACTUALIZADO_EVENT, payload);
  }

  /** Para lecturas (GET y join_chat): si marcar falla, la lectura sigue. */
  async marcarLeidoSinFallar(chatId: string, userId: string) {
    try {
      await this.marcarLeido(chatId, userId);
    } catch (e) {
      this.logger.error(
        `No se pudo marcar leído el chat ${chatId}: ${(e as Error).message}`,
      );
    }
  }

  private async countUnread(chatId: string, userId: string) {
    return (await this.countUnreadByChat([chatId], userId)).get(chatId) ?? 0;
  }

  async getChatsByOrder(orderId: string, userId: string) {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id: orderId },
      select: {
        clienteId: true,
        propuestas: { select: { especialistaId: true } },
      },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');

    const isCliente = pedido.clienteId === userId;
    const isEspecialista = pedido.propuestas.some((p) => p.especialistaId === userId);
    if (!isCliente && !isEspecialista) {
      throw new ForbiddenException('No sos participante de este pedido');
    }

    const chats = await this.prisma.chat.findMany({
      where: {
        pedidoId: orderId,
        ...(isEspecialista && !isCliente ? { especialistaId: userId } : {}),
      },
      select: {
        id: true,
        pedidoId: true,
        especialistaId: true,
        clienteId: true,
        createdAt: true,
        especialista: { select: ESPECIALISTA_PUBLICO_SELECT },
        mensajes: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { contenido: true, createdAt: true, remitenteId: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const unreadByChat = await this.countUnreadByChat(chats.map((c) => c.id), userId);

    return chats.map((chat) => ({
      id: chat.id,
      pedidoId: chat.pedidoId,
      especialistaId: chat.especialistaId,
      especialista: aplanarEspecialista(chat.especialista),
      ultimoMensaje: chat.mensajes[0] ?? null,
      mensajesNoLeidos: unreadByChat.get(chat.id) ?? 0,
      createdAt: chat.createdAt,
    }));
  }

  // Mensajes no leídos por chat, sin contar los que mandó el propio usuario.
  private async countUnreadByChat(chatIds: string[], userId: string) {
    const unreadCounts = await this.prisma.mensaje.groupBy({
      by: ['chatId'],
      where: {
        chatId: { in: chatIds },
        leido: false,
        remitenteId: { not: userId },
      },
      _count: { _all: true },
    });
    return new Map(unreadCounts.map((u) => [u.chatId, u._count._all]));
  }

  // `mensajes` (último mensaje en un array) se mantiene por compatibilidad;
  // `ultimoMensaje` y `mensajesNoLeidos` tienen la misma forma que en
  // GET /chats/order/:orderId. Tanda S2 (S2-02): `propuesta` { id, estado,
  // desenlace } y `pedido.canceladoPor`. No marca nada como leído.
  async getUserChats(userId: string) {
    const chats = await this.prisma.chat.findMany({
      where: {
        OR: [{ clienteId: userId }, { especialistaId: userId }],
      },
      select: {
        id: true,
        especialistaId: true,
        createdAt: true,
        pedido: { select: PEDIDO_DE_CHAT_SELECT },
        especialista: { select: ESPECIALISTA_PUBLICO_SELECT },
        mensajes: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { contenido: true, createdAt: true, remitenteId: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const [unreadByChat, propuestaPorChat] = await Promise.all([
      this.countUnreadByChat(chats.map((c) => c.id), userId),
      this.propuestasDeChats(chats),
    ]);

    return chats.map((chat) => ({
      ...chat,
      especialista: aplanarEspecialista(chat.especialista),
      ultimoMensaje: chat.mensajes[0] ?? null,
      mensajesNoLeidos: unreadByChat.get(chat.id) ?? 0,
      propuesta: propuestaPorChat.get(chat.id) ?? null,
    }));
  }

  /**
   * Tanda S2 (S2-02): la propuesta del especialista de cada chat (la más
   * nueva, como en getChat), en una sola consulta: trae las propuestas de
   * esos pedidos y especialistas y elige en memoria la de cada par.
   */
  private async propuestasDeChats(
    chats: { id: string; especialistaId: string; pedido: { id: string } }[],
  ) {
    const resultado = new Map<
      string,
      { id: string; estado: EstadoPropuesta; desenlace: DesenlaceTrabajo | null }
    >();
    if (chats.length === 0) return resultado;
    const propuestas = await this.prisma.propuesta.findMany({
      where: {
        pedidoId: { in: [...new Set(chats.map((c) => c.pedido.id))] },
        especialistaId: { in: [...new Set(chats.map((c) => c.especialistaId))] },
      },
      select: {
        id: true,
        estado: true,
        desenlace: true,
        pedidoId: true,
        especialistaId: true,
      },
      orderBy: { createdAt: 'desc' },
    });
    for (const chat of chats) {
      const p = propuestas.find(
        (x) =>
          x.pedidoId === chat.pedido.id && x.especialistaId === chat.especialistaId,
      );
      if (p) {
        resultado.set(chat.id, { id: p.id, estado: p.estado, desenlace: p.desenlace });
      }
    }
    return resultado;
  }
}
