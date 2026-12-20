import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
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
    calificacion: { groupBy: jest.fn().mockResolvedValue([]) },
    categoria: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'cat-carp', nombre: 'Carpintería' },
        { id: 'cat-plom', nombre: 'Plomería' },
      ]),
    },
    // Tanda S2: ofertas para la estimación de GET /orders/:id (sin ofertas).
    propuesta: { findMany: jest.fn().mockResolvedValue([]) },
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
      cliente: { activo: true },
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
      cliente: { activo: true },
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
      {
        id: 'p1',
        categoriaId: 'cat-carp',
        clienteId: 'cli1',
        propuestas: [],
        fotos: [],
        _count: { propuestas: 0, fotos: 0 },
      },
    ]);

    const r = await service.feed('esp1', { alcance: 'otros' });

    expect(whereDePedidos(prisma).categoriaId).toEqual({ notIn: [] });
    expect(r.pedidos).toEqual([
      {
        id: 'p1',
        categoriaId: 'cat-carp',
        clienteId: 'cli1',
        _count: { propuestas: 0 },
        fotoPortada: null,
        cantidadFotos: 0,
        cliente: { calificacion: { promedio: null, cantidad: 0 } },
        puedeProponer: false,
        yaPropuse: false,
      },
    ]);
  });

  it('marca puedeProponer y yaPropuse y no expone las propuestas', async () => {
    const { prisma, service } = crear([PLOMERIA]);
    prisma.pedido.findMany.mockResolvedValue([
      {
        id: 'p1',
        categoriaId: 'cat-plom',
        propuestas: [{ id: 'prop1' }],
        fotos: [],
        _count: { propuestas: 0, fotos: 0 },
      },
      {
        id: 'p2',
        categoriaId: 'cat-plom',
        propuestas: [],
        fotos: [],
        _count: { propuestas: 0, fotos: 0 },
      },
    ]);

    const r = await service.feed('esp1', {});

    expect(r.pedidos).toMatchObject([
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
    expect(r.pedidos[0]).not.toHaveProperty('propuestas');
    const include = prisma.pedido.findMany.mock.calls[0][0].include;
    expect(include.propuestas).toEqual({
      where: { especialistaId: 'esp1' },
      select: { id: true },
      take: 1,
    });
  });
});

describe('OrdersService: clientes desactivados (Tanda I)', () => {
  it('GET /orders y el feed no traen pedidos de clientes inactivos, y exponen cliente.activo', async () => {
    const { prisma, service } = crear([PLOMERIA]);

    await service.findAll({});
    await service.feed('esp1', { alcance: 'otros' });

    const [listado, feed] = prisma.pedido.findMany.mock.calls.map(
      ([args]) => args,
    );
    expect(listado.where).toMatchObject({ cliente: { activo: true } });
    expect(listado.include.cliente.select).toMatchObject({ activo: true });
    expect(feed.where).toMatchObject({ cliente: { activo: true } });
    expect(feed.include.cliente.select).toMatchObject({ activo: true });
  });
});

