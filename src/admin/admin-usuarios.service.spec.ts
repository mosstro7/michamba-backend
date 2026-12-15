import { Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RealtimeService } from '../realtime/realtime.service';
import { AdminService } from './admin.service';

// Tanda S2: oficios y ultimaActividad en GET /admin/usuarios.

const REGISTRO_ESP = new Date('2026-06-01T12:00:00Z');
const REGISTRO_CLI = new Date('2026-07-01T12:00:00Z');
const LOGIN_ESP = new Date('2026-12-13T16:55:10Z');

const crear = () => {
  const prisma = {
    usuario: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'esp1',
          nombre: 'Martín',
          apellido: 'Gómez',
          email: 'm@x.test',
          rol: Rol.ESPECIALISTA,
          activo: true,
          createdAt: REGISTRO_ESP,
          perfil: {
            plan: 'PREMIUM',
            categorias: [
              { categoria: { id: 'c1', nombre: 'Carpintería' } },
              { categoria: { id: 'c2', nombre: 'Plomería' } },
            ],
          },
        },
        {
          id: 'esp2',
          nombre: 'Sin',
          apellido: 'Perfil',
          email: 's@x.test',
          rol: Rol.ESPECIALISTA,
          activo: true,
          createdAt: REGISTRO_ESP,
          perfil: null,
        },
        {
          id: 'cli1',
          nombre: 'Ana',
          apellido: 'Pérez',
          email: 'a@x.test',
          rol: Rol.CLIENTE,
          activo: false,
          createdAt: REGISTRO_CLI,
          perfil: null,
        },
      ]),
    },
    registroAuditoria: {
      groupBy: jest
        .fn()
        .mockResolvedValue([{ actorId: 'esp1', _max: { createdAt: LOGIN_ESP } }]),
    },
  };
  const service = new AdminService(
    prisma as unknown as PrismaService,
    {} as RealtimeService,
  );
  return { prisma, service };
};

describe('AdminService.findAllUsuarios (Tanda S2)', () => {
  it('oficios del especialista, [] para el resto, y plan como antes', async () => {
    const { service } = crear();
    const [esp1, esp2, cli1] = await service.findAllUsuarios();

    expect(esp1.oficios).toEqual([
      { id: 'c1', nombre: 'Carpintería' },
      { id: 'c2', nombre: 'Plomería' },
    ]);
    expect(esp1.plan).toBe('PREMIUM');
    expect(esp2).toMatchObject({ oficios: [], plan: 'GRATUITO' });
    expect(cli1).toMatchObject({ oficios: [], plan: null });
    expect(esp1).not.toHaveProperty('perfil');
  });

  it('ultimaActividad: el último registro de auditoría, o la fecha de registro', async () => {
    const { service } = crear();
    const [esp1, esp2, cli1] = await service.findAllUsuarios();

    expect(esp1.ultimaActividad).toEqual(LOGIN_ESP);
    expect(esp2.ultimaActividad).toEqual(REGISTRO_ESP);
    expect(cli1.ultimaActividad).toEqual(REGISTRO_CLI);
  });

  it('Tanda K: plan efectivo, premiumCancelado y premiumHasta (solo si está cancelado y vigente)', async () => {
    const { prisma, service } = crear();
    const DIA = 24 * 60 * 60 * 1000;
    const fin = new Date(Date.now() + 10 * DIA);
    const usuarios = await prisma.usuario.findMany();
    const esp = (id: string, perfil: Record<string, unknown>) => ({
      ...usuarios[0],
      id,
      perfil: { categorias: [], premiumDesde: null, premiumCanceladoEn: null, premiumHasta: null, ...perfil },
    });
    prisma.usuario.findMany.mockResolvedValueOnce([
      esp('cancelado', {
        plan: 'PREMIUM',
        premiumCanceladoEn: new Date(),
        premiumHasta: fin,
      }),
      esp('vencido', {
        plan: 'PREMIUM', // la base todavía no se enteró
        premiumCanceladoEn: new Date(Date.now() - 40 * DIA),
        premiumHasta: new Date(Date.now() - DIA),
      }),
      esp('exPremium', { plan: 'GRATUITO', premiumHasta: new Date(Date.now() - DIA) }),
      usuarios[2],
    ]);

    const [cancelado, vencido, exPremium, cliente] = await service.findAllUsuarios();

    expect(cancelado).toMatchObject({ plan: 'PREMIUM', premiumCancelado: true, premiumHasta: fin });
    expect(vencido).toMatchObject({ plan: 'GRATUITO', premiumCancelado: false, premiumHasta: null });
    expect(exPremium).toMatchObject({ plan: 'GRATUITO', premiumCancelado: false, premiumHasta: null });
    expect(cliente).toMatchObject({ plan: null, premiumCancelado: false, premiumHasta: null });
  });

  it('sin N+1: una consulta de usuarios y un groupBy por actorId', async () => {
    const { prisma, service } = crear();
    await service.findAllUsuarios();

    expect(prisma.usuario.findMany).toHaveBeenCalledTimes(1);
    expect(prisma.registroAuditoria.groupBy).toHaveBeenCalledTimes(1);
    expect(prisma.registroAuditoria.groupBy).toHaveBeenCalledWith({
      by: ['actorId'],
      where: { actorId: { in: ['esp1', 'esp2', 'cli1'] } },
      _max: { createdAt: true },
    });
  });
});
