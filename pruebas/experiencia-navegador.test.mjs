// Mejoras de experiencia (fase 1) en un navegador real: cambio de idioma sin perder datos, condiciones, muestra
// de la tarjeta, mensajes y selector de idioma. ONVO y Resend simulados. CAPTURAS=<carpeta> guarda imágenes.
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
const PUERTO = 7100 + Math.floor(Math.random() * 800);
const PUERTO_CDP = 9200 + Math.floor(Math.random() * 180);
const fetchReal = globalThis.fetch;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));
const dir = mkdtempSync(join(tmpdir(), 'hp-exp-'));
const perfil = mkdtempSync(join(tmpdir(), 'hp-nav3-'));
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
async function ir(ruta, ancho = 390, listo = `document.documentElement.dataset.experiencia === 'lista'`) {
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
const cambiarIdioma = async (a) => { await js(`document.getElementById('cambiar-idioma').click()`); await hasta(`document.documentElement.lang === '${a}' && document.documentElement.dataset.experiencia === 'lista'`, 15000); };
const PAG = { es: '/tarjetas-de-regalo/', en: '/en/gift-cards/' };

test('idioma: cambiar a mitad de la compra conserva diseño, servicios, datos y forma de pago, sin crear pedidos', { skip: omitir }, async () => {
  const antes = [sim.onvo.llamadas, sim.correo.enviados.length, pedidos()];
  await ir(PAG.es);
  const campos = { para: 'María José', de: 'Ángel & Íñigo', mensaje: '¡Feliz día!\nTe queremos «mucho»', 'c-nombre': 'Luis Núñez', 'c-correo': 'luis@example.com', 'c-tel': '8888-8888', 'd-correo': 'ana@example.com' };
  await poner(campos);
  // En este orden: un paquete, un servicio plegado dentro de «Ver más» y el primero de la lista.
  await js(`(() => { document.querySelector('.diseno[data-id=san-valentin]').click(); for (const id of ['paquete-3', 'shiatsu-50', 'cubano-50']) document.querySelector('#servicios input[value=' + id + ']').click(); document.querySelector('input[name=metodo][value=tarjeta]').click(); })()`);
  const es = await js(ESTADO);
  await cambiarIdioma('en');
  const en = await js(ESTADO);
  assert.deepEqual(en.campos, campos);
  assert.deepEqual([en.diseno, en.total, en.metodo], ['san-valentin-en', es.total, 'tarjeta']);
  assert.deepEqual(en.resumen, ['Package 3: Deep Relaxation & Acupressure (90 min)', 'Shiatsu (50 min)', 'Cuban Rum Massage (50 min)'], 'mismo orden');
  assert.equal(await js(`sessionStorage.getItem('hp-borrador')`), null, 'los datos personales no se quedan guardados');
  assert.equal(await js(`document.querySelector('#servicios input[value=shiatsu-50]').offsetParent !== null`), true, 'lo elegido queda a la vista');
  await cambiarIdioma('es');
  assert.deepEqual(await js(ESTADO), es, 'ida y vuelta, idéntico');
  assert.doesNotMatch(await js('location.href'), /Mar|luis|8888/, 'ningún dato viaja en la dirección');
  assert.deepEqual([sim.onvo.llamadas, sim.correo.enviados.length, pedidos()], antes);
});

test('idioma: tras registrar un pedido SINPE se ven las mismas instrucciones, sin un segundo pedido ni más correos', { skip: omitir }, async () => {
  await ir(PAG.es);
  await poner({ para: 'Ana', de: 'Luis', 'c-nombre': 'Luis', 'c-correo': 'luis@example.com', 'c-tel': '88888888', 'd-correo': 'ana@example.com' });
  await js(`document.querySelector('#servicios input').click(); document.getElementById('form').requestSubmit()`);
  await hasta(`!document.getElementById('pago').classList.contains('oculto')`);
  const VER = `(() => { const t = (i) => document.getElementById(i).textContent; return { id: t('p-id'), num: t('p-num'), titular: t('p-titular'), desc: t('p-desc'), correo: t('p-correo'), dest: t('p-dest'), total: t('p-total'), valor: document.getElementById('p-total').dataset.valor, wa: new URL(document.getElementById('p-wa').href).searchParams.get('text'), form: !!document.getElementById('form').offsetParent }; })()`;
  const es = await js(VER), n = pedidos(), correos = sim.correo.enviados.length;
  await cambiarIdioma('en');
  const en = await js(VER);
  for (const k of ['id', 'num', 'titular', 'desc', 'correo', 'valor']) assert.equal(en[k], es[k], k);
  assert.deepEqual([en.total, en.form], ['₡33,900', false]);
  assert.match(en.dest, /and to ana@example\.com/);
  assert.ok(en.wa.startsWith('Hi, I made the SINPE payment for order ' + es.id));
  await cambiarIdioma('es');
  assert.deepEqual(await js(VER), es);
  assert.deepEqual([pedidos(), sim.correo.enviados.length], [n, correos]);
});

test('idioma: al volver del pago en línea se sigue viendo el mismo pedido', { skip: omitir }, async () => {
  await ir(PAG.es + '?pago=ref-inexistente-123&cancelado=1');
  await cambiarIdioma('en');
  assert.equal(await js('location.search'), '?pago=ref-inexistente-123&cancelado=1');
  await hasta(`document.getElementById('ep-titulo').textContent === 'Payment not found'`);
});

const COND = { es: [/Es válida por 3 meses desde que se confirma el pago/, /Se usa una sola vez/, /No se cambia por dinero/, /todos se disfrutan en una misma visita/, /inasistencias, tienen un recargo del 30% .*SINPE Móvil y se cobra por separado/], en: [/Valid for 3 months from payment confirmation/, /It can be used once/, /It cannot be exchanged for cash/, /enjoyed in a single visit/, /no-shows incur a 30% fee .*SINPE Móvil and charged separately/] };
const PAGO = { es: [/Confirmación manual/, /Se verifica automáticamente/], en: [/Manual confirmation/, /verified automatically/] };
for (const i of ['es', 'en']) {
  test(`tarjetas (${i}): condiciones visibles antes de pagar, métodos explicados, muestra sin validez y etiquetas`, { skip: omitir }, async () => {
    for (const ancho of [320, 390, 768, 1280]) {
      await ir(PAG[i], ancho);
      const v = await js(`(() => { const r = (s) => document.querySelector(s).getBoundingClientRect(), c = document.getElementById('condiciones');
        const cab = [...document.querySelectorAll('.barra > *, .acciones > *')].map((e) => e.getBoundingClientRect());
        const id = [...document.querySelector('.idioma').children].map((e) => e.getBoundingClientRect());
        return { cond: c.innerText, letra: parseFloat(getComputedStyle(c.querySelector('li')).fontSize), antes: r('#condiciones').bottom <= r('#enviar').top, vig: document.querySelectorAll('#vigencia').length,
          metodos: [...document.querySelectorAll('.metodo')].map((m) => m.innerText), muestra: document.querySelector('.muestra').innerText,
          desborde: document.documentElement.scrollWidth - innerWidth, alto: document.querySelector('.barra').offsetHeight, marca: r('.marca').right <= r('.acciones').left,
          idioma: id.every((x) => x.width >= 42 && x.height >= 42 && x.left >= 0 && x.right <= innerWidth), actual: document.querySelector('.idioma [aria-current]').innerText,
          sinNombre: [...document.querySelectorAll('input:not(.oculto),textarea')].filter((e) => !e.labels?.length).map((e) => e.id),
          repetidos: [...document.querySelectorAll('[id]')].map((e) => e.id).filter((x, n, l) => l.indexOf(x) !== n) }; })()`);
      for (const re of COND[i]) assert.match(v.cond, re);
      PAGO[i].forEach((re, n) => assert.match(v.metodos[n], re));
      assert.ok(v.letra >= 14 && v.antes && v.vig === 1);
      assert.match(v.muestra, i === 'es' ? /sin validez/ : /not valid/);
      assert.ok(v.desborde <= 0 && v.marca && v.idioma && v.alto <= 70, `encabezado a ${ancho}px ${JSON.stringify(v)}`);
      assert.equal(v.actual, i.toUpperCase());
      assert.deepEqual([v.sinNombre, v.repetidos], [[], []]);
      await foto(`tarjetas-${i}-${ancho}`);
    }
  });

  test(`tarjetas (${i}): mensajes largos, tildes y saltos de línea caben o avisan en todos los diseños`, { skip: omitir }, async () => {
    await ir(PAG[i]);
    assert.equal(await js(`getComputedStyle(document.getElementById('cuenta-msj'), '::before').content`), '"0/220"');
    const largo = ('Ñandú, ¡qué alegría! Gracias por tu cariño y paciencia; disfrútalo muchísimo. ').repeat(4).slice(0, 220);
    const v = await js(`(async () => { const out = [], m = document.getElementById('mensaje'), cat = await (await fetch('/api/certificados/catalogo?idioma=${i}')).json();
      const caso = async (t) => { m.value = t; m.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 25)); return { mal: document.getElementById('aviso-msj').classList.contains('mal'), cuenta: document.getElementById('cuenta-msj').textContent }; };
      for (const b of document.querySelectorAll('.diseno')) { b.click(); await Promise.all([new Promise((r) => setTimeout(r, 120)), Object.assign(new Image(), { src: cat.disenos.find((d) => d.id === b.dataset.id).imagen }).decode()]);
        out.push({ id: b.dataset.id, corto: await caso('¡Te quiero!'), saltos: await caso('Uno\\n\\nDos\\nTres'), largo: await caso(${JSON.stringify(largo)}), ancho: await caso('WWWW '.repeat(44)) }); }
      return out; })()`);
    assert.equal(v.length, 8);
    for (const d of v) {
      assert.deepEqual([d.corto.mal, d.saltos.mal, d.ancho.mal], [false, false, true], d.id);
      assert.equal(d.largo.cuenta, '220/220');
    }
    // El aviso coincide con lo que decide el servidor (mismas fuentes que el PDF): nada llega cortado.
    const { medidor } = await import('../api/_lib/pdf.mjs');
    const { disenoPorId } = await import('../api/_lib/disenos.mjs');
    const { maquetarMensaje } = await import('../certificados/js/maquetar.mjs');
    const medir = await medidor();
    for (const d of v) assert.equal(d.largo.mal, !maquetarMensaje(disenoPorId(d.id).campos.mensaje, largo, medir).cabe, d.id);
    // Emojis y símbolos sin letra en la tarjeta: se explican, no se envía nada y nada se borra solo.
    await poner({ para: 'Ana 🎁', de: 'Luis', mensaje: 'Te quiero ❤️ <3\u200b, mamá', 'c-nombre': 'Luis', 'c-correo': 'luis@example.com', 'c-tel': '88888888' });
    const antes = [pedidos(), sim.correo.enviados.length, sim.onvo.llamadas];
    for (const metodo of ['sinpe', 'tarjeta']) {
      const r = await js(`(() => { const s = document.querySelector('#servicios input'); if (!s.checked) s.click(); document.querySelector('input[name=metodo][value=${metodo}]').click(); document.getElementById('form').requestSubmit();
        return { aviso: document.getElementById('aviso-letras').textContent, error: document.getElementById('error').textContent, foco: document.activeElement.id, para: document.getElementById('para').value, mensaje: document.getElementById('mensaje').value, marcados: [...document.querySelectorAll('[aria-invalid=true]')].map((e) => e.id), libre: !document.getElementById('enviar').disabled }; })()`);
      assert.match(r.aviso, i === 'es' ? /🎁 ❤️ < \(carácter invisible\)$/ : /🎁 ❤️ < \(invisible character\)$/);
      assert.match(r.error, i === 'es' ? /no se pueden imprimir/ : /can’t be printed/);
      assert.deepEqual([r.foco, r.para, r.mensaje, r.marcados, r.libre], ['para', 'Ana 🎁', 'Te quiero ❤️ <3\u200b, mamá', ['para', 'mensaje'], true]);
    }
    await foto(`emojis-${i}-390`);
    await espera(300);
    assert.deepEqual([pedidos(), sim.correo.enviados.length, sim.onvo.llamadas], antes, 'no se registró ni se cobró nada');
    // Solo si la persona lo pide.
    await js(`document.getElementById('quitar-letras').click()`);
    assert.deepEqual(await js(`[document.getElementById('para').value, document.getElementById('mensaje').value, document.getElementById('aviso-letras').textContent, document.getElementById('error').textContent, document.querySelectorAll('[aria-invalid]').length, document.getElementById('quitar-letras').offsetParent]`), ['Ana', 'Te quiero 3, mamá', '', '', 0, null]);
    await poner({ mensaje: 'Señora: ¡100% “feliz” — año nuevo… €5!' });
    assert.equal(await js(`document.getElementById('aviso-letras').textContent`), '');
    await js(`document.querySelector('input[name=metodo][value=sinpe]').click(); document.getElementById('form').requestSubmit()`);
    await hasta(`!document.getElementById('pago').classList.contains('oculto')`);
    assert.equal(pedidos(), antes[0] + 1, 'sin emojis, la compra sigue igual que siempre');
  });
}

test('muestra en grande: se abre con teclado, repite la vista previa, se cierra con Esc y no llama al servidor', { skip: omitir }, async () => {
  for (const ancho of [390, 1280]) {
    await ir(PAG.es, ancho);
    await poner({ para: 'Ana', de: 'Luis', mensaje: 'Con cariño' });
    await js(`document.querySelector('#servicios input').click(); window.__red = []; { const f = fetch; window.fetch = (...a) => { __red.push(String(a[0])); return f(...a); }; } document.getElementById('ampliar').focus()`);
    await espera(100);
    for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, text: type === 'keyDown' ? '\r' : undefined });
    await hasta(`document.getElementById('muestra-grande').open`);
    const v = await js(`(() => { const a = document.getElementById('lienzo'), b = document.getElementById('lienzo-grande'); return { igual: a.toDataURL() === b.toDataURL(), nombre: b.getAttribute('aria-label'), ancho: b.clientWidth, desborde: document.documentElement.scrollWidth - innerWidth, texto: document.getElementById('muestra-grande').innerText }; })()`);
    assert.ok(v.igual && v.ancho >= 760 && v.desborde <= 0, JSON.stringify(v).slice(0, 300));
    assert.match(v.nombre, /Para: Ana\. De: Luis\. Servicios: Masaje Cubano con Ron \(50 min\)\. Mensaje: Con cariño/);
    assert.match(v.texto, /sin validez/i);
    await foto(`muestra-grande-${ancho}`, false);
    for (const type of ['keyDown', 'keyUp']) await cdp('Input.dispatchKeyEvent', { type, key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await hasta(`!document.getElementById('muestra-grande').open`);
    assert.equal(await js(`document.activeElement.id`), 'ampliar', 'el foco vuelve al botón');
    assert.deepEqual(await js('__red'), []);
  }
});

test('modo de prueba: la etiqueta se ve solo si el servidor lo dice; en producción, nunca', { skip: omitir }, async () => {
  for (const [prueba, disponible] of [[true, true], [false, true], [false, false]]) {
    const { result } = await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `{ const f = window.fetch; window.fetch = async (u, i) => { const r = await f(u, i); if (!String(u).startsWith('/api/certificados/catalogo')) return r; const d = await r.json(); d.tarjeta = { disponible: ${disponible}, prueba: ${prueba} }; return Response.json(d); }; }` });
    for (const i of ['es', 'en']) {
      await ir(PAG[i]);
      const texto = await js(`document.querySelector('main').innerText`);
      assert.equal(/modo de prueba|test mode/i.test(texto), prueba);
      assert.equal(await js(`!!document.getElementById('metodos').offsetParent`), disponible);
    }
    await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: result.identifier });
  }
});

