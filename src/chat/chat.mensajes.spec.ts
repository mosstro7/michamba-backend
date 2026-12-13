import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { Server } from 'socket.io';
import { CHAT_ACTUALIZADO_EVENT, ChatService } from './chat.service';

// Tanda M: aviso de mensaje nuevo y no leídos en tiempo real.

const CHAT = {
  id: 'chat1',
  pedidoId: 'ped1',
  clienteId: 'cli1',
  especialistaId: 'esp1',
  pedido: { titulo: 'Arreglo de canilla' },
};

const FECHA = new Date('2026-12-13T15:00:00Z');

const crear = (opts: {
  enSala?: boolean;
  noLeidos?: Record<string, number>;
  pendiente?: boolean;
}) => {
  const prisma = {
    chat: {
      findUnique: jest.fn().mockResolvedValue(CHAT),
    },
    mensaje: {
      create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: 'm1',
          chatId: data.chatId,
          contenido: data.contenido,
          leido: data.leido,
          createdAt: FECHA,
          remitenteId: data.remitenteId,
          remitente: { id: data.remitenteId, nombre: 'Ana', apellido: 'Gómez', fotoUrl: null, activo: true },
        }),
      ),
      groupBy: jest.fn(({ where }: { where: { remitenteId: { not: string } } }) => {
        const n = opts.noLeidos?.[where.remitenteId.not] ?? 0;
        return Promise.resolve(n ? [{ chatId: 'chat1', _count: { _all: n } }] : []);
      }),
    },
    notificacion: {
      findFirst: jest.fn().mockResolvedValue(opts.pendiente ? { id: 'n0' } : null),
    },
  };
  const notifications = { notify: jest.fn().mockResolvedValue(undefined) };
  const realtime = new RealtimeService();
  jest.spyOn(realtime, 'usuarioEnSala').mockResolvedValue(opts.enSala ?? false);
  const emit = jest.spyOn(realtime, 'emitToUser').mockImplementation(() => {});
  const service = new ChatService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
    realtime,
  );
  return { prisma, notifications, realtime, emit, service };
};

describe('ChatService.saveMessage (Tanda M)', () => {
  it('destinatario fuera de la sala: guarda no leído, emite chat:actualizado a los dos y notifica', async () => {
    const { service, prisma, emit, notifications, realtime } = crear({
      enSala: false,
      noLeidos: { esp1: 3, cli1: 0 },
    });

    const m = await service.saveMessage('chat1', 'cli1', 'Hola, ¿cuándo podés venir?');

    expect(realtime.usuarioEnSala).toHaveBeenCalledWith('esp1', 'chat1');
    expect(prisma.mensaje.create.mock.calls[0][0].data.leido).toBe(false);
    expect(m.leido).toBe(false);

    const ultimoMensaje = {
      contenido: 'Hola, ¿cuándo podés venir?',
      createdAt: FECHA,
      remitenteId: 'cli1',
    };
    expect(emit).toHaveBeenCalledWith('esp1', CHAT_ACTUALIZADO_EVENT, {
      chatId: 'chat1',
      pedidoId: 'ped1',
      ultimoMensaje,
      mensajesNoLeidos: 3,
      notificacionesLeidas: 0,
    });
    expect(emit).toHaveBeenCalledWith('cli1', CHAT_ACTUALIZADO_EVENT, {
      chatId: 'chat1',
      pedidoId: 'ped1',
      ultimoMensaje,
      mensajesNoLeidos: 0,
      notificacionesLeidas: 0,
    });

    expect(notifications.notify).toHaveBeenCalledWith(
      'esp1',
      {
        tipo: 'MENSAJE_NUEVO',
        contenido: 'Nuevo mensaje de Ana Gómez en «Arreglo de canilla».',
        pedidoId: 'ped1',
        chatId: 'chat1',
      },
      'cli1',
    );
  });

  it('el conteo es el del destinatario: no cuenta los mensajes que mandó él', async () => {
    const { service, prisma } = crear({ noLeidos: { cli1: 2 } });

    await service.saveMessage('chat1', 'esp1', 'Mañana a las 10');

    const wheres = prisma.mensaje.groupBy.mock.calls.map((c) => c[0].where);
    expect(wheres).toContainEqual({
      chatId: { in: ['chat1'] },
      leido: false,
      remitenteId: { not: 'cli1' },
    });
  });

  it('ya hay una MENSAJE_NUEVO no leída de ese chat: no crea otra', async () => {
    const { service, prisma, notifications, emit } = crear({ pendiente: true });

    await service.saveMessage('chat1', 'cli1', 'Otro mensaje');

    expect(prisma.notificacion.findFirst).toHaveBeenCalledWith({
      where: { usuarioId: 'esp1', chatId: 'chat1', tipo: 'MENSAJE_NUEVO', leido: false },
      select: { id: true },
    });
    expect(notifications.notify).not.toHaveBeenCalled();
    // La tarjeta se actualiza igual.
    expect(emit).toHaveBeenCalledWith('esp1', CHAT_ACTUALIZADO_EVENT, expect.anything());
  });

  it('destinatario dentro de la sala: guarda leído y no notifica', async () => {
    const { service, prisma, notifications, emit } = crear({ enSala: true });

    const m = await service.saveMessage('chat1', 'cli1', 'Te veo en el chat');

    expect(prisma.mensaje.create.mock.calls[0][0].data.leido).toBe(true);
    expect(m.leido).toBe(true);
    expect(prisma.notificacion.findFirst).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledTimes(2);
  });

  it('si los avisos fallan, el mensaje se guarda y se devuelve igual', async () => {
    const { service, prisma } = crear({});
    prisma.mensaje.groupBy.mockRejectedValueOnce(new Error('base caída'));
    jest.spyOn(service['logger'], 'error').mockImplementation(() => {});

    await expect(service.saveMessage('chat1', 'cli1', 'Hola')).resolves.toMatchObject({
      id: 'm1',
    });
  });
});

