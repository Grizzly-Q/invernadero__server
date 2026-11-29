# Configuración y riego automático

Un bloque por invernadero: humedad mínima, duración y activación. El servidor usa el sensor `HumedadSuelo` en `%` del controlador del invernadero. No admite programación por horario o intervalo en esta versión.

## Consultar configuración

`GET /greenhouses/{id}/irrigation/automatic`

Requiere JWT humano y pertenencia ADMIN u OPERATOR. Respuesta 200:

```json
{
  "greenhouseId": "2",
  "operationMode": "Manual",
  "configuration": {
    "id": "1",
    "humidityThreshold": 20,
    "durationMinutes": 5,
    "enabled": false,
    "armed": true
  }
}
```

Si todavía no existe un bloque por humedad, `configuration` es `null`. Consultar no crea registros. `armed` indica si el disparador está preparado para un próximo descenso de humedad.

## Guardar configuración

`PUT /greenhouses/{id}/irrigation/automatic`

Requiere ADMIN. Siempre crea o edita el primer registro de ese invernadero; conserva su ID. Cuerpo completo:

```json
{
  "humidityThreshold": 20,
  "durationMinutes": 5,
  "enabled": false
}
```

- `humidityThreshold`: número de 0 a 100, hasta dos decimales.
- `durationMinutes`: entero de 1 a 30.
- `enabled`: booleano. `true` activa la configuración y pone el invernadero en `Automatico`; `false` la desactiva y lo pone en `Manual`.

Respuesta 200 con la misma estructura de consulta. Activar exige invernadero activo, controlador habilitado y sensor de suelo en %. No exige conexión en ese instante; el primer ciclo requiere una conexión y una lectura nuevas. Si hay un riego abierto o incierto, se debe confirmar su parada antes de editar. Si hay otro perfil histórico activo, la operación se rechaza en vez de reemplazarlo silenciosamente. Esta API no crea perfiles adicionales.

## Disparo y confirmación

Una lectura válida **menor** al mínimo dispara un ciclo si el motor está armado. Igualar el mínimo no lo dispara. Se aceptan lecturas nuevas, ordenadas, medidas en los últimos 60 segundos y como máximo 5 segundos en el futuro. Lecturas sin reloj, atrasadas, repetidas o de otros tipos no inician riegos.

El servidor mantiene el monitoreo del suelo aunque no haya usuarios mirando la aplicación; también evalúa las mediciones HTTP nuevas después de confirmar su guardado. Las muestras rápidas no se guardan individualmente. Compartir una medición entre ambos canales no duplica el ciclo.

Al disparar, el motor queda desarmado. Para rearmarse necesita una lectura igual o superior al mínimo, sin riego abierto y después de 60 segundos de espera desde el fin del último riego. Si la humedad permanece baja, no riega indefinidamente. Editar o alternar `enabled` no reinicia este bloqueo. El estado persiste al reiniciar el servidor. Sin conexión no se encolan órdenes para enviarlas más tarde.

El ciclo comparte la exclusión, duración máxima y protocolo confirmado del [riego manual](riego-manual.md). El historial identifica `mode: Automatico`, la configuración utilizada y `user: null`. Los estados son `Solicitado`, `EnEjecucion`, `Finalizado`, `Cancelado`, `Rechazado` y `Desconocido`. Ningún fallo o plazo por sí solo se presenta como finalización confirmada.

## Consultar una ejecución y detenerla

- `GET /greenhouses/{id}/irrigation/automatic/executions/{executionId}`: ADMIN, respuesta 200.
- `POST /greenhouses/{id}/irrigation/automatic/executions/{executionId}/stop`: ADMIN, sin cuerpo, respuesta 202. Solicita apagado; el resultado final depende de la confirmación del ESP32.

Ambos devuelven `id`, `greenhouseId`, `requestId`, `status` y `durationMinutes`, como en el contrato manual. Los IDs de ejecuciones se obtienen del historial de riegos del invernadero. No hay un endpoint para forzar manualmente un ciclo automático.

Errores: 400 para parámetros inválidos; 401 sin sesión; 403 sin pertenencia o rol; 404 para recursos inexistentes; 409 si hay otra operación abierta, un perfil incompatible o faltan condiciones para activar; 503 al solicitar parada sin conexión vigente.

Requiere la migración 14, el servidor actualizado y firmware compatible con `mode: Automatico`. La configuración no implementa un interbloqueo por nivel de agua o caudal. No se crea ni activa un umbral predeterminado en producción: debe guardarlo explícitamente un administrador.

Publicado el 29 de noviembre de 2026: migración 14 aplicada, Worker `6ccd42aa-4a49-42bb-b292-cca6494c4864` e instancia de contenedor versión 16. Se verificaron consulta autenticada 200, validación 400 y aislamiento de invernadero ajeno 403, sin guardar ni activar una regla de producción.
