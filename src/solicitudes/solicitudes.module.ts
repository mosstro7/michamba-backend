import { Module } from '@nestjs/common';
import { AdminSolicitudesController } from './admin-solicitudes.controller';
import { MisSolicitudesController } from './mis-solicitudes.controller';
import { SolicitudesService } from './solicitudes.service';

@Module({
  controllers: [MisSolicitudesController, AdminSolicitudesController],
  providers: [SolicitudesService],
})
export class SolicitudesModule {}
