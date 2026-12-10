# Instrucciones para Claude Code — SMYL

SMYL es un SaaS web (PWA) para clínicas dentales sobre Supabase. Las reglas de reparto con Codex y las restricciones de edición están en `AGENTS.md`; las notas de lo hecho, en `docs/HANDOFF.md` (lo más reciente arriba). **Léelas al empezar.**

## Cómo trabajar: Opus orquesta, Sonnet escribe, Haiku lee

El modelo de la conversación principal lo elige la persona al iniciar la sesión (`/model`). Para este flujo se recomienda **Opus** como orquestador. Los subagentes de `.claude/agents/` ya traen su propio modelo:

| Agente | Modelo | Para qué | Puede escribir |
|---|---|---|---|
| `explorer` | Haiku | Leer el proyecto y reportar hechos con archivo:línea | No |
| `implementer` | Sonnet | Escribir código, migraciones y pruebas de un plan ya decidido | Sí |
| `tester` | Sonnet | Correr pruebas y comparar contra `main`; veredicto PASS/FAIL | No |
| `reviewer` | Opus | Revisar el diff (seguridad, integridad clínica, compatibilidad); APROBADO / CAMBIOS REQUERIDOS | No |

### Cuándo delegar y cuándo no
- **Delega** en tareas grandes o con varias partes (una fase nueva, una migración con cliente y pruebas, una revisión crítica). **No delegues** un arreglo de una o dos líneas que ya conoces: cuesta más que hacerlo directo.
- Un subagente **solo sabe lo que le escribes**. Cada encargo lleva: objetivo, archivos concretos, lo ya descartado y qué debe devolver. Si no puedes escribir ese encargo con claridad, todavía no entiendes la tarea.

### Reglas que no se negocian
1. **Verifica lo que reporta `explorer` antes de actuar sobre ello.** Un lector rápido puede equivocarse en hechos concretos (ya pasó en la revisión de Consulta). Lo que decida un cambio se comprueba tú mismo en el código.
2. **Toda migración nueva y todo cambio de permisos o alcance pasa por `reviewer` (Opus)** antes del commit, aunque lo haya escrito `implementer`.
3. **`tester` compara contra `origin/main`**: el repositorio tiene fallas preexistentes y solo cuentan las nuevas.
4. Quien orquesta es responsable del resultado: lee el diff final, no solo el resumen del subagente.

## Reglas del proyecto
- **Rama y publicación:** commit y `push` a la rama de trabajo indicada. **No abras PR ni fusiones** salvo que la persona lo pida; cuando lo pida, trae `origin/main` a la rama antes (otras personas y agentes publican en paralelo) y resuelve los conflictos conservando ambos lados.
- **Migraciones:** `supabase/migrations/AAAAMMDDHHMMSS_*.sql`, aditivas e idempotentes, dentro de `begin; … commit;`. **Se aplican a mano** en el SQL Editor de SMYL (el repositorio no las aplica). Registra un sentinel en `supabase/functions/_shared/migration-sentinels.mjs` (`scripts/migration-sentinels.mjs` lo reexporta). Nunca edites una migración ya aplicada: crea una nueva. Si una migración reemplaza una función, confirma cuál es la última definición y qué otras ramas la tocan.
- **Cliente:** los archivos de la raíz se copian idénticos a `mobile/www/`. Al cambiar un `.js`/`.css` cargado por `app.html`, sube su `?v=` en `app.html` y `sw.js`, agrega un sufijo a `CACHE_VERSION` y actualiza las pruebas que fijan la versión. Texto del servidor en pantalla con `textContent`.
- **Datos clínicos:** nunca se borra ni reescribe historia clínica; una nota firmada es inmutable (se corrige con adendas). Permisos **y** alcance sobre el paciente se validan **en el servidor**; un valor que declara el navegador no decide una regla. Un bloque sin acceso dice «Sin acceso», nunca vacío ni cero.
- **Pruebas:** contra Postgres real en memoria (PGlite): `SMYL_PGLITE_DIR=<ruta>/node_modules node --test tests/<archivo>`. Suite completa: `node --test tests/*.test.mjs`; compárala con `origin/main` en un `git worktree`. Las pruebas encuentran PGlite y jsdom en el proyecto o en `SMYL_PGLITE_DIR` / `SMYL_JSDOM_DIR` (carpeta que contiene `node_modules/jsdom`); sin ellos las pruebas que los necesitan se **omiten**, así que revisa el conteo de `skipped`. Una prueba nueva que use PGlite o jsdom debe cargarlos igual (ver `tests/chat-request-approval.test.mjs` y `tests/agenda-chat-aprobacion.test.mjs`), no con `import` directo.

- **Honestidad:** no afirmes cumplimiento de ninguna NOM; los textos oficiales no son accesibles desde el entorno de desarrollo y deben revisarlos el responsable clínico o un asesor sanitario. Informa lo que **no** probaste.
- **Secretos:** nunca pegues claves ni datos de pacientes reales en código, pruebas ni chat.
- **Al terminar** una tarea, agrega una entrada en `docs/HANDOFF.md` (fecha, qué se hizo, archivos, límites, qué falta).

## Entorno en la nube «camila»
Para sesiones en la nube de este repositorio, elige el entorno **«camila»** en el menú de entornos al abrir la sesión (no «Default»).
- **Setup script:** instala `@electric-sql/pglite@0.6.1` y `jsdom@31.0.1` (versiones de `package.json`) en `/opt/smyl-test-deps`, fuera del repositorio. No corre `npm install` en el proyecto a propósito: instalaría el `playwright` de `package.json`, que puede no coincidir con el Chromium que trae el entorno.
- **Variables ya definidas:** `SMYL_PGLITE_DIR=/opt/smyl-test-deps/node_modules`, `SMYL_JSDOM_DIR=/opt/smyl-test-deps` y `SMYL_REQUIRE_PGLITE=1` (si falta PGlite, el archivo falla en vez de omitirse). Basta `node --test tests/*.test.mjs` (unos 6 min; hoy solo se omiten 5 que piden un PostgreSQL local). Los humos de `tests/qa/*.cjs` siguen pidiendo `NODE_PATH=$(npm root -g)` para Playwright.
- **Comprueba al empezar:** `ls /opt/smyl-test-deps/node_modules` debe mostrar `@electric-sql` y `jsdom`. Si no están (sesión en «Default» o el script falló), instálalos en el scratchpad y apunta las variables ahí; no los agregues al repositorio.
- **Claves:** las de Supabase (`api.supabase.com`) y Facturapi están guardadas en «Default», no en «camila». Si una tarea las necesita, la persona las agrega en Settings → Environments → camila; nunca se piden por chat.
- El script, los hosts permitidos y las variables se cambian en Settings → Environments → camila.

## Qué está en producción (a la fecha de este archivo)
Las migraciones de Consulta `20261205100000` a `20261205190000` están aplicadas en SMYL. La matriz clínica por procedimiento (`docs/MATRIZ_CLINICA_PROCEDIMIENTOS.html`) espera la decisión del responsable clínico. Verifica en `docs/HANDOFF.md` si hay algo más reciente.
