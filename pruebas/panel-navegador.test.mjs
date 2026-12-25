// Prueba del panel en un navegador real (Edge o Chrome sin ventana, por CDP), con ONVO y Resend simulados.
// Comprueba lo que ve la persona: indicador de carga, botones desactivados, mensaje visible,
// pedido actualizado y que verificar un pago ya confirmado no crea código, cobro ni correos.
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
const PUERTO = 4100 + Math.floor(Math.random() * 800);
const PUERTO_CDP = 9400 + Math.floor(Math.random() * 400);
const fetchReal = globalThis.fetch; // para hablar con el navegador (los simuladores bloquean el resto)
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

const dir = mkdtempSync(join(tmpdir(), 'hp-panel-'));
const perfil = mkdtempSync(join(tmpdir(), 'hp-nav-'));
Object.assign(process.env, {
  CERT_DATOS_DIR: dir, RESEND_API_KEY: 're_simulado', CERT_CLAVE_ADMIN: 'clave-de-prueba-123', ONVO_PAYMENTS_ENABLED: 'true', ONVO_MODE: 'test',
  ONVO_SECRET_KEY: 'onvo_test_secret_key_simulada', ONVO_WEBHOOK_SECRET: 'whsec_simulado', ONVO_CORREO_PRUEBAS: 'pruebas@example.com', PORT: String(PUERTO),
});
for (const k of ['VERCEL_ENV', 'VERCEL_URL', 'VERCEL_BRANCH_URL', 'SITIO_URL', 'KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL', 'CERTIFICADOS_SPA_KV_REST_API_URL', 'PREVIEW_KV_REST_API_URL']) delete process.env[k];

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
    if (d.method === 'Page.javascriptDialogOpening') cdp('Page.handleJavaScriptDialog', { accept: true }); // «¿Reenviar…?» → Aceptar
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

test('panel (navegador): «Verificar pago con ONVO» en un pago YA confirmado muestra carga y un mensaje visible, sin duplicar nada', { skip: omitir }, async () => {
  const id = await nuevoPedido({ pagado: true });
  const { conciliarPedido } = await import('../api/_lib/pagos-tarjetas.mjs');
  await conciliarPedido(id); // la tarjeta ya se emitió (como con el webhook en la prueba real)
  const antes = await db.obtener(id);
  const correos = sim.correo.enviados.length, creaciones = sim.onvo.creaciones.length;
  await entrarAlPanel();
  const inicio = await vista(id, 'conciliar');
  assert.equal(inicio.pago.tono, 'verde');
  assert.equal(inicio.chipPago, 'Pago confirmado por ONVO');
  assert.match(inicio.pago.texto, /Confirmado: /);
  assert.match(inicio.pago.texto, /Última consulta a ONVO: /);
  assert.equal(inicio.tarjeta.texto, 'Activa', 'el estado de la tarjeta va aparte');
  assert.deepEqual(inicio.botones.map((b) => b.split(':')[0]).sort(), ['conciliar', 'pdf', 'reenviar']);
  assert.ok(inicio.botones.includes('conciliar:b-sec:Volver a consultar ONVO'), 'la consulta queda como acción secundaria discreta');
  assert.ok(!inicio.botones.some((b) => b.includes('Verificar pago con ONVO')));
  assert.equal(await js(`/Verificado/.test(document.getElementById('lista').textContent)`), false, 'no se usa «Verificado» suelto');
  consultasOnvo = 0;
  await pulsar(id, 'conciliar');
  const durante = await vista(id, 'conciliar');
  assert.equal(durante.cargando, true, 'muestra el indicador de carga');
  assert.equal(durante.textoBoton, 'Consultando ONVO…');
  assert.equal(durante.todosDesactivados, true, 'los botones del pedido quedan desactivados');
  await termino(id, 'conciliar');
  const fin = await vista(id, 'conciliar');
  assert.equal(fin.aviso.tipo, 'ok');
  assert.equal(fin.aviso.enPantalla, true, 'el mensaje se ve aunque el pedido esté abajo en la lista');
  assert.match(fin.aviso.texto, new RegExp(`el pago sigue confirmado \\(tarjeta ${antes.codigo}\\)`));
  assert.equal(fin.pago.tono, 'verde');
  assert.match(fin.resultado, /No se creó otro código ni se envió otro correo/);
  assert.equal(fin.cargando, false);
  assert.equal(fin.todosDesactivados, false, 'los botones vuelven a estar disponibles');
  assert.equal(consultasOnvo, 2, 'tres clics = una sola verificación (1 sesión + 1 pago)');
  const despues = await db.obtener(id);
  assert.equal(despues.codigo, antes.codigo);
  assert.equal(sim.correo.enviados.length, correos);
  assert.equal(sim.onvo.creaciones.length, creaciones);
  assert.ok(despues.pago.verificadoEn > (antes.pago.verificadoEn || ''));
});

