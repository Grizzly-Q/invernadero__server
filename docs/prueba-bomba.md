# Prueba manual de bomba

Este cambio agrega una prueba de salida de tres segundos. No requiere migraciones ni variables de entorno nuevas. Hay que desplegar el servidor actualizado y cargar el firmware actualizado en el ESP32; el firmware anterior no entiende estas órdenes.

Servidor desplegado el 24 de noviembre de 2026 en `https://invernadero-api.jair77253.workers.dev`, versión Worker `93383007-8f6b-4b8d-bd79-d6991d2d6a7c` e instancia de contenedor versión 12. Se verificaron arranque e inicio de sesión HTTP 200 y ambas rutas nuevas: 401 sin autenticación y 400 con identificador inválido autenticado. No se enviaron órdenes a equipos reales durante la verificación. Sigue pendiente configurar y cargar el firmware en la placa.

## Preparar la placa

La función permanece deshabilitada en `esp32_monitoring/bomba_config.h`. Confirmar físicamente el GPIO conectado a IN del relé y si se activa con LOW o HIGH. Con la bomba desconectada, verificar el estado apagado del relé al arrancar y al reiniciar. Después configurar `PUMP_RELAY_PIN`, `PUMP_ACTIVE_LEVEL` y finalmente `PUMP_TEST_ENABLED = true`. No basta con asumir GPIO23 por la documentación anterior. No conectar la alimentación de la bomba a un GPIO.

El ESP32 programa un temporizador de ESP-IDF de tres segundos que no depende de las esperas del bucle de red. También solicita apagado al detectar pérdida de Wi-Fi/WebSocket. Un reinicio debe dejar la salida apagada, pero el estado eléctrico durante el arranque depende del módulo y del cableado, y debe comprobarse físicamente.

Esta prueba manual no implementa riego automático, interbloqueo por nivel de agua, medición de corriente ni sensor de caudal. Realizarla supervisada, con agua y condiciones adecuadas para la bomba; el software no detecta trabajo en seco ni un relé pegado.

## Llamar desde Postman o React

Usar el access token de un administrador del invernadero del controlador. Sustituir `3` por el identificador real del equipo conectado.

```http
POST /controllers/3/pump/test
Authorization: Bearer ACCESS_TOKEN
```

No lleva cuerpo. Una confirmación válida produce HTTP 200 con `requestId`, `state: "on"` y `durationSeconds: 3`. Confirma la salida indicada por el ESP32, no que haya caudal. El temporizador apaga la salida localmente; esta respuesta no es una confirmación posterior del apagado.

Para detenerla antes:

```http
POST /controllers/3/pump/stop
Authorization: Bearer ACCESS_TOKEN
```

La confirmación devuelve `state: "off"` y `durationSeconds: 0`. El apagado tiene prioridad sobre una espera de encendido. Ninguna orden se reintenta automáticamente ni se encola para equipos desconectados. Se impide repetir el encendido durante 15 segundos desde la última orden.

Errores: 401 sin sesión, 403 sin ADMIN del invernadero, 409 por prueba reciente o rechazo del firmware, 503 sin conexión vigente, 504 si no llega confirmación en cinco segundos. Un 503/504 después del envío deja el estado físico desconocido; comprobar la placa y no repetir automáticamente.

## Protocolo ESP32

El canal autenticado `/controllers/socket` recibe `pump.test` o `pump.stop`, con UUID `requestId`, `durationSeconds` (3 o 0) y `expiresAt` (Unix en milisegundos). Para encender, la placa exige hora sincronizada, vencimiento cercano y futuro, duración fija, configuración válida y ausencia de una prueba en curso. Rechaza repetir el último identificador de encendido. El apagado no exige vigencia temporal.

Responde `pump.ack` con el mismo `requestId`, `accepted` booleano y `state` igual a `on`, `off` o `rejected`. Si no logra enviar la confirmación, apaga la salida. El servidor solo acepta la respuesta del controlador y conexión autenticados que recibió la orden.

## Validación pendiente de hardware

Comprobar primero sin bomba conectada: rechazo cuando está deshabilitado, conmutación y retorno a apagado en tres segundos, apagado manual, pérdida de red y reinicio. Después probar con la bomba supervisada. Las pruebas del servidor no sustituyen compilar y cargar el firmware ni observar el funcionamiento físico.
