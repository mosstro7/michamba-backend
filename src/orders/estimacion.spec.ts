import { BadRequestException } from '@nestjs/common';
import { Rol } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  aCentenas,
  armarEstimacion,
  estimarPrecio,
  MAX_OFERTAS,
  percentil,
  whereOfertas,
} from './estimacion';
import { OrdersService } from './orders.service';

// Tanda S2: rango de precio estimado.

const ofertas = (precios: number[], tipoTrabajo: string | null = null) =>
  precios.map((precio) => ({ precio, tipoTrabajo }));

describe('percentil (interpolación lineal, como percentile_cont)', () => {
  it('p25, mediana y p75 de 1..5', () => {
    const v = [1, 2, 3, 4, 5];
    expect([percentil(v, 0.25), percentil(v, 0.5), percentil(v, 0.75)]).toEqual([2, 3, 4]);
  });

  it('interpola entre posiciones: [10, 20, 30, 40]', () => {
    const v = [10, 20, 30, 40];
    expect(percentil(v, 0.25)).toBeCloseTo(17.5);
    expect(percentil(v, 0.5)).toBeCloseTo(25);
    expect(percentil(v, 0.75)).toBeCloseTo(32.5);
  });

  it('un solo valor: siempre ese valor', () => {
    expect(percentil([7], 0.25)).toBe(7);
  });

  it('redondea a centenas', () => {
    expect([aCentenas(17549), aCentenas(17550), aCentenas(40)]).toEqual([17500, 17600, 0]);
  });
});

describe('armarEstimacion: niveles', () => {
  it('TIPO con 3 o más ofertas del mismo tipo (sin mayúsculas ni espacios)', () => {
    const r = armarEstimacion(
      [
        ...ofertas([10000, 20000, 30000], 'Pérdida de agua bajo la mesada'),
        ...ofertas([90000, 95000], 'Cambio de canilla'),
      ],
      '  pérdida de agua BAJO la mesada ',
    );
    expect(r).toEqual({ nivel: 'TIPO', desde: 15000, hasta: 25000, mediana: 20000, muestras: 3 });
  });

  it('menos de 3 del tipo: RUBRO con todas las del rubro', () => {
    const r = armarEstimacion(
      [...ofertas([10000, 20000], 'Cambio de canilla'), ...ofertas([30000, 40000])],
      'Cambio de canilla',
    );
    expect(r.nivel).toBe('RUBRO');
    expect(r.muestras).toBe(4);
    expect([r.desde, r.mediana, r.hasta]).toEqual([17500, 25000, 32500]);
  });

  it('sin tipoTrabajo: directo a RUBRO', () => {
    const r = armarEstimacion(ofertas([5000, 6000, 7000], 'Algo'), null);
    expect(r.nivel).toBe('RUBRO');
  });

  it('menos de 3 en el rubro: null, con las muestras que hay', () => {
    expect(armarEstimacion(ofertas([5000, 6000]), 'x')).toEqual({
      nivel: null,
      desde: null,
      hasta: null,
      mediana: null,
      muestras: 2,
    });
    expect(armarEstimacion([], null).muestras).toBe(0);
  });

  it('el rango intercuartil deja afuera una oferta absurda', () => {
    const r = armarEstimacion(ofertas([20000, 22000, 24000, 26000, 9000000]));
    expect(r.hasta).toBe(26000);
    expect(r.mediana).toBe(24000);
  });

  it('no depende del orden de entrada', () => {
    const a = armarEstimacion(ofertas([30000, 10000, 20000]));
    const b = armarEstimacion(ofertas([10000, 20000, 30000]));
    expect(a).toEqual(b);
  });
});