test('panel (navegador): verificar un pago aprobado sin tarjeta la emite y actualiza el pedido en pantalla', { skip: omitir }, async () => {
  const id = await nuevoPedido({ pagado: true });
  const correos = sim.correo.enviados.length;
  await entrarAlPanel();
  await js(`document.querySelector('[data-f=pendiente]').click(); 1`); // pestaña «Por confirmar»
  const inicio = await vista(id, 'conciliar');
  assert.equal(inicio.chipPago, 'Pendiente de pago');
  assert.equal(inicio.pago.tono, 'naranja');
  assert.match(inicio.pago.texto, /Aún no se ha consultado a ONVO/);
  assert.equal(inicio.tarjeta.texto, 'Sin emitir');
  assert.ok(inicio.botones.includes('conciliar:b-naranja:Verificar pago con ONVO'), 'botón principal mientras está pendiente');
  assert.equal(await js(`/Verificado/.test(document.getElementById('lista').textContent)`), false);
  await pulsar(id, 'conciliar');
  await termino(id, 'conciliar');
  const fin = await vista(id, 'conciliar');
  const p = await db.obtener(id);
  assert.equal(fin.chipPago, 'Pago confirmado por ONVO', 'el estado se actualiza solo');
  assert.equal(fin.pago.tono, 'verde');
  assert.equal(fin.tarjeta.texto, 'Activa');
  assert.ok(fin.botones.includes('conciliar:b-sec:Volver a consultar ONVO'), 'el botón principal pasa a ser secundario');
  assert.equal(fin.aviso.tipo, 'ok');
  assert.match(fin.aviso.texto, new RegExp(`Tarjeta ${p.codigo} creada y enviada por correo`));
  assert.equal(fin.aviso.enPantalla, true);
  assert.equal(sim.correo.enviados.length - correos, 2, 'comprador + aviso al spa, una sola vez');
  assert.ok(await js(`document.querySelector('[data-id="${id}"] [data-ind=tarjeta]').textContent.includes('${p.codigo}')`), 'el código aparece en el pedido');
});

test('panel (navegador): sin pago y con ONVO caído muestra el estado o el error, y el botón se puede volver a usar', { skip: omitir }, async () => {
  const sinPago = await nuevoPedido();
  await entrarAlPanel();
  await pulsar(sinPago, 'conciliar', 1);
  await termino(sinPago, 'conciliar');
  let v = await vista(sinPago, 'conciliar');
  assert.equal(v.aviso.tipo, 'info');
  assert.match(v.aviso.texto, /Consulta a ONVO: todavía no hay un pago/);
  assert.match(v.resultado, /todavía no hay un pago/, 'el resultado queda escrito en el pedido');
  assert.equal(v.pago.tono, 'naranja');
  assert.match(v.pago.texto, /Pendiente de pago.*Última consulta a ONVO: /);
  onvoCaido = true;
  try {
    await pulsar(sinPago, 'conciliar', 1);
    await hasta(`document.getElementById('msg').className.includes('mal')`);
    v = await vista(sinPago, 'conciliar');
    assert.match(v.aviso.texto, /No se pudo consultar a ONVO/);
    assert.equal(v.aviso.enPantalla, true);
    await hasta(`!document.querySelector('[data-id="${sinPago}"] [data-a=conciliar]').disabled`);
  } finally { onvoCaido = false; }
});

