// Preview sin PREVIEW_KV_*: aunque existan las variables de la base REAL, ninguna ruta la toca.
// Se intercepta toda salida a Internet: cualquier petición a la base real hace fallar la prueba.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

const salidas = [];
const rutas = {};
before(async () => {
  for (const k of Object.keys(process.env)) if (/^(PREVIEW_KV|CERTIFICADOS_SPA|KV_|UPSTASH_)/.test(k)) delete process.env[k];
  Object.assign(process.env, {
    VERCEL: '1', VERCEL_ENV: 'preview', VERCEL_URL: 'x-abc.vercel.app', CERT_CLAVE_ADMIN: 'clave-de-prueba-123', RESEND_API_KEY: 're_x',
    CERTIFICADOS_SPA_KV_REST_API_URL: 'https://real.upstash.io', CERTIFICADOS_SPA_KV_REST_API_TOKEN: 'real',
    KV_REST_API_URL: 'https://real.upstash.io', KV_REST_API_TOKEN: 'real',
    ONVO_PAYMENTS_ENABLED: 'true', ONVO_MODE: 'test', ONVO_SECRET_KEY: 'onvo_test_secret_key_x', ONVO_WEBHOOK_SECRET: 'whsec_x',
  });
  globalThis.fetch = async (u) => { salidas.push(String(u)); throw new Error('salida no permitida'); };
  for (const r of ['certificados/admin', 'certificados/pedido', 'certificados/catalogo', 'pagos/tarjeta-regalo', 'pagos/estado', 'pagos/reintentar', 'webhooks/onvo']) rutas[r] = await import(`../api/${r}.mjs`);
});
const pedir = async (ruta, metodo, cuerpo, { query = '', cab = {} } = {}) => {
  const r = await rutas[ruta][metodo](new Request('https://x-abc.vercel.app/api/x' + query, { method: metodo, headers: { 'x-clave': 'clave-de-prueba-123', ...cab }, body: cuerpo && (typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)) }));
  return { status: r.status, d: await r.json() };
};
const compra = { idioma: 'es', condiciones: '2026-12', diseno: 'ocasion-especial', servicios: [{ id: 'relajante-80', cantidad: 1 }], para: 'Ana', de: 'Luis', comprador: { nombre: 'Luis', correo: 'l@example.com', telefono: '88888888' }, claveIdempotencia: 'a'.repeat(20) };

test('todas las lecturas y escrituras de certificados responden 503 y no salen a Internet', async () => {
  const casos = [
    ['certificados/admin', 'GET'], ['certificados/admin', 'GET', null, { query: '?pdf=PABCDE' }], ['certificados/pedido', 'POST', compra],
    ['pagos/estado', 'GET', null, { query: '?ref=' + 'a'.repeat(24) }], ['pagos/reintentar', 'POST', { ref: 'a'.repeat(24) }],
    ...['confirmar', 'cancelar', 'reenviar', 'conciliar', 'autorizar_canje'].map((accion) => ['certificados/admin', 'POST', { accion, id: 'PABCDE' }]),
    ...['canjear', 'consultar'].map((accion) => ['certificados/admin', 'POST', { accion, codigo: 'HP-ABCDE' }]),
    ['certificados/admin', 'POST', { accion: 'reprocesar_evento', evento: 'evt_1234' }],
  ];
  for (const c of casos) {
    const r = await pedir(...c);
    assert.equal(r.status, 503, JSON.stringify(c) + JSON.stringify(r.d));
    assert.match(r.d.error, /Base de datos de pruebas sin configurar/);
  }
  assert.deepEqual(salidas, []);
});

test('el pago en línea queda apagado y el webhook pide reintento, sin tocar ninguna base', async () => {
  assert.equal((await pedir('certificados/catalogo', 'GET')).d.tarjeta.disponible, false);
  assert.equal((await pedir('pagos/tarjeta-regalo', 'POST', compra)).status, 400);
  const { firmar } = await import('../api/_lib/pagos/onvo.mjs');
  const cuerpo = JSON.stringify({ id: 'evt_1234', type: 'checkout_session.succeeded', mode: 'test', data: { object: { id: 'cs_1234' } } });
  assert.equal((await pedir('webhooks/onvo', 'POST', cuerpo, { cab: { 'x-onvo-signature': firmar(cuerpo, 'whsec_x') } })).status, 503);
  assert.deepEqual(salidas, []);
});

test('ninguna función del almacén escapa al bloqueo', async () => {
  const db = await import('../api/_lib/almacen.mjs');
  assert.equal(db.MODO_ALMACEN, 'bloqueado');
  for (const f of [() => db.crear({ id: 'P1', creado: '' }), () => db.obtener('P1'), () => db.modificar('P1', (x) => x), () => db.actualizar('P1', null, {}), () => db.reservarCodigo('HP-1', 'P1'), () => db.liberarCodigo('HP-1', 'P1'),
    () => db.idPorCodigo('HP-1'), () => db.listar(), () => db.claveCrear('k', 'v'), () => db.claveGuardar('k', 'v'), () => db.claveLeer('k'), () => db.claveBorrar('k'), () => db.listaAgregar('l', 1, 'v'), () => db.listaLeer('l'), () => db.clavesLeer(['k'])]) {
    await assert.rejects(async () => f(), db.ErrorAlmacen, f.toString());
  }
  assert.deepEqual(salidas, []);
});
