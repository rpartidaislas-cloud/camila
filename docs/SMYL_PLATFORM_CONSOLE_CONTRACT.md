# Consola de la plataforma de SMYL — contrato de la API privada (versión 1)

## Para qué sirve
El dueño de la plataforma (consola de LANA) ve **todas las clínicas de SMYL como clientes** y actúa sobre ellas: suspender o reactivar, y llevar un registro de prospectos comerciales (clínicas que podrían comprar SMYL; **no son pacientes**). SMYL es dueño de los datos y **toda acción que cambia algo queda en una bitácora de SMYL** que no se puede editar ni borrar.

Es una API **servidor a servidor**: la llama la Edge Function de LANA con un secreto compartido. El navegador nunca la llama; no hay CORS ni respuesta a `OPTIONS`.

## Qué NUNCA devuelve
Datos de pacientes, contenido clínico, chats, secretos ni valores de configuración (`camila_tenants.config` no sale; solo el booleano `lana_connected`). Solo datos de la clínica como cliente y **conteos** (sucursales, equipo, pacientes: el número, nunca quiénes).

## Autenticación y encabezados
`POST https://<proyecto-smyl>.supabase.co/functions/v1/smyl-platform`

| Encabezado | Valor |
|---|---|
| `Authorization` | `Bearer <SMYL_PLATFORM_ADMIN_SECRET>` (secreto propio, distinto de `SMYL_LANA_PLATFORM_SECRET`; mínimo 32 caracteres) |
| `X-SMYL-Platform-Version` | `1` (otra versión → 400 `unsupported_version`) |
| `X-SMYL-Platform-Actor` | quién actúa en LANA (1 a 200 caracteres, p. ej. correo). Se guarda en la bitácora |
| `Content-Type` | `application/json` |

Respuestas: método distinto de POST → 405; secreto sin configurar en SMYL → 503 `not_configured`; secreto incorrecto → 401 `unauthorized` (comparación en tiempo constante). El cuerpo se lee **solo después** de validar método, secreto, versión y actor; tope de 32 KB contados en **bytes** (también por `Content-Length`; al pasarse, 413 `too_large`). Toda respuesta incluye `contract_version`. Los errores son `{ "error": "<texto en español>", "code": "<código>", "contract_version": 1 }`; nunca se devuelve el texto de un error interno de la base. Códigos: `invalid_json`, `invalid_request`, `invalid_days`, `migration_pending` (503), `invalid_motivo`, `invalid_lead`, `invalid_actor`, `unknown_action`, `not_found` (404), `duplicate` (409), `too_large` (413), `internal_error` (500).

## Acciones
Cuerpo: `{ "action": "...", ... }`.

### `clinics.list`
```json
{ "action": "clinics.list" }
```
```json
{
  "contract_version": 1,
  "clinics": [{
    "id": "uuid", "nombre": "Clínica A", "email": "a@a.mx", "plan": "premium", "activo": true,
    "vence_en": "2027-01-01T00:00:00Z", "created_at": "2026-10-01T00:00:00Z",
    "internal": false, "internal_marked_at": null,
    "branches": 2, "team": 2, "patients": 3, "last_activity": "2026-12-05T10:00:00Z", "lana_connected": true,
    "billing": { "environment": "production", "status": "past_due", "plan_key": "premium", "periodo": "anual",
                 "next_charge_date": "2026-12-15", "period_end_date": "2027-12-15", "cancel_at_period_end": true },
    "segment": "active", "segment_reason": null, "payment_state": "failed_grace", "billing_active_while_suspended": false
  }],
  "totals": { "active": 1, "inactive": 0, "trial": 0, "suspended": 0, "expired": 0, "internal": 0 },
  "mrr_mxn": 1249.17, "mrr_estimate": true, "mrr_unpriced": 0
}
```
- `branches`: sucursales activas. `team`: filas activas de personal (incluye al titular si tiene fila propia). `patients`: solo el conteo. `last_activity`: último inicio de sesión del titular o del personal **activo** (`null` si nunca). `billing`: suscripción de producción; si no hay, la de sandbox; si no hay ninguna, `null`.
- Una sola consulta por conjuntos (pensada para cientos de clínicas al cargar la página).

