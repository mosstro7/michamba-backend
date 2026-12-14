// Tanda J: verifica un juego (o la escenografía) ya cargado. Solo GET (más los
// logins, que quedan en la auditoría como LOGIN).
//
//   node scripts/demo/verificar-juego.mjs --juego demo|ensayo-1|ensayo-2|video|reserva
//   node scripts/demo/verificar-juego.mjs --escenografia
//   opciones: --api <url> --salida <dir>
import fs from 'node:fs';
import path from 'node:path';
import {
  API_POR_DEFECTO,
  SALIDA_POR_DEFECTO,
  credencialesAdmin,
  crearApi,
  parsearArgs,
  passwordDelJuego,
} from './comun.mjs';
import {
  ACTO_1,
  ESPECIALISTAS_HISTORICO,
  HISTORICO_PRECIOS,
  PEDIDO_FLETE,
  PEDIDOS_ESCENOGRAFIA,
  PERSONAJES_JUEGO,
  PROPUESTAS_MARTIN,
  PEDIDOS_DEMO,
} from './datos.mjs';
import { claveCredencial, configDe } from './plan.mjs';

const pesos = (n) => (n == null ? '—' : `$${n.toLocaleString('es-AR')}`);

/** GET /orders/estimacion de un rubro y tipo (como CLIENTE o ADMIN). */
async function estimacion(api, actor, categoria, tipoTrabajo) {
  const cats = await api.pedir('GET', '/categories');
  const cat = cats.find((c) => c.nombre === categoria);
  if (!cat) throw new Error(`No está la categoría ${categoria}`);
  return api.como(
    actor,
    'GET',
    `/orders/estimacion?categoriaId=${cat.id}&tipoTrabajo=${encodeURIComponent(tipoTrabajo)}`,
  );
}
const rango = (e) =>
  `${e.nivel ?? 'null'} ${pesos(e.desde)} a ${pesos(e.hasta)}, mediana ${pesos(e.mediana)}, ${e.muestras} ofertas`;

const DEFENSA = new Date('2026-12-21T23:59:59-03:00');
const lista = (x) =>
  Array.isArray(x) ? x : (x?.items ?? x?.data ?? x?.pedidos ?? []);

const resultados = [];
function chequear(nombre, ok, detalle = '') {
  resultados.push({ nombre, ok: !!ok });
  console.log(`  ${ok ? '✓' : '✗'} ${nombre}${detalle ? ` — ${detalle}` : ''}`);
}

async function urlResponde(url) {
  if (!url) return false;
  try {
    const r = await fetch(url, { method: 'HEAD' });
    return r.ok;
  } catch {
    return false;
  }
}

async function verificarEscenografia(api, salida) {
  const c = salida.ctx;
  console.log('\nPedidos de la escenografía (D6):');
  for (const p of PEDIDOS_ESCENOGRAFIA) {
    const pedido = await api.como(
      'admin',
      'GET',
      `/orders/${c[`pedido.${p.clave}`]}`,
    );
    const fotos = lista(pedido.fotos);
    chequear(
      `${p.clave} "${p.titulo}" ABIERTO${p.foto ? ' con foto' : ''}`,
      pedido.estado === 'ABIERTO' && (!p.foto || fotos.length > 0),
      `${pedido.estado}, ${fotos.length} foto(s)`,
    );
  }
  console.log('\nReporte compartido (D7):');
  const reportes = lista(await api.como('admin', 'GET', '/reports'));
  const rep = reportes.find((r) => r.id === c['reporte.elec']);
  chequear(
    'reporte pendiente de la escenografía',
    rep && rep.revisado === false,
  );

  console.log('\nHistórico de precios:');
  const usuarios = lista(await api.como('admin', 'GET', '/admin/usuarios'));
  for (const actor of Object.keys(ESPECIALISTAS_HISTORICO)) {
    const u = usuarios.find((x) => x.id === salida.cuentas[actor]?.id);
    chequear(`${actor} PREMIUM`, u?.plan === 'PREMIUM', u?.plan);
  }
  let finalizados = 0;
  for (const h of HISTORICO_PRECIOS) {
    const p = await api.como('admin', 'GET', `/orders/${c[`pedido.${h.clave}`]}`);
    if (
      p.estado === 'FINALIZADO' &&
      p.tipoTrabajo === h.tipoTrabajo &&
      lista(p.propuestas).length === h.ofertas.length
    )
      finalizados++;
  }
  chequear(
    `${HISTORICO_PRECIOS.length} pedidos FINALIZADOS con su tipo y 2 ofertas`,
    finalizados === HISTORICO_PRECIOS.length,
    `${finalizados}`,
  );
  const tipos = [
    ...new Map(
      [...HISTORICO_PRECIOS, ACTO_1].map((h) => [h.tipoTrabajo, h]),
    ).values(),
  ];
  for (const t of tipos) {
    const e = await estimacion(api, 'admin', t.categoria, t.tipoTrabajo);
    chequear(
      `estimación por TIPO de "${t.tipoTrabajo}" (${t.categoria})`,
      e.nivel === 'TIPO' && e.muestras >= 8,
      rango(e),
    );
  }
}

