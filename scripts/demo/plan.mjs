// Tanda J: arma el plan de requests (datos puros, sin red) de la escenografía y
// de cada juego. cargar-juego.mjs lo ejecuta; --dry-run solo lo imprime.
//
// Un paso es uno de:
//   { tipo: 'registro', actor, cuerpo }                       POST /auth/register + login → usuario.<actor>
//   { tipo: 'http', actor, metodo, ruta, cuerpo?, guardar? }  guardar: { claveCtx: 'campo.de.la.respuesta' }
//   { tipo: 'subida', actor, ruta, archivo, campos?, opcional?, guardar? }  multipart, campo 'archivo'
//   { tipo: 'mensajes', chat, mensajes: [{ actor, texto }] }  por Socket.IO (send_message)
// Las referencias van entre llaves: {pedido.D2}, {usuario.alberto}, {cat:Plomería},
// {esc.pedido.carp1} (sale de ..\demo-juegos\escenografia.json).
import {
  CATEGORIAS,
  ESCENOGRAFIA,
  HISTORICO_PRECIOS,
  JUEGOS,
  PEDIDO_FLETE,
  PEDIDOS_DEMO,
  PEDIDOS_ESCENOGRAFIA,
  PERSONAJES_ESCENOGRAFIA,
  PERSONAJES_JUEGO,
  PROPUESTAS_MARTIN,
  REPORTE_ESCENOGRAFIA,
  REPORTE_JUEGO,
  TRABAJOS_PREVIOS,
  VERIFICACIONES,
} from './datos.mjs';

export const NOMBRES_JUEGO = Object.keys(JUEGOS);

/** Config de email de un juego ('escenografia' incluida). */
export function configDe(juego) {
  if (juego === 'escenografia') return ESCENOGRAFIA;
  const c = JUEGOS[juego];
  if (!c)
    throw new Error(
      `Juego desconocido: ${juego} (${NOMBRES_JUEGO.join(', ')})`,
    );
  return c;
}

export function emailDe(actor, juego) {
  const { dominio, sufijo } = configDe(juego);
  return `${actor}${sufijo}@${dominio}`;
}

/** Clave de .env.demo.local con la contraseña del juego. */
export function claveCredencial(juego) {
  return `DEMO_PASS_${juego.toUpperCase().replace(/-/g, '_')}`;
}

export function personajesDe(juego) {
  return juego === 'escenografia' ? PERSONAJES_ESCENOGRAFIA : PERSONAJES_JUEGO;
}

// ------------------------------------------------------------------ helpers

const registro = (actor, p) => ({
  tipo: 'registro',
  actor,
  cuerpo: { nombre: p.nombre, apellido: p.apellido, rol: p.rol },
});

const perfil = (actor, p) => ({
  tipo: 'http',
  actor,
  metodo: 'PATCH',
  ruta: '/usuarios/me',
  cuerpo: {
    telefono: p.telefono,
    barrio: p.barrio,
    ...(p.rol === 'ESPECIALISTA' && {
      descripcion: p.descripcion,
      especialidad: p.especialidad,
      experiencia: p.experiencia,
      categoriaIds: p.oficios.map((o) => `{cat:${o}}`),
    }),
  },
});

const crearPedido = (clave, p, barrio) => ({
  tipo: 'http',
  actor: p.cliente,
  metodo: 'POST',
  ruta: '/orders',
  cuerpo: {
    titulo: p.titulo,
    descripcion: p.descripcion,
    categoriaId: `{cat:${p.categoria}}`,
    barrio,
    ...(p.tipoTrabajo !== undefined && { tipoTrabajo: p.tipoTrabajo }),
  },
  guardar: { [`pedido.${clave}`]: 'id' },
});

const fotoPedido = (clave, cliente, foto) => ({
  tipo: 'subida',
  actor: cliente,
  ruta: `/orders/{pedido.${clave}}/fotos`,
  archivo: `pedidos/${foto}`,
  opcional: true,
});

const proponer = (
  clave,
  esp,
  precio,
  mensaje,
  pedidoRef = `{pedido.${clave}}`,
) => ({
  tipo: 'http',
  actor: esp,
  metodo: 'POST',
  ruta: '/proposals',
  cuerpo: { orderId: pedidoRef, precio, mensaje },
  guardar: { [`propuesta.${clave}`]: 'id' },
});

const aceptar = (clave, cliente) => ({
  tipo: 'http',
  actor: cliente,
  metodo: 'PATCH',
  ruta: `/proposals/{propuesta.${clave}}/accept`,
});

