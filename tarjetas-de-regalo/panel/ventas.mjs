/*
 * Cifras de ventas del panel. Solo lectura: se calculan en el navegador con los pedidos que el panel ya cargó
 * (hasta LIMITE), sin consultas nuevas a la base de datos ni a ONVO.
 *
 * Qué cuenta como venta: un pedido real con el pago confirmado (tiene fecha de confirmación y tarjeta emitida).
 * Nunca cuentan los pendientes, los fallidos, los cancelados ni las compras de prueba.
 * La fecha de una venta es la de confirmación del pago; un reembolso se resta a la venta a la que pertenece.
 */
export const LIMITE = 200; // los que devuelve listarActivos() en el servidor (los archivados van aparte)
// Fecha desde la que las cifras están completas. No cuentan los que volvieron de «Archivados»: pueden ser más viejos.
export const masAntiguo = (pedidos) => pedidos.filter((p) => !(p.historialArchivo || []).length).reduce((m, p) => (!m || p.creado < m ? p.creado : m), '');

export const diaCR = (t) => new Date((typeof t === 'number' ? t : Date.parse(t)) - 6 * 3600e3).toISOString().slice(0, 10);
export function rango(periodo, ahora = Date.now()) {
  const hoy = diaCR(ahora);
  return { hoy: [hoy, hoy], semana: [diaCR(ahora - 6 * 864e5), hoy], mes: [hoy.slice(0, 8) + '01', hoy], todo: ['', ''] }[periodo];
}

const importe = (p) => (Number.isFinite(p.total) && p.total > 0 ? p.total : 0);
export const esPrueba = (p) => p.modo === 'test';
export const esVenta = (p) => !esPrueba(p) && !!p.pagadoEn && ['pagado', 'canjeado'].includes(p.estado) && importe(p) > 0;
const suma = (l, f) => l.reduce((t, x) => t + f(x), 0);
// reembolso viene en céntimos (como lo informa ONVO) y nunca puede superar lo cobrado.
const devuelto = (p) => (p.reembolso ? Math.min(p.reembolso.reembolsado / 100, importe(p)) : 0);

export function cifras(pedidos, { desde = '', hasta = '', metodo = '' } = {}) {
  const dentro = (iso) => (!desde || diaCR(iso) >= desde) && (!hasta || diaCR(iso) <= hasta);
  const reales = pedidos.filter((p) => !esPrueba(p) && (!metodo || p.metodo === metodo));
  const ventas = reales.filter((p) => esVenta(p) && dentro(p.pagadoEn));
  const otros = reales.filter((p) => !p.pagadoEn && dentro(p.creado));
  const grupo = (l) => ({ n: l.length, total: suma(l, importe) });
  const nivel = (...n) => ventas.filter((p) => n.includes((p.validez || {}).nivel)).length;
  const bruto = suma(ventas, importe), reembolsado = suma(ventas, devuelto);
  const pendientes = otros.filter((p) => p.estado === 'pendiente' && ['pendiente_pago', 'procesando'].includes(p.estadoPago));
  const servicios = new Map();
  for (const p of ventas) for (const s of p.servicios) {
    // Por identificador: así un cambio de nombre no divide las ventas. Se muestra el nombre del pedido más reciente.
    const k = s.id || s.nombreEs || s.nombre, x = servicios.get(k) || { nombre: s.nombreEs || s.nombre, creado: '', n: 0 };
    if (p.creado > x.creado) Object.assign(x, { nombre: s.nombreEs || s.nombre, creado: p.creado });
    x.n += s.cantidad || 1;
    servicios.set(k, x);
  }
  return {
    ventas: ventas.length, bruto, reembolsado, despues: bruto - reembolsado, promedio: ventas.length ? Math.round(bruto / ventas.length) : null,
    conReembolso: ventas.filter((p) => devuelto(p) > 0).length,
    // ONVO dice que hubo reembolso, pero no llegó el importe: las cifras de reembolsos no serían definitivas.
    reembolsoSinImporte: ventas.filter((p) => ['reembolsado', 'reembolso_parcial'].includes(p.estadoPago) && !devuelto(p)).length,
    disputas: grupo(ventas.filter((p) => p.estadoPago === 'en_disputa')),
    disputasPerdidas: grupo(ventas.filter((p) => Object.values(p.disputas || {}).some((d) => d.status === 'lost'))),
    metodos: Object.fromEntries(['sinpe', 'tarjeta'].map((m) => [m, grupo(ventas.filter((p) => p.metodo === m))])),
    tarjetas: { usadas: nivel('usada'), porUsar: nivel('activa'), vencidas: nivel('vencida'), retenidas: nivel('suspendida', 'bloqueada') },
    sinpePendiente: grupo(pendientes.filter((p) => p.metodo !== 'tarjeta')), enLineaPendiente: grupo(pendientes.filter((p) => p.metodo === 'tarjeta')),
    fallidos: grupo(otros.filter((p) => p.estadoPago === 'fallido')), cancelados: grupo(otros.filter((p) => p.estado === 'cancelado')),
    revision: grupo(otros.filter((p) => p.estadoPago === 'revision')),
    servicios: [...servicios.values()].map((x) => [x.nombre, x.n]).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'es')).slice(0, 8),
    pruebas: pedidos.filter(esPrueba).length,
  };
}

