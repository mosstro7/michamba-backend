import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ThrottlerModule } from '@nestjs/throttler';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { OrdersModule } from './orders/orders.module';
import { ProposalsModule } from './proposals/proposals.module';
import { ChatModule } from './chat/chat.module';
import { NotificationsModule } from './notifications/notifications.module';
import { AdminModule } from './admin/admin.module';
import { CategoriesModule } from './categories/categories.module';
import { FilesModule } from './files/files.module';
import { ReportsModule } from './reports/reports.module';
import { RealtimeModule } from './realtime/realtime.module';
import { CloudinaryModule } from './cloudinary/cloudinary.module';
import { VerificacionesModule } from './verificaciones/verificaciones.module';
import { SolicitudesModule } from './solicitudes/solicitudes.module';
import { CalificacionesModule } from './calificaciones/calificaciones.module';
import { AuditoriaModule } from './auditoria/auditoria.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 10 }]),
    PrismaModule,
    CloudinaryModule,
    RealtimeModule,
    AuthModule,
    UsersModule,
    OrdersModule,
    ProposalsModule,
    ChatModule,
    NotificationsModule,
    AdminModule,
    CategoriesModule,
    FilesModule,
    ReportsModule,
    VerificacionesModule,
    SolicitudesModule,
    CalificacionesModule,
    AuditoriaModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
