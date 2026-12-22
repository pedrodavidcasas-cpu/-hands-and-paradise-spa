// Utilidades para las funciones (formato Web estándar: Request → Response).
import { timingSafeEqual } from 'node:crypto';
import { fallosClave, registrarFalloClave, borrarFallosClave, contar, ErrorAlmacen } from './almacen.mjs';

export const json = (datos, estado = 200, extra = {}) =>
  new Response(JSON.stringify(datos), {
    status: estado,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });

// Base de datos bloqueada (p. ej. un Preview sin base de pruebas) → 503 con el motivo; si es otro error, null.
export const respuestaAlmacen = (e) => (e instanceof ErrorAlmacen ? json({ error: e.message }, 503) : null);

export async function leerJson(req, max = 20000) {
  const t = await req.text();
  if (t.length > max) throw new Error('demasiado grande');
  return JSON.parse(t || '{}');
}

// Clave del panel del spa (variable CERT_CLAVE_ADMIN). Sin clave configurada, el panel queda cerrado.
export function autorizado(req) {
  const clave = process.env.CERT_CLAVE_ADMIN || '';
  const dada = req.headers.get('x-clave') || '';
  if (clave.length < 8) return false;
  const a = Buffer.from(clave), b = Buffer.from(dada);
  return a.length === b.length && timingSafeEqual(a, b);
}

// Revisa la clave del panel con bloqueo de intentos: tras MAX_FALLOS claves malas seguidas
// desde la misma IP, no deja probar más durante BLOQUEO_MIN minutos.
// Devuelve null si la clave es buena; si no, la respuesta de error que hay que enviar.
const MAX_FALLOS = 5;
const BLOQUEO_MIN = 15;

export async function verificarClave(req) {
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local';
  if ((await fallosClave(ip)) >= MAX_FALLOS) {
    return json({ error: `Demasiados intentos con clave incorrecta. Espera ${BLOQUEO_MIN} minutos y vuelve a intentarlo.` }, 429);
  }
  if (autorizado(req)) {
    await borrarFallosClave(ip);
    return null;
  }
  const n = await registrarFalloClave(ip, BLOQUEO_MIN * 60);
  const quedan = MAX_FALLOS - n;
  return json({ error: quedan > 0 ? `Clave incorrecta. Te quedan ${quedan} intento${quedan === 1 ? '' : 's'}.` : `Clave incorrecta. Por seguridad, el panel queda bloqueado ${BLOQUEO_MIN} minutos.` }, quedan > 0 ? 401 : 429);
}

export const ipDe = (req) => (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'local';

// Límite de solicitudes por IP en endpoints públicos. Devuelve null si puede seguir,
// o la respuesta 429 que hay que enviar.
export async function limitar(req, nombre, maximo, ventanaSeg) {
  const n = await contar(`cert:limite:${nombre}:${ipDe(req)}`, ventanaSeg);
  if (n <= maximo) return null;
  return json({ error: 'Demasiadas solicitudes. Espera un momento e inténtalo de nuevo. / Too many requests, please wait a moment.' }, 429, { 'Retry-After': String(ventanaSeg) });
}
