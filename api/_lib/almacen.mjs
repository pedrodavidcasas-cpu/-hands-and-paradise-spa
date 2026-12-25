// Dónde se guardan los pedidos de tarjetas de regalo.
// - En local (sin variables de pruebas): un archivo JSON en .datos/ (no se sube a Git).
// - En producción: Upstash Redis (CERTIFICADOS_SPA_KV_REST_API_URL / _TOKEN, que creó Vercel al conectarla;
//   también acepta KV_REST_API_* o UPSTASH_REDIS_REST_*).
// - La base REAL solo se puede abrir con VERCEL_ENV=production. En Preview y local solo se usa
//   PREVIEW_KV_REST_API_URL / _TOKEN (que en producción se ignoran siempre).
// - En Vercel, si falta la base que corresponde, el almacén queda BLOQUEADO: toda lectura o escritura
//   falla con ErrorAlmacen. Nunca se recurre a la otra base.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { mantenerArchivo } from './archivo.mjs';

// URL y token siempre se toman en pareja (nunca la URL de una base con el token de otra).
const par = (u, t) => (process.env[u] && process.env[t] ? [process.env[u], process.env[t], u] : null);
const PRODUCCION = process.env.VERCEL_ENV === 'production';
const EN_VERCEL = !!(process.env.VERCEL || process.env.VERCEL_ENV);
const host = (u) => { try { return new URL(u).host.toLowerCase(); } catch { return null; } };
// Descuido posible: copiar en PREVIEW_KV_* los datos de la base real. Si apuntan al mismo sitio, no se acepta.
const esLaReal = (u) => !!host(u) && host(u) === host(process.env.CERTIFICADOS_SPA_KV_REST_API_URL);
const pruebas = PRODUCCION ? null : par('PREVIEW_KV_REST_API_URL', 'PREVIEW_KV_REST_API_TOKEN');
const PREVIEW = pruebas && !esLaReal(pruebas[0]) ? pruebas : null;
const REAL = PRODUCCION
  ? par('CERTIFICADOS_SPA_KV_REST_API_URL', 'CERTIFICADOS_SPA_KV_REST_API_TOKEN') ||
    par('KV_REST_API_URL', 'KV_REST_API_TOKEN') ||
    par('UPSTASH_REDIS_REST_URL', 'UPSTASH_REDIS_REST_TOKEN')
  : null;
const [URL_KV, TOKEN_KV, ORIGEN_KV] = PREVIEW || REAL || [];
// 'upstash' | 'local' (solo en la computadora) | 'bloqueado'
export const MODO_ALMACEN = URL_KV ? 'upstash' : EN_VERCEL || pruebas ? 'bloqueado' : 'local';
// true si se está usando la base separada de pruebas (Preview).
export const ALMACEN_PREVIEW = !!PREVIEW;
export const NOMBRE_ALMACEN = { local: 'archivo local (.datos)', bloqueado: 'ninguna (bloqueada)' }[MODO_ALMACEN] || ORIGEN_KV.replace(/_KV_REST_API_URL$|_REST_URL$/, '');

export class ErrorAlmacen extends Error {}
const MOTIVO_BLOQUEO = PRODUCCION
  ? 'La base de datos no está configurada. No se guardó ni se leyó nada.'
  : 'Base de datos de pruebas sin configurar en este entorno (PREVIEW_KV_REST_API_URL y PREVIEW_KV_REST_API_TOKEN). Por seguridad no se leyó ni se guardó nada.';

// ---------- local ----------
// CERT_DATOS_DIR permite usar otra carpeta (las pruebas automáticas usan una temporal).
const carpeta = process.env.CERT_DATOS_DIR
  ? pathToFileURL(process.env.CERT_DATOS_DIR.replace(/[\\/]*$/, '/'))
  : new URL('../../.datos/', import.meta.url);
const archivo = new URL('certificados.json', carpeta);
let cola = Promise.resolve();
// Todo lo que no va a Upstash pasa por aquí: con el almacén bloqueado, no se lee ni se escribe nada.
const enCola = (fn) => (MODO_ALMACEN === 'bloqueado' ? Promise.reject(new ErrorAlmacen(MOTIVO_BLOQUEO)) : (cola = cola.then(fn, fn)));

async function leerLocal() {
  try { return JSON.parse(await readFile(archivo, 'utf8')); }
  catch { return { pedidos: {} }; }
}
// Lecturas fuera de una operación: esperan su turno para no leer el archivo a medio escribir.
const leerEnCola = () => enCola(leerLocal);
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
  return (await leerEnCola()).pedidos[id] || null;
}

