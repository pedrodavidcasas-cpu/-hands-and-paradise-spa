// Condición de reserva previa en el certificado (vista previa y PDF comparten la misma maquetación).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DISENOS, CONFIG } from '../api/_lib/disenos.mjs';
import { maquetar } from '../certificados/js/maquetar.mjs';
import { RESERVA, WHATSAPP } from '../certificados/js/reserva.mjs';
import { generarPdf, medidor } from '../api/_lib/pdf.mjs';
import { fechaCorta } from '../api/_lib/pedidos.mjs';
import { SPA } from '../api/_lib/catalogo.mjs';

const DATOS = { para: 'María Fernanda', de: 'Carlos y Lucía', servicios: 'Masaje Relajante 50 min + Limpieza Profunda', mensaje: 'Con todo nuestro cariño, para que disfrutes de un momento de descanso y bienestar.', codigo: 'HP-7K2MX', vence: ['24/06/2027', '24/06/27'] };

test('la condición sale una vez en los 16 diseños, en su idioma, dentro de la imagen y sin mover los demás textos', async () => {
  const medir = await medidor();
  assert.equal(DISENOS.length, 16);
  assert.equal(RESERVA.es.condicion, 'Reserva previa obligatoria. Sujeto a disponibilidad.');
  for (const d of DISENOS) {
    const ops = maquetar(d, DATOS, medir);
    const cond = ops.filter((o) => o.texto === RESERVA[d.idioma].condicion);
    assert.equal(cond.length, 1, d.id);
    const [o] = cond;
    assert.ok(o.tam >= 22, 'legible: 11 pt o más en el PDF');
    assert.ok(o.x + medir(o.texto, o.tam, o.fuente) < CONFIG.ancho - 40 && o.y < CONFIG.alto - 20, d.id);
    assert.ok(o.y - o.tam > d.campos.codigo.y + 30, 'debajo de la barra del código');
    const { condicion, ...campos } = d.campos;
    assert.deepEqual(ops.filter((x) => x !== o), maquetar({ ...d, campos }, DATOS, medir), 'el resto no cambia');
  }
});

test('el PDF se genera en todos los diseños y sigue siendo idéntico byte por byte al repetirlo', async () => {
  for (const d of DISENOS) {
    const cert = { ...DATOS, diseno: d.id, pagadoEn: '2026-12-24T12:00:00.000Z' };
    const [a, b] = await Promise.all([generarPdf(cert), generarPdf(cert)]);
    assert.ok(a.equals(b), d.id);
    if (process.env.CAPTURAS) writeFileSync(join(process.env.CAPTURAS, d.id + '.pdf'), a);
  }
});

test('el número de WhatsApp es el del spa', () => {
  assert.equal(WHATSAPP, '50660051314');
  assert.equal(SPA.whatsapp, WHATSAPP);
});

test('fecha y código nunca salen cortados ni fuera de su espacio: todas las fechas del año y los códigos más anchos', async () => {
  const medir = await medidor();
  for (const d of DISENOS) {
    const { codigo, vence } = d.campos;
    assert.ok(codigo.x + codigo.ancho < vence.x, d.id);
    const casos = [];
    for (let t = Date.UTC(2027, 0, 1); t < Date.UTC(2029, 0, 1); t += 864e5) casos.push(['HP-7K2MX', fechaCorta(new Date(t).toISOString().slice(0, 10), d.idioma)]);
    for (const l of 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789') for (const pre of ['HP-', 'PRUEBA-']) casos.push([pre + l.repeat(5), ['28/08/2028', '28/08/28']]);
    for (const [cod, fechas] of casos) {
      const [c, v] = maquetar(d, { codigo: cod, vence: fechas }, medir).filter((o) => o.fuente === 'codigo');
      assert.equal(c.texto, cod, d.id);
      assert.ok(fechas.includes(v.texto), `${d.id}: ${v.texto}`);
      assert.ok(v.tam >= 20, `${d.id}: fecha legible (${v.tam})`);
      assert.ok(medir(c.texto, c.tam, 'codigo') <= codigo.ancho && medir(v.texto, v.tam, 'codigo') <= vence.ancho, d.id);
    }
  }
});
