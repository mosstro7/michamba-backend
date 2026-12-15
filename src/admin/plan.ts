import {
  EstadoSolicitud,
  Plan,
  Prisma,
  Rol,
  TipoSolicitud,
} from '@prisma/client';
import { registroAuditoria } from '../auditoria/auditoria';
import {
  asentarVencimiento,
  PERFIL_PLAN_SELECT,
  planEfectivo,
  premiumCancelado,
} from '../planes/plan-efectivo';

/**
 * Tanda Q: aplica un plan a un especialista dentro de una transacción. Lo usan
 * PATCH /admin/usuarios/:id/plan y la aprobación de una solicitud CAMBIO_PLAN,
 * así la auditoría es idéntica por los dos caminos.
 *
 * Sin fila de perfil = GRATUITO, mismo criterio que calcularCupo. Pasar al
 * mismo plan no es un cambio y no se registra (decisión 4a de la Tanda I).
 * `extra` se suma a la metadata de PLAN_CAMBIADO.
 *
 * Tanda K:
 * - primero asienta un vencimiento pendiente, así `de` es el plan real;
 * - a PREMIUM: premiumDesde = ahora (empieza un período nuevo) y se limpia la
 *   cancelación. Un PREMIUM con cancelación pendiente que el admin vuelve a
 *   poner en PREMIUM SÍ cuenta como cambio (decisión de Juan en el K-02);
 * - a GRATUITO: se limpia la cancelación y premiumHasta = ahora, para que el
 *   cupo cuente desde el fin (opción B);
 * - si había una cancelación, PLAN_CAMBIADO lleva cancelacionLimpiada: true.
 */
export async function aplicarPlan(
  tx: Prisma.TransactionClient,
  adminId: string,
  usuarioId: string,
  plan: Plan,
  extra: Record<string, unknown> = {},
  ahora: Date = new Date(),
) {
  await asentarVencimiento(tx, usuarioId, ahora);
  const anterior = await tx.perfilEspecialista.findUnique({
    where: { usuarioId },
    select: PERFIL_PLAN_SELECT,
  });
  const de = planEfectivo(anterior, ahora);
  const cancelacionLimpiada = premiumCancelado(anterior, ahora);
  const cambia = de !== plan || cancelacionLimpiada;

  const fechas = !cambia
    ? {}
    : plan === Plan.PREMIUM
      ? { premiumDesde: ahora, premiumCanceladoEn: null, premiumHasta: null }
      : { premiumCanceladoEn: null, premiumHasta: ahora };
  const perfil = await tx.perfilEspecialista.upsert({
    where: { usuarioId },
    create: { usuarioId, plan, ...fechas },
    update: { plan, ...fechas },
    select: { usuarioId: true, plan: true },
  });
  if (cambia) {
    await registroAuditoria(tx, {
      actor: { id: adminId, rol: Rol.ADMIN },
      accion: 'PLAN_CAMBIADO',
      entidad: 'USUARIO',
      entidadId: usuarioId,
      metadata: {
        de,
        a: plan,
        ...(cancelacionLimpiada && { cancelacionLimpiada: true }),
        ...(extra as Prisma.InputJsonObject),
      },
    });
  }
  return { id: perfil.usuarioId, plan: perfil.plan, de, cambia };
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
