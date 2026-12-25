/*
 * Textos del panel: pasa a español sencillo los valores técnicos que llegan de ONVO y del servidor.
 * Solo presentación. Los valores originales no cambian y se pueden ver en «Ver más detalles».
 */
const EVENTOS = {
  'payment_intent.succeeded': 'Pago recibido', 'payment_intent.failed': 'Pago fallido', 'payment_intent.canceled': 'Pago cancelado',
  'payment_intent.processing': 'Pago en proceso', 'payment_intent.deferred': 'Pago en proceso', 'checkout_session.succeeded': 'Sesión de pago completada',
  'refund.created': 'Reembolso iniciado', 'refund.succeeded': 'Reembolso completado', 'refund.failed': 'Reembolso fallido',
  'dispute.created': 'Disputa abierta', 'dispute.updated': 'Disputa actualizada', 'dispute.closed': 'Disputa cerrada',
};
const RESULTADOS = {
  emitida: 'Tarjeta emitida', ya_pagado: 'Pago ya registrado', sin_pago: 'No se encontró un pago válido', fallido: 'Pago fallido', cancelado: 'Pago cancelado',
};
const ESTADOS_AVISO = { procesado: 'Procesado', ignorado: 'Sin cambios', error: 'Error', recibido: 'Recibido, sin procesar' };
const ENTORNOS = { production: 'Producción', preview: 'Vista previa (pruebas)', development: 'Desarrollo', local: 'Esta computadora' };
const MODOS = { live: 'Modo real', test: 'Modo de prueba' };
const PALABRAS = {
  partially_refunded: 'reembolsado en parte', refunded: 'reembolsado', succeeded: 'completado', failed: 'fallido', canceled: 'cancelado', pending: 'pendiente', processing: 'en proceso',
  requires_action: 'esperando al cliente', requires_capture: 'por completar', requires_payment_method: 'sin medio de pago', needs_response: 'hay que responder en ONVO', under_review: 'en revisión', won: 'ganada', lost: 'perdida',
  sin_firma: 'aviso sin firma de seguridad', firma_mal_formada: 'firma de seguridad incompleta', fuera_de_tiempo: 'aviso fuera de tiempo', firma_invalida: 'firma de seguridad incorrecta', sin_secreto: 'falta la clave de verificación',
};
const buscar = (mapa, k) => (Object.hasOwn(mapa, k) ? mapa[k] : null);

export const tipoNormal = (t) => String(t || '').replace(/-/g, '_');
export const nombreAviso = (t) => buscar(EVENTOS, tipoNormal(t)) || 'Otro aviso de ONVO';
export const nombreEntorno = (e) => buscar(ENTORNOS, e) || e;
export const nombreModo = (m) => buscar(MODOS, m) || 'Sin configurar';
export const nombreEstadoAviso = (e) => buscar(ESTADOS_AVISO, e) || e;
export const palabra = (t) => buscar(PALABRAS, t) || t;

// Frases del servidor que llevan dentro algún valor técnico.
export const claro = (t) => String(t ?? '')
  .replace(/\bmodo «?live»?/g, 'modo real').replace(/\bmodo «?test»?/g, 'modo de prueba').replace(/«live»/g, '«modo real»').replace(/«test»/g, '«modo de prueba»')
  .replace(/\bwebhook\b/gi, 'notificación automática de pago')
  .replace(/\b[a-z]+(?:_[a-z]+)*\b/g, (w) => buscar(PALABRAS, w) || w);

// «P12345: emitida» → { pedido: 'P12345', texto: 'Tarjeta emitida' }
export function resultadoAviso(e) {
  const [, pedido, resto] = String(e.detalle || '').match(/^([PT][A-Z0-9]{5}): (.*)$/) || [null, null, String(e.detalle || '')];
  const clave = resto.split(' ')[0];
  const texto = buscar(RESULTADOS, clave) || (/^(refund|dispute)/.test(resto) ? palabra((resto.match(/\(([a-z_]+)\)/) || [])[1] || '') : claro(resto));
  return { pedido, texto: texto && texto[0].toUpperCase() + texto.slice(1) };
}

// Color según lo que pasó de verdad: solo es verde un pago recibido y registrado en un pedido sin incidencias.
// porRevisar: el pedido tiene alertas (p. ej. el pago entró en un pedido cancelado).
export function tonoAviso(e, porRevisar = false) {
  const t = tipoNormal(e.tipo);
  if (e.estado === 'error') return 'rojo';
  if (e.estado === 'recibido') return 'naranja';
  if (/^payment_intent\.failed|^refund\.failed/.test(t)) return 'rojo';
  if (/^payment_intent\.canceled/.test(t) || e.estado === 'ignorado') return 'gris';
  if (/^refund/.test(t)) return 'azul';
  if (/^dispute/.test(t)) return 'morado';
  if (/^payment_intent\.(processing|deferred)/.test(t)) return 'naranja';
  return /: (emitida|ya_pagado)/.test(e.detalle || '') && !porRevisar ? 'verde' : 'amarillo';
}
// Último aviso que afectó a un pedido (los que no son de este sitio no cuentan).
export const ultimaOperacion = (eventos) => eventos.find((e) => e.estado === 'error' || (e.estado === 'procesado' && resultadoAviso(e).pedido)) || null;
