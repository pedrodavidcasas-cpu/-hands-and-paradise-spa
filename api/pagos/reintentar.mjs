// POST /api/pagos/reintentar {ref} → vuelve a abrir el pago de un pedido que no se pagó.
// Reutiliza el enlace si sigue abierto y NUNCA crea uno nuevo si ONVO ya registró el pago.
import { reintentarPago } from '../_lib/pagos-tarjetas.mjs';
import { ErrorPedido } from '../_lib/pedidos.mjs';
import { json, leerJson, limitar, respuestaAlmacen } from '../_lib/http.mjs';
import { log } from '../_lib/pagos/registro.mjs';

export async function POST(req) {
  const tope = await limitar(req, 'reintentar-pago', 12, 600);
  if (tope) return tope;
  let b;
  try { b = await leerJson(req, 2000); } catch { return json({ error: 'Datos inválidos.' }, 400); }
  try {
    const r = await reintentarPago(b.ref, req);
    return r ? json(r) : json({ error: 'No encontramos ese pago.' }, 404);
  } catch (e) {
    if (e instanceof ErrorPedido) return json({ error: e.message }, 400);
    const bloqueada = respuestaAlmacen(e);
    if (bloqueada) return bloqueada;
    log('reintentar_pago_error', { error: e.message });
    return json({ error: 'No pudimos reabrir el pago.' }, 500);
  }
}
