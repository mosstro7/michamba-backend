import { Module } from '@nestjs/common';
import { PremiumController } from '../planes/premium.controller';
import { PremiumService } from '../planes/premium.service';
import { EspecialistasController } from './especialistas.controller';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  controllers: [UsersController, EspecialistasController, PremiumController],
  providers: [UsersService, PremiumService],
})
export class UsersModule {}
