# Publicación y restauración de las fases 1 y 2

No se publica con el sitio (`dev/` está en `.vercelignore`). Requiere la autorización expresa del propietario.

- Rama a publicar: `mejoras-fase-2` (contiene las fases 1 y 2).
- Punto de restauración: `b3fc937` (producción actual, `main`).
- No hay migraciones ni cambios de variables de entorno.

## 1. Antes de publicar
1. Revisar la Preview de `mejoras-fase-2` y dar la autorización expresa.
2. Comprobar que `main` sigue en `b3fc937`. Si cambió, parar y revisar.
3. En Vercel > Deployments, localizar el despliegue de producción actual (`b3fc937`) y dejarlo a mano.
4. Elegir un horario de poca actividad, con alguien disponible durante una hora.

## 2. Publicar
```
git fetch origin
git switch -C publicar-fases origin/main
git merge --no-ff origin/mejoras-fase-2 -m "Publica las fases 1 y 2"
git diff --stat origin/mejoras-fase-2      # debe salir vacío
git push origin publicar-fases:main
```
Vercel despliega `main` en producción. Esperar a «Ready».

## 3. Comprobar (sin comprar)
- Las cuatro páginas públicas y el panel abren, en celular y computadora.
- `/api/certificados/catalogo`: `vigenciaMeses` 3, `deportivo-50` a 33900, `tarjeta.disponible` true y `tarjeta.prueba` false.
- Las tarjetas de regalo muestran 3 meses, una misma visita y el recargo del 30%; no aparece «Modo de prueba».
- Panel: la versión es la nueva, el entorno es production, y un certificado anterior conserva su vencimiento.
- Vercel > Logs: sin errores en `/api/webhooks/onvo`, `/api/pagos/*` ni `/api/certificados/*`.
- Con la primera venta real: llegó el correo, el código empieza por `HP-` y vence a los tres meses.

## 4. Cuándo restaurar
Si no se puede comprar, un pago confirmado no emite su tarjeta, fallan los avisos de ONVO, un importe es incorrecto,
cambia un vencimiento anterior o el panel no abre.

## 5. Restaurar
1. Vercel > Deployments > despliegue de `b3fc937` > **Instant Rollback**. No toca la base de datos ni las variables.
2. Comprobar las páginas, el catálogo y el panel. No borrar ni editar pedidos.
3. En el panel, usar «Verificar pago con ONVO» en los pagos en línea que hayan quedado pendientes.
4. Dejar Git igual que producción:
```
git fetch origin
git switch -C restaurar origin/main
git revert -m 1 <commit de la publicación>
git diff --stat b3fc937                    # debe salir vacío
git push origin restaurar:main
```
5. Después de un Instant Rollback, Vercel deja de asignar los despliegues nuevos a producción: para volver a publicar hay que
   promoverlos a mano o deshacer el rollback.

## 6. Qué pasa con los pedidos creados con la versión nueva si se restaura
Ensayado en local con datos ficticios:
- Los certificados emitidos conservan código, importe y tres meses, y se pueden canjear.
- Los pedidos pendientes conservan su importe, pero si se confirman con la versión anterior reciben seis meses.
- Los correos y PDF reenviados desde la versión anterior no incluyen las condiciones nuevas.
