import { ApiProperty } from '@nestjs/swagger';
import { IsString } from 'class-validator';

export class CreateChatDto {
  @ApiProperty()
  @IsString()
  pedidoId: string;

  @ApiProperty()
  @IsString()
  especialistaId: string;
}
