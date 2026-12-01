-- CreateEnum
CREATE TYPE "TipoAdjunto" AS ENUM ('DNI', 'MATRICULA', 'CERTIFICADO', 'OTRO');

-- CreateEnum
CREATE TYPE "EstadoVerificacion" AS ENUM ('PENDIENTE', 'APROBADO', 'RECHAZADO');

-- AlterTable
ALTER TABLE "usuarios" ADD COLUMN     "fotoPublicId" TEXT,
ADD COLUMN     "fotoUrl" TEXT;

-- CreateTable
CREATE TABLE "adjuntos_verificacion" (
    "id" TEXT NOT NULL,
    "usuarioId" TEXT NOT NULL,
    "tipo" "TipoAdjunto" NOT NULL,
    "publicId" TEXT NOT NULL,
    "resourceType" TEXT NOT NULL,
    "formato" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "nombreOriginal" TEXT,
    "estado" "EstadoVerificacion" NOT NULL DEFAULT 'PENDIENTE',
    "motivoRechazo" TEXT,
    "revisadoPorId" TEXT,
    "revisadoEn" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "adjuntos_verificacion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "adjuntos_verificacion_publicId_key" ON "adjuntos_verificacion"("publicId");

-- CreateIndex
CREATE INDEX "adjuntos_verificacion_usuarioId_idx" ON "adjuntos_verificacion"("usuarioId");

-- CreateIndex
CREATE INDEX "adjuntos_verificacion_estado_idx" ON "adjuntos_verificacion"("estado");

-- AddForeignKey
ALTER TABLE "adjuntos_verificacion" ADD CONSTRAINT "adjuntos_verificacion_usuarioId_fkey" FOREIGN KEY ("usuarioId") REFERENCES "usuarios"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Datos (agregado a mano, Tanda G)
-- ---------------------------------------------------------------------------

-- a) Rubros nuevos del catálogo (quedan 14). Idempotente por nombre.
--    Categoria.id es un cuid que genera Prisma; acá se usa gen_random_uuid()::text
--    (nativo desde Postgres 13; producción es 18.6). Es TEXT, así que convive con los cuid.
INSERT INTO "categorias" ("id", "nombre")
VALUES
  (gen_random_uuid()::text, 'Gas'),
  (gen_random_uuid()::text, 'Albañilería'),
  (gen_random_uuid()::text, 'Cerrajería'),
  (gen_random_uuid()::text, 'Aire acondicionado'),
  (gen_random_uuid()::text, 'Herrería'),
  (gen_random_uuid()::text, 'Techos e impermeabilización')
ON CONFLICT ("nombre") DO NOTHING;

-- b) Oficios: mapea PerfilEspecialista.especialidad (texto libre) a EspecialistaCategoria.
--    No borra ni modifica especialidad; lo que no matchea queda como está.
INSERT INTO "especialistas_categorias" ("especialistaId", "categoriaId")
SELECT p."id", c."id"
FROM "perfiles_especialistas" p
JOIN (VALUES
  ('carpintero', 'Carpintería'), ('carpinteria', 'Carpintería'),
  ('plomero', 'Plomería'), ('plomeria', 'Plomería'),
  ('gasista', 'Gas'), ('gas', 'Gas'),
  ('electricista', 'Electricidad'), ('electricidad', 'Electricidad'),
  ('pintor', 'Pintura'), ('pintura', 'Pintura'),
  ('jardinero', 'Jardinería'), ('jardineria', 'Jardinería'),
  ('limpieza', 'Limpieza'),
  ('mudanzas', 'Mudanzas'), ('fletero', 'Mudanzas'),
  ('tecnico en computacion', 'Computación'), ('computacion', 'Computación'),
  ('albanil', 'Albañilería'), ('albañil', 'Albañilería'),
  ('albanileria', 'Albañilería'), ('albañileria', 'Albañilería'),
  ('cerrajero', 'Cerrajería'), ('cerrajeria', 'Cerrajería'),
  ('herrero', 'Herrería'), ('herreria', 'Herrería'),
  ('techista', 'Techos e impermeabilización'),
  ('refrigeracion', 'Aire acondicionado'), ('aire acondicionado', 'Aire acondicionado')
) AS m(clave, categoria)
  ON translate(lower(trim(p."especialidad")), 'áéíóúü', 'aeiouu') = m.clave
JOIN "categorias" c ON c."nombre" = m.categoria
ON CONFLICT DO NOTHING;
