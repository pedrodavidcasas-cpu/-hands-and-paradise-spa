// Diseños de las tarjetas (posiciones de cada campo medidas sobre la imagen de 1672×941).
import { readFileSync } from 'node:fs';

export const CONFIG = JSON.parse(readFileSync(new URL('./disenos.json', import.meta.url), 'utf8'));
export const DISENOS = CONFIG.disenos;

export const disenoPorId = (id) => DISENOS.find((d) => d.id === id);

// Navidad solo se ofrece en temporada (15 nov – 6 ene, hora de Costa Rica), y va de primera.
export function enTemporadaNavidad(fecha = new Date()) {
  const cr = new Date(fecha.getTime() - 6 * 3600 * 1000); // UTC-6, sin horario de verano
  const m = cr.getUTCMonth() + 1;
  const d = cr.getUTCDate();
  return m === 12 || (m === 11 && d >= 15) || (m === 1 && d <= 6);
}

export function disenosDisponibles(idioma = 'es', fecha = new Date()) {
  const nav = enTemporadaNavidad(fecha);
  return DISENOS.filter((d) => d.idioma === idioma && (d.temporada !== 'navidad' || nav));
}
