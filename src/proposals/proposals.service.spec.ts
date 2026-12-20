import { ConflictException, ForbiddenException } from '@nestjs/common';
import { EstadoPedido, EstadoPropuesta, Rol } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { calcularCupo } from './cupo';
import { ProposalsService } from './proposals.service';

jest.mock('./cupo', () => ({
  ...jest.requireActual('./cupo'),
  calcularCupo: jest.fn(),
}));

const CARPINTERIA = { id: 'cat-carp', nombre: 'Carpintería' };
const PEDIDO = {
  id: 'ped1',
  clienteId: 'cli1',
  titulo: 'Prueba',
  estado: EstadoPedido.ABIERTO,
  categoriaId: CARPINTERIA.id,
  categoria: CARPINTERIA,
  cliente: { activo: true },
};
const ACTIVO = { activo: true };
const DTO = { orderId: 'ped1', precio: 1000, mensaje: 'Hola' };

// accept() usa updateManyAndReturn dos veces: para la aceptada (null si la
// condición no tocó ninguna fila) y para las que se rechazan solas.
const alAceptar =
  (
    rechazadas: { id: string; especialistaId: string }[] = [],
    aceptada: { version: number; precioOferta: number } | null = {
      version: 1,
      precioOferta: 1000,
    },
  ) =>
  ({ data }: { data: { estado: EstadoPropuesta } }) =>
    Promise.resolve(
      data.estado === EstadoPropuesta.ACEPTADA
        ? aceptada
          ? [aceptada]
          : []
        : rechazadas,
    );

const crear = (oficios: string[]) => {
  const prisma = {
    pedido: {
      findUnique: jest.fn().mockResolvedValue(PEDIDO),
      update: jest.fn().mockReturnValue('OP_PEDIDO'),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    propuesta: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'prop1', pedidoId: 'ped1', precioOferta: 1000 }),
      count: jest.fn().mockResolvedValue(0),
      update: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      updateManyAndReturn: jest.fn().mockImplementation(alAceptar()),
    },
    solicitudCambio: {
      updateManyAndReturn: jest.fn().mockResolvedValue([]),
    },
    propuestaVersion: { create: jest.fn() },
    // Tanda K: por defecto sin perfil (GRATUITO, nada que asentar).
    perfilEspecialista: {
      findUnique: jest.fn().mockResolvedValue(null),
      updateManyAndReturn: jest.fn().mockResolvedValue([]),
    },
    usuario: { findUnique: jest.fn().mockResolvedValue({ activo: true }) },
    registroAuditoria: { create: jest.fn().mockResolvedValue({ id: 'reg1' }) },
    calificacion: { groupBy: jest.fn().mockResolvedValue([]) },
    especialistaCategoria: {
      findMany: jest
        .fn()
        .mockResolvedValue(oficios.map((categoriaId) => ({ categoriaId }))),
    },
    // bloquearPedidoAbierto: por defecto el pedido está ABIERTO.
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'ped1' }]),
    $transaction: jest.fn(),
  };
  // Interactiva: se ejecuta el callback con el mismo mock como tx.
  // Array: se resuelven las operaciones tal cual.
  prisma.$transaction.mockImplementation((arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (tx: unknown) => Promise<unknown>)(prisma)
      : Promise.all(arg as unknown[]),
  );
  const notifications = { notify: jest.fn() };
  const service = new ProposalsService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
  );
  return { prisma, service, notifications };
};

const capturar = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as ForbiddenException;
  }
  throw new Error('esperaba un error');
};

