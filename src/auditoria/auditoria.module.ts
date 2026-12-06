import { Module } from '@nestjs/common';
import { AuditoriaController } from './auditoria.controller';
import { AuditoriaService } from './auditoria.service';

// Solo las lecturas del admin. Para escribir, los servicios importan
// registroAuditoria (src/auditoria/auditoria.ts) como función: no inyectan nada.
@Module({
  controllers: [AuditoriaController],
  providers: [AuditoriaService],
})
export class AuditoriaModule {}
