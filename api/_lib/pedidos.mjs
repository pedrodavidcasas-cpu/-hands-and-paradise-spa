// Lógica de los pedidos de tarjetas de regalo (español e inglés).
// Flujo: pedido (pendiente) → el spa ve el SINPE y confirma (pagado: se crea el
// código y se envía el PDF) → la persona lo usa en el spa (canjeado).
// La tarjeta NO existe ni se envía hasta que el spa confirma el pago.
// Los correos al cliente van en su idioma; el aviso al spa, siempre en español.
import { randomInt, randomBytes } from 'node:crypto';
import { POR_ID, MAX_SERVICIOS, CONDICIONES, VIGENCIA_ANTERIOR, SINPE, SPA, colones, enIdioma } from './catalogo.mjs';
import { disenoPorId, disenosDisponibles } from './disenos.mjs';
import { RESERVA, enlaceWhatsApp, mensajeReserva } from '../../certificados/js/reserva.mjs';
import { maquetarMensaje, maquetar, textoQueCabe } from '../../certificados/js/maquetar.mjs';
import { generarPdf, medidor } from './pdf.mjs';
import * as db from './almacen.mjs';
import { enviarCorreo, esc } from './correo.mjs';
import { validez } from './pagos/validez.mjs';
import { log } from './pagos/registro.mjs';
import { esIncierto, motivoError, situacionAviso, motivoNoReenviable } from './aviso-sinpe.mjs';
import { enPruebas, urlSitio } from './entorno.mjs';
import { motivoNoArchivable, marcarArchivado, quitarArchivado } from './archivo.mjs';

const LETRAS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // sin 0/O, 1/I/L
const aleatorio = (n) => Array.from({ length: n }, () => LETRAS[randomInt(LETRAS.length)]).join('');

const limpiar = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const correoValido = (c) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(c) && c.length <= 120;

// ---------- Correos de las compras de PRUEBA (Sandbox de ONVO) ----------
// ONVO_CORREO_PRUEBAS: buzón de pruebas (obligatorio para enviar algo; recibe también el aviso al spa).
// ONVO_CORREOS_PRUEBAS_PERMITIDOS: lista opcional (separada por comas) de direcciones que SÍ reciben
// su propio correo en compras de prueba; cualquier otra se redirige al buzón de pruebas.
// Solo se aplica a pedidos de modo test (que además no existen en producción); en live no se usa.
export function destinosPrueba(env = process.env) {
  const principal = (env.ONVO_CORREO_PRUEBAS || '').trim();
  const permitidos = new Set(String(env.ONVO_CORREOS_PRUEBAS_PERMITIDOS || '').split(/[\s,;]+/).map((c) => c.trim().toLowerCase()).filter(correoValido));
  return { principal: correoValido(principal) ? principal : '', permitidos };
}
export function dirigirPrueba(correo, destinos = destinosPrueba()) {
  const c = String(correo || '').trim();
  if (destinos.permitidos.has(c.toLowerCase())) return { para: c, redirigido: false };
  return { para: destinos.principal, redirigido: true };
}
// Franja que identifica los correos de prueba (además del asunto y de la marca de agua del PDF).
export function franjaPrueba(original, redirigido, origen = 'Sandbox de ONVO') {
  return `<div style="margin:0 0 16px;padding:10px 14px;border:2px dashed #b42318;border-radius:8px;background:#fff1f0;color:#b42318;font:700 14px/1.45 Arial,sans-serif;text-align:center">PRUEBA - NO VÁLIDA · TEST - NOT VALID<br><span style="font-weight:400;font-size:12.5px">Compra de prueba (${origen}): esta tarjeta no tiene validez en el spa.${redirigido ? `<br>Destinatario original: ${esc(original)} (redirigido al correo de pruebas)` : ''}</span></div>`;
}

// Un pedido es de prueba si se marcó así al crearlo o si estamos fuera de producción (sea cual sea el método).
export const esDePrueba = (p) => p.modo === 'test' || enPruebas();
const origenPrueba = (p) => (p.metodo === 'tarjeta' ? 'Sandbox de ONVO' : 'entorno de pruebas');
// En pruebas no se muestra el número real: así nadie hace un SINPE de verdad por un pedido que no vale.
export const datosSinpe = (p) => (esDePrueba(p) ? { numero: 'PRUEBA: no pagar', titular: 'Pedido de prueba, sin validez' } : SINPE);

// Montos: ₡64.500 en español, ₡64,500 en inglés (como en cada versión del sitio).
const monto = (n, idioma) => (idioma === 'en' ? colones(n).replace(/\./g, ',') : colones(n));

export class ErrorPedido extends Error {}
export class ErrorVerificacion extends ErrorPedido {} // no se pudo preguntar a ONVO: hay que reintentar
export const AVISO_SIN_VERIFICAR = 'No pudimos verificar el pago con ONVO en este momento, así que esta tarjeta NO se puede usar todavía. No se cambió nada: espera un minuto y vuelve a intentarlo.';

