import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
} from 'class-validator';

export const ALCANCES_FEED = ['mios', 'otros'] as const;
export type AlcanceFeed = (typeof ALCANCES_FEED)[number];

// Acepta `categoriaIds=a,b` y también `categoriaIds=a&categoriaIds=b`.
const csvAArray = ({ value }: { value: unknown }) =>
  value === undefined
    ? undefined
    : [value]
        .flat()
        .flatMap((v) => String(v).split(','))
        .map((s) => s.trim())
        .filter(Boolean);

export class FeedOrdersDto {
  @ApiPropertyOptional({
    enum: ALCANCES_FEED,
    default: 'mios',
    description:
      'mios: pedidos de mis oficios. otros: pedidos de rubros que no son míos (solo mirar).',
  })
  @IsOptional()
  @IsIn(ALCANCES_FEED)
  alcance?: AlcanceFeed;

  @ApiPropertyOptional({
    type: String,
    description:
      'Ids de categoría separados por coma. En mios tienen que ser oficios propios; en otros, rubros que no lo son.',
    example: 'id1,id2',
  })
  @IsOptional()
  @Transform(csvAArray)
  @IsArray()
  @ArrayUnique()
  @IsString({ each: true })
  categoriaIds?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  barrio?: string;
}
