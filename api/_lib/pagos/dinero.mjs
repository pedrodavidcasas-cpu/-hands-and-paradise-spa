// Conversión de montos: ÚNICO lugar donde se pasa de colones a "unidades menores" de ONVO.
// ONVO cobra en la unidad más pequeña de la moneda (céntimos para CRC):
//   ₡25.000 → 2500000   ·   ₡39.500 → 3950000
// Los precios del spa son colones enteros, así que todo se maneja con enteros (sin decimales).
export const MONEDA = 'CRC';
const FACTOR = 100;
const MAXIMO_COLONES = 10_000_000; // tope de seguridad por pedido (₡10 millones)

export function aMenores(colones) {
  if (!Number.isSafeInteger(colones) || colones <= 0 || colones > MAXIMO_COLONES) {
    throw new RangeError('Monto inválido: ' + colones);
  }
  return colones * FACTOR;
}

export function deMenores(menores) {
  if (!Number.isSafeInteger(menores) || menores < 0 || menores % FACTOR !== 0) {
    throw new RangeError('Monto en unidades menores inválido: ' + menores);
  }
  return menores / FACTOR;
}
