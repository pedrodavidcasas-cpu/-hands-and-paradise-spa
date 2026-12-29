// Identidad visual: las páginas públicas solo pueden usar los colores y tipografías de la web original
// (versión publicada b3fc937). Añadir un color aquí requiere autorización del propietario.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ORIGINALES = new Set([
  '0,0,0', '11,11,10', '13,11,8', '16,14,11', '20,19,18', '23,20,15', '26,18,8', '28,8,11',
  '28,24,18', '29,27,25', '34,34,34', '34,197,94', '37,211,102', '59,47,18', '59,130,246', '63,43,15',
  '74,15,25', '74,222,128', '125,85,28', '156,109,34', '156,163,175', '185,173,151', '207,160,63', '217,178,95',
  '220,184,95', '229,231,235', '233,210,144', '239,230,210', '244,233,201', '244,236,216', '250,204,21', '255,138,122',
  '255,255,255',
]);
const ARCHIVOS = ['index.html', 'en/index.html', 'tarjetas-de-regalo/index.html', 'en/gift-cards/index.html', 'certificados/js/experiencia.mjs', 'certificados/js/sugerencias.mjs', 'certificados/js/recomendaciones.mjs', 'css/styles.css', 'css/tarjetas-expandibles.css'];
const leer = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8').replace(/(href|id)="#?[^"]*"|&#\w+;/g, '');
function rgb(c) {
  if (c[0] !== '#') return c.match(/\d+/g).slice(0, 3).join(',');
  let h = c.slice(1);
  if (h.length < 5) h = [...h].map((x) => x + x).join('');
  return h.length === 6 || h.length === 8 ? [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(',') : null;
}

test('paleta: ninguna página pública introduce colores ajenos a la web original', () => {
  for (const f of ARCHIVOS) {
    const nuevos = [...new Set(leer(f).match(/#[0-9a-f]{3,8}\b|rgba?\(\s*\d+[ ,]+\d+[ ,]+\d+/gi) || [])].filter((c) => rgb(c) && !ORIGINALES.has(rgb(c)));
    assert.deepEqual(nuevos, [], f);
  }
});

test('tema: las cuatro páginas declaran su propio tema oscuro al navegador', () => {
  for (const f of ARCHIVOS.slice(0, 4)) assert.match(readFileSync(new URL('../' + f, import.meta.url), 'utf8'), /<meta name="color-scheme" content="dark">/, f);
});
