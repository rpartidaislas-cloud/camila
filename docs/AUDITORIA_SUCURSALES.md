# Auditoría de separación por sucursal (30 nov 2026)

Regla de negocio pedida por Ricardo: **cada sucursal registra y ve solo lo suyo** (cobros, pacientes, contactos, citas…), y **solo el perfil «Todas las sucursales» ve todo**. Los doctores pertenecen solo a las sucursales que les corresponden.

Alcance: solo lectura de código y migraciones (pantallas, funciones SQL, políticas RLS y funciones edge). No se probó contra datos reales. Estado final = migración más reciente de cada objeto.

## 1. Conclusión

Hoy la separación por sucursal es **casi solo visual**. La base de datos aplica la sucursal únicamente en **inventario**, **chat**, **caja (apertura)** y **atenciones**. En todo lo demás, quien tiene un rol con alcance «Toda la clínica» ve y escribe todas las sucursales, y el selector de la barra lateral no es una frontera de seguridad.

### Causas raíz
1. **`smyl_effective_scope` devuelve `clinic` sin mirar sucursal** (20261015040000:56-72; 20261021004700:10-35). Los roles sembrados distintos de odontólogo, asistente e inventario quedan con `clinic` en los 5 dominios (20261015040000:15-25). Todas las funciones `smyl_can_access_*` devuelven `true` con `clinic`. Un rol de Recepción o Finanzas **sin** `branches.all` opera todas las sedes. El permiso `branches.all` (20261118140000) solo lo consultan inventario y compras.
2. **El selector de sucursal filtra en el navegador**, y solo `.select()` de cinco tablas: citas, cobros, cajas, cargos y cotizaciones (`smyl-branch-scope.js:26-88`). No filtra escrituras ni RPC, y el servidor no recibe la sucursal activa.
3. **El paciente no pertenece a una sucursal.** `camila_pacientes.branch_id` existe pero ninguna política ni función lo usa. En el alcance `branches` un paciente es visible solo si ya tuvo una cita en tu sede: un paciente nuevo sin cita es invisible para esa sede, y uno con citas en dos sedes lo ven ambas.
4. **Muchas RPC `SECURITY DEFINER` y funciones edge con llave de servicio** validan tenant + permiso global, no sucursal.
5. **La «Fase 3» de la migración 20261118140000 («políticas de tablas operativas por sucursal») nunca se hizo**, salvo inventario.

## 2. Semáforo por módulo

| Módulo | Estado | Resumen |
|---|---|---|
| Inventario | 🟢 | Políticas restrictivas por sucursal (20261211100000) y permiso de costos. Quedan lecturas sueltas (§4). |
| Chat (lana-inbox, bandeja) | 🟡 | Conversación con sucursal y filtro por rol/sucursal (20261118150000). Huecos: vincular a paciente de otra sucursal y candidatos de paciente sin actor. |
| Caja (abrir) | 🟢 | `smyl_open_cash_session` valida sucursal. Cerrar, ajustar y devolver no (§4). |
| Citas / Agenda | 🟡 | La lectura respeta alcance por rol, pero con `clinic` ve todo. Las RPC de escritura validan que profesional y sala sean de la sucursal, **no que el actor tenga acceso a ella**. |
| Cobros y cargos | 🟡/🔴 | Lectura por sucursal activa solo en el navegador. `smyl_post_charge` no valida `p_branch_id`; `smyl_void_charge`, `smyl_apply_credit_to_charge`, `smyl_close_cash_session` actúan por UUID. |
| Pacientes | 🔴 | Lista, búsqueda y duplicados cruzan sedes con `clinic`. Alta sin sucursal con 2+ sucursales. |
| Lista de espera | 🔴 | RLS solo `schedule.read`; RPC sin validar sucursal; por omisión «Cualquiera». |
| Reportes / Inicio | 🔴 | `smyl_executive_dashboard` suma toda la clínica y no valida la sucursal pasada. `smyl_treatment_operations` ni la acepta. |
| Cotizaciones | 🟡 | Lectura filtrada en el navegador; seguimientos y enlaces públicos sin sucursal; `smyl-proposal-share` por id sin acceso. |
| Nube / archivos | 🔴 | Sin columna de sucursal; todos los archivos de la clínica con `cloud.read`. |
| Casos / simulaciones | 🟡 | `camila_casos` (la política abierta `select_miembros` ya se eliminó en 20261125120000) exige `clinical.read` pero no filtra por sucursal; el cargo de simulación cae en la sucursal predeterminada. |
| Ficha 360 / expediente | 🟡 | Acceso por paciente y alcance; nunca por sucursal. |
| Asistente (mila-*) | 🔴 | Funciones con llave de servicio: tenant, no sucursal. |
| Equipo y sucursales | 🟡 | `clinic.manage` puede asignar a cualquiera a cualquier sede (`smyl_member_branches_*`, 20261012190000:547-552). |

