# Despliegue local en Cloudflare

## Publicación del 28 de noviembre de 2026

Se publicó el código local con historiales, entidades TypeORM, suscripciones internas y prueba manual de bomba en `invernadero-api`. Versión Worker: `c6ea395a-0012-4434-8506-5a75834b6e71`; contenedor: versión 13, imagen `sha256:2a661dd35e2a13851649c9186048aaed6bb95345d73d98ba1390db7cf7ae5888`.

La compilación, 145 pruebas unitarias y la comprobación de tipos de Cloudflare pasaron. La base configurada no tenía migraciones pendientes. Se verificaron la instancia nueva activa, HTTP 200 en la raíz y HTTP 401 sin autenticación en ambos historiales. No se probaron las alertas de extremo a extremo ni se accionaron equipos físicos.

Este procedimiento construye la imagen con Docker Desktop en Windows y publica el servidor en el Worker existente `invernadero-api`. No cambia su dominio ni sustituye las credenciales configuradas en Cloudflare.

## Preparación

- Abrir Docker Desktop y esperar a que su motor Linux esté disponible.
- Usar la carpeta del servidor, Node.js y las dependencias del proyecto.
- Conservar `DATABASE_URL` en el entorno o en `.env`, excluido de Git. Comprobar que corresponde a la base que se quiere actualizar; no copiarla a mensajes, comandos compartidos o documentación.
- La cuenta de Wrangler debe tener permiso para desplegar este Worker y sus contenedores.

```powershell
docker version
npx wrangler whoami
```

Si Wrangler no tiene sesión, ejecutar `npx wrangler login` y completar el inicio de sesión en el navegador. Nunca publicar sus archivos de credenciales.

## Verificación y migraciones

Antes de actualizar Git, ejecutar `git status --short`: resolver o guardar los cambios locales propios antes de cambiar de rama. Con el árbol limpio:

```powershell
git switch main
git pull --ff-only origin main
npm ci
npm run cloudflare:verify
npm run lint
npm run migration:show:prod
```

`cloudflare:verify` compila el proyecto, ejecuta sus pruebas unitarias y comprueba el Worker. Detenerse si falla cualquier comprobación.

Revisar el listado y el contenido de las migraciones pendientes antes de aplicarlas. La migración `1792771200011-AdmitirTemperatura` amplía los tipos admitidos, sin convertir ni eliminar sensores o mediciones. Las migraciones se ejecutan contra la base configurada localmente y no se aplican automáticamente al desplegar el Worker.

```powershell
npm run migration:run:prod
npm run migration:show:prod
```

Si no hay migraciones pendientes, no se vuelve a modificar el esquema. La reversión de temperatura se rechaza si existen sensores de ese tipo; no borrar datos para forzarla.

## Publicación

Con Docker funcionando y las comprobaciones anteriores correctas:

```powershell
npm run cloudflare:deploy
```

Wrangler construye y sube la imagen y actualiza el Worker y su contenedor. Esperar la confirmación de finalización y conservar el identificador de versión que imprime. El Worker y el contenedor se actualizan en etapas; si el comando falla, revisar cuál alcanzó a publicarse antes de reintentar.

No usar `--containers-rollout=none` para publicar cambios de NestJS: omite la actualización del contenedor.

## Comprobación posterior

- Abrir Cloudflare, Workers & Pages, `invernadero-api`, Deployments y confirmar la versión activa.
- Comprobar que la URL HTTPS de la API responde y que las rutas privadas siguen exigiendo sesión.
- Validar desde React el login y las funciones modificadas con una cuenta autorizada.
- Si el contenedor estaba dormido o acaba de actualizarse, el primer arranque puede tardar; revisar su estado antes de repetir la publicación.

El despliegue local no desactiva Workers Builds. Si este último continúa fallando por Docker, sus nuevos intentos automáticos son independientes de la versión publicada manualmente. Pausarlo requiere una decisión aparte para el equipo; no es necesario desconectar el repositorio para desplegar desde Windows.

Referencias: [despliegue de contenedores](https://developers.cloudflare.com/containers/guides/deploy/) y [migraciones del proyecto](../src/db/migrations/README.md).
