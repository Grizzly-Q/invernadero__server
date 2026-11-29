# Historial de riegos

## Consultar historial

`GET /greenhouses/{id}/irrigation-history`

Devuelve las ejecuciones de riego registradas para un invernadero. Requiere un JWT de usuario y pertenencia al invernadero como `ADMIN` u `OPERATOR`.

```http
GET /greenhouses/1/irrigation-history?from=2026-01-01&to=2026-01-31&mode=Manual&page=1
Authorization: Bearer <JWT-usuario>
```

### Parámetros

| Parámetro | Ubicación | Descripción |
| --- | --- | --- |
| `id` | Ruta | Obligatorio. Identificador positivo del invernadero. |
| `from` | Consulta | Opcional. Fecha inicial `AAAA-MM-DD`, incluida. |
| `to` | Consulta | Opcional. Fecha final `AAAA-MM-DD`, incluida. |
| `mode` | Consulta | Opcional. `Manual` o `Automatico`; si se omite, incluye ambos. |
| `page` | Consulta | Opcional. Página de 1 a 10000; predeterminada: 1. |
| `limit` | Consulta | Opcional. Elementos por página, de 1 a 500; predeterminado: 10. |

Las fechas filtran por el inicio del riego. `from` y `to` se pueden usar por separado; si se envían ambos, `from` no puede ser posterior a `to`.

### Respuesta `200 OK`

```json
{
  "greenhouseId": "1",
  "filters": { "from": "2026-01-01", "to": "2026-01-31", "mode": "Manual" },
  "pagination": { "page": 1, "limit": 10, "total": "1", "hasNext": false },
  "items": [
    {
      "id": "12",
      "startedAt": "2026-01-15T10:30:00.000000",
      "endedAt": "2026-01-15T10:35:00.000000",
      "mode": "Manual",
      "status": "Finalizado",
      "durationSeconds": 300,
      "user": { "id": "550e8400-e29b-41d4-a716-446655440000", "name": "Ana" }
    }
  ]
}
```

- `filters` devuelve `null` para cada filtro omitido. `pagination.total` es una cadena; `hasNext` indica si existe otra página.
- Los elementos se ordenan por inicio descendente y, en caso de empate, por identificador descendente. Si no hay resultados, `items` es `[]` y `total` es `"0"`.
- `status` puede ser `Solicitado`, `EnEjecucion`, `Desconocido`, `Rechazado`, `Finalizado` o `Cancelado`. `endedAt` y `durationSeconds` son `null` mientras no exista hora de fin. La duración real se calcula en segundos entre inicio y fin.
- `user` contiene el UUID y nombre del usuario para un riego manual; es `null` para uno automático.
- Las fechas se devuelven sin zona horaria porque la base no la almacena. Los filtros usan esas mismas fechas de calendario; no debe suponerse que son UTC.

### Errores

| Código | Motivo |
| --- | --- |
| `400` | Identificador, filtros o paginación inválidos. |
| `401` | JWT ausente o inválido, o sesión no vigente. |
| `403` | El usuario no tiene una pertenencia autorizada, incluso si el invernadero no existe. |

**Alcance:** este endpoint solo consulta datos. El [riego manual](riego-manual.md) registra solicitudes y confirmaciones; requiere la migración 13 y el firmware compatible. Los rechazados tienen duración null. Las fechas nuevas manuales usan UTC de recepción, según ese contrato; los registros históricos conservan sus valores originales.
