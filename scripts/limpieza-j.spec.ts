import {
  ADMIN_EMAIL,
  AUDITORIA_HUERFANA,
  Conteos,
  NOTIF_DE_BORRADOS,
  NOTIF_HUERFANA,
  SQL_ENTIDADES,
  TABLAS,
  coincideLike,
  elegirBackup,
  emailsDeJuego,
  parsearArgs,
  planCloudinary,
  sentencias,
  validarPatron,
  verificarDespues,
} from './limpieza-j.lib';

const conteos = (v: number, extra: Partial<Conteos> = {}): Conteos =>
  ({ ...Object.fromEntries(TABLAS.map((t) => [t, v])), ...extra }) as Conteos;

describe('parsearArgs', () => {
  it('por defecto es dry run del modo total', () => {
    const o = parsearArgs([]);
    expect(o).toMatchObject({ modo: 'total', aplicar: false, esperados: null });
  });

  it('--aplicar exige --esperados (salvo auditoria)', () => {
    expect(() => parsearArgs(['--aplicar'])).toThrow(/--esperados/);
    expect(parsearArgs(['--aplicar', '--esperados', '78']).esperados).toBe(78);
    expect(parsearArgs(['--modo', 'auditoria', '--aplicar']).aplicar).toBe(
      true,
    );
  });

  it('filtrado necesita exactamente uno de --patron o --juego-archivo', () => {
    expect(() => parsearArgs(['--modo', 'filtrado'])).toThrow(
      /--patron o --juego-archivo/,
    );
    expect(() =>
      parsearArgs([
        '--modo',
        'filtrado',
        '--patron',
        '%@prueba.test',
        '--juego-archivo',
        'x.json',
      ]),
    ).toThrow();
    expect(
      parsearArgs(['--modo', 'filtrado', '--patron', '%@prueba.test']).patron,
    ).toBe('%@prueba.test');
  });

  it('las opciones del filtrado no valen en otros modos', () => {
    expect(() => parsearArgs(['--patron', '%@prueba.test'])).toThrow(
      /solo del modo filtrado/,
    );
    expect(() => parsearArgs(['--purgar-auditoria'])).toThrow(
      /solo del modo filtrado/,
    );
  });

  it('--purgar-auditoria-de-borrados: solo en filtrado y no junto con la purga total', () => {
    const base = ['--modo', 'filtrado', '--patron', '%@prueba.test'];
    expect(
      parsearArgs([...base, '--purgar-auditoria-de-borrados']),
    ).toMatchObject({
      purgarAuditoriaDeBorrados: true,
      purgarAuditoria: false,
    });
    expect(() => parsearArgs(['--purgar-auditoria-de-borrados'])).toThrow(
      /solo del modo filtrado/,
    );
    expect(() =>
      parsearArgs([
        ...base,
        '--purgar-auditoria-de-borrados',
        '--purgar-auditoria',
      ]),
    ).toThrow(/no van juntos/);
  });

  it('huerfanos: dry run por defecto, --aplicar exige --esperados y no acepta filtros', () => {
    expect(parsearArgs(['--modo', 'huerfanos']).aplicar).toBe(false);
    expect(() => parsearArgs(['--modo', 'huerfanos', '--aplicar'])).toThrow(
      /--esperados/,
    );
    expect(() =>
      parsearArgs(['--modo', 'huerfanos', '--patron', '%@prueba.test']),
    ).toThrow(/solo del modo filtrado/);
  });

  it('rechaza argumentos y modos desconocidos', () => {
    expect(() => parsearArgs(['--borrar-todo'])).toThrow(/desconocido/);
    expect(() => parsearArgs(['--modo', 'nuclear'])).toThrow(
      /Modo desconocido/,
    );
    expect(() => parsearArgs(['--esperados'])).toThrow(/Falta el valor/);
  });
});

