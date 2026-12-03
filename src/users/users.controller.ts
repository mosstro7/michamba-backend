import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Rol } from '@prisma/client';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { UpdateMeDto } from './dto/update-me.dto';
import { FOTO_MAX_BYTES, UsersService } from './users.service';

@ApiTags('Usuarios')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('usuarios')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Ver perfil propio completo (incluye telefono)' })
  getMe(@CurrentUser() user: { id: string }) {
    return this.usersService.getMe(user.id);
  }

  @Patch('me')
  @ApiOperation({
    summary:
      'Actualizar perfil propio (telefono, barrio, descripcion, especialidad, experiencia, categoriaIds). Devuelve lo mismo que GET /usuarios/me',
  })
  updateMe(
    @Body() dto: UpdateMeDto,
    @CurrentUser() user: { id: string; rol: Rol },
  ) {
    return this.usersService.updateMe(user.id, user.rol, dto);
  }

  @Post('me/foto')
  @UseGuards(RolesGuard)
  @Roles(Rol.ESPECIALISTA, Rol.CLIENTE)
  @UseInterceptors(
    FileInterceptor('archivo', {
      storage: memoryStorage(),
      limits: { fileSize: FOTO_MAX_BYTES, files: 1 },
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
      'Subir o reemplazar la foto de perfil (jpg, png o webp, máx. 5 MB). ESPECIALISTA o CLIENTE. Devuelve lo mismo que GET /usuarios/me',
  })
  subirFoto(
    @UploadedFile() archivo: Express.Multer.File | undefined,
    @CurrentUser() user: { id: string },
  ) {
    return this.usersService.subirFoto(user.id, archivo);
  }

  @Delete('me/foto')
  @UseGuards(RolesGuard)
  @Roles(Rol.ESPECIALISTA, Rol.CLIENTE)
  @ApiOperation({
    summary:
      'Borrar la foto de perfil. ESPECIALISTA o CLIENTE. Devuelve lo mismo que GET /usuarios/me',
  })
  borrarFoto(@CurrentUser() user: { id: string }) {
    return this.usersService.borrarFoto(user.id);
  }
}
