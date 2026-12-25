// Resultado del correo que avisa al spa de un pedido SINPE nuevo. Se guarda en el pedido, en `avisoSpa`:
//   { estado, intentos, ultimoIntento, idResend, error, inciertoDesde }
//
//   pendiente ........ se está enviando (se escribe al crear el pedido, por si el proceso se corta a medias)
//   aceptado ......... Resend respondió que lo aceptó. NO demuestra que llegara a la bandeja de entrada.
//   fallido .......... Resend lo rechazó de forma clara: ese correo no salió
//   incierto ......... no hubo respuesta clara (corte, error del servidor de Resend): pudo salir o no
//   omitido_prueba ... entorno de pruebas sin buzón, o computadora sin Resend: no se intentó
//
// Los pedidos anteriores a este cambio no tienen `avisoSpa`: ni muestran alerta ni se pueden reenviar.
const MINUTO = 60_000;
// Resend recuerda la clave de idempotencia 24 horas. Pasado ese plazo, repetir un envío incierto podría duplicarlo.
export const VENTANA_INCIERTO_MS = 23 * 60 * MINUTO;

// ¿Este error deja la duda de si el correo salió? Solo un rechazo claro (4xx) o un bloqueo propio la despejan.
export const esIncierto = (e) => !(e?.bloqueado || (e?.estado >= 400 && e.estado < 500 && e.estado !== 409));
// Motivo corto para el panel, sin el texto de Resend (podría llevar direcciones de correo).
export const motivoError = (e) => (e?.bloqueado ? 'bloqueado en el entorno de pruebas' : e?.estado ? `Resend respondió ${e.estado}` : 'Resend no respondió');

// Cómo se ve el aviso ahora: null si no hay nada que decir. reenviable: el servidor aceptaría reenviarlo.
export function situacionAviso(p, ahora = Date.now()) {
  const a = p.avisoSpa;
  if (!a) return null;
  // Un «pendiente» de hace más de 2 minutos es un envío que se cortó sin dejar resultado.
  const cortado = a.estado === 'pendiente' && ahora - Date.parse(a.ultimoIntento) > 2 * MINUTO;
  const estado = cortado ? 'incierto' : a.estado;
  const desde = Date.parse(a.inciertoDesde || a.ultimoIntento);
  const vencido = estado === 'incierto' && ahora - desde > VENTANA_INCIERTO_MS;
  const vigente = p.estado === 'pendiente' && p.metodo === 'sinpe';
  return { estado, en: a.ultimoIntento, error: a.error || null, vencido, alerta: vigente && ['fallido', 'incierto'].includes(estado), reenviable: vigente && (estado === 'fallido' || (estado === 'incierto' && !vencido)) };
}
export function motivoNoReenviable(p) {
  const s = situacionAviso(p);
  if (!s) return 'este pedido es anterior al registro de avisos';
  if (s.reenviable) return null;
  if (p.estado !== 'pendiente') return `el pedido ya está ${p.estado}`;
  if (s.estado === 'aceptado') return 'Resend ya aceptó este aviso';
  if (s.estado === 'pendiente') return 'el aviso se está enviando ahora mismo';
  if (s.vencido) return 'pasó más de un día sin saber si salió y podría llegar repetido. El pedido ya está en esta lista';
  return 'en este entorno no se envían avisos';
}
