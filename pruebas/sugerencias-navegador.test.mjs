// Sugerencias, cambio de duración y resumen (fase 2) en un navegador real, hasta el pedido que recibe el servidor. ONVO y Resend simulados. CAPTURAS=<carpeta> guarda imágenes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crearSimuladores } from './simuladores.mjs';

const NAVEGADOR = [process.env.NAVEGADOR, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((r) => r && existsSync(r));
const omitir = NAVEGADOR ? false : 'no hay Edge ni Chrome instalado';
const PUERTO = 6100 + Math.floor(Math.random() * 800);
const PUERTO_CDP = 9000 + Math.floor(Math.random() * 180);
const fetchReal = globalThis.fetch;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), 'hp-sug-'));
const perfil = mkdtempSync(join(tmpdir(), 'hp-nav4-'));
Object.assign(process.env, {
  CERT_DATOS_DIR: dir, RESEND_API_KEY: 're_simulado', CERT_CLAVE_ADMIN: 'clave-de-prueba-123', ONVO_PAYMENTS_ENABLED: 'true', ONVO_MODE: 'test',
  ONVO_SECRET_KEY: 'onvo_test_secret_key_simulada', ONVO_WEBHOOK_SECRET: 'whsec_simulado', ONVO_CORREO_PRUEBAS: 'pruebas@example.com', PORT: String(PUERTO),
});
for (const k of ['VERCEL_ENV', 'VERCEL_URL', 'VERCEL_BRANCH_URL', 'SITIO_URL', 'KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL', 'CERTIFICADOS_SPA_KV_REST_API_URL', 'PREVIEW_KV_REST_API_URL']) delete process.env[k];

