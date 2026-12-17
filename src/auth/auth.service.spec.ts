import {
  ForbiddenException,
  HttpException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Rol } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';
import { BLOQUEO_MS, LimiteLoginService } from './limite-login';

const PASSWORD = 'Correcta1!';

const crear = async (usuario: Record<string, unknown> | null) => {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const prisma = {
    usuario: {
      findUnique: jest
        .fn()
        .mockResolvedValue(usuario && { passwordHash, ...usuario }),
      create: jest.fn().mockResolvedValue({
        id: 'nuevo1',
        nombre: 'Ana',
        email: 'ana@prueba.test',
        rol: Rol.CLIENTE,
      }),
    },
    registroAuditoria: { create: jest.fn().mockResolvedValue({ id: 'reg1' }) },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma),
  );
  const jwt = { sign: jest.fn().mockReturnValue('token') };
  const config = {
    getOrThrow: jest.fn().mockReturnValue('secreto'),
    get: jest.fn((_k: string, d: string) => d),
  };
  const service = new AuthService(
    prisma as unknown as PrismaService,
    jwt as unknown as JwtService,
    config as unknown as ConfigService,
    new LimiteLoginService(),
  );
  return { prisma, service };
};

const USUARIO = {
  id: 'u1',
  nombre: 'Ana',
  apellido: 'Paz',
  email: 'ana@prueba.test',
  rol: Rol.CLIENTE,
  verificado: false,
  activo: true,
};

const registros = (prisma: Awaited<ReturnType<typeof crear>>['prisma']) =>
  prisma.registroAuditoria.create.mock.calls.map(
    ([args]: [{ data: Record<string, unknown> }]) => args.data,
  );

