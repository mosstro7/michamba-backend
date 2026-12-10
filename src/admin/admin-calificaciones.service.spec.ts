import { ConflictException, NotFoundException } from '@nestjs/common';
import { DireccionCalificacion, Rol } from '@prisma/client';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { AdminCalificacionesService } from './admin-calificaciones.service';

const FILA = {
  id: 'cal1',
  pedidoId: 'ped1',
  propuestaId: 'prop1',
  direccion: DireccionCalificacion.CLIENTE_A_ESPECIALISTA,
  clienteId: 'cli1',
  especialistaId: 'esp1',
};

const crear = () => {
  const prisma = {
    calificacion: {
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue({ id: 'cal1' }),
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        id: 'cal1',
        ocultaEn: new Date('2026-12-10T12:00:00Z'),
        pedido: { id: 'ped1', titulo: 'Mesa' },
      }),
      updateManyAndReturn: jest.fn().mockResolvedValue([FILA]),
    },
    registroAuditoria: { create: jest.fn().mockResolvedValue({ id: 'reg1' }) },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((cb: (tx: unknown) => unknown) =>
    cb(prisma),
  );
  const notifications = { notify: jest.fn() };
  const service = new AdminCalificacionesService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
  );
  return { prisma, notifications, service };
};

const registros = (prisma: ReturnType<typeof crear>['prisma']) =>
  prisma.registroAuditoria.create.mock.calls.map(
    ([args]: [{ data: Record<string, unknown> }]) => args.data,
  );

describe('AdminCalificacionesService (Tanda Q)', () => {
  it('listar: filtros, cursor y oculta=true → ocultaEn not null', async () => {
    const { prisma, service } = crear();
    prisma.calificacion.findMany.mockResolvedValue([
      { id: 'a', ocultaEn: null },
      { id: 'b', ocultaEn: new Date() },
      { id: 'c', ocultaEn: null },
    ]);

    const r = await service.listar({
      limit: 2,
      oculta: true,
      direccion: DireccionCalificacion.ESPECIALISTA_A_CLIENTE,
      cursor: 'x',
    });

    const args = prisma.calificacion.findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      direccion: DireccionCalificacion.ESPECIALISTA_A_CLIENTE,
      ocultaEn: { not: null },
    });
    expect(args).toMatchObject({ take: 3, cursor: { id: 'x' }, skip: 1 });
    expect(r.items.map((i) => [i.id, i.oculta])).toEqual([
      ['a', false],
      ['b', true],
    ]);
    expect(r.nextCursor).toBe('b');
  });

  it('listar: oculta=false → ocultaEn null', async () => {
    const { prisma, service } = crear();
    await service.listar({ oculta: false });
    expect(prisma.calificacion.findMany.mock.calls[0][0].where).toEqual({
      ocultaEn: null,
    });
  });

  it('ocultar: escritura condicional, RESENA_OCULTADA sin motivo y aviso solo al autor (cliente)', async () => {
    const { prisma, notifications, service } = crear();

    const r = await service.ocultar('adm1', 'cal1', 'insultos');

    expect(
      prisma.calificacion.updateManyAndReturn.mock.calls[0][0],
    ).toMatchObject({
      where: { id: 'cal1', ocultaEn: null },
      data: { ocultaPorId: 'adm1', motivoOcultamiento: 'insultos' },
    });
    expect(registros(prisma)).toEqual([
      expect.objectContaining({
        actorId: 'adm1',
        actorRol: Rol.ADMIN,
        accion: 'RESENA_OCULTADA',
        entidad: 'CALIFICACION',
        entidadId: 'cal1',
        pedidoId: 'ped1',
        metadata: {
          propuestaId: 'prop1',
          direccion: DireccionCalificacion.CLIENTE_A_ESPECIALISTA,
          clienteId: 'cli1',
          especialistaId: 'esp1',
        },
      }),
    ]);
    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(notifications.notify).toHaveBeenCalledWith(
      'cli1',
      {
        tipo: 'RESENA_OCULTADA',
        contenido:
          'El administrador ocultó tu reseña del trabajo "Mesa": insultos',
        pedidoId: 'ped1',
      },
      'adm1',
    );
    expect(r.oculta).toBe(true);
  });

  it('ocultar una ESPECIALISTA_A_CLIENTE: avisa al especialista, nunca al cliente', async () => {
    const { prisma, notifications, service } = crear();
    prisma.calificacion.updateManyAndReturn.mockResolvedValue([
      { ...FILA, direccion: DireccionCalificacion.ESPECIALISTA_A_CLIENTE },
    ]);

    await service.ocultar('adm1', 'cal1', 'datos personales');

    expect(notifications.notify).toHaveBeenCalledTimes(1);
    expect(notifications.notify.mock.calls[0][0]).toBe('esp1');
  });

  it('ocultar ya oculta: 409 RESENA_YA_OCULTA; inexistente: 404; sin registro ni aviso', async () => {
    const { prisma, notifications, service } = crear();
    prisma.calificacion.updateManyAndReturn.mockResolvedValue([]);

    const e = await service.ocultar('adm1', 'cal1', 'x').catch((x) => x);
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'RESENA_YA_OCULTA' });

    prisma.calificacion.findUnique.mockResolvedValue(null);
    await expect(service.ocultar('adm1', 'nada', 'x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.registroAuditoria.create).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('mostrar: limpia los tres campos, RESENA_MOSTRADA y sin notificación', async () => {
    const { prisma, notifications, service } = crear();

    await service.mostrar('adm1', 'cal1');

    expect(
      prisma.calificacion.updateManyAndReturn.mock.calls[0][0],
    ).toMatchObject({
      where: { id: 'cal1', ocultaEn: { not: null } },
      data: { ocultaEn: null, ocultaPorId: null, motivoOcultamiento: null },
    });
    expect(registros(prisma)[0]).toMatchObject({ accion: 'RESENA_MOSTRADA' });
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('mostrar una visible: 409 RESENA_NO_OCULTA', async () => {
    const { prisma, service } = crear();
    prisma.calificacion.updateManyAndReturn.mockResolvedValue([]);
    const e = await service.mostrar('adm1', 'cal1').catch((x) => x);
    expect(e.getResponse()).toMatchObject({ code: 'RESENA_NO_OCULTA' });
  });
});
