import { Controller, Get, Param } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { UsersService } from './users.service';

@ApiTags('Especialistas')
@Controller('especialistas')
export class EspecialistasController {
  constructor(private readonly usersService: UsersService) {}

  @Get(':id/perfil')
  @ApiOperation({
    summary: 'Perfil público de especialista con calificaciones',
  })
  getEspecialistaPerfil(@Param('id') id: string) {
    return this.usersService.getEspecialistaPerfil(id);
  }
}
