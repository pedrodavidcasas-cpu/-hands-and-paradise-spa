// Reembolsos, disputas y canje de certificados, en modo live (simulado): los códigos de prueba nunca se canjean.
// Se ejecuta con el almacén local y con Upstash simulado.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { crearSimuladores } from './simuladores.mjs';

export function suiteCanje({ almacen }) {
  const dir = mkdtempSync(join(tmpdir(), 'hp-canje-'));
  for (const k of Object.keys(process.env)) if (/^(VERCEL|ONVO_|PREVIEW_KV|CERTIFICADOS_SPA|KV_|UPSTASH_|SITIO_URL)/.test(k)) delete process.env[k];
  Object.assign(process.env, {
    CERT_DATOS_DIR: dir, RESEND_API_KEY: 're_simulado', CERT_CLAVE_ADMIN: 'clave-de-prueba-123', ONVO_PAYMENTS_ENABLED: 'true', ONVO_MODE: 'live',
    ONVO_SECRET_KEY: 'onvo_live_secret_key_simulada', ONVO_WEBHOOK_SECRET: 'whsec_simulado',
    ...(almacen === 'upstash' ? { PREVIEW_KV_REST_API_URL: 'https://redis.simulado', PREVIEW_KV_REST_API_TOKEN: 't' } : {}),
  });
  let sim, db, pedidos, pagos, onvo, rutas, n = 0;
  before(async () => {
    sim = crearSimuladores({ modo: 'live' });
    db = await import('../api/_lib/almacen.mjs');
    assert.equal(db.MODO_ALMACEN, almacen);
    pedidos = await import('../api/_lib/pedidos.mjs');
    pagos = await import('../api/_lib/pagos-tarjetas.mjs');
    onvo = await import('../api/_lib/pagos/onvo.mjs');
    rutas = {
      pagar: (await import('../api/pagos/tarjeta-regalo.mjs')).POST, webhook: (await import('../api/webhooks/onvo.mjs')).POST,
      panel: (await import('../api/certificados/admin.mjs')).POST, reintentar: (await import('../api/pagos/reintentar.mjs')).POST,
    };
  });
  after(() => { sim.restaurar(); rmSync(dir, { recursive: true, force: true }); });

  // ---------- ayudantes ----------
  const TOTAL = 3950000; // ₡39.500 en céntimos
  const enviar = async (ruta, cuerpo, cab = {}) => {
    const r = await rutas[ruta](new Request('http://localhost:3000/api/x', { method: 'POST', headers: { 'content-type': 'application/json', 'x-clave': 'clave-de-prueba-123', 'x-forwarded-for': `10.9.${n >> 8}.${n++ & 255}`, ...cab }, body: typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo) }));
    return { status: r.status, d: await r.json() };
  };
  const min = (m) => new Date(Date.UTC(2026, 11, 1, 0, m)).toISOString();
  const evento = (type, object, m = 0) => ({ id: 'evt_' + randomUUID(), object: 'event', mode: 'live', accountId: 'acc', createdAt: min(m), type, data: { object } });
  const avisar = async (evt) => {
    const c = JSON.stringify(evt);
    const r = await enviar('webhook', c, { 'x-onvo-signature': onvo.firmar(c, 'whsec_simulado') });
    assert.equal(r.status, 200);
    return r.d;
  };
  async function comprar({ avisado = true } = {}) {
    const { d } = await enviar('pagar', { idioma: 'es', condiciones: '2026-12', diseno: 'ocasion-especial', servicios: [{ id: 'relajante-80', cantidad: 1 }], para: 'Ana', de: 'Luis', mensaje: '',
      comprador: { nombre: 'Luis', correo: 'luis@example.com', telefono: '88888888' }, destinatario: {}, claveIdempotencia: randomUUID() });
    const id = await db.claveLeer('cert:ref:' + d.ref);
    const s = (await db.obtener(id)).pago.intentos.at(-1).sesionId;
    const pi = sim.onvo.pagar(s);
    const pagado = () => avisar(evento('checkout_session.succeeded', { id: s, object: 'checkout_session' }));
    if (avisado) await pagado();
    return { id, pi, s, ref: d.ref, pagado, codigo: (await db.obtener(id)).codigo };
  }
  const reembolso = (c, status, { id = 're_' + c.id, amount = TOTAL, m = 1, pi = c.pi } = {}) =>
    evento(status === 'pending' ? 'refund.created' : 'refund.' + status, { object: 'refund', id, amount, currency: 'CRC', status, paymentIntentId: pi.id, createdAt: min(0), updatedAt: min(m) }, m);
  const disputa = (c, status, { id = 'dp_' + c.id, m = 1, tipo } = {}) =>
    evento(tipo || (['won', 'lost'].includes(status) ? 'dispute.closed' : 'dispute.updated'), { object: 'dispute', id, amount: TOTAL, currency: 'CRC', status, paymentIntentId: c.pi.id, createdAt: min(0), updatedAt: min(m) }, m);
  const canjear = (c) => enviar('panel', { accion: 'canjear', codigo: c.codigo });
  async function rechazado(c, patron) {
    const r = await canjear(c);
    assert.equal(r.status, 400); assert.match(r.d.error, patron);
    await assert.rejects(pedidos.canjear(c.codigo), patron, 'la regla está en el servidor, no solo en la ruta del panel');
    assert.equal((await db.obtener(c.id)).estado, 'pagado', 'no se marca como usado');
  }
  const canjeado = async (c) => { const r = await canjear(c); assert.equal(r.status, 200, r.d.error); assert.equal(r.d.pedido.estado, 'canjeado'); };
  const consultar = async (c) => (await enviar('panel', { accion: 'consultar', codigo: c.codigo })).d.pedido;
  const autorizar = (c, huella) => enviar('panel', { accion: 'autorizar_canje', id: c.id, huella });

  // ---------- reembolsos ----------
  test('sin reembolsos ni disputas el certificado se canjea una sola vez', async () => {
    const c = await comprar();
    assert.match(c.codigo, /^HP-/);
    await canjeado(c);
    assert.match((await canjear(c)).d.error, /ya se usó/);
  });

  test('reembolso total confirmado: bloqueado, no se reenvía ni se puede autorizar', async () => {
    const c = await comprar();
    await avisar(reembolso(c, 'succeeded'));
    await rechazado(c, /BLOQUEADO: el pago fue reembolsado/);
    const p = await consultar(c);
    assert.equal(p.indicadorTarjeta.texto, 'Bloqueada');
    assert.equal((await autorizar(c, p.validez.huella)).status, 400);
    const antes = sim.correo.enviados.length;
    assert.equal((await enviar('panel', { accion: 'reenviar', id: c.id })).status, 400);
    assert.equal(sim.correo.enviados.length, antes);
  });

  test('reembolso en trámite: suspendido; si falla, vuelve a estar activo', async () => {
    const c = await comprar();
    await avisar(reembolso(c, 'pending', { m: 1 }));
    await rechazado(c, /SUSPENDIDO: hay un reembolso en trámite/);
    await avisar(reembolso(c, 'failed', { m: 2 }));
    await canjeado(c);
  });

  test('reembolso parcial: suspendido hasta la revisión; un reembolso nuevo la anula', async () => {
    const c = await comprar();
    await avisar(reembolso(c, 'succeeded', { id: 're_a' + c.id, amount: 1000000 }));
    await rechazado(c, /SUSPENDIDO: hubo un reembolso parcial/);
    const vieja = (await consultar(c)).validez.huella;
    assert.ok((await consultar(c)).alertas.some((a) => /Revísalo/.test(a)));
    assert.equal((await autorizar(c, 'otra')).status, 400);
    assert.equal((await autorizar(c, vieja)).status, 200);
    assert.equal((await consultar(c)).validez.nivel, 'activa');
    await avisar(reembolso(c, 'succeeded', { id: 're_b' + c.id, amount: 500000 }));
    await rechazado(c, /SUSPENDIDO/);
    assert.equal((await autorizar(c, vieja)).status, 400, 'la pantalla desactualizada no sirve');
    assert.equal((await autorizar(c, (await consultar(c)).validez.huella)).status, 200);
    await canjeado(c);
    assert.equal((await db.obtener(c.id)).revisiones.length, 2, 'queda el historial de revisiones');
  });

  test('la revisión del spa exige la clave del panel', async () => {
    const c = await comprar();
    await avisar(reembolso(c, 'succeeded', { amount: 1000000 }));
    const { huella } = (await consultar(c)).validez;
    assert.equal((await enviar('panel', { accion: 'autorizar_canje', id: c.id, huella }, { 'x-clave': 'mala' })).status, 401);
    await rechazado(c, /SUSPENDIDO/);
  });

  test('reembolsos parciales acumulados que suman el total: bloqueado aunque estuviera autorizado', async () => {
    const c = await comprar();
    await avisar(reembolso(c, 'succeeded', { id: 're_a' + c.id, amount: 1000000 }));
    await autorizar(c, (await consultar(c)).validez.huella);
    await avisar(reembolso(c, 'succeeded', { id: 're_b' + c.id, amount: TOTAL - 1000000 }));
    await rechazado(c, /BLOQUEADO/);
  });

  test('el mismo reembolso repetido no se suma dos veces, ni por el mismo evento ni por otro', async () => {
    const c = await comprar();
    const mitad = reembolso(c, 'succeeded', { amount: TOTAL / 2 });
    await Promise.all([avisar(mitad), avisar(mitad), avisar({ ...mitad, id: 'evt_' + randomUUID() })]);
    const p = await consultar(c);
    assert.equal(p.estadoPago, 'reembolso_parcial');
    assert.equal(p.validez.nivel, 'suspendida');
  });

  test('avisos desordenados: un «en trámite» atrasado no deshace el reembolso, tampoco con la misma fecha', async () => {
    for (const m of [0, 5]) {
      const c = await comprar();
      await avisar(reembolso(c, 'succeeded', { m: 5 }));
      await avisar(reembolso(c, 'pending', { m }));
      await rechazado(c, /BLOQUEADO/);
    }
  });

  test('el reembolso o la disputa llegan ANTES que el aviso del pago: se aplican al emitir y no se envía el certificado', async () => {
    for (const [aviso, patron] of [[(c) => reembolso(c, 'succeeded'), /BLOQUEADO/], [(c) => disputa(c, 'needs_response'), /SUSPENDIDO/]]) {
      const c = await comprar({ avisado: false });
      await avisar(aviso(c));
      const antes = sim.correo.enviados.length;
      await c.pagado();
      c.codigo = (await db.obtener(c.id)).codigo;
      await rechazado(c, patron);
      assert.equal(sim.correo.enviados.length, antes, 'no se envía un certificado que no se puede usar');
    }
  });

  test('aviso de reembolso perdido: al canjear se pregunta a ONVO y se bloquea o suspende', async () => {
    for (const [status, patron] of [['refunded', /BLOQUEADO/], ['partially_refunded', /SUSPENDIDO/]]) {
      const c = await comprar();
      c.pi.status = status;
      const r = await canjear(c);
      assert.equal(r.status, 400); assert.match(r.d.error, patron);
      const v = await enviar('panel', { accion: 'conciliar', id: c.id });
      assert.equal(v.d.resultado, 'ya_pagado');
      assert.equal((v.d.pedido.incidencias || []).length, 0);
    }
  });

  // responder: qué hace ONVO mientras dura fn (por defecto, no contesta).
  async function sinOnvo(fn, responder = () => Promise.reject(new TypeError('fetch failed'))) {
    const f = globalThis.fetch;
    globalThis.fetch = (u, i) => (String(u).startsWith('https://api.onvopay.com') ? responder() : f(u, i));
    try { return await fn(); } finally { globalThis.fetch = f; }
  }

  test('si ONVO no responde, un certificado pagado en línea no se canjea; al volver ONVO, sí', async () => {
    const bueno = await comprar(), malo = await comprar();
    await avisar(reembolso(malo, 'succeeded'));
    const caidas = [undefined, async () => new Response('{}', { status: 500 }), async () => new Response('{}', { status: 401 }), async () => new Response('{}', { status: 404 }), async () => new Response('{}', { status: 200 }), async () => new Response('<html>', { status: 200 })];
    for (const caida of caidas) await sinOnvo(async () => {
      const r = await canjear(bueno);
      assert.equal(r.status, 503); assert.equal(r.d.reintentar, true); assert.match(r.d.error, /No pudimos verificar.*vuelve a intentarlo/);
      const c = await enviar('panel', { accion: 'consultar', codigo: bueno.codigo });
      assert.equal(c.status, 200); assert.equal(c.d.verificado, false, 'el mostrador avisa de que no está comprobado');
      assert.equal((await db.obtener(bueno.id)).estado, 'pagado');
    }, caida);
    await sinOnvo(() => rechazado(malo, /BLOQUEADO/)); // lo ya sabido sigue mandando
    await assert.rejects(pedidos.canjear(bueno.codigo), /No pudimos verificar/, 'sin comprobar no hay canje, tampoco por dentro');
    for (const [k, v] of [['ONVO_SECRET_KEY', ''], ['ONVO_MODE', 'test']]) {
      const antes = process.env[k]; process.env[k] = v;
      try { assert.equal((await canjear(bueno)).status, 503, 'mal configurado tampoco se puede verificar: ' + k); } finally { process.env[k] = antes; }
    }
    await canjeado(bueno);
  });

  test('ONVO caído no afecta a los certificados pagados por SINPE', async () => {
    const p = await pedidos.crearPedido({ idioma: 'es', condiciones: '2026-12', diseno: 'ocasion-especial', servicios: [{ id: 'relajante-80', cantidad: 1 }], para: 'Ana', de: 'Luis', comprador: { nombre: 'Luis', correo: 'l@example.com', telefono: '88888888' } });
    const { codigo } = await pedidos.confirmarPago(p.id);
    await sinOnvo(async () => {
      const c = await enviar('panel', { accion: 'consultar', codigo });
      assert.equal(c.d.verificado, null); assert.equal(c.d.pedido.validez.nivel, 'activa');
      await canjeado({ codigo });
    });
  });

  // ---------- reconciliación: «Volver a consultar ONVO» con el pago ya confirmado ----------
  const conciliar = async (c) => { const r = await enviar('panel', { accion: 'conciliar', id: c.id }); assert.equal(r.status, 200, r.d.error); assert.equal(r.d.resultado, 'ya_pagado'); return r.d.pedido; };
  const enOnvo = (c, status, devuelto) => Object.assign(c.pi, { status, receivedAmount: TOTAL - devuelto, updatedAt: new Date(Date.now() + devuelto).toISOString() });
  const huellaFija = async (c) => { const p = await db.obtener(c.id); return [p.codigo, p.correoTarjeta, sim.correo.enviados.length, sim.onvo.creaciones.length, p.pago.intentos.length, (p.incidencias || []).length]; };

  test('reconciliar sin ningún aviso: parcial suspende con su monto, total bloquea; ni cobros, ni códigos, ni correos', async () => {
    const c = await comprar();
    const antes = await huellaFija(c);
    enOnvo(c, 'partially_refunded', TOTAL / 2);
    let p = await conciliar(c);
    assert.deepEqual(p.reembolso, { reembolsado: TOTAL / 2, monto: TOTAL });
    assert.equal(p.estadoPago, 'reembolso_parcial'); assert.equal(p.indicadorTarjeta.texto, 'Suspendida'); assert.equal(p.validez.revisable, true);
    await conciliar(c);
    enOnvo(c, 'refunded', TOTAL);
    p = await conciliar(c);
    assert.equal(p.estadoPago, 'reembolsado'); assert.equal(p.indicadorTarjeta.texto, 'Bloqueada');
    assert.deepEqual(await huellaFija(c), antes);
    await rechazado(c, /BLOQUEADO/);
  });

  test('reconciliar no reenvía un correo que había fallado', async () => {
    sim.correo.fallar = true;
    const c = await comprar();
    sim.correo.fallar = false;
    await db.modificar(c.id, (x) => ({ ...x, correoTarjeta: { ...x.correoTarjeta, ultimoIntento: new Date(Date.now() - 3600e3).toISOString() } }));
    const n = sim.correo.enviados.length;
    await conciliar(c);
    assert.equal(sim.correo.enviados.length, n);
  });

  test('consulta primero y avisos después (tardíos, repetidos y desordenados): no se cuenta dos veces', async () => {
    const c = await comprar(), A = 1000000, B = 950000;
    enOnvo(c, 'partially_refunded', A);
    assert.equal((await conciliar(c)).reembolso.reembolsado, A);
    const ea = reembolso(c, 'succeeded', { id: 're_a' + c.id, amount: A, m: 2 });
    await avisar(ea); await avisar(ea); await avisar({ ...ea, id: 'evt_' + randomUUID() });
    await avisar(reembolso(c, 'pending', { id: 're_a' + c.id, amount: A, m: 1 }));
    assert.equal((await conciliar(c)).reembolso.reembolsado, A);
    const { huella } = (await consultar(c)).validez;
    assert.equal((await autorizar(c, huella)).status, 200);
    // segundo parcial: primero lo dice la consulta, luego llega el aviso
    enOnvo(c, 'partially_refunded', A + B);
    const p = await conciliar(c);
    assert.equal(p.reembolso.reembolsado, A + B); assert.equal(p.validez.nivel, 'suspendida', 'la autorización anterior ya no vale');
    await avisar(reembolso(c, 'succeeded', { id: 're_b' + c.id, amount: B, m: 3 }));
    assert.equal((await conciliar(c)).reembolso.reembolsado, A + B);
    assert.equal((await consultar(c)).validez.nivel, 'suspendida');
    // tercero: completa el total
    enOnvo(c, 'refunded', TOTAL);
    await avisar(reembolso(c, 'succeeded', { id: 're_c' + c.id, amount: TOTAL - A - B, m: 4 }));
    assert.equal((await conciliar(c)).reembolso.reembolsado, TOTAL);
    await rechazado(c, /BLOQUEADO/);
  });

  test('un aviso que llega tarde no anula la autorización si ya se había revisado ese mismo monto', async () => {
    const c = await comprar();
    enOnvo(c, 'partially_refunded', TOTAL / 2);
    await autorizar(c, (await conciliar(c)).validez.huella);
    await avisar(reembolso(c, 'succeeded', { amount: TOTAL / 2 }));
    assert.equal((await consultar(c)).validez.nivel, 'activa');
    await canjeado(c);
  });

  test('ONVO ya descontó el dinero pero el estado sigue «succeeded»: también se suspende', async () => {
    const c = await comprar();
    enOnvo(c, 'succeeded', TOTAL / 2);
    await rechazado(c, /SUSPENDIDO: hubo un reembolso parcial/);
    assert.equal((await db.obtener(c.id)).incidencias, undefined, 'no es un cobro equivocado');
  });

  test('reembolso en trámite cuyo aviso final se perdió: se consulta por su id (completado, fallido o no encontrado)', async () => {
    for (const [status, nivel] of [['succeeded', 'suspendida'], ['failed', 'activa'], [null, 'suspendida']]) {
      const c = await comprar(), id = 're_' + c.id;
      await avisar(reembolso(c, 'pending', { amount: TOTAL / 2 }));
      if (status) sim.onvo.reembolsos.set(id, { id, paymentIntentId: c.pi.id, amount: TOTAL / 2, currency: 'CRC', status, createdAt: min(0), updatedAt: min(9) });
      const p = await conciliar(c);
      assert.equal(p.reembolsos[id].status, status || 'pending'); assert.equal(p.validez.nivel, nivel);
    }
  });

  test('reconciliar aplica un aviso de disputa o reembolso que se recibió pero no se llegó a procesar', async () => {
    for (const hacer of [(c) => disputa(c, 'lost'), (c) => reembolso(c, 'succeeded')]) {
      const c = await comprar(), otro = await comprar();
      const evt = hacer(c);
      await pagos.registrarEvento(evt); // guardado, y ahí se cortó
      assert.equal((await conciliar(otro)).validez.nivel, 'activa', 'no afecta a otro pedido');
      assert.equal((await conciliar(c)).validez.nivel, 'bloqueada');
      assert.equal((await avisar(evt)).duplicado, true);
    }
  });

  test('un estado de pago desconocido suspende, y una respuesta más vieja no pisa la nueva', async () => {
    const c = await comprar();
    Object.assign(c.pi, { status: 'disputed', updatedAt: new Date(Date.now() + 60000).toISOString() });
    await rechazado(c, /SUSPENDIDO: ONVO ya no muestra el pago como confirmado/);
    Object.assign(c.pi, { status: 'succeeded', updatedAt: min(0) });
    await rechazado(c, /SUSPENDIDO/);
    c.pi.updatedAt = new Date(Date.now() + 120000).toISOString();
    await canjeado(c);
  });

  test('devolver un cobro duplicado no invalida el certificado pagado con el otro cobro', async () => {
    const c = await comprar({ avisado: false });
    sim.onvo.sesiones.get(c.s).status = 'expired';
    sim.onvo.sesiones.get(c.s).paymentIntentId = null;
    await enviar('reintentar', { ref: c.ref });
    const s2 = (await db.obtener(c.id)).pago.intentos.at(-1).sesionId;
    assert.notEqual(s2, c.s);
    const pi2 = sim.onvo.pagar(s2);
    sim.onvo.sesiones.get(c.s).paymentIntentId = c.pi.id;
    await avisar(evento('checkout_session.succeeded', { id: s2 }));
    const p = await db.obtener(c.id);
    const extra = [c.pi, pi2].find((x) => x.id !== p.pago.paymentIntentId);
    assert.ok(p.incidencias.some((i) => i.tipo === 'cobro_duplicado'));
    await avisar(reembolso(c, 'succeeded', { pi: extra }));
    c.codigo = p.codigo;
    assert.equal((await consultar(c)).estadoPago, 'pagado');
    await canjeado(c);
  });

  // ---------- disputas ----------
  test('disputa abierta: suspendido y sin autorización posible; ganada: vuelve a estar activo', async () => {
    const c = await comprar();
    for (const [i, s] of ['needs_response', 'under_review'].entries()) {
      await avisar(disputa(c, s, { m: i + 1 }));
      await rechazado(c, /SUSPENDIDO: hay una disputa abierta/);
    }
    assert.equal((await autorizar(c, (await consultar(c)).validez.huella)).status, 400);
    await avisar(disputa(c, 'won', { m: 3 }));
    await canjeado(c);
  });

  test('disputa perdida: bloqueado; cambios de resolución en ambos sentidos y avisos viejos', async () => {
    const c = await comprar();
    await avisar(disputa(c, 'lost', { m: 2 }));
    await rechazado(c, /BLOQUEADO: se perdió una disputa/);
    await avisar(disputa(c, 'won', { m: 3 })); // ONVO puede revertir el resultado
    assert.equal((await consultar(c)).validez.nivel, 'activa');
    await avisar(disputa(c, 'lost', { m: 4 }));
    await avisar(disputa(c, 'won', { m: 3 })); // repetido y atrasado
    await avisar(disputa(c, 'needs_response', { m: 1, tipo: 'dispute.created' }));
    await rechazado(c, /BLOQUEADO/);
  });

  test('disputa ganada no restaura si está vencido, reembolsado, con otra disputa o con incidencias', async () => {
    const caso = async (preparar, patron) => {
      const c = await comprar();
      await avisar(disputa(c, 'needs_response', { m: 1 }));
      await preparar(c);
      await avisar(disputa(c, 'won', { m: 2 }));
      await rechazado(c, patron);
      return c;
    };
    await caso((c) => db.modificar(c.id, (p) => ({ ...p, vence: '2026-01-01' })), /venció/);
    await caso((c) => avisar(reembolso(c, 'succeeded')), /BLOQUEADO/);
    await caso((c) => avisar(reembolso(c, 'succeeded', { amount: 1000000 })), /SUSPENDIDO: hubo un reembolso parcial/);
    await caso((c) => avisar(disputa(c, 'under_review', { id: 'dp_2' + c.id })), /SUSPENDIDO: hay una disputa abierta/);
    const c = await caso((x) => db.modificar(x.id, (p) => ({ ...p, incidencias: [{ tipo: 'cobro_duplicado', clave: 'k', detalle: 'x' }] })), /otras incidencias/);
    assert.equal((await autorizar(c, (await consultar(c)).validez.huella)).status, 200);
    await canjeado(c);
  });

  // ---------- ya utilizados ----------
  test('certificado ya usado: se conserva el historial y se crea una alerta', async () => {
    for (const [aviso, patron] of [[(c) => reembolso(c, 'succeeded'), /YA SE USÓ.*reembolsado por completo/], [(c) => reembolso(c, 'succeeded', { amount: 1000000 }), /YA SE USÓ.*parcial/],
      [(c) => disputa(c, 'needs_response'), /YA SE USÓ.*disputa abierta/], [(c) => disputa(c, 'lost'), /YA SE USÓ.*perdió/]]) {
      const c = await comprar();
      await canjeado(c);
      const antes = await db.obtener(c.id);
      await avisar(aviso(c));
      const p = await consultar(c);
      assert.equal(p.estado, 'canjeado');
      assert.equal(p.canjeadoEn, antes.canjeadoEn);
      assert.equal(p.codigo, antes.codigo);
      assert.ok(p.alertas.some((a) => patron.test(a)), p.alertas.join('|'));
      assert.match((await canjear(c)).d.error, /ya se usó/);
    }
  });

  test('ganar la disputa no reactiva un certificado ya usado', async () => {
    const c = await comprar();
    await canjeado(c);
    await avisar(disputa(c, 'needs_response', { m: 1 }));
    await avisar(disputa(c, 'won', { m: 2 }));
    const p = await consultar(c);
    assert.equal(p.estado, 'canjeado');
    assert.ok(!p.alertas.some((a) => /YA SE USÓ/.test(a)));
    assert.match((await canjear(c)).d.error, /ya se usó/);
  });

  test('canje y reembolso simultáneos: o se rechaza, o queda usado con alerta; nunca se pierde un dato', async () => {
    for (let i = 0; i < 8; i++) {
      const c = await comprar();
      const [r] = await Promise.all([canjear(c), avisar(reembolso(c, 'succeeded'))]);
      const p = await consultar(c);
      assert.equal(p.estadoPago, 'reembolsado', 'el reembolso siempre queda registrado');
      assert.equal(p.estado, r.status === 200 ? 'canjeado' : 'pagado');
      if (r.status === 200) assert.ok(p.alertas.some((a) => /YA SE USÓ/.test(a)));
    }
  });

  test('SINPE no cambia: se canjea sin llamar a ONVO y sin reglas de reembolso', async () => {
    const p = await pedidos.crearPedido({ idioma: 'es', condiciones: '2026-12', diseno: 'ocasion-especial', servicios: [{ id: 'relajante-80', cantidad: 1 }], para: 'Ana', de: 'Luis', comprador: { nombre: 'Luis', correo: 'l@example.com', telefono: '88888888' } });
    const { codigo } = await pedidos.confirmarPago(p.id);
    await db.modificar(p.id, ({ metodo, ...x }) => x); // como los pedidos anteriores a ONVO
    const antes = sim.onvo.llamadas;
    await canjeado({ codigo });
    assert.equal(sim.onvo.llamadas, antes);
  });
}