const ERR = {
  es: {
    condiciones: 'Actualizamos las condiciones de las tarjetas de regalo. Recarga la página y revísalas antes de pagar. No se registró ningún pedido ni se hizo ningún cobro.',
    bot: 'No se pudo procesar el pedido.', diseno: 'Elige un diseño.', para: 'Escribe para quién es la tarjeta.', de: 'Escribe de parte de quién es.',
    servicio: 'Elige al menos un servicio.', max: (n) => `Puedes elegir hasta ${n} servicios distintos por tarjeta.`, nombre: 'Escribe tu nombre.',
    correo: 'Revisa tu correo electrónico.', tel: 'Revisa tu número de WhatsApp.', destino: 'Revisa el correo de la persona que recibe el regalo.',
    mensaje: 'El mensaje es muy largo para este diseño. Acórtalo un poco.', cabe: 'El texto no cabe en la tarjeta. Acorta los nombres o elige menos servicios.',
  },
  en: {
    condiciones: 'We have updated the gift card terms. Please reload the page and review them before paying. No order was placed and nothing was charged.',
    bot: 'The order could not be processed.', diseno: 'Choose a design.', para: 'Enter who the gift card is for.', de: 'Enter who it is from.',
    servicio: 'Choose at least one service.', max: (n) => `You can choose up to ${n} different services per card.`, nombre: 'Enter your name.',
    correo: 'Please check your email address.', tel: 'Please check your WhatsApp number.', destino: 'Please check the recipient’s email address.',
    mensaje: 'The message is too long for this design. Please shorten it.', cabe: 'The text doesn’t fit on the card. Shorten the names or choose fewer services.',
  },
};

// opciones.metodo: 'sinpe' (por defecto, flujo de siempre) o 'tarjeta' (ONVO: sin instrucciones
// de SINPE; la tarjeta se emite sola cuando ONVO confirma el pago). opciones.modo: 'test' | 'live'.
export async function crearPedido(entrada, opciones = {}) {
  const metodo = opciones.metodo === 'tarjeta' ? 'tarjeta' : 'sinpe';
  const idioma = entrada.idioma === 'en' ? 'en' : 'es';
  const E = ERR[idioma];
  if (entrada.web) throw new ErrorPedido(E.bot); // trampa para bots
  // La página dice qué condiciones está mostrando. Si no son las vigentes (o es una página anterior, que no lo
  // decía), no se crea nada. Los pedidos que ya existen no pasan por aquí: se pagan con sus condiciones.
  if (entrada.condiciones !== CONDICIONES.version) throw new ErrorPedido(E.condiciones);

  const diseno = disenoPorId(entrada.diseno);
  if (!diseno || !disenosDisponibles(idioma).some((d) => d.id === diseno.id)) throw new ErrorPedido(E.diseno);

  const para = limpiar(entrada.para, 60);
  const de = limpiar(entrada.de, 60);
  const mensaje = limpiar(entrada.mensaje, 220);
  if (!para) throw new ErrorPedido(E.para);
  if (!de) throw new ErrorPedido(E.de);

  const lista = Array.isArray(entrada.servicios) ? entrada.servicios : [];
  const items = [];
  const paraTarjeta = []; // los mismos servicios, con el texto «breve» por si la duración no cabe
  for (const s of lista) {
    // Solo identificadores propios del catálogo: «constructor» o «__proto__» no son servicios.
    const base = s && typeof s.id === 'string' && Object.hasOwn(POR_ID, s.id) ? POR_ID[s.id] : null;
    const cantidad = Math.max(1, Math.min(5, parseInt(s && s.cantidad, 10) || 1));
    if (!base || items.some((i) => i.id === base.id)) continue;
    const srv = enIdioma(base, idioma);
    items.push({ id: srv.id, nombre: srv.nombre, corto: srv.corto, nombreEs: base.nombre, precio: srv.precio, cantidad });
    paraTarjeta.push({ ...srv, cantidad });
  }
  if (!items.length) throw new ErrorPedido(E.servicio);
  if (items.length > MAX_SERVICIOS) throw new ErrorPedido(E.max(MAX_SERVICIOS));

  const comprador = {
    nombre: limpiar(entrada.comprador?.nombre, 80),
    correo: limpiar(entrada.comprador?.correo, 120).toLowerCase(),
    telefono: limpiar(entrada.comprador?.telefono, 20).replace(/[^\d+]/g, ''),
  };
  if (!comprador.nombre) throw new ErrorPedido(E.nombre);
  if (!correoValido(comprador.correo)) throw new ErrorPedido(E.correo);
  if (comprador.telefono.replace(/^\+/, '').length < 8) throw new ErrorPedido(E.tel);

  const correoDestino = limpiar(entrada.destinatario?.correo, 120).toLowerCase();
  if (correoDestino && !correoValido(correoDestino)) throw new ErrorPedido(E.destino);

  // ¿Cabe todo en la tarjeta?
  const medir = await medidor();
  const serviciosTexto = textoQueCabe(diseno, paraTarjeta, medir);
  if (!maquetarMensaje(diseno.campos.mensaje, mensaje, medir).cabe) throw new ErrorPedido(E.mensaje);
  const prueba = maquetar(diseno, { para, de, servicios: serviciosTexto }, medir);
  if (prueba.some((o) => o.texto.endsWith('…'))) throw new ErrorPedido(E.cabe);

  const total = items.reduce((t, i) => t + i.precio * i.cantidad, 0);
  if (!importeValido(total)) throw new ErrorPedido(E.servicio);
  const datos = {
    estado: 'pendiente',
    creado: new Date().toISOString(),
    idioma,
    diseno: diseno.id,
    para, de, mensaje,
    servicios: items,
    serviciosTexto,
    total,
    comprador,
    destinatario: { correo: correoDestino || null },
    metodo,
    condiciones: { ...CONDICIONES }, // las que vio al comprar: valen para siempre en este pedido
  };
  if (metodo === 'sinpe' && enPruebas()) datos.modo = 'test';
  if (metodo === 'sinpe') datos.avisoSpa = { estado: 'pendiente', intentos: 0, ultimoIntento: datos.creado };
  if (metodo === 'tarjeta') {
    datos.modo = opciones.modo === 'live' ? 'live' : 'test';
    // Referencia pública (no adivinable) para que el cliente consulte el estado de SU pago.
    datos.ref = randomBytes(18).toString('base64url');
    datos.pago = { proveedor: 'onvo', estado: 'pendiente', intentos: [] };
  }
  // Los pedidos de prueba empiezan con T: nunca se confunden con ventas reales.
  const prefijo = datos.modo === 'test' ? 'T' : 'P';
  let pedido;
  for (let i = 0; i < 5 && !pedido; i++) {
    const p = { id: prefijo + aleatorio(5), ...datos };
    if (await db.crear(p)) pedido = p;
  }
  if (!pedido) throw new Error('No se pudo crear el número de pedido');
  if (metodo === 'tarjeta') return pedido; // el aviso al spa se envía cuando ONVO confirma el pago

  // Avisos (si fallan, el pedido igual queda creado).
  const T = TEXTOS[idioma];
  const [cliente] = await Promise.allSettled([
    esDePrueba(pedido) ? instruccionesDePrueba(pedido)
      : enviarCorreo({ para: comprador.correo, asunto: T.asuntoInstrucciones(pedido), html: correoInstrucciones(pedido), responderA: SPA.correo }),
    enviarAviso(pedido),
  ]);
  if (cliente.status === 'rejected') log('instrucciones_sinpe_fallidas', { pedido: pedido.id, error: motivoError(cliente.reason) });

  return pedido;
}