### `clinic.suspend` / `clinic.reactivate`
```json
{ "action": "clinic.suspend", "tenant_id": "uuid", "motivo": "Impago de 90 días" }
```
Respuesta: `{ "ok": true, "changed": true, "activo": false }`. Si la clínica ya estaba en ese estado: `changed: false` y no se escribe bitácora. `motivo` de 3 a 500 caracteres. Suspender (`activo = false`) bloquea **por completo** a titular y personal en el servidor (migración 20261217100000); reactivar lo restaura sin tocar a las personas. Clínica inexistente → 404 `not_found`.

### `clinic.mark_internal` / `clinic.unmark_internal`
```json
{ "action": "clinic.mark_internal", "tenant_id": "uuid", "motivo": "Cuenta de prueba automatizada" }
```
Respuesta: `{ "ok": true, "changed": true, "internal": true }` (`unmark_internal` → `internal: false`). Si ya estaba en ese estado: `changed: false` y sin bitácora. `motivo` de 3 a 500 caracteres; mismas validaciones y errores que suspender (clínica inexistente → 404 `not_found`). La marca solo la cambia la consola: una clínica no puede cambiarla (el guardián de la tabla la protege del navegador). Marcar no suspende ni afecta el acceso de la clínica. La migración 20261228100000 marcó automáticamente solo los correos que terminan en `.invalid` (cuentas de prueba automatizadas); el resto lo decide el dueño.

### `clinic.detail`
```json
{ "action": "clinic.detail", "tenant_id": "uuid" }
```
Respuesta: `{ "clinic": { id, nombre, email, plan, activo, vence_en, internal, created_at, diagnosticos: { usados, limite }, team: [...], invitations: [...], ai_usage: {...}, storage: {...}, billing: [...], audit: [...], notes: [...] } }`. Clínica inexistente → 404 `not_found`.
- `team`: `{ nombre, email, rol, activo, last_sign_in_at }`, titular primero y luego por nombre (sin identificadores de usuario).
- `invitations`: solo pendientes y vigentes: `{ email, display_name, member_kind, invited_at, expires_at }`.
- `ai_usage`: del **mes en curso en UTC**: `{ month_start, by_feature: [{ feature, requests, errors, cost_usd }] (por costo descendente), total_requests, total_cost_usd, previous_month_cost_usd }`. `errors` cuenta `outcome = 'error'`. El costo es **estimado**. **No existe tope de IA por clínica**: esto solo mide el consumo.
- `storage`: `{ used_bytes, limit_bytes }` (`limit_bytes: null` = sin límite).
- `billing`: todas las suscripciones de la clínica (producción y sandbox): `{ environment, status, plan_key, periodo, next_charge_date, period_end_date, cancel_at_period_end }`.
- `audit`: las últimas 30 filas de la bitácora de la clínica `{ created_at, actor, action, motivo, before, after }`. Incluye también las filas de prospecto ligadas a la clínica (`lead_create`/`lead_update`), cuyo `before`/`after` trae los campos del prospecto (nombre, teléfono, correo, notas): son datos de la clínica como cliente, no de pacientes. `notes`: las últimas 50 `{ id, created_at, actor, nota }`.
- Nunca incluye `config`, datos de pacientes ni identificadores de personas.

