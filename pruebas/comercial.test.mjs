// Decisiones comerciales de la propietaria (diciembre de 2026): precio, duraciones, vigencia, condiciones y textos.
// Y lo más importante: los pedidos y certificados anteriores conservan sus importes, fechas, PDF y correos.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crearSimuladores } from './simuladores.mjs';

const dir = mkdtempSync(join(tmpdir(), 'hp-com-'));
Object.assign(process.env, { CERT_DATOS_DIR: dir, RESEND_API_KEY: 're_simulado', CERT_CLAVE_ADMIN: 'clave-de-prueba-123', ONVO_PAYMENTS_ENABLED: 'true', ONVO_MODE: 'test',
  ONVO_SECRET_KEY: 'onvo_test_secret_key_simulada', ONVO_WEBHOOK_SECRET: 'whsec_simulado', ONVO_CORREO_PRUEBAS: 'pruebas@example.com' });
for (const k of ['VERCEL', 'VERCEL_ENV', 'VERCEL_URL', 'KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL', 'CERTIFICADOS_SPA_KV_REST_API_URL', 'PREVIEW_KV_REST_API_URL']) delete process.env[k];

let sim, db, P, C, medir, D, M;
before(async () => {
  sim = crearSimuladores();
  db = await import('../api/_lib/almacen.mjs'); P = await import('../api/_lib/pedidos.mjs'); C = await import('../api/_lib/catalogo.mjs');
  D = (await import('../api/_lib/disenos.mjs')).DISENOS; M = await import('../certificados/js/maquetar.mjs'); medir = await (await import('../api/_lib/pdf.mjs')).medidor();
});
after(() => { sim.restaurar(); rmSync(dir, { recursive: true, force: true }); });

const leer = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const entrada = (servicios, extra = {}) => ({ idioma: 'es', condiciones: '2026-12', diseno: 'dia-de-la-madre', servicios: servicios.map((id) => ({ id, cantidad: 1, precio: 1 })), para: 'Ana', de: 'Luis', mensaje: 'Feliz día',
  comprador: { nombre: 'Luis Prueba', correo: 'luis@example.com', telefono: '88888888' }, destinatario: { correo: 'ana@example.com' }, ...extra });
const masMeses = (iso, m) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() + m); return d.toISOString().slice(0, 10); };

test('precio y duraciones: solo cambia lo aprobado respecto al catálogo de producción', () => {
  const precios = { 'cubano-50': 33900, 'relajante-50': 28250, 'relajante-80': 39500, 'terapeutico-50': 33900, 'terapeutico-80': 50850, 'deportivo-50': 33900, 'deportivo-80': 50850, 'descontracturante-50': 33900,
    'descontracturante-80': 45200, 'piedras-50': 28250, 'piedras-80': 39500, 'ventosas-50': 28250, 'ventosas-80': 39500, 'drenaje-50': 28250, 'drenaje-80': 39500, 'localizado-25': 16950, 'shiatsu-50': 33900,
    'acupresion-25': 16950, 'reflexologia-25': 16950, 'cuatro-manos-50': 75000, 'cuatro-manos-80': 90000, 'parejas-50': 50000, 'parejas-80': 75000, limpieza: 25000, acne: 25000, bioage: 35000, 'hilos-seda': 25000,
    despigmentante: 35000, 'peeling-t35p': 40000, 'peeling-antioxidante': 25000, lifting: 25000, 'paquete-1': 60000, 'paquete-2': 75000, 'paquete-3': 50000, 'paquete-4': 45000 };
  assert.deepEqual(Object.fromEntries(C.CATALOGO.map((s) => [s.id, s.precio])), precios);
  const min = { limpieza: 60, 'hilos-seda': 60, acne: 90, bioage: 60, despigmentante: 60, 'peeling-t35p': 60, 'peeling-antioxidante': 60, lifting: 60, 'cubano-50': 50 };
  for (const [id, m] of Object.entries(min)) for (const l of ['es', 'en']) {
    const s = C.enIdioma(C.POR_ID[id], l);
    assert.ok(s.nombre.endsWith(` (${m} min)`) && s.corto.endsWith(` ${m} min`) && s.breve + ` ${m} min` === s.corto, s.nombre);
  }
});

