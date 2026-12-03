import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ChatService } from './chat.service';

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
  };
  const service = new ChatService(
    prisma as unknown as PrismaService,
    {} as NotificationsService,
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
