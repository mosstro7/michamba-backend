import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const COMENTARIO_MAX = 500;

export class CrearCalificacionDto {
  @ApiProperty({ description: 'Propuesta aceptada cuyo trabajo terminó' })
  @IsString()
  @IsNotEmpty()
  propuestaId: string;

  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  puntuacion: number;

  @ApiPropertyOptional({ maxLength: COMENTARIO_MAX })
  @IsOptional()
  @IsString()
  @MaxLength(COMENTARIO_MAX)
  comentario?: string;
}
