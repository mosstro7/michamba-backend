/*
  Warnings:

  - Added the required column `titulo` to the `pedidos` table without a default value. This is not possible if the table is not empty.

*/
-- AlterTable
ALTER TABLE "pedidos" ADD COLUMN     "titulo" TEXT NOT NULL;
