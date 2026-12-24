// Pago con tarjeta (ONVO) de las tarjetas de regalo: une el módulo de pagos (./pagos/) con los pedidos.
//
// Regla de oro: la tarjeta SOLO se emite cuando el servidor consulta a ONVO y comprueba que el
// pago está "succeeded", por el monto exacto, en CRC, en el modo correcto y ligado a ESTE pedido.
// Nunca por una redirección del navegador, parámetros de la URL ni por haber creado el enlace.
//
// Cómo se liga un pago a un pedido (sin depender de datos que ONVO no documenta):
//   pedido → intentos[].sesionId (lo guardamos al crear el enlace) → sesión.paymentIntentId → intento de pago.
//   Índices: cert:onvo:sesion:<sesión> → pedido · cert:onvo:pi:<intento> → pedido.
import * as db from './almacen.mjs';
import { crearPedido, emitirTarjeta, enviarTarjeta, canjear, correoAvisoSpaTarjeta, ErrorPedido } from './pedidos.mjs';
import { SPA, colones } from './catalogo.mjs';
import { enviarCorreo } from './correo.mjs';
import { aMenores, MONEDA } from './pagos/dinero.mjs';
import * as onvo from './pagos/onvo.mjs';
import { log, enmascarar } from './pagos/registro.mjs';
import { validez, movimientos } from './pagos/validez.mjs';

const KS = (sesion) => 'cert:onvo:sesion:' + sesion;
const KPI = (pi) => 'cert:onvo:pi:' + pi;
const KREF = (ref) => 'cert:ref:' + ref;
const KIDEM = (clave) => 'cert:idem:' + clave;
const KBLOQUEO = (id) => 'cert:onvo:bloqueo:' + id;
const KEVENTO = (id) => 'cert:onvo:evento:' + id;
const LISTA_EVENTOS = 'cert:onvo:eventos';
// Reembolsos y disputas que llegaron antes de saber a qué pedido pertenece el pago (ids de evento).
const KESPERA = (pi) => 'cert:onvo:espera:' + pi;
const MAX_INTENTOS = 6;
const DIA = 86400;
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

// Configuración de ONVO + reglas del sitio: en Preview, los pagos con tarjeta solo se activan si
// los pedidos van a la base de datos SEPARADA de pruebas (nunca a la de pedidos reales).
export function configuracion() {
  const cfg = onvo.configuracion();
  if (db.MODO_ALMACEN === 'bloqueado') {
    cfg.problemas.push(process.env.VERCEL_ENV === 'production' ? 'falta la base de datos' : 'falta la base de datos separada de pruebas (PREVIEW_KV_REST_API_URL y PREVIEW_KV_REST_API_TOKEN)');
    cfg.habilitado = false;
  }
  return cfg;
}

const MSG = {
  es: {
    apagado: 'El pago con tarjeta no está disponible en este momento. Puedes pagar por SINPE Móvil.',
    datos: 'No pudimos procesar la solicitud. Recarga la página e inténtalo de nuevo.',
    ocupado: 'Estamos preparando tu pago. Espera unos segundos e inténtalo de nuevo.',
    fallo: 'No pudimos abrir el pago con tarjeta. Inténtalo de nuevo en un momento.',
    muchos: 'Hubo demasiados intentos de pago para este pedido. Escríbenos por WhatsApp y te ayudamos.',
    otroModo: 'Este pedido ya no se puede pagar. Por favor haz uno nuevo.',
  },
  en: {
    apagado: 'Card payments are not available right now. You can pay by SINPE Móvil.',
    datos: 'We couldn’t process your request. Please reload the page and try again.',
    ocupado: 'We’re preparing your payment. Please wait a few seconds and try again.',
    fallo: 'We couldn’t open the card payment. Please try again in a moment.',
    muchos: 'There were too many payment attempts for this order. Message us on WhatsApp and we’ll help you.',
    otroModo: 'This order can no longer be paid. Please place a new one.',
  },
};
const msg = (idioma) => MSG[idioma === 'en' ? 'en' : 'es'];

// ---------- URLs de regreso (solo dominios propios) ----------
// Producción → https://handsandparadisespa.com (o SITIO_URL si se define, solo en producción).
// Preview → la URL ESTABLE de la rama (VERCEL_BRANCH_URL), nunca el dominio real.
// Local → http://localhost:<puerto>. Si no se puede determinar, NO se crea el cobro.
export function urlBase(req, env = process.env) {
  const local = (h) => ['localhost', '127.0.0.1'].includes(h);
  if (env.VERCEL_ENV === 'production') {
    try { const u = new URL(env.SITIO_URL); if (u.protocol === 'https:') return u.origin; } catch {}
    return SPA.web;
  }
  const limpia = (h) => (/^[a-z0-9.-]+\.vercel\.app$/i.test(h || '') ? 'https://' + h.toLowerCase() : null);
  const desdeVercel = limpia(env.VERCEL_BRANCH_URL) || limpia(env.VERCEL_URL);
  if (desdeVercel) return desdeVercel;
  const u = req ? new URL(req.url) : null;
  if (u && local(u.hostname)) return u.origin;
  if (u && u.protocol === 'https:' && limpia(u.hostname)) return u.origin;
  throw new Error('No se pudo determinar la URL de regreso fuera de producción');
}
const paginaPago = (p, base, extra = '') => `${base}${p.idioma === 'en' ? '/en/gift-cards/' : '/tarjetas-de-regalo/'}?pago=${encodeURIComponent(p.ref)}${extra}`;

