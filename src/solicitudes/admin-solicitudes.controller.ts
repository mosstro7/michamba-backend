import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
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
  ListarSolicitudesAdminDto,
  RechazarSolicitudDto,
} from './dto/solicitudes.dto';
import { SolicitudesService } from './solicitudes.service';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Rol.ADMIN)
@Controller('admin/solicitudes')
export class AdminSolicitudesController {
  constructor(private readonly solicitudes: SolicitudesService) {}

  @Get()
  @ApiOperation({
    summary:
      'Cola de solicitudes de cambio (default PENDIENTE, más vieja primero), con solicitante, pedido, nombres de categorías y, en oficios, agrega/quita',
  })
  listar(@Query() query: ListarSolicitudesAdminDto) {
    return this.solicitudes.listarAdmin(query.estado, query.tipo);
  }

  @Patch(':id/aprobar')
  @ApiOperation({
    summary:
      'Aprobar y aplicar el cambio en la misma transacción. 409 si ya no está pendiente o, en rubro, PEDIDO_NO_ABIERTO',
  })
  aprobar(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.solicitudes.aprobar(user.id, id);
  }

  @Patch(':id/rechazar')
  @ApiOperation({ summary: 'Rechazar con motivo (obligatorio)' })
  rechazar(
    @Param('id') id: string,
    @Body() dto: RechazarSolicitudDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.solicitudes.rechazar(user.id, id, dto.motivo);
  }
}
