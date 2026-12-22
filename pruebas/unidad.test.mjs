// Pruebas unitarias: montos, firma del webhook y configuración (test/live).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aMenores, deMenores } from '../api/_lib/pagos/dinero.mjs';
import { verificarFirma, firmar, configuracion, urlCheckoutValida } from '../api/_lib/pagos/onvo.mjs';

test('conversión de colones a unidades menores', () => {
  assert.equal(aMenores(25000), 2500000);
  assert.equal(aMenores(39500), 3950000);
  assert.equal(aMenores(1), 100);
  assert.equal(deMenores(6450000), 64500);
  for (const malo of [0, -5, 1.5, NaN, '25000', null, 10_000_001]) assert.throws(() => aMenores(malo), RangeError);
  assert.throws(() => deMenores(150), RangeError); // ₡1,50 no existe en los precios del spa
});

const S = 'whsec_prueba_123';
const cuerpo = Buffer.from('{"id":"evt_1","type":"payment_intent.succeeded","mode":"test"}');
const ahora = 1_800_000_000;

test('firma correcta', () => {
  assert.deepEqual(verificarFirma(cuerpo, firmar(cuerpo, S, ahora), [S], ahora), { ok: true, t: ahora });
});

test('firma incorrecta, ausente o mal formada', () => {
  assert.equal(verificarFirma(cuerpo, firmar(cuerpo, 'whsec_otro', ahora), [S], ahora).motivo, 'firma_invalida');
  assert.equal(verificarFirma(cuerpo, null, [S], ahora).motivo, 'sin_firma');
  assert.equal(verificarFirma(cuerpo, 'v1=abc', [S], ahora).motivo, 'firma_mal_formada');
  assert.equal(verificarFirma(cuerpo, `t=${ahora}`, [S], ahora).motivo, 'firma_mal_formada');
  assert.equal(verificarFirma(cuerpo, firmar(cuerpo, S, ahora), [], ahora).motivo, 'sin_secreto');
});

test('cuerpo alterado (un solo byte o espacio) invalida la firma', () => {
  const firma = firmar(cuerpo, S, ahora);
  const alterado = Buffer.from(cuerpo.toString().replace('"test"', '"live"'));
  assert.equal(verificarFirma(alterado, firma, [S], ahora).ok, false);
  assert.equal(verificarFirma(Buffer.from(cuerpo.toString() + ' '), firma, [S], ahora).ok, false);
});

test('timestamp vencido o del futuro (más de 300 s) se rechaza', () => {
  assert.equal(verificarFirma(cuerpo, firmar(cuerpo, S, ahora - 301), [S], ahora).motivo, 'fuera_de_tiempo');
  assert.equal(verificarFirma(cuerpo, firmar(cuerpo, S, ahora + 301), [S], ahora).motivo, 'fuera_de_tiempo');
  assert.equal(verificarFirma(cuerpo, firmar(cuerpo, S, ahora - 300), [S], ahora).ok, true);
});

test('rotación: acepta si cualquiera de las firmas v1 coincide, y varios secretos configurados', () => {
  const nueva = firmar(cuerpo, 'whsec_nuevo', ahora).split(',')[1];
  const vieja = firmar(cuerpo, S, ahora).split(',')[1];
  assert.equal(verificarFirma(cuerpo, `t=${ahora},${nueva},${vieja}`, [S], ahora).ok, true);
  assert.equal(verificarFirma(cuerpo, `t=${ahora},${nueva}`, ['whsec_x', 'whsec_nuevo'], ahora).ok, true);
});

