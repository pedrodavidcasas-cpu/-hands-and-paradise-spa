// Traducción del panel: ningún valor técnico llega tal cual a la vista de recepción y los colores dicen la verdad.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as T from '../tarjetas-de-regalo/panel/textos.mjs';

test('textos: los avisos, entornos, modos y resultados se muestran en español', () => {
  const casos = [[T.nombreAviso('payment_intent.succeeded'), 'Pago recibido'], [T.nombreAviso('payment-intent.failed'), 'Pago fallido'], [T.nombreAviso('checkout_session.succeeded'), 'Sesión de pago completada'],
    [T.nombreEntorno('production'), 'Producción'], [T.nombreModo('live'), 'Modo real'], [T.nombreModo(''), 'Sin configurar'], [T.nombreAviso('algo.nuevo'), 'Otro aviso de ONVO'], [T.nombreAviso('constructor'), 'Otro aviso de ONVO'],
    [T.palabra('needs_response'), 'hay que responder en ONVO'], [T.claro('firma no aceptada (sin_firma)'), 'firma no aceptada (aviso sin firma de seguridad)'],
    [T.claro('el aviso es de modo live, pero este despliegue está en modo test'), 'el aviso es de modo real, pero este despliegue está en modo de prueba']];
  for (const [a, b] of casos) assert.equal(a, b);
  assert.deepEqual(T.resultadoAviso({ detalle: 'P12345: emitida' }), { pedido: 'P12345', texto: 'Tarjeta emitida' });
  assert.deepEqual(T.resultadoAviso({ detalle: 'PABCDE: ya_pagado' }), { pedido: 'PABCDE', texto: 'Pago ya registrado' });
  assert.deepEqual(T.resultadoAviso({ detalle: 'TABCDE: dispute.created (needs_response)' }), { pedido: 'TABCDE', texto: 'Hay que responder en ONVO' });
});

test('textos: verde solo si el pago se registró; fallido, cancelado, reembolso y disputa tienen su color', () => {
  const tono = (tipo, detalle, estado = 'procesado') => T.tonoAviso({ tipo, detalle, estado });
  assert.equal(tono('payment_intent.succeeded', 'P12345: emitida'), 'verde');
  assert.equal(tono('checkout_session.succeeded', 'P12345: ya_pagado'), 'verde');
  assert.equal(T.tonoAviso({ tipo: 'checkout_session.succeeded', detalle: 'P12345: ya_pagado', estado: 'procesado' }, true), 'amarillo');
  assert.equal(tono('payment_intent.succeeded', 'P12345: sin_pago'), 'amarillo');
  assert.equal(tono('payment_intent.failed', 'P12345: fallido'), 'rojo');
  assert.equal(tono('payment-intent.canceled', 'P12345: cancelado'), 'gris');
  assert.equal(tono('refund.succeeded', 'P12345: refund.succeeded (succeeded)'), 'azul');
  assert.equal(tono('dispute.created', ''), 'morado');
  assert.equal(tono('payment_intent.succeeded', 'x', 'error'), 'rojo');
  assert.equal(tono('payment_intent.succeeded', 'x', 'ignorado'), 'gris');
});
