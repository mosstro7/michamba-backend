import { Plan } from '@prisma/client';
import { calcularCupo, formatearFechaAR, LIMITE_PROPUESTAS_GRATUITO } from './cupo';

const DIA = 24 * 60 * 60 * 1000;
const AHORA = new Date('2026-11-28T12:00:00.000Z');

type Fila = { createdAt: Date; estado?: string; desenlace?: string | null };
type WhereCupo = {
  createdAt: { gt?: Date; gte?: Date };
  NOT?: { estado: string; desenlace: null };
};

type PerfilFalso = {
  plan: Plan;
  premiumDesde?: Date | null;
  premiumCanceladoEn?: Date | null;
  premiumHasta?: Date | null;
};

const dentroDe = (f: Fila, c: WhereCupo['createdAt']) =>
  c.gte ? f.createdAt >= c.gte : f.createdAt > c.gt!;

/**
 * Prisma falso: filtra las propuestas con el where que arma calcularCupo
 * (ventana y, desde la Tanda P, el NOT de las CANCELADA sin desenlace). Una
 * fecha suelta es una propuesta PENDIENTE. El perfil puede ser un plan suelto
 * o, desde la Tanda K, el perfil con las fechas de Premium.
 */
function prismaFalso(plan: Plan | PerfilFalso | null, propuestas: (Date | Fila)[]) {
  const perfil =
    plan === null
      ? null
      : {
          premiumDesde: null,
          premiumCanceladoEn: null,
          premiumHasta: null,
          ...(typeof plan === 'string' ? { plan } : plan),
        };
  const filas: Fila[] = propuestas.map((p) =>
    p instanceof Date ? { createdAt: p, estado: 'PENDIENTE', desenlace: null } : p,
  );
  const enVentana = (where: WhereCupo) =>
    filas
      .filter((f) => dentroDe(f, where.createdAt))
      .filter(
        (f) =>
          !where.NOT ||
          !(f.estado === where.NOT.estado && (f.desenlace ?? null) === where.NOT.desenlace),
      )
      .map((f) => f.createdAt)
      .sort((a, b) => a.getTime() - b.getTime());
  return {
    perfilEspecialista: {
      findUnique: jest.fn().mockResolvedValue(perfil),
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

  it('Tanda P: las CANCELADA sin desenlace no cuentan; las CANCELADA con desenlace sí', async () => {
    const propuestas: Fila[] = [
      { createdAt: haceDias(9), estado: 'CANCELADA', desenlace: null }, // pedido cancelado ABIERTO
      { createdAt: haceDias(8), estado: 'CANCELADA', desenlace: null }, // dado de baja
      { createdAt: haceDias(7), estado: 'CANCELADA', desenlace: 'CANCELADO_POR_CLIENTE' },
      { createdAt: haceDias(6), estado: 'RETIRADA', desenlace: null }, // retirar no devuelve
      { createdAt: haceDias(5), estado: 'RECHAZADA', desenlace: null }, // rechazo tampoco
      { createdAt: haceDias(4), estado: 'PENDIENTE', desenlace: null },
    ];
    const prisma = prismaFalso(Plan.GRATUITO, propuestas);
    const cupo = await calcularCupo(prisma as never, 'esp', AHORA);
    expect(cupo).toEqual({ plan: Plan.GRATUITO, usadas: 4, limite: 5, proximaLiberacion: null });
    expect(prisma.propuesta.count.mock.calls[0][0].where.NOT).toEqual({
      estado: 'CANCELADA',
      desenlace: null,
    });
  });

  it('Tanda P: proximaLiberacion también salta las CANCELADA sin desenlace', async () => {
    const propuestas: Fila[] = [
      { createdAt: haceDias(20), estado: 'CANCELADA', desenlace: null },
      ...[15, 12, 10, 5, 2].map((n) => ({ createdAt: haceDias(n), estado: 'PENDIENTE' })),
    ];
    const cupo = await calcularCupo(prismaFalso(Plan.GRATUITO, propuestas) as never, 'esp', AHORA);
    expect(cupo.usadas).toBe(5);
    // La más vieja que cuenta es la de hace 15 días, no la cancelada de hace 20.
    expect(cupo.proximaLiberacion).toEqual(new Date(haceDias(15).getTime() + 30 * DIA));
  });

  it('PREMIUM no tiene límite ni próxima liberación', async () => {
    const fechas = [1, 2, 3, 4, 5, 6, 7].map(haceDias);
    const cupo = await calcularCupo(prismaFalso(Plan.PREMIUM, fechas) as never, 'esp', AHORA);
    expect(cupo).toEqual({ plan: Plan.PREMIUM, usadas: 7, limite: null, proximaLiberacion: null });
  });

  describe('Tanda K: plan efectivo y opción B', () => {
    const siete = [1, 2, 3, 4, 5, 6, 7].map(haceDias);

    it('Premium cancelado y vigente: sigue sin límite', async () => {
      const perfil = {
        plan: Plan.PREMIUM,
        premiumDesde: haceDias(20),
        premiumCanceladoEn: haceDias(2),
        premiumHasta: new Date(AHORA.getTime() + 10 * DIA),
      };
      const cupo = await calcularCupo(prismaFalso(perfil, siete) as never, 'esp', AHORA);
      expect(cupo).toEqual({ plan: Plan.PREMIUM, usadas: 7, limite: null, proximaLiberacion: null });
    });

    it('vencido aunque la base diga PREMIUM: tiene límite (no se puede saltar)', async () => {
      // Venció hace 10 días y mandó 6 propuestas después: está bloqueado.
      const perfil = {
        plan: Plan.PREMIUM,
        premiumDesde: haceDias(40),
        premiumCanceladoEn: haceDias(25),
        premiumHasta: haceDias(10),
      };
      const fechas = [20, 15, 9, 8, 7, 6, 5, 4].map(haceDias);
      const cupo = await calcularCupo(prismaFalso(perfil, fechas) as never, 'esp', AHORA);
      expect(cupo.plan).toBe(Plan.GRATUITO);
      expect(cupo.limite).toBe(5);
      expect(cupo.usadas).toBe(6);
      // Tienen que vencer 2: la segunda más vieja desde el fin es la de hace 8 días.
      expect(cupo.proximaLiberacion).toEqual(new Date(haceDias(8).getTime() + 30 * DIA));
    });

    it('opción B: la ventana arranca en premiumHasta, no 30 días atrás', async () => {
      // 20 propuestas de cuando era Premium; terminó hace 3 días; después mandó 1.
      const deCuandoEraPremium = Array.from({ length: 20 }, (_, i) => haceDias(4 + i * 0.5));
      const ex = { plan: Plan.GRATUITO, premiumHasta: haceDias(3) };
      const prisma = prismaFalso(ex, [...deCuandoEraPremium, haceDias(1)]);
      const cupo = await calcularCupo(prisma as never, 'esp', AHORA);
      expect(cupo).toEqual({ plan: Plan.GRATUITO, usadas: 1, limite: 5, proximaLiberacion: null });
      expect(prisma.propuesta.count.mock.calls[0][0].where.createdAt).toEqual({
        gte: haceDias(3),
      });
    });

    it('opción B: si el Premium terminó hace más de 30 días, vale la ventana de siempre', async () => {
      const ex = { plan: Plan.GRATUITO, premiumHasta: haceDias(45) };
      const prisma = prismaFalso(ex, [haceDias(31), haceDias(10)]);
      const cupo = await calcularCupo(prisma as never, 'esp', AHORA);
      expect(cupo.usadas).toBe(1);
      expect(prisma.propuesta.count.mock.calls[0][0].where.createdAt).toEqual({
        gt: haceDias(30),
      });
    });

    it('opción B también para el vencido sin asentar: cuenta desde premiumHasta', async () => {
      const perfil = {
        plan: Plan.PREMIUM,
        premiumDesde: haceDias(40),
        premiumCanceladoEn: haceDias(25),
        premiumHasta: haceDias(2),
      };
      const cupo = await calcularCupo(prismaFalso(perfil, siete) as never, 'esp', AHORA);
      // Cuentan la de hace 1 día y la del instante exacto del fin (gte).
      expect(cupo).toEqual({ plan: Plan.GRATUITO, usadas: 2, limite: 5, proximaLiberacion: null });
    });
  });
});

describe('formatearFechaAR', () => {
  it('formatea en hora de Buenos Aires', () => {
    // 02:00 UTC del 15/12 son las 23:00 del 14/12 en Buenos Aires.
    expect(formatearFechaAR(new Date('2026-12-15T02:00:00Z'))).toBe('14/12/2026');
  });
});
