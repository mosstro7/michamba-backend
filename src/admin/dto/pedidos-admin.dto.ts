import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoPedido } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Recortar } from '../../common/textos';
import { MOTIVO_CANCELACION_MAX } from '../../orders/dto/limites';

export const MOTIVO_BAJA_MIN = 10;

/** Acepta `?estado=A,B` y también `?estado=A&estado=B`. */
const aLista = ({ value }: { value: unknown }): unknown =>
  (Array.isArray(value) ? value : [value])
    .flatMap((v) => String(v).split(','))
    .map((v) => v.trim())
    .filter(Boolean);

const aBooleano = ({ value }: { value: unknown }): unknown =>
  value === 'true' ? true : value === 'false' ? false : value;

/** GET /admin/pedidos (Tanda P). */
export class ListarPedidosAdminDto {
  @ApiPropertyOptional({
    description: 'nextCursor de la página anterior (id del último pedido)',
  })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ default: 20, minimum: 1, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @ApiPropertyOptional({
    description: 'Uno o varios estados separados por coma',
    example: 'ABIERTO,EN_PROGRESO',
  })
  @IsOptional()
  @Transform(aLista)
  @IsEnum(EstadoPedido, { each: true })
  estado?: EstadoPedido[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  categoriaId?: string;

  @ApiPropertyOptional({
    description:
      'Busca (sin distinguir mayúsculas) en título y descripción del pedido y en nombre, apellido y email del cliente',
  })
  @IsOptional()
  @Recortar()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({
    description: 'true: solo clientes activos; false: solo desactivados',
  })
  @IsOptional()
  @Transform(aBooleano)
  @IsBoolean()
  clienteActivo?: boolean;
}

/** PATCH /admin/pedidos/:id/baja (Tanda P). */
export class BajaPedidoDto {
  @ApiProperty({
    minLength: MOTIVO_BAJA_MIN,
    maxLength: MOTIVO_CANCELACION_MAX,
    description: 'Obligatorio. Lo ve el cliente; los especialistas no.',
  })
  @Recortar()
  @IsString()
  @MinLength(MOTIVO_BAJA_MIN)
  @MaxLength(MOTIVO_CANCELACION_MAX)
  motivo: string;
}
