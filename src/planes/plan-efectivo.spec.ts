import { Plan } from '@prisma/client';
import {
  asentarSiVencio,
  asentarVencimiento,
  estadoPremium,
  PerfilPlan,
  planEfectivo,
  premiumCancelado,
} from './plan-efectivo';

const DESDE = new Date('2026-12-13T23:28:39.515Z');
const FIN = new Date('2027-01-13T23:28:39.515Z');
const CANCELO = new Date('2026-12-20T10:00:00Z');
const ANTES = new Date('2027-01-05T00:00:00Z');

const activo: PerfilPlan = {
  plan: Plan.PREMIUM,
  premiumDesde: DESDE,
  premiumCanceladoEn: null,
  premiumHasta: null,
};
const cancelado: PerfilPlan = {
  ...activo,
  premiumCanceladoEn: CANCELO,
  premiumHasta: FIN,
};
const gratuito: PerfilPlan = {
  plan: Plan.GRATUITO,
  premiumDesde: null,
  premiumCanceladoEn: null,
  premiumHasta: null,
};

describe('planEfectivo (Tanda K)', () => {
  it('Premium activo es PREMIUM', () => {
    expect(planEfectivo(activo, ANTES)).toBe(Plan.PREMIUM);
  });

  it('Premium cancelado y vigente sigue PREMIUM', () => {
    expect(planEfectivo(cancelado, ANTES)).toBe(Plan.PREMIUM);
    expect(premiumCancelado(cancelado, ANTES)).toBe(true);
  });

  it('vence en el instante exacto de premiumHasta', () => {
    expect(planEfectivo(cancelado, new Date(FIN.getTime() - 1))).toBe(
      Plan.PREMIUM,
    );
    expect(planEfectivo(cancelado, FIN)).toBe(Plan.GRATUITO);
    expect(premiumCancelado(cancelado, FIN)).toBe(false);
  });

  it('sin perfil es GRATUITO', () => {
    expect(planEfectivo(null, ANTES)).toBe(Plan.GRATUITO);
    expect(planEfectivo(undefined, ANTES)).toBe(Plan.GRATUITO);
    expect(premiumCancelado(null, ANTES)).toBe(false);
  });

  it('un GRATUITO con premiumHasta guardado (ex Premium) sigue GRATUITO', () => {
    const ex = { ...gratuito, premiumHasta: FIN };
    expect(planEfectivo(ex, ANTES)).toBe(Plan.GRATUITO);
    expect(premiumCancelado(ex, ANTES)).toBe(false);
  });
});

describe('estadoPremium (Tanda K)', () => {
  it('activo: con próxima renovación', () => {
    expect(estadoPremium(activo, ANTES)).toEqual({
      plan: Plan.PREMIUM,
      premiumDesde: DESDE,
      cancelado: false,
      canceladoEn: null,
      premiumHasta: null,
      proximaRenovacion: FIN,
    });
  });

  it('cancelado: con premiumHasta y sin renovación', () => {
    expect(estadoPremium(cancelado, ANTES)).toEqual({
      plan: Plan.PREMIUM,
      premiumDesde: DESDE,
      cancelado: true,
      canceladoEn: CANCELO,
      premiumHasta: FIN,
      proximaRenovacion: null,
    });
  });

  it('vencido (la base todavía dice PREMIUM): GRATUITO con la fecha del fin', () => {
    expect(estadoPremium(cancelado, FIN)).toEqual({
      plan: Plan.GRATUITO,
      premiumDesde: null,
      cancelado: false,
      canceladoEn: null,
      premiumHasta: FIN,
      proximaRenovacion: null,
    });
  });

  it('vencido y ya asentado (GRATUITO que conserva la cancelación): para la API no está cancelado', () => {
    const asentado = { ...cancelado, plan: Plan.GRATUITO };
    expect(estadoPremium(asentado, FIN)).toEqual({
      plan: Plan.GRATUITO,
      premiumDesde: null,
      cancelado: false,
      canceladoEn: null,
      premiumHasta: FIN,
      proximaRenovacion: null,
    });
  });

  it('nunca fue Premium, o sin perfil: todo en null', () => {
    const vacio = {
      plan: Plan.GRATUITO,
      premiumDesde: null,
      cancelado: false,
      canceladoEn: null,
      premiumHasta: null,
      proximaRenovacion: null,
    };
    expect(estadoPremium(gratuito, ANTES)).toEqual(vacio);
    expect(estadoPremium(null, ANTES)).toEqual(vacio);
  });
});

describe('asentarVencimiento (Tanda K)', () => {
  /** Una fila PREMIUM vencida que el primer UPDATE condicional pasa a GRATUITO. */
  function txFalsa(vencida: boolean) {
    let fila = vencida ? { ...cancelado } : null;
    const tx = {
      perfilEspecialista: {
        updateManyAndReturn: jest.fn(() => {
          const r = fila ? [{ premiumHasta: fila.premiumHasta }] : [];
          fila = null; // ya quedó GRATUITO: el WHERE no vuelve a coincidir
          return Promise.resolve(r);
        }),
      },
      registroAuditoria: { create: jest.fn().mockResolvedValue({ id: 'r1' }) },
    };
    return tx;
  }

  it('pasa a GRATUITO con una escritura condicional y registra PLAN_VENCIDO del sistema', async () => {
    const tx = txFalsa(true);
    await expect(asentarVencimiento(tx as never, 'esp1', FIN)).resolves.toBe(
      true,
    );
    expect(tx.perfilEspecialista.updateManyAndReturn).toHaveBeenCalledWith({
      where: {
        usuarioId: 'esp1',
        plan: Plan.PREMIUM,
        premiumHasta: { lte: FIN },
      },
      data: { plan: Plan.GRATUITO },
      select: { premiumHasta: true },
    });
    expect(tx.registroAuditoria.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorId: null,
        actorRol: null,
        accion: 'PLAN_VENCIDO',
        entidad: 'USUARIO',
        entidadId: 'esp1',
        metadata: {
          de: Plan.PREMIUM,
          a: Plan.GRATUITO,
          premiumHasta: FIN.toISOString(),
        },
      }),
      select: { id: true },
    });
  });

  it('es idempotente: la segunda vez no cambia nada ni registra', async () => {
    const tx = txFalsa(true);
    await asentarVencimiento(tx as never, 'esp1', FIN);
    await expect(asentarVencimiento(tx as never, 'esp1', FIN)).resolves.toBe(
      false,
    );
    expect(tx.registroAuditoria.create).toHaveBeenCalledTimes(1);
  });

  it('asentarSiVencio no abre transacción si no venció', async () => {
    const prisma = {
      perfilEspecialista: {
        findUnique: jest.fn().mockResolvedValue(cancelado),
      },
      $transaction: jest.fn(),
    };
    await asentarSiVencio(prisma as never, 'esp1', ANTES);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('asentarSiVencio asienta dentro de una transacción si venció', async () => {
    const tx = txFalsa(true);
    const prisma = {
      perfilEspecialista: {
        findUnique: jest.fn().mockResolvedValue(cancelado),
      },
      $transaction: jest.fn((fn: (t: unknown) => unknown) => fn(tx)),
    };
    await asentarSiVencio(prisma as never, 'esp1', FIN);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.registroAuditoria.create).toHaveBeenCalledTimes(1);
  });
});
