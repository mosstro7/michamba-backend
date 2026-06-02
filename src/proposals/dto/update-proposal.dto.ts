import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsNumber, IsOptional, IsString, Min } from 'class-validator';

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
}
