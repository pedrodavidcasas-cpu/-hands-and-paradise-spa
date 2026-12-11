// Panel del spa (requiere la cabecera x-clave = CERT_CLAVE_ADMIN).
// GET  /api/certificados/admin              → lista de pedidos
// GET  /api/certificados/admin?pdf=<id>     → PDF de un pedido pagado (para ver o reimprimir)
// POST /api/certificados/admin {accion, id|codigo}
//      accion: confirmar | cancelar | reenviar | canjear | consultar
import { listar, obtener, idPorCodigo } from '../_lib/almacen.mjs';
import { confirmarPago, cancelar, canjear, enviarTarjeta, datosTarjeta, ErrorPedido } from '../_lib/pedidos.mjs';
import { generarPdf } from '../_lib/pdf.mjs';
import { json, leerJson, verificarClave } from '../_lib/http.mjs';
import { MODO_ALMACEN } from '../_lib/almacen.mjs';
import { MODO_CORREO } from '../_lib/correo.mjs';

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
  return json({ pedidos: await listar(), modo: { almacen: MODO_ALMACEN, correo: MODO_CORREO } });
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
        await enviarTarjeta(p);
        return json({ pedido: p });
      }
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
