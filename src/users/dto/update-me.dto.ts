import { ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayUnique, IsArray, IsOptional, IsString } from 'class-validator';

export class UpdateMeDto {
  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  telefono?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  barrio?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  descripcion?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  especialidad?: string;

  @ApiPropertyOptional()
  @IsString()
  @IsOptional()
  experiencia?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Oficios del especialista (ids de Categoria). Solo ESPECIALISTA. Sin oficios cargados: primera carga, reemplaza la lista completa al instante. Con oficios cargados: la misma lista no cambia nada; una distinta da 409 OFICIOS_REQUIEREN_APROBACION y no aplica nada del body (usar POST /solicitudes).',
  })
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  @IsOptional()
  categoriaIds?: string[];
}
