import {
  Body,
  Controller,
  Delete,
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
import { AdminService } from './admin.service';
import { UpdatePlanDto } from './dto/update-plan.dto';
import { UpdateActivoDto } from './dto/update-activo.dto';
import { AdminPedidosService } from './admin-pedidos.service';
import { BajaPedidoDto, ListarPedidosAdminDto } from './dto/pedidos-admin.dto';
import { AvisoDto } from './dto/aviso.dto';
import { AdminCalificacionesService } from './admin-calificaciones.service';
import { AdminFichaService } from './admin-ficha.service';
import { FotosService } from '../fotos/fotos.service';
import {
  ListarCalificacionesAdminDto,
  MotivoModeracionDto,
} from './dto/calificaciones-admin.dto';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Rol.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly adminPedidos: AdminPedidosService,
    private readonly adminCalificaciones: AdminCalificacionesService,
    private readonly fotos: FotosService,
    private readonly adminFicha: AdminFichaService,
  ) {}

  @Get('usuarios')
  @ApiOperation({ summary: 'Listar todos los usuarios' })
  findAll() {
    return this.adminService.findAllUsuarios();
  }

  @Get('usuarios/:id')
  @ApiOperation({
    summary:
      'Tanda S2: ficha de un usuario (cualquier rol, también desactivado). CLIENTE: pedidos y reseñas recibidas. ESPECIALISTA: oficios, documentos (sin URL), cupo, reputación, reseñas recibidas, propuestas por estado y trabajos finalizados. Las reseñas ocultas vienen marcadas y no cuentan en el promedio. 404 si no existe',
  })
  ficha(@Param('id') id: string) {
    return this.adminFicha.ficha(id);
  }

  @Patch('usuarios/:id/plan')
  @ApiOperation({ summary: 'Cambiar el plan de un especialista' })
  updatePlan(
    @Param('id') id: string,
    @Body() dto: UpdatePlanDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.adminService.updatePlan(user.id, id, dto.plan);
  }

  @Patch('usuarios/:id/activo')
  @ApiOperation({
    summary:
      'Desactivar ({ activo: false }) o reactivar ({ activo: true }) un usuario. No se puede con un ADMIN ni con la propia cuenta',
  })
  setActivo(
    @Param('id') id: string,
    @Body() dto: UpdateActivoDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.adminService.setActivo(user.id, id, dto.activo);
  }

  @Post('usuarios/:id/aviso')
  @ApiOperation({
    summary:
      'Mandar un aviso (1 a 1000 caracteres) a un CLIENTE o ESPECIALISTA: le llega como notificación AVISO_ADMIN. 403 a un ADMIN, 409 USUARIO_INACTIVO a una cuenta desactivada',
  })
  enviarAviso(
    @Param('id') id: string,
    @Body() dto: AvisoDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.adminService.enviarAviso(user.id, id, dto.mensaje);
  }

  @Get('pedidos')
  @ApiOperation({
    summary:
      'Listar pedidos (Tanda P): filtros estado (CSV), categoriaId, q, clienteActivo; cursor y limit. Devuelve { items, nextCursor }. Incluye pedidos de clientes desactivados',
  })
  listarPedidos(@Query() dto: ListarPedidosAdminDto) {
    return this.adminPedidos.listar(dto);
  }

  @Patch('pedidos/:id/baja')
  @ApiOperation({
    summary:
      'Dar de baja un pedido ABIERTO con motivo (10 a 500). Queda CANCELADO con canceladoPor ADMIN; las propuestas PENDIENTE pasan a CANCELADA. 409 PEDIDO_NO_ABIERTO',
  })
  darDeBaja(
    @Param('id') id: string,
    @Body() dto: BajaPedidoDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.adminPedidos.darDeBaja(user.id, id, dto.motivo);
  }

  @Get('calificaciones')
  @ApiOperation({
    summary:
      'Listar reseñas (Tanda Q): filtros direccion, oculta (true/false), especialistaId, clienteId; cursor y limit. Devuelve { items, nextCursor }, las más nuevas primero. Incluye las ocultas',
  })
  listarCalificaciones(@Query() dto: ListarCalificacionesAdminDto) {
    return this.adminCalificaciones.listar(dto);
  }

  @Patch('calificaciones/:id/ocultar')
  @ApiOperation({
    summary:
      'Ocultar una reseña con motivo (1 a 500): deja de verse y de contar en los promedios. Notifica RESENA_OCULTADA solo al autor. 409 RESENA_YA_OCULTA',
  })
  ocultarCalificacion(
    @Param('id') id: string,
    @Body() dto: MotivoModeracionDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.adminCalificaciones.ocultar(user.id, id, dto.motivo);
  }

  @Patch('calificaciones/:id/mostrar')
  @ApiOperation({
    summary:
      'Volver a mostrar una reseña oculta. Sin notificación. 409 RESENA_NO_OCULTA',
  })
  mostrarCalificacion(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.adminCalificaciones.mostrar(user.id, id);
  }

  @Patch('fotos/:id')
  @ApiOperation({
    summary:
      'Tanda Q: quitar una foto de pedido con motivo (1 a 500), en cualquier estado del pedido. Borra el archivo, la foto queda RECHAZADA y se avisa al cliente (FOTO_QUITADA). 409 FOTO_YA_QUITADA',
  })
  quitarFoto(
    @Param('id') id: string,
    @Body() dto: MotivoModeracionDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.fotos.quitar(user.id, id, dto.motivo);
  }

  // Compatibilidad con el front actual: DELETE ya no borra, desactiva, y
  // responde igual que PATCH /admin/usuarios/:id/activo { activo: false }.
  @Delete('usuarios/:id')
  @ApiOperation({
    summary:
      'Desactivar usuario (no borra). Igual que PATCH /admin/usuarios/:id/activo con { activo: false }',
  })
  remove(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.adminService.setActivo(user.id, id, false);
  }
}
