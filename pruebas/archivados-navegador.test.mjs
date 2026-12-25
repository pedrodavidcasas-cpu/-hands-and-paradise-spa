// «Archivados», «Estado de pagos en línea» y textos del panel, en un navegador real sin ventana (ONVO y Resend simulados).
// Si no hay Edge/Chrome instalado (o NAVEGADOR no apunta a uno), se omite.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { crearSimuladores } from './simuladores.mjs';

const NAVEGADOR = [process.env.NAVEGADOR, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((r) => r && existsSync(r));
const omitir = NAVEGADOR ? false : 'no hay Edge ni Chrome instalado';
const PUERTO = 5300 + Math.floor(Math.random() * 800);
const PUERTO_CDP = 10200 + Math.floor(Math.random() * 400);
const fetchReal = globalThis.fetch; // para hablar con el navegador (los simuladores bloquean el resto)
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

const dir = mkdtempSync(join(tmpdir(), 'hp-panel-'));
const perfil = mkdtempSync(join(tmpdir(), 'hp-nav-'));
Object.assign(process.env, {
  CERT_DATOS_DIR: dir, RESEND_API_KEY: 're_simulado', CERT_CLAVE_ADMIN: 'clave-de-prueba-123', ONVO_PAYMENTS_ENABLED: 'true', ONVO_MODE: 'test',
  ONVO_SECRET_KEY: 'onvo_test_secret_key_simulada', ONVO_WEBHOOK_SECRET: 'whsec_simulado', ONVO_CORREO_PRUEBAS: 'pruebas@example.com', PORT: String(PUERTO),
});
for (const k of ['VERCEL_ENV', 'VERCEL_URL', 'VERCEL_BRANCH_URL', 'SITIO_URL', 'KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL', 'CERTIFICADOS_SPA_KV_REST_API_URL', 'PREVIEW_KV_REST_API_URL']) delete process.env[k];

const dialogos = [];
let aceptar = true;
let sim, db, nav, ws, servidor, onvoCaido = false, consultasOnvo = 0;
const pend = new Map(); let n = 0;
const cdp = (method, params = {}) => new Promise((r) => { const id = ++n; pend.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const js = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
async function hasta(expr, ms = 8000) { const fin = Date.now() + ms; let v; while (Date.now() < fin) { v = await js(expr); if (v) return v; await espera(50); } throw new Error('No se cumplió a tiempo: ' + expr); }

async function nuevoPedido({ pagado = false, destinatario = '' } = {}) {
  const { POST } = await import('../api/pagos/tarjeta-regalo.mjs');
  const r = await POST(new Request(`http://localhost:${PUERTO}/api/pagos/tarjeta-regalo`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.1.1.' + n++ }, body: JSON.stringify({
    idioma: 'es', condiciones: '2026-12', diseno: 'ocasion-especial', servicios: [{ id: 'relajante-80', cantidad: 1 }], para: 'Ana', de: 'Luis', mensaje: '',
    comprador: { nombre: 'Luis', correo: 'luis@example.com', telefono: '88888888' }, destinatario: { correo: destinatario }, claveIdempotencia: randomUUID() }) }));
  const d = await r.json();
  const p = await db.obtener(await db.claveLeer('cert:ref:' + d.ref));
  if (pagado) sim.onvo.pagar(p.pago.intentos.at(-1).sesionId);
  return p.id;
}

