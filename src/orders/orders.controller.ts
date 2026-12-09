import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Rol } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CancelOrderDto } from './dto/cancel-order.dto';
import { CreateOrderDto } from './dto/create-order.dto';
import { FinalizeOrderDto } from './dto/finalize-order.dto';
import { FilterOrdersDto } from './dto/filter-orders.dto';
import { FeedOrdersDto } from './dto/feed-orders.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { OrdersService } from './orders.service';

@ApiTags('Orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('orders')
export class OrdersController {
  constructor(private readonly ordersService: OrdersService) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles(Rol.CLIENTE)
  @ApiOperation({ summary: 'Crear pedido (solo CLIENTE)' })
  create(
    @Body() dto: CreateOrderDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.ordersService.create(dto, user.id);
  }

  @Get()
  @ApiOperation({ summary: 'Listar pedidos abiertos' })
  findAll(@Query() filters: FilterOrdersDto) {
    return this.ordersService.findAll(filters);
  }

  // Declarado antes de :id para que "feed" no se tome como id de pedido.
  @Get('feed')
  @UseGuards(RolesGuard)
  @Roles(Rol.ESPECIALISTA)
  @ApiOperation({
    summary:
      'Feed del especialista filtrado por sus oficios (alcance mios|otros, categoriaIds CSV, barrio). Devuelve { alcance, oficios, sinOficios, pedidos[] con puedeProponer y yaPropuse }',
  })
  feed(@Query() dto: FeedOrdersDto, @CurrentUser() user: { id: string }) {
    return this.ordersService.feed(user.id, dto);
  }

  @Get('mine')
  @ApiOperation({ summary: 'Listar pedidos del cliente autenticado' })
  findMine(@CurrentUser() user: { id: string }) {
    return this.ordersService.findByCliente(user.id);
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Ver detalle de un pedido. CLIENTE dueño y ADMIN: todas las propuestas. ESPECIALISTA: solo la suya. CLIENTE que no es dueño: 403',
  })
  findOne(
    @Param('id') id: string,
    @CurrentUser() user: { id: string; rol: Rol },
  ) {
    return this.ordersService.findOne(id, user.id, user.rol);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(Rol.CLIENTE)
  @ApiOperation({
    summary:
      'Editar título, descripción, barrio o costo aproximado (null lo borra) de un pedido ABIERTO sin propuestas PENDIENTE (solo CLIENTE dueño). 409 PEDIDO_CON_PROPUESTAS o PEDIDO_NO_ABIERTO',
  })
  editar(
    @Param('id') id: string,
    @Body() dto: UpdateOrderDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.ordersService.editar(id, user.id, dto);
  }

  @Patch(':id/finalizar')
  @UseGuards(RolesGuard)
  @Roles(Rol.CLIENTE)
  @ApiOperation({ summary: 'Finalizar pedido y dejar calificación (solo CLIENTE dueño)' })
  finalizar(
    @Param('id') id: string,
    @Body() dto: FinalizeOrderDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.ordersService.finalizar(id, user.id, dto);
  }

  @Patch(':id/cancel')
  @ApiOperation({
    summary:
      'Cancelar un pedido. CLIENTE dueño: ABIERTO (motivo opcional) o EN_PROGRESO (motivo obligatorio). ESPECIALISTA asignado: EN_PROGRESO (motivo obligatorio; el pedido vuelve a ABIERTO)',
  })
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelOrderDto,
    @CurrentUser() user: { id: string; rol: Rol },
  ) {
    return this.ordersService.cancel(id, user.id, user.rol, dto.motivo);
  }
}
