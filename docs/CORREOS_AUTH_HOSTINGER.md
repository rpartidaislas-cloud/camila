# Correos de acceso desde contacto@smyldesign.ai (Hostinger)

Invitaciones al equipo, «Olvidé mi contraseña», «Cambiar mi contraseña», confirmación de cuenta y cambio de correo los manda **Supabase Auth**.
Por defecto salen de un remitente compartido de Supabase (límite bajo, suelen caer en spam). Para que salgan de **contacto@smyldesign.ai** se
configura el SMTP de Hostinger en Supabase. **No hace falta cambiar código**: es una configuración del panel.

## 1. SMTP propio (una sola vez)
Supabase → proyecto `rpxshsiwoxdbuevjjpfw` → **Authentication → Emails → SMTP Settings** (en algunas versiones: *Project Settings → Authentication → SMTP*) → activa **Enable custom SMTP**:

| Campo | Valor |
|---|---|
| Sender email | `contacto@smyldesign.ai` |
| Sender name | `SMYL` |
| Host | `smtp.hostinger.com` |
| Port | `465` (SSL). Si no conecta: `587` |
| Username | `contacto@smyldesign.ai` (el correo completo) |
| Password | la contraseña **de ese buzón** en Hostinger (hPanel → Correos). Pégala solo en Supabase, nunca en un chat o en el repositorio |

Después: **Authentication → Rate Limits** → sube «Emails sent per hour» (con SMTP propio Supabase lo deja en 30 por defecto; basta para empezar).

## 2. Que no caigan en spam (DNS de smyldesign.ai)
En hPanel → Correos → el dominio → **DNS / Registros de correo**: deben existir **SPF**, **DKIM** y **DMARC** de Hostinger. Si el DNS del dominio vive en otro proveedor
(Cloudflare, etc.), copia esos registros ahí. Prueba enviando un correo de recuperación a un Gmail y revisando «Mostrar original» → SPF/DKIM/DMARC en `PASS`.

### Nota sobre el MX (recibir respuestas)
`smyldesign.ai` recibe su correo en **Google** (MX `smtp.google.com`, DNS en Cloudflare) y `contacto@smyldesign.ai` existe también en Google.
Por eso **no se agregan los MX de Hostinger**: romperían el correo que hoy llega a Google. El buzón de Hostinger se usa **solo para enviar** por SMTP;
las respuestas a los correos de SMYL llegan al `contacto@` de Google. En Hostinger el aviso «Recibe emails en tu buzón» seguirá en ámbar: es esperado.
Si el dominio también envía correo desde Google, el SPF (un solo TXT) debe incluir a ambos: `include:_spf.google.com` y el de Hostinger.

## 3. Plantillas en español (marca SMYL)
Supabase → **Authentication → Emails → Templates**. En cada plantilla pega el HTML de `docs/correos-auth/` y el asunto:

| Plantilla de Supabase | Archivo | Asunto |
|---|---|---|
| Invite user | `invitacion.html` | Te invitaron a unirte a una clínica en SMYL |
| Reset password | `recuperar-contrasena.html` | Restablece tu contraseña de SMYL |
| Confirm sign up | `confirmar-registro.html` | Confirma tu correo en SMYL |
| Magic link | `enlace-magico.html` | Tu enlace para entrar a SMYL |
| Change email address | `cambio-correo.html` | Confirma tu nuevo correo en SMYL |
| Reauthentication | `codigo-verificacion.html` | Tu código de verificación de SMYL |

Los HTML usan las variables de Supabase (`{{ .ConfirmationURL }}`, `{{ .Email }}`, `{{ .NewEmail }}`, `{{ .Token }}`, `{{ .Data.nombre }}`); no las cambies.

## 4. URL del sitio y redirecciones
Supabase → **Authentication → URL Configuration**:
- **Site URL**: `https://app.smyldesign.ai`
- **Redirect URLs** (lista permitida): `https://app.smyldesign.ai/**` (y la de la app móvil si usa otra).
Si la URL no está en la lista, el enlace del correo no abre la app donde debe.

## 5. Invitaciones: secreto `APP_URL`
La función `invite-staff` arma el enlace de la invitación con el secreto `APP_URL` (Edge Functions → Secrets). Debe ser `https://app.smyldesign.ai`.
Si no existe, ahora el valor por omisión es ese mismo dominio (antes apuntaba a `rpartidaislas-cloud.github.io/camila`).

## 6. Prueba de punta a punta
1. «Olvidé mi contraseña» con un correo real → llega de `SMYL <contacto@smyldesign.ai>` → abre la app con «Crea tu contraseña nueva».
2. Mi cuenta → «Cambiar mi contraseña» → mismo resultado.
3. Mi Equipo → invitar a un correo nuevo → llega la invitación → «Aceptar invitación» → pide contraseña y entra a la clínica.
4. Revisa en Gmail que no cae en spam.

## Límites de Hostinger
El buzón tiene un tope de envíos por hora/día. Para uso normal (invitaciones y recuperaciones) sobra; si algún día se mandan correos masivos, se migra a un
servicio transaccional (Resend, Brevo, Postmark) cambiando solo el host/usuario/contraseña de la sección 1.
