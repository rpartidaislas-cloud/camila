# Piloto cerrado de análisis radiográfico especializado

Función Edge `radiograph-specialist-pilot` (código en `supabase/functions/radiograph-specialist-pilot/` y `supabase/functions/_shared/radiograph-specialist-*.ts`) y sección «Descripción por IA (piloto cerrado)» del laboratorio `segmentacion-rx-lab.html`.

## Qué es

Una herramienta de **prueba** para clínicas autorizadas por lista. La persona titular carga en el laboratorio una imagen de **prueba** (sin datos de pacientes), elige la modalidad (panorámica, periapical, aleta de mordida o cefalometría) y Claude **describe** lo que ve con un prompt guardado en el servidor. Devuelve calidad de la imagen, hasta 10 señales candidatas (ubicación, qué se ve, qué debe confirmar el profesional) y hasta 6 límites. Es solo para la persona profesional. **No se guarda** la imagen ni la salida ni un registro de uso; lo único que se escribe es el contador de topes por hora (`camila_anon_usage`, clave `rx-specialist-pilot:<clínica>`), sin contenido.

## Qué NO es

- **No está aprobado clínica ni regulatoriamente.** Que este piloto quepa en el uso previsto de SMYL requiere verificación del asesor regulatorio. Encenderlo es una decisión de la persona dueña del producto, no del asesor.
- No es un diagnóstico, un informe clínico ni una recomendación de tratamiento. El aviso fijo lo dice en pantalla.
- No es parte del flujo clínico ni se conecta a pacientes, casos ni historia clínica.
- No es una activación del motor real de radiografías ni de ninguna función regulada. No afirma cumplimiento de ninguna NOM ni clasificación de COFEPRIS; eso corresponde al asesor sanitario (ver `docs/COFEPRIS_CLASIFICACION_IA.md`, punto 4.1, y `docs/regulatorio/REGISTRO.md`).
- No tiene coordenadas ni contornos: solo texto descriptivo.

## Estado actual

- Apagada por defecto y con lista de clínicas vacía: nadie puede usarla.
- Panorámica, periapical y aleta de mordida usan los borradores `docs/evidencia/prompts/<modalidad>-v1.md` (fichas en `revisada-compuerta`, **sin aprobación clínica ni regulatoria**), cargados por decisión de la persona dueña como excepción solo para este piloto (`scripts/sync-specialist-prompts.mjs` genera `radiograph-specialist-prompts.ts`; una prueba exige que coincidan). Con la bandera encendida y una clínica en la lista, la función llama a Anthropic y devuelve salida real. El único freno es la bandera más la lista.
- **Cefalometría NO está cargada**: su prompt es un marcador y la función responde 503 «Esta modalidad aún no está disponible en el piloto.» sin llamar a Anthropic, hasta que el asesor decida su contrato de salida propio y el uso de valores angulares.

## Secretos y variables (Supabase → Edge Functions → Secrets)

| Nombre | Para qué | Defecto |
|---|---|---|
| `RADIOGRAPH_SPECIALIST_PILOT` | Debe ser exactamente `1` para encender | apagada |
| `ANTHROPIC_API_KEY` | Clave del proveedor (ya existe para la función `claude`); sin ella la función responde 503 | — |
| `RADIOGRAPH_SPECIALIST_PILOT_DEBUG` | Diagnóstico: con `1`, un rechazo del filtro incluye además la palabra concreta que coincidió (≤30 caracteres, no la frase). Úsalo solo con imágenes de prueba y apágalo después | apagado |
| `RADIOGRAPH_SPECIALIST_PILOT_TENANTS` | Ids de clínica autorizados, separados por coma. Vacía = nadie. **`*` no se admite**: si aparece se ignora toda la lista | vacía |
| `RADIOGRAPH_SPECIALIST_PILOT_HOURLY_LIMIT` | Análisis por clínica y hora (1–50) | 10 |
| `RADIOGRAPH_SPECIALIST_PILOT_GLOBAL_HOURLY_LIMIT` | Análisis por hora de todas las clínicas juntas (1–200) | 30 |

El modelo sale de `_shared/radiograph-claude.ts` (`RADIOGRAPH_MODEL`); el piloto usa esfuerzo `medium` y 8000 tokens (con `high` y 4000 la respuesta se cortaba); el servidor corta a los 110 s (el navegador espera 120 s). Nunca pegues claves en código, pruebas ni chat.

## Cómo desplegar

1. Con la CLI: `supabase functions deploy radiograph-specialist-pilot` (`config.toml` ya fija `verify_jwt = true`).
2. Sin CLI (panel de Supabase): `node scripts/bundle-edge-function.mjs radiograph-specialist-pilot` genera `docs/bundles/radiograph-specialist-pilot.single-file.ts`; pégalo en el editor de la función y deja **Verify JWT** activado.
3. No hay migración: la función usa el contador de límites ya existente (`camila_anon_rate_check`) con prefijos propios.

