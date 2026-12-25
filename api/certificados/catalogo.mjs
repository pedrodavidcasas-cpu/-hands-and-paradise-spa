// GET /api/certificados/catalogo?idioma=es|en → servicios, diseños disponibles y datos de pago.
import { CATALOGO, MAX_SERVICIOS, CONDICIONES, SINPE, enIdioma } from '../_lib/catalogo.mjs';
import { disenosDisponibles, enTemporadaNavidad } from '../_lib/disenos.mjs';
import { json } from '../_lib/http.mjs';
import { configuracion } from '../_lib/pagos-tarjetas.mjs';

export function GET(req) {
  const idioma = new URL(req.url).searchParams.get('idioma') === 'en' ? 'en' : 'es';
  return json({
    servicios: CATALOGO.map((s) => enIdioma(s, idioma)),
    disenos: disenosDisponibles(idioma),
    navidad: enTemporadaNavidad(),
    maxServicios: MAX_SERVICIOS,
    vigenciaMeses: CONDICIONES.vigenciaMeses,
    unaVisita: CONDICIONES.unaVisita,
    sinpe: SINPE,
    // Pago con tarjeta (ONVO): solo se ofrece si está bien configurado en este entorno.
    tarjeta: (() => { const c = configuracion(); return { disponible: c.habilitado, prueba: c.habilitado && c.modo === 'test' }; })(),
  });
}
