// Paso de las condiciones anteriores (6 meses) a las nuevas (3 meses): formularios abiertos, pagos a medias y pedidos
// ya creados. La parte de navegador usa la página de PRODUCCIÓN anterior, tomada de Git, contra el servidor nuevo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crearSimuladores } from './simuladores.mjs';

const ANTERIOR = 'b3fc937'; // última versión publicada con seis meses
const git = (ruta) => { try { return execFileSync('git', ['show', `${ANTERIOR}:${ruta}`], { stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 5e7 }); } catch { return null; } };
const NAVEGADOR = [process.env.NAVEGADOR, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium'].find((r) => r && existsSync(r));
const omitir = !NAVEGADOR ? 'no hay Edge ni Chrome instalado' : !git('tarjetas-de-regalo/index.html') ? 'no está el historial de Git' : false;
const PUERTO = 7400 + Math.floor(Math.random() * 300), PUERTO_VIEJO = PUERTO + 400, PUERTO_CDP = 8300 + Math.floor(Math.random() * 300);
const dir = mkdtempSync(join(tmpdir(), 'hp-tra-')), perfil = mkdtempSync(join(tmpdir(), 'hp-nav5-'));
Object.assign(process.env, { CERT_DATOS_DIR: dir, RESEND_API_KEY: 're_simulado', CERT_CLAVE_ADMIN: 'clave-de-prueba-123', ONVO_PAYMENTS_ENABLED: 'true', ONVO_MODE: 'test',
  ONVO_SECRET_KEY: 'onvo_test_secret_key_simulada', ONVO_WEBHOOK_SECRET: 'whsec_simulado', ONVO_CORREO_PRUEBAS: 'pruebas@example.com', PORT: String(PUERTO) });
for (const k of ['VERCEL', 'VERCEL_ENV', 'VERCEL_URL', 'VERCEL_BRANCH_URL', 'SITIO_URL', 'KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL', 'CERTIFICADOS_SPA_KV_REST_API_URL', 'PREVIEW_KV_REST_API_URL']) delete process.env[k];

const fetchReal = globalThis.fetch, espera = (ms) => new Promise((r) => setTimeout(r, ms));
let sim, db, P, C, onvo, ruta = {}, servidor, viejo, nav, ws, n = 0;
const pend = new Map();
const cdp = (method, params = {}) => new Promise((r) => { const id = ++n; pend.set(id, r); ws.send(JSON.stringify({ id, method, params })); });
const js = async (e) => { const r = await cdp('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description); return r.result.result.value; };
async function hasta(e, ms = 10000) { const fin = Date.now() + ms; while (Date.now() < fin) { const v = await js(e).catch(() => null); if (v) return v; await espera(50); } throw new Error('No se cumplió a tiempo: ' + e); }

before(async () => {
  sim = crearSimuladores();
  db = await import('../api/_lib/almacen.mjs'); P = await import('../api/_lib/pedidos.mjs'); C = await import('../api/_lib/catalogo.mjs'); onvo = await import('../api/_lib/pagos/onvo.mjs');
  for (const [k, f] of [['sinpe', 'certificados/pedido'], ['tarjeta', 'pagos/tarjeta-regalo'], ['reintentar', 'pagos/reintentar'], ['webhook', 'webhooks/onvo'], ['admin', 'certificados/admin']]) ruta[k] = (await import(`../api/${f}.mjs`)).POST;
  if (omitir) return;
  ({ servidor } = await import('../dev/servidor.mjs'));
  // El sitio anterior: páginas y scripts de producción; las funciones /api son las nuevas.
  viejo = createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x').pathname;
    if (u.startsWith('/api/')) {
      const partes = []; for await (const c of req) partes.push(c);
      const r = await fetchReal(`http://localhost:${PUERTO}${req.url}`, { method: req.method, headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.7.7.7' }, body: req.method === 'GET' ? undefined : Buffer.concat(partes) });
      res.writeHead(r.status, { 'content-type': 'application/json' }).end(await r.text()); return;
    }
    const f = decodeURIComponent(u).slice(1) + (u.endsWith('/') ? 'index.html' : ''), d = git(f);
    res.writeHead(d ? 200 : 404, { 'content-type': { html: 'text/html; charset=utf-8', mjs: 'text/javascript', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' }[f.split('.').pop()] || 'application/octet-stream' }).end(d || '');
  });
  await new Promise((r) => viejo.listen(PUERTO_VIEJO, r));
  nav = spawn(NAVEGADOR, ['--headless=new', `--remote-debugging-port=${PUERTO_CDP}`, '--user-data-dir=' + perfil, '--no-first-run', 'about:blank'], { stdio: 'ignore' });
  let l;
  for (let i = 0; i < 80 && !l; i++) { try { l = (await (await fetchReal(`http://127.0.0.1:${PUERTO_CDP}/json`)).json()).find((t) => t.type === 'page'); } catch {} if (!l) await espera(150); }
  ws = new WebSocket(l.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener('open', r));
  ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (pend.has(d.id)) { pend.get(d.id)(d); pend.delete(d.id); } });
});
after(async () => {
  try { ws && ws.close(); } catch {}
  if (nav) nav.kill();
  for (const s of [viejo, servidor]) if (s) await new Promise((r) => { s.close(r); s.closeAllConnections(); });
  sim.restaurar();
  await espera(300);
  for (const d of [dir, perfil]) try { rmSync(d, { recursive: true, force: true }); } catch {}
});

const compra = (extra = {}) => ({ idioma: 'es', condiciones: '2026-12', diseno: 'dia-de-la-madre', servicios: [{ id: 'deportivo-50', cantidad: 1 }], para: 'Ana', de: 'Luis', mensaje: '',
  comprador: { nombre: 'Luis', correo: 'luis@example.com', telefono: '88888888' }, destinatario: { correo: '' }, ...extra });
const llamar = async (r, b, cab = {}) => { const x = await ruta[r](new Request('http://localhost:3000/api/x', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.5.' + Math.floor(Math.random() * 250) + '.1', ...cab }, body: typeof b === 'string' ? b : JSON.stringify(b) })); return { status: x.status, d: await x.json() }; };
const cuantos = async () => (await db.listar()).length;
const mas = (iso, m) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString().slice(0, 10); };
// Deja un pedido como lo guardaba la versión anterior: sin condiciones y con el precio de entonces.
const comoAntes = (id) => db.modificar(id, ({ condiciones, ...x }) => ({ ...x, total: 33950, servicios: [{ ...x.servicios[0], precio: 33950 }] }));

test('las dos páginas muestran exactamente las condiciones que aplica el servidor', () => {
  for (const f of ['tarjetas-de-regalo/index.html', 'en/gift-cards/index.html']) {
    const h = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    assert.equal(h.match(/id="condiciones" data-condiciones="([^"]+)"/)[1], C.CONDICIONES.version, f);
    assert.equal(+h.match(/id="vigencia">(\d+)</)[1], C.CONDICIONES.vigenciaMeses, f);
  }
});

test('formulario desactualizado: ni pedido, ni cobro, ni correo; al recargar, la misma persona compra con normalidad', async () => {
  const [p0, c0, o0] = [await cuantos(), sim.correo.enviados.length, sim.onvo.llamadas];
  for (const condiciones of [undefined, '', null, '2026-06', { version: '2026-12' }, ['2026-12']]) for (const [r, extra] of [['sinpe', {}], ['tarjeta', { claveIdempotencia: 'clave-transicion-0001' }]]) for (const [idioma, texto] of [['es', /Recarga la página y revísalas antes de pagar.*ningún cobro/], ['en', /reload the page and review them before paying.*nothing was charged/]]) {
    const x = await llamar(r, compra({ condiciones, idioma, diseno: idioma === 'en' ? 'dia-de-la-madre-en' : 'dia-de-la-madre', ...extra }));
    assert.equal(x.status, 400);
    assert.match(x.d.error, texto);
  }
  assert.deepEqual([await cuantos(), sim.correo.enviados.length, sim.onvo.llamadas], [p0, c0, o0]);
  // La clave de compra no quedó gastada por el rechazo.
  const ok = await llamar('tarjeta', compra({ claveIdempotencia: 'clave-transicion-0001' }));
  assert.equal(ok.status, 200);
  assert.ok(ok.d.url);
  const p = await db.obtener(await db.claveLeer('cert:ref:' + ok.d.ref));
  assert.equal(p.condiciones.vigenciaMeses, 3);
});

test('pago en línea a medias durante el cambio: mismo pedido, mismo importe y seis meses; reembolso y disputa siguen funcionando', async () => {
  const clave = 'clave-transicion-0002';
  const a = await llamar('tarjeta', compra({ claveIdempotencia: clave }));
  const id = await db.claveLeer('cert:ref:' + a.d.ref);
  await comoAntes(id);
  const creaciones = sim.onvo.creaciones.length;
  // La página anterior, sin versión de condiciones, vuelve a enviar la MISMA compra ya creada: no se bloquea ni se duplica.
  const b = await llamar('tarjeta', compra({ condiciones: undefined, claveIdempotencia: clave }));
  assert.deepEqual([b.status, b.d.ref, b.d.url, sim.onvo.creaciones.length], [200, a.d.ref, a.d.url, creaciones]);
  assert.equal((await llamar('reintentar', { ref: a.d.ref })).status, 200);
  const sesion = (await db.obtener(id)).pago.intentos.at(-1).sesionId, pi = sim.onvo.pagar(sesion, { amount: 3395000 });
  const avisar = async (type, object) => { const e = JSON.stringify({ id: 'evt_' + type.replace(/\W/g, '') + Math.random().toString(36).slice(2, 10), object: 'event', createdAt: new Date().toISOString(), mode: 'test', accountId: 'acc_simulada', type, data: { object } }); return llamar('webhook', e, { 'x-onvo-signature': onvo.firmar(e, 'whsec_simulado') }); };
  assert.equal((await avisar('checkout_session.succeeded', { id: sesion, status: 'complete', paymentStatus: 'paid', paymentIntentId: pi.id })).status, 200);
  let p = await db.obtener(id);
  assert.deepEqual([p.estado, p.total, p.vence, p.condiciones], ['pagado', 33950, mas(p.pagadoEn, 6), undefined]);
  const { validez } = await import('../api/_lib/pagos/validez.mjs');
  assert.equal(validez(p).nivel, 'activa');
  await db.modificar(id, (x) => ({ ...x, disputas: { d1: { id: 'd1', status: 'needs_response', amount: 3395000, paymentIntentId: pi.id } } }));
  assert.equal(validez(await db.obtener(id)).nivel, 'suspendida');
  await db.modificar(id, (x) => ({ ...x, disputas: {}, reembolsos: { r1: { id: 'r1', status: 'succeeded', amount: 3395000, paymentIntentId: pi.id } } }));
  p = await db.obtener(id);
  assert.deepEqual([validez(p).nivel, p.vence], ['bloqueada', mas(p.pagadoEn, 6)]);
});

test('SINPE: el pedido anterior confirmado hoy vale seis meses y el nuevo, tres; reenviar no cambia ninguna fecha', async () => {
  const admin = (b) => llamar('admin', b, { 'x-clave': 'clave-de-prueba-123' });
  const a = (await llamar('sinpe', compra())).d.id, b = (await llamar('sinpe', compra())).d.id;
  await comoAntes(a);
  for (const [id, m, total] of [[a, 6, 33950], [b, 3, 33900]]) {
    const { d } = await admin({ accion: 'confirmar', id });
    assert.deepEqual([d.pedido.vence, d.pedido.total], [mas(d.pedido.pagadoEn, m), total]);
    const r = await admin({ accion: 'reenviar', id });
    assert.deepEqual([r.d.error, r.d.pedido.vence, r.d.pedido.codigo], [null, d.pedido.vence, d.pedido.codigo]);
  }
});

const LLENAR = `(() => { document.querySelector('#servicios input[value="relajante-50"]').click(); for (const [i, v] of Object.entries({ para: 'Ana', de: 'Luis', 'c-nombre': 'Luis', 'c-correo': 'luis@example.com', 'c-tel': '88888888' })) { const e = document.getElementById(i); e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); } })()`;
for (const [idioma, pagina, texto] of [['es', '/tarjetas-de-regalo/', /Recarga la página/], ['en', '/en/gift-cards/', /reload the page/]]) {
  test(`navegador (${idioma}): la página anterior, abierta durante el cambio, pide recargar en SINPE y en línea; la nueva compra bien`, { skip: omitir }, async () => {
    await cdp('Page.navigate', { url: `http://localhost:${PUERTO_VIEJO}${pagina}` });
    await hasta(`document.querySelectorAll('#servicios input').length > 30 && document.getElementById('enviar')`);
    assert.equal(await js(`document.getElementById('condiciones')`), null, 'es la página anterior de verdad');
    const p0 = await cuantos(), o0 = sim.onvo.creaciones.length;
    await js(LLENAR);
    await hasta(`document.querySelector('input[name=metodo][value=tarjeta]')`);
    for (const m of ['sinpe', 'tarjeta']) {
      await js(`(() => { document.getElementById('error').textContent = ''; document.querySelector('input[name=metodo][value=${m}]').click(); document.getElementById('enviar').click(); })()`);
      assert.match(await hasta(`document.getElementById('error').textContent`), texto);
      assert.equal(await js(`document.getElementById('error').offsetParent !== null && !document.getElementById('enviar').disabled && document.getElementById('pago').classList.contains('oculto')`), true);
    }
    assert.deepEqual([await cuantos(), sim.onvo.creaciones.length], [p0, o0]);
    await cdp('Page.navigate', { url: `http://localhost:${PUERTO}${pagina}` });
    await hasta(`location.port === '${PUERTO}' && document.documentElement.dataset.sugerencias === 'listas'`);
    assert.match(await js(`document.getElementById('condiciones').innerText`), idioma === 'es' ? /3 meses/ : /3 months/);
    await js(LLENAR);
    await js(`document.getElementById('enviar').click()`);
    const id = await hasta(`!document.getElementById('pago').classList.contains('oculto') && document.getElementById('p-id').textContent`);
    assert.equal((await db.obtener(id)).condiciones.vigenciaMeses, 3);
  });
}
