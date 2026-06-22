import { Module } from '@nestjs/common';
import { EspecialistasController } from './especialistas.controller';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

@Module({
  controllers: [UsersController, EspecialistasController],
  providers: [UsersService],
})
export class UsersModule {}
