import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { EstadoPedido, EstadoPropuesta, Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { FilterOrdersDto } from './dto/filter-orders.dto';
import { FinalizeOrderDto } from './dto/finalize-order.dto';
import {
  aplanarEspecialista,
  ESPECIALISTA_PUBLICO_SELECT,
  USUARIO_PUBLICO_SELECT,
} from '../users/usuario-publico';

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async create(dto: CreateOrderDto, clienteId: string) {
    const categoria = await this.prisma.categoria.findUnique({
      where: { id: dto.categoriaId },
    });
    if (!categoria) throw new BadRequestException('Categoría no encontrada');

    return this.prisma.pedido.create({
      data: {
        clienteId,
        categoriaId: dto.categoriaId,
        titulo: dto.titulo,
        descripcion: dto.descripcion,
        barrio: dto.barrio,
        costoAproximado: dto.costoAproximado,
      },
      include: {
        categoria: { select: { id: true, nombre: true } },
      },
    });
  }

  findAll(filters: FilterOrdersDto) {
    return this.prisma.pedido.findMany({
      where: {
        estado: EstadoPedido.ABIERTO,
        ...(filters.categoriaId && { categoriaId: filters.categoriaId }),
        ...(filters.barrio && {
          barrio: { contains: filters.barrio, mode: 'insensitive' },
        }),
      },
      include: {
        categoria: { select: { id: true, nombre: true } },
        cliente: { select: { id: true, nombre: true } },
        _count: { select: { propuestas: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  findByCliente(clienteId: string) {
    return this.prisma.pedido.findMany({
      where: { clienteId },
      include: {
        categoria: { select: { id: true, nombre: true } },
        _count: { select: { propuestas: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async findOne(id: string) {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id },
      include: {
        categoria: { select: { id: true, nombre: true } },
        cliente: { select: USUARIO_PUBLICO_SELECT },
        propuestas: {
          select: {
            id: true,
            especialistaId: true,
            descripcion: true,
            precioOferta: true,
            estado: true,
            version: true,
            createdAt: true,
            especialista: { select: ESPECIALISTA_PUBLICO_SELECT },
            versionHistory: {
              orderBy: { version: 'desc' as const },
              select: { version: true, precio: true, mensaje: true, creadoEn: true },
            },
          },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    return {
      ...pedido,
      propuestas: pedido.propuestas.map((p) => ({
        ...p,
        especialista: aplanarEspecialista(p.especialista),
      })),
    };
  }

  async finalizar(id: string, clienteId: string, dto: FinalizeOrderDto) {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id },
      select: { id: true, titulo: true, clienteId: true, estado: true },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (pedido.clienteId !== clienteId) {
      throw new ForbiddenException('No sos el dueño de este pedido');
    }
    if (pedido.estado !== EstadoPedido.EN_PROGRESO) {
      throw new BadRequestException('Solo se puede finalizar un pedido en progreso');
    }

    const propuestaAceptada = await this.prisma.propuesta.findFirst({
      where: { pedidoId: id, estado: EstadoPropuesta.ACEPTADA },
      select: { especialistaId: true },
    });
    if (!propuestaAceptada) {
      throw new BadRequestException('No hay propuesta aceptada para este pedido');
    }

    const [, calificacion] = await this.prisma.$transaction([
      this.prisma.pedido.update({
        where: { id },
        data: { estado: EstadoPedido.FINALIZADO },
      }),
      this.prisma.calificacion.create({
        data: {
          pedidoId: id,
          clienteId,
          especialistaId: propuestaAceptada.especialistaId,
          puntuacion: dto.puntuacion,
          comentario: dto.comentario,
        },
      }),
    ]);

    await this.notifications.notify(
      propuestaAceptada.especialistaId,
      {
        tipo: 'PEDIDO_FINALIZADO',
        contenido: `El cliente finalizó el pedido "${pedido.titulo}" y te calificó con ${dto.puntuacion} estrellas.`,
        pedidoId: id,
      },
      clienteId,
    );

    return calificacion;
  }

  async cancel(id: string, userId: string, rol: Rol, motivo: string) {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id },
      select: { id: true, titulo: true, clienteId: true, estado: true },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (pedido.estado !== EstadoPedido.EN_PROGRESO) {
      throw new BadRequestException('Solo se puede cancelar un pedido en progreso');
    }

    if (rol === Rol.CLIENTE) {
      if (pedido.clienteId !== userId) {
        throw new ForbiddenException('No sos el dueño de este pedido');
      }

      const propuestaAceptada = await this.prisma.propuesta.findFirst({
        where: { pedidoId: id, estado: EstadoPropuesta.ACEPTADA },
        select: { especialistaId: true },
      });

      await this.prisma.pedido.update({
        where: { id },
        data: { estado: EstadoPedido.CANCELADO },
      });

      if (propuestaAceptada) {
        await this.notifications.notify(
          propuestaAceptada.especialistaId,
          {
            tipo: 'PEDIDO_CANCELADO',
            contenido: `El cliente canceló el pedido "${pedido.titulo}". Motivo: "${motivo}"`,
            pedidoId: id,
          },
          userId,
        );
      }

      return { estado: EstadoPedido.CANCELADO };
    }

    // ESPECIALISTA
    const propuestaAceptada = await this.prisma.propuesta.findFirst({
      where: { pedidoId: id, especialistaId: userId, estado: EstadoPropuesta.ACEPTADA },
      select: { id: true },
    });
    if (!propuestaAceptada) {
      throw new ForbiddenException('No sos el especialista asignado a este pedido');
    }

    await this.prisma.$transaction([
      this.prisma.pedido.update({
        where: { id },
        data: { estado: EstadoPedido.ABIERTO },
      }),
      this.prisma.propuesta.update({
        where: { id: propuestaAceptada.id },
        data: { estado: EstadoPropuesta.RETIRADA },
      }),
    ]);

    await this.notifications.notify(
      pedido.clienteId,
      {
        tipo: 'PEDIDO_CANCELADO',
        contenido: `El especialista canceló el trabajo en "${pedido.titulo}". Motivo: "${motivo}"`,
        pedidoId: id,
      },
      userId,
    );

    return { estado: EstadoPedido.ABIERTO };
  }
}
