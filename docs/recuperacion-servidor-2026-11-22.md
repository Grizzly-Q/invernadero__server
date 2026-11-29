# Recuperación del servidor — 22 de noviembre de 2026

La API publicada en https://invernadero-api.jair77253.workers.dev volvió a responder HTTP 200. El error de puerto era consecuencia de una conexión Supabase obsoleta: el proceso finalizaba tras recibir `tenant/user ... not found`, antes de abrir el puerto 3000.

Se habilitaron los registros del Worker y del contenedor reutilizando la imagen publicada, se actualizó el secreto DATABASE_URL con la conexión local verificada y se aplicaron las diez migraciones pendientes en una transacción sobre la base inicial vacía. Los valores secretos no se incorporan al repositorio.

## Datos recuperados

Del respaldo local del 23 de octubre se restauraron 2 controladores, 6 sensores y 18 mediciones, conservando sus identificadores. Las fechas históricas se migraron según America/Lima. Se reconstruyeron los dos invernaderos de referencia y las dos cuentas administrativas cuyas credenciales seguían guardadas localmente. Cada cuenta administra únicamente su propio invernadero.

La recuperación es parcial: el respaldo no incluye dimensiones de invernaderos, otras cuentas, configuraciones de riego, notificaciones ni credenciales de equipos. Los invernaderos tienen dimensiones provisionales de 1 × 1 y su descripción lo indica expresamente. Revisarlas antes de utilizarlas como datos reales.

Los equipos permanecen desactivados y desconectados. Para recibir telemetría nueva se deben emitir credenciales desde la cuenta administradora, configurarlas en el firmware y activar el controlador. No se recuperaron secretos de dispositivos ni se verificó hardware físico.

## Verificaciones realizadas en la API pública

- Ruta raíz: HTTP 200.
- Rutas protegidas sin sesión: HTTP 401.
- Inicio de sesión y acceso a miembros, controlador y tres sensores por invernadero: correctos.
- Acceso de cada cuenta al invernadero ajeno: HTTP 403.
- Historial: nueve mediciones por invernadero, dieciocho en total.
- Registro con correo existente: HTTP 409, sin crear cuentas adicionales.
- CORS para React en http://localhost:5173 y cookie Secure, HttpOnly y SameSite=None: correctos.
- Renovación rotatoria y cierre de sesión con revocación de acceso: correctos.

Se conservó la imagen de contenedor existente. Esta intervención no publicó cambios pendientes del código NestJS ni creó commits. La configuración local de Wrangler ahora habilita workers.dev y observabilidad; las vistas previas permanecen deshabilitadas.
