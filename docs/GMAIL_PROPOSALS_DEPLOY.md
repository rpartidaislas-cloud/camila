# Activación del correo de propuestas

La integración envía exclusivamente enlaces privados de mySmyl desde `apps@smyldesign.ai`. No lee Gmail, no envía el código de acceso y no guarda destinatario, cuerpo, token ni contenido clínico en el historial.

## Requisitos en Google Cloud

1. Habilitar Gmail API en el proyecto OAuth de SMYL.
2. Registrar como URI de redirección exacta:
   `https://rpxshsiwoxdbuevjjpfw.supabase.co/functions/v1/gmail-oauth-callback`
3. Mantener como único alcance de Gmail:
   `https://www.googleapis.com/auth/gmail.send`
4. Completar la verificación OAuth de Google antes de abrir la conexión a clínicas externas.
5. La cuenta autorizada debe ser exactamente `apps@smyldesign.ai`.

## Secretos del servidor

Configurar en Supabase, nunca en el navegador ni en archivos versionados:

- `GOOGLE_GMAIL_CLIENT_ID`
- `GOOGLE_GMAIL_CLIENT_SECRET`
- `GOOGLE_GMAIL_TOKEN_ENCRYPTION_KEY` (32 bytes aleatorios codificados en base64; independiente de Calendar)
- `GOOGLE_GMAIL_REDIRECT_URI=https://rpxshsiwoxdbuevjjpfw.supabase.co/functions/v1/gmail-oauth-callback`
- `SMYL_APP_URL=https://app.smyldesign.ai/app.html`
- `SMYL_APP_ORIGIN=https://app.smyldesign.ai`

## Orden de activación

1. Comprobar que `20261012370000_smyl_gmail_delivery.sql` ya está registrada y que existen sus tres tablas y tres funciones. En SMYL producción esta comprobación quedó aprobada el 7 de diciembre de 2026; no se reaplica.
2. Desplegar `gmail-oauth-start`, `gmail-oauth-callback`, `gmail-connection` y `gmail-send-proposal`.
3. Abrir **Mensajería → Correo** con la cuenta propietaria.
4. Conectar `apps@smyldesign.ai`.
5. Usar **Enviar prueba** y confirmar que llega a esa misma bandeja.
6. Preparar una propuesta de prueba con un paciente ficticio autorizado y comprobar que el código no aparece en el correo.

## Criterios para operar

- La pantalla debe mostrar **Listo para enviar** y una fecha de verificación.
- Un reintento con la misma clave no debe duplicar el correo.
- Una respuesta incierta debe bloquear otro intento hasta revisar la actividad.
- Desconectar debe impedir inmediatamente cualquier envío posterior.
- El aviso de privacidad publicado debe mencionar Gmail y el alcance `gmail.send`.