describe('ProposalsService.create: Premium vencido (Tanda K)', () => {
  const DIA = 24 * 60 * 60 * 1000;
  beforeEach(() => {
    // Acá va el calcularCupo real: es el caso "no se puede saltar el límite".
    (calcularCupo as jest.Mock).mockImplementation(
      jest.requireActual('./cupo').calcularCupo,
    );
  });
  // El mock es compartido: que no queden llamadas para los otros describe.
  afterEach(() => (calcularCupo as jest.Mock).mockReset());

  it('un vencido con 5 propuestas desde el fin recibe 403 LIMITE_PLAN_GRATUITO y queda asentado', async () => {
    const { prisma, service } = crear([CARPINTERIA.id]);
    const fin = new Date(Date.now() - 10 * DIA);
    prisma.perfilEspecialista.findUnique.mockResolvedValue({
      plan: 'PREMIUM', // la base todavía no se enteró del vencimiento
      premiumDesde: new Date(Date.now() - 40 * DIA),
      premiumCanceladoEn: new Date(Date.now() - 25 * DIA),
      premiumHasta: fin,
    });
    prisma.perfilEspecialista.updateManyAndReturn.mockResolvedValue([
      { premiumHasta: fin },
    ]);
    prisma.propuesta.count.mockResolvedValue(5);
    prisma.propuesta.findFirst.mockImplementation(({ skip }) =>
      Promise.resolve(
        skip === 0 ? { createdAt: new Date(Date.now() - 9 * DIA) } : null,
      ),
    );

    const e = await capturar(service.create(DTO, 'esp1'));

    expect(e).toBeInstanceOf(ForbiddenException);
    expect(e.getResponse()).toMatchObject({
      code: 'LIMITE_PLAN_GRATUITO',
      limite: 5,
      usadas: 5,
    });
    expect(prisma.propuesta.create).not.toHaveBeenCalled();
    // Se asentó el vencimiento, con PLAN_VENCIDO del sistema.
    expect(prisma.perfilEspecialista.updateManyAndReturn).toHaveBeenCalled();
    expect(prisma.registroAuditoria.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ accion: 'PLAN_VENCIDO', actorId: null }),
      }),
    );
    // Opción B: la ventana del conteo arranca en el fin del Premium.
    expect(prisma.propuesta.count.mock.calls[0][0].where.createdAt).toEqual({
      gte: fin,
    });
  });
});

describe('ProposalsService.create: regla de oficios', () => {
  beforeEach(() => {
    (calcularCupo as jest.Mock).mockResolvedValue({
      plan: 'PREMIUM',
      usadas: 0,
      limite: null,
      proximaLiberacion: null,
    });
  });

  it('fuera de sus oficios: 403 OFICIO_NO_CORRESPONDE y no crea nada', async () => {
    const { prisma, service } = crear(['cat-plom']);

    const e = await capturar(service.create(DTO, 'esp1'));

    expect(e).toBeInstanceOf(ForbiddenException);
    expect(e.getResponse()).toEqual({
      statusCode: 403,
      code: 'OFICIO_NO_CORRESPONDE',
      message: 'Este pedido es de Carpintería y no está entre tus oficios.',
      categoria: CARPINTERIA,
      sinOficios: false,
    });
    expect(prisma.propuesta.create).not.toHaveBeenCalled();
    expect(calcularCupo).not.toHaveBeenCalled();
  });

  it('sin oficios: 403 con sinOficios true', async () => {
    const { prisma, service } = crear([]);

    const e = await capturar(service.create(DTO, 'esp1'));

    expect(e.getResponse()).toMatchObject({
      code: 'OFICIO_NO_CORRESPONDE',
      sinOficios: true,
    });
    expect(prisma.propuesta.create).not.toHaveBeenCalled();
  });

  it('en su oficio: crea la propuesta', async () => {
    const { prisma, service } = crear(['cat-plom', 'cat-carp']);

    await service.create(DTO, 'esp1');

    expect(prisma.propuesta.create).toHaveBeenCalledTimes(1);
  });

  it('el duplicado (409) se informa antes que el oficio', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.findFirst.mockResolvedValue({ id: 'vieja' });

    await expect(service.create(DTO, 'esp1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(prisma.especialistaCategoria.findMany).not.toHaveBeenCalled();
  });

  it('el oficio se chequea antes que el cupo del plan', async () => {
    (calcularCupo as jest.Mock).mockResolvedValue({
      plan: 'GRATUITO',
      usadas: 5,
      limite: 5,
      proximaLiberacion: new Date('2026-12-15T12:00:00Z'),
    });
    const { service } = crear(['cat-plom']);

    const e = await capturar(service.create(DTO, 'esp1'));

    expect(e.getResponse()).toMatchObject({ code: 'OFICIO_NO_CORRESPONDE' });
  });
});

// Decisión de Juan (03/12): lo ya enviado sigue valiendo aunque el especialista
// haya quitado ese rubro de sus oficios. Estos tests fijan que update() y
// reactivar() NO consultan los oficios.
describe('ProposalsService: update() y reactivar() no chequean oficios', () => {
  it('reactivar una propuesta de un rubro que ya no es suyo funciona', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.updateManyAndReturn.mockResolvedValue([{ pedidoId: 'ped1' }]);
    prisma.propuesta.findUnique.mockResolvedValue({
      id: 'prop1',
      especialistaId: 'esp1',
      pedidoId: 'ped1',
      estado: EstadoPropuesta.PENDIENTE,
      pedido: {
        clienteId: 'cli1',
        titulo: 'Prueba',
        estado: EstadoPedido.ABIERTO,
      },
    });

    const r = await service.reactivar('prop1', 'esp1');

    expect(r).toMatchObject({ id: 'prop1', estado: EstadoPropuesta.PENDIENTE });
    expect(prisma.especialistaCategoria.findMany).not.toHaveBeenCalled();
  });

  it('editar una propuesta de un rubro que ya no es suyo funciona', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.findUnique
      .mockResolvedValueOnce({
        id: 'prop1',
        especialistaId: 'esp1',
        pedidoId: 'ped1',
        descripcion: 'Hola',
        precioOferta: 1000,
        estado: EstadoPropuesta.PENDIENTE,
        version: 1,
        pedido: {
          clienteId: 'cli1',
          titulo: 'Prueba',
          estado: EstadoPedido.ABIERTO,
        },
      })
      .mockResolvedValueOnce({ id: 'prop1', version: 2 });

    const r = await service.update('prop1', 'esp1', Rol.ESPECIALISTA, {
      precio: 1500,
    });

    expect(r).toMatchObject({ version: 2 });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.especialistaCategoria.findMany).not.toHaveBeenCalled();
  });
});