const asuntoAvisoSpa = (p) => `🔔 Nuevo pedido SINPE pendiente de verificación · ${p.id}`;

// Aviso al spa de un pedido SINPE: lo envía y guarda el resultado en el pedido (solo toca `avisoSpa`).
// Siempre la MISMA clave de idempotencia y el mismo contenido, también al reenviar: si uno anterior sí había
// salido, Resend responde con el original y no manda otro. Si Resend falla un momento, se intenta una vez más.
async function enviarAviso(p) {
  const previo = situacionAviso(p);
  let dudoso = previo.estado === 'incierto';
  let r = { estado: 'omitido_prueba', idResend: null, error: null };
  const correo = correoParaSpa(p);
  for (let i = 0; correo && i < 2; i++) {
    try {
      const e = await enviarCorreo(correo);
      r = { estado: e.aceptado ? 'aceptado' : 'omitido_prueba', idResend: e.id, error: null };
      break;
    } catch (e) {
      dudoso ||= esIncierto(e); // un rechazo posterior no aclara si salió el intento dudoso
      r = { estado: dudoso ? 'incierto' : 'fallido', idResend: null, error: motivoError(e) };
      if (i || !(e.estado >= 500 || e.estado === 429)) break;
      await new Promise((ok) => setTimeout(ok, 600));
    }
  }
  log('aviso_sinpe', { pedido: p.id, estado: r.estado, ...(r.error ? { error: r.error } : {}) });
  const ahora = new Date().toISOString();
  // Si no se pudiera guardar, el pedido sigue igual y el aviso queda «pendiente» → incierto a los 2 minutos.
  return db.modificar(p.id, (x) => (x.avisoSpa ? { ...x, avisoSpa: { ...r, intentos: (x.avisoSpa.intentos || 0) + 1, ultimoIntento: ahora, ...(r.estado === 'incierto' ? { inciertoDesde: x.avisoSpa.inciertoDesde || x.avisoSpa.ultimoIntento } : {}) } } : null))
    .catch((e) => { log('aviso_sinpe_sin_guardar', { pedido: p.id, error: e.message }); return null; });
}

// Botón del panel: repite SOLO el aviso interno. No confirma, no emite, no crea pedidos ni escribe al cliente.
export async function reenviarAviso(id) {
  const p = await db.obtener(id);
  if (!p) throw new ErrorPedido('Ese pedido no existe.');
  const motivo = motivoNoReenviable(p);
  if (motivo) throw new ErrorPedido(`No se reenvía el aviso: ${motivo}.`);
  return (await enviarAviso(p)) || db.obtener(id);
}

const importeValido = (n) => Number.isSafeInteger(n) && n > 0;

// Fuera de producción los dos correos van solo a los buzones de pruebas (o a nadie, si faltan).
const correoDePrueba = (p, original, d, principal, resto) => ({ ...resto, para: d.para, asunto: '[PRUEBA - NO VÁLIDA] ' + resto.asunto, html: resto.html.replace('<!--contenido-->', franjaPrueba(original, d.redirigido, origenPrueba(p))), responderA: principal });
async function instruccionesDePrueba(p) {
  const destinos = destinosPrueba();
  if (!destinos.principal) return;
  await enviarCorreo(correoDePrueba(p, p.comprador.correo, dirigirPrueba(p.comprador.correo, destinos), destinos.principal, { asunto: TEXTOS[p.idioma].asuntoInstrucciones(p), html: correoInstrucciones(p) }));
}
function correoParaSpa(p) {
  const correo = { para: SPA.correo, asunto: asuntoAvisoSpa(p), html: correoAvisoSpa(p), responderA: p.comprador.correo, idempotencia: `aviso-sinpe-${p.id}` };
  if (!esDePrueba(p)) return correo;
  const { principal } = destinosPrueba();
  return principal ? correoDePrueba(p, SPA.correo, { para: principal, redirigido: true }, principal, correo) : null;
}

// Meses de validez de ESTE pedido: los que tenía al comprarse. Los anteriores no los guardaban y eran 6.
export const vigenciaDe = (p) => p.condiciones?.vigenciaMeses ?? VIGENCIA_ANTERIOR;

