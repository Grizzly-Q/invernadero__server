# Historial de mediciones de un sensor

`GET /telemetry/sensors/{sensorId}/history`

Consulta las mediciones persistidas y el resumen de un sensor. Requiere JWT de usuario y pertenencia al invernadero del sensor como `ADMIN` u `OPERATOR`.

```http
GET /telemetry/sensors/9/history?from=2026-01-01T00%3A00%3A00Z&to=2026-01-02T00%3A00%3A00Z&limit=2
Authorization: Bearer <JWT-usuario>
```

`sensorId` es el identificador positivo del sensor, obtenido del [listado de sensores](sensores-invernadero.md).

## Parámetros de consulta

| Parámetro | Descripción |
| --- | --- |
| `period` | Opcional. `day` para las últimas 24 horas (predeterminado) o `week` para los últimos siete días. |
| `from`, `to` | Alternativa a `period`. Ambos son obligatorios al usar un rango explícito; formato ISO 8601 con hora y zona. Máximo 31 días. |
| `groupBy` | `none` para lecturas individuales (predeterminado) o `hour` para grupos por hora UTC. |
| `page` | Página de 1 a 10000; predeterminada: 1. |
| `limit` | Elementos por página, de 1 a 500; predeterminado: 100. |

El rango incluye `from` y excluye `to`. No se puede combinar `period` con fechas explícitas. Codifica los parámetros como URL; por ejemplo, el signo `+` de una zona horaria debe enviarse como `%2B`.

## Respuesta `200 OK`: lecturas individuales

```json
{
  "sensor": { "id": "9", "controllerId": "7", "type": "HumedadSuelo", "unit": "%" },
  "range": { "from": "2026-01-01T00:00:00.000Z", "to": "2026-01-02T00:00:00.000Z" },
  "groupBy": "none",
  "summary": { "count": "3", "minimum": 40, "maximum": 60, "average": 50 },
  "pagination": { "page": 1, "limit": 2, "total": "3", "hasNext": true },
  "items": [
    {
      "id": "101", "readingId": "arranque-1:1", "value": 40,
      "measuredAt": "2026-01-01T00:00:00.000Z", "receivedAt": "2026-01-01T00:00:01.000Z",
      "timestamp": "2026-01-01T00:00:00.000Z"
    },
    {
      "id": "102", "readingId": "arranque-1:2", "value": 50,
      "measuredAt": null, "receivedAt": "2026-01-01T00:30:00.000Z",
      "timestamp": "2026-01-01T00:30:00.000Z"
    }
  ]
}
```

`summary` abarca todas las mediciones del rango, no solo la página. `timestamp` usa `measuredAt` o, si falta, `receivedAt`; las filas sin ninguna de las dos fechas se excluyen. Los resultados se ordenan de forma ascendente por fecha y, ante empate, por identificador.

## Respuesta `200 OK`: agrupación horaria

Con `groupBy=hour`, la estructura exterior es la misma y `items` contiene grupos, por ejemplo:

```json
{
  "sensor": { "id": "9", "controllerId": "7", "type": "HumedadSuelo", "unit": "%" },
  "range": { "from": "2026-01-01T00:00:00.000Z", "to": "2026-01-02T00:00:00.000Z" },
  "groupBy": "hour",
  "summary": { "count": "3", "minimum": 40, "maximum": 60, "average": 50 },
  "pagination": { "page": 1, "limit": 100, "total": "2", "hasNext": false },
  "items": [
    { "bucketStart": "2026-01-01T00:00:00.000Z", "count": "2", "minimum": 40, "maximum": 50, "average": 45 },
    { "bucketStart": "2026-01-01T01:00:00.000Z", "count": "1", "minimum": 60, "maximum": 60, "average": 60 }
  ]
}
```

`pagination.total` cuenta lecturas en modo `none` y grupos en modo `hour`. Los conteos son cadenas; valores y estadísticas son números. No se generan grupos para horas sin datos. Sin mediciones, `items` es `[]`, `summary.count` y `pagination.total` son `"0"`, y las demás estadísticas son `null`.

Las fechas de la respuesta están en UTC. Las páginas de solicitudes distintas pueden cambiar si llegan datos; usa fechas fijas al recorrer un período. Las muestras rápidas del monitoreo en vivo no se guardan en este historial.

## Errores

| Código | Motivo |
| --- | --- |
| `400` | Identificador, filtros, rango o paginación inválidos. |
| `401` | JWT ausente o inválido, o sesión no vigente. |
| `403` | El usuario no tiene acceso al invernadero del sensor. |
| `404` | El sensor no existe. |
