import { Plan, Prisma } from '@prisma/client';
import { registroAuditoria } from '../auditoria/auditoria';
import { PrismaService } from '../prisma/prisma.service';
import { proximaRenovacion } from './periodo';

/**
 * Tanda K: el plan guardado puede quedar PREMIUM después de vencer (el
 * vencimiento se asienta de forma perezosa, sin tarea programada). Por eso
 * toda lectura que decide o muestra el plan pasa por planEfectivo().
 */

export const PERFIL_PLAN_SELECT = {
  plan: true,
  premiumDesde: true,
  premiumCanceladoEn: true,
  premiumHasta: true,
} satisfies Prisma.PerfilEspecialistaSelect;

export type PerfilPlan = Prisma.PerfilEspecialistaGetPayload<{
  select: typeof PERFIL_PLAN_SELECT;
}>;

/** PREMIUM con premiumHasta ya alcanzado: en la base sigue PREMIUM, pero venció. */
export function premiumVencido(
  perfil: PerfilPlan | null | undefined,
  ahora: Date,
): boolean {
  return (
    perfil?.plan === Plan.PREMIUM &&
    perfil.premiumHasta !== null &&
    perfil.premiumHasta <= ahora
  );
}

/** Sin fila de perfil = GRATUITO. Un PREMIUM vencido es GRATUITO desde premiumHasta. */
export function planEfectivo(
  perfil: PerfilPlan | null | undefined,
  ahora: Date = new Date(),
): Plan {
  if (!perfil || premiumVencido(perfil, ahora)) return Plan.GRATUITO;
  return perfil.plan;
}

/** PREMIUM vigente que canceló: sigue PREMIUM hasta premiumHasta. */
export function premiumCancelado(
  perfil: PerfilPlan | null | undefined,
  ahora: Date = new Date(),
): boolean {
  return (
    planEfectivo(perfil, ahora) === Plan.PREMIUM &&
    perfil!.premiumCanceladoEn !== null &&
    perfil!.premiumHasta !== null
  );
}

export interface EstadoPremium {
  plan: Plan;
  premiumDesde: Date | null;
  cancelado: boolean;
  canceladoEn: Date | null;
  /** Cancelado: fin del período. Gratuito: cuándo terminó su último Premium, o null. */
  premiumHasta: Date | null;
  proximaRenovacion: Date | null;
}

/** Cuerpo de GET /usuarios/me/premium (y `premium` en /usuarios/me y la ficha del admin). */
export function estadoPremium(
  perfil: PerfilPlan | null | undefined,
  ahora: Date = new Date(),
): EstadoPremium {
  const plan = planEfectivo(perfil, ahora);
  if (plan !== Plan.PREMIUM) {
    return {
      plan,
      premiumDesde: null,
      cancelado: false,
      canceladoEn: null,
      premiumHasta: perfil?.premiumHasta ?? null,
      proximaRenovacion: null,
    };
  }
  if (premiumCancelado(perfil, ahora)) {
    return {
      plan,
      premiumDesde: perfil!.premiumDesde,
      cancelado: true,
      canceladoEn: perfil!.premiumCanceladoEn,
      premiumHasta: perfil!.premiumHasta,
      proximaRenovacion: null,
    };
  }
  const desde = perfil!.premiumDesde;
  return {
    plan,
    premiumDesde: desde,
    cancelado: false,
    canceladoEn: null,
    premiumHasta: null,
    proximaRenovacion: desde ? proximaRenovacion(desde, ahora) : null,
  };
}

/**
 * Persiste el vencimiento dentro de una transacción: escritura condicional
 * (idempotente, sin carreras) que pasa a GRATUITO y conserva premiumHasta
 * como la fecha en que terminó el Premium (opción B del cupo). Si cambió la
 * fila, registra PLAN_VENCIDO con actor null (sistema). Devuelve si asentó.
 *
 * premiumCanceladoEn también se conserva: GRATUITO con cancelación y
 * premiumHasta es "venció después de cancelar", y así reanudar responde
 * PREMIUM_VENCIDO en vez de NO_ES_PREMIUM. (Para la API un GRATUITO nunca
 * está cancelado: estadoPremium devuelve canceladoEn null.)
 */
export async function asentarVencimiento(
  tx: Prisma.TransactionClient,
  usuarioId: string,
  ahora: Date = new Date(),
): Promise<boolean> {
  const [fila] = await tx.perfilEspecialista.updateManyAndReturn({
    where: { usuarioId, plan: Plan.PREMIUM, premiumHasta: { lte: ahora } },
    data: { plan: Plan.GRATUITO },
    select: { premiumHasta: true },
  });
  if (!fila) return false;
  await registroAuditoria(tx, {
    actor: null,
    accion: 'PLAN_VENCIDO',
    entidad: 'USUARIO',
    entidadId: usuarioId,
    metadata: {
      de: Plan.PREMIUM,
      a: Plan.GRATUITO,
      premiumHasta: fila.premiumHasta!.toISOString(),
    },
  });
  return true;
}

/**
 * Para las rutas sin transacción propia: lee el perfil y solo abre una
 * transacción si de verdad venció (lo común es que no, y no cuesta nada).
 */
export async function asentarSiVencio(
  prisma: Pick<PrismaService, 'perfilEspecialista' | '$transaction'>,
  usuarioId: string,
  ahora: Date = new Date(),
): Promise<void> {
  const perfil = await prisma.perfilEspecialista.findUnique({
    where: { usuarioId },
    select: PERFIL_PLAN_SELECT,
  });
  if (!premiumVencido(perfil, ahora)) return;
  await prisma.$transaction((tx) => asentarVencimiento(tx, usuarioId, ahora));
}