test('panel (navegador): «Reenviar correo», «Cancelar pedido» y «Actualizar» dan respuesta visible', { skip: omitir }, async () => {
  const pagado = await nuevoPedido({ pagado: true });
  const { conciliarPedido } = await import('../api/_lib/pagos-tarjetas.mjs');
  await conciliarPedido(pagado);
  const cancelable = await nuevoPedido();
  await entrarAlPanel();
  const correos = sim.correo.enviados.length;
  await pulsar(pagado, 'reenviar', 2);
  await termino(pagado, 'reenviar');
  let v = await vista(pagado, 'reenviar');
  assert.match(v.aviso.texto, /Correo reenviado con la misma tarjeta PRUEBA-/);
  assert.equal(sim.correo.enviados.length - correos, 1, 'dos clics = un solo reenvío');
  await pulsar(cancelable, 'cancelar', 1);
  await hasta(`/cancelado y archivado/.test(document.getElementById('msg').textContent)`);
  // Cancelar lo saca de la gestión habitual: el pedido se consulta en «Archivados».
  await hasta(`!document.querySelector('#lista [data-id="${cancelable}"]')`);
  await js(`document.querySelector('[data-f=archivados]').click(); 1`);
  await hasta(`!!document.querySelector('#lista-archivados [data-id="${cancelable}"]')`);
  v = await vista(cancelable, 'restaurar');
  assert.equal(v.chipPago, 'Pedido cancelado · sin pago');
  assert.equal(v.pago.tono, 'rojo');
  assert.equal(v.tarjeta.texto, 'No emitida (pedido cancelado)');
  await js(`document.getElementById('recargar').click(); 1`);
  await hasta(`document.getElementById('msg').textContent === 'Lista actualizada.'`);
});

