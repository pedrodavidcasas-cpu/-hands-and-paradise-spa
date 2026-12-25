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
const ultimoRegistro = () => JSON.parse(registros.filter((l) => l.includes('avisos_pedido_sinpe')).at(-1));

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
  assert.deepEqual([r.pedido, r.avisoSpa, r.instruccionesCliente], [p.id, 'enviado', 'enviado']);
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
  assert.deepEqual([r.pedido, r.avisoSpa], [p.id, 'fallido']);
  assert.match(r.error, /Resend 500/);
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
  assert.equal(ultimoRegistro().avisoSpa, 'enviado');
});

test('enlace del aviso: cada entorno apunta a su propio panel', () => {
  assert.equal(urlSitio({ VERCEL_ENV: 'production', VERCEL_BRANCH_URL: 'x.vercel.app' }), 'https://handsandparadisespa.com');
  assert.equal(urlSitio({ VERCEL_ENV: 'preview', VERCEL_BRANCH_URL: 'rama-x.vercel.app' }), 'https://rama-x.vercel.app');
  assert.equal(urlSitio({ VERCEL_ENV: 'preview', VERCEL_BRANCH_URL: 'malo.example.com' }), 'http://localhost:3000');
});
