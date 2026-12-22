// Cómo se muestra un pedido en el panel: estado del PAGO y estado de la TARJETA, por separado.
// Solo presentación: no cambia pedidos ni consulta a nadie. Compatible con pedidos antiguos
// (sin `metodo`, sin `pago`, sin `confirmadoEn`).
//
// Tonos: verde = confirmado · naranja = pendiente/procesando · rojo = fallido/cancelado
//        morado = disputa · azul = reembolso · amarillo = requiere revisión

import { validez } from './validez.mjs';

export function indicadorPago(p, estadoPago, ahora = Date.now()) {
  const tarjeta = (p.metodo || 'sinpe') === 'tarjeta';
  const pago = p.pago || {};
  const emitida = p.estado === 'pagado' || p.estado === 'canjeado';
  // El pago quedó confirmado alguna vez (aunque luego haya reembolso o disputa).
  const confirmado = tarjeta ? pago.estado === 'pagado' || !!pago.paymentIntentId && emitida : emitida;
  const confirmadoEn = confirmado ? pago.confirmadoEn || p.pagadoEn || null : null;
  const ultimaConsulta = tarjeta ? pago.verificadoEn || null : null;
  const disputas = Object.values(p.disputas || {});
  const reembolsos = Object.values(p.reembolsos || {});
  const incidencias = (p.incidencias || []).length > 0;
  const base = tarjeta ? 'Pago confirmado por ONVO' : 'Pago SINPE confirmado';

  let tono, titulo;
  switch (estadoPago) {
    case 'en_disputa': tono = 'morado'; titulo = 'Pago en disputa'; break;
    case 'reembolsado': tono = 'azul'; titulo = 'Pago reembolsado'; break;
    case 'reembolso_parcial': tono = 'azul'; titulo = 'Reembolso parcial'; break;
    case 'revision': tono = 'amarillo'; titulo = 'Requiere revisión'; break;
    case 'fallido': tono = 'rojo'; titulo = 'Pago rechazado'; break;
    case 'cancelado':
      if (incidencias) { tono = 'amarillo'; titulo = 'Pago recibido en un pedido cancelado · requiere revisión'; }
      else { tono = 'rojo'; titulo = 'Pedido cancelado · sin pago'; }
      break;
    case 'procesando': tono = 'naranja'; titulo = 'Pago en proceso'; break;
    case 'pagado':
      // Confirmado, pero con algo que impide mostrarlo "limpio".
      if (disputas.some((d) => d.status === 'lost')) { tono = 'morado'; titulo = 'Disputa perdida'; }
      else if (disputas.length) { tono = 'morado'; titulo = `${base} · hubo disputa`; }
      else if (reembolsos.some((r) => r.status !== 'failed')) { tono = 'azul'; titulo = 'Reembolso en trámite'; }
      else if (incidencias || reembolsos.length) { tono = 'amarillo'; titulo = `${base} · requiere revisión`; }
      else { tono = 'verde'; titulo = base; }
      break;
    default: tono = 'naranja'; titulo = tarjeta ? 'Pendiente de pago' : 'Pendiente de confirmar el SINPE';
  }
  return { tono, titulo, confirmado, confirmadoEn, ultimaConsulta };
}

export function indicadorTarjeta(p, ahora = Date.now()) {
  switch (p.estado) {
    case 'pagado':
      return {
        activa: { tono: 'verde', texto: 'Activa' },
        vencida: { tono: 'rojo', texto: 'Vencida' },
        suspendida: { tono: 'amarillo', texto: 'Suspendida' },
        bloqueada: { tono: 'rojo', texto: 'Bloqueada' },
      }[validez(p, ahora).nivel];
    case 'canjeado': return { tono: 'azul', texto: 'Usada' };
    case 'cancelado': return { tono: 'gris', texto: 'No emitida (pedido cancelado)' };
    default: return { tono: 'gris', texto: 'Sin emitir' };
  }
}
