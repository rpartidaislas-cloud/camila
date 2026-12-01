# Simulador de sonrisa SMYL · Revisión a fondo y propuesta (2026-12-01)

> **Estado:** ronda 1 (Claude) → ronda 2 (GPT) → **acuerdo en la sección 0**. Las secciones 1-6 son el diagnóstico original; donde contradigan a la sección 0, manda la sección 0.

Revisión de Claude Code (Opus) para discutir con GPT/Codex antes de cambiar nada. Todo lo dicho aquí se verificó en el código de `main`; las rutas llevan línea para que se pueda comprobar.

**Objetivos del dueño:**
1. Simplificarlo al máximo.
2. Lenguaje no técnico.
3. Que sea muy intuitivo.
4. Que razone mejor. Ejemplo real: con una foto de una paciente con brackets, pone carillas pero no quita los brackets. Hay más casos así.

---

## 0. Acuerdo Claude + GPT (ronda 2) — esto es lo que se implementa

GPT revisó la propuesta y la contrastó con el código (confirmó: imagen simulada como original en la revisión clínica, `veneers` forzado a `combined`, instrucciones contradictorias de cerrar/conservar espacios). Claude aceptó sus correcciones; abajo, lo acordado y lo que Claude agregó.

### 0.1 Principios
1. **Observar, no diagnosticar.** El análisis reporta lo *visible* con tres estados — `detectado` / `no_observado` / `incierto` — y **confianza por elemento**, no un número global. Nada de «falta un diente», «endodoncia», «implante» ni «es un niño» por foto.
2. **Cada objetivo tiene su contrato y su región autorizada** (un solo motor, varias regiones). Nunca se abandona la protección del resto de la foto: se compone sobre el original y se mantienen las comprobaciones actuales (la máscara del modelo es guía, no garantía).
3. **Lo que no se pidió, no cambia.** Pedir color no quita brackets ni mueve dientes.
4. **Ilustración, no predicción.** Ningún texto promete un resultado de tratamiento.
5. **Trazabilidad desde el primer día:** consentimiento antes de cualquier procesamiento (incluido el análisis previo), historial de cada generación y costo medido.

### 0.2 Los tres objetivos (pantalla sencilla, contrato preciso)
| Entrada para el usuario | Contrato | Región autorizada |
|---|---|---|
| **Aclarar mis dientes** | Solo color/brillo. No cambia forma, posición ni aparatología. | Interior de los dientes seleccionados |
| **Verlos alineados** | Posición aparente de las coronas; conserva el carácter de los dientes; **sin** acabado cerámico. | Coronas y sus límites locales |
| **Diseñar mi sonrisa** | Contorno y acabado de los dientes elegidos dentro de los límites de la ilustración. **No** activa alineación completa por sí solo (se quita el forzado de `smyl-studio.js:442`). | Contornos de los dientes seleccionados |

**Brackets (opción contextual):** solo aparece si el análisis detecta aparatología.
- Texto: **«Mostrar la sonrisa sin brackets»** · *Vista previa ilustrativa; no predice el resultado de tu tratamiento.*
- Preseleccionada en «Verlos alineados» y «Diseñar mi sonrisa»; **desactivada** en «Aclarar» (salvo que el usuario la marque). Siempre fácil de cambiar.
- La instrucción nombra **el aparato detectado** y el área autorizada (no «quita todo dispositivo»). Región = aparato visible + superficies que oculta (banda dental continua, no las 6 islas).
- Si el aparato tapa demasiado, el sistema lo dice: lo reconstruido es una interpretación visual, no la anatomía real.

### 0.3 Bloquear / avisar (acordado)
| Situación | Acción |
|---|---|
| Foto no dental, dientes no visibles, calidad insuficiente | Pedir otra foto **antes** de generar |
| Detección `incierta` relevante | Pregunta breve («¿Tienes brackets?») o dejarlo a revisión profesional |
| Brackets visibles | Opción contextual (0.2) |
| Espacio o posible ausencia | **Conservar** por defecto; reconstruir solo con elección explícita y contexto profesional |
| Diente oscuro / posible restauración | Sin diagnóstico ni promesa de color; aviso prudente («Tu dentista revisará este diente») |
| Posible alteración de encía | Conservarla; no simular salud periodontal |
| Posible menor | Confirmar con datos del paciente o una pregunta; **no** decidir solo por la foto |

