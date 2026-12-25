// Archivado de pedidos: solo decide si un pedido se ve en la gestión habitual o en la pestaña «Archivados».
// No cambia el estado del pago, no reembolsa, no invalida certificados ni borra nada.
//
// Lo único que se guarda en el pedido:
//   archivado: { en, motivo: 'cancelado' | 'manual' }        → existe solo mientras está archivado
//   historialArchivo: [{ accion, en, motivo }]               → archivado | restaurado | recuperado (máximo 20)
//
// «recuperado»: el pedido volvió SOLO a la lista porque dejó de cumplir las reglas (llegó un pago, un reembolso,
// una disputa, el cliente volvió a intentar el pago…). Lo hace almacen.modificar() en la misma escritura atómica
// del cambio, así que ningún aviso de ONVO puede quedar escondido, llegue en el orden que llegue.
import { movimientos } from './pagos/validez.mjs';

const PAGO_CERRADO = ['fallido', 'cancelado'];
const PAGO_VIVO = { procesando: 'el pago se está procesando', revision: 'el pago está en revisión', pagado: 'ONVO registra un pago' };

// Por qué NO se puede archivar este pedido (null = sí se puede).
export function motivoNoArchivable(p) {
  if (p.estado === 'canjeado') return 'la tarjeta ya se usó';
  if (p.estado === 'pagado' || p.codigo) return 'está pagado y tiene una tarjeta emitida';
  const m = movimientos(p);
  if (m.abierta) return 'tiene una disputa abierta';
  if (m.enTramite) return 'tiene un reembolso en trámite';
  if (Object.keys(p.disputas || {}).length || Object.keys(p.reembolsos || {}).length || m.reembolsado) return 'tiene un reembolso o una disputa registrados';
  if ((p.incidencias || []).length) return 'tiene una incidencia de pago por revisar';
  const pago = p.pago?.estado;
  if (PAGO_VIVO[pago]) return PAGO_VIVO[pago];
  if (p.estado === 'cancelado') return null;
  if (p.estado === 'pendiente' && p.metodo === 'tarjeta' && PAGO_CERRADO.includes(pago)) return null;
  return 'está pendiente de pago: primero hay que cancelarlo';
}

const anotar = (p, accion, motivo) => [...(p.historialArchivo || []), { accion, en: new Date().toISOString(), motivo }].slice(-20);

export const marcarArchivado = (p, motivo) => {
  const historialArchivo = anotar(p, 'archivado', motivo);
  return { ...p, archivado: { en: historialArchivo.at(-1).en, motivo }, historialArchivo };
};
export function quitarArchivado(p, accion = 'restaurado', motivo = null) {
  const { archivado, ...resto } = p;
  return { ...resto, historialArchivo: anotar(p, accion, motivo) };
}

// La aplica almacen.modificar() a todo cambio: un pedido archivado que ya no se podría archivar vuelve a la lista.
export function mantenerArchivo(p) {
  const motivo = p.archivado && motivoNoArchivable(p);
  return motivo ? quitarArchivado(p, 'recuperado', motivo) : p;
}

// Aviso para el panel cuando un pedido volvió solo a la lista.
export function avisoArchivo(p) {
  const u = (p.historialArchivo || []).at(-1);
  if (p.archivado || u?.accion !== 'recuperado') return null;
  if (p.estado === 'pagado') return { alerta: true, texto: 'Este pedido estaba archivado y después se recibió su pago. La tarjeta se emitió con las reglas de siempre: revísalo.' };
  if (motivoNoArchivable(p) === 'está pendiente de pago: primero hay que cancelarlo') return { alerta: false, texto: 'Este pedido estaba archivado y volvió a la lista porque el cliente intentó pagar otra vez.' };
  return { alerta: p.estado !== 'canjeado', texto: `Este pedido estaba archivado y volvió a la lista porque ${u.motivo}.` };
}

// ---------- buscar dentro de los archivados ----------
const llano = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const diaCR = (iso) => new Date(Date.parse(iso) - 6 * 3600e3).toISOString().slice(0, 10);
export function filtroArchivados({ texto, tipo, metodo, desde, hasta } = {}) {
  const q = llano(String(texto || '').trim().slice(0, 80)), junto = q.replace(/[\s-]/g, '');
  return (p) => {
    const campos = [p.id, p.para, p.de, p.comprador?.nombre, p.comprador?.correo, p.comprador?.telefono, p.destinatario?.correo].map(llano);
    return (!q || campos.some((c) => c.includes(q) || (junto.length > 3 && c.replace(/[\s-]/g, '').includes(junto))))
      && (!tipo || (tipo === 'cancelado') === (p.estado === 'cancelado'))
      && (!metodo || (p.metodo || 'sinpe') === metodo)
      && (!desde || diaCR(p.creado) >= desde) && (!hasta || diaCR(p.creado) <= hasta);
  };
}
