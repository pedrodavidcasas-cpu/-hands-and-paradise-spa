/*
 * Mejoras de la página de compra de tarjetas de regalo (español e inglés) que NO intervienen en la venta:
 *  - cambiar de idioma sin perder la tarjeta que se está armando ni las instrucciones de pago;
 *  - ver la muestra en grande;
 *  - no dejar enviar caracteres que la tarjeta no puede imprimir (emojis), explicándolo.
 * Vive aparte de tienda.mjs a propósito: solo lee y rellena la página como lo haría una persona.
 * No llama a /api, no crea pedidos y no conoce códigos. Si fallara, la compra sigue igual.
 */
import { enlaceWhatsApp } from '/certificados/js/reserva.mjs';

const IDIOMA = document.documentElement.lang === 'en' ? 'en' : 'es';
const T = {
  es: {
    miles: '.', sin: 'sin completar',
    muestra: (d) => `Muestra de la tarjeta, diseño «${d.diseno}». Para: ${d.para}. De: ${d.de}. Servicios: ${d.servicios}. Mensaje: ${d.mensaje}.`,
    letras: 'Los emojis y algunos símbolos no se pueden imprimir en la tarjeta. Quita estos para continuar: ',
    errLetras: 'La tarjeta tiene emojis o símbolos que no se pueden imprimir. Quítalos para continuar.', invisible: '(carácter invisible)',
    dest: (c) => ` y a ${c}`,
    wa: (id, total) => `Hola, ya hice el SINPE del pedido ${id} (tarjeta de regalo, ${total}). Les envío el comprobante.`,
  },
  en: {
    miles: ',', sin: 'not filled in',
    muestra: (d) => `Gift card sample, “${d.diseno}” design. To: ${d.para}. From: ${d.de}. Services: ${d.servicios}. Message: ${d.mensaje}.`,
    letras: 'Emojis and some symbols can’t be printed on the card. Remove these to continue: ',
    errLetras: 'The card has emojis or symbols that can’t be printed. Please remove them to continue.', invisible: '(invisible character)',
    dest: (c) => ` and to ${c}`,
    wa: (id, total) => `Hi, I made the SINPE payment for order ${id} (gift card, ${total}). Here is the receipt.`,
  },
}[IDIOMA];

const $ = (id) => document.getElementById(id);
const oculto = (el) => el.classList.contains('oculto');
const colones = (n) => '₡' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, T.miles);
const CAMPOS = ['para', 'de', 'mensaje', 'c-nombre', 'c-correo', 'c-tel', 'd-correo'];

