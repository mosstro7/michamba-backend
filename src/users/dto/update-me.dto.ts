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
      'Oficios del especialista (ids de Categoria). Reemplaza la lista completa; [] la deja vacía. Solo ESPECIALISTA.',
  })
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  @IsOptional()
  categoriaIds?: string[];
}
