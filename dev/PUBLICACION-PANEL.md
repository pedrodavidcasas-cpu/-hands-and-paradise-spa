# Publicación y restauración del panel administrativo

No se publica con el sitio (`dev/`). Requiere la autorización expresa del propietario. Sigue los pasos de `PUBLICACION.md` con estos cambios:

- Rama a publicar: `mejoras-panel-administrativo`.
- **Punto de restauración: `891cc97`** (producción el 25/12/2026).
- Sin migraciones ni cambios de variables. Los pedidos existentes no se tocan hasta que alguien los archive.

## Qué se guarda
- En el pedido: `archivado` (`en`, `motivo`; solo mientras está archivado) y `historialArchivo` (máximo 20 entradas).
- En cada pedido SINPE nuevo: `avisoSpa`, el resultado del correo de aviso al spa (aceptado por Resend, fallido o
  incierto). Los pedidos anteriores no lo tienen y no se tocan. La versión `891cc97` lo ignora.
- En Upstash: un índice nuevo, `cert:archivados` (fecha de archivado → número de pedido). El índice `cert:pedidos` sigue
  teniendo todos los pedidos; al volver un pedido a la lista solo se actualiza su posición.

## Comprobar después de publicar (sin comprar ni tocar pedidos)
- El panel abre en «Por confirmar»; «Archivados» está vacío la primera vez.
- «Estado de pagos en línea» muestra la versión nueva y el entorno Producción en los detalles.
- Las ventas del mes son las mismas que antes de publicar.
- Con el primer pedido SINPE real: llega «🔔 Nuevo pedido SINPE pendiente de verificación» y su botón abre el panel.

## Si se restaura `891cc97`
- Los archivados vuelven a verse en la lista como cancelados o fallidos: no se pierde nada.
- Las marcas quedan guardadas. Al volver a publicar esta versión, los pedidos que recibieron un pago mientras tanto salen
  solos de «Archivados» en cuanto se abre la pestaña: conviene abrirla ese mismo día.