// Cambio ATÓMICO de un pedido: fn(pedido) devuelve el pedido nuevo, o null para no cambiar nada.
// En Upstash usa "comparar y guardar" (script Lua): si otra petición cambió el pedido entre la
// lectura y la escritura, se vuelve a leer y se reintenta. Así dos confirmaciones simultáneas
// nunca pisan una a la otra (evita códigos o tarjetas duplicadas).
const CAS = "if redis.call('GET', KEYS[1]) == ARGV[1] then redis.call('SET', KEYS[1], ARGV[2]) return 1 else return 0 end";
// Todo cambio pasa por mantenerArchivo(): si un pedido archivado recibe un pago, un reembolso o una disputa, vuelve
// a la lista en la MISMA escritura. Cuando cambia la marca, el índice de archivados cambia con ella (mismo script).
const ARCHIVADOS = 'cert:archivados';
const CAS_ARCHIVO = "if redis.call('GET', KEYS[1]) ~= ARGV[1] then return 0 end redis.call('SET', KEYS[1], ARGV[2]) if ARGV[3] == '1' then redis.call('ZADD', KEYS[2], ARGV[4], ARGV[5]) else redis.call('ZREM', KEYS[2], ARGV[5]) redis.call('ZADD', KEYS[3], 'XX', ARGV[4], ARGV[5]) end return 1";
const cambiar = (p, fn) => { const nuevo = fn(p); return nuevo ? mantenerArchivo(nuevo) : null; };
export async function modificar(id, fn) {
  if (MODO_ALMACEN === 'upstash') {
    for (let i = 0; i < 8; i++) {
      const crudo = await kv('GET', K(id));
      if (!crudo) return null;
      const p = JSON.parse(crudo), antes = !!p.archivado;
      const nuevo = cambiar(p, fn);
      if (!nuevo) return null;
      if (antes !== !!nuevo.archivado) {
        // Al volver a la lista, sube entre los recientes: si no, un pedido antiguo quedaría fuera de los 200.
        if (await kv('EVAL', CAS_ARCHIVO, 3, K(id), ARCHIVADOS, 'cert:pedidos', crudo, JSON.stringify(nuevo), nuevo.archivado ? '1' : '0', Date.now(), id)) return nuevo;
      } else if (await kv('EVAL', CAS, 1, K(id), crudo, JSON.stringify(nuevo))) return nuevo;
    }
    throw new Error('Conflicto al guardar el pedido ' + id);
  }
  return enCola(async () => {
    const db = await leerLocal();
    const p = db.pedidos[id];
    if (!p) return null;
    const nuevo = cambiar(structuredClone(p), fn);
    if (!nuevo) return null;
    db.pedidos[id] = nuevo;
    await guardarLocal(db);
    return nuevo;
  });
}

