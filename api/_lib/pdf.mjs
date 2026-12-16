// Genera el PDF de la tarjeta de regalo: el diseño de fondo + los textos encima.
import { readFile } from 'node:fs/promises';
import { PDFDocument, rgb } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { maquetar, FUENTES } from '../../certificados/js/maquetar.mjs';
import { disenoPorId, CONFIG } from './disenos.mjs';

const raiz = new URL('../../', import.meta.url);
const ESCALA = 0.5; // 1672 px → 836 pt de ancho (A4 apaisado ≈ 842 pt)

const cache = {};
const leer = (ruta) => (cache[ruta] ||= readFile(new URL(ruta, raiz)));

const hexRgb = (h) => {
  const n = parseInt(h.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};

export async function generarPdf(cert) {
  const diseno = disenoPorId(cert.diseno);
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle('Tarjeta de regalo ' + cert.codigo + ' · Hands and Paradise Spa');
  doc.setAuthor('Hands and Paradise Spa');

  const fuentes = {};
  for (const [k, f] of Object.entries(FUENTES)) {
    fuentes[k] = await doc.embedFont(await leer('certificados/fuentes/' + f.archivo), { subset: true });
  }
  const img = await doc.embedJpg(await leer(diseno.imagen.replace(/^\//, '')));
  const W = CONFIG.ancho * ESCALA;
  const H = CONFIG.alto * ESCALA;
  const page = doc.addPage([W, H]);
  page.drawImage(img, { x: 0, y: 0, width: W, height: H });

  const medir = (t, tam, f) => fuentes[f].widthOfTextAtSize(t, tam);
  for (const o of maquetar(diseno, cert, medir)) {
    page.drawText(o.texto, {
      x: o.x * ESCALA,
      y: H - o.y * ESCALA,
      size: o.tam * ESCALA,
      font: fuentes[o.fuente],
      color: hexRgb(o.color),
    });
  }
  return Buffer.from(await doc.save());
}

// Mide textos con las mismas fuentes del PDF (para validar que todo cabe).
let medidorListo;
export function medidor() {
  return (medidorListo ||= (async () => {
    const doc = await PDFDocument.create();
    doc.registerFontkit(fontkit);
    const f = {};
    for (const [k, v] of Object.entries(FUENTES)) f[k] = await doc.embedFont(await leer('certificados/fuentes/' + v.archivo));
    return (t, tam, fuente) => f[fuente].widthOfTextAtSize(t, tam);
  })());
}