// ---------- pintar ----------
const $ = (id) => document.getElementById(id);
const colones = (n) => '₡' + String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const grupo = (g) => `${g.n} · ${colones(g.total)}`;
let ultimos = [], pruebasBase = false, archivados = null, periodo = 'mes';

// arch: { filas, parcial } con los importes de los archivados; nunca son ventas, pero sí cancelados o fallidos.
export function pintarVentas(activos = ultimos, basePruebas = pruebasBase, arch = archivados) {
  ultimos = activos; pruebasBase = basePruebas; archivados = arch;
  const aparte = new Set(activos.map((p) => p.id));
  const pedidos = arch ? [...activos, ...arch.filas.filter((p) => !aparte.has(p.id))] : activos;
  const metodo = $('v-metodo').value;
  const fechas = periodo === 'fechas' ? [$('v-desde').value, $('v-hasta').value] : rango(periodo);
  const c = cifras(pedidos, { desde: fechas[0], hasta: fechas[1], metodo });
  const rapido = (p) => { const [desde, hasta] = rango(p); return cifras(pedidos, { desde, hasta }); };
  const mes = rapido('mes');
  $('v-titulo').textContent = `${basePruebas ? 'PRUEBAS · ' : ''}este mes: ${colones(mes.bruto)} (${mes.ventas})`;
  document.querySelectorAll('[data-v]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === periodo));
  $('v-fechas').hidden = periodo !== 'fechas';
  const dato = (t, v, nota = '') => `<div class="dato"><span>${t}</span><b>${v}</b>${nota ? `<small>${nota}</small>` : ''}</div>`;
  const lista = (l) => `<dl class="cuentas">${l.map(([t, v]) => `<dt>${esc(t)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
  const avisos = [];
  if (basePruebas) avisos.push('Esta es la base de datos de PRUEBAS: no son ventas reales del spa.');
  if (activos.length >= LIMITE) avisos.push(`Resultados PARCIALES: el panel carga solo los ${LIMITE} pedidos más recientes (desde el ${diaCR(masAntiguo(activos) || Date.now()).split('-').reverse().join('/')}). Las cifras no incluyen los anteriores.`);
  if (arch?.parcial) avisos.push('Hay muchos pedidos archivados: los cancelados y fallidos más antiguos no están sumados. Las ventas no cambian.');
  if (c.reembolsoSinImporte) avisos.push(`${c.reembolsoSinImporte} venta(s) con reembolso cuyo importe aún no informó ONVO: los reembolsos pueden ser mayores.`);
  if (c.disputasPerdidas.n) avisos.push(`Disputas perdidas: ${grupo(c.disputasPerdidas)}. No están descontadas arriba.`);
  $('v-cifras').innerHTML = avisos.map((a) => `<div class="aviso">${esc(a)}</div>`).join('')
    + `<div class="datos">${dato('Ventas confirmadas (bruto)', colones(c.bruto), `${c.ventas} ${c.ventas === 1 ? 'tarjeta vendida' : 'tarjetas vendidas'}`)}
      ${dato('Reembolsos', c.reembolsado ? '−' + colones(c.reembolsado) : colones(0), `${c.conReembolso} ${c.conReembolso === 1 ? 'venta' : 'ventas'} (solo los que informa ONVO)`)}
      ${dato('Después de reembolsos', colones(c.despues), 'No es la ganancia: faltan comisiones, impuestos y gastos')}
      ${dato('Valor medio por pedido', c.promedio === null ? '—' : colones(c.promedio), 'Sobre el importe bruto')}</div>
    <div class="columnas">
      <div><h3>Forma de pago</h3>${lista([['SINPE Móvil', grupo(c.metodos.sinpe)], ['Tarjeta (ONVO)', grupo(c.metodos.tarjeta)]])}
        <h3>Tarjetas vendidas</h3>${lista([['Usadas', c.tarjetas.usadas], ['Por usar', c.tarjetas.porUsar], ['Vencidas sin usar', c.tarjetas.vencidas], ['Suspendidas o bloqueadas', c.tarjetas.retenidas]])}</div>
      <div><h3>No son ventas confirmadas</h3>${lista([['SINPE por confirmar', grupo(c.sinpePendiente)], ['En línea sin terminar', grupo(c.enLineaPendiente)], ['En revisión', grupo(c.revision)], ['Fallidos', grupo(c.fallidos)], ['Cancelados', grupo(c.cancelados)]])}
        <h3>Atención</h3>${lista([['Ventas con disputa abierta', grupo(c.disputas)]])}</div>
      <div><h3>Servicios más vendidos</h3>${c.servicios.length ? lista(c.servicios) : '<p class="det">Sin ventas en este periodo.</p>'}</div>
    </div>
    <p class="det">Ventas por fecha de confirmación del pago; el resto, por fecha del pedido (hora de Costa Rica). Los reembolsos se restan a la venta original, aunque se hicieran después.${c.pruebas ? ` Compras de prueba, no incluidas: ${c.pruebas}.` : ''}</p>`;
}

if (typeof document !== 'undefined') {
  document.querySelectorAll('[data-v]').forEach((b) => b.addEventListener('click', () => { periodo = b.dataset.v; pintarVentas(); }));
  ['v-metodo', 'v-desde', 'v-hasta'].forEach((id) => $(id).addEventListener('change', () => pintarVentas()));
}
