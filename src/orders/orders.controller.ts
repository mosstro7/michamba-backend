import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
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
import { ReabrirOrderDto } from './dto/reabrir-order.dto';
import { UpdateOrderDto } from './dto/update-order.dto';
import { EstimacionDto } from './dto/estimacion.dto';
import { OrdersService } from './orders.service';
import { FotosService } from '../fotos/fotos.service';
import { FOTO_PEDIDO_MAX_BYTES } from '../fotos/fotos-vista';

@ApiTags('Orders')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('orders')
export class OrdersController {
  constructor(
    private readonly ordersService: OrdersService,
    private readonly fotosService: FotosService,
  ) {}

  @Post()
  @UseGuards(RolesGuard)
  @Roles(Rol.CLIENTE)
  @ApiOperation({ summary: 'Crear pedido (solo CLIENTE)' })
  create(@Body() dto: CreateOrderDto, @CurrentUser() user: { id: string }) {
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

  // Tanda S2. Declarado antes de :id, igual que feed.
  @Get('estimacion')
  @UseGuards(RolesGuard)
  @Roles(Rol.CLIENTE, Rol.ADMIN)
  @ApiOperation({
    summary:
      'Tanda S2: rango de precio estimado con ofertas reales de los últimos 180 días (p25-p75 y mediana, en centenas). nivel TIPO si hay 3 o más ofertas a pedidos del mismo tipoTrabajo, si no RUBRO con el mismo mínimo, si no null. Solo CLIENTE y ADMIN',
  })
  estimacion(@Query() dto: EstimacionDto) {
    return this.ordersService.estimacion(dto.categoriaId, dto.tipoTrabajo);
  }

  @Get('mine')
  @ApiOperation({ summary: 'Listar pedidos del cliente autenticado' })
  findMine(@CurrentUser() user: { id: string }) {
    return this.ordersService.findByCliente(user.id);
  }

  @Get(':id')
  @ApiOperation({
    summary:
      'Ver detalle de un pedido. CLIENTE dueño y ADMIN: todas las propuestas y estimacion (Tanda S2). ESPECIALISTA: solo la suya, sin estimacion. CLIENTE que no es dueño: 403',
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
      'Editar título, descripción, barrio, tipoTrabajo o costo aproximado (null borra los dos últimos) de un pedido ABIERTO sin propuestas PENDIENTE (solo CLIENTE dueño). 409 PEDIDO_CON_PROPUESTAS o PEDIDO_NO_ABIERTO',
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
  @ApiOperation({
    summary: 'Finalizar pedido y dejar calificación (solo CLIENTE dueño)',
  })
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

  // Tanda N: separado de /cancel, que para el cliente es definitivo.
  @Patch(':id/reabrir')
  @UseGuards(RolesGuard)
  @Roles(Rol.CLIENTE)
  @ApiOperation({
    summary:
      'Tanda N: el CLIENTE dueño desiste de la propuesta aceptada (motivo obligatorio). El pedido EN_PROGRESO vuelve a ABIERTO, la aceptada pasa a CANCELADA y las rechazadas automáticamente vuelven a PENDIENTE. 409 PEDIDO_NO_EN_PROGRESO',
  })
  reabrir(
    @Param('id') id: string,
    @Body() dto: ReabrirOrderDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.ordersService.reabrir(id, user.id, dto.motivo);
  }

  @Post(':id/fotos')
  @UseGuards(RolesGuard)
  @Roles(Rol.CLIENTE)
  @UseInterceptors(
    FileInterceptor('archivo', {
      storage: memoryStorage(),
      limits: { fileSize: FOTO_PEDIDO_MAX_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: { archivo: { type: 'string', format: 'binary' } },
      required: ['archivo'],
    },
  })
  @ApiOperation({
    summary:
      'Tanda Q: subir UNA foto a un pedido (jpg, png o webp, máx. 5 MB; hasta 5 por pedido). Solo CLIENTE dueño, pedido ABIERTO y sin propuestas PENDIENTE. Se guarda achicada a 1600 px y sin EXIF. 409 FOTOS_LIMITE, PEDIDO_CON_PROPUESTAS o PEDIDO_NO_ABIERTO; 400 formato; 413 tamaño',
  })
  subirFoto(
    @Param('id') id: string,
    @UploadedFile() archivo: Express.Multer.File | undefined,
    @CurrentUser() user: { id: string },
  ) {
    return this.fotosService.subir(id, user.id, archivo);
  }

  @Delete(':id/fotos/:fotoId')
  @UseGuards(RolesGuard)
  @Roles(Rol.CLIENTE)
  @ApiOperation({
    summary:
      'Tanda Q: borrar una foto del pedido (misma regla que editar: ABIERTO y sin propuestas PENDIENTE). Borra el archivo de Cloudinary',
  })
  borrarFoto(
    @Param('id') id: string,
    @Param('fotoId') fotoId: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.fotosService.borrar(id, fotoId, user.id);
  }
}