### `clinic.activity` (solo lectura)
```json
{ "action": "clinic.activity", "tenant_id": "uuid" }
```
Respuesta: `{ "activity": {...}, "monthly_price_mxn": 899 | null }`. Uso real de la clínica en los últimos 30 días, **solo conteos y totales: sin nombres, ids ni correos de pacientes ni de personas**. No escribe nada. Clínica inexistente → 404 `not_found`; `tenant_id` no válido → 400 `invalid_request`.
```json
{ "period_days": 30, "since": "ISO",
  "appointments": { "scheduled": 0, "completed": 0, "no_show": 0, "cancelled": 0, "upcoming_7d": 0, "prev_scheduled": 0 },
  "encounters_closed": 0, "prev_encounters_closed": 0,
  "patients_total": 0, "patients_new": 0, "team_total": 0, "team_active": 0,
  "ai_cost_usd": 0, "fx_usd_mxn": 18.5, "billing": { "plan_key": "profesional", "periodo": "mensual", "status": "active" } }
```
- `appointments`: citas por `starts_at` en `[since, ahora)`. `scheduled` = todas del periodo salvo canceladas (incluye completadas y no asistió); `completed`, `no_show`, `cancelled` por estado; `upcoming_7d` = de ahora a 7 días, no canceladas; `prev_scheduled` = mismo criterio que `scheduled` en los 30 días anteriores a `since`.
- `encounters_closed` / `prev_encounters_closed`: atenciones cerradas (`closed_at`) en el periodo y en el anterior.
- `patients_total`; `patients_new` = creados desde `since`. `team_total` = personas activas del equipo (no cuenta a las desactivadas); `team_active` = activas con último inicio de sesión en los últimos 30 días.
- `ai_cost_usd`: suma del costo **estimado** de IA del periodo. `fx_usd_mxn`: tipo de cambio configurado (`null` si no hay).
- `billing`: suscripción de **producción** (`null` si no tiene). `monthly_price_mxn`: precio mensual de catálogo de ese plan (anual / 12) o `null`; con `fx_usd_mxn` y `ai_cost_usd` permite un margen **estimado** (no incluye descuentos, impuestos ni otros costos).
- Requiere la migración `20270120100000`; si falta, 503 `migration_pending` («La migración 20270120100000 no está aplicada.»).

### `clinic.set_expiry`
```json
{ "action": "clinic.set_expiry", "tenant_id": "uuid", "vence_en": "2027-02-01T00:00:00Z", "motivo": "Cortesía por migración" }
```
`vence_en`: cadena ISO 8601 **con hora y zona** (`Z` o `±hh:mm`), posterior a ahora y de máximo 400 días; si no → 400 `invalid_expiry`. Respuesta: `{ "ok": true, "changed": true, "vence_en": "..." }`. Mismo valor → `changed: false` y sin bitácora. `motivo` 3 a 500 (`invalid_motivo`). Clínica inexistente → 404.
**El cobro manda:** si la clínica tiene suscripción de Openpay `active`, `past_due` o `cancelled`, cada evento o sincronización de cobro vuelve a escribir `vence_en` (próximo cobro + gracia, o fin del periodo pagado) y **no** deja fila en esta bitácora. Una cortesía con `clinic.set_expiry` solo dura en clínicas sin suscripción de pago; la consola debe avisarlo cuando `billing` tenga una de producción en esos estados.

### `clinic.set_plan`
```json
{ "action": "clinic.set_plan", "tenant_id": "uuid", "plan": "profesional", "motivo": "Cambio solicitado por la clínica" }
```
`plan`: `esencial`, `profesional` o `premium` (si no → 400 `invalid_plan`). Actualiza `plan` y `limite_diagnosticos` (esencial 15, profesional 40, premium 100). **No** cambia `diagnosticos_usados` y **NO cambia la suscripción de Openpay**: el cobro no se modifica. Respuesta: `{ "ok": true, "changed", "plan", "limite_diagnosticos", "billing_plan_key", "billing_mismatch" }`; `billing_plan_key` es el plan de la suscripción de producción `active`/`past_due` (o `null`) y `billing_mismatch` es `true` si existe y no coincide con el plan asignado (la consola debe avisarlo). Mismo plan y límite → `changed: false` y sin bitácora.
**El cobro manda:** con una suscripción de Openpay `active` o `past_due`, cada evento o sincronización de cobro vuelve a escribir `plan` y `limite_diagnosticos` con el plan cobrado, sin fila en esta bitácora. Por eso un `billing_mismatch: true` se revertirá en el siguiente evento: para un cambio duradero hay que cambiar la suscripción.

