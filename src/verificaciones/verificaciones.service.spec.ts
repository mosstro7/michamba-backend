import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { EstadoVerificacion, TipoAdjunto } from '@prisma/client';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { VerificacionesService } from './verificaciones.service';

const PDF = Buffer.from('%PDF-1.7\n');
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);

const crear = () => {
  const prisma = {
    adjuntoVerificacion: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn().mockResolvedValue({ id: 'a1' }),
      findFirst: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn().mockResolvedValue({ id: 'a1' }),
      update: jest.fn().mockResolvedValue({
        id: 'a1',
        tipo: 'DNI',
        usuarioId: 'esp1',
        usuario: { nombre: 'Esp', apellido: 'Uno' },
      }),
      delete: jest.fn(),
      findUniqueOrThrow: jest.fn().mockResolvedValue({
        estado: 'PENDIENTE',
        usuario: { perfil: null },
      }),
    },
    perfilEspecialista: { upsert: jest.fn() },
    registroAuditoria: { create: jest.fn().mockResolvedValue({ id: 'reg1' }) },
    $transaction: jest.fn(),
  };
  // Interactiva: callback con el mismo mock como tx. Array: Promise.all.
  prisma.$transaction.mockImplementation((arg: unknown) =>
    typeof arg === 'function'
      ? (arg as (tx: typeof prisma) => Promise<unknown>)(prisma)
      : Promise.all(arg as unknown[]),
  );
  const notifications = { notify: jest.fn().mockResolvedValue(undefined) };
  const cloudinary = {
    uploadBuffer: jest.fn().mockResolvedValue({
      public_id: 'michamba/verificaciones/u1/abc',
      resource_type: 'image',
      format: 'pdf',
      bytes: 9,
    }),
    destroy: jest.fn().mockResolvedValue(true),
    urlFirmada: jest
      .fn()
      .mockReturnValue({ url: 'https://firmada', expiraEn: new Date() }),
  };
  const service = new VerificacionesService(
    prisma as unknown as PrismaService,
    cloudinary as unknown as CloudinaryService,
    notifications as unknown as NotificationsService,
  );
  return { prisma, cloudinary, notifications, service };
};

