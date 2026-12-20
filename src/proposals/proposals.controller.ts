import { Body, Controller, Get, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Rol } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AcceptProposalDto } from './dto/accept-proposal.dto';
import { CreateProposalDto } from './dto/create-proposal.dto';
import { UpdateProposalDto } from './dto/update-proposal.dto';
import { ProposalsService } from './proposals.service';

@ApiTags('Proposals')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('proposals')
export class ProposalsController {
  constructor(private readonly proposalsService: ProposalsService) {}

  @Get('mine')
  @UseGuards(RolesGuard)
  @Roles(Rol.ESPECIALISTA)
  @ApiOperation({ summary: 'Ver propuestas aceptadas del especialista autenticado' })
  findMine(@CurrentUser() user: { id: string }) {
    return this.proposalsService.findMine(user.id);
  }

  @Get()
  @ApiOperation({ summary: 'Ver propuestas de un pedido (CLIENTE: todas; ESPECIALISTA: solo la propia)' })
  findByOrder(
    @Query('orderId') orderId: string,
    @CurrentUser() user: { id: string; rol: Rol },
  ) {
    return this.proposalsService.findByOrder(orderId, user.id, user.rol);
  }

  @Post()
  @UseGuards(RolesGuard)
  @Roles(Rol.ESPECIALISTA)
  @ApiOperation({ summary: 'Enviar propuesta a un pedido (solo ESPECIALISTA)' })
  create(
    @Body() dto: CreateProposalDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.proposalsService.create(dto, user.id);
  }

  @Patch(':id/accept')
  @UseGuards(RolesGuard)
  @Roles(Rol.CLIENTE)
  @ApiOperation({ summary:
      'Aceptar propuesta (solo el CLIENTE dueño del pedido). Con versionVista, 409 PROPUESTA_ACTUALIZADA si el especialista la editó después (Tanda N2)',
  })
  accept(
    @Param('id') id: string,
    @Body() dto: AcceptProposalDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.proposalsService.accept(id, user.id, dto.versionVista);
  }

  @Patch(':id/reactivar')
  @UseGuards(RolesGuard)
  @Roles(Rol.ESPECIALISTA)
  @ApiOperation({
    summary:
      'Reactivar propuesta RETIRADA sin cambios (solo el ESPECIALISTA autor, pedido ABIERTO). No suma versión',
  })
  reactivar(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.proposalsService.reactivar(id, user.id);
  }

  @Patch(':id')
  @UseGuards(RolesGuard)
  @Roles(Rol.ESPECIALISTA, Rol.CLIENTE)
  @ApiOperation({
    summary:
      'Editar propuesta pendiente (ESPECIALISTA autor), o cambiar su estado: RECHAZADA (CLIENTE dueño del pedido) / RETIRADA (ESPECIALISTA autor)',
  })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateProposalDto,
    @CurrentUser() user: { id: string; rol: Rol },
  ) {
    return this.proposalsService.update(id, user.id, user.rol, dto);
  }
}
