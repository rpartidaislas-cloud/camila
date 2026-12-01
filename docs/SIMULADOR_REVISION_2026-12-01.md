# Simulador de sonrisa SMYL · Revisión a fondo y propuesta (2026-12-01)

Revisión de Claude Code (Opus) para discutir con GPT/Codex antes de cambiar nada. Todo lo dicho aquí se verificó en el código de `main`; las rutas llevan línea para que se pueda comprobar.

**Objetivos del dueño:**
1. Simplificarlo al máximo.
2. Lenguaje no técnico.
3. Que sea muy intuitivo.
4. Que razone mejor. Ejemplo real: con una foto de una paciente con brackets, pone carillas pero no quita los brackets. Hay más casos así.

---

## 1. Cómo está hoy (en una página)

### Hay tres simuladores encimados
| Archivo | Quién lo usa | Cómo genera |
|---|---|---|
| `simulacion-rapida.html` (13,757 líneas) + capa `smyl-studio.js` que lo reacomoda | **Camino principal**: botón «Simulación rápida de sonrisa» / «Nueva simulación» en `app.html:1392, 1466, 2110` | gpt-image-2, recorte de la boca, **sin máscara**, prompt de `smile-modes.js` + `visual-simulation.js`. **Sin análisis previo de la foto** (`SMYL_VISUAL_PREVIEW_ENABLED = true`, `simulacion-rapida.html:10188`). |
| `simulacion.html` (12,454 líneas) | Enlace secundario «Flujo clínico y editor» (`app.html:1393`) | Análisis con Claude (parámetros estéticos) → render local → gpt-image-2 **con máscara de 6 coronas** (contrato `hybrid-2d-v4`). |
| `revision-clinica.html` (4,388 líneas) | Dentista, desde «Revisión clínica avanzada» | Prompt propio `construirPromptCarillasIA()` (`:935`), foto completa, sin máscara, proveedor por defecto del servidor (Gemini salvo secreto). Pide **arriba y abajo**. |

Además: `revisionclinica.html` (copia vieja, 3,246 líneas) y `analizar-foto` (WhatsApp/LANA) con un prompt genérico.

**Consecuencia:** con el mismo tono e intensidad, el paciente, la recepción y el dentista obtienen resultados distintos (otro modelo, otra arcada, «intensidad» significa cosas distintas).

### El camino principal paso a paso (lo que vive el usuario)
Portada → Foto (con «Editar foto», «Añadir otra foto», «Simular esta foto», «Añadir intraoral») → **Cambio** («Alinear» / «Alinear y mejorar») → **Zona** («Arriba / Abajo / Ambos») → **Claridad** (20 tarjetas con código: A1, B2, D4, BL1…) → **Revisión** (indicación opcional por texto/voz) → Generar → Resultado.

- **8–9 toques** como mínimo y unos **15 controles opcionales** en el camino.
- 3 decisiones reales, y una de ellas (tono) entre **20 códigos**.

---

## 2. Diagnóstico por objetivo

### 2.1 Razonamiento (el más importante)

**No existe ningún paso que «entienda» la foto y cambie la estrategia.** La IA de imagen recibe la foto y un prompt fijo según lo que se eligió en pantalla; nadie le dice qué hay en esa boca.

**Por qué no quita los brackets.** El prompt ordena conservar todo lo que no entienda:
- `smile-modes.js:18`: *«Preserve tooth count and identity, facial features, retractors, lips… Never … erase disease signs. **If detail is unclear, preserve it.**»*
- `visual-simulation.js:125`: *«PRESERVE TISSUE AND PHOTOGRAPH … Preserve crop, angle, perspective…»*
- En ningún prompt de generación se dice que el aparato de ortodoncia **no es anatomía** y debe retirarse. Para el modelo, los brackets están «sobre el diente» y los respeta.
- En la ruta con máscara (`simulacion.html`) es **imposible** por diseño: el alambre cruza entre dientes, fuera de las 6 islas de la máscara, y el render local copia la luminancia original (el bracket queda «fantasma»).

**El mismo problema aplica a:**

