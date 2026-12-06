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
  ListarVerificacionesAdminDto,
  RevisarVerificacionDto,
} from './dto/admin-verificaciones.dto';
import { VerificacionesService } from './verificaciones.service';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Rol.ADMIN)
@Controller('admin/verificaciones')
export class AdminVerificacionesController {
  constructor(private readonly verificaciones: VerificacionesService) {}

  @Get()
  @ApiOperation({
    summary:
      'Listar documentos de verificación por estado (default PENDIENTE), con especialistaId plano',
  })
  listar(@Query() query: ListarVerificacionesAdminDto) {
    return this.verificaciones.listarAdmin(query.estado);
  }

  @Get(':id/url')
  @ApiOperation({
    summary:
      'URL firmada de un documento, válida 10 minutos. Queda registrado en la auditoría (DOCUMENTO_VISTO)',
  })
  url(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.verificaciones.urlAdmin(user.id, id);
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Aprobar o rechazar un documento (motivo obligatorio al rechazar). Recalcula docVerificado y notifica al especialista',
  })
  revisar(
    @Param('id') id: string,
    @Body() dto: RevisarVerificacionDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.verificaciones.revisar(user.id, id, dto);
  }
}