test('configuración: falla de forma segura y separa test de live', () => {
  const base = { ONVO_PAYMENTS_ENABLED: 'true', ONVO_MODE: 'test', ONVO_SECRET_KEY: 'onvo_test_secret_key_abc', ONVO_WEBHOOK_SECRET: 'whsec_a' };
  assert.equal(configuracion(base).habilitado, true);
  assert.equal(configuracion({}).habilitado, false);
  assert.equal(configuracion({ ...base, ONVO_PAYMENTS_ENABLED: 'false' }).habilitado, false);
  assert.equal(configuracion({ ...base, ONVO_SECRET_KEY: 'onvo_live_secret_key_abc' }).habilitado, false, 'llave live en modo test');
  assert.equal(configuracion({ ...base, ONVO_MODE: 'live', ONVO_SECRET_KEY: 'onvo_live_secret_key_abc', ONVO_WEBHOOK_SECRET: '' }).habilitado, false, 'live sin webhook');
  assert.equal(configuracion({ ...base, ONVO_MODE: 'live', ONVO_SECRET_KEY: 'onvo_live_secret_key_abc', VERCEL_ENV: 'preview' }).habilitado, false, 'live fuera de producción');
  assert.equal(configuracion({ ...base, VERCEL_ENV: 'production' }).habilitado, false, 'test en producción');
  assert.equal(configuracion({ ...base, ONVO_MODE: 'live', ONVO_SECRET_KEY: 'onvo_live_secret_key_abc', VERCEL_ENV: 'production' }).habilitado, true);
  assert.equal(configuracion({ ...base, ONVO_SECRET_KEY: 'onvo_test_publishable_key_abc' }).habilitado, false, 'llave pública no sirve');
  assert.deepEqual(configuracion({ ...base, ONVO_WEBHOOK_SECRET: 'whsec_a, whsec_b' }).secretos, ['whsec_a', 'whsec_b']);
});

test('URLs de regreso: Preview usa la URL estable de la rama, nunca el dominio real', async () => {
  const { urlBase } = await import('../api/_lib/pagos-tarjetas.mjs');
  const req = (u) => new Request(u);
  const rama = 'hands-and-paradise-spa-git-pagos-onvo-equipo.vercel.app';
  assert.equal(urlBase(req('https://x.vercel.app/api'), { VERCEL_ENV: 'preview', VERCEL_BRANCH_URL: rama, VERCEL_URL: 'otro-abc123.vercel.app' }), 'https://' + rama);
  assert.equal(urlBase(req('https://x.vercel.app/api'), { VERCEL_ENV: 'preview', VERCEL_URL: 'proy-abc123.vercel.app' }), 'https://proy-abc123.vercel.app');
  // SITIO_URL con el dominio real se ignora fuera de producción
  assert.equal(urlBase(req('https://x.vercel.app/api'), { VERCEL_ENV: 'preview', VERCEL_BRANCH_URL: rama, SITIO_URL: 'https://handsandparadisespa.com' }), 'https://' + rama);
  assert.equal(urlBase(req('https://handsandparadisespa.com/api'), { VERCEL_ENV: 'production', VERCEL_BRANCH_URL: rama }), 'https://handsandparadisespa.com');
  assert.equal(urlBase(req('http://localhost:3000/api'), {}), 'http://localhost:3000');
  assert.throws(() => urlBase(req('https://handsandparadisespa.com/api'), { VERCEL_ENV: 'preview' }));
  assert.throws(() => urlBase(req('https://malo.com/api'), { VERCEL_ENV: 'preview', VERCEL_BRANCH_URL: 'malo.com' }));
});