describe('patrones', () => {
  it('LIKE con % y _ sin distinguir mayúsculas', () => {
    expect(coincideLike('natali.ensayo1@prueba.test', '%@prueba.test')).toBe(
      true,
    );
    expect(
      coincideLike('Natali.Ensayo1@Prueba.Test', '%.ensayo1@prueba.test'),
    ).toBe(true);
    expect(coincideLike('natali@demo.test', '%@prueba.test')).toBe(false);
    expect(coincideLike('xprueba.test', '%@prueba.test')).toBe(false);
  });

  it('el patrón tiene que fijar el dominio y nunca puede incluir al admin', () => {
    expect(() => validarPatron('%')).toThrow(/Patrón inválido/);
    expect(() => validarPatron('%@%')).toThrow(/Patrón inválido/);
    expect(() => validarPatron('%@prueba.%')).toThrow(/Patrón inválido/);
    expect(() => validarPatron('%@michamba.com')).toThrow(/admin/);
    expect(() => validarPatron('admin@michamba.com')).toThrow(/admin/);
    expect(() => validarPatron('%@prueba.test')).not.toThrow();
  });
});

describe('sentencias', () => {
  it('total: válvula primero, pedidos antes que usuarios y el admin se salva', () => {
    const s = sentencias({
      modo: 'total',
      purgarAuditoria: false,
      notifAdmin: false,
    }).map((x) => x.sql);
    expect(s[0]).toMatch(/SET LOCAL michamba\.purga_auditoria = 'on'/);
    expect(s.indexOf('DELETE FROM pedidos')).toBeLessThan(
      s.findIndex((x) => x.startsWith('DELETE FROM usuarios')),
    );
    expect(s.find((x) => x.startsWith('DELETE FROM usuarios'))).toContain(
      `email <> '${ADMIN_EMAIL}'`,
    );
    expect(s[s.length - 1]).toBe('DELETE FROM registros_auditoria');
    expect(s.join('\n')).not.toMatch(/UPDATE|TRUNCATE|categorias|DROP/i);
  });

  it('filtrado: todo lo RESTRICT hacia usuarios se borra antes que los usuarios', () => {
    const s = sentencias({
      modo: 'filtrado',
      purgarAuditoria: false,
      notifAdmin: false,
    });
    const iUsuarios = s.findIndex((x) =>
      x.sql.startsWith('DELETE FROM usuarios'),
    );
    for (const tabla of [
      'pedidos',
      'calificaciones',
      'chats',
      'mensajes',
      'propuestas',
      'reclamos',
      'resenas',
    ]) {
      const i = s.findIndex((x) => x.sql.startsWith(`DELETE FROM ${tabla} `));
      expect(i).toBeGreaterThanOrEqual(0);
      expect(i).toBeLessThan(iUsuarios);
    }
    expect(
      s.every((x) => !x.sql.startsWith('DELETE FROM registros_auditoria')),
    ).toBe(true);
    expect(s.some((x) => x.sql.startsWith('SET LOCAL'))).toBe(false);
    expect(
      s.filter((x) => x.conIds).every((x) => x.sql.includes('$1::text[]')),
    ).toBe(true);
  });

  it('filtrado con purga y notificaciones del admin: válvula al principio y auditoría al final', () => {
    const s = sentencias({
      modo: 'filtrado',
      purgarAuditoria: true,
      notifAdmin: true,
    }).map((x) => x.sql);
    expect(s[0]).toMatch(/^SET LOCAL/);
    expect(s[s.length - 1]).toBe('DELETE FROM registros_auditoria');
    expect(s.some((x) => x.includes(`rol = 'ADMIN'`))).toBe(true);
  });

  it('filtrado con auditoría de los borrados: válvula al principio, DELETE con WHERE al final', () => {
    const s = sentencias({
      modo: 'filtrado',
      purgarAuditoria: false,
      purgarAuditoriaDeBorrados: true,
      notifAdmin: false,
    });
    expect(s[0].sql).toMatch(/^SET LOCAL/);
    const ultima = s[s.length - 1];
    expect(ultima).toMatchObject({ conIds: true, conEntidades: true });
    expect(ultima.sql).toMatch(/^DELETE FROM registros_auditoria WHERE /);
    expect(ultima.sql).toContain('"actorId" = ANY($1::text[])');
    expect(ultima.sql).toContain('"pedidoId" = ANY($2::text[])');
    expect(ultima.sql).toContain('"entidadId" = ANY($2::text[])');
    expect(s.map((x) => x.sql)).not.toContain(
      'DELETE FROM registros_auditoria',
    );
  });

  it('filtrado: los avisos a terceros se borran antes que los pedidos y la auditoría', () => {
    const s = sentencias({
      modo: 'filtrado',
      purgarAuditoria: false,
      purgarAuditoriaDeBorrados: true,
      notifAdmin: false,
    }).map((x) => x.sql);
    const i = s.findIndex((x) => x.includes(NOTIF_DE_BORRADOS));
    expect(i).toBeGreaterThan(0);
    expect(i).toBeLessThan(
      s.findIndex((x) => x.startsWith('DELETE FROM pedidos')),
    );
    for (const t of [
      'PROPUESTA_NUEVA',
      'SOLICITUD_NUEVA',
      'PREMIUM_CANCELADO',
      'PREMIUM_REANUDADO',
    ])
      expect(NOTIF_DE_BORRADOS).toContain(`'${t}'`);
  });

  it('SQL_ENTIDADES cubre todas las entidades de lo que se borra', () => {
    for (const t of [
      'pedidos',
      'propuestas',
      'chats',
      'mensajes',
      'reportes',
      'calificaciones',
      'fotos',
      'adjuntos_verificacion',
      'solicitudes_cambio',
    ])
      expect(SQL_ENTIDADES).toContain(`SELECT id FROM ${t} WHERE`);
  });

  it('huerfanos: válvula, notificaciones y auditoría, siempre con WHERE', () => {
    const s = sentencias({
      modo: 'huerfanos',
      purgarAuditoria: false,
      notifAdmin: false,
    });
    expect(s.map((x) => x.sql)).toEqual([
      `SET LOCAL michamba.purga_auditoria = 'on'`,
      `DELETE FROM notificaciones n WHERE ${NOTIF_HUERFANA}`,
      `DELETE FROM registros_auditoria a WHERE ${AUDITORIA_HUERFANA}`,
    ]);
    expect(s.every((x) => !x.conIds)).toBe(true);
    // Actor null (sistema) no es huérfano.
    expect(AUDITORIA_HUERFANA).toContain('a."actorId" IS NOT NULL AND');
    expect(AUDITORIA_HUERFANA).toContain(`a.metadata->>'solicitanteId'`);
  });

  it('auditoria: solo la válvula y el DELETE', () => {
    expect(
      sentencias({
        modo: 'auditoria',
        purgarAuditoria: false,
        notifAdmin: false,
      }).map((x) => x.sql),
    ).toEqual([
      `SET LOCAL michamba.purga_auditoria = 'on'`,
      'DELETE FROM registros_auditoria',
    ]);
  });
});

