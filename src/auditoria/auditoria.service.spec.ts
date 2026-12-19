import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Rol } from '@prisma/client';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import { RolesGuard } from '../common/guards/roles.guard';
import { PrismaService } from '../prisma/prisma.service';
import { AuditoriaController } from './auditoria.controller';
import { AuditoriaService } from './auditoria.service';

const fila = (n: number, extra: Record<string, unknown> = {}) => ({
  id: `r${n}`,
  actorId: 'u1',
  actorRol: Rol.CLIENTE,
  accion: 'PEDIDO_CREADO',
  entidad: 'PEDIDO',
  entidadId: 'ped1',
  pedidoId: 'ped1',
  metadata: null,
  createdAt: new Date('2026-12-05T21:00:00Z'),
  ...extra,
});

const crear = (filas: unknown[]) => {
  const prisma = {
    registroAuditoria: { findMany: jest.fn().mockResolvedValue(filas) },
    usuario: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'u1',
          nombre: 'Ana',
          apellido: 'Paz',
          rol: Rol.CLIENTE,
          activo: true,
        },
        {
          id: 'esp1',
          nombre: 'Beto',
          apellido: 'Gil',
          rol: Rol.ESPECIALISTA,
          activo: false,
        },
      ]),
    },
    pedido: {
      findMany: jest.fn().mockResolvedValue([{ id: 'ped1', titulo: 'Mesa' }]),
    },
  };
  const service = new AuditoriaService(prisma as unknown as PrismaService);
  return { prisma, service };
};