// Partidas del cobro, calculadas en el servidor con los precios del catálogo guardados en el pedido.
export function partidas(p) {
  const etiqueta = p.idioma === 'en' ? 'Gift card' : 'Tarjeta de regalo';
  const items = p.servicios.map((s) => ({
    quantity: s.cantidad,
    unitAmount: aMenores(s.precio),
    currency: MONEDA,
    description: `${etiqueta} · ${s.nombre}`.slice(0, 250),
  }));
  const suma = items.reduce((t, i) => t + i.quantity * i.unitAmount, 0);
  if (suma !== aMenores(p.total)) throw new Error(`El total del pedido ${p.id} no cuadra con sus servicios`);
  return items;
}

// ---------- 1. Iniciar el pago con tarjeta (idempotente) ----------
// El navegador manda una claveIdempotencia (aleatoria, una por compra). Si la misma solicitud llega
// dos veces (doble clic, recarga, conexión que se corta) se devuelve el MISMO pedido y el MISMO enlace.
export async function iniciarPagoTarjeta(entrada, req) {
  const idioma = entrada && entrada.idioma === 'en' ? 'en' : 'es';
  const cfg = configuracion();
  if (!cfg.habilitado) throw new ErrorPedido(msg(idioma).apagado);
  const clave = String(entrada.claveIdempotencia || '');
  if (!/^[A-Za-z0-9-]{16,64}$/.test(clave)) throw new ErrorPedido(msg(idioma).datos);

  let id = await db.claveLeer(KIDEM(clave));
  if (!id) {
    if (await db.claveCrear(KIDEM(clave), 'creando', 60)) {
      let p;
      try {
        p = await crearPedido(entrada, { metodo: 'tarjeta', modo: cfg.modo });
      } catch (e) {
        await db.claveBorrar(KIDEM(clave));
        throw e;
      }
      await db.claveGuardar(KREF(p.ref), p.id);
      await db.claveGuardar(KIDEM(clave), p.id, DIA);
      log('pedido_tarjeta_creado', { pedido: p.id, total: p.total, modo: p.modo });
      id = p.id;
    }
  }
  for (let i = 0; i < 12 && (!id || id === 'creando'); i++) {
    await espera(500);
    id = await db.claveLeer(KIDEM(clave));
  }
  if (!id || id === 'creando') throw new ErrorPedido(msg(idioma).ocupado);
  return enlaceDePago(id, req);
}

// Devuelve { ref, url } para ir a pagar, o { ref, estado } si ya no hay que pagar.
// Antes de crear un enlace nuevo revisa los anteriores con ONVO: si uno ya se pagó, NO crea otro;
// si uno sigue abierto, lo reutiliza.
export async function enlaceDePago(id, req) {
  const cfg = configuracion();
  let p = await db.obtener(id);
  if (!p || p.metodo !== 'tarjeta') throw new ErrorPedido('Pedido no encontrado.');
  const M = msg(p.idioma);
  if (!cfg.habilitado) throw new ErrorPedido(M.apagado);
  if (p.modo !== cfg.modo) throw new ErrorPedido(M.otroModo);
  if (p.estado !== 'pendiente') return { ref: p.ref, estado: estadoVisible(p) };

  if (!(await db.claveCrear(KBLOQUEO(id), '1', 25))) {
    // Otra solicitud está creando el enlace de este pedido: esperar su resultado en vez de crear otro.
    for (let i = 0; i < 12; i++) {
      await espera(600);
      p = await db.obtener(id);
      const abierto = ultimoAbierto(p);
      if (abierto) return { ref: p.ref, url: abierto.url };
      if (p.estado !== 'pendiente') return { ref: p.ref, estado: estadoVisible(p) };
    }
    throw new ErrorPedido(M.ocupado);
  }
  try {
    if (p.pago.intentos.some((i) => i.sesionId)) {
      p = (await conciliarPedido(id)).pedido;
      if (p.estado !== 'pendiente' || ['procesando', 'revision'].includes(p.pago.estado)) return { ref: p.ref, estado: estadoVisible(p) };
      const abierto = ultimoAbierto(p);
      if (abierto) return { ref: p.ref, url: abierto.url };
    }
    if (p.pago.intentos.length >= MAX_INTENTOS) throw new ErrorPedido(M.muchos);

    const base = urlBase(req);
    let s;
    try {
      s = await onvo.crearEnlacePago(cfg, {
        lineItems: partidas(p),
        customerEmail: p.comprador.correo,
        customerName: p.comprador.nombre,
        redirectUrl: paginaPago(p, base),
        cancelUrl: paginaPago(p, base, '&cancelado=1'),
        metadata: { pedidoId: p.id, tipo: 'tarjeta_regalo', origen: 'handsandparadisespa' },
      });
    } catch (e) {
      if (!(e instanceof onvo.ErrorOnvo)) throw e;
      // Si fue ambiguo (no sabemos si ONVO lo creó), el cliente nunca recibió ese enlace,
      // así que no lo puede pagar: es seguro crear otro en el siguiente intento.
      await registrarIntento(id, { estado: e.ambiguo ? 'desconocido' : 'error', error: e.message });
      log('enlace_pago_error', { pedido: id, ambiguo: e.ambiguo, estado: e.estado, error: e.message });
      throw new ErrorPedido(M.fallo);
    }
    if (s.mode && s.mode !== cfg.modo) throw new Error(`ONVO devolvió una sesión de modo ${s.mode} (esperado ${cfg.modo})`);
    await db.claveGuardar(KS(s.id), id);
    await registrarIntento(id, { sesionId: s.id, url: s.url, estado: s.status || 'open' });
    log('enlace_pago_creado', { pedido: id, sesion: s.id });
    return { ref: p.ref, url: s.url };
  } finally {
    await db.claveBorrar(KBLOQUEO(id)).catch(() => {});
  }
}