async function verificarJuego(api, juego, salida, esc) {
  const c = salida.ctx;
  const id = (a) => salida.cuentas[a].id;

  console.log('\nCuentas (D10):');
  const me = {};
  for (const a of ['natali', 'alberto', 'martin', 'ramiro']) {
    me[a] = await api.como(a, 'GET', '/usuarios/me');
    const p = PERSONAJES_JUEGO[a];
    chequear(
      `${a}: nombre, apellido, barrio y foto`,
      me[a].nombre === p.nombre &&
        me[a].apellido === p.apellido &&
        me[a].barrio === p.barrio &&
        (await urlResponde(me[a].fotoUrl)),
    );
  }

  console.log('\nMartín (D4):');
  const m = me.martin;
  chequear(
    'GRATUITO con el cupo lleno (5/5)',
    m.plan === 'GRATUITO' && m.cupo?.usadas === 5 && m.cupo?.limite === 5,
    JSON.stringify(m.cupo),
  );
  chequear(
    'el cupo sigue lleno el 21/12',
    m.cupo?.proximaLiberacion && new Date(m.cupo.proximaLiberacion) > DEFENSA,
    m.cupo?.proximaLiberacion,
  );
  chequear(
    'oficio Carpintería',
    m.oficios?.map((o) => o.nombre).join() === 'Carpintería',
  );
  const docsM = lista(
    await api.como('martin', 'GET', '/usuarios/me/verificaciones'),
  );
  chequear(
    'sin documentación verificada y con 1 documento PENDIENTE',
    !m.docVerificado && docsM.length === 1 && docsM[0].estado === 'PENDIENTE',
  );

  console.log('\nAlberto (D5):');
  const al = me.alberto;
  chequear(
    'PREMIUM sin solicitud pendiente',
    al.plan === 'PREMIUM' && al.solicitudPlan === null,
  );
  chequear('documentación verificada', al.docVerificado === true);
  chequear(
    'oficios Gas + Plomería',
    al.oficios
      ?.map((o) => o.nombre)
      .sort()
      .join(', ') === 'Gas, Plomería',
  );
  const perfil = await api.como(
    'natali',
    'GET',
    `/especialistas/${id('alberto')}/perfil`,
  );
  chequear(
    'promedio 4,8 con 6 reseñas',
    perfil.promedioPuntuacion === 4.8 && perfil.cantidadCalificaciones === 6,
    `${perfil.promedioPuntuacion} / ${perfil.cantidadCalificaciones}`,
  );
  const cal = perfil.calificaciones ?? [];
  chequear(
    '1 reseña de trabajo cortado',
    cal.filter((x) => x.desenlace === 'CANCELADO_POR_CLIENTE').length === 1,
  );
  const porCliente = cal.reduce(
    (acc, x) => (
      (acc[JSON.stringify(x.cliente)] =
        (acc[JSON.stringify(x.cliente)] ?? 0) + 1),
      acc
    ),
    {},
  );
  chequear(
    'un cliente con dos trabajos',
    Object.values(porCliente).includes(2),
  );

  console.log('\nNatalí (D1, D2, D3, D9):');
  const calN = await api.como(
    'alberto',
    'GET',
    `/clientes/${id('natali')}/calificaciones`,
  );
  chequear(
    'promedio 4,7 con 3 calificaciones',
    calN.promedio === 4.7 && calN.cantidad === 3,
    `${calN.promedio} / ${calN.cantidad}`,
  );
  const estados = { D2: 'ABIERTO', D3: 'EN_PROGRESO', D9: 'EN_PROGRESO' };
  for (const d of PEDIDOS_DEMO) {
    const pedido = await api.como(
      'natali',
      'GET',
      `/orders/${c[`pedido.${d.clave}`]}`,
    );
    const props = lista(pedido.propuestas);
    const esp = id(d.propuesta.esp);
    const okProp = d.aceptar
      ? props.some((p) => p.especialistaId === esp && p.estado === 'ACEPTADA')
      : props.length === 1 &&
        props[0].especialistaId === esp &&
        props[0].estado === 'PENDIENTE';
    chequear(
      `${d.clave} "${d.titulo}" ${estados[d.clave]} (${d.aceptar ? 'con' : 'propuesta PENDIENTE de'} ${d.propuesta.esp})${d.foto ? ' con foto' : ''}`,
      pedido.estado === estados[d.clave] &&
        okProp &&
        (!d.foto || lista(pedido.fotos).length > 0),
      `${pedido.estado}, ${props.length} propuesta(s), ${lista(pedido.fotos).length} foto(s)`,
    );
    if (d.mensajes) {
      const msgs = lista(
        await api.como(
          'natali',
          'GET',
          `/chats/${c[`chat.${d.clave}`]}/messages`,
        ),
      );
      chequear(
        `${d.clave}: ${d.mensajes.length} mensajes en el chat`,
        msgs.length === d.mensajes.length,
        `${msgs.length}`,
      );
    }
  }

  console.log('\nRango de precio (Tanda S2):');
  for (const d of PEDIDOS_DEMO) {
    const e = await estimacion(api, 'natali', d.categoria, d.tipoTrabajo);
    chequear(
      `${d.clave} "${d.tipoTrabajo}": nivel TIPO y la oferta de ${d.propuesta.esp} (${pesos(d.propuesta.precio)}) adentro`,
      e.nivel === 'TIPO' &&
        d.propuesta.precio >= e.desde &&
        d.propuesta.precio <= e.hasta,
      rango(e),
    );
  }
  const e1 = await estimacion(api, 'natali', ACTO_1.categoria, ACTO_1.tipoTrabajo);
  chequear(
    `acto 1 "${ACTO_1.tipoTrabajo}": nivel TIPO`,
    e1.nivel === 'TIPO',
    rango(e1),
  );
  const d2Natali = await api.como('natali', 'GET', `/orders/${c['pedido.D2']}`);
  chequear(
    'D2: Natalí (dueña) recibe la estimación por TIPO',
    d2Natali.estimacion?.nivel === 'TIPO',
    d2Natali.estimacion ? rango(d2Natali.estimacion) : 'sin estimacion',
  );
  const d2Ramiro = await api.como('ramiro', 'GET', `/orders/${c['pedido.D2']}`);
  chequear(
    'D2: el especialista (Ramiro) no recibe estimacion',
    !('estimacion' in d2Ramiro),
  );

  console.log('\nFeed (D6):');
  const feedA = await api.como('alberto', 'GET', '/orders/feed');
  const idsA = lista(feedA).map((p) => p.id);
  const deAlberto = ['plom1', 'plom2', 'plom3', 'gas1'].map(
    (k) => esc.ctx[`pedido.${k}`],
  );
  chequear(
    'Alberto ve los pedidos de Plomería y Gas',
    deAlberto.every((x) => idsA.includes(x)),
    `${idsA.length} pedidos`,
  );
  chequear(
    'con fotoPortada en el que tiene foto',
    lista(feedA).find((p) => p.id === esc.ctx['pedido.plom1'])?.fotoPortada,
  );
  const otros = lista(
    await api.como('alberto', 'GET', '/orders/feed?alcance=otros'),
  ).map((p) => p.id);
  chequear(
    'Aire acondicionado y Electricidad visibles fuera de sus oficios',
    otros.includes(esc.ctx['pedido.aire']) &&
      otros.includes(esc.ctx['pedido.elec']),
  );
  const feedR = lista(await api.como('ramiro', 'GET', '/orders/feed'));
  chequear(
    'Ramiro ve el placard de Natalí y los 5 de Carpintería',
    [
      c['pedido.D2'],
      ...PROPUESTAS_MARTIN.map((p) => esc.ctx[`pedido.${p.pedido}`]),
    ].every((x) => feedR.some((p) => p.id === x)),
  );

  console.log('\nPedido que no corresponde (J-05):');
  const f = PEDIDO_FLETE;
  const idFlete = c[`pedido.${f.clave}`];
  if (!idFlete) chequear(`"${f.titulo}" cargado`, false, 'falta pedido.flete en la salida');
  else {
    const pf = await api.como('admin', 'GET', `/orders/${idFlete}`);
    chequear(
      `"${f.titulo}" de Lucía: ABIERTO, ${f.categoria}, "${f.tipoTrabajo}", 0 propuestas, 1 foto`,
      pf.estado === 'ABIERTO' &&
        pf.clienteId === id(f.cliente) &&
        pf.categoria?.nombre === f.categoria &&
        pf.tipoTrabajo === f.tipoTrabajo &&
        pf.descripcion === f.descripcion &&
        lista(pf.propuestas).length === 0 &&
        lista(pf.fotos).length === 1,
      `${pf.estado}, ${pf.categoria?.nombre}, ${lista(pf.propuestas).length} propuesta(s), ${lista(pf.fotos).length} foto(s)`,
    );
    for (const a of ['alberto', 'martin', 'ramiro']) {
      const feed = lista(await api.como(a, 'GET', '/orders/feed'));
      chequear(
        `no aparece en el feed (Mis oficios) de ${a}`,
        !feed.some((p) => p.id === idFlete),
        `${feed.length} pedidos`,
      );
    }
  }

  console.log('\nAdmin (D7 y pendientes):');
  const reportes = lista(await api.como('admin', 'GET', '/reports'));
  chequear(
    'reporte pendiente del juego',
    reportes.some((r) => r.id === c['reporte.D7'] && r.revisado === false),
  );
  const verifs = lista(await api.como('admin', 'GET', '/admin/verificaciones'));
  chequear(
    'el documento de Martín está en la cola',
    verifs.some((v) => v.id === c['verificacion.martin']),
  );
  const sols = lista(await api.como('admin', 'GET', '/admin/solicitudes'));
  const ids = Object.values(salida.cuentas).map((x) => x.id);
  chequear(
    'sin solicitudes pendientes del juego',
    !sols.some((s) => ids.some((u) => JSON.stringify(s).includes(u))),
  );
}