describe('AuditoriaService: lecturas del admin', () => {
  it('orden createdAt desc + id desc, take limit+1 y nextCursor = último id', async () => {
    const { prisma, service } = crear([fila(3), fila(2), fila(1)]);

    const r = await service.listar({ limit: 2 });

    const args = prisma.registroAuditoria.findMany.mock.calls[0][0];
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    expect(args.take).toBe(3);
    expect(r.items.map((i) => i.id)).toEqual(['r3', 'r2']);
    expect(r.nextCursor).toBe('r2');
  });

  it('con cursor: arranca después del cursor (skip 1); última página: nextCursor null', async () => {
    const { prisma, service } = crear([fila(1)]);

    const r = await service.listar({ cursor: 'r2', limit: 2 });

    expect(prisma.registroAuditoria.findMany.mock.calls[0][0]).toMatchObject({
      cursor: { id: 'r2' },
      skip: 1,
    });
    expect(r.nextCursor).toBeNull();
  });

  it('resuelve actor, pedido e ids de la metadata en UN lote cada uno', async () => {
    const { prisma, service } = crear([
      fila(2, {
        accion: 'PROPUESTA_ACEPTADA',
        entidad: 'PROPUESTA',
        metadata: { especialistaId: 'esp1', precio: 1000 },
      }),
      fila(1),
    ]);

    const r = await service.listar({});

    expect(prisma.usuario.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.pedido.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.usuario.findMany.mock.calls[0][0].where.id.in.sort()).toEqual(
      ['esp1', 'u1'],
    );
    expect(r.items[0]).toMatchObject({
      actor: { id: 'u1', nombre: 'Ana', rol: Rol.CLIENTE, eliminado: false },
      pedido: { id: 'ped1', titulo: 'Mesa', eliminado: false },
      usuarios: {
        especialistaId: {
          id: 'esp1',
          nombre: 'Beto',
          activo: false,
          eliminado: false,
        },
      },
      metadata: { especialistaId: 'esp1', precio: 1000 },
    });
  });

  it('especialistasRechazados (array de ids): se resuelve en el mismo lote, como array de usuarios', async () => {
    const { prisma, service } = crear([
      fila(1, {
        accion: 'PROPUESTA_ACEPTADA',
        entidad: 'PROPUESTA',
        metadata: {
          especialistaId: 'u1',
          rechazadasAutomaticas: ['prop2', 'prop3'],
          especialistasRechazados: ['esp1', 'borrado'],
        },
      }),
    ]);

    const r = await service.listar({});

    expect(prisma.usuario.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.usuario.findMany.mock.calls[0][0].where.id.in.sort()).toEqual(
      ['borrado', 'esp1', 'u1'],
    );
    expect(r.items[0].usuarios).toEqual({
      especialistaId: expect.objectContaining({ id: 'u1', eliminado: false }),
      especialistasRechazados: [
        expect.objectContaining({ id: 'esp1', nombre: 'Beto', activo: false }),
        expect.objectContaining({ id: 'borrado', nombre: null, eliminado: true }),
      ],
    });
  });

  it('actor que ya no existe: eliminado true, sin nombre, con el rol del snapshot', async () => {
    const { service } = crear([
      fila(1, {
        actorId: 'borrado',
        actorRol: Rol.ESPECIALISTA,
        pedidoId: 'pedBorrado',
      }),
    ]);

    const r = await service.listar({});

    expect(r.items[0].actor).toEqual({
      id: 'borrado',
      nombre: null,
      apellido: null,
      rol: Rol.ESPECIALISTA,
      activo: null,
      eliminado: true,
    });
    expect(r.items[0].pedido).toEqual({
      id: 'pedBorrado',
      titulo: null,
      eliminado: true,
    });
  });

  it('acción sobre una cuenta: usuarioAfectado resuelto', async () => {
    const { service } = crear([
      fila(1, {
        actorId: 'adm1',
        actorRol: Rol.ADMIN,
        accion: 'USUARIO_DESACTIVADO',
        entidad: 'USUARIO',
        entidadId: 'esp1',
        pedidoId: null,
      }),
    ]);

    const r = await service.listar({});

    expect(r.items[0].usuarioAfectado).toMatchObject({
      id: 'esp1',
      activo: false,
    });
    expect(r.items[0].pedido).toBeNull();
  });

  it('página vacía: ninguna consulta extra', async () => {
    const { prisma, service } = crear([]);

    const r = await service.listar({});

    expect(r).toEqual({ items: [], nextCursor: null });
    expect(prisma.usuario.findMany).not.toHaveBeenCalled();
    expect(prisma.pedido.findMany).not.toHaveBeenCalled();
  });

  it('filtros: accion (lista), entidad, actorId, desde y hasta', async () => {
    const { prisma, service } = crear([]);

    await service.listar({
      accion: ['LOGIN', 'LOGIN_FALLIDO'],
      entidad: 'USUARIO',
      actorId: 'u1',
      desde: '2026-12-01T00:00:00Z',
      hasta: '2026-12-31T23:59:59Z',
    });

    const where = prisma.registroAuditoria.findMany.mock.calls[0][0].where;
    expect(where.AND[1]).toEqual({
      accion: { in: ['LOGIN', 'LOGIN_FALLIDO'] },
      entidad: 'USUARIO',
      actorId: 'u1',
      createdAt: {
        gte: new Date('2026-12-01T00:00:00Z'),
        lte: new Date('2026-12-31T23:59:59Z'),
      },
    });
  });

  it('historial de usuario: actor, entidad USUARIO o mencionado en la metadata', async () => {
    const { prisma, service } = crear([]);

    await service.deUsuario('esp1', {});

    const alcance =
      prisma.registroAuditoria.findMany.mock.calls[0][0].where.AND[0];
    expect(alcance.OR).toEqual([
      { actorId: 'esp1' },
      { entidad: 'USUARIO', entidadId: 'esp1' },
      { metadata: { path: ['clienteId'], equals: 'esp1' } },
      { metadata: { path: ['especialistaId'], equals: 'esp1' } },
      { metadata: { path: ['solicitanteId'], equals: 'esp1' } },
      { metadata: { path: ['reportadoId'], equals: 'esp1' } },
      // Lista de ids: rechazado automáticamente al aceptar otra propuesta.
      {
        metadata: {
          path: ['especialistasRechazados'],
          array_contains: ['esp1'],
        },
      },
      // Tanda P: su propuesta PENDIENTE se cerró al cancelar el pedido.
      {
        metadata: {
          path: ['especialistasAfectados'],
          array_contains: ['esp1'],
        },
      },
      // Tanda N: su propuesta volvió a PENDIENTE al reabrirse el pedido.
      {
        metadata: {
          path: ['especialistasRevividos'],
          array_contains: ['esp1'],
        },
      },
    ]);
  });

  it('historial de pedido: por pedidoId', async () => {
    const { prisma, service } = crear([]);

    await service.dePedido('ped1', {});

    expect(
      prisma.registroAuditoria.findMany.mock.calls[0][0].where.AND[0],
    ).toEqual({
      pedidoId: 'ped1',
    });
  });
});

describe('AuditoriaController: solo ADMIN', () => {
  it('el controller completo exige el rol ADMIN', () => {
    const roles = new Reflector().get<Rol[]>(ROLES_KEY, AuditoriaController);
    expect(roles).toEqual([Rol.ADMIN]);
  });

  it.each([Rol.CLIENTE, Rol.ESPECIALISTA])(
    'RolesGuard: un %s recibe 403 en los tres endpoints',
    (rol) => {
      const guard = new RolesGuard(new Reflector());
      const proto = AuditoriaController.prototype;
      for (const handler of [proto.listar, proto.deUsuario, proto.dePedido]) {
        const ctx = {
          getHandler: () => handler,
          getClass: () => AuditoriaController,
          switchToHttp: () => ({
            getRequest: () => ({ user: { id: 'x', rol } }),
          }),
        } as unknown as ExecutionContext;
        expect(() => guard.canActivate(ctx)).toThrow(ForbiddenException);
      }
    },
  );
});
