-- Tanda S2: tipo de trabajo del pedido (chip del catálogo del front).
-- Aditiva: costoAproximado queda sin usar y no se borra.

-- AlterTable
ALTER TABLE "pedidos" ADD COLUMN     "tipoTrabajo" TEXT;

-- CreateIndex
CREATE INDEX "pedidos_categoriaId_tipoTrabajo_idx" ON "pedidos"("categoriaId", "tipoTrabajo");
