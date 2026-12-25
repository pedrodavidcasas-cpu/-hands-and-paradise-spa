// Cifras de ventas y búsqueda de pedidos del panel: cálculo con todos los estados de pago y uso en un navegador real.
// Datos ficticios en una carpeta temporal; ONVO y Resend simulados. CAPTURAS=<carpeta> guarda imágenes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crearSimuladores } from './simuladores.mjs';
import { cifras, rango, diaCR, LIMITE } from '../tarjetas-de-regalo/panel/ventas.mjs';

const NAVEGADOR = [process.env.NAVEGADOR, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((r) => r && existsSync(r));
const omitir = NAVEGADOR ? false : 'no hay Edge ni Chrome instalado';
const PUERTO = 5100 + Math.floor(Math.random() * 800);
const PUERTO_CDP = 9820 + Math.floor(Math.random() * 150);
const fetchReal = globalThis.fetch; // para hablar con el navegador (los simuladores bloquean el resto)
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

const dir = mkdtempSync(join(tmpdir(), 'hp-ventas-'));
const perfil = mkdtempSync(join(tmpdir(), 'hp-nav5-'));
Object.assign(process.env, {
  CERT_DATOS_DIR: dir, RESEND_API_KEY: 're_simulado', CERT_CLAVE_ADMIN: 'clave-de-prueba-123', ONVO_PAYMENTS_ENABLED: 'true', ONVO_MODE: 'test',
  ONVO_SECRET_KEY: 'onvo_test_secret_key_simulada', ONVO_WEBHOOK_SECRET: 'whsec_simulado', ONVO_CORREO_PRUEBAS: 'pruebas@example.com', PORT: String(PUERTO),
});
for (const k of ['VERCEL_ENV', 'VERCEL_URL', 'VERCEL_BRANCH_URL', 'SITIO_URL', 'KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL', 'CERTIFICADOS_SPA_KV_REST_API_URL', 'PREVIEW_KV_REST_API_URL']) delete process.env[k];

let sim, db, nav, ws, servidor;
const pend = new Map(); let n = 0;
const cdp = (method, params = {}) => new Promise((r) => { const id = ++n; pend.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const js = async (expr) => { const r = await cdp('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
async function hasta(expr, ms = 8000) { const fin = Date.now() + ms; let v; while (Date.now() < fin) { v = await js(expr); if (v) return v; await espera(50); } throw new Error('No se cumplió a tiempo: ' + expr); }

before(async () => {
  if (omitir) return;
  sim = crearSimuladores();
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

// Pedidos ficticios de todos los estados, tal como los guarda el servidor. ONVO informa en céntimos.
const DIA = 864e5, hoy = new Date(diaCR(Date.now()) + 'T18:00:00Z').getTime(); // mediodía en Costa Rica
const iso = (dias) => new Date(hoy - dias * DIA).toISOString();
let k = 0;
const pedido = (id, x = {}) => {
  const base = { id, creado: iso(x.dias ?? 0), idioma: 'es', diseno: 'cumpleanos', para: 'Ana', de: 'Luis', mensaje: '', serviciosTexto: 'x', total: 28250, estado: 'pendiente', metodo: 'sinpe',
    servicios: [{ id: 'relajante-50', nombre: 'Masaje Relajante (50 min)', nombreEs: 'Masaje Relajante (50 min)', precio: 28250, cantidad: 1 }],
    comprador: { nombre: 'José Núñez', correo: `persona${++k}@example.com`, telefono: '+50688887777' }, destinatario: { correo: null } };
  const { dias, venta, ...resto } = x;
  const p = { ...base, ...resto };
  if (venta !== undefined) Object.assign(p, { estado: x.estado || 'pagado', pagadoEn: iso(venta), codigo: 'HP-' + id, vence: x.vence || '2099-01-01' });
  if (p.metodo === 'tarjeta') Object.assign(p, { modo: p.modo || 'live', ref: 'r'.repeat(20) + id, pago: { proveedor: 'onvo', estado: 'pendiente', intentos: [], monto: p.total * 100, ...(venta !== undefined ? { estado: 'pagado', paymentIntentId: 'pi_' + id } : {}), ...(x.pago || {}) } });
  return p;
};
const facial = [{ id: 'limpieza', nombre: 'Deep Cleansing Facial', nombreEs: 'Limpieza Profunda', precio: 25000, cantidad: 1 }];
const PEDIDOS = [
  pedido('PSINP1', { venta: 0 }),
  pedido('PSINP2', { venta: 3, dias: 4, estado: 'canjeado', canjeadoEn: iso(1), total: 25000, servicios: facial }),
  pedido('PONVO1', { metodo: 'tarjeta', venta: 2, dias: 2, total: 60000 }),
  pedido('PTOTAL', { metodo: 'tarjeta', venta: 40, dias: 40, total: 50000, reembolsos: { a: { id: 'a', status: 'succeeded', amount: 5000000, paymentIntentId: 'pi_PTOTAL' } } }),
  pedido('PPARCI', { metodo: 'tarjeta', venta: 5, dias: 5, total: 40000, reembolsos: { a: { id: 'a', status: 'succeeded', amount: 1000000, paymentIntentId: 'pi_PPARCI' }, b: { id: 'b', status: 'failed', amount: 500000, paymentIntentId: 'pi_PPARCI' } } }),
  pedido('PDISPU', { metodo: 'tarjeta', venta: 1, dias: 1, total: 33900, disputas: { d: { id: 'd', status: 'needs_response', amount: 3390000, paymentIntentId: 'pi_PDISPU' } } }),
  pedido('PVENCI', { venta: 50, dias: 50, vence: '2020-01-01', total: 16950 }),
  pedido('PPEND1', { dias: 5, comprador: { nombre: 'María Ureña', correo: 'maria@example.com', telefono: '6001-2233' } }),
  pedido('PPEND2', { total: 90000 }),
  pedido('PABAND', { metodo: 'tarjeta', total: 75000 }),
  pedido('PFALLO', { metodo: 'tarjeta', total: 75000, pago: { estado: 'fallido' } }),
  pedido('PREVIS', { metodo: 'tarjeta', total: 75000, pago: { estado: 'revision' } }),
  pedido('PCANCE', { estado: 'cancelado', canceladoEn: iso(0), total: 75000 }),
  pedido('TPRUEB', { metodo: 'tarjeta', modo: 'test', venta: 0, total: 90000 }),
  pedido('PROTO0', { total: null }), // pedido defectuoso sin importe: nunca suma
];
const comoPanel = async () => {
  const { GET } = await import('../api/certificados/admin.mjs');
  const r = await GET(new Request('http://localhost/api/certificados/admin', { headers: { 'x-clave': 'clave-de-prueba-123' } }));
  return (await r.json()).pedidos;
};

test('ventas: bruto, reembolsos, disputas y pendientes separados; las pruebas y lo no pagado nunca cuentan', { skip: omitir }, async () => {
  for (const p of PEDIDOS) await db.crear(p);
  const c = cifras(await comoPanel());
  const bruto = 28250 + 25000 + 60000 + 50000 + 40000 + 33900 + 16950;
  assert.deepEqual([c.ventas, c.bruto, c.reembolsado, c.despues, c.promedio], [7, bruto, 60000, bruto - 60000, Math.round(bruto / 7)]);
  assert.deepEqual([c.conReembolso, c.reembolsoSinImporte, c.disputas, c.disputasPerdidas.n], [2, 0, { n: 1, total: 33900 }, 0]);
  assert.deepEqual(c.metodos, { sinpe: { n: 3, total: 70200 }, tarjeta: { n: 4, total: 183900 } });
  assert.equal(c.metodos.sinpe.total + c.metodos.tarjeta.total, c.bruto);
  assert.deepEqual(c.tarjetas, { usadas: 1, porUsar: 2, vencidas: 1, retenidas: 3 });
  assert.deepEqual([c.sinpePendiente, c.enLineaPendiente, c.fallidos, c.revision, c.cancelados].map((g) => [g.n, g.total]), [[3, 118250], [1, 75000], [1, 75000], [1, 75000], [1, 75000]]);
  assert.deepEqual(c.servicios, [['Masaje Relajante (50 min)', 6], ['Limpieza Profunda', 1]]);
  assert.equal(c.pruebas, 1);
});

test('ventas: periodos por fecha de pago en hora de Costa Rica y filtro por método', { skip: omitir }, async () => {
  const ps = await comoPanel(), de = (p, m) => { const [desde, hasta] = rango(p); return cifras(ps, { desde, hasta, metodo: m }); };
  assert.deepEqual([de('hoy').ventas, de('hoy').bruto], [1, 28250]);
  assert.equal(de('semana').ventas, 5);
  assert.deepEqual([de('semana', 'sinpe').ventas, de('semana', 'tarjeta').ventas], [2, 3]);
  assert.equal(cifras([]).promedio, null);
  // 23:30 del 31 de enero en Costa Rica ya es 1 de febrero en UTC.
  const borde = Date.parse('2026-02-01T05:30:00Z');
  assert.equal(diaCR(borde), '2026-01-31');
  assert.deepEqual(rango('mes', borde), ['2026-01-01', '2026-01-31']);
  assert.deepEqual(rango('semana', borde), ['2026-01-25', '2026-01-31']);
  // Reembolso sin importe informado: se avisa, no se inventa.
  const raro = { ...ps.find((p) => p.id === 'PONVO1'), estadoPago: 'reembolsado' };
  assert.deepEqual([cifras([raro]).reembolsado, cifras([raro]).reembolsoSinImporte], [0, 1]);
});

test('panel: sin la clave no se entregan pedidos y el módulo de ventas no contiene datos', { skip: omitir }, async () => {
  const { GET } = await import('../api/certificados/admin.mjs');
  for (const h of [{}, { 'x-clave': 'otra' }]) {
    const r = await GET(new Request('http://localhost/api/certificados/admin', { headers: { ...h, 'x-forwarded-for': '10.7.7.7' } }));
    assert.equal(r.status, 401);
    assert.doesNotMatch(await r.text(), /PSINP1|example\.com/);
  }
  await cdp('Page.navigate', { url: `http://localhost:${PUERTO}/tarjetas-de-regalo/panel/` });
  await hasta(`document.readyState === 'complete' && !!document.getElementById('clave')`);
  assert.deepEqual(await js(`[document.getElementById('app').hidden, document.getElementById('v-cifras').textContent, document.getElementById('lista').textContent]`), [true, '', '']);
});

test('panel (navegador): ventas, pendientes de SINPE, búsqueda, antigüedad y orden, sin escribir nada en la base', { skip: omitir }, async () => {
  const antes = JSON.stringify(await db.listar());
  await entrarAlPanel();
  await hasta(`document.getElementById('v-cifras').textContent.includes('Ventas confirmadas')`);
  const ids = () => js(`[...document.querySelectorAll('#lista .pedido')].map((e) => e.dataset.id)`);
  const valor = (id, v, e = 'change') => js(`(() => { const x = document.getElementById('${id}'); x.value = '${v}'; x.dispatchEvent(new Event('${e}', { bubbles: true })); return 1; })()`);
  assert.equal(await js(`document.getElementById('ventas').open`), false, 'plegado: lo primero siguen siendo los pedidos');
  await js(`document.querySelector('#ventas summary').click(); document.querySelector('[data-v=todo]').click(); 1`);
  const t = await js(`document.getElementById('v-cifras').innerText`);
  for (const x of ['₡254.100', '−₡60.000', '₡194.100', 'No es la ganancia', 'SINPE por confirmar', 'Compras de prueba, no incluidas: 1']) assert.ok(t.includes(x), x + '\n' + t);
  assert.match(await js(`document.getElementById('sinpe-pendiente').innerText`), /SINPE por confirmar: 3 · ₡118\.250 · el más antiguo, hace [45] días/);
  await foto('panel-ventas-390');
  for (const [q, r] of [['urena', ['PPEND1']], ['60012233', ['PPEND1']], ['hp-psinp2', ['PSINP2']], ['pi_PONVO1', ['PONVO1']], ['MARIA@', ['PPEND1']], ['zzz', []]]) { await valor('f-texto', q, 'input'); assert.deepEqual(await ids(), r, q); }
  await valor('f-texto', '', 'input');
  await js(`document.getElementById('ver-sinpe').click(); 1`);
  assert.deepEqual(new Set(await ids()), new Set(['PPEND1', 'PPEND2', 'PROTO0']));
  assert.equal((await ids())[0], 'PPEND1', 'el más antiguo, primero');
  assert.match(await js(`document.querySelector('[data-id=PPEND1]').innerText`), /hace [45] días/);
  await foto('panel-sinpe-390');
  await valor('f-edad', '3');
  assert.deepEqual(await ids(), ['PPEND1']);
  await valor('f-edad', ''); await valor('f-metodo', ''); await valor('f-orden', 'importe');
  await js(`document.querySelector('[data-f=todos]').click(); 1`);
  assert.equal(await js(`document.querySelectorAll('#lista .pedido').length`), PEDIDOS.length);
  await valor('f-servicio', 'limpieza');
  assert.deepEqual(await ids(), ['PSINP2']);
  for (const w of [320, 390, 768, 1440]) {
    await cdp('Emulation.setDeviceMetricsOverride', { width: w, height: 900, deviceScaleFactor: 1, mobile: w < 700 });
    await espera(80);
    assert.ok(await js(`document.documentElement.scrollWidth <= document.documentElement.clientWidth`), 'se desborda a ' + w);
    if (w === 1440) await foto('panel-ventas-1440');
  }
  assert.equal(JSON.stringify(await db.listar()), antes);
  assert.ok(LIMITE === 200);
});
