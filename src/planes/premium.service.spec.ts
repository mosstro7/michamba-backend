import {
  ConflictException,
  ExecutionContext,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Plan, Rol } from '@prisma/client';
import { RolesGuard } from '../common/guards/roles.guard';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { corteDelPeriodo } from './periodo';
import { PerfilPlan } from './plan-efectivo';
import { PremiumController } from './premium.controller';
import { PremiumService } from './premium.service';

// Tanda K: cancelar y reanudar Premium.

const DIA = 24 * 60 * 60 * 1000;
const haceDias = (n: number) => new Date(Date.now() - n * DIA);

const activo = (): PerfilPlan => ({
  plan: Plan.PREMIUM,
  premiumDesde: haceDias(10),
  premiumCanceladoEn: null,
  premiumHasta: null,
});
const canceladoVigente = (): PerfilPlan => ({
  plan: Plan.PREMIUM,
  premiumDesde: haceDias(10),
  premiumCanceladoEn: haceDias(1),
  premiumHasta: corteDelPeriodo(haceDias(10), 1),
});
const gratuito = (): PerfilPlan => ({
  plan: Plan.GRATUITO,
  premiumDesde: null,
  premiumCanceladoEn: null,
  premiumHasta: null,
});
/** Canceló y venció; el vencimiento ya está asentado (conserva la cancelación). */
const vencidoAsentado = (): PerfilPlan => ({
  plan: Plan.GRATUITO,
  premiumDesde: haceDias(40),
  premiumCanceladoEn: haceDias(30),
  premiumHasta: haceDias(2),
});

/**
 * Prisma falso con un perfil en memoria: updateManyAndReturn aplica el
 * `data` solo si el estado coincide con lo que espera el WHERE (cancelar o
 * reanudar), como la escritura condicional real.
 */
function crear(inicial: PerfilPlan | null) {
  let perfil = inicial ? { ...inicial } : null;
  const ahora = () => new Date();
  const prisma = {
    perfilEspecialista: {
      findUnique: jest.fn(() => Promise.resolve(perfil && { ...perfil })),
      updateManyAndReturn: jest.fn(
        ({
          where,
          data,
        }: {
          where: Record<string, unknown>;
          data: Partial<PerfilPlan>;
        }) => {
          if (!perfil) return Promise.resolve([]);
          const esVencimiento =
            'premiumHasta' in where &&
            !('OR' in where) &&
            (where.premiumHasta as { lte?: Date }).lte !== undefined;
          const coincide = esVencimiento
            ? perfil.plan === Plan.PREMIUM &&
              !!perfil.premiumHasta &&
              perfil.premiumHasta <= ahora()
            : 'OR' in where // cancelar
              ? perfil.plan === Plan.PREMIUM &&
                perfil.premiumCanceladoEn === null &&
                (perfil.premiumHasta === null || perfil.premiumHasta > ahora())
              : perfil.plan === Plan.PREMIUM && // reanudar
                perfil.premiumCanceladoEn !== null &&
                !!perfil.premiumHasta &&
                perfil.premiumHasta > ahora();
          if (!coincide) return Promise.resolve([]);
          perfil = { ...perfil, ...data };
          return Promise.resolve([{ ...perfil }]);
        },
      ),
    },
    registroAuditoria: { create: jest.fn().mockResolvedValue({ id: 'reg1' }) },
    usuario: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ nombre: 'Alberto', apellido: 'Sosa' }),
      findMany: jest.fn().mockResolvedValue([{ id: 'adm1' }, { id: 'adm2' }]),
    },
    $transaction: jest.fn(),
  };
  let enTx = false;
  const enTransaccion: boolean[] = [];
  prisma.registroAuditoria.create.mockImplementation(() => {
    enTransaccion.push(enTx);
    return Promise.resolve({ id: 'reg1' });
  });
  prisma.$transaction.mockImplementation(
    async (cb: (tx: unknown) => Promise<unknown>) => {
      enTx = true;
      try {
        return await cb(prisma);
      } finally {
        enTx = false;
      }
    },
  );
  const notifications = { notify: jest.fn() };
  const service = new PremiumService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
  );
  const registros = () =>
    prisma.registroAuditoria.create.mock.calls.map(
      ([a]: [{ data: Record<string, unknown> }]) => a.data,
    );
  return { prisma, service, notifications, registros, enTransaccion };
}

const codigo = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    expect(e).toBeInstanceOf(ConflictException);
    return ((e as ConflictException).getResponse() as { code: string }).code;
  }
  throw new Error('esperaba un 409');
};

