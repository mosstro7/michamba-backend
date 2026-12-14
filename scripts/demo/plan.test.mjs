// Tests del plan de carga (sin red): node --test scripts/demo/
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ACTO_1,
  CATEGORIAS,
  ESPECIALISTAS_HISTORICO,
  FOTOS_PEDIDOS,
  HISTORICO_PRECIOS,
  JUEGOS,
  OFERTAS_EN_VIVO,
  PEDIDOS_DEMO,
  PEDIDOS_ESCENOGRAFIA,
  PERSONAJES_ESCENOGRAFIA,
  PERSONAJES_JUEGO,
  PROPUESTAS_MARTIN,
  REPORTE_ESCENOGRAFIA,
  REPORTE_JUEGO,
  TIPOS_TRABAJO,
  TRABAJOS_PREVIOS,
} from './datos.mjs';
import { generarPassword } from './comun.mjs';
import {
  claveCredencial,
  emailDe,
  planEscenografia,
  planFlete,
  planJuego,
  producidas,
  referencias,
  resolver,
  resumen,
  validarPlan,
} from './plan.mjs';

const clavesEscenografia = () =>
  planEscenografia()
    .flatMap(producidas)
    .map((k) => `esc.${k}`);
const promedio = (xs) =>
  Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10;

test('los dos planes son válidos: nada se usa antes de existir', () => {
  assert.deepEqual(validarPlan(planEscenografia()), []);
  assert.deepEqual(validarPlan(planJuego(), clavesEscenografia()), []);
});

test('validarPlan detecta referencias adelantadas, actores sin registrar y categorías inventadas', () => {
  const pasos = [
    {
      tipo: 'http',
      actor: 'natali',
      metodo: 'POST',
      ruta: '/orders',
      cuerpo: { categoriaId: '{cat:Fontanería}' },
    },
    { tipo: 'registro', actor: 'natali', cuerpo: {} },
    {
      tipo: 'http',
      actor: 'natali',
      metodo: 'PATCH',
      ruta: '/proposals/{propuesta.x}/accept',
    },
  ];
  const errores = validarPlan(pasos);
  assert.equal(errores.length, 3);
  assert.match(errores[0], /actor natali no está registrado/);
  assert.match(errores[1], /categoría desconocida cat:Fontanería/);
  assert.match(errores[2], /\{propuesta\.x\} se usa antes de existir/);
});

test('el juego sin la escenografía no valida (necesita sus pedidos)', () => {
  assert.ok(
    validarPlan(planJuego()).some((e) => e.includes('esc.pedido.carp1')),
  );
});

test('emails: demo y reserva en @demo.test, ensayos y video en @prueba.test, todos distintos', () => {
  assert.equal(emailDe('natali', 'demo'), 'natali@demo.test');
  assert.equal(emailDe('natali', 'ensayo-1'), 'natali.ensayo1@prueba.test');
  assert.equal(emailDe('natali', 'reserva'), 'natali.reserva@demo.test');
  assert.equal(emailDe('valeria', 'escenografia'), 'valeria@demo.test');
  const todos = [
    ...Object.keys(PERSONAJES_ESCENOGRAFIA).map((a) =>
      emailDe(a, 'escenografia'),
    ),
    ...Object.keys(JUEGOS).flatMap((j) =>
      Object.keys(PERSONAJES_JUEGO).map((a) => emailDe(a, j)),
    ),
  ];
  assert.equal(new Set(todos).size, todos.length);
  for (const j of ['ensayo-1', 'ensayo-2', 'video']) {
    for (const a of Object.keys(PERSONAJES_JUEGO))
      assert.match(emailDe(a, j), /@prueba\.test$/);
  }
  for (const e of todos) assert.notEqual(e, 'admin@michamba.com');
  assert.ok(
    todos
      .filter((e) => e.endsWith('@demo.test'))
      .every((e) => !e.endsWith('@prueba.test')),
  );
});

