import { Body, Controller, Get, Param, Patch, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Rol } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { CreateReportDto } from './dto/create-report.dto';
import { ReportsService } from './reports.service';

@ApiTags('Reports')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('reports')
export class ReportsController {
  constructor(private readonly reportsService: ReportsService) {}

  @Post()
  @ApiOperation({ summary: 'Reportar un chat (solo participantes del chat)' })
  create(@Body() dto: CreateReportDto, @CurrentUser() user: { id: string }) {
    return this.reportsService.create(dto, user.id);
  }

  @Get()
  @UseGuards(RolesGuard)
  @Roles(Rol.ADMIN)
  @ApiOperation({ summary: 'Listar todos los reportes (solo ADMIN)' })
  findAll() {
    return this.reportsService.findAll();
  }

  @Patch(':id/revisado')
  @UseGuards(RolesGuard)
  @Roles(Rol.ADMIN)
  @ApiOperation({ summary: 'Togglear campo revisado de un reporte (solo ADMIN)' })
  toggleRevisado(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.reportsService.toggleRevisado(id, user.id);
  }
}
