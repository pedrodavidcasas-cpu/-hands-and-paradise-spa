/*
 * Componente: Nieve (canvas, sin dependencias).
 * Uso: <script src="/js/temporada-navidena.js" defer></script>
 *      <script src="/js/nieve.js" defer></script>
 * Opcional en la etiqueta: data-z="45" (capa), data-max="90" (copos en escritorio).
 *
 * - Capa fija con pointer-events:none: nunca bloquea clics, menús ni formularios.
 * - Menos copos en tablet/móvil, pausa cuando la pestaña no está visible.
 * - Se desactiva con prefers-reduced-motion: reduce (también si cambia en vivo).
 */
(function () {
  'use strict';
  var script = document.currentScript;
  var N = window.HPNavidad;
  if (!N || !N.esTemporada()) return;

  var Z = (script && script.dataset.z) || '45';
  var MAX = +((script && script.dataset.max) || 90);

  var canvas, ctx, copos = [], ancho = 0, alto = 0, dpr = 1, raf = 0, ultimo = 0, activo = false;

  function cantidad() {
    var w = window.innerWidth;
    if (w < 640) return Math.round(MAX * 0.38);   // teléfono
    if (w < 1024) return Math.round(MAX * 0.6);   // tablet
    return MAX;                                   // escritorio
  }

  function nuevoCopo(enCualquierAltura) {
    var r = 0.7 + Math.pow(Math.random(), 2) * 2.1;        // 0.7–2.8 px, mayoría pequeños
    return {
      x: Math.random() * ancho,
      y: enCualquierAltura ? Math.random() * alto : -r * 2 - Math.random() * 40,
      r: r,
      vy: 18 + r * 14 + Math.random() * 14,                 // px/s, los grandes caen más rápido
      deriva: (Math.random() - 0.5) * 10,                   // viento lateral leve
      amp: 6 + Math.random() * 14,                          // vaivén
      fase: Math.random() * Math.PI * 2,
      frec: 0.4 + Math.random() * 0.8,
      a: 0.35 + Math.random() * 0.55                        // transparencia
    };
  }

  function ajustar() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    ancho = window.innerWidth;
    alto = window.innerHeight;
    canvas.width = Math.round(ancho * dpr);
    canvas.height = Math.round(alto * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var n = cantidad();
    while (copos.length < n) copos.push(nuevoCopo(true));
    if (copos.length > n) copos.length = n;
  }

  function cuadro(t) {
    raf = requestAnimationFrame(cuadro);
    var dt = ultimo ? Math.min((t - ultimo) / 1000, 0.05) : 0.016;
    ultimo = t;
    var seg = t / 1000;
    ctx.clearRect(0, 0, ancho, alto);
    ctx.fillStyle = '#fff';
    for (var i = 0; i < copos.length; i++) {
      var c = copos[i];
      c.y += c.vy * dt;
      c.x += c.deriva * dt;
      var x = c.x + Math.sin(seg * c.frec + c.fase) * c.amp;
      if (c.y - c.r > alto || x < -30 || x > ancho + 30) {
        copos[i] = c = nuevoCopo(false);
        x = c.x;
      }
      ctx.globalAlpha = c.a;
      ctx.beginPath();
      ctx.arc(x, c.y, c.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  function iniciar() {
    if (activo || N.reducirMovimiento()) return;
    activo = true;
    if (!canvas) {
      canvas = document.createElement('canvas');
      canvas.className = 'hp-nieve';
      canvas.setAttribute('aria-hidden', 'true');
      canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:' + Z + ';';
      ctx = canvas.getContext('2d');
      if (!ctx) { activo = false; return; }
      document.body.appendChild(canvas);
    }
    canvas.style.display = '';
    ajustar();
    ultimo = 0;
    raf = requestAnimationFrame(cuadro);
  }

  function detener(ocultar) {
    activo = false;
    cancelAnimationFrame(raf);
    if (ocultar && canvas) canvas.style.display = 'none';
  }

  var tResize = 0;
  window.addEventListener('resize', function () {
    if (!activo) return;
    clearTimeout(tResize);
    tResize = setTimeout(ajustar, 150);
  }, { passive: true });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { if (activo) { detener(false); activo = 'pausa'; } }
    else if (activo === 'pausa') { activo = false; iniciar(); }
  });

  if (window.matchMedia) {
    var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    var alCambiar = function () { if (mq.matches) detener(true); else iniciar(); };
    if (mq.addEventListener) mq.addEventListener('change', alCambiar);
    else if (mq.addListener) mq.addListener(alCambiar);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', iniciar);
  else iniciar();
})();
