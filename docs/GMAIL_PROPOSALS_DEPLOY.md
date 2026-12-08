# Activación del correo de propuestas

SMYL puede conectar varias cuentas de Google por clínica, asignarlas a sucursales y elegir automáticamente el remitente adecuado. La integración sólo envía enlaces privados de mySmyl: no lee Gmail, no incluye el código de acceso y no guarda destinatario, cuerpo, token ni contenido clínico en el historial.

## Requisitos en Google Cloud

1. Habilitar Gmail API en el proyecto OAuth de SMYL.
2. Registrar como URI de redirección exacta:
   `https://rpxshsiwoxdbuevjjpfw.supabase.co/functions/v1/gmail-oauth-callback`
3. Autorizar estos alcances:
   - `openid`
   - `email`
   - `https://www.googleapis.com/auth/gmail.send`
4. Completar la verificación OAuth de Google antes de abrir la conexión a clínicas externas.

`openid email` identifica la cuenta conectada. El único permiso de Gmail es `gmail.send`; SMYL no solicita lectura de mensajes, contactos ni bandejas.

## Secretos del servidor

Configurar en Supabase, nunca en el navegador ni en archivos versionados:

- `GOOGLE_GMAIL_CLIENT_ID`
- `GOOGLE_GMAIL_CLIENT_SECRET`
- `GOOGLE_GMAIL_TOKEN_ENCRYPTION_KEY` (32 bytes aleatorios codificados en base64; independiente de Calendar)
- `GOOGLE_GMAIL_REDIRECT_URI=https://rpxshsiwoxdbuevjjpfw.supabase.co/functions/v1/gmail-oauth-callback`
- `SMYL_APP_URL=https://app.smyldesign.ai/app.html`
- `SMYL_APP_ORIGIN=https://app.smyldesign.ai`

## Orden de activación

1. Comprobar que `20261012370000_smyl_gmail_delivery.sql` ya está registrada. No se reaplica.
2. Aplicar manualmente `20270126110000_smyl_gmail_multi_account.sql` y registrar la versión sólo si su centinela aprueba.
3. Desplegar juntos `gmail-oauth-start`, `gmail-oauth-callback`, `gmail-connection` y `gmail-send-proposal`.
4. Publicar el frontend después de que la migración y las cuatro funciones estén activas.
5. Abrir **Mensajería → Correo de propuestas** con una cuenta que tenga `messages.manage` y `branches.all`.
6. Conectar cada cuenta, enviar su prueba y asignarla a todas o a determinadas sucursales.
7. Dejar una cuenta general predeterminada. Opcionalmente, elegir una predeterminada distinta para cada sucursal.
8. Preparar propuestas con pacientes ficticios de sucursales distintas y comprobar la selección automática del remitente.

## Roles

- `messages.read`: consulta cuentas disponibles y actividad dentro de las sucursales permitidas.
- `messages.respond`: envía una propuesta desde una cuenta disponible para la sucursal del paciente o de la propuesta.
- `messages.manage` + `branches.all`: conecta, prueba, asigna, configura y desconecta cuentas.
- La persona propietaria conserva acceso global.

## Criterios para operar

- Cada cuenta debe mostrar **Lista** y una fecha de prueba reciente.
- Siempre debe existir una cuenta general predeterminada.
- La sucursal de la propuesta prevalece sobre la sucursal del paciente; si no hay una cuenta predeterminada para esa sede, se usa la general.
- El selector manual sólo aparece cuando hay más de un remitente autorizado para esa sucursal.
- Un reintento con la misma clave no debe duplicar el correo.
- Una respuesta incierta debe bloquear otro intento hasta revisar la actividad.
- Desconectar una cuenta debe impedir inmediatamente que vuelva a enviar.
- La actividad debe respetar el alcance de sucursales del usuario y nunca mostrar tokens, cuerpo ni destinatario.
- El aviso de privacidad debe mencionar las cuentas múltiples, `openid email` y `gmail.send`.
