// Página de compra de tarjetas de regalo (español e inglés, según <html lang>).
import { maquetar, maquetarMensaje, textoQueCabe, FUENTES } from '/certificados/js/maquetar.mjs';
import { RESERVA, enlaceWhatsApp } from '/certificados/js/reserva.mjs';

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
    pagarTarjeta: (t) => `Ir al pago seguro · ${t}`, abriendo: 'Abriendo el pago seguro…',
    legalSinpe: 'Pago por SINPE Móvil.', legalTarjeta: 'Pago en línea en la página segura de ONVO Pay (no guardamos datos de tu tarjeta).',
    intro: 'Regala un momento de bienestar. Elige el diseño y los servicios, escribe tu mensaje y paga en línea o por SINPE Móvil: la tarjeta de regalo te llega en PDF por correo.',
    estados: {
      revisando: ['Revisando tu pago…', 'Un momento, estamos confirmando tu pago con ONVO Pay.'],
      pendiente_pago: ['Esperando la confirmación…', 'Si ya pagaste, no hace falta pagar de nuevo: apenas ONVO confirme el pago te enviamos la tarjeta por correo.'],
      cancelado_cliente: ['No se completó el pago', 'Saliste de la página de pago antes de terminar. Puedes intentarlo de nuevo cuando quieras.'],
      procesando: ['Tu pago se está procesando', 'El banco aún está confirmando el pago. Te enviaremos la tarjeta por correo en cuanto se confirme; no hace falta pagar de nuevo.'],
      pagado: ['¡Pago confirmado!', (d) => `Enviamos la tarjeta de regalo en PDF a ${d.correo}${d.destinatario ? ' y a ' + d.destinatario : ''}. Si no la ves en unos minutos, revisa la carpeta de spam.`],
      fallido: ['El pago no se completó', 'El banco no aprobó el pago. Puedes intentarlo de nuevo con otra tarjeta o pagar por SINPE Móvil.'],
      cancelado: ['Pedido cancelado', 'Este pedido fue cancelado. Si crees que es un error, escríbenos por WhatsApp.'],
      revision: ['Estamos revisando tu pago', 'Necesitamos revisar este pago antes de enviar la tarjeta. Te escribiremos pronto.'],
      otro: ['Pago en revisión', 'Este pedido tiene un reembolso o una revisión en curso. Escríbenos si tienes dudas.'],
      noEncontrado: ['No encontramos ese pago', 'Revisa el enlace o escríbenos por WhatsApp.'],
      lento: ['Seguimos esperando la confirmación', 'ONVO aún no nos confirma el pago. Si ya pagaste, te llegará la tarjeta por correo apenas se confirme. Si no llegaste a pagar, puedes intentarlo de nuevo.'],
    },
    prueba: ' (modo de prueba: esta tarjeta no es válida)',
    waPago: (id) => `Hola, tengo una consulta sobre el pago con tarjeta del pedido ${id}.`,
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
    pagarTarjeta: (t) => `Go to secure payment · ${t}`, abriendo: 'Opening secure payment…',
    legalSinpe: 'Payment by SINPE Móvil (Costa Rica).', legalTarjeta: 'Online payment on the secure ONVO Pay page (we never store your card details).',
    intro: 'Give the gift of wellness. Choose a design and services, write your message, and pay online or by SINPE Móvil: the gift card is emailed to you as a PDF.',
    estados: {
      revisando: ['Checking your payment…', 'One moment, we’re confirming your payment with ONVO Pay.'],
      pendiente_pago: ['Waiting for confirmation…', 'If you already paid, there’s no need to pay again: we’ll email the gift card as soon as ONVO confirms the payment.'],
      cancelado_cliente: ['Payment not completed', 'You left the payment page before finishing. You can try again whenever you like.'],
      procesando: ['Your payment is processing', 'The bank is still confirming the payment. We’ll email the gift card as soon as it’s confirmed; no need to pay again.'],
      pagado: ['Payment confirmed!', (d) => `We emailed the gift card as a PDF to ${d.correo}${d.destinatario ? ' and to ' + d.destinatario : ''}. If you don’t see it in a few minutes, check your spam folder.`],
      fallido: ['Payment not completed', 'The bank didn’t approve the payment. You can try again with another card or pay by SINPE Móvil.'],
      cancelado: ['Order cancelled', 'This order was cancelled. If you think this is a mistake, message us on WhatsApp.'],
      revision: ['We’re reviewing your payment', 'We need to review this payment before sending the gift card. We’ll be in touch soon.'],
      otro: ['Payment under review', 'This order has a refund or review in progress. Message us if you have questions.'],
      noEncontrado: ['Payment not found', 'Please check the link or message us on WhatsApp.'],
      lento: ['Still waiting for confirmation', 'ONVO hasn’t confirmed the payment yet. If you paid, the gift card will be emailed as soon as it’s confirmed. If you didn’t complete the payment, you can try again.'],
    },
    prueba: ' (test mode: this gift card is not valid)',
    waPago: (id) => `Hi, I have a question about the card payment for order ${id}.`,
  },
}[IDIOMA];

