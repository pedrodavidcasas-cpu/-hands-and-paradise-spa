// Dónde se guardan los pedidos de tarjetas de regalo.
// - En local (sin variables de Upstash): un archivo JSON en .datos/ (no se sube a Git).
// - En producción: Upstash Redis (CERTIFICADOS_SPA_KV_REST_API_URL / _TOKEN, que creó Vercel al conectarla;
//   también acepta KV_REST_API_* o UPSTASH_REDIS_REST_*).
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const URL_KV =
  process.env.CERTIFICADOS_SPA_KV_REST_API_URL || process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL;
const TOKEN_KV =
  process.env.CERTIFICADOS_SPA_KV_REST_API_TOKEN || process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN;
export const MODO_ALMACEN = URL_KV && TOKEN_KV ? 'upstash' : 'local';

// ---------- local ----------
const carpeta = new URL('../../.datos/', import.meta.url);
const archivo = new URL('certificados.json', carpeta);
let cola = Promise.resolve();
const enCola = (fn) => (cola = cola.then(fn, fn));

async function leerLocal() {
  try { return JSON.parse(await readFile(archivo, 'utf8')); }
  catch { return { pedidos: {} }; }
}
async function guardarLocal(db) {
  await mkdir(carpeta, { recursive: true });
  await writeFile(archivo, JSON.stringify(db, null, 2));
}

// ---------- upstash ----------
async function kv(...cmd) {
  const r = await fetch(URL_KV, {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + TOKEN_KV, 'Content-Type': 'application/json' },
    body: JSON.stringify(cmd),
  });
  if (!r.ok) throw new Error('Upstash ' + r.status);
  return (await r.json()).result;
}
const K = (id) => 'cert:pedido:' + id;
const KC = (codigo) => 'cert:codigo:' + codigo;

// ---------- interfaz ----------
export async function crear(p) {
  if (MODO_ALMACEN === 'upstash') {
    const ok = await kv('SET', K(p.id), JSON.stringify(p), 'NX');
    if (!ok) return false;
    await kv('ZADD', 'cert:pedidos', Date.parse(p.creado), p.id);
    return true;
  }
  return enCola(async () => {
    const db = await leerLocal();
    if (db.pedidos[p.id]) return false;
    db.pedidos[p.id] = p;
    await guardarLocal(db);
    return true;
  });
}

export async function obtener(id) {
  if (MODO_ALMACEN === 'upstash') {
    const v = await kv('GET', K(id));
    return v ? JSON.parse(v) : null;
  }
  return (await leerLocal()).pedidos[id] || null;
}

// Cambia un pedido solo si sigue en el estado esperado (evita confirmar o canjear dos veces).
export async function actualizar(id, estadoEsperado, cambios) {
  if (MODO_ALMACEN === 'upstash') {
    const p = await obtener(id);
    if (!p || (estadoEsperado && p.estado !== estadoEsperado)) return null;
    const nuevo = { ...p, ...cambios };
    await kv('SET', K(id), JSON.stringify(nuevo));
    return nuevo;
  }
  return enCola(async () => {
    const db = await leerLocal();
    const p = db.pedidos[id];
    if (!p || (estadoEsperado && p.estado !== estadoEsperado)) return null;
    db.pedidos[id] = { ...p, ...cambios };
    await guardarLocal(db);
    return db.pedidos[id];
  });
}

// Reserva un código único para el pedido. Devuelve false si ya existía.
export async function reservarCodigo(codigo, id) {
  if (MODO_ALMACEN === 'upstash') return !!(await kv('SET', KC(codigo), id, 'NX'));
  return enCola(async () => {
    const db = await leerLocal();
    db.codigos ||= {};
    if (db.codigos[codigo]) return false;
    db.codigos[codigo] = id;
    await guardarLocal(db);
    return true;
  });
}

export async function idPorCodigo(codigo) {
  if (MODO_ALMACEN === 'upstash') return kv('GET', KC(codigo));
  return ((await leerLocal()).codigos || {})[codigo] || null;
}

export async function listar(limite = 200) {
  if (MODO_ALMACEN === 'upstash') {
    const ids = await kv('ZRANGE', 'cert:pedidos', 0, limite - 1, 'REV');
    if (!ids.length) return [];
    const vals = await kv('MGET', ...ids.map(K));
    return vals.filter(Boolean).map((v) => JSON.parse(v));
  }
  const db = await leerLocal();
  return Object.values(db.pedidos).sort((a, b) => b.creado.localeCompare(a.creado)).slice(0, limite);
}

// ---------- intentos fallidos de clave en el panel ----------
// Cuenta las claves malas por IP; el contador se borra solo tras `segundos` sin nuevos fallos.
const fallosLocal = new Map();
const KF = (ip) => 'cert:fallos:' + ip;

export async function fallosClave(ip) {
  if (MODO_ALMACEN === 'upstash') return Number(await kv('GET', KF(ip))) || 0;
  const f = fallosLocal.get(ip);
  return f && f.hasta > Date.now() ? f.n : 0;
}

export async function registrarFalloClave(ip, segundos) {
  if (MODO_ALMACEN === 'upstash') {
    const n = await kv('INCR', KF(ip));
    await kv('EXPIRE', KF(ip), segundos);
    return n;
  }
  const n = (await fallosClave(ip)) + 1;
  fallosLocal.set(ip, { n, hasta: Date.now() + segundos * 1000 });
  return n;
}

export async function borrarFallosClave(ip) {
  if (MODO_ALMACEN === 'upstash') await kv('DEL', KF(ip));
  else fallosLocal.delete(ip);
}