describe('ChatService.marcarLeido (Tanda M)', () => {
  const crearLectura = (mensajes: number, notificaciones: number) => {
    const prisma = {
      $transaction: jest
        .fn()
        .mockResolvedValue([{ count: mensajes }, { count: notificaciones }]),
      mensaje: { updateMany: jest.fn().mockReturnValue('q-mensajes') },
      notificacion: { updateMany: jest.fn().mockReturnValue('q-notificaciones') },
      chat: {
        findUnique: jest.fn().mockResolvedValue({
          pedidoId: 'ped1',
          mensajes: [{ contenido: 'Hola', createdAt: FECHA, remitenteId: 'cli1' }],
        }),
      },
    };
    const realtime = new RealtimeService();
    const emit = jest.spyOn(realtime, 'emitToUser').mockImplementation(() => {});
    const service = new ChatService(
      prisma as unknown as PrismaService,
      {} as NotificationsService,
      realtime,
    );
    return { prisma, emit, service };
  };

  it('marca los mensajes del otro y la MENSAJE_NUEVO del chat, y emite 0 al lector', async () => {
    const { prisma, emit, service } = crearLectura(4, 1);

    await service.marcarLeido('chat1', 'esp1');

    expect(prisma.mensaje.updateMany).toHaveBeenCalledWith({
      where: { chatId: 'chat1', leido: false, remitenteId: { not: 'esp1' } },
      data: { leido: true },
    });
    expect(prisma.notificacion.updateMany).toHaveBeenCalledWith({
      where: { usuarioId: 'esp1', chatId: 'chat1', tipo: 'MENSAJE_NUEVO', leido: false },
      data: { leido: true },
    });
    expect(prisma.$transaction).toHaveBeenCalledWith(['q-mensajes', 'q-notificaciones']);
    expect(emit).toHaveBeenCalledTimes(1);
    expect(emit).toHaveBeenCalledWith('esp1', CHAT_ACTUALIZADO_EVENT, {
      chatId: 'chat1',
      pedidoId: 'ped1',
      ultimoMensaje: { contenido: 'Hola', createdAt: FECHA, remitenteId: 'cli1' },
      mensajesNoLeidos: 0,
      notificacionesLeidas: 1,
    });
  });

  it('si no había nada sin leer, no emite', async () => {
    const { emit, prisma, service } = crearLectura(0, 0);

    await service.marcarLeido('chat1', 'esp1');

    expect(emit).not.toHaveBeenCalled();
    expect(prisma.chat.findUnique).not.toHaveBeenCalled();
  });

  it('marcarLeidoSinFallar no propaga errores', async () => {
    const { prisma, service } = crearLectura(0, 0);
    prisma.$transaction.mockRejectedValueOnce(new Error('base caída'));
    jest.spyOn(service['logger'], 'error').mockImplementation(() => {});

    await expect(service.marcarLeidoSinFallar('chat1', 'esp1')).resolves.toBeUndefined();
  });
});

describe('RealtimeService.usuarioEnSala (Tanda M)', () => {
  const conSockets = (ids: string[]) => {
    const realtime = new RealtimeService();
    const fetchSockets = jest
      .fn()
      .mockResolvedValue(ids.map((userId) => ({ data: { userId } })));
    const server = { in: jest.fn().mockReturnValue({ fetchSockets }) };
    realtime.setServer(server as unknown as Server);
    return { realtime, server };
  };

  it('true si algún socket del usuario está en la sala', async () => {
    const { realtime, server } = conSockets(['cli1', 'esp1']);
    await expect(realtime.usuarioEnSala('esp1', 'chat1')).resolves.toBe(true);
    expect(server.in).toHaveBeenCalledWith('chat1');
  });

  it('false si en la sala solo está el otro participante', async () => {
    const { realtime } = conSockets(['cli1']);
    await expect(realtime.usuarioEnSala('esp1', 'chat1')).resolves.toBe(false);
  });

  it('sin server todavía: false', async () => {
    await expect(new RealtimeService().usuarioEnSala('esp1', 'chat1')).resolves.toBe(false);
  });
});