// Cambia un pedido solo si sigue en el estado esperado (evita confirmar o canjear dos veces).
export function actualizar(id, estadoEsperado, cambios) {
  return modificar(id, (p) => (estadoEsperado && p.estado !== estadoEsperado ? null : { ...p, ...cambios }));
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

// Libera un código reservado que al final no se usó (otra petición ganó la confirmación).
export async function liberarCodigo(codigo, id) {
  if (MODO_ALMACEN === 'upstash') {
    await kv('EVAL', "if redis.call('GET', KEYS[1]) == ARGV[1] then return redis.call('DEL', KEYS[1]) else return 0 end", 1, KC(codigo), id);
    return;
  }
  return enCola(async () => {
    const db = await leerLocal();
    if ((db.codigos || {})[codigo] === id) { delete db.codigos[codigo]; await guardarLocal(db); }
  });
}

export async function idPorCodigo(codigo) {
  if (MODO_ALMACEN === 'upstash') return kv('GET', KC(codigo));
  return ((await leerEnCola()).codigos || {})[codigo] || null;
}

export async function listar(limite = 200) {
  if (MODO_ALMACEN === 'upstash') {
    const ids = await kv('ZRANGE', 'cert:pedidos', 0, limite - 1, 'REV');
    if (!ids.length) return [];
    const vals = await kv('MGET', ...ids.map(K));
    return vals.filter(Boolean).map((v) => JSON.parse(v));
  }
  const db = await leerEnCola();
  return Object.values(db.pedidos).sort((a, b) => b.creado.localeCompare(a.creado)).slice(0, limite);
}

// Pedidos de la gestión habitual: los más recientes SIN contar los archivados, así que archivar nunca quita sitio
// a los activos. Solo se descargan los pedidos que se van a mostrar; de los demás se mira únicamente el índice.
const BLOQUE = 500;
export async function listarActivos(limite = 200) {
  const recientes = (l) => l.filter((p) => !p.archivado).sort((a, b) => b.creado.localeCompare(a.creado));
  if (MODO_ALMACEN === 'upstash') {
    const ids = [];
    for (let desde = 0; ids.length < limite; desde += BLOQUE) {
      const pagina = await kv('ZRANGE', 'cert:pedidos', desde, desde + BLOQUE - 1, 'REV');
      if (!pagina.length) break;
      const marcas = await kv('ZMSCORE', ARCHIVADOS, ...pagina);
      ids.push(...pagina.filter((_, i) => marcas[i] === null));
      if (pagina.length < BLOQUE) break;
    }
    if (!ids.length) return [];
    return recientes((await kv('MGET', ...ids.slice(0, limite).map(K))).filter(Boolean).map((v) => JSON.parse(v)));
  }
  const visto = (p) => (p.historialArchivo || []).at(-1)?.en || p.creado;
  const db = await leerEnCola();
  return recientes(Object.values(db.pedidos).filter((p) => !p.archivado).sort((a, b) => visto(b).localeCompare(visto(a))).slice(0, limite));
}

// Página de archivados, del último archivado al primero. siguiente: desde dónde seguir (null = no hay más).
export async function listarArchivados(desde = 0, limite = 20) {
  if (MODO_ALMACEN === 'upstash') {
    const ids = await kv('ZRANGE', ARCHIVADOS, desde, desde + limite - 1, 'REV');
    const vals = ids.length ? await kv('MGET', ...ids.map(K)) : [];
    return { pedidos: vals.filter(Boolean).map((v) => JSON.parse(v)), siguiente: ids.length < limite ? null : desde + ids.length };
  }
  const l = Object.values((await leerEnCola()).pedidos).filter((p) => p.archivado).sort((a, b) => b.archivado.en.localeCompare(a.archivado.en)).slice(desde, desde + limite);
  return { pedidos: l, siguiente: l.length < limite ? null : desde + l.length };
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

// ---------- claves sueltas (índices, eventos, bloqueos, límites) ----------
// Mismo comportamiento en Upstash y en local. ttl en segundos (opcional).
const vivo = (e) => e && (!e.exp || e.exp > Date.now());

export async function claveCrear(clave, valor, ttl) {
  if (MODO_ALMACEN === 'upstash') return !!(await kv('SET', clave, valor, 'NX', ...(ttl ? ['EX', ttl] : [])));
  return enCola(async () => {
    const db = await leerLocal();
    db.kv ||= {};
    if (vivo(db.kv[clave])) return false;
    db.kv[clave] = { v: valor, exp: ttl ? Date.now() + ttl * 1000 : 0 };
    await guardarLocal(db);
    return true;
  });
}

export async function claveGuardar(clave, valor, ttl) {
  if (MODO_ALMACEN === 'upstash') { await kv('SET', clave, valor, ...(ttl ? ['EX', ttl] : [])); return; }
  return enCola(async () => {
    const db = await leerLocal();
    db.kv ||= {};
    db.kv[clave] = { v: valor, exp: ttl ? Date.now() + ttl * 1000 : 0 };
    await guardarLocal(db);
  });
}

export async function claveLeer(clave) {
  if (MODO_ALMACEN === 'upstash') return kv('GET', clave);
  const e = ((await leerEnCola()).kv || {})[clave];
  return vivo(e) ? e.v : null;
}

export async function claveBorrar(clave) {
  if (MODO_ALMACEN === 'upstash') { await kv('DEL', clave); return; }
  return enCola(async () => {
    const db = await leerLocal();
    if (db.kv && db.kv[clave]) { delete db.kv[clave]; await guardarLocal(db); }
  });
}

// Contador con ventana (para limitar solicitudes). Devuelve el número de usos en la ventana.
const contLocal = new Map();
export async function contar(clave, ventanaSeg) {
  if (MODO_ALMACEN === 'upstash') {
    const n = await kv('INCR', clave);
    if (n === 1) await kv('EXPIRE', clave, ventanaSeg);
    return n;
  }
  const c = contLocal.get(clave);
  if (!c || c.hasta < Date.now()) { contLocal.set(clave, { n: 1, hasta: Date.now() + ventanaSeg * 1000 }); return 1; }
  return ++c.n;
}

// Lista ordenada por fecha (para el registro de eventos de pago).
export async function listaAgregar(lista, puntaje, valor) {
  if (MODO_ALMACEN === 'upstash') { await kv('ZADD', lista, puntaje, valor); return; }
  return enCola(async () => {
    const db = await leerLocal();
    db.listas ||= {};
    const l = (db.listas[lista] ||= {});
    l[valor] = puntaje;
    await guardarLocal(db);
  });
}

export async function listaLeer(lista, limite = 100) {
  if (MODO_ALMACEN === 'upstash') return kv('ZRANGE', lista, 0, limite - 1, 'REV');
  const l = ((await leerEnCola()).listas || {})[lista] || {};
  return Object.entries(l).sort((a, b) => b[1] - a[1]).slice(0, limite).map(([v]) => v);
}

export async function clavesLeer(claves) {
  if (!claves.length) return [];
  if (MODO_ALMACEN === 'upstash') return kv('MGET', ...claves);
  const db = (await leerEnCola()).kv || {};
  return claves.map((c) => (vivo(db[c]) ? db[c].v : null));
}
