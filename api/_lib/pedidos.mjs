// Lógica de los pedidos de tarjetas de regalo.
// Flujo: pedido (pendiente) → el spa ve el SINPE y confirma (pagado: se crea el
// código y se envía el PDF) → la persona lo usa en el spa (canjeado).
// La tarjeta NO existe ni se envía hasta que el spa confirma el pago.
import { randomInt } from 'node:crypto';
import { POR_ID, MAX_SERVICIOS, VIGENCIA_MESES, SINPE, SPA, colones } from './catalogo.mjs';
import { disenoPorId, disenosDisponibles } from './disenos.mjs';
import { maquetarMensaje, maquetar, textoServicios } from '../../certificados/js/maquetar.mjs';
import { generarPdf, medidor } from './pdf.mjs';
import * as db from './almacen.mjs';
import { enviarCorreo, esc } from './correo.mjs';

const LETRAS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin 0/O, 1/I/L
const aleatorio = (n) => Array.from({ length: n }, () => LETRAS[randomInt(LETRAS.length)]).join('');

const limpiar = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const correoValido = (c) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c) && c.length <= 120;

export class ErrorPedido extends Error {}

export async function crearPedido(entrada) {
  if (entrada.web) throw new ErrorPedido('No se pudo procesar el pedido.'); // trampa para bots

  const diseno = disenoPorId(entrada.diseno);
  if (!diseno || !disenosDisponibles().some((d) => d.id === diseno.id)) throw new ErrorPedido('Elige un diseño.');

  const para = limpiar(entrada.para, 60);
  const de = limpiar(entrada.de, 60);
  const mensaje = limpiar(entrada.mensaje, 220);
  if (!para) throw new ErrorPedido('Escribe para quién es la tarjeta.');
  if (!de) throw new ErrorPedido('Escribe de parte de quién es.');

  const lista = Array.isArray(entrada.servicios) ? entrada.servicios : [];
  const items = [];
  for (const s of lista) {
    const srv = POR_ID[s && s.id];
    const cantidad = Math.max(1, Math.min(5, parseInt(s && s.cantidad, 10) || 1));
    if (srv && !items.some((i) => i.id === srv.id)) items.push({ id: srv.id, nombre: srv.nombre, corto: srv.corto, precio: srv.precio, cantidad });
  }
  if (!items.length) throw new ErrorPedido('Elige al menos un servicio.');
  if (items.length > MAX_SERVICIOS) throw new ErrorPedido(`Puedes elegir hasta ${MAX_SERVICIOS} servicios distintos por tarjeta.`);

  const comprador = {
    nombre: limpiar(entrada.comprador?.nombre, 80),
    correo: limpiar(entrada.comprador?.correo, 120).toLowerCase(),
    telefono: limpiar(entrada.comprador?.telefono, 20).replace(/[^\d+]/g, ''),
  };
  if (!comprador.nombre) throw new ErrorPedido('Escribe tu nombre.');
  if (!correoValido(comprador.correo)) throw new ErrorPedido('Revisa tu correo electrónico.');
  if (comprador.telefono.replace(/^\+?506/, '').length < 8) throw new ErrorPedido('Revisa tu número de WhatsApp.');

  const correoDestino = limpiar(entrada.destinatario?.correo, 120).toLowerCase();
  if (correoDestino && !correoValido(correoDestino)) throw new ErrorPedido('Revisa el correo de la persona que recibe el regalo.');

  // ¿Cabe todo en la tarjeta?
  const serviciosTexto = textoServicios(items);
  const medir = await medidor();
  if (!maquetarMensaje(diseno.campos.mensaje, mensaje, medir).cabe) throw new ErrorPedido('El mensaje es muy largo para este diseño. Acórtalo un poco.');
  const prueba = maquetar(diseno, { para, de, servicios: serviciosTexto }, medir);
  if (prueba.some((o) => o.texto.endsWith('…'))) throw new ErrorPedido('El texto no cabe en la tarjeta. Acorta los nombres o elige menos servicios.');

  const total = items.reduce((t, i) => t + i.precio * i.cantidad, 0);
  const base = {
    estado: 'pendiente',
    creado: new Date().toISOString(),
    diseno: diseno.id,
    para, de, mensaje,
    servicios: items,
    serviciosTexto,
    total,
    comprador,
    destinatario: { correo: correoDestino || null },
  };
  let pedido;
  for (let i = 0; i < 5 && !pedido; i++) {
    const p = { id: 'P' + aleatorio(5), ...base };
    if (await db.crear(p)) pedido = p;
  }
  if (!pedido) throw new Error('No se pudo crear el número de pedido');

  // Avisos (si fallan, el pedido igual queda creado).
  const avisos = await Promise.allSettled([
    enviarCorreo({ para: comprador.correo, asunto: `Tu pedido ${pedido.id}: cómo pagar la tarjeta de regalo`, html: correoInstrucciones(pedido), responderA: SPA.correo }),
    enviarCorreo({ para: SPA.correo, asunto: `Nuevo pedido de tarjeta de regalo ${pedido.id} · ${colones(total)}`, html: correoAvisoSpa(pedido), responderA: comprador.correo }),
  ]);
  avisos.filter((a) => a.status === 'rejected').forEach((a) => console.error('Correo no enviado:', a.reason));

  return pedido;
}

