import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
} from 'class-validator';
import { Recortar } from '../../common/textos';
import { TIPO_TRABAJO_MAX } from './limites';

/** Tanda S2: GET /orders/estimacion?categoriaId=&tipoTrabajo= */
export class EstimacionDto {
  @ApiProperty()
  @IsString()
  @IsNotEmpty()
  categoriaId: string;

  @ApiPropertyOptional({ maxLength: TIPO_TRABAJO_MAX })
  @IsOptional()
  @Recortar()
  @IsString()
  @MaxLength(TIPO_TRABAJO_MAX)
  tipoTrabajo?: string;
}
