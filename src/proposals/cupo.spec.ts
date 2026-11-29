import { Plan } from '@prisma/client';
import { calcularCupo, formatearFechaAR, LIMITE_PROPUESTAS_GRATUITO } from './cupo';

const DIA = 24 * 60 * 60 * 1000;
const AHORA = new Date('2026-11-28T12:00:00.000Z');

/** Prisma falso: filtra `fechas` con el where que arma calcularCupo. */
function prismaFalso(plan: Plan | null, fechas: Date[]) {
  const enVentana = (where: { createdAt: { gt: Date } }) =>
    fechas.filter((f) => f > where.createdAt.gt).sort((a, b) => a.getTime() - b.getTime());
  return {
    perfilEspecialista: {
      findUnique: jest.fn().mockResolvedValue(plan === null ? null : { plan }),
    },
    propuesta: {
      count: jest.fn(({ where }) => Promise.resolve(enVentana(where).length)),
      findFirst: jest.fn(({ where, skip = 0 }) => {
        const fecha = enVentana(where)[skip];
        return Promise.resolve(fecha ? { createdAt: fecha } : null);
      }),
    },
  };
}

const haceDias = (n: number) => new Date(AHORA.getTime() - n * DIA);

describe('calcularCupo', () => {
  it('cuenta solo las propuestas creadas en los últimos 30 días', async () => {
    const prisma = prismaFalso(Plan.GRATUITO, [haceDias(31), haceDias(30), haceDias(10), haceDias(1)]);
    const cupo = await calcularCupo(prisma as never, 'esp', AHORA);
    expect(cupo).toEqual({ plan: Plan.GRATUITO, usadas: 2, limite: 5, proximaLiberacion: null });
  });

  it('con usadas = limite se libera cuando vence la más vieja de la ventana', async () => {
    const fechas = [haceDias(40), haceDias(14), haceDias(10), haceDias(5), haceDias(3), haceDias(1)];
    const cupo = await calcularCupo(prismaFalso(Plan.GRATUITO, fechas) as never, 'esp', AHORA);
    expect(cupo.usadas).toBe(LIMITE_PROPUESTAS_GRATUITO);
    expect(cupo.proximaLiberacion).toEqual(new Date(haceDias(14).getTime() + 30 * DIA));
  });

  it('con usadas > limite se libera cuando vence la de la posición usadas - limite', async () => {
    // 8 en la ventana: tienen que vencer 4 para bajar a 4 usadas, así que cuenta la 4ª más vieja.
    const fechas = [45, 20, 18, 16, 14, 10, 6, 3, 1].map(haceDias); // la de 45 queda afuera
    const cupo = await calcularCupo(prismaFalso(Plan.GRATUITO, fechas) as never, 'esp', AHORA);
    expect(cupo.usadas).toBe(8);
    expect(cupo.proximaLiberacion).toEqual(new Date(haceDias(14).getTime() + 30 * DIA));
  });

  it('sin fila de PerfilEspecialista se trata como GRATUITO', async () => {
    const fechas = [1, 2, 3, 4, 5, 6].map(haceDias);
    const cupo = await calcularCupo(prismaFalso(null, fechas) as never, 'esp', AHORA);
    expect(cupo.plan).toBe(Plan.GRATUITO);
    expect(cupo.limite).toBe(5);
    expect(cupo.usadas).toBe(6);
    // 6 usadas: tienen que vencer 2, la segunda más vieja es la de hace 5 días.
    expect(cupo.proximaLiberacion).toEqual(new Date(haceDias(5).getTime() + 30 * DIA));
  });

  it('PREMIUM no tiene límite ni próxima liberación', async () => {
    const fechas = [1, 2, 3, 4, 5, 6, 7].map(haceDias);
    const cupo = await calcularCupo(prismaFalso(Plan.PREMIUM, fechas) as never, 'esp', AHORA);
    expect(cupo).toEqual({ plan: Plan.PREMIUM, usadas: 7, limite: null, proximaLiberacion: null });
  });
});

describe('formatearFechaAR', () => {
  it('formatea en hora de Buenos Aires', () => {
    // 02:00 UTC del 15/12 son las 23:00 del 14/12 en Buenos Aires.
    expect(formatearFechaAR(new Date('2026-12-15T02:00:00Z'))).toBe('14/12/2026');
  });
});
