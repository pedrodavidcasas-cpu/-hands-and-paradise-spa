/*
 * Maquetación de la tarjeta de regalo (compartida entre la vista previa del
 * navegador y el PDF del servidor, para que se vean idénticos).
 *
 * maquetar(diseno, datos, medir) → lista de textos a dibujar:
 *   { texto, x, y, tam, fuente, color }
 * - y es la línea base medida desde ARRIBA de la imagen (px de la imagen original).
 * - fuente: 'campo' (Jost 500), 'codigo' (Jost 600) o 'mensaje' (Playfair Display itálica).
 * - medir(texto, tam, fuente) → ancho en px.
 */

import { RESERVA } from './reserva.mjs';

export const FUENTES = {
  campo: { familia: 'HP Jost', peso: 500, estilo: 'normal', archivo: 'jost-latin-500-normal.woff' },
  codigo: { familia: 'HP Jost', peso: 600, estilo: 'normal', archivo: 'jost-latin-600-normal.woff' },
  mensaje: { familia: 'HP Playfair', peso: 500, estilo: 'italic', archivo: 'playfair-display-latin-500-italic.woff' },
};

const TAM_CAMPO = 34;
const TAM_MIN = 20;
const TAM_MENSAJE = 31;
const TAM_MENSAJE_MIN = 22;
const TAM_CODIGO = 36;
const TAM_CODIGO_MIN = 13; // el código y la fecha se reducen lo necesario: nunca se cortan
const TAM_CONDICION = 22; // 11 pt en el PDF
const TAM_CONDICION_VARIOS = 18; // 9 pt

// Línea base para centrar el texto verticalmente en la caja.
const base = (yc, tam) => Math.round(yc + tam * 0.36);

function ajustar(texto, ancho, tam, min, fuente, medir) {
  let t = tam;
  while (t > min && medir(texto, t, fuente) > ancho) t -= 1;
  if (medir(texto, t, fuente) <= ancho) return { texto, tam: t };
  let s = texto;
  while (s.length > 1 && medir(s + '…', t, fuente) > ancho) s = s.slice(0, -1);
  return { texto: s.trimEnd() + '…', tam: t, cortado: true };
}

// Reparte las palabras en líneas: la 1.ª va al lado de "Mensaje:", las demás debajo.
function partir(texto, anchos, tam, medir) {
  const palabras = texto.split(/\s+/).filter(Boolean);
  const lineas = [''];
  for (const p of palabras) {
    const i = lineas.length - 1;
    const prueba = lineas[i] ? lineas[i] + ' ' + p : p;
    const ancho = anchos[Math.min(i, anchos.length - 1)];
    if (medir(prueba, tam, 'mensaje') <= ancho || !lineas[i]) lineas[i] = prueba;
    else lineas.push(p);
  }
  return lineas;
}

export function maquetarMensaje(m, texto, medir) {
  texto = (texto || '').trim();
  if (!texto) return { lineas: [], tam: TAM_MENSAJE, cabe: true };
  const anchos = [m.derecha - m.x1].concat(Array(m.lineas).fill(m.derecha - m.x));
  for (let tam = TAM_MENSAJE; tam >= TAM_MENSAJE_MIN; tam -= 1) {
    const lineas = partir(texto, anchos, tam, medir);
    const caben = lineas.length <= m.lineas && lineas.every((l, i) => medir(l, tam, 'mensaje') <= anchos[i]);
    if (caben) return { lineas, tam, cabe: true };
  }
  const tam = TAM_MENSAJE_MIN;
  const lineas = partir(texto, anchos, tam, medir).slice(0, m.lineas);
  const ult = lineas.length - 1;
  lineas[ult] = ajustar(lineas[ult] + ' …', anchos[ult], tam, tam, 'mensaje', medir).texto;
  return { lineas, tam, cabe: false };
}

export function maquetar(diseno, datos, medir) {
  const c = diseno.campos;
  const col = diseno.color;
  const out = [];
  const campo = (k, texto) => {
    if (!texto) return;
    const f = c[k];
    const a = ajustar(texto, f.ancho, TAM_CAMPO, TAM_MIN, 'campo', medir);
    out.push({ texto: a.texto, x: f.x, y: base(f.y, a.tam), tam: a.tam, fuente: 'campo', color: col });
  };
  campo('para', datos.para);
  campo('de', datos.de);
  campo('servicios', datos.servicios);

  const m = c.mensaje;
  const msj = maquetarMensaje(m, datos.mensaje, medir);
  const paso = Math.round(m.paso * msj.tam / TAM_MENSAJE);
  const baja = Math.max(0, 38 - paso); // con letra pequeña, la 2.ª línea no debe tocar la etiqueta «Mensaje:»
  msj.lineas.forEach((l, i) => {
    out.push({ texto: l, x: i === 0 ? m.x1 : m.x, y: base(m.y + (i ? baja + i * paso : 0), msj.tam), tam: msj.tam, fuente: 'mensaje', color: col });
  });

  for (const k of ['codigo', 'vence']) {
    // vence puede traer alternativas: ['11/06/2027', '11/06/27']; se usa la primera que quepa bien.
    const opciones = [].concat(datos[k] || []);
    if (!opciones.length) continue;
    const f = c[k];
    let a;
    for (const texto of opciones) {
      a = ajustar(texto, f.ancho, TAM_CODIGO, 26, 'codigo', medir);
      if (!a.cortado) break;
    }
    if (a.cortado) a = ajustar(opciones[opciones.length - 1], f.ancho, TAM_CODIGO, TAM_CODIGO_MIN, 'codigo', medir);
    if (f.debajo) {
      // Diseños sin espacio dentro de la barra: la fecha va centrada debajo de su etiqueta.
      const tam = Math.min(a.tam, 30);
      const x = Math.round(f.centro - medir(a.texto, tam, 'codigo') / 2);
      out.push({ texto: a.texto, x, y: base(f.y, tam), tam, fuente: 'codigo', color: col });
      continue;
    }
    out.push({ texto: a.texto, x: f.x, y: base(f.y, a.tam), tam: a.tam, fuente: 'codigo', color: '#ffffff' });
  }
  // Condición fija (reserva previa) en el espacio libre bajo la barra; y es la línea base.
  const cond = c.condicion;
  if (cond) {
    // Varios servicios en una sola visita: la condición es más larga y va un poco más pequeña.
    const R = RESERVA[diseno.idioma];
    const [texto, tam] = datos.unaVisita ? [R.condicionVarios, TAM_CONDICION_VARIOS] : [R.condicion, TAM_CONDICION];
    out.push({ texto, x: cond.x, y: cond.y, tam, fuente: 'campo', color: cond.color || col });
  }
  return out;
}

// Texto de servicios para la tarjeta: "Masaje Relajante 50 min + Limpieza Profunda".
export function textoServicios(items) {
  return items.map((s) => (s.cantidad > 1 ? s.cantidad + '× ' : '') + s.corto).join(' + ');
}

// Igual, pero si con todas las duraciones no cabe en el diseño, usa el texto «breve» de los servicios que lo
// tienen. Así, indicar la duración nunca impide una combinación que sin ella sí se podía imprimir.
export function textoQueCabe(diseno, items, medir) {
  const completo = textoServicios(items);
  const cabe = (t) => !ajustar(t, diseno.campos.servicios.ancho, TAM_CAMPO, TAM_MIN, 'campo', medir).cortado;
  if (cabe(completo)) return completo;
  const breve = textoServicios(items.map((s) => ({ ...s, corto: s.breve || s.corto })));
  return cabe(breve) ? breve : completo;
}
