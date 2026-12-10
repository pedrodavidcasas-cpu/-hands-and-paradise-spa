/*
 * Temporada navideña — utilidad compartida (sin dependencias).
 * Expone window.HPNavidad.esTemporada(): true del 1 de diciembre al 6 de enero
 * (ambos incluidos) según la hora de Costa Rica (America/Costa_Rica, UTC-6 sin horario de verano).
 *
 * Para probar fuera de temporada: añade ?navidad=1 a la URL (o ?navidad=0 para forzar apagado).
 */
(function () {
  'use strict';
  if (window.HPNavidad) return;

  function fechaCostaRica() {
    try {
      var partes = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Costa_Rica', month: 'numeric', day: 'numeric'
      }).formatToParts(new Date());
      var mes = 0, dia = 0;
      for (var i = 0; i < partes.length; i++) {
        if (partes[i].type === 'month') mes = +partes[i].value;
        if (partes[i].type === 'day') dia = +partes[i].value;
      }
      if (mes && dia) return { mes: mes, dia: dia };
    } catch (e) { /* navegador sin soporte de zonas horarias */ }
    var cr = new Date(Date.now() - 6 * 3600 * 1000); // Costa Rica = UTC-6 todo el año
    return { mes: cr.getUTCMonth() + 1, dia: cr.getUTCDate() };
  }

  function forzado() {
    var m = /[?&]navidad=([01])\b/.exec(location.search);
    return m ? m[1] === '1' : null;
  }

  window.HPNavidad = {
    esTemporada: function () {
      var f = forzado();
      if (f !== null) return f;
      var d = fechaCostaRica();
      return d.mes === 12 || (d.mes === 1 && d.dia <= 6);
    },
    reducirMovimiento: function () {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }
  };
})();
