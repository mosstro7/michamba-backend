-- Tanda P: quién canceló un pedido, por qué y cuándo.
-- canceladoPor = CLIENTE (cancela) o ADMIN (da de baja). Columnas nullable:
-- aditiva, se puede deployar antes que el backend y el frontend.

-- AlterTable
ALTER TABLE "pedidos" ADD COLUMN     "canceladoEn" TIMESTAMP(3),
ADD COLUMN     "canceladoPor" "Rol",
ADD COLUMN     "motivoCancelacion" TEXT;

-- Relleno: hasta la Tanda P solo el cliente podía cancelar (con el pedido
-- EN_PROGRESO). El motivo nunca se guardó y la fecha no se conoce: quedan null.
UPDATE "pedidos" SET "canceladoPor" = 'CLIENTE' WHERE "estado" = 'CANCELADO';
