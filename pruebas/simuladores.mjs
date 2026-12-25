// Simuladores para las pruebas automáticas: ONVO (API), Resend (correo) y Upstash (Redis REST).
// Reemplazan globalThis.fetch: ninguna prueba sale a Internet ni usa credenciales reales.
import { randomBytes } from 'node:crypto';

const rid = (p) => p + randomBytes(8).toString('hex');

export function crearSimuladores({ modo = 'test' } = {}) {
  const onvo = {
    sesiones: new Map(),
    intentos: new Map(),
    reembolsos: new Map(),
    creaciones: [], // cuerpos recibidos en POST one-time-link
    fallarCreacion: null, // 'red' | 500 | 400
    llamadas: 0,
  };
  const correo = { enviados: [], fallar: false, claves: new Map() };
  const redis = new Map(); // clave → { v, exp }

  // ---- API de ONVO ----
  function respOnvo(estado, cuerpo) {
    return new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'Content-Type': 'application/json' } });
  }
  async function manejarOnvo(url, init) {
    onvo.llamadas++;
    const auth = (init.headers && (init.headers.Authorization || init.headers.authorization)) || '';
    if (!auth.startsWith('Bearer onvo_')) return respOnvo(401, { message: 'Unauthorized' });
    const ruta = new URL(url).pathname;
    if (init.method === 'POST' && ruta === '/v1/checkout/sessions/one-time-link') {
      const f = onvo.fallarCreacion;
      if (f === 'red') throw new TypeError('fetch failed');
      if (f) return respOnvo(f, { message: 'Error simulado' });
      const b = JSON.parse(init.body);
      onvo.creaciones.push(b);
      const id = rid('cs_');
      const s = { id, url: 'https://checkout.onvopay.com/pay/' + id, status: 'open', paymentStatus: 'unpaid', paymentIntentId: null, mode: modo, metadata: b.metadata, lineItems: b.lineItems };
      onvo.sesiones.set(id, s);
      return respOnvo(201, s);
    }
    let m = ruta.match(/^\/v1\/checkout\/sessions\/([^/]+)$/);
    if (init.method === 'GET' && m) {
      const s = onvo.sesiones.get(decodeURIComponent(m[1]));
      return s ? respOnvo(200, s) : respOnvo(404, { message: 'Not found' });
    }
    m = ruta.match(/^\/v1\/payment-intents\/([^/]+)$/);
    if (init.method === 'GET' && m) {
      const pi = onvo.intentos.get(decodeURIComponent(m[1]));
      return pi ? respOnvo(200, pi) : respOnvo(404, { message: 'Not found' });
    }
    m = ruta.match(/^\/v1\/refunds\/([^/]+)$/);
    if (init.method === 'GET' && m) {
      const r = onvo.reembolsos.get(decodeURIComponent(m[1]));
      return r ? respOnvo(200, r) : respOnvo(404, { message: 'Not found' });
    }
    return respOnvo(404, { message: 'ruta simulada inexistente ' + ruta });
  }

  // Simula que el cliente paga en el checkout de ONVO.
  onvo.pagar = (sesionId, { amount, currency = 'CRC', status = 'succeeded', mode = modo, metadata = {}, error = null } = {}) => {
    const s = onvo.sesiones.get(sesionId);
    const total = amount ?? s.lineItems.reduce((t, i) => t + i.quantity * i.unitAmount, 0);
    const pi = {
      id: rid('pi_'), object: 'payment_intent', amount: total, currency, status, mode, metadata,
      lastPaymentError: error, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
    };
    onvo.intentos.set(pi.id, pi);
    s.paymentIntentId = pi.id;
    if (status === 'succeeded') { s.status = 'complete'; s.paymentStatus = 'paid'; }
    return pi;
  };

  // ---- Resend ----
  // Igual que Resend: misma clave + mismo cuerpo (24 h) → respuesta original sin reenviar;
  // misma clave + cuerpo distinto → 409 invalid_idempotent_request.
  async function manejarResend(init) {
    if (correo.fallar === 'concurrente') return new Response(JSON.stringify({ name: 'concurrent_idempotent_requests', message: 'in progress' }), { status: 409 });
    if (correo.fallar) return new Response(JSON.stringify({ name: 'application_error', message: 'Error simulado' }), { status: 500 });
    const clave = init.headers['Idempotency-Key'];
    if (clave && correo.claves.has(clave)) {
      const previo = correo.claves.get(clave);
      if (previo.cuerpo !== init.body) return new Response(JSON.stringify({ name: 'invalid_idempotent_request', message: 'body modified' }), { status: 409 });
      return new Response(JSON.stringify({ id: previo.id }), { status: 200 });
    }
    const idCorreo = rid('em_');
    if (clave) correo.claves.set(clave, { cuerpo: init.body, id: idCorreo });
    const b = JSON.parse(init.body);
    correo.enviados.push({ para: b.to[0], asunto: b.subject, adjuntos: (b.attachments || []).map((a) => a.filename), pdfs: (b.attachments || []).map((a) => a.content), html: b.html, clave });
    return new Response(JSON.stringify({ id: idCorreo }), { status: 200 });
  }

  // ---- Upstash (subconjunto de Redis que usa el sitio) ----
  const vivo = (k) => { const e = redis.get(k); if (!e) return null; if (e.exp && e.exp < Date.now()) { redis.delete(k); return null; } return e; };
  const pausa = () => new Promise((r) => setImmediate(r)); // intercala peticiones concurrentes
  async function manejarRedis(init) {
    await pausa();
    const [cmd, ...a] = JSON.parse(init.body);
    const ok = (result) => new Response(JSON.stringify({ result }), { status: 200 });
    switch (cmd) {
      case 'GET': return ok(vivo(a[0])?.v ?? null);
      case 'SET': {
        const [k, v, ...op] = a;
        const nx = op.includes('NX');
        const ex = op.includes('EX') ? Number(op[op.indexOf('EX') + 1]) : 0;
        if (nx && vivo(k)) return ok(null);
        redis.set(k, { v: String(v), exp: ex ? Date.now() + ex * 1000 : 0 });
        return ok('OK');
      }
      case 'DEL': return ok(redis.delete(a[0]) ? 1 : 0);
      case 'MGET': return ok(a.map((k) => vivo(k)?.v ?? null));
      case 'INCR': { const e = vivo(a[0]); const n = (Number(e?.v) || 0) + 1; redis.set(a[0], { v: String(n), exp: e?.exp || 0 }); return ok(n); }
      case 'EXPIRE': { const e = vivo(a[0]); if (e) e.exp = Date.now() + Number(a[1]) * 1000; return ok(e ? 1 : 0); }
      case 'ZADD': { const e = vivo(a[0]) || { v: {}, exp: 0 }; e.v[a[2]] = Number(a[1]); redis.set(a[0], e); return ok(1); }
      case 'ZMSCORE': { const e = vivo(a[0]); return ok(a.slice(1).map((k) => (e && k in e.v ? String(e.v[k]) : null))); }
      case 'ZRANGE': {
        const e = vivo(a[0]);
        const l = Object.entries(e?.v || {}).sort((x, y) => (a.includes('REV') ? y[1] - x[1] : x[1] - y[1])).map(([k]) => k);
        return ok(l.slice(Number(a[1]), Number(a[2]) + 1));
      }
      case 'EVAL': {
        const [script, , clave, esperado, nuevo] = a;
        const actual = vivo(clave)?.v ?? null;
        if (script.includes("redis.call('ZREM'")) { // comparar y guardar + índice de archivados
          const [, , , indice, todos, crudo, dato, poner, ahora, id] = a;
          if (actual !== crudo) return ok(0);
          redis.set(clave, { v: dato, exp: 0 });
          const z = vivo(indice) || { v: {}, exp: 0 };
          if (poner === '1') z.v[id] = Number(ahora);
          else { delete z.v[id]; const t = vivo(todos); if (t && id in t.v) t.v[id] = Number(ahora); }
          redis.set(indice, z);
          return ok(1);
        }
        if (script.includes("redis.call('SET'")) {
          if (actual === esperado) { redis.set(clave, { v: nuevo, exp: vivo(clave)?.exp || 0 }); return ok(1); }
          return ok(0);
        }
        if (script.includes("redis.call('DEL'")) {
          if (actual === esperado) { redis.delete(clave); return ok(1); }
          return ok(0);
        }
        throw new Error('script no simulado');
      }
      default: throw new Error('comando Redis no simulado: ' + cmd);
    }
  }

  const original = globalThis.fetch;
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.startsWith('https://api.onvopay.com')) return manejarOnvo(u, init);
    if (u.startsWith('https://api.resend.com')) return manejarResend(init);
    if (u.startsWith('https://redis.simulado')) return manejarRedis(init);
    throw new Error('Salida a Internet bloqueada en pruebas: ' + u);
  };
  return { onvo, correo, redis, restaurar: () => { globalThis.fetch = original; } };
}
