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
        text: aTexto(html), // versión de texto plano: ayuda a no caer en spam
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

// Convierte el HTML del correo en texto legible (saltos de línea en bloques, enlaces como "texto (url)").
export function aTexto(html) {
  return String(html)
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, (_, url, t) => `${t.replace(/<[^>]+>/g, '').trim()} (${url})`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|table)>/gi, '\n')
    .replace(/<li[^>]*>/gi, '• ')
    .replace(/<\/t[dh]>/gi, '  ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+\n/g, '\n').replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