const $ = (id) => document.getElementById(id);
const colones = (n) => '₡' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, T.miles);

// ---- regreso desde ONVO: ?pago=<referencia> ----
// El estado lo decide SIEMPRE el servidor (que consulta a ONVO); la URL solo dice qué pedido mirar.
const PARAMS = new URLSearchParams(location.search);
const REF = PARAMS.get('pago');
if (REF) {
  $('armar').classList.add('oculto');
  $('estado-pago').classList.remove('oculto');
  $('ep-reservar').href = enlaceWhatsApp(RESERVA[IDIOMA].mensaje); // sin código: el código solo viaja por correo
  seguirPago(REF, PARAMS.get('cancelado') === '1');
}

function pintarEstado(clave, d) {
  const [titulo, texto] = T.estados[clave] || T.estados.otro;
  $('ep-titulo').textContent = titulo;
  $('ep-texto').textContent = (typeof texto === 'function' ? texto(d) : texto) + (d && d.prueba ? T.prueba : '');
  // «Reserva tu experiencia»: solo con el pago confirmado por el servidor; en cualquier otro estado, oculto.
  const pagado = clave === 'pagado' && !!d && d.estado === 'pagado';
  $('ep-reserva').classList.toggle('oculto', !pagado);
  $('ep-wa').classList.toggle('btn-sec', pagado); // el botón de dudas pasa a segundo plano
  $('ep-girando').classList.toggle('oculto', !['revisando', 'pendiente_pago', 'procesando'].includes(clave));
}

async function seguirPago(ref, cancelado) {
  pintarEstado('revisando');
  const inicio = Date.now();
  let d;
  for (let vuelta = 0; ; vuelta++) {
    try {
      const r = await fetch('/api/pagos/estado?ref=' + encodeURIComponent(ref), { cache: 'no-store' });
      if (r.status === 404) return pintarEstado('noEncontrado');
      if (r.ok) d = await r.json();
    } catch {}
    if (d) {
      $('ep-id').textContent = d.pedido;
      $('ep-total').textContent = colones(d.total);
      $('ep-wa').href = enlaceWhatsApp(T.waPago(d.pedido));
      const espera = ['pendiente_pago', 'procesando'].includes(d.estado);
      const lento = espera && Date.now() - inicio > 45000;
      const clave = d.estado === 'pendiente_pago' && cancelado ? 'cancelado_cliente' : lento && d.estado === 'pendiente_pago' ? 'lento' : d.estado;
      pintarEstado(clave, d);
      $('ep-reintentar').classList.toggle('oculto', !(d.puedeReintentar && (clave !== 'pendiente_pago')));
      if (!espera || (cancelado && d.estado === 'pendiente_pago')) return;
    }
    if (Date.now() - inicio > 10 * 60 * 1000) return;
    await new Promise((ok) => setTimeout(ok, Date.now() - inicio < 120000 ? 3000 : 15000));
  }
}

