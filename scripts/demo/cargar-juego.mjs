// Tanda J: carga la escenografía o un juego de cuentas de la demo por la API.
//
//   node scripts/demo/cargar-juego.mjs --escenografia [--dry-run]
//   node scripts/demo/cargar-juego.mjs --juego demo|ensayo-1|ensayo-2|video|reserva [--dry-run]
//   node scripts/demo/cargar-juego.mjs --juego <juego> --solo flete [--dry-run]
//   opciones: --api <url> (producción por defecto) --assets <dir> --salida <dir>
//
// --dry-run no hace ningún request ni escribe nada: valida e imprime el plan.
// La carga real: aborta si alguna cuenta ya existe (lo mira el admin con
// GET /admin/usuarios) o si ya hay una salida; genera la contraseña del juego
// en .env.demo.local si falta; escribe ..\demo-juegos\<juego>.json después de
// cada paso. El juego necesita la escenografía cargada antes (usa sus pedidos).
// Si falla a mitad: limpieza-j --modo filtrado --juego-archivo <salida>.
import fs from 'node:fs';
import path from 'node:path';
import {
  API_POR_DEFECTO,
  ASSETS_POR_DEFECTO,
  SALIDA_POR_DEFECTO,
  buscarArchivo,
  credencialesAdmin,
  crearApi,
  crearSockets,
  esperar,
  formConArchivo,
  obtener,
  parsearArgs,
  passwordDelJuego,
} from './comun.mjs';
import { CATEGORIAS, PEDIDO_FLETE } from './datos.mjs';
import {
  claveCredencial,
  describir,
  emailDe,
  personajesDe,
  planEscenografia,
  planFlete,
  planJuego,
  producidas,
  resolver,
  resumen,
  validarPlan,
  configDe,
} from './plan.mjs';

const FOTO_MAX_BYTES = 5 * 1024 * 1024;

function opciones() {
  const o = parsearArgs(
    process.argv.slice(2),
    ['escenografia', 'dry-run'],
    ['juego', 'api', 'assets', 'salida', 'solo'],
  );
  if (!o.escenografia === !o.juego)
    throw new Error('Indicá --escenografia o --juego <nombre> (uno solo)');
  if (o.solo !== undefined && (o.solo !== 'flete' || !o.juego))
    throw new Error('--solo solo admite "flete", y con --juego <nombre>');
  const juego = o.escenografia ? 'escenografia' : o.juego;
  configDe(juego);
  return {
    juego,
    solo: o.solo ?? null,
    dryRun: !!o['dry-run'],
    api: (o.api ?? process.env.DEMO_API_URL ?? API_POR_DEFECTO).replace(
      /\/$/,
      '',
    ),
    assets: path.resolve(o.assets ?? ASSETS_POR_DEFECTO),
    salida: path.resolve(o.salida ?? SALIDA_POR_DEFECTO),
  };
}

/** Claves esc.* del juego: de escenografia.json si existe; en dry run, las del plan. */
function contextoEscenografia(o) {
  const archivo = path.join(o.salida, 'escenografia.json');
  if (fs.existsSync(archivo)) {
    const esc = JSON.parse(fs.readFileSync(archivo, 'utf8'));
    if (esc.estado !== 'completo')
      throw new Error(`${archivo} no está completo (estado ${esc.estado})`);
    return {
      fuente: archivo,
      ctx: Object.fromEntries(
        Object.entries(esc.ctx).map(([k, v]) => [`esc.${k}`, v]),
      ),
    };
  }
  if (!o.dryRun)
    throw new Error(
      `Falta ${archivo}: cargá primero la escenografía (--escenografia)`,
    );
  const ctx = {};
  for (const p of planEscenografia())
    for (const k of producidas(p))
      ctx[`esc.${k}`] = `<${k} de la escenografía>`;
  return { fuente: 'plan de la escenografía (todavía no está cargada)', ctx };
}

function revisarAssets(pasos, assets) {
  const faltan = [];
  const grandes = [];
  for (const p of pasos.filter((x) => x.tipo === 'subida')) {
    const f = buscarArchivo(assets, p.archivo);
    if (!f) faltan.push({ archivo: p.archivo, opcional: !!p.opcional });
    else if (
      p.archivo.startsWith('pedidos/') &&
      fs.statSync(f).size > FOTO_MAX_BYTES
    )
      grandes.push(p.archivo);
  }
  return { faltan, grandes };
}