// tienda.mjs carga fuentes y catálogo antes de activar el formulario; está lista cuando hay un diseño elegido.
const LISTO = '.diseno[aria-pressed=true]';
const tiendaLista = new Promise((ok) => {
  if (document.querySelector(LISTO)) return ok();
  const o = new MutationObserver(() => { if (document.querySelector(LISTO)) { o.disconnect(); ok(); } });
  o.observe($('disenos'), { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-pressed'] });
});

// ---------- cambio de idioma ----------
// El borrador pasa por sessionStorage (solo esta pestaña) y se borra en cuanto la otra página lo recupera.
const CLAVE = 'hp-borrador';
let orden = []; // servicios en el orden en que se eligieron: así salen impresos en la tarjeta
let recuperado = false;
$('servicios').addEventListener('change', (e) => {
  orden = orden.filter((id) => id !== e.target.value);
  if (e.target.checked) orden.push(e.target.value);
  describir();
});
const leer = () => { try { return JSON.parse(sessionStorage.getItem(CLAVE) || 'null'); } catch { return null; } };
const olvidar = () => { try { sessionStorage.removeItem(CLAVE); } catch {} };

function borrador() {
  if (!oculto($('pago'))) {
    return { pago: { id: $('p-id').textContent, total: $('p-total').dataset.valor, num: $('p-num').textContent, titular: $('p-titular').textContent,
      desc: $('p-desc').textContent, correo: $('p-correo').textContent, dest: $('d-correo').value.trim() || $('p-dest').dataset.correo || '' } };
  }
  return {
    campos: Object.fromEntries(CAMPOS.map((id) => [id, $(id).value])),
    diseno: (document.querySelector(LISTO)?.dataset.id || '').replace(/-en$/, ''),
    servicios: orden,
    metodo: document.querySelector('input[name=metodo]:checked')?.value,
    y: scrollY,
  };
}

const enlace = $('cambiar-idioma');
const enRegreso = new URLSearchParams(location.search).has('pago');
if (enRegreso) enlace.search = location.search; // de vuelta del pago: el mismo pedido, en el otro idioma
enlace.addEventListener('click', (e) => {
  // Si la página aún no terminó de cargar se conserva el borrador anterior; en otra pestaña no hace falta.
  if (enRegreso || !recuperado || e.ctrlKey || e.metaKey || e.shiftKey) return;
  try { sessionStorage.setItem(CLAVE, JSON.stringify(borrador())); } catch {}
});

function recuperar(b) {
  if (b.pago) return mostrarInstrucciones(b.pago);
  const d = document.querySelector(`.diseno[data-id="${CSS.escape(b.diseno + (IDIOMA === 'en' ? '-en' : ''))}"]`);
  if (d) d.click();
  for (const id of b.servicios || []) {
    const c = document.querySelector(`#servicios input[value="${CSS.escape(id)}"]`);
    if (!c || c.checked) continue;
    c.click();
    const mas = c.closest('details');
    if (mas) mas.open = true; // que lo elegido quede a la vista
  }
  for (const id of CAMPOS) {
    if (!b.campos?.[id] || $(id).value) continue;
    $(id).value = b.campos[id];
    $(id).dispatchEvent(new Event('input', { bubbles: true }));
  }
  if (!oculto($('metodos'))) document.querySelector(`input[name=metodo][value="${CSS.escape(b.metodo || '')}"]`)?.click();
  scrollTo({ top: b.y || 0, behavior: 'instant' });
}

// Pedido SINPE ya registrado: se vuelven a mostrar sus instrucciones, sin registrar nada.
function mostrarInstrucciones(p) {
  $('armar').classList.add('oculto');
  $('pago').classList.remove('oculto');
  $('p-id').textContent = p.id;
  document.querySelectorAll('.p-id').forEach((x) => (x.textContent = p.id));
  $('p-total').textContent = colones(p.total);
  $('p-total').dataset.valor = p.total;
  $('p-num').textContent = p.num;
  $('p-titular').textContent = p.titular;
  $('p-desc').textContent = p.desc;
  $('p-correo').textContent = p.correo;
  $('p-dest').textContent = p.dest ? T.dest(p.dest) : '';
  $('p-dest').dataset.correo = p.dest;
  $('p-wa').href = enlaceWhatsApp(T.wa(p.id, colones(p.total)));
  scrollTo({ top: 0, behavior: 'instant' });
}

// ---------- caracteres que las fuentes de la tarjeta no tienen (el PDF los dejaría como un recuadro) ----------
const NO_IMPRIME = /[^\s\u0020-\u003b\u003d\u003f-\u007e\u00a0-\u00b4\u00b6-\u00ff\u0131\u0152\u0153\u02c6\u02da\u02dc\u0300-\u0304\u0308\u2013\u2014\u2018-\u201a\u201c-\u201e\u2022\u2026\u2039\u203a\u2044\u20ac\u2122\u2212]/u;
const trozos = (t) => (Intl.Segmenter ? [...new Intl.Segmenter(IDIOMA, { granularity: 'grapheme' }).segment(t)].map((s) => s.segment) : [...t]);
const IMPRESOS = ['para', 'de', 'mensaje'];
const rarosDe = (id) => trozos($(id).value).filter((c) => NO_IMPRIME.test(c));
// Los invisibles (llegan al pegar texto de otras apps) se nombran, porque no se ven.
const nombre = (c) => (/^[\p{Cf}\p{Cc}\p{M}]+$/u.test(c) ? T.invisible : c);
function revisarLetras() {
  for (const id of IMPRESOS) {
    if (rarosDe(id).length) $(id).setAttribute('aria-invalid', 'true');
    else $(id).removeAttribute('aria-invalid');
  }
  const raros = [...new Set(IMPRESOS.flatMap(rarosDe).map(nombre))];
  const aviso = raros.length ? T.letras + raros.slice(0, 6).join(' ') : '';
  if ($('aviso-letras').textContent !== aviso) $('aviso-letras').textContent = aviso;
  $('quitar-letras').classList.toggle('oculto', !raros.length);
  if (!raros.length && $('error').dataset.tipo === 'letras') { $('error').textContent = ''; $('error').dataset.tipo = ''; }
}
// Nada se borra solo: la persona lo corrige a mano o pulsa este botón.
$('quitar-letras').addEventListener('click', () => {
  const primero = IMPRESOS.find((id) => rarosDe(id).length);
  for (const id of IMPRESOS) {
    if (!rarosDe(id).length) continue;
    $(id).value = trozos($(id).value).filter((c) => !NO_IMPRIME.test(c)).join('').replace(/ {2,}/g, ' ').trim();
    $(id).dispatchEvent(new Event('input', { bubbles: true }));
  }
  if (primero) $(primero).focus();
});
// Con caracteres que no se imprimen, el formulario no se envía: se explica y se lleva al campo.
document.addEventListener('submit', (e) => {
  const id = e.target === $('form') && IMPRESOS.find((x) => rarosDe(x).length);
  if (!id) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  revisarLetras();
  $('error').textContent = T.errLetras;
  $('error').dataset.tipo = 'letras';
  $(id).focus();
}, true);

// ---------- muestra: descripción para lectores de pantalla y vista en grande ----------
function describir() {
  const serv = orden.map((id) => document.querySelector(`#servicios input[value="${CSS.escape(id)}"]`)?.closest('label').querySelector('.n').textContent).filter(Boolean);
  $('lienzo').setAttribute('aria-label', T.muestra({
    diseno: document.querySelector(LISTO + ' span')?.textContent || '',
    para: $('para').value.trim() || T.sin, de: $('de').value.trim() || T.sin, servicios: serv.join(', ') || T.sin, mensaje: $('mensaje').value.trim() || T.sin,
  }));
}
$('disenos').addEventListener('click', describir);
['para', 'de', 'mensaje'].forEach((id) => $(id).addEventListener('input', () => { revisarLetras(); describir(); }));

const grande = $('muestra-grande');
if (typeof grande.showModal === 'function') {
  $('ampliar').classList.remove('oculto');
  $('ampliar').addEventListener('click', () => {
    const o = $('lienzo'), c = $('lienzo-grande');
    c.width = o.width; c.height = o.height;
    c.getContext('2d').drawImage(o, 0, 0);
    c.setAttribute('aria-label', o.getAttribute('aria-label'));
    grande.showModal();
    const caja = c.parentElement; // en celular se empieza por la zona de los textos, no por la foto
    caja.scrollLeft = (caja.scrollWidth - caja.clientWidth) * 0.72;
  });
  $('cerrar-muestra').addEventListener('click', () => grande.close());
  grande.addEventListener('click', (e) => { if (e.target === grande) grande.close(); });
}

await tiendaLista;
const previo = leer();
if (previo && !enRegreso) {
  try { recuperar(previo); } finally { olvidar(); }
}
recuperado = true;
revisarLetras();
describir();
document.documentElement.dataset.experiencia = 'lista';