describe('AuthService.login: auditoría best-effort', () => {
  it('éxito: un LOGIN con el actor y su rol', async () => {
    const { prisma, service } = await crear(USUARIO);

    const r = await service.login({ email: USUARIO.email, password: PASSWORD });

    expect(r.accessToken).toBe('token');
    expect(registros(prisma)).toEqual([
      expect.objectContaining({
        actorId: 'u1',
        actorRol: Rol.CLIENTE,
        accion: 'LOGIN',
        entidad: 'USUARIO',
        entidadId: 'u1',
      }),
    ]);
  });

  it('contraseña mala: LOGIN_FALLIDO con causa PASSWORD y 401', async () => {
    const { prisma, service } = await crear(USUARIO);

    await expect(
      service.login({ email: USUARIO.email, password: 'otra' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(registros(prisma)).toEqual([
      expect.objectContaining({
        actorId: 'u1',
        accion: 'LOGIN_FALLIDO',
        metadata: { causa: 'PASSWORD' },
      }),
    ]);
  });

  it('cuenta desactivada con contraseña correcta: 403 CUENTA_DESACTIVADA y LOGIN_FALLIDO INACTIVO', async () => {
    const { prisma, service } = await crear({ ...USUARIO, activo: false });

    const e = await service
      .login({ email: USUARIO.email, password: PASSWORD })
      .catch((x: ForbiddenException) => x);

    expect(e).toBeInstanceOf(ForbiddenException);
    expect((e as ForbiddenException).getResponse()).toEqual({
      statusCode: 403,
      code: 'CUENTA_DESACTIVADA',
      message:
        'Tu cuenta está desactivada. Si creés que es un error, escribinos a admin@michamba.com.',
    });
    expect(registros(prisma)).toEqual([
      expect.objectContaining({
        accion: 'LOGIN_FALLIDO',
        metadata: { causa: 'INACTIVO' },
      }),
    ]);
  });

  it('cuenta desactivada con contraseña mala: el 401 de siempre, causa PASSWORD', async () => {
    const { prisma, service } = await crear({ ...USUARIO, activo: false });

    const e = await service
      .login({ email: USUARIO.email, password: 'Otra1234!' })
      .catch((x: UnauthorizedException) => x);

    expect(e).toBeInstanceOf(UnauthorizedException);
    expect((e as UnauthorizedException).message).toBe('Credenciales inválidas');
    expect(registros(prisma)).toEqual([
      expect.objectContaining({
        accion: 'LOGIN_FALLIDO',
        metadata: { causa: 'PASSWORD' },
      }),
    ]);
  });

  it('email inexistente: 401 y nada registrado', async () => {
    const { prisma, service } = await crear(null);

    await expect(
      service.login({ email: 'nadie@prueba.test', password: PASSWORD }),
    ).rejects.toThrow('Credenciales inválidas');
    expect(prisma.registroAuditoria.create).not.toHaveBeenCalled();
  });

  it('si el registro falla, el login responde igual', async () => {
    const { prisma, service } = await crear(USUARIO);
    prisma.registroAuditoria.create.mockRejectedValue(new Error('base caída'));
    const log = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    const r = await service.login({ email: USUARIO.email, password: PASSWORD });

    expect(r.user.id).toBe('u1');
    expect(log).toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('AuthService.login: límite de intentos fallidos', () => {
  const IP = '200.1.2.3';
  type Servicio = Awaited<ReturnType<typeof crear>>['service'];
  const estado = (
    s: Servicio,
    password: string,
    ip: string | null = IP,
    email = USUARIO.email,
  ) =>
    s.login({ email, password }, ip).then(
      () => 200,
      (e: HttpException) => e.getStatus(),
    );
  const fallar = async (s: Servicio, veces: number, email = USUARIO.email) => {
    const r: number[] = [];
    for (let i = 0; i < veces; i++) r.push(await estado(s, 'mala', IP, email));
    return r;
  };

  afterEach(() => jest.restoreAllMocks());

  it('5 × 401 y después 429 aunque la contraseña sea correcta, sin mirar la base', async () => {
    const { prisma, service } = await crear(USUARIO);

    expect(await fallar(service, 5)).toEqual([401, 401, 401, 401, 401]);
    prisma.usuario.findUnique.mockClear();
    expect(await estado(service, PASSWORD)).toBe(429);
    expect(prisma.usuario.findUnique).not.toHaveBeenCalled();
  });

  it('a los 15 minutos vuelve a entrar', async () => {
    const { service } = await crear(USUARIO);
    await fallar(service, 5);
    const ahora = Date.now();

    jest.spyOn(Date, 'now').mockReturnValue(ahora + BLOQUEO_MS);
    expect(await estado(service, PASSWORD)).toBe(200);
  });

  it('un login correcto borra el contador', async () => {
    const { service } = await crear(USUARIO);
    await fallar(service, 4);
    expect(await estado(service, PASSWORD)).toBe(200);
    await fallar(service, 4);
    expect(await estado(service, PASSWORD)).toBe(200);
  });

  it('no bloquea otro email en la misma IP ni el mismo email en otra IP', async () => {
    const { service } = await crear(USUARIO);
    await fallar(service, 5);
    expect(await estado(service, PASSWORD, IP, 'beto@prueba.test')).toBe(200);
    expect(await estado(service, PASSWORD, '200.9.9.9')).toBe(200);
  });

  it('email inexistente: el mismo 5 × 401 y 429, sin auditoría', async () => {
    const { prisma, service } = await crear(null);
    expect(await fallar(service, 6)).toEqual([401, 401, 401, 401, 401, 429]);
    expect(prisma.registroAuditoria.create).not.toHaveBeenCalled();
  });

  it('una ráfaga en paralelo no consigue más de 5 respuestas', async () => {
    const { service } = await crear(USUARIO);
    const r = await Promise.all(
      Array.from({ length: 20 }, () => estado(service, 'mala')),
    );
    expect(r.filter((x) => x === 401)).toHaveLength(5);
    expect(r.filter((x) => x === 429)).toHaveLength(15);
  });

  it('cuenta desactivada con la contraseña correcta: no suma fallidos', async () => {
    const { service } = await crear({ ...USUARIO, activo: false });
    for (let i = 0; i < 6; i++)
      expect(await estado(service, PASSWORD)).toBe(403);
  });

  it('audita el bloqueo una sola vez, sin email ni IP', async () => {
    const { prisma, service } = await crear(USUARIO);
    await fallar(service, 8);

    const acciones = registros(prisma).map((r) => r.accion);
    expect(acciones.filter((a) => a === 'LOGIN_FALLIDO')).toHaveLength(5);
    expect(
      registros(prisma).filter((r) => r.accion === 'LOGIN_BLOQUEADO'),
    ).toEqual([
      expect.objectContaining({
        actorId: 'u1',
        entidadId: 'u1',
        metadata: { intentos: 5, minutos: 15 },
      }),
    ]);
  });
});

describe('AuthService.register', () => {
  it('USUARIO_REGISTRADO en la misma transacción, solo con el rol', async () => {
    const { prisma, service } = await crear(null);

    await service.register({
      nombre: 'Ana',
      email: 'ana@prueba.test',
      password: PASSWORD,
      rol: Rol.CLIENTE,
    } as never);

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(registros(prisma)).toEqual([
      expect.objectContaining({
        actorId: 'nuevo1',
        accion: 'USUARIO_REGISTRADO',
        entidadId: 'nuevo1',
        metadata: { rol: Rol.CLIENTE },
      }),
    ]);
  });
});