const sumarMeses = (fecha, m) => {
  const d = new Date(fecha);
  d.setUTCMonth(d.getUTCMonth() + m);
  return d.toISOString().slice(0, 10);
};
const MESES_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
// Fecha para la tarjeta, con alternativas más cortas por si no cabe.
export const fechaCorta = (iso, idioma = 'es') => {
  const [a, m, d] = iso.split('-');
  if (idioma === 'en') return [`${MESES_EN[+m - 1]} ${+d}, ${a}`, `${+d} ${MESES_EN[+m - 1]} ${a.slice(2)}`];
  return [`${d}/${m}/${a}`, `${d}/${m}/${a.slice(2)}`];
};

// La regla de una sola visita solo existe en los pedidos nuevos, y solo importa si hay varios servicios.
const variosEnUnaVisita = (p) => !!p.condiciones?.unaVisita && p.servicios.length > 1;

export const datosTarjeta = (p) => ({ ...p, servicios: p.serviciosTexto, vence: p.vence ? fechaCorta(p.vence, p.idioma) : null, prueba: esDePrueba(p), unaVisita: variosEnUnaVisita(p) });

// Emite la tarjeta de un pedido UNA sola vez: reserva un código único y pasa el pedido a "pagado"
// de forma atómica (si dos confirmaciones llegan juntas, solo una gana y la otra libera su código).
// cambios(p) agrega datos del pago. Devuelve { pedido, emitida }.
export async function emitirTarjeta(id, { confirmadoPor, cambios = () => ({}), puede = (p) => p.estado === 'pendiente' }) {
  const p0 = await db.obtener(id);
  if (!p0) throw new ErrorPedido('Ese pedido no existe.');
  if (!puede(p0)) return { pedido: p0, emitida: false };
  const prueba = esDePrueba(p0);
  const prefijo = prueba ? 'PRUEBA-' : 'HP-';
  let codigo;
  for (let i = 0; i < 8 && !codigo; i++) {
    const c = prefijo + aleatorio(5);
    if (await db.reservarCodigo(c, id)) codigo = c;
  }
  if (!codigo) throw new Error('No se pudo generar un código único');
  const ahora = new Date().toISOString();
  const pagado = await db.modificar(id, (p) => (puede(p) ? {
    ...p, ...cambios(p), ...(prueba ? { modo: 'test' } : {}), estado: 'pagado', codigo, pagadoEn: ahora, confirmadoPor, vence: sumarMeses(ahora, vigenciaDe(p)),
    correoTarjeta: { estado: 'pendiente', envio: 1, intentos: 0 },
  } : null));
  if (!pagado) {
    await db.liberarCodigo(codigo, id);
    return { pedido: await db.obtener(id), emitida: false };
  }
  return { pedido: pagado, emitida: true };
}

export async function confirmarPago(id, confirmadoPor = 'spa') {
  const p = await db.obtener(id);
  if (!p) throw new ErrorPedido('Ese pedido no existe.');
  if (p.metodo === 'tarjeta') throw new ErrorPedido('Este pedido es de pago con tarjeta: se confirma solo con ONVO (usa «Verificar pago con ONVO»).');
  if (p.estado !== 'pendiente') throw new ErrorPedido(`Este pedido ya está ${p.estado}.`);
  if (!importeValido(p.total)) throw new ErrorPedido('Este pedido no tiene un importe válido: no se puede confirmar. Cancélalo y crea uno nuevo.');
  const { pedido, emitida } = await emitirTarjeta(id, { confirmadoPor });
  if (!emitida) throw new ErrorPedido('Otra persona ya confirmó este pedido.');
  await enviarTarjeta(pedido);
  return pedido;
}

