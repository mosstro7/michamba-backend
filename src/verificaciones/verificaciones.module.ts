import { Module } from '@nestjs/common';
import { MisVerificacionesController } from './mis-verificaciones.controller';
import { VerificacionesService } from './verificaciones.service';

@Module({
  controllers: [MisVerificacionesController],
  providers: [VerificacionesService],
})
export class VerificacionesModule {}
