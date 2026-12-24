/*
 * Reserva previa de las tarjetas de regalo: textos y enlace de WhatsApp compartidos entre la
 * página de compra (navegador), los correos y el certificado (servidor), para que digan lo mismo.
 */
export const WHATSAPP = '50660051314';

export const enlaceWhatsApp = (texto) => `https://wa.me/${WHATSAPP}?text=${encodeURIComponent(texto)}`;

// Mensaje para reservar con el código de la tarjeta: solo para los correos de entrega. La página de
// pago usa RESERVA[idioma].mensaje, porque la consulta pública del pago nunca devuelve el código.
export const mensajeReserva = (idioma, codigo) => RESERVA[idioma].mensaje + (codigo ? RESERVA[idioma].conCodigo(codigo) : '');

export const RESERVA = {
  es: {
    mensaje: '¡Hola! Tengo una tarjeta de regalo de Hands and Paradise Spa y me gustaría consultar la disponibilidad para reservar mi cita.',
    conCodigo: (codigo) => ` Mi código de tarjeta es: ${codigo}.`,
    boton: 'Consultar disponibilidad y reservar por WhatsApp',
    condicion: 'Reserva previa obligatoria. Sujeto a disponibilidad.',
  },
  en: {
    mensaje: 'Hi! I have a Hands and Paradise Spa gift card and I’d like to check availability to book my appointment.',
    conCodigo: (codigo) => ` My gift card code is: ${codigo}.`,
    boton: 'Check availability and book on WhatsApp',
    condicion: 'Advance booking required. Subject to availability.',
  },
};