before(async () => {
  if (omitir) return;
  sim = crearSimuladores();
  const simFetch = globalThis.fetch;
  globalThis.fetch = async (u, i = {}) => {
    if (String(u).startsWith('https://api.onvopay.com') && i.method === 'GET') {
      consultasOnvo++;
      await espera(400); // latencia de ONVO, para poder ver el indicador de carga
      if (onvoCaido) throw new TypeError('fetch failed');
    }
    return simFetch(u, i);
  };
  db = await import('../api/_lib/almacen.mjs');
  ({ servidor } = await import('../dev/servidor.mjs'));
  nav = spawn(NAVEGADOR, ['--headless=new', `--remote-debugging-port=${PUERTO_CDP}`, '--window-size=390,844', '--user-data-dir=' + perfil, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  let lista;
  for (let i = 0; i < 80 && !lista; i++) { try { lista = (await (await fetchReal(`http://127.0.0.1:${PUERTO_CDP}/json`)).json()).find((t) => t.type === 'page'); } catch {} if (!lista) await espera(150); }
  ws = new WebSocket(lista.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (m) => {
    const d = JSON.parse(m.data);
    if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); }
    if (d.method === 'Page.javascriptDialogOpening') { dialogos.push(d.params.message); cdp('Page.handleJavaScriptDialog', { accept: aceptar }); }
  });
  await cdp('Page.enable');
  await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }); // celular
});
after(async () => {
  try { ws && ws.close(); } catch {}
  if (nav) nav.kill();
  if (servidor) await new Promise((r) => servidor.close(r));
  if (sim) sim.restaurar();
  await espera(300);
  for (const d of [dir, perfil]) try { rmSync(d, { recursive: true, force: true }); } catch {}
});

// Capturas para revisar a ojo: CAPTURAS=<carpeta> npm test
const foto = async (nombre) => { if (process.env.CAPTURAS) writeFileSync(join(process.env.CAPTURAS, nombre + '.png'), Buffer.from((await cdp('Page.captureScreenshot', { captureBeyondViewport: true })).result.data, 'base64')); };
async function entrarAlPanel() {
  await cdp('Page.navigate', { url: `http://localhost:${PUERTO}/tarjetas-de-regalo/panel/` });
  await hasta(`document.readyState === 'complete' && !!document.getElementById('clave')`);
  await js(`document.getElementById('clave').value = 'clave-de-prueba-123'; document.getElementById('login').requestSubmit(); 1`);
  await hasta(`!document.getElementById('app').hidden`);
  await js(`document.querySelector('[data-f=todos]').click(); 1`);
}
// Pulsa el botón (tres veces, como un doble/triple clic impaciente) con el pedido al FINAL de la pantalla.
const pulsar = (id, accion, veces = 3) => js(`(() => { const a = document.querySelector('[data-id="${id}"]'); a.scrollIntoView({ block: 'end' }); const b = a.querySelector('[data-a=${accion}]'); for (let i = 0; i < ${veces}; i++) b.click(); return 1; })()`);
const vista = (id, accion) => js(`(() => {
  const a = document.querySelector('[data-id="${id}"]'), b = a && a.querySelector('[data-a=${accion}]'), m = document.getElementById('msg'), r = m.getBoundingClientRect();
  return { cargando: !!(b && b.querySelector('.giro')), textoBoton: b && b.textContent.trim(), todosDesactivados: !!a && [...a.querySelectorAll('button')].every((x) => x.disabled),
    aviso: getComputedStyle(m).display === 'none' ? null : { tipo: m.className.replace('msg', '').trim(), texto: m.textContent, enPantalla: r.top >= 0 && r.bottom <= innerHeight },
    resultado: a && a.querySelector('.res') ? a.querySelector('.res').textContent : null, chipPago: a && a.querySelector('[data-ind=pago] b').textContent,
    pago: a && { tono: a.querySelector('[data-ind=pago]').dataset.tono, texto: a.querySelector('[data-ind=pago]').textContent },
    tarjeta: a && { tono: a.querySelector('[data-ind=tarjeta]').dataset.tono, texto: a.querySelector('[data-ind=tarjeta] b').textContent },
    botones: a ? [...a.querySelectorAll('button[data-a]')].map((x) => x.dataset.a + ':' + x.className + ':' + x.textContent.trim()) : [] };
})()`);
const termino = (id, accion) => hasta(`(() => { const b = document.querySelector('[data-id="${id}"] [data-a=${accion}]'); return b && !b.disabled && !!document.querySelector('[data-id="${id}"] .res'); })()`);

