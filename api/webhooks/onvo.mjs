// POST /api/webhooks/onvo → eventos de ONVO Pay (formato firmado actual).
// La única "autenticación" es la firma criptográfica (X-Onvo-Signature, HMAC-SHA256, ±300 s).
// 1) verificar firma sobre el cuerpo CRUDO  2) validar modo/cuenta  3) guardar el evento (único por id)
// 4) procesarlo  5) responder 2xx. Si algo temporal falla, responde 5xx para que ONVO lo reintente.
import { configuracion, verificarFirma, nombreEvento } from '../_lib/pagos/onvo.mjs';
import { registrarEvento, marcarEvento, procesarEvento, anotarRechazo } from '../_lib/pagos-tarjetas.mjs';
import { log } from '../_lib/pagos/registro.mjs';
import { json } from '../_lib/http.mjs';

const MAX_BYTES = 1024 * 1024;

export async function POST(req) {
  const cfg = configuracion();
  if (!cfg.secretos.length || !cfg.modo) {
    log('webhook_sin_configurar');
    await anotarRechazo('falta ' + [!cfg.modo && 'ONVO_MODE', !cfg.secretos.length && 'ONVO_WEBHOOK_SECRET'].filter(Boolean).join(' y ') + ' en este despliegue');
    return json({ error: 'webhook no configurado' }, 503, { 'Retry-After': '3600' });
  }
  if (Number(req.headers.get('content-length') || 0) > MAX_BYTES) return json({ error: 'demasiado grande' }, 413);
  const crudo = Buffer.from(await req.arrayBuffer());
  if (crudo.length > MAX_BYTES) return json({ error: 'demasiado grande' }, 413);

  const v = verificarFirma(crudo, req.headers.get('x-onvo-signature'), cfg.secretos);
  if (!v.ok) {
    log('webhook_rechazado', { motivo: v.motivo, entrega: req.headers.get('x-onvo-delivery-id') });
    await anotarRechazo(v.motivo === 'firma_invalida' ? 'la firma no coincide: ONVO_WEBHOOK_SECRET no es el secreto de ese endpoint de ONVO' : `firma no aceptada (${v.motivo})`);
    return json({ error: 'firma no válida' }, 401);
  }
  let evt;
  try { evt = JSON.parse(crudo.toString('utf8')); } catch { return json({ error: 'JSON no válido' }, 400); }
  if (!evt || typeof evt.id !== 'string' || !/^[A-Za-z0-9_-]{4,100}$/.test(evt.id) || typeof evt.type !== 'string') {
    return json({ error: 'evento no válido' }, 400);
  }
  if (evt.mode !== cfg.modo) {
    log('webhook_modo_incorrecto', { idEvento: evt.id, modo: evt.mode, esperado: cfg.modo });
    await anotarRechazo(`el aviso es de modo ${evt.mode === 'live' ? 'live' : 'test'}, pero este despliegue está en modo ${cfg.modo}`);
    return json({ error: 'modo no autorizado en este entorno' }, 400);
  }
  if (cfg.cuenta && evt.accountId !== cfg.cuenta) {
    log('webhook_cuenta_incorrecta', { idEvento: evt.id });
    await anotarRechazo('la cuenta de ONVO no coincide con ONVO_ACCOUNT_ID');
    return json({ error: 'cuenta no autorizada' }, 400);
  }
  if (nombreEvento(evt.type) === 'webhook_endpoint.test') {
    log('webhook_prueba_conexion', { idEvento: evt.id, modo: evt.mode });
    return json({ ok: true, prueba: true });
  }

  let registro;
  try {
    registro = await registrarEvento(evt);
  } catch (e) {
    log('webhook_no_guardado', { idEvento: evt.id, error: e.message });
    return json({ error: 'no se pudo guardar, reintentar' }, 503);
  }
  if (registro.estado === 'procesado' || registro.estado === 'ignorado') {
    return json({ ok: true, duplicado: true });
  }
  try {
    const r = await procesarEvento(evt);
    await marcarEvento(evt.id, r.estado, r.motivo);
    log('webhook_procesado', { idEvento: evt.id, tipo: evt.type, estado: r.estado, motivo: r.motivo });
    return json({ ok: true });
  } catch (e) {
    await marcarEvento(evt.id, 'error', String(e.message).slice(0, 300)).catch(() => {});
    log('webhook_error', { idEvento: evt.id, tipo: evt.type, error: e.message });
    return json({ error: 'error temporal, reintentar' }, 503);
  }
}
