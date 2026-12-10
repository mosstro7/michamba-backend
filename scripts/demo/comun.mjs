// Tanda J: utilidades compartidas por cargar-juego.mjs y verificar-juego.mjs.
// Nunca imprime contraseñas ni tokens.
import { randomInt } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RAIZ_REPO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  '..',
);
export const API_POR_DEFECTO =
  'https://michamba-backend-production.up.railway.app';
export const ARCHIVO_CREDENCIALES = path.join(RAIZ_REPO, '.env.demo.local');
export const ASSETS_POR_DEFECTO = path.resolve(RAIZ_REPO, '..', 'demo-assets');
export const SALIDA_POR_DEFECTO = path.resolve(RAIZ_REPO, '..', 'demo-juegos');
export const EXTENSIONES = ['.jpg', '.jpeg', '.png', '.webp', '.pdf'];
const MIME = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.pdf': 'application/pdf',
};

/** Opciones de línea de comandos: --clave valor y --bandera. */
export function parsearArgs(argv, banderas, conValor) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) throw new Error(`Argumento inesperado: ${a}`);
    const k = a.slice(2);
    if (banderas.includes(k)) o[k] = true;
    else if (conValor.includes(k)) {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--'))
        throw new Error(`Falta el valor de ${a}`);
      o[k] = v;
    } else throw new Error(`Argumento desconocido: ${a}`);
  }
  return o;
}

// ------------------------------------------------------------------ credenciales

