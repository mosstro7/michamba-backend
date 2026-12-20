/**
 * Tanda N: el cliente desiste de la aceptada, o el especialista se retira, y
 * las rechazadas automáticamente vuelven a PENDIENTE. Corre OrdersService,
 * ProposalsService y CalificacionesService contra una base falsa en memoria
 * que evalúa los `where`, encola las transacciones (como el lock de la fila
 * del pedido) y las revierte si fallan.
 */
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Rol } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CalificacionesService } from '../calificaciones/calificaciones.service';
import { chatCerrado } from '../chat/chat.service';
import { ROLES_KEY } from '../common/decorators/roles.decorator';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { calcularCupo } from '../proposals/cupo';
import { ProposalsService } from '../proposals/proposals.service';
import { ReabrirOrderDto } from './dto/reabrir-order.dto';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';

type Fila = Record<string, any>;

const CUMPLE = (fila: Fila, where: Fila = {}): boolean =>
  Object.entries(where).every(([k, v]) => {
    if (v === undefined) return true;
    if (k === 'NOT') return !CUMPLE(fila, v as Fila);
    const actual = fila[k];
    if (v === null || typeof v !== 'object') return actual === v;
    if (v instanceof Date) return +actual === +v;
    if ('in' in v) return v.in.includes(actual);
    if ('not' in v) return actual !== v.not;
    if ('gt' in v) return actual > v.gt;
    if ('gte' in v) return actual >= v.gte;
    return CUMPLE(actual as Fila, v as Fila); // relación
  });

const ESPECIALISTAS = ['A', 'B', 'C', 'D'];