const ANCHOS = [320, 390, 768, 1440];
const enLista = (id) => js(`!!document.querySelector('#lista [data-id="${id}"]')`);
const enArchivo = (id) => js(`!!document.querySelector('#lista-archivados [data-id="${id}"]')`);
const abrirArchivo = async () => { await js(`document.querySelector('[data-f=archivados]').click(); 1`); await hasta(`!/Cargando/.test(document.getElementById('lista-archivados').textContent)`); };
const valor = (id, v, e = 'change') => js(`(() => { const x = document.getElementById('${id}'); x.value = '${v}'; x.dispatchEvent(new Event('${e}', { bubbles: true })); return 1; })()`);
const clic = (id, a, donde = 'lista') => js(`document.querySelector('#${donde} [data-id="${id}"] [data-a=${a}]').click(); 1`);
let webhook;
async function avisar(type, object) {
  const { POST } = await import('../api/webhooks/onvo.mjs'); const { firmar } = await import('../api/_lib/pagos/onvo.mjs');
  const c = JSON.stringify({ id: 'evt_' + randomUUID(), object: 'event', mode: 'test', accountId: 'acc', createdAt: new Date().toISOString(), type, data: { object } });
  return (await POST(new Request('http://localhost/api/webhooks/onvo', { method: 'POST', headers: { 'x-onvo-signature': firmar(c, 'whsec_simulado') }, body: c }))).status;
}
async function fallido() {
  const id = await nuevoPedido(), p = await db.obtener(id);
  const pi = sim.onvo.pagar(p.pago.intentos.at(-1).sesionId, { status: 'requires_payment_method', error: { message: 'Fondos insuficientes' }, metadata: { pedidoId: id } });
  await avisar('payment_intent.failed', { ...pi });
  return id;
}
const sinpe = async (nombre = 'Luis') => (await (await import('../api/_lib/pedidos.mjs')).crearPedido({ idioma: 'es', condiciones: '2026-12', diseno: 'ocasion-especial', servicios: [{ id: 'relajante-80', cantidad: 1 }], para: 'Ana', de: 'Luis', mensaje: 'Feliz día',
  comprador: { nombre, correo: 'luis@example.com', telefono: '88888888' }, destinatario: { correo: '' } })).id;

test('archivados (navegador): cerrada por defecto; cancelar y archivar piden confirmación, sacan el pedido y bajan los contadores', { skip: omitir }, async () => {
  const a = await sinpe('José Núñez'), b = await fallido(), activo = await sinpe();
  await entrarAlPanel();
  assert.deepEqual(await js(`[document.getElementById('archivo').hidden, document.getElementById('gestion').hidden]`), [true, false]);
  const cuenta = () => js(`+document.querySelector('[data-f=pendiente]').textContent.match(/\\d+/)[0]`);
  const n0 = await cuenta();
  aceptar = false;
  await clic(a, 'cancelar'); await espera(150);
  assert.equal((await db.obtener(a)).estado, 'pendiente', 'si no se acepta, no pasa nada');
  aceptar = true;
  await clic(a, 'cancelar');
  await hasta(`/cancelado y archivado/.test(document.getElementById('msg').textContent)`);
  assert.match(dialogos.at(-1), /¿Cancelar el pedido.*Pasará a «Archivados»/s);
  assert.equal(await js(`document.querySelector('#lista [data-id="${activo}"] [data-a=archivar]')`), null, 'un pendiente no tiene «Archivar»');
  await hasta(`!document.querySelector('.ocupado')`);
  await clic(b, 'archivar');
  await hasta(`/${b} archivado/.test(document.getElementById('msg').textContent)`);
  assert.match(dialogos.at(-1), /¿Archivar el pedido/);
  await hasta(`!document.querySelector('#lista [data-id="${b}"]')`);
  assert.equal(await cuenta(), n0 - 2);
  // La búsqueda general y «Solo con alertas» no los encuentran.
  await valor('f-texto', a, 'input'); assert.equal(await enLista(a), false); await valor('f-texto', '', 'input');
  await abrirArchivo();
  assert.deepEqual([await enArchivo(a), await enArchivo(b), await enArchivo(activo)], [true, true, false]);
  assert.equal(await js(`document.getElementById('gestion').hidden`), true);
  await foto('archivados-390');
});

