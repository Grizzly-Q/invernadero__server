# Sensores de un invernadero

`GET /greenhouses/{id}/sensors`

Lista los sensores del controlador de un invernadero. Requiere JWT de usuario y pertenencia al invernadero como `ADMIN` u `OPERATOR`.

```http
GET /greenhouses/1/sensors
Authorization: Bearer <JWT-usuario>
```

`id` es el identificador positivo del invernadero. No hay parámetros de consulta.

## Respuesta `200 OK`

```json
{
  "greenhouseId": "1",
  "controllerId": "7",
  "items": [
    {
      "id": "9",
      "controllerId": "7",
      "type": "HumedadSuelo",
      "unit": "%",
      "connectionStatus": "Conectado"
    }
  ]
}
```

- Los identificadores son cadenas. Usa `items[].id` para consultar el [historial del sensor](historial-mediciones.md).
- `type` puede ser `HumedadAmbiental`, `HumedadSuelo`, `NivelAgua` o `Temperatura`; `unit` es la unidad registrada.
- `connectionStatus` es `Conectado` o `Desconectado`. La consulta funciona aunque el equipo esté inactivo o desconectado.
- Si no existe controlador, `controllerId` es `null` e `items` es `[]`. Si existe controlador sin sensores, se devuelve su identificador e `items: []`.

## Errores

| Código | Motivo |
| --- | --- |
| `400` | Identificador inválido. |
| `401` | JWT ausente o inválido, o sesión no vigente. |
| `403` | El usuario no tiene una pertenencia autorizada, incluso si el invernadero no existe. |
| `404` | No se encuentra el invernadero después de comprobar la pertenencia. |
