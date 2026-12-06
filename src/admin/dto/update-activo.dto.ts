import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';

export class UpdateActivoDto {
  @ApiProperty({ description: 'false = desactivar, true = reactivar' })
  @IsBoolean()
  activo: boolean;
}
