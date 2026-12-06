import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateReportDto } from './dto/create-report.dto';
import { registroAuditoria } from '../auditoria/auditoria';

@Injectable()
export class ReportsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(dto: CreateReportDto, userId: string) {
    const chat = await this.prisma.chat.findUnique({
      where: { id: dto.chatId },
      select: {
        id: true,
        clienteId: true,
        especialistaId: true,
        pedido: { select: { id: true, titulo: true } },
        cliente: { select: { nombre: true, apellido: true, email: true } },
        especialista: { select: { nombre: true, apellido: true, email: true } },
      },
    });
    if (!chat) throw new NotFoundException('Chat no encontrado');
    if (chat.clienteId !== userId && chat.especialistaId !== userId) {
      throw new ForbiddenException('No sos participante de este chat');
    }

    const isCliente = userId === chat.clienteId;
    const reporte = await this.prisma.$transaction(async (tx) => {
      const creado = await tx.reporte.create({
        data: { chatId: dto.chatId, usuarioId: userId, motivo: dto.motivo },
      });
      // Sin el motivo (decisión 5a): queda en el reporte.
      await registroAuditoria(tx, {
        actor: { id: userId, rol: isCliente ? Rol.CLIENTE : Rol.ESPECIALISTA },
        accion: 'REPORTE_CREADO',
        entidad: 'REPORTE',
        entidadId: creado.id,
        pedidoId: chat.pedido.id,
        metadata: {
          chatId: chat.id,
          reportadoId: isCliente ? chat.especialistaId : chat.clienteId,
        },
      });
      return creado;
    });

    const reportante = isCliente ? chat.cliente : chat.especialista;
    const reportanteRol = isCliente ? 'CLIENTE' : 'ESPECIALISTA';
    const reportado = isCliente ? chat.especialista : chat.cliente;
    const reportadoRol = isCliente ? 'ESPECIALISTA' : 'CLIENTE';

    const contenido = [
      `[REPORTE] Conversación reportada en el pedido "${chat.pedido.titulo}"`,
      `Pedido ID: ${chat.pedido.id} | Chat ID: ${chat.id} | Reporte ID: ${reporte.id}`,
      `Reportado por: ${reportante.nombre} ${reportante.apellido} (${reportante.email}) [${reportanteRol}]`,
      `Usuario reportado: ${reportado.nombre} ${reportado.apellido} (${reportado.email}) [${reportadoRol}]`,
      `Motivo: "${dto.motivo}"`,
      `Fecha: ${reporte.creadoEn.toISOString()}`,
    ].join('\n');

    const admins = await this.prisma.usuario.findMany({
      where: { rol: Rol.ADMIN },
      select: { id: true },
    });
    await this.notifications.notify(
      admins.map((admin) => admin.id),
      { tipo: 'CHAT_REPORTADO', contenido, pedidoId: chat.pedido.id, chatId: chat.id },
      userId,
    );

    return reporte;
  }

  async toggleRevisado(id: string, adminId: string) {
    const reporte = await this.prisma.reporte.findUnique({
      where: { id },
      select: { revisado: true, chat: { select: { pedidoId: true } } },
    });
    if (!reporte) throw new NotFoundException('Reporte no encontrado');

    // Condicional sobre el valor leído: dos clics simultáneos no se anulan entre
    // sí en silencio; el segundo recibe 409 y el front recarga.
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.reporte.updateMany({
        where: { id, revisado: reporte.revisado },
        data: { revisado: !reporte.revisado },
      });
      if (count === 0) {
        throw new ConflictException('El reporte cambió mientras lo revisabas');
      }
      // Es un toggle: también queda registrada la vuelta atrás.
      await registroAuditoria(tx, {
        actor: { id: adminId, rol: Rol.ADMIN },
        accion: 'REPORTE_REVISADO',
        entidad: 'REPORTE',
        entidadId: id,
        pedidoId: reporte.chat.pedidoId,
        metadata: { de: reporte.revisado, a: !reporte.revisado },
      });
    });

    return this.prisma.reporte.findUnique({
      where: { id },
      select: { id: true, motivo: true, revisado: true, creadoEn: true },
    });
  }

  async findAll() {
    const reportes = await this.prisma.reporte.findMany({
      select: {
        id: true,
        motivo: true,
        revisado: true,
        creadoEn: true,
        usuario: { select: { id: true, nombre: true, apellido: true, email: true, rol: true } },
        chat: {
          select: {
            id: true,
            pedido: { select: { id: true, titulo: true } },
            cliente: { select: { id: true, nombre: true, apellido: true, email: true, rol: true } },
            especialista: { select: { id: true, nombre: true, apellido: true, email: true, rol: true } },
          },
        },
      },
      orderBy: { creadoEn: 'desc' },
    });

    return reportes.map((r) => {
      const reportanteEsCliente = r.usuario.id === r.chat.cliente.id;
      const reportado = reportanteEsCliente ? r.chat.especialista : r.chat.cliente;
      return {
        id: r.id,
        motivo: r.motivo,
        revisado: r.revisado,
        creadoEn: r.creadoEn,
        reportante: r.usuario,
        reportado,
        chat: { id: r.chat.id },
        pedido: r.chat.pedido,
      };
    });
  }
}
