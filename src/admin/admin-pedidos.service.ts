import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  EstadoFoto,
  EstadoPedido,
  EstadoPropuesta,
  Prisma,
  Rol,
} from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { registroAuditoria } from '../auditoria/auditoria';
import { cancelarPedidoAbierto } from '../orders/cierre-pedido';
import { ListarPedidosAdminDto } from './dto/pedidos-admin.dto';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const PEDIDO_ADMIN_SELECT = {
  id: true,
  titulo: true,
  barrio: true,
  estado: true,
  costoAproximado: true,
  createdAt: true,
  updatedAt: true,
  canceladoPor: true,
  motivoCancelacion: true,
  canceladoEn: true,
  categoria: { select: { id: true, nombre: true } },
  cliente: {
    select: {
      id: true,
      nombre: true,
      apellido: true,
      email: true,
      activo: true,
    },
  },
  _count: {
    select: {
      propuestas: true,
      fotos: { where: { estado: EstadoFoto.VISIBLE } }, // Tanda Q
    },
  },
} satisfies Prisma.PedidoSelect;

const pedidoNoAbierto = () =>
  new ConflictException({
    statusCode: 409,
    code: 'PEDIDO_NO_ABIERTO',
    message: 'Solo se puede dar de baja un pedido abierto.',
  });

/** Tanda P: moderación de pedidos desde el panel del admin. */
@Injectable()
export class AdminPedidosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /**
   * GET /admin/pedidos. Incluye los pedidos de clientes desactivados (con
   * cliente.activo). Contrato { items, nextCursor } como notificaciones y
   * auditoría: createdAt desc, desempate por id desc. Dos consultas por
   * página: los pedidos (con el total de propuestas) y las PENDIENTE.
   */
  async listar(dto: ListarPedidosAdminDto) {
    const take = Math.min(Math.max(dto.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const q = dto.q?.trim();
    const contiene = q
      ? { contains: q, mode: Prisma.QueryMode.insensitive }
      : undefined;
    const where: Prisma.PedidoWhereInput = {
      ...(dto.estado?.length && { estado: { in: dto.estado } }),
      ...(dto.categoriaId && { categoriaId: dto.categoriaId }),
      ...(dto.clienteActivo !== undefined && {
        cliente: { activo: dto.clienteActivo },
      }),
      ...(contiene && {
        OR: [
          { titulo: contiene },
          { descripcion: contiene },
          { cliente: { nombre: contiene } },
          { cliente: { apellido: contiene } },
          { cliente: { email: contiene } },
        ],
      }),
    };

    const filas = await this.prisma.pedido.findMany({
      where,
      select: PEDIDO_ADMIN_SELECT,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(dto.cursor ? { cursor: { id: dto.cursor }, skip: 1 } : {}),
    });
    const hasMore = filas.length > take;
    const pagina = hasMore ? filas.slice(0, take) : filas;

    const pendientes =
      pagina.length > 0
        ? await this.prisma.propuesta.groupBy({
            by: ['pedidoId'],
            where: {
              pedidoId: { in: pagina.map((p) => p.id) },
              estado: EstadoPropuesta.PENDIENTE,
            },
            _count: { _all: true },
          })
        : [];
    const pendientesPorPedido = new Map(
      pendientes.map((g) => [g.pedidoId, g._count._all]),
    );

    return {
      items: pagina.map(({ _count, ...p }) => ({
        ...p,
        propuestas: {
          total: _count.propuestas,
          pendientes: pendientesPorPedido.get(p.id) ?? 0,
        },
        cantidadFotos: _count.fotos,
      })),
      nextCursor: hasMore ? pagina[pagina.length - 1].id : null,
    };
  }

  /**
   * PATCH /admin/pedidos/:id/baja. Solo ABIERTO (15a). El pedido queda
   * CANCELADO con canceladoPor ADMIN y el motivo (6a); las PENDIENTE pasan a
   * CANCELADA sin desenlace, igual que cuando cancela el cliente. El motivo
   * lo ve el cliente y no los especialistas (7a).
   */
  async darDeBaja(adminId: string, id: string, motivo: string) {
    const pedido = await this.prisma.pedido.findUnique({
      where: { id },
      select: { id: true, titulo: true, clienteId: true, estado: true },
    });
    if (!pedido) throw new NotFoundException('Pedido no encontrado');
    if (pedido.estado !== EstadoPedido.ABIERTO) throw pedidoNoAbierto();

    const cierre = await this.prisma.$transaction(async (tx) => {
      const r = await cancelarPedidoAbierto(tx, id, {
        por: Rol.ADMIN,
        motivo,
      });
      if (!r) throw pedidoNoAbierto();
      // Sin el motivo (queda en motivoCancelacion). clienteId: para que la
      // baja aparezca en el historial del cliente.
      await registroAuditoria(tx, {
        actor: { id: adminId, rol: Rol.ADMIN },
        accion: 'PEDIDO_DADO_DE_BAJA',
        entidad: 'PEDIDO',
        entidadId: id,
        pedidoId: id,
        metadata: {
          de: EstadoPedido.ABIERTO,
          a: EstadoPedido.CANCELADO,
          clienteId: pedido.clienteId,
          propuestasCanceladas: r.propuestas.map((p) => p.id),
          especialistasAfectados: r.especialistas,
          solicitudRubroCancelada: r.solicitudRubroCancelada,
          conMotivo: true,
        },
      });
      return r;
    });

    await this.notifications.notify(
      pedido.clienteId,
      {
        tipo: 'PEDIDO_DADO_DE_BAJA',
        contenido: `Un administrador dio de baja tu pedido "${pedido.titulo}". Motivo: "${motivo}".`,
        pedidoId: id,
      },
      adminId,
    );
    await this.notifications.notify(
      cierre.especialistas,
      {
        tipo: 'PEDIDO_DADO_DE_BAJA',
        contenido: `El pedido "${pedido.titulo}" fue dado de baja por moderación. Tu propuesta quedó cerrada y no te consume cupo.`,
        pedidoId: id,
      },
      adminId,
    );

    return {
      id,
      estado: EstadoPedido.CANCELADO,
      canceladoPor: Rol.ADMIN,
      motivoCancelacion: motivo,
      canceladoEn: cierre.canceladoEn,
      propuestasCanceladas: cierre.propuestas.length,
    };
  }
}
