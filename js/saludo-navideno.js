/*
 * Componente: Saludo navideño (sin dependencias).
 * Uso: <script src="/js/temporada-navidena.js" defer></script>
 *      <script src="/js/saludo-navideno.js" defer data-mensaje="¡Feliz Navidad!"></script>
 * Si no hay data-mensaje, usa el idioma de <html lang>: "es" → ¡Feliz Navidad!, otro → Merry Christmas!
 * Opcional: data-z="85", data-visible="3000" (ms que permanece visible).
 *
 * Letras blancas con doble borde navideño (rojo por dentro, verde por fuera).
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
  var es = (document.documentElement.lang || 'es').toLowerCase().indexOf('es') === 0;
  var mensaje = ds.mensaje || (es ? '¡Feliz Navidad!' : 'Merry Christmas!');
  var Z = ds.z || '85';
  var VISIBLE = +(ds.visible || 3000);
  var reducir = N.reducirMovimiento();
  var FADE = reducir ? 0 : 1200;

  var css =
    '.hp-saludo{position:fixed;inset:0;z-index:' + Z + ';display:flex;align-items:center;justify-content:center;' +
    'padding:0 16px;overflow:hidden;pointer-events:none;opacity:0;transition:opacity ' + FADE + 'ms ease;' +
    'background:radial-gradient(ellipse 70% 45% at 50% 50%,rgba(11,11,10,.62),rgba(11,11,10,0) 78%)}' +
    '.hp-saludo.hp-visible{opacity:1}' +
    '.hp-saludo__texto{position:relative;display:grid;margin:0;text-align:center;' +
    'font-family:"Playfair Display",Georgia,serif;font-style:italic;font-weight:700;' +
    'font-size:clamp(3rem,12vw,7.5rem);line-height:1.1;letter-spacing:.01em;text-wrap:balance;' +
    'transform:translateY(12px) scale(.95);transition:transform ' + (FADE + 700) + 'ms cubic-bezier(.2,.8,.2,1)}' +
    '.hp-saludo.hp-visible .hp-saludo__texto{transform:none}' +
    // Tres copias apiladas: verde (borde exterior), rojo (borde interior) y relleno dorado.
    '.hp-saludo__texto span{position:relative;grid-area:1/1;padding:0 .12em .1em}' +
    '.hp-saludo__verde{color:#127a3b;-webkit-text-stroke:.17em #127a3b;' +
    'filter:drop-shadow(0 0 14px rgba(28,160,80,.55)) drop-shadow(0 4px 8px rgba(0,0,0,.6))}' +
    '.hp-saludo__rojo{color:#c8102e;-webkit-text-stroke:.065em #c8102e;filter:drop-shadow(0 0 6px rgba(220,30,50,.5))}' +
    '.hp-saludo__oro{' +
    'background:linear-gradient(110deg,#ffffff 0%,#f7f7f7 30%,#e6ebf0 42%,#ffffff 50%,#e6ebf0 58%,#f7f7f7 70%,#ffffff 100%);' +
    'background-size:240% 100%;background-position:100% 0;' +
    '-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent}' +
    '.hp-saludo.hp-visible .hp-saludo__oro{animation:hp-brillo 3.2s ease-in-out .5s 1 both}' +
    '@keyframes hp-brillo{from{background-position:100% 0}to{background-position:0 0}}' +
    '@media (prefers-reduced-motion: reduce){.hp-saludo,.hp-saludo__texto{transition:none}.hp-saludo__texto{transform:none}' +
    '.hp-saludo.hp-visible .hp-saludo__oro{animation:none;background-position:50% 0}}';

  // Pone el saludo en el espacio libre entre el menú y el título del hero,
  // para que no tape las letras. Si el hero no está a la vista o no hay
  // espacio suficiente, se queda centrado como antes.
  function colocarSobreTitulo(capa, p) {
    var hero = document.querySelector('#inicio');
    var ref = hero && (hero.querySelector('.hero-in') || hero.querySelector('h1'));
    if (!ref) return;
    var header = document.querySelector('header');
    var arriba = header ? Math.max(0, header.getBoundingClientRect().bottom) : 0;
    var tope = ref.getBoundingClientRect().top;
    var GAP = 12;
    var disponible = tope - arriba - GAP * 2;
    if (disponible < 40) return;

    var tam = parseFloat(getComputedStyle(p).fontSize);
    for (var i = 0; i < 6 && p.offsetHeight > disponible && tam > 30; i++) {
      tam = Math.max(30, tam * disponible / p.offsetHeight * 0.97);
      p.style.fontSize = tam + 'px';
    }
    var alto = p.offsetHeight;
    if (alto > disponible) return;

    var y = Math.max(arriba + GAP, tope - GAP - alto);
    capa.style.alignItems = 'flex-start';
    capa.style.paddingTop = y + 'px';
    capa.style.background = 'radial-gradient(ellipse 70% ' + Math.round(alto * 1.1) + 'px at 50% ' +
      Math.round(y + alto / 2) + 'px,rgba(11,11,10,.62),rgba(11,11,10,0) 78%)';
  }

  function mostrar() {
    var estilo = document.createElement('style');
    estilo.textContent = css;
    document.head.appendChild(estilo);

    var capa = document.createElement('div');
    capa.className = 'hp-saludo';
    capa.setAttribute('role', 'status');
    capa.setAttribute('aria-live', 'polite');
    var p = document.createElement('p');
    p.className = 'hp-saludo__texto';
    ['verde', 'rojo', 'oro'].forEach(function (capaColor) {
      var s = document.createElement('span');
      s.className = 'hp-saludo__' + capaColor;
      s.textContent = mensaje;
      if (capaColor !== 'oro') s.setAttribute('aria-hidden', 'true');
      p.appendChild(s);
    });
    capa.appendChild(p);
    document.body.appendChild(capa);
    colocarSobreTitulo(capa, p);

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