describe('planCloudinary', () => {
  const datos = {
    fotosPedido: ['michamba/pedidos/p1/a'],
    fotosPerfil: ['michamba/fotos/u1'],
    adjuntos: [
      { publicId: 'michamba/verificaciones/u1/d', resourceType: 'image' },
    ],
    pedidoIds: ['p1'],
    usuarioIds: ['u1'],
  };

  it('por publicId con el tipo correcto (adjuntos authenticated)', () => {
    const { porId } = planCloudinary('total', datos);
    expect(porId).toEqual([
      {
        publicId: 'michamba/pedidos/p1/a',
        type: 'upload',
        resourceType: 'image',
      },
      { publicId: 'michamba/fotos/u1', type: 'upload', resourceType: 'image' },
      {
        publicId: 'michamba/verificaciones/u1/d',
        type: 'authenticated',
        resourceType: 'image',
      },
    ]);
  });

  it('total barre los tres prefijos de la app y nunca samples/', () => {
    const p = planCloudinary('total', datos).prefijos.map(
      (x) => `${x.type}:${x.prefijo}`,
    );
    expect(p).toEqual([
      'upload:michamba/pedidos/',
      'upload:michamba/fotos/',
      'authenticated:michamba/verificaciones/',
    ]);
  });

  it('filtrado solo barre las carpetas de lo que se borra', () => {
    const p = planCloudinary('filtrado', datos).prefijos.map((x) => x.prefijo);
    expect(p).toEqual([
      'michamba/pedidos/p1/',
      'michamba/fotos/u1',
      'michamba/verificaciones/u1/',
    ]);
  });

  it.each(['auditoria', 'huerfanos'] as const)('%s no toca Cloudinary', (m) => {
    expect(planCloudinary(m, datos)).toEqual({
      porId: [],
      prefijos: [],
    });
  });
});