test('archivados (navegador): detalles completos, búsqueda, filtros y «Restaurar a la lista» sin cambiar el estado', { skip: omitir }, async () => {
  await abrirArchivo();
  const b = await js(`[...document.querySelectorAll('#lista-archivados .pedido')].find((e) => /Pago rechazado/.test(e.textContent)).dataset.id`);
  await js(`document.querySelector('#lista-archivados [data-id="${b}"] summary').click(); 1`);
  const t = await js(`document.querySelector('#lista-archivados [data-id="${b}"]').innerText`);
  for (const x of [/₡39\.500/, /Luis/, /luis@example\.com/, /Fondos insuficientes/, /Pedido creado/, /Archivado/, /Intento de pago/, /Historial/]) assert.match(t, x);
  assert.deepEqual(await js(`[...document.querySelectorAll('#lista-archivados [data-id="${b}"] button')].map((x) => x.dataset.a)`), ['restaurar'], 'no hay forma de borrar ni de reactivar un pago');
  await foto('archivado-detalles-390');
  await valor('a-texto', 'nunez', 'input'); await espera(450);
  await hasta(`document.querySelectorAll('#lista-archivados .pedido').length === 1`);
  await valor('a-tipo', 'fallido');
  await hasta(`/No hay pedidos archivados aquí/.test(document.getElementById('lista-archivados').textContent)`);
  await valor('a-tipo', ''); await valor('a-texto', '', 'input'); await espera(450);
  await hasta(`!!document.querySelector('#lista-archivados [data-id="${b}"]')`);
  const { archivado, historialArchivo, ...antes } = await db.obtener(b);
  await clic(b, 'restaurar', 'lista-archivados');
  await hasta(`/restaurado a la lista\\. Su estado no cambió/.test(document.getElementById('msg').textContent)`);
  assert.match(dialogos.at(-1), /¿Devolver el pedido/);
  await hasta(`!document.querySelector('#lista-archivados [data-id="${b}"]')`);
  const { historialArchivo: h, ...despues } = await db.obtener(b);
  assert.deepEqual(despues, antes); assert.equal(h.at(-1).accion, 'restaurado');
  await js(`document.querySelector('[data-f=todos]').click(); 1`);
  assert.equal(await enLista(b), true);
});