describe('OrdersService.findOne: privacidad', () => {
  const PEDIDO = {
    id: 'ped1',
    clienteId: 'cli1',
    fotos: [],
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
    expect(r.propuestas[0].especialista).toEqual({
      id: 'esp1',
      oficios: [],
      calificacion: { promedio: null, cantidad: 0 },
    });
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
  const PEDIDO = { id: 'ped1', clienteId: 'cli1', propuestas: [], fotos: [] };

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

describe('OrdersService: desenlace en finalizar y cancelar', () => {
  const PEDIDO_EN_PROGRESO = {
    id: 'ped1',
    titulo: 'Prueba',
    clienteId: 'cli1',
    estado: 'EN_PROGRESO',
  };

  const crearTransiciones = () => {
    const prisma = {
      pedido: {
        findUnique: jest.fn().mockResolvedValue(PEDIDO_EN_PROGRESO),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      propuesta: {
        findFirst: jest
          .fn()
          .mockResolvedValue({
            id: 'prop1',
            especialistaId: 'esp1',
            precioOferta: 1000,
          }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        updateManyAndReturn: jest
          .fn()
          .mockResolvedValue([{ id: 'prop1', especialistaId: 'esp1' }]),
      },
      calificacion: {
        create: jest.fn().mockResolvedValue({ id: 'cal1' }),
      },
      registroAuditoria: {
        create: jest.fn().mockResolvedValue({ id: 'reg1' }),
      },
      solicitudCambio: {
        updateManyAndReturn: jest.fn().mockResolvedValue([]),
      },
      chat: { findMany: jest.fn().mockResolvedValue([]) }, // Tanda N
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((arg: unknown) =>
      typeof arg === 'function'
        ? (arg as (tx: unknown) => Promise<unknown>)(prisma)
        : Promise.all(arg as unknown[]),
    );
    const notifications = { notify: jest.fn() };
    const service = new OrdersService(
      prisma as unknown as PrismaService,
      notifications as unknown as NotificationsService,
    );
    return { prisma, notifications, service };
  };

  it('finalizar: desenlace FINALIZADO en la propuesta y calificación con propuestaId, en una transacción', async () => {
    const { prisma, service } = crearTransiciones();

    const r = await service.finalizar('ped1', 'cli1', {
      puntuacion: 5,
      comentario: 'Bien',
    });

    expect(r).toEqual({ id: 'cal1' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.pedido.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 'ped1', clienteId: 'cli1', estado: 'EN_PROGRESO' },
      data: { estado: 'FINALIZADO' },
    });
    expect(prisma.propuesta.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'prop1', estado: 'ACEPTADA', desenlace: null },
      data: { desenlace: 'FINALIZADO' },
    });
    expect(prisma.calificacion.create.mock.calls[0][0].data).toMatchObject({
      pedidoId: 'ped1',
      propuestaId: 'prop1',
      direccion: 'CLIENTE_A_ESPECIALISTA',
      desenlace: 'FINALIZADO',
      puntuacion: 5,
    });
  });

  it('finalizar: si el pedido dejó de estar EN_PROGRESO, 409 sin calificación ni aviso', async () => {
    const { prisma, notifications, service } = crearTransiciones();
    prisma.pedido.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.finalizar('ped1', 'cli1', { puntuacion: 5, comentario: 'Bien' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.calificacion.create).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('cancela el cliente: pedido CANCELADO y propuesta CANCELADA con desenlace, en una transacción', async () => {
    const { prisma, service } = crearTransiciones();

    const r = await service.cancel('ped1', 'cli1', Rol.CLIENTE, 'motivo');

    expect(r).toEqual({ estado: 'CANCELADO' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.pedido.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 'ped1', clienteId: 'cli1', estado: 'EN_PROGRESO' },
      data: {
        estado: 'CANCELADO',
        canceladoPor: 'CLIENTE',
        motivoCancelacion: 'motivo',
        canceladoEn: expect.any(Date),
      },
    });
    expect(prisma.propuesta.updateManyAndReturn.mock.calls[0][0]).toMatchObject(
      {
        where: { pedidoId: 'ped1', estado: 'ACEPTADA' },
        data: { estado: 'CANCELADA', desenlace: 'CANCELADO_POR_CLIENTE' },
      },
    );
  });

  it('se retira el especialista: pedido ABIERTO y propuesta RETIRADA con desenlace ESPECIALISTA_SE_RETIRO', async () => {
    const { prisma, service } = crearTransiciones();

    const r = await service.cancel('ped1', 'esp1', Rol.ESPECIALISTA, 'motivo');

    expect(r).toEqual({ estado: 'ABIERTO' });
    expect(prisma.propuesta.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'prop1', especialistaId: 'esp1', estado: 'ACEPTADA' },
      data: { estado: 'RETIRADA', desenlace: 'ESPECIALISTA_SE_RETIRO' },
    });
    expect(prisma.pedido.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 'ped1', estado: 'EN_PROGRESO' },
      data: { estado: 'ABIERTO' },
    });
  });

  it('cliente y especialista cancelan a la vez: el que llega segundo recibe 409', async () => {
    const { prisma, notifications, service } = crearTransiciones();
    prisma.pedido.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.cancel('ped1', 'esp1', Rol.ESPECIALISTA, 'motivo'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.propuesta.updateMany).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });
});

describe('OrdersService: reputación y privacidad de cliente.calificacion', () => {
  const PEDIDO = {
    id: 'ped1',
    clienteId: 'cli1',
    cliente: { id: 'cli1', nombre: 'Ana' },
    fotos: [],
    _count: { propuestas: 0, fotos: 0 },
    propuestas: [
      {
        id: 'prop1',
        especialistaId: 'esp1',
        especialista: { id: 'esp1', perfil: null },
      },
    ],
  };

  it('feed (ESPECIALISTA): cliente.calificacion con un solo groupBy', async () => {
    const { prisma, service } = crear([PLOMERIA]);
    prisma.pedido.findMany.mockResolvedValue([
      { ...PEDIDO, categoriaId: 'cat-plom', propuestas: [] },
      { ...PEDIDO, id: 'ped2', categoriaId: 'cat-plom', propuestas: [] },
    ]);
    prisma.calificacion.groupBy.mockResolvedValue([
      { clienteId: 'cli1', _avg: { puntuacion: 3.5 }, _count: { _all: 2 } },
    ]);

    const r = await service.feed('esp1', {});

    expect(prisma.calificacion.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.calificacion.groupBy.mock.calls[0][0].where).toMatchObject({
      direccion: 'ESPECIALISTA_A_CLIENTE',
    });
    expect(r.pedidos[1].cliente).toEqual({
      id: 'cli1',
      nombre: 'Ana',
      calificacion: { promedio: 3.5, cantidad: 2 },
    });
  });

  it('GET /orders/:id del ESPECIALISTA: cliente.calificacion, sin reputación de especialistas', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue(PEDIDO);

    const r = await service.findOne('ped1', 'esp1', Rol.ESPECIALISTA);

    expect(r.cliente).toHaveProperty('calificacion');
    expect(r.propuestas[0].especialista).not.toHaveProperty('calificacion');
    expect(prisma.calificacion.groupBy.mock.calls[0][0].by).toEqual([
      'clienteId',
    ]);
  });

  it('el CLIENTE nunca recibe cliente.calificacion: GET /orders/:id, /orders y /orders/mine', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue(PEDIDO);
    prisma.pedido.findMany.mockResolvedValue([PEDIDO]);

    const detalle = await service.findOne('ped1', 'cli1', Rol.CLIENTE);
    const abiertos = await service.findAll({});
    const mios = await service.findByCliente('cli1');

    expect(detalle.cliente).not.toHaveProperty('calificacion');
    expect(detalle.propuestas[0].especialista).toHaveProperty('calificacion');
    for (const p of [...abiertos, ...mios]) {
      expect((p as Record<string, unknown>).cliente).not.toHaveProperty(
        'calificacion',
      );
    }
    // Ninguna consulta de reputación de clientes en las respuestas del CLIENTE.
    for (const [args] of prisma.calificacion.groupBy.mock.calls) {
      expect(args.by).not.toContain('clienteId');
    }
  });
});

