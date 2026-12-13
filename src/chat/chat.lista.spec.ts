import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { ChatService } from './chat.service';

// Tanda S2 (S2-02): GET /chats con la propuesta de cada chat y pedido.canceladoPor.

const chat = (id: string, pedidoId: string, especialistaId: string) => ({
  id,
  especialistaId,
  createdAt: new Date(),
  pedido: { id: pedidoId, titulo: 'T', estado: 'CANCELADO', canceladoPor: 'CLIENTE', cliente: { id: 'cli1' } },
  especialista: { id: especialistaId, perfil: null },
  mensajes: [],
});

const crear = (chats: unknown[], propuestas: unknown[]) => {
  const prisma = {
    chat: { findMany: jest.fn().mockResolvedValue(chats) },
    mensaje: { groupBy: jest.fn().mockResolvedValue([]), updateMany: jest.fn() },
    propuesta: { findMany: jest.fn().mockResolvedValue(propuestas) },
    $transaction: jest.fn(),
  };
  const service = new ChatService(
    prisma as unknown as PrismaService,
    {} as NotificationsService,
    new RealtimeService(),
  );
  return { prisma, service };
};

describe('ChatService.getUserChats: propuesta y canceladoPor (S2-02)', () => {
  it('a cada chat le toca la propuesta más nueva de su par pedido-especialista', async () => {
    const { prisma, service } = crear(
      [chat('ch1', 'p1', 'e1'), chat('ch2', 'p2', 'e2'), chat('ch3', 'p1', 'e2')],
      // Ya vienen ordenadas por createdAt desc (lo pide la consulta).
      [
        { id: 'prop-nueva', estado: 'PENDIENTE', desenlace: null, pedidoId: 'p1', especialistaId: 'e1' },
        { id: 'prop-vieja', estado: 'RETIRADA', desenlace: 'ESPECIALISTA_SE_RETIRO', pedidoId: 'p1', especialistaId: 'e1' },
        { id: 'prop-2', estado: 'CANCELADA', desenlace: 'CANCELADO_POR_CLIENTE', pedidoId: 'p2', especialistaId: 'e2' },
        // Par cruzado (p2, e1) que trae el "in": no es de ningún chat.
        { id: 'cruzada', estado: 'ACEPTADA', desenlace: null, pedidoId: 'p2', especialistaId: 'e1' },
      ],
    );

    const r = await service.getUserChats('cli1');

    expect(r.map((c) => c.propuesta)).toEqual([
      { id: 'prop-nueva', estado: 'PENDIENTE', desenlace: null },
      { id: 'prop-2', estado: 'CANCELADA', desenlace: 'CANCELADO_POR_CLIENTE' },
      null, // ch3 (p1, e2) no tiene propuesta
    ]);
    expect(r[0].pedido.canceladoPor).toBe('CLIENTE');
    expect(prisma.propuesta.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.propuesta.findMany.mock.calls[0][0]).toMatchObject({
      where: { pedidoId: { in: ['p1', 'p2'] }, especialistaId: { in: ['e1', 'e2'] } },
      orderBy: { createdAt: 'desc' },
    });
    expect(prisma.chat.findMany.mock.calls[0][0].select.pedido.select.canceladoPor).toBe(true);
  });

  it('no marca nada como leído', async () => {
    const { prisma, service } = crear([chat('ch1', 'p1', 'e1')], []);
    await service.getUserChats('cli1');
    expect(prisma.mensaje.updateMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('sin chats: no consulta propuestas', async () => {
    const { prisma, service } = crear([], []);
    await expect(service.getUserChats('cli1')).resolves.toEqual([]);
    expect(prisma.propuesta.findMany).not.toHaveBeenCalled();
  });
});
