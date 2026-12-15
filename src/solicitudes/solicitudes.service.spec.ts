import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import {
  EstadoPedido,
  EstadoSolicitud,
  Plan,
  Prisma,
  Rol,
  TipoSolicitud,
} from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { SolicitudesService } from './solicitudes.service';

const CATS = [
  { id: 'carp', nombre: 'Carpintería' },
  { id: 'plom', nombre: 'Plomería' },
  { id: 'gas', nombre: 'Gas' },
];
const RUBRO = TipoSolicitud.CAMBIO_RUBRO_PEDIDO;
const OFICIOS = TipoSolicitud.CAMBIO_OFICIOS;
const PLAN = TipoSolicitud.CAMBIO_PLAN;

const crear = () => {
  const prisma = {
    solicitudCambio: {
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      updateManyAndReturn: jest
        .fn()
        .mockResolvedValue([
          {
            tipo: 'CAMBIO_RUBRO_PEDIDO',
            pedidoId: 'ped1',
            solicitanteId: 'cli1',
          },
        ]),
    },
    registroAuditoria: { create: jest.fn().mockResolvedValue({ id: 'reg1' }) },
    pedido: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'ped1',
        clienteId: 'cli1',
        estado: EstadoPedido.ABIERTO,
        categoriaId: 'carp',
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    categoria: {
      findUnique: jest.fn(({ where }) =>
        Promise.resolve(CATS.find((c) => c.id === where.id) ?? null),
      ),
      findMany: jest.fn(({ where }) =>
        Promise.resolve(CATS.filter((c) => where.id.in.includes(c.id))),
      ),
    },
    especialistaCategoria: {
      findMany: jest.fn().mockResolvedValue([{ categoriaId: 'plom' }]),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    perfilEspecialista: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({ id: 'perf1' }),
      // Tanda K: asentarVencimiento; por defecto no hay nada vencido.
      updateManyAndReturn: jest.fn().mockResolvedValue([]),
    },
    usuario: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ nombre: 'Ana', apellido: 'Paz' }),
      findMany: jest.fn().mockResolvedValue([{ id: 'adm1' }, { id: 'adm2' }]),
    },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((cb: (tx: unknown) => unknown) =>
    cb(prisma),
  );
  // create devuelve lo que se le pasó, con la forma de SOLICITUD_SELECT.
  prisma.solicitudCambio.create.mockImplementation(({ data }) =>
    Promise.resolve({
      id: 'sol1',
      estado: EstadoSolicitud.PENDIENTE,
      pedido: data.pedidoId ? { id: data.pedidoId, titulo: 'Mesa' } : null,
      ...data,
    }),
  );
  const notifications = { notify: jest.fn() };
  const service = new SolicitudesService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
  );
  return { prisma, notifications, service };
};

const capturar = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as Error & { getResponse(): unknown };
  }
  throw new Error('esperaba un error');
};

const rubro = { tipo: RUBRO, pedidoId: 'ped1', categoriaId: 'plom' };