## 3. Hallazgos graves (por prioridad)

### Base de datos
1. **`clinic` sin sucursal** (causa raíz 1). Recepción, Finanzas y Administrador sin `branches.all` operan todas las sedes y los triggers de guarda (20261015040000:196; 20261015050000:114) quedan anulados para ellos.
2. **`smyl_executive_dashboard`** (20261014180000:23-58): con `p_branch_id` nulo suma toda la clínica; con sucursal pasada solo comprueba que exista. Pide solo `clinic.read`.
3. **`smyl_finance_account_balances`** (20261123130000:31-60): saldos de **todos** los pacientes con `finance.read` (definer, sin alcance). `smyl_appointment_billing` (20261201600000:114) igual por cita.
4. **Escrituras financieras por UUID** sin acceso del actor a la sucursal: `smyl_post_charge` (20261108110000:10-52), `smyl_void_charge` (20261012340000:20), `smyl_apply_credit_to_charge` (mezcla pagos de varias sedes), `smyl_payment_plan_save/delete` (20261207100000), `smyl_close_cash_session`/`smyl_post_cash_adjustment`, `smyl_refund_payment` (no compara la sucursal de la caja con la del pago).
5. **Lista de espera** completa y sin sucursal (RLS 20261123120000:52; RPC líneas 59-140).
6. **Agenda**: `create/reschedule/set_extra/transition/block/reject` no validan acceso del actor; reprogramar no revisa la sede de origen (20261022120000:186-273).
7. **Pacientes**: el alta no valida `branch_id`; la lectura lo ignora; `smyl_search_patients` y `smyl_patient_duplicates` cruzan sedes con `clinic`.
8. **Lecturas con permiso global**: `smyl_inventory_consumption_report`, `smyl_inventory_lot_stock`, `smyl_inventory_last_movements`; tablas `smyl_finance_credit_applications`, `smyl_payment_plans`, `smyl_collection_reminders`, `smyl_proposal_followups`, `smyl_proposal_shares`, `smyl_appointment_negotiations*`, `camila_casos`.

### Funciones edge (llave de servicio)
1. **`meta-send`** (:71-95): cualquier staff con `messages.respond` envía WhatsApp/Messenger como la clínica a **cualquier** conversación del tenant. No usa `smyl_chat_visible`.
2. **`mila-actions`** (:28-35, 72-100, 328-377): `buscar_paciente` sobre toda la clínica; `paciente_id` y `sucursal_id` del navegador sin acceso; `approve_note`/`discard_note` solo filtran por tenant.
3. **`smyl-proposal-share`** (:86-120): cotizaciones de cualquier sucursal por id.
4. **`appointment-negotiations` (dispatch)** (:93-112, 245): dispara WhatsApp de una negociación de otra sucursal.
5. **`mila-interview`** y **`secure-clinical-file`**: acceso solo por tenant (el segundo puede borrar archivos de otra sucursal marcándolos «rejected»).
6. **`lana-inbox`**: `confirmPatientLink` acepta un `patient_id` de otra sucursal; `smyl_lana_patient_candidates` busca en todo el tenant y devuelve nombre, correo y teléfono; `availabilityCatalog` lista todas las sucursales.
7. Datos de sucursal en mensajes: los seguimientos de cotización y de plan de pagos no incluyen sucursal; `whatsapp_mode='per_branch'` se guarda pero no se usa al enviar.

### Pantallas
- **Inicio** (smyl-daily-home.js:345-348) y **Reportes** (smyl-reports.js:17-21): el total del mes y los reportes son de toda la clínica aunque haya una sucursal activa; la pantalla mezcla ámbitos.
- **Altas sin sucursal**: paciente (clinic.js:1313; schedule.js:393), lista de espera («Cualquiera»), cargo de simulación (sucursal predeterminada), cita (sucursal del formulario, no la activa).
- **Pacientes, lista de espera, Nube, Casos, Ficha 360**: ninguno lee `SmylBranchScope`.
- Con una sucursal activa, un paciente de otra sede aparece «Sin citas» y las visitas de B desaparecen de su ficha (el envoltorio filtra las citas pero no el paciente).

## 4. Doctores
- Sí se usa `smyl_professional_branches` al crear o reprogramar citas (`smyl_validate_service_appointment_slot`, 20261022120000:82-142; bloqueos; IA/chat/público; huecos libres).
- Límites: un profesional con alcance `own` ve sus citas y pacientes en **cualquier** sede, no solo en sus sucursales actuales (20261106110000:103-110; 20261015040000:88-90). Los bloqueos cuentan solo en la misma sucursal.
- Cuando un doctor sale de una sucursal conserva el acceso a sus datos antiguos.