async function main() {
  const o = parsearArgs(
    process.argv.slice(2),
    ['escenografia'],
    ['juego', 'api', 'salida'],
  );
  if (!o.escenografia === !o.juego)
    throw new Error('Indicá --escenografia o --juego <nombre>');
  const juego = o.escenografia ? 'escenografia' : o.juego;
  configDe(juego);
  const dir = path.resolve(o.salida ?? SALIDA_POR_DEFECTO);
  const leer = (n) =>
    JSON.parse(fs.readFileSync(path.join(dir, `${n}.json`), 'utf8'));
  const salida = leer(juego);
  if (salida.estado !== 'completo')
    throw new Error(`${juego}.json no está completo (estado ${salida.estado})`);
  const api = crearApi(
    (o.api ?? salida.api ?? API_POR_DEFECTO).replace(/\/$/, ''),
  );
  console.log(`\n=== Verificación Tanda J · ${juego} · ${api.base} ===`);

  const admin = credencialesAdmin();
  await api.login('admin', admin.email, admin.password);
  if (juego === 'escenografia') await verificarEscenografia(api, salida);
  else {
    const password = passwordDelJuego(claveCredencial(juego), { crear: false });
    for (const a of ['natali', 'alberto', 'martin', 'ramiro'])
      await api.login(a, salida.cuentas[a].email, password);
    await verificarJuego(api, juego, salida, leer('escenografia'));
  }
  const fallas = resultados.filter((r) => !r.ok).length;
  console.log(
    `\n${resultados.length - fallas}/${resultados.length} chequeos OK.`,
  );
  if (fallas > 0) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`\nERROR: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