// Decisión 10 de Juan: al aceptar una propuesta el pedido deja de estar
// ABIERTO, y su solicitud de cambio de rubro PENDIENTE se cancela en la misma
// transacción.
describe('ProposalsService.accept: auto-cancelación de la solicitud de rubro', () => {
  it('cancela la solicitud de rubro PENDIENTE del pedido dentro de la transacción', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValueOnce({
      id: 'prop1',
      pedidoId: 'ped1',
      especialistaId: 'esp1',
      estado: EstadoPropuesta.PENDIENTE,
      pedido: { ...PEDIDO },
      especialista: ACTIVO,
    });

    await service.accept('prop1', 'cli1');

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.solicitudCambio.updateManyAndReturn).toHaveBeenCalledWith({
      where: {
        pedidoId: 'ped1',
        tipo: 'CAMBIO_RUBRO_PEDIDO',
        estado: 'PENDIENTE',
      },
      data: { estado: 'CANCELADA' },
      select: { id: true },
    });
  });
});

// Tanda I (9a): la carrera de aceptar. Antes el chequeo estaba fuera de la
// transacción y los updates eran incondicionales: dos aceptaciones simultáneas
// de propuestas distintas del mismo pedido podían dejar dos ACEPTADA.
describe('ProposalsService.accept: transiciones condicionales', () => {
  const PENDIENTE = {
    id: 'prop1',
    pedidoId: 'ped1',
    especialistaId: 'esp1',
    precioOferta: 1000,
    estado: EstadoPropuesta.PENDIENTE,
    desenlace: null,
    pedido: { ...PEDIDO },
    especialista: ACTIVO,
  };

  it('el pedido se actualiza primero y con condición ABIERTO + dueño', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValueOnce(PENDIENTE);

    await service.accept('prop1', 'cli1');

    expect(prisma.pedido.updateMany).toHaveBeenCalledWith({
      where: { id: 'ped1', clienteId: 'cli1', estado: EstadoPedido.ABIERTO },
      data: { estado: EstadoPedido.EN_PROGRESO },
    });
    expect(prisma.propuesta.updateManyAndReturn.mock.calls[0][0]).toEqual({
      where: {
        id: 'prop1',
        pedidoId: 'ped1',
        estado: EstadoPropuesta.PENDIENTE,
        desenlace: null,
        especialista: { activo: true },
      },
      data: { estado: EstadoPropuesta.ACEPTADA },
      select: { version: true, precioOferta: true },
    });
    const ordenPedido = prisma.pedido.updateMany.mock.invocationCallOrder[0];
    const ordenPropuesta =
      prisma.propuesta.updateManyAndReturn.mock.invocationCallOrder[0];
    expect(ordenPedido).toBeLessThan(ordenPropuesta);
  });

  it('la segunda aceptación (el pedido ya no está ABIERTO): 409 y no toca propuestas', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValueOnce(PENDIENTE);
    prisma.pedido.updateMany.mockResolvedValue({ count: 0 });

    const e = await capturar(service.accept('prop1', 'cli1'));

    expect(e).toBeInstanceOf(ConflictException);
    expect(prisma.propuesta.updateMany).not.toHaveBeenCalled();
    expect(prisma.propuesta.updateManyAndReturn).not.toHaveBeenCalled();
  });

  it('la propuesta dejó de estar PENDIENTE: 409 (la transacción revierte el pedido)', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValueOnce(PENDIENTE);
    prisma.propuesta.updateManyAndReturn.mockImplementation(
      alAceptar([], null),
    );

    const e = await capturar(service.accept('prop1', 'cli1'));

    expect(e).toBeInstanceOf(ConflictException);
    // Solo el intento sobre la aceptada: no rechaza a las demás.
    expect(prisma.propuesta.updateManyAndReturn).toHaveBeenCalledTimes(1);
  });

  it('si el registro de auditoría falla, la aceptación falla (la transacción revierte) y no notifica', async () => {
    const { prisma, service, notifications } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValueOnce(PENDIENTE);
    prisma.registroAuditoria.create.mockRejectedValue(new Error('base caída'));

    await expect(service.accept('prop1', 'cli1')).rejects.toThrow('base caída');
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('registra PROPUESTA_ACEPTADA con las rechazadas y la solicitud cancelada', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValueOnce(PENDIENTE);
    prisma.propuesta.updateManyAndReturn.mockImplementation(
      alAceptar([{ id: 'prop2', especialistaId: 'esp2' }]),
    );
    prisma.solicitudCambio.updateManyAndReturn.mockResolvedValue([{ id: 'sol1' }]);

    await service.accept('prop1', 'cli1');

    expect(prisma.registroAuditoria.create.mock.calls[0][0].data).toMatchObject({
      actorId: 'cli1',
      actorRol: Rol.CLIENTE,
      accion: 'PROPUESTA_ACEPTADA',
      entidadId: 'prop1',
      pedidoId: 'ped1',
      metadata: {
        especialistaId: 'esp1',
        precio: 1000,
        version: 1,
        rechazadasAutomaticas: ['prop2'],
        especialistasRechazados: ['esp2'],
        solicitudRubroCancelada: 'sol1',
      },
    });
  });

  it('notifica a los rechazados que devolvió el UPDATE, no a una lectura previa', async () => {
    const { prisma, service, notifications } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValueOnce(PENDIENTE);
    prisma.propuesta.updateManyAndReturn.mockImplementation(
      alAceptar([
        { id: 'prop2', especialistaId: 'esp2' },
        { id: 'prop3', especialistaId: 'esp3' },
      ]),
    );

    await service.accept('prop1', 'cli1');

    expect(prisma.propuesta.findMany).not.toHaveBeenCalled();
    expect(notifications.notify).toHaveBeenCalledWith(
      ['esp2', 'esp3'],
      expect.objectContaining({ tipo: 'PROPUESTA_RECHAZADA' }),
      'cli1',
    );
  });
});

