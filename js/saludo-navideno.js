/*
 * Componente: Saludo navideño (sin dependencias).
 * Uso: <script src="/js/temporada-navidena.js" defer></script>
 *      <script src="/js/saludo-navideno.js" defer data-mensaje="¡Feliz Navidad!" data-subtitulo="Felices fiestas"></script>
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
  var es = (document.documentElement.lang || 'es').toLowerCase().indexOf('es') === 0;
  var mensaje = ds.mensaje || (es ? '¡Feliz Navidad!' : 'Merry Christmas!');
  var subtitulo = ds.subtitulo || (es ? 'Felices fiestas' : 'Happy Holidays');
  var Z = ds.z || '85';
  var VISIBLE = +(ds.visible || 3000);
  var reducir = N.reducirMovimiento();
  var FADE = reducir ? 0 : 1200;

  // Acebo: dos hojas verdes y tres bayas rojas (SVG en línea, sin archivos externos).
  var acebo =
    '<svg viewBox="0 0 120 80" aria-hidden="true">' +
      '<defs><linearGradient id="hpHoja" x1="0" y1="0" x2="1" y2="1">' +
        '<stop offset="0" stop-color="#2f8a4c"/><stop offset="1" stop-color="#0d4a26"/></linearGradient>' +
      '<radialGradient id="hpBaya" cx=".35" cy=".35" r=".7">' +
        '<stop offset="0" stop-color="#ff6b6b"/><stop offset=".55" stop-color="#d0121f"/><stop offset="1" stop-color="#7a0610"/></radialGradient></defs>' +
      '<path d="M60 44 C48 30 40 34 34 24 C30 32 22 30 16 28 C20 36 14 42 8 46 C18 48 20 56 18 64 C28 58 34 62 40 66 C42 56 52 54 60 44Z" fill="url(#hpHoja)" stroke="#e9d290" stroke-width="1.2"/>' +
      '<path d="M60 44 C72 30 80 34 86 24 C90 32 98 30 104 28 C100 36 106 42 112 46 C102 48 100 56 102 64 C92 58 86 62 80 66 C78 56 68 54 60 44Z" fill="url(#hpHoja)" stroke="#e9d290" stroke-width="1.2"/>' +
      '<path d="M60 44 L22 44 M60 44 L98 44" stroke="#0a3a1d" stroke-width="1.4" opacity=".55"/>' +
      '<circle cx="52" cy="42" r="8" fill="url(#hpBaya)"/><circle cx="68" cy="42" r="8" fill="url(#hpBaya)"/>' +
      '<circle cx="60" cy="31" r="8" fill="url(#hpBaya)"/>' +
    '</svg>';

  var luces = '';
  var colores = ['#ff3b3b', '#ffd36b', '#35d07f', '#ffd36b'];
  for (var i = 0; i < 13; i++) {
    luces += '<i style="background:' + colores[i % 4] + ';color:' + colores[i % 4] +
      ';animation-delay:' + ((i * 0.37) % 1.6).toFixed(2) + 's"></i>';
  }

  var css =
    '.hp-saludo{position:fixed;inset:0;z-index:' + Z + ';display:flex;align-items:center;justify-content:center;' +
    'padding:0 16px;overflow:hidden;pointer-events:none;opacity:0;transition:opacity ' + FADE + 'ms ease;' +
    'background:radial-gradient(ellipse 75% 60% at 50% 50%,rgba(11,11,10,.55),rgba(11,11,10,0) 80%)}' +
    '.hp-saludo.hp-visible{opacity:1}' +
    // Marco dorado exterior
    '.hp-saludo__marco{position:relative;max-width:min(860px,100%);padding:3px;border-radius:30px;' +
    'background:linear-gradient(135deg,#f4e9c9,#cfa03f 30%,#7d551c 50%,#e9d290 70%,#b8862b);' +
    'box-shadow:0 0 0 1px rgba(0,0,0,.35),0 0 70px rgba(208,18,31,.45),0 0 120px rgba(207,160,63,.25),0 30px 70px rgba(0,0,0,.6);' +
    'transform:translateY(14px) scale(.94);transition:transform ' + (FADE + 700) + 'ms cubic-bezier(.2,.8,.2,1)}' +
    '.hp-saludo.hp-visible .hp-saludo__marco{transform:none}' +
    // Tarjeta roja aterciopelada
    '.hp-saludo__caja{position:relative;overflow:hidden;text-align:center;border-radius:27px;' +
    'padding:clamp(38px,6vw,58px) clamp(26px,7vw,80px) clamp(30px,5vw,46px);' +
    'background:radial-gradient(ellipse 120% 90% at 50% 0%,#c3172a 0%,#8e0f1c 45%,#5a0810 100%)}' +
    '.hp-saludo__caja::before{content:"";position:absolute;inset:10px;border:1px solid rgba(233,210,144,.55);border-radius:20px;pointer-events:none}' +
    '.hp-saludo__caja::after{content:"";position:absolute;inset:0;pointer-events:none;' +
    'background:radial-gradient(circle at 20% 15%,rgba(255,255,255,.12),transparent 40%),radial-gradient(circle at 85% 90%,rgba(0,0,0,.25),transparent 50%)}' +
    // Guirnalda de luces
    '.hp-saludo__luces{position:absolute;left:50%;top:22px;transform:translateX(-50%);display:flex;gap:clamp(14px,3vw,26px);z-index:1}' +
    '.hp-saludo__luces i{display:block;width:8px;height:11px;border-radius:50% 50% 45% 45%;' +
    'box-shadow:0 0 8px currentColor,0 0 16px currentColor;animation:hp-luz 1.6s ease-in-out infinite alternate}' +
    '@keyframes hp-luz{from{opacity:.35;filter:brightness(.7)}to{opacity:1;filter:brightness(1.25)}}' +
    // Acebo en las esquinas
    '.hp-saludo__acebo{position:absolute;width:clamp(74px,13vw,124px);z-index:2;filter:drop-shadow(0 4px 6px rgba(0,0,0,.45))}' +
    '.hp-saludo__acebo svg{display:block;width:100%;height:auto}' +
    '.hp-saludo__acebo--a{top:-24px;left:-26px;transform:rotate(-24deg)}' +
    '.hp-saludo__acebo--b{bottom:-22px;right:-26px;transform:rotate(156deg)}' +
    '@media (max-width:640px){.hp-saludo__marco{margin:0 10px}.hp-saludo__acebo--a{top:-20px;left:-16px}.hp-saludo__acebo--b{bottom:-18px;right:-16px}}' +
    // Texto
    '.hp-saludo__estrella{position:relative;z-index:1;display:block;margin:10px auto 4px;color:#ffe08a;font-size:clamp(14px,2vw,18px);' +
    'letter-spacing:.7em;text-indent:.7em;text-shadow:0 0 10px rgba(255,224,138,.8);font-family:"Playfair Display",Georgia,serif}' +
    '.hp-saludo__texto{position:relative;z-index:1;margin:0;font-family:"Playfair Display",Georgia,serif;font-style:italic;font-weight:700;' +
    'font-size:clamp(2.9rem,11vw,6.6rem);line-height:1.08;letter-spacing:.005em;text-wrap:balance;padding:0 .06em .08em;' +
    'background:linear-gradient(110deg,#fff6dc 0%,#f4e9c9 20%,#e9c56a 40%,#ffffff 50%,#e9c56a 60%,#d4a63f 80%,#fff6dc 100%);' +
    'background-size:240% 100%;background-position:100% 0;' +
    '-webkit-background-clip:text;background-clip:text;color:transparent;-webkit-text-fill-color:transparent;' +
    'filter:drop-shadow(0 0 16px rgba(255,214,120,.45)) drop-shadow(0 3px 4px rgba(60,0,6,.7))}' +
    '.hp-saludo.hp-visible .hp-saludo__texto{animation:hp-brillo 3.2s ease-in-out .5s 1 both}' +
    '@keyframes hp-brillo{from{background-position:100% 0}to{background-position:0 0}}' +
    '.hp-saludo__sub{position:relative;z-index:1;display:inline-block;margin-top:clamp(14px,2.4vw,22px);' +
    'padding:8px 22px;border-radius:999px;background:linear-gradient(135deg,#17713d,#0c4a26);border:1px solid rgba(233,210,144,.7);' +
    'color:#fbf7ea;font-family:Jost,system-ui,sans-serif;font-weight:500;font-size:clamp(12px,1.8vw,15px);' +
    'letter-spacing:.32em;text-transform:uppercase;box-shadow:0 4px 14px rgba(0,0,0,.35)}' +
    '@media (prefers-reduced-motion: reduce){.hp-saludo,.hp-saludo__marco{transition:none}.hp-saludo__marco{transform:none}' +
    '.hp-saludo.hp-visible .hp-saludo__texto,.hp-saludo__luces i{animation:none;opacity:1}' +
    '.hp-saludo__texto{background-position:50% 0}}';

  function mostrar() {
    var estilo = document.createElement('style');
    estilo.textContent = css;
    document.head.appendChild(estilo);

    var capa = document.createElement('div');
    capa.className = 'hp-saludo';
    capa.setAttribute('role', 'status');
    capa.setAttribute('aria-live', 'polite');
    capa.innerHTML =
      '<div class="hp-saludo__marco">' +
        '<span class="hp-saludo__acebo hp-saludo__acebo--a">' + acebo + '</span>' +
        '<span class="hp-saludo__acebo hp-saludo__acebo--b">' + acebo + '</span>' +
        '<div class="hp-saludo__caja">' +
          '<span class="hp-saludo__luces" aria-hidden="true">' + luces + '</span>' +
          '<span class="hp-saludo__estrella" aria-hidden="true">✦ ✦ ✦</span>' +
          '<p class="hp-saludo__texto"></p>' +
          '<span class="hp-saludo__sub"></span>' +
        '</div>' +
      '</div>';
    capa.querySelector('.hp-saludo__texto').textContent = mensaje;
    capa.querySelector('.hp-saludo__sub').textContent = subtitulo;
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
