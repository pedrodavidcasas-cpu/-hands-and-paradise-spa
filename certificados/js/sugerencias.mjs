/*
 * Sugerencias opcionales y resumen más claro en la compra de tarjetas de regalo (español e inglés).
 * No interviene en la venta: para añadir, cambiar o quitar un servicio marca o desmarca su casilla de la lista,
 * igual que haría la persona. El total, la vista previa y el pedido siguen siendo cosa de tienda.mjs, y el
 * precio que se cobra lo decide siempre el servidor. Si este archivo fallara, la compra sigue igual.
 */
import { complementos, masDuracion, ahorro, FICHAS } from '/certificados/js/recomendaciones.mjs';
import { maquetar, textoQueCabe, FUENTES } from '/certificados/js/maquetar.mjs';

const IDIOMA = document.documentElement.lang === 'en' ? 'en' : 'es';
const T = {
  es: {
    miles: '.', agregar: 'Agregar', agregarA: (n) => `Agregar ${n} a la tarjeta`, quitar: 'Quitar', quitarA: (n) => `Quitar ${n}`,
    mas: '¿Quieres disfrutar de más tiempo?', cambio: (de, a, d) => `Puedes cambiar «${de}» por «${a}» por ${d} adicionales.`, cambiar: (m) => `Cambiar a ${m} min`,
    elegida: (m) => `Elegiste la versión de ${m} min`, vuelta: (de, d) => `Si lo prefieres, puedes volver a «${de}» (${d} menos).`, volver: (m) => `Volver a ${m} min`,
    agregado: (n, t) => `Agregaste «${n}». Total: ${t}.`, cambiado: (n, t) => `Ahora tienes «${n}». Total: ${t}.`, quitado: (n, t) => `Quitaste «${n}». Total: ${t}.`,
    recap: (n, t, m) => `${n} ${n === 1 ? 'servicio' : 'servicios'} · ${t} · ${m}`, sinpe: 'SINPE Móvil', tarjeta: 'Pago en línea',
    ahorro: (a, i) => `Ahorras ${a} frente a ${i} por separado`,
  },
  en: {
    miles: ',', agregar: 'Add', agregarA: (n) => `Add ${n} to the card`, quitar: 'Remove', quitarA: (n) => `Remove ${n}`,
    mas: 'Would you like more time to enjoy?', cambio: (de, a, d) => `You can switch “${de}” to “${a}” for an additional ${d}.`, cambiar: (m) => `Switch to ${m} min`,
    elegida: (m) => `You chose the ${m}-min version`, vuelta: (de, d) => `If you prefer, you can go back to “${de}” (${d} less).`, volver: (m) => `Back to ${m} min`,
    agregado: (n, t) => `You added “${n}”. Total: ${t}.`, cambiado: (n, t) => `You now have “${n}”. Total: ${t}.`, quitado: (n, t) => `You removed “${n}”. Total: ${t}.`,
    recap: (n, t, m) => `${n} ${n === 1 ? 'service' : 'services'} · ${t} · ${m}`, sinpe: 'SINPE Móvil', tarjeta: 'Online payment',
    ahorro: (a, i) => `You save ${a} compared with ${i} separately`,
  },
}[IDIOMA];

const $ = (id) => document.getElementById(id);
const colones = (n) => '₡' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, T.miles);
const casilla = (id) => document.querySelector(`#servicios input[value="${CSS.escape(id)}"]`);
const crear = (etiqueta, clase, texto) => { const e = document.createElement(etiqueta); if (clase) e.className = clase; if (texto) e.textContent = texto; return e; };

let cat = null, elegidos = [], enCambio = false;
// Duraciones cambiadas desde aquí (id nuevo → id original), para poder volver. Dura lo que la pestaña.
const CLAVE = 'hp-duraciones';
let cambiadas = {};
try { cambiadas = JSON.parse(sessionStorage.getItem(CLAVE) || '{}') || {}; } catch {}

$('servicios').addEventListener('change', (e) => {
  elegidos = elegidos.filter((id) => id !== e.target.value);
  if (e.target.checked) elegidos.push(e.target.value);
  if (!enCambio) { avisar(''); pintar(); }
});
$('disenos').addEventListener('click', () => pintar());

// ---------- cambios en la compra: siempre a través de las casillas de la lista ----------
function dejar(ids) { // deja elegidos exactamente estos, en este orden (así salen impresos)
  enCambio = true;
  try {
    for (const id of [...elegidos]) casilla(id).click();
    for (const id of ids) casilla(id).click();
  } finally { enCambio = false; }
  pintar();
}
const servicio = (id) => cat.servicios.find((s) => s.id === id);
function agregar(id) {
  if (elegidos.includes(id)) return;
  casilla(id).click();
  avisar(T.agregado(servicio(id).nombre, $('total').textContent), id);
}
function quitar(id) {
  if (!elegidos.includes(id)) return;
  casilla(id).click();
  avisar(T.quitado(servicio(id).nombre, $('total').textContent));
}
function sustituir(de, a, volver) {
  if (!elegidos.includes(de) || elegidos.includes(a)) return;
  if (volver) delete cambiadas[de]; else cambiadas[a] = de;
  try { sessionStorage.setItem(CLAVE, JSON.stringify(cambiadas)); } catch {}
  dejar(elegidos.map((id) => (id === de ? a : id)));
  avisar(T.cambiado(servicio(a).nombre, $('total').textContent));
}