// Tanda I, opción a: cuentas desactivadas. Se bloquea al usarlas, sin escribir.
describe('ProposalsService: cuentas desactivadas', () => {
  const PENDIENTE = {
    id: 'prop1',
    pedidoId: 'ped1',
    especialistaId: 'esp1',
    precioOferta: 1000,
    estado: EstadoPropuesta.PENDIENTE,
    desenlace: null,
    pedido: { ...PEDIDO },
    especialista: ACTIVO,
  };

  it('aceptar la propuesta de un especialista inactivo: 409 ESPECIALISTA_INACTIVO sin abrir la transacción', async () => {
    const { prisma, service, notifications } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValueOnce({
      ...PENDIENTE,
      especialista: { activo: false },
    });

    const e = await capturar(service.accept('prop1', 'cli1'));

    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'ESPECIALISTA_INACTIVO' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('desactivado entre el chequeo y la transacción: la condición del UPDATE lo frena con el mismo 409', async () => {
    const { prisma, service, notifications } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValueOnce(PENDIENTE);
    prisma.propuesta.updateManyAndReturn.mockImplementation(
      alAceptar([], null),
    );
    prisma.usuario.findUnique.mockResolvedValue({ activo: false });

    const e = await capturar(service.accept('prop1', 'cli1'));

    expect(
      prisma.propuesta.updateManyAndReturn.mock.calls[0][0].where,
    ).toMatchObject({
      especialista: { activo: true },
    });
    expect(e.getResponse()).toMatchObject({ code: 'ESPECIALISTA_INACTIVO' });
    // Sin rechazar a los demás ni registrar: la transacción se revierte.
    expect(prisma.propuesta.updateManyAndReturn).toHaveBeenCalledTimes(1);
    expect(prisma.registroAuditoria.create).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('proponer en un pedido de un cliente inactivo (llegando por id): 409 CLIENTE_INACTIVO sin crear nada', async () => {
    (calcularCupo as jest.Mock).mockResolvedValue({
      plan: 'PREMIUM',
      usadas: 0,
      limite: null,
      proximaLiberacion: null,
    });
    const { prisma, service } = crear(['cat-carp']);
    prisma.pedido.findUnique.mockResolvedValue({
      ...PEDIDO,
      cliente: { activo: false },
    });

    const e = await capturar(service.create(DTO, 'esp1'));

    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'CLIENTE_INACTIVO' });
    expect(prisma.propuesta.create).not.toHaveBeenCalled();
  });
});

describe('ProposalsService.update con estado: transición condicional', () => {
  const PENDIENTE = {
    id: 'prop1',
    especialistaId: 'esp1',
    pedidoId: 'ped1',
    estado: EstadoPropuesta.PENDIENTE,
    pedido: { clienteId: 'cli1', titulo: 'Prueba', estado: EstadoPedido.ABIERTO },
  };

  it('rechazar: updateMany con estado PENDIENTE en el where', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValue(PENDIENTE);

    await service.update('prop1', 'cli1', Rol.CLIENTE, {
      estado: EstadoPropuesta.RECHAZADA,
    });

    expect(prisma.propuesta.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 'prop1', estado: EstadoPropuesta.PENDIENTE },
      data: { estado: EstadoPropuesta.RECHAZADA },
    });
    expect(prisma.propuesta.update).not.toHaveBeenCalled();
  });

  it('si la aceptaron entre la lectura y la escritura: 400 y no notifica', async () => {
    const { prisma, service, notifications } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValue(PENDIENTE);
    prisma.propuesta.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.update('prop1', 'esp1', Rol.ESPECIALISTA, {
        estado: EstadoPropuesta.RETIRADA,
      }),
    ).rejects.toThrow('La propuesta ya fue procesada');
    expect(notifications.notify).not.toHaveBeenCalled();
  });
});

