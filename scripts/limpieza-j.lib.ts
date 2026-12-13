// Tanda J: lógica pura de la limpieza (sin base ni red), para poder testearla.
// La usa scripts/limpieza-j.ts.

export type Modo = 'total' | 'filtrado' | 'auditoria';

export interface Opciones {
  modo: Modo;
  aplicar: boolean;
  /** filtrado: patrón LIKE de email (ej. %@prueba.test). */
  patron: string | null;
  /** filtrado: archivo ..\demo-juegos\<juego>.json con los emails del juego. */
  juegoArchivo: string | null;
  /** filtrado: también borra todos los registros de auditoría (válvula). */
  purgarAuditoria: boolean;
  /** filtrado: también borra todas las notificaciones del admin. */
  notifAdmin: boolean;
  /** --aplicar exige que coincida con la cantidad de usuarios a borrar del dry run. */
  esperados: number | null;
  backups: string;
  maxEdadBackupMin: number;
}

export const ADMIN_EMAIL = 'admin@michamba.com';
export const BACKUPS_POR_DEFECTO =
  'C:\\Users\\Nieves\\Documents\\michamba-backups';
export const MAX_EDAD_BACKUP_MIN = 120;

/** Las 18 tablas de la app (sin _prisma_migrations), en orden alfabético. */
export const TABLAS = [
  'adjuntos_verificacion',
  'calificaciones',
  'categorias',
  'chats',
  'especialistas_categorias',
  'fotos',
  'mensajes',
  'notificaciones',
  'pedidos',
  'perfiles_especialistas',
  'propuestas',
  'propuestas_versiones',
  'reclamos',
  'registros_auditoria',
  'reportes',
  'resenas',
  'solicitudes_cambio',
  'usuarios',
] as const;
export type Tabla = (typeof TABLAS)[number];
export type Conteos = Record<Tabla, number>;

export function parsearArgs(argv: string[]): Opciones {
  const o: Opciones = {
    modo: 'total',
    aplicar: false,
    patron: null,
    juegoArchivo: null,
    purgarAuditoria: false,
    notifAdmin: false,
    esperados: null,
    backups: BACKUPS_POR_DEFECTO,
    maxEdadBackupMin: MAX_EDAD_BACKUP_MIN,
  };
  const valor = (i: number, flag: string) => {
    const v = argv[i + 1];
    if (v === undefined || v.startsWith('--'))
      throw new Error(`Falta el valor de ${flag}`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '--modo': {
        const m = valor(i++, a);
        if (m !== 'total' && m !== 'filtrado' && m !== 'auditoria') {
          throw new Error(
            `Modo desconocido: ${m} (total | filtrado | auditoria)`,
          );
        }
        o.modo = m;
        break;
      }
      case '--aplicar':
        o.aplicar = true;
        break;
      case '--patron':
        o.patron = valor(i++, a);
        break;
      case '--juego-archivo':
        o.juegoArchivo = valor(i++, a);
        break;
      case '--purgar-auditoria':
        o.purgarAuditoria = true;
        break;
      case '--notif-admin':
        o.notifAdmin = true;
        break;
      case '--esperados': {
        const n = Number(valor(i++, a));
        if (!Number.isInteger(n) || n < 0)
          throw new Error('--esperados tiene que ser un entero >= 0');
        o.esperados = n;
        break;
      }
      case '--backups':
        o.backups = valor(i++, a);
        break;
      default:
        throw new Error(`Argumento desconocido: ${a}`);
    }
  }
  if (o.modo === 'filtrado') {
    if (!o.patron === !o.juegoArchivo) {
      throw new Error(
        'El modo filtrado necesita --patron o --juego-archivo (uno solo)',
      );
    }
    if (o.patron !== null) validarPatron(o.patron);
  } else if (o.patron || o.juegoArchivo || o.notifAdmin || o.purgarAuditoria) {
    throw new Error(
      '--patron, --juego-archivo, --notif-admin y --purgar-auditoria son solo del modo filtrado',
    );
  }
  if (o.aplicar && o.modo !== 'auditoria' && o.esperados === null) {
    throw new Error(
      '--aplicar exige --esperados <n> (la cantidad de usuarios que mostró el dry run)',
    );
  }
  return o;
}

