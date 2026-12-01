import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Rol } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';

const crearPrismaMock = () => {
  const tx = {
    categoria: { findMany: jest.fn() },
    usuario: { update: jest.fn() },
    perfilEspecialista: {
      upsert: jest.fn().mockResolvedValue({ id: 'perfil-1' }),
    },
    especialistaCategoria: { deleteMany: jest.fn(), createMany: jest.fn() },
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
    service = new UsersService(mock.prisma as unknown as PrismaService);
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

  it('especialidad se sigue aceptando y no toca los oficios', async () => {
    await service.updateMe('u1', Rol.ESPECIALISTA, { especialidad: 'Gasista' });

    expect(mock.tx.perfilEspecialista.upsert).toHaveBeenCalledWith(
      expect.objectContaining({ update: { especialidad: 'Gasista' } }),
    );
    expect(mock.tx.especialistaCategoria.deleteMany).not.toHaveBeenCalled();
  });
});
