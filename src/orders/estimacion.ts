import { EstadoPropuesta, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/**
 * Tanda S2: rango de precio estimado de un pedido, calculado con las ofertas
 * reales que recibieron pedidos del mismo tipo de trabajo (o del mismo rubro).
 *
 * Criterio (decisión de la S2-01):
 * - Ofertas: el precio ACTUAL (precioOferta, la última versión) de las
 *   propuestas creadas en los últimos 180 días a pedidos del rubro, con precio
 *   mayor que 0. Se excluyen las RETIRADA (el especialista no sostuvo ese
 *   precio) y las CANCELADA sin desenlace (el pedido se canceló ABIERTO: nunca
 *   compitieron). Cuentan las PENDIENTE, ACEPTADA, RECHAZADA y las CANCELADA
 *   con desenlace (trabajo aceptado que se canceló después).
 * - Nivel TIPO: si hay al menos MIN_MUESTRAS ofertas a pedidos del mismo
 *   tipoTrabajo (comparado sin mayúsculas ni espacios de los extremos).
 *   Si no, nivel RUBRO con el mismo mínimo. Si no, nivel null.
 * - Rango: intercuartil (p25 a p75), que deja afuera las ofertas extremas;
 *   más la mediana. Percentil con interpolación lineal, igual que
 *   percentile_cont de Postgres. Todo redondeado a centenas.
 * - Una sola consulta: los precios del rubro (con el tipo de cada pedido),
 *   los más recientes primero y con un tope de MAX_OFERTAS; el nivel TIPO se
 *   filtra en memoria.
 */
export const VENTANA_ESTIMACION_DIAS = 180;
export const MIN_MUESTRAS = 3;
export const MAX_OFERTAS = 2000;

export type NivelEstimacion = 'TIPO' | 'RUBRO' | null;

export interface Estimacion {
  nivel: NivelEstimacion;
  desde: number | null;
  hasta: number | null;
  mediana: number | null;
  /** Ofertas usadas en el nivel elegido; con nivel null, las del rubro (menos de 3). */
  muestras: number;
}

/** Percentil p (0..1) con interpolación lineal sobre un array ORDENADO. */
export function percentil(ordenados: number[], p: number): number {
  if (ordenados.length === 0) throw new Error('percentil de un array vacío');
  const pos = (ordenados.length - 1) * p;
  const abajo = Math.floor(pos);
  const arriba = Math.ceil(pos);
  return ordenados[abajo] + (ordenados[arriba] - ordenados[abajo]) * (pos - abajo);
}

export const aCentenas = (n: number) => Math.round(n / 100) * 100;

export const normalizarTipo = (t: string | null | undefined) =>
  t?.trim().toLowerCase() || null;

/** Arma la estimación a partir de las ofertas del rubro. Pura: se testea sola. */
export function armarEstimacion(
  ofertas: { precio: number; tipoTrabajo: string | null }[],
  tipoTrabajo?: string | null,
): Estimacion {
  const tipo = normalizarTipo(tipoTrabajo);
  const delTipo = tipo
    ? ofertas.filter((o) => normalizarTipo(o.tipoTrabajo) === tipo)
    : [];

  const [nivel, elegidas]: [NivelEstimacion, typeof ofertas] =
    delTipo.length >= MIN_MUESTRAS
      ? ['TIPO', delTipo]
      : ofertas.length >= MIN_MUESTRAS
        ? ['RUBRO', ofertas]
        : [null, ofertas];

  if (nivel === null) {
    return { nivel, desde: null, hasta: null, mediana: null, muestras: ofertas.length };
  }
  const precios = elegidas.map((o) => o.precio).sort((a, b) => a - b);
  return {
    nivel,
    desde: aCentenas(percentil(precios, 0.25)),
    hasta: aCentenas(percentil(precios, 0.75)),
    mediana: aCentenas(percentil(precios, 0.5)),
    muestras: precios.length,
  };
}

/** El where de las ofertas que cuentan; exportado para los tests. */
export function whereOfertas(
  categoriaId: string,
  ahora: Date,
): Prisma.PropuestaWhereInput {
  const desde = new Date(ahora.getTime() - VENTANA_ESTIMACION_DIAS * 24 * 60 * 60 * 1000);
  return {
    pedido: { categoriaId },
    createdAt: { gt: desde },
    precioOferta: { gt: 0 },
    estado: { not: EstadoPropuesta.RETIRADA },
    NOT: { estado: EstadoPropuesta.CANCELADA, desenlace: null },
  };
}

export async function estimarPrecio(
  prisma: Pick<PrismaService, 'propuesta'>,
  categoriaId: string,
  tipoTrabajo?: string | null,
  ahora: Date = new Date(),
): Promise<Estimacion> {
  const filas = await prisma.propuesta.findMany({
    where: whereOfertas(categoriaId, ahora),
    select: { precioOferta: true, pedido: { select: { tipoTrabajo: true } } },
    orderBy: { createdAt: 'desc' },
    take: MAX_OFERTAS,
  });
  return armarEstimacion(
    filas.map((f) => ({ precio: f.precioOferta, tipoTrabajo: f.pedido.tipoTrabajo })),
    tipoTrabajo,
  );
}
