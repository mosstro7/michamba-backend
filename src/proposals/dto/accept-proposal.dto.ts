import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, Min, ValidateIf } from 'class-validator';

export class AcceptProposalDto {
  @ApiPropertyOptional({
    minimum: 1,
    description:
      'Versión de la propuesta que el cliente tiene en pantalla. Si ya no es la vigente: 409 PROPUESTA_ACTUALIZADA',
  })
  // TRANSITORIO (Tanda N2): opcional solo mientras el frontend publicado no la
  // manda. En N2-02 pasa a ser obligatoria: borrar la línea de @ValidateIf.
  // No es @IsOptional para que un null dé 400 y no saltee el control.
  @ValidateIf((dto: AcceptProposalDto) => dto.versionVista !== undefined)
  @IsInt()
  @Min(1)
  versionVista?: number;
}
