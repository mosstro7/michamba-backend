import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { EstadoPropuesta } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ChatService {
  constructor(private readonly prisma: PrismaService) {}

  async createChat(orderId: string) {
    return this.prisma.chat.create({
      data: { pedidoId: orderId },
    });
  }

  private async findChatWithParticipants(chatId: string) {
    const chat = await this.prisma.chat.findUnique({
      where: { id: chatId },
      include: {
        pedido: {
          include: {
            propuestas: {
              where: { estado: EstadoPropuesta.ACEPTADA },
              select: { especialistaId: true },
            },
          },
        },
      },
    });
    if (!chat) throw new NotFoundException('Chat no encontrado');
    return chat;
  }

  private assertAccess(
    chat: Awaited<ReturnType<typeof this.findChatWithParticipants>>,
    userId: string,
  ) {
    const isCliente = chat.pedido.clienteId === userId;
    const isEspecialista = chat.pedido.propuestas.some(
      (p) => p.especialistaId === userId,
    );
    if (!isCliente && !isEspecialista) {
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

    return this.prisma.chat.findUnique({
      where: { id: chatId },
      select: {
        id: true,
        createdAt: true,
        pedido: {
          select: {
            id: true,
            titulo: true,
            estado: true,
            cliente: { select: { id: true, nombre: true, apellido: true } },
          },
        },
        mensajes: {
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            contenido: true,
            leido: true,
            createdAt: true,
            remitente: { select: { id: true, nombre: true, apellido: true } },
          },
        },
      },
    });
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
        remitente: { select: { id: true, nombre: true, apellido: true } },
      },
    });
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
        remitente: { select: { id: true, nombre: true, apellido: true } },
      },
    });
  }

  async getChatByOrderId(orderId: string, userId: string) {
    const chat = await this.prisma.chat.findUnique({
      where: { pedidoId: orderId },
      include: {
        pedido: {
          include: {
            propuestas: {
              where: { estado: EstadoPropuesta.ACEPTADA },
              select: { especialistaId: true },
            },
          },
        },
      },
    });
    if (!chat) throw new NotFoundException('Chat no encontrado');
    this.assertAccess(chat, userId);
    return { id: chat.id, pedidoId: chat.pedidoId };
  }

  async getUserChats(userId: string) {
    return this.prisma.chat.findMany({
      where: {
        pedido: {
          OR: [
            { clienteId: userId },
            {
              propuestas: {
                some: {
                  especialistaId: userId,
                  estado: EstadoPropuesta.ACEPTADA,
                },
              },
            },
          ],
        },
      },
      select: {
        id: true,
        createdAt: true,
        pedido: {
          select: {
            id: true,
            titulo: true,
            estado: true,
            cliente: { select: { id: true, nombre: true, apellido: true } },
          },
        },
        mensajes: {
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { contenido: true, createdAt: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }
}
