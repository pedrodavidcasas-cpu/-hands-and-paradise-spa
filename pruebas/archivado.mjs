// Archivado de pedidos: reglas en el servidor, atomicidad, pagos tardíos, concurrencia, paginación y límite de 200.
// Se ejecuta con el almacén local y con Upstash simulado. Todo ficticio: ONVO y Resend simulados, sin Internet.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { crearSimuladores } from './simuladores.mjs';

export function suiteArchivado({ almacen }) {
  const dir = mkdtempSync(join(tmpdir(), 'hp-arch-'));
  for (const k of Object.keys(process.env)) if (/^(VERCEL|PREVIEW_KV|CERTIFICADOS_SPA|KV_|UPSTASH_|SITIO_URL|ONVO_ACCOUNT)/.test(k)) delete process.env[k];
  Object.assign(process.env, { CERT_DATOS_DIR: dir, RESEND_API_KEY: 're_simulado', CERT_CLAVE_ADMIN: 'clave-de-prueba-123', ONVO_PAYMENTS_ENABLED: 'true', ONVO_MODE: 'test',
    ONVO_SECRET_KEY: 'onvo_test_secret_key_simulada', ONVO_WEBHOOK_SECRET: 'whsec_simulado', ONVO_CORREO_PRUEBAS: 'pruebas@example.com' });
  if (almacen === 'upstash') Object.assign(process.env, { PREVIEW_KV_REST_API_URL: 'https://redis.simulado', PREVIEW_KV_REST_API_TOKEN: 't' });
  const t = (nombre, fn) => test(`archivado (${almacen}): ${nombre}`, fn);

  let sim, db, P, pagos, ruta, webhookRuta, tarjeta, firmar, n = 0;
  before(async () => {
    sim = crearSimuladores();
    db = await import('../api/_lib/almacen.mjs'); P = await import('../api/_lib/pedidos.mjs'); pagos = await import('../api/_lib/pagos-tarjetas.mjs');
    ruta = await import('../api/certificados/admin.mjs'); webhookRuta = (await import('../api/webhooks/onvo.mjs')).POST;
    tarjeta = (await import('../api/pagos/tarjeta-regalo.mjs')).POST; ({ firmar } = await import('../api/_lib/pagos/onvo.mjs'));
    assert.equal(db.MODO_ALMACEN, almacen);
  });
  after(() => { sim.restaurar(); rmSync(dir, { recursive: true, force: true }); });

  const H = (extra = {}) => ({ 'content-type': 'application/json', 'x-clave': 'clave-de-prueba-123', 'x-forwarded-for': '10.2.0.' + (++n % 250), ...extra });
  const admin = async (b, h) => { const r = await ruta.POST(new Request('http://localhost/api/x', { method: 'POST', headers: H(h), body: JSON.stringify(b) })); return { status: r.status, d: await r.json() }; };
  const panel = async () => (await (await ruta.GET(new Request('http://localhost/api/x', { headers: H() }))).json()).pedidos;
  const enLista = async (id) => (await panel()).some((p) => p.id === id);
  const enArchivo = async (id) => (await admin({ accion: 'archivados', filtro: { texto: id } })).d.pedidos.some((p) => p.id === id);
  const entrada = () => ({ idioma: 'es', condiciones: '2026-12', diseno: 'ocasion-especial', servicios: [{ id: 'relajante-80', cantidad: 1 }], para: 'Ana', de: 'Luis', mensaje: '',
    comprador: { nombre: 'Luis', correo: 'luis@example.com', telefono: '88888888' }, destinatario: { correo: '' }, claveIdempotencia: randomUUID() });
  const sinpe = async () => (await P.crearPedido(entrada())).id;
  async function onvo() {
    const d = await (await tarjeta(new Request('http://localhost:3000/api/x', { method: 'POST', headers: H(), body: JSON.stringify(entrada()) }))).json();
    const id = await db.claveLeer('cert:ref:' + d.ref);
    return { id, ref: d.ref, s: (await db.obtener(id)).pago.intentos.at(-1).sesionId };
  }
  const evento = (type, object) => ({ id: 'evt_' + randomUUID(), object: 'event', createdAt: new Date().toISOString(), mode: 'test', accountId: 'acc', type, data: { object } });
  const webhook = async (e) => { const c = JSON.stringify(e); return (await webhookRuta(new Request('http://localhost/api/webhooks/onvo', { method: 'POST', headers: { 'x-onvo-signature': firmar(c, 'whsec_simulado') }, body: c }))).status; };
  // Pedido en línea con un pago rechazado, avisado por ONVO.
  async function fallido() {
    const o = await onvo();
    const pi = sim.onvo.pagar(o.s, { status: 'requires_payment_method', error: { message: 'Fondos insuficientes' }, metadata: { pedidoId: o.id } });
    assert.equal(await webhook(evento('payment_intent.failed', { ...pi })), 200);
    return { ...o, pi };
  }
  const pagar = (o) => { const pi = sim.onvo.pagar(o.s); return { pi, evt: evento('checkout_session.succeeded', { id: o.s, status: 'complete', paymentStatus: 'paid', paymentIntentId: pi.id }) }; };
  const sinArchivo = ({ archivado, historialArchivo, ...p }) => p;

  t('cancelar un pendiente lo archiva en la misma escritura y conserva el registro íntegro', async () => {
    const id = await sinpe(), antes = await db.obtener(id);
    const r = await admin({ accion: 'cancelar', id });
    assert.equal(r.status, 200);
    const p = await db.obtener(id);
    assert.equal(p.archivado.motivo, 'cancelado');
    assert.ok(p.canceladoEn && p.archivado.en);
    assert.deepEqual(sinArchivo(p), { ...antes, estado: 'cancelado', canceladoEn: p.canceladoEn }, 'nada más cambia ni se pierde');
    assert.deepEqual([await enLista(id), await enArchivo(id)], [false, true]);
    assert.equal((await admin({ accion: 'cancelar', id })).status, 400, 'no se cancela dos veces');
    assert.equal((await admin({ accion: 'confirmar', id })).status, 400, 'un cancelado no se puede confirmar');
  });

  t('un pago fallido NO se archiva solo; se archiva y se restaura a mano sin tocar su estado', async () => {
    const { id } = await fallido();
    assert.equal((await db.obtener(id)).archivado, undefined);
    assert.equal(await enLista(id), true);
    const antes = await db.obtener(id);
    const correos = sim.correo.enviados.length, llamadas = sim.onvo.llamadas;
    assert.equal((await admin({ accion: 'archivar', id })).status, 200);
    assert.deepEqual([await enLista(id), await enArchivo(id)], [false, true]);
    assert.equal((await admin({ accion: 'archivar', id })).status, 400);
    assert.equal((await admin({ accion: 'restaurar', id })).status, 200);
    const p = await db.obtener(id);
    assert.deepEqual(sinArchivo(p), antes);
    assert.equal(p.archivado, undefined);
    assert.deepEqual(p.historialArchivo.map((h) => h.accion), ['archivado', 'restaurado']);
    assert.deepEqual([await enLista(id), await enArchivo(id)], [true, false]);
    assert.equal((await admin({ accion: 'restaurar', id })).status, 400);
    assert.deepEqual([sim.correo.enviados.length, sim.onvo.llamadas], [correos, llamadas], 'ni correos ni consultas a ONVO');
  });

  t('restaurar un cancelado lo deja cancelado: ni pendiente, ni confirmable, ni con tarjeta', async () => {
    const id = await sinpe();
    await admin({ accion: 'cancelar', id });
    const r = await admin({ accion: 'restaurar', id });
    assert.equal(r.d.pedido.estado, 'cancelado');
    assert.equal(r.d.pedido.codigo, undefined);
    assert.equal((await admin({ accion: 'confirmar', id })).status, 400);
    assert.equal((await admin({ accion: 'archivar', id })).status, 200, 'se puede volver a archivar');
  });

  t('el servidor rechaza archivar lo que no corresponde, y exige la clave', async () => {
    const casos = [];
    const con = async (x) => { const id = await sinpe(); await db.modificar(id, (p) => ({ ...p, ...x })); return id; };
    const linea = (pago, x = {}) => con({ metodo: 'tarjeta', pago: { proveedor: 'onvo', intentos: [], ...pago }, ...x });
    casos.push([await sinpe(), /pendiente de pago/], [await linea({ estado: 'pendiente' }), /pendiente de pago/], [await linea({ estado: 'procesando' }), /procesando/], [await linea({ estado: 'revision' }), /revisión/]);
    casos.push([await con({ estado: 'pagado', codigo: 'HP-AAAAA' }), /tarjeta emitida/], [await con({ estado: 'canjeado', codigo: 'HP-BBBBB' }), /ya se usó/]);
    casos.push([await linea({ estado: 'fallido' }, { disputas: { d: { id: 'd', status: 'needs_response' } } }), /disputa abierta/]);
    casos.push([await linea({ estado: 'fallido' }, { reembolsos: { r: { id: 'r', status: 'pending', amount: 1 } } }), /reembolso en trámite/]);
    casos.push([await linea({ estado: 'fallido' }, { estado: 'cancelado', incidencias: [{ clave: 'x', detalle: 'x' }] }), /incidencia/]);
    casos.push([await linea({ estado: 'procesando' }, { estado: 'cancelado' }), /procesando/]);
    for (const [id, motivo] of casos) {
      const antes = await db.obtener(id), r = await admin({ accion: 'archivar', id });
      assert.equal(r.status, 400, id); assert.match(r.d.error, motivo);
      assert.deepEqual(await db.obtener(id), antes);
      assert.equal(await enLista(id), true);
    }
    for (const accion of ['archivar', 'restaurar', 'archivados', 'archivados_cifras']) assert.equal((await admin({ accion, id: casos[0][0] }, { 'x-clave': 'mala' })).status, 401);
    assert.equal((await admin({ accion: 'archivar', id: 'PNADA0' })).status, 400);
  });

  t('cancelar con un pago procesándose: se cancela como siempre, pero sigue a la vista', async () => {
    const { id } = await onvo();
    await db.modificar(id, (p) => ({ ...p, pago: { ...p.pago, estado: 'procesando' } }));
    const r = await admin({ accion: 'cancelar', id });
    assert.deepEqual([r.d.pedido.estado, r.d.pedido.archivado], ['cancelado', undefined]);
    assert.equal(await enLista(id), true);
  });

  t('pago tardío de un pedido cancelado y archivado: se guarda, reaparece con alerta y NO emite tarjeta', async () => {
    const o = await onvo();
    await admin({ accion: 'cancelar', id: o.id });
    assert.equal(await enLista(o.id), false);
    const { evt } = pagar(o);
    assert.equal(await webhook(evt), 200);
    const v = (await panel()).find((p) => p.id === o.id);
    assert.ok(v, 'vuelve a la gestión principal');
    assert.equal(v.estado, 'cancelado'); assert.equal(v.codigo, undefined);
    assert.match(v.alertas.join(' '), /estaba archivado.*pago exitoso adicional/i);
    assert.equal((await db.obtener(o.id)).historialArchivo.at(-1).accion, 'recuperado');
    assert.ok((await pagos.listarEventos(200)).some((e) => e.id === evt.id && e.estado === 'procesado'));
    assert.equal((await admin({ accion: 'archivar', id: o.id })).status, 400, 'no se puede volver a esconder');
    assert.equal(await webhook(evt), 200);
    assert.equal((await db.obtener(o.id)).incidencias.length, 1, 'el aviso repetido no duplica nada');
  });

  t('un fallido archivado que el cliente paga después: reaparece, emite UNA tarjeta con las reglas de siempre y avisa', async () => {
    const o = await fallido();
    await admin({ accion: 'archivar', id: o.id });
    const { pi, evt } = pagar(o);
    const e2 = evento('payment_intent.succeeded', { ...pi });
    assert.deepEqual(await Promise.all([webhook(evt), webhook(e2)]), [200, 200]);
    const v = (await panel()).find((p) => p.id === o.id);
    assert.equal(v.estado, 'pagado'); assert.match(v.codigo, /^PRUEBA-/);
    assert.match(v.alertas[0], /estaba archivado y después se recibió su pago/);
    assert.equal(v.archivado, undefined);
  });

  t('el cliente reintenta el pago de un fallido archivado: vuelve a la lista como nota, no como alerta', async () => {
    const o = await fallido();
    await admin({ accion: 'archivar', id: o.id });
    sim.onvo.sesiones.get(o.s).status = 'expired';
    const { url } = await pagos.reintentarPago(o.ref, new Request('http://localhost:3000/x'));
    assert.match(url, /^https:\/\/checkout\.onvopay\.com/);
    const v = (await panel()).find((p) => p.id === o.id);
    assert.deepEqual(v.alertas, []); assert.match(v.notaArchivo, /intentó pagar otra vez/);
  });

  t('disputas y reembolsos sobre un pedido archivado lo devuelven a la vista', async () => {
    for (const [tipo, objeto] of [['dispute.created', { id: 'dp_' + randomUUID(), status: 'needs_response', amount: 3950000 }], ['refund.created', { id: 're_' + randomUUID(), status: 'pending', amount: 3950000 }]]) {
      const o = await fallido();
      await db.claveGuardar('cert:onvo:pi:' + o.pi.id, o.id);
      await admin({ accion: 'archivar', id: o.id });
      assert.equal(await enLista(o.id), false);
      assert.equal(await webhook(evento(tipo, { ...objeto, currency: 'CRC', paymentIntentId: o.pi.id, updatedAt: new Date().toISOString() })), 200);
      const v = (await panel()).find((p) => p.id === o.id);
      assert.ok(v && v.alertas.length, tipo);
    }
  });

  t('concurrencia: cancelar y confirmar a la vez → gana uno solo y el resultado es coherente', async () => {
    for (let i = 0; i < 8; i++) {
      const id = await sinpe();
      const r = await Promise.allSettled(i % 2 ? [P.cancelar(id), P.confirmarPago(id)] : [P.confirmarPago(id), P.cancelar(id)]);
      assert.equal(r.filter((x) => x.status === 'fulfilled').length, 1);
      const p = await db.obtener(id);
      if (p.estado === 'cancelado') assert.ok(p.archivado && !p.codigo); else assert.ok(p.estado === 'pagado' && p.codigo && !p.archivado);
    }
  });

  t('concurrencia: archivar, restaurar o cancelar mientras llega el pago → el pago nunca queda escondido', async () => {
    for (let i = 0; i < 9; i++) {
      const o = i % 3 === 2 ? await onvo() : await fallido();
      if (i % 3 === 1) await P.archivar(o.id);
      const { evt } = pagar(o);
      const accion = [P.archivar, P.restaurar, P.cancelar][i % 3];
      const [w] = await Promise.all([webhook(evt), accion(o.id).catch(() => {})]);
      assert.equal(w, 200);
      const p = await db.obtener(o.id);
      assert.equal(p.archivado, undefined, `caso ${i}`);
      assert.equal(await enLista(o.id), true); assert.equal(await enArchivo(o.id), false);
      assert.ok(p.estado === 'pagado' ? p.codigo : p.estado === 'cancelado' && !p.codigo && p.incidencias.length === 1);
    }
  });

  t('archivar y restaurar a la vez dos personas: un solo cambio en cada caso', async () => {
    const { id } = await fallido();
    assert.equal((await Promise.allSettled([1, 2, 3].map(() => P.archivar(id)))).filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal((await Promise.allSettled([1, 2, 3].map(() => P.restaurar(id)))).filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal((await db.obtener(id)).historialArchivo.length, 2);
  });

  t('una marca que quedó vieja (p. ej. por una versión anterior del sitio) se corrige al abrir «Archivados»', async () => {
    const { id } = await fallido();
    await P.archivar(id);
    // Escritura directa, como haría el código anterior, que no conocía el archivado.
    const crudo = { ...(await db.obtener(id)), incidencias: [{ clave: 'z', detalle: 'Pago por revisar' }] };
    if (almacen === 'upstash') sim.redis.get('cert:pedido:' + id).v = JSON.stringify(crudo);
    else { const f = join(dir, 'certificados.json'), { readFileSync, writeFileSync } = await import('node:fs'); const j = JSON.parse(readFileSync(f)); j.pedidos[id] = crudo; writeFileSync(f, JSON.stringify(j)); }
    assert.equal(await enArchivo(id), false);
    assert.equal(await enLista(id), true);
  });

  t('orden: el último archivado aparece primero', async () => {
    const ids = [await sinpe(), await sinpe()];
    for (const id of ids) { await P.cancelar(id); await new Promise((r) => setTimeout(r, 5)); }
    assert.deepEqual((await admin({ accion: 'archivados' })).d.pedidos.slice(0, 2).map((p) => p.id), ids.reverse());
  });

  t('búsqueda y filtros de archivados en el servidor, sin mezclar activos', async () => {
    const id = await sinpe();
    await db.modificar(id, (p) => ({ ...p, comprador: { nombre: 'María Ureña', correo: 'maria.unica@example.com', telefono: '+50660012233' } }));
    const buscar = async (filtro) => (await admin({ accion: 'archivados', filtro })).d.pedidos.map((p) => p.id);
    assert.deepEqual(await buscar({ texto: 'urena' }), []);
    await admin({ accion: 'cancelar', id });
    for (const texto of ['urena', 'MARIA.UNICA@', '6001-2233', id.toLowerCase()]) assert.deepEqual(await buscar({ texto }), [id], texto);
    assert.deepEqual(await buscar({ texto: 'urena', tipo: 'fallido' }), []);
    assert.deepEqual(await buscar({ texto: 'urena', metodo: 'sinpe', tipo: 'cancelado' }), [id]);
    assert.deepEqual(await buscar({ texto: 'urena', desde: '2099-01-01' }), []);
    assert.ok((await buscar({ tipo: 'fallido' })).length === 0 || (await buscar({ tipo: 'fallido' })).every((x) => x !== id));
  });

  t('muchos archivados no quitan sitio a los activos; se cargan de 20 en 20 sin repetir ni saltar', async () => {
    const base = await db.obtener(await sinpe());
    const activosAntes = new Set((await panel()).map((p) => p.id));
    const letra = (i) => 'PZ' + String(i).padStart(4, '0').replace(/0/g, 'A').replace(/1/g, 'B');
    const lote = 270;
    const nuevo = Date.now() + 60_000;
    for (let i = 0; i < lote; i++) await db.crear({ ...base, id: letra(i), creado: new Date(nuevo + i).toISOString(), comprador: { ...base.comprador, nombre: 'Lote' } });
    const enLinea = (await panel()).length;
    assert.equal(enLinea, 200, 'el límite de activos sigue siendo 200');
    for (let i = 0; i < lote; i++) await P.cancelar(letra(i));
    const activos = (await panel()).map((p) => p.id);
    assert.deepEqual(new Set(activos), activosAntes, 'los 270 archivados, todos más recientes, no ocupan sitio');
    const vistos = [];
    let desde = 0, paginas = 0;
    while (desde !== null) {
      const { d } = await admin({ accion: 'archivados', desde, filtro: { texto: 'lote' } });
      assert.ok(d.pedidos.length <= 20); vistos.push(...d.pedidos.map((p) => p.id)); desde = d.siguiente; paginas++;
      assert.ok(paginas < 40);
    }
    assert.equal(vistos.length, lote); assert.equal(new Set(vistos).size, lote);
    const { d } = await admin({ accion: 'archivados_cifras', desde: '' });
    const filas = d.filas.map((f) => f.id);
    assert.equal(new Set(filas).size, filas.length, 'sin repetidos');
    const mios = new Set(Array.from({ length: lote }, (_, i) => letra(i)));
    assert.equal(filas.filter((x) => mios.has(x)).length, lote, 'otros: ' + filas.filter((x) => x.startsWith('PZ') && !mios.has(x)));
    assert.doesNotMatch(JSON.stringify(d), /example\.com|Lote|8888/, 'para las estadísticas no viajan datos del cliente');
  });

  t('restaurar un pedido muy antiguo lo hace visible aunque haya más de 200 activos más recientes', async () => {
    const base = await db.obtener(await sinpe());
    await db.crear({ ...base, id: 'PVIEJ2', creado: '2024-01-01T12:00:00.000Z' });
    await P.cancelar('PVIEJ2');
    for (let i = 0; i < 205; i++) await db.crear({ ...base, id: 'PY' + String(i).padStart(4, '0'), creado: new Date(Date.now() - 1000 - i).toISOString() });
    await P.restaurar('PVIEJ2');
    assert.equal(await enLista('PVIEJ2'), true);
    assert.equal((await db.obtener('PVIEJ2')).creado, '2024-01-01T12:00:00.000Z', 'la fecha del pedido no cambia');
  });

  t('estadísticas: archivar cancelados y fallidos no altera ni ventas ni totales', async () => {
    const { cifras } = await import('../tarjetas-de-regalo/panel/ventas.mjs');
    const mirar = async () => { const a = (await db.listar(5000)).filter((p) => !p.archivado).map((p) => p.id), { d } = await admin({ accion: 'archivados_cifras', desde: '' }); return { a, d }; };
    const f = await fallido(), s = await sinpe();
    await db.modificar(s, (p) => ({ ...p, estado: 'cancelado', canceladoEn: new Date().toISOString() })); // cancelado antes de existir el archivado
    const vista = async (ids) => { const v = []; for (const id of ids) { const p = await db.obtener(id); v.push({ ...p, estadoPago: pagos.estadoVisible(p) }); } return v; };
    const antes = cifras(await vista([f.id, s].map((x) => x)));
    await P.archivar(f.id); await P.archivar(s);
    const { d } = await mirar();
    // Los pedidos de prueba no suman nunca: se comparan como si fueran reales.
    const real = (l) => l.map((p) => ({ ...p, modo: 'live' }));
    assert.deepEqual(cifras(real(d.filas.filter((x) => [f.id, s].includes(x.id)))).cancelados.n, 1);
    assert.deepEqual(cifras(real(d.filas.filter((x) => [f.id, s].includes(x.id)))).fallidos.n, 1);
    assert.equal(antes.ventas, 0);
  });
}
