# Revisión: SAM (Segment Anything) para el análisis de radiografías

Fecha: 2026-12-08 · Estado: **revisión previa a implementar** (no hay código nuevo).
Alcance: radiografías 2D (panorámica, periapical, aleta de mordida). Fuera de alcance: CBCT/DICOM.

## 1. Veredicto

**Sí es viable, pero no como detector automático.** SAM no sabe qué es un diente ni una lesión: dibuja el contorno de *lo que se le
señala* (un clic o una caja). Por eso el uso defendible, técnica y regulatoriamente, es **«Delinear con IA»: el profesional señala una
estructura y SAM propone el contorno; él lo ajusta y lo aprueba.** No sirve para numerar piezas (FDI) ni para decir qué hay en la
imagen.

Recomendación en una línea: **SAM ligero en el navegador, con clic/caja del profesional, guardando el contorno en el contrato de
geometría que ya existe**, después de una prueba con casos reales autorizados y de la clasificación regulatoria pendiente. Un servidor
con GPU queda como segunda etapa, y sólo si la prueba lo justifica.

## 2. Lo que ya existe en SMYL (hallazgos del repositorio)

| Hallazgo | Dónde | Por qué importa |
| --- | --- | --- |
| La revisión actual localiza con un **modelo de visión (Claude) y cajas** normalizadas `{x,y,w,h}`, en recortes por región | `smyl-radiograph-analysis-client.js` | No hay máscaras ni contornos: SAM aporta justo lo que falta |
| Ruta v2 con **proveedor intercambiable**: `DentalXrayProvider` (simulado o HTTP con lista de hosts permitidos), bandera `tooth_ai_v1` | `supabase/functions/radiograph-analyze`, `_shared/radiograph-provider.ts` | Punto de enganche listo para un servidor de segmentación |
| El contrato de geometría ya acepta **`polygon`**: coordenadas `source-normalized` en [0,1], **3 a 64 vértices**, sin duplicados, área mínima | `smyl-radiograph-contracts.js`, `smyl_radiograph_geometry_valid` | Una máscara de SAM hay que convertirla a ≤64 vértices |
| Candidatos de IA inmutables (≤16 KB), decisiones con revisión (confirmar / corregir / descartar) | `smyl_radiograph_candidates`, `smyl_radiograph_decisions` | El contorno propuesto por SAM encaja como *corrección* con autor y versión |
| **Anotaciones de referencia con geometría** y conjuntos de evaluación por varios anotadores | `smyl_radiograph_reference_annotations`, `eval_sets` | Ya existe dónde guardar el «gold standard» para medir Dice/IoU |
| Protocolo de validación (sensibilidad, calibración, desacuerdo profesional) | `docs/RADIOGRAPH_VALIDATION_PROTOCOL.md` | Falta añadir métricas de **contorno** (no sólo de detección) |
| **Laboratorio SAM en el navegador** (SlimSAM cuantizado con Transformers.js, sin subir la foto), con puntos positivos/negativos | `segmentacion-dental-poc.html`, `segmentacion-dental-worker.js`, `docs/SMYL_SEGMENTATION_POC.md` | Base reutilizable; hoy sólo para **fotos de sonrisa** y fuera de la app |
| `segment-teeth` usó **SAM 3 en Replicate** y se **migró a GPT Image 2** (2026-08-23) | `docs/HANDOFF.md`, `segment-teeth/index.ts` | Lección: depender de un SAM alojado por terceros ya dio problemas; y **no se debe reutilizar para radiografías** (el plan lo prohíbe) |
| Documento regulatorio: **no activar un motor real de radiografías sin clasificar** | `docs/COFEPRIS_CLASIFICACION_IA.md` | Bloqueo previo a producción |

## 3. Qué hace y qué no hace SAM en radiografías dentales

**Sí aporta**
- Contornos precisos a partir de un clic o una caja (sustituye cajas gruesas por polígonos ajustados).
- Base para medir: área de una zona, distancia entre dos puntos, longitud radicular, nivel óseo (siempre con las reservas de §6).
- Ahorra tiempo al dibujar a mano; encaja con la revisión humana que SMYL ya exige.

