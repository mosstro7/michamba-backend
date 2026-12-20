import { EstadoPropuesta, PrismaClient } from '@prisma/client';

type DbReapertura = Pick<PrismaClient, 'propuesta'>;

export interface PropuestasRevividas {
  /** Ids de las propuestas que volvieron a PENDIENTE. */
  propuestas: string[];
  /** Usuarios de esas propuestas, sin repetir. */
  especialistas: string[];
}

/**
 * Tanda N: un pedido EN_PROGRESO volvió a ABIERTO (el cliente desistió o el
 * especialista se retiró). Las propuestas que se rechazaron solas al aceptar
 * otra vuelven a PENDIENTE, con la misma versión y precio. Las que el cliente
 * rechazó a mano (rechazoAutomatico false) no se tocan.
 *
 * Se llama dentro de la transacción, DESPUÉS del UPDATE condicional del
 * pedido: ese lock la serializa contra otra aceptación.
 *
 * - Especialista desactivado: su propuesta no se revive (no se podría aceptar)
 *   y conserva la marca, así vuelve en una reapertura posterior si lo reactivan.
 * - Especialista que ya no tiene el oficio: se revive igual, como reactivar().
 */
export async function revivirRechazadasAutomaticas(
  tx: DbReapertura,
  pedidoId: string,
): Promise<PropuestasRevividas> {
  const filas = await tx.propuesta.updateManyAndReturn({
    where: {
      pedidoId,
      estado: EstadoPropuesta.RECHAZADA,
      rechazoAutomatico: true,
      desenlace: null,
      especialista: { activo: true },
    },
    data: { estado: EstadoPropuesta.PENDIENTE, rechazoAutomatico: false },
    select: { id: true, especialistaId: true },
  });
  return {
    propuestas: filas.map((f) => f.id),
    especialistas: [...new Set(filas.map((f) => f.especialistaId))],
  };
}
