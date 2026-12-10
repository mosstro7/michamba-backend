import { ApiProperty } from '@nestjs/swagger';
import {
  IsInt,
  IsNotEmpty,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { COMENTARIO_MAX } from '../../calificaciones/dto/crear-calificacion.dto';
import { Recortar } from '../../common/textos';

export class FinalizeOrderDto {
  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  puntuacion: number;

  // Tanda Q: trim y el mismo máximo que POST /calificaciones.
  @ApiProperty({ maxLength: COMENTARIO_MAX })
  @Recortar()
  @IsString()
  @IsNotEmpty()
  @MaxLength(COMENTARIO_MAX)
  comentario: string;
}