// Confirmación junto a las sugerencias (el resumen queda más abajo en el celular).
function avisar(texto, idQuitar) {
  const p = $('sugerencias-aviso');
  p.textContent = texto;
  if (idQuitar) p.append(' ', botonQuitar(idQuitar, T.quitar));
  if (texto) p.focus({ preventScroll: true });
}
function botonQuitar(id, texto) {
  const b = crear('button', 'quitar', texto);
  b.type = 'button';
  b.setAttribute('aria-label', T.quitarA(servicio(id).nombre));
  b.addEventListener('click', () => quitar(id));
  return b;
}

// ---------- ¿cabe en la tarjeta? (misma regla y mismas fuentes que la vista previa y el servidor) ----------
const ctx = document.createElement('canvas').getContext('2d');
const medir = (t, tam, f) => { ctx.font = `${FUENTES[f].estilo} ${FUENTES[f].peso} ${tam}px "${FUENTES[f].familia}"`; return ctx.measureText(t).width; };
function cabe(ids) {
  const diseno = cat.disenos.find((d) => d.id === document.querySelector('.diseno[aria-pressed=true]')?.dataset.id);
  if (!diseno) return false;
  const servicios = textoQueCabe(diseno, ids.map((id) => ({ ...servicio(id), cantidad: 1 })), medir);
  return !maquetar(diseno, { servicios }, medir).some((o) => o.texto.endsWith('…'));
}

// ---------- sugerencias ----------
function filaDuracion(titulo, texto, boton, alPulsar) {
  const f = crear('div', 'duracion'), t = crear('p');
  t.append(crear('b', '', titulo), ' ' + texto);
  const b = crear('button', 'sug-boton', boton);
  b.type = 'button';
  b.addEventListener('click', alPulsar);
  f.append(t, b);
  return f;
}
function tarjeta(s) {
  const f = crear('li', 'sugerencia'), img = crear('img'), caja = crear('div');
  Object.assign(img, { alt: '', loading: 'lazy', width: 72, height: 72, src: FICHAS[s.id].imagen });
  caja.append(crear('b', '', s.nombre), crear('small', '', FICHAS[s.id][IDIOMA]), crear('span', 'sug-precio', colones(s.precio)));
  const b = crear('button', 'sug-boton', T.agregar);
  b.type = 'button';
  b.dataset.id = s.id;
  b.setAttribute('aria-label', T.agregarA(s.nombre));
  b.addEventListener('click', () => agregar(s.id));
  f.append(img, caja, b);
  return f;
}
function pintar() {
  if (!cat || enCambio) return;
  const duraciones = elegidos.map((id) => {
    const original = cambiadas[id];
    if (original && !elegidos.includes(original)) {
      const m = masDuracion(original, cat.servicios);
      if (m && m.a.id === id) return filaDuracion(T.elegida(m.minA), T.vuelta(m.de.nombre, colones(m.diferencia)), T.volver(m.minDe), () => sustituir(id, original, true));
    }
    const m = masDuracion(id, cat.servicios);
    if (!m || elegidos.includes(m.a.id) || !cabe(elegidos.map((x) => (x === id ? m.a.id : x)))) return null;
    return filaDuracion(T.mas, T.cambio(m.de.nombre, m.a.nombre, colones(m.diferencia)), T.cambiar(m.minA), () => sustituir(id, m.a.id));
  }).filter(Boolean);
  const otros = complementos(elegidos, cat.servicios, { tope: cat.maxServicios, cabe });
  $('sug-duracion').replaceChildren(...duraciones);
  $('sug-lista').replaceChildren(...otros.map(tarjeta));
  $('sugerencias').classList.toggle('oculto', !otros.length);
}

// ---------- resumen ----------
// tienda.mjs vuelve a escribir la lista en cada cambio; aquí solo se le añade lo que falta.
function completarResumen() {
  if (!cat) return;
  const filas = [...$('lista-resumen').children];
  if (elegidos.length && filas.length === elegidos.length) {
    filas.forEach((li, i) => {
      if (li.dataset.id) return;
      const id = elegidos[i], a = ahorro(id, cat.servicios);
      li.dataset.id = id;
      if (a) li.children[0].append(crear('small', 'ahorro', T.ahorro(colones(a.ahorro), colones(a.individual))));
      const b = botonQuitar(id, '✕');
      b.addEventListener('click', () => $('recap').focus({ preventScroll: true }));
      li.append(b);
    });
  }
  const metodo = document.querySelector('input[name=metodo]:checked')?.value === 'tarjeta' && !$('metodos').classList.contains('oculto') ? T.tarjeta : T.sinpe;
  $('recap').textContent = elegidos.length ? T.recap(elegidos.length, $('total').textContent, metodo) : '';
}
new MutationObserver(completarResumen).observe($('lista-resumen'), { childList: true });
$('metodos').addEventListener('change', completarResumen);

// tienda.mjs está lista cuando hay un diseño elegido; el catálogo es el mismo que ella usa.
const LISTO = '.diseno[aria-pressed=true]';
await Promise.all([
  new Promise((ok) => {
    if (document.querySelector(LISTO)) return ok();
    const o = new MutationObserver(() => { if (document.querySelector(LISTO)) { o.disconnect(); ok(); } });
    o.observe($('disenos'), { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-pressed'] });
  }),
  fetch('/api/certificados/catalogo?idioma=' + IDIOMA).then((r) => r.json()).then((d) => (cat = d)),
]);
completarResumen();
pintar();
document.documentElement.dataset.sugerencias = 'listas';
