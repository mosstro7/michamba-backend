-- Tanda K: período mensual de Premium y cancelación por el especialista.
-- Aditiva: 3 columnas nullable; el código anterior sigue funcionando.

-- AlterTable
ALTER TABLE "perfiles_especialistas" ADD COLUMN     "premiumCanceladoEn" TIMESTAMP(3),
ADD COLUMN     "premiumDesde" TIMESTAMP(3),
ADD COLUMN     "premiumHasta" TIMESTAMP(3);

-- Backfill: el ancla del período de los PREMIUM actuales es su último
-- PLAN_CAMBIADO a PREMIUM en la auditoría (solo se lee; el trigger de
-- inmutabilidad no interviene). Si no hay registro, ahora.
UPDATE "perfiles_especialistas" p
SET "premiumDesde" = COALESCE(
  (SELECT max(r."createdAt") FROM "registros_auditoria" r
    WHERE r.accion = 'PLAN_CAMBIADO' AND r.entidad = 'USUARIO'
      AND r."entidadId" = p."usuarioId"
      AND r.metadata->>'a' = 'PREMIUM'),
  now())
WHERE p.plan = 'PREMIUM' AND p."premiumDesde" IS NULL;
