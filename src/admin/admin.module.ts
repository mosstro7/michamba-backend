import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminPedidosService } from './admin-pedidos.service';
import { AdminCalificacionesService } from './admin-calificaciones.service';

@Module({
  controllers: [AdminController],
  providers: [AdminService, AdminPedidosService, AdminCalificacionesService],
})
export class AdminModule {}
