import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Recortar } from '../../common/textos';
import { MOTIVO_CANCELACION_MAX } from './limites';

// Tanda N: mismo largo que el motivo de cancelar; acá siempre obligatorio.
export class ReabrirOrderDto {
  @ApiProperty({ maxLength: MOTIVO_CANCELACION_MAX })
  @Recortar()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MOTIVO_CANCELACION_MAX)
  motivo: string;
}
