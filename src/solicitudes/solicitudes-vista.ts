import {
  EstadoSolicitud,
  Prisma,
  PrismaClient,
  TipoSolicitud,
} from '@prisma/client';

/** true si las dos listas de ids tienen los mismos elementos (sin importar el orden). */
export const mismoConjunto = (a: string[], b: string[]) => {
  const sa = new Set(a);
  return sa.size === new Set(b).size && b.every((id) => sa.has(id));
};

/** Campos de una solicitud que se devuelven al solicitante. */
export const SOLICITUD_SELECT = {
  id: true,
  tipo: true,
  solicitanteId: true,
  pedidoId: true,
  categoriasActuales: true,
  categoriasPropuestas: true,
  planPropuesto: true, // Tanda Q: solo CAMBIO_PLAN; null en los otros tipos
  motivo: true,
  estado: true,
  motivoRechazo: true,
  revisadoEn: true,
  createdAt: true,
  updatedAt: true,
  pedido: { select: { id: true, titulo: true } },
} satisfies Prisma.SolicitudCambioSelect;

/** Lo mismo para el admin: más el revisor y el solicitante. */
export const SOLICITUD_ADMIN_SELECT = {
  ...SOLICITUD_SELECT,
  revisadoPorId: true,
  solicitante: { select: { id: true, nombre: true, apellido: true } },
} satisfies Prisma.SolicitudCambioSelect;

type CategoriaNombre = { id: string; nombre: string };
type ConCategorias = {
  tipo: TipoSolicitud;
  categoriasActuales: string[];
  categoriasPropuestas: string[];
};
type Lector = Pick<PrismaClient, 'categoria'>;

/**
 * Agrega los nombres de las categorías (`actuales`, `propuestas`) y, en las
 * solicitudes de oficios, `agrega` y `quita`. Una sola consulta para todas
 * las filas. Los arrays de ids planos se conservan.
 */
export async function conNombresDeCategorias<T extends ConCategorias>(
  prisma: Lector,
  filas: T[],
) {
  const ids = [
    ...new Set(
      filas.flatMap((f) => [
        ...f.categoriasActuales,
        ...f.categoriasPropuestas,
      ]),
    ),
  ];
  const categorias: CategoriaNombre[] =
    ids.length > 0
      ? await prisma.categoria.findMany({
          where: { id: { in: ids } },
          select: { id: true, nombre: true },
        })
      : [];
  const porId = new Map(categorias.map((c) => [c.id, c]));
  const nombres = (lista: string[]) =>
    lista.map(
      (id) => porId.get(id) ?? { id, nombre: '(categoría inexistente)' },
    );

  return filas.map((f) => {
    const vista = {
      ...f,
      actuales: nombres(f.categoriasActuales),
      propuestas: nombres(f.categoriasPropuestas),
    };
    if (f.tipo !== TipoSolicitud.CAMBIO_OFICIOS) return vista;
    const antes = new Set(f.categoriasActuales);
    const despues = new Set(f.categoriasPropuestas);
    return {
      ...vista,
      agrega: nombres(f.categoriasPropuestas.filter((id) => !antes.has(id))),
      quita: nombres(f.categoriasActuales.filter((id) => !despues.has(id))),
    };
  });
}

/**
 * Decisión 10 de Juan: cuando un pedido deja de estar ABIERTO, su solicitud
 * de cambio de rubro PENDIENTE se cancela sola. Devuelve la operación sin
 * ejecutarla para usarla dentro de la transacción que cambia el estado; al
 * ejecutarse devuelve los ids cancelados (0 o 1, por el índice único parcial).
 */
export function cancelarSolicitudRubroPendiente(
  prisma: Pick<PrismaClient, 'solicitudCambio'>,
  pedidoId: string,
) {
  return prisma.solicitudCambio.updateManyAndReturn({
    where: {
      pedidoId,
      tipo: TipoSolicitud.CAMBIO_RUBRO_PEDIDO,
      estado: EstadoSolicitud.PENDIENTE,
    },
    data: { estado: EstadoSolicitud.CANCELADA },
    select: { id: true },
  });
}