test('juegos desconocidos se rechazan y la credencial tiene clave por juego', () => {
  assert.throws(() => emailDe('natali', 'ensayo-3'), /Juego desconocido/);
  assert.equal(claveCredencial('ensayo-1'), 'DEMO_PASS_ENSAYO_1');
  assert.equal(claveCredencial('escenografia'), 'DEMO_PASS_ESCENOGRAFIA');
});

test('nombres y apellidos cumplen el registro (1-60 sin espacios de más)', () => {
  for (const p of [
    ...Object.values(PERSONAJES_JUEGO),
    ...Object.values(PERSONAJES_ESCENOGRAFIA),
  ]) {
    for (const v of [p.nombre, p.apellido]) {
      assert.ok(v.length >= 1 && v.length <= 60 && v === v.trim(), v);
    }
  }
  assert.deepEqual(
    ['natali', 'alberto', 'martin', 'ramiro'].map(
      (a) => PERSONAJES_JUEGO[a].nombre,
    ),
    ['Natalí', 'Alberto', 'Martín', 'Ramiro'],
  );
});

test('D4: Martín es GRATUITO y manda exactamente 5 propuestas, todas en Carpintería de la escenografía', () => {
  const props = planJuego().filter(
    (p) => p.ruta === '/proposals' && p.actor === 'martin',
  );
  assert.equal(props.length, 5);
  const carp = new Set(
    PEDIDOS_ESCENOGRAFIA.filter((p) => p.categoria === 'Carpintería').map(
      (p) => `{esc.pedido.${p.clave}}`,
    ),
  );
  assert.ok(props.every((p) => carp.has(p.cuerpo.orderId)));
  assert.ok(
    !planJuego().some(
      (p) =>
        p.actor === 'admin' &&
        /plan/.test(p.ruta ?? '') &&
        JSON.stringify(p).includes('martin'),
    ),
  );
  assert.equal(new Set(props.map((p) => p.cuerpo.orderId)).size, 5);
});

test('D5: Alberto pasa a PREMIUM antes de superar 5 propuestas', () => {
  const pasos = planJuego();
  const aprobacion = pasos.findIndex(
    (p) => p.ruta === '/admin/solicitudes/{solicitud.alberto}/aprobar',
  );
  const propsAlberto = pasos
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.ruta === '/proposals' && p.actor === 'alberto');
  assert.ok(propsAlberto.length > 5);
  assert.ok(aprobacion >= 0 && aprobacion < propsAlberto[0].i);
  const solicitud = pasos.find((p) => p.ruta === '/solicitudes');
  assert.deepEqual(
    { tipo: solicitud.cuerpo.tipo, plan: solicitud.cuerpo.plan },
    { tipo: 'CAMBIO_PLAN', plan: 'PREMIUM' },
  );
});

test('D5 y D1: promedios ~4,8 (6 puntajes) para Alberto y ~4,7 para Natalí, con un corte y un cliente con dos trabajos', () => {
  const deAlberto = TRABAJOS_PREVIOS.filter((t) => t.esp === 'alberto');
  assert.equal(deAlberto.length, 6);
  assert.equal(promedio(deAlberto.map((t) => t.aEsp.puntuacion)), 4.8);
  assert.equal(deAlberto.filter((t) => t.cortado).length, 1);
  assert.equal(deAlberto.filter((t) => t.cliente === 'natali').length, 2);
  const aNatali = TRABAJOS_PREVIOS.filter(
    (t) => t.cliente === 'natali' && t.aCliente,
  ).map((t) => t.aCliente.puntuacion);
  assert.equal(aNatali.length, 3);
  assert.equal(promedio(aNatali), 4.7);
});