const ultimoAbierto = (p) => [...(p.pago?.intentos || [])].reverse().find((i) => i.estado === 'open' && i.url);

function registrarIntento(id, intento) {
  return db.modificar(id, (x) => {
    x.pago.intentos.push({ ...intento, creado: new Date().toISOString() });
    if (x.estado === 'pendiente' && ['fallido', 'cancelado'].includes(x.pago.estado) && intento.sesionId) x.pago.estado = 'pendiente';
    return x;
  });
}

// Por qué NO se puede preguntar a ONVO por este pedido en este despliegue (null = sí se puede).
// Dice el nombre de la variable que falta, nunca su valor.
export function motivoSinConsulta(p, cfg = onvo.configuracion()) {
  if (p.metodo !== 'tarjeta') return null;
  if (!cfg.modo) return `falta ONVO_MODE en este despliegue (debe ser «${p.modo}» para este pedido)`;
  if (p.modo !== cfg.modo) return `este pedido es de modo ${p.modo}, pero ONVO está en modo ${cfg.modo} en este despliegue`;
  if (!cfg.llave) return 'falta ONVO_SECRET_KEY en este despliegue';
  if (!cfg.llave.startsWith(`onvo_${cfg.modo}_secret_key_`)) return `ONVO_SECRET_KEY no es una llave de modo ${cfg.modo}`;
  return null;
}

// Último aviso de ONVO que NO se aceptó (se guarda solo el motivo): si no, un rechazo no se ve en el panel.
const KRECHAZO = 'cert:onvo:ultimo_rechazo';
const rechazosRecientes = new Map();
export async function anotarRechazo(motivo) {
  if (Date.now() - (rechazosRecientes.get(motivo) || 0) < 10_000) return; // no escribir en cada petición basura
  rechazosRecientes.set(motivo, Date.now());
  await db.claveGuardar(KRECHAZO, JSON.stringify({ en: new Date().toISOString(), motivo }), 30 * DIA).catch(() => {});
}
export const ultimoRechazo = async () => JSON.parse((await db.claveLeer(KRECHAZO)) || 'null');

