// Reglas de las sugerencias, la mayor duración y el ahorro, contra el catálogo real y los diseños reales.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { CATALOGO, POR_ID, MAX_SERVICIOS, enIdioma } from '../api/_lib/catalogo.mjs';
import { DISENOS } from '../api/_lib/disenos.mjs';
import { medidor } from '../api/_lib/pdf.mjs';
import { maquetar, textoQueCabe } from '../certificados/js/maquetar.mjs';
import { COMPLEMENTOS, FICHAS, COMPOSICION, MAX_SUGERENCIAS, complementos, masDuracion, minutos, ahorro } from '../certificados/js/recomendaciones.mjs';

const ids = (l) => l.map((s) => s.id);

test('configuración: solo servicios del catálogo, todos contemplados, con ficha y sin precios ni duraciones copiados', () => {
  assert.deepEqual(Object.keys(COMPLEMENTOS).sort(), ids(CATALOGO).sort());
  const sugeridos = new Set(Object.values(COMPLEMENTOS).flat());
  for (const [id, lista] of Object.entries(COMPLEMENTOS)) {
    assert.equal(new Set(lista).size, lista.length, id);
    assert.ok(!lista.includes(id) && lista.every((x) => POR_ID[x]), id);
  }
  assert.deepEqual(Object.keys(FICHAS).sort(), [...sugeridos].sort());
  for (const f of Object.values(FICHAS)) {
    assert.ok(existsSync(new URL('..' + f.imagen, import.meta.url)), f.imagen);
    assert.doesNotMatch(f.es + f.en, /₡|\d/);
  }
});

test('sugerencias: consideran todo lo elegido, no repiten, respetan los máximos y se ocultan si no hay nada apropiado', () => {
  assert.deepEqual(complementos([], CATALOGO), []);
  // Lo aprobado por la propietaria, y nada más.
  const aprobado = {
    'reflexologia-25': ['relajante-50', 'relajante-80', 'piedras-50', 'piedras-80', 'terapeutico-50', 'terapeutico-80', 'deportivo-50', 'deportivo-80', 'localizado-25', 'descontracturante-50', 'descontracturante-80', 'cubano-50'],
    'hilos-seda': ['shiatsu-50', 'acupresion-25', 'cuatro-manos-50', 'cuatro-manos-80'],
    'relajante-50': ['reflexologia-25', 'limpieza', 'hilos-seda'],
  };
  for (const s of CATALOGO) assert.deepEqual(ids(complementos([s.id], CATALOGO)), Object.keys(aprobado).filter((k) => aprobado[k].includes(s.id)), s.id);
  assert.deepEqual(ids(complementos(['relajante-50', 'terapeutico-50'], CATALOGO)), ['reflexologia-25']);
  assert.deepEqual(complementos(['relajante-50', 'reflexologia-25'], CATALOGO), [], 'no repite lo ya elegido');
  assert.deepEqual(complementos(['relajante-50', 'peeling-t35p'], CATALOGO), [], 'uno sin sugerencias las apaga');
  assert.deepEqual(complementos(['no-existe'], CATALOGO), []);
  for (const a of ids(CATALOGO)) for (const b of ids(CATALOGO)) {
    if (a === b) continue;
    const r = ids(complementos([a, b], CATALOGO, { tope: MAX_SERVICIOS }));
    assert.ok(r.length <= MAX_SUGERENCIAS && !r.includes(a) && !r.includes(b));
    assert.deepEqual(new Set(ids(complementos([a, b], CATALOGO, { max: 9 }))), new Set(ids(complementos([b, a], CATALOGO, { max: 9 }))), 'no depende de cuál se eligió primero');
    assert.deepEqual(complementos([a, b, 'shiatsu-50'], CATALOGO, { tope: MAX_SERVICIOS }), [], 'tarjeta llena');
  }
});

test('sugerencias: el filtro descarta justo lo que el servidor rechazaría por no caber en la tarjeta', async () => {
  const medir = await medidor();
  let descartadas = 0, dadas = 0;
  for (const d of DISENOS) {
    const cat = CATALOGO.map((s) => enIdioma(s, d.idioma));
    const cabe = (l) => !maquetar(d, { servicios: textoQueCabe(d, l.map((id) => ({ ...cat.find((s) => s.id === id), cantidad: 1 })), medir) }, medir).some((o) => o.texto.endsWith('…'));
    for (const s of cat) {
      const r = complementos([s.id], cat, { cabe });
      dadas += r.length;
      for (const x of r) assert.ok(cabe([s.id, x.id]));
      if (ids(complementos([s.id], cat)).join() !== ids(r).join()) descartadas++;
    }
  }
  assert.ok(dadas > 150 && descartadas > 0, `${dadas} ${descartadas}`);
});

test('mayor duración: alternativas reales, siempre más larga, con la diferencia exacta del catálogo', () => {
  const pares = Object.fromEntries(CATALOGO.map((s) => [s.id, masDuracion(s.id, CATALOGO)]).filter(([, m]) => m).map(([id, m]) => [id, [m.a.id, m.diferencia]]));
  assert.deepEqual(pares, {
    'relajante-50': ['relajante-80', 11250], 'terapeutico-50': ['terapeutico-80', 16950], 'deportivo-50': ['deportivo-80', 16950],
    'descontracturante-50': ['descontracturante-80', 11300], 'piedras-50': ['piedras-80', 11250], 'ventosas-50': ['ventosas-80', 11250],
    'drenaje-50': ['drenaje-80', 11250], 'cuatro-manos-50': ['cuatro-manos-80', 15000], 'parejas-50': ['parejas-80', 25000],
  });
  for (const s of CATALOGO) {
    const m = masDuracion(s.id, CATALOGO);
    if (m) assert.ok(m.minA > m.minDe && m.diferencia === m.a.precio - s.precio && m.diferencia > 0);
    if (minutos(s.id)) for (const l of ['es', 'en']) assert.match(enIdioma(s, l).nombre, new RegExp(`\\b${minutos(s.id)} min`), 'la duración es la que dice el nombre');
  }
  assert.equal(masDuracion('relajante-80', CATALOGO), null);
  assert.equal(masDuracion('limpieza', CATALOGO), null);
  assert.equal(masDuracion('paquete-1', CATALOGO), null, 'el número del paquete no son minutos');
  assert.equal(masDuracion('no-existe', CATALOGO), null);
});

test('ahorro: solo con la composición confirmada y si existe de verdad', () => {
  assert.deepEqual(COMPOSICION, {}, 'ningún paquete tiene todavía su composición confirmada por el spa');
  for (const s of CATALOGO) assert.equal(ahorro(s.id, CATALOGO), null);
  // Composiciones simuladas, solo para comprobar el cálculo.
  assert.deepEqual(ahorro('paquete-1', CATALOGO, { 'paquete-1': ['relajante-80', 'limpieza'] }), { individual: 64500, paquete: 50000, ahorro: 14500 });
  assert.equal(ahorro('paquete-1', CATALOGO, { 'paquete-1': ['acupresion-25', 'limpieza'] }), null, 'por separado cuesta menos: no hay ahorro');
  assert.equal(ahorro('paquete-1', CATALOGO, { 'paquete-1': ['relajante-80', 'no-existe'] }), null);
});
