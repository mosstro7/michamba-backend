import { EstadoPropuesta, Plan, Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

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
 */
export async function calcularCupo(
  prisma: PrismaCupo,
  especialistaId: string,
  ahora: Date = new Date(),
): Promise<CupoPropuestas> {
  const desde = new Date(ahora.getTime() - VENTANA_MS);
  // Decisión 2a (Tanda P): una CANCELADA sin desenlace se cerró porque el
  // cliente canceló el pedido ABIERTO o el admin lo dio de baja; el cupo se
  // devuelve. La CANCELADA con desenlace (trabajo aceptado) sigue contando.
  const enVentana: Prisma.PropuestaWhereInput = {
    especialistaId,
    createdAt: { gt: desde },
    NOT: { estado: EstadoPropuesta.CANCELADA, desenlace: null },
  };

  const [perfil, usadas] = await Promise.all([
    prisma.perfilEspecialista.findUnique({
      where: { usuarioId: especialistaId },
      select: { plan: true },
    }),
    prisma.propuesta.count({ where: enVentana }),
  ]);
  const plan = perfil?.plan ?? Plan.GRATUITO;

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