describe('SolicitudesService.crear: cambio de rubro', () => {
  it('crea con actuales/propuestas y avisa a los ADMIN con pedidoId', async () => {
    const { prisma, notifications, service } = crear();

    const r = await service.crear('cli1', Rol.CLIENTE, {
      ...rubro,
      motivo: ' me equivoqué ',
    });

    expect(prisma.solicitudCambio.create.mock.calls[0][0].data).toEqual({
      tipo: RUBRO,
      solicitanteId: 'cli1',
      pedidoId: 'ped1',
      categoriasActuales: ['carp'],
      categoriasPropuestas: ['plom'],
      motivo: 'me equivoqué',
    });
    expect(r.actuales).toEqual([CATS[0]]);
    expect(r.propuestas).toEqual([CATS[1]]);
    expect(notifications.notify).toHaveBeenCalledWith(
      ['adm1', 'adm2'],
      expect.objectContaining({ tipo: 'SOLICITUD_NUEVA', pedidoId: 'ped1' }),
      'cli1',
    );
  });

  it('un ESPECIALISTA no puede pedir cambio de rubro: 403', async () => {
    const { service } = crear();
    await expect(
      service.crear('esp1', Rol.ESPECIALISTA, rubro),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('un cliente que no es el dueño: 403', async () => {
    const { service } = crear();
    await expect(
      service.crear('cli2', Rol.CLIENTE, rubro),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('pedido inexistente: 404', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue(null);
    await expect(
      service.crear('cli1', Rol.CLIENTE, rubro),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('pedido no ABIERTO: 400', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue({
      id: 'ped1',
      clienteId: 'cli1',
      estado: EstadoPedido.EN_PROGRESO,
      categoriaId: 'carp',
    });
    await expect(
      service.crear('cli1', Rol.CLIENTE, rubro),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('categoría inexistente o igual a la actual: 400', async () => {
    const { service } = crear();
    await expect(
      service.crear('cli1', Rol.CLIENTE, { ...rubro, categoriaId: 'nada' }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.crear('cli1', Rol.CLIENTE, { ...rubro, categoriaId: 'carp' }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('ya hay una PENDIENTE para el pedido: 409 SOLICITUD_PENDIENTE sin crear', async () => {
    const { prisma, service } = crear();
    prisma.solicitudCambio.findFirst.mockResolvedValue({ id: 'vieja' });

    const e = await capturar(service.crear('cli1', Rol.CLIENTE, rubro));

    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'SOLICITUD_PENDIENTE' });
    expect(prisma.solicitudCambio.findFirst.mock.calls[0][0].where).toEqual({
      tipo: RUBRO,
      estado: EstadoSolicitud.PENDIENTE,
      pedidoId: 'ped1',
    });
    expect(prisma.solicitudCambio.create).not.toHaveBeenCalled();
  });

  it('carrera frenada por el índice parcial (P2002): 409 SOLICITUD_PENDIENTE', async () => {
    const { prisma, service } = crear();
    prisma.solicitudCambio.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'test',
      }),
    );

    const e = await capturar(service.crear('cli1', Rol.CLIENTE, rubro));

    expect(e.getResponse()).toMatchObject({ code: 'SOLICITUD_PENDIENTE' });
  });
});

describe('SolicitudesService.crear: cambio de oficios', () => {
  const oficios = (categoriaIds: string[]) => ({ tipo: OFICIOS, categoriaIds });

  it('crea con la lista completa y calcula agrega/quita', async () => {
    const { prisma, notifications, service } = crear();

    const r = await service.crear(
      'esp1',
      Rol.ESPECIALISTA,
      oficios(['gas', 'carp']),
    );

    expect(prisma.solicitudCambio.create.mock.calls[0][0].data).toMatchObject({
      pedidoId: null,
      categoriasActuales: ['plom'],
      categoriasPropuestas: ['gas', 'carp'],
    });
    expect(r).toMatchObject({ agrega: [CATS[2], CATS[0]], quita: [CATS[1]] });
    expect(prisma.solicitudCambio.findFirst.mock.calls[0][0].where).toEqual({
      tipo: OFICIOS,
      estado: EstadoSolicitud.PENDIENTE,
      solicitanteId: 'esp1',
    });
    const [, data] = notifications.notify.mock.calls[0];
    expect(data).toEqual({
      tipo: 'SOLICITUD_NUEVA',
      contenido: 'Ana Paz pidió cambiar sus oficios.',
    });
  });

  it('un CLIENTE no puede pedir cambio de oficios: 403', async () => {
    const { service } = crear();
    await expect(
      service.crear('cli1', Rol.CLIENTE, oficios(['gas'])),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('lista vacía (0 oficios): 400', async () => {
    const { prisma, service } = crear();
    await expect(
      service.crear('esp1', Rol.ESPECIALISTA, oficios([])),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.solicitudCambio.create).not.toHaveBeenCalled();
  });

  it('sin oficios cargados: 400 "La primera carga se hace desde tu perfil"', async () => {
    const { prisma, service } = crear();
    prisma.especialistaCategoria.findMany.mockResolvedValue([]);

    const e = await capturar(
      service.crear('esp1', Rol.ESPECIALISTA, oficios(['gas'])),
    );

    expect(e).toBeInstanceOf(BadRequestException);
    expect(e.message).toBe('La primera carga se hace desde tu perfil');
  });

  it('categoría inexistente o misma lista: 400', async () => {
    const { service } = crear();
    await expect(
      service.crear('esp1', Rol.ESPECIALISTA, oficios(['gas', 'nada'])),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.crear('esp1', Rol.ESPECIALISTA, oficios(['plom'])),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('ya hay una PENDIENTE del especialista: 409', async () => {
    const { prisma, service } = crear();
    prisma.solicitudCambio.findFirst.mockResolvedValue({ id: 'vieja' });
    const e = await capturar(
      service.crear('esp1', Rol.ESPECIALISTA, oficios(['gas'])),
    );
    expect(e.getResponse()).toMatchObject({ code: 'SOLICITUD_PENDIENTE' });
  });
});

describe('SolicitudesService.cancelar', () => {
  const fila = {
    id: 'sol1',
    tipo: RUBRO,
    solicitanteId: 'cli1',
    pedidoId: 'ped1',
    categoriasActuales: ['carp'],
    categoriasPropuestas: ['plom'],
    estado: EstadoSolicitud.CANCELADA,
  };

  it('el solicitante cancela su PENDIENTE con escritura condicional', async () => {
    const { prisma, service } = crear();
    prisma.solicitudCambio.findUnique.mockResolvedValue(fila);

    const r = await service.cancelar('cli1', 'sol1');

    expect(prisma.solicitudCambio.updateManyAndReturn).toHaveBeenCalledWith({
      where: {
        id: 'sol1',
        solicitanteId: 'cli1',
        estado: EstadoSolicitud.PENDIENTE,
      },
      data: { estado: EstadoSolicitud.CANCELADA },
      select: { tipo: true, pedidoId: true },
    });
    expect(r.estado).toBe(EstadoSolicitud.CANCELADA);
  });

  it('ajena: 404; ya no pendiente: 409', async () => {
    const { prisma, service } = crear();
    prisma.solicitudCambio.updateManyAndReturn.mockResolvedValue([]);
    prisma.solicitudCambio.findUnique.mockResolvedValue(fila);

    await expect(service.cancelar('otro', 'sol1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.cancelar('cli1', 'sol1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});

describe('SolicitudesService.aprobar / rechazar', () => {
  const vista = (extra: object) => ({
    id: 'sol1',
    solicitanteId: 'cli1',
    pedido: { id: 'ped1', titulo: 'Mesa' },
    categoriasActuales: ['carp'],
    categoriasPropuestas: ['plom'],
    ...extra,
  });

  it('rubro: marca APROBADA, cambia la categoría del pedido ABIERTO y notifica', async () => {
    const { prisma, notifications, service } = crear();
    prisma.solicitudCambio.findUnique.mockResolvedValue(
      vista({ tipo: RUBRO, pedidoId: 'ped1' }),
    );
    prisma.solicitudCambio.findUniqueOrThrow.mockResolvedValue(
      vista({
        tipo: RUBRO,
        pedidoId: 'ped1',
        estado: EstadoSolicitud.APROBADA,
      }),
    );

    await service.aprobar('adm1', 'sol1');

    expect(prisma.solicitudCambio.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'sol1', estado: EstadoSolicitud.PENDIENTE },
      data: { estado: EstadoSolicitud.APROBADA, revisadoPorId: 'adm1' },
    });
    expect(prisma.pedido.updateMany).toHaveBeenCalledWith({
      where: { id: 'ped1', estado: EstadoPedido.ABIERTO },
      // Tanda S2: el tipo de trabajo del rubro viejo se borra.
      data: { categoriaId: 'plom', tipoTrabajo: null },
    });
    expect(notifications.notify).toHaveBeenCalledWith(
      'cli1',
      expect.objectContaining({ tipo: 'SOLICITUD_APROBADA', pedidoId: 'ped1' }),
      'adm1',
    );
  });

  it('rubro con el pedido ya no ABIERTO: 409 PEDIDO_NO_ABIERTO y no notifica', async () => {
    const { prisma, notifications, service } = crear();
    prisma.solicitudCambio.findUnique.mockResolvedValue(
      vista({ tipo: RUBRO, pedidoId: 'ped1' }),
    );
    prisma.pedido.updateMany.mockResolvedValue({ count: 0 });

    const e = await capturar(service.aprobar('adm1', 'sol1'));

    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'PEDIDO_NO_ABIERTO' });
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('ya no pendiente: 409 sin aplicar nada', async () => {
    const { prisma, service } = crear();
    prisma.solicitudCambio.findUnique.mockResolvedValue(
      vista({ tipo: RUBRO, pedidoId: 'ped1' }),
    );
    prisma.solicitudCambio.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.aprobar('adm1', 'sol1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.pedido.updateMany).not.toHaveBeenCalled();
  });

  it('oficios: reemplaza la lista completa', async () => {
    const { prisma, service } = crear();
    const oficios = vista({
      tipo: OFICIOS,
      solicitanteId: 'esp1',
      pedidoId: null,
      pedido: null,
      categoriasActuales: ['plom'],
      categoriasPropuestas: ['plom', 'gas'],
    });
    prisma.solicitudCambio.findUnique.mockResolvedValue(oficios);
    prisma.solicitudCambio.findUniqueOrThrow.mockResolvedValue(oficios);

    await service.aprobar('adm1', 'sol1');

    expect(prisma.especialistaCategoria.deleteMany).toHaveBeenCalledWith({
      where: { especialistaId: 'perf1' },
    });
    expect(prisma.especialistaCategoria.createMany).toHaveBeenCalledWith({
      data: [
        { especialistaId: 'perf1', categoriaId: 'plom' },
        { especialistaId: 'perf1', categoriaId: 'gas' },
      ],
    });
    expect(prisma.pedido.updateMany).not.toHaveBeenCalled();
  });

  it('rechazar sin motivo (o solo espacios): 400', async () => {
    const { prisma, service } = crear();
    await expect(
      service.rechazar('adm1', 'sol1', '   '),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(prisma.solicitudCambio.updateMany).not.toHaveBeenCalled();
  });

  it('rechazar con motivo: RECHAZADA y notificación con el motivo', async () => {
    const { prisma, notifications, service } = crear();
    prisma.solicitudCambio.findUniqueOrThrow.mockResolvedValue(
      vista({
        tipo: OFICIOS,
        solicitanteId: 'esp1',
        pedidoId: null,
        pedido: null,
      }),
    );

    await service.rechazar('adm1', 'sol1', ' falta matrícula ');

    expect(
      prisma.solicitudCambio.updateManyAndReturn.mock.calls[0][0],
    ).toMatchObject({
      where: { id: 'sol1', estado: EstadoSolicitud.PENDIENTE },
      data: {
        estado: EstadoSolicitud.RECHAZADA,
        motivoRechazo: 'falta matrícula',
      },
    });
    expect(notifications.notify).toHaveBeenCalledWith(
      'esp1',
      {
        tipo: 'SOLICITUD_RECHAZADA',
        contenido: 'Se rechazó el cambio de tus oficios: falta matrícula',
      },
      'adm1',
    );
  });
});

describe('SolicitudesService: CAMBIO_PLAN (Tanda Q)', () => {
  const registros = (prisma: ReturnType<typeof crear>['prisma']) =>
    prisma.registroAuditoria.create.mock.calls.map(
      ([args]: [{ data: Record<string, unknown> }]) => args.data,
    );

  it('crear: GRATUITO (sin fila de perfil) pide PREMIUM; listas vacías y aviso a los ADMIN', async () => {
    const { prisma, notifications, service } = crear();

    const r = await service.crear('esp1', Rol.ESPECIALISTA, {
      tipo: PLAN,
      plan: Plan.PREMIUM,
    });

    expect(prisma.solicitudCambio.create.mock.calls[0][0].data).toEqual({
      tipo: PLAN,
      solicitanteId: 'esp1',
      pedidoId: null,
      categoriasActuales: [],
      categoriasPropuestas: [],
      planPropuesto: Plan.PREMIUM,
      motivo: null,
    });
    expect(r.planPropuesto).toBe(Plan.PREMIUM);
    expect(registros(prisma)[0]).toMatchObject({
      accion: 'SOLICITUD_CREADA',
      metadata: {
        tipo: PLAN,
        plan: { de: Plan.GRATUITO, a: Plan.PREMIUM },
      },
    });
    expect(notifications.notify).toHaveBeenCalledWith(
      ['adm1', 'adm2'],
      {
        tipo: 'SOLICITUD_NUEVA',
        contenido: 'Ana Paz pidió pasar al plan Plus.',
      },
      'esp1',
    );
  });

  it('crear: ya es PREMIUM → 409 PLAN_YA_ACTIVO sin crear', async () => {
    const { prisma, service } = crear();
    prisma.perfilEspecialista.findUnique.mockResolvedValue({
      plan: Plan.PREMIUM,
    });

    const e = await capturar(
      service.crear('esp1', Rol.ESPECIALISTA, {
        tipo: PLAN,
        plan: Plan.PREMIUM,
      }),
    );

    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({
      code: 'PLAN_YA_ACTIVO',
      message: 'Ya tenés el plan Plus.',
    });
    expect(prisma.solicitudCambio.create).not.toHaveBeenCalled();
  });

  it('Tanda K: crear con un Premium cancelado pero vigente → 409 PLAN_YA_ACTIVO', async () => {
    const { prisma, service } = crear();
    prisma.perfilEspecialista.findUnique.mockResolvedValue({
      plan: Plan.PREMIUM,
      premiumDesde: new Date(Date.now() - 20 * 86400000),
      premiumCanceladoEn: new Date(Date.now() - 86400000),
      premiumHasta: new Date(Date.now() + 10 * 86400000),
    });

    const e = await capturar(
      service.crear('esp1', Rol.ESPECIALISTA, {
        tipo: PLAN,
        plan: Plan.PREMIUM,
      }),
    );

    expect(e.getResponse()).toMatchObject({ code: 'PLAN_YA_ACTIVO' });
    expect(prisma.solicitudCambio.create).not.toHaveBeenCalled();
  });

  it('Tanda K: crear con un Premium vencido (sin asentar) se puede, y asienta el vencimiento', async () => {
    const { prisma, service } = crear();
    const fin = new Date(Date.now() - 86400000);
    prisma.perfilEspecialista.findUnique.mockResolvedValue({
      plan: Plan.PREMIUM,
      premiumDesde: new Date(Date.now() - 40 * 86400000),
      premiumCanceladoEn: new Date(Date.now() - 20 * 86400000),
      premiumHasta: fin,
    });
    prisma.perfilEspecialista.updateManyAndReturn.mockResolvedValueOnce([
      { premiumHasta: fin },
    ]);

    await service.crear('esp1', Rol.ESPECIALISTA, {
      tipo: PLAN,
      plan: Plan.PREMIUM,
    });

    expect(prisma.solicitudCambio.create).toHaveBeenCalled();
    const acciones = prisma.registroAuditoria.create.mock.calls.map(
      ([a]: [{ data: { accion: string; metadata: unknown } }]) => a.data,
    );
    expect(acciones).toEqual([
      expect.objectContaining({ accion: 'PLAN_VENCIDO', actorId: null }),
      expect.objectContaining({
        accion: 'SOLICITUD_CREADA',
        metadata: expect.objectContaining({
          plan: { de: Plan.GRATUITO, a: Plan.PREMIUM },
        }),
      }),
    ]);
  });

  it('crear: un CLIENTE no puede (403)', async () => {
    const { service } = crear();
    await expect(
      service.crear('cli1', Rol.CLIENTE, { tipo: PLAN, plan: Plan.PREMIUM }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('crear: con una pendiente → 409 SOLICITUD_PENDIENTE (también por la carrera P2002)', async () => {
    const { prisma, service } = crear();
    prisma.solicitudCambio.findFirst.mockResolvedValueOnce({ id: 'sol0' });
    const e1 = await capturar(
      service.crear('esp1', Rol.ESPECIALISTA, {
        tipo: PLAN,
        plan: Plan.PREMIUM,
      }),
    );
    expect(e1.getResponse()).toMatchObject({
      code: 'SOLICITUD_PENDIENTE',
      message:
        'Ya tenés una solicitud para pasar al plan Plus pendiente. Cancelala para pedir otra.',
    });

    prisma.solicitudCambio.create.mockRejectedValueOnce(
      new Prisma.PrismaClientKnownRequestError('unique', {
        code: 'P2002',
        clientVersion: 'x',
      }),
    );
    const e2 = await capturar(
      service.crear('esp1', Rol.ESPECIALISTA, {
        tipo: PLAN,
        plan: Plan.PREMIUM,
      }),
    );
    expect(e2.getResponse()).toMatchObject({ code: 'SOLICITUD_PENDIENTE' });
  });

  it('aprobar: APROBADA, aplica el plan con PLAN_CAMBIADO en la misma transacción y notifica', async () => {
    const { prisma, notifications, service } = crear();
    const fila = {
      id: 'sol1',
      tipo: PLAN,
      solicitanteId: 'esp1',
      pedidoId: null,
      pedido: null,
      categoriasActuales: [],
      categoriasPropuestas: [],
      planPropuesto: Plan.PREMIUM,
    };
    prisma.solicitudCambio.findUnique.mockResolvedValue(fila);
    prisma.solicitudCambio.findUniqueOrThrow.mockResolvedValue(fila);

    await service.aprobar('adm1', 'sol1');

    // Tanda K: aprobar el pase empieza un período nuevo desde ahora.
    const fechas = {
      premiumDesde: expect.any(Date),
      premiumCanceladoEn: null,
      premiumHasta: null,
    };
    expect(prisma.perfilEspecialista.upsert).toHaveBeenCalledWith({
      where: { usuarioId: 'esp1' },
      create: { usuarioId: 'esp1', plan: Plan.PREMIUM, ...fechas },
      update: { plan: Plan.PREMIUM, ...fechas },
      select: { usuarioId: true, plan: true },
    });
    expect(registros(prisma)).toEqual([
      expect.objectContaining({
        accion: 'SOLICITUD_APROBADA',
        metadata: {
          tipo: PLAN,
          solicitanteId: 'esp1',
          aplicado: Plan.PREMIUM,
        },
      }),
      expect.objectContaining({
        accion: 'PLAN_CAMBIADO',
        entidadId: 'esp1',
        metadata: { de: Plan.GRATUITO, a: Plan.PREMIUM, solicitudId: 'sol1' },
      }),
    ]);
    expect(prisma.especialistaCategoria.deleteMany).not.toHaveBeenCalled();
    expect(notifications.notify).toHaveBeenCalledWith(
      'esp1',
      {
        tipo: 'SOLICITUD_APROBADA',
        contenido: 'Se aprobó tu pase al plan Plus.',
      },
      'adm1',
    );
  });

  it('rechazar: notificación con el motivo; cancelar: actor ESPECIALISTA', async () => {
    const { prisma, notifications, service } = crear();
    prisma.solicitudCambio.findUniqueOrThrow.mockResolvedValue({
      id: 'sol1',
      tipo: PLAN,
      solicitanteId: 'esp1',
      pedidoId: null,
      pedido: null,
      categoriasActuales: [],
      categoriasPropuestas: [],
      planPropuesto: Plan.PREMIUM,
    });
    await service.rechazar('adm1', 'sol1', 'sin pago');
    expect(notifications.notify).toHaveBeenCalledWith(
      'esp1',
      {
        tipo: 'SOLICITUD_RECHAZADA',
        contenido: 'Se rechazó tu pase al plan Plus: sin pago',
      },
      'adm1',
    );

    prisma.registroAuditoria.create.mockClear();
    prisma.solicitudCambio.updateManyAndReturn.mockResolvedValue([
      { tipo: PLAN, pedidoId: null },
    ]);
    prisma.solicitudCambio.findUnique.mockResolvedValue({
      id: 'sol1',
      tipo: PLAN,
      solicitanteId: 'esp1',
      categoriasActuales: [],
      categoriasPropuestas: [],
    });
    await service.cancelar('esp1', 'sol1');
    expect(registros(prisma)[0]).toMatchObject({
      actorRol: Rol.ESPECIALISTA,
      accion: 'SOLICITUD_CANCELADA',
    });
  });
});
