-- AlterEnum
ALTER TYPE "EstadoPropuesta" ADD VALUE 'RETIRADA';

-- CreateTable
CREATE TABLE "reportes" (
    "id" TEXT NOT NULL,
    "chatId" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "motivo" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revisado" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "reportes_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "reportes" ADD CONSTRAINT "reportes_chatId_fkey" FOREIGN KEY ("chatId") REFERENCES "chats"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reportes" ADD CONSTRAINT "reportes_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;
