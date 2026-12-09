import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { MOTIVO_CANCELACION_MAX, Recortar } from './limites';

export class CancelOrderDto {
  @ApiProperty({ maxLength: MOTIVO_CANCELACION_MAX })
  @Recortar()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MOTIVO_CANCELACION_MAX)
  motivo: string;
}
