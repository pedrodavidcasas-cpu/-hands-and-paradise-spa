import { WHATSAPP } from '../../certificados/js/reserva.mjs';

// Servicios que se pueden regalar, con los mismos nombres y precios de la web
// (index.html, sección #servicios y #paquetes). Si cambia un precio en la web,
// cámbialo también aquí: el servidor cobra SIEMPRE con esta lista, nunca con
// lo que mande el navegador.
const CAT_EN = { Masajes: 'Massages', Faciales: 'Facials', Paquetes: 'Packages' };
const S = (id, categoria, nombre, corto, precio, name, short) => ({ id, categoria, nombre, corto, precio, en: { categoria: CAT_EN[categoria], nombre: name, corto: short } });

// Devuelve el servicio con los textos en el idioma pedido ('es' o 'en').
export const enIdioma = (s, idioma) => (idioma === 'en' ? { ...s, ...s.en, en: undefined } : { ...s, en: undefined });

export const CATALOGO = [
  S('cubano-50', 'Masajes', 'Masaje Cubano con Ron (50 min)', 'Masaje Cubano con Ron', 33900, "Cuban Rum Massage (50 min)", "Cuban Rum Massage"),
  S('relajante-50', 'Masajes', 'Masaje Relajante (50 min)', 'Masaje Relajante 50 min', 28250, "Relaxing Massage (50 min)", "Relaxing Massage 50 min"),
  S('relajante-80', 'Masajes', 'Masaje Relajante (80 min)', 'Masaje Relajante 80 min', 39500, "Relaxing Massage (80 min)", "Relaxing Massage 80 min"),
  S('terapeutico-50', 'Masajes', 'Masaje Terapéutico (50 min)', 'Masaje Terapéutico 50 min', 33900, "Therapeutic Massage (50 min)", "Therapeutic Massage 50 min"),
  S('terapeutico-80', 'Masajes', 'Terapéutico con Estiramientos (80 min)', 'Terapéutico con Estiramientos 80 min', 50850, "Therapeutic Massage & Stretching (80 min)", "Therapeutic & Stretching 80 min"),
  S('deportivo-50', 'Masajes', 'Masaje Deportivo de Descargas (50 min)', 'Masaje Deportivo 50 min', 33950, "Sports Recovery Massage (50 min)", "Sports Recovery Massage 50 min"),
  S('deportivo-80', 'Masajes', 'Deportivo Descargas y Estiramientos (80 min)', 'Deportivo con Estiramientos 80 min', 50850, "Sports Recovery & Stretching (80 min)", "Sports Recovery & Stretching 80 min"),
  S('descontracturante-50', 'Masajes', 'Masaje Descontracturante (50 min)', 'Masaje Descontracturante 50 min', 33900, "Deep Tissue Massage (50 min)", "Deep Tissue Massage 50 min"),
  S('descontracturante-80', 'Masajes', 'Masaje Descontracturante (80 min)', 'Masaje Descontracturante 80 min', 45200, "Deep Tissue Massage (80 min)", "Deep Tissue Massage 80 min"),
  S('piedras-50', 'Masajes', 'Masaje con Piedras Calientes (50 min)', 'Piedras Calientes 50 min', 28250, "Hot Stone Massage (50 min)", "Hot Stone Massage 50 min"),
  S('piedras-80', 'Masajes', 'Masaje con Piedras Calientes (80 min)', 'Piedras Calientes 80 min', 39500, "Hot Stone Massage (80 min)", "Hot Stone Massage 80 min"),
  S('ventosas-50', 'Masajes', 'Masaje con Ventosas (50 min)', 'Masaje con Ventosas 50 min', 28250, "Cupping Massage (50 min)", "Cupping Massage 50 min"),
  S('ventosas-80', 'Masajes', 'Masaje con Ventosas (80 min)', 'Masaje con Ventosas 80 min', 39500, "Cupping Massage (80 min)", "Cupping Massage 80 min"),
  S('drenaje-50', 'Masajes', 'Drenaje Linfático, solo piernas (50 min)', 'Drenaje Linfático piernas 50 min', 28250, "Lymphatic Drainage, legs only (50 min)", "Lymphatic Drainage legs 50 min"),
  S('drenaje-80', 'Masajes', 'Drenaje Linfático (80 min)', 'Drenaje Linfático 80 min', 39500, "Lymphatic Drainage (80 min)", "Lymphatic Drainage 80 min"),
  S('localizado-25', 'Masajes', 'Masaje Localizado (25 min)', 'Masaje Localizado 25 min', 16950, "Targeted Massage (25 min)", "Targeted Massage 25 min"),
  S('shiatsu-50', 'Masajes', 'Shiatsu (50 min)', 'Shiatsu 50 min', 33900, "Shiatsu (50 min)", "Shiatsu 50 min"),
  S('acupresion-25', 'Masajes', 'Acupresión (25 min)', 'Acupresión 25 min', 16950, "Acupressure (25 min)", "Acupressure 25 min"),
  S('reflexologia-25', 'Masajes', 'Reflexología Podal (25 min)', 'Reflexología Podal 25 min', 16950, "Foot Reflexology (25 min)", "Foot Reflexology 25 min"),
  S('cuatro-manos-50', 'Masajes', 'Masaje a 4 manos (50 min)', 'Masaje a 4 manos 50 min', 75000, "Four-Hands Massage (50 min)", "Four-Hands Massage 50 min"),
  S('cuatro-manos-80', 'Masajes', 'Masaje a 4 manos (80 min)', 'Masaje a 4 manos 80 min', 90000, "Four-Hands Massage (80 min)", "Four-Hands Massage 80 min"),
  S('parejas-50', 'Masajes', 'Masaje en parejas (50 min)', 'Masaje en parejas 50 min', 50000, "Couples Massage (50 min)", "Couples Massage 50 min"),
  S('parejas-80', 'Masajes', 'Masaje en parejas (80 min)', 'Masaje en parejas 80 min', 75000, "Couples Massage (80 min)", "Couples Massage 80 min"),
  S('limpieza', 'Faciales', 'Limpieza Profunda', 'Limpieza Facial Profunda', 25000, "Deep Cleansing Facial", "Deep Cleansing Facial"),
  S('acne', 'Faciales', 'Facial Control Acné', 'Facial Control Acné', 25000, "Acne Control Facial", "Acne Control Facial"),
  S('bioage', 'Faciales', 'Facial Rejuvenecedor Bioage', 'Facial Rejuvenecedor Bioage', 35000, "Bioage Rejuvenating Facial", "Bioage Rejuvenating Facial"),
  S('hilos-seda', 'Faciales', 'Hidratación Profunda "Hilos de Seda"', 'Hidratación "Hilos de Seda"', 25000, "\"Silk Threads\" Deep Hydration Facial", "\"Silk Threads\" Hydration Facial"),
  S('despigmentante', 'Faciales', 'Despigmentante Avanzado', 'Despigmentante Avanzado', 35000, "Advanced Depigmenting Facial", "Advanced Depigmenting Facial"),
  S('peeling-t35p', 'Faciales', 'Peeling Alta Gama Regenerador (T35P)', 'Peeling Regenerador T35P', 40000, "Premium Regenerating Peel (T35P)", "Premium Regenerating Peel"),
  S('peeling-antioxidante', 'Faciales', 'Peeling Antioxidante e Iluminador', 'Peeling Antioxidante', 25000, "Antioxidant Brightening Peel", "Antioxidant Brightening Peel"),
  S('lifting', 'Faciales', 'Lifting Facial Sin Cirugía', 'Lifting Facial Sin Cirugía', 25000, "Non-Surgical Facial Lift", "Non-Surgical Facial Lift"),
  S('paquete-1', 'Paquetes', 'Paquete 1: Relajación Total & Facial Profundo (2 h)', 'Paquete Relajación Total & Facial', 60000, "Package 1: Total Relaxation & Deep Facial (2 h)", "Total Relaxation & Facial Package"),
  S('paquete-2', 'Paquetes', 'Paquete 2: Reductivo (2 h)', 'Paquete Reductivo', 75000, "Package 2: Slimming (2 h)", "Slimming Package"),
  S('paquete-3', 'Paquetes', 'Paquete 3: Relajación Profunda & Acupresión (90 min)', 'Paquete Relajación & Acupresión', 50000, "Package 3: Deep Relaxation & Acupressure (90 min)", "Deep Relaxation & Acupressure Package"),
  S('paquete-4', 'Paquetes', 'Paquete 4: Masaje Localizado & Yoga Facial (80 min)', 'Paquete Localizado & Yoga Facial', 45000, "Package 4: Localized Massage & Facial Yoga (80 min)", "Localized Massage & Facial Yoga Package"),
];

export const POR_ID = Object.fromEntries(CATALOGO.map((s) => [s.id, s]));

export const MAX_SERVICIOS = 3; // en la tarjeta solo cabe una línea de servicios
export const VIGENCIA_MESES = 6;

export const SINPE = { numero: '6463-1733', titular: 'Yanay Enriquez Aguilar' };
export const SPA = {
  nombre: 'Hands and Paradise Spa',
  whatsapp: WHATSAPP,
  correo: 'handsandparadise94@gmail.com',
  web: 'https://handsandparadisespa.com',
  direccion: 'La Sabana Oeste, Rohrmoser, San José (1 cuadra de Teletica)',
};

export const colones = (n) => '₡' + String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
