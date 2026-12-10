import { DireccionCalificacion } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

/** Promedio (1 decimal, null si no tiene) y cantidad de calificaciones recibidas. */
export type Reputacion = { promedio: number | null; cantidad: number };

export const SIN_CALIFICACIONES: Reputacion = { promedio: null, cantidad: 0 };

export const redondear1 = (n: number) => Math.round(n * 10) / 10;

const aReputacion = (avg: number | null, cantidad: number): Reputacion => ({
  promedio: avg === null ? null : redondear1(avg),
  cantidad,
});

/**
 * Reputación de varios especialistas (calificaciones CLIENTE_A_ESPECIALISTA)
 * en una sola consulta, para listas sin N+1. Los ids sin calificaciones no
 * están en el Map: usar `?? SIN_CALIFICACIONES`.
 */
export async function reputacionDeEspecialistas(
  prisma: PrismaService,
  ids: string[],
): Promise<Map<string, Reputacion>> {
  const unicos = [...new Set(ids)];
  if (unicos.length === 0) return new Map();
  const filas = await prisma.calificacion.groupBy({
    by: ['especialistaId'],
    where: {
      especialistaId: { in: unicos },
      direccion: DireccionCalificacion.CLIENTE_A_ESPECIALISTA,
      ocultaEn: null, // Tanda Q: una reseña oculta no cuenta
    },
    _avg: { puntuacion: true },
    _count: { _all: true },
  });
  return new Map(
    filas.map((f) => [
      f.especialistaId,
      aReputacion(f._avg.puntuacion, f._count._all),
    ]),
  );
}

/**
 * Reputación de varios clientes (calificaciones ESPECIALISTA_A_CLIENTE).
 * Solo para respuestas que ve un ESPECIALISTA o un ADMIN: nunca a un CLIENTE.
 */
export async function reputacionDeClientes(
  prisma: PrismaService,
  ids: string[],
): Promise<Map<string, Reputacion>> {
  const unicos = [...new Set(ids)];
  if (unicos.length === 0) return new Map();
  const filas = await prisma.calificacion.groupBy({
    by: ['clienteId'],
    where: {
      clienteId: { in: unicos },
      direccion: DireccionCalificacion.ESPECIALISTA_A_CLIENTE,
      ocultaEn: null, // Tanda Q: una reseña oculta no cuenta
    },
    _avg: { puntuacion: true },
    _count: { _all: true },
  });
  return new Map(
    filas.map((f) => [
      f.clienteId,
      aReputacion(f._avg.puntuacion, f._count._all),
    ]),
  );
}
