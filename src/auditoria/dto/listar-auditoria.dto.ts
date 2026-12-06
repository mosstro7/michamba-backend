import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { ACCIONES_AUDITORIA, ENTIDADES_AUDITORIA } from '../acciones';
import type { AccionAuditoria, EntidadAuditoria } from '../acciones';

/** Acepta `?accion=A,B` y también `?accion=A&accion=B`. */
const aLista = ({ value }: { value: unknown }): unknown =>
  (Array.isArray(value) ? value : [value])
    .flatMap((v) => String(v).split(','))
    .map((v) => v.trim())
    .filter(Boolean);

export class ListarAuditoriaDto {
  @ApiPropertyOptional({
    description: 'nextCursor de la página anterior (id del último registro)',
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
    description: 'Una o varias acciones separadas por coma',
    example: 'PROPUESTA_ACEPTADA,PEDIDO_FINALIZADO',
  })
  @IsOptional()
  @Transform(aLista)
  @IsIn(ACCIONES_AUDITORIA, { each: true })
  accion?: AccionAuditoria[];

  @ApiPropertyOptional({ enum: ENTIDADES_AUDITORIA })
  @IsOptional()
  @IsIn(ENTIDADES_AUDITORIA)
  entidad?: EntidadAuditoria;

  @ApiPropertyOptional({ description: 'Solo lo que hizo este usuario' })
  @IsOptional()
  @IsString()
  actorId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  pedidoId?: string;

  @ApiPropertyOptional({ description: 'ISO 8601, inclusive' })
  @IsOptional()
  @IsISO8601()
  desde?: string;

  @ApiPropertyOptional({ description: 'ISO 8601, inclusive' })
  @IsOptional()
  @IsISO8601()
  hasta?: string;
}