/**
 * J-05: --solo flete, para un juego ya cargado. Idempotente: si Lucía ya tiene
 * un pedido con ese título no crea otro (si le falta la foto, solo la sube).
 * Guarda pedido.flete en el ctx de ..\demo-juegos\<juego>.json.
 */
async function cargarSoloFlete(o) {
  const f = PEDIDO_FLETE;
  const archivoSalida = path.join(o.salida, `${o.juego}.json`);
  console.log(
    `\n=== Carga Tanda J · ${o.juego} · solo flete · ${o.dryRun ? 'DRY RUN (sin requests)' : 'CARGA REAL'} ===`,
  );
  console.log(`API: ${o.api}\nSalida: ${archivoSalida}`);
  if (!fs.existsSync(archivoSalida))
    throw new Error(`Falta ${archivoSalida}: el juego no está cargado`);
  const salida = JSON.parse(fs.readFileSync(archivoSalida, 'utf8'));
  if (salida.estado !== 'completo')
    throw new Error(`${archivoSalida} no está completo (estado ${salida.estado})`);
  const pasos = planFlete();
  const errores = validarPlan([
    { tipo: 'registro', actor: f.cliente, cuerpo: {} },
    ...pasos,
  ]);
  console.log(`Cuenta: ${f.cliente} ${salida.cuentas[f.cliente].email}\n\nPlan:`);
  pasos.forEach((p, i) =>
    console.log(`  ${String(i + 1).padStart(3)} ${describir(p, o.juego)}`),
  );
  console.log(
    '  (antes: GET /orders/mine de Lucía; si ya está "Flete de un sillón", no se crea otro)',
  );
  const { faltan, grandes } = revisarAssets(pasos, o.assets);
  if (errores.length || faltan.length || grandes.length) {
    console.log(
      `\nERRORES:\n  ${[...errores, ...faltan.map((x) => `falta ${x.archivo}`), ...grandes.map((g) => `${g} pesa más de 5 MB`)].join('\n  ')}`,
    );
    process.exitCode = 1;
    return;
  }
  console.log('\nPlan válido.');
  if (o.dryRun) {
    console.log('DRY RUN: no se hizo ningún request ni se escribió nada.');
    return;
  }

  const api = crearApi(o.api);
  const password = passwordDelJuego(claveCredencial(o.juego), { crear: false });
  await api.login(f.cliente, salida.cuentas[f.cliente].email, password);
  const mios = await api.como(f.cliente, 'GET', '/orders/mine');
  const lista = Array.isArray(mios) ? mios : (mios?.items ?? mios?.data ?? []);
  const previos = lista.filter((p) => p.titulo === f.titulo);
  if (previos.length > 1)
    throw new Error(
      `Lucía ya tiene ${previos.length} pedidos "${f.titulo}": revisalo a mano`,
    );
  let id = previos[0]?.id;
  if (id) console.log(`  = ya existe "${f.titulo}" (${id}): no se crea otro`);
  else {
    const ctx = {};
    for (const c of await api.pedir('GET', '/categories'))
      ctx[`cat:${c.nombre}`] = c.id;
    const crear = pasos[0];
    const r = await api.como(f.cliente, 'POST', crear.ruta, {
      json: resolver(crear.cuerpo, ctx),
    });
    id = r.id;
    console.log(`  ✓ ${describir(crear, o.juego)} → ${id}`);
  }
  salida.ctx[`pedido.${f.clave}`] = id;
  salida.flete = { pedidoId: id, actualizadoEn: new Date().toISOString() };
  fs.writeFileSync(archivoSalida, JSON.stringify(salida, null, 2));

  const pedido = await api.como(f.cliente, 'GET', `/orders/${id}`);
  const fotos = Array.isArray(pedido.fotos) ? pedido.fotos.length : 0;
  if (fotos > 0) console.log(`  = ya tiene ${fotos} foto(s): no se sube otra`);
  else {
    const subida = pasos[1];
    await api.como(f.cliente, 'POST', `/orders/${id}/fotos`, {
      form: formConArchivo(buscarArchivo(o.assets, subida.archivo)),
    });
    console.log(`  ✓ ${describir(subida, o.juego).replace(`{pedido.${f.clave}}`, id)}`);
  }
  console.log(
    `\nListo: flete en ${o.juego}. Siguiente: node scripts/demo/verificar-juego.mjs --juego ${o.juego}`,
  );
}