// Tanda P: el cliente cancela un pedido ABIERTO.
describe('OrdersService.cancel: pedido ABIERTO (Tanda P)', () => {
  const ABIERTO = {
    id: 'ped1',
    titulo: 'Prueba',
    clienteId: 'cli1',
    estado: 'ABIERTO',
  };

  const crearAbierto = () => {
    const prisma = {
      pedido: {
        findUnique: jest.fn().mockResolvedValue(ABIERTO),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      propuesta: {
        updateManyAndReturn: jest.fn().mockResolvedValue([
          { id: 'prop1', especialistaId: 'esp1' },
          { id: 'prop2', especialistaId: 'esp2' },
        ]),
      },
      solicitudCambio: {
        updateManyAndReturn: jest.fn().mockResolvedValue([{ id: 'sol1' }]),
      },
      registroAuditoria: {
        create: jest.fn().mockResolvedValue({ id: 'reg1' }),
      },
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(prisma),
    );
    const notifications = { notify: jest.fn() };
    const service = new OrdersService(
      prisma as unknown as PrismaService,
      notifications as unknown as NotificationsService,
    );
    return { prisma, notifications, service };
  };

  it('pedido primero y condicional; PENDIENTE a CANCELADA sin desenlace; solicitud de rubro cancelada', async () => {
    const { prisma, service } = crearAbierto();

    const r = await service.cancel(
      'ped1',
      'cli1',
      Rol.CLIENTE,
      '  Ya lo arreglé  ',
    );

    expect(r).toEqual({ estado: 'CANCELADO' });
    expect(prisma.pedido.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 'ped1', estado: 'ABIERTO', clienteId: 'cli1' },
      data: {
        estado: 'CANCELADO',
        canceladoPor: 'CLIENTE',
        motivoCancelacion: 'Ya lo arreglé',
        canceladoEn: expect.any(Date),
      },
    });
    const prop = prisma.propuesta.updateManyAndReturn.mock.calls[0][0];
    expect(prop.where).toEqual({ pedidoId: 'ped1', estado: 'PENDIENTE' });
    expect(prop.data).toEqual({ estado: 'CANCELADA' }); // sin desenlace
    expect(prisma.solicitudCambio.updateManyAndReturn).toHaveBeenCalledTimes(1);
    // El pedido se escribe antes que las propuestas (lock de la fila).
    expect(prisma.pedido.updateMany.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.propuesta.updateManyAndReturn.mock.invocationCallOrder[0],
    );
  });

  it('registra PEDIDO_CANCELADO de ABIERTO sin el texto del motivo', async () => {
    const { prisma, service } = crearAbierto();

    await service.cancel('ped1', 'cli1', Rol.CLIENTE, 'Ya lo arreglé');

    const data = prisma.registroAuditoria.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      actorId: 'cli1',
      actorRol: 'CLIENTE',
      accion: 'PEDIDO_CANCELADO',
      entidad: 'PEDIDO',
      entidadId: 'ped1',
      pedidoId: 'ped1',
      metadata: {
        de: 'ABIERTO',
        a: 'CANCELADO',
        propuestasCanceladas: ['prop1', 'prop2'],
        especialistasAfectados: ['esp1', 'esp2'],
        solicitudRubroCancelada: 'sol1',
        conMotivo: true,
      },
    });
    expect(JSON.stringify(data.metadata)).not.toContain('arreglé');
  });

  it('avisa a los especialistas que tenían PENDIENTE, con el motivo si hay', async () => {
    const { notifications, service } = crearAbierto();

    await service.cancel('ped1', 'cli1', Rol.CLIENTE, 'Ya lo arreglé');

    expect(notifications.notify).toHaveBeenCalledWith(
      ['esp1', 'esp2'],
      {
        tipo: 'PEDIDO_CANCELADO',
        contenido:
          'El cliente canceló el pedido "Prueba". Tu propuesta quedó cerrada y no te consume cupo. Motivo: "Ya lo arreglé".',
        pedidoId: 'ped1',
      },
      'cli1',
    );
  });

  it('sin motivo (o en blanco): se guarda null y el aviso no lo menciona', async () => {
    const { prisma, notifications, service } = crearAbierto();

    await service.cancel('ped1', 'cli1', Rol.CLIENTE, '   ');

    expect(
      prisma.pedido.updateMany.mock.calls[0][0].data.motivoCancelacion,
    ).toBeNull();
    expect(
      prisma.registroAuditoria.create.mock.calls[0][0].data.metadata.conMotivo,
    ).toBe(false);
    expect(notifications.notify.mock.calls[0][1].contenido).not.toContain(
      'Motivo',
    );
  });

  it('si lo aceptaron o cancelaron en el medio: 409 sin tocar propuestas ni avisar', async () => {
    const { prisma, notifications, service } = crearAbierto();
    prisma.pedido.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.cancel('ped1', 'cli1', Rol.CLIENTE),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.propuesta.updateManyAndReturn).not.toHaveBeenCalled();
    expect(prisma.registroAuditoria.create).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('un CLIENTE que no es el dueño: 403', async () => {
    const { prisma, service } = crearAbierto();

    await expect(
      service.cancel('ped1', 'cli2', Rol.CLIENTE),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('un ESPECIALISTA no cancela un pedido ABIERTO: 400', async () => {
    const { prisma, service } = crearAbierto();

    await expect(
      service.cancel('ped1', 'esp1', Rol.ESPECIALISTA, 'motivo'),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('EN_PROGRESO sigue exigiendo motivo: 400 sin escribir', async () => {
    const { prisma, service } = crearAbierto();
    prisma.pedido.findUnique.mockResolvedValue({
      ...ABIERTO,
      estado: 'EN_PROGRESO',
    });

    await expect(
      service.cancel('ped1', 'cli1', Rol.CLIENTE, '  '),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('FINALIZADO o CANCELADO: 400', async () => {
    const { prisma, service } = crearAbierto();
    prisma.pedido.findUnique.mockResolvedValue({
      ...ABIERTO,
      estado: 'FINALIZADO',
    });

    await expect(
      service.cancel('ped1', 'cli1', Rol.CLIENTE, 'x'),
    ).rejects.toThrow('Solo se puede cancelar un pedido abierto o en progreso');
  });
});

describe('OrdersService.findOne: motivoCancelacion (decisión 7a)', () => {
  const CANCELADO = {
    id: 'ped1',
    clienteId: 'cli1',
    estado: 'CANCELADO',
    canceladoPor: 'ADMIN',
    motivoCancelacion: 'Datos de contacto en la descripción',
    canceladoEn: new Date('2026-12-08T22:00:00Z'),
    propuestas: [],
    fotos: [],
  };

  it('el ESPECIALISTA no lo recibe; sí canceladoPor y canceladoEn', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue(CANCELADO);

    const r = await service.findOne('ped1', 'esp1', Rol.ESPECIALISTA);

    expect(r).not.toHaveProperty('motivoCancelacion');
    expect(r).toMatchObject({ canceladoPor: 'ADMIN', estado: 'CANCELADO' });
    expect(r.canceladoEn).toEqual(CANCELADO.canceladoEn);
  });

  it('el CLIENTE dueño y el ADMIN sí lo reciben', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue(CANCELADO);

    const cliente = await service.findOne('ped1', 'cli1', Rol.CLIENTE);
    const admin = await service.findOne('ped1', 'adm1', Rol.ADMIN);

    expect(cliente).toHaveProperty(
      'motivoCancelacion',
      CANCELADO.motivoCancelacion,
    );
    expect(admin).toHaveProperty(
      'motivoCancelacion',
      CANCELADO.motivoCancelacion,
    );
  });
});

// Tanda P: editar un pedido ABIERTO sin propuestas PENDIENTE.
describe('OrdersService.editar (Tanda P)', () => {
  const ACTUAL = {
    titulo: 'Pérdida',
    descripcion: 'Gotea',
    barrio: 'Palermo',
    costoAproximado: null as number | null,
  };

  const crearEdicion = () => {
    const prisma = {
      pedido: {
        findUnique: jest
          .fn()
          .mockResolvedValue({ clienteId: 'cli1', estado: 'ABIERTO' }),
        findUniqueOrThrow: jest.fn().mockResolvedValue(ACTUAL),
        update: jest.fn(({ data }) =>
          Promise.resolve({ id: 'ped1', ...ACTUAL, ...data }),
        ),
      },
      propuesta: { count: jest.fn().mockResolvedValue(0) },
      registroAuditoria: {
        create: jest.fn().mockResolvedValue({ id: 'reg1' }),
      },
      $queryRaw: jest.fn().mockResolvedValue([{ id: 'ped1' }]),
      $transaction: jest.fn(),
    };
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
      fn(prisma),
    );
    const service = new OrdersService(
      prisma as unknown as PrismaService,
      {} as NotificationsService,
    );
    return { prisma, service };
  };

  it('actualiza solo lo que cambió y registra los nombres de campo, sin textos', async () => {
    const { prisma, service } = crearEdicion();

    const r = await service.editar('ped1', 'cli1', {
      titulo: 'Pérdida en la cocina',
      barrio: 'Palermo', // igual: no cuenta como cambio
      costoAproximado: 8000,
    });

    expect(r).toMatchObject({
      titulo: 'Pérdida en la cocina',
      costoAproximado: 8000,
    });
    expect(prisma.pedido.update.mock.calls[0][0]).toMatchObject({
      where: { id: 'ped1' },
      data: { titulo: 'Pérdida en la cocina', costoAproximado: 8000 },
    });
    expect(prisma.pedido.update.mock.calls[0][0].data).not.toHaveProperty(
      'barrio',
    );
    const reg = prisma.registroAuditoria.create.mock.calls[0][0].data;
    expect(reg).toMatchObject({
      accion: 'PEDIDO_EDITADO',
      entidad: 'PEDIDO',
      entidadId: 'ped1',
      pedidoId: 'ped1',
      actorRol: 'CLIENTE',
      metadata: {
        campos: ['titulo', 'costoAproximado'],
        costoAproximado: { de: null, a: 8000 },
      },
    });
    expect(JSON.stringify(reg.metadata)).not.toContain('cocina');
  });

  it('costoAproximado null lo borra', async () => {
    const { prisma, service } = crearEdicion();
    prisma.pedido.findUniqueOrThrow.mockResolvedValue({
      ...ACTUAL,
      costoAproximado: 5000,
    });

    await service.editar('ped1', 'cli1', { costoAproximado: null });

    expect(prisma.pedido.update.mock.calls[0][0].data).toEqual({
      costoAproximado: null,
    });
  });

  it('Tanda S2: tipoTrabajo se edita y se borra con null; el registro no lleva el texto', async () => {
    const { prisma, service } = crearEdicion();
    prisma.pedido.findUniqueOrThrow.mockResolvedValue({
      ...ACTUAL,
      tipoTrabajo: 'Cambio de canilla',
    });

    await service.editar('ped1', 'cli1', { tipoTrabajo: 'Pérdida bajo la mesada' });
    expect(prisma.pedido.update.mock.calls[0][0].data).toEqual({
      tipoTrabajo: 'Pérdida bajo la mesada',
    });
    const reg = prisma.registroAuditoria.create.mock.calls[0][0].data;
    expect(reg.metadata).toEqual({ campos: ['tipoTrabajo'] });

    await service.editar('ped1', 'cli1', { tipoTrabajo: null });
    expect(prisma.pedido.update.mock.calls[1][0].data).toEqual({
      tipoTrabajo: null,
    });
  });

  it('con propuestas PENDIENTE: 409 PEDIDO_CON_PROPUESTAS sin escribir', async () => {
    const { prisma, service } = crearEdicion();
    prisma.propuesta.count.mockResolvedValue(2);

    const e = await service
      .editar('ped1', 'cli1', { titulo: 'Otro' })
      .catch((x: ConflictException) => x);

    expect(e).toBeInstanceOf(ConflictException);
    expect((e as ConflictException).getResponse()).toMatchObject({
      code: 'PEDIDO_CON_PROPUESTAS',
      pendientes: 2,
    });
    expect(prisma.propuesta.count.mock.calls[0][0].where).toEqual({
      pedidoId: 'ped1',
      estado: 'PENDIENTE',
    });
    expect(prisma.pedido.update).not.toHaveBeenCalled();
    expect(prisma.registroAuditoria.create).not.toHaveBeenCalled();
  });

  it('el lock va antes del count de pendientes', async () => {
    const { prisma, service } = crearEdicion();

    await service.editar('ped1', 'cli1', { titulo: 'Otro' });

    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
      prisma.propuesta.count.mock.invocationCallOrder[0],
    );
  });

  it('si bajo el lock ya no está ABIERTO: 409 PEDIDO_NO_ABIERTO', async () => {
    const { prisma, service } = crearEdicion();
    prisma.$queryRaw.mockResolvedValue([]);

    const e = await service
      .editar('ped1', 'cli1', { titulo: 'Otro' })
      .catch((x: ConflictException) => x);

    expect((e as ConflictException).getResponse()).toMatchObject({
      code: 'PEDIDO_NO_ABIERTO',
    });
    expect(prisma.pedido.update).not.toHaveBeenCalled();
  });

  it('EN_PROGRESO: 409 PEDIDO_NO_ABIERTO sin abrir la transacción', async () => {
    const { prisma, service } = crearEdicion();
    prisma.pedido.findUnique.mockResolvedValue({
      clienteId: 'cli1',
      estado: 'EN_PROGRESO',
    });

    await expect(
      service.editar('ped1', 'cli1', { titulo: 'Otro' }),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('otro cliente: 403; sin campos o sin cambios: 400', async () => {
    const { service } = crearEdicion();

    await expect(
      service.editar('ped1', 'cli2', { titulo: 'Otro' }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.editar('ped1', 'cli1', {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
    await expect(
      service.editar('ped1', 'cli1', { titulo: 'Pérdida' }),
    ).rejects.toThrow('El pedido no tiene cambios');
  });
});