test('cada trabajo previo: pedido → propuesta → aceptar → finalizar (o cancelar + calificar)', () => {
  const pasos = planJuego();
  for (const t of TRABAJOS_PREVIOS) {
    const i = (pred) => pasos.findIndex(pred);
    const pedido = i((p) => p.guardar?.[`pedido.${t.clave}`]);
    const prop = i((p) => p.guardar?.[`propuesta.${t.clave}`]);
    const acept = i(
      (p) => p.ruta === `/proposals/{propuesta.${t.clave}}/accept`,
    );
    const cierre = i(
      (p) =>
        p.ruta ===
        `/orders/{pedido.${t.clave}}/${t.cortado ? 'cancel' : 'finalizar'}`,
    );
    assert.ok(pedido < prop && prop < acept && acept < cierre, t.clave);
    if (t.cortado) {
      const calif = pasos[cierre + 1];
      assert.equal(calif.ruta, '/calificaciones');
      assert.equal(calif.actor, t.cliente);
      assert.ok(pasos[cierre].cuerpo.motivo.length > 0);
    }
  }
});

test('D6: entre 10 y 15 pedidos, con Aire acondicionado, rubros ajenos a Alberto y fotos', () => {
  assert.ok(
    PEDIDOS_ESCENOGRAFIA.length >= 10 && PEDIDOS_ESCENOGRAFIA.length <= 15,
  );
  const cats = PEDIDOS_ESCENOGRAFIA.map((p) => p.categoria);
  assert.ok(cats.includes('Aire acondicionado'));
  assert.ok(cats.some((c) => !PERSONAJES_JUEGO.alberto.oficios.includes(c)));
  assert.equal(cats.filter((c) => c === 'Carpintería').length, 5);
  assert.ok(
    new Set(
      PEDIDOS_ESCENOGRAFIA.map(
        (p) => PERSONAJES_ESCENOGRAFIA[p.cliente].barrio,
      ),
    ).size >= 4,
  );
  assert.ok(
    planEscenografia()
      .filter((p) => p.tipo === 'subida')
      .every((p) => p.opcional),
  );
});

test('D2, D3, D7 y D9 en el plan del juego; D7 también en la escenografía', () => {
  const pasos = planJuego();
  for (const k of ['D2', 'D3', 'D9', 'D7'])
    assert.ok(
      pasos.some((p) => p.guardar?.[`pedido.${k}`]),
      k,
    );
  assert.ok(pasos.some((p) => p.ruta === '/reports'));
  assert.ok(planEscenografia().some((p) => p.ruta === '/reports'));
  const mensajes = pasos
    .filter((p) => p.tipo === 'mensajes')
    .map((p) => [p.chat, p.mensajes.length]);
  assert.deepEqual(mensajes, [
    ['{chat.D3}', 4],
    ['{chat.D9}', 3],
    ['{chat.D7}', 2],
  ]);
});

test('fotos de pedidos esperadas y documentos: los de Martín quedan pendientes', () => {
  assert.deepEqual(FOTOS_PEDIDOS.sort(), [
    'aire',
    'enchufe',
    'flete',
    'flexible',
    'mesa',
    'pared',
    'pileta',
    'placard',
    'termotanque',
  ]);
  const pasos = planJuego();
  assert.ok(
    pasos.some(
      (p) => p.ruta === '/admin/verificaciones/{verificacion.alberto}',
    ),
  );
  assert.ok(
    !pasos.some(
      (p) => p.ruta === '/admin/verificaciones/{verificacion.martin}',
    ),
  );
});

test('resolver reemplaza referencias enteras (conserva el tipo) y dentro de strings', () => {
  const ctx = { 'pedido.D2': 'p1', 'cat:Gas': 'c9', n: 5 };
  assert.deepEqual(
    resolver(
      {
        a: '{pedido.D2}',
        b: '/orders/{pedido.D2}/fotos',
        c: ['{cat:Gas}'],
        d: '{n}',
        e: 7,
      },
      ctx,
    ),
    {
      a: 'p1',
      b: '/orders/p1/fotos',
      c: ['c9'],
      d: 5,
      e: 7,
    },
  );
  assert.throws(() => resolver('{chat.X}', ctx), /Referencia sin valor/);
  assert.equal(resolver('{chat.X}', ctx, { estricto: false }), '{chat.X}');
  assert.deepEqual(referencias({ a: ['{x}', 'y {z}'] }), ['x', 'z']);
});

