// Página de compra de tarjetas de regalo (español e inglés, según <html lang>).
import { maquetar, maquetarMensaje, textoServicios, FUENTES } from '/certificados/js/maquetar.mjs';

const IDIOMA = document.documentElement.lang === 'en' ? 'en' : 'es';
const T = {
  es: {
    miles: '.',
    notaServicios: (n) => `Puedes elegir hasta ${n} servicios por tarjeta. Los precios son los mismos del spa.`,
    verMas: (n) => `Ver ${n} más`,
    sinServicios: 'Aún no eliges servicios',
    phPara: 'Nombre de quien recibe', phDe: 'Tu nombre', phServ: 'Servicios que elijas',
    msjCorto: 'En este diseño cabe un mensaje corto (una línea).',
    msjLargo: 'El mensaje no cabe en este diseño: acórtalo un poco.',
    errMsj: 'El mensaje es muy largo para este diseño.',
    errCabe: 'El texto no cabe en la tarjeta: acorta los nombres o elige menos servicios.',
    errServ: 'Elige al menos un servicio.', errPara: 'Escribe para quién es la tarjeta.', errDe: 'Escribe de parte de quién es.',
    errNombre: 'Escribe tu nombre.', errCorreo: 'Revisa tu correo electrónico.', errTel: 'Revisa tu número de WhatsApp.',
    errDest: 'Revisa el correo de quien recibe el regalo.',
    registrando: 'Registrando pedido…', continuar: 'Continuar al pago',
    errRed: 'No pudimos registrar el pedido. Revisa tu conexión e inténtalo de nuevo.',
    dest: (c) => ` y a ${c}`,
    wa: (id, total) => `Hola, ya hice el SINPE del pedido ${id} (tarjeta de regalo, ${total}). Les envío el comprobante.`,
    copiado: '¡Copiado!', copiar: 'Copiar',
    vence: '··/··/····',
  },
  en: {
    miles: ',',
    notaServicios: (n) => `You can choose up to ${n} services per card. Prices are the same as at the spa.`,
    verMas: (n) => `Show ${n} more`,
    sinServicios: 'No services selected yet',
    phPara: 'Recipient’s name', phDe: 'Your name', phServ: 'Services you choose',
    msjCorto: 'This design fits a short message (one line).',
    msjLargo: 'The message doesn’t fit this design: please shorten it.',
    errMsj: 'The message is too long for this design.',
    errCabe: 'The text doesn’t fit on the card: shorten the names or choose fewer services.',
    errServ: 'Choose at least one service.', errPara: 'Enter who the gift card is for.', errDe: 'Enter who it is from.',
    errNombre: 'Enter your name.', errCorreo: 'Please check your email address.', errTel: 'Please check your WhatsApp number.',
    errDest: 'Please check the recipient’s email address.',
    registrando: 'Placing order…', continuar: 'Continue to payment',
    errRed: 'We couldn’t place your order. Check your connection and try again.',
    dest: (c) => ` and to ${c}`,
    wa: (id, total) => `Hi, I made the SINPE payment for order ${id} (gift card, ${total}). Here is the receipt.`,
    copiado: 'Copied!', copiar: 'Copy',
    vence: '··· ··, ····',
  },
}[IDIOMA];

const $ = (id) => document.getElementById(id);
const colones = (n) => '₡' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, T.miles);
const lienzo = $('lienzo');
const ctx = lienzo.getContext('2d');
const css = (f, tam) => `${FUENTES[f].estilo} ${FUENTES[f].peso} ${tam}px "${FUENTES[f].familia}"`;
const medir = (t, tam, f) => { ctx.font = css(f, tam); return ctx.measureText(t).width; };

let diseno, elegidos = [];
const imagenes = {};

// Mismas fuentes que el PDF, para que la vista previa sea fiel.
await Promise.all(Object.values(FUENTES).map(async (f) => {
  const ff = new FontFace(f.familia, `url(/certificados/fuentes/${f.archivo})`, { weight: String(f.peso), style: f.estilo });
  document.fonts.add(await ff.load());
}));

const cat = await fetch('/api/certificados/catalogo?idioma=' + IDIOMA).then((r) => r.json());
$('vigencia').textContent = cat.vigenciaMeses;
$('nota-servicios').textContent = T.notaServicios(cat.maxServicios);

