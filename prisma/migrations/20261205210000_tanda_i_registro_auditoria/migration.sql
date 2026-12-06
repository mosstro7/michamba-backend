-- Tanda I: registro de auditoría append-only.
-- La tabla y los índices los genera `prisma migrate diff`; la función y los
-- triggers se agregan a mano (Prisma no modela triggers y migrate diff no los toca).

-- CreateTable
CREATE TABLE "registros_auditoria" (
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "actorRol" "Rol",
    "accion" TEXT NOT NULL,
    "entidad" TEXT NOT NULL,
    "entidadId" TEXT,
    "pedidoId" TEXT,
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registros_auditoria_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "registros_auditoria_createdAt_id_idx" ON "registros_auditoria"("createdAt", "id");

-- CreateIndex
CREATE INDEX "registros_auditoria_actorId_createdAt_idx" ON "registros_auditoria"("actorId", "createdAt");

-- CreateIndex
CREATE INDEX "registros_auditoria_entidad_entidadId_idx" ON "registros_auditoria"("entidad", "entidadId");

-- CreateIndex
CREATE INDEX "registros_auditoria_pedidoId_createdAt_idx" ON "registros_auditoria"("pedidoId", "createdAt");

-- Append-only. La app se conecta como superusuario, así que REVOKE no sirve;
-- un trigger BEFORE frena también a un superusuario (salvo que alguien lo
-- desactive a propósito). Protege contra errores de la app, no contra quien
-- administra la base.
CREATE FUNCTION registros_auditoria_inmutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  -- UPDATE nunca se permite, ni siquiera con la válvula.
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'registros_auditoria es append-only (UPDATE no permitido)';
  END IF;
  -- Válvula para la limpieza de cuentas de prueba: solo con
  -- SET LOCAL michamba.purga_auditoria = 'on' dentro de una transacción.
  IF current_setting('michamba.purga_auditoria', true) = 'on' THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    RETURN NULL; -- TRUNCATE (trigger de sentencia): el valor se ignora
  END IF;
  RAISE EXCEPTION 'registros_auditoria es append-only (% no permitido)', TG_OP;
END;
$$;

CREATE TRIGGER registros_auditoria_sin_update_delete
  BEFORE UPDATE OR DELETE ON "registros_auditoria"
  FOR EACH ROW EXECUTE FUNCTION registros_auditoria_inmutable();

CREATE TRIGGER registros_auditoria_sin_truncate
  BEFORE TRUNCATE ON "registros_auditoria"
  FOR EACH STATEMENT EXECUTE FUNCTION registros_auditoria_inmutable();
