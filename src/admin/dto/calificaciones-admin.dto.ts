import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { DireccionCalificacion } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Recortar } from '../../common/textos';

export const MOTIVO_MODERACION_MAX = 500;

const aBooleano = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

/** GET /admin/calificaciones (Tanda Q). */
export class ListarCalificacionesAdminDto {
  @ApiPropertyOptional({
    description: 'nextCursor de la página anterior (id de la última reseña)',
  })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({ enum: DireccionCalificacion })
  @IsOptional()
  @IsEnum(DireccionCalificacion)
  direccion?: DireccionCalificacion;

  @ApiPropertyOptional({
    description:
      'true: solo ocultas; false: solo visibles; sin el filtro: todas',
  })
  @IsOptional()
  @Transform(aBooleano)
  @IsBoolean()
  oculta?: boolean;

  @ApiPropertyOptional({ description: 'Id de usuario del especialista' })
  @IsOptional()
  @IsString()
  especialistaId?: string;

  @ApiPropertyOptional({ description: 'Id de usuario del cliente' })
  @IsOptional()
  @IsString()
  clienteId?: string;
}

/** PATCH /admin/calificaciones/:id/ocultar y PATCH /admin/fotos/:id (Tanda Q). */
export class MotivoModeracionDto {
  @ApiProperty({
    maxLength: MOTIVO_MODERACION_MAX,
    description: 'Obligatorio. Le llega al autor en la notificación.',
  })
  @Recortar()
  @IsString({ message: 'El motivo es obligatorio' })
  @IsNotEmpty({ message: 'El motivo es obligatorio' })
  @MaxLength(MOTIVO_MODERACION_MAX)
  motivo: string;
}