// ---- diseños ----
const pedidoDiseno = new URLSearchParams(location.search).get('diseno');
cat.disenos.forEach((d, i) => {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'diseno';
  b.dataset.id = d.id;
  b.innerHTML = `<img src="${d.mini}" alt="" loading="${i < 4 ? 'eager' : 'lazy'}" width="480" height="270"><span></span>`;
  b.querySelector('span').textContent = d.nombre;
  b.onclick = () => elegirDiseno(d.id);
  $('disenos').appendChild(b);
});
function elegirDiseno(id) {
  diseno = cat.disenos.find((d) => d.id === id) || cat.disenos[0];
  document.querySelectorAll('.diseno').forEach((b) => b.setAttribute('aria-pressed', b.dataset.id === diseno.id));
  if (!imagenes[diseno.id]) {
    const img = new Image();
    img.src = diseno.imagen;
    imagenes[diseno.id] = img.decode().then(() => img);
  }
  dibujar();
}

// ---- servicios ----
const grupos = {};
cat.servicios.forEach((s) => (grupos[s.categoria] ||= []).push(s));
const VISIBLES = 6;
for (const [nombre, lista] of Object.entries(grupos)) {
  const h = document.createElement('div');
  h.className = 'cat';
  h.textContent = nombre;
  $('servicios').appendChild(h);
  const fila = (s) => {
    const l = document.createElement('label');
    l.className = 'servicio';
    l.innerHTML = `<input type="checkbox" value="${s.id}"><span class="n"></span><span class="p">${colones(s.precio)}</span>`;
    l.querySelector('.n').textContent = s.nombre;
    return l;
  };
  lista.slice(0, VISIBLES).forEach((s) => $('servicios').appendChild(fila(s)));
  if (lista.length > VISIBLES) {
    const det = document.createElement('details');
    det.className = 'mas';
    det.innerHTML = `<summary>${T.verMas(lista.length - VISIBLES)}</summary>`;
    lista.slice(VISIBLES).forEach((s) => det.appendChild(fila(s)));
    $('servicios').appendChild(det);
  }
}
$('servicios').addEventListener('change', (e) => {
  const id = e.target.value;
  if (e.target.checked) elegidos.push(id); else elegidos = elegidos.filter((x) => x !== id);
  const lleno = elegidos.length >= cat.maxServicios;
  document.querySelectorAll('#servicios input').forEach((i) => (i.disabled = lleno && !i.checked));
  actualizar();
});

['para', 'de', 'mensaje'].forEach((id) => $(id).addEventListener('input', actualizar));

const items = () => elegidos.map((id) => ({ ...cat.servicios.find((s) => s.id === id), cantidad: 1 }));

let problema = '';
function actualizar() {
  const lista = items();
  const ul = $('lista-resumen');
  ul.innerHTML = '';
  if (!lista.length) ul.innerHTML = `<li><span>${T.sinServicios}</span></li>`;
  for (const s of lista) {
    const li = document.createElement('li');
    li.innerHTML = '<span></span><span></span>';
    li.children[0].textContent = s.nombre;
    li.children[1].textContent = colones(s.precio);
    ul.appendChild(li);
  }
  $('total').textContent = colones(lista.reduce((t, s) => t + s.precio, 0));
  dibujar();
}

