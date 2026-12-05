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
};
const DTO = { orderId: 'ped1', precio: 1000, mensaje: 'Hola' };

const crear = (oficios: string[]) => {
  const prisma = {
    pedido: {
      findUnique: jest.fn().mockResolvedValue(PEDIDO),
      update: jest.fn().mockReturnValue('OP_PEDIDO'),
    },
    propuesta: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      create: jest.fn().mockResolvedValue({ id: 'prop1' }),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    solicitudCambio: {
      updateMany: jest.fn().mockReturnValue('OP_CANCELAR_SOLICITUD'),
    },
    propuestaVersion: { create: jest.fn() },
    calificacion: { groupBy: jest.fn().mockResolvedValue([]) },
    especialistaCategoria: {
      findMany: jest
        .fn()
        .mockResolvedValue(oficios.map((categoriaId) => ({ categoriaId }))),
    },
    $transaction: jest.fn().mockResolvedValue([]),
  };
  const notifications = { notify: jest.fn() };
  const service = new ProposalsService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
  );
  return { prisma, service };
};

const capturar = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as ForbiddenException;
  }
  throw new Error('esperaba un error');
};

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
    prisma.propuesta.updateMany.mockResolvedValue({ count: 1 });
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
    });

    await service.accept('prop1', 'cli1');

    expect(prisma.solicitudCambio.updateMany).toHaveBeenCalledWith({
      where: {
        pedidoId: 'ped1',
        tipo: 'CAMBIO_RUBRO_PEDIDO',
        estado: 'PENDIENTE',
      },
      data: { estado: 'CANCELADA' },
    });
    const operaciones = prisma.$transaction.mock.calls[0][0];
    expect(operaciones).toContain('OP_PEDIDO');
    expect(operaciones).toContain('OP_CANCELAR_SOLICITUD');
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
    prisma.propuesta.updateMany.mockResolvedValue({ count: 0 });
    prisma.propuesta.findUnique.mockResolvedValue(ABANDONADA);

    const e = await capturar(service.reactivar('prop1', 'esp1'));

    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'PROPUESTA_ABANDONADA' });
    expect(prisma.propuesta.updateMany.mock.calls[0][0].where).toMatchObject({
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
    });

    const e = await capturar(service.accept('prop1', 'cli1'));

    expect(e.getResponse()).toMatchObject({ code: 'PROPUESTA_ABANDONADA' });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('la retirada estando PENDIENTE (sin desenlace) se sigue reactivando', async () => {
    const { prisma, service } = crear([]);
    prisma.propuesta.updateMany.mockResolvedValue({ count: 1 });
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
