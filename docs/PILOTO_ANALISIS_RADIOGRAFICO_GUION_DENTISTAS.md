# Guion de prueba con dentistas — descripción radiográfica por IA (piloto cerrado)

Una hoja para la persona que modera la sesión. Dura unos 20 minutos por dentista. Sirve para saber si la herramienta le ahorra trabajo a quien revisa radiografías, no para validar nada clínico ni regulatorio.

## Reglas de la sesión (se leen en voz alta al inicio)

1. **Solo imágenes de prueba.** Ninguna radiografía de pacientes reales, ni nombres ni datos de nadie, en pantalla ni en las respuestas.
2. **Es una herramienta de prueba.** No diagnostica, no genera informe y no sustituye su criterio. Sus respuestas no se usan para ninguna decisión clínica.
3. **No se guarda nada en SMYL.** Las marcas «Ya la revisé» / «Descartar» solo viven en la pantalla. La moderación toma las notas aparte, sin nombres de pacientes.
4. **Quien usa la herramienta es la persona titular de la clínica autorizada del piloto.** Si el dentista invitado no es titular, la moderación maneja la pantalla y él o ella solo lee.
5. **No digas a la persona qué debería encontrar.** Si pregunta «¿está bien?», responde: «Dime qué te parece lo que dice, no si coincide con lo que yo creo».

## Preparación (moderación)

- La función `radiograph-specialist-pilot` desplegada con el bundle más reciente de la rama principal.
- Lab abierto en `app.smyldesign.ai/segmentacion-rx-lab.html`, recargado con Ctrl+Shift+R.
- Una o dos imágenes de prueba autorizadas (idealmente una nítida y una con defectos). Misma imagen para todos los dentistas, para poder comparar.
- Papel o documento aparte para notas. Anotar el tiempo de cada paso.

## Paso 1 — Antes de ver la salida (2 min)

Pregunta abierta, sin enseñar nada:

- «Cuando revisas una panorámica, ¿qué es lo primero que miras y cuánto tardas?»
- «¿Qué es lo que más trabajo te cuesta o más se te pasa?»

## Paso 2 — Primera lectura sin ayuda (3 min)

Pide que mire la imagen de prueba y diga en voz alta qué señalaría. Anota el tiempo y qué menciona. Esto es la línea base.

## Paso 3 — Con la herramienta (5 min)

Corre el análisis. Mientras espera, no expliques nada. Cuando aparezca la salida, pide que la lea en silencio y piense en voz alta. Anota:

- ¿Qué palabras o frases no entendió? (apunta las palabras exactas)
- ¿Qué señales abrió primero y cuáles ignoró?
- ¿Usó los botones «Ya la revisé» / «Descartar»? ¿Los entendió sin explicación?
- ¿Abrió el glosario? ¿Le sirvió?

## Paso 4 — Preguntas (8 min)

Anota la respuesta literal. Escala de 1 a 5 donde se indica.

**Claridad**
1. «¿Se entiende lo que dice?» (1 = nada, 5 = todo)
2. «¿Hay algo que se lea demasiado técnico o, al contrario, demasiado básico?»

**Utilidad**
3. «¿Te ahorra tiempo frente a revisar tú solo?» (1 = al contrario, te estorba; 5 = mucho)
4. «De las señales que salieron, ¿cuántas te dijeron algo que no habías visto?»
5. «¿Qué sobra? ¿Qué falta?»

**Confianza y límites**
6. «¿Alguna frase te sonó a que la herramienta ya está diciendo qué es o qué hay que hacer?» (anota cuál)
7. «¿Sentiste que te empuja hacia una conclusión?»
8. «¿Esto lo usarías en tu consulta? ¿En qué momento? ¿Qué tendría que cambiar?»
9. «Si fuera de pago, ¿qué esperarías que hiciera que hoy no hace?»

## Qué hacer con las respuestas

- Anotar cada palabra que no entendió: es lo que se añade al glosario o se evita en el prompt.
- Anotar cada frase de la pregunta 6: es la prueba de que algo se pasó de descripción a interpretación. Se manda a la compuerta regulatoria (`cofepris-guard`) antes de cambiar nada.
- Si 3 o más de 3 dentistas dan 2 o menos en la pregunta 3, **no seguir a la Fase 3** (integrar al banco de trabajo del paciente) hasta replantear qué se muestra.
- Resumir en `docs/HANDOFF.md` sin nombres ni datos de pacientes, y llevar el resumen al asesor regulatorio y al responsable clínico.

## Lo que esta prueba **no** demuestra

- No valida que lo descrito sea correcto: eso lo decide el responsable clínico con una lectura ciega contra radiografías de referencia.
- No dice nada sobre clasificación regulatoria. Sigue pendiente la respuesta del asesor (punto 4.1 de `docs/COFEPRIS_CLASIFICACION_IA.md`).
- Con 2–3 personas y una o dos imágenes no hay estadística; sirve para encontrar problemas de claridad y de lenguaje.
