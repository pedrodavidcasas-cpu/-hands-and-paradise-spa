// Aviso al spa de un pedido SINPE, en un entorno de PRODUCCIÓN simulado (Upstash y Resend falsos, sin Internet).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { crearSimuladores } from './simuladores.mjs';

let sim, db, P, urlSitio, registros = [];
const logReal = console.log;
before(async () => {
  for (const k of Object.keys(process.env)) if (/^(VERCEL|PREVIEW_KV|CERTIFICADOS_SPA|KV_|UPSTASH_|CERT_DATOS|ONVO_)/.test(k)) delete process.env[k];
  Object.assign(process.env, { VERCEL: '1', VERCEL_ENV: 'production', CERTIFICADOS_SPA_KV_REST_API_URL: 'https://redis.simulado', CERTIFICADOS_SPA_KV_REST_API_TOKEN: 't', RESEND_API_KEY: 're_simulado', CERT_CLAVE_ADMIN: 'clave-de-prueba-123' });
  sim = crearSimuladores();
  db = await import('../api/_lib/almacen.mjs'); P = await import('../api/_lib/pedidos.mjs'); ({ urlSitio } = await import('../api/_lib/entorno.mjs'));
  console.log = (l) => registros.push(String(l));
});
after(() => { console.log = logReal; sim.restaurar(); });
const entrada = (x = {}) => ({ idioma: 'es', condiciones: '2026-12', diseno: 'ocasion-especial', servicios: [{ id: 'relajante-50', cantidad: 1 }, { id: 'limpieza', cantidad: 1 }], para: 'Ana', de: 'Luis', mensaje: '',
  comprador: { nombre: 'Luisa <b>Mora', correo: 'luisa@example.com', telefono: '88888888' }, destinatario: { correo: '' }, ...x });
const ESPERA = 'handsandparadise94@gmail.com';
const avisos = () => sim.correo.enviados.filter((c) => /pendiente de verificación/.test(c.asunto));
const ultimoRegistro = () => JSON.parse(registros.filter((l) => l.includes('"aviso_sinpe"')).at(-1));

test('aviso SINPE: un solo correo al spa, con el asunto, los datos, el texto y el botón al panel sin credenciales', async () => {
  const p = await P.crearPedido(entrada());
  assert.equal(avisos().length, 1);
  const c = avisos()[0];
  if (process.env.CAPTURAS) (await import('node:fs')).writeFileSync(process.env.CAPTURAS + '/correo-sinpe.html', c.html);
  assert.equal(c.para, ESPERA);
  assert.equal(c.asunto, `🔔 Nuevo pedido SINPE pendiente de verificación · ${p.id}`);
  for (const x of [p.id, 'Luisa', '₡53.250', 'Masaje Relajante (50 min)', 'Pendiente de verificación', 'Fecha y hora', 'Se ha registrado una solicitud de compra mediante SINPE Móvil.', 'Comprueba que el dinero haya sido recibido antes de confirmar el pedido.', 'Revisar pedido en el panel']) assert.ok(c.html.includes(x), x);
  assert.ok(c.html.includes(`href="https://handsandparadisespa.com/tarjetas-de-regalo/panel/#pedido=${p.id}"`));
  assert.doesNotMatch(c.html, /clave-de-prueba|re_simulado|x-clave|pago recibido|confirmado/i);
  assert.equal(c.clave, `aviso-sinpe-${p.id}`);
  assert.deepEqual(sim.correo.enviados.map((x) => x.para).sort(), [ESPERA, 'luisa@example.com'].sort(), 'el cliente recibe sus instrucciones de siempre');
  assert.equal((await db.obtener(p.id)).estado, 'pendiente');
  const r = ultimoRegistro();
  assert.deepEqual([r.pedido, r.estado], [p.id, 'aceptado']);
  const a = (await db.obtener(p.id)).avisoSpa;
  assert.deepEqual([a.estado, a.intentos, a.error], ['aceptado', 1, null]);
  assert.match(a.idResend, /^em_/);
});

test('aviso SINPE: pedido en inglés → el aviso al spa sigue en español', async () => {
  const { disenosDisponibles } = await import('../api/_lib/disenos.mjs');
  await P.crearPedido(entrada({ idioma: 'en', diseno: disenosDisponibles('en')[0].id }));
  assert.match(avisos().at(-1).html, /Masaje Relajante/);
  assert.match(avisos().at(-1).html, /tarjeta en inglés/);
});