describe('PremiumService.cancelar', () => {
  it('OK: sigue PREMIUM hasta la próxima renovación, auditoría en la transacción y aviso a todos los admins', async () => {
    const { service, notifications, registros, enTransaccion } =
      crear(activo());
    const antes = await service.estado('esp1');

    const r = await service.cancelar('esp1');

    expect(r).toEqual({
      plan: Plan.PREMIUM,
      premiumDesde: antes.premiumDesde,
      cancelado: true,
      canceladoEn: expect.any(Date),
      premiumHasta: antes.proximaRenovacion,
      proximaRenovacion: null,
    });
    expect(registros()).toEqual([
      expect.objectContaining({
        actorId: 'esp1',
        actorRol: Rol.ESPECIALISTA,
        accion: 'PREMIUM_CANCELADO',
        entidad: 'USUARIO',
        entidadId: 'esp1',
        metadata: {
          premiumDesde: antes.premiumDesde!.toISOString(),
          premiumHasta: antes.proximaRenovacion!.toISOString(),
        },
      }),
    ]);
    expect(enTransaccion).toEqual([true]);
    const fecha = new Intl.DateTimeFormat('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(antes.proximaRenovacion!);
    expect(notifications.notify).toHaveBeenCalledWith(
      ['adm1', 'adm2'],
      {
        tipo: 'PREMIUM_CANCELADO',
        contenido: `Alberto Sosa canceló su plan Plus. Sigue activo hasta el ${fecha}.`,
      },
      'esp1',
    );
  });

  it('ya cancelado: 409 PREMIUM_YA_CANCELADO con la fecha del fin, sin escribir', async () => {
    const { service, prisma, notifications } = crear(canceladoVigente());
    await expect(codigo(service.cancelar('esp1'))).resolves.toBe(
      'PREMIUM_YA_CANCELADO',
    );
    expect(prisma.registroAuditoria.create).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('GRATUITO o sin perfil: 409 NO_ES_PREMIUM', async () => {
    await expect(
      codigo(crear(gratuito()).service.cancelar('esp1')),
    ).resolves.toBe('NO_ES_PREMIUM');
    await expect(codigo(crear(null).service.cancelar('esp1'))).resolves.toBe(
      'NO_ES_PREMIUM',
    );
  });

  it('vencido sin asentar: 409 NO_ES_PREMIUM, y el vencimiento queda asentado', async () => {
    const vencido = { ...vencidoAsentado(), plan: Plan.PREMIUM };
    const { service, registros } = crear(vencido);
    await expect(codigo(service.cancelar('esp1'))).resolves.toBe(
      'NO_ES_PREMIUM',
    );
    expect(registros()).toEqual([
      expect.objectContaining({ accion: 'PLAN_VENCIDO', actorId: null }),
    ]);
  });

  it('carrera: si otra request canceló en el medio, 409 PREMIUM_YA_CANCELADO', async () => {
    const { service, prisma } = crear(activo());
    // La primera lectura ve el Premium activo; la escritura condicional ya no coincide.
    const yaCancelado = canceladoVigente();
    prisma.perfilEspecialista.findUnique
      .mockResolvedValueOnce(activo()) // asentarSiVencio
      .mockResolvedValueOnce(activo()) // lectura en la transacción
      .mockResolvedValue(yaCancelado); // relectura después del UPDATE vacío
    prisma.perfilEspecialista.updateManyAndReturn.mockResolvedValueOnce([]);
    await expect(codigo(service.cancelar('esp1'))).resolves.toBe(
      'PREMIUM_YA_CANCELADO',
    );
    expect(prisma.registroAuditoria.create).not.toHaveBeenCalled();
  });
});

describe('PremiumService.reanudar', () => {
  it('OK: vuelve a quedar como antes, con el mismo premiumDesde; auditoría y aviso', async () => {
    const original = activo();
    const { service, notifications, registros } = crear(original);
    const antes = await service.estado('esp1');
    const cancelado = await service.cancelar('esp1');

    const r = await service.reanudar('esp1');

    expect(r).toEqual(antes);
    expect(r.premiumDesde).toEqual(original.premiumDesde);
    expect(registros()[1]).toEqual(
      expect.objectContaining({
        actorId: 'esp1',
        accion: 'PREMIUM_REANUDADO',
        entidadId: 'esp1',
        metadata: { premiumHasta: cancelado.premiumHasta!.toISOString() },
      }),
    );
    expect(notifications.notify).toHaveBeenLastCalledWith(
      ['adm1', 'adm2'],
      {
        tipo: 'PREMIUM_REANUDADO',
        contenido: 'Alberto Sosa reanudó su plan Plus.',
      },
      'esp1',
    );
  });

  it('Premium no cancelado: 409 PREMIUM_NO_CANCELADO', async () => {
    await expect(
      codigo(crear(activo()).service.reanudar('esp1')),
    ).resolves.toBe('PREMIUM_NO_CANCELADO');
  });

  it('canceló y venció (asentado o no): 409 PREMIUM_VENCIDO', async () => {
    await expect(
      codigo(crear(vencidoAsentado()).service.reanudar('esp1')),
    ).resolves.toBe('PREMIUM_VENCIDO');
    const sinAsentar = { ...vencidoAsentado(), plan: Plan.PREMIUM };
    await expect(
      codigo(crear(sinAsentar).service.reanudar('esp1')),
    ).resolves.toBe('PREMIUM_VENCIDO');
  });

  it('nunca fue Premium, sin perfil, o el admin lo pasó a GRATUITO: 409 NO_ES_PREMIUM', async () => {
    await expect(
      codigo(crear(gratuito()).service.reanudar('esp1')),
    ).resolves.toBe('NO_ES_PREMIUM');
    await expect(codigo(crear(null).service.reanudar('esp1'))).resolves.toBe(
      'NO_ES_PREMIUM',
    );
    // El admin limpia la cancelación al pasarlo a GRATUITO.
    const porAdmin = { ...gratuito(), premiumHasta: haceDias(1) };
    await expect(
      codigo(crear(porAdmin).service.reanudar('esp1')),
    ).resolves.toBe('NO_ES_PREMIUM');
  });
});

describe('PremiumService: textos de los 409 (el plan se muestra como "Plus")', () => {
  const respuesta = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      return (e as ConflictException).getResponse();
    }
    throw new Error('esperaba un 409');
  };

  it('cada code con su message, sin "Premium"', async () => {
    const yaCancelado = canceladoVigente();
    const fecha = new Intl.DateTimeFormat('es-AR', {
      timeZone: 'America/Argentina/Buenos_Aires',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).format(yaCancelado.premiumHasta!);

    const casos = [
      [
        crear(gratuito()).service.cancelar('esp1'),
        'NO_ES_PREMIUM',
        'No tenés el plan Plus.',
      ],
      [
        crear(yaCancelado).service.cancelar('esp1'),
        'PREMIUM_YA_CANCELADO',
        `Ya cancelaste tu plan Plus: sigue activo hasta el ${fecha}.`,
      ],
      [
        crear(activo()).service.reanudar('esp1'),
        'PREMIUM_NO_CANCELADO',
        'Tu plan Plus no está cancelado.',
      ],
      [
        crear(vencidoAsentado()).service.reanudar('esp1'),
        'PREMIUM_VENCIDO',
        'Tu plan Plus ya terminó. Podés pedir pasar a Plus de nuevo.',
      ],
    ] as const;
    for (const [p, code, message] of casos) {
      const r = await respuesta(p);
      expect(r).toEqual({ statusCode: 409, code, message });
      expect(JSON.stringify(r)).not.toMatch(/Premium/);
    }
  });
});

describe('PremiumService.estado', () => {
  it('activo: con próxima renovación un mes después de premiumDesde', async () => {
    const p = activo();
    const r = await crear(p).service.estado('esp1');
    expect(r).toMatchObject({
      plan: Plan.PREMIUM,
      cancelado: false,
      premiumHasta: null,
      proximaRenovacion: corteDelPeriodo(p.premiumDesde!, 1),
    });
  });

  it('vencido sin asentar: lo asienta y responde GRATUITO', async () => {
    const { service, registros } = crear({
      ...vencidoAsentado(),
      plan: Plan.PREMIUM,
    });
    const r = await service.estado('esp1');
    expect(r).toMatchObject({
      plan: Plan.GRATUITO,
      cancelado: false,
      canceladoEn: null,
    });
    expect(registros()).toEqual([
      expect.objectContaining({ accion: 'PLAN_VENCIDO' }),
    ]);
  });
});

describe('/usuarios/me/premium: solo ESPECIALISTA', () => {
  const contexto = (rol: Rol, handler: unknown) =>
    ({
      getHandler: () => handler,
      getClass: () => PremiumController,
      switchToHttp: () => ({ getRequest: () => ({ user: { id: 'x', rol } }) }),
    }) as unknown as ExecutionContext;
  const handlers = [
    PremiumController.prototype.estado,
    PremiumController.prototype.cancelar,
    PremiumController.prototype.reanudar,
  ];

  it.each([Rol.CLIENTE, Rol.ADMIN])(
    '%s recibe 403 en los 3 endpoints',
    (rol) => {
      const guard = new RolesGuard(new Reflector());
      for (const h of handlers) {
        expect(() => guard.canActivate(contexto(rol, h))).toThrow(
          ForbiddenException,
        );
      }
    },
  );

  it('ESPECIALISTA pasa', () => {
    const guard = new RolesGuard(new Reflector());
    for (const h of handlers) {
      expect(guard.canActivate(contexto(Rol.ESPECIALISTA, h))).toBe(true);
    }
  });
});
