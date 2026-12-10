import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Rol } from '@prisma/client';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);

describe('UsersService foto de perfil', () => {
  const crear = () => {
    const prisma = {
      usuario: {
        update: jest.fn(),
        findUnique: jest.fn(),
      },
    };
    const cloudinary = {
      uploadBuffer: jest
        .fn()
        .mockResolvedValue({ public_id: 'michamba/fotos/u1', version: 123 }),
      urlImagen: jest.fn().mockReturnValue('https://res/f_auto,q_auto/v123/x'),
      destroy: jest.fn().mockResolvedValue(true),
    };
    const service = new UsersService(
      prisma as unknown as PrismaService,
      cloudinary as unknown as CloudinaryService,
    );
    const getMeSpy = jest
      .spyOn(service, 'getMe')
      .mockResolvedValue({ id: 'u1' } as never);
    return { prisma, cloudinary, service, getMeSpy };
  };

  it('sube con public_id fijo, overwrite y recorte, y guarda fotoUrl versionada', async () => {
    const { prisma, cloudinary, service, getMeSpy } = crear();
    const archivo = { buffer: PNG, mimetype: 'image/png', size: PNG.length };

    await service.subirFoto('u1', archivo);

    expect(cloudinary.uploadBuffer).toHaveBeenCalledWith(
      PNG,
      expect.objectContaining({
        public_id: 'michamba/fotos/u1',
        overwrite: true,
        invalidate: true,
        type: 'upload',
        transformation: [
          { crop: 'fill', gravity: 'face', width: 400, height: 400 },
        ],
      }),
    );
    expect(cloudinary.urlImagen).toHaveBeenCalledWith('michamba/fotos/u1', 123);
    expect(prisma.usuario.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: {
        fotoUrl: 'https://res/f_auto,q_auto/v123/x',
        fotoPublicId: 'michamba/fotos/u1',
      },
    });
    expect(getMeSpy).toHaveBeenCalledWith('u1');
  });

  it('rechaza un PDF como foto (400) sin subir nada', async () => {
    const { cloudinary, service } = crear();
    const pdf = Buffer.from('%PDF-1.4');
    await expect(
      service.subirFoto('u1', {
        buffer: pdf,
        mimetype: 'application/pdf',
        size: pdf.length,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(cloudinary.uploadBuffer).not.toHaveBeenCalled();
  });

  it('rechaza una foto de más de 5 MB (413)', async () => {
    const { service } = crear();
    await expect(
      service.subirFoto('u1', {
        buffer: PNG,
        mimetype: 'image/png',
        size: 5 * 1024 * 1024 + 1,
      }),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
  });

  it('borrar hace destroy y deja fotoUrl y fotoPublicId en null', async () => {
    const { prisma, cloudinary, service } = crear();
    prisma.usuario.findUnique.mockResolvedValue({
      fotoPublicId: 'michamba/fotos/u1',
    });

    await service.borrarFoto('u1');

    expect(cloudinary.destroy).toHaveBeenCalledWith('michamba/fotos/u1', {
      type: 'upload',
      resource_type: 'image',
    });
    expect(prisma.usuario.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { fotoUrl: null, fotoPublicId: null },
    });
  });

  it('borrar sin foto no llama a Cloudinary', async () => {
    const { prisma, cloudinary, service } = crear();
    prisma.usuario.findUnique.mockResolvedValue({ fotoPublicId: null });
    await service.borrarFoto('u1');
    expect(cloudinary.destroy).not.toHaveBeenCalled();
    expect(prisma.usuario.update).not.toHaveBeenCalled();
  });
});

const crearPrismaMock = () => {
  const tx = {
    categoria: { findMany: jest.fn() },
    usuario: { update: jest.fn() },
    perfilEspecialista: {
      upsert: jest.fn().mockResolvedValue({ id: 'perfil-1' }),
    },
    especialistaCategoria: {
      // Por defecto sin oficios cargados (primera carga).
      findMany: jest.fn().mockResolvedValue([]),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    registroAuditoria: { create: jest.fn().mockResolvedValue({ id: 'reg1' }) },
  };
  const prisma = {
    ...tx,
    $transaction: jest.fn((cb: (t: typeof tx) => Promise<unknown>) => cb(tx)),
  };
  return { prisma, tx };
};

describe('UsersService.updateMe (oficios)', () => {
  let service: UsersService;
  let getMeSpy: jest.SpyInstance;
  let mock: ReturnType<typeof crearPrismaMock>;

  beforeEach(() => {
    mock = crearPrismaMock();
    service = new UsersService(
      mock.prisma as unknown as PrismaService,
      {} as CloudinaryService,
    );
    getMeSpy = jest
      .spyOn(service, 'getMe')
      .mockResolvedValue({ id: 'u1' } as never);
  });

  it('reemplaza la lista completa de oficios en una transacción', async () => {
    mock.tx.categoria.findMany.mockResolvedValue([{ id: 'c1' }, { id: 'c2' }]);

    const res = await service.updateMe('u1', Rol.ESPECIALISTA, {
      categoriaIds: ['c1', 'c2'],
    });

    expect(mock.prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(mock.tx.perfilEspecialista.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { usuarioId: 'u1' },
        create: { usuarioId: 'u1' },
      }),
    );
    expect(mock.tx.especialistaCategoria.deleteMany).toHaveBeenCalledWith({
      where: { especialistaId: 'perfil-1' },
    });
    expect(mock.tx.especialistaCategoria.createMany).toHaveBeenCalledWith({
      data: [
        { especialistaId: 'perfil-1', categoriaId: 'c1' },
        { especialistaId: 'perfil-1', categoriaId: 'c2' },
      ],
    });
    const ordenDelete =
      mock.tx.especialistaCategoria.deleteMany.mock.invocationCallOrder[0];
    const ordenCreate =
      mock.tx.especialistaCategoria.createMany.mock.invocationCallOrder[0];
    expect(ordenDelete).toBeLessThan(ordenCreate);
    // Devuelve lo mismo que getMe.
    expect(getMeSpy).toHaveBeenCalledWith('u1');
    expect(res).toEqual({ id: 'u1' });
  });

  it('con [] deja al especialista sin oficios', async () => {
    await service.updateMe('u1', Rol.ESPECIALISTA, { categoriaIds: [] });

    expect(mock.tx.categoria.findMany).not.toHaveBeenCalled();
    expect(mock.tx.especialistaCategoria.deleteMany).toHaveBeenCalledWith({
      where: { especialistaId: 'perfil-1' },
    });
    expect(mock.tx.especialistaCategoria.createMany).not.toHaveBeenCalled();
  });

  it('responde 400 indicando qué id de categoría no existe, sin escribir nada', async () => {
    mock.tx.categoria.findMany.mockResolvedValue([{ id: 'c1' }]);

    const promesa = service.updateMe('u1', Rol.ESPECIALISTA, {
      categoriaIds: ['c1', 'no-existe'],
    });

    await expect(promesa).rejects.toBeInstanceOf(BadRequestException);
    await expect(promesa).rejects.toThrow('Categoría inexistente: no-existe');
    expect(mock.tx.perfilEspecialista.upsert).not.toHaveBeenCalled();
    expect(mock.tx.especialistaCategoria.deleteMany).not.toHaveBeenCalled();
  });

  it('responde 403 si un rol distinto de ESPECIALISTA manda categoriaIds', async () => {
    await expect(
      service.updateMe('u2', Rol.CLIENTE, { categoriaIds: [] }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mock.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('un CLIENTE sin categoriaIds sigue pudiendo editar teléfono y barrio', async () => {
    await service.updateMe('u2', Rol.CLIENTE, {
      telefono: '1111',
      barrio: 'Palermo',
    });

    expect(mock.tx.usuario.update).toHaveBeenCalledWith({
      where: { id: 'u2' },
      data: { telefono: '1111', barrio: 'Palermo' },
    });
    expect(mock.tx.perfilEspecialista.upsert).not.toHaveBeenCalled();
  });

  describe('decisión 7: oficios ya cargados necesitan aprobación', () => {
    it('sin oficios: la primera carga se aplica directo', async () => {
      mock.tx.categoria.findMany.mockResolvedValue([{ id: 'c1' }]);

      await service.updateMe('u1', Rol.ESPECIALISTA, { categoriaIds: ['c1'] });

      expect(mock.tx.especialistaCategoria.createMany).toHaveBeenCalledWith({
        data: [{ especialistaId: 'perfil-1', categoriaId: 'c1' }],
      });
    });

    it('misma lista (en otro orden): 200 sin tocar los oficios, y aplica el resto', async () => {
      mock.tx.especialistaCategoria.findMany.mockResolvedValue([
        { categoriaId: 'c1' },
        { categoriaId: 'c2' },
      ]);
      mock.tx.categoria.findMany.mockResolvedValue([{ id: 'c1' }, { id: 'c2' }]);

      await service.updateMe('u1', Rol.ESPECIALISTA, {
        categoriaIds: ['c2', 'c1'],
        telefono: '2222',
      });

      expect(mock.tx.usuario.update).toHaveBeenCalledWith({
        where: { id: 'u1' },
        data: { telefono: '2222' },
      });
      expect(mock.tx.especialistaCategoria.deleteMany).not.toHaveBeenCalled();
      expect(mock.tx.especialistaCategoria.createMany).not.toHaveBeenCalled();
    });

    it('lista distinta: 409 OFICIOS_REQUIEREN_APROBACION y no aplica nada del body', async () => {
      mock.tx.especialistaCategoria.findMany.mockResolvedValue([
        { categoriaId: 'c1' },
      ]);
      mock.tx.categoria.findMany.mockResolvedValue([{ id: 'c1' }, { id: 'c2' }]);

      const promesa = service.updateMe('u1', Rol.ESPECIALISTA, {
        categoriaIds: ['c1', 'c2'],
        telefono: '3333',
        descripcion: 'nueva',
      });

      await expect(promesa).rejects.toBeInstanceOf(ConflictException);
      await expect(promesa).rejects.toMatchObject({
        response: { code: 'OFICIOS_REQUIEREN_APROBACION' },
      });
      expect(mock.tx.usuario.update).not.toHaveBeenCalled();
      expect(mock.tx.perfilEspecialista.upsert).not.toHaveBeenCalled();
      expect(mock.tx.especialistaCategoria.deleteMany).not.toHaveBeenCalled();
    });
  });

  it('especialidad se sigue aceptando y no toca los oficios', async () => {
    await service.updateMe('u1', Rol.ESPECIALISTA, { especialidad: 'Gasista' });

    expect(mock.tx.perfilEspecialista.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { especialidad: 'Gasista' } }),
    );
    expect(mock.tx.especialistaCategoria.deleteMany).not.toHaveBeenCalled();
  });
});

describe('UsersService.getEspecialistaPerfil: calificaciones', () => {
  it('solo cliente→especialista, con badge, cantidad y trabajos finalizados aparte', async () => {
    const prisma = {
      usuario: {
        findUnique: jest.fn().mockResolvedValue({
          id: 'esp1',
          nombre: 'Eva',
          apellido: 'P',
          rol: Rol.ESPECIALISTA,
          fotoUrl: null,
          activo: false,
          perfil: null,
        }),
      },
      calificacion: {
        findMany: jest.fn().mockResolvedValue([
          {
            puntuacion: 4,
            comentario: null,
            desenlace: 'CANCELADO_POR_CLIENTE',
            creadoEn: new Date('2026-12-03T00:00:00Z'),
            cliente: { nombre: 'Ana', apellido: 'B' },
          },
        ]),
        aggregate: jest
          .fn()
          .mockResolvedValue({ _avg: { puntuacion: 4.25 }, _count: { _all: 2 } }),
        count: jest.fn().mockResolvedValue(1),
      },
    };
    const service = new UsersService(
      prisma as unknown as PrismaService,
      {} as CloudinaryService,
    );

    const r = await service.getEspecialistaPerfil('esp1');

    const where = {
      especialistaId: 'esp1',
      direccion: 'CLIENTE_A_ESPECIALISTA',
      ocultaEn: null, // Tanda Q
    };
    expect(prisma.calificacion.findMany.mock.calls[0][0].where).toEqual(where);
    expect(prisma.calificacion.count.mock.calls[0][0].where).toEqual({
      ...where,
      desenlace: 'FINALIZADO',
    });
    // Desactivado: el perfil sigue existiendo (no 404), con activo false.
    expect(r).toMatchObject({
      activo: false,
      totalTrabajosFinalizados: 1,
      cantidadCalificaciones: 2,
      promedioPuntuacion: 4.3,
      calificaciones: [{ desenlace: 'CANCELADO_POR_CLIENTE', puntuacion: 4 }],
    });
  });
});