## 5. Lo que ya está bien (referencia para replicar)
- Inventario: políticas restrictivas con `smyl_branch_access` (20261211100000:61-71).
- Chat: política restrictiva por sucursal (20261118150000:253).
- `smyl_open_cash_session` valida existencia, actividad y acceso a la sucursal.
- `smyl_accept_appointment_request` valida acceso al horario de la solicitud.
- `muse-*`, `periodontal-summary`, `radiograph-*`, `smyl-pay`, `facturapi`, `cloud-*` usan RPC con actor o la sesión del usuario.

## 6. Propuesta de arreglo (resumen)

Hay **un punto central**: `smyl_effective_scope`.

**Fase 1 — modelo y punto central**
1. `smyl_effective_scope`: para quien no es dueño ni tiene `branches.all`, `clinic` se degrada a `branches`. «Todas las sucursales» queda como el único perfil sin frontera.
2. `smyl_can_access_patient` con `branches`: paciente visible si su `branch_id` está en tus sedes, **o** tiene cita en ellas, **o** está compartido con ellas. Nueva tabla `smyl_patient_branch_shares` (paciente, sucursal, quién lo compartió y cuándo).
3. Sucursal de registro obligatoria al crear paciente (la activa) y trigger que valida acceso.
4. `smyl_member_branches` y `smyl_professional_branches`: escribir exige `branches.all`.
5. Rol por sucursal (misma persona, distinto rol por sede) y sucursal activa validada por el servidor en cada llamada.

**Fase 2 — candados**: políticas restrictivas con `smyl_branch_access` en las tablas del §3; validar acceso del actor en las RPC de escritura; `smyl_executive_dashboard` y `smyl_treatment_operations` con sucursal validada; funciones edge del §3 pasan por RPC con actor o `smyl_chat_visible`. Prueba permanente: falla si una tabla con `branch_id` queda sin política.

**Fase 3 — pantallas** que leen la sucursal activa (Inicio, Reportes, Pacientes, Lista de espera, Nube, Casos), altas con la sucursal activa, «Todas las sucursales» solo para el perfil global, rótulos «Mes · Sucursal X».

**Fase 4 — doctores** por sucursal, sin acceso a datos de una sede de la que ya salieron.

**Fase 5 — datos existentes** (vista previa y aplicar), «ver como», registro de accesos entre sucursales y prueba de fugas final.

## 7. Riesgos al cerrar la separación
- **Recepción y Finanzas dejarán de ver las otras sedes** (es el objetivo). Hay que revisar, antes de aplicar, a quién se le asigna `branches.all`.
- **Pacientes sin sucursal ni citas** quedarán visibles solo para quien tenga `branches.all` hasta asignarles sucursal (Fase 5).
- **Roles con `clinic` en alcance** se verán como «Sucursales asignadas». Quien no esté en ninguna sucursal no verá nada.
- **Cuentas con una sola sucursal** no cambian.

## 8. Decisiones pendientes
1. Paciente que se atiende en otra sucursal: ¿compartido con registro, o traslado? (recomendado: compartido, con traslado como opción).
2. Chat: ¿cada sucursal tiene su propio número de WhatsApp/Instagram o comparten uno?
3. Catálogo de servicios y precios: ¿compartido? (recomendado sí; hay precios por sucursal ya soportados).
4. ¿Quién conserva «Todas las sucursales»? (recomendado: el propietario y quien tú indiques).

## 9. Avance
- **Fase 1** (20261214100000): aplicada.
- **Fase 2A + 2C** (20261214200000): implementada en este repositorio; ver `docs/HANDOFF.md` y `docs/sql-sucursales-fase2a-revision-pegar-en-supabase.sql`. Cubre los puntos 1 al 5 y 8 de «Base de datos»; el punto 7 quedó cubierto por la Fase 1 (`smyl_search_patients` y `smyl_patient_duplicates` ya usan el alcance del paciente).
- **Fase 2B** (funciones edge): pendiente.
- **Fase 3** (pantallas): Inicio, Reportes, Pacientes, Lista de espera y Agenda usan la sucursal de la cuenta; Nube, Casos y Ficha 360 pendientes.

## 10. Prueba de fugas final (2026-12-09, revisión independiente, solo lectura)

Método: se cargaron TODAS las migraciones en PostgreSQL en memoria (291 tablas, 297 políticas, 788 funciones, triggers y políticas de Storage) y se analizó qué funciones llaman, directa o indirectamente, a los candados centrales; lo que no pasó el filtro se revisó a mano. **Verificado en el código** (yo, tras el informe): hallazgos 1 y 2. El resto sale del informe del revisor y está sin comprobar contra producción.

