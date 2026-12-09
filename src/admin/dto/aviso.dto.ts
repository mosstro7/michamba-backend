import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { Recortar } from '../../orders/dto/limites';

export const AVISO_MAX = 1000;

/** POST /admin/usuarios/:id/aviso (Tanda P, decisión 10a: 1 a 1000). */
export class AvisoDto {
  @ApiProperty({ minLength: 1, maxLength: AVISO_MAX })
  @Recortar()
  @IsString()
  @IsNotEmpty()
  @MaxLength(AVISO_MAX)
  mensaje: string;
}