### `clinic.set_storage_limit`
```json
{ "action": "clinic.set_storage_limit", "tenant_id": "uuid", "limit_gb": 50, "motivo": "Plan ampliado" }
```
`limit_gb`: número mayor que 0 y de máximo 10240 (bytes = `round(gb * 1024^3)`), o `null` para quitar el límite; omitirlo es error (400 `invalid_storage_limit`). Respuesta: `{ "ok": true, "changed", "limit_bytes" }`. Mismo valor → `changed: false` y sin bitácora.

### `clinic.note_add`
```json
{ "action": "clinic.note_add", "tenant_id": "uuid", "nota": "Llamó para pedir factura." }
```
`nota`: 1 a 2000 caracteres tras recortar espacios (400 `invalid_note`). Respuesta: `{ "note": { id, created_at, actor, nota } }`. Las notas son internas de SMYL, solo de agregado (no se editan ni se borran) y no las ve la clínica.

### `clinic.cancel_renewal` / `clinic.resume_renewal`
```json
{ "action": "clinic.cancel_renewal", "tenant_id": "uuid", "motivo": "La clínica pidió no renovar" }
```
**Efecto real:** cancelar pone `cancel_at_period_end: true` en la suscripción de Openpay: **no cobra de nuevo y la clínica conserva el acceso hasta el fin del periodo ya pagado** (no corta el acceso hoy). `clinic.resume_renewal` lo revierte (`false`) mientras la suscripción no haya terminado. Es la misma lógica que usa el dueño de la clínica en su pantalla de cobro. `motivo` 3 a 500 (`invalid_motivo`).
Respuesta 200: `{ "ok": true, "cancel_at_period_end": true, "status"?, "period_end_date"?, "next_charge_date"? }` (los opcionales solo si Openpay/SMYL los devuelven). Si la bitácora fallara después del cambio, responde 200 con `"audit_logged": false` (no se repite el cobro).
Errores: 404 `not_found` (clínica inexistente; no se toca Openpay); 503 `billing_not_configured` (faltan las variables `OPENPAY_*`); 404 `no_subscription` («La clínica no tiene suscripción activa.»); 502 `billing_error` con mensaje fijo (nunca el texto de Openpay). **Un 502 puede significar que el cambio SÍ se aplicó en Openpay** y falló la sincronización posterior (en ese caso no queda bitácora): reintentar es seguro porque la operación es idempotente, o confirmar con `clinic.detail`; reanudar una suscripción ya terminada también da 502 `billing_error`.

### `clinic.send_access`
```json
{ "action": "clinic.send_access", "tenant_id": "uuid", "motivo": "El titular no recuerda su contraseña" }
```
**Efecto real:** Supabase Auth envía al **correo del titular** (el de su cuenta, no el de contacto de la clínica) el correo normal de recuperación de contraseña; el enlace lleva a `APP_URL/app.html?recovery=1`. **No** da acceso a la consola ni a la cuenta: el enlace solo lo recibe el titular y **nunca se devuelve en la respuesta**. Respuesta: `{ "ok": true, "sent_to": "r***@d***.com" }` (correo enmascarado). Errores: 404 `not_found`; 409 `no_owner_email` (sin correo o terminado en `.invalid`); 502 `auth_error` (mensaje fijo).