// ---------- 2. Conciliar: preguntar a ONVO y emitir la tarjeta si el pago es válido ----------
// Idempotente: se puede llamar muchas veces (webhooks de sesión y de intento, la página de regreso,
// el botón del panel). Como mucho emite UNA tarjeta por pedido.
// pista.paymentIntentId: id que llegó en un webhook firmado; igual se vuelve a consultar a ONVO y
// solo se acepta si está ligado al pedido (por su sesión o por metadata.pedidoId).
// pista.sinCorreo: consulta del panel; si la tarjeta ya estaba emitida no se envía ningún correo.
// Si la tarjeta ya se emitió, también pone al día reembolsos y disputas.
export async function conciliarPedido(id, pista = {}) {
  const cfg = onvo.configuracion();
  let p = await db.obtener(id);
  if (!p || p.metodo !== 'tarjeta') throw new ErrorPedido('Ese pedido no es de pago con tarjeta.');
  const motivo = motivoSinConsulta(p, cfg);
  if (motivo) throw new ErrorPedido(`No se puede consultar a ONVO: ${motivo}.`);

  const esperado = aMenores(p.total);
  const estadosSesion = {};
  const sesionDeIntento = new Map();
  const incidencias = [];
  for (const it of p.pago.intentos) {
    if (!it.sesionId) continue;
    const s = await onvo.obtenerSesion(cfg, it.sesionId);
    if (s.mode && s.mode !== cfg.modo) { incidencias.push({ tipo: 'modo_incorrecto', clave: 'modo-' + it.sesionId, detalle: `Sesión ${it.sesionId} en modo ${s.mode}` }); continue; }
    estadosSesion[it.sesionId] = s.status || it.estado;
    if (s.paymentIntentId) sesionDeIntento.set(s.paymentIntentId, it.sesionId);
  }
  const candidatos = new Set(sesionDeIntento.keys());
  if (pista.paymentIntentId) candidatos.add(pista.paymentIntentId);
  if (p.pago.paymentIntentId) candidatos.add(p.pago.paymentIntentId);

  const exitos = [];
  let procesando = false;
  let fallo = null;
  // Si el certificado ya se emitió, lo que diga ONVO de ese pago (reembolsado, parcial…) se guarda:
  // cubre el caso de que el aviso del reembolso se retrase o se pierda.
  const pagoEmitido = ['pagado', 'canjeado'].includes(p.estado) ? p.pago.paymentIntentId : null;
  let piEmitido = null;
  for (const piId of candidatos) {
    const pi = await onvo.obtenerIntento(cfg, piId);
    const ligado = sesionDeIntento.has(piId) || piId === p.pago.paymentIntentId || (pi.metadata && pi.metadata.pedidoId === p.id);
    if (!ligado) { log('intento_no_ligado', { pedido: id, intento: piId }); continue; }
    if (pi.mode && pi.mode !== cfg.modo) { incidencias.push({ tipo: 'modo_incorrecto', clave: 'modo-' + piId, detalle: `Pago ${piId} en modo ${pi.mode}` }); continue; }
    if (piId === pagoEmitido) piEmitido = pi;
    const moneda = String(pi.currency || '').toUpperCase();
    const recibido = typeof pi.receivedAmount === 'number' && pi.receivedAmount > 0 ? pi.receivedAmount : pi.amount;
    if (pi.status === 'succeeded') {
      // Con la tarjeta ya emitida, haber recibido menos es un reembolso (anotarPago), no un cobro equivocado.
      if (pi.amount === esperado && (recibido === esperado || piId === pagoEmitido) && moneda === MONEDA) {
        exitos.push({ piId, sesionId: sesionDeIntento.get(piId) || null, monto: pi.amount, moneda });
      } else {
        incidencias.push({ tipo: 'monto_no_coincide', clave: 'monto-' + piId, detalle: `Pago ${piId}: ${pi.amount} ${moneda} (recibido ${recibido}); se esperaba ${esperado} ${MONEDA}. No se emitió la tarjeta.` });
      }
    } else if (pagoEmitido) {
      continue; // ya emitido: ni su propio reembolso ni el de un cobro duplicado son incidencias de emisión
    } else if (['refunded', 'partially_refunded'].includes(pi.status)) {
      incidencias.push({ tipo: 'reembolsado_antes_de_emitir', clave: 'reemb-' + piId, detalle: `Pago ${piId} figura como ${pi.status}. No se emitió la tarjeta.` });
    } else if (['processing', 'requires_capture', 'requires_action'].includes(pi.status)) {
      procesando = true;
    } else if (['failed', 'canceled', 'requires_payment_method'].includes(pi.status) && pi.lastPaymentError) {
      fallo = String(pi.lastPaymentError.message || pi.lastPaymentError.code || 'rechazado').slice(0, 200);
    }
  }

  const nuevos = await consultarReembolsos(cfg, p);
  const ahora = new Date().toISOString();
  p = await db.modificar(id, (x) => {
    x.pago.intentos = x.pago.intentos.map((i) => (i.sesionId && estadosSesion[i.sesionId] ? { ...i, estado: estadosSesion[i.sesionId] } : i));
    x.pago.verificadoEn = ahora;
    if (piEmitido) anotarPago(x, piEmitido);
    for (const r of nuevos) fusionar(x, 'reembolsos', r, 'consulta');
    if (x.estado === 'pendiente' && !exitos.length) {
      if (incidencias.length) x.pago.estado = 'revision';
      else if (procesando) x.pago.estado = 'procesando';
      else if (fallo && x.pago.estado !== 'revision') { x.pago.estado = 'fallido'; x.pago.ultimoError = fallo; }
    }
    agregarIncidencias(x, incidencias);
    return x;
  });
  // Índice intento → pedido para todos los intentos ligados (así los webhooks de fallo, proceso,
  // reembolso o disputa encuentran el pedido aunque ONVO no copie la metadata al intento).
  for (const piId of new Set([...sesionDeIntento.keys(), ...exitos.map((e) => e.piId)])) {
    await db.claveGuardar(KPI(piId), id);
    await aplicarEnEspera(piId);
  }
  if (!exitos.length) return { pedido: await db.obtener(id), resultado: piEmitido ? 'ya_pagado' : 'sin_pago' };

  const distintos = [...new Set(exitos.map((e) => e.piId))];
  const elegido = exitos.find((e) => e.piId === p.pago.paymentIntentId) || exitos[0];
  let resultado = 'ya_pagado';
  if (p.estado === 'pendiente') {
    const { pedido, emitida } = await emitirTarjeta(id, {
      confirmadoPor: 'onvo',
      cambios: (x) => ({
        pago: { ...x.pago, estado: 'pagado', paymentIntentId: elegido.piId, sesionPagada: elegido.sesionId, monto: elegido.monto, moneda: elegido.moneda, confirmadoEn: ahora },
      }),
    });
    p = pedido;
    if (emitida) {
      resultado = 'emitida';
      log('tarjeta_emitida', { pedido: id, intento: elegido.piId, modo: p.modo });
      await entregar(p);
    }
  }
  // Cobros que no son el que generó la tarjeta → incidencia (sin reembolsar ni emitir otra tarjeta).
  const otros = p.estado === 'cancelado' ? distintos : distintos.filter((pi) => pi !== p.pago?.paymentIntentId);
  if (otros.length) {
    const tipo = p.estado === 'cancelado' ? 'pago_en_pedido_cancelado' : 'cobro_duplicado';
    p = await db.modificar(id, (x) => agregarIncidencias(x, otros.map((pi) => ({
      tipo, clave: tipo + '-' + pi,
      detalle: `ONVO registra un pago exitoso adicional (${pi}) para este pedido. No se emitió otra tarjeta ni se reembolsó: revísalo en ONVO.`,
    })))) || p;
    log('incidencia_cobro', { pedido: id, tipo, intentos: otros.join(',') });
  }
  if (resultado === 'ya_pagado' && !pista.sinCorreo) await reintentarCorreoSiFalta(p);
  return { pedido: await db.obtener(id), resultado };
}

