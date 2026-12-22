// Prueba del panel en un navegador real (Edge o Chrome sin ventana, por CDP), con ONVO y Resend simulados.
// Comprueba lo que ve la persona: indicador de carga, botones desactivados, mensaje visible,
// pedido actualizado y que verificar un pago ya confirmado no crea código, cobro ni correos.
// Si no hay Edge/Chrome instalado (o NAVEGADOR no apunta a uno), se omite.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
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
    idioma: 'es', diseno: 'ocasion-especial', servicios: [{ id: 'relajante-80', cantidad: 1 }], para: 'Ana', de: 'Luis', mensaje: '',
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
    resultado: a && a.querySelector('.res') ? a.querySelector('.res').textContent : null, chipPago: a && a.querySelector('.chip[class*="p-"]').textContent };
})()`);
const termino = (id, accion) => hasta(`(() => { const b = document.querySelector('[data-id="${id}"] [data-a=${accion}]'); return b && !b.disabled && !!document.querySelector('[data-id="${id}"] .res'); })()`);

test('panel (navegador): «Verificar pago con ONVO» en un pago YA confirmado muestra carga y un mensaje visible, sin duplicar nada', { skip: omitir }, async () => {
  const id = await nuevoPedido({ pagado: true });
  const { conciliarPedido } = await import('../api/_lib/pagos-tarjetas.mjs');
  await conciliarPedido(id); // la tarjeta ya se emitió (como con el webhook en la prueba real)
  const antes = await db.obtener(id);
  const correos = sim.correo.enviados.length, creaciones = sim.onvo.creaciones.length;
  await entrarAlPanel();
  consultasOnvo = 0;
  await pulsar(id, 'conciliar');
  const durante = await vista(id, 'conciliar');
  assert.equal(durante.cargando, true, 'muestra el indicador de carga');
  assert.equal(durante.textoBoton, 'Verificando con ONVO…');
  assert.equal(durante.todosDesactivados, true, 'los botones del pedido quedan desactivados');
  await termino(id, 'conciliar');
  const fin = await vista(id, 'conciliar');
  assert.equal(fin.aviso.tipo, 'ok');
  assert.equal(fin.aviso.enPantalla, true, 'el mensaje se ve aunque el pedido esté abajo en la lista');
  assert.match(fin.aviso.texto, new RegExp(`ya estaba confirmado \\(tarjeta ${antes.codigo}\\)`));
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
  assert.equal((await vista(id, 'conciliar')).chipPago, 'Pendiente de pago');
  await pulsar(id, 'conciliar');
  await termino(id, 'conciliar');
  const fin = await vista(id, 'conciliar');
  const p = await db.obtener(id);
  assert.equal(fin.chipPago, 'Pagado', 'el estado se actualiza solo');
  assert.equal(fin.aviso.tipo, 'ok');
  assert.match(fin.aviso.texto, new RegExp(`Tarjeta ${p.codigo} creada y enviada por correo`));
  assert.equal(fin.aviso.enPantalla, true);
  assert.equal(sim.correo.enviados.length - correos, 2, 'comprador + aviso al spa, una sola vez');
  assert.ok(await js(`document.querySelector('[data-id="${id}"] .det').textContent.includes('${p.codigo}')`), 'el código aparece en el pedido');
});

test('panel (navegador): sin pago y con ONVO caído muestra el estado o el error, y el botón se puede volver a usar', { skip: omitir }, async () => {
  const sinPago = await nuevoPedido();
  await entrarAlPanel();
  await pulsar(sinPago, 'conciliar', 1);
  await termino(sinPago, 'conciliar');
  let v = await vista(sinPago, 'conciliar');
  assert.equal(v.aviso.tipo, 'info');
  assert.match(v.aviso.texto, /todavía no registra un pago/);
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
  await hasta(`/cancelado/.test(document.getElementById('msg').textContent)`);
  v = await vista(cancelable, 'cancelar');
  assert.equal(v.chipPago, 'Cancelado');
  await js(`document.getElementById('recargar').click(); 1`);
  await hasta(`document.getElementById('msg').textContent === 'Lista actualizada.'`);
});
