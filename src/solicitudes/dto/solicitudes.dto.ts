import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoSolicitud, Plan, TipoSolicitud } from '@prisma/client';
import {
  ArrayUnique,
  IsArray,
  IsEnum,
  IsIn,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  ValidateIf,
} from 'class-validator';

const esRubro = (dto: CrearSolicitudDto) =>
  dto.tipo === TipoSolicitud.CAMBIO_RUBRO_PEDIDO;
const esOficios = (dto: CrearSolicitudDto) =>
  dto.tipo === TipoSolicitud.CAMBIO_OFICIOS;
const esPlan = (dto: CrearSolicitudDto) =>
  dto.tipo === TipoSolicitud.CAMBIO_PLAN;

export class CrearSolicitudDto {
  @ApiProperty({ enum: TipoSolicitud })
  @IsEnum(TipoSolicitud)
  tipo: TipoSolicitud;

  @ApiPropertyOptional({ description: 'Obligatorio en CAMBIO_RUBRO_PEDIDO' })
  @ValidateIf(esRubro)
  @IsString()
  @IsNotEmpty()
  pedidoId?: string;

  @ApiPropertyOptional({
    description: 'Rubro nuevo del pedido. Obligatorio en CAMBIO_RUBRO_PEDIDO',
  })
  @ValidateIf(esRubro)
  @IsString()
  @IsNotEmpty()
  categoriaId?: string;

  @ApiPropertyOptional({
    type: [String],
    description:
      'Lista COMPLETA de oficios pedida (reemplaza la actual). Obligatoria en CAMBIO_OFICIOS; no puede estar vacía.',
  })
  @ValidateIf(esOficios)
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  categoriaIds?: string[];

  // Decisión 8a (Tanda Q): la solicitud de plan es solo para pasar a PREMIUM.
  @ApiPropertyOptional({
    enum: [Plan.PREMIUM],
    description: 'Plan pedido. Obligatorio en CAMBIO_PLAN; solo PREMIUM.',
  })
  @ValidateIf(esPlan)
  @IsIn([Plan.PREMIUM], {
    message: 'Solo se puede pedir pasar al plan PREMIUM',
  })
  plan?: Plan;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  motivo?: string;
}

export class ListarMisSolicitudesDto {
  @ApiPropertyOptional({ enum: EstadoSolicitud })
  @IsOptional()
  @IsEnum(EstadoSolicitud)
  estado?: EstadoSolicitud;
}

export class ListarSolicitudesAdminDto {
  @ApiPropertyOptional({
    enum: EstadoSolicitud,
    default: EstadoSolicitud.PENDIENTE,
  })
  @IsOptional()
  @IsEnum(EstadoSolicitud)
  estado?: EstadoSolicitud;

  @ApiPropertyOptional({ enum: TipoSolicitud })
  @IsOptional()
  @IsEnum(TipoSolicitud)
  tipo?: TipoSolicitud;
}

export class RechazarSolicitudDto {
  @ApiProperty({ maxLength: 500, description: 'Obligatorio' })
  @IsString()
  @MaxLength(500)
  motivo: string;
}