describe('verificarDespues', () => {
  const extra = {
    borrados: 78,
    quedanFiltrados: 0,
    adminQueda: true,
    purgarAuditoria: false,
  };

  it('total: OK con 1 usuario, 14 categorías y el resto en 0', () => {
    const despues = conteos(0, { usuarios: 1, categorias: 14 });
    expect(
      verificarDespues(
        'total',
        conteos(50, { categorias: 14 }),
        despues,
        extra,
      ),
    ).toEqual([]);
  });

  it('total: marca lo que quedó y si el admin no está', () => {
    const despues = conteos(0, { usuarios: 1, categorias: 14, fotos: 2 });
    expect(
      verificarDespues('total', conteos(50, { categorias: 14 }), despues, {
        ...extra,
        adminQueda: false,
      }),
    ).toEqual(['el admin del seed no quedó', 'fotos: 2 (esperado 0)']);
  });

  it('filtrado: usuarios = antes - borrados, sin restos del filtro y auditoría intacta salvo purga', () => {
    const antes = conteos(100);
    expect(
      verificarDespues(
        'filtrado',
        antes,
        conteos(60, {
          usuarios: 22,
          categorias: 100,
          registros_auditoria: 100,
        }),
        extra,
      ),
    ).toEqual([]);
    expect(
      verificarDespues(
        'filtrado',
        antes,
        conteos(60, { usuarios: 22, categorias: 100, registros_auditoria: 0 }),
        {
          ...extra,
          purgarAuditoria: true,
        },
      ),
    ).toEqual([]);
    expect(
      verificarDespues(
        'filtrado',
        antes,
        conteos(60, { usuarios: 23, categorias: 100 }),
        { ...extra, quedanFiltrados: 1 },
      ),
    ).toEqual([
      'usuarios: 23 (esperado 22)',
      'quedan 1 usuarios del filtro',
      'registros_auditoria: 60 (esperado 100)',
    ]);
  });

  it('filtrado con auditoría de los borrados: antes − seleccionados y nada que apunte a lo borrado', () => {
    const antes = conteos(100);
    const despues = conteos(60, {
      usuarios: 22,
      categorias: 100,
      registros_auditoria: 30,
    });
    const con = (seleccionados: number, quedan: number, notif = 0) =>
      verificarDespues('filtrado', antes, despues, {
        ...extra,
        auditoria: { seleccionados, quedan },
        notificaciones: { seleccionadas: 5, quedan: notif },
      });
    expect(con(70, 0)).toEqual([]);
    expect(con(69, 0)).toEqual(['registros_auditoria: 30 (esperado 31)']);
    expect(con(70, 2, 1)).toEqual([
      'quedan 2 registros de auditoría que apuntan a lo borrado',
      'quedan 1 notificaciones de lo borrado',
    ]);
  });

  it('huerfanos: solo bajan auditoría y notificaciones, y por lo seleccionado', () => {
    const antes = conteos(50);
    const x = {
      ...extra,
      borrados: 0,
      auditoria: { seleccionados: 28, quedan: 0 },
      notificaciones: { seleccionadas: 4, quedan: 0 },
    };
    const bien = { registros_auditoria: 22, notificaciones: 46 };
    expect(verificarDespues('huerfanos', antes, conteos(50, bien), x)).toEqual(
      [],
    );
    expect(
      verificarDespues(
        'huerfanos',
        antes,
        conteos(50, { ...bien, notificaciones: 45, usuarios: 49 }),
        x,
      ),
    ).toEqual([
      'notificaciones: 45 (esperado 46)',
      'usuarios: 49 (esperado 50)',
    ]);
    expect(() =>
      verificarDespues('huerfanos', antes, conteos(50, bien), extra),
    ).toThrow(/cantidades/);
  });

  it('auditoria: solo cambia registros_auditoria', () => {
    const antes = conteos(10);
    expect(
      verificarDespues(
        'auditoria',
        antes,
        conteos(10, { registros_auditoria: 0 }),
        extra,
      ),
    ).toEqual([]);
    expect(
      verificarDespues(
        'auditoria',
        antes,
        conteos(10, { registros_auditoria: 0, pedidos: 9 }),
        extra,
      ),
    ).toEqual(['pedidos: 9 (esperado 10)']);
  });
});