const abrirChat = (clave, cliente, esp) => ({
  tipo: 'http',
  actor: cliente,
  metodo: 'POST',
  ruta: '/chats',
  cuerpo: { pedidoId: `{pedido.${clave}}`, especialistaId: `{usuario.${esp}}` },
  guardar: { [`chat.${clave}`]: 'id' },
});

const reportar = (clave, actor, motivo) => ({
  tipo: 'http',
  actor,
  metodo: 'POST',
  ruta: '/reports',
  cuerpo: { chatId: `{chat.${clave}}`, motivo },
  guardar: { [`reporte.${clave}`]: 'id' },
});

// ------------------------------------------------------------------ planes

export function planEscenografia() {
  const pasos = [];
  const P = PERSONAJES_ESCENOGRAFIA;
  for (const [actor, p] of Object.entries(P)) pasos.push(registro(actor, p));
  for (const [actor, p] of Object.entries(P)) pasos.push(perfil(actor, p));
  for (const ped of PEDIDOS_ESCENOGRAFIA) {
    pasos.push(crearPedido(ped.clave, ped, P[ped.cliente].barrio));
    if (ped.foto) pasos.push(fotoPedido(ped.clave, ped.cliente, ped.foto));
  }
  const r = REPORTE_ESCENOGRAFIA;
  pasos.push(
    proponer(r.pedido, r.esp, r.propuesta.precio, r.propuesta.mensaje),
    abrirChat(r.pedido, r.cliente, r.esp),
    { tipo: 'mensajes', chat: `{chat.${r.pedido}}`, mensajes: r.mensajes },
    reportar(r.pedido, r.cliente, r.motivo),
  );
  // Histórico de precios: relleno PREMIUM (antes de su 6.ª oferta) y, por
  // pedido, crear → 2 ofertas → aceptar una → finalizar.
  for (const [actor, p] of Object.entries(P)) {
    if (p.plan === 'PREMIUM')
      pasos.push({
        tipo: 'http',
        actor: 'admin',
        metodo: 'PATCH',
        ruta: `/admin/usuarios/{usuario.${actor}}/plan`,
        cuerpo: { plan: 'PREMIUM' },
      });
  }
  for (const h of HISTORICO_PRECIOS) {
    pasos.push(crearPedido(h.clave, h, P[h.cliente].barrio));
    h.ofertas.forEach((o, j) =>
      pasos.push(
        proponer(`${h.clave}.${j}`, o.esp, o.precio, o.mensaje, `{pedido.${h.clave}}`),
      ),
    );
    pasos.push(aceptar(`${h.clave}.${h.aceptar}`, h.cliente), {
      tipo: 'http',
      actor: h.cliente,
      metodo: 'PATCH',
      ruta: `/orders/{pedido.${h.clave}}/finalizar`,
      cuerpo: h.finalizar,
    });
  }
  return pasos;
}