// Envía la tarjeta (PDF) al comprador y, si lo pidió, a quien recibe el regalo.
// - Guarda el estado del envío en el pedido (correoTarjeta) sin tocar el pago ni el código.
// - nuevoEnvio=false (reintentos automáticos) usa la misma clave de idempotencia de Resend:
//   si un envío anterior sí salió, Resend no lo repite. nuevoEnvio=true (botón «Reenviar») sí reenvía.
// - Pedidos de PRUEBA (Sandbox): los correos van a ONVO_CORREO_PRUEBAS, salvo a las direcciones de
//   ONVO_CORREOS_PRUEBAS_PERMITIDOS; si ONVO_CORREO_PRUEBAS no está configurado, no se envía nada.
export async function enviarTarjeta(p, { nuevoEnvio = false } = {}) {
  const T = TEXTOS[p.idioma || 'es'];
  const prev = p.correoTarjeta || {};
  const envio = nuevoEnvio ? (prev.envio || 0) + 1 : prev.envio || 1;
  // Cada "envío" (número) tiene su propia clave de idempotencia y su hora de inicio.
  const primerIntento = nuevoEnvio || !prev.primerIntento ? new Date().toISOString() : prev.primerIntento;
  const prueba = esDePrueba(p);
  const destinos = destinosPrueba();
  const destinoPrueba = destinos.principal;
  const registrar = (cambios) =>
    db.modificar(p.id, (x) => ({ ...x, correoTarjeta: { ...(x.correoTarjeta || {}), envio, primerIntento, ...cambios, intentos: ((x.correoTarjeta || {}).intentos || 0) + 1, ultimoIntento: new Date().toISOString() } }));

  if (prueba && !correoValido(destinoPrueba)) {
    await registrar({ estado: 'omitido_prueba', error: null });
    return;
  }
  const pdf = await generarPdf(datosTarjeta(p));
  const adjuntos = [{ nombre: `${T.archivo}-${p.codigo}.pdf`, contenido: pdf }];
  const asunto = (a) => (prueba ? '[PRUEBA - NO VÁLIDA] ' + a : a);
  // Devuelve destino y cuerpo; en pruebas añade la franja PRUEBA - NO VÁLIDA (y el destinatario original si se redirigió).
  const preparar = (correo, html) => {
    if (!prueba) return { para: correo, html };
    const d = dirigirPrueba(correo, destinos);
    return { para: d.para, html: html.replace('<!--contenido-->', franjaPrueba(correo, d.redirigido, origenPrueba(p))) };
  };
  const envios = [];
  if (p.destinatario.correo) {
    const d = preparar(p.destinatario.correo, correoRegalo(p));
    envios.push(enviarCorreo({ para: d.para, asunto: asunto(T.asuntoRegalo(p)), html: d.html, adjuntos, responderA: SPA.correo, idempotencia: `tarjeta-${p.id}-${envio}-destinatario` }));
  }
  const dc = preparar(p.comprador.correo, correoComprador(p));
  envios.push(enviarCorreo({ para: dc.para, asunto: asunto(T.asuntoLista(p)), html: dc.html, adjuntos, responderA: SPA.correo, idempotencia: `tarjeta-${p.id}-${envio}-comprador` }));
  const r = await Promise.allSettled(envios);
  const fallos = r.filter((x) => x.status === 'rejected');
  if (fallos.length) {
    const error = String(fallos[0].reason?.message || fallos[0].reason).slice(0, 300);
    const codigos = fallos.map((f) => f.reason && f.reason.codigo);
    // concurrent_idempotent_requests: otro envío con la misma clave sigue en curso → no es un fallo,
    // se vuelve a consultar más tarde. invalid_idempotent_request: esa clave ya se usó con otro
    // contenido en las últimas 24 h → puede que el correo SÍ haya salido: no se reintenta solo.
    const estado = codigos.includes('invalid_idempotent_request') ? 'revisar'
      : codigos.every((c) => c === 'concurrent_idempotent_requests') ? 'pendiente' : 'fallido';
    await registrar({ estado, error }).catch(() => {});
    throw new Error('El pago quedó confirmado, pero no se pudo enviar el correo: ' + error);
  }
  await registrar({ estado: 'enviado', enviadoEn: new Date().toISOString(), error: null });
}

// verificado: el pago en línea se acaba de comprobar con ONVO (lo hace canjearVerificado). Sin eso, una
// tarjeta comprada en línea no se canjea. Las de SINPE no dependen de ONVO.
export async function canjear(codigo, { verificado = false } = {}) {
  const id = await db.idPorCodigo(String(codigo || '').trim().toUpperCase());
  const p = id && (await db.obtener(id));
  if (!p) throw new ErrorPedido('Ese código no existe.');
  if (p.codigo !== String(codigo || '').trim().toUpperCase()) throw new ErrorPedido('Ese código no existe.');
  // La comprobación va DENTRO del cambio atómico: si un reembolso o una disputa entra en el mismo
  // instante, el pedido se vuelve a leer y se comprueba otra vez antes de marcarlo como usado.
  const r = await db.modificar(id, (x) => {
    comprobarCanje(x);
    // Después de las reglas, para que en Sandbox también se vea si la tarjeta está suspendida o bloqueada.
    if (esDePrueba(x)) throw new ErrorPedido('Este código es de una compra de PRUEBA: no es válido.');
    if (x.metodo === 'tarjeta' && !verificado) throw new ErrorVerificacion(AVISO_SIN_VERIFICAR);
    return { ...x, estado: 'canjeado', canjeadoEn: new Date().toISOString() };
  });
  if (!r) throw new ErrorPedido('Ese código no existe.');
  return r;
}

function comprobarCanje(p) {
  if (p.estado === 'canjeado') throw new ErrorPedido(`Este código ya se usó el ${new Date(p.canjeadoEn).toLocaleDateString('es-CR')}.`);
  const v = validez(p);
  if (v.canjeable) return;
  if (v.nivel === 'vencida') throw new ErrorPedido(`Este código venció el ${fechaCorta(p.vence)[0]}.`);
  if (v.nivel === 'bloqueada') throw new ErrorPedido(`Certificado BLOQUEADO: ${v.motivo}. No se puede usar.`);
  if (v.nivel === 'suspendida') throw new ErrorPedido(`Certificado SUSPENDIDO: ${v.motivo}.${v.revisable ? ' El spa debe revisarlo y autorizarlo en el panel.' : ' No se puede usar hasta que se resuelva.'}`);
  throw new ErrorPedido('Este código no está activo.');
}

// Revisión del spa: permite usar un certificado suspendido por reembolso parcial (o por incidencias tras
// ganar una disputa). Vale solo para lo que la persona vio en pantalla (huella); si algo cambió, se rechaza.
export async function autorizarCanje(id, huella) {
  const r = await db.modificar(id, (p) => {
    const v = validez(p);
    if (!v.revisable) throw new ErrorPedido(v.motivo ? `No se puede autorizar: ${v.motivo}.` : 'Este certificado no necesita revisión.');
    if (v.huella !== huella) throw new ErrorPedido('El pedido cambió mientras lo revisabas. Actualiza la lista y vuelve a revisarlo.');
    const revision = { huella, motivo: v.motivo, en: new Date().toISOString(), por: 'spa' };
    return { ...p, revisionCanje: revision, revisiones: [...(p.revisiones || []), revision].slice(-20) };
  });
  if (!r) throw new ErrorPedido('Ese pedido no existe.');
  return r;
}

