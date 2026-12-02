import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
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
import { Rol, TipoAdjunto } from '@prisma/client';
import { memoryStorage } from 'multer';
import { CurrentUser } from '../common/decorators/current-user.decorator';
import { Roles } from '../common/decorators/roles.decorator';
import { JwtAuthGuard } from '../common/guards/jwt-auth.guard';
import { RolesGuard } from '../common/guards/roles.guard';
import { SubirVerificacionDto } from './dto/subir-verificacion.dto';
import {
  ADJUNTO_MAX_BYTES,
  VerificacionesService,
} from './verificaciones.service';

@ApiTags('Verificaciones')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Rol.ESPECIALISTA)
@Controller('usuarios/me/verificaciones')
export class MisVerificacionesController {
  constructor(private readonly verificaciones: VerificacionesService) {}

  @Post()
  @UseInterceptors(
    FileInterceptor('archivo', {
      storage: memoryStorage(),
      limits: { fileSize: ADJUNTO_MAX_BYTES, files: 1 },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiBody({
    schema: {
      type: 'object',
      properties: {
        archivo: { type: 'string', format: 'binary' },
        tipo: { type: 'string', enum: Object.values(TipoAdjunto) },
      },
      required: ['archivo', 'tipo'],
    },
  })
  @ApiOperation({
    summary:
      'Subir un documento de verificación (jpg, png, webp o pdf, máx. 10 MB; hasta 5 pendientes o aprobados). Devuelve el adjunto sin URL',
  })
  subir(
    @UploadedFile() archivo: Express.Multer.File | undefined,
    @Body() dto: SubirVerificacionDto,
    @CurrentUser() user: { id: string },
  ) {
    return this.verificaciones.subir(user.id, archivo, dto.tipo);
  }

  @Get()
  @ApiOperation({ summary: 'Listar mis documentos de verificación (sin URLs)' })
  listar(@CurrentUser() user: { id: string }) {
    return this.verificaciones.listarPropios(user.id);
  }

  @Get(':id/url')
  @ApiOperation({
    summary: 'URL firmada de uno de mis documentos, válida 10 minutos',
  })
  url(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.verificaciones.urlPropia(user.id, id);
  }

  @Delete(':id')
  @ApiOperation({
    summary:
      'Borrar un documento propio PENDIENTE o RECHAZADO (APROBADO → 409)',
  })
  borrar(@Param('id') id: string, @CurrentUser() user: { id: string }) {
    return this.verificaciones.borrarPropio(user.id, id);
  }
}