export function leerEnv(archivo) {
  const out = {};
  if (!fs.existsSync(archivo)) return out;
  for (const linea of fs.readFileSync(archivo, 'utf8').split(/\r?\n/)) {
    const m = linea.match(/^\s*([A-Z_][A-Z0-9_]*)\s*=\s*"?([^"]*)"?\s*$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

/** Contraseña aleatoria que cumple el registro: 16 caracteres, letras y números. */
export function generarPassword(largo = 16) {
  const letras = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ';
  const numeros = '23456789';
  const todos = letras + numeros;
  const c = [
    letras[randomInt(letras.length)],
    numeros[randomInt(numeros.length)],
  ];
  while (c.length < largo) c.push(todos[randomInt(todos.length)]);
  for (let i = c.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [c[i], c[j]] = [c[j], c[i]];
  }
  return c.join('');
}

/** Devuelve la contraseña del juego; si no existe la genera y la agrega al archivo (nunca la imprime). */
export function passwordDelJuego(clave, { crear }) {
  const env = leerEnv(ARCHIVO_CREDENCIALES);
  if (env[clave]) return env[clave];
  if (!crear) throw new Error(`Falta ${clave} en .env.demo.local`);
  const pass = generarPassword();
  const prefijo =
    fs.existsSync(ARCHIVO_CREDENCIALES) &&
    !fs.readFileSync(ARCHIVO_CREDENCIALES, 'utf8').endsWith('\n')
      ? '\r\n'
      : '';
  fs.appendFileSync(
    ARCHIVO_CREDENCIALES,
    `${prefijo}${clave}=${pass}\r\n`,
    'utf8',
  );
  console.log(`  (generada ${clave} en .env.demo.local)`);
  return pass;
}

export function credencialesAdmin() {
  const env = leerEnv(ARCHIVO_CREDENCIALES);
  if (!env.DEMO_ADMIN_EMAIL || !env.DEMO_ADMIN_PASSWORD) {
    throw new Error(
      'Faltan DEMO_ADMIN_EMAIL y DEMO_ADMIN_PASSWORD en .env.demo.local',
    );
  }
  return { email: env.DEMO_ADMIN_EMAIL, password: env.DEMO_ADMIN_PASSWORD };
}

// ------------------------------------------------------------------ API

export class ErrorApi extends Error {
  constructor(metodo, ruta, status, cuerpo) {
    const msg =
      typeof cuerpo === 'object' && cuerpo
        ? JSON.stringify(cuerpo.message ?? cuerpo).slice(0, 300)
        : String(cuerpo).slice(0, 300);
    super(`${metodo} ${ruta} → ${status}: ${msg}`);
    this.status = status;
    this.cuerpo = cuerpo;
  }
}

export function crearApi(base) {
  const sesiones = new Map(); // actor → { email, password, token }

  async function pedir(metodo, ruta, { token, json, form } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    let body;
    if (json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(json);
    } else if (form) body = form;
    const res = await fetch(`${base}${ruta}`, {
      method: metodo,
      headers,
      body,
    });
    const texto = await res.text();
    let datos = texto;
    try {
      datos = texto ? JSON.parse(texto) : null;
    } catch {
      /* texto plano */
    }
    if (!res.ok) throw new ErrorApi(metodo, ruta, res.status, datos);
    return datos;
  }

  async function login(actor, email, password) {
    const r = await pedir('POST', '/auth/login', { json: { email, password } });
    sesiones.set(actor, {
      email,
      password,
      token: r.accessToken,
      id: r.user?.id,
    });
    return r;
  }

  /** Request autenticado como `actor`; ante un 401 vuelve a loguear una vez (el access dura 15 min). */
  async function como(actor, metodo, ruta, opciones = {}) {
    const s = sesiones.get(actor);
    if (!s) throw new Error(`${actor} no tiene sesión`);
    try {
      return await pedir(metodo, ruta, { ...opciones, token: s.token });
    } catch (e) {
      if (!(e instanceof ErrorApi) || e.status !== 401) throw e;
      await login(actor, s.email, s.password);
      return pedir(metodo, ruta, {
        ...opciones,
        token: sesiones.get(actor).token,
      });
    }
  }

  return {
    base,
    pedir,
    login,
    como,
    sesiones,
    token: (actor) => sesiones.get(actor)?.token,
  };
}

// ------------------------------------------------------------------ archivos

/** Busca <assets>/<base>.(jpg|jpeg|png|webp|pdf). null si no está. */
export function buscarArchivo(assets, base) {
  for (const ext of EXTENSIONES) {
    const f = path.join(assets, `${base}${ext}`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

export function formConArchivo(archivo, campos = {}) {
  const ext = path.extname(archivo).toLowerCase();
  const form = new FormData();
  for (const [k, v] of Object.entries(campos)) form.append(k, String(v));
  form.append(
    'archivo',
    new Blob([fs.readFileSync(archivo)], {
      type: MIME[ext] ?? 'application/octet-stream',
    }),
    path.basename(archivo),
  );
  return form;
}

/** Campo anidado: obtener({ a: { b: 1 } }, 'a.b') = 1. */
export function obtener(obj, ruta) {
  return ruta.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
}

// ------------------------------------------------------------------ socket

/** Conexiones Socket.IO por actor, para mandar mensajes como cada uno. */
export async function crearSockets(api) {
  const { io } = await import('socket.io-client');
  const sockets = new Map();
  const unidos = new Set();

  async function socketDe(actor) {
    if (sockets.has(actor)) return sockets.get(actor);
    const s = io(api.base, {
      auth: { token: api.token(actor) },
      transports: ['websocket'],
      reconnection: false,
      timeout: 15000,
    });
    await new Promise((ok, mal) => {
      s.once('connect', ok);
      s.once('connect_error', (e) =>
        mal(new Error(`socket de ${actor}: ${e.message}`)),
      );
    });
    s.on('exception', (e) =>
      console.error(`  socket de ${actor}: ${JSON.stringify(e)}`),
    );
    sockets.set(actor, s);
    return s;
  }

  async function enviar(actor, chatId, contenido) {
    const s = await socketDe(actor);
    if (!unidos.has(`${actor}:${chatId}`)) {
      await s.timeout(10000).emitWithAck('join_chat', { chatId });
      unidos.add(`${actor}:${chatId}`);
    }
    const m = await s
      .timeout(10000)
      .emitWithAck('send_message', { chatId, content: contenido });
    if (!m?.id)
      throw new Error(`send_message de ${actor} no devolvió el mensaje`);
    return m;
  }

  const cerrar = () => sockets.forEach((s) => s.close());
  return { enviar, cerrar };
}

export const esperar = (ms) => new Promise((r) => setTimeout(r, ms));
