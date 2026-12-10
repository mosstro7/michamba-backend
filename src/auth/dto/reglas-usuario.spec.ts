import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { FinalizeOrderDto } from '../../orders/dto/finalize-order.dto';
import { UpdateMeDto } from '../../users/dto/update-me.dto';
import { LoginDto } from './login.dto';
import { RegisterDto } from './register.dto';

const parsear = async <T extends object>(
  clase: new () => T,
  body: Record<string, unknown>,
) => {
  const dto = plainToInstance(clase, body);
  const errores = await validate(dto, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  const mensajes = errores.flatMap((e) => Object.values(e.constraints ?? {}));
  return { dto, campos: errores.map((e) => e.property), mensajes };
};

const REGISTRO = {
  nombre: '  Ana  ',
  apellido: ' Paz ',
  email: '  Ana.Paz@Prueba.TEST ',
  password: 'clave123',
  rol: 'CLIENTE',
};

describe('RegisterDto (Tanda Q)', () => {
  it('recorta nombre y apellido y normaliza el email', async () => {
    const { dto, campos } = await parsear(RegisterDto, REGISTRO);
    expect(campos).toEqual([]);
    expect(dto.nombre).toBe('Ana');
    expect(dto.apellido).toBe('Paz');
    expect(dto.email).toBe('ana.paz@prueba.test');
  });

  it('nombre y apellido obligatorios, también en blanco', async () => {
    const sinApellido = { ...REGISTRO } as Record<string, unknown>;
    delete sinApellido.apellido;
    const a = await parsear(RegisterDto, sinApellido);
    expect(a.campos).toEqual(['apellido']);
    expect(a.mensajes).toContain('Ingresá tu apellido');

    const b = await parsear(RegisterDto, { ...REGISTRO, nombre: '   ' });
    expect(b.campos).toEqual(['nombre']);
    expect(b.mensajes).toEqual(['Ingresá tu nombre']);
  });

  it('nombre y apellido hasta 60 caracteres', async () => {
    const ok = await parsear(RegisterDto, {
      ...REGISTRO,
      nombre: 'a'.repeat(60),
      apellido: 'b'.repeat(60),
    });
    expect(ok.campos).toEqual([]);
    const largo = await parsear(RegisterDto, {
      ...REGISTRO,
      nombre: 'a'.repeat(61),
      apellido: 'b'.repeat(61),
    });
    expect(largo.mensajes.sort()).toEqual([
      'El apellido puede tener hasta 60 caracteres',
      'El nombre puede tener hasta 60 caracteres',
    ]);
  });

  it.each([
    ['clave12', 'La contraseña debe tener al menos 8 caracteres'],
    [
      'a1'.repeat(36) + 'x',
      'La contraseña puede tener como máximo 72 caracteres',
    ],
    ['soloLetras', 'La contraseña debe tener al menos una letra y un número'],
    ['12345678', 'La contraseña debe tener al menos una letra y un número'],
  ])('contraseña inválida %#', async (password, mensaje) => {
    const { campos, mensajes } = await parsear(RegisterDto, {
      ...REGISTRO,
      password,
    });
    expect(campos).toEqual(['password']);
    expect(mensajes).toContain(mensaje);
  });

  it.each(['clave123', 'ñandú2026', 'a1'.repeat(36), 'Con espacios 1'])(
    'contraseña válida: %s',
    async (password) => {
      const { campos } = await parsear(RegisterDto, { ...REGISTRO, password });
      expect(campos).toEqual([]);
    },
  );

  it('email inválido', async () => {
    const { mensajes } = await parsear(RegisterDto, {
      ...REGISTRO,
      email: 'no-es-email',
    });
    expect(mensajes).toEqual(['Ingresá un email válido']);
  });

  it('el campo de repetir contraseña no existe en el backend (400)', async () => {
    const { campos } = await parsear(RegisterDto, {
      ...REGISTRO,
      repetirPassword: REGISTRO.password,
    });
    expect(campos).toEqual(['repetirPassword']);
  });
});

describe('LoginDto (Tanda Q)', () => {
  it('normaliza el email y no exige largo de contraseña', async () => {
    const { dto, campos } = await parsear(LoginDto, {
      email: ' ANA@Prueba.test ',
      password: 'vieja6',
    });
    expect(campos).toEqual([]);
    expect(dto.email).toBe('ana@prueba.test');
  });
});

describe('UpdateMeDto nombre y apellido (Tanda Q)', () => {
  it('son opcionales y se recortan', async () => {
    expect((await parsear(UpdateMeDto, {})).campos).toEqual([]);
    const { dto, campos } = await parsear(UpdateMeDto, {
      nombre: ' Ana ',
      apellido: ' Paz ',
    });
    expect(campos).toEqual([]);
    expect(dto.nombre).toBe('Ana');
    expect(dto.apellido).toBe('Paz');
  });

  it('no se pueden vaciar ni mandar null', async () => {
    const { campos } = await parsear(UpdateMeDto, {
      nombre: '  ',
      apellido: null,
    });
    expect(campos.sort()).toEqual(['apellido', 'nombre']);
  });
});

describe('FinalizeOrderDto.comentario (Tanda Q)', () => {
  it('recorta y limita a 500', async () => {
    const ok = await parsear(FinalizeOrderDto, {
      puntuacion: 5,
      comentario: '  Excelente  ',
    });
    expect(ok.campos).toEqual([]);
    expect(ok.dto.comentario).toBe('Excelente');

    const largo = await parsear(FinalizeOrderDto, {
      puntuacion: 5,
      comentario: 'x'.repeat(501),
    });
    expect(largo.campos).toEqual(['comentario']);

    const blanco = await parsear(FinalizeOrderDto, {
      puntuacion: 5,
      comentario: '   ',
    });
    expect(blanco.campos).toEqual(['comentario']);
  });
});
