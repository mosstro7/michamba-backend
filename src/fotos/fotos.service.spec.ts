import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { EstadoFoto, Rol } from '@prisma/client';
import { v2 as cloudinarySdk } from 'cloudinary';
import { CloudinaryService } from '../cloudinary/cloudinary.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { FotosService } from './fotos.service';
import { vistaFoto } from './fotos-vista';

// Solo para armar URLs en los tests (sin credenciales).
cloudinarySdk.config({ cloud_name: 'demo', secure: true });

const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]);
const archivo = (buffer = JPG, mimetype = 'image/jpeg') => ({
  buffer,
  mimetype,
  size: buffer.length,
  originalname: 'casa.jpg',
});

const SUBIDA = {
  public_id: 'michamba/pedidos/ped1/abc',
  version: 1765400000,
  format: 'jpg',
  bytes: 12345,
  width: 1600,
  height: 1200,
};

const crear = () => {
  const prisma = {
    pedido: {
      findUnique: jest
        .fn()
        .mockResolvedValue({ clienteId: 'cli1', estado: 'ABIERTO' }),
    },
    propuesta: { count: jest.fn().mockResolvedValue(0) },
    foto: {
      count: jest.fn().mockResolvedValue(0),
      create: jest.fn(({ data }) =>
        Promise.resolve({
          id: 'foto1',
          createdAt: new Date('2026-12-10T12:00:00Z'),
          ...data,
        }),
      ),
      findFirst: jest.fn().mockResolvedValue({
        id: 'foto1',
        publicId: SUBIDA.public_id,
        formato: 'jpg',
        bytes: 12345,
      }),
      findUnique: jest.fn().mockResolvedValue({
        id: 'foto1',
        estado: EstadoFoto.VISIBLE,
        publicId: SUBIDA.public_id,
        formato: 'jpg',
        pedidoId: 'ped1',
        pedido: { titulo: 'Pérdida en la cocina', clienteId: 'cli1' },
      }),
      delete: jest.fn().mockResolvedValue({}),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    },
    registroAuditoria: { create: jest.fn().mockResolvedValue({ id: 'reg1' }) },
    $queryRaw: jest.fn().mockResolvedValue([{ id: 'ped1' }]),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((cb: (tx: unknown) => unknown) =>
    cb(prisma),
  );
  const cloudinary = {
    uploadBuffer: jest.fn().mockResolvedValue(SUBIDA),
    destroy: jest.fn().mockResolvedValue(true),
  };
  const notifications = { notify: jest.fn() };
  const service = new FotosService(
    prisma as unknown as PrismaService,
    cloudinary as unknown as CloudinaryService,
    notifications as unknown as NotificationsService,
  );
  return { prisma, cloudinary, notifications, service };
};

const registros = (prisma: ReturnType<typeof crear>['prisma']) =>
  prisma.registroAuditoria.create.mock.calls.map(
    ([args]: [{ data: Record<string, unknown> }]) => args.data,
  );

const capturar = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as Error & { getResponse(): Record<string, unknown> };
  }
  throw new Error('esperaba un error');
};

