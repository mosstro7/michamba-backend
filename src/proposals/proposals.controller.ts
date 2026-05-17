import { Body, Controller, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Rol } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CreateProposalDto } from './dto/create-proposal.dto';
import { ProposalsService } from './proposals.service';

@ApiTags('Proposals')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('proposals')
export class ProposalsController {
  constructor(private readonly proposalsService: ProposalsService) {}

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
  @ApiOperation({ summary: 'Aceptar propuesta (solo el CLIENTE dueño del pedido)' })
  accept(
    @Param('id') id: string,
    @CurrentUser() user: { id: string },
  ) {
    return this.proposalsService.accept(id, user.id);
  }
}
