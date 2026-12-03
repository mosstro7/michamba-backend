import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Rol } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { OrdersService } from './orders.service';

const PLOMERIA = { id: 'cat-plom', nombre: 'Plomería' };
const GAS = { id: 'cat-gas', nombre: 'Gas' };

const crear = (oficios: { id: string; nombre: string }[] = []) => {
  const prisma = {
    especialistaCategoria: {
      findMany: jest
        .fn()
        .mockResolvedValue(oficios.map((categoria) => ({ categoria }))),
    },
    pedido: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
    },
    solicitudCambio: { findFirst: jest.fn().mockResolvedValue(null) },
    categoria: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'cat-carp', nombre: 'Carpintería' },
        { id: 'cat-plom', nombre: 'Plomería' },
      ]),
    },
  };
  const service = new OrdersService(
    prisma as unknown as PrismaService,
    {} as NotificationsService,
  );
  return { prisma, service };
};

const whereDePedidos = (prisma: ReturnType<typeof crear>['prisma']) =>
  prisma.pedido.findMany.mock.calls[0][0].where;

describe('OrdersService.feed', () => {
  it('mios por defecto: solo pedidos ABIERTO de mis oficios', async () => {
    const { prisma, service } = crear([GAS, PLOMERIA]);

    const r = await service.feed('esp1', {});

    expect(r.alcance).toBe('mios');
    expect(r.sinOficios).toBe(false);
    expect(r.oficios).toEqual([GAS, PLOMERIA]);
    expect(whereDePedidos(prisma)).toEqual({
      estado: 'ABIERTO',
      categoriaId: { in: ['cat-gas', 'cat-plom'] },
    });
  });

  it('mios sin oficios: pedidos [] y sinOficios true, sin consultar pedidos', async () => {
    const { prisma, service } = crear([]);

    const r = await service.feed('esp1', { alcance: 'mios' });

    expect(r).toEqual({
      alcance: 'mios',
      oficios: [],
      sinOficios: true,
      pedidos: [],
    });
    expect(prisma.pedido.findMany).not.toHaveBeenCalled();
  });

  it('mios con categoriaIds acota a ese subconjunto', async () => {
    const { prisma, service } = crear([GAS, PLOMERIA]);

    await service.feed('esp1', { categoriaIds: ['cat-plom'] });

    expect(whereDePedidos(prisma).categoriaId).toEqual({ in: ['cat-plom'] });
  });

  it('mios con un id que no es suyo: 400', async () => {
    const { prisma, service } = crear([PLOMERIA]);

    await expect(
      service.feed('esp1', { categoriaIds: ['cat-plom', 'cat-carp'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.pedido.findMany).not.toHaveBeenCalled();
  });

  it('otros: rubros que no son míos; con un id mío da 400', async () => {
    const { prisma, service } = crear([PLOMERIA]);

    await service.feed('esp1', { alcance: 'otros', barrio: 'Palermo' });
    expect(whereDePedidos(prisma)).toEqual({
      estado: 'ABIERTO',
      categoriaId: { notIn: ['cat-plom'] },
      barrio: { contains: 'Palermo', mode: 'insensitive' },
    });

    await expect(
      service.feed('esp1', { alcance: 'otros', categoriaIds: ['cat-plom'] }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('otros sin oficios: todos los rubros, con puedeProponer false', async () => {
    const { prisma, service } = crear([]);
    prisma.pedido.findMany.mockResolvedValue([
      { id: 'p1', categoriaId: 'cat-carp', propuestas: [] },
    ]);

    const r = await service.feed('esp1', { alcance: 'otros' });

    expect(whereDePedidos(prisma).categoriaId).toEqual({ notIn: [] });
    expect(r.pedidos).toEqual([
      {
        id: 'p1',
        categoriaId: 'cat-carp',
        puedeProponer: false,
        yaPropuse: false,
      },
    ]);
  });

  it('marca puedeProponer y yaPropuse y no expone las propuestas', async () => {
    const { prisma, service } = crear([PLOMERIA]);
    prisma.pedido.findMany.mockResolvedValue([
      { id: 'p1', categoriaId: 'cat-plom', propuestas: [{ id: 'prop1' }] },
      { id: 'p2', categoriaId: 'cat-plom', propuestas: [] },
    ]);

    const r = await service.feed('esp1', {});

    expect(r.pedidos).toEqual([
      {
        id: 'p1',
        categoriaId: 'cat-plom',
        puedeProponer: true,
        yaPropuse: true,
      },
      {
        id: 'p2',
        categoriaId: 'cat-plom',
        puedeProponer: true,
        yaPropuse: false,
      },
    ]);
    const include = prisma.pedido.findMany.mock.calls[0][0].include;
    expect(include.propuestas).toEqual({
      where: { especialistaId: 'esp1' },
      select: { id: true },
      take: 1,
    });
  });
});

describe('OrdersService.findOne: privacidad', () => {
  const PEDIDO = {
    id: 'ped1',
    clienteId: 'cli1',
    propuestas: [
      {
        id: 'prop1',
        especialistaId: 'esp1',
        especialista: { id: 'esp1', perfil: null },
      },
    ],
  };

  const opcionesDePropuestas = (prisma: ReturnType<typeof crear>['prisma']) =>
    prisma.pedido.findUnique.mock.calls[0][0].include.propuestas;

  it('el CLIENTE dueño ve todas las propuestas, con oficios aplanados', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue(PEDIDO);

    const r = await service.findOne('ped1', 'cli1', Rol.CLIENTE);

    expect(opcionesDePropuestas(prisma).where).toBeUndefined();
    expect(r.propuestas[0].especialista).toEqual({ id: 'esp1', oficios: [] });
  });

  it('un CLIENTE que no es el dueño recibe 403', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue(PEDIDO);

    await expect(
      service.findOne('ped1', 'cli2', Rol.CLIENTE),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('un ESPECIALISTA solo trae su propia propuesta', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue({ ...PEDIDO, propuestas: [] });

    await service.findOne('ped1', 'esp2', Rol.ESPECIALISTA);

    expect(opcionesDePropuestas(prisma).where).toEqual({
      especialistaId: 'esp2',
    });
  });

  it('el ADMIN ve todo', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue(PEDIDO);

    const r = await service.findOne('ped1', 'adm1', Rol.ADMIN);

    expect(opcionesDePropuestas(prisma).where).toBeUndefined();
    expect(r.propuestas).toHaveLength(1);
  });
});

describe('OrdersService.findOne: solicitudPendiente', () => {
  const PEDIDO = { id: 'ped1', clienteId: 'cli1', propuestas: [] };

  it('el dueño ve su solicitud de rubro pendiente con nombres de categorías', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue(PEDIDO);
    prisma.solicitudCambio.findFirst.mockResolvedValue({
      id: 'sol1',
      tipo: 'CAMBIO_RUBRO_PEDIDO',
      categoriasActuales: ['cat-carp'],
      categoriasPropuestas: ['cat-plom'],
    });

    const r = await service.findOne('ped1', 'cli1', Rol.CLIENTE);

    expect(prisma.solicitudCambio.findFirst.mock.calls[0][0].where).toEqual({
      pedidoId: 'ped1',
      tipo: 'CAMBIO_RUBRO_PEDIDO',
      estado: 'PENDIENTE',
    });
    expect(r).toMatchObject({
      solicitudPendiente: {
        id: 'sol1',
        propuestas: [{ id: 'cat-plom', nombre: 'Plomería' }],
      },
    });
  });

  it('el dueño sin solicitud pendiente recibe null', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue(PEDIDO);

    const r = await service.findOne('ped1', 'cli1', Rol.CLIENTE);

    expect(r).toMatchObject({ solicitudPendiente: null });
  });

  it('especialista y admin no reciben el campo', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue(PEDIDO);

    const esp = await service.findOne('ped1', 'esp1', Rol.ESPECIALISTA);
    const adm = await service.findOne('ped1', 'adm1', Rol.ADMIN);

    expect(esp).not.toHaveProperty('solicitudPendiente');
    expect(adm).not.toHaveProperty('solicitudPendiente');
    expect(prisma.solicitudCambio.findFirst).not.toHaveBeenCalled();
  });
});
