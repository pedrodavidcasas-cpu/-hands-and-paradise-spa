// Utilidades para las funciones (formato Web estándar: Request → Response).
import { timingSafeEqual } from 'node:crypto';

export const json = (datos, estado = 200, extra = {}) =>
  new Response(JSON.stringify(datos), {
    status: estado,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });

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
