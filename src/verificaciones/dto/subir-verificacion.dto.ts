import { ApiProperty } from '@nestjs/swagger';
import { TipoAdjunto } from '@prisma/client';
import { IsEnum } from 'class-validator';

export class SubirVerificacionDto {
  @ApiProperty({ enum: TipoAdjunto })
  @IsEnum(TipoAdjunto)
  tipo: TipoAdjunto;
}
