import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Rol } from '@prisma/client';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AuditoriaService } from './auditoria.service';
import { ListarAuditoriaDto } from './dto/listar-auditoria.dto';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Rol.ADMIN)
@Controller('admin')
export class AuditoriaController {
  constructor(private readonly auditoria: AuditoriaService) {}

  @Get('auditoria')
  @ApiOperation({
    summary:
      'Registro de auditoría: { items, nextCursor }, más reciente primero. Filtros: accion (CSV), entidad, actorId, pedidoId, desde, hasta',
  })
  listar(@Query() query: ListarAuditoriaDto) {
    return this.auditoria.listar(query);
  }

  @Get('usuarios/:id/auditoria')
  @ApiOperation({
    summary:
      'Historial de un usuario: lo que hizo y lo que lo afectó (plan, baja, propuestas, documentos, solicitudes, reportes)',
  })
  deUsuario(@Param('id') id: string, @Query() query: ListarAuditoriaDto) {
    return this.auditoria.deUsuario(id, query);
  }

  @Get('pedidos/:id/auditoria')
  @ApiOperation({ summary: 'Historial de un pedido' })
  dePedido(@Param('id') id: string, @Query() query: ListarAuditoriaDto) {
    return this.auditoria.dePedido(id, query);
  }
}