### 0.4 Verificador: cuatro estados, según el objetivo
- **Aceptable** → disponible para comparar y compartir.
- **Requiere revisión** → p. ej. quedó parte del aparato; se muestra con aviso.
- **Rechazado** → cambió la cara, aparecieron/se fusionaron dientes, se alteró tejido protegido. Se guarda internamente para investigar; **no** se presenta como simulación lista ni se puede compartir.
- **No se pudo verificar** → se muestra con aviso; la visión automática también se equivoca.

Los criterios dependen del objetivo (alinear *debe* mover posiciones; aclarar *no*). Complementa, no reemplaza, las comprobaciones por píxel actuales. Sin regeneración automática.

### 0.5 Color
- Accesos rápidos **Natural · Blanco · Muy blanco** como preferencia visual con **referencia interna configurable** (propuesta inicial: A2 · A1/B1 · 0M1, a validar visualmente en varias fotos).
- **Corregir nomenclatura:** VITA Bleached = **0M1–0M3**; **BL1–BL4 es la escala de Ivoclar**. Hoy la interfaz las mezcla bajo «Bleaches» (`smyl-studio.js:489`, `simulacion-rapida.html:1023`). No se presentan como equivalentes.
- El carrusel profesional completo **se conserva** en modo profesional; los accesos rápidos no lo sustituyen.

### 0.6 Resultado y compartir
- Pantalla: antes/después · cambios solicitados · avisos pertinentes · Guardar · Compartir · Probar otra variante. **Sin puntuación estética** para el paciente.
- Confirmación breve de lo elegido junto al botón de generar (sin pantalla de «Revisión» aparte).
- **Errores por causa comprobada**: un fallo interno al construir la región de edición **no** se traduce en «abre más la boca»; se conserva la foto para reintentar.
- Compartir: (1) archivo por el menú del sistema donde el navegador lo soporte (comprobar), (2) descarga como respaldo, (3) envío por la mensajería de SMYL, (4) **enlace protegido con caducidad y revocación**. *Agregado de Claude:* las URL firmadas de Supabase no se revocan una por una, así que el enlace debe ser un **token propio revocable**; ya existe ese patrón en `smyl_proposal_shares` (`20261119160000`) y se puede reutilizar. El destinatario ve una advertencia breve de que es una simulación.

### 0.7 Historial, consentimiento y costo
- Tabla de generaciones (migración nueva): referencia al original y al resultado, objetivo y parámetros, versiones de prompt/contrato, modelo y requestId, resultado del verificador, evaluación del profesional, consumo y estado. Las variantes quedan ligadas entre sí.
- *Agregado de Claude:* el costo se registra en **`smyl_ai_operations`** (ya existe, `20261124120000`) para medir costo total, tiempo de espera, tasa de fallos y ahorro por fotos rechazadas **antes** de llamar «barato» al análisis previo. «No consume cupo» es una decisión comercial aparte.
- La evaluación del dentista sirve para medir calidad. **Usar fotos clínicas para pruebas o entrenamiento requiere una decisión y autorización separadas.**
- Recepción **no** gana acceso al expediente clínico completo para que el simulador funcione: solo lo autorizado para su función.

### 0.8 Orden de trabajo acordado
1. **Base correcta:** original ≠ resultado en la revisión clínica; consentimiento en el camino rápido (también para el análisis previo); quitar contradicciones de objetivos (forzado `veneers→combined`, «cerrar espacios» vs «conservar», órdenes DSD dentro del contrato de «solo material»).
2. **Historial y trazabilidad** (tabla de generaciones + `smyl_ai_operations`).
3. **Análisis previo con incertidumbre + tabla de reglas** (0.3), sin cambiar todavía la interfaz.
4. **Verificación y región por objetivo**, incluida la opción «sin brackets».
5. **Interfaz de 3 pasos y lenguaje**; después, retirar duplicados **solo cuando** la ruta antigua ya use el motor común y se compruebe la equivalencia (no se borran rutas al inicio).

**Banco de pruebas:** ~20 fotos para empezar (brackets metálicos y cerámicos, alineadores, espacio, diente oscuro, sonrisa parcial, foto mala, perfil, luz baja), ampliado antes de sustituir rutas, con criterios de aceptación escritos. **Nunca** fotos reales en el repositorio.

### 0.10 Marco regulatorio en México (requisitos de diseño, no opinión legal)

