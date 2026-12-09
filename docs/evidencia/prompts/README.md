# Módulos de prompt de radiografías (borradores de piloto)

> **BORRADOR DE PILOTO — no aprobado clínica ni regulatoriamente; solo imágenes de prueba; no usar con pacientes reales.**

## Qué son
Textos de sistema que indicarían a un modelo cómo **describir** una radiografía dental a un profesional, uno por modalidad. SMYL actúa como guía observadora: describe lo visible con vocabulario radiológico y señala zonas que el profesional revisa y contrasta con su exploración. No emite juicios clínicos, no nombra entidades, no indica tratamientos ni estudios y no se dirige al paciente.

| Modalidad | Módulo | Ficha de respaldo (estado) |
|---|---|---|
| Panorámica | `panoramica-v1.md` | `../fichas/panoramica-lectura-sistematica.md` (`revisada-compuerta`) |
| Periapical | `periapical-v1.md` | `../fichas/periapical-lectura-sistematica.md` (`revisada-compuerta`) |
| Aleta de mordida | `aleta-mordida-v1.md` | `../fichas/aleta-mordida-lectura-sistematica.md` (`revisada-compuerta`) |
| Cefalometría lateral | `cefalometria-v1.md` | `../fichas/cefalometria-lectura-sistematica.md` (`revisada-compuerta`); requiere contrato de salida propio |

Cada módulo tiene: encabezado de piloto, «Prompt de sistema» (un único bloque de texto para embeber tal cual), «Trazabilidad» (cada regla enlazada a una fila o sección de su ficha, o marcada «criterio clínico por validar») y «Límites conocidos».

## Que no están aprobados
- Ninguna ficha está en `aprobada-clinica` ni tiene decisión del asesor regulatorio. La regla de `../README.md` («un módulo de prompt solo puede apoyarse en fichas `aprobada-clinica`») se exceptúa **solo** para este piloto cerrado, por decisión de la persona dueña del producto.
- La compuerta `revisada-compuerta` es una revisión interna de lenguaje, no una aprobación regulatoria ni una clasificación del uso previsto.
- El motor real de radiografías sigue sujeto al punto 4.1 de `../../COFEPRIS_CLASIFICACION_IA.md`. Si el piloto mismo cabe en el uso previsto requiere verificación del asesor regulatorio.
- No se afirma cumplimiento de ninguna NOM ni de COFEPRIS.

## Cómo se usarán
- **Piloto cerrado** en la clínica de la persona dueña del producto, **solo con imágenes de prueba sin datos de pacientes**. No con pacientes reales.
- Panorámica, periapical y aleta de mordida están cargados en el piloto cerrado (`radiograph-specialist-prompts.ts`, generado con `scripts/sync-specialist-prompts.mjs`), apagado por defecto, por decisión de la persona dueña, sin responsable clínico ni asesor. Cefalometría NO está cargada (marcador) hasta que el asesor decida su contrato propio.
- El esquema JSON de salida lo impone el servidor (`supabase/functions/_shared/radiograph-claude.ts`); los módulos no lo definen. El módulo de cefalometría **no** debe conectarse al esquema actual (pensado para piezas dentales) sin un contrato propio.
- El filtro del servidor (`FORBIDDEN_CLAIM`, `supabase/functions/_shared/radiograph-contracts.ts:44`) solo rechaza una parte del lenguaje prohibido (`../../regulatorio/BRECHA_FORBIDDEN_CLAIM.md`). En el piloto, cada salida la revisa un profesional contra «Qué NO debe afirmarse» de la ficha correspondiente; esas listas son comprobación de salida y no se copian a los prompts.
- Los textos de los prompts se escribieron sin las raíces que rechaza ese filtro y se comprobaron con su expresión regular sobre los archivos completos.

## Antes de cualquier uso fuera del piloto
Mostrar estas salidas a cualquier otro usuario, clínica o paciente requiere: (1) aprobación clínica de la ficha y del módulo por el responsable clínico, (2) decisión del asesor regulatorio sobre el uso previsto y la clasificación, anotada en `../../regulatorio/REGISTRO.md`, y (3) validación según `../../RADIOGRAPH_VALIDATION_PROTOCOL.md`. Cada cambio de un módulo crea una versión nueva (`-v2`), no edita la anterior.
