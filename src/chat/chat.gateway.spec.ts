import { ConfigService } from '@nestjs/config';
import { JwtService, TokenExpiredError } from '@nestjs/jwt';
import { Server, Socket } from 'socket.io';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { ChatGateway } from './chat.gateway';
import { ChatService } from './chat.service';

type Middleware = (socket: Socket, next: (err?: Error) => void) => void;

const crear = (activo: boolean | null) => {
  const jwt = {
    verify: jest.fn().mockReturnValue({ sub: 'u1', rol: 'CLIENTE' }),
  };
  const prisma = {
    usuario: {
      findUnique: jest
        .fn()
        .mockResolvedValue(activo === null ? null : { activo }),
    },
  };
  const realtime = new RealtimeService();
  const gateway = new ChatGateway(
    {} as ChatService,
    jwt as unknown as JwtService,
    { getOrThrow: () => 'secreto' } as unknown as ConfigService,
    realtime,
    prisma as unknown as PrismaService,
  );
  let middleware: Middleware | undefined;
  const server = {
    use: jest.fn((m: Middleware) => {
      middleware = m;
    }),
  };
  gateway.afterInit(server as unknown as Server);
  return { gateway, jwt, prisma, middleware: middleware! };
};

const socketCon = (token?: string) =>
  ({
    handshake: { auth: token ? { token } : {}, headers: {} },
    data: {},
  }) as unknown as Socket;

/** Corre el middleware y devuelve lo que recibió next(). */
const conectar = (middleware: Middleware, socket: Socket) =>
  new Promise<Error | undefined>((resolve) => middleware(socket, resolve));

describe('ChatGateway: middleware de autenticación (Tanda I)', () => {
  it('usuario activo con JWT válido: conecta y deja userId y rol en el socket', async () => {
    const { middleware, prisma } = crear(true);
    const socket = socketCon('tok');

    const err = await conectar(middleware, socket);

    expect(err).toBeUndefined();
    expect(socket.data).toEqual({ userId: 'u1', rol: 'CLIENTE' });
    expect(prisma.usuario.findUnique).toHaveBeenCalledWith({
      where: { id: 'u1' },
      select: { activo: true },
    });
  });

  it('usuario desactivado con un access token todavía vigente: USUARIO_INACTIVO', async () => {
    const { middleware } = crear(false);
    const socket = socketCon('tok');

    const err = await conectar(middleware, socket);

    expect(err).toBeInstanceOf(Error);
    expect((err as Error & { data: unknown }).data).toEqual({
      code: 'USUARIO_INACTIVO',
    });
    expect(socket.data).toEqual({});
  });

  it('usuario que ya no existe: USUARIO_INACTIVO', async () => {
    const { middleware } = crear(null);

    const err = await conectar(middleware, socketCon('tok'));

    expect((err as Error & { data: unknown }).data).toEqual({
      code: 'USUARIO_INACTIVO',
    });
  });

  it('sin token, token vencido o inválido: los códigos de siempre, sin consultar la base', async () => {
    const { middleware, jwt, prisma } = crear(true);

    const sinToken = await conectar(middleware, socketCon());
    jwt.verify.mockImplementationOnce(() => {
      throw new TokenExpiredError('jwt expired', new Date());
    });
    const vencido = await conectar(middleware, socketCon('tok'));
    jwt.verify.mockImplementationOnce(() => {
      throw new Error('invalid signature');
    });
    const invalido = await conectar(middleware, socketCon('tok'));

    const codigo = (e?: Error) =>
      (e as Error & { data: { code: string } }).data.code;
    expect([codigo(sinToken), codigo(vencido), codigo(invalido)]).toEqual([
      'TOKEN_MISSING',
      'TOKEN_EXPIRED',
      'TOKEN_INVALID',
    ]);
    expect(prisma.usuario.findUnique).not.toHaveBeenCalled();
  });
});

describe('RealtimeService.disconnectUser', () => {
  it('desconecta (cerrando la conexión) todos los sockets de la sala del usuario', () => {
    const realtime = new RealtimeService();
    const disconnectSockets = jest.fn();
    const server = { in: jest.fn().mockReturnValue({ disconnectSockets }) };
    realtime.setServer(server as unknown as Server);

    realtime.disconnectUser('u1');

    expect(server.in).toHaveBeenCalledWith('user:u1');
    expect(disconnectSockets).toHaveBeenCalledWith(true);
  });

  it('sin server todavía no hace nada', () => {
    expect(() => new RealtimeService().disconnectUser('u1')).not.toThrow();
  });
});