/** Pedido ABIERTO con una PENDIENTE de A, B, C y D; B y C tienen chat. */
function armar() {
  const db = {
    pedido: [
      {
        id: 'ped',
        titulo: 'Mesa',
        clienteId: 'cli',
        estado: 'ABIERTO',
        categoriaId: 'carp',
      },
    ] as Fila[],
    usuario: ESPECIALISTAS.map((id) => ({ id, activo: true })) as Fila[],
    propuesta: ESPECIALISTAS.map((e, i) => ({
      id: `p${e}`,
      pedidoId: 'ped',
      especialistaId: e,
      descripcion: 'Hola',
      precioOferta: 1000 + i,
      version: 1,
      estado: 'PENDIENTE',
      desenlace: null,
      desenlaceEn: null,
      rechazoAutomatico: false,
      createdAt: new Date(),
    })) as Fila[],
    chat: [
      { id: 'chA', pedidoId: 'ped', especialistaId: 'A' },
      { id: 'chB', pedidoId: 'ped', especialistaId: 'B' },
    ] as Fila[],
    registroAuditoria: [] as Fila[],
    calificacion: [] as Fila[],
    solicitudCambio: [] as Fila[],
    propuestaVersion: [] as Fila[],
    perfilEspecialista: [] as Fila[],
    especialistaCategoria: ESPECIALISTAS.map((e) => ({
      especialista: { usuarioId: e },
      categoriaId: 'carp',
    })) as Fila[],
  };
  type Tabla = keyof typeof db;
  const conRelaciones = (t: Tabla, f: Fila): Fila =>
    t === 'propuesta'
      ? {
          ...f,
          pedido: db.pedido.find((p) => p.id === f.pedidoId),
          especialista: db.usuario.find((u) => u.id === f.especialistaId),
        }
      : t === 'pedido'
        ? { ...f, categoria: { id: 'carp' }, cliente: { activo: true } }
        : f;
  let n = 0;
  const modelo = (t: Tabla) => {
    const buscar = (where?: Fila) =>
      db[t].filter((f) => CUMPLE(conRelaciones(t, f), where));
    const ver = (f?: Fila) => Promise.resolve(f ? conRelaciones(t, f) : null);
    const escribir = ({ where, data }: Fila) =>
      buscar(where as Fila).map((f) => {
        for (const [k, v] of Object.entries(data as Fila))
          f[k] = v?.increment ? f[k] + v.increment : v;
        return f;
      });
    return {
      findUnique: ({ where }: Fila) => ver(buscar(where as Fila)[0]),
      findFirst: ({ where }: Fila) => ver(buscar(where as Fila)[0]),
      findMany: ({ where }: Fila) =>
        Promise.resolve(
          buscar(where as Fila).map((f) => conRelaciones(t, f)),
        ),
      count: ({ where }: Fila) => Promise.resolve(buscar(where as Fila).length),
      updateMany: (a: Fila) => Promise.resolve({ count: escribir(a).length }),
      updateManyAndReturn: (a: Fila) =>
        Promise.resolve(escribir(a).map((f) => ({ ...f }))),
      create: ({ data }: Fila) => {
        const f = {
          id: `${t}${++n}`,
          ...(t === 'propuesta' && {
            estado: 'PENDIENTE',
            desenlace: null,
            rechazoAutomatico: false,
            version: 1,
            createdAt: new Date(),
          }),
          ...data,
        };
        db[t].push(f);
        return Promise.resolve(f);
      },
    };
  };
  const tx: Fila = {
    $queryRaw: () =>
      Promise.resolve(db.pedido.filter((p) => p.estado === 'ABIERTO')),
  };
  for (const t of Object.keys(db) as Tabla[]) tx[t] = modelo(t);
  let cola: Promise<unknown> = Promise.resolve();
  const prisma = {
    ...tx,
    $transaction: (fn: (t: unknown) => Promise<unknown>) => {
      const corrida = cola.then(async () => {
        const antes = structuredClone(db);
        try {
          return await fn(tx);
        } catch (e) {
          Object.assign(db, antes);
          throw e;
        }
      });
      cola = corrida.catch(() => undefined);
      return corrida;
    },
  } as unknown as PrismaService;

  const notify = jest.fn().mockResolvedValue(undefined);
  const notifications = { notify } as unknown as NotificationsService;
  return {
    db,
    prisma,
    notify,
    orders: new OrdersService(prisma, notifications),
    proposals: new ProposalsService(prisma, notifications),
    resenas: new CalificacionesService(prisma, notifications),
    prop: (id: string) => db.propuesta.find((p) => p.id === id)!,
    estados: () =>
      ESPECIALISTAS.map((e) => db.propuesta.find((p) => p.id === `p${e}`)!)
        .map((p) => `${p.especialistaId}:${p.estado}`)
        .join(' '),
    avisos: (tipo: string) =>
      notify.mock.calls.filter(([, d]) => d.tipo === tipo),
    ultimoRegistro: () => db.registroAuditoria.at(-1)!,
  };
}

/** D rechazada a mano y A aceptada: B y C quedan rechazadas automáticas. */
async function enProgreso() {
  const m = armar();
  await m.proposals.update('pD', 'cli', Rol.CLIENTE, { estado: 'RECHAZADA' });
  await m.proposals.accept('pA', 'cli');
  m.notify.mockClear();
  return m;
}

describe('Tanda N: rechazo automático en accept()', () => {
  it('marca las rechazadas al aceptar otra, no la rechazada a mano', async () => {
    const m = await enProgreso();
    expect(m.estados()).toBe('A:ACEPTADA B:RECHAZADA C:RECHAZADA D:RECHAZADA');
    expect(
      ['pA', 'pB', 'pC', 'pD'].map((p) => m.prop(p).rechazoAutomatico),
    ).toEqual([false, true, true, false]);
  });
});

