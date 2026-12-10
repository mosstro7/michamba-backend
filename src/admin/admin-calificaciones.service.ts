import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DireccionCalificacion, Prisma, Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { registroAuditoria } from '../auditoria/auditoria';
import { ListarCalificacionesAdminDto } from './dto/calificaciones-admin.dto';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

const USUARIO_SELECT = {
  id: true,
  nombre: true,
  apellido: true,
  activo: true,
} satisfies Prisma.UsuarioSelect;

const CALIFICACION_ADMIN_SELECT = {
  id: true,
  pedidoId: true,
  propuestaId: true,
  direccion: true,
  desenlace: true,
  puntuacion: true,
  comentario: true,
  creadoEn: true,
  ocultaEn: true,
  ocultaPorId: true,
  motivoOcultamiento: true,
  pedido: { select: { id: true, titulo: true } },
  cliente: { select: USUARIO_SELECT },
  especialista: { select: USUARIO_SELECT },
} satisfies Prisma.CalificacionSelect;

type FilaAdmin = Prisma.CalificacionGetPayload<{
  select: typeof CALIFICACION_ADMIN_SELECT;
}>;

const vista = (c: FilaAdmin) => ({ ...c, oculta: c.ocultaEn !== null });

/** El autor de la reseña: el cliente o el especialista, según la dirección. */
const autorDe = (c: {
  direccion: DireccionCalificacion;
  clienteId: string;
  especialistaId: string;
}) =>
  c.direccion === DireccionCalificacion.CLIENTE_A_ESPECIALISTA
    ? { id: c.clienteId, rol: Rol.CLIENTE }
    : { id: c.especialistaId, rol: Rol.ESPECIALISTA };

/**
 * Tanda Q: moderación de reseñas. Una reseña no se edita ni se borra: el
 * admin solo puede ocultarla (deja de verse y de contar en los promedios) y
 * volver a mostrarla. El contenido queda intacto.
 */
@Injectable()
export class AdminCalificacionesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  /** GET /admin/calificaciones: { items, nextCursor }, creadoEn desc. */
  async listar(dto: ListarCalificacionesAdminDto) {
    const take = Math.min(Math.max(dto.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const where: Prisma.CalificacionWhereInput = {
      ...(dto.direccion && { direccion: dto.direccion }),
      ...(dto.especialistaId && { especialistaId: dto.especialistaId }),
      ...(dto.clienteId && { clienteId: dto.clienteId }),
      ...(dto.oculta !== undefined && {
        ocultaEn: dto.oculta ? { not: null } : null,
      }),
    };
    const filas = await this.prisma.calificacion.findMany({
      where,
      select: CALIFICACION_ADMIN_SELECT,
      orderBy: [{ creadoEn: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(dto.cursor ? { cursor: { id: dto.cursor }, skip: 1 } : {}),
    });
    const hasMore = filas.length > take;
    const pagina = hasMore ? filas.slice(0, take) : filas;
    return {
      items: pagina.map(vista),
      nextCursor: hasMore ? pagina[pagina.length - 1].id : null,
    };
  }

  /**
   * PATCH /admin/calificaciones/:id/ocultar. Escritura condicional: si dos
   * admins ocultan a la vez, el segundo recibe 409. Avisa solo al autor
   * (7a): nunca al cliente reseñado, que no ve las reseñas sobre él.
   */
  async ocultar(adminId: string, id: string, motivo: string) {
    const fila = await this.prisma.$transaction(async (tx) => {
      const [c] = await tx.calificacion.updateManyAndReturn({
        where: { id, ocultaEn: null },
        data: {
          ocultaEn: new Date(),
          ocultaPorId: adminId,
          motivoOcultamiento: motivo,
        },
        select: {
          pedidoId: true,
          propuestaId: true,
          direccion: true,
          clienteId: true,
          especialistaId: true,
        },
      });
      if (!c) return null;
      // Sin el motivo (decisión 5a de la Tanda I): queda en la reseña.
      await registroAuditoria(tx, {
        actor: { id: adminId, rol: Rol.ADMIN },
        accion: 'RESENA_OCULTADA',
        entidad: 'CALIFICACION',
        entidadId: id,
        pedidoId: c.pedidoId,
        metadata: {
          propuestaId: c.propuestaId,
          direccion: c.direccion,
          clienteId: c.clienteId,
          especialistaId: c.especialistaId,
        },
      });
      return c;
    });
    if (!fila) throw await this.noCambio(id, 'RESENA_YA_OCULTA');

    const actual = await this.vistaAdmin(id);
    await this.notifications.notify(
      autorDe(fila).id,
      {
        tipo: 'RESENA_OCULTADA',
        contenido: `El administrador ocultó tu reseña del trabajo "${actual.pedido.titulo}": ${motivo}`,
        pedidoId: fila.pedidoId,
      },
      adminId,
    );
    return actual;
  }

  /** PATCH /admin/calificaciones/:id/mostrar. Sin notificación. */
  async mostrar(adminId: string, id: string) {
    const ok = await this.prisma.$transaction(async (tx) => {
      const [c] = await tx.calificacion.updateManyAndReturn({
        where: { id, ocultaEn: { not: null } },
        data: { ocultaEn: null, ocultaPorId: null, motivoOcultamiento: null },
        select: {
          pedidoId: true,
          propuestaId: true,
          direccion: true,
          clienteId: true,
          especialistaId: true,
        },
      });
      if (!c) return false;
      await registroAuditoria(tx, {
        actor: { id: adminId, rol: Rol.ADMIN },
        accion: 'RESENA_MOSTRADA',
        entidad: 'CALIFICACION',
        entidadId: id,
        pedidoId: c.pedidoId,
        metadata: {
          propuestaId: c.propuestaId,
          direccion: c.direccion,
          clienteId: c.clienteId,
          especialistaId: c.especialistaId,
        },
      });
      return true;
    });
    if (!ok) throw await this.noCambio(id, 'RESENA_NO_OCULTA');
    return this.vistaAdmin(id);
  }

  private async noCambio(
    id: string,
    code: 'RESENA_YA_OCULTA' | 'RESENA_NO_OCULTA',
  ) {
    const existe = await this.prisma.calificacion.findUnique({
      where: { id },
      select: { id: true },
    });
    if (!existe) return new NotFoundException('Reseña no encontrada');
    return new ConflictException({
      statusCode: 409,
      code,
      message:
        code === 'RESENA_YA_OCULTA'
          ? 'La reseña ya está oculta.'
          : 'La reseña no está oculta.',
    });
  }

  private async vistaAdmin(id: string) {
    const c = await this.prisma.calificacion.findUniqueOrThrow({
      where: { id },
      select: CALIFICACION_ADMIN_SELECT,
    });
    return vista(c);
  }
}
