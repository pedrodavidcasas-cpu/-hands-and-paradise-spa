// Panel del spa (requiere la cabecera x-clave = CERT_CLAVE_ADMIN).
// GET  /api/certificados/admin              → lista de pedidos
// GET  /api/certificados/admin?pdf=<id>     → PDF de un pedido pagado (para ver o reimprimir)
// POST /api/certificados/admin {accion, id|codigo}
//      accion: confirmar | cancelar | reenviar | canjear | consultar | conciliar | autorizar_canje | reprocesar_evento
import { listar, obtener, claveCrear, claveBorrar } from '../_lib/almacen.mjs';
import { confirmarPago, cancelar, autorizarCanje, enviarTarjeta, datosTarjeta, ErrorPedido, ErrorVerificacion } from '../_lib/pedidos.mjs';
import { generarPdf } from '../_lib/pdf.mjs';
import { json, leerJson, verificarClave, respuestaAlmacen } from '../_lib/http.mjs';
import { MODO_ALMACEN, NOMBRE_ALMACEN, ALMACEN_PREVIEW } from '../_lib/almacen.mjs';
import { MODO_CORREO } from '../_lib/correo.mjs';
import { ErrorOnvo } from '../_lib/pagos/onvo.mjs';
import { indicadorPago, indicadorTarjeta } from '../_lib/pagos/indicador.mjs';
import { validez, movimientos } from '../_lib/pagos/validez.mjs';
import { conciliarPedido, canjearVerificado, consultarCodigo, certificadoRetenido, estadoVisible, motivoSinConsulta, ultimoRechazo, alertas, listarEventos, reprocesarEvento, configuracion } from '../_lib/pagos-tarjetas.mjs';

// Pedido tal como lo muestra el panel (con el estado del pago y las alertas ya calculados).
const vista = (p) => {
  if (!p) return p;
  const q = { ...p, metodo: p.metodo || 'sinpe' };
  const estadoPago = estadoVisible(q);
  const { reembolsado, monto } = movimientos(q);
  return { ...q, sinConsulta: motivoSinConsulta(q), reembolso: reembolsado ? { reembolsado, monto } : null, estadoPago, alertas: alertas(q), indicadorPago: indicadorPago(q, estadoPago), indicadorTarjeta: indicadorTarjeta(q), validez: validez(q) };
};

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
  const pedidos = (await listar()).map(vista);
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