export function planJuego() {
  const pasos = [];
  const P = PERSONAJES_JUEGO;
  // 1. Cuentas, perfiles y fotos (D10)
  for (const [actor, p] of Object.entries(P)) pasos.push(registro(actor, p));
  for (const [actor, p] of Object.entries(P)) pasos.push(perfil(actor, p));
  for (const [actor, p] of Object.entries(P)) {
    if (p.avatar)
      pasos.push({
        tipo: 'subida',
        actor,
        ruta: '/usuarios/me/foto',
        archivo: `avatares/${actor}`,
      });
  }
  // 2. Documentación (D5 aprobada por el admin, D4 pendiente)
  for (const v of VERIFICACIONES) {
    pasos.push({
      tipo: 'subida',
      actor: v.actor,
      ruta: '/usuarios/me/verificaciones',
      archivo: v.archivo,
      campos: { tipo: v.tipo },
      guardar: { [`verificacion.${v.actor}`]: 'id' },
    });
    if (v.aprobar) {
      pasos.push({
        tipo: 'http',
        actor: 'admin',
        metodo: 'PATCH',
        ruta: `/admin/verificaciones/{verificacion.${v.actor}}`,
        cuerpo: { estado: 'APROBADO' },
      });
    }
  }
  // 3. Alberto PREMIUM por solicitud aprobada (antes de su 6.ª propuesta)
  pasos.push(
    {
      tipo: 'http',
      actor: 'alberto',
      metodo: 'POST',
      ruta: '/solicitudes',
      cuerpo: {
        tipo: 'CAMBIO_PLAN',
        plan: 'PREMIUM',
        motivo: 'Trabajo todos los días y necesito enviar más propuestas.',
      },
      guardar: { 'solicitud.alberto': 'id' },
    },
    {
      tipo: 'http',
      actor: 'admin',
      metodo: 'PATCH',
      ruta: '/admin/solicitudes/{solicitud.alberto}/aprobar',
    },
  );
  // 4. Trabajos previos (reseñas de D1 y D5)
  for (const t of TRABAJOS_PREVIOS) {
    pasos.push(
      crearPedido(t.clave, t, P[t.cliente].barrio),
      proponer(t.clave, t.esp, t.precio, t.mensaje),
      aceptar(t.clave, t.cliente),
    );
    if (t.cortado) {
      pasos.push(
        {
          tipo: 'http',
          actor: t.cliente,
          metodo: 'PATCH',
          ruta: `/orders/{pedido.${t.clave}}/cancel`,
          cuerpo: { motivo: t.cortado.motivo },
        },
        {
          tipo: 'http',
          actor: t.cliente,
          metodo: 'POST',
          ruta: '/calificaciones',
          cuerpo: { propuestaId: `{propuesta.${t.clave}}`, ...t.aEsp },
        },
      );
    } else {
      pasos.push({
        tipo: 'http',
        actor: t.cliente,
        metodo: 'PATCH',
        ruta: `/orders/{pedido.${t.clave}}/finalizar`,
        cuerpo: t.aEsp,
      });
    }
    if (t.aCliente) {
      pasos.push({
        tipo: 'http',
        actor: t.esp,
        metodo: 'POST',
        ruta: '/calificaciones',
        cuerpo: { propuestaId: `{propuesta.${t.clave}}`, ...t.aCliente },
      });
    }
  }
  // 5. D2, D3 y D9
  for (const d of PEDIDOS_DEMO) {
    pasos.push(crearPedido(d.clave, d, P[d.cliente].barrio));
    if (d.foto) pasos.push(fotoPedido(d.clave, d.cliente, d.foto));
    pasos.push(
      proponer(
        d.clave,
        d.propuesta.esp,
        d.propuesta.precio,
        d.propuesta.mensaje,
      ),
    );
    if (d.aceptar) pasos.push(aceptar(d.clave, d.cliente));
    if (d.mensajes) {
      pasos.push(abrirChat(d.clave, d.cliente, d.propuesta.esp), {
        tipo: 'mensajes',
        chat: `{chat.${d.clave}}`,
        mensajes: d.mensajes,
      });
    }
  }
  // 6. D4: las 5 propuestas de Martín (cupo lleno)
  for (const m of PROPUESTAS_MARTIN) {
    pasos.push(
      proponer(
        `martin.${m.pedido}`,
        'martin',
        m.precio,
        m.mensaje,
        `{esc.pedido.${m.pedido}}`,
      ),
    );
  }
  // 7. D7 del juego
  const r = REPORTE_JUEGO;
  pasos.push(
    crearPedido(r.clave, r, P[r.cliente].barrio),
    proponer(r.clave, r.propuesta.esp, r.propuesta.precio, r.propuesta.mensaje),
    abrirChat(r.clave, r.cliente, r.propuesta.esp),
    { tipo: 'mensajes', chat: `{chat.${r.clave}}`, mensajes: r.mensajes },
    reportar(r.clave, r.cliente, r.motivo),
  );
  // 8. J-05: el pedido "que no corresponde" (también sale solo con --solo flete)
  pasos.push(...planFlete());
  return pasos;
}

/** J-05: Lucía crea "Flete de un sillón" con su foto (la foto no es opcional). */
export function planFlete() {
  const f = PEDIDO_FLETE;
  return [
    crearPedido(f.clave, f, PERSONAJES_JUEGO[f.cliente].barrio),
    { ...fotoPedido(f.clave, f.cliente, f.foto), opcional: false },
  ];
}

// ------------------------------------------------------------------ referencias

const REF = /\{([^{}]+)\}/g;

/** Todas las referencias {x} de un valor (strings, arrays y objetos). */
export function referencias(valor, out = []) {
  if (typeof valor === 'string')
    for (const m of valor.matchAll(REF)) out.push(m[1]);
  else if (Array.isArray(valor)) valor.forEach((v) => referencias(v, out));
  else if (valor && typeof valor === 'object')
    Object.values(valor).forEach((v) => referencias(v, out));
  return out;
}

/** Reemplaza las referencias. Un string que es solo "{x}" toma el valor tal cual. */
export function resolver(valor, ctx, { estricto = true } = {}) {
  if (typeof valor === 'string') {
    const solo = valor.match(/^\{([^{}]+)\}$/);
    if (solo) {
      if (solo[1] in ctx) return ctx[solo[1]];
      if (estricto) throw new Error(`Referencia sin valor: {${solo[1]}}`);
      return valor;
    }
    return valor.replace(REF, (todo, k) => {
      if (k in ctx) return String(ctx[k]);
      if (estricto) throw new Error(`Referencia sin valor: {${k}}`);
      return todo;
    });
  }
  if (Array.isArray(valor))
    return valor.map((v) => resolver(v, ctx, { estricto }));
  if (valor && typeof valor === 'object') {
    return Object.fromEntries(
      Object.entries(valor).map(([k, v]) => [
        k,
        resolver(v, ctx, { estricto }),
      ]),
    );
  }
  return valor;
}

