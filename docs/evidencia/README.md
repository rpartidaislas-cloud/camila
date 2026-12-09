# Evidencia para el análisis radiográfico de SMYL

Objetivo: que SMYL describa mejor las radiografías **como guía observadora** para el profesional — lo que se ve, qué podría explicarlo y qué debe confirmar o descartar él — **sin diagnosticar**. Esta carpeta es el respaldo científico de cómo se diseñan los prompts; **no** es material para pacientes ni para publicidad.

## Flujo (cada modalidad pasa por todos los pasos)
1. **Búsqueda** — agente `evidence-searcher` → borrador en `fichas/<modalidad>-<tema>.md` con fuentes verificadas (DOI/PMID).
2. **Revisión científica** — agente `evidence-reviewer` (Opus): ¿existen las fuentes y dicen lo que la ficha afirma?
3. **Compuerta regulatoria** — agente `cofepris-guard`: lenguaje, uso previsto, cero afirmaciones de cumplimiento. Su entrada va a `../regulatorio/REGISTRO.md`.
4. **Módulo de prompt** — agente `dental-radiology-analyst`: borrador en `prompts/<modalidad>-vN.md`, cada regla enlazada a su fuente.
5. **Aprobación humana** — responsable clínico (contenido) y asesor regulatorio (uso previsto).
6. **Activación** — solo después, en el código, con validación según `../RADIOGRAPH_VALIDATION_PROTOCOL.md`. **Nada de esta carpeta está activo en producción por el solo hecho de existir.**

## Estados de una ficha
`borrador` → `revisada` (evidence-reviewer) → `revisada-compuerta` (cofepris-guard: sin objeciones de lenguaje; **no** es aprobación regulatoria) → `aprobada-regulatorio` (solo cuando el asesor regulatorio decide el uso previsto y queda anotado en `../regulatorio/REGISTRO.md` a su nombre) → `aprobada-clinica` (responsable clínico). Un módulo de prompt solo puede apoyarse en fichas `aprobada-clinica`.

## Modalidades y especialidades
Modalidades: panorámica, periapical, bitewing (aleta de mordida), oclusal, cefalometría lateral, CBCT (hoy solo contrato; sin interpretación).
Lentes de especialidad (orden de atención, no conclusión): endodoncia, periodoncia, ortodoncia/cefalometría, cirugía e implantes, patología oral.

## Reglas
- Ninguna referencia sin DOI/PMID abierto y comprobado. Lo no verificado se marca así y no sustenta nada.
- Nunca datos de pacientes ni imágenes clínicas reales.
- Cifras de estudios = cifras de esos estudios, no de SMYL.
- No se afirma cumplimiento de NOM ni de COFEPRIS.

## Índice
| Modalidad | Ficha | Estado |
|---|---|---|
| Panorámica | `fichas/panoramica-lectura-sistematica.md` | revisada-compuerta (lenguaje) — falta decisión del asesor y aprobación clínica |
| Periapical | `fichas/periapical-lectura-sistematica.md` | `revisada-compuerta` (lenguaje) — falta decisión del asesor y aprobación clínica |
| Aleta de mordida | `fichas/aleta-mordida-lectura-sistematica.md` | `revisada-compuerta` (lenguaje) — falta decisión del asesor y aprobación clínica |
| Cefalometría lateral | `fichas/cefalometria-lectura-sistematica.md` | `revisada-compuerta` (lenguaje) — falta decisión del asesor, contrato propio (ver registro) y aprobación clínica |

## Para decidir
- Responsable clínico: `PAQUETE_REVISION_CLINICA.md`.
- Asesor regulatorio: `../regulatorio/PAQUETE_REVISION_ASESOR.md`.
