import { IsEmail, IsString } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import { NormalizarEmail } from '../../common/textos';

// Sin reglas de largo a propósito: las cuentas previas a la Tanda Q pueden
// tener contraseñas de 6 o 7 caracteres.
export class LoginDto {
  @ApiProperty({ description: 'Se compara con trim y en minúsculas' })
  @NormalizarEmail()
  @IsEmail({}, { message: 'Ingresá un email válido' })
  email: string;

  @ApiProperty()
  @IsString()
  password: string;
}
