import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { EstadoPedido } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CreateOrderDto } from './dto/create-order.dto';
import { FilterOrdersDto } from './dto/filter-orders.dto';

@Injectable()
export class OrdersService {
  constructor(private readonly prisma: PrismaService) {}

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
        cliente: { select: { id: true, nombre: true } },
        propuestas: {
          select: {
            id: true,
            especialistaId: true,
            descripcion: true,
            precioOferta: true,
            estado: true,
            version: true,
            createdAt: true,
            especialista: { select: { id: true, nombre: true, apellido: true } },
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
    return pedido;
  }
}