describe('Tanda N: el cliente desiste (reabrir)', () => {
  it('reabre el pedido, cierra la aceptada con desenlace y revive solo las automáticas', async () => {
    const m = await enProgreso();

    await expect(m.orders.reabrir('ped', 'cli', 'Se demora')).resolves.toEqual({
      estado: 'ABIERTO',
    });

    expect(m.db.pedido[0].estado).toBe('ABIERTO');
    expect(m.estados()).toBe('A:CANCELADA B:PENDIENTE C:PENDIENTE D:RECHAZADA');
    expect(m.prop('pA')).toMatchObject({
      desenlace: 'CANCELADO_POR_CLIENTE',
      desenlaceEn: expect.any(Date),
    });
    // Misma versión y precio, sin PropuestaVersion nueva y sin la marca.
    expect(m.prop('pB')).toMatchObject({
      version: 1,
      precioOferta: 1001,
      rechazoAutomatico: false,
    });
    expect(m.db.propuestaVersion).toHaveLength(0);
  });

  it('registra PROPUESTA_DESISTIDA con los ids y sin el texto del motivo', async () => {
    const m = await enProgreso();
    await m.orders.reabrir('ped', 'cli', 'Se demora');
    expect(m.ultimoRegistro()).toMatchObject({
      actorId: 'cli',
      accion: 'PROPUESTA_DESISTIDA',
      entidad: 'PROPUESTA',
      entidadId: 'pA',
      pedidoId: 'ped',
      metadata: {
        especialistaId: 'A',
        desenlace: 'CANCELADO_POR_CLIENTE',
        conMotivo: true,
        propuestasRevividas: ['pB', 'pC'],
        especialistasRevividos: ['B', 'C'],
      },
    });
    expect(JSON.stringify(m.ultimoRegistro())).not.toContain('demora');
  });

  it('avisa al desplazado y a cada revivido, con su chat si lo tiene', async () => {
    const m = await enProgreso();
    await m.orders.reabrir('ped', 'cli', 'Se demora');
    const contenido =
      'El pedido "Mesa" volvió a estar abierto y tu propuesta está otra vez en evaluación.';
    expect(m.notify.mock.calls).toEqual([
      [
        'A',
        {
          tipo: 'PROPUESTA_DESISTIDA',
          contenido:
            'El cliente desistió de tu propuesta en "Mesa". Motivo: "Se demora". Podés dejar una reseña desde el chat.',
          pedidoId: 'ped',
          chatId: 'chA',
        },
        'cli',
      ],
      [
        'B',
        {
          tipo: 'PROPUESTA_REVIVIDA',
          contenido,
          pedidoId: 'ped',
          chatId: 'chB',
        },
        'cli',
      ],
      [
        'C',
        {
          tipo: 'PROPUESTA_REVIVIDA',
          contenido,
          pedidoId: 'ped',
          chatId: undefined,
        },
        'cli',
      ],
    ]);
  });

  it('si falla la lectura de chats después del commit, responde bien y avisa igual', async () => {
    const m = await enProgreso();
    (m.prisma as unknown as Fila).chat = {
      findMany: () => Promise.reject(new Error('base caída')),
    };
    await expect(m.orders.reabrir('ped', 'cli', 'x')).resolves.toEqual({
      estado: 'ABIERTO',
    });
    expect(m.avisos('PROPUESTA_REVIVIDA')).toHaveLength(2);
  });

  it('errores: inexistente 404, ajeno 403, no EN_PROGRESO 409; sin escribir', async () => {
    const m = armar();
    await expect(m.orders.reabrir('no', 'cli', 'x')).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(m.orders.reabrir('ped', 'otro', 'x')).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    const e = await m.orders.reabrir('ped', 'cli', 'x').catch((x) => x);
    expect(e).toBeInstanceOf(ConflictException);
    expect(e.getResponse()).toMatchObject({ code: 'PEDIDO_NO_EN_PROGRESO' });
    expect(m.db.registroAuditoria).toHaveLength(0);
    expect(m.notify).not.toHaveBeenCalled();
  });

  it('sin una propuesta ACEPTADA: 409 y el pedido no cambia (rollback)', async () => {
    const m = await enProgreso();
    m.prop('pA').estado = 'RETIRADA';
    await expect(m.orders.reabrir('ped', 'cli', 'x')).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(m.db.pedido[0].estado).toBe('EN_PROGRESO');
  });

  it('el endpoint es solo para CLIENTE (especialista y admin: 403 del RolesGuard)', () => {
    expect(
      new Reflector().get(ROLES_KEY, OrdersController.prototype.reabrir),
    ).toEqual([Rol.CLIENTE]);
  });

  it.each([
    ['sin motivo', {}, false],
    ['vacío', { motivo: '   ' }, false],
    ['no es texto', { motivo: 5 }, false],
    ['501 caracteres', { motivo: 'x'.repeat(501) }, false],
    ['500 caracteres', { motivo: 'x'.repeat(500) }, true],
  ])('motivo %s', async (_n, body, ok) => {
    const errores = await validate(plainToInstance(ReabrirOrderDto, body));
    expect(errores.length === 0).toBe(ok);
  });
});

