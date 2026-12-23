// Prueba de la página de compra en un navegador real (Edge/Chrome sin ventana), en español e inglés:
// medios de pago con sus logos, aviso de disponibilidad, sin desbordes en celular, y SINPE igual que siempre.
// CAPTURAS=<carpeta> guarda imágenes de la sección de pago.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crearSimuladores } from './simuladores.mjs';

const NAVEGADOR = [process.env.NAVEGADOR, 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', 'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe', '/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((r) => r && existsSync(r));
const omitir = NAVEGADOR ? false : 'no hay Edge ni Chrome instalado';
const PUERTO = 5100 + Math.floor(Math.random() * 800);
const PUERTO_CDP = 9900 + Math.floor(Math.random() * 90);
const fetchReal = globalThis.fetch;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), 'hp-tienda-'));
const perfil = mkdtempSync(join(tmpdir(), 'hp-nav2-'));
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

async function abrir(ruta, ancho) {
  await cdp('Emulation.setDeviceMetricsOverride', { width: ancho, height: 900, deviceScaleFactor: 2, mobile: ancho < 800 });
  await cdp('Page.navigate', { url: `http://localhost:${PUERTO}${ruta}` });
  await hasta(`location.pathname === '${ruta}' && document.readyState === 'complete' && !document.getElementById('metodos').classList.contains('oculto') && document.querySelectorAll('.diseno').length > 0`);
}

const PAGINAS = {
  es: { ruta: '/tarjetas-de-regalo/', aviso: /depende de tu dispositivo y de tu tarjeta/, boton: /^Ir al pago seguro · ₡/ },
  en: { ruta: '/en/gift-cards/', aviso: /depends on your device and your card/, boton: /^Go to secure payment · ₡/ },
};
for (const [idioma, P] of Object.entries(PAGINAS)) {
  test(`tienda (${idioma}): medios de pago con logos y aviso, sin desbordes en celular ni escritorio`, { skip: omitir }, async () => {
    for (const ancho of [320, 390, 1280]) {
      await abrir(P.ruta, ancho);
      const v = await js(`(async () => {
        const m = document.getElementById('medios'), imgs = [...m.querySelectorAll('img')];
        await Promise.all(imgs.map((i) => i.decode()));
        const caja = document.getElementById('metodos').getBoundingClientRect();
        return { textos: [...m.querySelectorAll('.medio')].map((x) => x.textContent.trim()), alts: imgs.map((i) => i.alt).filter(Boolean),
          deforma: imgs.filter((i) => Math.abs(i.clientWidth / i.clientHeight - i.naturalWidth / i.naturalHeight) > 0.12).map((i) => i.src),
          vacias: imgs.filter((i) => !i.naturalWidth || !i.clientWidth).map((i) => i.src),
          fuera: [...m.querySelectorAll('*')].filter((x) => { const r = x.getBoundingClientRect(); return r.left < caja.left || r.right > caja.right + .5; }).length,
          // Cada recuadro de logo cabe dentro de su cuadro (la imagen de Google sobresale: es margen transparente).
          apretados: [...m.querySelectorAll('.logo')].filter((x) => { const r = x.getBoundingClientRect(), t = x.closest('.medio').getBoundingClientRect(); return r.left < t.left || r.right > t.right; }).length,
          descentrados: imgs.filter((i) => { const r = i.getBoundingClientRect(), t = i.closest('.logo').getBoundingClientRect(); return Math.abs(r.left + r.right - t.left - t.right) > 3 || Math.abs(r.top + r.bottom - t.top - t.bottom) > 3; }).map((i) => i.src),
          desborde: document.documentElement.scrollWidth - innerWidth, nota: document.getElementById('medios-nota').textContent,
          filas: Object.values(Object.groupBy([...m.querySelectorAll('.medio')], (x) => Math.round(x.getBoundingClientRect().top))).map((l) => l.length),
          tamanos: new Set([...m.querySelectorAll('.medio')].map((x) => { const r = x.getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); })).size,
          primero: document.querySelector('input[name=metodo]').value,
          marcado: document.querySelector('input[name=metodo]:checked').value };
      })()`);
      assert.deepEqual(v.textos, ['Visa', 'Mastercard', 'Google Pay', 'Apple Pay']);
      assert.equal(await js(`/credix|amex|american\\s*express/i.test(document.documentElement.outerHTML)`), false, 'ni Credix ni American Express se ofrecen');
      assert.deepEqual(v.alts, [], 'el nombre visible ya describe cada logo');
      assert.deepEqual(v.filas, ancho < 800 ? [2, 2] : [4], `distribución a ${ancho}px`);
      assert.equal(v.tamanos, 1, `los cuatro cuadros miden lo mismo a ${ancho}px`);
      assert.equal(v.primero, 'sinpe', 'SINPE Móvil va arriba');
      assert.deepEqual([v.deforma, v.vacias], [[], []], `logos a ${ancho}px`);
      assert.equal(v.fuera, 0, `nada se sale de la caja a ${ancho}px`);
      assert.deepEqual(v.descentrados, [], `logos centrados a ${ancho}px`);
      assert.equal(v.apretados, 0, `cada logo cabe en su cuadro a ${ancho}px`);
      assert.ok(v.desborde <= 0, `sin desplazamiento horizontal a ${ancho}px (${v.desborde})`);
      assert.match(v.nota, P.aviso);
      assert.equal(v.marcado, 'sinpe', 'SINPE sigue siendo la opción inicial');
      await js(`document.querySelector('#servicios input').click(); document.querySelector('input[name=metodo][value=tarjeta]').click(); 1`);
      assert.match(await js(`document.getElementById('enviar').textContent`), P.boton);
      if (process.env.CAPTURAS) {
        const r = await js(`(() => { const r = document.querySelector('.resumen').getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, width: r.width, height: r.height }; })()`);
        const c = await cdp('Page.captureScreenshot', { format: 'png', captureBeyondViewport: true, clip: { ...r, scale: 1 } });
        writeFileSync(join(process.env.CAPTURAS, `pago-${idioma}-${ancho}.png`), Buffer.from(c.result.data, 'base64'));
      }
    }
  });
}

test('tienda: con SINPE se registra el pedido sin tocar ONVO y se muestran las instrucciones de siempre', { skip: omitir }, async () => {
  await abrir('/tarjetas-de-regalo/', 390);
  const llamadas = sim.onvo.llamadas;
  await js(`(() => { document.querySelector('#servicios input').click();
    for (const [id, v] of Object.entries({ para: 'Ana', de: 'Luis', 'c-nombre': 'Luis', 'c-correo': 'luis@example.com', 'c-tel': '88888888' })) { const e = document.getElementById(id); e.value = v; e.dispatchEvent(new Event('input')); }
    document.getElementById('form').requestSubmit(); return 1; })()`);
  await hasta(`!document.getElementById('pago').classList.contains('oculto')`);
  assert.match(await js(`document.getElementById('p-num').textContent`), /6463-?1733/);
  assert.match(await js(`document.getElementById('p-id').textContent`), /^P/);
  assert.equal(sim.onvo.llamadas, llamadas);
});