/**
 * Un patrón LIKE de email tiene que fijar un dominio (terminar en @algo.algo
 * sin comodines después de la @), para que nunca pueda tocar al admin del seed.
 */
export function validarPatron(patron: string): void {
  const arroba = patron.lastIndexOf('@');
  const dominio = arroba >= 0 ? patron.slice(arroba + 1) : '';
  if (arroba < 0 || !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(dominio)) {
    throw new Error(
      `Patrón inválido: ${patron} (tiene que terminar en @dominio, sin comodines en el dominio)`,
    );
  }
  if (coincideLike(ADMIN_EMAIL, patron)) {
    throw new Error('El patrón incluye al admin del seed');
  }
}

/** LIKE de Postgres (case-insensitive, como ILIKE), solo % y _. */
export function coincideLike(texto: string, patron: string): boolean {
  const re = patron
    .split('')
    .map((c) =>
      c === '%'
        ? '.*'
        : c === '_'
          ? '.'
          : c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
    )
    .join('');
  return new RegExp(`^${re}$`, 'i').test(texto);
}

export interface Sentencia {
  sql: string;
  /** true si usa $1 = text[] con los ids de usuarios a borrar. */
  conIds: boolean;
  nota: string;
}

/** Las sentencias de borrado, en el orden que respeta las FK RESTRICT de la base. */
export function sentencias(
  o: Pick<Opciones, 'modo' | 'purgarAuditoria' | 'notifAdmin'>,
): Sentencia[] {
  const valvula: Sentencia = {
    sql: `SET LOCAL michamba.purga_auditoria = 'on'`,
    conIds: false,
    nota: 'válvula del trigger (solo DELETE/TRUNCATE; UPDATE sigue prohibido)',
  };
  const auditoria: Sentencia = {
    sql: `DELETE FROM registros_auditoria`,
    conIds: false,
    nota: 'todos los registros de auditoría',
  };
  if (o.modo === 'auditoria') return [valvula, auditoria];

  if (o.modo === 'total') {
    return [
      valvula,
      {
        sql: `DELETE FROM pedidos`,
        conIds: false,
        nota: 'arrastra propuestas, versiones, calificaciones, chats, mensajes, reportes, fotos, reclamos, reseñas y solicitudes de rubro',
      },
      {
        sql: `DELETE FROM usuarios WHERE email <> '${ADMIN_EMAIL}'`,
        conIds: false,
        nota: 'arrastra perfiles, oficios, notificaciones, reportes, solicitudes, adjuntos y fotos',
      },
      {
        sql: `DELETE FROM notificaciones`,
        conIds: false,
        nota: 'las del admin',
      },
      auditoria,
    ];
  }

  // filtrado: $1 = ids de los usuarios a borrar.
  const lista: Sentencia[] = [];
  if (o.purgarAuditoria) lista.push(valvula);
  lista.push(
    {
      sql: `DELETE FROM notificaciones WHERE "pedidoId" IN (SELECT id FROM pedidos WHERE "clienteId" = ANY($1::text[]))
              OR "chatId" IN (SELECT id FROM chats WHERE "clienteId" = ANY($1::text[]) OR "especialistaId" = ANY($1::text[]))`,
      conIds: true,
      nota: 'avisos de otros usuarios que apuntan a pedidos o chats que se borran',
    },
    {
      sql: `DELETE FROM pedidos WHERE "clienteId" = ANY($1::text[])`,
      conIds: true,
      nota: 'pedidos de los borrados (con cascada)',
    },
    {
      sql: `DELETE FROM calificaciones WHERE "clienteId" = ANY($1::text[]) OR "especialistaId" = ANY($1::text[])`,
      conIds: true,
      nota: 'calificaciones en pedidos de otros',
    },
    {
      sql: `DELETE FROM chats WHERE "clienteId" = ANY($1::text[]) OR "especialistaId" = ANY($1::text[])`,
      conIds: true,
      nota: 'chats en pedidos de otros (arrastra mensajes y reportes)',
    },
    {
      sql: `DELETE FROM mensajes WHERE "remitenteId" = ANY($1::text[])`,
      conIds: true,
      nota: 'mensajes sueltos',
    },
    {
      sql: `DELETE FROM propuestas WHERE "especialistaId" = ANY($1::text[])`,
      conIds: true,
      nota: 'propuestas en pedidos de otros (arrastra versiones)',
    },
    {
      sql: `DELETE FROM reclamos WHERE "clienteId" = ANY($1::text[])`,
      conIds: true,
      nota: 'reclamos',
    },
    {
      sql: `DELETE FROM resenas WHERE "autorId" = ANY($1::text[]) OR "destinatarioId" = ANY($1::text[])`,
      conIds: true,
      nota: 'reseñas viejas',
    },
    {
      sql: `DELETE FROM usuarios WHERE id = ANY($1::text[]) AND email <> '${ADMIN_EMAIL}'`,
      conIds: true,
      nota: 'los usuarios (arrastra perfiles, oficios, notificaciones, reportes, solicitudes, adjuntos y fotos)',
    },
  );
  if (o.notifAdmin) {
    lista.push({
      sql: `DELETE FROM notificaciones WHERE "usuarioId" IN (SELECT id FROM usuarios WHERE rol = 'ADMIN')`,
      conIds: false,
      nota: 'todas las notificaciones del admin',
    });
  }
  if (o.purgarAuditoria) lista.push(auditoria);
  return lista;
}

