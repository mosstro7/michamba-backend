import { Logger } from '@nestjs/common';
import { Prisma, PrismaClient, Rol } from '@prisma/client';
import {
  AccionAuditoria,
  CLAVES_PROHIBIDAS,
  EntidadAuditoria,
} from './acciones';

type DbAuditoria = Pick<PrismaClient, 'registroAuditoria'>;

export interface ActorAuditoria {
  id: string;
  rol: Rol;
}

export interface EntradaAuditoria {
  /** null = sistema (hoy no hay acciones de sistema). */
  actor: ActorAuditoria | null;
  accion: AccionAuditoria;
  entidad: EntidadAuditoria;
  entidadId?: string | null;
  pedidoId?: string | null;
  /** Solo ids, estados, importes y booleanos. Nunca texto libre de usuarios. */
  metadata?: Prisma.InputJsonObject;
}

const PROHIBIDAS = new Set<string>(CLAVES_PROHIBIDAS);

/** Devuelve las claves prohibidas que aparecen en la metadata (a cualquier profundidad). */
export function clavesProhibidasEn(valor: unknown): string[] {
  if (Array.isArray(valor)) return valor.flatMap(clavesProhibidasEn);
  if (valor === null || typeof valor !== 'object') return [];
  return Object.entries(valor).flatMap(([clave, v]) => [
    ...(PROHIBIDAS.has(clave) ? [clave] : []),
    ...clavesProhibidasEn(v),
  ]);
}

/**
 * Arma el INSERT del registro SIN ejecutarlo (un PrismaPromise es lazy): se
 * usa con `await` dentro de una transacción interactiva o como un elemento más
 * de `$transaction([...])`. Así el registro queda en la misma transacción que
 * la acción: si falla uno, no queda ninguno.
 *
 * Una clave prohibida en la metadata es un error de programación: se lanza
 * antes de armar la operación, así la acción no se guarda sin su registro.
 */
export function registroAuditoria(db: DbAuditoria, e: EntradaAuditoria) {
  const prohibidas = clavesProhibidasEn(e.metadata);
  if (prohibidas.length > 0) {
    throw new Error(
      `Metadata de auditoría con claves prohibidas en ${e.accion}: ${prohibidas.join(', ')}`,
    );
  }
  return db.registroAuditoria.create({
    data: {
      actorId: e.actor?.id ?? null,
      actorRol: e.actor?.rol ?? null,
      accion: e.accion,
      entidad: e.entidad,
      entidadId: e.entidadId ?? null,
      pedidoId: e.pedidoId ?? null,
      metadata: e.metadata ?? Prisma.JsonNull,
    },
    select: { id: true },
  });
}

const logger = new Logger('Auditoria');

/**
 * Solo para el login (decisión 2): el registro no está en ninguna transacción
 * y, si falla, no impide el login. Mismo criterio que NotificationsService.notify.
 */
export async function registrarSinFallar(
  db: DbAuditoria,
  e: EntradaAuditoria,
): Promise<void> {
  try {
    await registroAuditoria(db, e);
  } catch (err) {
    logger.error(
      `No se pudo registrar ${e.accion}: ${(err as Error).message}`,
      (err as Error).stack,
    );
  }
}