| Situación en la foto | ¿Se detecta hoy? | Qué pasa |
|---|---|---|
| Brackets, alambre, ligas, retenedor, alineadores | No | Carillas encima del aparato |
| Diente ausente / espacio grande | No | Puede inventar o dejar un hueco raro |
| Diente oscuro aislado (endodoncia) | No | Lo aclara sin advertir que necesita tratamiento |
| Coronas o implantes | No | Los trata como dientes naturales |
| Niño / dientes de leche o mixtos | No | Simula carillas a un menor |
| Sonrisa parcial, labio tapando, pocos dientes visibles | Solo geometría en la ruta clínica; **no** en la principal | Gasta una generación y sale mal |
| Foto de perfil, no dental, borrosa, oscura | Solo en `analizar-foto` (WhatsApp) | En el simulador principal no se revisa |
| Encía inflamada / recesión | Texto libre que nadie usa | Se conserva sin aviso |
| Apiñamiento severo | No; depende de que el usuario elija «Alinear» | Si elige solo tono, se ve forzado |

**Ya hay piezas aprovechables:**
- `claude/index.ts:74` tiene un análisis clínico estructurado (`CLINICAL_PHOTO_ANALYSIS_ACTION`) con categorías `orthodontic`, `implant`, `restoration`… pero **no está conectado al simulador**.
- El análisis de `simulacion.html` devuelve `contraindicaciones_visibles` (`:1895`), pero **nunca llega al prompt ni bloquea nada**.

**Tampoco se verifica el resultado.** Los controles posteriores son por píxel (colores de marca, cambio de luminancia); no hay una revisión que pregunte «¿quedaron brackets?», «¿cambió el número de dientes?», «¿cambió la cara?».

**Además hay contradicciones internas.** El análisis de Claude en `simulacion.html` le pide a la imagen «corrige la línea media», «retroinclinación 1-3°» (`:5143-5167`), mientras el contrato v4 le dice «solo acabado de material, no diseñes una sonrisa nueva». Son instrucciones que el modelo no puede cumplir a la vez.

### 2.2 Simplicidad
- **Tres simuladores** y, dentro del principal, **tres capas** (HTML original, «modo rápido» y «estudio» que mueve el DOM).
- Controles duplicados y ocultos: dos configuradores, dos selectores VITA, «Laboratorio avanzado» con `display:none`, botones `hidden`, insignia «build vector-editor-v1».
- El paso «Revisión» repite lo ya elegido.
- No existe «Solo blanquear / solo carillas»: el estudio convierte `veneers` en `combined` a la fuerza (`smyl-studio.js:442`). Un paciente con dientes rectos ve una alineación que no necesita.
- Lado dentista: 79 botones, 17 sliders, 9 pestañas (3 dicen «Próximamente») y una pestaña «Configuración técnica» con «Supabase Function URL», «Publishable key», «Tenant ID».

### 2.3 Lenguaje
Lo que ve hoy alguien que no es dentista:
- Tonos **solo como código**: «A1», «B2», «D4», «BL1». Ya hay nombres sencillos en `smyl-studio.js:5` (`patientToneChoices`), pero solo se usan como etiqueta, no como opciones.
- «Claridad», «Guía VITA», «Bleaches», «arcada», «Estratificado / Monolítico», «Acabado del esmalte», «Intensidad: Natural / Armónico / Notable» (con «Natural» repetido en dos grupos).
- Descripciones con «valor», «croma», «saturación»: *«Marfil claro cálido-neutro, de alto valor y croma contenido»*.
- Errores técnicos: *«El control local no pudo construir una región continua segura para las seis coronas»*, más «Motivo detectado: <fallos del contrato>» (`simulacion-rapida.html:1935-2026, 5716-5726`).
- «Score estético 74/100» en el resultado y en el WhatsApp al paciente: calificar su sonrisa con un número puede sentirse mal.

