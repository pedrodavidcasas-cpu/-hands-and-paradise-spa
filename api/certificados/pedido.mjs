// POST /api/certificados/pedido → crea un pedido pendiente de pago (SINPE).
import { crearPedido, ErrorPedido } from '../_lib/pedidos.mjs';
import { SINPE } from '../_lib/catalogo.mjs';
import { json, leerJson, respuestaAlmacen } from '../_lib/http.mjs';

export async function POST(req) {
  let entrada;
  try { entrada = await leerJson(req); } catch { return json({ error: 'Datos inválidos.' }, 400); }
  try {
    const p = await crearPedido(entrada);
    return json({ id: p.id, total: p.total, sinpe: SINPE, correo: p.comprador.correo });
  } catch (e) {
    if (e instanceof ErrorPedido) return json({ error: e.message }, 400);
    const bloqueada = respuestaAlmacen(e);
    if (bloqueada) return bloqueada;
    console.error(e);
    return json({ error: 'No pudimos registrar el pedido. Inténtalo de nuevo o escríbenos por WhatsApp.' }, 500);
  }
}
