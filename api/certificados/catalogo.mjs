// GET /api/certificados/catalogo → servicios, diseños disponibles y datos de pago.
import { CATALOGO, MAX_SERVICIOS, VIGENCIA_MESES, SINPE } from '../_lib/catalogo.mjs';
import { disenosDisponibles, enTemporadaNavidad } from '../_lib/disenos.mjs';
import { json } from '../_lib/http.mjs';

export function GET() {
  const disenos = disenosDisponibles();
  return json({
    servicios: CATALOGO,
    disenos,
    navidad: enTemporadaNavidad(),
    maxServicios: MAX_SERVICIOS,
    vigenciaMeses: VIGENCIA_MESES,
    sinpe: SINPE,
  });
}