### `lead.invite`
```json
{ "action": "lead.invite", "lead_id": "uuid", "motivo": "Demo exitosa" }
```
**Efecto real:** se envía por Supabase Auth una **invitación** al correo del prospecto (enlace a `APP_URL/app.html?invite=1`, donde crea su contraseña). **La clínica se crea al ENVIAR la invitación, no al aceptarla:** Supabase crea el usuario en ese momento y el alta normal (plan profesional, **1 mes de prueba que empieza a contar desde el envío**) crea la clínica; el prospecto se liga a ella y pasa a etapa `prueba`. Si la persona nunca acepta, queda una clínica en prueba sin uso que sí cuenta en la cartera (se puede suspender o marcar como interna). Se manda como nombre el campo `clinica` (o `nombre` si está vacío); el alta usa ese mismo valor como nombre de la clínica y del titular. Un correo que ya tiene usuario en SMYL (titular, personal o una invitación de personal sin aceptar) se rechaza **antes** de enviar nada: 409 `email_registered`. Respuesta: `{ "ok": true, "tenant_id": "<id de la clínica creada, o null si no se pudo confirmar>" }`.
Errores: 404 `not_found`; 409 `lead_not_invitable` (ya tiene clínica, etapa `descartado` o `convertido`, sin correo o correo `.invalid`; la base lo señala con el código `P0001`); 409 `email_registered` (ese correo ya tiene cuenta); 502 `auth_error` (fijo).

### Cambio de correo del titular: NO disponible por diseño
No existe ninguna acción para cambiar el correo de la cuenta del titular. Quien controla ese correo puede recuperar la contraseña y entrar a la clínica, y por tanto a los datos de sus pacientes; esta API no debe poder usarse para tomar una cuenta. Si el titular perdió su correo, se resuelve fuera de la consola, con verificación de identidad y a mano.

### Variables de entorno de la función (fase 1b)
`OPENPAY_MERCHANT_ID`, `OPENPAY_PRIVATE_KEY`, `OPENPAY_PUBLIC_KEY`, `OPENPAY_ENV` (las mismas de `openpay-billing`; sin ellas, cancelar/reanudar → 503 `billing_not_configured`) y `APP_URL` (opcional; por defecto `https://app.smyldesign.ai`) para los enlaces de los correos. Los correos salen por el SMTP configurado en Supabase Auth. Requiere la migración `20270108100000`.

### `platform.health` (fase 2, solo lectura)
```json
{ "action": "platform.health" }
```
```json
{ "migrations": { "checked": 80, "applied": 78, "pending": 1, "errors": 1, "invalid": 0,
    "items": [{ "version": "20270109100000", "status": "applied", "reapply": false }] },
  "secrets": [{ "name": "OPENAI_API_KEY", "area": "ia", "configured": true }],
  "notes": ["Solo se comprueban las migraciones con sentinel registrado; las demás no se pueden verificar desde aquí."] }
```
- `migrations`: SMYL ejecuta las consultas de comprobación («sentinelas») de `supabase/functions/_shared/migration-sentinels.mjs` (solo las entradas con `sentinel`, ordenadas por versión) mediante `smyl_platform_check_sentinels`. `status`: `applied`, `pending` (la comprobación dio falso), `error` (la comprobación falló, p. ej. depende de algo que no existe; no se devuelve el mensaje) o `invalid` (la consulta fue rechazada sin ejecutarse). `reapply: true` indica una migración que se puede volver a aplicar sin riesgo (en esta lista siempre es `false` porque solo se comprueban las que tienen sentinel). **Limitación:** las migraciones sin sentinel (o solo `reapply`) no se verifican; no significa que estén aplicadas ni pendientes.
- **Por qué es razonablemente seguro (protecciones, todas juntas):** solo el rol de servicio puede llamar la función; el SQL lo pone el código desplegado (`_shared/migration-sentinels.mjs`), no la petición, que no trae SQL; la función es `security invoker`, así que no puede hacer nada que el rol de servicio no pudiera hacer ya; corre en una transacción de solo lectura (un `SELECT` que llame a algo que escribe falla); y se rechaza sin ejecutar (`invalid`) todo texto que no empiece por `SELECT`, contenga `;` o comentarios (`--`, `/*`), supere 4000 caracteres o mencione funciones de configuración de sesión, espera, bloqueos, notificaciones, lectura de archivos, `dblink`, `lo_`, `net.`, `http`, `vault`, `auth.`, `txid`, `copy`, `pg_reload`, `pg_rotate`, identificadores entre comillas o `U&"…"`, funciones que ejecutan SQL recibido como texto (`*xml*`, `ts_stat`, `ts_rewrite`, `crosstab`, `connectby`), `$$`, `||` o `chr(`. La lista es por texto: reduce el riesgo, no lo elimina. Nunca se devuelve el mensaje de error, solo el SQLSTATE internamente. **Límites:** no impide leer datos (por eso solo el rol de servicio y solo SQL del repositorio) y **no hay tiempo máximo por comprobación**: depende del tiempo máximo del rol y de PostgREST.
- `secrets`: lista estática de credenciales de las Edge Functions con `name`, `area` y `configured` (`true`/`false`; `null` si el despliegue no puede comprobarlo). **Nunca se devuelve ningún valor.** Los secretos de Edge Functions son del **proyecto** (comunes a todas las funciones), por lo que lo que ve `smyl-platform` es lo mismo que ven las demás. Regla de la lista: credenciales de proveedores y secretos propios (claves API, tokens, contraseñas, cifrado, webhooks, crons). Incluye la llave de cifrado anterior `SMYL_LANA_ENCRYPTION_KEY_PREVIOUS`. Se excluyen `SUPABASE_*`/`SB_*` (los pone la plataforma) y la configuración no secreta: límites (`*_LIMIT`), modelos, voces, banderas, tiempos máximos, URLs y hosts permitidos (`APP_URL`, `*_URL`, `*_HOSTS`), versiones y precios de planes. La lista se construyó con las lecturas `Deno.env.get` de `supabase/functions/**` y hay que actualizarla (`PLATFORM_SECRETS` en el núcleo) cuando una función nueva use un secreto.
- Requiere la migración `20270109100000`; si falta, `platform.health` y `platform.errors` responden 503 `migration_pending` («La migración 20270109100000 no está aplicada.»).

