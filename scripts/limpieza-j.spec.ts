import {
  ADMIN_EMAIL,
  Conteos,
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
    expect(s.every((x) => !x.sql.includes('registros_auditoria'))).toBe(true);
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

  it('auditoria no toca Cloudinary', () => {
    expect(planCloudinary('auditoria', datos)).toEqual({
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