async function dibujar() {
  if (!diseno) return;
  const img = await imagenes[diseno.id];
  const vacios = new Set([T.phPara, T.phDe, T.phServ]);
  const datos = {
    para: $('para').value.trim() || T.phPara,
    de: $('de').value.trim() || T.phDe,
    servicios: textoServicios(items()) || T.phServ,
    mensaje: $('mensaje').value.trim(),
    codigo: 'HP-·····',
    vence: T.vence,
  };
  ctx.clearRect(0, 0, lienzo.width, lienzo.height);
  ctx.drawImage(img, 0, 0, lienzo.width, lienzo.height);
  const ops = maquetar(diseno, datos, medir);
  for (const o of ops) {
    ctx.font = css(o.fuente, o.tam);
    ctx.fillStyle = o.color;
    ctx.globalAlpha = vacios.has(o.texto) || o.fuente === 'codigo' ? 0.45 : 1;
    ctx.fillText(o.texto, o.x, o.y);
  }
  ctx.globalAlpha = 1;

  // ¿Cabe todo?
  const m = maquetarMensaje(diseno.campos.mensaje, datos.mensaje, medir);
  const largo = $('mensaje').value.length;
  $('cuenta-msj').textContent = largo ? `${largo}/220` : '';
  $('aviso-msj').textContent = m.cabe ? (diseno.campos.mensaje.lineas === 1 ? T.msjCorto : '') : T.msjLargo;
  $('aviso-msj').className = m.cabe ? '' : 'mal';
  const cortado = ops.some((o) => o.fuente === 'campo' && o.texto.endsWith('…'));
  problema = !m.cabe ? T.errMsj : cortado ? T.errCabe : '';
  if (problema || $('error').dataset.tipo === 'cabe') { $('error').textContent = problema; $('error').dataset.tipo = problema ? 'cabe' : ''; }
}

elegirDiseno(cat.disenos.some((d) => d.id === pedidoDiseno) ? pedidoDiseno : cat.disenos[0].id);
actualizar();

// ---- enviar ----
$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = (t, el) => { $('error').textContent = t; $('error').dataset.tipo = ''; if (el) el.focus(); };
  if (!elegidos.length) return err(T.errServ, document.querySelector('#servicios input'));
  if (!$('para').value.trim()) return err(T.errPara, $('para'));
  if (!$('de').value.trim()) return err(T.errDe, $('de'));
  if (problema) return err(problema, $('mensaje'));
  if (!$('c-nombre').value.trim()) return err(T.errNombre, $('c-nombre'));
  if (!$('c-correo').checkValidity() || !$('c-correo').value) return err(T.errCorreo, $('c-correo'));
  if ($('c-tel').value.replace(/\D/g, '').length < 8) return err(T.errTel, $('c-tel'));
  if (!$('d-correo').checkValidity()) return err(T.errDest, $('d-correo'));
  err('');
  $('enviar').disabled = true;
  $('enviar').textContent = T.registrando;
  try {
    const r = await fetch('/api/certificados/pedido', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        idioma: IDIOMA,
        diseno: diseno.id,
        servicios: elegidos.map((id) => ({ id, cantidad: 1 })),
        para: $('para').value, de: $('de').value, mensaje: $('mensaje').value,
        comprador: { nombre: $('c-nombre').value, correo: $('c-correo').value, telefono: $('c-tel').value },
        destinatario: { correo: $('d-correo').value },
        web: $('web').value,
      }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || T.errRed);
    mostrarPago(d);
  } catch (ex) {
    err(ex.message || T.errRed);
    $('enviar').disabled = false;
    $('enviar').textContent = T.continuar;
  }
});

function mostrarPago(d) {
  $('armar').classList.add('oculto');
  $('pago').classList.remove('oculto');
  $('p-id').textContent = d.id;
  document.querySelectorAll('.p-id').forEach((x) => (x.textContent = d.id));
  $('p-total').textContent = colones(d.total);
  $('p-total').dataset.valor = String(d.total);
  $('p-num').textContent = d.sinpe.numero;
  $('p-titular').textContent = d.sinpe.titular;
  $('p-desc').textContent = 'Pedido ' + d.id;
  $('p-correo').textContent = d.correo;
  const dest = $('d-correo').value.trim();
  $('p-dest').textContent = dest ? T.dest(dest) : '';
  $('p-wa').href = 'https://wa.me/50660051314?text=' + encodeURIComponent(T.wa(d.id, colones(d.total)));
  window.scrollTo({ top: 0 });
  $('pago').focus();
}

document.querySelectorAll('.copiar').forEach((b) => b.addEventListener('click', async () => {
  const id = b.dataset.copiar;
  const texto = id === 'p-total-n' ? $('p-total').dataset.valor : id === 'p-num' ? $('p-num').textContent.replace(/\D/g, '') : $(id).textContent;
  try { await navigator.clipboard.writeText(texto); b.textContent = T.copiado; setTimeout(() => (b.textContent = T.copiar), 1500); } catch {}
}));
