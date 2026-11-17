import { Global, Module } from '@nestjs/common';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';

// Global para que orders, proposals, reports y chat usen notify() sin importar
// el módulo. Solo depende de Prisma y Realtime (ambos globales): no hay ciclos.
@Global()
@Module({
  controllers: [NotificationsController],
  providers: [NotificationsService],
  exports: [NotificationsService],
})
export class NotificationsModule {}
