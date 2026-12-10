import { IsEnum } from 'class-validator';
import { ApiProperty } from '@nestjs/swagger';
import {
  ApellidoValido,
  EmailValido,
  NOMBRE_MAX,
  NombreValido,
  PASSWORD_MAX,
  PASSWORD_MIN,
  PasswordNueva,
} from './reglas-usuario';

// Repetir la contraseña se valida solo en el front: este DTO no lo recibe y,
// con forbidNonWhitelisted, un campo extra en el body da 400.
export class RegisterDto {
  @ApiProperty({ maxLength: NOMBRE_MAX, description: 'Con trim; obligatorio' })
  @NombreValido()
  nombre: string;

  @ApiProperty({ maxLength: NOMBRE_MAX, description: 'Con trim; obligatorio' })
  @ApellidoValido()
  apellido: string;

  @ApiProperty({ description: 'Se guarda con trim y en minúsculas' })
  @EmailValido()
  email: string;

  @ApiProperty({
    minLength: PASSWORD_MIN,
    maxLength: PASSWORD_MAX,
    description: 'Al menos una letra y un número',
  })
  @PasswordNueva()
  password: string;

  @ApiProperty({ enum: ['CLIENTE', 'ESPECIALISTA'] })
  @IsEnum(['CLIENTE', 'ESPECIALISTA'], {
    message: 'El rol tiene que ser CLIENTE o ESPECIALISTA',
  })
  rol: 'CLIENTE' | 'ESPECIALISTA';
}
