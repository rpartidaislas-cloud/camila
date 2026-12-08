# Correos de acceso (invitaciones y contraseña) — configuración en Supabase

Fecha: 2026-12-01

## Síntoma

Al aceptar una invitación del equipo, el enlace llevaba a `http://localhost:3000/#error=access_denied&error_code=otp_expired…`
(«No se puede acceder a este sitio web»), y el correo llegaba en inglés desde `noreply@mail.app.supabase.io`.

## Causa

1. Supabase Auth sólo respeta el destino (`redirectTo`) si está en **Redirect URLs**; si no, manda al **Site URL**, que por omisión es
   `http://localhost:3000`. Pasa tanto con invitaciones como con «Cambiar mi contraseña».
2. `invite-staff` armaba el destino con el secret `APP_URL`, y por omisión con la dirección vieja de GitHub Pages
   (no con `app.smyldesign.ai`).
3. El enlace del correo es de **un solo uso**: la primera vez que se abrió ya se consumió (y falló al caer en localhost), por eso la
   segunda vez dice `otp_expired`. Esa invitación hay que reenviarla.

## Qué ya quedó en el código

`invite-staff` ahora usa siempre `https://app.smyldesign.ai` (o `rpartidaislas-cloud.github.io/camila` si el secret apunta a ahí); ante
cualquier otro valor del secret (vacío, `http`, `localhost`) vuelve al dominio de producción. **Hay que desplegar la función** (abajo).

## Pasos en Supabase (los hace quien administra el proyecto)

1. **Authentication → URL Configuration**
   - **Site URL:** `https://app.smyldesign.ai`
   - **Redirect URLs:** agrega `https://app.smyldesign.ai/**` (y, si se sigue usando, `https://rpartidaislas-cloud.github.io/camila/**`).
   - Quita `http://localhost:3000` de la lista si está.
2. **Desplegar la función.** Con la CLI desde la carpeta del repositorio, o pegando `docs/bundles/invite-staff.single-file.ts` en el editor
   de Edge Functions del panel (no requiere CLI):

   ```bash
   supabase functions deploy invite-staff --project-ref rpxshsiwoxdbuevjjpfw --use-api
   ```

   Si el secret `APP_URL` existe, debe ser `https://app.smyldesign.ai` (o bórralo para usar el valor por omisión).
3. **Plantillas de correo:** ya están en `docs/correos-auth/` (6 plantillas en español) y la configuración del remitente en
   `docs/CORREOS_AUTH_HOSTINGER.md`. Pega cada una en Authentication → Emails → Templates.
4. **Reenviar la invitación quemada:** en Configuración → Equipo → Personas, abre a la persona con invitación pendiente y pulsa
   **Reenviar invitación** (requiere haber desplegado la función y publicado la pantalla). El enlace anterior se invalida y la
   invitación vence otra vez en 7 días.

## Recomendado (no urgente)

- **SMTP propio** (Authentication → SMTP Settings, p. ej. Resend con un remitente de `smyldesign.ai`): el correo integrado de Supabase
  tiene un límite muy bajo por hora, llega con remitente genérico y suele caer en spam.
- **Escáneres de enlaces:** algunos correos corporativos abren el enlace antes que la persona y lo consumen. Si pasa, la solución
  robusta es que el enlace apunte a la app con `token_hash` y que la app lo canjee con `verifyOtp` (un escáner no ejecuta JavaScript).
