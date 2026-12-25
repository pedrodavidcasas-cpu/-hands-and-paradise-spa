// Pruebas de integración del pago con tarjeta (ONVO) y regresión de SINPE.
// Se ejecutan dos veces: con el almacén local (archivo) y con Upstash simulado (como en producción).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID, randomBytes } from 'node:crypto';
import { crearSimuladores } from './simuladores.mjs';

export function suite({ almacen }) {
  const dir = mkdtempSync(join(tmpdir(), 'hp-pruebas-'));
  Object.assign(process.env, {
    CERT_DATOS_DIR: dir,
    RESEND_API_KEY: 're_simulado',
    CERT_CLAVE_ADMIN: 'clave-de-prueba-123',
    ONVO_PAYMENTS_ENABLED: 'true',
    ONVO_MODE: 'test',
    ONVO_SECRET_KEY: 'onvo_test_secret_key_simulada',
    ONVO_WEBHOOK_SECRET: 'whsec_simulado',
    ONVO_CORREO_PRUEBAS: 'pruebas@example.com',
  });
  for (const k of ['VERCEL_ENV', 'VERCEL_URL', 'VERCEL_BRANCH_URL', 'SITIO_URL', 'ONVO_ACCOUNT_ID', 'KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL']) delete process.env[k];
  if (almacen === 'upstash') {
    process.env.PREVIEW_KV_REST_API_URL = 'https://redis.simulado';
    process.env.PREVIEW_KV_REST_API_TOKEN = 'token-simulado';
  } else {
    delete process.env.PREVIEW_KV_REST_API_URL;
    delete process.env.PREVIEW_KV_REST_API_TOKEN;
  }

  let rutaAdminGet, sim, db, pedidos, pagos, onvoMod, rutaTarjeta, rutaEstado, rutaReintentar, rutaWebhook, rutaPedido, rutaAdmin, rutaCatalogo;
  before(async () => {
    sim = crearSimuladores();
    db = await import('../api/_lib/almacen.mjs');
    assert.equal(db.MODO_ALMACEN, almacen);
    pedidos = await import('../api/_lib/pedidos.mjs');
    pagos = await import('../api/_lib/pagos-tarjetas.mjs');
    onvoMod = await import('../api/_lib/pagos/onvo.mjs');
    rutaTarjeta = (await import('../api/pagos/tarjeta-regalo.mjs')).POST;
    rutaEstado = (await import('../api/pagos/estado.mjs')).GET;
    rutaReintentar = (await import('../api/pagos/reintentar.mjs')).POST;
    rutaWebhook = (await import('../api/webhooks/onvo.mjs')).POST;
    rutaPedido = (await import('../api/certificados/pedido.mjs')).POST;
    rutaAdmin = (await import('../api/certificados/admin.mjs')).POST;
    rutaAdminGet = (await import('../api/certificados/admin.mjs')).GET;
    rutaCatalogo = (await import('../api/certificados/catalogo.mjs')).GET;
  });
  after(() => { sim.restaurar(); rmSync(dir, { recursive: true, force: true }); });

  // ---------- ayudantes ----------
  const ip = () => '10.' + [0, 0, 0].map(() => Math.floor(Math.random() * 250)).join('.');
  const entrada = (extra = {}) => ({
    idioma: 'es', condiciones: '2026-12', diseno: 'ocasion-especial',
    servicios: [{ id: 'relajante-80', cantidad: 1 }, { id: 'limpieza', cantidad: 1 }], // ₡39.500 + ₡25.000
    para: 'Ana', de: 'Luis', mensaje: 'Feliz día',
    comprador: { nombre: 'Luis Prueba', correo: 'luis@example.com', telefono: '88888888' },
    destinatario: { correo: 'ana@example.com' },
    claveIdempotencia: randomUUID(),
    ...extra,
  });
  const TOTAL = 64500;
  async function llamar(ruta, { metodo = 'POST', cuerpo, url = 'http://localhost:3000/api/x', cabeceras = {} } = {}) {
    const r = await ruta(new Request(url, {
      method: metodo,
      headers: { 'content-type': 'application/json', 'x-forwarded-for': ip(), ...cabeceras },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    }));
    return { status: r.status, d: await r.json() };
  }
  const iniciar = (e = entrada()) => llamar(rutaTarjeta, { cuerpo: e });
  const pedidoDeRef = async (ref) => db.obtener(await db.claveLeer('cert:ref:' + ref));
  const sesionDe = (p) => p.pago.intentos.filter((i) => i.sesionId).at(-1).sesionId;
  const evento = (type, object, extra = {}) => ({
    id: 'evt_' + randomBytes(8).toString('hex'), object: 'event', createdAt: new Date().toISOString(),
    mode: 'test', accountId: 'acc_simulada', type, data: { object }, ...extra,
  });
  async function webhook(evt, { secreto = 'whsec_simulado', t, firma } = {}) {
    const cuerpo = JSON.stringify(evt);
    const r = await rutaWebhook(new Request('http://localhost:3000/api/webhooks/onvo', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-onvo-signature': firma ?? onvoMod.firmar(cuerpo, secreto, t) },
      body: cuerpo,
    }));
    return { status: r.status, d: await r.json() };
  }
  const sesionExitosa = (s, pi) => evento('checkout_session.succeeded', { id: s, status: 'complete', paymentStatus: 'paid', paymentIntentId: pi.id });
  const intentoEvt = (tipo, pi) => evento(tipo, { ...pi });
  // Crea un pedido con tarjeta y simula que el cliente pagó en ONVO.
  async function pedidoPagado(opciones = {}) {
    const { d } = await iniciar();
    let p = await pedidoDeRef(d.ref);
    const s = sesionDe(p);
    const pi = sim.onvo.pagar(s, opciones);
    return { ref: d.ref, id: p.id, s, pi };
  }

  // ---------- creación del pago ----------
  test('crea pedido pendiente y sesión de checkout con precios del servidor', async () => {
    const antes = sim.correo.enviados.length;
    const { status, d } = await iniciar();
    assert.equal(status, 200);
    assert.ok(onvoMod.urlCheckoutValida(d.url));
    const p = await pedidoDeRef(d.ref);
    assert.match(p.id, /^T[A-Z0-9]{5}$/, 'los pedidos de prueba empiezan con T');
    assert.equal(p.metodo, 'tarjeta');
    assert.equal(p.modo, 'test');
    assert.equal(p.estado, 'pendiente');
    assert.equal(p.total, TOTAL);
    const b = sim.onvo.creaciones.at(-1);
    assert.deepEqual(b.lineItems.map((i) => [i.quantity, i.unitAmount, i.currency]), [[1, 3950000, 'CRC'], [1, 2500000, 'CRC']]);
    assert.equal(b.metadata.pedidoId, p.id);
    assert.equal(b.customerEmail, 'luis@example.com');
    assert.equal(b.redirectUrl, `http://localhost:3000/tarjetas-de-regalo/?pago=${encodeURIComponent(p.ref)}`);
    assert.ok(b.cancelUrl.endsWith('&cancelado=1'));
    assert.equal(sim.correo.enviados.length, antes, 'no se envían instrucciones de SINPE en pagos con tarjeta');
  });

  test('ignora precios, totales o descuentos enviados por el navegador', async () => {
    const { status } = await iniciar(entrada({
      servicios: [{ id: 'relajante-80', cantidad: 1, precio: 1 }], total: 1, precio: 1, descuento: 99, unitAmount: 100,
    }));
    assert.equal(status, 200);
    const b = sim.onvo.creaciones.at(-1);
    assert.deepEqual(b.lineItems.map((i) => i.unitAmount), [3950000]);
  });

  test('rechaza servicios inexistentes y datos inválidos', async () => {
    assert.equal((await iniciar(entrada({ servicios: [{ id: 'no-existe' }] }))).status, 400);
    assert.equal((await iniciar(entrada({ comprador: { nombre: 'x', correo: 'malo', telefono: '88888888' } }))).status, 400);
    assert.equal((await iniciar(entrada({ claveIdempotencia: 'corta' }))).status, 400);
  });

  test('doble clic / recarga / solicitudes simultáneas: un solo pedido y un solo enlace', async () => {
    const e = entrada();
    const n = sim.onvo.creaciones.length;
    const r = await Promise.all([iniciar(e), iniciar(e), iniciar(e)]);
    const r4 = await iniciar(e);
    for (const x of [...r, r4]) assert.equal(x.status, 200, JSON.stringify(x.d));
    assert.equal(new Set([...r, r4].map((x) => x.d.url)).size, 1);
    assert.equal(new Set([...r, r4].map((x) => x.d.ref)).size, 1);
    assert.equal(sim.onvo.creaciones.length, n + 1);
  });

  test('la redirección por sí sola no confirma nada', async () => {
    const { d } = await iniciar();
    const e = await llamar(rutaEstado, { metodo: 'GET', url: 'http://localhost:3000/api/pagos/estado?ref=' + d.ref + '&estado=pagado' });
    assert.equal(e.d.estado, 'pendiente_pago');
    assert.equal((await pedidoDeRef(d.ref)).codigo, undefined);
  });

  test('error de ONVO al crear el enlace: no se cobra nada y se puede reintentar', async () => {
    sim.onvo.fallarCreacion = 500;
    const e = entrada();
    const r1 = await iniciar(e);
    assert.equal(r1.status, 400);
    sim.onvo.fallarCreacion = 'red';
    assert.equal((await iniciar(e)).status, 400);
    sim.onvo.fallarCreacion = null;
    const r3 = await iniciar(e);
    assert.equal(r3.status, 200);
    const p = await pedidoDeRef(r3.d.ref);
    assert.deepEqual(p.pago.intentos.map((i) => i.estado), ['desconocido', 'desconocido', 'open']);
  });

  // ---------- webhook ----------
  test('webhook: firma inválida, vencida o ausente → 401', async () => {
    const evt = evento('payment_intent.succeeded', { id: 'pi_x' });
    assert.equal((await webhook(evt, { secreto: 'whsec_otro' })).status, 401);
    assert.equal((await webhook(evt, { t: Math.floor(Date.now() / 1000) - 400 })).status, 401);
    assert.equal((await webhook(evt, { firma: '' })).status, 401);
  });

  test('webhook: sin secreto configurado → 503 (ONVO reintenta luego)', async () => {
    const s = process.env.ONVO_WEBHOOK_SECRET;
    delete process.env.ONVO_WEBHOOK_SECRET;
    try { assert.equal((await webhook(evento('payment_intent.succeeded', { id: 'pi_x' }))).status, 503); }
    finally { process.env.ONVO_WEBHOOK_SECRET = s; }
  });

  test('webhook: evento de prueba de conexión', async () => {
    const r = await webhook(evento('webhook_endpoint.test', { object: 'webhook_endpoint', id: 'wh_1' }));
    assert.equal(r.status, 200);
    assert.equal(r.d.prueba, true);
  });

  test('webhook: modo distinto al del entorno o cuenta ajena → rechazado', async () => {
    assert.equal((await webhook(evento('payment_intent.succeeded', { id: 'pi_x' }, { mode: 'live' }))).status, 400);
    process.env.ONVO_ACCOUNT_ID = 'acc_correcta';
    try { assert.equal((await webhook(evento('payment_intent.succeeded', { id: 'pi_x' }))).status, 400); }
    finally { delete process.env.ONVO_ACCOUNT_ID; }
  });

  test('pago exitoso: emite UNA tarjeta de prueba y la envía solo al correo de pruebas', async () => {
    const { id, s, pi } = await pedidoPagado();
    const r = await webhook(sesionExitosa(s, pi));
    assert.equal(r.status, 200);
    const p = await db.obtener(id);
    assert.equal(p.estado, 'pagado');
    assert.match(p.codigo, /^PRUEBA-[A-Z0-9]{5}$/);
    assert.equal(p.pago.estado, 'pagado');
    assert.equal(p.pago.paymentIntentId, pi.id);
    assert.equal(p.pago.monto, TOTAL * 100);
    assert.equal(p.confirmadoPor, 'onvo');
    assert.equal(p.correoTarjeta.estado, 'enviado');
    assert.ok(p.vence > p.pagadoEn.slice(0, 10));
    const enviados = sim.correo.enviados.filter((c) => c.clave && c.clave.includes(id));
    assert.equal(enviados.length, 3, 'comprador + destinatario + aviso al spa');
    assert.ok(enviados.every((c) => c.para === 'pruebas@example.com'), 'nunca a clientes reales en modo prueba');
    assert.ok(enviados.every((c) => c.asunto.includes('PRUEBA')));
  });

  test('checkout_session.succeeded + payment_intent.succeeded + duplicados + concurrencia → una sola tarjeta', async () => {
    const { id, s, pi } = await pedidoPagado({ metadata: {} });
    const evS = sesionExitosa(s, pi);
    const evP = intentoEvt('payment_intent.succeeded', pi);
    const r = await Promise.all([webhook(evS), webhook(evP), webhook(evS), webhook(evP), webhook(evS)]);
    assert.ok(r.every((x) => x.status === 200), JSON.stringify(r));
    const again = await webhook(evS);
    assert.equal(again.d.duplicado, true);
    const p = await db.obtener(id);
    assert.equal(p.estado, 'pagado');
    const codigos = new Set(sim.correo.enviados.filter((c) => c.clave && c.clave.includes(id) && c.clave.startsWith('tarjeta-')).map((c) => c.adjuntos[0]));
    assert.equal(codigos.size, 1, 'un solo código enviado');
    assert.equal(sim.correo.enviados.filter((c) => c.clave === `tarjeta-${id}-1-comprador`).length, 1, 'un solo correo al comprador');
  });

  test('nombres con guiones (formato anterior): el pago exitoso se procesa igual, por sesión o por intento', async () => {
    const a = await pedidoPagado();
    assert.equal((await webhook({ ...sesionExitosa(a.s, a.pi), type: 'checkout-session.succeeded' })).status, 200);
    assert.equal((await db.obtener(a.id)).estado, 'pagado');
    const b = await pedidoPagado();
    sim.onvo.intentos.get(b.pi.id).metadata = { pedidoId: b.id };
    assert.equal((await webhook(intentoEvt('payment-intent.succeeded', { ...b.pi, metadata: { pedidoId: b.id } }))).status, 200);
    assert.equal((await db.obtener(b.id)).estado, 'pagado');
  });

  test('el mismo pago avisado con los dos formatos a la vez → un solo código y un solo correo', async () => {
    const { id, s, pi } = await pedidoPagado();
    const nuevo = sesionExitosa(s, pi);
    const viejo = { ...sesionExitosa(s, pi), type: 'checkout-session.succeeded' }; // otro id de evento
    const r = await Promise.all([webhook(nuevo), webhook(viejo), webhook(nuevo), webhook(viejo)]);
    assert.ok(r.every((x) => x.status === 200), JSON.stringify(r));
    assert.equal((await db.obtener(id)).estado, 'pagado');
    assert.equal(sim.correo.enviados.filter((c) => c.clave === `tarjeta-${id}-1-comprador`).length, 1);
    assert.deepEqual((await db.obtener(id)).incidencias || [], []);
  });

  test('payment-intent.deferred, failed y canceled con guiones: en proceso, rechazado y cancelado, sin emitir', async () => {
    const a = await pedidoPagado({ status: 'processing' });
    await pagos.conciliarPedido(a.id); // liga el intento al pedido
    await db.modificar(a.id, (x) => { x.pago.estado = 'pendiente'; return x; });
    await webhook(intentoEvt('payment-intent.deferred', a.pi));
    assert.equal((await db.obtener(a.id)).pago.estado, 'procesando');
    await webhook(intentoEvt('payment-intent.failed', { ...a.pi, lastPaymentError: { message: 'declined' } }));
    assert.equal((await db.obtener(a.id)).pago.estado, 'fallido');
    await webhook(intentoEvt('payment-intent.canceled', a.pi));
    const p = await db.obtener(a.id);
    assert.equal(p.pago.estado, 'cancelado');
    assert.equal(p.codigo, undefined);
  });

  test('el nombre del evento nunca basta: firma, importe y moneda se validan en ambos formatos', async () => {
    const a = await pedidoPagado();
    const evt = { ...sesionExitosa(a.s, a.pi), type: 'checkout-session.succeeded' };
    assert.equal((await webhook(evt, { secreto: 'whsec_otro' })).status, 401);
    assert.equal((await webhook(evt, { firma: '' })).status, 401);
    assert.equal((await webhook({ ...evt, mode: 'live' })).status, 400);
    assert.equal((await db.obtener(a.id)).estado, 'pendiente');
    for (const malo of [{ amount: 100 }, { currency: 'USD' }, { status: 'requires_payment_method' }]) {
      const b = await pedidoPagado(malo);
      await webhook({ ...sesionExitosa(b.s, b.pi), type: 'checkout-session.succeeded' });
      const p = await db.obtener(b.id);
      assert.equal(p.estado, 'pendiente');
      assert.equal(p.codigo, undefined);
    }
  });

  test('evento de pago con un nombre desconocido: se consulta a ONVO en vez de perderlo', async () => {
    const a = await pedidoPagado();
    const evt = sesionExitosa(a.s, a.pi);
    evt.type = 'checkout_session.completed_v2';
    evt.data.object.object = 'checkout_session';
    assert.equal((await webhook(evt)).status, 200);
    assert.equal((await db.obtener(a.id)).estado, 'pagado');
    // Sin pagar, un evento desconocido no confirma nada; y los ajenos se ignoran con 200.
    const { d } = await iniciar();
    const p = await pedidoDeRef(d.ref);
    await webhook(evento('checkout_session.algo', { object: 'checkout_session', id: sesionDe(p), status: 'complete', paymentStatus: 'paid' }));
    assert.equal((await db.obtener(p.id)).estado, 'pendiente');
    assert.equal((await webhook(evento('payout.paid', { object: 'payout', id: 'po_1' }))).status, 200);
  });

  test('payment_intent.succeeded que llega antes que la sesión (con metadata.pedidoId) también confirma', async () => {
    const { id, pi } = await pedidoPagado();
    const p0 = await db.obtener(id);
    sim.onvo.intentos.get(pi.id).metadata = { pedidoId: id };
    const r = await webhook(intentoEvt('payment_intent.succeeded', { ...pi, metadata: { pedidoId: id } }));
    assert.equal(r.status, 200);
    assert.equal((await db.obtener(id)).estado, 'pagado');
    assert.equal(p0.estado, 'pendiente');
  });

  test('un fallo viejo que llega tarde no revierte un pedido pagado', async () => {
    const { id, s, pi } = await pedidoPagado();
    await webhook(sesionExitosa(s, pi));
    await webhook(intentoEvt('payment_intent.failed', { ...pi, status: 'requires_payment_method', lastPaymentError: { message: 'declined' } }));
    await webhook(intentoEvt('payment_intent.canceled', { ...pi, status: 'canceled' }));
    const p = await db.obtener(id);
    assert.equal(p.estado, 'pagado');
    assert.equal(p.pago.estado, 'pagado');
  });

  test('pago rechazado y cancelado: sin tarjeta, se puede reintentar', async () => {
    const { ref, id, pi } = await pedidoPagado({ status: 'requires_payment_method', metadata: {}, error: { message: 'Tarjeta rechazada', code: 'declined' } });
    // El aviso de fallo puede llegar antes de que sepamos a qué pedido pertenece: se guarda y se ignora…
    const r = await webhook(intentoEvt('payment_intent.failed', { ...sim.onvo.intentos.get(pi.id) }));
    assert.equal(r.status, 200);
    // …y la consulta a ONVO (página de regreso) lo detecta por la sesión del pedido.
    await pagos.conciliarPedido(id);
    let p = await db.obtener(id);
    assert.equal(p.estado, 'pendiente');
    assert.equal(p.pago.estado, 'fallido');
    assert.equal(p.codigo, undefined);
    let e = await pagos.estadoPublico(ref);
    assert.equal(e.estado, 'fallido');
    assert.equal(e.puedeReintentar, true);
    const re = await llamar(rutaReintentar, { cuerpo: { ref } });
    assert.equal(re.status, 200);
    assert.ok(re.d.url, 'reutiliza el enlace abierto o crea otro');
    await webhook(intentoEvt('payment_intent.canceled', { ...pi, status: 'canceled' }));
    p = await db.obtener(id);
    assert.equal(p.pago.estado, 'cancelado');
  });

  test('pago en proceso: no emite hasta que se confirme', async () => {
    const { ref, id, s } = await pedidoPagado({ status: 'processing' });
    const e = await pagos.estadoPublico(ref);
    assert.equal(e.estado, 'procesando');
    assert.equal((await db.obtener(id)).codigo, undefined);
    // luego se confirma
    const pi = sim.onvo.intentos.get(sim.onvo.sesiones.get(s).paymentIntentId);
    pi.status = 'succeeded';
    Object.assign(sim.onvo.sesiones.get(s), { status: 'complete', paymentStatus: 'paid' });
    await webhook(intentoEvt('payment_intent.succeeded', pi)); // ya está ligado por la consulta anterior
    assert.equal((await db.obtener(id)).estado, 'pagado');
  });

  test('monto o moneda incorrectos: no se emite, queda en revisión con incidencia', async () => {
    for (const malo of [{ amount: 100 }, { currency: 'USD' }]) {
      const { id, s, pi } = await pedidoPagado(malo);
      await webhook(sesionExitosa(s, pi));
      const p = await db.obtener(id);
      assert.equal(p.estado, 'pendiente');
      assert.equal(p.codigo, undefined);
      assert.equal(p.pago.estado, 'revision');
      assert.equal(p.incidencias[0].tipo, 'monto_no_coincide');
      assert.equal(pagos.estadoVisible(p), 'revision');
    }
  });

  test('pago de otro modo (live) en un pedido de prueba: no se emite', async () => {
    const { id, s, pi } = await pedidoPagado({ mode: 'live' });
    await webhook(sesionExitosa(s, pi));
    const p = await db.obtener(id);
    assert.equal(p.estado, 'pendiente');
    assert.equal(p.incidencias[0].tipo, 'modo_incorrecto');
  });

  test('reintento después de un pago exitoso: no crea otro enlace ni otro cobro', async () => {
    const { ref, s, pi } = await pedidoPagado();
    await webhook(sesionExitosa(s, pi));
    const n = sim.onvo.creaciones.length;
    const r = await llamar(rutaReintentar, { cuerpo: { ref } });
    assert.equal(r.d.estado, 'pagado');
    assert.equal(r.d.url, undefined);
    assert.equal(sim.onvo.creaciones.length, n);
  });

  test('el cliente pagó pero el webhook no llegó: la página de regreso lo concilia con ONVO', async () => {
    const { ref, id } = await pedidoPagado();
    const r = await llamar(rutaEstado, { metodo: 'GET', url: 'http://localhost:3000/api/pagos/estado?ref=' + ref });
    assert.equal(r.d.estado, 'pagado');
    assert.equal(r.d.correo, 'lu***@example.com');
    assert.equal((await db.obtener(id)).estado, 'pagado');
  });

  test('dos cobros exitosos en un mismo pedido: una tarjeta + incidencia, sin reembolso automático', async () => {
    const { d } = await iniciar();
    const p0 = await pedidoDeRef(d.ref);
    const s1 = sesionDe(p0);
    sim.onvo.sesiones.get(s1).status = 'expired';
    const r2 = await llamar(rutaReintentar, { cuerpo: { ref: d.ref } });
    assert.ok(r2.d.url);
    const s2 = sesionDe(await db.obtener(p0.id));
    assert.notEqual(s1, s2);
    const pi1 = sim.onvo.pagar(s1);
    const pi2 = sim.onvo.pagar(s2);
    await webhook(sesionExitosa(s1, pi1));
    await webhook(sesionExitosa(s2, pi2));
    const p = await db.obtener(p0.id);
    assert.equal(p.estado, 'pagado');
    assert.equal(p.incidencias.filter((i) => i.tipo === 'cobro_duplicado').length, 1);
    assert.ok(pagos.alertas(p).some((a) => a.includes('pago exitoso adicional')));
    assert.equal(sim.correo.enviados.filter((c) => c.clave === `tarjeta-${p.id}-1-comprador`).length, 1);
  });

  test('pago que llega a un pedido cancelado: no emite tarjeta, registra incidencia', async () => {
    const { id, s, pi } = await pedidoPagado();
    await pedidos.cancelar(id);
    await webhook(sesionExitosa(s, pi));
    const p = await db.obtener(id);
    assert.equal(p.estado, 'cancelado');
    assert.equal(p.codigo, undefined);
    assert.equal(p.incidencias[0].tipo, 'pago_en_pedido_cancelado');
  });

  test('falla el correo: el pago queda confirmado; reintento sin nuevo código', async () => {
    sim.correo.fallar = true;
    const { id, s, pi } = await pedidoPagado();
    const r = await webhook(sesionExitosa(s, pi));
    assert.equal(r.status, 200, 'el webhook no falla por el correo');
    let p = await db.obtener(id);
    assert.equal(p.estado, 'pagado');
    assert.equal(p.correoTarjeta.estado, 'fallido');
    assert.ok(pagos.alertas(p).some((a) => a.includes('correo')));
    const codigo = p.codigo;
    sim.correo.fallar = false;
    const a = await llamar(rutaAdmin, { cuerpo: { accion: 'reenviar', id }, cabeceras: { 'x-clave': 'clave-de-prueba-123' } });
    assert.equal(a.status, 200);
    p = await db.obtener(id);
    assert.equal(p.codigo, codigo);
    assert.equal(p.correoTarjeta.estado, 'enviado');
  });

  test('Resend: reintento con la misma clave y el mismo PDF no duplica el correo', async () => {
    const { id, s, pi } = await pedidoPagado();
    await webhook(sesionExitosa(s, pi));
    const n = sim.correo.enviados.length;
    const p = await db.obtener(id);
    await pedidos.enviarTarjeta(p); // reintento automático (misma clave): contenido idéntico
    assert.equal(sim.correo.enviados.length, n, 'Resend reconoce el envío repetido');
    assert.equal((await db.obtener(id)).correoTarjeta.estado, 'enviado');
    await pedidos.enviarTarjeta(await db.obtener(id), { nuevoEnvio: true }); // «Reenviar» del panel: clave nueva
    assert.equal(sim.correo.enviados.length, n + 2);
  });

  test('Resend: pasadas 23 h no hay reintento automático (solo manual)', async () => {
    sim.correo.fallar = true;
    const { id, s, pi } = await pedidoPagado();
    await webhook(sesionExitosa(s, pi));
    sim.correo.fallar = false;
    await db.modificar(id, (x) => ({ ...x, correoTarjeta: { ...x.correoTarjeta, primerIntento: new Date(Date.now() - 24 * 3600e3).toISOString(), ultimoIntento: new Date(Date.now() - 3600e3).toISOString() } }));
    const n = sim.correo.enviados.length;
    await pagos.conciliarPedido(id); // vía que dispara reintentos automáticos
    assert.equal(sim.correo.enviados.length, n);
    assert.equal((await db.obtener(id)).correoTarjeta.estado, 'fallido');
    // dentro de la ventana sí se reintenta solo
    await db.modificar(id, (x) => ({ ...x, correoTarjeta: { ...x.correoTarjeta, primerIntento: new Date(Date.now() - 3600e3).toISOString() } }));
    await pagos.conciliarPedido(id);
    assert.equal((await db.obtener(id)).correoTarjeta.estado, 'enviado');
  });

  // ---------- correos de compras de PRUEBA: lista de destinatarios permitidos ----------
  async function conPermitidos(lista, fn) {
    const antes = process.env.ONVO_CORREOS_PRUEBAS_PERMITIDOS;
    process.env.ONVO_CORREOS_PRUEBAS_PERMITIDOS = lista;
    try { return await fn(); } finally { if (antes === undefined) delete process.env.ONVO_CORREOS_PRUEBAS_PERMITIDOS; else process.env.ONVO_CORREOS_PRUEBAS_PERMITIDOS = antes; }
  }
  const correosDelPedido = (id, desde) => sim.correo.enviados.slice(desde).filter((c) => c.asunto.includes(id) || (c.clave || '').includes(id) || (c.html || '').includes(id));

  test('prueba Sandbox: comprador y beneficiaria permitidos reciben su correo, mismo PDF y código; aviso al administrador; sin duplicados', async () => {
    await conPermitidos(' Luis@Example.com , ana@example.com ', async () => {
      const n0 = sim.correo.enviados.length;
      const { id, s, pi, ref } = await pedidoPagado();
      // Llega el webhook (dos veces, como reintento de ONVO), el cliente vuelve a la web y el spa consulta en el panel.
      await webhook(sesionExitosa(s, pi));
      await webhook(sesionExitosa(s, pi));
      await webhook(intentoEvt('payment_intent.succeeded', sim.onvo.intentos.get(pi.id)));
      await pagos.estadoPublico(ref);
      await admin({ accion: 'conciliar', id });
      await admin({ accion: 'conciliar', id });
      const p = await db.obtener(id);
      assert.match(p.codigo, /^PRUEBA-/);
      const enviados = sim.correo.enviados.slice(n0);
      assert.equal(enviados.length, 3, 'exactamente 3 correos: comprador, beneficiaria y administrador');
      const comprador = enviados.find((c) => c.clave === `tarjeta-${id}-1-comprador`);
      const beneficiaria = enviados.find((c) => c.clave === `tarjeta-${id}-1-destinatario`);
      const adminCorreo = enviados.find((c) => c.clave === `aviso-spa-${id}`);
      assert.equal(comprador.para, 'luis@example.com', 'el comprador permitido recibe SU correo');
      assert.equal(beneficiaria.para, 'ana@example.com', 'la beneficiaria permitida recibe SU correo');
      assert.equal(adminCorreo.para, 'pruebas@example.com', 'el aviso de pago va al buzón de pruebas (administrador)');
      for (const c of [comprador, beneficiaria, adminCorreo]) assert.match(c.asunto, /^\[PRUEBA - NO VÁLIDA\] /);
      for (const c of [comprador, beneficiaria]) {
        assert.match(c.html, /PRUEBA - NO VÁLIDA/, 'franja de prueba en el cuerpo');
        assert.doesNotMatch(c.html, /Destinatario original/, 'no se redirigió');
        assert.equal(c.adjuntos.length, 1, 'un PDF por correo');
        assert.ok(c.adjuntos[0].endsWith(`-${p.codigo}.pdf`), 'el PDF lleva el código en el nombre');
      }
      assert.equal(comprador.pdfs.length, 1);
      assert.equal(comprador.pdfs[0], beneficiaria.pdfs[0], 'los dos PDF son idénticos (mismo código)');
      const { generarPdf } = await import('../api/_lib/pdf.mjs');
      assert.equal(Buffer.from(await generarPdf(pedidos.datosTarjeta(p))).toString('base64'), comprador.pdfs[0], 'es el PDF de la tarjeta PRUEBA-… de este pedido');
      assert.equal(adminCorreo.adjuntos.length, 0);
      assert.match(adminCorreo.html, new RegExp(p.codigo));
      assert.equal(p.correoTarjeta.estado, 'enviado');
      assert.equal(p.correoTarjeta.intentos, 1);
      assert.ok(!sim.correo.enviados.slice(n0 + 3).length, 'ningún correo más');
    });
  });

  test('prueba Sandbox: un destinatario fuera de la lista se redirige al buzón de pruebas (con el original indicado)', async () => {
    await conPermitidos('luis@example.com', async () => {
      const n0 = sim.correo.enviados.length;
      const { id, s, pi } = await pedidoPagado();
      await webhook(sesionExitosa(s, pi));
      const enviados = sim.correo.enviados.slice(n0);
      const comprador = enviados.find((c) => c.clave === `tarjeta-${id}-1-comprador`);
      const beneficiaria = enviados.find((c) => c.clave === `tarjeta-${id}-1-destinatario`);
      assert.equal(comprador.para, 'luis@example.com');
      assert.equal(beneficiaria.para, 'pruebas@example.com', 'ana@example.com no está en la lista → buzón de pruebas');
      assert.match(beneficiaria.html, /Destinatario original: ana@example.com/);
      assert.ok(!enviados.some((c) => c.para === 'ana@example.com'));
    });
    // Sin lista: todo al buzón de pruebas, como antes.
    const n0 = sim.correo.enviados.length;
    const { id, s, pi } = await pedidoPagado();
    await webhook(sesionExitosa(s, pi));
    const enviados = sim.correo.enviados.slice(n0);
    assert.equal(enviados.length, 3);
    assert.ok(enviados.every((c) => c.para === 'pruebas@example.com'), 'sin lista nadie recibe su propio correo');
    assert.ok(correosDelPedido(id, n0).length === 3);
  });

  test('prueba Sandbox: sin buzón de pruebas no se envía nada, aunque haya lista de permitidos', async () => {
    const antes = process.env.ONVO_CORREO_PRUEBAS;
    delete process.env.ONVO_CORREO_PRUEBAS;
    try {
      await conPermitidos('luis@example.com,ana@example.com', async () => {
        const n0 = sim.correo.enviados.length;
        const { id, s, pi } = await pedidoPagado();
        await webhook(sesionExitosa(s, pi));
        assert.equal(sim.correo.enviados.length, n0);
        assert.equal((await db.obtener(id)).correoTarjeta.estado, 'omitido_prueba');
      });
    } finally { process.env.ONVO_CORREO_PRUEBAS = antes; }
  });

  test('SINPE (no es prueba): la lista de permitidos no cambia nada y no hay franja de prueba', async () => {
    await conPermitidos('otra@example.com', async () => {
      const e = entrada(); delete e.claveIdempotencia;
      const { d } = await llamar(rutaPedido, { cuerpo: e });
      const n0 = sim.correo.enviados.length;
      await pedidos.confirmarPago(d.id);
      const enviados = sim.correo.enviados.slice(n0);
      assert.deepEqual(enviados.map((c) => c.para).sort(), ['ana@example.com', 'luis@example.com']);
      for (const c of enviados) { assert.doesNotMatch(c.html, /PRUEBA/); assert.doesNotMatch(c.asunto, /PRUEBA/); assert.match(c.adjuntos[0], /-HP-/); }
    });
  });

  test('Resend: 409 por envío en curso queda pendiente; 409 por contenido distinto queda "revisar"', async () => {
    sim.correo.fallar = 'concurrente';
    const { id, s, pi } = await pedidoPagado();
    await webhook(sesionExitosa(s, pi));
    assert.equal((await db.obtener(id)).correoTarjeta.estado, 'pendiente');
    sim.correo.fallar = false;
    const p = await db.obtener(id);
    const clave = `tarjeta-${id}-1-comprador`;
    sim.correo.claves.set(clave, { cuerpo: 'otro contenido', id: 'em_x' });
    await assert.rejects(pedidos.enviarTarjeta(p));
    const q = await db.obtener(id);
    assert.equal(q.correoTarjeta.estado, 'revisar');
    assert.ok(pagos.alertas(q).some((a) => a.includes('incierto')));
  });

  test('reembolsos parcial y total, y eventos de reembolso desordenados', async () => {
    const { id, s, pi } = await pedidoPagado();
    await webhook(sesionExitosa(s, pi));
    const t = (min) => new Date(Date.UTC(2026, 0, 1, 0, min)).toISOString();
    const r1 = { object: 'refund', id: 'ref_1', amount: 2000000, currency: 'CRC', paymentIntentId: pi.id, status: 'succeeded', createdAt: t(0), updatedAt: t(2) };
    await webhook(evento('refund.succeeded', r1));
    await webhook(evento('refund.created', { ...r1, status: 'pending', updatedAt: t(1) })); // llega tarde y es más viejo
    let p = await db.obtener(id);
    assert.equal(p.reembolsos.ref_1.status, 'succeeded');
    assert.equal(pagos.estadoVisible(p), 'reembolso_parcial');
    assert.equal(p.estado, 'pagado', 'el pedido y su código se conservan (el canje se bloquea aparte)');
    await webhook(evento('refund.succeeded', { ...r1, id: 'ref_2', amount: TOTAL * 100 - 2000000 }));
    p = await db.obtener(id);
    assert.equal(pagos.estadoVisible(p), 'reembolsado');
    await webhook(evento('refund.failed', { ...r1, id: 'ref_3', status: 'failed', failureReason: 'declined' }));
    assert.ok(pagos.alertas(await db.obtener(id)).some((a) => a.includes('Reembolso fallido')));
  });

  // Caso real de Sandbox (22/12/2026): pago de ₡39.500 y reembolso de ₡19.750 con refund.created + refund.succeeded.
  // Montos reales; sobre y campos según la documentación de ONVO; ids inventados.
  test('Sandbox: reembolso parcial de ₡19.750 con los avisos pendientes de entrega; se consulta y luego llegan', async () => {
    const { d } = await iniciar(entrada({ servicios: [{ id: 'relajante-80', cantidad: 1 }] }));
    const { id, pago } = await pedidoDeRef(d.ref);
    const s = pago.intentos.at(-1).sesionId, pi = sim.onvo.pagar(s);
    await webhook(sesionExitosa(s, pi));
    const PAGO = pi.amount, PARTE = 1975000;
    assert.equal(PAGO, 3950000);
    const { codigo } = await db.obtener(id);
    const panel = (cuerpo) => llamar(rutaAdmin, { cuerpo, cabeceras: { 'x-clave': 'clave-de-prueba-123' } });
    const nivel = async () => (await panel({ accion: 'consultar', codigo })).d.pedido.validez.nivel;
    assert.equal(await nivel(), 'activa');
    const n = sim.correo.enviados.length;
    Object.assign(sim.onvo.intentos.get(pi.id), { status: 'partially_refunded', receivedAmount: PAGO - PARTE, updatedAt: new Date(Date.now() + 5000).toISOString() });
    const r = await panel({ accion: 'conciliar', id });
    assert.equal(r.d.pedido.estadoPago, 'reembolso_parcial');
    assert.equal(r.d.pedido.indicadorTarjeta.texto, 'Suspendida');
    assert.equal(r.d.pedido.reembolso.reembolsado, PARTE);
    const reemb = (type, status, updatedAt) => evento(type, { object: 'refund', id: 'clref_sandbox', amount: PARTE, currency: 'CRC', status, type: 'partial', reason: 'requested_by_customer',
      paymentIntentId: pi.id, chargeId: 'clch_sandbox', createdAt: '2026-12-22T19:00:00.000Z', updatedAt });
    const creado = reemb('refund.created', 'pending', '2026-12-22T19:00:00.000Z'), hecho = reemb('refund.succeeded', 'succeeded', '2026-12-22T19:00:05.000Z');
    for (const e of [hecho, creado, hecho, creado]) assert.equal((await webhook(e)).status, 200);
    const p = (await panel({ accion: 'conciliar', id })).d.pedido;
    assert.equal(p.reembolso.reembolsado, PARTE, 'aviso + consulta no se suman');
    assert.equal(Object.keys(p.reembolsos).length, 1);
    assert.equal(p.codigo, codigo);
    assert.equal(sim.correo.enviados.length, n);
    const canje = await panel({ accion: 'canjear', codigo });
    assert.equal(canje.status, 400); assert.match(canje.d.error, /SUSPENDIDO: hubo un reembolso parcial/);
  });

  test('disputas: abierta → alerta; cerrada ganada → vuelve a pagado', async () => {
    const { id, s, pi } = await pedidoPagado();
    await webhook(sesionExitosa(s, pi));
    const d = { object: 'dispute', id: 'dp_1', amount: TOTAL * 100, currency: 'CRC', status: 'needs_response', reason: 'fraudulent', paymentIntentId: pi.id, responseDueAt: '2027-01-10T00:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' };
    await webhook(evento('dispute.created', d));
    let p = await db.obtener(id);
    assert.equal(pagos.estadoVisible(p), 'en_disputa');
    assert.ok(pagos.alertas(p).some((a) => a.includes('Disputa abierta')));
    await webhook(evento('dispute.closed', { ...d, status: 'won', updatedAt: '2026-12-05T00:00:00.000Z' }, { data: { object: { ...d, status: 'won', updatedAt: '2026-12-05T00:00:00.000Z' }, previousAttributes: { status: 'under_review' } } }));
    p = await db.obtener(id);
    assert.equal(pagos.estadoVisible(p), 'pagado');
    assert.equal(p.estado, 'pagado');
  });

  test('evento con error temporal → 503, queda guardado y se reprocesa', async () => {
    const { id, s, pi } = await pedidoPagado();
    const evt = sesionExitosa(s, pi);
    const origFetch = globalThis.fetch;
    globalThis.fetch = async (u, i) => (String(u).includes('/v1/checkout/sessions/') && i.method === 'GET' ? Promise.reject(new TypeError('fetch failed')) : origFetch(u, i));
    let r;
    try { r = await webhook(evt); } finally { globalThis.fetch = origFetch; }
    assert.equal(r.status, 503);
    assert.equal((await db.obtener(id)).estado, 'pendiente');
    const r2 = await webhook(evt); // ONVO reintenta el mismo evento
    assert.equal(r2.status, 200);
    assert.equal((await db.obtener(id)).estado, 'pagado');
    const eventos = await pagos.listarEventos(200);
    assert.equal(eventos.find((e) => e.id === evt.id).estado, 'procesado');
  });

  test('separación test/live: código PRUEBA no se puede canjear; con ONVO en live no se concilia un pedido de prueba', async () => {
    const { id, s, pi } = await pedidoPagado();
    await webhook(sesionExitosa(s, pi));
    const p = await db.obtener(id);
    await assert.rejects(pedidos.canjear(p.codigo), /PRUEBA/);
    const antes = { ...process.env };
    Object.assign(process.env, { ONVO_MODE: 'live', ONVO_SECRET_KEY: 'onvo_live_secret_key_x' });
    try {
      await assert.rejects(pagos.conciliarPedido(id), /modo test/);
      const cat = await rutaCatalogo(new Request('http://localhost/api/certificados/catalogo'));
      assert.equal((await cat.json()).tarjeta.prueba, false);
    } finally { Object.assign(process.env, { ONVO_MODE: antes.ONVO_MODE, ONVO_SECRET_KEY: antes.ONVO_SECRET_KEY }); }
    const cat = await rutaCatalogo(new Request('http://localhost/api/certificados/catalogo'));
    assert.deepEqual((await cat.json()).tarjeta, { disponible: true, prueba: true });
  });

  test('sin configuración de ONVO el pago con tarjeta queda apagado', async () => {
    process.env.ONVO_PAYMENTS_ENABLED = 'false';
    try {
      const r = await iniciar();
      assert.equal(r.status, 400);
      assert.match(r.d.error, /no está disponible/);
      const cat = await rutaCatalogo(new Request('http://localhost/api/certificados/catalogo'));
      assert.equal((await cat.json()).tarjeta.disponible, false);
    } finally { process.env.ONVO_PAYMENTS_ENABLED = 'true'; }
  });

  test('límite de solicitudes en el endpoint público', async () => {
    const mismaIp = { 'x-forwarded-for': '203.0.113.' + Math.floor(Math.random() * 200) };
    let ultimo;
    for (let i = 0; i < 13; i++) ultimo = await llamar(rutaTarjeta, { cuerpo: { idioma: 'es' }, cabeceras: mismaIp });
    assert.equal(ultimo.status, 429);
  });

  test('el estado público no expone datos sin referencia válida', async () => {
    assert.equal((await llamar(rutaEstado, { metodo: 'GET', url: 'http://localhost/api/pagos/estado?ref=Pxxxxx' })).status, 404);
    assert.equal((await llamar(rutaEstado, { metodo: 'GET', url: 'http://localhost/api/pagos/estado?ref=' + 'a'.repeat(24) })).status, 404);
  });

  test('el estado público NUNCA expone el código del certificado, en ningún estado', async () => {
    const CAMPOS = ['correo', 'destinatario', 'estado', 'idioma', 'pedido', 'prueba', 'puedeReintentar', 'total'];
    const revisar = async (ref, id, esperado) => {
      const r = await llamar(rutaEstado, { metodo: 'GET', url: 'http://localhost:3000/api/pagos/estado?ref=' + ref });
      assert.equal(r.status, 200);
      assert.equal(r.d.estado, esperado);
      assert.deepEqual(Object.keys(r.d).sort(), CAMPOS, 'solo los datos mínimos');
      const { codigo } = await db.obtener(id);
      const texto = JSON.stringify(r.d);
      assert.doesNotMatch(texto, /(HP|PRUEBA)-[A-Z0-9]{5}/);
      if (codigo) assert.ok(!texto.includes(codigo) && !texto.includes(codigo.split('-')[1]));
      return codigo;
    };
    const nuevo = await iniciar();
    await revisar(nuevo.d.ref, (await pedidoDeRef(nuevo.d.ref)).id, 'pendiente_pago');
    const malo = await pedidoPagado({ amount: 100 }); // monto incorrecto → en revisión
    await webhook(sesionExitosa(malo.s, malo.pi));
    await revisar(malo.ref, malo.id, 'revision');
    const { ref, id, s, pi } = await pedidoPagado();
    await webhook(sesionExitosa(s, pi));
    assert.ok(await revisar(ref, id, 'pagado'), 'la tarjeta sí tiene código');
    await db.modificar(id, (x) => ({ ...x, estado: 'canjeado', canjeadoEn: new Date().toISOString() }));
    await revisar(ref, id, 'pagado');
    await webhook(evento('refund.succeeded', { id: 'ref_codigo', paymentIntentId: pi.id, amount: pi.amount, currency: 'CRC', status: 'succeeded' }));
    await revisar(ref, id, 'reembolsado');
  });

  test('panel: «Verificar pago con ONVO» requiere clave y emite si está pagado', async () => {
    const { id } = await pedidoPagado();
    assert.equal((await llamar(rutaAdmin, { cuerpo: { accion: 'conciliar', id }, cabeceras: { 'x-clave': 'mala' } })).status, 401);
    const r = await llamar(rutaAdmin, { cuerpo: { accion: 'conciliar', id }, cabeceras: { 'x-clave': 'clave-de-prueba-123' } });
    assert.equal(r.status, 200);
    assert.equal(r.d.resultado, 'emitida');
    const r2 = await llamar(rutaAdmin, { cuerpo: { accion: 'conciliar', id }, cabeceras: { 'x-clave': 'clave-de-prueba-123' } });
    assert.equal(r2.d.resultado, 'ya_pagado');
  });

  // ---------- panel: «Verificar pago con ONVO» y demás botones ----------
  const admin = (cuerpo) => llamar(rutaAdmin, { cuerpo, cabeceras: { 'x-clave': 'clave-de-prueba-123' } });
  const correosDe = (id) => sim.correo.enviados.filter((c) => c.asunto.includes(id) || (c.clave || '').includes(id)).length;

  test('panel: verificar un pago YA confirmado (por webhook) no crea código, cobro ni correos nuevos', async () => {
    const { id, s, pi } = await pedidoPagado();
    await webhook(sesionExitosa(s, pi)); // así ocurrió en la prueba real: el webhook emitió la tarjeta
    const antes = await db.obtener(id);
    assert.equal(antes.estado, 'pagado');
    const correos = sim.correo.enviados.length, creaciones = sim.onvo.creaciones.length;
    for (let i = 0; i < 3; i++) {
      const r = await admin({ accion: 'conciliar', id });
      assert.equal(r.status, 200);
      assert.equal(r.d.resultado, 'ya_pagado');
      assert.equal(r.d.pedido.codigo, antes.codigo, 'mismo código');
      assert.equal(r.d.pedido.estadoPago, 'pagado', 'la respuesta trae el estado listo para pintar');
      assert.deepEqual(r.d.pedido.alertas, []);
      assert.equal(r.d.pedido.metodo, 'tarjeta');
      assert.ok(r.d.pedido.pago.verificadoEn, 'queda la hora de la verificación');
    }
    assert.equal(sim.correo.enviados.length, correos, 'ningún correo nuevo');
    assert.equal(sim.onvo.creaciones.length, creaciones, 'ningún enlace/cobro nuevo en ONVO');
    const despues = await db.obtener(id);
    assert.equal(despues.codigo, antes.codigo);
    assert.equal(despues.correoTarjeta.envio, antes.correoTarjeta.envio);
    assert.equal(despues.correoTarjeta.intentos, antes.correoTarjeta.intentos);
  });

  test('panel: verificar un pago aprobado pero sin tarjeta la emite UNA vez, aunque se pulse varias veces a la vez', async () => {
    const { id } = await pedidoPagado();
    const correos = sim.correo.enviados.length, creaciones = sim.onvo.creaciones.length;
    const rs = await Promise.all(Array.from({ length: 5 }, () => admin({ accion: 'conciliar', id })));
    const ok = rs.filter((r) => r.status === 200);
    assert.ok(ok.length >= 1);
    for (const r of rs) assert.ok(r.status === 200 || (r.status === 409 && r.d.ocupado), 'las simultáneas reciben «acción en curso»: ' + r.status);
    assert.equal(ok.filter((r) => r.d.resultado === 'emitida').length, 1, 'una sola emisión');
    const p = await db.obtener(id);
    assert.equal(p.estado, 'pagado');
    assert.match(p.codigo, /^PRUEBA-/);
    for (const r of ok) assert.equal(r.d.pedido.codigo, p.codigo);
    // comprador + destinataria + aviso al spa, una sola vez
    assert.equal(sim.correo.enviados.length - correos, 3);
    assert.equal(sim.onvo.creaciones.length, creaciones);
    // y una verificación posterior ya no hace nada
    const r = await admin({ accion: 'conciliar', id });
    assert.equal(r.d.resultado, 'ya_pagado');
    assert.equal(sim.correo.enviados.length - correos, 3);
  });

  test('panel: verificar un pedido sin pago responde «sin_pago» con el estado, sin tocar nada', async () => {
    const { d } = await iniciar();
    const p0 = await pedidoDeRef(d.ref);
    const correos = sim.correo.enviados.length, creaciones = sim.onvo.creaciones.length;
    const r = await admin({ accion: 'conciliar', id: p0.id });
    assert.equal(r.status, 200);
    assert.equal(r.d.resultado, 'sin_pago');
    assert.equal(r.d.pedido.estadoPago, 'pendiente_pago');
    assert.equal(r.d.pedido.codigo, undefined);
    assert.equal(sim.correo.enviados.length, correos);
    assert.equal(sim.onvo.creaciones.length, creaciones, 'verificar nunca crea un cobro');
  });

  test('panel: verificar un pago en proceso o rechazado devuelve ese estado', async () => {
    const a = await pedidoPagado({ status: 'processing' });
    let r = await admin({ accion: 'conciliar', id: a.id });
    assert.equal(r.d.resultado, 'sin_pago');
    assert.equal(r.d.pedido.estadoPago, 'procesando');
    const b = await pedidoPagado({ status: 'failed', error: { message: 'Fondos insuficientes' } });
    r = await admin({ accion: 'conciliar', id: b.id });
    assert.equal(r.d.pedido.estadoPago, 'fallido');
    assert.equal(r.d.pedido.pago.ultimoError, 'Fondos insuficientes');
  });

  test('panel: si ONVO no responde, error claro (502) y el pedido no cambia', async () => {
    const { id } = await pedidoPagado();
    const original = globalThis.fetch;
    globalThis.fetch = (u, i) => (String(u).startsWith('https://api.onvopay.com') ? Promise.reject(new TypeError('fetch failed')) : original(u, i));
    try {
      const r = await admin({ accion: 'conciliar', id });
      assert.equal(r.status, 502);
      assert.match(r.d.error, /ONVO/);
    } finally { globalThis.fetch = original; }
    const p = await db.obtener(id);
    assert.equal(p.estado, 'pendiente');
    assert.equal(p.codigo, undefined);
    // y el bloqueo se liberó: se puede volver a verificar
    assert.equal((await admin({ accion: 'conciliar', id })).d.resultado, 'emitida');
  });

  test('panel: errores de verificación (pedido inexistente, SINPE, sin clave)', async () => {
    assert.equal((await admin({ accion: 'conciliar', id: 'TNOEXI' })).status, 400);
    const e = entrada(); delete e.claveIdempotencia;
    const sinpe = await llamar(rutaPedido, { cuerpo: e });
    const r = await admin({ accion: 'conciliar', id: sinpe.d.id });
    assert.equal(r.status, 400);
    assert.match(r.d.error, /tarjeta/);
    assert.equal((await llamar(rutaAdmin, { cuerpo: { accion: 'conciliar', id: sinpe.d.id } })).status, 401);
  });

  test('panel: «Reenviar correo» pulsado dos veces a la vez envía una sola vez', async () => {
    const { id, s, pi } = await pedidoPagado();
    await webhook(sesionExitosa(s, pi));
    const n = sim.correo.enviados.length;
    const rs = await Promise.all([admin({ accion: 'reenviar', id }), admin({ accion: 'reenviar', id })]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [200, 409]);
    assert.equal(sim.correo.enviados.length - n, 2, 'comprador + destinataria, una vez');
    const ok = rs.find((r) => r.status === 200);
    assert.equal(ok.d.error, null);
    assert.equal(ok.d.pedido.correoTarjeta.estado, 'enviado');
    assert.equal(ok.d.pedido.codigo, (await db.obtener(id)).codigo, 'mismo código');
    // terminado el primero, se puede reenviar otra vez
    assert.equal((await admin({ accion: 'reenviar', id })).status, 200);
  });

  test('panel: «Reenviar correo» que falla responde con el error (no dice «reenviado»)', async () => {
    const { id, s, pi } = await pedidoPagado();
    await webhook(sesionExitosa(s, pi));
    sim.correo.fallar = true;
    try {
      const r = await admin({ accion: 'reenviar', id });
      assert.equal(r.status, 200);
      assert.match(r.d.error, /correo/);
      assert.equal(r.d.pedido.correoTarjeta.estado, 'fallido');
    } finally { sim.correo.fallar = false; }
  });

  test('panel: indicadores de pago y tarjeta (webhook y manual); volver a consultar no cambia la confirmación', async () => {
    const porWebhook = await pedidoPagado();
    await webhook(sesionExitosa(porWebhook.s, porWebhook.pi));
    const manual = await pedidoPagado();
    const r1 = await admin({ accion: 'conciliar', id: manual.id });
    for (const { id } of [porWebhook, manual]) {
      const p0 = await db.obtener(id);
      assert.ok(p0.pago.confirmadoEn, 'queda la fecha de confirmación del pago');
      const correos = sim.correo.enviados.length, creaciones = sim.onvo.creaciones.length;
      await new Promise((r) => setTimeout(r, 5));
      const r = await admin({ accion: 'conciliar', id });
      const ip = r.d.pedido.indicadorPago;
      assert.equal(ip.tono, 'verde');
      assert.equal(ip.titulo, 'Pago confirmado por ONVO');
      assert.equal(ip.confirmado, true);
      assert.equal(ip.confirmadoEn, p0.pago.confirmadoEn, 'volver a consultar no cambia la fecha de confirmación');
      assert.ok(ip.ultimaConsulta > p0.pago.confirmadoEn, 'sí actualiza la última consulta');
      assert.deepEqual(r.d.pedido.indicadorTarjeta, { tono: 'verde', texto: 'Activa' });
      assert.equal(r.d.pedido.codigo, p0.codigo);
      assert.equal(sim.correo.enviados.length, correos);
      assert.equal(sim.onvo.creaciones.length, creaciones);
    }
    assert.equal(r1.d.pedido.indicadorPago.tono, 'verde');
    const { d } = await iniciar();
    const pend = await pedidoDeRef(d.ref);
    const g = await rutaAdminGet(new Request('http://localhost/api/certificados/admin', { headers: { 'x-clave': 'clave-de-prueba-123', 'x-forwarded-for': ip() } }));
    const lista = (await g.json()).pedidos;
    assert.ok(lista.every((p) => p.indicadorPago && p.indicadorTarjeta), 'todos los pedidos (también los antiguos y SINPE) traen indicadores');
    const vp = lista.find((p) => p.id === pend.id);
    assert.deepEqual([vp.indicadorPago.tono, vp.indicadorPago.titulo, vp.indicadorPago.confirmado], ['naranja', 'Pendiente de pago', false]);
    assert.equal(vp.indicadorTarjeta.texto, 'Sin emitir');
  });

  test('panel: confirmar SINPE devuelve el estado REAL del correo (enviado)', async () => {
    const e = entrada(); delete e.claveIdempotencia;
    const { d } = await llamar(rutaPedido, { cuerpo: e });
    const r = await admin({ accion: 'confirmar', id: d.id });
    assert.equal(r.status, 200);
    assert.equal(r.d.pedido.correoTarjeta.estado, 'enviado');
    assert.deepEqual([r.d.pedido.indicadorPago.tono, r.d.pedido.indicadorPago.titulo], ['verde', 'Pago SINPE confirmado']);
  });

  test('panel: confirmar SINPE y cancelar devuelven el pedido listo para pintar; doble confirmación no duplica', async () => {
    const e = entrada(); delete e.claveIdempotencia;
    const { d } = await llamar(rutaPedido, { cuerpo: e });
    const rs = await Promise.all([admin({ accion: 'confirmar', id: d.id }), admin({ accion: 'confirmar', id: d.id })]);
    const ok = rs.filter((r) => r.status === 200);
    assert.equal(ok.length, 1);
    assert.match(ok[0].d.pedido.codigo, /^HP-/);
    assert.equal(ok[0].d.pedido.estadoPago, 'pagado');
    assert.ok([400, 409].includes(rs.find((r) => r.status !== 200).status));
    const e2 = entrada(); delete e2.claveIdempotencia;
    const otro = await llamar(rutaPedido, { cuerpo: e2 });
    const c = await admin({ accion: 'cancelar', id: otro.d.id });
    assert.equal(c.status, 200);
    assert.equal(c.d.pedido.estadoPago, 'cancelado');
  });

  // ---------- regresión SINPE ----------
  test('SINPE sigue igual: instrucciones, confirmación manual, código HP-, canje', async () => {
    const e = entrada();
    delete e.claveIdempotencia;
    const r = await llamar(rutaPedido, { cuerpo: e });
    assert.equal(r.status, 200);
    assert.match(r.d.id, /^P[A-Z0-9]{5}$/);
    assert.equal(r.d.sinpe.numero, '6463-1733');
    const inst = sim.correo.enviados.filter((c) => c.asunto.includes(r.d.id));
    assert.ok(inst.some((c) => c.para === 'luis@example.com' && c.asunto.includes('cómo pagar')));
    assert.ok(inst.some((c) => c.para === 'handsandparadise94@gmail.com'));
    const p = await pedidos.confirmarPago(r.d.id);
    assert.match(p.codigo, /^HP-[A-Z0-9]{5}$/);
    assert.equal((await db.obtener(r.d.id)).correoTarjeta.estado, 'enviado');
    assert.ok(sim.correo.enviados.some((c) => c.para === 'ana@example.com' && c.adjuntos[0].includes(p.codigo)));
    await assert.rejects(pedidos.confirmarPago(r.d.id), /ya está pagado/);
    const c = await pedidos.canjear(p.codigo);
    assert.equal(c.estado, 'canjeado');
    await assert.rejects(pedidos.canjear(p.codigo), /ya se usó/);
  });

  // Correos de entrega (ONVO y SINPE, ES y EN): un solo botón, con el texto y el mensaje de reserva.
  for (const idioma of ['es', 'en']) {
    const T = {
      es: { titulo: 'Reserva tu experiencia', textos: ['Para hacer efectiva tu tarjeta de regalo, debes reservar tu cita con antelación. Todas las citas están sujetas a disponibilidad.', 'Haz clic en el siguiente botón para consultar la disponibilidad del spa y reservar tu cita por WhatsApp.'],
        boton: 'Consultar disponibilidad y reservar por WhatsApp', mensaje: '¡Hola! Tengo una tarjeta de regalo de Hands and Paradise Spa y me gustaría consultar la disponibilidad para reservar mi cita.', conCodigo: ' Mi código de tarjeta es: ' },
      en: { titulo: 'Book your experience', textos: ['To redeem your gift card, you must book your appointment in advance. All appointments are subject to availability.', 'Click the button below to check the spa’s availability and book your appointment on WhatsApp.'],
        boton: 'Check availability and book on WhatsApp', mensaje: 'Hi! I have a Hands and Paradise Spa gift card and I’d like to check availability to book my appointment.', conCodigo: ' My gift card code is: ' },
    }[idioma];
    const datos = () => ({ ...entrada(), idioma, diseno: idioma === 'en' ? 'ocasion-especial-en' : 'ocasion-especial' });
    const revisarEntrega = (correos, codigo) => {
      assert.equal(correos.length, 2, 'comprador y destinatario');
      for (const c of correos) {
        const enlaces = [...c.html.matchAll(/<a href="(https:\/\/wa\.me\/[^"]+)"[^>]*>([^<]+)<\/a>/g)];
        assert.equal(enlaces.length, 1, 'un solo botón de WhatsApp');
        const url = new URL(enlaces[0][1]);
        assert.equal(url.pathname, '/50660051314');
        assert.equal(url.searchParams.get('text'), T.mensaje + T.conCodigo + codigo + '.');
        assert.equal(enlaces[0][2], T.boton);
        for (const t of [T.titulo, ...T.textos, codigo]) assert.equal(c.html.includes(t), true, t);
      }
    };
    const entregas = (id) => sim.correo.enviados.filter((c) => (c.clave || '').startsWith(`tarjeta-${id}-`));

    test(`correos de entrega (${idioma}): pago con ONVO`, async () => {
      const { d } = await iniciar(datos());
      const { id, pago } = await pedidoDeRef(d.ref);
      assert.equal(entregas(id).length, 0, 'nada antes del pago');
      const s = pago.intentos.at(-1).sesionId;
      await webhook(sesionExitosa(s, sim.onvo.pagar(s)));
      revisarEntrega(entregas(id), (await db.obtener(id)).codigo);
    });

    test(`correos de entrega (${idioma}): SINPE, solo tras la confirmación manual; las instrucciones no cambian`, async () => {
      const e = datos();
      delete e.claveIdempotencia;
      const { id } = await pedidos.crearPedido(e);
      assert.equal(entregas(id).length, 0, 'nada antes de confirmar');
      const inst = sim.correo.enviados.filter((c) => c.para === 'luis@example.com' && c.asunto.includes(id));
      assert.equal(inst.length, 1);
      assert.ok(!inst[0].html.includes(T.titulo) && !inst[0].html.includes(T.boton));
      const p = await pedidos.confirmarPago(id);
      revisarEntrega(entregas(id), p.codigo);
      assert.deepEqual(entregas(id).map((c) => c.para).sort(), ['ana@example.com', 'luis@example.com']);
    });
  }

  test('SINPE: confirmaciones simultáneas generan un solo código', async () => {
    const e = entrada();
    delete e.claveIdempotencia;
    const p = await pedidos.crearPedido(e);
    const r = await Promise.allSettled([pedidos.confirmarPago(p.id), pedidos.confirmarPago(p.id), pedidos.confirmarPago(p.id)]);
    assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
    const final = await db.obtener(p.id);
    // Los códigos reservados por las confirmaciones perdedoras se liberan y no sirven para canjear.
    for (const x of r.filter((x) => x.status === 'fulfilled')) assert.equal(x.value.codigo, final.codigo);
  });

  test('un pedido con tarjeta no se puede «confirmar» a mano como si fuera SINPE', async () => {
    const { d } = await iniciar();
    const p = await pedidoDeRef(d.ref);
    await assert.rejects(pedidos.confirmarPago(p.id), /tarjeta/);
  });
}
