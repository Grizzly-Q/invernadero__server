# Riego manual

Requiere JWT humano y rol ADMIN del invernadero propietario del controlador. El invernadero debe estar activo en modo `Manual`, el controlador habilitado y el ESP32 conectado. Requiere aplicar la migración `1792771200013-RiegoManualConfirmado` y cargar el firmware compatible. La migración y el servidor se publicaron en Cloudflare el 29 de noviembre de 2026. El firmware compatible debe cargarse en la placa para ejecutar las órdenes.

## Iniciar

`POST /controllers/{id}/irrigation/manual`

```json
{
  "requestId": "3d819f26-6ef5-4a19-9fa6-eb8120a6f902",
  "durationMinutes": 5
}
```

`requestId` debe ser UUID v4 nuevo para cada operación. Repetir la misma solicitud devuelve la operación existente sin enviar otro encendido. Cambiar usuario o duración con el mismo UUID devuelve 409. Duración: entero JSON entre 1 y 30 minutos.

Respuesta **202 Accepted**, que no confirma que la salida ya esté encendida:

```json
{
  "id": "12",
  "greenhouseId": "2",
  "requestId": "3d819f26-6ef5-4a19-9fa6-eb8120a6f902",
  "status": "Solicitado",
  "durationMinutes": 5
}
```

El estado puede haber avanzado cuando se recibe la respuesta. Hay una sola operación abierta por invernadero, incluidos los resultados inciertos.

## Consultar y detener

- `GET /controllers/{id}/irrigation/manual/{executionId}`: 200 con el mismo cuerpo de estado.
- `POST /controllers/{id}/irrigation/manual/{executionId}/stop`: sin cuerpo; 202 con el estado actual. La parada solo cierra el historial después de la confirmación del ESP32.

| Estado | Significado |
| --- | --- |
| `Solicitado` | Se persistió la solicitud; falta confirmación del equipo. |
| `EnEjecucion` | El equipo confirmó la activación de la salida, no el caudal. |
| `Finalizado` | El equipo informó apagado por temporizador. |
| `Cancelado` | El equipo confirmó apagado anticipado o una parada de reconciliación. |
| `Rechazado` | El equipo rechazó el inicio; no se presenta como riego realizado. |
| `Desconocido` | Se perdió conexión, reinició el servidor o faltó confirmación. No permite otro inicio hasta reconciliar mediante parada. |

Al consultar se marca como desconocida una solicitud sin confirmación por más de 10 segundos o un riego que excedió su duración prevista en más de 10 segundos sin confirmar el fin. Nunca se reenvía automáticamente un encendido. La orden inicial vence en cuatro segundos.

Cuando el ESP32 vuelve a conectarse y existe un riego manual `Desconocido`, el servidor solicita su parada hasta tres veces, con tres segundos entre intentos. Solo una confirmación del equipo cierra la ejecución; si no llega, permanece `Desconocido`. Esta reconciliación puede apagar una bomba que siguiera encendida y no consulta su estado físico.

Las operaciones aparecen en el [historial de riegos](historial-riegos.md). En solicitudes pendientes, `startedAt` representa la solicitud; se actualiza al recibir confirmación de inicio. Para operaciones nuevas, inicio y fin se registran como hora UTC de recepción en el servidor, sin zona en la columna histórica. La duración calculada entre esas fechas incluye las diferencias de entrega de red; no es una medición de caudal ni del tiempo físico exacto. Los rechazados devuelven duración `null`.

Errores: 400 para parámetros inválidos; 401 sin sesión; 403 sin ADMIN; 404 si no existe controlador u operación; 409 para conflicto de UUID, otra operación abierta o estado no habilitado; 503 si no se dispone de conexión vigente. Un fallo después de persistir puede dejar una operación incierta: reutilizar el mismo UUID para consultarla mediante el inicio idempotente, sin crear un UUID nuevo para reintentar el encendido.