// Guarda lo que ONVO dice AHORA del pago que generó la tarjeta. receivedAmount baja cuando hay reembolsos,
// así que la diferencia es el total reembolsado aunque no haya llegado ningún aviso.
// Si llega una respuesta más vieja que la guardada (dos consultas a la vez), se ignora.
function anotarPago(x, pi) {
  if (Date.parse(pi.updatedAt) < Date.parse(x.pago.onvoActualizado)) return;
  const { amount, receivedAmount: recibido } = pi;
  Object.assign(x.pago, {
    estadoOnvo: pi.status, onvoActualizado: pi.updatedAt || null,
    reembolsadoOnvo: typeof recibido === 'number' && recibido > 0 && recibido < amount ? amount - recibido : 0,
  });
}

// Reembolsos que quedaron «en trámite»: se le pregunta a ONVO cómo terminaron.
async function consultarReembolsos(cfg, p) {
  const lista = [];
  for (const r of Object.values(p.reembolsos || {})) {
    if (RESUELTO.includes(r.status)) continue;
    try {
      const o = await onvo.obtenerReembolso(cfg, r.id);
      if (o.id === r.id && o.status !== r.status && (!o.paymentIntentId || o.paymentIntentId === r.paymentIntentId)) lista.push({ ...o, paymentIntentId: r.paymentIntentId });
    } catch (e) {
      if (e.estado !== 404) throw e;
      log('reembolso_no_encontrado', { pedido: p.id, reembolso: r.id }); // sigue «en trámite»: suspendido
    }
  }
  return lista;
}

function agregarIncidencias(x, lista) {
  if (!lista.length) return x;
  x.incidencias ||= [];
  for (const inc of lista) {
    if (x.incidencias.some((i) => i.clave === inc.clave)) continue;
    x.incidencias.push({ ...inc, creada: new Date().toISOString() });
  }
  return x;
}

// Suspendido o bloqueado: no se envía por correo un certificado que no se puede usar.
export const certificadoRetenido = (p) => ['suspendida', 'bloqueada'].includes(validez(p).nivel);

// ¿El pago en línea sigue en pie? Se le pregunta a ONVO, por si el aviso de un reembolso viene retrasado.
// Devuelve true (comprobado y guardado), false (no se pudo comprobar) o null (no aplica: SINPE, ya usada…).
async function verificarConOnvo(p) {
  if (!p || p.metodo !== 'tarjeta' || p.estado !== 'pagado') return null;
  try {
    const cfg = onvo.configuracion();
    const motivo = motivoSinConsulta(p, cfg);
    if (motivo) throw new Error(motivo);
    const pi = await onvo.obtenerIntento(cfg, p.pago.paymentIntentId);
    if (pi.id !== p.pago.paymentIntentId || typeof pi.status !== 'string') throw new Error('respuesta de ONVO inesperada');
    const nuevos = await consultarReembolsos(cfg, p);
    await db.modificar(p.id, (x) => {
      anotarPago(x, pi);
      x.pago.verificadoEn = new Date().toISOString();
      for (const r of nuevos) fusionar(x, 'reembolsos', r, 'consulta');
      return x;
    });
    return true;
  } catch (e) {
    if (e instanceof db.ErrorAlmacen) throw e;
    log('verificacion_fallida', { pedido: p.id, error: e.message });
    return false;
  }
}
const porCodigo = async (codigo) => {
  const id = await db.idPorCodigo(String(codigo || '').trim().toUpperCase());
  return id ? db.obtener(id) : null;
};

// Canje desde el panel. Si ONVO no contesta, una tarjeta comprada en línea NO se canjea (hay que reintentar).
// La regla que bloquea está en canjear() (pedidos.mjs), así que nada puede saltársela.
export async function canjearVerificado(codigo) {
  return canjear(codigo, { verificado: (await verificarConOnvo(await porCodigo(codigo))) === true });
}

// Consulta de un código en el mostrador: mismo control, sin marcar nada como usado.
export async function consultarCodigo(codigo) {
  const p = await porCodigo(codigo);
  if (!p) throw new ErrorPedido('Ese código no existe.');
  const verificado = await verificarConOnvo(p);
  return { pedido: await db.obtener(p.id), verificado };
}

