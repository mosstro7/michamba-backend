-- AddColumn (nullable first to allow backfill)
ALTER TABLE "chats" ADD COLUMN "clienteId" TEXT;
ALTER TABLE "chats" ADD COLUMN "especialistaId" TEXT;

-- Backfill existing chats from their pedido and accepted proposal
UPDATE "chats" c
SET "clienteId" = p."clienteId"
FROM "pedidos" p
WHERE c."pedidoId" = p."id";

UPDATE "chats" c
SET "especialistaId" = pr."especialistaId"
FROM "propuestas" pr
WHERE pr."pedidoId" = c."pedidoId"
  AND pr."estado" = 'ACEPTADA';

-- Make columns required
ALTER TABLE "chats" ALTER COLUMN "clienteId" SET NOT NULL;
ALTER TABLE "chats" ALTER COLUMN "especialistaId" SET NOT NULL;

-- DropIndex (old single-pedido constraint)
DROP INDEX "chats_pedidoId_key";

-- CreateIndex (one chat per pedido/especialista pair)
CREATE UNIQUE INDEX "chats_pedidoId_especialistaId_key" ON "chats"("pedidoId", "especialistaId");

-- AddForeignKey
ALTER TABLE "chats" ADD CONSTRAINT "chats_clienteId_fkey" FOREIGN KEY ("clienteId") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chats" ADD CONSTRAINT "chats_especialistaId_fkey" FOREIGN KEY ("especialistaId") REFERENCES "usuarios"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
