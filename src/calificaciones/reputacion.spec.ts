import { PrismaService } from '../prisma/prisma.service';
import {
  redondear1,
  reputacionDeClientes,
  reputacionDeEspecialistas,
  SIN_CALIFICACIONES,
} from './reputacion';

const crearPrisma = (filas: unknown[] = []) => {
  const groupBy = jest.fn().mockResolvedValue(filas);
  return {
    groupBy,
    prisma: { calificacion: { groupBy } } as unknown as PrismaService,
  };
};

describe('reputacion', () => {
  it('redondea a 1 decimal', () => {
    expect(redondear1(4.25)).toBe(4.3);
    expect(redondear1(4.666)).toBe(4.7);
    expect(redondear1(5)).toBe(5);
  });

  it('especialistas: una sola consulta con ids únicos, solo CLIENTE_A_ESPECIALISTA', async () => {
    const { prisma, groupBy } = crearPrisma([
      {
        especialistaId: 'e1',
        _avg: { puntuacion: 4.333 },
        _count: { _all: 3 },
      },
    ]);

    const r = await reputacionDeEspecialistas(prisma, ['e1', 'e2', 'e1']);

    expect(groupBy).toHaveBeenCalledTimes(1);
    expect(groupBy.mock.calls[0][0]).toMatchObject({
      by: ['especialistaId'],
      where: {
        especialistaId: { in: ['e1', 'e2'] },
        direccion: 'CLIENTE_A_ESPECIALISTA',
      },
    });
    expect(r.get('e1')).toEqual({ promedio: 4.3, cantidad: 3 });
    expect(r.get('e2') ?? SIN_CALIFICACIONES).toEqual({
      promedio: null,
      cantidad: 0,
    });
  });

  it('clientes: agrupa por clienteId, solo ESPECIALISTA_A_CLIENTE', async () => {
    const { prisma, groupBy } = crearPrisma([
      { clienteId: 'c1', _avg: { puntuacion: 2 }, _count: { _all: 1 } },
    ]);

    const r = await reputacionDeClientes(prisma, ['c1']);

    expect(groupBy.mock.calls[0][0]).toMatchObject({
      by: ['clienteId'],
      where: { clienteId: { in: ['c1'] }, direccion: 'ESPECIALISTA_A_CLIENTE' },
    });
    expect(r.get('c1')).toEqual({ promedio: 2, cantidad: 1 });
  });

  it('sin ids no consulta la base', async () => {
    const { prisma, groupBy } = crearPrisma();

    expect((await reputacionDeEspecialistas(prisma, [])).size).toBe(0);
    expect((await reputacionDeClientes(prisma, [])).size).toBe(0);
    expect(groupBy).not.toHaveBeenCalled();
  });
});
