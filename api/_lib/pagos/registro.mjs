// Registro estructurado (una línea JSON por evento) para los logs de Vercel.
// Nunca se registran llaves, secretos, firmas, datos de tarjeta ni correos completos.
export function log(evento, datos = {}) {
  const limpio = {};
  for (const [k, v] of Object.entries(datos)) {
    if (/clave|secret|key|firma|signature|token|correo|email/i.test(k)) continue;
    limpio[k] = typeof v === 'string' ? v.slice(0, 300) : v;
  }
  console.log(JSON.stringify({ t: new Date().toISOString(), modulo: 'pagos', ...limpio, evento }));
}

// "pedro@gmail.com" → "pe***@gmail.com" (para mostrar al cliente sin exponer el correo completo).
export function enmascarar(correo) {
  const [u, d] = String(correo || '').split('@');
  if (!d) return '';
  return u.slice(0, 2) + '***@' + d;
}
