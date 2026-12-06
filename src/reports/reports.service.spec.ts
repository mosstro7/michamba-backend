import { ConflictException } from '@nestjs/common';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { ReportsService } from './reports.service';

const crear = () => {
  const prisma = {
    reporte: {
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      create: jest.fn().mockResolvedValue({ id: 'rep1', creadoEn: new Date() }),
    },
    chat: { findUnique: jest.fn() },
    usuario: { findMany: jest.fn().mockResolvedValue([{ id: 'adm1' }]) },
    registroAuditoria: { create: jest.fn().mockResolvedValue({ id: 'reg1' }) },
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (tx: unknown) => Promise<unknown>)(prisma)
      : Promise.all(arg as unknown[]),
  );
  const notifications = { notify: jest.fn() };
  const service = new ReportsService(
    prisma as unknown as PrismaService,
    notifications as unknown as NotificationsService,
  );
  return { prisma, notifications, service };
};

describe('ReportsService.toggleRevisado: transición condicional', () => {
  it('escribe con el valor leído en el where', async () => {
    const { prisma, service } = crear();
    prisma.reporte.findUnique
      .mockResolvedValueOnce({ revisado: false, chat: { pedidoId: 'ped1' } })
      .mockResolvedValueOnce({ id: 'rep1', revisado: true });

    const r = await service.toggleRevisado('rep1', 'adm1');

    expect(prisma.reporte.updateMany).toHaveBeenCalledWith({
      where: { id: 'rep1', revisado: false },
      data: { revisado: true },
    });
    expect(r).toEqual({ id: 'rep1', revisado: true });
  });

  it('dos clics simultáneos: el segundo recibe 409 en vez de deshacer el primero', async () => {
    const { prisma, service } = crear();
    prisma.reporte.findUnique.mockResolvedValue({
      revisado: false,
      chat: { pedidoId: 'ped1' },
    });
    prisma.reporte.updateMany.mockResolvedValue({ count: 0 });

    await expect(service.toggleRevisado('rep1', 'adm1')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });
});