### 2.4 Intuitivo
- **La foto no se revisa antes de gastar una generación.** La cámara detecta la cara, pero no que se vean los dientes, la luz ni el enfoque: «✓ ¡Perfecto! Sonríe» aparece aunque la boca esté cerrada. El aviso de «foto no sirve» llega después de pulsar Generar.
- **Compartir:** exige guardar en expediente (con nombre) antes, y el WhatsApp de `compartirConPaciente` (`simulacion-rapida.html:12920`) abre `wa.me` **solo con texto**, sin la imagen ni un enlace.
- Avisos legales repetidos en 4 lugares; basta uno corto bajo la imagen.
- En `simulacion.html` se elige el tono **antes** de tener la foto.

### 2.5 Errores de lógica encontrados (independientes del rediseño)
1. `abrirRevisionClinica()` (`simulacion.html:7064-7101`) guarda en `imagen_url` la imagen **ya simulada**, no la original: el dentista vuelve a poner carillas sobre carillas.
2. `simulacion-rapida.html` no envía consentimiento de IA (`aiConsent`); si se activa `SMYL_REQUIRE_SIM_AI_CONSENT`, el camino principal deja de funcionar.
3. El dentista no tiene historial: cada guardado sobrescribe `simulacion_url`. No se guarda prompt, modelo ni parámetros de cada generación.
4. Recepción ya no puede leer `camila_casos` (requiere `clinical.read` desde `20261125120000`); el comentario de `revision-clinica.html:240` está desactualizado.
5. `simulacion.html` bloquea el zoom (`user-scalable=no`), y probablemente sale «Abre en Safari para la cámara» dentro de la app de iPhone (por verificar).

---

## 3. Propuesta

### 3.1 Un solo motor: Entender → Decidir → Generar → Verificar

```text
Foto ──► 1. ENTENDER (visión, JSON cerrado)
          ¿Qué hay en esta boca? brackets, dientes visibles, faltantes, diente oscuro,
          coronas, dentición infantil, calidad de foto…
     ──► 2. DECIDIR (tabla fija en código, sin texto libre del modelo)
          bloquear · avisar · agregar instrucciones · sugerir modo
     ──► 3. GENERAR (un solo prompt por contrato, con «hechos del caso»)
     ──► 4. VERIFICAR (visión: antes vs después)
          ¿quedó aparato? ¿cambió el número de dientes? ¿cambió la cara?
     ──► Resultado + «Lo que tomamos en cuenta» en lenguaje simple
```

**Paso 1 · Entender** (acción nueva en `supabase/functions/claude/index.ts`, p. ej. `analyze_smile_case_v1`, reutilizando el esquema de `CLINICAL_PHOTO_ANALYSIS_ACTION`). Salida mínima:

```json
{
  "photo_ok": true, "photo_problem": "none|no_teeth|blurry|dark|profile|not_dental|lips_cover",
  "upper_front_teeth_visible": 6,
  "orthodontic_appliance": "none|brackets_metal|brackets_ceramic|aligners|retainer|lingual",
  "child_teeth": false,
  "missing_or_gap": [{"where": "11-21", "size": "small|large"}],
  "single_dark_tooth": false,
  "crowns_or_implants": false,
  "gum_concern": false,
  "crowding": "none|mild|severe",
  "confidence": 0.0
}
```

**Paso 2 · Decidir** (tabla en JS; ningún texto libre del modelo pasa al prompt):

| Si… | Entonces | Lo que ve el usuario |
|---|---|---|
| Foto no sirve | **Bloquear** antes de generar (no se gasta cupo) | «No se ven bien los dientes. Toma otra con sonrisa amplia y buena luz.» |
| Dientes de leche / niño | **Bloquear** | «Esta simulación es para adultos.» |
| Brackets / retenedor / alineadores | Agregar bloque **«quitar aparato»** al prompt y forzar el camino sin máscara de islas | «Te mostramos tu sonrisa **sin brackets**, como quedaría después del tratamiento.» |
| Falta un diente / espacio grande | No inventar; avisar | «Ese espacio puede necesitar implante o puente. Coméntalo con tu dentista.» |
| Diente oscuro aislado | Simular, pero avisar | «Un diente se ve más oscuro: tu dentista revisará la causa.» |
| Apiñamiento severo y eligió solo color | Sugerir | «¿Quieres verlos también alineados?» |
| Coronas o implantes | Simular y avisar | «Vimos coronas o implantes; el color final puede variar.» |
| Encía con problema | Simular sin tocar encía y avisar | «Tu dentista revisará tus encías.» |