/** Claves de contexto que deja un paso. */
export function producidas(paso) {
  const claves = Object.keys(paso.guardar ?? {});
  if (paso.tipo === 'registro') claves.push(`usuario.${paso.actor}`);
  return claves;
}

/**
 * Valida el orden: cada referencia y cada actor existen antes de usarse; sin
 * claves repetidas; categorías del seed. `externas` = claves que vienen de
 * afuera (las esc.* de la escenografía). Devuelve los errores.
 */
export function validarPlan(pasos, externas = []) {
  const errores = [];
  const ctx = new Set(externas);
  const actores = new Set(['admin']);
  pasos.forEach((paso, i) => {
    const donde = `paso ${i + 1} (${paso.tipo} ${paso.ruta ?? paso.chat ?? paso.actor})`;
    const usados =
      paso.tipo === 'mensajes'
        ? paso.mensajes.map((m) => m.actor)
        : [paso.actor];
    for (const a of usados)
      if (!actores.has(a) && paso.tipo !== 'registro')
        errores.push(`${donde}: el actor ${a} no está registrado`);
    for (const ref of referencias([paso.ruta, paso.cuerpo, paso.chat])) {
      if (ref.startsWith('cat:')) {
        if (!CATEGORIAS.includes(ref.slice(4)))
          errores.push(`${donde}: categoría desconocida ${ref}`);
      } else if (!ctx.has(ref))
        errores.push(`${donde}: {${ref}} se usa antes de existir`);
    }
    for (const c of producidas(paso)) {
      if (ctx.has(c)) errores.push(`${donde}: ${c} repetida`);
      ctx.add(c);
    }
    if (paso.tipo === 'registro') actores.add(paso.actor);
  });
  return errores;
}

// ------------------------------------------------------------------ impresión

const corto = (v) => {
  if (typeof v === 'string')
    return v.length > 38
      ? JSON.stringify(`${v.slice(0, 36)}…`)
      : JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(corto).join(', ')}]`;
  if (v && typeof v === 'object')
    return `{${Object.entries(v)
      .map(([k, x]) => `${k}: ${corto(x)}`)
      .join(', ')}}`;
  return String(v);
};

export function describir(paso, juego) {
  const quien = (paso.actor ?? '').padEnd(9);
  const guarda = producidas(paso).length
    ? `  → ${producidas(paso).join(', ')}`
    : '';
  switch (paso.tipo) {
    case 'registro':
      return `${quien} POST   /auth/register + /auth/login  ${emailDe(paso.actor, juego)} (${paso.cuerpo.rol})${guarda}`;
    case 'http':
      return `${quien} ${paso.metodo.padEnd(6)} ${paso.ruta}${paso.cuerpo ? `  ${corto(paso.cuerpo)}` : ''}${guarda}`;
    case 'subida':
      return `${quien} POST   ${paso.ruta}  archivo=${paso.archivo}${paso.campos ? ` ${corto(paso.campos)}` : ''}${paso.opcional ? ' (opcional)' : ''}${guarda}`;
    case 'mensajes':
      return `${'socket'.padEnd(9)} send_message ×${paso.mensajes.length} en ${paso.chat}: ${paso.mensajes.map((m) => m.actor).join(' → ')}`;
    default:
      return JSON.stringify(paso);
  }
}

/** Resumen: requests por tipo y método (para el dry run y los tests). */
export function resumen(pasos) {
  const r = { pasos: pasos.length, requests: 0, porRuta: {} };
  const suma = (k, n = 1) => {
    r.porRuta[k] = (r.porRuta[k] ?? 0) + n;
    r.requests += n;
  };
  for (const p of pasos) {
    if (p.tipo === 'registro') {
      suma('POST /auth/register');
      suma('POST /auth/login');
    } else if (p.tipo === 'http')
      suma(`${p.metodo} ${p.ruta.replace(/\{[^}]+\}/g, ':id')}`);
    else if (p.tipo === 'subida')
      suma(`POST ${p.ruta.replace(/\{[^}]+\}/g, ':id')}`);
    else if (p.tipo === 'mensajes')
      suma('socket send_message', p.mensajes.length);
  }
  return r;
}
