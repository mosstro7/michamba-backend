-- Tanda Q (1 de 2): fotos de pedidos, ocultar reseñas y solicitud de plan.
-- Todo aditivo. El valor CAMBIO_PLAN se agrega acá y se usa recién en la
-- migración siguiente (PostgreSQL no deja usar un valor de enum nuevo en la
-- misma transacción en que se agrega).

-- CreateEnum
CREATE TYPE "EstadoFoto" AS ENUM ('VISIBLE', 'RECHAZADA');

-- AlterEnum
ALTER TYPE "TipoSolicitud" ADD VALUE 'CAMBIO_PLAN';

-- AlterTable
ALTER TABLE "calificaciones" ADD COLUMN     "motivoOcultamiento" TEXT,
ADD COLUMN     "ocultaEn" TIMESTAMP(3),
ADD COLUMN     "ocultaPorId" TEXT;

-- AlterTable
ALTER TABLE "solicitudes_cambio" ADD COLUMN     "planPropuesto" "Plan";

-- CreateTable
CREATE TABLE "fotos" (
    "id" TEXT NOT NULL,
    "pedidoId" TEXT NOT NULL,
    "subidaPorId" TEXT NOT NULL,
    "publicId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "formato" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "ancho" INTEGER NOT NULL,
    "alto" INTEGER NOT NULL,
    "estado" "EstadoFoto" NOT NULL DEFAULT 'VISIBLE',
    "motivoModeracion" TEXT,
    "moderadaPorId" TEXT,
    "moderadaEn" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fotos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fotos_publicId_key" ON "fotos"("publicId");

-- CreateIndex
CREATE INDEX "fotos_pedidoId_estado_idx" ON "fotos"("pedidoId", "estado");

-- CreateIndex
CREATE INDEX "fotos_estado_createdAt_idx" ON "fotos"("estado", "createdAt");

-- AddForeignKey
ALTER TABLE "fotos" ADD CONSTRAINT "fotos_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "pedidos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fotos" ADD CONSTRAINT "fotos_subidaPorId_fkey" FOREIGN KEY ("subidaPorId") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
