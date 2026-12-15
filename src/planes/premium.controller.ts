import { Controller, Get, HttpCode, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Rol } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { PremiumService } from './premium.service';

/** Tanda K: período y cancelación del plan Premium. Solo ESPECIALISTA. */
@ApiTags('Usuarios')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Rol.ESPECIALISTA)
@Controller('usuarios/me/premium')
export class PremiumController {
  constructor(private readonly premium: PremiumService) {}

  @Get()
  @ApiOperation({
    summary:
      'Estado del plan: { plan, premiumDesde, cancelado, canceladoEn, premiumHasta, proximaRenovacion }',
  })
  estado(@CurrentUser() user: { id: string }) {
    return this.premium.estado(user.id);
  }

  @Post('cancelar')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Cancelar Premium: sigue activo hasta el fin del período. 409 NO_ES_PREMIUM o PREMIUM_YA_CANCELADO',
  })
  cancelar(@CurrentUser() user: { id: string }) {
    return this.premium.cancelar(user.id);
  }

  @Post('reanudar')
  @HttpCode(200)
  @ApiOperation({
    summary:
      'Reanudar un Premium cancelado antes de que venza. 409 PREMIUM_NO_CANCELADO, PREMIUM_VENCIDO o NO_ES_PREMIUM',
  })
  reanudar(@CurrentUser() user: { id: string }) {
    return this.premium.reanudar(user.id);
  }
}
