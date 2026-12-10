import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { Recortar } from '../../common/textos';
import { MOTIVO_CANCELACION_MAX } from './limites';

// Decisión 3a (Tanda P): opcional para un pedido ABIERTO; el servicio lo
// exige (no vacío) para uno EN_PROGRESO.
export class CancelOrderDto {
  @ApiPropertyOptional({
    maxLength: MOTIVO_CANCELACION_MAX,
    description: 'Opcional si el pedido está ABIERTO; obligatorio si está EN_PROGRESO',
  })
  @IsOptional()
  @Recortar()
  @IsString()
  @MaxLength(MOTIVO_CANCELACION_MAX)
  motivo?: string;
}
