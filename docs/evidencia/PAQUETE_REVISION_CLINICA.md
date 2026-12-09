# Paquete de revisión para el responsable clínico

Fecha: 9 de diciembre de 2026. Estado: borrador para revisión. **Nada de esto está activo en SMYL**: ni el prompt de radiografías ni el servidor cambiaron.

## Qué se le pide
Que revise **cómo debe describir SMYL una radiografía** y responda las decisiones de abajo. Con sus respuestas, cada ficha pasa de `revisada-compuerta` a `aprobada-clinica` y recién entonces se pueden redactar los módulos de prompt.

No se le pide validar cifras ni citas. Las fichas son material de diseño interno, no se muestran a pacientes ni se usan en publicidad.

## Qué haría SMYL (y qué no)
- **Describe lo visible** con vocabulario radiológico (radiolucidez, radiopacidad, contorno, superposición) y lo marca como **señal candidata por confirmar**.
- **Declara los límites** de la modalidad y de la calidad de la imagen. Una zona no legible se declara «no evaluable»; nunca se rellena.
- **No diagnostica**: no nombra enfermedades ni siquiera con atenuantes («compatible con», «probable»), no dice «normal» ni «sin hallazgos», no da pronóstico, riesgo, tratamiento, urgencia ni prioridad, no indica estudios ni deriva, y no escribe texto para el paciente.
- **Solo el profesional lo ve**, y la decisión clínica es siempre suya.

## Cómo responder
Cada decisión trae una **propuesta por defecto (conservadora)**. Basta con «acepto» o con la corrección. Si una respuesta toca el uso previsto del software, también la decide el asesor regulatorio (ver `docs/regulatorio/PAQUETE_REVISION_ASESOR.md`); mientras tanto rige la propuesta por defecto.

## A. Decisiones que valen para las cuatro modalidades

| # | Decisión | Propuesta por defecto |
|---|---|---|
| A1 | **Lenguaje de incertidumbre.** ¿Qué expresiones se aceptan? | Solo descriptivas: «aparente», «zona», «no valorable en esta imagen». Quedan fuera «compatible con <enfermedad>», «sugiere», «probable». |
| A2 | **Otra toma.** ¿SMYL puede sugerir repetir la toma o pedir otra modalidad? | No. Declara «lectura limitada» y explica el límite; repetir o pedir otra imagen es decisión del profesional. |
| A3 | **Guía de selección que adopta la clínica** (ADA/AAOMR 2026, europea/SEDENTEXCT, normativa mexicana). | La clínica indica cuál. Hace falta el **texto completo**: los resúmenes que se pudieron abrir no traen las indicaciones concretas. |
| A4 | **Edad, embarazo y pediatría.** ¿Qué límites deben figurar? | Aclarar que los criterios derivan de estudios mayoritariamente en adultos y que en dentición infantil o mixta no hay evidencia que los respalde. |
| A5 | **Cotejo con texto completo.** ¿Quién verifica las cifras que solo se leyeron en resumen? | Un profesional designado, antes de cualquier uso. Mientras tanto no se usan cifras en pantalla. |

## B. Decisiones por modalidad

### Panorámica
- **B1. Hallazgos incidentales** (región carotídea, senos, ATM, estiloides): ¿se señalan como zonas a revisar y, si sí, con qué aviso? *Defecto:* se **describen por localización** como zonas que el profesional puede revisar; no se avisa ni se deriva. Si se quiere un aviso o una derivación, lo decide además el asesor.

### Periapical (lente de endodoncia)
- **B2. Orden de lectura.** ¿Sirve la secuencia propuesta (calidad → corona/restauración → conductos y obturación descrita sin calificarla → región periapical → soporte óseo → estructuras vecinas) o la clínica sigue otro protocolo? *Defecto:* acepto la secuencia como orden de lectura, no de prioridad clínica.
- **B3.** Una obturación se describe **sin calificarla** (no «corta», «sobreextendida», «deficiente»). ¿De acuerdo? *Defecto:* sí.

### Aleta de mordida
- **B4. Profundidad aparente.** ¿Se describe hasta esmalte o tercio de dentina y con qué vocabulario (ICDAS/ICCMS u otro)? *Defecto:* se describe localización y extensión aparente sin estadificar; el criterio lo pone el profesional. Si se estadifica, también lo decide el asesor.
- **B5. Furcas y cálculo.** Su rendimiento en aleta es bajo en los estudios. *Defecto:* no se describen furcas ni cálculo.
- **B6.** Una superficie solapada se declara «no evaluable». *Defecto:* sí.

### Cefalometría lateral
- **B7. Normas.** ¿SMYL muestra normas (por población, sexo y edad) o se limita a los puntos? *Defecto:* sin normas y sin comparar con ninguna; el análisis lo elige el profesional.
- **B8. Valores numéricos** (ANB, SNA, SNB, Wits, inclinaciones): ¿se muestran y con qué tolerancia, dado el error de identificar puntos? *Defecto:* se muestran como **medición por validar**, con los puntos visibles, sin indicar rango ni desviación y sin nombrar clase ni patrón.
- **B9. Vértebras cervicales.** *Defecto:* fuera; solo se declara si son visibles como calidad de imagen y no se asigna estadio de maduración.
- **B10. Vía aérea.** *Defecto:* fuera hasta una decisión explícita (adenoides, apnea y respiración oral nunca se nombran).

## Lo que no se puede decidir con estas fichas
- Si una función como esta puede usarse en la práctica sin más trámite: es una **decisión regulatoria**, no clínica.
- El rendimiento de SMYL: **no se ha medido**. Las cifras de las fichas son de estudios de investigación, con población y límites propios.

## Dónde está el detalle
`docs/evidencia/fichas/` (una por modalidad: fuentes, síntesis, qué puede observarse, qué no debe afirmarse y huecos) y `docs/evidencia/README.md` (flujo y estados).
