-- CreateEnum
CREATE TYPE "TipoSolicitud" AS ENUM ('CAMBIO_RUBRO_PEDIDO', 'CAMBIO_OFICIOS');

-- CreateEnum
CREATE TYPE "EstadoSolicitud" AS ENUM ('PENDIENTE', 'APROBADA', 'RECHAZADA', 'CANCELADA');

-- CreateTable
CREATE TABLE "solicitudes_cambio" (
    "id" TEXT NOT NULL,
    "tipo" "TipoSolicitud" NOT NULL,
    "solicitanteId" TEXT NOT NULL,
    "pedidoId" TEXT,
    "categoriasActuales" TEXT[],
    "categoriasPropuestas" TEXT[],
    "motivo" TEXT,
    "estado" "EstadoSolicitud" NOT NULL DEFAULT 'PENDIENTE',
    "motivoRechazo" TEXT,
    "revisadoPorId" TEXT,
    "revisadoEn" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "solicitudes_cambio_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "solicitudes_cambio_estado_createdAt_idx" ON "solicitudes_cambio"("estado", "createdAt");

-- CreateIndex
CREATE INDEX "solicitudes_cambio_solicitanteId_idx" ON "solicitudes_cambio"("solicitanteId");

-- AddForeignKey
ALTER TABLE "solicitudes_cambio" ADD CONSTRAINT "solicitudes_cambio_solicitanteId_fkey" FOREIGN KEY ("solicitanteId") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "solicitudes_cambio" ADD CONSTRAINT "solicitudes_cambio_pedidoId_fkey" FOREIGN KEY ("pedidoId") REFERENCES "pedidos"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------
-- Agregado a mano (Prisma no modela índices parciales; ver el comentario sobre
-- el modelo SolicitudCambio en schema.prisma). Una sola solicitud PENDIENTE por
-- pedido (cambio de rubro) y por especialista (cambio de oficios).
-- Cualquier `prisma migrate diff` futuro va a proponer DROP INDEX de estos dos:
-- sacar esas líneas a mano.
-- ---------------------------------------------------------------------------

-- CreateIndex (parcial, a mano)
CREATE UNIQUE INDEX "solicitud_rubro_pendiente_unica" ON "solicitudes_cambio"("pedidoId") WHERE "estado" = 'PENDIENTE' AND "tipo" = 'CAMBIO_RUBRO_PEDIDO';

-- CreateIndex (parcial, a mano)
CREATE UNIQUE INDEX "solicitud_oficios_pendiente_unica" ON "solicitudes_cambio"("solicitanteId") WHERE "estado" = 'PENDIENTE' AND "tipo" = 'CAMBIO_OFICIOS';