### `platform.errors` (fase 2, solo lectura)
```json
{ "action": "platform.errors", "days": 7 }
```
`days`: entero de 1 a 30 (por defecto 7; otro valor → 400 `invalid_days`). Respuesta:
```json
{ "since": "2026-12-02T10:00:00Z", "total": 12, "unknown_tenant": 2,
  "clinics": [{ "tenant_id": "uuid", "nombre": "Clínica A", "total": 10, "users": 3, "last_at": "2026-12-05T09:00:00Z",
                "top": [{ "message": "TypeError: x is undefined", "count": 6, "route": "conexiones", "file": "smyl-connections.js", "line": 394 }] }] }
```
Resumen de los errores de JavaScript del navegador (`smyl_client_errors`) por clínica: ordenado por `total` descendente, máximo 100 clínicas, `top` con los 3 mensajes más frecuentes, `users` = usuarios distintos, `unknown_tenant` = errores sin clínica. Desde la migración `20270119100000`, cada elemento de `top` trae además `route` (la pantalla más frecuente de ese mensaje, solo si es un nombre de pantalla `[a-z0-9_-]{1,40}`; si no, `null`), `file` (solo el nombre del archivo de `source` con extensión, sin dominio, ruta ni query, máx. 120; si no, `null`) y `line` (la más frecuente para ese mensaje y archivo; `null` si es 0). Antes de esa migración no vienen. **Nunca** devuelve `stack`, `user_id`, `user_agent`, `app_version` ni el `source` completo. `total` incluye los de `unknown_tenant`. Los `message` son **texto libre del navegador**: se enmascaran (valores entre comillas → `"…"`, correos → `[correo]`, UUID → `[id]`, números de 4 o más dígitos → `[n]`), se agrupan por el mensaje ya enmascarado y se recortan a 160 caracteres, pero **no se garantiza que estén libres de datos personales**. LANA debe mostrarlos, igual que `route` y `file`, con `textContent` (nunca como HTML). Con `days` fuera de rango la base responde `22023` → 400 `invalid_request`. Si falta la migración, 503 `migration_pending`.