async function main() {
  const o = opciones();
  if (o.solo === 'flete') return cargarSoloFlete(o);
  const pasos = o.juego === 'escenografia' ? planEscenografia() : planJuego();
  const esc =
    o.juego === 'escenografia'
      ? { fuente: null, ctx: {} }
      : contextoEscenografia(o);
  const errores = validarPlan(pasos, Object.keys(esc.ctx));
  const archivoSalida = path.join(o.salida, `${o.juego}.json`);

  console.log(
    `\n=== Carga Tanda J · ${o.juego} · ${o.dryRun ? 'DRY RUN (sin requests)' : 'CARGA REAL'} ===`,
  );
  console.log(`API: ${o.api}\nAssets: ${o.assets}\nSalida: ${archivoSalida}`);
  if (esc.fuente) console.log(`Escenografía: ${esc.fuente}`);
  console.log(`Credencial: ${claveCredencial(o.juego)} en .env.demo.local\n`);
  console.log('Cuentas:');
  for (const [actor, p] of Object.entries(personajesDe(o.juego))) {
    console.log(
      `  ${actor.padEnd(9)} ${`${p.nombre} ${p.apellido}`.padEnd(18)} ${p.rol.padEnd(13)} ${emailDe(actor, o.juego)}`,
    );
  }
  console.log('\nPlan:');
  pasos.forEach((p, i) =>
    console.log(`  ${String(i + 1).padStart(3)} ${describir(p, o.juego)}`),
  );
  const r = resumen(pasos);
  console.log(
    `\nResumen: ${r.pasos} pasos, ${r.requests} requests de escritura (más el login del admin, GET /admin/usuarios y GET /categories).`,
  );
  for (const [k, n] of Object.entries(r.porRuta))
    console.log(`  ${String(n).padStart(3)}  ${k}`);

  const { faltan, grandes } = revisarAssets(pasos, o.assets);
  for (const f of faltan)
    console.log(
      `${f.opcional ? 'AVISO' : 'FALTA'}: ${f.archivo}.(jpg|jpeg|png|webp)${f.opcional ? ' — el pedido se carga sin foto' : ''}`,
    );
  for (const g of grandes)
    console.log(`AVISO: ${g} pesa más de 5 MB — se carga sin foto`);
  if (errores.length > 0) {
    console.log(`\nERRORES en el plan:\n  ${errores.join('\n  ')}`);
    process.exitCode = 1;
    return;
  }
  console.log(
    '\nPlan válido: cada referencia y cada actor existen antes de usarse.',
  );
  if (o.dryRun) {
    console.log('DRY RUN: no se hizo ningún request ni se escribió nada.');
    return;
  }

  // ---------------------------------------------------------------- carga real
  if (faltan.some((f) => !f.opcional))
    throw new Error(
      'Faltan archivos obligatorios (avatares o documentos): corré generar-assets.py',
    );
  if (fs.existsSync(archivoSalida))
    throw new Error(
      `Ya existe ${archivoSalida}: este juego ya se cargó (o falló a mitad).`,
    );
  fs.mkdirSync(o.salida, { recursive: true });

  const api = crearApi(o.api);
  const admin = credencialesAdmin();
  await api.login('admin', admin.email, admin.password);
  const emails = Object.keys(personajesDe(o.juego)).map((a) =>
    emailDe(a, o.juego),
  );
  const usuarios = await api.como('admin', 'GET', '/admin/usuarios');
  if (!Array.isArray(usuarios))
    throw new Error('GET /admin/usuarios no devolvió una lista');
  const existentes = usuarios.filter((u) =>
    emails.includes(String(u.email).toLowerCase()),
  );
  if (existentes.length > 0)
    throw new Error(
      `Ya existen: ${existentes.map((u) => u.email).join(', ')}. No se carga nada.`,
    );

  const ctx = { ...esc.ctx };
  for (const c of await api.pedir('GET', '/categories'))
    ctx[`cat:${c.nombre}`] = c.id;
  const faltanCat = CATEGORIAS.filter((n) => !(`cat:${n}` in ctx));
  if (faltanCat.length > 0)
    throw new Error(`Faltan categorías en producción: ${faltanCat.join(', ')}`);

  const password = passwordDelJuego(claveCredencial(o.juego), { crear: true });
  const salida = {
    juego: o.juego,
    api: o.api,
    creadoEn: new Date().toISOString(),
    estado: 'en curso',
    pasosHechos: 0,
    totalPasos: pasos.length,
    cuentas: Object.fromEntries(
      Object.entries(personajesDe(o.juego)).map(([a, p]) => [
        a,
        {
          email: emailDe(a, o.juego),
          nombre: `${p.nombre} ${p.apellido}`,
          rol: p.rol,
          id: null,
        },
      ]),
    ),
    ctx: {},
    avisos: [],
  };
  const guardarSalida = () =>
    fs.writeFileSync(archivoSalida, JSON.stringify(salida, null, 2));
  guardarSalida();

  const sockets = await crearSockets(api);
  try {
    for (const [i, paso] of pasos.entries()) {
      const etiqueta = `[${i + 1}/${pasos.length}] ${describir(paso, o.juego)}`;
      let respuesta = null;
      if (paso.tipo === 'registro') {
        const email = emailDe(paso.actor, o.juego);
        await api.pedir('POST', '/auth/register', {
          json: { ...paso.cuerpo, email, password },
        });
        const r = await api.login(paso.actor, email, password);
        ctx[`usuario.${paso.actor}`] = r.user.id;
        salida.cuentas[paso.actor].id = r.user.id;
      } else if (paso.tipo === 'http') {
        respuesta = await api.como(
          paso.actor,
          paso.metodo,
          resolver(paso.ruta, ctx),
          paso.cuerpo ? { json: resolver(paso.cuerpo, ctx) } : {},
        );
      } else if (paso.tipo === 'subida') {
        const archivo = buscarArchivo(o.assets, paso.archivo);
        const grande =
          archivo &&
          paso.archivo.startsWith('pedidos/') &&
          fs.statSync(archivo).size > FOTO_MAX_BYTES;
        if (!archivo || grande) {
          if (!paso.opcional) throw new Error(`Falta ${paso.archivo}`);
          salida.avisos.push(
            `${resolver(paso.ruta, ctx)}: sin foto (${paso.archivo} ${grande ? 'pesa más de 5 MB' : 'no está'})`,
          );
          console.log(
            `  ↷ ${etiqueta} — salteado: ${paso.archivo} ${grande ? 'pesa más de 5 MB' : 'no está'}`,
          );
          continue;
        }
        respuesta = await api.como(
          paso.actor,
          'POST',
          resolver(paso.ruta, ctx),
          { form: formConArchivo(archivo, paso.campos) },
        );
      } else if (paso.tipo === 'mensajes') {
        const chatId = resolver(paso.chat, ctx);
        for (const m of paso.mensajes) {
          await sockets.enviar(m.actor, chatId, m.texto);
          await esperar(1200);
        }
      }
      for (const [clave, campo] of Object.entries(paso.guardar ?? {})) {
        const v = obtener(respuesta, campo);
        if (v === undefined || v === null)
          throw new Error(
            `${etiqueta}: la respuesta no trae "${campo}" (trae: ${Object.keys(respuesta ?? {}).join(', ')})`,
          );
        ctx[clave] = v;
      }
      salida.ctx = Object.fromEntries(
        Object.entries(ctx).filter(
          ([k]) => !k.startsWith('cat:') && !k.startsWith('esc.'),
        ),
      );
      salida.pasosHechos = i + 1;
      guardarSalida();
      console.log(`  ✓ ${etiqueta}`);
      await esperar(150);
    }
    salida.estado = 'completo';
    guardarSalida();
    console.log(
      `\nListo: ${o.juego} cargado. Salida en ${archivoSalida}.${salida.avisos.length ? ` Avisos: ${salida.avisos.length}.` : ''}`,
    );
    console.log(
      `Siguiente: node scripts/demo/verificar-juego.mjs ${o.juego === 'escenografia' ? '--escenografia' : `--juego ${o.juego}`}`,
    );
  } catch (e) {
    salida.estado = 'fallo';
    salida.error = e instanceof Error ? e.message : String(e);
    guardarSalida();
    console.error(
      `\nFALLÓ en el paso ${salida.pasosHechos + 1}: ${salida.error}`,
    );
    console.error(
      `Para rehacerlo: npm run limpieza-j -- --modo filtrado --juego-archivo "${archivoSalida}" (dry run y después --aplicar), y borrar ${archivoSalida}.`,
    );
    process.exitCode = 1;
  } finally {
    sockets.cerrar();
  }
}

main().catch((e) => {
  console.error(`\nERROR: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