$('ep-reintentar').addEventListener('click', async () => {
  const b = $('ep-reintentar');
  b.disabled = true;
  try {
    const r = await fetch('/api/pagos/reintentar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref: REF }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    if (d.url) { location.assign(d.url); return; }
    seguirPago(REF, false);
  } catch (ex) {
    $('ep-texto').textContent = ex.message || T.errRed;
  }
  b.disabled = false;
});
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

// ---- forma de pago (la tarjeta solo aparece si el servidor la tiene configurada) ----
const conTarjeta = !!(cat.tarjeta && cat.tarjeta.disponible);
if (conTarjeta) {
  $('metodos').classList.remove('oculto');
  $('metodo-prueba').classList.toggle('oculto', !cat.tarjeta.prueba);
  $('intro-texto').textContent = T.intro;
  $('metodos').addEventListener('change', () => actualizar());
}
const metodo = () => (conTarjeta && document.querySelector('input[name=metodo]:checked')?.value === 'tarjeta' ? 'tarjeta' : 'sinpe');
const textoBoton = () => (metodo() === 'tarjeta' ? T.pagarTarjeta($('total').textContent) : T.continuar);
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
  if (!$('enviar').disabled) $('enviar').textContent = textoBoton();
  $('legal-pago').textContent = metodo() === 'tarjeta' ? T.legalTarjeta : T.legalSinpe;
  dibujar();
}

async function dibujar() {
  if (!diseno) return;
  const img = await imagenes[diseno.id];
  const vacios = new Set([T.phPara, T.phDe, T.phServ]);
  const datos = {
    para: $('para').value.trim() || T.phPara,
    de: $('de').value.trim() || T.phDe,
    servicios: textoQueCabe(diseno, items(), medir) || T.phServ,
    mensaje: $('mensaje').value.trim(),
    codigo: 'HP-·····',
    vence: T.vence,
    unaVisita: !!cat.unaVisita && elegidos.length > 1,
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
  const datos = {
    idioma: IDIOMA,
    diseno: diseno.id,
    servicios: elegidos.map((id) => ({ id, cantidad: 1 })),
    para: $('para').value, de: $('de').value, mensaje: $('mensaje').value,
    comprador: { nombre: $('c-nombre').value, correo: $('c-correo').value, telefono: $('c-tel').value },
    destinatario: { correo: $('d-correo').value },
    web: $('web').value,
    condiciones: $('condiciones').dataset.condiciones, // la versión que la persona tiene a la vista
  };
  const conMetodo = metodo();
  $('enviar').disabled = true;
  $('enviar').textContent = conMetodo === 'tarjeta' ? T.abriendo : T.registrando;
  try {
    if (conMetodo === 'tarjeta') {
      const r = await fetch('/api/pagos/tarjeta-regalo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...datos, claveIdempotencia: claveDe(datos) }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || T.errRed);
      if (d.url) { location.assign(d.url); return; } // al checkout seguro de ONVO
      history.replaceState(null, '', '?pago=' + encodeURIComponent(d.ref));
      location.reload();
      return;
    }
    const r = await fetch('/api/certificados/pedido', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(datos),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || T.errRed);
    mostrarPago(d);
  } catch (ex) {
    err(ex.message || T.errRed);
    $('enviar').disabled = false;
    $('enviar').textContent = textoBoton();
  }
});

// Misma compra = misma clave (doble clic, recarga, reintento tras un corte): el servidor devuelve
// el mismo pedido y el mismo enlace en vez de crear otro cobro. Si cambian los datos, clave nueva.
function claveDe(datos) {
  const huella = JSON.stringify(datos);
  try {
    const g = JSON.parse(sessionStorage.getItem('hp-pago-clave') || 'null');
    if (g && g.huella === huella) return g.clave;
  } catch {}
  const clave = crypto.randomUUID();
  try { sessionStorage.setItem('hp-pago-clave', JSON.stringify({ huella, clave })); } catch {}
  return clave;
}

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
  $('p-wa').href = enlaceWhatsApp(T.wa(d.id, colones(d.total)));
  window.scrollTo({ top: 0 });
  $('pago').focus();
}

document.querySelectorAll('.copiar').forEach((b) => b.addEventListener('click', async () => {
  const id = b.dataset.copiar;
  const texto = id === 'p-total-n' ? $('p-total').dataset.valor : id === 'p-num' ? $('p-num').textContent.replace(/\D/g, '') : $(id).textContent;
  try { await navigator.clipboard.writeText(texto); b.textContent = T.copiado; setTimeout(() => (b.textContent = T.copiar), 1500); } catch {}
}));
