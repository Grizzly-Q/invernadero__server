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

## Publicación de riego manual del 29 de noviembre de 2026

Migración 13 aplicada y registrada. Worker: `9bc5fbaf-7a1d-48a7-a9fc-00186e5dd384`; instancia de contenedor versión 15, imagen `sha256:08ef39f8c15970f8a481bcdcaebd8142fd28ac61e6c3bf068dd68dd61c0cbb28`. Se verificaron estado running, raíz HTTP 200 y consulta manual sin JWT HTTP 401. Las 149 pruebas unitarias, compilación y comprobación de Cloudflare pasaron. No se enviaron órdenes a equipos ni se validó hardware físico.

## Publicación de riego automático del 29 de noviembre de 2026

Migración 14 aplicada. Worker: `6ccd42aa-4a49-42bb-b292-cca6494c4864`; contenedor versión 16, imagen `sha256:1a8f12b68a8bfa6878a211a6954a10f69a366afd364417f4385ef839873c48c8`. Se verificaron consulta automática autenticada 200, cuerpo inválido 400 y acceso ajeno 403. El invernadero 2 conserva modo Manual y configuración null; no se emitieron órdenes de bomba ni se activó una regla. Pasaron 150 pruebas unitarias, integración local de ambos modos y compilación del firmware con los permisos locales habilitados.

## Integración de notificaciones y nueva publicación del 29 de noviembre de 2026

Se actualizó main al commit remoto e04ae89 y se integraron los cambios locales de riego que todavía no tenían commit. Se conservaron ambos tipos de suscripción y se unificaron las entidades de notificaciones. Los cambios previos se respaldaron en un stash antes de resolver los conflictos.

Worker: `7edf750f-f8e6-461f-914e-485eea00728b`; contenedor versión 17, imagen `sha256:bd969a190c918807e6c6755167d506b48e3427ee00fa0db57c48966dcfc23fc6`. Pasaron 153 pruebas unitarias, comprobación de Cloudflare e integraciones locales de riego manual y automático. No había migraciones pendientes.

La instancia nueva está running. La raíz devolvió 200; las rutas privadas devolvieron 401 sin JWT. Con la cuenta de prueba autorizada, notificaciones, límites del invernadero y configuración automática devolvieron 200; se cerró la sesión con 204. No se modificaron reglas ni se enviaron órdenes a equipos.