test('servidor: el Deportivo de 50 min se cobra a 33.900 por SINPE y por ONVO, diga lo que diga el navegador', async () => {
  assert.equal((await P.crearPedido(entrada(['deportivo-50']))).total, 33900);
  assert.equal((await P.crearPedido(entrada(['deportivo-50', 'reflexologia-25']))).total, 50850);
  const { POST } = await import('../api/pagos/tarjeta-regalo.mjs');
  const r = await POST(new Request('http://localhost:3000/api/pagos/tarjeta-regalo', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.2.3.4' }, body: JSON.stringify({ ...entrada(['deportivo-50']), claveIdempotencia: 'k'.repeat(24) }) }));
  assert.equal(r.status, 200);
  assert.deepEqual(sim.onvo.creaciones.at(-1).lineItems.map((i) => [i.unitAmount, i.currency]), [[3390000, 'CRC']]);
});

test('certificados nuevos: tres meses, condiciones guardadas en el pedido y correos con las condiciones aprobadas', async () => {
  for (const idioma of ['es', 'en']) {
    const n0 = sim.correo.enviados.length;
    const p = await P.crearPedido(entrada(['relajante-50', 'reflexologia-25'], { idioma, diseno: idioma === 'en' ? 'dia-de-la-madre-en' : 'dia-de-la-madre' }));
    assert.deepEqual(p.condiciones, { version: '2026-12', vigenciaMeses: 3, unaVisita: true });
    const f = await P.confirmarPago(p.id);
    assert.equal(f.vence, masMeses(f.pagadoEn, 3));
    assert.equal(P.datosTarjeta(f).unaVisita, true);
    const correos = sim.correo.enviados.slice(n0).filter((c) => c.para !== 'handsandparadise94@gmail.com');
    assert.equal(correos.length, 3, 'instrucciones, comprador y destinatario');
    const textos = idioma === 'es' ? [/3 meses/, /misma visita/, /reserva previa es obligatoria/, /recargo del 30% .*SINPE Móvil y se cobra por separado/] : [/3 months/, /single visit/, /Advance booking is required/, /30% fee .*SINPE Móvil and charged separately/];
    for (const c of correos) for (const t of textos) assert.match(c.html, t);
  }
  const uno = await P.crearPedido(entrada(['relajante-50']));
  assert.equal(P.datosTarjeta(uno).unaVisita, false, 'con un solo servicio no hace falta');
});

// Pedido tal como lo guardaba la versión de producción: sin «condiciones» y con el precio y los nombres de entonces.
const antiguo = (id, extra = {}) => ({ id, estado: 'pendiente', creado: '2026-12-01T15:00:00.000Z', idioma: 'es', diseno: 'dia-de-la-madre', para: 'Ana', de: 'Luis', mensaje: 'Feliz día',
  servicios: [{ id: 'deportivo-50', nombre: 'Masaje Deportivo de Descargas (50 min)', corto: 'Masaje Deportivo 50 min', nombreEs: 'Masaje Deportivo de Descargas (50 min)', precio: 33950, cantidad: 1 }, { id: 'limpieza', nombre: 'Limpieza Profunda', corto: 'Limpieza Facial Profunda', nombreEs: 'Limpieza Profunda', precio: 25000, cantidad: 1 }],
  serviciosTexto: 'Masaje Deportivo 50 min + Limpieza Facial Profunda', total: 58950, comprador: { nombre: 'Luis Prueba', correo: 'luis@example.com', telefono: '88888888' }, destinatario: { correo: 'ana@example.com' }, metodo: 'sinpe', ...extra });

test('pedido SINPE anterior y pendiente: al confirmarlo conserva importe, nombres, seis meses y los correos de entonces', async () => {
  await db.crear(antiguo('PVIEJ1'));
  const n0 = sim.correo.enviados.length;
  const f = await P.confirmarPago('PVIEJ1');
  assert.equal(f.total, 58950);
  assert.equal(f.vence, masMeses(f.pagadoEn, 6));
  assert.deepEqual([f.servicios, f.serviciosTexto, f.condiciones], [antiguo('x').servicios, antiguo('x').serviciosTexto, undefined]);
  assert.equal(P.datosTarjeta(f).unaVisita, false);
  for (const c of sim.correo.enviados.slice(n0)) assert.doesNotMatch(c.html, /30%|misma visita|3 meses|Condiciones de la tarjeta/);
});

test('pedido ONVO anterior y pendiente: se cobra el importe original y conserva los seis meses', async () => {
  const { conciliarPedido } = await import('../api/_lib/pagos-tarjetas.mjs');
  const onvo = await import('../api/_lib/pagos/onvo.mjs');
  assert.equal(onvo.configuracion().modo, 'test');
  const { POST } = await import('../api/pagos/tarjeta-regalo.mjs');
  const r = await (await POST(new Request('http://localhost:3000/api/pagos/tarjeta-regalo', { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': '10.2.3.5' }, body: JSON.stringify({ ...entrada(['deportivo-50']), claveIdempotencia: 'v'.repeat(24) }) }))).json();
  const id = await db.claveLeer('cert:ref:' + r.ref);
  await db.modificar(id, (p) => { const { condiciones, ...x } = p; return { ...x, total: 33950, servicios: [{ ...x.servicios[0], precio: 33950 }] }; }); // como lo guardaba producción
  const p = await db.obtener(id);
  sim.onvo.pagar(p.pago.intentos.at(-1).sesionId, { amount: 3395000 });
  const { pedido } = await conciliarPedido(id);
  assert.deepEqual([pedido.estado, pedido.total, pedido.vence], ['pagado', 33950, masMeses(pedido.pagadoEn, 6)]);
});

test('certificado ya emitido: ni la fecha, ni el código, ni el PDF, ni el canje cambian', async () => {
  const a = antiguo('PVIEJ2', { estado: 'pagado', codigo: 'HP-VIEJ2', pagadoEn: '2026-12-02T15:00:00.000Z', vence: '2099-06-02' });
  await db.crear(a); await db.reservarCodigo('HP-VIEJ2', 'PVIEJ2');
  assert.deepEqual(await db.obtener('PVIEJ2'), a);
  const ops = M.maquetar(D.find((d) => d.id === a.diseno), P.datosTarjeta(a), medir).map((o) => o.texto);
  assert.ok(ops.includes('Masaje Deportivo 50 min + Limpieza Facial Profunda') && ops.some((t) => /^02\/06\/(20)?99$/.test(t)) && ops.includes('Reserva previa obligatoria. Sujeto a disponibilidad.'));
  const c = await P.canjear('HP-VIEJ2');
  assert.deepEqual([c.estado, c.vence, c.total], ['canjeado', '2099-06-02', 58950]);
});

test('certificado nuevo con varios servicios: la condición larga cabe en los 16 diseños sin mover nada más', () => {
  for (const d of D) {
    const datos = { para: 'Ana', de: 'Luis', servicios: 'X', mensaje: 'Hola', codigo: 'HP-AAAAA', vence: ['24/03/2027'] };
    const a = M.maquetar(d, datos, medir), b = M.maquetar(d, { ...datos, unaVisita: true }, medir), o = b.at(-1);
    assert.deepEqual(a.slice(0, -1), b.slice(0, -1), d.id);
    assert.match(o.texto, d.idioma === 'es' ? /en una sola visita\.$/ : /in one visit\.$/);
    assert.ok(o.x + medir(o.texto, o.tam, o.fuente) < 1600 && o.y < 921, d.id);
  }
});

test('duraciones en la tarjeta: nunca impiden una combinación que antes cabía', () => {
  for (const d of D.filter((_, i) => i % 3 === 0)) {
    const cat = C.CATALOGO.map((s) => C.enIdioma(s, d.idioma)), cabe = (t) => !M.maquetar(d, { servicios: t }, medir).some((o) => o.texto.endsWith('…'));
    for (const a of cat.filter((s) => s.breve)) for (const b of cat) if (a !== b && cabe(M.textoServicios([a, b].map((s) => ({ ...s, corto: s.breve || s.corto }))))) assert.ok(cabe(M.textoQueCabe(d, [a, b], medir)), `${d.id} ${a.id} ${b.id}`);
  }
});

test('importes no válidos: no se crea ni se confirma ningún pedido sin importe', async () => {
  for (const id of ['constructor', '__proto__', 'toString', 'hasOwnProperty', '', null, 5, ['limpieza'], {}]) await assert.rejects(P.crearPedido(entrada([id])), P.ErrorPedido, String(id));
  let i = 0;
  for (const total of [null, 0, -5, 1.5, '58950', undefined]) {
    const id = 'PMAL0' + i++;
    await db.crear(antiguo(id, { total }));
    await assert.rejects(P.confirmarPago(id), /importe válido/);
    const p = await db.obtener(id);
    assert.deepEqual([p.estado, p.codigo], ['pendiente', undefined]);
  }
});

test('portadas y tarjetas (ES/EN): políticas, acceso, parqueo, denominación y ningún ahorro sin demostrar', () => {
  const es = leer('index.html'), en = leer('en/index.html');
  for (const t of [/Experiencias de bienestar<\/p>/, /el mismo día de la cita, así como las inasistencias, tienen un recargo del 30%/, /se abona por SINPE Móvil/, /tarjeta de regalo, este recargo se cobra por separado/, /personas con movilidad reducida mediante rampa mecánica/, /segunda planta; no hay ascensor convencional/, /Parqueo compartido con el edificio/]) assert.match(es, t);
  for (const t of [/Wellness Experiences<\/p>/, /no-shows incur a 30% fee/, /payable by SINPE Móvil/, /gift card, this fee is charged separately/, /reduced mobility via a mechanical ramp/, /second floor; there is no conventional elevator/, /Parking shared with the building/]) assert.match(en, t);
  const todo = es + en + leer('tarjetas-de-regalo/index.html') + leer('en/gift-cards/index.html');
  assert.doesNotMatch(todo, /Combina y Ahorra|Combine &amp; Save|33[.,]950|<del|<s>|line-through|6<\/span> (meses|months)/);
});
