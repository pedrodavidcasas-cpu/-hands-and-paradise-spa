// npm run check → revisa la sintaxis de todo el JavaScript del sitio (funciones /api, scripts y pruebas).
// El proyecto no tiene compilación ni TypeScript; esta es la comprobación estática disponible.
import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const carpetas = ['api', 'certificados/js', 'js', 'dev', 'pruebas'];
const archivos = [];
const recorrer = (d) => {
  for (const n of readdirSync(d)) {
    const f = join(d, n);
    if (statSync(f).isDirectory()) recorrer(f);
    else if (/\.(m?js)$/.test(n)) archivos.push(f);
  }
};
for (const c of carpetas) recorrer(join(raiz, c));
let malos = 0;
for (const f of archivos) {
  try { execFileSync(process.execPath, ['--check', f], { stdio: 'pipe' }); }
  catch (e) { malos++; console.error('✖', f, '\n', e.stderr.toString()); }
}
console.log(`${archivos.length - malos}/${archivos.length} archivos sin errores de sintaxis`);
process.exit(malos ? 1 : 0);
