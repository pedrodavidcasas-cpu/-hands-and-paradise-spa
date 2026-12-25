/*
 * Sugerencias de la página de tarjetas de regalo: configuración y reglas (sin interfaz).
 * Aquí NO hay precios, nombres ni duraciones: salen siempre del catálogo (/api/certificados/catalogo).
 *
 * CÓMO CAMBIAR LAS SUGERENCIAS
 *  - Añadir o quitar: edita la lista del servicio en COMPLEMENTOS (el orden es la prioridad).
 *  - Dejar un servicio sin sugerencias: ponle una lista vacía [].
 *  - Un servicio sugerido por primera vez necesita además su ficha en FICHAS (imagen de /img y descripción).
 *  - Los identificadores son los del catálogo. Después: node --test pruebas/recomendaciones.test.mjs
 *
 * CON VARIOS SERVICIOS ELEGIDOS solo se sugiere lo que está en la lista de TODOS ellos. Así, un servicio con
 * la lista vacía apaga las sugerencias, y añadir algo nunca lleva a una combinación que no esté prevista.
 */
export const MAX_SUGERENCIAS = 2;

const MASAJE = ['limpieza', 'hilos-seda', 'reflexologia-25'];
export const COMPLEMENTOS = {
  'relajante-50': MASAJE, 'relajante-80': MASAJE,
  'cubano-50': ['limpieza', 'reflexologia-25'],
  'terapeutico-50': ['hilos-seda', 'limpieza', 'reflexologia-25'], 'terapeutico-80': ['hilos-seda', 'limpieza', 'reflexologia-25'],
  'deportivo-50': ['reflexologia-25', 'limpieza'], 'deportivo-80': ['reflexologia-25', 'limpieza'],
  'descontracturante-50': ['limpieza', 'reflexologia-25'], 'descontracturante-80': ['limpieza', 'reflexologia-25'],
  'piedras-50': MASAJE, 'piedras-80': MASAJE,
  'localizado-25': ['reflexologia-25', 'limpieza'],
  'shiatsu-50': ['limpieza', 'hilos-seda'],
  'acupresion-25': ['limpieza', 'hilos-seda'],
  'reflexologia-25': ['relajante-50', 'limpieza', 'hilos-seda'],
  'cuatro-manos-50': ['limpieza', 'hilos-seda'], 'cuatro-manos-80': ['limpieza', 'hilos-seda'],
  limpieza: ['relajante-50', 'reflexologia-25'],
  'hilos-seda': ['relajante-50', 'reflexologia-25'],
  'paquete-1': ['reflexologia-25'],
  'paquete-3': ['limpieza', 'hilos-seda'],
  'paquete-4': ['reflexologia-25'],
  // Sin sugerencias por ahora.
  'ventosas-50': [], 'ventosas-80': [], 'drenaje-50': [], 'drenaje-80': [], 'parejas-50': [], 'parejas-80': [],
  acne: [], bioage: [], despigmentante: [], 'peeling-t35p': [], 'peeling-antioxidante': [], lifting: [], 'paquete-2': [],
};

export const FICHAS = {
  'relajante-50': { imagen: '/img/masaje-relajante-de-50-minutos.webp', es: 'Un descanso para desconectar de la rutina y liberar tensiones.', en: 'A break to step away from routine and release tension.' },
  limpieza: { imagen: '/img/limpieza-facial-profunda.webp', es: 'Limpieza profunda para un rostro más fresco y limpio.', en: 'A deep cleanse for a fresher, cleaner face.' },
  'hilos-seda': { imagen: '/img/facial-de-hidratacion-profunda-hilos-de-seda.webp', es: 'Hidratación intensa y nutrición para la piel del rostro.', en: 'Intense hydration and nourishment for the face.' },
  'reflexologia-25': { imagen: '/img/reflexologia-podal-de-25-minutos.webp', es: 'Masaje en los pies con presión en puntos específicos.', en: 'A foot massage with pressure on specific points.' },
};

// Qué incluye cada paquete, como lista de servicios sueltos EQUIVALENTES del catálogo (misma duración y
// características). Solo con esto confirmado se muestra un ahorro; mientras falte, no se muestra nada.
// Ejemplo de formato: 'paquete-1': ['<id del masaje>', '<id del facial>'],
export const COMPOSICION = {};

const mapa = (catalogo) => new Map(catalogo.map((s) => [s.id, s]));

// Servicios que complementan TODO lo elegido, del más al menos relevante. `cabe(ids)` permite descartar lo
// que no se podría imprimir en la tarjeta.
export function complementos(elegidos, catalogo, { max = MAX_SUGERENCIAS, tope = Infinity, cabe = () => true } = {}) {
  if (!elegidos.length || elegidos.length >= tope) return [];
  const cat = mapa(catalogo);
  const listas = elegidos.map((id) => COMPLEMENTOS[id] || []);
  const lugar = (id) => listas.reduce((t, l) => t + l.indexOf(id), 0);
  return listas[0]
    .filter((id) => cat.has(id) && !elegidos.includes(id) && listas.every((l) => l.includes(id)))
    .sort((a, b) => lugar(a) - lugar(b))
    .filter((id) => cabe([...elegidos, id]))
    .slice(0, max)
    .map((id) => cat.get(id));
}

// El catálogo termina en minutos los servicios que se ofrecen en varias duraciones (relajante-50, relajante-80).
export const minutos = (id) => Number((/-(\d+)$/.exec(/^paquete-/.test(id) ? '' : id) || [])[1]) || null;
const familia = (id) => id.replace(/-\d+$/, '');

// Siguiente duración del mismo servicio: { de, a, minDe, minA, diferencia }, o null si ya es la mayor.
export function masDuracion(id, catalogo) {
  const de = mapa(catalogo).get(id), min = minutos(id);
  if (!de || !min) return null;
  const a = catalogo.filter((s) => minutos(s.id) > min && familia(s.id) === familia(id) && s.precio > de.precio).sort((x, y) => minutos(x.id) - minutos(y.id))[0];
  return a ? { de, a, minDe: min, minA: minutos(a.id), diferencia: a.precio - de.precio } : null;
}

// Ahorro real de un paquete frente a sus servicios sueltos, o null si no es verificable o no existe.
export function ahorro(id, catalogo, composicion = COMPOSICION) {
  const cat = mapa(catalogo), paquete = cat.get(id), partes = (composicion[id] || []).map((x) => cat.get(x));
  if (!paquete || !partes.length || partes.some((s) => !s)) return null;
  const individual = partes.reduce((t, s) => t + s.precio, 0);
  return individual > paquete.precio ? { individual, paquete: paquete.precio, ahorro: individual - paquete.precio } : null;
}
