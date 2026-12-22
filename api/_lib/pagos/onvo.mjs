// Módulo de pagos con ONVO Pay (independiente de las tarjetas de regalo: sirve para
// cualquier cobro futuro: masajes, paquetes, anticipos, enlaces personalizados).
// Documentación: https://docs.onvopay.com  (checkout de un solo uso, webhooks firmados)
//
// Variables de entorno (solo en el servidor, nunca en el navegador):
//   ONVO_PAYMENTS_ENABLED  "true" para mostrar el pago con tarjeta. Cualquier otro valor = apagado.
//   ONVO_MODE              "test" (Sandbox) o "live" (cobros reales).
//   ONVO_SECRET_KEY        llave secreta del MISMO modo (onvo_test_secret_key_… / onvo_live_secret_key_…).
//   ONVO_WEBHOOK_SECRET    secreto de firma del destino del webhook (whsec_…). Admite varios
//                          separados por coma durante una rotación.
//   ONVO_ACCOUNT_ID        (opcional) id de la cuenta comercial; si está, los eventos de otra cuenta se rechazan.
// Si falta algo o no cuadra, los pagos con tarjeta quedan APAGADOS (falla de forma segura).
import { createHmac, timingSafeEqual } from 'node:crypto';

const API = 'https://api.onvopay.com';
const TOLERANCIA_FIRMA_SEG = 300; // la que indica ONVO

export function configuracion(env = process.env) {
  const modo = env.ONVO_MODE === 'live' ? 'live' : env.ONVO_MODE === 'test' ? 'test' : null;
  const llave = (env.ONVO_SECRET_KEY || '').trim();
  const secretos = (env.ONVO_WEBHOOK_SECRET || '').split(',').map((s) => s.trim()).filter(Boolean);
  const problemas = [];
  if (env.ONVO_PAYMENTS_ENABLED !== 'true') problemas.push('ONVO_PAYMENTS_ENABLED no es "true"');
  if (!modo) problemas.push('ONVO_MODE debe ser "test" o "live"');
  if (!llave) problemas.push('falta ONVO_SECRET_KEY');
  else if (modo && !llave.startsWith(`onvo_${modo}_secret_key_`)) problemas.push(`ONVO_SECRET_KEY no es una llave secreta de modo ${modo}`);
  if (modo === 'live' && !secretos.length) problemas.push('en modo live el webhook es obligatorio: falta ONVO_WEBHOOK_SECRET');
  if (modo === 'live' && env.VERCEL_ENV && env.VERCEL_ENV !== 'production') problemas.push('el modo live solo se permite en producción');
  if (modo === 'test' && env.VERCEL_ENV === 'production') problemas.push('el modo test no se permite en producción (úsalo en Preview)');
  return {
    habilitado: problemas.length === 0,
    modo,
    llave,
    secretos,
    cuenta: (env.ONVO_ACCOUNT_ID || '').trim() || null,
    problemas,
  };
}

export class ErrorOnvo extends Error {
  // ambiguo = no sabemos si ONVO hizo la operación (red caída, tiempo agotado, error 5xx).
  constructor(mensaje, { estado = 0, ambiguo = false, codigo = null } = {}) {
    super(mensaje);
    this.estado = estado;
    this.ambiguo = ambiguo;
    this.codigo = codigo;
  }
}

async function llamar(cfg, metodo, ruta, cuerpo) {
  if (!cfg.llave) throw new ErrorOnvo('ONVO no está configurado');
  let r;
  try {
    r = await fetch(API + ruta, {
      method: metodo,
      headers: { Authorization: 'Bearer ' + cfg.llave, ...(cuerpo ? { 'Content-Type': 'application/json' } : {}) },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      signal: AbortSignal.timeout(8000),
    });
  } catch (e) {
    throw new ErrorOnvo('Sin respuesta de ONVO: ' + (e.name || 'error de red'), { ambiguo: true });
  }
  const texto = await r.text();
  let datos = null;
  try { datos = texto ? JSON.parse(texto) : null; } catch {}
  if (!r.ok) {
    // Nunca se registra la llave; del cuerpo solo se guarda el mensaje de error (recortado).
    const msg = (datos && (datos.message || datos.error)) || texto.slice(0, 160);
    throw new ErrorOnvo(`ONVO ${r.status}: ${Array.isArray(msg) ? msg.join('; ') : String(msg).slice(0, 200)}`, {
      estado: r.status, ambiguo: r.status >= 500 || r.status === 429, codigo: datos && datos.code,
    });
  }
  if (!datos || typeof datos !== 'object') throw new ErrorOnvo('Respuesta de ONVO no válida', { estado: r.status, ambiguo: true });
  return datos;
}

const idSeguro = (id) => {
  if (typeof id !== 'string' || !/^[A-Za-z0-9_-]{4,100}$/.test(id)) throw new ErrorOnvo('Identificador de ONVO inválido');
  return encodeURIComponent(id);
};