// Cancelar y archivar es UNA sola escritura: o pasan las dos cosas o ninguna. Si queda algo financiero sin resolver
// (p. ej. un pago procesándose), se cancela igual que siempre pero sigue a la vista.
export async function cancelar(id) {
  const r = await db.modificar(id, (p) => {
    if (p.estado !== 'pendiente') return null;
    const cancelado = { ...p, estado: 'cancelado', canceladoEn: new Date().toISOString() };
    return motivoNoArchivable(cancelado) ? cancelado : marcarArchivado(cancelado, 'cancelado');
  });
  if (!r) throw new ErrorPedido('Solo se pueden cancelar pedidos pendientes.');
  return r;
}

// Las reglas se comprueban dentro del cambio atómico, con el pedido recién leído.
export async function archivar(id) {
  const r = await db.modificar(id, (p) => {
    if (p.archivado) throw new ErrorPedido('Este pedido ya está archivado.');
    const motivo = motivoNoArchivable(p);
    if (motivo) throw new ErrorPedido(`Este pedido no se puede archivar: ${motivo}.`);
    return marcarArchivado(p, 'manual');
  });
  if (!r) throw new ErrorPedido('Ese pedido no existe.');
  return r;
}

// Solo quita la marca: el pedido vuelve a la lista con el mismo estado que tenía.
export async function restaurar(id) {
  const r = await db.modificar(id, (p) => {
    if (!p.archivado) throw new ErrorPedido('Este pedido no está archivado.');
    return quitarArchivado(p);
  });
  if (!r) throw new ErrorPedido('Ese pedido no existe.');
  return r;
}

// ---------------- correos ----------------
const boton = (href, texto) => `<a href="${href}" style="display:inline-block;background:#25d366;color:#fff;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:999px">${texto}</a>`;
const primerNombre = (p) => esc(p.comprador.nombre.split(' ')[0]);

const TEXTOS = {
  es: {
    archivo: 'Tarjeta-de-regalo',
    pie: SPA.direccion,
    asuntoInstrucciones: (p) => `Tu pedido ${p.id}: cómo pagar la tarjeta de regalo`,
    asuntoRegalo: (p) => `${p.de} te regaló una experiencia en Hands and Paradise Spa`,
    asuntoLista: (p) => `Tu tarjeta de regalo ${p.codigo} está lista`,
    gracias: (p) => `¡Gracias, ${primerNombre(p)}!`,
    recibimos: (p) => `Recibimos tu pedido de tarjeta de regalo para <b>${esc(p.para)}</b>. Para activarla, haz el pago por SINPE Móvil:`,
    filas: ['Monto', 'SINPE Móvil', 'A nombre de', 'Descripción'],
    descripcion: (p) => `Pedido ${p.id}`,
    despues: (p) => `Después envíanos el comprobante por WhatsApp. Cuando confirmemos el pago te enviaremos la tarjeta en PDF con su código${p.destinatario.correo ? ` y también se la enviaremos a <b>${esc(p.destinatario.correo)}</b>` : ''}.`,
    waComprobante: (p) => `Hola, ya hice el SINPE del pedido ${p.id} (tarjeta de regalo, ${colones(p.total)}). Les envío el comprobante.`,
    btnComprobante: 'Enviar comprobante por WhatsApp',
    tuPedido: (p) => `Tu pedido ${p.id}`,
    comoUsar: (p) => `<b>Cómo usarla:</b> reserva tu cita por WhatsApp y menciona el código <b>${p.codigo}</b>. Válida hasta el <b>${fechaCorta(p.vence)[0]}</b>. Se usa una sola vez y no se cambia por dinero.`,
    tituloCondiciones: 'Condiciones de la tarjeta',
    condiciones: (p) => [
      `Es válida por <b>${p.condiciones.vigenciaMeses} meses</b> desde que se emite, al confirmarse el pago.`,
      'La reserva previa es obligatoria y está sujeta a disponibilidad.',
      ...(variosEnUnaVisita(p) ? ['Todos los tratamientos incluidos se disfrutan en una misma visita.'] : []),
      ...(p.vence ? [] : ['Se usa una sola vez y no se cambia por dinero.']),
      'Las cancelaciones y reprogramaciones realizadas el mismo día de la cita, así como las inasistencias, tienen un recargo del 30% del valor del servicio reservado. Se abona por SINPE Móvil y se cobra por separado: no se descuenta de la tarjeta.',
    ],
    reserva: ['Reserva tu experiencia',
      'Para hacer efectiva tu tarjeta de regalo, debes reservar tu cita con antelación. Todas las citas están sujetas a disponibilidad.',
      'Haz clic en el siguiente botón para consultar la disponibilidad del spa y reservar tu cita por WhatsApp.'],
    tienesRegalo: (p) => `¡${esc(p.para)}, tienes un regalo!`,
    teRegalo: (p) => `<b>${esc(p.de)}</b> te regaló una experiencia en Hands and Paradise Spa: <b>${esc(p.serviciosTexto)}</b>.`,
    adjunta: 'Tu tarjeta de regalo va adjunta en PDF.',
    confirmado: '¡Pago confirmado!',
    lista: (p) => `Tu tarjeta de regalo para <b>${esc(p.para)}</b> está lista; va adjunta en PDF.${p.destinatario.correo ? ` También se la enviamos a <b>${esc(p.destinatario.correo)}</b>.` : ' Puedes reenviarla o imprimirla para entregarla.'}`,
    resumen: (p) => `Código: <b>${p.codigo}</b> · Total pagado: ${colones(p.total)}`,
  },
  en: {
    archivo: 'Gift-Card',
    pie: 'La Sabana Oeste, Rohrmoser, San José, Costa Rica (1 block from Teletica)',
    asuntoInstrucciones: (p) => `Your order ${p.id}: how to pay for your gift card`,
    asuntoRegalo: (p) => `${p.de} sent you a gift at Hands and Paradise Spa`,
    asuntoLista: (p) => `Your gift card ${p.codigo} is ready`,
    gracias: (p) => `Thank you, ${primerNombre(p)}!`,
    recibimos: (p) => `We received your gift card order for <b>${esc(p.para)}</b>. To activate it, please pay by SINPE Móvil:`,
    filas: ['Amount', 'SINPE Móvil', 'Account holder', 'Description'],
    descripcion: (p) => `Pedido ${p.id}`,
    despues: (p) => `Then send us the receipt on WhatsApp. Once we confirm your payment, we’ll email you the gift card as a PDF with its code${p.destinatario.correo ? `, and we’ll also send it to <b>${esc(p.destinatario.correo)}</b>` : ''}.`,
    waComprobante: (p) => `Hi, I made the SINPE payment for order ${p.id} (gift card, ${monto(p.total, 'en')}). Here is the receipt.`,
    btnComprobante: 'Send receipt on WhatsApp',
    tuPedido: (p) => `Your order ${p.id}`,
    comoUsar: (p) => `<b>How to use it:</b> book your appointment on WhatsApp and mention the code <b>${p.codigo}</b>. Valid until <b>${fechaCorta(p.vence, 'en')[0]}</b>. It can be used once and cannot be exchanged for cash.`,
    tituloCondiciones: 'Gift card terms',
    condiciones: (p) => [
      `Valid for <b>${p.condiciones.vigenciaMeses} months</b> from the date it is issued, once payment is confirmed.`,
      'Advance booking is required and subject to availability.',
      ...(variosEnUnaVisita(p) ? ['All the treatments included must be enjoyed in a single visit.'] : []),
      ...(p.vence ? [] : ['It can be used once and cannot be exchanged for cash.']),
      'Same-day cancellations, same-day rescheduling and no-shows incur a 30% fee based on the value of the booked service. It is payable by SINPE Móvil and charged separately: it is not deducted from the gift card.',
    ],
    reserva: ['Book your experience',
      'To redeem your gift card, you must book your appointment in advance. All appointments are subject to availability.',
      'Click the button below to check the spa’s availability and book your appointment on WhatsApp.'],
    tienesRegalo: (p) => `${esc(p.para)}, you have a gift!`,
    teRegalo: (p) => `<b>${esc(p.de)}</b> gave you a spa experience at Hands and Paradise Spa: <b>${esc(p.serviciosTexto)}</b>.`,
    adjunta: 'Your gift card is attached as a PDF.',
    confirmado: 'Payment confirmed!',
    lista: (p) => `Your gift card for <b>${esc(p.para)}</b> is ready and attached as a PDF.${p.destinatario.correo ? ` We also sent it to <b>${esc(p.destinatario.correo)}</b>.` : ' You can forward it or print it to give it in person.'}`,
    resumen: (p) => `Code: <b>${p.codigo}</b> · Total paid: ${monto(p.total, 'en')}`,
  },
};