/** Pedidos de usuarios que se quedan con un trabajo aceptado de un especialista que se borra. */
export const SQL_CONFLICTOS = `
  SELECT pe.id, pe.estado::text AS estado, pe.titulo
  FROM pedidos pe JOIN propuestas p ON p."pedidoId" = pe.id
  WHERE p."especialistaId" = ANY($1::text[])
    AND NOT (pe."clienteId" = ANY($1::text[]))
    AND (p.estado = 'ACEPTADA' OR p.desenlace IS NOT NULL)`;

export interface RecursoCloudinary {
  publicId: string;
  type: 'upload' | 'authenticated';
  resourceType: string;
}
export interface Prefijo {
  prefijo: string;
  type: 'upload' | 'authenticated';
  resourceType: 'image';
}

export interface DatosCloudinary {
  fotosPedido: string[];
  fotosPerfil: string[];
  adjuntos: { publicId: string; resourceType: string }[];
  pedidoIds: string[];
  usuarioIds: string[];
}

/**
 * Qué se borra en Cloudinary, ANTES de las filas: por publicId de la base y
 * después por prefijo (huérfanos). En total, los tres prefijos de la app; en
 * filtrado, solo las carpetas de los usuarios y pedidos que se borran (otros
 * juegos comparten los prefijos generales). samples/ nunca se toca.
 */
export function planCloudinary(
  modo: Modo,
  d: DatosCloudinary,
): { porId: RecursoCloudinary[]; prefijos: Prefijo[] } {
  if (modo === 'auditoria') return { porId: [], prefijos: [] };
  const porId: RecursoCloudinary[] = [
    ...d.fotosPedido.map((publicId) => ({
      publicId,
      type: 'upload' as const,
      resourceType: 'image',
    })),
    ...d.fotosPerfil.map((publicId) => ({
      publicId,
      type: 'upload' as const,
      resourceType: 'image',
    })),
    ...d.adjuntos.map((a) => ({
      publicId: a.publicId,
      type: 'authenticated' as const,
      resourceType: a.resourceType,
    })),
  ];
  const prefijos: Prefijo[] =
    modo === 'total'
      ? [
          {
            prefijo: 'michamba/pedidos/',
            type: 'upload',
            resourceType: 'image',
          },
          { prefijo: 'michamba/fotos/', type: 'upload', resourceType: 'image' },
          {
            prefijo: 'michamba/verificaciones/',
            type: 'authenticated',
            resourceType: 'image',
          },
        ]
      : [
          ...d.pedidoIds.map((id) => ({
            prefijo: `michamba/pedidos/${id}/`,
            type: 'upload' as const,
            resourceType: 'image' as const,
          })),
          ...d.usuarioIds.map((id) => ({
            prefijo: `michamba/fotos/${id}`,
            type: 'upload' as const,
            resourceType: 'image' as const,
          })),
          ...d.usuarioIds.map((id) => ({
            prefijo: `michamba/verificaciones/${id}/`,
            type: 'authenticated' as const,
            resourceType: 'image' as const,
          })),
        ];
  for (const p of prefijos) {
    if (
      !p.prefijo.startsWith('michamba/') ||
      p.prefijo.length <= 'michamba/'.length
    ) {
      throw new Error(`Prefijo fuera de michamba/: ${p.prefijo}`);
    }
  }
  return { porId, prefijos };
}