> **Importante:** esto traduce el marco aplicable a decisiones de producto. **No afirma cumplimiento** de ninguna ley ni NOM: los textos oficiales debe revisarlos un asesor regulatorio/sanitario y el responsable clínico. Complementa `docs/COFEPRIS_CLASIFICACION_IA.md` y `docs/SMYL_COFEPRIS_READINESS.md`.

**A. ¿El simulador es un dispositivo médico (software)?** — COFEPRIS / LGS art. 262 / NOM-241-SSA1-2021 (definición de software como dispositivo médico, ScDM).
- El riesgo aparece si el **uso previsto** es diagnosticar, prevenir, vigilar o tratar. El análisis previo nuevo (0.1–0.3) es justo lo que podría acercarlo a esa línea.
- Requisitos de diseño:
  1. **Declaración de uso previsto** escrita y visible: «Ilustración estética de una posible apariencia. No diagnostica, no indica tratamiento, no predice resultados».
  2. El análisis previo sirve **solo para adaptar la ilustración y la calidad de la foto**. Al paciente **nunca** se le muestran hallazgos clínicos; los avisos son prudentes y remiten al dentista (0.3).
  3. Al profesional se le muestran como **«observaciones visuales de la foto»**, pendientes de su criterio, igual que las fotos clínicas (`FORBIDDEN_CLAIM`, confirmación humana).
  4. No usar en producto ni ventas «diagnóstico», «detecta enfermedades», «predice».
- Pregunta al asesor: ¿el análisis previo con estados `detectado/incierto` mantiene al simulador fuera de ScDM?

**B. Publicidad de servicios de salud** — LGS arts. 300-312 y Reglamento de la LGS en Materia de Publicidad (vigila COFEPRIS); PROFECO para publicidad engañosa.
- Una simulación **enviada al paciente** dentro de su atención es comunicación clínica; **usada para promocionar** (redes, perfil público, anuncios) es publicidad.
- Requisitos de diseño:
  1. **Marca visible en la imagen exportada**: «Simulación ilustrativa · no es un resultado real» (no solo en la pantalla).
  2. Una simulación **no** puede publicarse como «caso antes/después»: esos requieren fotos reales del tratamiento terminado, autorización escrita del paciente y aprobación de la clínica (regla que ya existe en el perfil público).
  3. Sin promesas, superlativos ni garantías en textos y mensajes (ya hay filtro en el perfil; aplicarlo a los mensajes del simulador).
  4. **Menores:** la LGS restringe su aparición en publicidad; una simulación de un menor nunca se usa para promoción.
  5. Precio o «cotización» que acompañe la simulación: orientativo y con la leyenda correspondiente (PROFECO).
- Pregunta al asesor: ¿qué leyenda exacta lleva la imagen compartida y si el envío por WhatsApp desde la clínica cuenta como publicidad?

**C. Datos personales** — **nueva LFPDPPP** (publicada el 20 de marzo de 2025). Foto del rostro y de la boca con información de salud = **dato personal sensible**.
- Requisitos de diseño:
  1. **Consentimiento expreso y por escrito** del paciente (firma autógrafa, firma electrónica o un mecanismo de autenticación), **antes** de enviar la foto a cualquier IA, incluido el análisis previo. Una casilla marcada por el personal **no basta** como evidencia: se propone firma en pantalla o confirmación del paciente por un canal autenticado (p. ej. enlace por WhatsApp), guardando fecha, versión del texto y medio.
  2. **Aviso de privacidad** de la clínica que mencione la finalidad «simulación estética con apoyo de IA», que los proveedores (OpenAI, Google, Anthropic) procesan la imagen **fuera de México** como encargados, y cuánto tiempo se conserva.
  3. Menores: consentimiento de madre, padre o tutor.
  4. Derechos ARCO: poder localizar, entregar y, cuando proceda, cancelar las simulaciones de una persona (ligado a la tabla de generaciones 0.7). Ver `docs/PRIVACIDAD_ARCO.md`.
  5. Minimización: el análisis y la generación reciben el **recorte de la boca** cuando baste, no el rostro completo; sin entrenamiento con fotos de pacientes salvo autorización separada (0.7).
- Pregunta al asesor: ¿el envío a proveedores de IA es «remisión» a encargados o «transferencia»? ¿Qué cláusulas contractuales se requieren?

**D. Expediente clínico** — NOM-004-SSA3-2012 (expediente) y NOM-024-SSA3-2012 (sistemas de información de salud).

