import {
  ForbiddenException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Rol } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { PrismaService } from '../prisma/prisma.service';
import { AuthService } from './auth.service';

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