// Envía la tarjeta y avisa al spa. Si el correo falla, el pago y la tarjeta siguen confirmados:
// queda marcado como "fallido" y se reintenta (con la misma clave de idempotencia).
async function entregar(p) {
  if (certificadoRetenido(p)) { log('correo_retenido', { pedido: p.id }); return; }
  try {
    await enviarTarjeta(p);
  } catch (e) {
    log('correo_tarjeta_fallido', { pedido: p.id, error: e.message });
  }
  const prueba = p.modo === 'test';
  const destino = prueba ? (process.env.ONVO_CORREO_PRUEBAS || '').trim() : SPA.correo;
  if (!destino) return;
  await enviarCorreo({
    para: destino,
    asunto: `${prueba ? '[PRUEBA - NO VÁLIDA] ' : ''}Pago con tarjeta recibido · ${p.id} · ${colones(p.total)}`,
    html: correoAvisoSpaTarjeta(p),
    responderA: p.comprador.correo,
    idempotencia: `aviso-spa-${p.id}`,
  }).catch((e) => log('aviso_spa_fallido', { pedido: p.id, error: e.message }));
}

// Reintento AUTOMÁTICO del correo (misma clave de idempotencia). Solo dentro de las primeras
// 23 horas del envío: la clave de Resend dura 24 h; después, un reintento podría duplicar un
// correo que sí salió. Pasado ese plazo solo se reenvía a mano desde el panel («Reenviar correo»).
export const VENTANA_REINTENTO_CORREO_MS = 23 * 3600 * 1000;
async function reintentarCorreoSiFalta(p) {
  if (certificadoRetenido(p)) return;
  const c = p.correoTarjeta;
  if (p.estado !== 'pagado' || !c || !['pendiente', 'fallido'].includes(c.estado) || (c.intentos || 0) >= 5) return;
  if (c.ultimoIntento && Date.now() - Date.parse(c.ultimoIntento) < 60_000) return;
  if (c.primerIntento && Date.now() - Date.parse(c.primerIntento) > VENTANA_REINTENTO_CORREO_MS) return;
  try { await enviarTarjeta(p); } catch (e) { log('correo_tarjeta_fallido', { pedido: p.id, error: e.message }); }
}

// ---------- 3. Estado para el cliente (página de regreso) ----------
export function estadoVisible(p) {
  if (p.metodo !== 'tarjeta') return { pendiente: 'pendiente_pago', cancelado: 'cancelado' }[p.estado] || 'pagado';
  const m = movimientos(p);
  if (m.abierta) return 'en_disputa';
  if (m.total) return 'reembolsado';
  if (m.parcial) return 'reembolso_parcial';
  if (p.estado === 'pagado' || p.estado === 'canjeado') return 'pagado';
  if (p.estado === 'cancelado') return 'cancelado';
  return p.pago.estado === 'pendiente' ? 'pendiente_pago' : p.pago.estado;
}

export async function estadoPublico(ref) {
  if (typeof ref !== 'string' || !/^[A-Za-z0-9_-]{20,40}$/.test(ref)) return null;
  const id = await db.claveLeer(KREF(ref));
  let p = id && (await db.obtener(id));
  if (!p || p.ref !== ref) return null;
  // Si sigue pendiente, se pregunta a ONVO (como mucho cada 6 s por pedido).
  if (p.estado === 'pendiente' && p.pago.intentos.some((i) => i.sesionId) && (await db.claveCrear('cert:onvo:consulta:' + id, '1', 6))) {
    try { p = (await conciliarPedido(id)).pedido; } catch (e) { log('conciliar_error', { pedido: id, error: e.message }); }
  }
  const estado = estadoVisible(p);
  return {
    pedido: p.id,
    estado,
    total: p.total,
    idioma: p.idioma,
    prueba: p.modo === 'test',
    correo: enmascarar(p.comprador.correo),
    destinatario: p.destinatario.correo ? enmascarar(p.destinatario.correo) : null,
    // Para el mensaje de reserva: solo con el pago confirmado y la tarjeta emitida y utilizable.
    codigo: estado === 'pagado' && p.estado === 'pagado' && !certificadoRetenido(p) ? p.codigo || null : null,
    puedeReintentar: p.estado === 'pendiente' && ['pendiente_pago', 'fallido', 'cancelado'].includes(estado),
  };
}

export async function reintentarPago(ref, req) {
  if (typeof ref !== 'string' || !/^[A-Za-z0-9_-]{20,40}$/.test(ref)) return null;
  const id = await db.claveLeer(KREF(ref));
  const p = id && (await db.obtener(id));
  if (!p || p.ref !== ref) return null;
  return enlaceDePago(id, req);
}

// ---------- 4. Webhooks: registro durable + procesamiento ----------
// Devuelve el registro guardado del evento ({ estado, ... }). Lanza si no se pudo guardar
// (el webhook responde error y ONVO lo reintenta).
export async function registrarEvento(evt) {
  const registro = {
    id: evt.id, tipo: evt.type, modo: evt.mode, creado: evt.createdAt || null,
    recibido: new Date().toISOString(), estado: 'recibido', intentos: 0,
    objeto: evt.data?.object?.id || null,
    cuerpo: JSON.stringify(evt).slice(0, 16000),
  };
  if (await db.claveCrear(KEVENTO(evt.id), JSON.stringify(registro), 180 * DIA)) {
    await db.listaAgregar(LISTA_EVENTOS, Date.now(), evt.id);
    return registro;
  }
  const previo = await db.claveLeer(KEVENTO(evt.id));
  return previo ? JSON.parse(previo) : registro;
}

