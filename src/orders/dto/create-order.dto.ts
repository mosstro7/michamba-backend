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
import {
  BARRIO_MAX,
  DESCRIPCION_MAX,
  TIPO_TRABAJO_MAX,
  TITULO_MAX,
} from './limites';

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

  /**
   * Tanda S2: el chip elegido. Opcional (un pedido sin chip estima por rubro).
   * Texto libre del catálogo del front: el backend no valida contra una lista.
   */
  @ApiPropertyOptional({ maxLength: TIPO_TRABAJO_MAX })
  @IsOptional()
  @Recortar()
  @IsString()
  @IsNotEmpty()
  @MaxLength(TIPO_TRABAJO_MAX)
  tipoTrabajo?: string;

  /**
   * Tanda S2: ya no se usa (la app estima el rango con ofertas reales). Se
   * sigue aceptando para no romper el front viejo y se guarda como antes.
   */
  @ApiPropertyOptional({ deprecated: true })
  @IsOptional()
  @IsNumber()
  @Min(0)
  costoAproximado?: number;
}