test('portada: selector de idioma visible sin abrir el menú, sin estorbos, y lleva a la misma sección', { skip: omitir }, async () => {
  for (const [i, ruta] of [['es', '/'], ['en', '/en/']]) {
    for (const ancho of [320, 360, 390, 768, 1024, 1200, 1280, 1440]) {
      await ir(ruta, ancho, `!!document.getElementById('cambiarIdioma')`);
      const v = await js(`(() => { const s = document.querySelector('.hp-idioma').getBoundingClientRect(), m = document.getElementById('menuBtn').getBoundingClientRect(), a = document.getElementById('cambiarIdioma'), r = a.getBoundingClientRect(), w = document.querySelector('a.fixed[data-track]').getBoundingClientRect();
        const toca = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        const fila = [...document.querySelectorAll('header .nav-link, header a[href="#inicio"].flex, .hp-idioma, header button')].map((e) => e.getBoundingClientRect()).filter((x) => x.width).sort((p, q) => p.left - q.left);
        return { juntos: fila.slice(1).filter((x, n) => x.left - fila[n].right < 8).length, visto: a.contains(toca), tam: r.width >= 42 && r.height >= 40, menu: !m.width || (s.right <= m.left && m.right <= innerWidth), wa: s.bottom < w.top, desborde: document.documentElement.scrollWidth - innerWidth, marca: document.querySelector('header a[href="#inicio"]').getBoundingClientRect().right <= s.left, alto: document.querySelector('header').offsetHeight, actual: document.querySelector('.hp-idioma [aria-current]').innerText }; })()`);
      assert.ok(!v.juntos && v.visto && v.tam && v.menu && v.wa && v.marca && v.desborde <= 0, `${i} ${ancho}: ${JSON.stringify(v)}`);
      assert.equal(v.actual, i.toUpperCase());
      if ([320, 390, 1024, 1280].includes(ancho)) await foto(`portada-${i}-${ancho}`, false);
    }
    await js(`document.documentElement.style.scrollBehavior = 'auto'; document.getElementById('politicas').scrollIntoView()`);
    await espera(100);
    await js(`document.getElementById('cambiarIdioma').click()`);
    await hasta(`document.documentElement.lang === '${i === 'es' ? 'en' : 'es'}' && document.readyState === 'complete'`);
    assert.equal(await js('location.pathname + location.hash'), (i === 'es' ? '/en/' : '/') + '#politicas');
  }
});