/** Controles después de los DELETE (dentro de la transacción). Devuelve los errores. */
export function verificarDespues(
  modo: Modo,
  antes: Conteos,
  despues: Conteos,
  extra: {
    borrados: number;
    quedanFiltrados: number;
    adminQueda: boolean;
    purgarAuditoria: boolean;
  },
): string[] {
  const errores: string[] = [];
  const igual = (t: Tabla, esperado: number) => {
    if (despues[t] !== esperado)
      errores.push(`${t}: ${despues[t]} (esperado ${esperado})`);
  };
  if (!extra.adminQueda) errores.push('el admin del seed no quedó');
  igual('categorias', antes.categorias);
  if (modo === 'total') {
    igual('usuarios', 1);
    for (const t of TABLAS)
      if (t !== 'usuarios' && t !== 'categorias') igual(t, 0);
  } else if (modo === 'auditoria') {
    igual('registros_auditoria', 0);
    for (const t of TABLAS) if (t !== 'registros_auditoria') igual(t, antes[t]);
  } else {
    igual('usuarios', antes.usuarios - extra.borrados);
    if (extra.quedanFiltrados !== 0)
      errores.push(`quedan ${extra.quedanFiltrados} usuarios del filtro`);
    if (extra.purgarAuditoria) igual('registros_auditoria', 0);
    else igual('registros_auditoria', antes.registros_auditoria);
  }
  return errores;
}

export interface ArchivoBackup {
  nombre: string;
  mtimeMs: number;
  bytes: number;
}

/** El dump más nuevo (michamba-prod-*.dump) tiene que tener menos de maxMin minutos y no estar vacío. */
export function elegirBackup(
  archivos: ArchivoBackup[],
  ahoraMs: number,
  maxMin: number,
):
  | { ok: true; archivo: ArchivoBackup; edadMin: number }
  | { ok: false; motivo: string } {
  const dumps = archivos
    .filter((a) => /^michamba-prod-\d{8}-\d{4}\.dump$/.test(a.nombre))
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  if (dumps.length === 0)
    return {
      ok: false,
      motivo: 'no hay ningún michamba-prod-AAAAMMDD-HHMM.dump',
    };
  const [ultimo] = dumps;
  const edadMin = Math.floor((ahoraMs - ultimo.mtimeMs) / 60000);
  if (ultimo.bytes <= 0)
    return { ok: false, motivo: `${ultimo.nombre} está vacío` };
  if (edadMin > maxMin) {
    return {
      ok: false,
      motivo: `el backup más nuevo (${ultimo.nombre}) tiene ${edadMin} min; el máximo es ${maxMin}`,
    };
  }
  return { ok: true, archivo: ultimo, edadMin };
}

/** Emails de un ..\demo-juegos\<juego>.json (cuentas[].email). */
export function emailsDeJuego(json: unknown): string[] {
  const cuentas = (json as { cuentas?: Record<string, { email?: unknown }> })
    ?.cuentas;
  if (!cuentas || typeof cuentas !== 'object')
    throw new Error('El archivo del juego no tiene "cuentas"');
  const emails = Object.values(cuentas)
    .map((c) => c?.email)
    .filter((e): e is string => typeof e === 'string');
  if (emails.length === 0)
    throw new Error('El archivo del juego no tiene emails');
  if (emails.some((e) => e.toLowerCase() === ADMIN_EMAIL))
    throw new Error('El archivo del juego incluye al admin');
  return emails;
}
