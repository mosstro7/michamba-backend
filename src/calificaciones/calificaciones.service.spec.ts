import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, Rol } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { CalificacionesService } from './calificaciones.service';

const PROPUESTA = {
  id: 'prop1',
  pedidoId: 'ped1',
  especialistaId: 'esp1',
  desenlace: 'CANCELADO_POR_CLIENTE',
  pedido: { clienteId: 'cli1', titulo: 'Prueba' },
};

const crear = (propuesta: unknown = PROPUESTA) => {
  const prisma = {
    propuesta: {
      findUnique: jest.fn().mockResolvedValue(propuesta),
      findMany: jest.fn().mockResolvedValue([]),
    },
    calificacion: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn((args) => Promise.resolve({ id: 'cal1', ...args.data })),
      aggregate: jest
        .fn()
        .mockResolvedValue({ _avg: { puntuacion: null }, _count: { _all: 0 } }),
      findMany: jest.fn().mockResolvedValue([]),
    },
    chat: { findMany: jest.fn().mockResolvedValue([]) },
    usuario: { findUnique: jest.fn().mockResolvedValue({ rol: Rol.CLIENTE }) },
    registroAuditoria: { create: jest.fn().mockResolvedValue({ id: 'reg1' }) },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((cb: (tx: unknown) => Promise<unknown>) =>
    cb(prisma),
  );
  const notifications = { notify: jest.fn() };
  const service = new CalificacionesService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
  );
  return { prisma, notifications, service };
};

const capturar = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as ConflictException;
  }
  throw new Error('esperaba un error');
};

const DTO = { propuestaId: 'prop1', puntuacion: 4 };

