import { Injectable } from '@nestjs/common';
import { Prisma, Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CLAVES_LISTA_DE_USUARIOS,
  CLAVES_USUARIO_EN_METADATA,
} from './acciones';
import { ListarAuditoriaDto } from './dto/listar-auditoria.dto';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

/** Cómo se ve un usuario en el registro. Si ya no existe: eliminado y sin nombre. */
export interface UsuarioAuditoria {
  id: string;
  nombre: string | null;
  apellido: string | null;
  rol: Rol | null;
  activo: boolean | null;
  eliminado: boolean;
}

type FilaUsuario = {
  id: string;
  nombre: string;
  apellido: string;
  rol: Rol;
  activo: boolean;
};

const comoObjeto = (v: Prisma.JsonValue | null) =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
    ? (v as Prisma.JsonObject)
    : null;

/** Ids de usuario de una clave de la metadata: string suelto o array de strings. */
const idsDe = (v: Prisma.JsonValue | undefined): string[] =>
  typeof v === 'string'
    ? [v]
    : Array.isArray(v)
      ? v.filter((x): x is string => typeof x === 'string')
      : [];

@Injectable()
export class AuditoriaService {
  constructor(private readonly prisma: PrismaService) {}

  /** GET /admin/auditoria: actividad de todos. */
  listar(dto: ListarAuditoriaDto) {
    return this.pagina(dto, {});
  }

  /**
   * GET /admin/usuarios/:id/auditoria: lo que hizo el usuario (actor) y lo
   * que le hicieron: acciones sobre su cuenta (plan, desactivar, oficios) y
   * las que lo mencionan en la metadata (su propuesta aceptada, su documento
   * revisado, su solicitud aprobada, un reporte en su contra).
   */
  deUsuario(usuarioId: string, dto: ListarAuditoriaDto) {
    return this.pagina(dto, {
      OR: [
        { actorId: usuarioId },
        { entidad: 'USUARIO', entidadId: usuarioId },
        ...CLAVES_USUARIO_EN_METADATA.map((clave) => ({
          metadata: CLAVES_LISTA_DE_USUARIOS.has(clave)
            ? { path: [clave], array_contains: [usuarioId] }
            : { path: [clave], equals: usuarioId },
        })),
      ],
    });
  }

  /** GET /admin/pedidos/:id/auditoria: historia de un pedido. */
  dePedido(pedidoId: string, dto: ListarAuditoriaDto) {
    return this.pagina(dto, { pedidoId });
  }

  /**
   * Contrato igual a GET /notifications: { items, nextCursor }, orden
   * createdAt desc con desempate por id desc. Tres consultas por página como
   * máximo: los registros, los usuarios (actores + ids de la metadata + el
   * usuario afectado) y los pedidos.
   */
  private async pagina(
    dto: ListarAuditoriaDto,
    alcance: Prisma.RegistroAuditoriaWhereInput,
  ) {
    const take = Math.min(Math.max(dto.limit ?? DEFAULT_LIMIT, 1), MAX_LIMIT);
    const where: Prisma.RegistroAuditoriaWhereInput = {
      AND: [
        alcance,
        {
          ...(dto.accion?.length && { accion: { in: dto.accion } }),
          ...(dto.entidad && { entidad: dto.entidad }),
          ...(dto.actorId && { actorId: dto.actorId }),
          ...(dto.pedidoId && { pedidoId: dto.pedidoId }),
          ...((dto.desde || dto.hasta) && {
            createdAt: {
              ...(dto.desde && { gte: new Date(dto.desde) }),
              ...(dto.hasta && { lte: new Date(dto.hasta) }),
            },
          }),
        },
      ],
    };

    const filas = await this.prisma.registroAuditoria.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(dto.cursor ? { cursor: { id: dto.cursor }, skip: 1 } : {}),
    });
    const hasMore = filas.length > take;
    const pagina = hasMore ? filas.slice(0, take) : filas;

    // Ids de usuario a resolver, todos en un solo lote.
    const idsUsuario = new Set<string>();
    for (const f of pagina) {
      if (f.actorId) idsUsuario.add(f.actorId);
      if (f.entidad === 'USUARIO' && f.entidadId) idsUsuario.add(f.entidadId);
      const meta = comoObjeto(f.metadata);
      for (const clave of CLAVES_USUARIO_EN_METADATA) {
        for (const id of idsDe(meta?.[clave])) idsUsuario.add(id);
      }
    }
    const idsPedido = [
      ...new Set(
        pagina.map((f) => f.pedidoId).filter((id): id is string => !!id),
      ),
    ];

    const [usuarios, pedidos] = await Promise.all([
      idsUsuario.size > 0
        ? this.prisma.usuario.findMany({
            where: { id: { in: [...idsUsuario] } },
            select: {
              id: true,
              nombre: true,
              apellido: true,
              rol: true,
              activo: true,
            },
          })
        : ([] as FilaUsuario[]),
      idsPedido.length > 0
        ? this.prisma.pedido.findMany({
            where: { id: { in: idsPedido } },
            select: { id: true, titulo: true },
          })
        : ([] as { id: string; titulo: string }[]),
    ]);
    const usuarioPorId = new Map(usuarios.map((u) => [u.id, u]));
    const pedidoPorId = new Map(pedidos.map((p) => [p.id, p]));

    const vistaUsuario = (id: string): UsuarioAuditoria => {
      const u = usuarioPorId.get(id);
      return u
        ? { ...u, eliminado: false }
        : {
            id,
            nombre: null,
            apellido: null,
            rol: null,
            activo: null,
            eliminado: true,
          };
    };

    const items = pagina.map((f) => {
      const meta = comoObjeto(f.metadata);
      // Clave con un id → un usuario; clave de lista → array de usuarios.
      const mencionados: Record<string, UsuarioAuditoria | UsuarioAuditoria[]> =
        {};
      for (const clave of CLAVES_USUARIO_EN_METADATA) {
        const v = meta?.[clave];
        if (CLAVES_LISTA_DE_USUARIOS.has(clave)) {
          if (Array.isArray(v)) mencionados[clave] = idsDe(v).map(vistaUsuario);
        } else if (typeof v === 'string') {
          mencionados[clave] = vistaUsuario(v);
        }
      }
      const pedido = f.pedidoId ? pedidoPorId.get(f.pedidoId) : undefined;
      return {
        id: f.id,
        accion: f.accion,
        entidad: f.entidad,
        entidadId: f.entidadId,
        createdAt: f.createdAt,
        // El rol del actor es el snapshot del momento de la acción.
        actor: f.actorId
          ? { ...vistaUsuario(f.actorId), rol: f.actorRol }
          : null,
        pedido: f.pedidoId
          ? pedido
            ? { ...pedido, eliminado: false }
            : { id: f.pedidoId, titulo: null, eliminado: true }
          : null,
        usuarioAfectado:
          f.entidad === 'USUARIO' && f.entidadId
            ? vistaUsuario(f.entidadId)
            : null,
        usuarios: mencionados,
        metadata: f.metadata,
      };
    });

    return {
      items,
      nextCursor: hasMore ? pagina[pagina.length - 1].id : null,
    };
  }
}