test('aviso SINPE: Resend caído → el pedido queda pendiente y el fallo queda registrado, sin datos del cliente', async () => {
  const n0 = sim.correo.enviados.length;
  sim.correo.fallar = true;
  let p;
  try { p = await P.crearPedido(entrada()); } finally { sim.correo.fallar = false; }
  assert.equal((await db.obtener(p.id)).estado, 'pendiente');
  assert.equal(sim.correo.enviados.length, n0);
  const r = ultimoRegistro();
  assert.deepEqual([r.pedido, r.estado], [p.id, 'incierto'], 'un error del servidor de Resend no demuestra que no saliera');
  assert.match(r.error, /Resend respondió 500/);
  assert.doesNotMatch(JSON.stringify(r), /@|Luisa|88888888/);
});

test('aviso SINPE: si el primer envío sí salió pero la respuesta se perdió, el reintento no lo duplica', async () => {
  const simFetch = globalThis.fetch;
  let perdidas = 0;
  globalThis.fetch = async (u, i) => {
    const r = await simFetch(u, i);
    if (String(u).includes('resend') && i.body.includes('pendiente de verificaci') && !perdidas++) return new Response('{}', { status: 502 });
    return r;
  };
  const n0 = avisos().length;
  try { await P.crearPedido(entrada()); } finally { globalThis.fetch = simFetch; }
  assert.equal(perdidas, 2, 'hubo un segundo intento');
  assert.equal(avisos().length - n0, 1, 'pero un solo correo');
  assert.equal(ultimoRegistro().estado, 'aceptado');
});

// ---------- resultado guardado y reenvío ----------
const admin = async (b, h = {}) => { const { POST } = await import('../api/certificados/admin.mjs'); const r = await POST(new Request('https://handsandparadisespa.com/api/x', { method: 'POST', headers: { 'content-type': 'application/json', 'x-clave': 'clave-de-prueba-123', ...h }, body: JSON.stringify(b) })); return { status: r.status, d: await r.json() }; };
// Resend responde lo que diga `modo` a los avisos: un número (HTTP) o 'red' (se corta). entrega: ¿el correo sí salió?
async function conResend(modo, fn, { entrega = false } = {}) {
  const simFetch = globalThis.fetch;
  globalThis.fetch = async (u, i) => {
    if (!String(u).includes('resend') || !i.body.includes('pendiente de verificaci')) return simFetch(u, i);
    if (entrega) await simFetch(u, i);
    if (modo === 'red') throw new TypeError('fetch failed');
    return new Response(JSON.stringify({ name: 'x', message: 'rechazado para persona@example.com' }), { status: modo });
  };
  try { return await fn(); } finally { globalThis.fetch = simFetch; }
}
const sinAviso = ({ avisoSpa, ...p }) => p;
const de = (id) => avisos().filter((c) => c.asunto.endsWith(id)).length;

test('resultado: rechazo claro = fallido; corte, 5xx o 409 = incierto; nunca «entregado»', async () => {
  for (const [modo, estado, error] of [[422, 'fallido', 'Resend respondió 422'], [403, 'fallido', 'Resend respondió 403'], [429, 'fallido', 'Resend respondió 429'], [500, 'incierto', 'Resend respondió 500'], [409, 'incierto', 'Resend respondió 409'], ['red', 'incierto', 'Resend no respondió']]) {
    const p = await conResend(modo, () => P.crearPedido(entrada()));
    const g = await db.obtener(p.id);
    assert.deepEqual([g.estado, g.avisoSpa.estado, g.avisoSpa.error], ['pendiente', estado, error], String(modo));
    assert.doesNotMatch(JSON.stringify(g.avisoSpa), /@|entregado/);
  }
});

test('reenviar un aviso fallido: solo ese correo; ni pedido nuevo, ni pago, ni certificado, ni mensaje al cliente', async () => {
  const p = await conResend(422, () => P.crearPedido(entrada()));
  const antes = await db.obtener(p.id), n = sim.correo.enviados.length, pedidos = (await db.listar(5000)).length, claves = [...sim.redis.keys()].filter((k) => k.startsWith('cert:codigo:')).length;
  const r = await admin({ accion: 'reenviar_aviso', id: p.id });
  assert.equal(r.status, 200);
  assert.deepEqual([r.d.pedido.aviso.estado, r.d.pedido.aviso.alerta, r.d.pedido.aviso.reenviable], ['aceptado', false, false]);
  const g = await db.obtener(p.id);
  assert.deepEqual(sinAviso(g), sinAviso(antes), 'solo cambia el resultado del aviso');
  assert.equal(g.avisoSpa.intentos, 2);
  assert.equal(sim.correo.enviados.length, n + 1); assert.equal(sim.correo.enviados.at(-1).para, ESPERA);
  assert.equal((await db.listar(5000)).length, pedidos);
  assert.equal([...sim.redis.keys()].filter((k) => k.startsWith('cert:codigo:')).length, claves);
  const otra = await admin({ accion: 'reenviar_aviso', id: p.id });
  assert.equal(otra.status, 400); assert.match(otra.d.error, /ya aceptó/);
  assert.equal(de(p.id), 1);
});