// Caso real TW3UDD: pedido pagado y reembolsado en parte, pero el despliegue se quedó sin las variables de ONVO de Preview.
// El botón tiene que estar SIEMPRE en un pedido pagado en línea y, si no se puede consultar, decir por qué.
test('panel (navegador): el botón de consulta está en todo pedido pagado en línea y funciona, también si falta la configuración', { skip: omitir }, async () => {
  const { conciliarPedido } = await import('../api/_lib/pagos-tarjetas.mjs');
  const { POST: webhook } = await import('../api/webhooks/onvo.mjs');
  const { firmar } = await import('../api/_lib/pagos/onvo.mjs');
  const id = await nuevoPedido({ pagado: true });
  await conciliarPedido(id);
  const p = await db.obtener(id);
  const pi = p.pago.paymentIntentId;
  Object.assign(sim.onvo.intentos.get(pi), { status: 'partially_refunded', receivedAmount: 1975000, updatedAt: new Date(Date.now() + 5000).toISOString() });
  const correos = sim.correo.enviados.length, creaciones = sim.onvo.creaciones.length;
  // Visible de verdad: con tamaño, sin estar tapado y con el texto correcto, en celular y en computadora.
  const botonVisible = () => js(`(() => { const b = document.querySelector('[data-id="${id}"] [data-a=conciliar]'); if (!b) return 'no está'; b.scrollIntoView({ block: 'center' });
    const r = b.getBoundingClientRect(), e = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.width > 40 && r.height > 20 && (e === b || b.contains(e)) && !b.disabled ? b.textContent.trim() : 'no se puede pulsar'; })()`);
  const avisoReembolso = () => {
    const c = JSON.stringify({ id: 'evt_' + randomUUID(), object: 'event', mode: 'test', accountId: 'acc', createdAt: new Date().toISOString(), type: 'refund.succeeded',
      data: { object: { object: 'refund', id: 're_ui', amount: 1975000, currency: 'CRC', status: 'succeeded', paymentIntentId: pi, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() } } });
    return webhook(new Request('http://localhost/api/webhooks/onvo', { method: 'POST', headers: { 'x-onvo-signature': firmar(c, 'whsec_simulado') }, body: c }));
  };
  const casos = [
    [{ ONVO_MODE: '' }, /falta ONVO_MODE/, 503],
    [{ ONVO_MODE: 'live' }, /ONVO está en modo real/, 400],
    [{ ONVO_SECRET_KEY: '' }, /falta ONVO_SECRET_KEY/, null],
  ];
  for (const [cambio, motivo, http] of casos) {
    const antes = Object.fromEntries(Object.keys(cambio).map((k) => [k, process.env[k]]));
    Object.assign(process.env, cambio);
    try {
      if (http) assert.equal((await avisoReembolso()).status, http, 'así ve ONVO la entrega: no aceptada');
      await entrarAlPanel();
      await foto('sin-config-' + Object.keys(cambio)[0] + (cambio.ONVO_MODE || ''));
      assert.equal(await botonVisible(), 'Volver a consultar ONVO', JSON.stringify(cambio));
      assert.match((await vista(id, 'conciliar')).pago.texto, motivo, 'el pedido dice por qué no se puede consultar');
      assert.match(await js(`document.getElementById('modo').textContent`), motivo, 'y también el aviso de arriba');
      if (http) assert.match(await js(`document.getElementById('diagnostico').textContent`), /Último aviso rechazado: .*(ONVO_MODE|modo de prueba)/);
      await pulsar(id, 'conciliar', 1);
      await hasta(`document.getElementById('msg').className.includes('mal')`);
      assert.match((await vista(id, 'conciliar')).aviso.texto, motivo);
    } finally { Object.assign(process.env, antes); }
  }
  assert.equal((await db.obtener(id)).pago.estadoOnvo, undefined, 'nada cambió mientras no se podía consultar');
  // Restauradas las variables, un clic pone todo al día.
  for (const [width, mobile] of [[1280, false], [390, true]]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: 1, mobile });
    await entrarAlPanel();
    for (const pestana of ['pagado', 'todos']) {
      await js(`document.querySelector('[data-f=${pestana}]').click(); 1`);
      assert.equal(await botonVisible(), 'Volver a consultar ONVO', width + ' ' + pestana);
    }
  }
  await pulsar(id, 'conciliar');
  await termino(id, 'conciliar');
  const v = await vista(id, 'conciliar');
  await foto('tras-consultar');
  assert.match(v.aviso.texto, /reembolso parcial \(₡19\.750 de ₡39\.500\).*suspendida/);
  assert.equal(v.chipPago, 'Reembolso parcial');
  assert.equal(v.tarjeta.texto, 'Suspendida');
  // Se recarga la página: lo que se ve sale de la base de datos, no solo de la respuesta.
  await entrarAlPanel();
  assert.equal((await vista(id, 'conciliar')).tarjeta.texto, 'Suspendida');
  assert.equal(await botonVisible(), 'Volver a consultar ONVO');
  assert.equal((await avisoReembolso()).status, 200, 'ONVO reenvía el aviso y ahora se acepta');
  await entrarAlPanel();
  assert.match(await js(`document.querySelector('[data-id="${id}"]').textContent`), /Total reembolsado: ₡19\.750 de ₡39\.500/);
  const q = await db.obtener(id);
  assert.equal(q.codigo, p.codigo);
  assert.equal(sim.correo.enviados.length, correos);
  assert.equal(sim.onvo.creaciones.length, creaciones);
});

