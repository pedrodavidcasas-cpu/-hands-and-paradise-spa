// POST /api/pagos/tarjeta-regalo → crea (o reutiliza) el pedido y el enlace de pago de ONVO.
// Cuerpo: los mismos datos del pedido SINPE + claveIdempotencia. Los precios se calculan en el servidor.
import { iniciarPagoTarjeta } from '../_lib/pagos-tarjetas.mjs';
import { ErrorPedido } from '../_lib/pedidos.mjs';
import { json, leerJson, limitar, respuestaAlmacen } from '../_lib/http.mjs';
import { log } from '../_lib/pagos/registro.mjs';

export async function POST(req) {
  const tope = await limitar(req, 'pago-tarjeta', 12, 600);
  if (tope) return tope;
  let entrada;
  try { entrada = await leerJson(req); } catch { return json({ error: 'Datos inválidos.' }, 400); }
  try {
    return json(await iniciarPagoTarjeta(entrada, req));
  } catch (e) {
    if (e instanceof ErrorPedido) return json({ error: e.message }, 400);
    const bloqueada = respuestaAlmacen(e);
    if (bloqueada) return bloqueada;
    log('pago_tarjeta_error', { error: e.message });
    return json({ error: entrada.idioma === 'en' ? 'We couldn’t start the card payment. Please try again or message us on WhatsApp.' : 'No pudimos iniciar el pago con tarjeta. Inténtalo de nuevo o escríbenos por WhatsApp.' }, 500);
  }
}
