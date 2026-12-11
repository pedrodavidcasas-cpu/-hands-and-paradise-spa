// Envío de correos.
// - En local (sin RESEND_API_KEY): no se envía nada; cada correo se guarda en
//   .datos/correos/ como .html (y sus adjuntos) para revisarlo.
// - En producción: Resend (https://resend.com), con RESEND_API_KEY y CORREO_REMITENTE.
import { writeFile, mkdir } from 'node:fs/promises';

export const MODO_CORREO = process.env.RESEND_API_KEY ? 'resend' : 'local';
const REMITENTE = process.env.CORREO_REMITENTE || 'Hands and Paradise Spa <regalos@handsandparadisespa.com>';

const carpeta = new URL('../../.datos/correos/', import.meta.url);

export async function enviarCorreo({ para, asunto, html, adjuntos = [], responderA }) {
  if (MODO_CORREO === 'resend') {
    const r = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + process.env.RESEND_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: REMITENTE,
        to: [para],
        subject: asunto,
        html,
        reply_to: responderA,
        attachments: adjuntos.map((a) => ({ filename: a.nombre, content: a.contenido.toString('base64') })),
      }),
    });
    if (!r.ok) throw new Error('Resend ' + r.status + ': ' + (await r.text()).slice(0, 200));
    return;
  }
  await mkdir(carpeta, { recursive: true });
  const sello = new Date().toISOString().replace(/[:.]/g, '-');
  const base = sello + '_' + para.replace(/[^a-z0-9@.]/gi, '_');
  const cabecera =
    `<div style="font:13px/1.5 monospace;background:#fffbe6;border:1px dashed #b8862b;padding:10px;margin-bottom:16px">` +
    `<b>CORREO DE PRUEBA (no se envió)</b><br>Para: ${esc(para)}<br>Asunto: ${esc(asunto)}<br>` +
    `Adjuntos: ${adjuntos.map((a) => `<a href="${base}_${esc(a.nombre)}">${esc(a.nombre)}</a>`).join(', ') || 'ninguno'}</div>`;
  await writeFile(new URL(base + '.html', carpeta), cabecera + html);
  for (const a of adjuntos) await writeFile(new URL(base + '_' + a.nombre, carpeta), a.contenido);
}

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