describe('Tanda N: el especialista cancela el trabajo', () => {
  it('como antes, y además revive las automáticas, con aviso y auditoría', async () => {
    const m = await enProgreso();

    await m.orders.cancel('ped', 'A', Rol.ESPECIALISTA, 'No llego');

    expect(m.db.pedido[0].estado).toBe('ABIERTO');
    expect(m.estados()).toBe('A:RETIRADA B:PENDIENTE C:PENDIENTE D:RECHAZADA');
    expect(m.prop('pA').desenlace).toBe('ESPECIALISTA_SE_RETIRO');
    expect(m.ultimoRegistro()).toMatchObject({
      accion: 'TRABAJO_ABANDONADO',
      metadata: {
        propuestasRevividas: ['pB', 'pC'],
        especialistasRevividos: ['B', 'C'],
      },
    });
    expect(m.avisos('PEDIDO_CANCELADO').map(([a]) => a)).toEqual(['cli']);
    expect(m.avisos('PROPUESTA_REVIVIDA').map(([a]) => a)).toEqual(['B', 'C']);
  });

  it('el cliente que CANCELA el pedido no revive nada (es definitivo)', async () => {
    const m = await enProgreso();
    await m.orders.cancel('ped', 'cli', Rol.CLIENTE, 'Ya no lo necesito');
    expect(m.estados()).toBe('A:CANCELADA B:RECHAZADA C:RECHAZADA D:RECHAZADA');
  });
});

describe('Tanda N: simultáneos, gana uno solo', () => {
  const RIVALES = {
    finalizar: (m: Awaited<ReturnType<typeof enProgreso>>) =>
      m.orders.finalizar('ped', 'cli', { puntuacion: 5, comentario: 'Bien' }),
    'cancelar trabajo': (m: Awaited<ReturnType<typeof enProgreso>>) =>
      m.orders.cancel('ped', 'A', Rol.ESPECIALISTA, 'No llego'),
    'desistir otra vez': (m: Awaited<ReturnType<typeof enProgreso>>) =>
      m.orders.reabrir('ped', 'cli', 'Se demora'),
  };
  it.each(
    Object.entries(RIVALES).flatMap(([n, f]) => [
      [n, 'desistir primero', f, true] as const,
      [n, 'desistir segundo', f, false] as const,
    ]),
  )('desistir y %s (%s)', async (_n, _o, rival, primero) => {
    const m = await enProgreso();
    const antes = m.db.registroAuditoria.length;
    const desistir = () => m.orders.reabrir('ped', 'cli', 'Se demora');
    const r = await Promise.allSettled(
      primero ? [desistir(), rival(m)] : [rival(m), desistir()],
    );

    const perdio = r.filter((x) => x.status === 'rejected');
    expect(perdio).toHaveLength(1);
    expect(perdio[0].reason).toBeInstanceOf(ConflictException);
    const acciones = m.db.registroAuditoria.slice(antes).map((x) => x.accion);
    expect(acciones.filter((a) => a !== 'RESENA_CREADA')).toHaveLength(1);
    // El estado final es coherente con el que ganó.
    expect([m.db.pedido[0].estado, m.prop('pB').estado]).toEqual(
      acciones[0] === 'PEDIDO_FINALIZADO'
        ? ['FINALIZADO', 'RECHAZADA']
        : ['ABIERTO', 'PENDIENTE'],
    );
  });
});