> **Decisión del dueño (2026-12-01):** las simulaciones **no forman parte del expediente clínico**. Se guardan **aparte, en el perfil del paciente, como referencia** (tabla `smyl_patient_case_archive`, separada de notas, estudios y consentimientos clínicos). La pantalla dice «Guardar en su perfil». Aun así se conserva el historial (sin sobrescribir), la bitácora y el acceso por permisos; si un dentista decide usar una simulación como parte de la atención, lo anota él en el expediente.
- Si la simulación se guarda en el expediente del paciente, forma parte de él:
  1. **No se sobrescribe ni se borra** (hoy `revision-clinica` sobrescribe `simulacion_url`): historial con versiones (0.7).
  2. Bitácora de quién generó, vio, aprobó y compartió.
  3. Acceso por permisos y alcance validados en el servidor (recepción solo lo de su función).
  4. El **consentimiento informado del tratamiento** es otro documento; la simulación no lo sustituye ni lo implica.

**E. Ejercicio profesional**
- La simulación que se comparte desde la clínica identifica a la clínica y, si la revisó, al profesional con su cédula (ya hay cédula en el perfil público).
- El criterio clínico y la decisión de tratamiento son siempre del profesional.

**Cambios que esto agrega al plan (0.8):**
- Fase 1: declaración de uso previsto; consentimiento con evidencia (firma o confirmación del paciente) antes del análisis previo; minimización (recorte).
- Fase 2: historial inmutable y bitácora de acceso/compartido.
- Fase 4: textos de avisos revisados contra «no diagnosticar».
- Fase 5: marca «Simulación ilustrativa» en la imagen exportada; bloqueo de uso publicitario de simulaciones de menores.
- Antes de lanzar: revisión del asesor regulatorio con las preguntas de A, B y C.

Fuentes consultadas (resúmenes; confirmar en DOF / Cámara de Diputados):
- Reglamento de la LGS en Materia de Publicidad, texto en Cámara de Diputados (última reforma DOF 08/09/2022): https://farmacopea.org.mx/Repositorio/LegislacionFiles/RLGSMP-04-V-00.pdf
- LGS, Título Décimo Tercero (Publicidad): https://mexico.justia.com/federales/leyes/ley-general-de-salud/titulo-decimo-tercero/capitulo-unico
- LFPDPPP 2025 (texto): https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf · resumen KPMG: https://kpmg.com/mx/es/tendencias/2025/04/flash-nueva-ley-federal-de-proteccion-de-datos-personales-en-posesion-de-los-particulares.html
- COFEPRIS, Guía para el Registro Sanitario de Dispositivos Médicos (incluye checklist de ScDM): https://www.gob.mx/cms/uploads/attachment/file/910280/Gu_a_para_la_obtenci_n_del_Registro_Sanitario_de_Dispositivos_M_dicos.pdf
- IMDRF SaMD (publicado por gob.mx): https://www.gob.mx/cms/uploads/attachment/file/403515/IMDRFSaMD_21.33_WGN12FINAL2014.pdf

### 0.11 Antes y después: se conserva, con encuadre legal (decisión del dueño, 2026-12-01)

El comparador antes/después **se queda**; es la pieza principal del simulador. Lo que cambia es cómo se rotula y qué lo acompaña, para que muestre de forma gráfica lo que se puede lograr sin prometer (LGS publicidad, PROFECO: información veraz y que no induzca a error).

1. **Rótulos:** «Hoy» / «Propuesta» (no «Después», que suena a resultado). Título: «Así podría verse tu sonrisa».
2. **Realista por diseño:** la propuesta solo usa cambios que se trabajan en clínica (tonos de guía real, proporciones y número de dientes conservados, encía y rostro intactos, 0.1-0.4). Si el verificador la marca como «Rechazada», no se muestra como propuesta.
3. **«Lo que haría falta»** bajo el comparador: qué se ilustró (color, forma, posición, sin brackets) y con qué tratamiento suele lograrse (blanqueamiento, carillas en N dientes, ortodoncia), con «Lo confirma tu dentista en consulta». Sin tiempos, precios garantizados ni porcentajes.
4. **Opción de dos propuestas** (cuesta una imagen más, a elección): «Cambio sutil» y «Cambio completo», para mostrar un rango en vez de un único resultado.
5. **Casos reales de la clínica** junto a la simulación: antes/después **reales** del mismo tratamiento, con autorización escrita del paciente y aprobación de la clínica (reutiliza los casos del perfil público). Se rotulan «Caso real» y la simulación «Simulación ilustrativa»; nunca se mezclan.
6. **Seguimiento del resultado real:** al terminar el tratamiento, la clínica toma la foto final y se muestra **Hoy · Propuesta · Resultado real**. Con autorización, ese caso se vuelve un antes/después real publicable y además mide qué tan fiel fue el simulador.
7. **Marca discreta en la imagen exportada:** «Simulación ilustrativa» en el lado de la propuesta; una línea de aviso: «Ilustración. El resultado depende de tu valoración, tus dientes y el tratamiento.»
8. **Fuera de publicidad:** una simulación no se publica como caso de éxito ni con menores; para promocionar, se usan los casos reales del punto 5.