let sim, nav, ws, servidor, n = 0;
const pend = new Map();
const cdp = (method, params = {}) => new Promise((r) => { const id = ++n; pend.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const js = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
async function hasta(expr, ms = 10000) { const fin = Date.now() + ms; while (Date.now() < fin) { const v = await js(expr).catch(() => null); if (v) return v; await espera(50); } throw new Error('No se cumplió a tiempo: ' + expr); }

before(async () => {
  if (omitir) return;
  sim = crearSimuladores();
  ({ servidor } = await import('../dev/servidor.mjs'));
  nav = spawn(NAVEGADOR, ['--headless=new', `--remote-debugging-port=${PUERTO_CDP}`, '--user-data-dir=' + perfil, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  let lista;
  for (let i = 0; i < 80 && !lista; i++) { try { lista = (await (await fetchReal(`http://127.0.0.1:${PUERTO_CDP}/json`)).json()).find((t) => t.type === 'page'); } catch {} if (!lista) await espera(150); }
  ws = new WebSocket(lista.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.id && pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } });
  await cdp('Page.enable');
});
after(async () => {
  try { ws && ws.close(); } catch {}
  if (nav) nav.kill();
  if (servidor) await new Promise((r) => servidor.close(r));
  if (sim) sim.restaurar();
  await espera(300);
  for (const d of [dir, perfil]) try { rmSync(d, { recursive: true, force: true }); } catch {}
});


const BASE = `http://localhost:${PUERTO}`;
async function ir(ruta, ancho = 390, listo = `document.documentElement.dataset.experiencia === 'lista' && document.documentElement.dataset.sugerencias === 'listas'`) {
  await cdp('Emulation.setDeviceMetricsOverride', { width: ancho, height: 844, deviceScaleFactor: 2, mobile: ancho < 800 });
  await cdp('Page.navigate', { url: 'about:blank' });
  await cdp('Page.navigate', { url: BASE + ruta });
  await hasta(`location.href.startsWith('${BASE}') && document.readyState === 'complete' && ${listo}`, 15000);
}
async function foto(nombre, completa = true) {
  if (!process.env.CAPTURAS) return;
  const c = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: completa });
  writeFileSync(join(process.env.CAPTURAS, nombre + '.png'), Buffer.from(c.result.data, 'base64'));
}
const poner = (campos) => js(`(() => { for (const [id, v] of Object.entries(${JSON.stringify(campos)})) { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
const pedidos = () => (existsSync(join(dir, 'certificados.json')) ? Object.keys(JSON.parse(readFileSync(join(dir, 'certificados.json'), 'utf8')).pedidos || {}).length : 0);
const ESTADO = `(() => ({ idioma: document.documentElement.lang, diseno: document.querySelector('.diseno[aria-pressed=true]').dataset.id,
  resumen: [...document.querySelectorAll('#lista-resumen li')].map((l) => l.children[0].textContent), total: document.getElementById('total').textContent.replace(/\\D/g, ''),
  metodo: document.querySelector('input[name=metodo]:checked').value,
  campos: Object.fromEntries(['para', 'de', 'mensaje', 'c-nombre', 'c-correo', 'c-tel', 'd-correo'].map((i) => [i, document.getElementById(i).value])) }))()`;
const cambiarIdioma = async (a) => { await js(`document.getElementById('cambiar-idioma').click()`); await hasta(`document.documentElement.lang === '${a}' && document.documentElement.dataset.experiencia === 'lista' && document.documentElement.dataset.sugerencias === 'listas'`, 15000); };
const PAG = { es: '/tarjetas-de-regalo/', en: '/en/gift-cards/' };

const VISTA = `(() => { const v = (e) => !!e && e.offsetParent !== null, x = (s) => [...document.querySelectorAll(s)].filter(v);
  return { elegidos: [...document.querySelectorAll('#servicios input:checked')].map((i) => i.value).sort(), resumen: x('#lista-resumen li[data-id]').map((l) => l.dataset.id),
    total: +document.getElementById('total').textContent.replace(/\\D/g, ''), sugeridos: x('#sug-lista .sug-boton').map((b) => b.dataset.id), duracion: x('#sug-duracion .duracion').map((d) => d.textContent),
    recap: document.getElementById('recap').textContent, aviso: document.getElementById('sugerencias-aviso').textContent, muestra: document.getElementById('lienzo').getAttribute('aria-label') }; })()`;
const marcar = (id) => js(`document.querySelector('#servicios input[value="${id}"]').click()`);
const pulsar = (sel) => js(`document.querySelector('${sel}').click()`);
const precio = async (...ids) => { const { POR_ID } = await import('../api/_lib/catalogo.mjs'); return ids.reduce((t, i) => t + POR_ID[i].precio, 0); };
const pixeles = () => js(`(() => { const d = document.getElementById('lienzo').getContext('2d').getImageData(0, 0, 1672, 941).data; let h = 0; for (let i = 0; i < d.length; i += 4) h = (h * 31 + d[i] + d[i + 1] + d[i + 2]) | 0; return h; })()`);

for (const i of ['es', 'en']) {
  test(`sugerencias (${i}): se adaptan a lo elegido, se agregan y se quitan, y nunca se marcan solas`, { skip: omitir }, async () => {
    await ir(PAG[i]);
    let v = await js(VISTA);
    assert.deepEqual([v.elegidos, v.sugeridos, v.duracion, v.recap], [[], [], [], ''], 'sin servicios no se sugiere nada');
    await js(`document.querySelector('.diseno[data-id^=dia-de-la-madre]').click()`); // sin depender de la temporada
    await poner({ para: 'Ana', de: 'Luis', mensaje: 'Con cariño', 'c-nombre': 'Luis' });
    await marcar('relajante-50');
    await espera(200);
    v = await js(VISTA);
    assert.deepEqual([v.elegidos, v.sugeridos, v.total], [['relajante-50'], ['reflexologia-25'], 28250]);
    assert.match(v.duracion[0], i === 'es' ? /«Masaje Relajante \(50 min\)» por «Masaje Relajante \(80 min\)» por ₡11\.250 adicionales/ : /“Relaxing Massage \(50 min\)” to “Relaxing Massage \(80 min\)” for an additional ₡11,250/);
    await js(`document.getElementById('sugerencias').scrollIntoView({ block: 'center' })`);
    await hasta(`[...document.querySelectorAll('.sugerencia img')].every((x) => x.complete && x.naturalWidth > 0)`);
    await foto(`sug-${i}-390`);
    const antes = await pixeles();
    await pulsar('#sug-lista .sug-boton[data-id=reflexologia-25]');
    await espera(250);
    v = await js(VISTA);
    assert.deepEqual([v.elegidos, v.resumen, v.sugeridos, v.total], [['reflexologia-25', 'relajante-50'], ['relajante-50', 'reflexologia-25'], [], await precio('relajante-50', 'reflexologia-25')]);
    assert.match(v.aviso, i === 'es' ? /Agregaste «Reflexología Podal \(25 min\)»\. Total: ₡45\.200/ : /You added “Foot Reflexology \(25 min\)”\. Total: ₡45,200/);
    assert.equal(await js(`document.activeElement.id`), 'sugerencias-aviso');
    assert.match(v.muestra, i === 'es' ? /Reflexología Podal/ : /Foot Reflexology/);
    assert.notEqual(await pixeles(), antes, 'la vista previa cambió');
    assert.match(v.recap, i === 'es' ? /^2 servicios · ₡45\.200 · SINPE Móvil$/ : /^2 services · ₡45,200 · SINPE Móvil$/);
    await foto(`sug-agregado-${i}-390`);
    // Quitar desde el resumen, y volver a agregar y quitar desde el aviso.
    await pulsar('#lista-resumen li[data-id=reflexologia-25] .quitar');
    await espera(100);
    v = await js(VISTA);
    assert.deepEqual([v.elegidos, v.sugeridos, v.total], [['relajante-50'], ['reflexologia-25'], 28250]);
    await pulsar('#sug-lista .sug-boton[data-id=reflexologia-25]');
    await pulsar('#sugerencias-aviso .quitar');
    await espera(100);
    v = await js(VISTA);
    assert.deepEqual([v.elegidos, v.total], [['relajante-50'], 28250]);
    // Un servicio sin sugerencias las apaga; al quitarlo, vuelven. Los datos escritos siguen ahí.
    await marcar('drenaje-80');
    assert.deepEqual((await js(VISTA)).sugeridos, []);
    assert.equal(await js(`document.getElementById('sugerencias').offsetParent`), null);
    await marcar('drenaje-80');
    assert.deepEqual((await js(VISTA)).sugeridos, ['reflexologia-25']);
    assert.deepEqual((await js(ESTADO)).campos.mensaje, 'Con cariño');
    assert.equal(pedidos(), 0);
  });

  test(`mayor duración (${i}): sustituye sin sumar las dos, respeta el orden y permite volver`, { skip: omitir }, async () => {
    await ir(PAG[i]);
    await js(`document.querySelector('.diseno[data-id^=dia-de-la-madre]').click()`); // el campo más ancho: caben los tres
    for (const s of ['relajante-50', 'limpieza', 'reflexologia-25']) await marcar(s);
    await espera(200);
    let v = await js(VISTA);
    assert.deepEqual([v.sugeridos, v.duracion.length], [[], 1], 'tarjeta llena: no se sugiere añadir más, pero sí cambiar');
    await pulsar('#sug-duracion .sug-boton');
    await espera(200);
    v = await js(VISTA);
    assert.deepEqual([v.resumen, v.total], [['relajante-80', 'limpieza', 'reflexologia-25'], await precio('relajante-80', 'limpieza', 'reflexologia-25')]);
    assert.match(v.duracion[0], i === 'es' ? /versión de 80 min.*volver a «Masaje Relajante \(50 min\)» \(₡11\.250 menos\)/ : /80-min version.*back to “Relaxing Massage \(50 min\)” \(₡11,250 less\)/);
    // Cambio de idioma: misma selección, mismo orden, y se puede volver.
    const otro = i === 'es' ? 'en' : 'es';
    await cambiarIdioma(otro);
    await espera(200);
    v = await js(VISTA);
    assert.deepEqual([v.resumen, v.duracion.length], [['relajante-80', 'limpieza', 'reflexologia-25'], 1]);
    await pulsar('#sug-duracion .sug-boton');
    await espera(200);
    v = await js(VISTA);
    assert.deepEqual([v.resumen, v.total], [['relajante-50', 'limpieza', 'reflexologia-25'], await precio('relajante-50', 'limpieza', 'reflexologia-25')]);
    // Quien elige directamente la mayor duración no ve ninguna oferta.
    await ir(PAG[i]);
    await marcar('piedras-80');
    assert.deepEqual((await js(VISTA)).duracion, []);
    assert.equal(pedidos(), 0);
  });
}

test('sugerencias: solo se ofrece lo que cabe impreso en el diseño elegido', { skip: omitir }, async () => {
  await ir('/tarjetas-de-regalo/');
  const r = await js(`(async () => { const { complementos } = await import('/certificados/js/recomendaciones.mjs'); const cat = await (await fetch('/api/certificados/catalogo?idioma=es')).json(); let menos = 0;
    const malos = [], libre = (ms) => new Promise((ok) => setTimeout(ok, ms)), im = (id) => document.querySelector('#servicios input[value="' + id + '"]');
    for (const d of document.querySelectorAll('.diseno')) { d.click(); await Object.assign(new Image(), { src: cat.disenos.find((x) => x.id === d.dataset.id).imagen }).decode();
      for (const s of ['terapeutico-80', 'deportivo-80', 'paquete-1', 'reflexologia-25']) { im(s).click();
        const sug = [...document.querySelectorAll('#sug-lista .sug-boton')].map((b) => b.dataset.id); if (sug.length < complementos([s], cat.servicios).length) menos++;
        for (const x of sug) { im(x).click(); await libre(20); if (document.getElementById('error').textContent) malos.push([d.dataset.id, s, x]); im(x).click(); }
        im(s).click(); await libre(5); } }
    return { malos, menos }; })()`);
  assert.deepEqual(r.malos, []);
  assert.ok(r.menos > 0, 'en los diseños estrechos se descartan combinaciones');
});

test('compra con sugerencia y mayor duración: el servidor recibe solo identificadores y cobra con su catálogo; doble clic = un pedido', { skip: omitir }, async () => {
  await ir('/tarjetas-de-regalo/');
  await js(`document.querySelector('.diseno[data-id=cumpleanos]').click()`);
  await marcar('relajante-50');
  await pulsar('#sug-duracion .sug-boton');
  await pulsar('#sug-lista .sug-boton[data-id=reflexologia-25]');
  await poner({ para: 'Ana', de: 'Luis', 'c-nombre': 'Luis', 'c-correo': 'luis@example.com', 'c-tel': '88888888' });
  await espera(200);
  // Precios manipulados en la página: no llegan al servidor ni cambian lo que se cobra.
  await js(`(() => { document.querySelectorAll('#servicios .p, #lista-resumen li span:nth-child(2), #total').forEach((e) => (e.textContent = '₡1')); window.__cuerpos = []; const f = window.fetch; window.fetch = (u, o) => { if (o && o.method === 'POST') window.__cuerpos.push([String(u), o.body]); return f(u, o); }; })()`);
  const antes = pedidos();
  await js(`(() => { const b = document.getElementById('enviar'); b.click(); b.click(); })()`);
  await hasta(`!document.getElementById('pago').classList.contains('oculto')`);
  await espera(200);
  assert.equal(pedidos(), antes + 1);
  const [[u, cuerpo], ...mas] = await js('window.__cuerpos');
  assert.equal(mas.length, 0);
  assert.match(u, /\/api\/certificados\/pedido$/);
  assert.deepEqual(JSON.parse(cuerpo).servicios, [{ id: 'relajante-80', cantidad: 1 }, { id: 'reflexologia-25', cantidad: 1 }]);
  assert.doesNotMatch(cuerpo, /precio|total/);
  assert.equal(await js(`document.getElementById('p-total').dataset.valor`), String(await precio('relajante-80', 'reflexologia-25')));
});

test('servidor: ignora precios enviados, rechaza servicios inventados y no acepta más de los permitidos', { skip: omitir }, async () => {
  const pedir = async (servicios) => { const r = await fetchReal(BASE + '/api/certificados/pedido', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.9.9.' + Math.floor(Math.random() * 250) },
    body: JSON.stringify({ idioma: 'es', condiciones: '2026-12', diseno: 'dia-de-la-madre', servicios, total: 1, para: 'Ana', de: 'Luis', mensaje: '', comprador: { nombre: 'Luis', correo: 'luis@example.com', telefono: '88888888' }, destinatario: {} }) }); return [r.status, await r.json()]; };
  const [e1, d1] = await pedir([{ id: 'relajante-80', cantidad: 1, precio: 1 }, { id: 'reflexologia-25', cantidad: 1, precio: -5000 }]);
  assert.deepEqual([e1, d1.total], [200, await precio('relajante-80', 'reflexologia-25')]);
  const n0 = pedidos();
  for (const malos of [[{ id: 'inventado' }], [{ id: 'RELAJANTE-50' }], [{ id: 'constructor' }], [{ id: '__proto__' }], [{ id: 'toString' }], [{ id: ['limpieza'] }], [{ precio: 1 }], [], [{ id: 'limpieza' }, { id: 'acne' }, { id: 'lifting' }, { id: 'relajante-50' }]]) assert.equal((await pedir(malos))[0], 400, JSON.stringify(malos));
  assert.equal(pedidos(), n0);
});

test('ahorro en el resumen: solo aparece con una composición confirmada y no toca el total (composición simulada)', { skip: omitir }, async () => {
  await ir('/tarjetas-de-regalo/');
  await marcar('paquete-1');
  assert.equal(await js(`document.querySelectorAll('.ahorro').length`), 0);
  await marcar('paquete-1');
  await js(`import('/certificados/js/recomendaciones.mjs').then((m) => { m.COMPOSICION['paquete-1'] = ['relajante-80', 'limpieza']; })`);
  await marcar('paquete-1');
  await espera(100);
  assert.equal(await js(`document.querySelector('.ahorro').textContent`), 'Ahorras ₡14.500 frente a ₡64.500 por separado');
  assert.equal((await js(VISTA)).total, 50000);
});

test('diseño: sin desplazamiento lateral, botones cómodos, etiquetas y teclado, de 320 a 1440 px', { skip: omitir }, async () => {
  for (const i of ['es', 'en']) for (const w of [320, 360, 390, 768, 1024, 1440]) {
    await ir(PAG[i], w);
    await marcar('relajante-50');
    await espera(150);
    const r = await js(`(() => { const b = [...document.querySelectorAll('#sug-duracion button, #sug-lista button, #lista-resumen .quitar')].map((e) => { const x = e.getBoundingClientRect(); return { an: x.width, al: x.height, fuera: x.left < 0 || x.right > innerWidth, nombre: e.getAttribute('aria-label') || e.textContent, foco: e.tabIndex }; });
      return { lateral: document.documentElement.scrollWidth - document.documentElement.clientWidth, b }; })()`);
    assert.ok(r.lateral <= 0, `${i} ${w}: se desborda ${r.lateral}`);
    assert.equal(r.b.length, 3, `${i} ${w}`);
    for (const x of r.b) assert.ok(x.an >= 44 && x.al >= 44 && !x.fuera && x.nombre.length > 3 && x.foco === 0, `${i} ${w} ${JSON.stringify(x)}`);
    if ([320, 768, 1440].includes(w)) await foto(`sug-${i}-${w}`);
  }
  // Con teclado: Intro sobre «Agregar».
  await js(`document.querySelector('#sug-lista .sug-boton').focus()`);
  for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
  assert.equal((await js(VISTA)).resumen.length, 2);
});
