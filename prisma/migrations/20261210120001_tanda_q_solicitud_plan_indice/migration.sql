-- Tanda Q (2 de 2): una sola solicitud de plan PENDIENTE por especialista.
-- Índice único PARCIAL escrito a mano: Prisma no lo modela (ver el comentario
-- de SolicitudCambio en schema.prisma). Va en una migración aparte porque usa
-- el valor 'CAMBIO_PLAN', agregado en 20261210120000.
CREATE UNIQUE INDEX "solicitud_plan_pendiente_unica"
  ON "solicitudes_cambio"("solicitanteId")
  WHERE "estado" = 'PENDIENTE' AND "tipo" = 'CAMBIO_PLAN';