test('base de datos: en Preview solo PREVIEW_KV_*, y sin ella queda bloqueada; en producción solo la real', async () => {
  const { execFileSync } = await import('node:child_process');
  const ver = (env) => execFileSync(process.execPath, ['-e', "import('./api/_lib/almacen.mjs').then(m=>console.log(m.NOMBRE_ALMACEN+'|'+m.ALMACEN_PREVIEW))"], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ...env }, cwd: new URL('..', import.meta.url),
  }).toString().trim();
  const real = { CERTIFICADOS_SPA_KV_REST_API_URL: 'https://real.upstash.io', CERTIFICADOS_SPA_KV_REST_API_TOKEN: 't1' };
  const pruebas = { PREVIEW_KV_REST_API_URL: 'https://pruebas.upstash.io', PREVIEW_KV_REST_API_TOKEN: 't2' };
  assert.equal(ver({ ...real, ...pruebas, VERCEL_ENV: 'preview' }), 'PREVIEW|true');
  assert.equal(ver({ ...real, ...pruebas, VERCEL_ENV: 'production' }), 'CERTIFICADOS_SPA|false');
  const bloqueada = 'ninguna (bloqueada)|false';
  assert.equal(ver({ ...real, VERCEL_ENV: 'preview' }), bloqueada);
  assert.equal(ver({ ...real, PREVIEW_KV_REST_API_URL: 'https://pruebas.upstash.io', VERCEL_ENV: 'preview' }), bloqueada, 'sin token no se mezcla');
  assert.equal(ver({ ...real, PREVIEW_KV_REST_API_URL: 'https://REAL.upstash.io/', PREVIEW_KV_REST_API_TOKEN: 't1', VERCEL_ENV: 'preview' }), bloqueada, 'PREVIEW_KV_* apuntando a la base real');
  assert.equal(ver({ KV_REST_API_URL: 'https://real.upstash.io', KV_REST_API_TOKEN: 't', UPSTASH_REDIS_REST_URL: 'https://real.upstash.io', UPSTASH_REDIS_REST_TOKEN: 't', VERCEL_ENV: 'preview' }), bloqueada, 'los otros nombres tampoco');
  assert.equal(ver({ ...real, VERCEL_ENV: 'development' }), bloqueada);
  assert.equal(ver({ ...real, VERCEL: '1' }), bloqueada, 'en Vercel sin saber el entorno');
  assert.equal(ver({ ...pruebas, VERCEL_ENV: 'production' }), bloqueada, 'producción nunca usa la de pruebas');
  assert.equal(ver({ ...real }), 'archivo local (.datos)|false', 'en la computadora tampoco se abre la real');
});

test('en Preview sin base separada, el pago con tarjeta queda apagado', async () => {
  const { execFileSync } = await import('node:child_process');
  const ver = (env) => execFileSync(process.execPath, ['-e', "import('./api/_lib/pagos-tarjetas.mjs').then(m=>console.log(m.configuracion().habilitado))"], {
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, ONVO_PAYMENTS_ENABLED: 'true', ONVO_MODE: 'test', ONVO_SECRET_KEY: 'onvo_test_secret_key_x', CERTIFICADOS_SPA_KV_REST_API_URL: 'https://real.upstash.io', CERTIFICADOS_SPA_KV_REST_API_TOKEN: 't1', ...env },
    cwd: new URL('..', import.meta.url),
  }).toString().trim();
  assert.equal(ver({ VERCEL_ENV: 'preview' }), 'false');
  assert.equal(ver({ VERCEL_ENV: 'preview', PREVIEW_KV_REST_API_URL: 'https://pruebas.upstash.io', PREVIEW_KV_REST_API_TOKEN: 't2' }), 'true');
});

test('nombres de evento: los dos formatos documentados por ONVO dan el mismo nombre', async () => {
  const { nombreEvento } = await import('../api/_lib/pagos/onvo.mjs');
  // Tabla de https://docs.onvopay.com/webhooks/upgrade
  const tabla = {
    'payment-intent.succeeded': 'payment_intent.succeeded',
    'payment-intent.failed': 'payment_intent.failed',
    'payment-intent.deferred': 'payment_intent.processing',
    'subscription.renewal.succeeded': 'subscription_renewal.succeeded',
    'subscription.renewal.failed': 'subscription_renewal.failed',
    'subscription-schedule.phase-transitioned': 'subscription_schedule.phase_transitioned',
    'subscription-schedule.transition-failed': 'subscription_schedule.transition_failed',
    'checkout-session.succeeded': 'checkout_session.succeeded',
    'mobile-transfer.received': 'mobile_transfer.received',
  };
  for (const [viejo, nuevo] of Object.entries(tabla)) {
    assert.equal(nombreEvento(viejo), nuevo);
    assert.equal(nombreEvento(nuevo), nuevo, 'el nombre firmado no cambia');
  }
  for (const t of ['payment_intent.canceled', 'refund.created', 'refund.succeeded', 'refund.failed', 'dispute.created', 'dispute.updated', 'dispute.closed', 'webhook_endpoint.test']) assert.equal(nombreEvento(t), t);
  for (const raro of [undefined, null, '', 'constructor', '__proto__']) assert.equal(typeof nombreEvento(raro), 'string');
});

