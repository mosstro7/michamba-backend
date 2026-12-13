import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { Recortar } from '../../common/textos';
import {
  BARRIO_MAX,
  DESCRIPCION_MAX,
  TIPO_TRABAJO_MAX,
  TITULO_MAX,
} from './limites';

/** Los textos se validan si vienen, aunque sea null (null no se acepta). */
const enviado = (o: object, valor: unknown) => valor !== undefined;

/**
 * Tanda P (decisión 5a): editar un pedido ABIERTO sin propuestas PENDIENTE.
 * Todos opcionales; el servicio exige que llegue al menos uno y que cambie
 * algo. El rubro NO se edita acá (solicitud de cambio, H2): `categoriaId`
 * da 400 por forbidNonWhitelisted.
 */
export class UpdateOrderDto {
  @ApiPropertyOptional({ maxLength: TITULO_MAX })
  @ValidateIf(enviado)
  @Recortar()
  @IsString()
  @IsNotEmpty()
  @MaxLength(TITULO_MAX)
  titulo?: string;

  @ApiPropertyOptional({ maxLength: DESCRIPCION_MAX })
  @ValidateIf(enviado)
  @Recortar()
  @IsString()
  @IsNotEmpty()
  @MaxLength(DESCRIPCION_MAX)
  descripcion?: string;

  @ApiPropertyOptional({ maxLength: BARRIO_MAX })
  @ValidateIf(enviado)
  @Recortar()
  @IsString()
  @IsNotEmpty()
  @MaxLength(BARRIO_MAX)
  barrio?: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: TIPO_TRABAJO_MAX,
    description: 'Tanda S2: tipo de trabajo (chip); null lo borra',
  })
  @IsOptional()
  @Recortar()
  @IsString()
  @IsNotEmpty()
  @MaxLength(TIPO_TRABAJO_MAX)
  tipoTrabajo?: string | null;

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    minimum: 0,
    deprecated: true,
    description: 'Tanda S2: ya no se usa. null borra el costo aproximado',
  })
  @IsOptional()
  @IsNumber()
  @Min(0)
  costoAproximado?: number | null;
}
