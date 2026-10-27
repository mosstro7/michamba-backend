import {
  Controller,
  Delete,
  Get,
  Param,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Rol } from '@prisma/client';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { AdminService } from './admin.service';

@ApiTags('Admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Rol.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(private readonly adminService: AdminService) {}

  @Get('usuarios')
  @ApiOperation({ summary: 'Listar todos los usuarios' })
  findAll() {
    return this.adminService.findAllUsuarios();
  }

  @Delete('usuarios/:id')
  @ApiOperation({ summary: 'Eliminar usuario por id' })
  remove(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.adminService.deleteUsuario(id, user.id);
  }
}