const marco = (contenido, idioma = 'es') => `<!doctype html><html lang="${idioma}"><body style="margin:0;background:#f6f1e7;font-family:Arial,Helvetica,sans-serif;color:#2b2621">
<div style="max-width:560px;margin:0 auto;padding:24px 16px">
<div style="background:#0b0b0a;color:#dcb85f;text-align:center;padding:18px;border-radius:14px 14px 0 0;font:600 20px Georgia,serif;letter-spacing:.5px">Hands &amp; Paradise Spa</div>
<div style="background:#fff;padding:24px;border-radius:0 0 14px 14px;line-height:1.55;font-size:15px"><!--contenido-->${contenido}</div>
<p style="text-align:center;font-size:12px;color:#8a7f70;margin-top:14px">${esc(TEXTOS[idioma].pie)}<br>WhatsApp +506 6005-1314 · <a href="${SPA.web}${idioma === 'en' ? '/en/' : ''}" style="color:#9c6d22">handsandparadisespa.com</a></p>
</div></body></html>`;

const listaServicios = (p, campo = 'nombre', idioma = p.idioma) =>
  p.servicios.map((s) => `<li>${s.cantidad > 1 ? s.cantidad + ' × ' : ''}${esc(s[campo] || s.nombre)} <span style="color:#8a7f70">(${monto(s.precio * s.cantidad, idioma)})</span></li>`).join('');

// Solo en los pedidos que se compraron con estas condiciones; los correos de los anteriores no cambian.
const condiciones = (p, T) => (p.condiciones ? `
<p style="font-size:13px;color:#6b6258;margin:18px 0 4px"><b>${T.tituloCondiciones}</b></p><ul style="font-size:13px;color:#6b6258;padding-left:18px;margin-top:0">${T.condiciones(p).map((c) => `<li>${c}</li>`).join('')}</ul>` : '');

function correoInstrucciones(p) {
  const T = TEXTOS[p.idioma || 'es'];
  const fila = (k, v, grande) => `<tr><td style="padding:10px 14px">${k}</td><td style="padding:10px 14px;font-weight:bold${grande ? ';font-size:18px' : ''}">${v}</td></tr>`;
  return marco(`<h2 style="margin:0 0 8px;font:600 22px Georgia,serif">${T.gracias(p)}</h2>
<p>${T.recibimos(p)}</p>
<table style="width:100%;border-collapse:collapse;background:#fbf7ea;border-radius:10px;margin:12px 0">
${fila(T.filas[0], monto(p.total, p.idioma), true)}${fila(T.filas[1], datosSinpe(p).numero, true)}${fila(T.filas[2], esc(datosSinpe(p).titular))}${fila(T.filas[3], T.descripcion(p))}
</table>
<p>${T.despues(p)}</p>
<p style="text-align:center;margin:20px 0">${boton(enlaceWhatsApp(T.waComprobante(p)), T.btnComprobante)}</p>
<p style="font-size:13px;color:#6b6258"><b>${T.tuPedido(p)}</b></p><ul style="font-size:13px;color:#6b6258;padding-left:18px;margin-top:0">${listaServicios(p)}</ul>${condiciones(p, T)}`, p.idioma);
}

