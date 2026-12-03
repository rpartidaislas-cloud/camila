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

Respuestas: método distinto de POST → 405; secreto sin configurar en SMYL → 503 `not_configured`; secreto incorrecto → 401 `unauthorized` (comparación en tiempo constante). El cuerpo se lee **solo después** de validar método, secreto, versión y actor; tope de 32 KB contados en **bytes** (también por `Content-Length`; al pasarse, 413 `too_large`). Toda respuesta incluye `contract_version`. Los errores son `{ "error": "<texto en español>", "code": "<código>", "contract_version": 1 }`; nunca se devuelve el texto de un error interno de la base. Códigos: `invalid_json`, `invalid_request`, `invalid_motivo`, `invalid_lead`, `invalid_actor`, `unknown_action`, `not_found` (404), `duplicate` (409), `too_large` (413), `internal_error` (500).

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
Respuesta: `{ "ok": true, "changed": true, "internal": true }` (`unmark_internal` → `internal: false`). Si ya estaba en ese estado: `changed: false` y sin bitácora. `motivo` de 3 a 500 caracteres; mismas validaciones y errores que suspender (clínica inexistente → 404 `not_found`). La marca solo la cambia la consola: una clínica no puede cambiarla (el guardián de la tabla la protege del navegador). Marcar no suspende ni afecta el acceso de la clínica. La migración 20261222100000 marcó automáticamente solo los correos que terminan en `.invalid` (cuentas de prueba automatizadas); el resto lo decide el dueño.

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
Solo de agregado (un trigger bloquea UPDATE, DELETE y TRUNCATE). Cada fila: fecha, `actor` (el encabezado), acción (`clinic_suspend`, `clinic_reactivate`, `clinic_mark_internal`, `clinic_unmark_internal`, `lead_create`, `lead_update`), `tenant_id`/`lead_id`, `motivo`, y `before`/`after` (solo `{activo}` para suspender/reactivar y `{is_internal}` para marcar/desmarcar; solo los campos de la lista blanca para prospectos). No se escribe nada si no cambió nada (tampoco al guardar un prospecto con los mismos valores: devuelve el existente sin tocar `updated_at`). Solo el rol de servicio la lee; no hay acción para consultarla en la versión 1.

## Versionado
`X-SMYL-Platform-Version` fija el contrato. Se pueden **agregar** campos y acciones dentro de la versión 1 (el cliente debe ignorar lo que no conozca); cualquier cambio incompatible sube a la versión 2, y SMYL rechaza versiones que no entiende con 400.

## Operación
Secreto: `SMYL_PLATFORM_ADMIN_SECRET` en los secretos de Edge de SMYL (mismo valor en LANA, solo del lado del servidor). Para rotarlo, cambiarlo en ambos lados. Despliegue: `supabase functions deploy smyl-platform` (`verify_jwt = false` en `supabase/config.toml`). Bundle para pegar en el panel: `docs/bundles/smyl-platform.single-file.ts`.