**No aporta**
- **Etiquetas**: no numera FDI ni distingue caries, lesión, restauración o implante. Sin un detector o un clic del profesional, en modo «todo» devuelve decenas de máscaras sin nombre.
- **Fiabilidad automática**: SAM se entrenó con fotografías naturales. Las radiografías son grises, de bajo contraste, con estructuras superpuestas (sombras fantasma, dientes contiguos, restauraciones, aparatos). Es habitual que **fusione dientes vecinos**, corte mal el borde del hueso o siga una superposición. Los modelos adaptados a imagen médica (p. ej. MedSAM, SAM-Med2D) rinden mejor, pero también necesitan validación propia. No uses cifras publicadas como promesa: **mídelo con los casos de la clínica.**
- **Precisión espacial real**: el modelo trabaja a ~1024 px por el lado largo; una panorámica de 2900×1400 pierde detalle (hay que trabajar por mosaicos/recortes).

## 4. Opciones de despliegue

| | A. En el navegador (SlimSAM / MobileSAM, ONNX) | B. Servidor con GPU (SAM 2 / MedSAM) tras `DentalXrayProvider` | C. Sin SAM: red dental especializada (U-Net/nnU-Net/YOLO-seg) |
| --- | --- | --- | --- |
| Privacidad | **La imagen no sale del equipo** | La imagen viaja a un tercero: transferencia de datos, contrato, retención, región | Igual que B (o A si se exporta ligero) |
| Costo por uso | Cero | GPU por segundo; arranques en frío | Depende |
| Calidad | Media (modelo ligero) | Mayor (modelo grande o adaptado a medicina) | **Mayor para dientes y numeración FDI** |
| Etiquetas / FDI | No | No | **Sí** (si el modelo se entrenó para ello) |
| Interacción | Inmediata tras codificar (clics) | Con latencia de red; el proveedor tiene un tiempo máximo de 60–120 s | Automática |
| Móvil (Capacitor) | Limitada por memoria/velocidad | Igual que web | Igual que web |
| Esfuerzo | **Bajo** (ya hay POC) | Alto (infra, seguridad, costos) | Alto (datos, entrenamiento, licencias) |
| Riesgo regulatorio | Menor si es herramienta de delineado manual asistido | Mayor | Mayor (es detección automática) |

Notas:
- **C** es la mejor respuesta si el objetivo real es *detectar y numerar* dientes de forma automática; SAM no lo resuelve. Los conjuntos públicos de radiografías suelen tener licencias no comerciales: revisar antes de entrenar.
- **B** reintroduce la dependencia que ya se abandonó con Replicate. Si se hace, debe ser un servicio propio o contratado con convenio de tratamiento de datos, sin uso para entrenamiento.
- Licencias: SAM y SAM 2 se publicaron con licencia Apache-2.0; SlimSAM, MobileSAM y MedSAM (código) también son permisivos. **Verifica la licencia exacta de los *pesos* y de SAM 3 antes de integrar** (no la doy por confirmada).

## 5. Cómo encajaría en SMYL (propuesta concreta)

**Flujo:** el profesional abre una radiografía en la mesa de revisión → elige «Delinear con IA» → hace clic dentro de la estructura (y clics negativos fuera, o dibuja una caja) → SAM propone el contorno → el profesional lo ajusta (añadir/quitar puntos) → **aprueba** → se guarda.

1. **Motor en el navegador.** Reutilizar `segmentacion-dental-worker.js` con un modo «radiografía»:
   - **Autoalojar** el modelo y el entorno de ejecución en el mismo origen: la política de seguridad de la app (`app.html`) sólo permite `connect-src 'self'` y Supabase; hoy el laboratorio descarga de jsDelivr/Hugging Face, y eso no pasaría en la app.
   - Preprocesado para grises: inversión/ventana de contraste (p. ej. CLAHE) antes de codificar; mosaicos para panorámicas.
   - Memoria en móvil: probar en dispositivos reales; degradar con aviso si no alcanza.
