// GET /api/pagos/estado?ref=<referencia> → estado del pago para la página de regreso.
// La referencia es aleatoria (no adivinable) y solo devuelve datos mínimos.
import { estadoPublico } from '../_lib/pagos-tarjetas.mjs';
import { json, limitar, respuestaAlmacen } from '../_lib/http.mjs';
import { log } from '../_lib/pagos/registro.mjs';

export async function GET(req) {
  const tope = await limitar(req, 'estado-pago', 90, 600);
  if (tope) return tope;
  try {
    const e = await estadoPublico(new URL(req.url).searchParams.get('ref'));
    return e ? json(e) : json({ error: 'No encontramos ese pago.' }, 404);
  } catch (e) {
    const bloqueada = respuestaAlmacen(e);
    if (bloqueada) return bloqueada;
    log('estado_pago_error', { error: e.message });
    return json({ error: 'No pudimos consultar el pago.' }, 500);
  }
}
