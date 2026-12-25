// Panel del spa (requiere la cabecera x-clave = CERT_CLAVE_ADMIN).
// GET  /api/certificados/admin              → lista de pedidos
// GET  /api/certificados/admin?pdf=<id>     → PDF de un pedido pagado (para ver o reimprimir)
// POST /api/certificados/admin {accion, id|codigo}
//      accion: confirmar | cancelar | reenviar | reenviar_aviso | archivar | restaurar | archivados | canjear | consultar | conciliar | autorizar_canje | reprocesar_evento
import { listarActivos, listarArchivados, modificar, obtener, claveCrear, claveBorrar } from '../_lib/almacen.mjs';
import { confirmarPago, cancelar, archivar, restaurar, reenviarAviso, autorizarCanje, enviarTarjeta, datosTarjeta, ErrorPedido, ErrorVerificacion } from '../_lib/pedidos.mjs';
import { generarPdf } from '../_lib/pdf.mjs';
import { json, leerJson, verificarClave, respuestaAlmacen } from '../_lib/http.mjs';
import { MODO_ALMACEN, NOMBRE_ALMACEN, ALMACEN_PREVIEW } from '../_lib/almacen.mjs';
import { MODO_CORREO } from '../_lib/correo.mjs';
import { ErrorOnvo } from '../_lib/pagos/onvo.mjs';
import { indicadorPago, indicadorTarjeta } from '../_lib/pagos/indicador.mjs';
import { validez, movimientos } from '../_lib/pagos/validez.mjs';
import { situacionAviso } from '../_lib/aviso-sinpe.mjs';
import { motivoNoArchivable, avisoArchivo, filtroArchivados } from '../_lib/archivo.mjs';
import { conciliarPedido, canjearVerificado, consultarCodigo, certificadoRetenido, estadoVisible, motivoSinConsulta, ultimoRechazo, alertas, listarEventos, reprocesarEvento, configuracion } from '../_lib/pagos-tarjetas.mjs';

// Pedido tal como lo muestra el panel (con el estado del pago y las alertas ya calculados).
const vista = (p) => {
  if (!p) return p;
  const q = { ...p, metodo: p.metodo || 'sinpe' };
  const estadoPago = estadoVisible(q);
  const { reembolsado, monto } = movimientos(q);
  const aviso = avisoArchivo(q);
  return { ...q, sinConsulta: motivoSinConsulta(q), reembolso: reembolsado ? { reembolsado, monto } : null, estadoPago, alertas: [...(aviso?.alerta ? [aviso.texto] : []), ...alertas(q)], notaArchivo: aviso && !aviso.alerta ? aviso.texto : null, noArchivable: motivoNoArchivable(q), aviso: situacionAviso(q), indicadorPago: indicadorPago(q, estadoPago), indicadorTarjeta: indicadorTarjeta(q), validez: validez(q) };
};

// Archivados: consulta aparte, solo cuando alguien abre la pestaña. Cada petición revisa como mucho MAX_REVISAR
// pedidos; si la búsqueda no encontró suficientes, `siguiente` dice desde dónde continuar («Cargar más»).
const PAGINA = 20, LOTE = 100, MAX_REVISAR = 400;
async function buscarArchivados(b) {
  const filtro = b.filtro && typeof b.filtro === 'object' ? b.filtro : {};
  const coincide = filtroArchivados(filtro), hayFiltro = Object.values(filtro).some(Boolean);
  let desde = Math.max(0, parseInt(b.desde, 10) || 0), revisados = 0, fin = false;
  const pedidos = [];
  while (!fin && pedidos.length < PAGINA && revisados < MAX_REVISAR) {
    const r = await listarArchivados(desde, hayFiltro ? LOTE : PAGINA + 1);
    let leidos = 0;
    for (const p of r.pedidos) {
      if (pedidos.length === PAGINA) break;
      leidos++; revisados++;
      // Un cambio hecho por una versión anterior del sitio no revisaba la marca: aquí se corrige y vuelve a la lista.
      if (motivoNoArchivable(p)) { await modificar(p.id, (x) => x); continue; }
      desde++;
      if (coincide(p)) pedidos.push(vista(p));
    }
    fin = r.siguiente === null && leidos === r.pedidos.length;
  }
  return { pedidos, siguiente: fin ? null : desde };
}

// Para que las estadísticas sigan contando los cancelados y fallidos archivados: solo los campos que se suman,
// nunca datos del cliente. Se pide al abrir «Ventas». desde: fecha del pedido activo más antiguo que ve el panel.
const MAX_CIFRAS = 1000;
async function cifrasArchivados(desde) {
  const filas = [];
  let sig = 0, vistos = 0;
  while (sig !== null && vistos < MAX_CIFRAS) {
    const r = await listarArchivados(sig, 200);
    vistos += r.pedidos.length; sig = r.siguiente;
    for (const p of r.pedidos) if (!desde || p.creado >= desde) filas.push({ id: p.id, creado: p.creado, estado: p.estado, metodo: p.metodo || 'sinpe', modo: p.modo, total: p.total, servicios: [], estadoPago: estadoVisible({ ...p, metodo: p.metodo || 'sinpe' }) });
    // Se archivan después de crearse: a partir de aquí todos son anteriores al periodo que ve el panel.
    if (desde && r.pedidos.length && r.pedidos.at(-1).archivado.en < desde) sig = null;
  }
  return { filas, parcial: sig !== null };
}

