// Servicios que se pueden regalar, con los mismos nombres y precios de la web
// (index.html, sección #servicios y #paquetes). Si cambia un precio en la web,
// cámbialo también aquí: el servidor cobra SIEMPRE con esta lista, nunca con
// lo que mande el navegador.
const S = (id, categoria, nombre, corto, precio) => ({ id, categoria, nombre, corto, precio });

export const CATALOGO = [
  S('cubano-50', 'Masajes', 'Masaje Cubano con Ron (50 min)', 'Masaje Cubano con Ron', 33900),
  S('relajante-50', 'Masajes', 'Masaje Relajante (50 min)', 'Masaje Relajante 50 min', 28250),
  S('relajante-80', 'Masajes', 'Masaje Relajante (80 min)', 'Masaje Relajante 80 min', 39500),
  S('terapeutico-50', 'Masajes', 'Masaje Terapéutico (50 min)', 'Masaje Terapéutico 50 min', 33900),
  S('terapeutico-80', 'Masajes', 'Terapéutico con Estiramientos (80 min)', 'Terapéutico con Estiramientos 80 min', 50850),
  S('deportivo-50', 'Masajes', 'Masaje Deportivo de Descargas (50 min)', 'Masaje Deportivo 50 min', 33950),
  S('deportivo-80', 'Masajes', 'Deportivo Descargas y Estiramientos (80 min)', 'Deportivo con Estiramientos 80 min', 50850),
  S('descontracturante-50', 'Masajes', 'Masaje Descontracturante (50 min)', 'Masaje Descontracturante 50 min', 33900),
  S('descontracturante-80', 'Masajes', 'Masaje Descontracturante (80 min)', 'Masaje Descontracturante 80 min', 45200),
  S('piedras-50', 'Masajes', 'Masaje con Piedras Calientes (50 min)', 'Piedras Calientes 50 min', 28250),
  S('piedras-80', 'Masajes', 'Masaje con Piedras Calientes (80 min)', 'Piedras Calientes 80 min', 39500),
  S('ventosas-50', 'Masajes', 'Masaje con Ventosas (50 min)', 'Masaje con Ventosas 50 min', 28250),
  S('ventosas-80', 'Masajes', 'Masaje con Ventosas (80 min)', 'Masaje con Ventosas 80 min', 39500),
  S('drenaje-50', 'Masajes', 'Drenaje Linfático, solo piernas (50 min)', 'Drenaje Linfático piernas 50 min', 28250),
  S('drenaje-80', 'Masajes', 'Drenaje Linfático (80 min)', 'Drenaje Linfático 80 min', 39500),
  S('localizado-25', 'Masajes', 'Masaje Localizado (25 min)', 'Masaje Localizado 25 min', 16950),
  S('shiatsu-50', 'Masajes', 'Shiatsu (50 min)', 'Shiatsu 50 min', 33900),
  S('acupresion-25', 'Masajes', 'Acupresión (25 min)', 'Acupresión 25 min', 16950),
  S('reflexologia-25', 'Masajes', 'Reflexología Podal (25 min)', 'Reflexología Podal 25 min', 16950),
  S('cuatro-manos-50', 'Masajes', 'Masaje a 4 manos (50 min)', 'Masaje a 4 manos 50 min', 75000),
  S('cuatro-manos-80', 'Masajes', 'Masaje a 4 manos (80 min)', 'Masaje a 4 manos 80 min', 90000),
  S('parejas-50', 'Masajes', 'Masaje en parejas (50 min)', 'Masaje en parejas 50 min', 50000),
  S('parejas-80', 'Masajes', 'Masaje en parejas (80 min)', 'Masaje en parejas 80 min', 75000),
  S('limpieza', 'Faciales', 'Limpieza Profunda', 'Limpieza Facial Profunda', 25000),
  S('acne', 'Faciales', 'Facial Control Acné', 'Facial Control Acné', 25000),
  S('bioage', 'Faciales', 'Facial Rejuvenecedor Bioage', 'Facial Rejuvenecedor Bioage', 35000),
  S('hilos-seda', 'Faciales', 'Hidratación Profunda "Hilos de Seda"', 'Hidratación "Hilos de Seda"', 25000),
  S('despigmentante', 'Faciales', 'Despigmentante Avanzado', 'Despigmentante Avanzado', 35000),
  S('peeling-t35p', 'Faciales', 'Peeling Alta Gama Regenerador (T35P)', 'Peeling Regenerador T35P', 40000),
  S('peeling-antioxidante', 'Faciales', 'Peeling Antioxidante e Iluminador', 'Peeling Antioxidante', 25000),
  S('lifting', 'Faciales', 'Lifting Facial Sin Cirugía', 'Lifting Facial Sin Cirugía', 25000),
  S('paquete-1', 'Paquetes', 'Paquete 1: Relajación Total & Facial Profundo (2 h)', 'Paquete Relajación Total & Facial', 60000),
  S('paquete-2', 'Paquetes', 'Paquete 2: Reductivo (2 h)', 'Paquete Reductivo', 75000),
  S('paquete-3', 'Paquetes', 'Paquete 3: Relajación Profunda & Acupresión (90 min)', 'Paquete Relajación & Acupresión', 50000),
  S('paquete-4', 'Paquetes', 'Paquete 4: Masaje Localizado & Yoga Facial (80 min)', 'Paquete Localizado & Yoga Facial', 45000),
];

export const POR_ID = Object.fromEntries(CATALOGO.map((s) => [s.id, s]));

export const MAX_SERVICIOS = 3; // en la tarjeta solo cabe una línea de servicios
export const VIGENCIA_MESES = 6;

export const SINPE = { numero: '6463-1733', titular: 'Yanay Enriquez Aguilar' };
export const SPA = {
  nombre: 'Hands and Paradise Spa',
  whatsapp: '50660051314',
  correo: 'handsandparadise94@gmail.com',
  web: 'https://handsandparadisespa.com',
  direccion: 'La Sabana Oeste, Rohrmoser, San José (1 cuadra de Teletica)',
};

export const colones = (n) => '₡' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
