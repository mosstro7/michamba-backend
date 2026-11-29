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
      findFirst: jest.fn(({ where }) => {
        const [primera] = enVentana(where);
        return Promise.resolve(primera ? { createdAt: primera } : null);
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

  it('en el límite devuelve la liberación de la más vieja de la ventana + 30 días', async () => {
    const fechas = [haceDias(40), haceDias(14), haceDias(10), haceDias(5), haceDias(3), haceDias(1)];
    const cupo = await calcularCupo(prismaFalso(Plan.GRATUITO, fechas) as never, 'esp', AHORA);
    expect(cupo.usadas).toBe(LIMITE_PROPUESTAS_GRATUITO);
    expect(cupo.proximaLiberacion).toEqual(new Date(haceDias(14).getTime() + 30 * DIA));
  });

  it('sin fila de PerfilEspecialista se trata como GRATUITO', async () => {
    const fechas = [1, 2, 3, 4, 5, 6].map(haceDias);
    const cupo = await calcularCupo(prismaFalso(null, fechas) as never, 'esp', AHORA);
    expect(cupo.plan).toBe(Plan.GRATUITO);
    expect(cupo.limite).toBe(5);
    expect(cupo.usadas).toBe(6);
    expect(cupo.proximaLiberacion).toEqual(new Date(haceDias(6).getTime() + 30 * DIA));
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
