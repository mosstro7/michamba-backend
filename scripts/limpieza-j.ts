// Tanda J: limpieza de producción antes de la demo.
//
//   npm run limpieza-j -- [--modo total|filtrado|auditoria] [opciones]
//
// Por defecto es un DRY RUN: lista lo que se borraría en Cloudinary, corre los
// DELETE dentro de una transacción, muestra los conteos antes/después y hace
// ROLLBACK. Con --aplicar borra de verdad: exige un backup de menos de 2 horas
// en --backups y --esperados <n> igual a la cantidad de usuarios del dry run.
//
// Modos:
//   total      borra todo salvo el admin del seed, las categorías y _prisma_migrations.
//   filtrado   borra los usuarios de --patron (ej. %@prueba.test) o de
//              --juego-archivo ..\demo-juegos\<juego>.json, y lo que dependa de
//              ellos. --purgar-auditoria borra además toda la auditoría y
//              --notif-admin todas las notificaciones del admin.
//   auditoria  solo purga registros_auditoria (con la válvula).
//
// Orden: selección (READ ONLY) → pasada de validación (ROLLBACK) → [aplicar:
// Cloudinary → transacción con COMMIT → verificación de Cloudinary].
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient, Prisma } from '@prisma/client';
import { v2 as cloudinary } from 'cloudinary';
import {
  ADMIN_EMAIL,
  Conteos,
  Opciones,
  RecursoCloudinary,
  SQL_CONFLICTOS,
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
    const pedidoIds =
      o.modo === 'auditoria'
        ? []
        : (
            await tx.$queryRawUnsafe<{ id: string }[]>(
              todo
                ? `SELECT id FROM pedidos`
                : `SELECT id FROM pedidos WHERE "clienteId" = ANY($1::text[])`,
              ...(todo ? [] : [ids]),
            )
          ).map((f) => f.id);
    const fotosPedido =
      o.modo === 'auditoria'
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
  const run = async (tx: Tx) => {
    const filas: { nota: string; afectadas: number }[] = [];
    for (const s of lista) {
      const n = s.conIds
        ? await tx.$executeRawUnsafe(s.sql, sel.ids)
        : await tx.$executeRawUnsafe(s.sql);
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
    const errores = verificarDespues(o.modo, sel.antes, despues, {
      borrados: sel.ids.length,
      quedanFiltrados,
      adminQueda,
      purgarAuditoria: o.purgarAuditoria,
    });
    const resultado = { filas, despues, errores };
    if (!confirmar || errores.length > 0) throw new Rollback(resultado);
    return resultado;
  };
  try {
    return {
      ...(await prisma.$transaction(run, TIMEOUT_TX)),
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
        `${o.purgarAuditoria ? ' + purga de auditoría' : ''}${o.notifAdmin ? ' + notificaciones del admin' : ''}`,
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
    console.log(`\nUsuarios a borrar: ${sel.ids.length}`);
    for (const r of sel.resumen)
      console.log(`  ${r.rol.padEnd(13)} @${r.dominio.padEnd(16)} ${r.n}`);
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
    if (o.aplicar && o.modo !== 'auditoria' && o.esperados !== sel.ids.length) {
      throw new Error(
        `--esperados ${o.esperados} no coincide con ${sel.ids.length} usuarios a borrar. Volvé a correr el dry run.`,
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
      `\nConteos antes → después:\n${tablaConteos(sel.antes, prueba.despues)}`,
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
        `ROLLBACK: no se borró nada (ni filas ni archivos). Para aplicar: --aplicar --esperados ${sel.ids.length}`,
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
      `COMMIT. Conteos finales:\n${tablaConteos(sel.antes, real.despues)}`,
    );

    // 5. Cloudinary después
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
