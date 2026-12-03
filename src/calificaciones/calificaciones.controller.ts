import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Rol } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CalificacionesService } from './calificaciones.service';
import { CrearCalificacionDto } from './dto/crear-calificacion.dto';

@ApiTags('Calificaciones')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('calificaciones')
export class CalificacionesController {
  constructor(private readonly calificaciones: CalificacionesService) {}

  @Post()
  @Roles(Rol.CLIENTE, Rol.ESPECIALISTA)
  @ApiOperation({
    summary:
      'Reseñar un trabajo terminado { propuestaId, puntuacion 1-5, comentario? }. La dirección sale del rol. 409 CALIFICACION_NO_DISPONIBLE (sin desenlace) o CALIFICACION_DUPLICADA',
  })
  crear(
    @Body() dto: CrearCalificacionDto,
    @CurrentUser() user: { id: string; rol: Rol },
  ) {
    return this.calificaciones.crear(user.id, user.rol, dto);
  }

  @Get('pendientes')
  @Roles(Rol.CLIENTE, Rol.ESPECIALISTA)
  @ApiOperation({
    summary:
      'Trabajos terminados que todavía no reseñé, con la contraparte y el chat',
  })
  pendientes(@CurrentUser() user: { id: string; rol: Rol }) {
    return this.calificaciones.pendientes(user.id, user.rol);
  }
}

@ApiTags('Calificaciones')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('clientes')
export class ClientesCalificacionesController {
  constructor(private readonly calificaciones: CalificacionesService) {}

  @Get(':id/calificaciones')
  @Roles(Rol.ESPECIALISTA, Rol.ADMIN)
  @ApiOperation({
    summary:
      'Reseñas que recibió un cliente (solo ESPECIALISTA y ADMIN; un CLIENTE recibe 403, aunque sea su id)',
  })
  deCliente(@Param('id') id: string) {
    return this.calificaciones.deCliente(id);
  }
}
