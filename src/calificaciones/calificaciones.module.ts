import { Module } from '@nestjs/common';
import {
  CalificacionesController,
  ClientesCalificacionesController,
} from './calificaciones.controller';
import { CalificacionesService } from './calificaciones.service';

@Module({
  controllers: [CalificacionesController, ClientesCalificacionesController],
  providers: [CalificacionesService],
})
export class CalificacionesModule {}
