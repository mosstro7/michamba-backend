import { PrismaClient } from '@prisma/client';

type DbBloqueo = Pick<PrismaClient, '$queryRaw'>;

/**
 * Tanda P (R1/R2): toma el lock de la fila del pedido si sigue ABIERTO y
 * devuelve si lo encontró así. Se llama al principio de una transacción
 * interactiva.
 *
 * La fila del pedido es el punto de serialización de todo lo que depende de
 * que esté ABIERTO: proponer, reactivar y editar una propuesta, editar y
 * cancelar el pedido, darlo de baja y aceptar (que hace UPDATE del pedido
 * primero). Siempre se bloquea el pedido antes de tocar propuestas, así que
 * el orden de los locks es el mismo en todos lados y no hay deadlocks.
 *
 * Después del lock, las sentencias siguientes de la transacción (READ
 * COMMITTED) ven todo lo commiteado antes, incluido un cambio de estado.
 */
export async function bloquearPedidoAbierto(
  tx: DbBloqueo,
  pedidoId: string,
): Promise<boolean> {
  const filas = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM pedidos
    WHERE id = ${pedidoId} AND estado = 'ABIERTO'
    FOR UPDATE`;
  return filas.length > 0;
}