### `platform.support.get` (solo lectura)
```json
{ "action": "platform.support.get" }
```
Respuesta: `{ "whatsapp": "5215512345678" | null, "updated_at": "2027-01-25T10:00:00Z" | null }`. `whatsapp` son solo dígitos con lada de país (nada configurado → `null`). Requiere la migración `20270125100000`; si falta, 503 `migration_pending`.

### `platform.support.set`
```json
{ "action": "platform.support.set", "whatsapp": "55 1234 5678", "motivo": "Número de soporte nuevo" }
```
- `motivo`: 3 a 500 caracteres (recortado), si no 400 `invalid_motivo`.
- `whatsapp` (la clave es obligatoria): `null` o `""` borra el número. Si no, se quitan los caracteres que no son dígitos: 10 dígitos → se antepone `52` (México); de 11 a 15 se conservan; cualquier otra cosa → 400 `invalid_whatsapp` («El número debe tener 10 dígitos (México) o de 11 a 15 con la lada del país.»).
- Respuesta: `{ "ok": true, "whatsapp": "525512345678" | null }`, más `"audit_logged": false` si la bitácora (`platform_support_set`, sin clínica) falló después de guardar (no se reintenta). Si falta la migración, 503 `migration_pending`.
- Las clínicas lo leen con la función `smyl_support_contact()` (solo `{ whatsapp }`) y muestran «Escríbenos por WhatsApp» en el menú de SMYL con `https://wa.me/<dígitos>`; sin número, el enlace no aparece.

### `leads.list`
`{ "action": "leads.list" }` → `{ "leads": [ { id, nombre, clinica, telefono, email, ciudad, origen, etapa, siguiente_accion, demo_at, notas, tenant_id, created_at, updated_at } ] }` — hasta 500, el más reciente primero.

### `lead.save`
```json
{ "action": "lead.save", "lead": { "id": "uuid (solo para editar)", "nombre": "Dra. Ana", "clinica": "Sonrisas", "telefono": "5512345678",
  "email": "ana@sonrisas.mx", "ciudad": "CDMX", "origen": "whatsapp", "etapa": "demo", "siguiente_accion": "Llamar el lunes",
  "demo_at": "2026-12-20T16:00:00Z", "notas": "", "tenant_id": null } }
```
Respuesta: `{ "lead": { ... } }`. Sin `id` crea (exige `nombre` y teléfono o correo); con `id` edita **solo los campos enviados**. Lista blanca: `nombre`(1–120), `clinica`(≤160), `telefono`(≤30, 7+ dígitos), `email`(≤200), `ciudad`(≤120), `origen` (`sitio|whatsapp|referido|registro|otro`), `etapa` (`nuevo|contactado|demo|prueba|convertido|descartado`), `siguiente_accion`(≤300), `demo_at`, `notas`(≤2000), `tenant_id` (clínica de SMYL vinculada cuando abrió cuenta). Cualquier otro campo se ignora. Un correo ya registrado en un prospecto vivo → 409 `duplicate` (un prospecto `descartado` libera su correo).