test('panel (navegador): reembolso parcial sin aviso → «Volver a consultar ONVO» lo muestra y suspende; con ONVO caído el mostrador no la da por buena', { skip: omitir }, async () => {
  const { conciliarPedido } = await import('../api/_lib/pagos-tarjetas.mjs');
  const id = await nuevoPedido({ pagado: true });
  await conciliarPedido(id);
  const p = await db.obtener(id);
  const correos = sim.correo.enviados.length, creaciones = sim.onvo.creaciones.length;
  await entrarAlPanel();
  assert.equal((await vista(id, 'conciliar')).tarjeta.texto, 'Activa', 'sin aviso ni consulta, el panel aún no lo sabe');
  const consultarCodigo = () => js(`document.getElementById('resultado-codigo').textContent = ''; document.getElementById('codigo').value = '${p.codigo}'; document.getElementById('consultar').click(); 1`);
  onvoCaido = true;
  try {
    await consultarCodigo();
    await hasta(`/NO LA ACEPTES TODAVÍA: no pudimos verificar el pago con ONVO/.test(document.getElementById('resultado-codigo').textContent)`);
  } finally { onvoCaido = false; }
  Object.assign(sim.onvo.intentos.get(p.pago.paymentIntentId), { status: 'partially_refunded', receivedAmount: 1975000, updatedAt: new Date(Date.now() + 5000).toISOString() });
  await pulsar(id, 'conciliar');
  await termino(id, 'conciliar');
  const v = await vista(id, 'conciliar');
  assert.match(v.aviso.texto, /reembolso parcial \(₡19\.750 de ₡39\.500\)\. Tarjeta PRUEBA-\w+: suspendida/);
  assert.equal(v.chipPago, 'Reembolso parcial');
  assert.equal(v.tarjeta.texto, 'Suspendida');
  assert.ok(v.botones.some((b) => b.startsWith('conciliar')), 'se puede volver a consultar');
  assert.ok(await js(`/Total reembolsado: ₡19\.750 de ₡39\.500/.test(document.querySelector('[data-id="${id}"]').textContent)`));
  await consultarCodigo();
  await hasta(`/COMPRA DE PRUEBA.*SUSPENDIDA, no se puede usar: hubo un reembolso parcial/.test(document.getElementById('resultado-codigo').textContent)`);
  assert.equal((await db.obtener(id)).codigo, p.codigo);
  assert.equal(sim.correo.enviados.length, correos);
  assert.equal(sim.onvo.creaciones.length, creaciones);
});

