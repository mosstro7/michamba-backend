-- CreateEnum
CREATE TYPE "Plan" AS ENUM ('GRATUITO', 'PREMIUM');

-- AlterTable
ALTER TABLE "perfiles_especialistas" ADD COLUMN     "plan" "Plan" NOT NULL DEFAULT 'GRATUITO';
