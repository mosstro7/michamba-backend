import { applyDecorators } from '@nestjs/common';
import {
  IsEmail,
  IsNotEmpty,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import { NormalizarEmail, Recortar } from '../../common/textos';

// Tanda Q: reglas del registro, compartidas con PATCH /usuarios/me (nombre y
// apellido). Las cuentas existentes no se tocan: el login no exige largo, así
// que una contraseña vieja de 6 o 7 caracteres sigue entrando.
export const NOMBRE_MAX = 60;
export const PASSWORD_MIN = 8;
// bcrypt ignora lo que pasa de 72 bytes: dos contraseñas que difieren después
// del carácter 72 serían la misma.
export const PASSWORD_MAX = 72;

/** Al menos una letra (con tildes y ñ) y al menos un número. */
const LETRA_Y_NUMERO = /^(?=.*\p{L})(?=.*\d)/su;

export const NombreValido = () =>
  applyDecorators(
    Recortar(),
    IsString({ message: 'Ingresá tu nombre' }),
    IsNotEmpty({ message: 'Ingresá tu nombre' }),
    MaxLength(NOMBRE_MAX, {
      message: `El nombre puede tener hasta ${NOMBRE_MAX} caracteres`,
    }),
  );

export const ApellidoValido = () =>
  applyDecorators(
    Recortar(),
    IsString({ message: 'Ingresá tu apellido' }),
    IsNotEmpty({ message: 'Ingresá tu apellido' }),
    MaxLength(NOMBRE_MAX, {
      message: `El apellido puede tener hasta ${NOMBRE_MAX} caracteres`,
    }),
  );

export const EmailValido = () =>
  applyDecorators(
    NormalizarEmail(),
    IsEmail({}, { message: 'Ingresá un email válido' }),
  );

export const PasswordNueva = () =>
  applyDecorators(
    IsString({ message: 'Ingresá una contraseña' }),
    MinLength(PASSWORD_MIN, {
      message: `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres`,
    }),
    MaxLength(PASSWORD_MAX, {
      message: `La contraseña puede tener como máximo ${PASSWORD_MAX} caracteres`,
    }),
    Matches(LETRA_Y_NUMERO, {
      message: 'La contraseña debe tener al menos una letra y un número',
    }),
  );