describe('CalificacionesService.crear', () => {
  it('el cliente dueño califica al especialista y se le avisa solo al especialista', async () => {
    const { prisma, notifications, service } = crear();

    const r = await service.crear('cli1', Rol.CLIENTE, {
      ...DTO,
      comentario: '  Bien  ',
    });

    expect(prisma.calificacion.create.mock.calls[0][0].data).toEqual({
      pedidoId: 'ped1',
      propuestaId: 'prop1',
      clienteId: 'cli1',
      especialistaId: 'esp1',
      direccion: 'CLIENTE_A_ESPECIALISTA',
      desenlace: 'CANCELADO_POR_CLIENTE',
      puntuacion: 4,
      comentario: 'Bien',
    });
    expect(r).toMatchObject({ id: 'cal1' });
    expect(notifications.notify).toHaveBeenCalledWith(
      'esp1',
      expect.objectContaining({ tipo: 'CALIFICACION_RECIBIDA' }),
      'cli1',
    );
  });

  it('el especialista califica al cliente (comentario opcional) y al cliente no se le avisa', async () => {
    const { prisma, notifications, service } = crear();

    await service.crear('esp1', Rol.ESPECIALISTA, DTO);

    expect(prisma.calificacion.create.mock.calls[0][0].data).toMatchObject({
      direccion: 'ESPECIALISTA_A_CLIENTE',
      comentario: null,
    });
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('propuesta inexistente: 404', async () => {
    const { service } = crear(null);

    await expect(
      service.crear('cli1', Rol.CLIENTE, DTO),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('quien no participó: 403 (también un cliente con rol cruzado)', async () => {
    const { prisma, service } = crear();

    await expect(
      service.crear('cli2', Rol.CLIENTE, DTO),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.crear('esp2', Rol.ESPECIALISTA, DTO),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.crear('cli1', Rol.ESPECIALISTA, DTO),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.calificacion.create).not.toHaveBeenCalled();
  });

  it('sin desenlace (nunca aceptada o en curso): 409 CALIFICACION_NO_DISPONIBLE', async () => {
    const { prisma, service } = crear({ ...PROPUESTA, desenlace: null });

    const e = await capturar(service.crear('cli1', Rol.CLIENTE, DTO));

    expect(e.getResponse()).toMatchObject({
      code: 'CALIFICACION_NO_DISPONIBLE',
    });
    expect(prisma.calificacion.create).not.toHaveBeenCalled();
  });

  it('el 403 se informa antes que el 409 de desenlace', async () => {
    const { service } = crear({ ...PROPUESTA, desenlace: null });

    await expect(
      service.crear('cli2', Rol.CLIENTE, DTO),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('duplicada: 409 CALIFICACION_DUPLICADA, buscando solo en su dirección', async () => {
    const { prisma, service } = crear();
    prisma.calificacion.findFirst.mockResolvedValue({ id: 'vieja' });

    const e = await capturar(service.crear('esp1', Rol.ESPECIALISTA, DTO));

    expect(e.getResponse()).toMatchObject({ code: 'CALIFICACION_DUPLICADA' });
    expect(prisma.calificacion.findFirst.mock.calls[0][0].where).toEqual({
      propuestaId: 'prop1',
      direccion: 'ESPECIALISTA_A_CLIENTE',
    });
  });

  it('carrera: el P2002 del unique se traduce a CALIFICACION_DUPLICADA', async () => {
    const { prisma, service } = crear();
    prisma.calificacion.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('dup', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );

    const e = await capturar(service.crear('cli1', Rol.CLIENTE, DTO));

    expect(e.getResponse()).toMatchObject({ code: 'CALIFICACION_DUPLICADA' });
  });
});

describe('CalificacionesService.pendientes', () => {
  it('filtra por su lado y su dirección, y resuelve el chat en una consulta', async () => {
    const { prisma, service } = crear();
    prisma.propuesta.findMany.mockResolvedValue([
      {
        id: 'prop1',
        pedidoId: 'ped1',
        especialistaId: 'esp1',
        desenlace: 'FINALIZADO',
        desenlaceEn: null,
        pedido: { id: 'ped1', titulo: 'Prueba', cliente: { id: 'cli1' } },
        especialista: { id: 'esp1' },
      },
    ]);
    prisma.chat.findMany.mockResolvedValue([
      { id: 'chat1', pedidoId: 'ped1', especialistaId: 'esp1' },
    ]);

    const r = await service.pendientes('esp1', Rol.ESPECIALISTA);

    expect(prisma.propuesta.findMany.mock.calls[0][0].where).toEqual({
      desenlace: { not: null },
      especialistaId: 'esp1',
      calificaciones: { none: { direccion: 'ESPECIALISTA_A_CLIENTE' } },
    });
    expect(r).toEqual([
      {
        propuestaId: 'prop1',
        desenlace: 'FINALIZADO',
        desenlaceEn: null,
        pedido: { id: 'ped1', titulo: 'Prueba' },
        contraparte: { id: 'cli1' },
        chatId: 'chat1',
      },
    ]);
    expect(prisma.chat.findMany).toHaveBeenCalledTimes(1);
  });

  it('cliente: sus pedidos y CLIENTE_A_ESPECIALISTA; sin resultados no consulta chats', async () => {
    const { prisma, service } = crear();

    expect(await service.pendientes('cli1', Rol.CLIENTE)).toEqual([]);
    expect(prisma.propuesta.findMany.mock.calls[0][0].where).toEqual({
      desenlace: { not: null },
      pedido: { clienteId: 'cli1' },
      calificaciones: { none: { direccion: 'CLIENTE_A_ESPECIALISTA' } },
    });
    expect(prisma.chat.findMany).not.toHaveBeenCalled();
  });
});

describe('CalificacionesService.deCliente', () => {
  it('solo ESPECIALISTA_A_CLIENTE, con promedio redondeado y cantidad', async () => {
    const { prisma, service } = crear();
    prisma.calificacion.aggregate.mockResolvedValue({
      _avg: { puntuacion: 3.666 },
      _count: { _all: 3 },
    });

    const r = await service.deCliente('cli1');

    expect(prisma.calificacion.aggregate.mock.calls[0][0].where).toEqual({
      clienteId: 'cli1',
      direccion: 'ESPECIALISTA_A_CLIENTE',
      ocultaEn: null, // Tanda Q
    });
    expect(r).toMatchObject({ clienteId: 'cli1', promedio: 3.7, cantidad: 3 });
  });

  it('un id que no es de un CLIENTE: 404', async () => {
    const { prisma, service } = crear();
    prisma.usuario.findUnique.mockResolvedValue({ rol: Rol.ESPECIALISTA });

    await expect(service.deCliente('esp1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
