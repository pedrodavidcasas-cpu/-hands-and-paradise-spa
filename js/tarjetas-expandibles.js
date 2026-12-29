// Tarjetas expandibles (insignia, paquetes y galería). La animación es CSS (css/tarjetas-expandibles.css);
// aquí se decide qué tarjeta está abierta (cursor, toque, teclado) y se reparte el espacio, una vez por cambio.
(() => {
  const en = document.documentElement.lang.startsWith('en');
  const TXT = en ? { foto: 'Enlarge photo: ', ver: 'Show details: ' } : { foto: 'Ampliar foto: ', ver: 'Ver detalles: ' };
  const SIGNO = '<span class="tx-signo" aria-hidden="true"><svg viewBox="0 0 14 14" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M7 1v12M1 7h12"/></svg></span>';
  const texto = (el) => (el ? el.textContent.trim().replace(/\s+/g, ' ') : '');

  function prepararPaquete(item) {
    // La foto en reposo es el mismo cartel, encuadrado en su fotografía; no descarga nada nuevo.
    const foto = document.createElement('div');
    foto.className = 'tx-foto';
    foto.setAttribute('aria-hidden', 'true');
    const img = item.querySelector('.tx-cartel img').cloneNode();
    img.alt = '';
    img.removeAttribute('class');
    foto.appendChild(document.createElement('span')).appendChild(img);
    item.prepend(foto);
    // Nombre y precio para la tarjeta contraída, tomados del propio contenido.
    const mini = document.createElement('div');
    mini.className = 'tx-mini';
    mini.setAttribute('aria-hidden', 'true');
    for (const s of ['.tx-num', 'h3', '.tx-precio']) mini.appendChild(document.createElement('span')).textContent = texto(item.querySelector(s));
    item.appendChild(mini);
    return TXT.ver + texto(item.querySelector('.tx-num')) + ', ' + texto(item.querySelector('h3'));
  }

  function iniciar(cont) {
    const items = [...cont.querySelectorAll('.tx-item')];
    const grupos = [...cont.querySelectorAll('.tx-grupo')];
    let activa = null, espera = 0, puntero = '';

    // Reparto del espacio según el flex-grow que el CSS asigna a cada estado.
    function repartir(els, largo, hueco) {
      const pesos = els.map((e) => +getComputedStyle(e).flexGrow), total = pesos.reduce((a, b) => a + b, 0);
      const libre = largo - hueco * (els.length - 1);
      let p = 0;
      return els.map((e, i) => {
        const ini = Math.round(p), fin = Math.round(p + libre * pesos[i] / total);
        p += libre * pesos[i] / total + hueco;
        return [ini, fin - ini];
      });
    }
    function colocar() {
      const cs = getComputedStyle(cont), W = cont.clientWidth, H = cont.clientHeight, hueco = parseFloat(cs.columnGap);
      if (!W) return;
      cont.style.setProperty('--tx-cw', W + 'px');
      const fila = cs.flexDirection === 'row', medidas = [];
      const anotar = (item, a, b) => medidas.push([item, fila ? a : b, fila ? b : a]);
      if (grupos.length) {
        repartir(grupos, fila ? W : H, hueco).forEach((a, i) => {
          const hijos = items.filter((x) => grupos[i].contains(x));
          repartir(hijos, fila ? H : W, hueco).forEach((b, j) => anotar(hijos[j], a, b));
        });
      } else repartir(items, fila ? W : H, hueco).forEach((a, i) => anotar(items[i], a, [0, fila ? H : W]));
      for (const [item, x, y] of medidas) {
        const e = item.style;
        e.setProperty('--tx-x', x[0] + 'px'); e.setProperty('--tx-w', x[1] + 'px');
        e.setProperty('--tx-y', y[0] + 'px'); e.setProperty('--tx-h', y[1] + 'px');
        e.setProperty('--tx-fw', x[1] + 'px'); e.setProperty('--tx-fh', y[1] + 'px');
      }
    }
    // Al cargar o cambiar el tamaño de la ventana se coloca sin animar.
    function recolocar() {
      cont.classList.add('tx-quieto');
      colocar();
      requestAnimationFrame(() => requestAnimationFrame(() => cont.classList.remove('tx-quieto')));
    }

    function abrir(item, manual) {
      clearTimeout(espera);
      cont.classList.toggle('tx-manual', !!manual);
      if (item === activa) return;
      activa = item;
      cont.classList.toggle('con-activa', !!item);
      for (const i of items) {
        i.classList.toggle('activa', i === item);
        i.tx.setAttribute('aria-expanded', i === item ? 'true' : 'false');
      }
      grupos.forEach((g) => g.classList.toggle('activa', !!item && g.contains(item)));
      colocar();
    }

    // Si al abrir con el dedo la tarjeta sube y queda bajo el menú, se acompaña con un desplazamiento suave.
    function mantenerVisible(item) {
      setTimeout(() => {
        const alto = document.querySelector('header').offsetHeight + 12, y = item.getBoundingClientRect().top;
        if (activa === item && y < alto) window.scrollBy({ top: y - alto, behavior: 'smooth' });
      }, 680);
    }

    for (const item of items) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'tx-abrir';
      b.setAttribute('aria-expanded', 'false');
      b.innerHTML = SIGNO;
      const img = item.querySelector('img');
      b.setAttribute('aria-label', cont.classList.contains('tx-paquetes') ? prepararPaquete(item) : img ? TXT.foto + img.alt : TXT.ver + texto(item.querySelector('h3')));
      item.classList.toggle('tx-con-acciones', !!item.querySelector('a'));
      item.tx = b;
      item.prepend(b);
      b.addEventListener('click', (e) => {
        // Con ratón ya está abierta por el cursor: un clic no la cierra. Toque y teclado alternan.
        if (e.detail !== 0 && puntero === 'mouse') return abrir(item);
        const cerrar = item === activa;
        abrir(cerrar ? null : item, true);
        if (!cerrar && e.detail !== 0) mantenerVisible(item);
      });
    }

    cont.addEventListener('pointerdown', (e) => { puntero = e.pointerType; }, { passive: true });
    cont.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse') return;
      const item = e.target.closest('.tx-item');
      clearTimeout(espera);
      if (item && item !== activa) espera = setTimeout(abrir, 70, item);
    });
    cont.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return;
      clearTimeout(espera);
      if (!cont.querySelector(':focus-visible')) espera = setTimeout(abrir, 120, null);
    });
    cont.addEventListener('focusout', (e) => {
      // Al salir con el teclado vuelve al reposo.
      if (e.relatedTarget && !cont.contains(e.relatedTarget) && e.relatedTarget.matches(':focus-visible')) abrir(null);
    });
    cont.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && activa) { const b = activa.tx; abrir(null); b.focus(); }
    });
    cont.classList.add('tx-listo');
    recolocar();
    new ResizeObserver(recolocar).observe(cont);
  }

  document.querySelectorAll('.tx').forEach(iniciar);
})();
