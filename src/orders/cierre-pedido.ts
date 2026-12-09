import { EstadoPedido, EstadoPropuesta, PrismaClient, Rol } from '@prisma/client';
import { cancelarSolicitudRubroPendiente } from '../solicitudes/solicitudes-vista';

type DbCierre = Pick<PrismaClient, 'pedido' | 'propuesta' | 'solicitudCambio'>;

export interface CierrePedidoAbierto {
  /** Las que estaban PENDIENTE y pasaron a CANCELADA (sin desenlace). */
  propuestas: { id: string; especialistaId: string }[];
  /** Usuarios de esas propuestas, sin repetir. */
  especialistas: string[];
  solicitudRubroCancelada: string | null;
  canceladoEn: Date;
}

/**
 * Tanda P: cancela un pedido ABIERTO. Lo usan el cliente (cancelar) y el
 * admin (dar de baja). Se llama dentro de una transacción interactiva.
 *
 * El UPDATE del pedido va primero y es condicional: toma el lock de la fila
 * (el mismo punto de serialización que aceptar, proponer y editar) y, si el
 * pedido dejó de estar ABIERTO, devuelve null sin tocar nada. Las PENDIENTE
 * salen del RETURNING del UPDATE siguiente, que ya ve todo lo commiteado.
 *
 * Las PENDIENTE pasan a CANCELADA con desenlace null (decisión 1a): no llevan
 * reseña y no cuentan para el cupo. Las RETIRADA y RECHAZADA no se tocan.
 */
export async function cancelarPedidoAbierto(
  tx: DbCierre,
  pedidoId: string,
  datos: { por: Rol; motivo: string | null; clienteId?: string },
): Promise<CierrePedidoAbierto | null> {
  const canceladoEn = new Date();
  const { count } = await tx.pedido.updateMany({
    where: {
      id: pedidoId,
      estado: EstadoPedido.ABIERTO,
      ...(datos.clienteId && { clienteId: datos.clienteId }),
    },
    data: {
      estado: EstadoPedido.CANCELADO,
      canceladoPor: datos.por,
      motivoCancelacion: datos.motivo,
      canceladoEn,
    },
  });
  if (count === 0) return null;

  const propuestas = await tx.propuesta.updateManyAndReturn({
    where: { pedidoId, estado: EstadoPropuesta.PENDIENTE },
    data: { estado: EstadoPropuesta.CANCELADA },
    select: { id: true, especialistaId: true },
  });
  const solicitudes = await cancelarSolicitudRubroPendiente(tx, pedidoId);

  return {
    propuestas,
    especialistas: [...new Set(propuestas.map((p) => p.especialistaId))],
    solicitudRubroCancelada: solicitudes[0]?.id ?? null,
    canceladoEn,
  };
}