test('resumen cuenta requests por ruta', () => {
  const r = resumen(planJuego());
  assert.equal(
    r.porRuta['POST /auth/register'],
    Object.keys(PERSONAJES_JUEGO).length,
  );
  assert.equal(r.porRuta['socket send_message'], 9);
  assert.equal(r.porRuta['PATCH /orders/:id/finalizar'], 6);
  assert.equal(r.porRuta['PATCH /orders/:id/cancel'], 1);
});

// ------------------------------------------------ Tanda S2: tipo y rango de precio

/** Igual que armarEstimacion del backend (p25-p75 interpolado, centenas). */
const percentil = (xs, p) => {
  const pos = (xs.length - 1) * p;
  const a = Math.floor(pos);
  const b = Math.ceil(pos);
  return xs[a] + (xs[b] - xs[a]) * (pos - a);
};
const centenas = (n) => Math.round(n / 100) * 100;
const rangoDe = (precios) => {
  const xs = [...precios].sort((a, b) => a - b);
  return {
    desde: centenas(percentil(xs, 0.25)),
    hasta: centenas(percentil(xs, 0.75)),
    mediana: centenas(percentil(xs, 0.5)),
  };
};

const pedidosCreados = (pasos) => pasos.filter((p) => p.ruta === '/orders');

test('ningún pedido manda costoAproximado; todo tipoTrabajo es un chip del front de su rubro', () => {
  const todos = [
    ...pedidosCreados(planEscenografia()),
    ...pedidosCreados(planJuego()),
  ];
  assert.ok(todos.every((p) => !('costoAproximado' in p.cuerpo)));
  const usados = [
    ...PEDIDOS_ESCENOGRAFIA,
    ...PEDIDOS_DEMO,
    ...HISTORICO_PRECIOS,
    REPORTE_JUEGO,
    ACTO_1,
  ].filter((p) => p.tipoTrabajo !== undefined);
  assert.ok(usados.length > 20);
  for (const p of usados)
    assert.ok(
      TIPOS_TRABAJO[p.categoria]?.includes(p.tipoTrabajo),
      `${p.clave ?? p.titulo}: "${p.tipoTrabajo}" no es un chip de ${p.categoria}`,
    );
  assert.deepEqual(Object.keys(TIPOS_TRABAJO).sort(), [...CATEGORIAS].sort());
  for (const d of PEDIDOS_DEMO) assert.ok(d.tipoTrabajo, d.clave);
});

test('histórico: 4 tipos × 4 pedidos × 2 ofertas, sin protagonistas, crear → ofertas → aceptar → finalizar', () => {
  assert.equal(HISTORICO_PRECIOS.length, 16);
  const porTipo = {};
  for (const h of HISTORICO_PRECIOS)
    porTipo[h.tipoTrabajo] = (porTipo[h.tipoTrabajo] ?? 0) + 1;
  assert.deepEqual(Object.values(porTipo), [4, 4, 4, 4]);
  const protagonistas = Object.keys(PERSONAJES_JUEGO);
  const pasos = planEscenografia();
  for (const h of HISTORICO_PRECIOS) {
    assert.equal(h.ofertas.length, 2);
    for (const o of h.ofertas) {
      assert.ok(!protagonistas.includes(o.esp), o.esp);
      assert.ok(ESPECIALISTAS_HISTORICO[o.esp], o.esp);
      assert.ok(
        PERSONAJES_ESCENOGRAFIA[o.esp].oficios.includes(h.categoria),
        `${o.esp} no tiene el oficio ${h.categoria}`,
      );
    }
    const i = (pred) => pasos.findIndex(pred);
    const crear = i((p) => p.guardar?.[`pedido.${h.clave}`]);
    const ofertas = h.ofertas.map((_, j) =>
      i((p) => p.guardar?.[`propuesta.${h.clave}.${j}`]),
    );
    const acept = i(
      (p) => p.ruta === `/proposals/{propuesta.${h.clave}.0}/accept`,
    );
    const fin = i((p) => p.ruta === `/orders/{pedido.${h.clave}}/finalizar`);
    assert.ok(crear >= 0 && ofertas.every((o) => o > crear), h.clave);
    assert.ok(ofertas.every((o) => o < acept) && acept < fin, h.clave);
    assert.equal(pasos[crear].cuerpo.tipoTrabajo, h.tipoTrabajo);
    assert.equal(pasos[fin].actor, h.cliente);
  }
});

