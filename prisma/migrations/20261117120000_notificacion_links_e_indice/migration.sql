-- AlterTable
ALTER TABLE "notificaciones" ADD COLUMN     "chatId" TEXT,
ADD COLUMN     "pedidoId" TEXT;

-- CreateIndex
CREATE INDEX "notificaciones_usuarioId_leido_createdAt_idx" ON "notificaciones"("usuarioId", "leido", "createdAt");