2. **Del contorno al contrato.** Máscara → contorno → **simplificación a ≤64 vértices** → coordenadas normalizadas. Validar con las reglas existentes (sin duplicados, área mínima, dentro de [0,1]).
3. **Guardado.** Primera versión sin migración: el contorno aprobado va como **corrección de un candidato existente** (decisión con revisión), con procedencia: modelo y versión, tipo de indicación (clic/caja), coordenadas de las indicaciones, autor y fecha. Para estructuras que no son candidato de la IA hará falta una tabla de contornos (migración aditiva). *Confirmar con una prueba que la decisión acepta `polygon` y los campos de procedencia.*
4. **Servidor (sólo etapa 2).** Si se decide B: un servicio HTTP que cumpla el contrato del proveedor (respuesta ≤256 KB: polígonos simplificados, nunca máscaras en bruto), anfitrión en la lista permitida, clave en secretos, consentimiento de IA del paciente (ya existe `permisoIA`), `fail-closed`.
5. **Pruebas.** Sólo imágenes sintéticas o autorizadas **fuera del repositorio** (regla del proyecto).

## 6. Riesgos y mitigaciones

| Riesgo | Mitigación |
| --- | --- |
| **Falsa precisión:** un contorno nítido de lo equivocado parece más autoritativo que una caja | Mostrarlo siempre como «propuesta» hasta que el profesional lo apruebe; mostrar las indicaciones que lo originaron; nunca autoaprobar |
| **Medidas engañosas:** una radiografía 2D no tiene escala; la panorámica amplía ~20–30 % y distinto según la zona; JPG/PNG sin espaciado de píxel | No mostrar milímetros sin calibración explícita (objeto de referencia o dato del equipo); si se muestran, con aviso de incertidumbre. Empezar con áreas y proporciones |
| **Clasificación regulatoria:** medir/delinear para apoyar un diagnóstico puede ser software como dispositivo médico | Resolver el punto de `COFEPRIS_CLASIFICACION_IA.md` antes de activar. Redactar el uso previsto como *herramienta de delineado manual asistido, no detecta ni diagnostica* y que lo valide asesoría regulatoria |
| **Privacidad (si hay servidor):** imágenes a un tercero | Preferir A; si B: convenio de tratamiento, sin entrenamiento con datos, región, retención corta, registro sin imagen |
| **Sesgo / casos difíciles:** dentición mixta, brackets, implantes, ausencias, artefactos | Conjunto de prueba estratificado; reportar por subgrupo; mensaje claro cuando el modelo no es confiable |
| **Rendimiento en móvil** | Medir en equipos reales antes de prometerlo; plan B: sólo escritorio/tableta |
| **Dependencia de terceros** (lección de Replicate) | Modelo autoalojado; versión fija; prueba de regresión con casos sintéticos |

## 7. Plan por fases (cada una con criterio de salida)

0. **Decisiones y datos (sin código).** Resolver §8; reunir 100–200 radiografías autorizadas (panorámicas, periapicales, aleta) con contornos de referencia hechos por ≥2 odontólogos en `smyl_radiograph_reference_annotations`. *Salida: conjunto listo y uso previsto redactado.*
1. **Prueba comparativa fuera de la app.** Extender el laboratorio a radiografías y comparar SlimSAM, MobileSAM y un modelo médico ligero, con y sin preprocesado, con 1–3 clics. *Salida: cumple los umbrales de §9 en piezas dentales con ≤3 clics.*
2. **Herramienta en la mesa de revisión (detrás de bandera).** «Delinear con IA» con autoalojamiento, simplificación a ≤64 vértices, guardado como corrección con procedencia y aprobación obligatoria. *Salida: pruebas de contrato, de interfaz (1440/820/390/320) y de ajuste manual.*
3. **Piloto con profesionales.** Medir tiempo ahorrado y tasa de aceptación; registrar incidentes (`smyl_radiograph_incidents`). *Salida: aceptación y tiempos acordados con la clínica.*
4. **(Opcional) Servidor.** Sólo si la fase 3 muestra que la calidad ligera no basta y B pasa la revisión de privacidad.

## 8. Decisiones que necesito de ti