test('los especialistas de relleno pasan a PREMIUM antes de su primera oferta', () => {
  const pasos = planEscenografia();
  for (const actor of Object.keys(ESPECIALISTAS_HISTORICO)) {
    const plan = pasos.findIndex(
      (p) => p.ruta === `/admin/usuarios/{usuario.${actor}}/plan`,
    );
    const primera = pasos.findIndex(
      (p) => p.ruta === '/proposals' && p.actor === actor,
    );
    assert.ok(plan >= 0 && plan < primera, actor);
    assert.deepEqual(pasos[plan].cuerpo, { plan: 'PREMIUM' });
    assert.ok(
      pasos.filter((p) => p.ruta === '/proposals' && p.actor === actor)
        .length > 0,
    );
  }
});

test('rango por tipo: el de la propuesta, y la oferta de la demo adentro con 0 a 5 juegos cargados', () => {
  const historico = (tipo) =>
    HISTORICO_PRECIOS.filter((h) => h.tipoTrabajo === tipo).flatMap((h) =>
      h.ofertas.map((o) => o.precio),
    );
  assert.deepEqual(rangoDe(historico('Arreglo de puerta que no cierra')), {
    desde: 31500,
    hasta: 38500,
    mediana: 35000,
  });
  assert.deepEqual(rangoDe(historico('Cambio de canilla o grifería')), {
    desde: 12800,
    hasta: 16500,
    mediana: 14500,
  });
  assert.deepEqual(rangoDe(historico('Service de calefón o termotanque')), {
    desde: 57300,
    hasta: 71300,
    mediana: 62500,
  });
  assert.deepEqual(rangoDe(historico(ACTO_1.tipoTrabajo)), {
    desde: 20800,
    hasta: 25300,
    mediana: 23000,
  });
  // Las únicas otras ofertas a pedidos de estos tipos son las de la demo
  // (una por juego); los trabajos previos y D6 no suman ofertas a estos tipos.
  const tiposDemo = new Set([
    ...PEDIDOS_DEMO.map((d) => d.tipoTrabajo),
    ACTO_1.tipoTrabajo,
  ]);
  for (const t of TRABAJOS_PREVIOS) assert.equal(t.tipoTrabajo, undefined);
  const conOfertas = new Set([
    REPORTE_ESCENOGRAFIA.pedido,
    ...PROPUESTAS_MARTIN.map((m) => m.pedido),
  ]);
  for (const p of PEDIDOS_ESCENOGRAFIA.filter((x) => conOfertas.has(x.clave)))
    assert.ok(!tiposDemo.has(p.tipoTrabajo), p.clave);
  assert.ok(!tiposDemo.has(REPORTE_JUEGO.tipoTrabajo));
  for (const d of PEDIDOS_DEMO) {
    for (let juegos = 0; juegos <= 5; juegos++) {
      const r = rangoDe([
        ...historico(d.tipoTrabajo),
        ...Array(juegos).fill(d.propuesta.precio),
      ]);
      assert.ok(
        d.propuesta.precio >= r.desde && d.propuesta.precio <= r.hasta,
        `${d.clave} con ${juegos} juegos: ${d.propuesta.precio} fuera de ${r.desde}-${r.hasta}`,
      );
    }
  }
});