const sumarMeses = (fecha, m) => {
  const d = new Date(fecha);
  d.setUTCMonth(d.getUTCMonth() + m);
  return d.toISOString().slice(0, 10);
};
export const fechaCorta = (iso) => { const [a, m, d] = iso.split('-'); return [`${d}/${m}/${a}`, `${d}/${m}/${a.slice(2)}`]; };

export const datosTarjeta = (p) => ({ ...p, servicios: p.serviciosTexto, vence: p.vence ? fechaCorta(p.vence) : null });

export async function confirmarPago(id, confirmadoPor = 'spa') {
  const p = await db.obtener(id);
  if (!p) throw new ErrorPedido('Ese pedido no existe.');
  if (p.estado !== 'pendiente') throw new ErrorPedido(`Este pedido ya está ${p.estado}.`);

  let codigo;
  for (let i = 0; i < 8 && !codigo; i++) {
    const c = 'HP-' + aleatorio(5);
    if (await db.reservarCodigo(c, id)) codigo = c;
  }
  if (!codigo) throw new Error('No se pudo generar un código único');
  const ahora = new Date().toISOString();
  const pagado = await db.actualizar(id, 'pendiente', {
    estado: 'pagado', codigo, pagadoEn: ahora, confirmadoPor, vence: sumarMeses(ahora, VIGENCIA_MESES),
  });
  if (!pagado) throw new ErrorPedido('Otra persona ya confirmó este pedido.');
  await enviarTarjeta(pagado);
  return pagado;
}

export async function enviarTarjeta(p) {
  const pdf = await generarPdf(datosTarjeta(p));
  const adjuntos = [{ nombre: `Tarjeta-de-regalo-${p.codigo}.pdf`, contenido: pdf }];
  const envios = [];
  if (p.destinatario.correo) {
    envios.push(enviarCorreo({ para: p.destinatario.correo, asunto: `${p.de} te regaló una experiencia en Hands and Paradise Spa`, html: correoRegalo(p), adjuntos, responderA: SPA.correo }));
  }
  envios.push(enviarCorreo({ para: p.comprador.correo, asunto: `Tu tarjeta de regalo ${p.codigo} está lista`, html: correoComprador(p), adjuntos, responderA: SPA.correo }));
  const r = await Promise.allSettled(envios);
  const fallos = r.filter((x) => x.status === 'rejected');
  if (fallos.length) throw new Error('El pago quedó confirmado, pero no se pudo enviar el correo: ' + fallos[0].reason.message);
}

export async function canjear(codigo) {
  const id = await db.idPorCodigo(String(codigo || '').trim().toUpperCase());
  const p = id && (await db.obtener(id));
  if (!p) throw new ErrorPedido('Ese código no existe.');
  if (p.estado === 'canjeado') throw new ErrorPedido(`Este código ya se usó el ${new Date(p.canjeadoEn).toLocaleDateString('es-CR')}.`);
  if (p.estado !== 'pagado') throw new ErrorPedido('Este código no está activo.');
  const hoyCR = new Date(Date.now() - 6 * 3600 * 1000).toISOString().slice(0, 10);
  if (p.vence < hoyCR) throw new ErrorPedido(`Este código venció el ${fechaCorta(p.vence)[0]}.`);
  const r = await db.actualizar(id, 'pagado', { estado: 'canjeado', canjeadoEn: new Date().toISOString() });
  if (!r) throw new ErrorPedido('Este código ya se usó.');
  return r;
}

export async function cancelar(id) {
  const r = await db.actualizar(id, 'pendiente', { estado: 'cancelado', canceladoEn: new Date().toISOString() });
  if (!r) throw new ErrorPedido('Solo se pueden cancelar pedidos pendientes.');
  return r;
}

// ---------------- correos ----------------
const marco = (contenido) => `<!doctype html><html><body style="margin:0;background:#f6f1e7;font-family:Arial,Helvetica,sans-serif;color:#2b2621">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
<div style="background:#0b0b0a;color:#dcb85f;text-align:center;padding:18px;border-radius:14px 14px 0 0;font:600 20px Georgia,serif;letter-spacing:.5px">Hands &amp; Paradise Spa</div>
<div style="background:#fff;padding:24px;border-radius:0 0 14px 14px;line-height:1.55;font-size:15px">${contenido}</div>
<p style="text-align:center;font-size:12px;color:#8a7f70;margin-top:14px">${esc(SPA.direccion)}<br>WhatsApp +506 6005-1314 · <a href="${SPA.web}" style="color:#9c6d22">handsandparadisespa.com</a></p>
</div></body></html>`;