### 0.12 Respuestas propuestas y textos (borrador de SMYL para el asesor)

> Posición de trabajo de SMYL para llevar al asesor, **no opinión legal**. Los textos son borradores para que él los apruebe o corrija.

**P1 · ¿El análisis previo lo mantiene fuera de software como dispositivo médico?**
Posición: **sí, si se cumplen estas cinco condiciones** (el riesgo lo define el uso previsto, no la técnica):
1. El análisis solo sirve para dos cosas: decidir si la foto sirve y adaptar la ilustración (p. ej. quitar brackets en la imagen). No produce conclusiones sobre la salud.
2. Al paciente no se le muestra ningún hallazgo; solo mensajes neutros y la remisión al dentista.
3. Al profesional se le muestra como «elementos visibles en la foto», sin palabras de enfermedad, gravedad ni urgencia (mismo filtro `FORBIDDEN_CLAIM` que fotos clínicas).
4. El análisis no se guarda como dato clínico del expediente; queda solo en el registro técnico de la generación.
5. Ni la pantalla ni la venta dicen «detecta», «diagnostica» o «evalúa tu salud».

Declaración de uso previsto (visible en el simulador y en los términos):
> «El simulador de sonrisa de SMYL crea una ilustración estética de cómo podría verse tu sonrisa a partir de una fotografía. No diagnostica, no detecta enfermedades, no indica tratamientos ni predice resultados. La valoración y las decisiones clínicas corresponden a tu dentista.»

**P2 · Leyenda de la imagen y WhatsApp.**
Posición: tratar **toda** imagen compartida con el mismo cuidado que publicidad (misma leyenda, sin promesas), aunque se envíe a un paciente propio. Así da igual cómo la clasifique el asesor. Distinguir:
- Enviada a **un paciente propio** dentro de su atención → comunicación informativa (probablemente no publicidad).
- Enviada a **prospectos**, en redes, perfil o anuncios → publicidad: aplica la normativa de publicidad sanitaria y PROFECO (información veraz, comprobable y que no induzca a error, LFPC art. 32), y en WhatsApp requiere plantilla de **marketing** y que la persona haya aceptado recibir mensajes.
- Una simulación **nunca** se usa como «caso de éxito»; para promoción, solo casos reales autorizados (0.11).

Textos:
- **Dentro de la imagen** (esquina del lado «Propuesta»): `Simulación ilustrativa · No es un resultado real`
- **Pie de la imagen exportada:**
  > «Imagen creada con apoyo de inteligencia artificial a partir de tu fotografía. Muestra una posible apariencia; el resultado real depende de tu valoración clínica, de tus dientes y del tratamiento. {Clínica} · Responsable: {Dr(a). Nombre}, Céd. Prof. {número}.»
- **Mensaje de WhatsApp** (al paciente propio):
  > «Hola {nombre}, te compartimos la simulación de sonrisa que hicimos en {Clínica}. Es una ilustración: muestra una posible apariencia, no un resultado garantizado. En tu valoración te explicamos qué tratamiento haría falta y qué se puede lograr en tu caso. ¿Agendamos?»

**P3 · ¿Remisión o transferencia? ¿Qué cláusulas?**
Posición: es **remisión** a encargados, porque los proveedores de IA procesan la foto **por cuenta y según instrucciones** de SMYL, sin usarla para fines propios. Cadena: **clínica = responsable** → **SMYL = encargado** → **OpenAI / Google / Anthropic = subencargados**. La remisión no requiere un consentimiento adicional del paciente, pero:
- La **finalidad** (simulación con IA) sí requiere el consentimiento expreso y por escrito del paciente por tratarse de datos sensibles (0.10 C).
- El aviso de privacidad debe mencionar el uso de proveedores de IA fuera de México.
- Condición técnica para sostener que es remisión: usar **solo** servicios que contractualmente no entrenan con los datos (API de pago; **no** niveles gratuitos que reservan el uso para mejorar el servicio) y, donde exista, retención mínima o nula. **Verificar los términos vigentes de cada proveedor.**

