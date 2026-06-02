-- CreateTable
CREATE TABLE "propuestas_versiones" (
    "id" TEXT NOT NULL,
    "propuestaId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "precio" DOUBLE PRECISION NOT NULL,
    "mensaje" TEXT NOT NULL,
    "creadoEn" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "propuestas_versiones_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "propuestas_versiones" ADD CONSTRAINT "propuestas_versiones_propuestaId_fkey" FOREIGN KEY ("propuestaId") REFERENCES "propuestas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