test('solo se redirige a páginas de pago de ONVO', () => {
  assert.equal(urlCheckoutValida('https://checkout.onvopay.com/pay/abc'), true);
  assert.equal(urlCheckoutValida('http://checkout.onvopay.com/pay/abc'), false);
  assert.equal(urlCheckoutValida('https://onvopay.com.malo.com/pay'), false);
  assert.equal(urlCheckoutValida('javascript:alert(1)'), false);
  assert.equal(urlCheckoutValida(undefined), false);
});

// ---------- Indicadores del panel (solo presentación) ----------
import { indicadorPago, indicadorTarjeta } from '../api/_lib/pagos/indicador.mjs';
const AHORA = Date.parse('2026-12-21T18:00:00Z');
const tarjetaPagada = (extra = {}) => ({ metodo: 'tarjeta', estado: 'pagado', pagadoEn: '2026-12-21T10:00:00Z', vence: '2027-06-21',
  pago: { estado: 'pagado', paymentIntentId: 'pi_1', confirmadoEn: '2026-12-21T10:00:00Z', verificadoEn: '2026-12-21T12:00:00Z', intentos: [] }, ...extra });

test('indicador: pago confirmado (webhook o manual) → verde, con fecha de confirmación y última consulta', () => {
  const i = indicadorPago(tarjetaPagada(), 'pagado');
  assert.deepEqual(i, { tono: 'verde', titulo: 'Pago confirmado por ONVO', confirmado: true, confirmadoEn: '2026-12-21T10:00:00Z', ultimaConsulta: '2026-12-21T12:00:00Z' });
});

test('indicador: pedidos antiguos sin confirmadoEn usan la fecha de pago; SINPE sin `metodo` sigue funcionando', () => {
  const p = tarjetaPagada(); delete p.pago.confirmadoEn; delete p.pago.verificadoEn;
  const i = indicadorPago(p, 'pagado');
  assert.equal(i.confirmadoEn, '2026-12-21T10:00:00Z');
  assert.equal(i.ultimaConsulta, null);
  assert.deepEqual(indicadorPago({ estado: 'pendiente' }, 'pendiente_pago'), { tono: 'naranja', titulo: 'Pendiente de confirmar el SINPE', confirmado: false, confirmadoEn: null, ultimaConsulta: null });
  const s = indicadorPago({ estado: 'pagado', pagadoEn: '2026-12-01T00:00:00Z' }, 'pagado');
  assert.equal(s.titulo, 'Pago SINPE confirmado');
  assert.equal(s.tono, 'verde');
  assert.equal(s.confirmadoEn, '2026-12-01T00:00:00Z');
});

test('indicador: pendiente, procesando, fallido, cancelado y revisión', () => {
  const pend = { metodo: 'tarjeta', estado: 'pendiente', pago: { estado: 'pendiente', intentos: [], verificadoEn: '2026-12-21T12:00:00Z' } };
  assert.deepEqual(indicadorPago(pend, 'pendiente_pago'), { tono: 'naranja', titulo: 'Pendiente de pago', confirmado: false, confirmadoEn: null, ultimaConsulta: '2026-12-21T12:00:00Z' });
  assert.equal(indicadorPago(pend, 'procesando').tono, 'naranja');
  assert.equal(indicadorPago(pend, 'fallido').tono, 'rojo');
  assert.equal(indicadorPago({ ...pend, estado: 'cancelado' }, 'cancelado').tono, 'rojo');
  assert.equal(indicadorPago(pend, 'revision').tono, 'amarillo');
  const cobroEnCancelado = indicadorPago({ ...pend, estado: 'cancelado', incidencias: [{ detalle: 'x' }] }, 'cancelado');
  assert.equal(cobroEnCancelado.tono, 'amarillo');
});

