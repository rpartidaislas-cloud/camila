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