test('reenviar un aviso incierto que SÍ había salido no lo duplica; varios clics a la vez, tampoco', async () => {
  const p = await conResend('red', () => P.crearPedido(entrada()), { entrega: true });
  assert.equal(de(p.id), 1);
  const r = await Promise.all([1, 2, 3, 4].map(() => admin({ accion: 'reenviar_aviso', id: p.id })));
  assert.ok(r.some((x) => x.status === 200)); assert.ok(r.every((x) => [200, 400, 409].includes(x.status)));
  assert.equal((await db.obtener(p.id)).avisoSpa.estado, 'aceptado');
  assert.equal(de(p.id), 1, 'un solo correo en total');
});

test('un incierto que luego recibe un rechazo sigue incierto: el primero pudo salir', async () => {
  const p = await conResend('red', () => P.crearPedido(entrada()));
  const desde = (await db.obtener(p.id)).avisoSpa.inciertoDesde;
  const r = await conResend(422, () => admin({ accion: 'reenviar_aviso', id: p.id }));
  assert.equal(r.d.pedido.aviso.estado, 'incierto');
  assert.equal((await db.obtener(p.id)).avisoSpa.inciertoDesde, desde, 'el plazo no se reinicia');
});

test('no se reenvía: incierto de hace un día, pedido confirmado o cancelado, en curso, anterior al cambio, en línea o sin clave', async () => {
  const con = async (x) => { const p = await P.crearPedido(entrada()); await db.modificar(p.id, (y) => { const z = { ...y, ...x }; if (x.avisoSpa === null) delete z.avisoSpa; return z; }); return p.id; };
  const hace = (h) => new Date(Date.now() - h * 3600e3).toISOString(), fallo = { estado: 'fallido', intentos: 1, ultimoIntento: hace(0) };
  const casos = [[{ avisoSpa: { estado: 'incierto', intentos: 1, ultimoIntento: hace(1), inciertoDesde: hace(25) } }, /podría llegar repetido/], [{ avisoSpa: fallo, estado: 'pagado' }, /ya está pagado/], [{ avisoSpa: fallo, estado: 'cancelado' }, /ya está cancelado/],
    [{ avisoSpa: { estado: 'pendiente', intentos: 0, ultimoIntento: hace(0) } }, /enviando ahora/], [{ avisoSpa: null }, /anterior al registro/]];
  for (const [x, motivo] of casos) {
    const id = await con(x), antes = await db.obtener(id), n = sim.correo.enviados.length;
    const r = await admin({ accion: 'reenviar_aviso', id });
    assert.equal(r.status, 400); assert.match(r.d.error, motivo);
    assert.deepEqual(await db.obtener(id), antes); assert.equal(sim.correo.enviados.length, n);
  }
  const id = await con({ avisoSpa: fallo });
  assert.equal((await admin({ accion: 'reenviar_aviso', id }, { 'x-clave': 'mala' })).status, 401);
  // Fallido de hace días: seguro que no salió, se puede reenviar. Envío cortado a medias: se trata como incierto.
  const viejo = await con({ avisoSpa: { ...fallo, ultimoIntento: hace(72) } });
  assert.equal((await admin({ accion: 'reenviar_aviso', id: viejo })).status, 200);
  const { situacionAviso } = await import('../api/_lib/aviso-sinpe.mjs');
  assert.equal(situacionAviso({ estado: 'pendiente', metodo: 'sinpe', avisoSpa: { estado: 'pendiente', ultimoIntento: hace(0.1) } }).estado, 'incierto');
});

test('confirmar el pago mientras se reenvía el aviso: ambas cosas quedan bien guardadas', async () => {
  const p = await conResend(422, () => P.crearPedido(entrada()));
  await Promise.all([P.reenviarAviso(p.id), P.confirmarPago(p.id)]);
  const g = await db.obtener(p.id);
  assert.deepEqual([g.estado, g.avisoSpa.estado, g.correoTarjeta.estado], ['pagado', 'aceptado', 'enviado']);
});

test('enlace del aviso: cada entorno apunta a su propio panel', () => {
  assert.equal(urlSitio({ VERCEL_ENV: 'production', VERCEL_BRANCH_URL: 'x.vercel.app' }), 'https://handsandparadisespa.com');
  assert.equal(urlSitio({ VERCEL_ENV: 'preview', VERCEL_BRANCH_URL: 'rama-x.vercel.app' }), 'https://rama-x.vercel.app');
  assert.equal(urlSitio({ VERCEL_ENV: 'preview', VERCEL_BRANCH_URL: 'malo.example.com' }), 'http://localhost:3000');
});
