import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoVerificacion } from '@prisma/client';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

export class ListarVerificacionesAdminDto {
  @ApiPropertyOptional({
    enum: EstadoVerificacion,
    default: EstadoVerificacion.PENDIENTE,
  })
  @IsEnum(EstadoVerificacion)
  @IsOptional()
  estado?: EstadoVerificacion;
}

export const ESTADOS_REVISION = [
  EstadoVerificacion.APROBADO,
  EstadoVerificacion.RECHAZADO,
] as const;

export class RevisarVerificacionDto {
  @ApiProperty({ enum: ESTADOS_REVISION })
  @IsIn(ESTADOS_REVISION)
  estado: (typeof ESTADOS_REVISION)[number];

  @ApiPropertyOptional({
    description: 'Obligatorio si estado es RECHAZADO',
    maxLength: 500,
  })
  @IsString()
  @MaxLength(500)
  @IsOptional()
  motivo?: string;
}