1. **¿Qué quieres lograr con SAM?** (a) contornos más precisos que las cajas actuales, (b) medir, (c) detectar/numerar automáticamente. Para (c) SAM no basta; hay que pensar en la opción C.
2. **¿Navegador (A) o servidor (B)?** Recomiendo A primero.
3. **¿Quién valida clínicamente** y fija los umbrales? ¿Hay un odontólogo (o dos) que anote el conjunto de referencia?
4. **¿Se puede reunir el conjunto de radiografías autorizadas?** (con consentimiento y sin subirlas al repositorio).
5. **¿Quién resuelve la clasificación regulatoria** (el punto pendiente de `COFEPRIS_CLASIFICACION_IA.md`)?
6. **¿Dispositivos objetivo?** Si el móvil es obligatorio, hay que probarlo en equipos reales desde la fase 1.

## 9. Criterios de salida propuestos (los fija la clínica)

- **Piezas dentales** (contorno aprobado frente a la referencia): Dice/IoU mediano alto y distancia de contorno (percentil 95) pequeña, con **≤3 clics en ≥90 %** de las piezas, y **ninguna máscara aprobada que fusione dos dientes**.
- **Zonas radiolúcidas / pérdida ósea:** sólo como ayuda de delineado; **no se promete un umbral** hasta ver los datos (son las estructuras más difíciles).
- **Tiempo:** menos que el delineado manual, medido con profesionales reales.
- **Desacuerdo:** (descartadas + corregidas) / decididas por tipo de estudio, ya previsto en el protocolo.
- Reportar siempre por tipo de estudio y subgrupo (dentición mixta, aparatología, implantes, ausencias).

## 10. Lo que no recomiendo

- Usar SAM en modo «todo» para «encontrar hallazgos».
- Reutilizar `segment-teeth` (diseñado para fotos) con radiografías.
- Mostrar milímetros sin calibración.
- Activar en producción sin clasificación regulatoria y sin la prueba de la fase 1.
- Subir radiografías a un servicio de terceros sin convenio y sin el consentimiento de IA del paciente.

---

# Anexo — Cómo exprimir SAM dentro de sus límites (catálogo de usos)

Principio: **cada pieza hace lo que mejor sabe.** El profesional decide *qué* es y *dónde* está; el modelo de visión (Claude) sólo
sugiere dónde mirar; **SAM sólo dibuja el contorno exacto.** Todo lo que sale de SAM es una *propuesta* hasta que el profesional la
aprueba. Se apoya en pantallas que ya existen: mesa de revisión (zoom, ajustes de imagen, recuadro, «Anotar sin IA»), candidatos por
pieza con decisiones, comparación longitudinal e informe.

## A. Usos, por valor y riesgo

| # | Uso | Cómo funciona | Qué aporta SAM | Riesgo | Esfuerzo |
| --- | --- | --- | --- | --- | --- |
| 1 | **Delinear con IA** | Clic o caja sobre una estructura; clics negativos para excluir; el contorno se ajusta y se aprueba | Contorno exacto en segundos | Bajo | M |
| 2 | **Barrido de piezas** (panorámica) | La herramienta pide «18, 17, 16…» en orden FDI; un clic por pieza; los clics de las demás piezas actúan como negativos; si dos máscaras se traslapan >8 % se bloquea | Mapa de piezas **sin que la IA numere nada** (la numeración viene del orden guiado, que es humano) | Bajo | M |
| 3 | **Refinar un candidato** | La caja que propone el modelo de visión se usa como indicación de SAM; se muestra caja vs. contorno y el profesional acepta o corrige | Convierte cajas gruesas en contornos sin cambiar el flujo de decisiones | Medio (falsa precisión si la caja estaba mal) | S |
| 4 | **Lote tras localizar piezas** | Con los candidatos de `tooth_localization`, se codifica la imagen una vez y se calculan todos los contornos en segundo plano | La revisión empieza con contornos listos; sólo se confirma o corrige | Medio | S–M |
| 5 | **Modo enfoque** | Aísla una pieza: atenúa el resto, recorta, normaliza el contraste sólo dentro de la zona | Mejor inspección visual (no cambia datos) | Bajo | S |
| 6 | **Medidas relativas** | El profesional marca puntos clave (p. ej. unión cemento-esmalte y cresta ósea); SAM aporta la pieza y su eje | Proporciones **sin escala**: % de longitud radicular con pérdida ósea, relación corona-raíz, área de una zona respecto de la pieza | Medio | M |
| 7 | **Contornos sobre el estudio anterior** | Se superpone, tenue, el contorno aprobado del estudio previo sobre el actual | Comparación visual; la interfaz ya avisa que las diferencias de adquisición no son cambios clínicos | Medio | S–M |
| 8 | **Figura del informe** | El contorno aprobado se exporta como imagen superpuesta; el original no se toca | Informe con apoyo gráfico, hecho sólo de decisiones confirmadas | Bajo | S |
| 9 | **Explicar al paciente** (opcional) | Resalta la pieza a tratar con etiqueta aprobada por el profesional | Comunicación | Bajo si es sólo anatomía | S |
| 10 | **Mejora con los propios casos** (opcional) | Correcciones aprobadas, con consentimiento y anonimizadas, para validar y afinar un decodificador | Es la palanca de calidad más grande a largo plazo | Alto (privacidad, regulación) | L |