## Segmentos (se calculan en SMYL, con la hora del servidor)
En este orden:
0. `internal = true` → `segment: "internal"`, `segment_reason: null`, `payment_state: null`. Manda sobre todo lo demás. La clínica conserva todos sus campos (la consola decide si la muestra) pero **no cuenta** en `totals.active/inactive/trial/suspended/expired` ni en `mrr_mxn`/`mrr_unpriced`; se cuenta aparte en `totals.internal`. `billing_active_while_suspended` sigue avisando si una interna suspendida aún tiene cobro vigente. Las clínicas no internas se clasifican exactamente igual que antes y llevan `internal: false`.
1. `activo = false` → `inactive`, `segment_reason: "suspended"`.
2. Suscripción de **producción** con estado `active` o `past_due` → `active`. `payment_state`: `failed_grace` (past_due), `cancels_at_period_end` (`cancel_at_period_end = true`; cancelará al cerrar el periodo, no «renueva»), `renews_soon` (`next_charge_date` entre hoy y 5 días después, fechas UTC), `ok`.
3. Sin suscripción que pague y `vence_en` anterior a ahora → `inactive`, `segment_reason: "expired"`. (`vence_en` igual a ahora aún es prueba.)
4. Si no → `trial`: **sin suscripción Openpay de producción activa y no vencida** (incluye prueba real, pago manual, Stripe heredado y canceladas con periodo vigente; también cuando no hay `vence_en`).
`billing_active_while_suspended` es `true` cuando la clínica está suspendida pero aún tiene suscripción de producción `active`/`past_due` (Openpay sigue cobrando): la consola debe avisarlo. En el resto es `false`.
Una suscripción `sandbox`, `cancelled` o `unknown` no cuenta como pago. `totals.inactive` = suspendidas + vencidas (`suspended` y `expired` las desglosan).

## MRR (estimado)
`mrr_mxn` = suma, sobre las clínicas del segmento `active`, del precio **de catálogo** (`_shared/openpay-plans.mjs`): mensual = precio mensual; anual = total anual / 12. Es una **estimación**: aún no se guarda historial de cobros, así que no incluye descuentos, impuestos, cobros reales ni cancelaciones a fin de periodo. `mrr_unpriced` cuenta las activas cuyo plan no está en el catálogo.

## Bitácora (`smyl_platform_audit`)
Solo de agregado (un trigger bloquea UPDATE, DELETE y TRUNCATE). Cada fila: fecha, `actor` (el encabezado), acción (`clinic_suspend`, `clinic_reactivate`, `clinic_mark_internal`, `clinic_unmark_internal`, `clinic_set_expiry`, `clinic_set_plan`, `clinic_set_storage_limit`, `clinic_cancel_renewal`, `clinic_resume_renewal`, `clinic_send_access`, `lead_invite`, `lead_create`, `lead_update`), `tenant_id`/`lead_id`, `motivo`, y `before`/`after` (solo `{activo}` para suspender/reactivar, `{is_internal}` para marcar/desmarcar, `{vence_en}`, `{plan, limite_diagnosticos}` `{limit_bytes}` para las acciones de cuenta, `{cancel_at_period_end}`, `{sent_to}` (correo enmascarado; nunca el completo) y `{invited: true}` para las acciones externas; solo los campos de la lista blanca para prospectos). No se escribe nada si no cambió nada (tampoco al guardar un prospecto con los mismos valores: devuelve el existente sin tocar `updated_at`). Solo el rol de servicio la lee; `clinic.detail` devuelve las últimas 30 filas de la clínica.

## Versionado
`X-SMYL-Platform-Version` fija el contrato. Se pueden **agregar** campos y acciones dentro de la versión 1 (el cliente debe ignorar lo que no conozca); cualquier cambio incompatible sube a la versión 2, y SMYL rechaza versiones que no entiende con 400.

## Operación
Secreto: `SMYL_PLATFORM_ADMIN_SECRET` en los secretos de Edge de SMYL (mismo valor en LANA, solo del lado del servidor). Para rotarlo, cambiarlo en ambos lados. Despliegue (sin GitHub Actions): desde una computadora con la CLI de Supabase, `node scripts/deploy-smyl-platform.mjs` con `SUPABASE_ACCESS_TOKEN` (token personal). Primero comprueba con sus sentinels que todas las migraciones de la consola (toda migración cuyo SQL menciona `smyl_platform_`) están aplicadas en SMYL y, si falta alguna, no despliega; luego `supabase functions deploy smyl-platform --no-verify-jwt` (`verify_jwt = false` en `supabase/config.toml`); al final exige 401 `unauthorized` sin secreto (503 = falta `SMYL_PLATFORM_ADMIN_SECRET`). Alternativa sin CLI: pegar `docs/bundles/smyl-platform.single-file.ts` en el panel.
