# Revisión profesional · Fase 1 (solo pantalla)

Fecha: 2026-11-29 · Rama `claude/stoic-allen-tupn8n` · Sin migraciones, sin cambios
de permisos ni de datos clínicos. La evaluación por fecha se apoyará en Atenciones
(`smyl_encounters`) en la Fase 2.

## Alcance

1. Periodoncia: el acceso al periodontograma deja de vivir como botón suelto en
   la evidencia y pasa a la capa **Periodoncia**, con su contexto.
2. Contadores con unidad explícita.
3. Tres estados distintos en el centro de evidencia: sin evidencia, sin resultados
   con filtros y error de carga (más «cargando» y aviso de carga parcial).
4. Fecha sugerida de captura en la zona horaria de la clínica (antes era UTC).

## Matriz de funciones (antes → después)

| Función | Antes | Después | Archivo |
|---|---|---|---|
| Abrir periodontograma | Botón «Abrir periodontograma» visible en cualquier capa cuando existía un control guardado | Se retira ese botón. La acción principal de la capa Periodoncia abre el mismo editor (`periodontalEditor(ctx).open`) | `smyl-case-workspace.js` |
| Contexto periodontal | Sin fecha, estado ni autor visibles fuera del editor | Tarjeta en la capa Periodoncia: estado (en curso / cerrado / sin control), fecha civil del control, profesional cuando el historial lo trae (nunca se inventa), piezas y sitios con registro | `smyl-case-workspace.js`, `smyl-dental-record.js` (`map().periodontal`) |
| Acción de la capa Periodoncia | «Abrir periodontograma» / «Consultar periodontograma» / «Abrir pieza N» | «Iniciar control periodontal» / «Continuar control» / «Ver control cerrado» / «Registrar pieza N». Mismo editor, mismo guardado, mismos permisos | `smyl-case-workspace.js` |
| Comparar visitas e historial | Dentro del periodontograma | Sin cambios (sigue dentro del editor) | `smyl-periodontal-review.js` |
| Cambiar de capa | Solo cambia la vista | Sin cambios: no modifica datos | — |
| Contadores del historial de evidencia | «Fotos / Radiografías / Otros»; «Otros» restaba fotos de la sesión y estudios del total de archivos (podía dar cifras erróneas) | «fotografía(s) / radiografía(s) / documento(s)»; documentos = archivos que no son foto clínica ni radiografía | `smyl-case-workspace.js` |
| Estadísticas de IA | «N pendientes · N confirmadas» | «N sugerencias pendientes · N sugerencias confirmadas» | `smyl-case-workspace.js` |
| Estado de la sesión fotográfica | «N por confirmar» mezclaba sugerencias con etapas | «N sugerencias por confirmar» o «N etapas por completar» por separado | `smyl-case-workspace.js` |
| Botón de revisión fotográfica | «Revisar N sugerencias», «Revisar N de fotografías», «Revisar N observaciones» (el número mezclaba sugerencias, etapas y estudios) | «Revisar fotografías pendientes» en las tres rutas | `smyl-case-workspace.js` |
| Capas del mapa (chips) | aria-label «N registros» para todas | Unidad por capa en aria-label y title: piezas relacionadas, piezas con registro, piezas con valoración, hallazgos fotográficos, estudios, sugerencias por revisar | `smyl-case-workspace.js` |
| Centro de evidencia vacío | «Aún no hay evidencia clínica» también cuando la carga fallaba | Si falla una fuente y no hay elementos: «No pudimos cargar la evidencia» + Reintentar. Mientras carga: «Cargando evidencia clínica». Sin fallas: igual que antes | `smyl-evidence-center.js`, `smyl-evidence-center-integration.js` |
| Carga parcial | Silenciosa | Aviso «No se pudo cargar: …» con Reintentar sobre la lista | ídem |
| Sin resultados por filtro | «Ningún archivo coincide con los filtros» | Sin cambios | `smyl-evidence-center.js` |
| Estado de archivos del paciente | `SmylPatientEvidenceFiles.all().ready` siempre `true` | `ready` / `error` reales y `timezone` de la sucursal; nuevo `SmylPatient360.reloadFiles` | `smyl-patient-360.js` |
| Estado del expediente dental | Sin estado de carga expuesto | `SmylDentalProgress.status().loadState` | `smyl-dental-record.js` |
| Fecha sugerida al agregar evidencia | `toISOString()` (UTC: de noche sugería el día siguiente) | Fecha civil en la zona de la sucursal (predeterminada, o la primera con zona; si no, America/Mexico_City) | `smyl-evidence-center.js` |
| Radiografías: fecha opcional | Vacía por defecto | Sin cambios | — |
| Subida, versiones, archivado, categorías, permisos, revisión IA | — | Sin cambios | — |

