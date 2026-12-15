import {
  ExecutionContext,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { RolesGuard } from '../common/guards/roles.guard';
import { AdminController } from './admin.controller';
import { AdminFichaService, reputacionDe } from './admin-ficha.service';

// Tanda S2 (S2-02): ficha de usuario para el admin.

const ALTA = new Date('2026-06-01T12:00:00Z');
const LOGIN = new Date('2026-12-13T20:00:00Z');
const OCULTA = new Date('2026-12-10T12:00:00Z');

const base = (rol: Rol, perfil: unknown = null) => ({
  id: 'u1',
  nombre: 'Ana',
  apellido: 'Pérez',
  email: 'a@x.test',
  telefono: '11 5555-0000',
  barrio: 'Palermo',
  rol,
  activo: false,
  fotoUrl: null,
  createdAt: ALTA,
  perfil,
});

const resena = (puntuacion: number, oculta = false) => ({
  id: `c${puntuacion}${oculta ? 'o' : ''}`,
  puntuacion,
  comentario: 'Comentario',
  desenlace: 'FINALIZADO',
  creadoEn: ALTA,
  ocultaEn: oculta ? OCULTA : null,
  motivoOcultamiento: oculta ? 'Insultos' : null,
  pedido: { id: 'p1', titulo: 'Pedido' },
});

const crear = (usuario: unknown, opts: { actividad?: Date | null } = {}) => {
  const prisma = {
    usuario: { findUnique: jest.fn().mockResolvedValue(usuario) },
    registroAuditoria: {
      aggregate: jest
        .fn()
        .mockResolvedValue({ _max: { createdAt: opts.actividad ?? null } }),
    },
    pedido: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'p1',
          titulo: 'Pérdida',
          tipoTrabajo: 'Cambio de canilla',
          estado: 'CANCELADO',
          canceladoPor: 'ADMIN',
          createdAt: ALTA,
          categoria: { id: 'cat1', nombre: 'Plomería' },
          _count: { propuestas: 2 },
        },
      ]),
    },
    calificacion: {
      findMany: jest.fn(({ where }: { where: { direccion: string } }) =>
        Promise.resolve(
          [resena(5), resena(4), resena(1, true)].map((r) =>
            where.direccion === 'ESPECIALISTA_A_CLIENTE'
              ? { ...r, especialista: { id: 'e1', nombre: 'Alberto', apellido: 'Sosa' } }
              : { ...r, cliente: { id: 'c1', nombre: 'Natalí', apellido: 'Ferreyra' } },
          ),
        ),
      ),
    },
    adjuntoVerificacion: {
      findMany: jest.fn().mockResolvedValue([
        { id: 'a1', tipo: 'MATRICULA', estado: 'APROBADO', motivoRechazo: null, createdAt: ALTA, revisadoEn: ALTA },
      ]),
    },
    perfilEspecialista: {
      findUnique: jest.fn().mockResolvedValue({ plan: 'GRATUITO' }),
    },
    propuesta: {
      count: jest.fn().mockResolvedValue(2), // calcularCupo y trabajos finalizados
      findFirst: jest.fn(),
      groupBy: jest.fn().mockResolvedValue([
        { estado: 'PENDIENTE', _count: { _all: 1 } },
        { estado: 'ACEPTADA', _count: { _all: 2 } },
      ]),
    },
  };
  return { prisma, service: new AdminFichaService(prisma as unknown as PrismaService) };
};

describe('reputacionDe', () => {
  it('las ocultas no cuentan; redondea a 1 decimal', () => {
    expect(reputacionDe([
      { puntuacion: 5, ocultaEn: null },
      { puntuacion: 4, ocultaEn: null },
      { puntuacion: 4, ocultaEn: null },
      { puntuacion: 1, ocultaEn: OCULTA },
    ])).toEqual({ promedio: 4.3, cantidad: 3 });
  });

  it('sin visibles: null y 0', () => {
    expect(reputacionDe([{ puntuacion: 1, ocultaEn: OCULTA }])).toEqual({ promedio: null, cantidad: 0 });
  });
});

