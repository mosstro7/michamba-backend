import { ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateReportDto } from './dto/create-report.dto';

@Injectable()
export class ReportsService {
  constructor(private readonly prisma: PrismaService) {}

  async create(dto: CreateReportDto, userId: string) {
    const chat = await this.prisma.chat.findUnique({
      where: { id: dto.chatId },
      select: {
        id: true,
        clienteId: true,
        especialistaId: true,
        pedido: { select: { titulo: true } },
      },
    });
    if (!chat) throw new NotFoundException('Chat no encontrado');
    if (chat.clienteId !== userId && chat.especialistaId !== userId) {
      throw new ForbiddenException('No sos participante de este chat');
    }

    const reporte = await this.prisma.reporte.create({
      data: { chatId: dto.chatId, usuarioId: userId, motivo: dto.motivo },
    });

    const admins = await this.prisma.usuario.findMany({
      where: { rol: Rol.ADMIN },
      select: { id: true },
    });
    if (admins.length > 0) {
      await this.prisma.notificacion.createMany({
        data: admins.map((admin) => ({
          usuarioId: admin.id,
          tipo: 'CHAT_REPORTADO',
          contenido: `Nueva conversación reportada en el pedido: ${chat.pedido.titulo}`,
          leido: false,
        })),
      });
    }

    return reporte;
  }

  findAll() {
    return this.prisma.reporte.findMany({
      select: {
        id: true,
        motivo: true,
        revisado: true,
        creadoEn: true,
        usuario: { select: { id: true, nombre: true, apellido: true, email: true } },
        chat: {
          select: {
            id: true,
            pedido: { select: { id: true, titulo: true } },
            cliente: { select: { id: true, nombre: true, apellido: true } },
            especialista: { select: { id: true, nombre: true, apellido: true } },
          },
        },
      },
      orderBy: { creadoEn: 'desc' },
    });
  }
}