const listaServicios = (p) => p.servicios.map((s) => `<li>${s.cantidad > 1 ? s.cantidad + ' × ' : ''}${esc(s.nombre)} <span style="color:#8a7f70">(${colones(s.precio * s.cantidad)})</span></li>`).join('');
const waSpa = (texto) => `https://wa.me/${SPA.whatsapp}?text=${encodeURIComponent(texto)}`;
const boton = (href, texto) => `<a href="${href}" style="display:inline-block;background:#25d366;color:#fff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:999px">${texto}</a>`;

function correoInstrucciones(p) {
  return marco(`<h2 style="margin:0 0 8px;font:600 22px Georgia,serif">¡Gracias, ${esc(p.comprador.nombre.split(' ')[0])}!</h2>
<p>Recibimos tu pedido de tarjeta de regalo para <b>${esc(p.para)}</b>. Para activarla, haz el pago por SINPE Móvil:</p>
<table style="width:100%;border-collapse:collapse;background:#fbf7ea;border-radius:10px;margin:12px 0">
<tr><td style="padding:10px 14px">Monto</td><td style="padding:10px 14px;font-weight:bold;font-size:18px">${colones(p.total)}</td></tr>
<tr><td style="padding:10px 14px">SINPE Móvil</td><td style="padding:10px 14px;font-weight:bold;font-size:18px">${SINPE.numero}</td></tr>
<tr><td style="padding:10px 14px">A nombre de</td><td style="padding:10px 14px;font-weight:bold">${esc(SINPE.titular)}</td></tr>
<tr><td style="padding:10px 14px">Descripción</td><td style="padding:10px 14px;font-weight:bold">Pedido ${p.id}</td></tr>
</table>
<p>Después envíanos el comprobante por WhatsApp. Cuando confirmemos el pago te enviaremos la tarjeta en PDF con su código${p.destinatario.correo ? ` y también se la enviaremos a <b>${esc(p.destinatario.correo)}</b>` : ''}.</p>
<p style="text-align:center;margin:20px 0">${boton(waSpa(`Hola, ya hice el SINPE del pedido ${p.id} (tarjeta de regalo, ${colones(p.total)}). Les envío el comprobante.`), 'Enviar comprobante por WhatsApp')}</p>
<p style="font-size:13px;color:#6b6258"><b>Tu pedido ${p.id}</b></p><ul style="font-size:13px;color:#6b6258;padding-left:18px;margin-top:0">${listaServicios(p)}</ul>`);
}

function correoAvisoSpa(p) {
  return marco(`<h2 style="margin:0 0 8px;font:600 20px Georgia,serif">Nuevo pedido ${p.id}</h2>
<p><b>${colones(p.total)}</b> por SINPE Móvil. Cuando llegue el pago, confírmalo en el panel de tarjetas de regalo para que se envíe la tarjeta.</p>
<ul style="padding-left:18px">${listaServicios(p)}</ul>
<p>Para: <b>${esc(p.para)}</b><br>De: <b>${esc(p.de)}</b><br>Diseño: ${esc(disenoPorId(p.diseno)?.nombre)}</p>
<p>Comprador: ${esc(p.comprador.nombre)} · ${esc(p.comprador.correo)} · WhatsApp ${esc(p.comprador.telefono)}${p.destinatario.correo ? `<br>Enviar la tarjeta a: ${esc(p.destinatario.correo)}` : ''}</p>`);
}

const comoUsar = (p) => `<p><b>Cómo usarla:</b> reserva tu cita por WhatsApp y menciona el código <b>${p.codigo}</b>. Válida hasta el <b>${fechaCorta(p.vence)[0]}</b>. Se usa una sola vez y no se cambia por dinero.</p>
<p style="text-align:center;margin:20px 0">${boton(waSpa(`Hola, tengo una tarjeta de regalo (código ${p.codigo}) y quisiera reservar mi cita.`), 'Reservar por WhatsApp')}</p>`;

function correoRegalo(p) {
  return marco(`<h2 style="margin:0 0 8px;font:600 22px Georgia,serif">¡${esc(p.para)}, tienes un regalo!</h2>
<p><b>${esc(p.de)}</b> te regaló una experiencia en Hands and Paradise Spa: <b>${esc(p.serviciosTexto)}</b>.</p>
${p.mensaje ? `<blockquote style="margin:14px 0;padding:12px 16px;background:#fbf7ea;border-left:4px solid #cfa03f;font-style:italic">${esc(p.mensaje)}</blockquote>` : ''}
<p>Tu tarjeta de regalo va adjunta en PDF.</p>${comoUsar(p)}`);
}

function correoComprador(p) {
  return marco(`<h2 style="margin:0 0 8px;font:600 22px Georgia,serif">¡Pago confirmado!</h2>
<p>Tu tarjeta de regalo para <b>${esc(p.para)}</b> está lista; va adjunta en PDF.${p.destinatario.correo ? ` También se la enviamos a <b>${esc(p.destinatario.correo)}</b>.` : ' Puedes reenviarla o imprimirla para entregarla.'}</p>
<p>Código: <b>${p.codigo}</b> · Total pagado: ${colones(p.total)}</p>${comoUsar(p)}`);
}