// POST /v1/checkout/sessions/one-time-link  (checkout alojado por ONVO, enlace de un solo uso)
export async function crearEnlacePago(cfg, { lineItems, customerEmail, customerName, redirectUrl, cancelUrl, metadata }) {
  const s = await llamar(cfg, 'POST', '/v1/checkout/sessions/one-time-link', {
    lineItems, customerEmail, customerName, redirectUrl, cancelUrl, metadata,
  });
  if (typeof s.id !== 'string' || !urlCheckoutValida(s.url)) {
    throw new ErrorOnvo('ONVO no devolvió un enlace de pago válido', { ambiguo: true });
  }
  return s;
}

// GET /v1/checkout/sessions/:id
export const obtenerSesion = (cfg, id) => llamar(cfg, 'GET', '/v1/checkout/sessions/' + idSeguro(id));
// GET /v1/payment-intents/:id
export const obtenerIntento = (cfg, id) => llamar(cfg, 'GET', '/v1/payment-intents/' + idSeguro(id));

// GET /v1/refunds/:id   (ONVO no ofrece listar los reembolsos de un pago ni consultar disputas)
export const obtenerReembolso = (cfg, id) => llamar(cfg, 'GET', '/v1/refunds/' + idSeguro(id));

// Solo se redirige al cliente a páginas de pago de ONVO (https y dominio onvopay.com).
export function urlCheckoutValida(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && (u.hostname === 'onvopay.com' || u.hostname.endsWith('.onvopay.com'));
  } catch { return false; }
}

// ---------- nombres de los eventos ----------
// ONVO documenta dos formatos: el firmado (payment_intent.succeeded) y el anterior, con guiones
// (payment-intent.succeeded). Equivalencias: https://docs.onvopay.com/webhooks/upgrade
// Todo el sitio trabaja con el nombre firmado; esto traduce cualquiera de los dos.
// Solo cambia el NOMBRE: la firma, el modo y la cuenta se comprueban igual y antes de llegar aquí.
const EVENTOS_RENOMBRADOS = {
  'payment_intent.deferred': 'payment_intent.processing',
  'subscription.renewal.succeeded': 'subscription_renewal.succeeded',
  'subscription.renewal.failed': 'subscription_renewal.failed',
};
export function nombreEvento(tipo) {
  const t = String(tipo || '').trim().toLowerCase().replace(/-/g, '_');
  return Object.hasOwn(EVENTOS_RENOMBRADOS, t) ? EVENTOS_RENOMBRADOS[t] : t;
}

// ---------- verificación de la firma del webhook ----------
// Cabecera:  X-Onvo-Signature: t=<segundos unix>,v1=<hex>[,v1=<hex>]
// Firma:     HMAC-SHA256(secreto, `${t}.` + cuerpo crudo), en hexadecimal.
// Devuelve { ok: true } o { ok: false, motivo }.
export function verificarFirma(cuerpoCrudo, cabecera, secretos, ahoraSeg = Math.floor(Date.now() / 1000)) {
  if (!secretos || !secretos.length) return { ok: false, motivo: 'sin_secreto' };
  if (typeof cabecera !== 'string' || !cabecera) return { ok: false, motivo: 'sin_firma' };
  let t = null;
  const firmas = [];
  for (const parte of cabecera.split(',')) {
    const i = parte.indexOf('=');
    if (i < 0) continue;
    const k = parte.slice(0, i).trim();
    const v = parte.slice(i + 1).trim();
    if (k === 't') t = v;
    else if (k === 'v1' && /^[0-9a-f]{64}$/i.test(v)) firmas.push(Buffer.from(v.toLowerCase(), 'hex'));
  }
  if (!t || !/^\d{1,12}$/.test(t)) return { ok: false, motivo: 'firma_mal_formada' };
  if (!firmas.length) return { ok: false, motivo: 'firma_mal_formada' };
  if (Math.abs(ahoraSeg - Number(t)) > TOLERANCIA_FIRMA_SEG) return { ok: false, motivo: 'fuera_de_tiempo' };
  const cuerpo = Buffer.isBuffer(cuerpoCrudo) ? cuerpoCrudo : Buffer.from(cuerpoCrudo);
  for (const secreto of secretos) {
    const esperada = createHmac('sha256', secreto).update(`${t}.`).update(cuerpo).digest();
    // timingSafeEqual: comparación en tiempo constante (las firmas ya tienen 32 bytes).
    if (firmas.some((f) => f.length === esperada.length && timingSafeEqual(f, esperada))) return { ok: true, t: Number(t) };
  }
  return { ok: false, motivo: 'firma_invalida' };
}

// Para las pruebas automáticas: firma un cuerpo como lo haría ONVO.
export function firmar(cuerpo, secreto, t = Math.floor(Date.now() / 1000)) {
  return `t=${t},v1=` + createHmac('sha256', secreto).update(`${t}.`).update(Buffer.from(cuerpo)).digest('hex');
}
