// Servidor local para probar el sitio con las funciones de /api (como en Vercel).
// Uso: npm run dev  →  http://localhost:3000
// Lee variables de .env.local. Sin claves de Upstash/Resend todo queda en .datos/.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { existsSync, readFileSync } from 'node:fs';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const RAIZ = fileURLToPath(new URL('..', import.meta.url));
const PUERTO = +process.env.PORT || 3000;

const env = join(RAIZ, '.env.local');
if (existsSync(env)) {
  for (const l of readFileSync(env, 'utf8').split(/\r?\n/)) {
    const m = l.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.xml': 'application/xml', '.txt': 'text/plain', '.pdf': 'application/pdf',
};

async function api(req, res, ruta) {
  const archivo = join(RAIZ, normalize(ruta).replace(/^[\\/]+/, '') + '.mjs');
  if (!archivo.startsWith(join(RAIZ, 'api')) || /[\\/]_/.test(archivo.slice(join(RAIZ, 'api').length)) || !existsSync(archivo)) {
    res.writeHead(404).end('No existe'); return;
  }
  const mod = await import(pathToFileURL(archivo).href);
  const fn = mod[req.method];
  if (!fn) { res.writeHead(405).end('Método no permitido'); return; }
  const cuerpo = ['GET', 'HEAD'].includes(req.method) ? undefined : await new Promise((ok) => { const p = []; req.on('data', (c) => p.push(c)); req.on('end', () => ok(Buffer.concat(p))); });
  const r = await fn(new Request('http://localhost:' + PUERTO + req.url, { method: req.method, headers: req.headers, body: cuerpo }));
  res.writeHead(r.status, Object.fromEntries(r.headers));
  res.end(Buffer.from(await r.arrayBuffer()));
}

export const servidor = createServer(async (req, res) => {
  try {
    const ruta = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (ruta.startsWith('/api/')) return await api(req, res, ruta);
    if (/(^|\/)(\.|node_modules|dev\/|api\/)/.test(ruta.slice(1))) { res.writeHead(404).end(); return; }
    let f = join(RAIZ, normalize(ruta));
    if (!f.startsWith(RAIZ)) { res.writeHead(403).end(); return; }
    try { if ((await stat(f)).isDirectory()) f = join(f, 'index.html'); } catch {}
    const datos = await readFile(f).catch(() => null);
    if (!datos) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('No existe: ' + ruta); return; }
    res.writeHead(200, { 'Content-Type': TIPOS[extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(datos);
  } catch (e) {
    console.error(e);
    res.writeHead(500).end('Error: ' + e.message);
  }
}).listen(PUERTO, () => console.log(`Sitio local en http://localhost:${PUERTO}  ·  Panel: http://localhost:${PUERTO}/tarjetas-de-regalo/panel/`));