**Resumen:** el núcleo está bien (pacientes, citas, cobros, notas, archivos, radiografías, cotizaciones y chat). Las fugas que quedan están en tablas periféricas que solo miran tenant + permiso y nunca entraron al registro porque **no tienen `branch_id`** (su sucursal se deriva por paciente o por llave foránea).

| # | Gravedad | Qué | Dónde (prueba) | Arreglo mínimo |
|---|---|---|---|---|
| 1 | Alta | `camila_casos` (simulaciones: foto frontal, nombre, teléfono, correo, diagnóstico, `paciente_id`): se leen y se pueden SOBRESCRIBIR en toda la clínica por cualquier rol con `clinical.read`/`clinical.write` | `20261125120000_smyl_camila_casos_clinical_scope.sql:18-41`; pantalla Casos `app.html:4637`; edge `sign-segmentation-masks`, `segment-teeth` | Política RESTRICTIVE por `paciente_id` con `smyl_can_access_patient`; prospectos (sin paciente) solo para el creador o el perfil global; `actorCanAccessPatient` en las dos funciones edge |
| 2 | Alta | Bucket `smyl-proposal-photos` (fotos «antes» y simulación): leer y listar con tenant + `proposal.read` | `20261014150000_smyl_secure_clinical_files.sql:180-184` | Función de ruta como `smyl_clinical_file_path_allowed`, exigiendo cotización visible |
| 3 | Media | Solicitudes ARCO (`smyl_data_rights_requests`) de todas las sucursales; `smyl_update_data_request` resuelve y revoca finalidades de un paciente ajeno | `20261123100000_smyl_privacy_rights.sql:180` | RESTRICTIVE por paciente + validar en la RPC |
| 4 | Media | Negociaciones de cita (`_negotiations`, `_events`, `_deliveries`, `_channel_events`): teléfono y datos de toda la clínica con `schedule.read` | `20261026200000:90,96`, `20261026210000:86,89`; `smyl-schedule.js:616-618` | RESTRICTIVE vía `smyl_appointment_requests` |
| 5 | Media | Reseñas, invitaciones de reseña y casos profesionales: legibles por cualquier integrante sin permiso | `20261014130000:57-59`, `20261014110000:44` | Lectura por quien edita el perfil del profesional o con acceso al paciente |
| 6 | Media | Bitácora de auditoría con el contenido de filas clínicas de todas las sucursales (roles con `audit.read` sin `branches.all`) | `20261012190000_smyl_clinic_core.sql:570-571` | RESTRICTIVE solo global o por entidad |
| 7 | Media | RPC `security definer` que escriben por UUID sin validar sucursal (cobro de cita, material, partidas de cotización, preferencias de cobranza, borrador CFDI que se devuelve antes de validar) | catálogo final | Chequeo de cita/paciente/pago al inicio + prueba por función |
| 8–12 | Baja | Bitácoras menores por permiso de tenant; Nube y simulaciones sin paciente visibles a toda la clínica; configuración legible; oráculo de consentimiento IA en 5 funciones edge; nota imprecisa en el registro (`smyl_purchase_batches` ya filtra por sucursal vía `smyl_purchase_batch_access`, `20261119100000:76-84`) | ver informe | ver informe |

**No pudo comprobarse (producción):** `camila_casos` se crea fuera de las migraciones y pudo recibir políticas a mano; políticas de Storage creadas desde el panel; si alguna migración reciente aún no está aplicada. Comprobación sugerida (solo lectura): `select policyname, cmd, qual from pg_policies where tablename='camila_casos';` y `select policyname, qual from pg_policies where schemaname='storage';`.

**Funciones edge verificadas como correctas:** `periodontal-summary`, `claude`, `mila-transcribe`, `mila-realtime-session`, `mila-clinical-dictation`, `radiograph-analyze`/`-qc` (salvo el oráculo del hallazgo 11), `cloud-share`, `cloud-classify`, `facturapi`, `gmail-send-proposal`; `muse-*` solo actúa sobre conversaciones asignadas al usuario. `smyl-pay`, `lana-inbox` y `meta-send` quedaron cubiertos por la 2B y no se repasaron línea por línea.

**Siguiente lote recomendado (en orden):** 1) `camila_casos`; 2) `smyl-proposal-photos`; 3) ARCO; 4) negociaciones; 5) reseñas y casos profesionales; 6) RPC del hallazgo 7; 7) bitácora de auditoría; 8) ampliar la prueba permanente de candados (2C) para que falle con toda tabla con `patient_id`/`paciente_id` cuya política de lectura no use un candado de paciente o sucursal; 9) bajas.