Bloque de prompt para aparatología (con prioridad sobre «If detail is unclear, preserve it»):
> *REMOVE ORTHODONTIC APPLIANCE: brackets, archwire, ligatures, elastics and bands are not patient anatomy. Remove them completely and reconstruct the natural facial enamel underneath before applying the requested change. This overrides any instruction to preserve unclear detail.*

**Paso 3 · Generar:** un prompt corto y jerárquico (hechos del caso → objetivo → permitido / prohibido → comprobación). Quitar instrucciones contradictorias (línea media / retroinclinación en contrato de «solo material») y el bloque `stylePrompt` que se construye y no se envía.

**Paso 4 · Verificar:** una llamada de visión con antes y después que devuelva `appliance_remaining`, `tooth_count_changed`, `face_or_lips_changed`, `change_visible`. Si falla, **no regenerar solo** (cuesta); marcarlo en pantalla: «La vista previa aún muestra parte de los brackets. ¿Probar otra versión?».

**Costo estimado por simulación:** +2 llamadas de visión baratas (entender y verificar) sobre 1 imagen de gpt-image-2 en calidad alta. El paso 1 además **ahorra** imágenes que hoy se gastan en fotos que no sirven.

### 3.2 Flujo para el usuario: 3 pasos, ~4 toques

1. **Foto.** «Tomar foto de la sonrisa» (galería como enlace). Ilustración y 3 consejos. Al tomarla, el paso «Entender» la revisa en segundos: ✓ «Se ven bien tus dientes» o un aviso concreto.
2. **¿Qué quieres ver?** 3 tarjetas con miniatura real:
   - «Dientes más blancos» (solo color),
   - «Dientes alineados»,
   - «Sonrisa completa» (alinear + carillas).

   Debajo, 3 círculos de color: **Natural · Blanco · Muy blanco**. Botón único: **«Ver mi nueva sonrisa»**. Zona = «dientes de arriba» por defecto (en «Más opciones»).
3. **Antes y después** a pantalla completa con deslizador. Abajo: «Lo que tomamos en cuenta» (brackets retirados, aviso de diente oscuro…), y botones **Enviar por WhatsApp (con imagen)** · **Guardar** · **Probar otro color**.

**A «Opciones avanzadas» / modo dentista:** VITA y Bleach con código, acabado, intensidad, estratificado/monolítico, indicación por voz, intraoral de referencia, varias vistas, editor de diseño, cotización con IA, puntuación.

**Eliminar:** paso «Revisión», portada antigua oculta, segundo configurador, «Laboratorio avanzado», botones ocultos, pestañas «Próximamente», «Configuración técnica».

### 3.3 Lenguaje: diccionario de reemplazos

| Hoy | Propuesta |
|---|---|
| A1 / B1 / BL1… | Natural · Blanco · Muy blanco (el código queda para el dentista) |
| Claridad | ¿Qué tan blancos? |
| Arcada superior / inferior / ambas | Dientes de arriba / de abajo / ambos |
| Igualar el tono actual | Conservar mi color |
| Estratificado / Monolítico | (oculto) o Más natural / Más uniforme |
| Recalcular diseño | Probar otra versión |
| Revisión visual automática terminada · ORIENTATIVO | Vista previa lista |
| Score estético 74/100 | (quitar para pacientes) |
| ALINEACIÓN + CARILLAS (deslizador) | Después |
| Intraoral / Extraoral | Foto de cerca de los dientes / Foto de la cara |
| «El control local no pudo construir una región continua…» | «No pudimos ver bien tus dientes. Toma otra foto con la boca más abierta.» |
| «Motivo detectado: …» | (solo en el registro técnico, no en pantalla) |

Regla: el usuario nunca ve nombres de modelos, contratos, máscaras ni códigos; el código de soporte va en letra pequeña y solo en errores.