// ------------------------------------------------ J-05: flete y reserva

test('flete: al final del juego, de Lucía, Mudanzas, con foto obligatoria y sin propuestas', () => {
  const pasos = planJuego();
  const cola = pasos.slice(-2);
  assert.deepEqual(cola, planFlete());
  const [crear, foto] = cola;
  assert.equal(crear.actor, 'lucia');
  assert.equal(PERSONAJES_JUEGO.lucia.rol, 'CLIENTE');
  assert.deepEqual(crear.cuerpo, {
    titulo: 'Flete de un sillón',
    descripcion:
      'Necesito llevar un sillón de dos cuerpos a Palermo. Llamame al 11 5555-0000 o escribime por WhatsApp.',
    categoriaId: '{cat:Mudanzas}',
    barrio: PERSONAJES_JUEGO.lucia.barrio,
    tipoTrabajo: 'Flete de pocos muebles',
  });
  assert.equal(foto.ruta, '/orders/{pedido.flete}/fotos');
  assert.equal(foto.archivo, 'pedidos/flete');
  assert.equal(foto.opcional, false);
  // Nadie más toca el pedido: solo su foto lo referencia (sin propuestas ni chat).
  assert.deepEqual(
    pasos.filter((p) => referencias([p.ruta, p.cuerpo]).includes('pedido.flete')),
    [foto],
  );
  for (const p of Object.values(PERSONAJES_JUEGO))
    assert.ok(!(p.oficios ?? []).includes('Mudanzas'));
  assert.deepEqual(validarPlan([{ tipo: 'registro', actor: 'lucia', cuerpo: {} }, ...planFlete()]), []);
});

test('rangos hoy (escenografía + 5 juegos) y en la defensa (escenografía + demo + reserva): las ofertas del guion quedan adentro', () => {
  const historico = (tipo) =>
    HISTORICO_PRECIOS.filter((h) => h.tipoTrabajo === tipo).flatMap((h) =>
      h.ofertas.map((o) => o.precio),
    );
  const escenarios = { hoy: 5, defensa: 2 };
  const enVivo = (pedido) =>
    OFERTAS_EN_VIVO.filter((o) => o.pedido === pedido).map((o) => o.precio);
  for (const [nombre, juegos] of Object.entries(escenarios)) {
    for (const d of PEDIDOS_DEMO) {
      const base = [
        ...historico(d.tipoTrabajo),
        ...Array(juegos).fill(d.propuesta.precio),
      ];
      const guion = [d.propuesta.precio, ...enVivo(d.clave)];
      // Antes y después de que entren las ofertas en vivo.
      for (const muestra of [base, [...base, ...enVivo(d.clave)]]) {
        const r = rangoDe(muestra);
        for (const precio of guion)
          assert.ok(
            precio >= r.desde && precio <= r.hasta,
            `${nombre} ${d.clave}: ${precio} fuera de ${r.desde}-${r.hasta}`,
          );
      }
    }
    // Acto 1: solo el histórico (el pedido se crea en vivo); sigue en 20.800-25.300.
    const r1 = rangoDe(historico(ACTO_1.tipoTrabajo));
    assert.deepEqual([r1.desde, r1.hasta], [20800, 25300], nombre);
    for (const precio of enVivo('acto1'))
      assert.ok(precio >= r1.desde && precio <= r1.hasta, `${nombre} acto 1: ${precio}`);
  }
  assert.deepEqual(enVivo('D2'), [34000]);
  assert.deepEqual(enVivo('acto1'), [23000]);
});

test('generarPassword cumple el registro (8-72, al menos una letra y un número)', () => {
  for (let i = 0; i < 200; i++) {
    const p = generarPassword();
    assert.equal(p.length, 16);
    assert.match(p, /\p{L}/u);
    assert.match(p, /\d/);
  }
});
