import { Plan, Rol } from '@prisma/client';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { corteDelPeriodo } from '../planes/periodo';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';

// Tanda K: GET /usuarios/me suma `premium` (sin `plan`) y usa el plan efectivo.

const DIA = 24 * 60 * 60 * 1000;

const crear = (rol: Rol, perfilPlan: Record<string, unknown> | null) => {
  const prisma = {
    usuario: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'u1',
        nombre: 'Alberto',
        apellido: 'Sosa',
        email: 'a@prueba.test',
        telefono: null,
        barrio: null,
        rol,
        fotoUrl: null,
        perfil: null,
      }),
    },
    perfilEspecialista: {
      findUnique: jest.fn().mockResolvedValue(perfilPlan),
      updateManyAndReturn: jest.fn().mockResolvedValue([]),
    },
    propuesta: { count: jest.fn().mockResolvedValue(0), findFirst: jest.fn() },
    solicitudCambio: { findFirst: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn(),
  };
  const service = new UsersService(
    prisma as unknown as PrismaService,
    {} as CloudinaryService,
  );
  return { prisma, service };
};

describe('UsersService.getMe: premium (Tanda K)', () => {
  it('ESPECIALISTA PREMIUM activo: plan, premium sin plan y cupo sin límite', async () => {
    const desde = new Date(Date.now() - 5 * DIA);
    const { service } = crear(Rol.ESPECIALISTA, {
      plan: Plan.PREMIUM,
      premiumDesde: desde,
      premiumCanceladoEn: null,
      premiumHasta: null,
    });

    const me = await service.getMe('u1');

    expect(me).toMatchObject({
      plan: Plan.PREMIUM,
      premium: {
        premiumDesde: desde,
        cancelado: false,
        canceladoEn: null,
        premiumHasta: null,
        proximaRenovacion: corteDelPeriodo(desde, 1),
      },
      cupo: { limite: null },
    });
    expect((me as { premium: object }).premium).not.toHaveProperty('plan');
  });

  it('ESPECIALISTA cancelado: sigue PREMIUM sin límite hasta premiumHasta', async () => {
    const hasta = new Date(Date.now() + 10 * DIA);
    const { service } = crear(Rol.ESPECIALISTA, {
      plan: Plan.PREMIUM,
      premiumDesde: new Date(Date.now() - 20 * DIA),
      premiumCanceladoEn: new Date(Date.now() - DIA),
      premiumHasta: hasta,
    });

    const me = await service.getMe('u1');

    expect(me).toMatchObject({
      plan: Plan.PREMIUM,
      premium: { cancelado: true, premiumHasta: hasta, proximaRenovacion: null },
      cupo: { limite: null },
    });
  });

  it('ESPECIALISTA GRATUITO sin perfil: premium en null y cupo de 5', async () => {
    const { service } = crear(Rol.ESPECIALISTA, null);

    const me = await service.getMe('u1');

    expect(me).toMatchObject({
      plan: Plan.GRATUITO,
      premium: {
        premiumDesde: null,
        cancelado: false,
        canceladoEn: null,
        premiumHasta: null,
        proximaRenovacion: null,
      },
      cupo: { usadas: 0, limite: 5 },
    });
  });

  it('CLIENTE: sin plan ni premium, y no toca el perfil de especialista', async () => {
    const { prisma, service } = crear(Rol.CLIENTE, null);

    const me = await service.getMe('u1');

    expect(me).not.toHaveProperty('plan');
    expect(me).not.toHaveProperty('premium');
    expect(prisma.perfilEspecialista.findUnique).not.toHaveBeenCalled();
  });
});