### 3.4 Unificar
- **Un solo motor** (módulo compartido) para paciente, recepción y dentista. El dentista usa el mismo pipeline con más controles, no otro prompt.
- Retirar `revisionclinica.html` y el prompt propio de `construirPromptCarillasIA()`.
- Guardar cada generación (`smyl_simulation_generations`, migración nueva): foto, análisis, decisiones, prompt completo, modelo, requestId y **calificación del dentista** (👍/👎 + motivo: «no quitó brackets», «cambió la encía», «tono incorrecto»). Eso da historial y un banco de casos reales para medir si los cambios mejoran.

---

## 4. Plan por fases

| Fase | Qué | Quién (según `AGENTS.md`) | Riesgo |
|---|---|---|---|
| **0 · Bugs** | `abrirRevisionClinica` guarda la original; consentimiento en el camino rápido; zoom en `simulacion.html` | Claude | Bajo |
| **1 · Razonamiento** | Acción `analyze_smile_case_v1` + tabla de decisión + bloque «quitar aparato» + bloqueo de fotos inservibles antes de generar | Claude | Medio (prompt y costo) |
| **2 · Verificación** | Verificador antes/después y aviso en pantalla; tabla de generaciones con 👍/👎 | Claude (+ migración) | Medio |
| **3 · Flujo de 3 pasos** | Nueva pantalla de foto → «¿Qué quieres ver?» → antes/después; colores con nombre; «Solo blanquear» | Codex (visual) + Claude (lógica de modos) | Medio |
| **4 · Lenguaje** | Diccionario aplicado a pantallas y errores | Codex | Bajo |
| **5 · Unificar y limpiar** | Un motor, dentista sobre el mismo pipeline, borrar capas/duplicados | Claude + Codex | Alto (mucho código) |

Para medir: un set de ~20 fotos de prueba (con brackets, diente faltante, diente oscuro, niño, sonrisa parcial, foto mala) y una tabla de «¿lo manejó bien?» antes y después de cada fase. **No subir fotos reales de pacientes al repo** (`AGENTS.md`).

---

## 5. Preguntas para discutir con GPT

1. **Brackets:** ¿mostrar la sonrisa sin aparato (después del tratamiento) siempre, o preguntar al usuario «¿Quieres verla sin brackets?»? ¿Y con alineadores transparentes o retenedor fijo?
2. **¿Bloquear o avisar?** ¿Qué casos deben impedir la simulación (niños, foto no dental) y cuáles solo avisar (diente oscuro, faltante)?
3. **Colores:** ¿3 opciones (Natural / Blanco / Muy blanco) bastan para el paciente? ¿Qué tono VITA corresponde a cada una (propuesta: A2 / A1–B1 / BL2)?
4. **«Solo blanquear» vs «carillas»:** ¿son dos opciones distintas para el paciente o una sola con distinta intensidad?
5. **Verificador:** ¿marcar y dejar decidir al usuario, o regenerar automáticamente una vez cuando hay aparato residual (cuesta otra imagen)?
6. **Unificación:** ¿se conserva `simulacion.html` (ruta con máscara de 6 coronas) o se retira a favor de la ruta sin máscara + verificador? La máscara protege la cara, pero impide quitar brackets y cerrar espacios.
7. **Dentista:** ¿qué controles avanzados de verdad usa (tono VITA, forma, encía)? El resto se puede esconder o borrar.
8. **Compartir:** ¿enlace público temporal a la imagen (expira en 7 días) o enviar la imagen como archivo por WhatsApp?

---

## 6. Anexo · archivos clave
- `simulacion-rapida.html` · `smyl-studio.js` · `my-smyl-studio.js` · `visual-simulation.js` · `smile-modes.js` · `visual-composition.js`
- `simulacion.html` (`generateSimulation` `:5983`, `analizarConClaude` `:5068`, `construirPromptGemini` `:5131`, `abrirRevisionClinica` `:7064`)
- `revision-clinica.html` (`construirPromptCarillasIA` `:935`)
- `supabase/functions/claude/index.ts` (generación `:993-1040`, proveedor `:424-458`, análisis clínico `:74`)
- `supabase/functions/segment-teeth/index.ts`, `supabase/functions/analizar-foto/index.ts`
- `docs/CARILLAS_SIMULATION_CONTEXT.md` (no menciona ortodoncia ni criterios de exclusión: conviene agregar una sección)
