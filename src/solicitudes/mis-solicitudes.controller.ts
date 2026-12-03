import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Rol } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import {
  CrearSolicitudDto,
  ListarMisSolicitudesDto,
} from './dto/solicitudes.dto';
import { SolicitudesService } from './solicitudes.service';

@ApiTags('Solicitudes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Rol.CLIENTE, Rol.ESPECIALISTA)
@Controller('solicitudes')
export class MisSolicitudesController {
  constructor(private readonly solicitudes: SolicitudesService) {}

  @Post()
  @ApiOperation({
    summary:
      'Pedir un cambio que aprueba el admin. CAMBIO_RUBRO_PEDIDO { pedidoId, categoriaId } (CLIENTE dueño, pedido ABIERTO) o CAMBIO_OFICIOS { categoriaIds } (ESPECIALISTA con oficios ya cargados; lista completa, no vacía). 409 SOLICITUD_PENDIENTE si ya hay una',
  })
  crear(
    @Body() dto: CrearSolicitudDto,
    @CurrentUser() user: { id: string; rol: Rol },
  ) {
    return this.solicitudes.crear(user.id, user.rol, dto);
  }

  @Get('mine')
  @ApiOperation({
    summary:
      'Mis solicitudes (más nuevas primero), con nombres de categorías y el pedido si corresponde',
  })
  mias(
    @Query() query: ListarMisSolicitudesDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.solicitudes.listarMias(user.id, query.estado);
  }

  @Patch(':id/cancelar')
  @ApiOperation({ summary: 'Cancelar una solicitud propia PENDIENTE' })
  cancelar(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.solicitudes.cancelar(user.id, id);
  }
}
