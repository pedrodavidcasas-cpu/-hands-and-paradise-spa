/*
 * Componente: Saludo navideño (sin dependencias).
 * Uso: <script src="/js/temporada-navidena.js" defer></script>
 *      <script src="/js/saludo-navideno.js" defer data-mensaje="¡Feliz Navidad!"></script>
 * Si no hay data-mensaje, usa el idioma de <html lang>: "es" → ¡Feliz Navidad!, otro → Merry Christmas!
 * Opcional: data-z="85", data-visible="3000" (ms que permanece visible).
 *
 * - Una sola vez por sesión (sessionStorage, compartido entre ES y /en/).
 * - pointer-events:none: la página se puede usar mientras se muestra.
 * - Con prefers-reduced-motion aparece y desaparece sin animación.
 */
(function () {
  'use strict';
  var script = document.currentScript;
  var N = window.HPNavidad;
  if (!N || !N.esTemporada()) return;

  var CLAVE = 'hp-saludo-navidad-visto';
  try {
    if (sessionStorage.getItem(CLAVE)) return;
    sessionStorage.setItem(CLAVE, '1');
  } catch (e) { /* almacenamiento bloqueado: se muestra igual */ }

  var ds = (script && script.dataset) || {};
  var lang = (document.documentElement.lang || 'es').toLowerCase();
  var mensaje = ds.mensaje || (lang.indexOf('es') === 0 ? '¡Feliz Navidad!' : 'Merry Christmas!');
  var Z = ds.z || '85';
  var VISIBLE = +(ds.visible || 3000);
  var reducir = N.reducirMovimiento();
  var FADE = reducir ? 0 : 1200;

  var css =
    '.hp-saludo{position:fixed;inset:0;z-index:' + Z + ';display:flex;align-items:center;justify-content:center;' +
    'padding:0 16px;pointer-events:none;opacity:0;transition:opacity ' + FADE + 'ms ease;' +
    'background:radial-gradient(ellipse 70% 50% at 50% 50%,rgba(11,11,10,.45),rgba(11,11,10,0) 75%)}' +
    '.hp-saludo.hp-visible{opacity:1}' +
    '.hp-saludo__caja{text-align:center;max-width:100%;padding:26px clamp(22px,5vw,56px) 24px;border-radius:22px;' +
    'background:linear-gradient(160deg,rgba(23,20,15,.86),rgba(11,11,10,.82));border:1px solid rgba(207,160,63,.45);' +
    'box-shadow:0 0 0 1px rgba(207,160,63,.12) inset,0 0 60px rgba(207,160,63,.18),0 24px 60px rgba(0,0,0,.55);' +
    '-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);' +
    'transform:translateY(8px) scale(.98);transition:transform ' + (FADE + 600) + 'ms cubic-bezier(.2,.7,.2,1)}' +
    '.hp-saludo.hp-visible .hp-saludo__caja{transform:none}' +
    '.hp-saludo__linea{display:block;width:90px;height:1px;margin:0 auto;' +
    'background:linear-gradient(90deg,transparent,#cfa03f,transparent)}' +
    '.hp-saludo__estrella{display:block;margin:14px auto 6px;color:#e9d290;font-size:14px;letter-spacing:.6em;' +
    'text-indent:.6em;opacity:.85;font-family:"Playfair Display",Georgia,serif}' +
    '.hp-saludo__texto{margin:0 0 16px;font-family:"Playfair Display",Georgia,serif;font-style:italic;font-weight:600;' +
    'font-size:clamp(2.1rem,9vw,4.75rem);line-height:1.15;white-space:nowrap;padding:0 .08em;letter-spacing:.01em;' +
    'background:linear-gradient(110deg,#f4e9c9 0%,#e9d290 25%,#cfa03f 45%,#fbf7ea 52%,#cfa03f 60%,#9c6d22 80%,#e9d290 100%);' +
    'background-size:220% 100%;background-position:100% 0;' +
    '-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent;' +
    'filter:drop-shadow(0 0 18px rgba(207,160,63,.35)) drop-shadow(0 2px 6px rgba(0,0,0,.6))}' +
    '.hp-saludo.hp-visible .hp-saludo__texto{animation:hp-brillo 3.2s ease-in-out .4s 1 both}' +
    '@keyframes hp-brillo{from{background-position:100% 0}to{background-position:0 0}}' +
    '@media (prefers-reduced-motion: reduce){.hp-saludo,.hp-saludo__caja{transition:none}' +
    '.hp-saludo__caja{transform:none}.hp-saludo.hp-visible .hp-saludo__texto{animation:none;background-position:50% 0}}';

  function mostrar() {
    var estilo = document.createElement('style');
    estilo.textContent = css;
    document.head.appendChild(estilo);

    var capa = document.createElement('div');
    capa.className = 'hp-saludo';
    capa.setAttribute('role', 'status');
    capa.setAttribute('aria-live', 'polite');
    capa.innerHTML =
      '<div class="hp-saludo__caja">' +
        '<span class="hp-saludo__linea" aria-hidden="true"></span>' +
        '<span class="hp-saludo__estrella" aria-hidden="true">✦ ✦ ✦</span>' +
        '<p class="hp-saludo__texto"></p>' +
        '<span class="hp-saludo__linea" aria-hidden="true"></span>' +
      '</div>';
    capa.querySelector('.hp-saludo__texto').textContent = mensaje;
    document.body.appendChild(capa);

    // Doble rAF para que el navegador pinte opacity:0 antes de la transición.
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { capa.classList.add('hp-visible'); });
    });
    setTimeout(function () {
      capa.classList.remove('hp-visible');
      setTimeout(function () {
        if (capa.parentNode) capa.parentNode.removeChild(capa);
        if (estilo.parentNode) estilo.parentNode.removeChild(estilo);
      }, FADE + 100);
    }, FADE + VISIBLE);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mostrar);
  else mostrar();
})();