describe('VerificacionesService (revisión del admin)', () => {
  it('aprobar: guarda revisor y fecha, docVerificado true y notifica', async () => {
    const { prisma, notifications, service } = crear();
    prisma.adjuntoVerificacion.count.mockResolvedValue(1);

    const res = await service.revisar('admin1', 'a1', {
      estado: EstadoVerificacion.APROBADO,
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.adjuntoVerificacion.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'a1' },
        data: expect.objectContaining({
          estado: 'APROBADO',
          motivoRechazo: null,
          revisadoPorId: 'admin1',
          revisadoEn: expect.any(Date) as Date,
        }) as object,
      }),
    );
    expect(prisma.adjuntoVerificacion.count).toHaveBeenCalledWith({
      where: { usuarioId: 'esp1', estado: 'APROBADO' },
    });
    expect(prisma.perfilEspecialista.upsert).toHaveBeenCalledWith({
      where: { usuarioId: 'esp1' },
      create: { usuarioId: 'esp1', docVerificado: true },
      update: { docVerificado: true },
    });
    expect(notifications.notify).toHaveBeenCalledWith(
      'esp1',
      { tipo: 'VERIFICACION_REVISADA', contenido: 'Tu DNI fue aprobado.' },
      'admin1',
    );
    expect(res).toMatchObject({
      especialistaId: 'esp1',
      nombre: 'Esp',
      docVerificado: true,
    });
  });

  it('rechazar el único aprobado recalcula docVerificado a false', async () => {
    const { prisma, notifications, service } = crear();
    prisma.adjuntoVerificacion.count.mockResolvedValue(0);

    await service.revisar('admin1', 'a1', {
      estado: EstadoVerificacion.RECHAZADO,
      motivo: '  foto borrosa ',
    });

    expect(prisma.adjuntoVerificacion.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          estado: 'RECHAZADO',
          motivoRechazo: 'foto borrosa',
        }) as object,
      }),
    );
    expect(prisma.perfilEspecialista.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { docVerificado: false } }),
    );
    expect(notifications.notify).toHaveBeenCalledWith(
      'esp1',
      {
        tipo: 'VERIFICACION_REVISADA',
        contenido: 'Tu DNI fue rechazado: foto borrosa',
      },
      'admin1',
    );
  });

  it.each([undefined, '', '   '])(
    'rechazar sin motivo (%p) -> 400 sin tocar nada',
    async (motivo) => {
      const { prisma, notifications, service } = crear();
      await expect(
        service.revisar('admin1', 'a1', {
          estado: EstadoVerificacion.RECHAZADO,
          motivo,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(notifications.notify).not.toHaveBeenCalled();
    },
  );

  it('revisar uno inexistente -> 404', async () => {
    const { prisma, service } = crear();
    prisma.adjuntoVerificacion.findUnique.mockResolvedValue(null);
    await expect(
      service.revisar('admin1', 'x', { estado: EstadoVerificacion.APROBADO }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('listarAdmin usa PENDIENTE por defecto y aplana especialistaId', async () => {
    const { prisma, service } = crear();
    prisma.adjuntoVerificacion.findMany.mockResolvedValue([
      {
        id: 'a1',
        usuarioId: 'esp1',
        usuario: { nombre: 'Esp', apellido: 'Uno' },
      },
    ]);

    const res = await service.listarAdmin();

    expect(prisma.adjuntoVerificacion.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { estado: 'PENDIENTE' } }),
    );
    expect(res).toEqual([
      { id: 'a1', especialistaId: 'esp1', nombre: 'Esp', apellido: 'Uno' },
    ]);
  });
});

const pdf = () => ({
  buffer: PDF,
  mimetype: 'application/pdf',
  size: PDF.length,
  originalname: 'certificado.pdf',
});

describe('VerificacionesService (especialista)', () => {
  it('sube un PDF como authenticated/image en la carpeta del usuario y no devuelve URL', async () => {
    const { prisma, cloudinary, service } = crear();

    await service.subir('u1', pdf(), TipoAdjunto.CERTIFICADO);

    expect(cloudinary.uploadBuffer).toHaveBeenCalledWith(
      PDF,
      expect.objectContaining({
        type: 'authenticated',
        resource_type: 'image',
        folder: 'michamba/verificaciones/u1',
      }),
    );
    const args = (
      prisma.adjuntoVerificacion.create.mock.calls as [
        { data: Record<string, unknown>; select: Record<string, unknown> },
      ][]
    )[0][0];
    expect(args.data).toMatchObject({
      usuarioId: 'u1',
      tipo: 'CERTIFICADO',
      publicId: 'michamba/verificaciones/u1/abc',
      formato: 'pdf',
      nombreOriginal: 'certificado.pdf',
    });
    expect(args.select.publicId).toBeUndefined();
  });

  it('409 VERIFICACION_LIMITE con 5 activos, sin subir nada', async () => {
    const { prisma, cloudinary, service } = crear();
    prisma.adjuntoVerificacion.count.mockResolvedValue(5);

    const err = await service
      .subir('u1', pdf(), TipoAdjunto.DNI)
      .catch((e: ConflictException) => e);

    expect(err).toBeInstanceOf(ConflictException);
    expect((err as ConflictException).getResponse()).toMatchObject({
      code: 'VERIFICACION_LIMITE',
    });
    expect(prisma.adjuntoVerificacion.count).toHaveBeenCalledWith({
      where: { usuarioId: 'u1', estado: { in: ['PENDIENTE', 'APROBADO'] } },
    });
    expect(cloudinary.uploadBuffer).not.toHaveBeenCalled();
  });

  it('con 4 activos todavía deja subir', async () => {
    const { prisma, cloudinary, service } = crear();
    prisma.adjuntoVerificacion.count.mockResolvedValue(4);
    await service.subir('u1', pdf(), TipoAdjunto.DNI);
    expect(cloudinary.uploadBuffer).toHaveBeenCalled();
  });

  it('valida tipo y tamaño antes de subir (svg 400, >10 MB 413)', async () => {
    const { cloudinary, service } = crear();
    const svg = Buffer.from('<svg/>');
    await expect(
      service.subir(
        'u1',
        { buffer: svg, mimetype: 'image/svg+xml', size: svg.length },
        TipoAdjunto.OTRO,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.subir(
        'u1',
        { buffer: JPG, mimetype: 'image/jpeg', size: 10 * 1024 * 1024 + 1 },
        TipoAdjunto.OTRO,
      ),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
    expect(cloudinary.uploadBuffer).not.toHaveBeenCalled();
  });

  it('si falla la base, borra el archivo recién subido (sin huérfanos)', async () => {
    const { prisma, cloudinary, service } = crear();
    prisma.adjuntoVerificacion.create.mockRejectedValue(new Error('db caída'));

    await expect(service.subir('u1', pdf(), TipoAdjunto.DNI)).rejects.toThrow(
      'db caída',
    );
    expect(cloudinary.destroy).toHaveBeenCalledWith(
      'michamba/verificaciones/u1/abc',
      {
        type: 'authenticated',
        resource_type: 'image',
      },
    );
  });

  it('borrar un APROBADO -> 409 y no toca nada', async () => {
    const { prisma, cloudinary, service } = crear();
    prisma.adjuntoVerificacion.findFirst.mockResolvedValue({
      id: 'a1',
      publicId: 'p',
      estado: EstadoVerificacion.APROBADO,
    });

    await expect(service.borrarPropio('u1', 'a1')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(cloudinary.destroy).not.toHaveBeenCalled();
    expect(prisma.adjuntoVerificacion.delete).not.toHaveBeenCalled();
  });

  it.each([EstadoVerificacion.PENDIENTE, EstadoVerificacion.RECHAZADO])(
    'borrar un %s hace destroy y borra la fila',
    async (estado) => {
      const { prisma, cloudinary, service } = crear();
      prisma.adjuntoVerificacion.findFirst.mockResolvedValue({
        id: 'a1',
        publicId: 'p',
        estado,
      });

      await service.borrarPropio('u1', 'a1');

      expect(cloudinary.destroy).toHaveBeenCalledWith('p', {
        type: 'authenticated',
        resource_type: 'image',
      });
      expect(prisma.adjuntoVerificacion.delete).toHaveBeenCalledWith({
        where: { id: 'a1' },
      });
    },
  );

  it('URL o borrado de un adjunto ajeno -> 404 (busca por id Y usuarioId)', async () => {
    const { prisma, service } = crear();
    prisma.adjuntoVerificacion.findFirst.mockResolvedValue(null);

    await expect(service.urlPropia('u1', 'ajeno')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(service.borrarPropio('u1', 'ajeno')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    expect(prisma.adjuntoVerificacion.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: 'ajeno', usuarioId: 'u1' } }),
    );
  });

  it('URL propia firmada por 10 minutos', async () => {
    const { prisma, cloudinary, service } = crear();
    prisma.adjuntoVerificacion.findFirst.mockResolvedValue({
      publicId: 'p',
      formato: 'jpg',
    });
    await service.urlPropia('u1', 'a1');
    expect(cloudinary.urlFirmada).toHaveBeenCalledWith('p', 'jpg', 600);
  });
});
