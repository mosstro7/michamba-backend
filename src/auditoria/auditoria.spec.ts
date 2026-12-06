import { Logger } from '@nestjs/common';
import { Prisma, Rol } from '@prisma/client';
import {
  clavesProhibidasEn,
  registrarSinFallar,
  registroAuditoria,
} from './auditoria';

const crearDb = () => ({
  registroAuditoria: { create: jest.fn().mockReturnValue('OP_REGISTRO') },
});

describe('registroAuditoria', () => {
  it('arma el data completo y devuelve la operación sin ejecutarla', () => {
    const db = crearDb();

    const op = registroAuditoria(db as never, {
      actor: { id: 'u1', rol: Rol.CLIENTE },
      accion: 'PEDIDO_CREADO',
      entidad: 'PEDIDO',
      entidadId: 'p1',
      pedidoId: 'p1',
      metadata: { categoriaId: 'c1' },
    });

    expect(op).toBe('OP_REGISTRO');
    expect(db.registroAuditoria.create).toHaveBeenCalledWith({
      data: {
        actorId: 'u1',
        actorRol: Rol.CLIENTE,
        accion: 'PEDIDO_CREADO',
        entidad: 'PEDIDO',
        entidadId: 'p1',
        pedidoId: 'p1',
        metadata: { categoriaId: 'c1' },
      },
      select: { id: true },
    });
  });

  it('actor nulo y metadata ausente: nulls y JsonNull', () => {
    const db = crearDb();

    registroAuditoria(db as never, {
      actor: null,
      accion: 'LOGIN',
      entidad: 'USUARIO',
    });

    expect(db.registroAuditoria.create.mock.calls[0][0].data).toEqual({
      actorId: null,
      actorRol: null,
      accion: 'LOGIN',
      entidad: 'USUARIO',
      entidadId: null,
      pedidoId: null,
      metadata: Prisma.JsonNull,
    });
  });

  it('rechaza claves prohibidas, también anidadas y dentro de arrays', () => {
    const db = crearDb();

    expect(() =>
      registroAuditoria(db as never, {
        actor: null,
        accion: 'PEDIDO_CANCELADO',
        entidad: 'PEDIDO',
        metadata: { de: 'EN_PROGRESO', extra: [{ motivo: 'texto libre' }] },
      }),
    ).toThrow(/claves prohibidas en PEDIDO_CANCELADO: motivo/);
    expect(db.registroAuditoria.create).not.toHaveBeenCalled();
  });

  it('clavesProhibidasEn: claves parecidas pero permitidas no cuentan', () => {
    expect(
      clavesProhibidasEn({
        conMotivo: true,
        cambioMensaje: false,
        conComentario: true,
      }),
    ).toEqual([]);
    expect(
      clavesProhibidasEn({ a: { email: 'x', b: [{ url: 'y' }] } }),
    ).toEqual(['email', 'url']);
  });
});

describe('registrarSinFallar', () => {
  it('si el insert falla, no propaga el error', async () => {
    const db = {
      registroAuditoria: {
        create: jest.fn().mockRejectedValue(new Error('base caída')),
      },
    };
    const log = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);

    await expect(
      registrarSinFallar(db as never, {
        actor: { id: 'u1', rol: Rol.CLIENTE },
        accion: 'LOGIN',
        entidad: 'USUARIO',
        entidadId: 'u1',
      }),
    ).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledTimes(1);
    log.mockRestore();
  });
});