function correoAvisoSpa(p) {
  const fila = (k, v) => `<tr><td style="padding:8px 14px;vertical-align:top">${k}</td><td style="padding:8px 14px;font-weight:bold">${v}</td></tr>`;
  const cuando = new Date(p.creado).toLocaleString('es-CR', { timeZone: 'America/Costa_Rica', dateStyle: 'long', timeStyle: 'short' });
  return marco(`<h2 style="margin:0 0 8px;font:600 20px Georgia,serif">Nuevo pedido SINPE ${p.id}</h2>
<p>Se ha registrado una solicitud de compra mediante SINPE Móvil. <b>Comprueba que el dinero haya sido recibido antes de confirmar el pedido.</b></p>
<table style="width:100%;border-collapse:collapse;background:#fbf7ea;border-radius:10px;margin:12px 0">
${fila('Número de pedido', p.id)}${fila('Comprador', esc(p.comprador.nombre))}${fila('Importe', colones(p.total))}${fila('Fecha y hora', esc(cuando))}${fila('Estado', 'Pendiente de verificación')}
</table>
<p style="margin-bottom:4px"><b>Servicios</b></p>
<ul style="padding-left:18px;margin-top:0">${listaServicios(p, 'nombreEs', 'es')}</ul>
<p style="text-align:center;margin:20px 0"><a href="${urlSitio()}/tarjetas-de-regalo/panel/#pedido=${p.id}" style="display:inline-block;background:#cfa03f;color:#0b0b0a;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:999px">Revisar pedido en el panel</a></p>
<p>Para: <b>${esc(p.para)}</b><br>De: <b>${esc(p.de)}</b><br>Diseño: ${esc(disenoPorId(p.diseno)?.nombre)}${p.idioma === 'en' ? ' (tarjeta en inglés)' : ''}</p>
<p>Comprador: ${esc(p.comprador.nombre)} · ${esc(p.comprador.correo)} · WhatsApp ${esc(p.comprador.telefono)}${p.destinatario.correo ? `<br>Enviar la tarjeta a: ${esc(p.destinatario.correo)}` : ''}</p>`);
}

// Aviso al spa cuando ONVO confirma un pago con tarjeta (siempre en español).
export function correoAvisoSpaTarjeta(p) {
  return marco(`<h2 style="margin:0 0 8px;font:600 20px Georgia,serif">${p.modo === 'test' ? '[PRUEBA - NO VÁLIDA] ' : ''}Pago con tarjeta recibido · ${p.id}</h2>
<p><b>${colones(p.total)}</b> pagados con tarjeta (ONVO). La tarjeta <b>${esc(p.codigo)}</b> se generó y se envió sola; no hay que confirmar nada.</p>
<ul style="padding-left:18px">${listaServicios(p, 'nombreEs', 'es')}</ul>
<p>Para: <b>${esc(p.para)}</b><br>De: <b>${esc(p.de)}</b><br>Diseño: ${esc(disenoPorId(p.diseno)?.nombre)}${p.idioma === 'en' ? ' (tarjeta en inglés)' : ''}</p>
<p>Comprador: ${esc(p.comprador.nombre)} · ${esc(p.comprador.correo)} · WhatsApp ${esc(p.comprador.telefono)}<br>Pago ONVO: ${esc(p.pago?.paymentIntentId || '')}</p>`);
}

const comoUsar = (p, T) => {
  const R = RESERVA[p.idioma || 'es'];
  const [titulo, condicion, indicacion] = T.reserva;
  return `<p>${T.comoUsar(p)}</p>
<h3 style="margin:22px 0 6px;padding-top:18px;border-top:1px solid #eadfc6;font:600 18px Georgia,serif;color:#9c6d22">${titulo}</h3>
<p style="margin:0 0 10px">${condicion}</p>
<p style="margin:0">${indicacion}</p>
<p style="text-align:center;margin:20px 0">${boton(enlaceWhatsApp(mensajeReserva(p.idioma || 'es', p.codigo)), R.boton)}</p>${condiciones(p, T)}`;
};

function correoRegalo(p) {
  const T = TEXTOS[p.idioma || 'es'];
  return marco(`<h2 style="margin:0 0 8px;font:600 22px Georgia,serif">${T.tienesRegalo(p)}</h2>
<p>${T.teRegalo(p)}</p>
${p.mensaje ? `<blockquote style="margin:14px 0;padding:12px 16px;background:#fbf7ea;border-left:4px solid #cfa03f;font-style:italic">${esc(p.mensaje)}</blockquote>` : ''}
<p>${T.adjunta}</p>${comoUsar(p, T)}`, p.idioma);
}

function correoComprador(p) {
  const T = TEXTOS[p.idioma || 'es'];
  return marco(`<h2 style="margin:0 0 8px;font:600 22px Georgia,serif">${T.confirmado}</h2>
<p>${T.lista(p)}</p>
<p>${T.resumen(p)}</p>${comoUsar(p, T)}`, p.idioma);
}
