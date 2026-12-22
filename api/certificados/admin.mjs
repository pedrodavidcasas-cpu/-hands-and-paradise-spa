// Panel del spa (requiere la cabecera x-clave = CERT_CLAVE_ADMIN).
// GET  /api/certificados/admin              → lista de pedidos
// GET  /api/certificados/admin?pdf=<id>     → PDF de un pedido pagado (para ver o reimprimir)
// POST /api/certificados/admin {accion, id|codigo}
//      accion: confirmar | cancelar | reenviar | canjear | consultar | conciliar | reprocesar_evento
import { listar, obtener, idPorCodigo } from '../_lib/almacen.mjs';
import { confirmarPago, cancelar, canjear, enviarTarjeta, datosTarjeta, ErrorPedido } from '../_lib/pedidos.mjs';
import { generarPdf } from '../_lib/pdf.mjs';
import { json, leerJson, verificarClave } from '../_lib/http.mjs';
import { MODO_ALMACEN, NOMBRE_ALMACEN, ALMACEN_PREVIEW } from '../_lib/almacen.mjs';
import { MODO_CORREO } from '../_lib/correo.mjs';
import { conciliarPedido, estadoVisible, alertas, listarEventos, reprocesarEvento, configuracion } from '../_lib/pagos-tarjetas.mjs';

export async function GET(req) {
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
  const pedidos = (await listar()).map((p) => ({ ...p, metodo: p.metodo || 'sinpe', estadoPago: estadoVisible(p), alertas: alertas(p) }));
  const eventos = cfg.modo ? await listarEventos(40).catch(() => []) : [];
  return json({
    pedidos,
    eventos,
    modo: { almacen: MODO_ALMACEN, correo: MODO_CORREO, base: NOMBRE_ALMACEN, basePruebas: ALMACEN_PREVIEW },
    onvo: { habilitado: cfg.habilitado, modo: cfg.modo, webhook: cfg.secretos.length > 0, problemas: cfg.problemas.filter((x) => !/ENABLED/.test(x)) },
  });
}

export async function POST(req) {
  const rechazo = await verificarClave(req);
  if (rechazo) return rechazo;
  let b;
  try { b = await leerJson(req); } catch { return json({ error: 'Datos inválidos.' }, 400); }
  try {
    switch (b.accion) {
      case 'confirmar': return json({ pedido: await confirmarPago(b.id) });
      case 'cancelar': return json({ pedido: await cancelar(b.id) });
      case 'canjear': return json({ pedido: await canjear(b.codigo) });
      case 'reenviar': {
        const p = await obtener(b.id);
        if (!p || p.estado !== 'pagado') throw new ErrorPedido('Solo se reenvían tarjetas pagadas y sin usar.');
        await enviarTarjeta(p, { nuevoEnvio: true }); // mismo código; solo se reenvía el correo
        return json({ pedido: await obtener(b.id) });
      }
      case 'conciliar': {
        // Pregunta a ONVO por el pago de este pedido; si está pagado y verificado, emite la tarjeta (una sola vez).
        const r = await conciliarPedido(b.id);
        return json({ pedido: r.pedido, resultado: r.resultado });
      }
      case 'reprocesar_evento':
        return json({ resultado: await reprocesarEvento(String(b.evento || '')) });
      case 'consultar': {
        const id = await idPorCodigo(String(b.codigo || '').trim().toUpperCase());
        const p = id && (await obtener(id));
        if (!p) throw new ErrorPedido('Ese código no existe.');
        return json({ pedido: p });
      }
      default: return json({ error: 'Acción desconocida.' }, 400);
    }
  } catch (e) {
    if (e instanceof ErrorPedido) return json({ error: e.message }, 400);
    console.error(e);
    return json({ error: e.message || 'Error inesperado.' }, 500);
  }
}
