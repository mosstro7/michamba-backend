-- Tanda R, migración 2 (cierre). Se aplica recién cuando están en producción
-- el backend de la Tanda R Y el frontend que tolera 'CANCELADA' y consume los
-- campos nuevos (orden acordado en R-01, regla 14, corregido en R-03).
--
-- 1. Relleno idempotente: entre la migración 1 y el deploy del backend nuevo,
--    el código viejo pudo crear calificaciones sin propuestaId (finalizar) o
--    dejar propuestas ACEPTADA sin desenlace (finalizar y cancelar). Mismo
--    criterio que la migración 1; si no hay filas así, no hace nada.
-- 2. Las propuestas ACEPTADA de pedidos CANCELADO pasan a CANCELADA, como hace
--    hoy el código al cancelar (en producción al 05/12: las 7 históricas).
-- 3. propuestaId pasa a NOT NULL y se sacan los defaults de direccion y
--    desenlace: desde ahora el código los manda siempre.
--
-- El ALTER TABLE lo generó `prisma migrate diff --from-schema-datasource`; los
-- UPDATE y los comentarios están agregados a mano.

-- Relleno (idempotente): calificaciones del código viejo sin propuesta.
UPDATE "calificaciones" c SET "propuestaId" = pr."id"
  FROM "propuestas" pr
 WHERE c."propuestaId" IS NULL
   AND pr."pedidoId" = c."pedidoId"
   AND pr."especialistaId" = c."especialistaId"
   AND pr."estado" = 'ACEPTADA';

-- Relleno (idempotente): desenlace de relaciones aceptadas que terminaron con el código viejo.
UPDATE "propuestas" pr SET "desenlace" = 'FINALIZADO', "desenlaceEn" = p."updatedAt"
  FROM "pedidos" p
 WHERE p."id" = pr."pedidoId" AND p."estado" = 'FINALIZADO'
   AND pr."estado" = 'ACEPTADA' AND pr."desenlace" IS NULL;

UPDATE "propuestas" pr SET "desenlace" = 'CANCELADO_POR_CLIENTE', "desenlaceEn" = p."updatedAt"
  FROM "pedidos" p
 WHERE p."id" = pr."pedidoId" AND p."estado" = 'CANCELADO'
   AND pr."estado" = 'ACEPTADA' AND pr."desenlace" IS NULL;

-- Propuestas aceptadas de pedidos cancelados por el cliente → CANCELADA.
UPDATE "propuestas" pr SET "estado" = 'CANCELADA'
  FROM "pedidos" p
 WHERE p."id" = pr."pedidoId" AND p."estado" = 'CANCELADO'
   AND pr."estado" = 'ACEPTADA';

-- AlterTable (generado por migrate diff). Si quedara alguna calificación sin
-- propuesta, el SET NOT NULL falla y la migración entera se revierte.
ALTER TABLE "calificaciones" ALTER COLUMN "desenlace" DROP DEFAULT,
ALTER COLUMN "direccion" DROP DEFAULT,
ALTER COLUMN "propuestaId" SET NOT NULL;
