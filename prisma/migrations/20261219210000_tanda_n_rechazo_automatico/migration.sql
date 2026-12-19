-- Tanda N: marca de las propuestas rechazadas automáticamente al aceptar otra.
-- Aditiva: el código anterior la ignora.

-- AlterTable
ALTER TABLE "propuestas" ADD COLUMN     "rechazoAutomatico" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: las que figuran en rechazadasAutomaticas (array de ids de
-- propuesta) de un registro PROPUESTA_ACEPTADA del mismo pedido y siguen
-- RECHAZADA. Las rechazadas a mano no están en esa lista y quedan en false.
UPDATE "propuestas" p
SET "rechazoAutomatico" = true
WHERE p."estado" = 'RECHAZADA'
  AND p."desenlace" IS NULL
  AND EXISTS (
    SELECT 1
    FROM "registros_auditoria" r
    WHERE r."accion" = 'PROPUESTA_ACEPTADA'
      AND r."pedidoId" = p."pedidoId"
      AND r."metadata" -> 'rechazadasAutomaticas' @> to_jsonb(p."id")
  );
