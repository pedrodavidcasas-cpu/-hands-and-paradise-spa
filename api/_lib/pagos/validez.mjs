// ¿Se puede canjear este certificado? Única fuente de verdad (la usan el canje, los reenvíos y el panel).
// Se CALCULA cada vez a partir de lo guardado (reembolsos, disputas, incidencias): así da igual en qué
// orden lleguen los avisos de ONVO, y un cambio de resolución se refleja solo, sin tocar el historial.
//
//   Reembolso total confirmado, o disputa perdida ......... bloqueada
//   Disputa abierta, reembolso en trámite, o ONVO ya no
//   muestra el pago como confirmado ....................... suspendida (se resuelve sola)
//   Reembolso parcial ..................................... suspendida hasta la revisión del spa
//   Disputa ganada y el pedido tiene otras incidencias .... suspendida hasta la revisión del spa
//   Disputa ganada sin nada más ........................... activa otra vez
//   Ya usada .............................................. se conserva; el panel muestra una alerta
import { aMenores } from './dinero.mjs';

const hoyCR = (ahora) => new Date(ahora - 6 * 3600e3).toISOString().slice(0, 10);

// Solo cuentan los movimientos del pago que generó el certificado: devolver un cobro DUPLICADO
// no invalida la tarjeta. (Los registros sin paymentIntentId, anteriores a este cambio, sí cuentan.)
const delPago = (p, objetos) => Object.values(objetos || {})
  .filter((o) => !o.paymentIntentId || !p.pago?.paymentIntentId || o.paymentIntentId === p.pago.paymentIntentId);

export function movimientos(p) {
  const reembolsos = delPago(p, p.reembolsos);
  const disputas = delPago(p, p.disputas);
  // Dos fuentes del MISMO dinero: la suma de los avisos y lo que dijo ONVO al consultarle. Se toma la
  // mayor, nunca se suman: así no se cuenta dos veces y tampoco se pierde un aviso que no llegó.
  const avisado = reembolsos.filter((r) => r.status === 'succeeded').reduce((t, r) => t + (Number(r.amount) || 0), 0);
  const reembolsado = Math.max(avisado, Number(p.pago?.reembolsadoOnvo) || 0);
  const monto = p.pago?.monto || (p.total ? aMenores(p.total) : 0);
  const total = (reembolsado > 0 && reembolsado >= monto) || p.pago?.estadoOnvo === 'refunded';
  return {
    reembolsado,
    monto,
    total,
    // Estado inesperado de un pago que ya estaba confirmado (p. ej. uno nuevo de ONVO): no se da por bueno.
    dudoso: !!p.pago?.estadoOnvo && !['succeeded', 'refunded', 'partially_refunded'].includes(p.pago.estadoOnvo),
    parcial: !total && (reembolsado > 0 || p.pago?.estadoOnvo === 'partially_refunded'),
    enTramite: reembolsos.some((r) => !['succeeded', 'failed'].includes(r.status)),
    abierta: disputas.some((d) => !['won', 'lost'].includes(d.status)), // un estado desconocido cuenta como abierta
    perdida: disputas.some((d) => d.status === 'lost'),
    ganada: disputas.some((d) => d.status === 'won'),
    disputas,
  };
}

// Devuelve { nivel, canjeable, motivo, revisable, huella }.
// huella: resume lo que se revisó. La autorización del spa vale SOLO para esa huella: si después
// entra otro reembolso o disputa, el certificado se vuelve a suspender.
export function validez(p, ahora = Date.now()) {
  const m = movimientos(p);
  const huella = JSON.stringify([m.reembolsado, m.parcial, m.disputas.map((d) => `${d.id}:${d.status}`).sort(), (p.incidencias || []).map((i) => i.clave).sort()]);
  const r = (nivel, motivo = null, revisable = false) => ({ nivel, canjeable: nivel === 'activa', motivo, revisable, huella });
  const problema = m.total ? 'el pago fue reembolsado por completo'
    : m.perdida ? 'se perdió una disputa de este pago'
    : m.abierta ? 'hay una disputa abierta de este pago'
    : m.enTramite ? 'hay un reembolso en trámite'
    : m.dudoso ? `ONVO ya no muestra el pago como confirmado (${p.pago.estadoOnvo})`
    : m.parcial ? 'hubo un reembolso parcial'
    : m.ganada && (p.incidencias || []).length ? 'la disputa se ganó, pero el pedido tiene otras incidencias'
    : null;

  if (p.estado === 'canjeado') return r('usada', problema);
  if (p.estado !== 'pagado') return r('no_emitida');
  if (m.total || m.perdida) return r('bloqueada', problema);
  if (m.abierta || m.enTramite || m.dudoso) return r('suspendida', problema);
  if (problema && p.revisionCanje?.huella !== huella) return r('suspendida', problema, true);
  if (p.vence && p.vence < hoyCR(ahora)) return r('vencida');
  return r('activa');
}