describe('AdminFichaService.ficha', () => {
  it('no existe: 404', async () => {
    const { service } = crear(null);
    await expect(service.ficha('nada')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('nunca pide la contraseña', async () => {
    const { prisma, service } = crear(base(Rol.CLIENTE));
    await service.ficha('u1');
    const select = prisma.usuario.findUnique.mock.calls[0][0].select;
    expect(select).not.toHaveProperty('passwordHash');
  });

  it('CLIENTE desactivado: datos base, pedidos, reseñas con ocultas marcadas y fuera del promedio', async () => {
    const { prisma, service } = crear(base(Rol.CLIENTE), { actividad: LOGIN });

    const f = await service.ficha('u1');

    expect(f).toMatchObject({
      id: 'u1',
      email: 'a@x.test',
      telefono: '11 5555-0000',
      barrio: 'Palermo',
      rol: 'CLIENTE',
      activo: false,
      plan: null,
      ultimaActividad: LOGIN,
      reputacion: { promedio: 4.5, cantidad: 2 },
    });
    expect(f).not.toHaveProperty('perfil');
    expect(f).not.toHaveProperty('oficios');
    expect(f).toHaveProperty('pedidos', [
      {
        id: 'p1',
        titulo: 'Pérdida',
        tipoTrabajo: 'Cambio de canilla',
        estado: 'CANCELADO',
        canceladoPor: 'ADMIN',
        createdAt: ALTA,
        categoria: { id: 'cat1', nombre: 'Plomería' },
        cantidadPropuestas: 2,
      },
    ]);
    const resenas = (f as unknown as { resenasRecibidas: Record<string, unknown>[] }).resenasRecibidas;
    expect(resenas).toHaveLength(3);
    expect(resenas[2]).toMatchObject({ oculta: true, motivoOcultamiento: 'Insultos', ocultaEn: OCULTA });
    expect(resenas[0]).toMatchObject({ oculta: false, motivoOcultamiento: null, especialista: { id: 'e1' } });
    expect(prisma.calificacion.findMany.mock.calls[0][0].where).toEqual({
      clienteId: 'u1',
      direccion: 'ESPECIALISTA_A_CLIENTE',
    });
    expect(prisma.adjuntoVerificacion.findMany).not.toHaveBeenCalled();
  });

  it('ESPECIALISTA: oficios, documentos sin URL, cupo, reputación, propuestas por estado y finalizados', async () => {
    const { prisma, service } = crear(
      base(Rol.ESPECIALISTA, {
        plan: 'GRATUITO',
        docVerificado: true,
        especialidad: 'Plomero',
        experiencia: '10 años',
        descripcion: null,
        categorias: [{ categoria: { id: 'cat1', nombre: 'Plomería' } }],
      }),
    );

    const f = await service.ficha('u1');

    expect(f).toMatchObject({
      rol: 'ESPECIALISTA',
      plan: 'GRATUITO',
      oficios: [{ id: 'cat1', nombre: 'Plomería' }],
      docVerificado: true,
      especialidad: 'Plomero',
      cupo: { usadas: 2, limite: 5, proximaLiberacion: null },
      reputacion: { promedio: 4.5, cantidad: 2 },
      propuestasPorEstado: { PENDIENTE: 1, ACEPTADA: 2, RECHAZADA: 0, RETIRADA: 0, CANCELADA: 0 },
      trabajosFinalizados: 2,
      ultimaActividad: ALTA, // sin auditoría: la fecha de registro
    });
    const docSelect = prisma.adjuntoVerificacion.findMany.mock.calls[0][0].select;
    expect(docSelect).not.toHaveProperty('publicId');
    expect(prisma.calificacion.findMany.mock.calls[0][0].where).toEqual({
      especialistaId: 'u1',
      direccion: 'CLIENTE_A_ESPECIALISTA',
    });
    expect(prisma.propuesta.count).toHaveBeenCalledWith({
      where: { especialistaId: 'u1', desenlace: 'FINALIZADO' },
    });
    expect(prisma.pedido.findMany).not.toHaveBeenCalled();
  });

  it('Tanda K: ESPECIALISTA con Premium cancelado: plan efectivo, premiumCancelado, premiumHasta y el objeto premium', async () => {
    const desde = new Date('2026-12-13T23:28:39.515Z');
    const cancelo = new Date('2026-12-14T10:00:00Z');
    const fin = new Date(Date.now() + 10 * 24 * 60 * 60 * 1000);
    const perfil = {
      plan: 'PREMIUM',
      premiumDesde: desde,
      premiumCanceladoEn: cancelo,
      premiumHasta: fin,
      docVerificado: true,
      especialidad: null,
      experiencia: null,
      descripcion: null,
      categorias: [],
    };
    const { prisma, service } = crear(base(Rol.ESPECIALISTA, perfil));
    prisma.perfilEspecialista.findUnique.mockResolvedValue(perfil);

    const f = await service.ficha('u1');

    expect(f).toMatchObject({
      plan: 'PREMIUM',
      premiumCancelado: true,
      premiumHasta: fin,
      premium: {
        premiumDesde: desde,
        cancelado: true,
        canceladoEn: cancelo,
        premiumHasta: fin,
        proximaRenovacion: null,
      },
      cupo: { limite: null }, // sigue sin límite hasta el fin
    });
  });

  it('Tanda K: ESPECIALISTA vencido sin asentar: GRATUITO en la ficha y en el cupo', async () => {
    const fin = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const perfil = {
      plan: 'PREMIUM',
      premiumDesde: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000),
      premiumCanceladoEn: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000),
      premiumHasta: fin,
      docVerificado: false,
      especialidad: null,
      experiencia: null,
      descripcion: null,
      categorias: [],
    };
    const { prisma, service } = crear(base(Rol.ESPECIALISTA, perfil));
    prisma.perfilEspecialista.findUnique.mockResolvedValue(perfil);

    const f = await service.ficha('u1');

    expect(f).toMatchObject({
      plan: 'GRATUITO',
      premiumCancelado: false,
      premiumHasta: null,
      premium: { cancelado: false, premiumHasta: fin, proximaRenovacion: null },
      cupo: { limite: 5 },
    });
  });

  it('ESPECIALISTA sin perfil: GRATUITO, sin oficios ni verificación', async () => {
    const { service } = crear(base(Rol.ESPECIALISTA));
    const f = await service.ficha('u1');
    expect(f).toMatchObject({ plan: 'GRATUITO', oficios: [], docVerificado: false });
  });

  it('ADMIN: solo los datos base', async () => {
    const { prisma, service } = crear(base(Rol.ADMIN));
    const f = await service.ficha('u1');
    expect(f).toMatchObject({ rol: 'ADMIN', plan: null, premium: null });
    expect(f).not.toHaveProperty('pedidos');
    expect(f).not.toHaveProperty('oficios');
    expect(prisma.calificacion.findMany).not.toHaveBeenCalled();
  });
});

describe('GET /admin/usuarios/:id: solo ADMIN', () => {
  const contexto = (rol: Rol) =>
    ({
      getHandler: () => AdminController.prototype.ficha,
      getClass: () => AdminController,
      switchToHttp: () => ({ getRequest: () => ({ user: { id: 'x', rol } }) }),
    }) as unknown as ExecutionContext;

  it.each([Rol.CLIENTE, Rol.ESPECIALISTA])('%s recibe 403 del RolesGuard', (rol) => {
    const guard = new RolesGuard(new Reflector());
    expect(() => guard.canActivate(contexto(rol))).toThrow(ForbiddenException);
  });

  it('ADMIN pasa', () => {
    expect(new RolesGuard(new Reflector()).canActivate(contexto(Rol.ADMIN))).toBe(true);
  });
});