// Tanda R (decisión de Juan): la propuesta de la que el especialista se retiró
// después de ser aceptado queda "abandonada"; puede mandar una propuesta nueva.
describe('ProposalsService: propuestas con desenlace', () => {
  const PREMIUM = {
    plan: 'PREMIUM',
    usadas: 0,
    limite: null,
    proximaLiberacion: null,
  };
  const ABANDONADA = {
    id: 'prop1',
    especialistaId: 'esp1',
    pedidoId: 'ped1',
    descripcion: 'Hola',
    precioOferta: 1000,
    estado: EstadoPropuesta.RETIRADA,
    desenlace: 'ESPECIALISTA_SE_RETIRO',
    version: 1,
    pedido: { clienteId: 'cli1', titulo: 'Prueba', estado: EstadoPedido.ABIERTO },
  };

  it('create: el duplicado solo cuenta propuestas sin desenlace', async () => {
    (calcularCupo as jest.Mock).mockResolvedValue(PREMIUM);
    const { prisma, service } = crear(['cat-carp']);

    await service.create(DTO, 'esp1');

    expect(prisma.propuesta.findFirst.mock.calls[0][0].where).toEqual({
      pedidoId: 'ped1',
      especialistaId: 'esp1',
      desenlace: null,
    });
    expect(prisma.propuesta.create).toHaveBeenCalledTimes(1);
    expect(calcularCupo).toHaveBeenCalled();
  });

  it('reactivar una abandonada: 409 PROPUESTA_ABANDONADA', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.updateManyAndReturn.mockResolvedValue([]);
    prisma.propuesta.findUnique.mockResolvedValue(ABANDONADA);

    const e = await capturar(service.reactivar('prop1', 'esp1'));

    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'PROPUESTA_ABANDONADA' });
    expect(prisma.propuesta.updateManyAndReturn.mock.calls[0][0].where).toMatchObject({
      desenlace: null,
    });
  });

  it('editar una abandonada: 409 PROPUESTA_ABANDONADA sin escribir', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValue(ABANDONADA);

    const e = await capturar(
      service.update('prop1', 'esp1', Rol.ESPECIALISTA, { precio: 2000 }),
    );

    expect(e.getResponse()).toMatchObject({ code: 'PROPUESTA_ABANDONADA' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('accept de una propuesta con desenlace: 409 PROPUESTA_ABANDONADA', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValue({
      ...ABANDONADA,
      estado: EstadoPropuesta.PENDIENTE,
      pedido: { ...PEDIDO },
      especialista: ACTIVO,
    });

    const e = await capturar(service.accept('prop1', 'cli1'));

    expect(e.getResponse()).toMatchObject({ code: 'PROPUESTA_ABANDONADA' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('la retirada estando PENDIENTE (sin desenlace) se sigue reactivando', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.updateManyAndReturn.mockResolvedValue([{ pedidoId: 'ped1' }]);
    prisma.propuesta.findUnique.mockResolvedValue({
      ...ABANDONADA,
      desenlace: null,
      estado: EstadoPropuesta.PENDIENTE,
    });

    const r = await service.reactivar('prop1', 'esp1');

    expect(r).toMatchObject({ estado: EstadoPropuesta.PENDIENTE });
  });
});

describe('ProposalsService.findByOrder: reputación del especialista', () => {
  it('ratingPromedio sale del promedio calculado (o 0) y suma calificacion', async () => {
    const { prisma, service } = crear([]);
    const fila = (especialistaId: string) => ({
      id: `p-${especialistaId}`,
      especialistaId,
      especialista: {
        id: especialistaId,
        perfil: { descripcion: 'x', categorias: [] },
      },
    });
    prisma.pedido.findUnique.mockResolvedValue({ clienteId: 'cli1' });
    prisma.propuesta.findMany.mockResolvedValue([fila('e1'), fila('e2')]);
    prisma.calificacion.groupBy.mockResolvedValue([
      { especialistaId: 'e1', _avg: { puntuacion: 4.5 }, _count: { _all: 2 } },
    ]);

    const r = (await service.findByOrder('ped1', 'cli1', Rol.CLIENTE)) as unknown as {
      especialista: unknown;
    }[];

    expect(prisma.calificacion.groupBy).toHaveBeenCalledTimes(1);
    expect(r[0].especialista).toMatchObject({
      calificacion: { promedio: 4.5, cantidad: 2 },
      perfil: { ratingPromedio: 4.5, descripcion: 'x' },
    });
    expect(r[1].especialista).toMatchObject({
      calificacion: { promedio: null, cantidad: 0 },
      perfil: { ratingPromedio: 0 },
    });
  });
});

// R1 y R2 (Tanda P): proponer, reactivar y editar toman el lock del pedido
// ABIERTO dentro de la transacción y escriben con condición.
describe('ProposalsService: lock del pedido (R1/R2)', () => {
  const PREMIUM = {
    plan: 'PREMIUM',
    usadas: 0,
    limite: null,
    proximaLiberacion: null,
  };
  const EDITABLE = {
    id: 'prop1',
    especialistaId: 'esp1',
    pedidoId: 'ped1',
    descripcion: 'Hola',
    precioOferta: 1000,
    estado: EstadoPropuesta.PENDIENTE,
    desenlace: null,
    version: 3,
    pedido: { clienteId: 'cli1', titulo: 'Prueba', estado: EstadoPedido.ABIERTO },
  };

  it('create: si bajo el lock el pedido ya no está ABIERTO, 409 sin crear ni notificar', async () => {
    (calcularCupo as jest.Mock).mockResolvedValue(PREMIUM);
    const { prisma, service, notifications } = crear(['cat-carp']);
    prisma.$queryRaw.mockResolvedValue([]);

    const e = await capturar(service.create(DTO, 'esp1'));

    expect(e).toBeInstanceOf(ConflictException);
    expect(e.message).toBe('El pedido ya no está abierto');
    expect(prisma.propuesta.create).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('create: el lock va antes del insert y el duplicado se repite bajo el lock', async () => {
    (calcularCupo as jest.Mock).mockResolvedValue(PREMIUM);
    const { prisma, service } = crear(['cat-carp']);
    // Primera lectura (fuera): no hay; segunda (bajo el lock): ya hay una.
    prisma.propuesta.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'otra' });

    const e = await capturar(service.create(DTO, 'esp1'));

    expect(e).toBeInstanceOf(ConflictException);
    expect(e.message).toBe('Ya enviaste una propuesta para este pedido');
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.propuesta.create).not.toHaveBeenCalled();
  });

  it('el lock es SELECT … FOR UPDATE del pedido ABIERTO', async () => {
    (calcularCupo as jest.Mock).mockResolvedValue(PREMIUM);
    const { prisma, service } = crear(['cat-carp']);

    await service.create(DTO, 'esp1');

    const [partes, pedidoId] = prisma.$queryRaw.mock.calls[0];
    const sql = (partes as string[]).join('?').replace(/\s+/g, ' ');
    expect(sql).toContain("estado = 'ABIERTO'");
    expect(sql).toContain('FOR UPDATE');
    expect(pedidoId).toBe('ped1');
  });

  it('update: UPDATE condicionado a versión, estado y sin desenlace', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.findUnique
      .mockResolvedValueOnce(EDITABLE)
      .mockResolvedValueOnce({ id: 'prop1', version: 4 });

    await service.update('prop1', 'esp1', Rol.ESPECIALISTA, { precio: 1500 });

    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    expect(prisma.propuesta.updateMany.mock.calls[0][0].where).toEqual({
      id: 'prop1',
      especialistaId: 'esp1',
      version: 3,
      estado: EstadoPropuesta.PENDIENTE,
      desenlace: null,
    });
    expect(prisma.propuestaVersion.create).toHaveBeenCalledWith({
      data: { propuestaId: 'prop1', version: 4, precio: 1500, mensaje: 'Hola' },
    });
  });

  it('update: si otra escritura ganó (count 0), 409 sin versión, registro ni aviso', async () => {
    const { prisma, service, notifications } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValueOnce(EDITABLE);
    prisma.propuesta.updateMany.mockResolvedValue({ count: 0 });

    const e = await capturar(
      service.update('prop1', 'esp1', Rol.ESPECIALISTA, { precio: 1500 }),
    );

    expect(e).toBeInstanceOf(ConflictException);
    expect(prisma.propuestaVersion.create).not.toHaveBeenCalled();
    expect(prisma.registroAuditoria.create).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('update: si bajo el lock el pedido ya no está ABIERTO, 409 sin escribir', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.findUnique.mockResolvedValueOnce({
      ...EDITABLE,
      estado: EstadoPropuesta.RETIRADA,
    });
    prisma.$queryRaw.mockResolvedValue([]);

    const e = await capturar(
      service.update('prop1', 'esp1', Rol.ESPECIALISTA, { precio: 1500 }),
    );

    expect(e.message).toBe('El pedido ya no está abierto');
    expect(prisma.propuesta.updateMany).not.toHaveBeenCalled();
  });

  it('reactivar: si bajo el lock el pedido ya no está ABIERTO, 409 sin escribir', async () => {
    const { prisma, service, notifications } = crear([]);
    prisma.$queryRaw.mockResolvedValue([]);
    prisma.propuesta.findUnique.mockResolvedValue({
      ...EDITABLE,
      estado: EstadoPropuesta.RETIRADA,
      pedido: { ...EDITABLE.pedido, estado: EstadoPedido.CANCELADO },
    });

    const e = await capturar(service.reactivar('prop1', 'esp1'));

    expect(e.message).toBe('El pedido ya no está abierto');
    expect(prisma.propuesta.updateManyAndReturn).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });
});