test('archivados (navegador): pago tardío → reaparece con alerta y un botón que lleva a verla', { skip: omitir }, async () => {
  const id = await nuevoPedido(), p = await db.obtener(id);
  const { cancelar } = await import('../api/_lib/pedidos.mjs');
  await cancelar(id);
  const s = p.pago.intentos.at(-1).sesionId, pi = sim.onvo.pagar(s);
  assert.equal(await avisar('checkout_session.succeeded', { id: s, status: 'complete', paymentStatus: 'paid', paymentIntentId: pi.id }), 200);
  await entrarAlPanel();
  await js(`document.querySelector('[data-f=pendiente]').click(); document.getElementById('ver-alertas').click(); 1`);
  const t = await js(`document.querySelector('#lista [data-id="${id}"] .alertas').textContent`);
  assert.match(t, /Este pedido estaba archivado y volvió a la lista.*pago exitoso adicional/);
  assert.equal(await js(`/por revisar/.test(document.getElementById('resumen-onvo').textContent)`), true);
  // Ese pago no se da por bueno: ni verde ni «ya registrado».
  assert.match(await js(`document.getElementById('resumen-onvo').innerHTML`), /ev-amarillo">Sesión de pago completada<\/b> · Pago por revisar/);
  await foto('alerta-pago-tardio-390');
});

test('pagos en línea (navegador): resumen corto en español, detalles contraídos y nada técnico a la vista', { skip: omitir }, async () => {
  const id = await nuevoPedido({ pagado: true }), p = await db.obtener(id), s = p.pago.intentos.at(-1).sesionId;
  await avisar('checkout_session.succeeded', { id: s, status: 'complete', paymentStatus: 'paid', paymentIntentId: sim.onvo.sesiones.get(s).paymentIntentId });
  await entrarAlPanel();
  const caja = () => js(`document.getElementById('caja-eventos').innerText`);
  let t = await caja();
  for (const x of ['Estado de pagos en línea', 'Configuración', 'no que ONVO esté respondiendo', 'Última notificación aceptada', 'Sesión de pago completada', 'Tarjeta emitida', 'Alertas', 'Ver más detalles']) assert.ok(t.includes(x), x + '\n' + t);
  assert.doesNotMatch(t, /conectado|funcionando|webhook|payment_intent|checkout_session|ya_pagado|procesado\b/i);
  assert.equal(await js(`document.getElementById('detalles-onvo').hidden`), true);
  await js(`document.getElementById('ver-detalles').click(); 1`);
  t = await caja();
  for (const x of ['Versión del sistema: local', 'Entorno: Esta computadora', 'Modo de prueba', 'Ocultar detalles', 'checkout_session.succeeded', 'Pago fallido', `Pedido ${id}`]) assert.ok(t.includes(x), x + '\n' + t);
  assert.doesNotMatch(t, /onvo_test_secret|whsec_|re_simulado|clave-de-prueba/);
  const color = (txt) => js(`[...document.querySelectorAll('#eventos b')].find((b) => b.textContent === '${txt}').className`);
  assert.equal(await color('Pago fallido'), 'ev-rojo'); assert.equal(await color('Sesión de pago completada').then((c) => /verde|amarillo/.test(c)), true);
  await foto('pagos-en-linea-390');
  await js(`document.getElementById('ver-detalles').click(); 1`);
  assert.equal(await js(`document.getElementById('detalles-onvo').hidden`), true);
  // Fuera de los detalles técnicos, ningún identificador interno en todo el panel.
  await js(`document.querySelector('[data-f=todos]').click(); document.querySelectorAll('#lista details').forEach((d) => (d.open = true)); 1`);
  assert.doesNotMatch(await js(`document.getElementById('app').innerText`), /payment_intent|checkout_session|webhook|ya_pagado|sin_firma|needs_response|\\b(succeeded|failed|live|production|refunded)\\b/i);
});

test('enlace del correo SINPE: tras escribir la clave, el panel muestra ese pedido y no confirma nada', { skip: omitir }, async () => {
  const id = await sinpe('Desde el correo');
  await js(`sessionStorage.clear(); 1`);
  await cdp('Page.navigate', { url: 'about:blank' }); await hasta(`location.href === 'about:blank'`);
  await cdp('Page.navigate', { url: `http://localhost:${PUERTO}/tarjetas-de-regalo/panel/#pedido=${id}` });
  await hasta(`document.readyState === 'complete' && !!document.getElementById('clave')`);
  assert.equal(await js(`document.getElementById('app').hidden`), true, 'sin la clave no se ve nada');
  await js(`document.getElementById('clave').value = 'clave-de-prueba-123'; document.getElementById('login').requestSubmit(); 1`);
  await hasta(`!document.getElementById('app').hidden`);
  assert.deepEqual(await js(`[...document.querySelectorAll('#lista .pedido')].map((e) => e.dataset.id)`), [id]);
  assert.equal((await db.obtener(id)).estado, 'pendiente');
});

test('aviso SINPE (navegador): nota discreta si falló o es incierto, reenvío con confirmación y sin prometer la entrega', { skip: omitir }, async () => {
  const simFetch = globalThis.fetch;
  let modo = 422;
  globalThis.fetch = async (u, i = {}) => (modo && String(u).includes('api.resend.com') && i.body.includes('pendiente de verificaci') ? new Response('{}', { status: modo }) : simFetch(u, i));
  try {
    const f = await sinpe('Aviso fallido'); modo = 500; const d = await sinpe('Aviso incierto'); modo = 0; const ok = await sinpe('Aviso aceptado');
    await entrarAlPanel();
    await js(`document.querySelector('[data-f=pendiente]').click(); 1`);
    const nota = (id) => js(`document.querySelector('#lista [data-id="${id}"] [data-aviso]')?.innerText || null`);
    assert.match(await nota(f), /No se pudo enviar al spa el correo de aviso/); assert.match(await nota(d), /No sabemos si salió/); assert.equal(await nota(ok), null);
    const tomar = (id) => js(`(() => { const e = document.querySelector('#lista [data-id="${id}"] details'); e.open = true; return e.innerText; })()`);
    assert.match(await tomar(ok), /aceptado por Resend \(no confirma que llegara a la bandeja de entrada\)/);
    assert.equal(await js(`/${f}|${d}/.test(document.getElementById('modo').textContent)`), false, 'no se mezcla con las alertas de pago');
    await js(`document.querySelector('#lista [data-id="${f}"]').scrollIntoView(); 1`);
    await foto('aviso-sinpe-390');
    const n = sim.correo.enviados.length;
    await pulsar(f, 'reenviar_aviso');
    await hasta(`/Resend aceptó el correo de aviso\\. Eso no confirma/.test(document.getElementById('msg').textContent)`);
    assert.match(dialogos.at(-1), /no confirma el pago ni escribe al cliente/);
    assert.equal(sim.correo.enviados.length, n + 1, 'tres clics, un correo');
    await hasta(`!document.querySelector('#lista [data-id="${f}"] [data-aviso]')`);
    const p = await db.obtener(f);
    assert.deepEqual([p.estado, p.codigo], ['pendiente', undefined]);
  } finally { globalThis.fetch = simFetch; }
});

test('panel (navegador): «Cargar más» en archivados, estadísticas con archivados y sin desbordes ni botones pequeños', { skip: omitir }, async () => {
  const { cancelar } = await import('../api/_lib/pedidos.mjs');
  const base = await db.obtener(await sinpe());
  for (let i = 0; i < 45; i++) { const id = 'PQ' + String(i).padStart(4, '0'); await db.crear({ ...base, id }); await cancelar(id); }
  await entrarAlPanel();
  await js(`document.querySelector('#ventas summary').click(); document.querySelector('[data-v=todo]').click(); 1`);
  await hasta(`(() => { const d = [...document.querySelectorAll('#v-cifras dt')].find((x) => x.textContent === 'Cancelados'); return d && parseInt(d.nextElementSibling.textContent) >= 45; })()`);
  await js(`document.getElementById('ventas').open = false; 1`);
  await abrirArchivo();
  const cuantos = () => js(`document.querySelectorAll('#lista-archivados .pedido').length`);
  assert.equal(await cuantos(), 20);
  await js(`document.getElementById('a-mas').click(); 1`); await hasta(`document.querySelectorAll('#lista-archivados .pedido').length === 40`);
  await js(`document.getElementById('a-mas').click(); 1`); await hasta(`document.getElementById('a-mas').hidden`);
  assert.ok(await cuantos() >= 45);
  assert.equal(await js(`new Set([...document.querySelectorAll('#lista-archivados .pedido')].map((e) => e.dataset.id)).size`), await cuantos());
  for (const w of ANCHOS) for (const f of ['archivados', 'todos']) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 700 });
    await js(`document.querySelector('[data-f=${f}]').click(); document.getElementById('detalles-onvo').hidden = false; document.getElementById('mas-filtros').open = true; 1`);
    await espera(120);
    assert.ok(await js(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`), `se desborda a ${w} (${f})`);
    if (w < 700) assert.deepEqual(await js(`[...document.querySelectorAll('#app button')].filter((b) => b.offsetParent && b.getBoundingClientRect().height < 36).map((b) => b.textContent)`), []);
  }
  // Vista normal, como la encuentra recepción al entrar.
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: w < 700 });
    await entrarAlPanel();
    await js(`document.querySelector('[data-f=pendiente]').click(); scrollTo(0, 0); 1`);
    await foto(`panel-inicio-${w}`);
    await abrirArchivo(); await foto(`panel-archivados-${w}`);
  }
});
