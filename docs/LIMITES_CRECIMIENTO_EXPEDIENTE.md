# Límites de crecimiento del expediente dental

Fecha: 2026-12-10 · Rama `claude/stoic-allen-tupn8n`

## Problema

El expediente dental es un único documento JSON por paciente (`smyl_dental_records.document`).
Dos listas dentro de ese documento sólo crecen:

| Lista | Regla | Límite anterior | Efecto al llegar |
|---|---|---|---|
| `studies` (radiografías) | Las originales son inmutables: no se pueden quitar del documento, ni archivadas | 20 | El paciente ya no podía recibir otra radiografía. Además, el botón de subir **no hacía nada ni avisaba** |
| `findings.events` (hallazgos) | Historial sólo de alta (corregir o resolver agrega un evento) | 200 | El odontograma del paciente quedaba bloqueado para siempre |

Además, cada guardado copia el documento completo en `smyl_dental_versions` (auditoría).

## Etapa A — publicada con la migración `20261210100000_smyl_dental_growth_limits.sql`

- Topes: **60 radiografías** y **1000 eventos**. El tope real sigue siendo el tamaño del
  documento (500 KB), que ya validaba el servidor. Un evento ocupa ~250 B (1000 ≈ 250 KB);
  una radiografía sin marcas, ~400 B.
- La validación de hallazgos dejó de ser cuadrática (búsquedas en objeto en vez de recorrer
  la lista por cada evento). 1000 eventos encadenados se validan en PGlite en segundos.
- El mismo tope vive en el cliente (`SmylDentalModel.limits`), y el servidor sigue siendo la
  autoridad.
- Al llegar al límite, el usuario ve un mensaje claro (antes, silencio). Cuando quedan 5
  espacios o menos para radiografías, se avisa al preparar cada una.
- No cambia ninguna otra regla: originales inmutables, hallazgos sólo de alta,
  periodontograma cerrado inmutable, revisión optimista, permisos.

**Orden de publicación:** primero la migración, luego la interfaz. Si se publica la interfaz
sin migración, una radiografía 21–60 se prepara pero el servidor rechaza el guardado (no se
pierde nada; el borrador queda sin guardar).

## Etapa B — diseño propuesto (no implementado)

Objetivo: que ninguna lista crezca sin límite dentro de un documento que se reescribe y se
copia completo en cada guardado.

1. **Radiografías a tabla propia.** `smyl_dental_studies(tenant, patient, id, type, label,
   date, asset, notes, marks, created_at, archived_at)`, una fila por estudio, inmutable en
   `asset`. El documento deja de cargar `studies`; el cliente los lee aparte (paginados).
   Migración: copiar `document->'studies'` a la tabla (idempotente por id) y mantener una
   lectura de compatibilidad mientras el cliente viejo exista.
2. **Hallazgos a tabla de eventos.** `smyl_dental_finding_events` (sólo inserción, con
   `supersedes` como FK a la misma tabla y un índice único parcial que impida reemplazar dos
   veces). El estado vigente por pieza sale de una vista. El odontograma carga los vigentes y
   el historial se pide por pieza.
3. **Versiones.** Con (1) y (2) fuera del documento, `smyl_dental_versions` sólo guarda
   notas por pieza y periodontograma, y deja de crecer en forma cuadrática.
4. **Riesgo principal:** dos fuentes de verdad durante la transición. Mitigación: el
   servidor escribe sólo en tablas a partir de una fecha de corte y el documento queda de sólo
   lectura para esas listas; pruebas de equivalencia documento ↔ tablas con datos sintéticos.

Esfuerzo estimado: 2 a 3 sesiones (migración + compatibilidad + cliente + pruebas).
Recomendación: hacerla cuando algún paciente real pase de ~40 radiografías o ~600 eventos.
Se puede medir con una consulta de sólo lectura sobre `jsonb_array_length` por paciente.
