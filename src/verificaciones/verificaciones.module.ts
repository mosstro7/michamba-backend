import { Module } from '@nestjs/common';
import { AdminVerificacionesController } from './admin-verificaciones.controller';
import { MisVerificacionesController } from './mis-verificaciones.controller';
import { VerificacionesService } from './verificaciones.service';

@Module({
  controllers: [MisVerificacionesController, AdminVerificacionesController],
  providers: [VerificacionesService],
})
export class VerificacionesModule {}
