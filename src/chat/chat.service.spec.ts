import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { ChatService, chatCerrado } from './chat.service';

const CHAT = {
  id: 'chat1',
  pedidoId: 'ped1',
  clienteId: 'cli1',
  especialistaId: 'esp1',
};

const crear = (terminadas: unknown[]) => {
  const prisma = {
    chat: {
      findUnique: jest
        .fn()
        .mockResolvedValueOnce(CHAT)
        .mockResolvedValueOnce({
          id: 'chat1',
          especialista: { id: 'esp1', perfil: null },
        }),
    },
    propuesta: {
      findFirst: jest.fn().mockResolvedValue({ id: 'prop2' }),
      findMany: jest.fn().mockResolvedValue(terminadas),
    },
    // Tanda M: getChat marca leído; acá no hay nada que marcar.
    $transaction: jest.fn().mockResolvedValue([{ count: 0 }, { count: 0 }]),
    mensaje: { updateMany: jest.fn() },
    notificacion: { updateMany: jest.fn() },
  };
  const service = new ChatService(
    prisma as unknown as PrismaService,
    {} as NotificationsService,
    new RealtimeService(),
  );
  return { prisma, service };
};

describe('ChatService.getChat: bloque resena', () => {
  it('sin trabajos terminados: null', async () => {
    const { service } = crear([]);

    const r = await service.getChat('chat1', 'cli1');

    expect(r.resena).toBeNull();
  });

  it('el cliente: elige la última sin calificar y mira solo su dirección', async () => {
    const { prisma, service } = crear([
      { id: 'prop2', desenlace: 'FINALIZADO', calificaciones: [{ id: 'c' }] },
      { id: 'prop1', desenlace: 'ESPECIALISTA_SE_RETIRO', calificaciones: [] },
    ]);

    const r = await service.getChat('chat1', 'cli1');

    expect(r.resena).toEqual({
      disponible: true,
      propuestaId: 'prop1',
      desenlace: 'ESPECIALISTA_SE_RETIRO',
      yaCalifique: false,
    });
    const args = prisma.propuesta.findMany.mock.calls[0][0];
    expect(args.where).toEqual({
      pedidoId: 'ped1',
      especialistaId: 'esp1',
      desenlace: { not: null },
    });
    expect(args.select.calificaciones.where).toEqual({
      direccion: 'CLIENTE_A_ESPECIALISTA',
    });
  });

  it('el especialista con todo calificado: disponible false y yaCalifique true', async () => {
    const { prisma, service } = crear([
      { id: 'prop1', desenlace: 'FINALIZADO', calificaciones: [{ id: 'c' }] },
    ]);

    const r = await service.getChat('chat1', 'esp1');

    expect(r.resena).toEqual({
      disponible: false,
      propuestaId: 'prop1',
      desenlace: 'FINALIZADO',
      yaCalifique: true,
    });
    expect(
      prisma.propuesta.findMany.mock.calls[0][0].select.calificaciones.where,
    ).toEqual({ direccion: 'ESPECIALISTA_A_CLIENTE' });
  });

  it('la propuesta del chat es la más reciente', async () => {
    const { prisma, service } = crear([]);

    await service.getChat('chat1', 'cli1');

    expect(prisma.propuesta.findFirst.mock.calls[0][0].orderBy).toEqual({
      createdAt: 'desc',
    });
  });
});

describe('chatCerrado (Tanda P)', () => {
  const casos: [string, Parameters<typeof chatCerrado>, boolean][] = [
    ['sin propuesta: abierto', [null, 'ABIERTO'], false],
    ['PENDIENTE en pedido ABIERTO: abierto', [{ estado: 'PENDIENTE', desenlace: null }, 'ABIERTO'], false],
    ['RECHAZADA: cerrado', [{ estado: 'RECHAZADA', desenlace: null }, 'EN_PROGRESO'], true],
    ['CANCELADA sin desenlace (pedido cancelado ABIERTO): cerrado', [{ estado: 'CANCELADA', desenlace: null }, 'CANCELADO'], true],
    ['RETIRADA en un pedido CANCELADO: cerrado', [{ estado: 'RETIRADA', desenlace: null }, 'CANCELADO'], true],
    ['RETIRADA en un pedido FINALIZADO: cerrado', [{ estado: 'RETIRADA', desenlace: null }, 'FINALIZADO'], true],
    ['RETIRADA en un pedido ABIERTO (reactivable): abierto', [{ estado: 'RETIRADA', desenlace: null }, 'ABIERTO'], false],
    ['CANCELADA con desenlace (trabajo aceptado y cancelado): abierto para la reseña', [{ estado: 'CANCELADA', desenlace: 'CANCELADO_POR_CLIENTE' }, 'CANCELADO'], false],
    ['ACEPTADA con desenlace FINALIZADO: abierto', [{ estado: 'ACEPTADA', desenlace: 'FINALIZADO' }, 'FINALIZADO'], false],
    ['abandonada (RETIRADA con desenlace) en pedido ABIERTO: abierto', [{ estado: 'RETIRADA', desenlace: 'ESPECIALISTA_SE_RETIRO' }, 'ABIERTO'], false],
  ];

  it.each(casos)('%s', (_n, args, esperado) => {
    expect(chatCerrado(...args)).toBe(esperado);
  });

  it('isChatClosed lee el estado del pedido y el desenlace', async () => {
    const prisma = {
      chat: {
        findUnique: jest.fn().mockResolvedValue({
          pedidoId: 'ped1',
          especialistaId: 'esp1',
          pedido: { estado: 'CANCELADO' },
        }),
      },
      propuesta: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ estado: 'CANCELADA', desenlace: null }),
      },
    };
    const service = new ChatService(
      prisma as unknown as PrismaService,
      {} as NotificationsService,
      new RealtimeService(),
    );

    await expect(service.isChatClosed('chat1')).resolves.toBe(true);
    expect(prisma.propuesta.findFirst.mock.calls[0][0].select).toEqual({
      estado: true,
      desenlace: true,
    });
  });
});