describe('estimarPrecio: consulta y exclusiones', () => {
  const AHORA = new Date('2026-12-13T12:00:00Z');

  it('where: rubro, últimos 180 días, precio > 0, sin RETIRADA ni CANCELADA sin desenlace', () => {
    expect(whereOfertas('cat1', AHORA)).toEqual({
      pedido: { categoriaId: 'cat1' },
      createdAt: { gt: new Date('2026-06-16T12:00:00Z') },
      precioOferta: { gt: 0 },
      estado: { not: 'RETIRADA' },
      NOT: { estado: 'CANCELADA', desenlace: null },
    });
  });

  it('una sola consulta, más recientes primero y con tope', async () => {
    const prisma = {
      propuesta: {
        findMany: jest.fn().mockResolvedValue([
          { precioOferta: 10000, pedido: { tipoTrabajo: 'A' } },
          { precioOferta: 20000, pedido: { tipoTrabajo: 'A' } },
          { precioOferta: 30000, pedido: { tipoTrabajo: 'A' } },
        ]),
      },
    };

    const r = await estimarPrecio(prisma as unknown as PrismaService, 'cat1', 'A', AHORA);

    expect(prisma.propuesta.findMany).toHaveBeenCalledTimes(1);
    const args = prisma.propuesta.findMany.mock.calls[0][0];
    expect(args.where).toEqual(whereOfertas('cat1', AHORA));
    expect(args.orderBy).toEqual({ createdAt: 'desc' });
    expect(args.take).toBe(MAX_OFERTAS);
    expect(r).toEqual({ nivel: 'TIPO', desde: 15000, hasta: 25000, mediana: 20000, muestras: 3 });
  });
});

describe('OrdersService: estimación (privacidad y endpoint)', () => {
  const PEDIDO = {
    id: 'ped1',
    clienteId: 'cli1',
    categoriaId: 'cat1',
    tipoTrabajo: 'Cambio de canilla',
    fotos: [],
    propuestas: [],
  };
  const OFERTAS = [
    { precioOferta: 10000, pedido: { tipoTrabajo: 'Cambio de canilla' } },
    { precioOferta: 20000, pedido: { tipoTrabajo: 'Cambio de canilla' } },
    { precioOferta: 30000, pedido: { tipoTrabajo: 'Cambio de canilla' } },
  ];

  const crear = () => {
    const prisma = {
      pedido: { findUnique: jest.fn().mockResolvedValue(PEDIDO) },
      propuesta: { findMany: jest.fn().mockResolvedValue(OFERTAS) },
      categoria: { findUnique: jest.fn().mockResolvedValue({ id: 'cat1' }) },
      solicitudCambio: { findFirst: jest.fn().mockResolvedValue(null) },
      calificacion: { groupBy: jest.fn().mockResolvedValue([]) },
    };
    const service = new OrdersService(
      prisma as unknown as PrismaService,
      {} as NotificationsService,
    );
    return { prisma, service };
  };

  const ESPERADA = { nivel: 'TIPO', desde: 15000, hasta: 25000, mediana: 20000, muestras: 3 };

  it('el CLIENTE dueño recibe estimacion con el tipo de su pedido', async () => {
    const { prisma, service } = crear();
    const r = await service.findOne('ped1', 'cli1', Rol.CLIENTE);
    expect(r).toMatchObject({ estimacion: ESPERADA });
    expect(prisma.propuesta.findMany.mock.calls[0][0].where.pedido).toEqual({
      categoriaId: 'cat1',
    });
  });

  it('el ADMIN recibe estimacion', async () => {
    const { service } = crear();
    const r = await service.findOne('ped1', 'adm1', Rol.ADMIN);
    expect(r).toMatchObject({ estimacion: ESPERADA });
  });

  it('el ESPECIALISTA NO recibe estimacion ni se calcula', async () => {
    const { prisma, service } = crear();
    const r = await service.findOne('ped1', 'esp1', Rol.ESPECIALISTA);
    expect(r).not.toHaveProperty('estimacion');
    expect(prisma.propuesta.findMany).not.toHaveBeenCalled();
  });

  it('GET /orders/estimacion: categoría inexistente → 400', async () => {
    const { prisma, service } = crear();
    prisma.categoria.findUnique.mockResolvedValue(null);
    await expect(service.estimacion('nada')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('GET /orders/estimacion: devuelve la estimación del tipo pedido', async () => {
    const { service } = crear();
    await expect(service.estimacion('cat1', 'cambio de canilla')).resolves.toEqual(ESPERADA);
  });
});
