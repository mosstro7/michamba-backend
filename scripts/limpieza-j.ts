// Tanda J: limpieza de producción antes de la demo.
//
//   npm run limpieza-j -- [--modo total|filtrado|auditoria|huerfanos] [opciones]
//
// Por defecto es un DRY RUN: lista lo que se borraría en Cloudinary, corre los
// DELETE dentro de una transacción, muestra los conteos antes/después y hace
// ROLLBACK. Con --aplicar borra de verdad: exige un backup de menos de 2 horas
// en --backups y --esperados <n> igual a la cantidad del dry run (usuarios o, en
// huerfanos, registros de auditoría + notificaciones).
//
// Modos:
//   total      borra todo salvo el admin del seed, las categorías y _prisma_migrations.
//   filtrado   borra los usuarios de --patron (ej. %@prueba.test) o de
//              --juego-archivo ..\demo-juegos\<juego>.json, y lo que dependa de
//              ellos, incluidos los avisos que generaron a otros.
//              --purgar-auditoria-de-borrados borra además solo la auditoría de
//              lo que se borra; --purgar-auditoria, toda; --notif-admin, todas
//              las notificaciones del admin.
//   auditoria  solo purga registros_auditoria (con la válvula).
//   huerfanos  borra los registros de auditoría y las notificaciones de usuarios
//              (o pedidos) que ya no existen. No toca Cloudinary.
//
// Orden: selección (READ ONLY) → pasada de validación (ROLLBACK) → [aplicar:
// Cloudinary → transacción con COMMIT → verificación de Cloudinary].
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient, Prisma } from '@prisma/client';
import { v2 as cloudinary } from 'cloudinary';
import {
  ADMIN_EMAIL,
  AUDITORIA_DE_BORRADOS,
  AUDITORIA_HUERFANA,
  Conteos,
  NOTIF_DE_BORRADOS,
  NOTIF_HUERFANA,
  Opciones,
  RecursoCloudinary,
  SQL_CONFLICTOS,
  SQL_ENTIDADES,
  TABLAS,
  elegirBackup,
  emailsDeJuego,
  parsearArgs,
  planCloudinary,
  sentencias,
  verificarDespues,
} from './limpieza-j.lib';

const RAIZ = path.resolve(__dirname, '..');
const TIMEOUT_TX = { timeout: 120_000, maxWait: 20_000 };

class Rollback extends Error {
  constructor(readonly resultado: unknown) {
    super('ROLLBACK forzado (dry run)');
  }
}