describe('FotosService.subir (Tanda Q)', () => {
  it('sube achicada a 1600 px en la carpeta del pedido, con lock, y audita sin publicId', async () => {
    const { prisma, cloudinary, service } = crear();

    const r = await service.subir('ped1', 'cli1', archivo());

    expect(cloudinary.uploadBuffer.mock.calls[0][1]).toEqual({
      resource_type: 'image',
      type: 'upload',
      folder: 'michamba/pedidos/ped1',
      use_filename: false,
      unique_filename: true,
      overwrite: false,
      transformation: [{ width: 1600, height: 1600, crop: 'limit' }],
    });
    expect(prisma.$queryRaw).toHaveBeenCalled(); // bloquearPedidoAbierto
    expect(prisma.foto.create.mock.calls[0][0].data).toMatchObject({
      pedidoId: 'ped1',
      subidaPorId: 'cli1',
      publicId: SUBIDA.public_id,
      version: SUBIDA.version,
      ancho: 1600,
      alto: 1200,
    });
    expect(registros(prisma)).toEqual([
      expect.objectContaining({
        actorId: 'cli1',
        actorRol: Rol.CLIENTE,
        accion: 'FOTO_SUBIDA',
        entidad: 'FOTO',
        entidadId: 'foto1',
        pedidoId: 'ped1',
        metadata: { formato: 'jpg', bytes: 12345 },
      }),
    ]);
    expect(r).not.toHaveProperty('publicId');
    expect(r.url).toContain(
      '/f_auto,q_auto/v1765400000/michamba/pedidos/ped1/abc',
    );
    expect(r.miniaturaUrl).toContain('c_limit');
    expect(r.miniaturaUrl).toContain('w_400');
  });

  it('con 5 fotos: 409 FOTOS_LIMITE sin subir nada', async () => {
    const { prisma, cloudinary, service } = crear();
    prisma.foto.count.mockResolvedValue(5);

    const e = await capturar(service.subir('ped1', 'cli1', archivo()));

    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({
      code: 'FOTOS_LIMITE',
      limite: 5,
      cantidad: 5,
    });
    expect(cloudinary.uploadBuffer).not.toHaveBeenCalled();
  });

  it('carrera: el límite contado bajo el lock frena la sexta y borra lo subido', async () => {
    const { prisma, cloudinary, service } = crear();
    prisma.foto.count.mockResolvedValueOnce(4).mockResolvedValueOnce(5);

    const e = await capturar(service.subir('ped1', 'cli1', archivo()));

    expect(e.getResponse()).toMatchObject({ code: 'FOTOS_LIMITE' });
    expect(prisma.foto.create).not.toHaveBeenCalled();
    expect(cloudinary.destroy).toHaveBeenCalledWith(SUBIDA.public_id, {
      resource_type: 'image',
      type: 'upload',
    });
  });

  it('con propuestas PENDIENTE: 409 PEDIDO_CON_PROPUESTAS sin subir', async () => {
    const { prisma, cloudinary, service } = crear();
    prisma.propuesta.count.mockResolvedValue(2);

    const e = await capturar(service.subir('ped1', 'cli1', archivo()));

    expect(e.getResponse()).toMatchObject({
      code: 'PEDIDO_CON_PROPUESTAS',
      pendientes: 2,
    });
    expect(cloudinary.uploadBuffer).not.toHaveBeenCalled();
  });

  it('el pedido dejó de estar ABIERTO antes del lock: 409 y borra lo subido', async () => {
    const { prisma, cloudinary, service } = crear();
    prisma.$queryRaw.mockResolvedValue([]);

    const e = await capturar(service.subir('ped1', 'cli1', archivo()));

    expect(e.getResponse()).toMatchObject({ code: 'PEDIDO_NO_ABIERTO' });
    expect(cloudinary.destroy).toHaveBeenCalled();
  });

  it('otro cliente: 403; un pdf o un archivo disfrazado: 400; sin subir', async () => {
    const { cloudinary, service } = crear();
    await expect(
      service.subir('ped1', 'cli2', archivo()),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.subir(
        'ped1',
        'cli1',
        archivo(Buffer.from('%PDF-1.7\n'), 'application/pdf'),
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.subir('ped1', 'cli1', archivo(Buffer.from('hola'), 'image/png')),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(cloudinary.uploadBuffer).not.toHaveBeenCalled();
  });
});

describe('FotosService.borrar (Tanda Q)', () => {
  it('con lock: borra el archivo, después la fila, y audita FOTO_BORRADA', async () => {
    const { prisma, cloudinary, service } = crear();

    const r = await service.borrar('ped1', 'foto1', 'cli1');

    expect(prisma.foto.findFirst.mock.calls[0][0].where).toEqual({
      id: 'foto1',
      pedidoId: 'ped1',
      estado: EstadoFoto.VISIBLE,
    });
    expect(cloudinary.destroy).toHaveBeenCalledWith(SUBIDA.public_id, {
      resource_type: 'image',
      type: 'upload',
    });
    expect(prisma.foto.delete).toHaveBeenCalledWith({ where: { id: 'foto1' } });
    expect(registros(prisma)[0]).toMatchObject({
      accion: 'FOTO_BORRADA',
      entidadId: 'foto1',
      pedidoId: 'ped1',
    });
    expect(r).toEqual({ id: 'foto1', eliminada: true });
  });

  it('con propuestas PENDIENTE: 409 sin tocar Cloudinary', async () => {
    const { prisma, cloudinary, service } = crear();
    prisma.propuesta.count.mockResolvedValue(1);

    const e = await capturar(service.borrar('ped1', 'foto1', 'cli1'));

    expect(e.getResponse()).toMatchObject({ code: 'PEDIDO_CON_PROPUESTAS' });
    expect(cloudinary.destroy).not.toHaveBeenCalled();
  });

  it('si Cloudinary no la borra: 503 y la fila queda', async () => {
    const { prisma, cloudinary, service } = crear();
    cloudinary.destroy.mockResolvedValue(false);

    await expect(
      service.borrar('ped1', 'foto1', 'cli1'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(prisma.foto.delete).not.toHaveBeenCalled();
  });
});

describe('FotosService.quitar (admin, Tanda Q)', () => {
  it('borra el archivo, RECHAZADA condicional, FOTO_MODERADA sin motivo y avisa al cliente', async () => {
    const { prisma, cloudinary, notifications, service } = crear();

    const r = await service.quitar('adm1', 'foto1', 'Se ve una cara');

    expect(cloudinary.destroy).toHaveBeenCalled();
    expect(prisma.foto.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'foto1', estado: EstadoFoto.VISIBLE },
      data: {
        estado: EstadoFoto.RECHAZADA,
        motivoModeracion: 'Se ve una cara',
        moderadaPorId: 'adm1',
      },
    });
    expect(registros(prisma)).toEqual([
      expect.objectContaining({
        actorRol: Rol.ADMIN,
        accion: 'FOTO_MODERADA',
        entidad: 'FOTO',
        entidadId: 'foto1',
        pedidoId: 'ped1',
        metadata: {
          clienteId: 'cli1',
          formato: 'jpg',
          estado: { de: 'VISIBLE', a: 'RECHAZADA' },
        },
      }),
    ]);
    expect(notifications.notify).toHaveBeenCalledWith(
      'cli1',
      {
        tipo: 'FOTO_QUITADA',
        contenido:
          'El administrador quitó una foto de tu pedido "Pérdida en la cocina": Se ve una cara',
        pedidoId: 'ped1',
      },
      'adm1',
    );
    expect(r).toMatchObject({ id: 'foto1', estado: 'RECHAZADA' });
  });

  it('ya quitada (o ganó otro admin): 409 FOTO_YA_QUITADA sin aviso', async () => {
    const { prisma, notifications, service } = crear();
    prisma.foto.updateMany.mockResolvedValue({ count: 0 });

    const e = await capturar(service.quitar('adm1', 'foto1', 'x'));

    expect(e.getResponse()).toMatchObject({ code: 'FOTO_YA_QUITADA' });
    expect(prisma.registroAuditoria.create).not.toHaveBeenCalled();
    expect(notifications.notify).not.toHaveBeenCalled();
  });
});

describe('vistaFoto (Tanda Q)', () => {
  it('arma url y miniatura con la versión y sin publicId', () => {
    const v = vistaFoto({
      id: 'f1',
      publicId: 'michamba/pedidos/ped1/abc',
      version: 7,
      formato: 'webp',
      bytes: 10,
      ancho: 800,
      alto: 600,
      createdAt: new Date(0),
    });
    expect(Object.keys(v).sort()).toEqual(
      [
        'alto',
        'ancho',
        'bytes',
        'createdAt',
        'formato',
        'id',
        'miniaturaUrl',
        'url',
      ].sort(),
    );
    expect(v.url.split('?')[0]).toBe(
      'https://res.cloudinary.com/demo/image/upload/f_auto,q_auto/v7/michamba/pedidos/ped1/abc',
    );
    expect(v.miniaturaUrl.split('?')[0]).toBe(
      'https://res.cloudinary.com/demo/image/upload/c_limit,f_auto,q_auto,w_400/v7/michamba/pedidos/ped1/abc',
    );
  });
});
