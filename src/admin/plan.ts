import {
  EstadoSolicitud,
  Plan,
  Prisma,
  Rol,
  TipoSolicitud,
} from '@prisma/client';
import { registroAuditoria } from '../auditoria/auditoria';

/**
 * Tanda Q: aplica un plan a un especialista dentro de una transacción. Lo usan
 * PATCH /admin/usuarios/:id/plan y la aprobación de una solicitud CAMBIO_PLAN,
 * así la auditoría es idéntica por los dos caminos.
 *
 * Sin fila de perfil = GRATUITO, mismo criterio que calcularCupo. Pasar al
 * mismo plan no es un cambio y no se registra (decisión 4a de la Tanda I).
 * `extra` se suma a la metadata de PLAN_CAMBIADO.
 */
export async function aplicarPlan(
  tx: Prisma.TransactionClient,
  adminId: string,
  usuarioId: string,
  plan: Plan,
  extra: Record<string, unknown> = {},
) {
  const anterior = await tx.perfilEspecialista.findUnique({
    where: { usuarioId },
    select: { plan: true },
  });
  const de = anterior?.plan ?? Plan.GRATUITO;

  const perfil = await tx.perfilEspecialista.upsert({
    where: { usuarioId },
    create: { usuarioId, plan },
    update: { plan },
    select: { usuarioId: true, plan: true },
  });
  if (de !== plan) {
    await registroAuditoria(tx, {
      actor: { id: adminId, rol: Rol.ADMIN },
      accion: 'PLAN_CAMBIADO',
      entidad: 'USUARIO',
      entidadId: usuarioId,
      metadata: { de, a: plan, ...extra },
    });
  }
  return { id: perfil.usuarioId, plan: perfil.plan, de };
}

/**
 * Cancela la solicitud CAMBIO_PLAN PENDIENTE del especialista (0 o 1, por el
 * índice único parcial). Devuelve la operación sin ejecutarla para usarla
 * dentro de una transacción; al ejecutarse devuelve los ids cancelados.
 */
export function cancelarSolicitudPlanPendiente(
  tx: Pick<Prisma.TransactionClient, 'solicitudCambio'>,
  usuarioId: string,
) {
  return tx.solicitudCambio.updateManyAndReturn({
    where: {
      solicitanteId: usuarioId,
      tipo: TipoSolicitud.CAMBIO_PLAN,
      estado: EstadoSolicitud.PENDIENTE,
    },
    data: { estado: EstadoSolicitud.CANCELADA },
    select: { id: true },
  });
}
