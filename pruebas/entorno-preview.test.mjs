// Preview con su base de pruebas (Upstash simulado): las compras SINPE quedan aisladas igual que las de ONVO.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { crearSimuladores } from './simuladores.mjs';

let sim, db, P, correo, admin, pedido;
before(async () => {
  for (const k of Object.keys(process.env)) if (/^(PREVIEW_KV|CERTIFICADOS_SPA|KV_|UPSTASH_|CERT_DATOS)/.test(k)) delete process.env[k];
  Object.assign(process.env, { VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_URL: 'x-abc.vercel.app', PREVIEW_KV_REST_API_URL: 'https://redis.simulado', PREVIEW_KV_REST_API_TOKEN: 't', RESEND_API_KEY: 're_simulado',
    CERT_CLAVE_ADMIN: 'clave-de-prueba-123', ONVO_CORREO_PRUEBAS: 'pruebas@example.com', ONVO_CORREOS_PRUEBAS_PERMITIDOS: 'equipo@example.com' });
  sim = crearSimuladores();
  db = await import('../api/_lib/almacen.mjs'); P = await import('../api/_lib/pedidos.mjs'); correo = await import('../api/_lib/correo.mjs');
  admin = (await import('../api/certificados/admin.mjs')).POST; pedido = (await import('../api/certificados/pedido.mjs')).POST;
});
after(() => sim.restaurar());
const entrada = (c = 'cliente@example.org') => ({ idioma: 'es', condiciones: '2026-12', diseno: 'ocasion-especial', servicios: [{ id: 'relajante-50', cantidad: 1 }], para: 'Ana', de: 'Luis', mensaje: '', comprador: { nombre: 'Luis', correo: c, telefono: '88888888' }, destinatario: { correo: 'regalo@example.org' } });
const post = async (ruta, b) => { const r = await ruta(new Request('https://x-abc.vercel.app/api/x', { method: 'POST', headers: { 'content-type': 'application/json', 'x-clave': 'clave-de-prueba-123' }, body: JSON.stringify(b) })); return { status: r.status, d: await r.json() }; };

test('SINPE en Preview: pedido T…, sin número real, código PRUEBA-…, correos solo al buzón de pruebas y sin canje', async () => {
  assert.equal(db.ALMACEN_PREVIEW, true);
  const { status, d } = await post(pedido, entrada());
  assert.equal(status, 200);
  assert.match(d.id, /^T[A-Z0-9]{5}$/);
  assert.doesNotMatch(JSON.stringify(d.sinpe), /6463|Yanay/);
  assert.equal((await db.obtener(d.id)).modo, 'test');
  const r = await post(admin, { accion: 'confirmar', id: d.id });
  assert.equal(r.status, 200);
  assert.match(r.d.pedido.codigo, /^PRUEBA-/);
  assert.equal(sim.correo.enviados.length, 4, 'instrucciones, aviso, comprador y destinatario');
  for (const c of sim.correo.enviados) {
    assert.equal(c.para, 'pruebas@example.com');
    assert.match(c.asunto, /^\[PRUEBA - NO VÁLIDA\]/);
    assert.match(c.html, /PRUEBA - NO VÁLIDA/);
    assert.doesNotMatch(c.html, /6463-1733/);
  }
  assert.equal((await post(admin, { accion: 'canjear', codigo: r.d.pedido.codigo })).status, 400);
});

test('un pedido SINPE de Preview anterior a este cambio (sin marca) tampoco puede emitir un certificado válido', async () => {
  const base = await P.crearPedido(entrada());
  const { modo, ...sinMarca } = await db.obtener(base.id);
  await db.crear({ ...sinMarca, id: 'PANTES' });
  const p = await P.confirmarPago('PANTES');
  assert.match(p.codigo, /^PRUEBA-/);
  assert.equal(p.modo, 'test');
  assert.ok(sim.correo.enviados.every((c) => c.para === 'pruebas@example.com'));
});

test('última barrera: ningún correo sale hacia alguien que no sea un buzón de pruebas', async () => {
  const n0 = sim.correo.enviados.length;
  await assert.rejects(correo.enviarCorreo({ para: 'cliente@example.org', asunto: 'x', html: 'x' }), /bloqueado/);
  await correo.enviarCorreo({ para: 'equipo@example.com', asunto: 'x', html: 'x' });
  assert.equal(sim.correo.enviados.length, n0 + 1);
});

test('sin buzón de pruebas configurado no se envía nada, pero el flujo se puede revisar', async () => {
  const antes = process.env.ONVO_CORREO_PRUEBAS, n0 = sim.correo.enviados.length;
  delete process.env.ONVO_CORREO_PRUEBAS;
  try {
    const p = await P.crearPedido(entrada());
    await P.confirmarPago(p.id);
    assert.equal((await db.obtener(p.id)).correoTarjeta.estado, 'omitido_prueba');
    assert.equal(sim.correo.enviados.length, n0);
  } finally { process.env.ONVO_CORREO_PRUEBAS = antes; }
});

test('Preview: el resultado del aviso se guarda y el reenvío sale solo al buzón de pruebas; sin buzón no se intenta', async () => {
  sim.correo.fallar = true;
  let p;
  try { p = await P.crearPedido(entrada()); } finally { sim.correo.fallar = false; }
  assert.equal((await db.obtener(p.id)).avisoSpa.estado, 'incierto');
  const n0 = sim.correo.enviados.length;
  const r = await post(admin, { accion: 'reenviar_aviso', id: p.id });
  assert.equal(r.d.pedido.aviso.estado, 'aceptado');
  assert.equal(sim.correo.enviados.length, n0 + 1);
  const c = sim.correo.enviados.at(-1);
  assert.equal(c.para, 'pruebas@example.com'); assert.match(c.asunto, /^\[PRUEBA - NO VÁLIDA\] 🔔/);
  assert.match(c.html, /https:\/\/x-abc\.vercel\.app\/tarjetas-de-regalo\/panel/);
  const antes = process.env.ONVO_CORREO_PRUEBAS;
  delete process.env.ONVO_CORREO_PRUEBAS;
  try {
    const s = await P.crearPedido(entrada());
    assert.equal((await db.obtener(s.id)).avisoSpa.estado, 'omitido_prueba');
    assert.equal((await post(admin, { accion: 'reenviar_aviso', id: s.id })).status, 400);
    assert.equal(sim.correo.enviados.length, n0 + 1);
  } finally { process.env.ONVO_CORREO_PRUEBAS = antes; }
});

test('producción: nada de esto se activa', async () => {
  const { enPruebas } = await import('../api/_lib/entorno.mjs');
  assert.deepEqual([enPruebas({ VERCEL: '1', VERCEL_ENV: 'production' }), enPruebas({}), enPruebas({ VERCEL: '1' }), enPruebas({ VERCEL_ENV: 'development' })], [false, false, true, true]);
});
