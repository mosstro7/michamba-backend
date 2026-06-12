import { ApiPropertyOptional } from '@nestjs/swagger';
import { EstadoPropuesta } from '@prisma/client';
import { IsIn, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class UpdateProposalDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsNumber()
  @Min(1)
  precio?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  mensaje?: string;

  @ApiPropertyOptional({ enum: [EstadoPropuesta.RECHAZADA, EstadoPropuesta.RETIRADA] })
  @IsOptional()
  @IsIn([EstadoPropuesta.RECHAZADA, EstadoPropuesta.RETIRADA])
  estado?: EstadoPropuesta;
}