**No prometer:** detectar caries o lesiones, numerar con IA, milímetros sin calibración, canales radiculares finos (bajo contraste y
trazo delgado: SAM los resuelve mal), densidad ósea por intensidad de píxel (el JPG/PNG no está calibrado).

## B. Técnicas para sacarle más calidad (sin cambiar de modelo)

1. **Codificar una vez, decodificar muchas.** El costo está en codificar la imagen; cada clic nuevo cuesta milisegundos. Por eso el
   barrido de piezas y el lote son viables aun con un modelo ligero.
2. **Acercar antes de segmentar.** En vez de pasar la panorámica completa (~1024 px por el lado largo), recortar alrededor de la
   indicación y ampliar: la pieza queda a una resolución útil. (Mismo principio de los recortes por región que ya usa la revisión actual.)
3. **Preparar la imagen para grises:** inversión, ecualización local de contraste (CLAHE) y gamma; probar 2–3 variantes.
4. **Confianza honesta por consenso.** Calcular la máscara sobre las variantes y medir su acuerdo (IoU). Si discrepan, marcar
   «contorno dudoso». Es más fiable que la puntuación propia de SAM, que en radiografías no está bien calibrada.
5. **Indicaciones automáticas útiles:** puntos negativos entre piezas vecinas y por encima/debajo; usar la máscara previa como
   entrada al refinar (SAM lo admite).
6. **Comprobaciones anatómicas:** tamaño y proporción plausibles de la pieza, un solo componente, sin cruzar la línea media, sin
   fusionar dos piezas (ancho > ~1,6 veces el vecino ⇒ alerta). Lo que no pase, se marca; nunca se aprueba solo.
7. **Posproceso:** rellenar huecos, suavizar, conservar el componente que contiene el clic, simplificar a ≤64 vértices (contrato actual).
8. **Modelo adaptado a imagen médica**, la mejora de calidad más grande: un SAM ligero afinado con radiografías dentales (enfoque tipo
   MedSAM) exportado a ONNX. Requiere el conjunto anotado de la fase 0 y revisar licencias de datos y pesos.

## C. Cómo se vería en pantalla

- Botón **«Delinear con IA»** junto a «Anotar sin IA» y «Ajustar recuadro», con tres modos: **Clic**, **Caja** y **Barrido de piezas**.
- Capa de contornos con interruptor; cada contorno nace como **«Propuesta»** (trazo punteado) y pasa a **«Aprobado»** (trazo sólido) sólo
  con la acción del profesional; las alertas («contorno dudoso», «posible fusión») aparecen en la lista de candidatos.
- Para cada contorno: autor, fecha, modelo y versión, tipo de indicación y coordenadas; el original nunca cambia.
- Medidas relativas con la leyenda **«medida del profesional asistida por IA; sin escala calibrada»**.

## D. Orden recomendado