Cláusulas mínimas (contrato clínica ↔ SMYL y términos SMYL ↔ proveedores):
1. Tratar los datos solo para la finalidad y según instrucciones del responsable.
2. Prohibición de uso propio, venta y entrenamiento de modelos.
3. Confidencialidad del personal con acceso.
4. Medidas de seguridad (cifrado en tránsito y reposo, control de acceso, bitácoras).
5. Lista de subencargados y su país; aviso previo de cambios.
6. Notificación de vulneraciones de seguridad sin demora.
7. Apoyo para atender derechos ARCO.
8. Devolución o eliminación al terminar el servicio y plazos de conservación.
9. Derecho de auditoría o evidencia de cumplimiento.

Pendientes de SMYL: publicar la lista de subencargados, incluir estas cláusulas en los términos para clínicas, y revisar que el proveedor de imagen por defecto use un plan sin entrenamiento.

Fuentes de apoyo (confirmar en texto oficial): LFPDPPP 2025 (https://www.diputados.gob.mx/LeyesBiblio/pdf/LFPDPPP.pdf); remisión vs. transferencia (https://idconline.mx/corporativo/2026/11/03/transferencia-vs-remision-datos-a-proveedores-sin-permiso, https://www.taxtodaymexico.com/remision-y-transferencia-de-datos-personales-son-lo-mismo/); LFPC art. 32 (https://mley.mx/LFPC/articulo/32/).

### 0.13 Avance
- **Fase 1 (2026-12-01, hecha en código):** revisión clínica con foto original; consentimiento de IA enviado al servidor y verificación de la autorización del paciente cuando el simulador se abre desde el consultorio (revocada = siempre se rechaza; faltante = se rechaza solo con `SMYL_REQUIRE_SIM_AI_CONSENT=true`); «Carillas» vuelve como objetivo propio; se quitó el `stylePrompt` muerto y las órdenes DSD pasan a contexto en el contrato v4; textos «Guardar en su perfil» y declaración de uso previsto. **Falta de la fase 1:** firma del paciente como evidencia para simulaciones sin paciente ligado (requiere la tabla de la fase 2).

- **Fase 3 (2026-12-01, hecha en código):** análisis previo de la foto (`analyze_smile_case_v1`, sin cupo de imágenes, tope diario por clínica), reglas fijas en el cliente (`smyl-case-rules.js`), opción «Mostrar la sonrisa sin brackets» en la ruta rápida, bitácora con `analysis`/`analysis_request_id` y costo por tokens. Falta: medir con fotos reales, ruta con máscara (fase 4), verificador (fase 4). Detalle en `docs/HANDOFF.md`.

- **Fase 4 (2026-12-01, hecha en código):** verificador del resultado (`verify_smile_result_v1`): compara antes/después, cuatro estados con veredicto determinista en código según el objetivo, sin regeneración automática, lo rechazado no se acepta/guarda/comparte; bitácora con `verdict`/`verification`/`parent_request_id` y costo por tokens. La ruta con máscara (`simulacion.html`) no se tocó: el retiro de aparato con máscara es imposible por diseño; pregunta abierta para el dueño (retirar esa ruta o limitarla a casos sin aparato). Falta: calibrar umbrales con fotos reales; decidir plazo y base legal para conservar internamente resultados rechazados. Detalle en `docs/HANDOFF.md`.

### 0.9 Lo que decide el dueño
1. ¿Aprobado este orden (0.8) para empezar por el punto 1?
2. Referencias de color para Natural / Blanco / Muy blanco (propuesta: A2 / A1–B1 / 0M1).
3. ¿El análisis previo y la verificación consumen cupo de la clínica o los absorbe SMYL?
4. Fotos para el banco de pruebas: ¿de dónde salen (casos de demostración con autorización, imágenes sintéticas)?
5. ¿Quién es el asesor regulatorio/sanitario que revisará las preguntas de 0.10 A, B y C antes de lanzar?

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
