// Entorno de pruebas = cualquier despliegue de Vercel que no sea producción (Preview o Development).
// Ahí ninguna compra es real, tampoco las de SINPE: el pedido se marca como prueba (T…), su código es
// PRUEBA-…, el PDF lleva marca de agua y los correos solo salen hacia los buzones de pruebas.
// En producción esta función siempre es false y nada cambia. En la computadora (sin Vercel) los datos van a
// un archivo local y los correos no se envían.
export const enPruebas = (env = process.env) => !!(env.VERCEL || env.VERCEL_ENV) && env.VERCEL_ENV !== 'production';

// Dirección de este mismo despliegue, para los enlaces de los correos al spa: en producción, el dominio real; en
// Preview, la URL de la rama; en la computadora, localhost.
export function urlSitio(env = process.env) {
  if (env.VERCEL_ENV === 'production') return 'https://handsandparadisespa.com';
  const h = env.VERCEL_BRANCH_URL || env.VERCEL_URL;
  return /^[a-z0-9.-]+\.vercel\.app$/i.test(h || '') ? 'https://' + h.toLowerCase() : `http://localhost:${env.PORT || 3000}`;
}

// Direcciones que pueden recibir correos fuera de producción (última barrera, en correo.mjs).
export const buzonesDePrueba = (env = process.env) =>
  new Set(`${env.ONVO_CORREO_PRUEBAS || ''},${env.ONVO_CORREOS_PRUEBAS_PERMITIDOS || ''}`.split(/[\s,;]+/).map((c) => c.trim().toLowerCase()).filter(Boolean));
