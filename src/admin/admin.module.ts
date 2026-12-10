import { Module } from '@nestjs/common';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AdminPedidosService } from './admin-pedidos.service';
import { AdminCalificacionesService } from './admin-calificaciones.service';
import { FotosModule } from '../fotos/fotos.module';

@Module({
  imports: [FotosModule],
  controllers: [AdminController],
  providers: [AdminService, AdminPedidosService, AdminCalificacionesService],
})
export class AdminModule {}