describe('Tanda N: ciclo y casos borde', () => {
  it('aceptar A → desistir → aceptar B → B cancela el trabajo → C pendiente', async () => {
    const m = await enProgreso();
    await m.orders.reabrir('ped', 'cli', 'Se demora');
    expect(m.estados()).toBe('A:CANCELADA B:PENDIENTE C:PENDIENTE D:RECHAZADA');

    await m.proposals.accept('pB', 'cli');
    expect(m.estados()).toBe('A:CANCELADA B:ACEPTADA C:RECHAZADA D:RECHAZADA');
    expect(m.prop('pC').rechazoAutomatico).toBe(true);

    await m.orders.cancel('ped', 'B', Rol.ESPECIALISTA, 'No llego');
    expect(m.estados()).toBe('A:CANCELADA B:RETIRADA C:PENDIENTE D:RECHAZADA');
  });

  it('una revivida que después se rechaza a mano no vuelve a revivir', async () => {
    const m = await enProgreso();
    await m.orders.reabrir('ped', 'cli', 'x');
    await m.proposals.update('pB', 'cli', Rol.CLIENTE, { estado: 'RECHAZADA' });
    await m.proposals.accept('pC', 'cli');
    await m.orders.reabrir('ped', 'cli', 'x');
    expect(m.prop('pB').estado).toBe('RECHAZADA');
  });

  it('especialista desactivado: no revive, conserva la marca y vuelve en la próxima reapertura', async () => {
    const m = await enProgreso();
    const b = m.db.usuario.find((u) => u.id === 'B')!;
    b.activo = false;
    await m.orders.reabrir('ped', 'cli', 'x');
    expect(m.prop('pB')).toMatchObject({
      estado: 'RECHAZADA',
      rechazoAutomatico: true,
    });
    expect(m.avisos('PROPUESTA_REVIVIDA').map(([a]) => a)).toEqual(['C']);

    b.activo = true;
    await m.proposals.accept('pC', 'cli');
    await m.orders.reabrir('ped', 'cli', 'x');
    expect(m.prop('pB').estado).toBe('PENDIENTE');
  });

  it('especialista que ya no tiene el oficio: revive igual', async () => {
    const m = await enProgreso();
    m.db.especialistaCategoria.length = 0;
    await m.orders.reabrir('ped', 'cli', 'x');
    expect(m.prop('pB').estado).toBe('PENDIENTE');
  });

  it('reseñas en las dos direcciones con "Cancelado por el cliente"', async () => {
    const m = await enProgreso();
    await m.orders.reabrir('ped', 'cli', 'x');
    const dto = { propuestaId: 'pA', puntuacion: 4 };
    await m.resenas.crear('cli', Rol.CLIENTE, dto as never);
    await m.resenas.crear('A', Rol.ESPECIALISTA, dto as never);
    expect(m.db.calificacion.map((c) => [c.direccion, c.desenlace])).toEqual([
      ['CLIENTE_A_ESPECIALISTA', 'CANCELADO_POR_CLIENTE'],
      ['ESPECIALISTA_A_CLIENTE', 'CANCELADO_POR_CLIENTE'],
    ]);
  });

  it('el cupo no cambia para nadie y el desplazado puede volver a proponer', async () => {
    const m = await enProgreso();
    const usadas = () =>
      Promise.all(
        ESPECIALISTAS.map(
          async (e) => (await calcularCupo(m.prisma, e)).usadas,
        ),
      );
    const antes = await usadas();
    await m.orders.reabrir('ped', 'cli', 'x');
    expect(await usadas()).toEqual(antes);

    const dto = { orderId: 'ped', precio: 900, mensaje: 'Otra' };
    const nueva = await m.proposals.create(dto, 'A');
    expect(nueva).toMatchObject({ estado: 'PENDIENTE', precioOferta: 900 });
    // El revivido ya tiene su propuesta en juego: no puede mandar otra.
    await expect(m.proposals.create(dto, 'B')).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('chats: el del revivido se reabre y el del desplazado sigue abierto', async () => {
    const m = await enProgreso();
    const cerrado = (p: string) =>
      chatCerrado(m.prop(p) as never, m.db.pedido[0].estado as never);
    expect([cerrado('pA'), cerrado('pB')]).toEqual([false, true]);
    await m.orders.reabrir('ped', 'cli', 'x');
    expect([cerrado('pA'), cerrado('pB')]).toEqual([false, false]);
  });
});

// Tanda N2: aceptar solo la versión que el cliente vio.
describe('Tanda N2: versionVista al aceptar', () => {
  const codigo = (e: { getResponse: () => unknown }) => e.getResponse();

  it('con la versión vigente: igual que siempre, y la auditoría lleva la versión', async () => {
    const m = armar();
    await m.proposals.update('pA', 'A', Rol.ESPECIALISTA, { precio: 1500 });
    await m.proposals.accept('pA', 'cli', 2);

    expect(m.db.pedido[0].estado).toBe('EN_PROGRESO');
    expect(m.estados()).toBe('A:ACEPTADA B:RECHAZADA C:RECHAZADA D:RECHAZADA');
    expect(m.prop('pB').rechazoAutomatico).toBe(true);
    expect(
      chatCerrado(m.prop('pB') as never, m.db.pedido[0].estado as never),
    ).toBe(true);
    expect(m.ultimoRegistro()).toMatchObject({
      accion: 'PROPUESTA_ACEPTADA',
      metadata: { version: 2, precio: 1500 },
    });
    expect(m.avisos('PROPUESTA_ACEPTADA')).toHaveLength(1);
    expect(m.avisos('PROPUESTA_RECHAZADA')).toHaveLength(1);
  });

  it('con una versión vieja: 409 con los datos vigentes y no cambia nada', async () => {
    const m = armar();
    await m.proposals.update('pA', 'A', Rol.ESPECIALISTA, {
      precio: 1500,
      mensaje: 'Con materiales',
    });
    m.notify.mockClear();
    const antes = structuredClone(m.db);

    const e = await m.proposals.accept('pA', 'cli', 1).catch((x) => x);

    expect(codigo(e)).toEqual({
      statusCode: 409,
      code: 'PROPUESTA_ACTUALIZADA',
      message:
        'El especialista actualizó esta propuesta. Revisá los cambios antes de aceptarla.',
      propuesta: { version: 2, precio: 1500, mensaje: 'Con materiales' },
    });
    expect(m.db).toEqual(antes);
    expect(m.notify).not.toHaveBeenCalled();
  });

  it('sin versionVista: se acepta como antes (transitorio hasta N2-02)', async () => {
    const m = armar();
    await m.proposals.update('pA', 'A', Rol.ESPECIALISTA, { precio: 1500 });
    await m.proposals.accept('pA', 'cli');
    expect(m.prop('pA').estado).toBe('ACEPTADA');
  });

  it('versión vieja de una que ya no está PENDIENTE: el error de siempre', async () => {
    const m = await enProgreso();
    const e = await m.proposals.accept('pB', 'cli', 9).catch((x) => x);
    expect(e.getStatus()).toBe(400);
    expect(e.message).toBe('La propuesta ya fue procesada');
  });

  it('ciclo con la N: desistir, el revivido edita a v2, v1 da 409 y v2 se acepta', async () => {
    const m = await enProgreso();
    await m.orders.reabrir('ped', 'cli', 'x');
    expect(m.prop('pB').version).toBe(1); // revivir no cambia la versión
    await m.proposals.update('pB', 'B', Rol.ESPECIALISTA, { precio: 1200 });

    const e = await m.proposals.accept('pB', 'cli', 1).catch((x) => x);
    expect(codigo(e)).toMatchObject({
      code: 'PROPUESTA_ACTUALIZADA',
      propuesta: { version: 2, precio: 1200 },
    });
    expect(m.db.pedido[0].estado).toBe('ABIERTO');

    await m.proposals.accept('pB', 'cli', 2);
    expect(m.estados()).toBe('A:CANCELADA B:ACEPTADA C:RECHAZADA D:RECHAZADA');
  });
});
