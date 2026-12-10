import { Module } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { FotosModule } from '../fotos/fotos.module';

@Module({
  imports: [FotosModule],
  controllers: [OrdersController],
  providers: [OrdersService],
})
export class OrdersModule {}