export async function marcarEvento(idEvento, estado, detalle = null) {
  const previo = await db.claveLeer(KEVENTO(idEvento));
  if (!previo) return;
  const r = JSON.parse(previo);
  await db.claveGuardar(KEVENTO(idEvento), JSON.stringify({ ...r, estado, detalle, intentos: (r.intentos || 0) + 1, procesadoEn: new Date().toISOString() }), 180 * DIA);
}

export async function listarEventos(limite = 50) {
  const ids = await db.listaLeer(LISTA_EVENTOS, limite);
  const vals = await db.clavesLeer(ids.map(KEVENTO));
  return vals.filter(Boolean).map((v) => { const { cuerpo, ...r } = JSON.parse(v); return r; });
}

export async function reprocesarEvento(idEvento) {
  const previo = await db.claveLeer(KEVENTO(idEvento));
  if (!previo) throw new ErrorPedido('Ese evento no existe.');
  const evt = JSON.parse(JSON.parse(previo).cuerpo);
  const r = await procesarEvento(evt);
  await marcarEvento(idEvento, r.estado, r.motivo);
  return r;
}

async function pedidoDeIntento(o) {
  const id = o.id && (await db.claveLeer(KPI(o.id)));
  if (id) return id;
  const meta = o.metadata && o.metadata.pedidoId;
  return typeof meta === 'string' && /^[PT][A-Z0-9]{5}$/.test(meta) && (await db.obtener(meta)) ? meta : null;
}

// Procesa un evento YA verificado. Devuelve { estado: 'procesado' | 'ignorado', motivo }.
// Lanza solo ante fallos temporales (ONVO o la base de datos no responden): así ONVO lo reintenta.
export async function procesarEvento(evt) {
  const o = (evt.data && evt.data.object) || {};
  const tipo = onvo.nombreEvento(evt.type); // acepta los dos formatos de nombre documentados
  switch (tipo) {
    case 'checkout_session.succeeded': {
      const id = typeof o.id === 'string' && (await db.claveLeer(KS(o.id)));
      if (!id) return { estado: 'ignorado', motivo: 'sesión que no es de este sitio' };
      const r = await conciliarPedido(id);
      return { estado: 'procesado', motivo: `${id}: ${r.resultado}` };
    }
    case 'payment_intent.succeeded':
    case 'payment_intent.processing': {
      const id = await pedidoDeIntento(o);
      // Si aún no se sabe el pedido, no pasa nada: checkout_session.succeeded lo concilia.
      if (!id) return { estado: 'ignorado', motivo: 'intento sin pedido conocido (se concilia con la sesión)' };
      const r = await conciliarPedido(id, { paymentIntentId: o.id });
      return { estado: 'procesado', motivo: `${id}: ${r.resultado}` };
    }
    case 'payment_intent.failed':
    case 'payment_intent.canceled': {
      const id = await pedidoDeIntento(o);
      if (!id) return { estado: 'ignorado', motivo: 'intento sin pedido conocido' };
      const nuevo = tipo === 'payment_intent.failed' ? 'fallido' : 'cancelado';
      // Un fallo viejo NUNCA revierte un pedido ya pagado (los eventos pueden llegar desordenados).
      const r = await db.modificar(id, (x) => {
        if (x.estado !== 'pendiente' || x.pago.estado === 'pagado') return null;
        x.pago.estado = nuevo;
        x.pago.ultimoError = o.lastPaymentError ? String(o.lastPaymentError.message || o.lastPaymentError.code || '').slice(0, 200) : null;
        x.pago.actualizadoEn = new Date().toISOString();
        return x;
      });
      return { estado: 'procesado', motivo: r ? `${id}: ${nuevo}` : `${id}: sin cambios (ya no estaba pendiente)` };
    }
    case 'refund.created':
    case 'refund.succeeded':
    case 'refund.failed':
      return guardarObjeto(o, 'reembolsos', tipo, evt);
    case 'dispute.created':
    case 'dispute.updated':
    case 'dispute.closed':
      return guardarObjeto(o, 'disputas', tipo, evt);
    default: {
      // Red de seguridad: si ONVO estrena o renombra un evento de pago o de checkout, no se confía en
      // su nombre, pero sí se le pregunta a ONVO por ese pedido (conciliar valida importe, moneda y estado).
      const id = typeof o.id !== 'string' ? null
        : o.object === 'checkout_session' ? await db.claveLeer(KS(o.id))
        : o.object === 'payment_intent' ? await pedidoDeIntento(o) : null;
      if (!id) return { estado: 'ignorado', motivo: 'tipo de evento no usado' };
      const r = await conciliarPedido(id, o.object === 'payment_intent' ? { paymentIntentId: o.id } : {});
      return { estado: 'procesado', motivo: `${id}: ${r.resultado} (evento no previsto: ${tipo.slice(0, 60)})` };
    }
  }
}

