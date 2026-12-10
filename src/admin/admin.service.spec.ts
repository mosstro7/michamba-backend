import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Plan, Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { AdminService } from './admin.service';

const crear = (
  usuario: { rol: Rol; email?: string; activo?: boolean } | null,
) => {
  const prisma = {
    usuario: {
      findUnique: jest.fn().mockResolvedValue(usuario),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      delete: jest.fn(),
    },
    perfilEspecialista: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn(({ where, update }) =>
        Promise.resolve({ usuarioId: where.usuarioId, plan: update.plan }),
      ),
    },
    registroAuditoria: { create: jest.fn().mockResolvedValue({ id: 'reg1' }) },
    solicitudCambio: {
      updateManyAndReturn: jest.fn().mockResolvedValue([]),
    },
    notificacion: {
      create: jest.fn(({ data }) =>
        Promise.resolve({ id: 'not1', leido: false, ...data }),
      ),
    },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation(
    (cb: (tx: typeof prisma) => Promise<unknown>) => cb(prisma),
  );
  const realtime = { disconnectUser: jest.fn(), emitToUser: jest.fn() };
  const service = new AdminService(
    prisma as unknown as PrismaService,
    realtime as unknown as RealtimeService,
  );
  return { prisma, service, realtime };
};

const ESPECIALISTA = { rol: Rol.ESPECIALISTA, email: 'i-esp@prueba.test' };

const datosRegistro = (prisma: ReturnType<typeof crear>['prisma']) =>
  prisma.registroAuditoria.create.mock.calls.map(
    ([args]: [{ data: Record<string, unknown> }]) => args.data,
  );

describe('AdminService.setActivo (decisión 8a)', () => {
  it('desactivar: activo=false condicional, sin borrar, con USUARIO_DESACTIVADO', async () => {
    const { prisma, service } = crear(ESPECIALISTA);

    const r = await service.setActivo('adm1', 'u1', false);

    expect(r).toEqual({
      id: 'u1',
      activo: false,
      cambio: true,
      message: 'Usuario desactivado',
    });
    expect(prisma.usuario.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', activo: true },
      data: { activo: false },
    });
    expect(prisma.usuario.delete).not.toHaveBeenCalled();
    expect(datosRegistro(prisma)).toEqual([
      expect.objectContaining({
        actorId: 'adm1',
        actorRol: Rol.ADMIN,
        accion: 'USUARIO_DESACTIVADO',
        entidad: 'USUARIO',
        entidadId: 'u1',
        metadata: { rol: Rol.ESPECIALISTA, cuentaDePrueba: true },
      }),
    ]);
  });

  it('reactivar: USUARIO_REACTIVADO; una cuenta fuera de @prueba.test sale cuentaDePrueba false', async () => {
    const { prisma, service } = crear({
      rol: Rol.CLIENTE,
      email: 'demo@gmail.com',
    });

    await service.setActivo('adm1', 'u1', true);

    expect(prisma.usuario.updateMany).toHaveBeenCalledWith({
      where: { id: 'u1', activo: false },
      data: { activo: true },
    });
    expect(datosRegistro(prisma)[0]).toMatchObject({
      accion: 'USUARIO_REACTIVADO',
      metadata: { rol: Rol.CLIENTE, cuentaDePrueba: false },
    });
  });

  it('idempotente: si ya estaba así, cambio false y no registra', async () => {
    const { prisma, service } = crear(ESPECIALISTA);
    prisma.usuario.updateMany.mockResolvedValue({ count: 0 });

    const r = await service.setActivo('adm1', 'u1', false);

    expect(r.cambio).toBe(false);
    expect(prisma.registroAuditoria.create).not.toHaveBeenCalled();
  });

  it('un ADMIN o la propia cuenta: 403; inexistente: 404; sin escribir', async () => {
    const admin = crear({ rol: Rol.ADMIN, email: 'admin@michamba.com' });
    await expect(
      admin.service.setActivo('adm1', 'adm2', false),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const propia = crear({ rol: Rol.ADMIN, email: 'admin@michamba.com' });
    await expect(
      propia.service.setActivo('adm1', 'adm1', false),
    ).rejects.toThrow('No podés desactivar tu propia cuenta');

    const nadie = crear(null);
    await expect(
      nadie.service.setActivo('adm1', 'x', false),
    ).rejects.toBeInstanceOf(NotFoundException);

    for (const { prisma, realtime } of [admin, propia, nadie]) {
      expect(prisma.usuario.updateMany).not.toHaveBeenCalled();
      expect(realtime.disconnectUser).not.toHaveBeenCalled();
    }
  });

  it('desactivar corta los sockets del usuario después del commit; reactivar no', async () => {
    const { prisma, service, realtime } = crear(ESPECIALISTA);

    await service.setActivo('adm1', 'u1', false);

    expect(realtime.disconnectUser).toHaveBeenCalledWith('u1');
    expect(realtime.disconnectUser.mock.invocationCallOrder[0]).toBeGreaterThan(
      prisma.usuario.updateMany.mock.invocationCallOrder[0],
    );

    realtime.disconnectUser.mockClear();
    await service.setActivo('adm1', 'u1', true);
    expect(realtime.disconnectUser).not.toHaveBeenCalled();
  });

  it('si la transacción falla, no corta los sockets', async () => {
    const { prisma, service, realtime } = crear(ESPECIALISTA);
    prisma.registroAuditoria.create.mockRejectedValue(new Error('base caída'));

    await expect(service.setActivo('adm1', 'u1', false)).rejects.toThrow(
      'base caída',
    );
    expect(realtime.disconnectUser).not.toHaveBeenCalled();
  });
});