describe('elegirBackup', () => {
  const ahora = Date.UTC(2026, 11, 13, 15, 0);
  const min = 60_000;

  it('toma el dump más nuevo y exige menos de 2 horas', () => {
    const r = elegirBackup(
      [
        {
          nombre: 'michamba-prod-20261210-2002.dump',
          mtimeMs: ahora - 3 * 24 * 60 * min,
          bytes: 100,
        },
        {
          nombre: 'michamba-prod-20261213-1400.dump',
          mtimeMs: ahora - 60 * min,
          bytes: 100,
        },
        { nombre: 'notas.txt', mtimeMs: ahora, bytes: 5 },
      ],
      ahora,
      120,
    );
    expect(r).toMatchObject({
      ok: true,
      edadMin: 60,
      archivo: { nombre: 'michamba-prod-20261213-1400.dump' },
    });
  });

  it('rechaza viejos, vacíos o inexistentes', () => {
    expect(elegirBackup([], ahora, 120)).toMatchObject({ ok: false });
    expect(
      elegirBackup(
        [
          {
            nombre: 'michamba-prod-20261213-1000.dump',
            mtimeMs: ahora - 300 * min,
            bytes: 9,
          },
        ],
        ahora,
        120,
      ),
    ).toMatchObject({
      ok: false,
      motivo: expect.stringContaining('300 min'),
    });
    expect(
      elegirBackup(
        [
          {
            nombre: 'michamba-prod-20261213-1450.dump',
            mtimeMs: ahora,
            bytes: 0,
          },
        ],
        ahora,
        120,
      ),
    ).toMatchObject({
      ok: false,
      motivo: expect.stringContaining('vacío'),
    });
  });
});

describe('emailsDeJuego', () => {
  it('lee cuentas[].email', () => {
    expect(
      emailsDeJuego({
        cuentas: {
          natali: { email: 'natali@demo.test' },
          alberto: { email: 'alberto@demo.test' },
        },
      }),
    ).toEqual(['natali@demo.test', 'alberto@demo.test']);
  });

  it('rechaza archivos sin cuentas o que incluyan al admin', () => {
    expect(() => emailsDeJuego({})).toThrow(/cuentas/);
    expect(() => emailsDeJuego({ cuentas: {} })).toThrow(/emails/);
    expect(() =>
      emailsDeJuego({ cuentas: { a: { email: ADMIN_EMAIL } } }),
    ).toThrow(/admin/);
  });
});
