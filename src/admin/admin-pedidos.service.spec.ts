import { ConflictException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { AdminPedidosService } from './admin-pedidos.service';
import { BajaPedidoDto, ListarPedidosAdminDto } from './dto/pedidos-admin.dto';

const FILA = (id: string) => ({
  id,
  titulo: `Pedido ${id}`,
  estado: 'ABIERTO',
  cliente: { id: 'cli1', activo: false },
  _count: { propuestas: 3 },
});

const crear = () => {
  const prisma = {
    pedido: {
      findMany: jest.fn().mockResolvedValue([FILA('p1'), FILA('p2')]),
      findUnique: jest.fn().mockResolvedValue({
        id: 'ped1',
        titulo: 'Mesa',
        clienteId: 'cli1',
        estado: 'ABIERTO',
      }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    propuesta: {
      groupBy: jest
        .fn()
        .mockResolvedValue([{ pedidoId: 'p1', _count: { _all: 2 } }]),
      updateManyAndReturn: jest.fn().mockResolvedValue([
        { id: 'prop1', especialistaId: 'esp1' },
        { id: 'prop2', especialistaId: 'esp1' },
      ]),
    },
    solicitudCambio: { updateManyAndReturn: jest.fn().mockResolvedValue([]) },
    registroAuditoria: { create: jest.fn().mockResolvedValue({ id: 'reg1' }) },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
    fn(prisma),
  );
  const notifications = { notify: jest.fn() };
  const service = new AdminPedidosService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
  );
  return { prisma, notifications, service };
};

describe('AdminPedidosService.listar (Tanda P)', () => {
  it('sin filtros: todos los pedidos, también de clientes desactivados', async () => {
    const { prisma, service } = crear();

    const r = await service.listar({});

    const args = prisma.pedido.findMany.mock.calls[0][0];
    expect(args.where).toEqual({});
    expect(args.orderBy).toEqual([{ createdAt: 'desc' }, { id: 'desc' }]);
    expect(args.take).toBe(21);
    expect(r.nextCursor).toBeNull();
    expect(r.items[0]).toMatchObject({
      id: 'p1',
      cliente: { activo: false },
      propuestas: { total: 3, pendientes: 2 },
    });
    expect(r.items[1].propuestas).toEqual({ total: 3, pendientes: 0 });
    expect(r.items[0]).not.toHaveProperty('_count');
  });

  it('las PENDIENTE salen de un solo groupBy por página (sin N+1)', async () => {
    const { prisma, service } = crear();

    await service.listar({});

    expect(prisma.propuesta.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.propuesta.groupBy.mock.calls[0][0].where).toEqual({
      pedidoId: { in: ['p1', 'p2'] },
      estado: 'PENDIENTE',
    });
  });

  it('filtros: estado, categoría, clienteActivo y q sobre pedido y cliente', async () => {
    const { prisma, service } = crear();

    await service.listar({
      estado: ['ABIERTO', 'CANCELADO'],
      categoriaId: 'c1',
      clienteActivo: true,
      q: 'ana',
    });

    const contiene = { contains: 'ana', mode: 'insensitive' };
    expect(prisma.pedido.findMany.mock.calls[0][0].where).toEqual({
      estado: { in: ['ABIERTO', 'CANCELADO'] },
      categoriaId: 'c1',
      cliente: { activo: true },
      OR: [
        { titulo: contiene },
        { descripcion: contiene },
        { cliente: { nombre: contiene } },
        { cliente: { apellido: contiene } },
        { cliente: { email: contiene } },
      ],
    });
  });

  it('cursor: pide limit + 1 y devuelve nextCursor si hay más', async () => {
    const { prisma, service } = crear();

    const r = await service.listar({ limit: 1, cursor: 'p0' });

    const args = prisma.pedido.findMany.mock.calls[0][0];
    expect(args).toMatchObject({ take: 2, cursor: { id: 'p0' }, skip: 1 });
    expect(r.items).toHaveLength(1);
    expect(r.nextCursor).toBe('p1');
  });

  it('página vacía: no consulta propuestas', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findMany.mockResolvedValue([]);

    const r = await service.listar({});

    expect(r).toEqual({ items: [], nextCursor: null });
    expect(prisma.propuesta.groupBy).not.toHaveBeenCalled();
  });
});

describe('AdminPedidosService.darDeBaja (Tanda P)', () => {
  it('pedido CANCELADO por ADMIN con motivo; PENDIENTE a CANCELADA sin desenlace', async () => {
    const { prisma, service } = crear();

    const r = await service.darDeBaja('adm1', 'ped1', 'Datos de contacto en la descripción');

    expect(prisma.pedido.updateMany.mock.calls[0][0]).toEqual({
      where: { id: 'ped1', estado: 'ABIERTO' },
      data: {
        estado: 'CANCELADO',
        canceladoPor: 'ADMIN',
        motivoCancelacion: 'Datos de contacto en la descripción',
        canceladoEn: expect.any(Date),
      },
    });
    expect(prisma.propuesta.updateManyAndReturn.mock.calls[0][0]).toMatchObject({
      where: { pedidoId: 'ped1', estado: 'PENDIENTE' },
      data: { estado: 'CANCELADA' },
    });
    expect(r).toMatchObject({
      id: 'ped1',
      estado: 'CANCELADO',
      canceladoPor: 'ADMIN',
      motivoCancelacion: 'Datos de contacto en la descripción',
      canceladoEn: expect.any(Date),
      propuestasCanceladas: 2,
    });
  });

  it('registra PEDIDO_DADO_DE_BAJA con clienteId y afectados, sin el motivo', async () => {
    const { prisma, service } = crear();

    await service.darDeBaja('adm1', 'ped1', 'Datos de contacto en la descripción');

    const data = prisma.registroAuditoria.create.mock.calls[0][0].data;
    expect(data).toMatchObject({
      actorId: 'adm1',
      actorRol: 'ADMIN',
      accion: 'PEDIDO_DADO_DE_BAJA',
      entidad: 'PEDIDO',
      entidadId: 'ped1',
      pedidoId: 'ped1',
      metadata: {
        de: 'ABIERTO',
        a: 'CANCELADO',
        clienteId: 'cli1',
        propuestasCanceladas: ['prop1', 'prop2'],
        especialistasAfectados: ['esp1'],
        solicitudRubroCancelada: null,
        conMotivo: true,
      },
    });
    expect(JSON.stringify(data.metadata)).not.toContain('contacto');
  });

  it('el cliente recibe el motivo; los especialistas no', async () => {
    const { notifications, service } = crear();

    await service.darDeBaja('adm1', 'ped1', 'Datos de contacto en la descripción');

    const [alCliente, aEspecialistas] = notifications.notify.mock.calls;
    expect(alCliente).toEqual([
      'cli1',
      {
        tipo: 'PEDIDO_DADO_DE_BAJA',
        contenido:
          'Un administrador dio de baja tu pedido "Mesa". Motivo: "Datos de contacto en la descripción".',
        pedidoId: 'ped1',
      },
      'adm1',
    ]);
    expect(aEspecialistas[0]).toEqual(['esp1']);
    expect(aEspecialistas[1].tipo).toBe('PEDIDO_DADO_DE_BAJA');
    expect(aEspecialistas[1].contenido).not.toContain('contacto');
    expect(aEspecialistas[1].contenido).toContain('por moderación');
  });

  it('pedido que no está ABIERTO: 409 PEDIDO_NO_ABIERTO sin abrir la transacción', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue({ id: 'ped1', estado: 'EN_PROGRESO' });

    const e = await service
      .darDeBaja('adm1', 'ped1', 'Un motivo largo')
      .catch((x: ConflictException) => x);

    expect((e as ConflictException).getResponse()).toMatchObject({
      code: 'PEDIDO_NO_ABIERTO',
    });
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('lo aceptaron en el medio: 409 sin registro ni avisos', async () => {
    const { prisma, notifications, service } = crear();
    prisma.pedido.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.darDeBaja('adm1', 'ped1', 'Un motivo largo'),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.registroAuditoria.create).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });

  it('inexistente: 404', async () => {
    const { prisma, service } = crear();
    prisma.pedido.findUnique.mockResolvedValue(null);

    await expect(
      service.darDeBaja('adm1', 'nada', 'Un motivo largo'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });
});

describe('DTOs de pedidos del admin', () => {
  const campos = async <T extends object>(c: new () => T, v: object) =>
    (await validate(plainToInstance(c, v))).map((e) => e.property);

  it('estado en CSV, clienteActivo como texto y limit numérico', async () => {
    const dto = plainToInstance(ListarPedidosAdminDto, {
      estado: 'ABIERTO, CANCELADO',
      clienteActivo: 'false',
      limit: '5',
    });
    expect(await validate(dto)).toHaveLength(0);
    expect(dto).toMatchObject({
      estado: ['ABIERTO', 'CANCELADO'],
      clienteActivo: false,
      limit: 5,
    });
    expect(
      await campos(ListarPedidosAdminDto, { estado: 'BORRADO' }),
    ).toEqual(['estado']);
  });

  it('baja: motivo recortado, de 10 a 500', async () => {
    expect(await campos(BajaPedidoDto, { motivo: '  corto  ' })).toEqual(['motivo']);
    expect(await campos(BajaPedidoDto, { motivo: 'x'.repeat(501) })).toEqual(['motivo']);
    expect(await campos(BajaPedidoDto, {})).toEqual(['motivo']);
    expect(await campos(BajaPedidoDto, { motivo: 'Contenido inapropiado' })).toEqual([]);
  });
});
