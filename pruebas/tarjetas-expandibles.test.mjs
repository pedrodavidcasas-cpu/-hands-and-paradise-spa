// Tarjetas expandibles: el contenido vive en el HTML (indexable) y ambos idiomas tienen la misma estructura.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const leer = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const seccion = (h, a, b) => h.slice(h.indexOf(a), h.indexOf(b, h.indexOf(a)));
const cuenta = (h, r) => (h.match(r) || []).length;

test('tarjetas expandibles: insignia, paquetes y galería completos en ES y EN', () => {
  const estilos = [];
  for (const f of ['index.html', 'en/index.html']) {
    const h = leer(f);
    assert.match(h, /href="\/css\/tarjetas-expandibles\.css"/, f);
    assert.match(h, /src="\/js\/tarjetas-expandibles\.js" defer/, f);
    const insignia = seccion(h, '<article id="insignia"', '</article>');
    assert.equal(cuenta(insignia, /class="tx-item/g), 2, f);
    assert.equal(cuenta(insignia, /<p /g), 5, f + ': los cinco textos del ritual');
    const paquetes = seccion(h, '<section id="paquetes"', '</section>');
    assert.equal(cuenta(paquetes, /<article class="tx-item package-frame/g), 4, f);
    assert.equal(cuenta(paquetes, /class="tx-cartel/g), 4, f + ': cada paquete enlaza a su cartel completo');
    assert.equal(cuenta(paquetes, /data-track="whatsapp"/g), 4, f);
    const galeria = seccion(h, 'id="panel-fotos"', 'id="videos"');
    assert.equal(cuenta(galeria, /<img loading="lazy"|<img [^>]*loading="lazy"/g), 7, f + ': siete fotos con carga diferida');
    estilos.push([...(paquetes + galeria).matchAll(/style="(--[^"]+)"/g)].map((m) => m[1]));
  }
  assert.deepEqual(estilos[0], estilos[1]);
});

test('tarjetas expandibles: respetan movimiento reducido y no ocultan nada si falta JavaScript', () => {
  const css = leer('css/tarjetas-expandibles.css');
  assert.match(css, /prefers-reduced-motion: reduce/);
  for (const m of css.matchAll(/([^{}]+)\{[^{}]*(?:visibility: hidden|0fr)[^{}]*\}/g)) assert.match(m[1], /\.tx-listo/);
});