1. Motor en el navegador + **Delinear con IA** + guardado como corrección (#1).
2. **Barrido de piezas** (#2): es lo que más valor da en panorámicas y no depende de que la IA numere.
3. **Refinar candidatos** (#3), **confianza por consenso** y alertas (B.4, B.6).
4. **Medidas relativas** (#6) y **figura del informe** (#8).
5. Contornos sobre el estudio anterior (#7) y lote (#4).
6. Mejora con casos propios (#10), sólo con consentimiento y clasificación regulatoria resuelta.

**Bloqueo común:** ninguna de estas funciones se activa en producción sin la clasificación regulatoria y la prueba con casos
autorizados (§7). Las medidas (#6) deben incluirse expresamente en el uso previsto que se envíe a revisión.

---

# Anexo 2 — Laboratorio construido (2026-12-08)

## Hallazgo sobre Replicate

`segment-teeth` ya usó **SAM 3 en Replicate** (jul–23 ago 2026; versión `d73db077226443ba4fafd34e233b3626b552eac2a433f90c7c32a9ac89bd9e72`, código
en el historial de git, commit `59eeb5af6` y anteriores). Se usaba **con texto** (`prompt: "teeth"` / `"gum"`, `threshold`, `mask_only`,
`return_zip`), con creación + sondeo de la predicción (reintento sólo ante 429/5xx al crear) y un ZIP de máscaras por zona. Para que
saliera algo usable hizo falta filtrar «blobs fusionados» y ajustar umbrales a mano: coincide con la advertencia de §3 (fusión de piezas).
La función desplegada hoy usa GPT Image 2 y no llama a Replicate; si `REPLICATE_API_TOKEN` sigue en los secretos de Supabase no se pudo
comprobar desde esta sesión. Consecuencia: SAM 3 con texto es un **motor remoto candidato para comparar** en radiografías (¿encuentra «teeth» sin
clics?), con las reservas de privacidad de §4; se añadiría como tercer motor del laboratorio (función propia con autenticación, consentimiento
de IA y sin guardar la imagen). Aún no está hecho.

## Qué se construyó

Página independiente (no forma parte de la app ni de la PWA): **`segmentacion-rx-lab.html`**, con
`segmentacion-rx-core.js` (lógica pura, probada en Node), `segmentacion-rx-worker.js` (SAM en el navegador con Transformers.js, mismo patrón
que `segmentacion-dental-worker.js`) y `segmentacion-rx-lab.js` (interfaz).

- **Privacidad:** la imagen no sale del dispositivo; la política de seguridad sólo permite descargar el modelo (jsDelivr y Hugging Face); no usa
  `localStorage`, `sessionStorage` ni IndexedDB; «Borrar sesión» libera todo; `noindex`.
- **Motores:** SAM en este dispositivo (SlimSAM-77 por omisión; SlimSAM-50; SAM base) y un **motor de práctica** (crecimiento de región, no es IA) para
  aprender la herramienta y para las pruebas.
- **Herramientas:** Clic (incluir/excluir), Caja (aproximada con puntos, porque estos modelos sólo aceptan puntos), **Barrido de piezas** (orden FDI
  guiado; las piezas aprobadas se excluyen solas; traslape >8 % se bloquea; «Omitir» queda como *no evaluable*, nunca *ausente*), **Referencia**
  (contorno dibujado a mano → Dice, IoU y distancia de contorno media/p95) y **Proporción** (pérdida ósea relativa sin escala).
- **Calidad:** preparación de la imagen (original / invertida / contraste local), **Acercar** (segmenta un recorte ampliado), **Consenso de
  variantes** (3 versiones de la imagen; avisa si el acuerdo es <80 %), alertas anatómicas (zona dispersa, borde, forma irregular, posible fusión),
  contorno simplificado a **≤64 vértices** y validado con el mismo contrato de geometría que usa SMYL.
- **Salidas:** JSON `smyl-rx-lab/1` (polígonos normalizados, métricas, procedencia: motor, modelo, preparación, indicaciones; hash SHA-256 de la
  imagen y **sin nombre de archivo**), CSV de métricas, PNG superpuesto y PNG de etiquetas.

## Cómo usarlo para la prueba de la fase 1

1. Abrir `segmentacion-rx-lab.html` (en producción quedará en `app.smyldesign.ai/segmentacion-rx-lab.html` al publicar; localmente con cualquier servidor estático).
2. Cargar una radiografía **autorizada** (JPG/PNG/WebP). Elegir el tipo de estudio.
3. Motor «SAM en este dispositivo» → **Cargar modelo** (la primera vez descarga decenas de MB; después queda en caché del navegador).
4. Por cada caso: contornear las piezas con **Barrido** (o Clic/Caja), probar combinaciones (**Acercar**, **Consenso**, preparación), y para medir
   dibujar con **Referencia** el contorno correcto a mano. Exportar **JSON y CSV** por caso.
5. Reunir los CSV: `dice_ref`, `iou_ref`, `hd95_pct_diagonal_ref`, `consenso_iou` y `alertas` por pieza, y los clics necesarios, alimentan los
   criterios de salida de §9. El hash de la imagen permite cruzar cada resultado con el expediente de la clínica sin exponer datos.

## Qué está verificado y qué no

- **Verificado (automático):** 11 pruebas del núcleo (contornos, ≤64 vértices aceptados por `smyl-radiograph-contracts.js`, métricas, alertas,
  preprocesado, barrido FDI, proporciones) y 8 de navegador en Chromium (clic, caja, barrido, traslape, omitir, referencia, proporción,
  exportaciones, borrado, **cero peticiones externas**, sin almacenamiento, sin desbordes a 1440/820/390/320, y la ruta de SAM con un worker de
  reemplazo que habla el mismo protocolo: carga, acercar y consenso).
- **No verificado:** **SAM real.** Desde el entorno de desarrollo no hay acceso a jsDelivr ni a Hugging Face, así que el modelo no se ejecutó.
  Lo que sí se reutiliza del laboratorio ya existente (carga, `get_image_embeddings`, tensores de puntos, `post_process_masks`, selección entre
  las 3 máscaras candidatas) sigue el mismo patrón que `segmentacion-dental-worker.js`, pero **la primera ejecución real debe hacerla una persona**.
  Tampoco se midió el rendimiento en móvil ni la calidad en radiografías reales.
- **Aproximación declarada:** la caja se convierte en puntos (positivos dentro, negativos justo fuera) porque el decodificador ONNX sólo recibe puntos.

---

# Anexo 3 — Motor remoto de comparación: SAM 3 en Replicate (2026-12-08)

**Qué es.** Un segundo motor, opcional, dentro del laboratorio: manda la radiografía reducida a SAM 3 (alojado en Replicate, el mismo modelo que usó `segment-teeth` hasta 2026-08-23) con un **prompt de texto** («teeth») y devuelve máscaras que el laboratorio convierte en contornos candidatos. Sirve para **comparar** contra el motor local (SlimSAM/SAM base): cada candidato muestra su IoU contra los contornos que la persona ya aprobó. No es un camino de producción.

**Por qué sigue siendo sólo laboratorio.** Con radiografías, SAM 3 por texto tendía a devolver bloques fusionados (la razón del abandono de 2026-08-23), y la imagen sale del dispositivo. El motor local sigue siendo el predeterminado y nunca sube nada.

## Piezas
| Pieza | Dónde |
|---|---|
| Edge Function | `supabase/functions/radiograph-sam-lab/index.ts` (`verify_jwt = true`) · bundle `docs/bundles/radiograph-sam-lab.single-file.ts` |
| Núcleo (validación, Replicate, resultados) | `supabase/functions/_shared/replicate-sam-lab.ts` |
| Lector de ZIP sin dependencias | `supabase/functions/_shared/zip-lite.ts` |
| Cliente | sección «Comparar con SAM 3 (remoto)» de `segmentacion-rx-lab.html/.js` |
| Pruebas | `tests/radiograph-sam-lab.test.mjs` (núcleo y ZIP, `fetch` falso) y 2 pruebas en `tests/smyl-rx-lab-browser.test.mjs` |

## Cómo se enciende (todo lo hace una persona; el repositorio no aplica nada)
1. Secretos de la función: `REPLICATE_API_TOKEN` (clave de Replicate; **nunca** en código, chat ni pruebas), `RADIOGRAPH_SAM_LAB=1` y `RADIOGRAPH_SAM_LAB_TENANTS` (ids de las clínicas autorizadas, separados por coma, o `*` para **cualquier persona titular**; **vacío = nadie entra**, porque el registro de cuentas es abierto). Con `*` la clínica además debe existir, estar activa y con plan no vencido; **una cuenta recién registrada sí cumple** (tiene un mes de prueba), así que el control real del gasto son los topes. El tope global (por omisión 100/h) puede agotarse una hora para todas con unas pocas cuentas, y su gasto máximo es tope × 24 × precio por predicción: fija además un límite de gasto en Replicate. Sin la bandera la función responde 503. Opcionales: `RADIOGRAPH_SAM_LAB_GLOBAL_HOURLY_LIMIT` (tope de todas las clínicas juntas; entero 1–1000, por omisión 100), `RADIOGRAPH_SAM_LAB_HOURLY_LIMIT` (entero 1–100; cualquier otro valor cae a 20 por clínica y hora) y `RADIOGRAPH_SAM_LAB_VERSION` (hash de 64 hex de otra versión del modelo; por omisión `d73db077…`).
2. Desplegar `radiograph-sam-lab` (CLI desde la carpeta del repo o pegando el bundle en el editor de Edge Functions).
3. Abrir `segmentacion-rx-lab.html` con la sesión de SMYL iniciada en el mismo navegador.

## Controles de seguridad y privacidad
- **Sólo la persona titular y sólo clínicas en la lista autorizada** (`user.id === tenantId` y presente en `RADIOGRAPH_SAM_LAB_TENANTS`); staff y cuentas nuevas reciben 403. `start` devuelve una firma (HMAC con el secreto del servidor) ligada a clínica+predicción; `status` y `cancel` la exigen, así que una clínica no puede leer ni cancelar la predicción de otra. Sin paciente: la función no lee ni escribe ninguna tabla.
- **Confirmación explícita** en la página (casilla) y `confirm: true` en el servidor; nada sale antes. Tras enviar, la franja superior cambia a ámbar: «Esta sesión envió una imagen a un servicio externo».
- La imagen se reduce a ≤1600 px y ≤1,4 MB JPEG en el navegador; no viaja el nombre del archivo. La función no la guarda ni la registra (los logs llevan sólo códigos).
- Texto de búsqueda con lista de caracteres permitidos (sin JSON, HTML ni símbolos); id de predicción `^[a-z0-9]{8,64}$`; tipo y bytes mágicos de la imagen comprobados.
- La salida sólo se descarga de `replicate.delivery` (https, sin credenciales, `redirect: error`) y **sin** el token; ZIP con límites de entradas, tamaño por entrada y total, y descompresión con tope (anti «zip bomb»).
- Errores del proveedor se traducen; ni el token ni el cuerpo del proveedor llegan al navegador. Tope por hora que falla cerrado.

## Límites y costos (honestidad)
- **No se probó contra Replicate real**: las pruebas usan un `fetch` falso y archivos ZIP armados en la prueba. Los nombres de los campos de entrada (`image`, `prompt`, `threshold`, `mask_only`, `return_zip`, `save_overlay`) y el formato de salida (ZIP de PNG) se tomaron del código histórico de `segment-teeth`; si la versión del modelo ya no existe o cambió, Replicate responderá error y la función lo dirá como «servicio no disponible».
- Tampoco se probó el inicio de sesión real del navegador (se simuló la sesión guardada por supabase-js con la clave `sb-<proyecto>-auth-token`).
- Costo por predicción lo fija Replicate; el tope por hora acota el gasto. Replicate retiene entradas y salidas un tiempo limitado (consulta su política vigente antes de usar imágenes de pacientes: **no las uses**).
- Una máscara con varias piezas separadas se reduce a la mayor y se avisa.
- Sigue valiendo todo lo del resto del documento: propuestas que revisa el profesional, nada de diagnóstico, y clasificación regulatoria pendiente antes de cualquier uso clínico.
