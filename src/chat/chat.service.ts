import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EstadoPropuesta } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateChatDto } from './dto/create-chat.dto';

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

    const [chatData, propuesta] = await Promise.all([
      this.prisma.chat.findUnique({
        where: { id: chatId },
        select: {
          id: true,
          especialistaId: true,
          createdAt: true,
          pedido: {
            select: {
              id: true,
              titulo: true,
              estado: true,
              cliente: { select: { id: true, nombre: true, apellido: true } },
            },
          },
          especialista: { select: { id: true, nombre: true, apellido: true } },
          mensajes: {
            orderBy: { createdAt: 'asc' },
            select: {
              id: true,
              contenido: true,
              leido: true,
              createdAt: true,
              remitenteId: true,
              remitente: { select: { id: true, nombre: true, apellido: true } },
            },
          },
        },
      }),
      this.prisma.propuesta.findFirst({
        where: { pedidoId: chat.pedidoId, especialistaId: chat.especialistaId },
        select: { id: true, estado: true, precioOferta: true, descripcion: true },
      }),
    ]);

    return { ...chatData, propuesta };
  }

  async getMessages(chatId: string, userId: string) {
    const chat = await this.findChatWithParticipants(chatId);
    this.assertAccess(chat, userId);

    return this.prisma.mensaje.findMany({
      where: { chatId },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        contenido: true,
        leido: true,
        createdAt: true,
        remitenteId: true,
        remitente: { select: { id: true, nombre: true, apellido: true } },
      },
    });
  }

  async isChatClosed(chatId: string): Promise<boolean> {
    const chat = await this.prisma.chat.findUnique({
      where: { id: chatId },
      select: { pedidoId: true, especialistaId: true },
    });
    if (!chat) return true;
    const propuesta = await this.prisma.propuesta.findFirst({
      where: { pedidoId: chat.pedidoId, especialistaId: chat.especialistaId },
      select: { estado: true },
    });
    return propuesta?.estado === EstadoPropuesta.RECHAZADA;
  }

  async saveMessage(chatId: string, senderId: string, content: string) {
    return this.prisma.mensaje.create({
      data: { chatId, remitenteId: senderId, contenido: content },
      select: {
        id: true,
        chatId: true,
        contenido: true,
        leido: true,
        createdAt: true,
        remitenteId: true,
        remitente: { select: { id: true, nombre: true, apellido: true } },
      },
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
        especialista: {
          select: {
            id: true,
            nombre: true,
            apellido: true,
          },
        },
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
      especialista: chat.especialista,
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
        pedido: {
          select: {
            id: true,
            titulo: true,
            estado: true,
            cliente: { select: { id: true, nombre: true, apellido: true } },
          },
        },
        especialista: { select: { id: true, nombre: true, apellido: true } },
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
      ultimoMensaje: chat.mensajes[0] ?? null,
      mensajesNoLeidos: unreadByChat.get(chat.id) ?? 0,
    }));
  }
}