test('catálogo público: precios, duraciones y secciones iguales en español, inglés y tarjetas de regalo', async () => {
  const { CATALOGO } = await import('../api/_lib/catalogo.mjs');
  const leer = (f) => {
    const s = readFileSync(new URL('../' + f, import.meta.url), 'utf8');
    const precios = [];
    for (const m of s.matchAll(/<a href="https:\/\/wa\.me\/[^>]*data-service="([^"]+)"[^>]*>(.*?)<\/a>/gs)) { const p = m[2].match(/₡[\d.,]+/); if (p) precios.push([m[1].match(/\((\d+) min\)/)?.[1] || '', p[0].replace(/\D/g, '')]); }
    const tarjetas = [...s.matchAll(/<article(?:(?!<\/article>).)*(?:package-frame|id="insignia")(?:(?!<\/article>).)*<\/article>/gs)].map((m) => [m[0].match(/⏱ ([^<]+)</)[1], m[0].match(/>(₡[\d.,]+)</)[1].replace(/\D/g, '')]);
    return { precios, tarjetas, secciones: [...s.matchAll(/<section id="([^"]+)"/g)].map((m) => m[1]) };
  };
  const es = leer('index.html'), en = leer('en/index.html');
  assert.deepEqual(es, en);
  assert.deepEqual(es.tarjetas.map((t) => t[0]), ['50 min', '2 h', '2 h', '90 min', '60 min']);
  // Cada servicio suelto de la portada tiene la misma duración y precio que en las tarjetas de regalo.
  const par = (min, p) => min + '·' + p;
  assert.deepEqual(es.precios.map(([m, p]) => par(m, p)).sort(), CATALOGO.filter((s) => s.categoria !== 'Paquetes' && s.id !== 'cubano-50').map((s) => par(s.nombre.match(/\((\d+) min\)$/)[1], s.precio)).sort());
  const orden = (l) => l.map(Number).sort((a, b) => a - b);
  assert.deepEqual(orden([...es.precios, ...es.tarjetas].map((x) => x[1])), orden(CATALOGO.map((s) => s.precio)));
});