test('indicador: disputa → morado, reembolso → azul, incidencias → amarillo (nunca verde "limpio")', () => {
  assert.equal(indicadorPago(tarjetaPagada({ disputas: { d: { status: 'needs_response' } } }), 'en_disputa').tono, 'morado');
  assert.equal(indicadorPago(tarjetaPagada({ disputas: { d: { status: 'lost' } } }), 'pagado').tono, 'morado');
  const ganada = indicadorPago(tarjetaPagada({ disputas: { d: { status: 'won' } } }), 'pagado');
  assert.equal(ganada.tono, 'morado');
  assert.match(ganada.titulo, /hubo disputa/);
  assert.equal(indicadorPago(tarjetaPagada(), 'reembolsado').tono, 'azul');
  assert.equal(indicadorPago(tarjetaPagada(), 'reembolso_parcial').tono, 'azul');
  assert.equal(indicadorPago(tarjetaPagada({ reembolsos: { r: { status: 'pending' } } }), 'pagado').tono, 'azul');
  assert.equal(indicadorPago(tarjetaPagada({ reembolsos: { r: { status: 'failed' } } }), 'pagado').tono, 'amarillo');
  assert.equal(indicadorPago(tarjetaPagada({ incidencias: [{ detalle: 'cobro duplicado' }] }), 'pagado').tono, 'amarillo');
  // un reembolso total sigue contando como pago que SÍ se confirmó
  assert.equal(indicadorPago(tarjetaPagada(), 'reembolsado').confirmado, true);
});

test('indicador de la tarjeta de regalo: separado del pago', () => {
  assert.deepEqual(indicadorTarjeta({ estado: 'pendiente' }, AHORA), { tono: 'gris', texto: 'Sin emitir' });
  assert.deepEqual(indicadorTarjeta({ estado: 'pagado', vence: '2027-06-21' }, AHORA), { tono: 'verde', texto: 'Activa' });
  assert.deepEqual(indicadorTarjeta({ estado: 'pagado', vence: '2026-12-01' }, AHORA), { tono: 'rojo', texto: 'Vencida' });
  assert.deepEqual(indicadorTarjeta({ estado: 'canjeado' }, AHORA), { tono: 'azul', texto: 'Usada' });
  assert.equal(indicadorTarjeta({ estado: 'cancelado' }, AHORA).texto, 'No emitida (pedido cancelado)');
});

// ---------- Destinatarios de las compras de prueba ----------
import { destinosPrueba, dirigirPrueba, franjaPrueba } from '../api/_lib/pedidos.mjs';
test('lista de destinatarios de prueba: configurable, sin mayúsculas, ignora entradas inválidas', () => {
  const d = destinosPrueba({ ONVO_CORREO_PRUEBAS: ' buzon@example.com ', ONVO_CORREOS_PRUEBAS_PERMITIDOS: 'A@example.com, b@example.com;no-es-correo  c@example.org' });
  assert.equal(d.principal, 'buzon@example.com');
  assert.deepEqual([...d.permitidos].sort(), ['a@example.com', 'b@example.com', 'c@example.org']);
  assert.deepEqual(dirigirPrueba('a@EXAMPLE.com', d), { para: 'a@EXAMPLE.com', redirigido: false });
  assert.deepEqual(dirigirPrueba('cliente@gmail.com', d), { para: 'buzon@example.com', redirigido: true });
  assert.deepEqual(dirigirPrueba('', d), { para: 'buzon@example.com', redirigido: true });
  const vacia = destinosPrueba({ ONVO_CORREO_PRUEBAS: 'buzon@example.com' });
  assert.equal(vacia.permitidos.size, 0);
  assert.equal(dirigirPrueba('a@example.com', vacia).para, 'buzon@example.com', 'sin lista, todo al buzón');
  assert.equal(destinosPrueba({}).principal, '');
});
test('franja de prueba: identifica PRUEBA - NO VÁLIDA y escapa el destinatario original', () => {
  assert.match(franjaPrueba('x@example.com', false), /PRUEBA - NO VÁLIDA/);
  assert.doesNotMatch(franjaPrueba('x@example.com', false), /Destinatario original/);
  assert.match(franjaPrueba('<x>@example.com', true), /Destinatario original: &lt;x&gt;@example.com/);
});
