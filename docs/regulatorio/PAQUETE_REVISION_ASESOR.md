# Paquete de revisión para el asesor regulatorio

Fecha: 9 de diciembre de 2026. **No es opinión legal.** Los textos oficiales (Ley General de Salud, reglamentos, NOM, lineamientos de software como dispositivo médico) no son accesibles desde el entorno de desarrollo; nada de lo que sigue afirma qué dicen ni que SMYL cumpla una norma. Lo que se pide es una **decisión escrita** sobre las preguntas de abajo.

## Qué se quiere hacer
Que la revisión de radiografías de SMYL describa con más precisión lo que ve (panorámica, periapical, aleta de mordida y cefalometría lateral), usando vocabulario radiológico por modalidad, **sin diagnosticar**: cada observación es una **señal candidata por confirmar**, solo la ve el profesional y la decisión clínica es siempre suya. Criterio vigente del producto (`docs/COFEPRIS_CLASIFICACION_IA.md`): *SMYL no diagnostica; muestra apoyos que un profesional confirma o descarta.*

## Estado actual (hecho comprobable en el repositorio)
- **No hay nada activo.** El prompt de radiografías, el servidor y el cliente no cambiaron. Se preparó material de diseño en `docs/evidencia/` (cuatro fichas) y agentes de revisión en `.claude/agents/`.
- El punto 4.1 de `COFEPRIS_CLASIFICACION_IA.md` sigue abierto: **no se activa el motor real de radiografías sin la clasificación**.
- Cada ficha pasó revisión científica (referencias verificadas) y una compuerta interna de lenguaje (`docs/regulatorio/REGISTRO.md`). **Esa compuerta no es aprobación regulatoria.**
- Salvaguardas ya en el diseño: salida solo para el profesional; prohibido nombrar enfermedades (ni con atenuantes), normalidad, riesgo, pronóstico, tratamiento, urgencia, indicación de estudios, derivación y texto para el paciente; sin cifras de desempeño atribuidas a SMYL.

## Decisiones que se le piden (por orden de importancia)

**1. Clasificación del uso previsto.** ¿La lectura por modalidad con vocabulario radiológico (descripción de zonas, señales candidatas, límites de la imagen) cambia la clasificación respecto de la señal genérica actual? ¿Qué vía aplica si entra en la definición de software como dispositivo médico?

**2. Contrato del informe (`supabase/functions/_shared/radiograph-contracts.ts`).** Hoy:
- cada hallazgo del informe **exige** `priority` con valores `routine`, `soon` o `urgent` (líneas 17, 38 y 153);
- el informe **exige** la sección `complementaryStudies` (línea 18);
- `parseRadiographReport` (líneas 144–157) no aplica el filtro de lenguaje a las secciones ni a los hallazgos.

Las fichas prohíben urgencia, prioridad e indicación de estudios como salida de SMYL. Por la etiqueta del cliente, el informe parece escribirlo el profesional y no el modelo, pero un campo obligatorio de urgencia ligado a un hallazgo que nació de un candidato del modelo debe valorarse. *Opciones a decidir:* eliminar el campo, hacerlo opcional, o reetiquetarlo como decisión exclusiva del profesional.

**3. Alcance del filtro de lenguaje.** `FORBIDDEN_CLAIM` (línea 44) solo rechaza: diagnóstico, confirmado, certeza, definitivo, inequívoco, «sin duda», concluyente, patognomónico, «seguro de» y «es una caries». **No** rechaza nombres de entidades («absceso», «quiste», «periodontitis apical»), normalidad («normal», «sin hallazgos»), atenuantes («compatible con»), pronóstico, tratamiento, urgencia ni etiquetas ortodónticas. Está medido con casos de prueba (`tests/radiograph-forbidden-claim-coverage.test.mjs`, `docs/regulatorio/BRECHA_FORBIDDEN_CLAIM.md`). *Decisión:* ampliar el filtro, probar con vectores contra el modelo, o ambas. Ampliarlo cambia el comportamiento de producción.

**4. Cefalometría.** Necesitaría un **contrato propio**: sin `priority`, sin `complementaryStudies`, sin campos de norma ni rango, y con las mediciones marcadas como pendientes de validar. ¿Una medición cefalométrica asistida (puntos y ángulos) entra en la misma clasificación que el apoyo radiográfico? ¿Mostrar normas poblacionales la cambia?

**5. Preguntas concretas que decide también el asesor** (mientras no respondan, rige el defecto conservador):

| # | Pregunta | Defecto vigente |
|---|---|---|
| 5a | ¿Puede SMYL **nombrar otra modalidad** de imagen o indicar que se requiere otra? | No |
| 5b | ¿Puede **sugerir repetir la toma**? | No |
| 5c | ¿Puede **señalar zonas incidentales** (carotídea, sinusal, ATM) con un aviso para que el profesional valore una derivación? | No avisa ni deriva |
| 5d | ¿Cabe describir la **profundidad aparente** (esmalte/dentina) sin que sea estadificación? | Sin estadificar |
| 5e | ¿Señalar signos de relación tercer molar–conducto (que la literatura usa para estratificar riesgo quirúrgico) es una función pronóstica? | Se describe como señal sin riesgo |
| 5f | ¿Puede SMYL **medir la vía aérea**? | Fuera |
| 5g | ¿Qué **lenguaje de incertidumbre** es aceptable? | Solo descriptivo («aparente», «zona», «no valorable») |

**6. Etiquetado y publicidad.** ¿Hace falta una leyenda en pantalla para estas funciones de apoyo? ¿Qué puede y qué no puede decirse en ventas y publicidad? ¿Puede citarse literatura científica en pantalla o solo internamente? *Defecto:* la evidencia es de uso interno y no se cita ni se publican cifras.

## Qué se le entrega
- `docs/COFEPRIS_CLASIFICACION_IA.md` (criterio vigente y preguntas previas).
- `docs/evidencia/fichas/` (cuatro fichas; solo «Qué puede observarse» y «Qué NO debe afirmarse» serían insumo de un prompt).
- `docs/regulatorio/REGISTRO.md` (qué se revisó, cuándo, y lo pendiente).
- `docs/regulatorio/BRECHA_FORBIDDEN_CLAIM.md` (medición del filtro).

## Qué no se ha hecho
No se consultó normativa. No se midió el desempeño de SMYL. No hay validación clínica. No se ha probado nada contra un modelo real con estas reglas.

## Propuesta de cadencia
Revisión **antes de cada activación** de un módulo de IA clínica y **trimestral** para nuevas disposiciones o criterios de COFEPRIS sobre software y publicidad en salud, con la conclusión anotada en `REGISTRO.md` a nombre del asesor.
