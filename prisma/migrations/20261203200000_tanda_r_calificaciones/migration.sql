-- Tanda R, migración 1 (aditiva): reseñas en las dos direcciones.
-- Convive con el código anterior: las columnas nuevas son nullables o tienen
-- default, y el valor 'CANCELADA' recién se usa con el código nuevo. La
-- migración 2 pasa calificaciones.propuestaId a NOT NULL, saca los defaults y
-- corrige las propuestas ACEPTADA de pedidos CANCELADO.

-- CreateEnum
CREATE TYPE "DireccionCalificacion" AS ENUM ('CLIENTE_A_ESPECIALISTA', 'ESPECIALISTA_A_CLIENTE');

-- CreateEnum
CREATE TYPE "DesenlaceTrabajo" AS ENUM ('FINALIZADO', 'CANCELADO_POR_CLIENTE', 'ESPECIALISTA_SE_RETIRO');

-- AlterEnum (no se usa en esta migración: PostgreSQL no deja usar el valor nuevo en la misma transacción)
ALTER TYPE "EstadoPropuesta" ADD VALUE 'CANCELADA';

-- DropIndex (una calificación por pedido → una por propuesta y dirección)
DROP INDEX "calificaciones_pedidoId_key";

-- AlterTable
ALTER TABLE "calificaciones" ADD COLUMN     "desenlace" "DesenlaceTrabajo" NOT NULL DEFAULT 'FINALIZADO',
ADD COLUMN     "direccion" "DireccionCalificacion" NOT NULL DEFAULT 'CLIENTE_A_ESPECIALISTA',
ADD COLUMN     "propuestaId" TEXT,
ALTER COLUMN "comentario" DROP NOT NULL;

-- AlterTable
ALTER TABLE "propuestas" ADD COLUMN     "desenlace" "DesenlaceTrabajo",
ADD COLUMN     "desenlaceEn" TIMESTAMP(3);

-- Relleno: las calificaciones existentes son todas cliente→especialista de
-- pedidos FINALIZADO, con una única propuesta ACEPTADA del mismo especialista.
UPDATE "calificaciones" c SET "propuestaId" = pr."id"
  FROM "propuestas" pr
 WHERE pr."pedidoId" = c."pedidoId"
   AND pr."especialistaId" = c."especialistaId"
   AND pr."estado" = 'ACEPTADA';

-- Relleno: desenlace de las relaciones aceptadas que ya terminaron.
UPDATE "propuestas" pr SET "desenlace" = 'FINALIZADO', "desenlaceEn" = p."updatedAt"
  FROM "pedidos" p
 WHERE p."id" = pr."pedidoId" AND p."estado" = 'FINALIZADO' AND pr."estado" = 'ACEPTADA';

UPDATE "propuestas" pr SET "desenlace" = 'CANCELADO_POR_CLIENTE', "desenlaceEn" = p."updatedAt"
  FROM "pedidos" p
 WHERE p."id" = pr."pedidoId" AND p."estado" = 'CANCELADO' AND pr."estado" = 'ACEPTADA';

-- CreateIndex
CREATE INDEX "calificaciones_pedidoId_idx" ON "calificaciones"("pedidoId");

-- CreateIndex
CREATE INDEX "calificaciones_especialistaId_direccion_idx" ON "calificaciones"("especialistaId", "direccion");

-- CreateIndex
CREATE INDEX "calificaciones_clienteId_direccion_idx" ON "calificaciones"("clienteId", "direccion");

-- CreateIndex
CREATE UNIQUE INDEX "calificaciones_propuestaId_direccion_key" ON "calificaciones"("propuestaId", "direccion");

-- AddForeignKey
ALTER TABLE "calificaciones" ADD CONSTRAINT "calificaciones_propuestaId_fkey" FOREIGN KEY ("propuestaId") REFERENCES "propuestas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
