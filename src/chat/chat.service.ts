import {
  ForbiddenException,
  Injectable,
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

@Injectable()
export class ChatService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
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

  async saveMessage(chatId: string, senderId: string, content: string) {
    return this.prisma.mensaje.create({
      data: { chatId, remitenteId: senderId, contenido: content },
      select: { chatId: true, ...MENSAJE_SELECT },
    });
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
  // GET /chats/order/:orderId.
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

    const unreadByChat = await this.countUnreadByChat(chats.map((c) => c.id), userId);

    return chats.map((chat) => ({
      ...chat,
      especialista: aplanarEspecialista(chat.especialista),
      ultimoMensaje: chat.mensajes[0] ?? null,
      mensajesNoLeidos: unreadByChat.get(chat.id) ?? 0,
    }));
  }
}