test('panel (navegador): colores por estado; reembolso, disputa y revisión no se ven como pago limpio; SINPE intacto', { skip: omitir }, async () => {
  const { conciliarPedido } = await import('../api/_lib/pagos-tarjetas.mjs');
  const pagadoCon = async (cambio) => { const id = await nuevoPedido({ pagado: true }); await conciliarPedido(id); await db.modificar(id, (x) => ({ ...cambio(x), ...x, ...cambio(x) })); return id; };
  const disputa = await pagadoCon(() => ({ disputas: { dp_1: { id: 'dp_1', status: 'needs_response', amount: 3950000 } } }));
  const perdida = await pagadoCon(() => ({ disputas: { dp_2: { id: 'dp_2', status: 'lost', amount: 3950000 } } }));
  const reembolso = await pagadoCon(() => ({ reembolsos: { re_1: { id: 're_1', status: 'succeeded', amount: 3950000 } } }));
  const parcial = await pagadoCon(() => ({ reembolsos: { re_2: { id: 're_2', status: 'succeeded', amount: 1000000 } } }));
  const duplicado = await pagadoCon(() => ({ incidencias: [{ tipo: 'cobro_duplicado', clave: 'x', detalle: 'Cobro duplicado de prueba' }] }));
  const procesando = await nuevoPedido();
  await db.modificar(procesando, (x) => ({ ...x, pago: { ...x.pago, estado: 'procesando' } }));
  const rechazado = await nuevoPedido();
  await db.modificar(rechazado, (x) => ({ ...x, pago: { ...x.pago, estado: 'fallido', ultimoError: 'Fondos insuficientes' } }));
  const revision = await nuevoPedido();
  await db.modificar(revision, (x) => ({ ...x, pago: { ...x.pago, estado: 'revision' } }));
  const { crearPedido } = await import('../api/_lib/pedidos.mjs');
  const sinpe = (await crearPedido({ idioma: 'es', condiciones: '2026-12', diseno: 'ocasion-especial', servicios: [{ id: 'relajante-80', cantidad: 1 }], para: 'Ana', de: 'Luis', mensaje: '',
    comprador: { nombre: 'Luis', correo: 'luis@example.com', telefono: '88888888' }, destinatario: { correo: '' } })).id;
  // Pedido antiguo: sin `metodo`, como los SINPE de antes de ONVO.
  await db.modificar(sinpe, (x) => { const { metodo, ...resto } = x; return resto; });
  await entrarAlPanel();
  const esperado = {
    [disputa]: ['morado', 'Pago en disputa'], [perdida]: ['morado', 'Disputa perdida'], [reembolso]: ['azul', 'Pago reembolsado'],
    [parcial]: ['azul', 'Reembolso parcial'], [duplicado]: ['amarillo', 'Pago confirmado por ONVO · requiere revisión'],
    [procesando]: ['naranja', 'Pago en proceso'], [rechazado]: ['rojo', 'Pago rechazado'], [revision]: ['amarillo', 'Requiere revisión'],
    [sinpe]: ['naranja', 'Pendiente de confirmar el SINPE'],
  };
  for (const [id, [tono, titulo]] of Object.entries(esperado)) {
    const v = await vista(id, 'conciliar');
    assert.equal(v.pago.tono, tono, id + ' ' + titulo);
    assert.equal(v.chipPago, titulo);
  }
  for (const [id, texto] of [[reembolso, 'Bloqueada'], [perdida, 'Bloqueada'], [disputa, 'Suspendida'], [parcial, 'Suspendida'], [duplicado, 'Activa']]) {
    const v = await vista(id, 'pdf');
    assert.equal(v.tarjeta.texto, texto);
    assert.equal(v.botones.some((b) => b.startsWith('reenviar')), texto === 'Activa', 'no se reenvía un certificado retenido');
    assert.equal(v.botones.some((b) => b.startsWith('autorizar_canje')), id === parcial, 'solo el reembolso parcial admite revisión');
  }
  // Consultar el código en el mostrador avisa; tras la revisión del spa vuelve a estar activa.
  const codigo = (await db.obtener(parcial)).codigo;
  await db.modificar(parcial, (x) => ({ ...x, modo: 'live' })); // los códigos de prueba tienen su propio aviso
  await js(`document.getElementById('codigo').value = '${codigo}'; document.getElementById('consultar').click(); 1`);
  await hasta(`/SUSPENDIDA, no se puede usar: hubo un reembolso parcial/.test(document.getElementById('resultado-codigo').textContent)`);
  await pulsar(parcial, 'autorizar_canje');
  await hasta(`/Revisión guardada/.test(document.getElementById('msg').textContent)`);
  assert.equal((await vista(parcial, 'pdf')).tarjeta.texto, 'Activa');
  assert.match((await vista(rechazado, 'conciliar')).pago.texto, /Motivo: Fondos insuficientes/);
  const vs = await vista(sinpe, 'confirmar');
  assert.ok(vs.botones.includes('confirmar:b-verde:Confirmar pago y enviar tarjeta'), 'SINPE conserva su confirmación manual');
  assert.ok(!vs.botones.some((b) => b.startsWith('conciliar')), 'SINPE no tiene botón de ONVO');
  // Confirmar el SINPE desde el panel sigue funcionando y pasa a verde.
  await pulsar(sinpe, 'confirmar', 1);
  await hasta(`/Listo: tarjeta HP-/.test(document.getElementById('msg').textContent)`);
  const ok = await vista(sinpe, 'pdf');
  assert.equal(ok.pago.tono, 'verde');
  assert.equal(ok.chipPago, 'Pago SINPE confirmado');
  assert.match(ok.pago.texto, /Confirmado: /);
  assert.doesNotMatch(ok.pago.texto, /ONVO/);
});