// Una sola acción a la vez por pedido (doble clic, dos pestañas o dos personas en el panel).
// Las operaciones ya son seguras ante concurrencia (código y emisión atómicos); esto además evita
// correos reenviados dos veces y consultas repetidas a ONVO.
class Ocupado extends Error {}
async function conBloqueo(id, fn) {
  const clave = 'cert:panel:bloqueo:' + String(id || '');
  if (!(await claveCrear(clave, '1', 60))) throw new Ocupado('Ya hay otra acción en curso para este pedido. Espera unos segundos y vuelve a intentarlo.');
  try { return await fn(); } finally { await claveBorrar(clave).catch(() => {}); }
}

export async function GET(req) {
  try { return await ver(req); } catch (e) {
    const bloqueada = respuestaAlmacen(e);
    if (bloqueada) return bloqueada;
    throw e;
  }
}

async function ver(req) {
  const rechazo = await verificarClave(req);
  if (rechazo) return rechazo;
  const url = new URL(req.url);
  const id = url.searchParams.get('pdf');
  if (id) {
    const p = await obtener(id);
    if (!p || !p.codigo) return json({ error: 'Ese pedido no tiene tarjeta todavía.' }, 404);
    return new Response(await generarPdf(datosTarjeta(p)), {
      headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="Tarjeta-${p.codigo}.pdf"`, 'Cache-Control': 'no-store' },
    });
  }
  const cfg = configuracion();
  const pedidos = (await listarActivos()).map(vista);
  const [eventos, rechazado] = await Promise.all([listarEventos(40).catch(() => []), ultimoRechazo().catch(() => null)]);
  return json({
    pedidos,
    eventos,
    modo: { almacen: MODO_ALMACEN, correo: MODO_CORREO, base: NOMBRE_ALMACEN, basePruebas: ALMACEN_PREVIEW },
    onvo: { habilitado: cfg.habilitado, modo: cfg.modo, webhook: cfg.secretos.length > 0, problemas: cfg.problemas.filter((x) => !/ENABLED/.test(x)),
      llave: !!cfg.llave, ultimoRechazo: rechazado },
    version: { commit: (process.env.VERCEL_GIT_COMMIT_SHA || '').slice(0, 7) || 'local', entorno: process.env.VERCEL_ENV || 'local' },
  });
}

export async function POST(req) {
  const rechazo = await verificarClave(req);
  if (rechazo) return rechazo;
  let b;
  try { b = await leerJson(req); } catch { return json({ error: 'Datos inválidos.' }, 400); }
  try {
    switch (b.accion) {
      case 'confirmar': {
        await conBloqueo(b.id, () => confirmarPago(b.id));
        return json({ pedido: vista(await obtener(b.id)) }); // releído: incluye el resultado del correo
      }
      case 'cancelar': return json({ pedido: vista(await conBloqueo(b.id, () => cancelar(b.id))) });
      case 'reenviar_aviso': return json({ pedido: vista(await conBloqueo(b.id, () => reenviarAviso(b.id))) });
      case 'archivar': return json({ pedido: vista(await conBloqueo(b.id, () => archivar(b.id))) });
      case 'restaurar': return json({ pedido: vista(await conBloqueo(b.id, () => restaurar(b.id))) });
      case 'archivados': return json(await buscarArchivados(b));
      case 'archivados_cifras': return json(await cifrasArchivados(typeof b.desde === 'string' ? b.desde : ''));
      case 'canjear': return json({ pedido: vista(await canjearVerificado(b.codigo)) });
      case 'autorizar_canje': return json({ pedido: vista(await conBloqueo(b.id, () => autorizarCanje(b.id, b.huella))) });
      case 'reenviar': return await conBloqueo(b.id, async () => {
        const p = await obtener(b.id);
        if (!p || p.estado !== 'pagado') throw new ErrorPedido('Solo se reenvían tarjetas pagadas y sin usar.');
        if (certificadoRetenido(p)) throw new ErrorPedido(`No se reenvía: el certificado está ${validez(p).nivel} (${validez(p).motivo}).`);
        let error = null;
        try { await enviarTarjeta(p, { nuevoEnvio: true }); } // mismo código; solo se reenvía el correo
        catch (e) { error = e.message; }
        return json({ pedido: vista(await obtener(b.id)), error });
      });
      case 'conciliar': return await conBloqueo(b.id, async () => {
        // Pregunta a ONVO por el pago de este pedido; si está pagado y verificado, emite la tarjeta (una sola vez).
        // Si ya estaba pagado, pone al día reembolsos y disputas: no crea cobros, códigos ni envía correos.
        if (!(await obtener(b.id))) throw new ErrorPedido('Ese pedido no existe.');
        const r = await conciliarPedido(b.id, { sinCorreo: true });
        return json({ pedido: vista(r.pedido), resultado: r.resultado });
      });
      case 'reprocesar_evento':
        return json({ resultado: await reprocesarEvento(String(b.evento || '')) });
      case 'consultar': {
        const r = await consultarCodigo(b.codigo);
        return json({ pedido: vista(r.pedido), verificado: r.verificado });
      }
      default: return json({ error: 'Acción desconocida.' }, 400);
    }
  } catch (e) {
    if (e instanceof ErrorVerificacion) return json({ error: e.message, reintentar: true }, 503);
    if (e instanceof ErrorPedido) return json({ error: e.message }, 400);
    const bloqueada = respuestaAlmacen(e);
    if (bloqueada) return bloqueada;
    if (e instanceof Ocupado) return json({ error: e.message, ocupado: true }, 409);
    if (e instanceof ErrorOnvo) { console.error('panel_onvo_error', b.accion, e.message); return json({ error: 'No se pudo consultar a ONVO en este momento (' + e.message + '). No se hizo ningún cambio; inténtalo de nuevo en un minuto.' }, 502); }
    console.error(e);
    return json({ error: e.message || 'Error inesperado.' }, 500);
  }
}
