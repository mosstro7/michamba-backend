import { Body, Controller, Get, Patch, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Rol } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { UpdateMeDto } from './dto/update-me.dto';
import { UsersService } from './users.service';

@ApiTags('Usuarios')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('usuarios')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Ver perfil propio completo (incluye telefono)' })
  getMe(@CurrentUser() user: { id: string }) {
    return this.usersService.getMe(user.id);
  }

  @Patch('me')
  @ApiOperation({
    summary:
      'Actualizar perfil propio (telefono, barrio, descripcion, especialidad, experiencia, categoriaIds). Devuelve lo mismo que GET /usuarios/me',
  })
  updateMe(
    @Body() dto: UpdateMeDto,
    @CurrentUser() user: { id: string; rol: Rol },
  ) {
    return this.usersService.updateMe(user.id, user.rol, dto);
  }
}