test('panel (navegador): el ojo muestra y oculta la contraseña, en celular y computadora, sin enviar el formulario', { skip: omitir }, async () => {
  const estado = () => js(`(() => { const c = document.getElementById('clave'), b = document.getElementById('ver-clave'), r = b.getBoundingClientRect(), k = c.getBoundingClientRect(), v = (s) => getComputedStyle(b.querySelector(s)).display !== 'none';
    return { tipo: c.type, valor: c.value, abierto: v('.abierto'), tachado: v('.tachado'), etiqueta: b.getAttribute('aria-label'), x: r.left + r.width / 2, y: r.top + r.height / 2, ancho: r.width, alto: r.height,
      derecha: Math.round(k.right - r.right), dentro: r.top >= k.top && r.bottom <= k.bottom, foco: document.activeElement === c, cursor: c.selectionStart,
      sigueEnLogin: document.getElementById('app').hidden, error: document.getElementById('login-error').textContent, desborde: document.documentElement.scrollWidth - innerWidth, entrar: document.querySelector('#login .b-oro').textContent }; })()`);
  try {
    for (const ancho of [320, 390, 1280]) {
      const movil = ancho < 800;
      await cdp('Emulation.setDeviceMetricsOverride', { width: ancho, height: 844, deviceScaleFactor: 2, mobile: movil });
      await cdp('Emulation.setTouchEmulationEnabled', { enabled: movil });
      await js(`sessionStorage.clear(); 1`); // sin la sesión de la prueba anterior
      await cdp('Page.navigate', { url: 'about:blank' });
      await hasta(`location.href === 'about:blank'`);
      await cdp('Page.navigate', { url: `http://localhost:${PUERTO}/tarjetas-de-regalo/panel/` });
      await hasta(`document.readyState === 'complete' && !!document.getElementById('ver-clave')`);
      await js(`document.getElementById('clave').focus(); 1`);
      const pulsarOjo = async ({ x, y }) => {
        if (movil) { await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); }
        else for (const type of ['mousePressed', 'mouseReleased']) await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
      };
      await cdp('Input.insertText', { text: 'clave-de-prue' });
      let v = await estado();
      assert.deepEqual([v.tipo, v.abierto, v.tachado, v.etiqueta], ['password', true, false, 'Mostrar contraseña'], 'oculta por defecto');
      assert.ok(v.derecha >= 0 && v.derecha <= 2 && v.dentro, 'el ojo va dentro del campo, a la derecha');
      assert.ok(v.ancho >= 40 && v.alto >= 38, `fácil de tocar (${v.ancho}x${v.alto})`);
      assert.ok(v.desborde <= 0);
      await foto(`login-${ancho}-oculta`);
      await pulsarOjo(v);
      await hasta(`document.getElementById('clave').type === 'text'`);
      await cdp('Input.insertText', { text: 'ba' }); // se sigue escribiendo sin volver a tocar el campo
      v = await estado();
      assert.deepEqual([v.valor, v.abierto, v.tachado, v.etiqueta, v.foco, v.cursor], ['clave-de-prueba', false, true, 'Ocultar contraseña', true, 15]);
      await foto(`login-${ancho}-visible`);
      await pulsarOjo(v);
      await hasta(`document.getElementById('clave').type === 'password'`);
      v = await estado();
      assert.deepEqual([v.valor, v.abierto, v.tachado, v.sigueEnLogin, v.error], ['clave-de-prueba', true, false, true, ''], 'el ojo no envía el formulario');
      // Entrar con la contraseña a la vista: funciona igual y queda oculta también al salir.
      await pulsarOjo(v);
      await hasta(`document.getElementById('clave').type === 'text'`);
      await cdp('Input.insertText', { text: '-123' });
      for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined });
      await hasta(`!document.getElementById('app').hidden`);
      await js(`document.getElementById('salir').click(); 1`);
      v = await estado();
      assert.deepEqual([v.tipo, v.abierto, v.sigueEnLogin, v.entrar], ['password', true, true, 'Entrar']);
    }
  } finally {
    await cdp('Emulation.setTouchEmulationEnabled', { enabled: false });
    await cdp('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  }
});