// Pone un reembolso o disputa dentro del pedido (un registro por id: repetirlo no lo suma otra vez).
// Devuelve false si era más viejo que lo guardado. tipo: el evento, o «consulta» si vino de preguntar a ONVO.
function fusionar(x, campo, o, tipo) {
  const datos = {
    id: o.id, paymentIntentId: o.paymentIntentId, amount: o.amount, currency: o.currency, status: o.status, reason: o.reason || null,
    failureReason: o.failureReason || null, responseDueAt: o.responseDueAt || null,
    createdAt: o.createdAt || null, updatedAt: o.updatedAt || null, ultimoEvento: tipo, eventoEn: o.eventoEn || null,
  };
  x[campo] ||= {};
  const previo = x[campo][o.id];
  if (previo && esAnterior(datos, previo)) return false;
  x[campo][o.id] = { ...(previo || {}), ...datos, historial: [...((previo && previo.historial) || []), { tipo, status: o.status, en: new Date().toISOString() }].slice(-20) };
  return true;
}

// Guarda un reembolso o disputa en su pedido. Si llega una versión más vieja (eventos
// desordenados) no pisa la más nueva. No reembolsa ni cobra nada; con estos datos, validez() decide
// si el certificado se puede canjear.
async function guardarObjeto(o, campo, tipo, evt) {
  const piId = o.paymentIntentId;
  let id = piId && (await db.claveLeer(KPI(piId)));
  if (!id && piId) {
    // Llegó antes que el pago: se deja apuntado y se aplica en cuanto se sepa de qué pedido es.
    // Se vuelve a mirar después de apuntarlo, por si el pedido se ligó justo en medio.
    await db.listaAgregar(KESPERA(piId), Date.now(), evt.id);
    id = await db.claveLeer(KPI(piId));
  }
  if (!id) return { estado: 'ignorado', motivo: `${campo}: pago no ligado (todavía) a un pedido` };
  await db.modificar(id, (x) => (fusionar(x, campo, { ...o, eventoEn: evt.createdAt }, tipo) ? x : null));
  log(campo === 'reembolsos' ? 'reembolso' : 'disputa', { pedido: id, tipo, estado: o.status });
  return { estado: 'procesado', motivo: `${id}: ${tipo} (${o.status})` };
}

// ¿El dato que llega es más viejo que el guardado? Manda updatedAt; si empata o falta, la fecha del
// evento; y si tampoco decide, un estado ya resuelto no vuelve a «pendiente» o «abierto».
const RESUELTO = ['succeeded', 'failed', 'won', 'lost'];
function esAnterior(nuevo, previo) {
  for (const campo of ['updatedAt', 'eventoEn']) {
    const a = Date.parse(nuevo[campo]), b = Date.parse(previo[campo]);
    if (a < b) return true;
    if (a > b) return false;
  }
  return RESUELTO.includes(previo.status) && !RESUELTO.includes(nuevo.status);
}

// Aplica los reembolsos y disputas recibidos que aún no están en el pedido: los que llegaron antes de saber
// a qué pedido pertenecía el pago y los que se quedaron a medias por un fallo temporal.
async function aplicarEnEspera(piId) {
  const ids = [...new Set([...(await db.listaLeer(KESPERA(piId))), ...(await db.listaLeer(LISTA_EVENTOS, 100))])];
  for (const guardado of await db.clavesLeer(ids.map(KEVENTO))) {
    const r = guardado && JSON.parse(guardado);
    if (!r || r.estado === 'procesado' || !/^(refund|dispute)/.test(r.tipo)) continue;
    const evt = JSON.parse(r.cuerpo);
    if (evt.data?.object?.paymentIntentId !== piId) continue;
    const hecho = await procesarEvento(evt);
    await marcarEvento(evt.id, hecho.estado, hecho.motivo);
  }
}

// Alertas para el panel.
export function alertas(p) {
  const a = [];
  const v = validez(p);
  if (v.nivel === 'usada' && v.motivo) a.push(`El certificado YA SE USÓ el ${new Date(p.canjeadoEn).toLocaleDateString('es-CR', { timeZone: 'America/Costa_Rica' })} y ${v.motivo}. Requiere atención del spa.`);
  if (v.nivel === 'bloqueada') a.push(`Certificado bloqueado: ${v.motivo}. No se puede canjear.`);
  if (v.nivel === 'suspendida') a.push(`Certificado suspendido: ${v.motivo}.${v.revisable ? ' Revísalo y decide si se puede usar.' : ' Se resolverá solo cuando ONVO avise.'}`);
  for (const i of p.incidencias || []) a.push(i.detalle);
  for (const d of Object.values(p.disputas || {})) {
    if (['needs_response', 'under_review'].includes(d.status)) a.push(`Disputa abierta (${d.status})${d.responseDueAt ? ', responder antes del ' + d.responseDueAt.slice(0, 10) : ''}.`);
    else if (d.status === 'lost') a.push('Disputa perdida.');
  }
  for (const r of Object.values(p.reembolsos || {})) {
    if (r.status === 'failed') a.push(`Reembolso fallido (${r.failureReason || 'sin motivo'}).`);
  }
  if (p.correoTarjeta?.estado === 'fallido') a.push('El correo con la tarjeta no se pudo enviar: usa «Reenviar correo».');
  if (p.correoTarjeta?.estado === 'revisar') a.push('Resultado del correo incierto (puede que sí haya salido): confirma con el cliente antes de usar «Reenviar correo».');
  if (p.pago?.estado === 'revision') a.push('Pago en revisión: no coincide con el pedido. No se emitió la tarjeta.');
  return a;
}
