import { EstadoPropuesta, Plan, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { PERFIL_PLAN_SELECT, planEfectivo } from '../planes/plan-efectivo';

export const LIMITE_PROPUESTAS_GRATUITO = 5;
export const VENTANA_CUPO_DIAS = 30;

const VENTANA_MS = VENTANA_CUPO_DIAS * 24 * 60 * 60 * 1000;

export interface CupoPropuestas {
  plan: Plan;
  usadas: number;
  /** null para PREMIUM (sin límite). */
  limite: number | null;
  /** Cuándo vuelve a poder enviar una propuesta; null si hay lugar o es PREMIUM. */
  proximaLiberacion: Date | null;
}

type PrismaCupo = Pick<PrismaService, 'perfilEspecialista' | 'propuesta'>;

/**
 * Plan gratuito: 5 propuestas nuevas cada 30 días (ventana móvil). Cuentan las
 * propuestas creadas en la ventana en cualquier estado, menos las CANCELADA sin
 * desenlace (Tanda P); editar o reactivar no crea una propuesta, así que no
 * consume cupo. Sin PerfilEspecialista => GRATUITO.
 *
 * Tanda K: decide con el plan EFECTIVO (un PREMIUM vencido ya es GRATUITO
 * aunque la base no se haya actualizado: así no se puede saltar el límite).
 * Opción B: un ex Premium cuenta solo las propuestas creadas desde que
 * terminó su plan, es decir, la ventana arranca en
 * max(ahora − 30 días, premiumHasta).
 */
export async function calcularCupo(
  prisma: PrismaCupo,
  especialistaId: string,
  ahora: Date = new Date(),
): Promise<CupoPropuestas> {
  const perfil = await prisma.perfilEspecialista.findUnique({
    where: { usuarioId: especialistaId },
    select: PERFIL_PLAN_SELECT,
  });
  const plan = planEfectivo(perfil, ahora);

  let desde = new Date(ahora.getTime() - VENTANA_MS);
  const finPremium = perfil?.premiumHasta;
  if (plan === Plan.GRATUITO && finPremium && finPremium > desde) {
    desde = finPremium;
  }
  // Decisión 2a (Tanda P): una CANCELADA sin desenlace se cerró porque el
  // cliente canceló el pedido ABIERTO o el admin lo dio de baja; el cupo se
  // devuelve. La CANCELADA con desenlace (trabajo aceptado) sigue contando.
  // Opción B: `gte` para que una propuesta del mismo instante del fin cuente.
  const enVentana: Prisma.PropuestaWhereInput = {
    especialistaId,
    createdAt: desde === finPremium ? { gte: desde } : { gt: desde },
    NOT: { estado: EstadoPropuesta.CANCELADA, desenlace: null },
  };
  const usadas = await prisma.propuesta.count({ where: enVentana });

  if (plan === Plan.PREMIUM) {
    return { plan, usadas, limite: null, proximaLiberacion: null };
  }
  if (usadas < LIMITE_PROPUESTAS_GRATUITO) {
    return { plan, usadas, limite: LIMITE_PROPUESTAS_GRATUITO, proximaLiberacion: null };
  }

  // Para volver a tener lugar tienen que vencer (usadas - limite + 1) propuestas:
  // la que importa es la de la posición (usadas - limite) en orden de creación.
  const queLibera = await prisma.propuesta.findFirst({
    where: enVentana,
    orderBy: { createdAt: 'asc' },
    skip: usadas - LIMITE_PROPUESTAS_GRATUITO,
    select: { createdAt: true },
  });
  const proximaLiberacion = queLibera
    ? new Date(queLibera.createdAt.getTime() + VENTANA_MS)
    : null;

  return { plan, usadas, limite: LIMITE_PROPUESTAS_GRATUITO, proximaLiberacion };
}

export function formatearFechaAR(fecha: Date): string {
  return new Intl.DateTimeFormat('es-AR', {
    timeZone: 'America/Argentina/Buenos_Aires',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(fecha);
}
