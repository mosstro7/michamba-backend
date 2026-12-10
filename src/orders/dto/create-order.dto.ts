import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Recortar } from '../../common/textos';
import { BARRIO_MAX, DESCRIPCION_MAX, TITULO_MAX } from './limites';

export class CreateOrderDto {
  @ApiProperty({ maxLength: TITULO_MAX })
  @Recortar()
  @IsString()
  @IsNotEmpty()
  @MaxLength(TITULO_MAX)
  titulo: string;

  @ApiProperty({ maxLength: DESCRIPCION_MAX })
  @Recortar()
  @IsString()
  @IsNotEmpty()
  @MaxLength(DESCRIPCION_MAX)
  descripcion: string;

  @ApiProperty()
  @IsString()
  categoriaId: string;

  @ApiProperty({ maxLength: BARRIO_MAX })
  @Recortar()
  @IsString()
  @IsNotEmpty()
  @MaxLength(BARRIO_MAX)
  barrio: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(0)
  costoAproximado?: number;
}