function cargarEnv() {
  const archivo = path.join(RAIZ, '.env');
  if (!fs.existsSync(archivo)) return;
  for (const linea of fs.readFileSync(archivo, 'utf8').split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?([^"]*)"?\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

type Tx = Prisma.TransactionClient;

async function contar(tx: Tx): Promise<Conteos> {
  const sql = `SELECT ${TABLAS.map((t) => `(SELECT count(*) FROM "${t}")::int AS "${t}"`).join(', ')}`;
  const [fila] = await tx.$queryRawUnsafe<Conteos[]>(sql);
  return fila;
}

interface Seleccion {
  ids: string[];
  resumen: { rol: string; dominio: string; n: number }[];
  conflictos: { id: string; estado: string; titulo: string }[];
  adminExiste: boolean;
  antes: Conteos;
  fotosPedido: string[];
  fotosPerfil: string[];
  adjuntos: { publicId: string; resourceType: string }[];
  pedidoIds: string[];
  emails: string[];
  detalle: Detalle | null;
}

async function uno(tx: Tx, sql: string, ...params: unknown[]): Promise<number> {
  const [fila] = await tx.$queryRawUnsafe<{ n: number }[]>(sql, ...params);
  return fila.n;
}

interface Detalle {
  auditoria: { accion: string; actor: string; n: number }[];
  notificaciones: {
    destinatario: string;
    tipo: string;
    contenido: string;
    n: number;
  }[];
  /** Registros que se quedan y mencionan a un borrado en la metadata. */
  menciones: number;
}

/** Qué auditoría y qué avisos a terceros se van (para mostrarlo en el dry run). */
async function detallar(tx: Tx, o: Opciones, ids: string[]): Promise<Detalle> {
  const huerfanos = o.modo === 'huerfanos';
  const entidades = huerfanos ? [] : await leerEntidades(tx, ids);
  const whereAud = huerfanos ? AUDITORIA_HUERFANA : AUDITORIA_DE_BORRADOS;
  const paramsAud = huerfanos ? [] : [ids, entidades];
  const actor = `COALESCE((SELECT split_part(u.email, '@', 2) FROM usuarios u WHERE u.id = a."actorId"), CASE WHEN a."actorId" IS NULL THEN 'sistema' ELSE 'ya no existe' END)`;
  return {
    auditoria:
      huerfanos || o.purgarAuditoriaDeBorrados
        ? await tx.$queryRawUnsafe(
            `SELECT a.accion, ${actor} AS actor, count(*)::int AS n FROM registros_auditoria a WHERE ${whereAud} GROUP BY 1, 2 ORDER BY 1, 2`,
            ...paramsAud,
          )
        : [],
    notificaciones: await tx.$queryRawUnsafe(
      `SELECT d.email AS destinatario, n.tipo, n.contenido, count(*)::int AS n
       FROM notificaciones n JOIN usuarios d ON d.id = n."usuarioId"
       WHERE ${huerfanos ? NOTIF_HUERFANA : `${NOTIF_DE_BORRADOS} AND NOT (n."usuarioId" = ANY($1::text[]))`} GROUP BY 1, 2, 3 ORDER BY 1, 2, 3`,
      ...(huerfanos ? [] : [ids]),
    ),
    menciones: o.purgarAuditoriaDeBorrados
      ? await uno(
          tx,
          `SELECT count(*)::int AS n FROM registros_auditoria a WHERE NOT COALESCE(${AUDITORIA_DE_BORRADOS}, false)
           AND EXISTS (SELECT 1 FROM unnest($1::text[]) AS u(id) WHERE a.metadata::text LIKE '%"' || u.id || '"%')`,
          ids,
          entidades,
        )
      : 0,
  };
}

async function leerEntidades(tx: Tx, ids: string[]): Promise<string[]> {
  return (await tx.$queryRawUnsafe<{ id: string }[]>(SQL_ENTIDADES, ids)).map(
    (f) => f.id,
  );
}

async function seleccionar(
  prisma: PrismaClient,
  o: Opciones,
): Promise<Seleccion> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
    let ids: string[] = [];
    if (o.modo === 'total') {
      ids = (
        await tx.$queryRawUnsafe<{ id: string }[]>(
          `SELECT id FROM usuarios WHERE email <> $1`,
          ADMIN_EMAIL,
        )
      ).map((f) => f.id);
    } else if (o.modo === 'filtrado') {
      if (o.patron) {
        ids = (
          await tx.$queryRawUnsafe<{ id: string }[]>(
            `SELECT id FROM usuarios WHERE email ILIKE $1 AND email <> $2`,
            o.patron,
            ADMIN_EMAIL,
          )
        ).map((f) => f.id);
      } else {
        const emails = emailsDeJuego(
          JSON.parse(fs.readFileSync(o.juegoArchivo!, 'utf8')),
        );
        ids = (
          await tx.$queryRawUnsafe<{ id: string }[]>(
            `SELECT id FROM usuarios WHERE lower(email) = ANY($1::text[]) AND email <> $2`,
            emails.map((e) => e.toLowerCase()),
            ADMIN_EMAIL,
          )
        ).map((f) => f.id);
      }
    }
    const resumen = await tx.$queryRawUnsafe<
      { rol: string; dominio: string; n: number }[]
    >(
      `SELECT rol::text AS rol, split_part(email, '@', 2) AS dominio, count(*)::int AS n
       FROM usuarios WHERE id = ANY($1::text[]) GROUP BY 1, 2 ORDER BY 1, 2`,
      ids,
    );
    const conflictos =
      o.modo === 'filtrado'
        ? await tx.$queryRawUnsafe<
            { id: string; estado: string; titulo: string }[]
          >(SQL_CONFLICTOS, ids)
        : [];
    const adminExiste =
      (
        await tx.$queryRawUnsafe<{ n: number }[]>(
          `SELECT count(*)::int AS n FROM usuarios WHERE email = $1 AND rol = 'ADMIN'`,
          ADMIN_EMAIL,
        )
      )[0].n === 1;

    const todo = o.modo === 'total';
    const sinUsuarios = o.modo === 'auditoria' || o.modo === 'huerfanos';
    const pedidoIds = sinUsuarios
      ? []
      : (
          await tx.$queryRawUnsafe<{ id: string }[]>(
            todo
              ? `SELECT id FROM pedidos`
              : `SELECT id FROM pedidos WHERE "clienteId" = ANY($1::text[])`,
            ...(todo ? [] : [ids]),
          )
        ).map((f) => f.id);
    const fotosPedido = sinUsuarios
      ? []
      : (
          await tx.$queryRawUnsafe<{ p: string }[]>(
            `SELECT "publicId" AS p FROM fotos WHERE estado = 'VISIBLE' AND ("pedidoId" = ANY($1::text[]) OR "subidaPorId" = ANY($2::text[]))`,
            pedidoIds,
            ids,
          )
        ).map((f) => f.p);
    const fotosPerfil = (
      await tx.$queryRawUnsafe<{ p: string }[]>(
        `SELECT "fotoPublicId" AS p FROM usuarios WHERE "fotoPublicId" IS NOT NULL AND id = ANY($1::text[])`,
        ids,
      )
    ).map((f) => f.p);
    const adjuntos = await tx.$queryRawUnsafe<
      { publicId: string; resourceType: string }[]
    >(
      `SELECT "publicId", "resourceType" FROM adjuntos_verificacion WHERE "usuarioId" = ANY($1::text[])`,
      ids,
    );
    return {
      ids,
      resumen,
      conflictos,
      adminExiste,
      antes: await contar(tx),
      fotosPedido,
      fotosPerfil,
      adjuntos,
      pedidoIds,
      emails: (
        await tx.$queryRawUnsafe<{ email: string }[]>(
          `SELECT email FROM usuarios WHERE id = ANY($1::text[]) ORDER BY split_part(split_part(email, '@', 1), '.', 2), email`,
          ids,
        )
      ).map((f) => f.email),
      detalle:
        o.modo === 'filtrado' || o.modo === 'huerfanos'
          ? await detallar(tx, o, ids)
          : null,
    };
  }, TIMEOUT_TX);
}

/** Corre los DELETE; si `confirmar` es false fuerza ROLLBACK. Devuelve conteos y errores. */
async function borrarFilas(
  prisma: PrismaClient,
  o: Opciones,
  sel: Seleccion,
  confirmar: boolean,
) {
  const lista = sentencias(o);
  const huerfanos = o.modo === 'huerfanos';
  // Con cantidades exactas para verificar, todo sale de un mismo snapshot: un
  // login en el medio no cambia los conteos.
  const snapshot = huerfanos || o.modo === 'filtrado';
  const opcionesTx = snapshot
    ? {
        ...TIMEOUT_TX,
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
      }
    : TIMEOUT_TX;
  const run = async (tx: Tx) => {
    const antes = snapshot ? await contar(tx) : sel.antes;
    const conAuditoria = huerfanos || o.purgarAuditoriaDeBorrados;
    const entidades = o.purgarAuditoriaDeBorrados
      ? await leerEntidades(tx, sel.ids)
      : [];
    const auditoriaElegida = () =>
      huerfanos
        ? uno(
            tx,
            `SELECT count(*)::int AS n FROM registros_auditoria a WHERE ${AUDITORIA_HUERFANA}`,
          )
        : uno(
            tx,
            `SELECT count(*)::int AS n FROM registros_auditoria WHERE ${AUDITORIA_DE_BORRADOS}`,
            sel.ids,
            entidades,
          );
    const notifElegidas = snapshot
      ? (
          await tx.$queryRawUnsafe<{ id: string }[]>(
            `SELECT n.id FROM notificaciones n WHERE ${huerfanos ? NOTIF_HUERFANA : NOTIF_DE_BORRADOS}`,
            ...(huerfanos ? [] : [sel.ids]),
          )
        ).map((f) => f.id)
      : [];
    const audAntes = conAuditoria ? await auditoriaElegida() : 0;
    if (huerfanos && confirmar) {
      const total = audAntes + notifElegidas.length;
      if (total !== o.esperados)
        throw new Error(
          `Los huérfanos cambiaron: ahora son ${total}, no ${o.esperados}. No se borró nada.`,
        );
    }
    const filas: { nota: string; afectadas: number }[] = [];
    for (const s of lista) {
      const params = [
        ...(s.conIds ? [sel.ids] : []),
        ...(s.conEntidades ? [entidades] : []),
      ];
      const n = await tx.$executeRawUnsafe(s.sql, ...params);
      filas.push({
        nota: s.sql.startsWith('SET')
          ? s.nota
          : `${s.sql.split('\n')[0].slice(0, 60)}… → ${s.nota}`,
        afectadas: n,
      });
    }
    const despues = await contar(tx);
    const quedanFiltrados =
      o.modo === 'filtrado'
        ? (
            await tx.$queryRawUnsafe<{ n: number }[]>(
              `SELECT count(*)::int AS n FROM usuarios WHERE id = ANY($1::text[])`,
              sel.ids,
            )
          )[0].n
        : 0;
    const adminQueda =
      (
        await tx.$queryRawUnsafe<{ n: number }[]>(
          `SELECT count(*)::int AS n FROM usuarios WHERE email = $1 AND rol = 'ADMIN'`,
          ADMIN_EMAIL,
        )
      )[0].n === 1;
    const errores = verificarDespues(o.modo, antes, despues, {
      borrados: sel.ids.length,
      quedanFiltrados,
      adminQueda,
      purgarAuditoria: o.purgarAuditoria,
      ...(conAuditoria && {
        auditoria: {
          seleccionados: audAntes,
          quedan: await auditoriaElegida(),
        },
      }),
      ...(snapshot && {
        notificaciones: {
          seleccionadas: notifElegidas.length,
          quedan: await uno(
            tx,
            `SELECT count(*)::int AS n FROM notificaciones WHERE id = ANY($1::text[])`,
            notifElegidas,
          ),
        },
      }),
    });
    const resultado = { filas, antes, despues, errores };
    if (!confirmar || errores.length > 0) throw new Rollback(resultado);
    return resultado;
  };
  try {
    return {
      ...(await prisma.$transaction(run, opcionesTx)),
      confirmado: true,
    };
  } catch (e) {
    if (e instanceof Rollback)
      return {
        ...(e.resultado as Awaited<ReturnType<typeof run>>),
        confirmado: false,
      };
    throw e;
  }
}

type Listado = { public_id: string; type: string; resource_type: string };

async function listarPrefijo(
  prefix: string,
  type: 'upload' | 'authenticated',
): Promise<Listado[]> {
  const out: Listado[] = [];
  let next_cursor: string | undefined;
  do {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
    const r = await cloudinary.api.resources({
      type,
      resource_type: 'image',
      prefix,
      max_results: 500,
      next_cursor,
    });
    out.push(...(r.resources as Listado[]));
    next_cursor = r.next_cursor as string | undefined;
  } while (next_cursor);
  return out;
}

/** Recursos de Cloudinary a borrar: los de la base más los listados bajo los prefijos del plan. */
async function recursosCloudinary(o: Opciones, sel: Seleccion) {
  const plan = planCloudinary(o.modo, { ...sel, usuarioIds: sel.ids });
  if (plan.porId.length === 0 && plan.prefijos.length === 0)
    return { plan, aBorrar: [] as RecursoCloudinary[], huerfanos: 0 };
  // Se listan los tres prefijos generales una vez y se filtra acá (evita una
  // llamada a la Admin API por usuario o pedido).
  const generales = [
    ...(await listarPrefijo('michamba/pedidos/', 'upload')),
    ...(await listarPrefijo('michamba/fotos/', 'upload')),
    ...(await listarPrefijo('michamba/verificaciones/', 'authenticated')),
  ];
  const clave = (r: { publicId: string; type: string }) =>
    `${r.type}:${r.publicId}`;
  const mapa = new Map<string, RecursoCloudinary>();
  for (const r of plan.porId) mapa.set(clave(r), r);
  let huerfanos = 0;
  for (const g of generales) {
    if (
      plan.prefijos.some(
        (p) => p.type === g.type && g.public_id.startsWith(p.prefijo),
      )
    ) {
      const r: RecursoCloudinary = {
        publicId: g.public_id,
        type: g.type as RecursoCloudinary['type'],
        resourceType: g.resource_type,
      };
      if (!mapa.has(clave(r))) huerfanos++;
      mapa.set(clave(r), r);
    }
  }
  return { plan, aBorrar: [...mapa.values()], huerfanos };
}

async function borrarCloudinary(recursos: RecursoCloudinary[]) {
  const grupos = new Map<string, RecursoCloudinary[]>();
  for (const r of recursos) {
    const k = `${r.type}|${r.resourceType}`;
    grupos.set(k, [...(grupos.get(k) ?? []), r]);
  }
  const resultado: Record<string, number> = {};
  for (const [k, lista] of grupos) {
    const [type, resource_type] = k.split('|');
    for (let i = 0; i < lista.length; i += 100) {
      const lote = lista.slice(i, i + 100).map((r) => r.publicId);
      // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
      const r = await cloudinary.api.delete_resources(lote, {
        type,
        resource_type,
        invalidate: true,
      });
      for (const estado of Object.values(r.deleted as Record<string, string>))
        resultado[estado] = (resultado[estado] ?? 0) + 1;
    }
  }
  return resultado;
}

function tablaConteos(antes: Conteos, despues: Conteos) {
  return TABLAS.map(
    (t) =>
      `  ${t.padEnd(26)} ${String(antes[t]).padStart(5)} → ${String(despues[t]).padStart(5)}`,
  ).join('\n');
}

async function main() {
  cargarEnv();
  const o = parsearArgs(process.argv.slice(2));
  console.log(
    `\n=== Limpieza Tanda J · modo ${o.modo} · ${o.aplicar ? 'APLICAR' : 'DRY RUN (ROLLBACK)'} ===`,
  );
  if (o.modo === 'filtrado') {
    console.log(
      `Filtro: ${o.patron ? `email ILIKE '${o.patron}'` : `emails de ${o.juegoArchivo}`}` +
        `${o.purgarAuditoria ? ' + purga de auditoría' : ''}${o.purgarAuditoriaDeBorrados ? ' + auditoría de los borrados' : ''}${o.notifAdmin ? ' + notificaciones del admin' : ''}`,
    );
  }

  // Backup
  const archivos = fs.existsSync(o.backups)
    ? fs.readdirSync(o.backups).map((nombre) => {
        const st = fs.statSync(path.join(o.backups, nombre));
        return { nombre, mtimeMs: st.mtimeMs, bytes: st.size };
      })
    : [];
  const backup = elegirBackup(archivos, Date.now(), o.maxEdadBackupMin);
  console.log(
    backup.ok
      ? `Backup: ${backup.archivo.nombre} (${backup.archivo.bytes} bytes, hace ${backup.edadMin} min)`
      : `Backup: NO VÁLIDO — ${backup.motivo}`,
  );
  if (o.aplicar && !backup.ok)
    throw new Error(
      'Sin un backup reciente no se aplica nada. Corré primero el pg_dump.',
    );

  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  const prisma = new PrismaClient();
  try {
    // 1. Selección
    const sel = await seleccionar(prisma, o);
    if (!sel.adminExiste)
      throw new Error(`No existe ${ADMIN_EMAIL} con rol ADMIN: no se sigue.`);
    const { detalle } = sel;
    const suma = (l: { n: number }[]) => l.reduce((t, x) => t + x.n, 0);
    // Lo que --esperados tiene que confirmar.
    const cantidad =
      o.modo === 'huerfanos' && detalle
        ? suma(detalle.auditoria) + suma(detalle.notificaciones)
        : sel.ids.length;
    console.log(`\nUsuarios a borrar: ${sel.ids.length}`);
    for (const r of sel.resumen)
      console.log(`  ${r.rol.padEnd(13)} @${r.dominio.padEnd(16)} ${r.n}`);
    if (o.modo === 'filtrado')
      for (const e of sel.emails) console.log(`    ${e}`);
    if (detalle) {
      if (o.modo === 'huerfanos' || o.purgarAuditoriaDeBorrados) {
        console.log(
          `\nRegistros de auditoría a borrar: ${suma(detalle.auditoria)}`,
        );
        for (const a of detalle.auditoria)
          console.log(
            `  ${String(a.n).padStart(5)}  ${a.accion.padEnd(22)} actor: ${a.actor}`,
          );
      }
      if (detalle.menciones > 0)
        console.log(
          `AVISO: ${detalle.menciones} registros que se quedan mencionan a un borrado en la metadata (no se borran).`,
        );
      console.log(
        `\n${o.modo === 'huerfanos' ? 'Notificaciones huérfanas' : 'Avisos que los borrados generaron a usuarios que se quedan (además de los de sus pedidos y chats)'}: ${suma(detalle.notificaciones)}`,
      );
      for (const n of detalle.notificaciones)
        console.log(
          `  ${String(n.n).padStart(5)}  ${n.tipo.padEnd(18)} → ${n.destinatario}: ${n.contenido.split('\n')[0]}`,
        );
    }
    if (sel.conflictos.length > 0) {
      console.log(
        `\nCONFLICTOS: ${sel.conflictos.length} pedidos de usuarios que se quedan tienen un trabajo aceptado de alguien que se borra:`,
      );
      for (const c of sel.conflictos)
        console.log(`  ${c.id} ${c.estado} "${c.titulo}"`);
      throw new Error(
        'Hay conflictos: resolvelos (o ampliá el filtro) antes de seguir.',
      );
    }
    if (o.aplicar && o.modo !== 'auditoria' && o.esperados !== cantidad) {
      throw new Error(
        `--esperados ${o.esperados} no coincide con ${cantidad} a borrar. Volvé a correr el dry run.`,
      );
    }

    // 2. Cloudinary (listado)
    const cld = await recursosCloudinary(o, sel);
    const porTipo = (t: string) =>
      cld.aBorrar.filter((r) => r.type === t).length;
    console.log(
      `\nCloudinary a borrar: ${cld.aBorrar.length} (upload ${porTipo('upload')}, authenticated ${porTipo('authenticated')}; ` +
        `${cld.huerfanos} sin fila en la base). Prefijos: ${cld.plan.prefijos.length}. samples/ no se toca.`,
    );
    for (const r of cld.aBorrar.slice(0, 40))
      console.log(`  ${r.type.padEnd(13)} ${r.publicId}`);
    if (cld.aBorrar.length > 40)
      console.log(`  … y ${cld.aBorrar.length - 40} más`);

    // 3. Pasada de validación (siempre ROLLBACK)
    const prueba = await borrarFilas(prisma, o, sel, false);
    console.log('\nSentencias (en una transacción):');
    for (const f of prueba.filas)
      console.log(`  ${String(f.afectadas).padStart(5)}  ${f.nota}`);
    console.log(
      `\nConteos antes → después:\n${tablaConteos(prueba.antes, prueba.despues)}`,
    );
    if (prueba.errores.length > 0) {
      console.log(
        `\nERRORES de verificación:\n  ${prueba.errores.join('\n  ')}`,
      );
      throw new Error('La verificación falló: no se aplica nada.');
    }
    console.log('\nVerificación: OK.');
    if (!o.aplicar) {
      console.log(
        `ROLLBACK: no se borró nada (ni filas ni archivos). Para aplicar: --aplicar --esperados ${cantidad}`,
      );
      return;
    }

    // 4. Aplicar: Cloudinary antes que las filas
    if (cld.aBorrar.length > 0)
      console.log(
        `\nCloudinary borrado: ${JSON.stringify(await borrarCloudinary(cld.aBorrar))}`,
      );
    const real = await borrarFilas(prisma, o, sel, true);
    if (!real.confirmado)
      throw new Error(
        `La transacción real no pasó la verificación (ROLLBACK): ${real.errores.join('; ')}`,
      );
    console.log(
      `COMMIT. Conteos finales:\n${tablaConteos(real.antes, real.despues)}`,
    );

    // 5. Cloudinary después
    if (o.modo === 'huerfanos') return;
    const quedan = await recursosCloudinary(o, {
      ...sel,
      fotosPedido: [],
      fotosPerfil: [],
      adjuntos: [],
    });
    console.log(
      `Cloudinary: quedan ${quedan.aBorrar.length} archivos bajo los prefijos borrados (esperado 0).`,
    );
    if (quedan.aBorrar.length > 0) process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((e: unknown) => {
  console.error(`\nERROR: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