## Privacidad

No se guarda nada clínico en almacenamiento local, registros ni telemetría. Los
nombres de fuentes en el aviso de error son genéricos (no incluyen datos del
paciente).

## Siguiente (Fase 2, requiere migración)

Avance por evaluación (Atención) en lugar de pendientes globales del paciente, y
tabla de vínculos evidencia ↔ atención.

---

# Fase 2 · Evaluación apoyada en Atenciones (2026-11-29)

Migración aditiva `20261206110000_smyl_encounter_evidence.sql` (requiere las de Consulta
`20261205120000`+). **En el repo; aplicar en el SQL Editor antes de usarla.** Sin la
migración, la pantalla se comporta exactamente como en la Fase 1.

## Modelo

`smyl_encounter_evidence_links`: «esta evidencia forma parte de esta Atención».
Liga por fuente + id (`patient_file`, `clinical_photo_study`, `dental_record`), igual que
las categorías de evidencia: no copia archivos, hallazgos ni decisiones. Sólo se liga o
quita con la Atención **abierta**; quitar revoca (no borra) y queda auditado. Escritura
sólo por `smyl_set_encounter_evidence` (el cliente la llama desde `smyl-encounters.js` v2; la integración del centro no consulta la base) (clinical.write + acceso al paciente y a la agenda
de esa Atención); lectura por RLS (clinical.read).

## Matriz (antes → después)

| Función | Antes | Después |
|---|---|---|
| Avance de la revisión (Diagnóstico) | Pendientes de toda la evidencia del paciente; una radiografía vieja bloqueaba la evaluación de hoy | Con Atención abierta y evidencia ligada: sólo cuenta esa evidencia. Lo de otras fechas se informa («N estudios de otras fechas siguen sin revisar; no bloquean») |
| Sin Atención abierta o sin evidencia ligada | — | Igual que antes (pendientes globales) |
| Resguardo de seguridad | — | Una foto o radiografía sin revisar con fecha del día de la Atención (o posterior) bloquea aunque no esté ligada; sólo lo de otras fechas deja de bloquear |
| Centro de evidencia | Sin relación con la Atención | Filtro «Todo el historial / Atención del …», etiqueta «En esta atención», y en «Más acciones»: «Ligar a esta atención» / «Quitar de esta atención» |
| Subir evidencia con Atención abierta | Sin relación | Lo nuevo de esa subida se liga solo: un elemento por archivo, sólo si todas las fuentes ya habían cargado, ventana de 2 min; nunca lo histórico |
| Atención cerrada | — | Su evidencia queda fija (el servidor lo impide) |
| Revisión, decisiones de IA, archivado, categorías, permisos | — | Sin cambios |

## Pendiente (Fase 3)

Mostrar la evidencia ligada en el resumen de la Atención (`smyl_encounter_overview`,
bloque Evidencia) y columna de cita/atención en `smyl_radiograph_sources`.

---

# Fase 3 · La evidencia ligada se ve en cada Atención (2026-11-29)

Migración aditiva de sólo lectura `20261206120000_smyl_encounter_evidence_summary.sql`
(requiere `20261206110000`). Función `smyl_encounter_evidence_summary(atención)`: tipo,
nombre y fecha de cada fuente ligada, con el mismo control de acceso que
`smyl_encounter_overview`. Una fuente que ya no existe se muestra como «no disponible».

**Radiografía → cita:** se resuelve con lo existente (radiografía → vínculo → Atención →
cita). No se agregan columnas a `smyl_radiograph_sources` (archivos inmutables) ni se
duplican datos.

| Función | Antes | Después |
|---|---|---|
| Bloque «Evidencia» de una Atención | Sólo estudios ligados a notas o procedimientos | Además, lo ligado desde Imágenes y estudios: «Radiografía · Panorámica · 29 nov 2026». Si el bloque está restringido, no se consulta |
| Archivo de evidencia | Sólo «En esta atención» para la abierta | Etiqueta de cada Atención anterior a la que pertenece el estudio («Atención del 2 mar 2025»; máximo 2 y «+N») |
| Sin la migración | — | El panel y el archivo quedan como en la Fase 2 |
