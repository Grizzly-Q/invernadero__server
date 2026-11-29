# Pausa temporal de invernadero-api

El 28 de octubre de 2026 se desactivaron workers.dev y las direcciones de vista previa mediante `wrangler triggers deploy`. La instancia `api` se verificó como inactiva. Se conservan el Worker, su imagen, los secretos y la base de datos; no se borraron datos.

La configuración local contiene `workers_dev: false` y `preview_urls: false`. Para mantener la pausa tras nuevos despliegues automáticos, guardar también estos valores en la rama que Cloudflare despliega: un despliegue con una configuración anterior podría volver a habilitar el acceso.

## Reactivación

1. Cambiar `workers_dev` y `preview_urls` a `true` en `wrangler.jsonc`.
2. Ejecutar `npx wrangler triggers deploy` con la sesión de Cloudflare autorizada. No hace falta reconstruir la imagen para habilitar las direcciones del despliegue existente.
3. Acceder a la API; una solicitud puede volver a iniciar el contenedor.

No se programó reactivación automática ni se cambió el plan de Cloudflare. La pausa de la API no pausa otros servicios contratados ni la base de datos externa.

## Reactivación del 22 de noviembre de 2026

El servicio ya fue reactivado: workers.dev está habilitado y las vistas previas siguen deshabilitadas. Se habilitó observabilidad para el diagnóstico. La recuperación parcial y las verificaciones están documentadas en [la guía de recuperación](recuperacion-servidor-2026-11-22.md).