## Cómo autorizar una clínica

1. Agrega su id (el de la persona titular, que es el de la clínica) a `RADIOGRAPH_SPECIALIST_PILOT_TENANTS`, separado por comas.
2. Pon `RADIOGRAPH_SPECIALIST_PILOT=1`.
3. Solo la persona titular entra (staff invitado no, aunque la clínica esté en la lista). Para retirar el acceso, quita el id o apaga la bandera.

Orden de las comprobaciones (fail closed): bandera y clave → sesión → lista y titularidad → lectura del cuerpo con tope → validación (esquema exacto, confirmación, firma de bytes, 5 MB) → prompt disponible → plan activo → tope por clínica → tope global → llamada a Anthropic.

## Cómo se protege la salida

- Esquema fijo (`SPECIALIST_SCHEMA`) validado también en el servidor, con los límites de longitud.
- **Filtro estricto** (`_shared/radiograph-specialist-filter.ts`): si cualquier cadena coincide, se rechaza **toda** la salida con HTTP 200 `{ok:false, code:'output_rejected'}`; no se devuelve ni se registra el texto, solo la categoría en el log. Reglas: copia idéntica de `FORBIDDEN_CLAIM` de `radiograph-contracts.ts` (una prueba lo verifica) más entidades, normalidad, atenuantes, pronóstico/riesgo, tratamiento/indicación, urgencia, etiquetas ortodónticas, vía aérea y calidad de tratamiento.
- Decisiones de alcance: límite de palabra al inicio, con prefijos a propósito (p. ej. «fractur» cubre fractura y fracturado). «normal» se rechaza y también «anormal/anormalidad» (es un juicio de normalidad); «normalmente» pasa. Falla cerrado: puede rechazar frases inocuas (p. ej. «restauración clase II» por la etiqueta ortodóntica). Solo español más lo que ya cubre `FORBIDDEN_CLAIM` en inglés. No es garantía de cumplimiento de ninguna norma.
- Registros: solo ids, códigos y categorías. Nunca imagen, base64, salida ni texto.

## Privacidad

**La imagen sale de SMYL hacia Anthropic** (a través de la función en Supabase). Por eso el laboratorio exige dos casillas (imagen de prueba sin datos identificables; envío a un servicio externo), reduce la imagen a ≤1600 px y la recodifica a JPEG en el navegador (no viaja el archivo original, su nombre ni sus metadatos), y la franja ámbar de privacidad avisa cuando la imagen pudo salir. Las condiciones de retención del proveedor las fija Anthropic y no se verificaron aquí. No uses imágenes de pacientes.

## Riesgos y límites

- La IA puede equivocarse o inventar; el filtro de lenguaje reduce, no elimina, el riesgo de frases indebidas, y no valida que lo descrito sea correcto.
- Con la bandera encendida la función produce salida real a partir de borradores no aprobados; hay que medir antes de depender de ella. Si el filtro rechaza la salida, reintentar vuelve a enviar la imagen: anota los rechazos en la medición.
- El costo es de Anthropic por llamada; los topes por hora son el freno (una cuenta recién registrada también pasa la comprobación de plan, por eso existe la lista).
- Si el navegador cierra por tiempo (120 s) la imagen pudo haber llegado al proveedor.

## Qué falta para dejar de ser piloto

1. Aprobación clínica de las fichas y de los módulos v1 ya cargados (o su reemplazo por una v2); contrato propio de cefalometría.
2. Decisión del asesor sanitario sobre el punto 4.1 de `docs/COFEPRIS_CLASIFICACION_IA.md` y sobre el alcance del filtro (`docs/regulatorio/BRECHA_FORBIDDEN_CLAIM.md`).
3. Medición de desempeño con imágenes de prueba autorizadas (concordancia, falsos rechazos del filtro, tiempos y costo) y revisión del aviso en pantalla.
4. Definir retención y contrato con el proveedor antes de cualquier imagen real.

## Condiciones

- La salida es efímera: no se guarda ni se liga a pacientes, casos ni expedientes. Cualquier vínculo exigiría el flujo de confirmación profesional de `docs/COFEPRIS_CLASIFICACION_IA.md` §5.
- Pendiente del asesor: si el piloto cabe en el uso previsto (punto 4.1); alcance del filtro (incluida la indicación de «otra proyección/angulación», que hoy pasa); preguntas 6 y 7 de `docs/regulatorio/README.md` (zonas periféricas y tercer molar–conducto, presentes en el prompt de panorámica).