describe('AdminService.updatePlan', () => {
  it('registra { de, a } con el plan anterior leído en la transacción', async () => {
    const { prisma, service } = crear(ESPECIALISTA);
    prisma.perfilEspecialista.findUnique.mockResolvedValue({
      plan: Plan.GRATUITO,
    });

    const r = await service.updatePlan('adm1', 'u1', Plan.PREMIUM);

    expect(r).toEqual({
      id: 'u1',
      plan: Plan.PREMIUM,
      solicitudPlanCancelada: null,
    });
    expect(datosRegistro(prisma)).toEqual([
      expect.objectContaining({
        accion: 'PLAN_CAMBIADO',
        entidadId: 'u1',
        metadata: {
          de: Plan.GRATUITO,
          a: Plan.PREMIUM,
          solicitudPlanCancelada: null,
        },
      }),
    ]);
  });

  it('Tanda Q: si el plan cambia, cancela la solicitud CAMBIO_PLAN pendiente en la misma transacción', async () => {
    const { prisma, service } = crear(ESPECIALISTA);
    prisma.solicitudCambio.updateManyAndReturn.mockResolvedValue([
      { id: 'sol9' },
    ]);

    const r = await service.updatePlan('adm1', 'u1', Plan.PREMIUM);

    expect(prisma.solicitudCambio.updateManyAndReturn).toHaveBeenCalledWith({
      where: {
        solicitanteId: 'u1',
        tipo: 'CAMBIO_PLAN',
        estado: 'PENDIENTE',
      },
      data: { estado: 'CANCELADA' },
      select: { id: true },
    });
    expect(r.solicitudPlanCancelada).toBe('sol9');
    expect(datosRegistro(prisma)).toEqual([
      expect.objectContaining({
        accion: 'PLAN_CAMBIADO',
        metadata: expect.objectContaining({ solicitudPlanCancelada: 'sol9' }),
      }),
    ]);
  });

  it('Tanda Q: si el plan no cambia, la solicitud pendiente no se toca', async () => {
    const { prisma, service } = crear(ESPECIALISTA);

    await service.updatePlan('adm1', 'u1', Plan.GRATUITO);

    expect(prisma.solicitudCambio.updateManyAndReturn).not.toHaveBeenCalled();
  });

  it('sin fila de perfil cuenta como GRATUITO; pasar a GRATUITO no registra', async () => {
    const { prisma, service } = crear(ESPECIALISTA);

    await service.updatePlan('adm1', 'u1', Plan.GRATUITO);

    expect(prisma.perfilEspecialista.upsert).toHaveBeenCalled();
    expect(prisma.registroAuditoria.create).not.toHaveBeenCalled();
  });
});

describe('AdminService.enviarAviso (Tanda P)', () => {
  const ACTIVO = { rol: Rol.CLIENTE, activo: true };
  const TEXTO =
    'Tu pedido tenía un teléfono en la descripción; sacalo, por favor.';

  it('crea la notificación AVISO_ADMIN y AVISO_ENVIADO en la misma transacción; emite después', async () => {
    const { prisma, service, realtime } = crear(ACTIVO);

    const r = await service.enviarAviso('adm1', 'u1', TEXTO);

    expect(prisma.notificacion.create).toHaveBeenCalledWith({
      data: { usuarioId: 'u1', tipo: 'AVISO_ADMIN', contenido: TEXTO },
    });
    expect(datosRegistro(prisma)).toEqual([
      expect.objectContaining({
        actorId: 'adm1',
        actorRol: 'ADMIN',
        accion: 'AVISO_ENVIADO',
        entidad: 'USUARIO',
        entidadId: 'u1',
        metadata: { destinatarioRol: 'CLIENTE', largo: TEXTO.length },
      }),
    ]);
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(realtime.emitToUser).toHaveBeenCalledWith(
      'u1',
      'notification:new',
      r,
    );
    expect(realtime.emitToUser.mock.invocationCallOrder[0]).toBeGreaterThan(
      prisma.registroAuditoria.create.mock.invocationCallOrder[0],
    );
    expect(r).toMatchObject({
      id: 'not1',
      tipo: 'AVISO_ADMIN',
      contenido: TEXTO,
    });
  });

  it('a un desactivado: 409 USUARIO_INACTIVO sin escribir ni emitir', async () => {
    const { prisma, service, realtime } = crear({ ...ACTIVO, activo: false });

    const e = await service
      .enviarAviso('adm1', 'u1', TEXTO)
      .catch((x: ConflictException) => x);

    expect(e).toBeInstanceOf(ConflictException);
    expect((e as ConflictException).getResponse()).toMatchObject({
      code: 'USUARIO_INACTIVO',
    });
    expect(prisma.notificacion.create).not.toHaveBeenCalled();
    expect(realtime.emitToUser).not.toHaveBeenCalled();
  });

  it('a un ADMIN o a sí mismo: 403; inexistente: 404', async () => {
    await expect(
      crear({ rol: Rol.ADMIN, activo: true }).service.enviarAviso(
        'adm1',
        'adm2',
        TEXTO,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      crear(ACTIVO).service.enviarAviso('adm1', 'adm1', TEXTO),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      crear(null).service.enviarAviso('adm1', 'u9', TEXTO),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('si el registro falla, no queda notificación ni se emite', async () => {
    const { prisma, service, realtime } = crear(ACTIVO);
    prisma.registroAuditoria.create.mockRejectedValue(new Error('db'));

    await expect(service.enviarAviso('adm1', 'u1', TEXTO)).rejects.toThrow(
      'db',
    );
    expect(realtime.emitToUser).not.toHaveBeenCalled();
  });
});
