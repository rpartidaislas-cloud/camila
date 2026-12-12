# Inventario simple para el dentista: revisión del alta de producto y propuesta

Fecha: 2026-12-10. Solo revisión y propuesta; **no hay código ni migración todavía**. Leído: `smyl-inventory.js` (`openItem`), `smyl-inventory-procurement.js` (`enhanceItem`), `smyl-inventory-ux.js` (ficha, preparación guiada), `smyl-clinical-tools.js`, `smyl-consultorio.js`, `manifest-app.json` y la tabla `smyl_inventory_items` (migración `20261012300000`).

## Regla central

El dentista **no controla cuánto se usa por paciente**. Solo dice dos cosas: «se terminó» (un envase) y «ya no hay». El uso por paciente y el rendimiento se calculan solos con el historial de citas.

## 1. Cómo es hoy el alta de un producto

Formulario de 3 pasos («Datos del insumo», «Presentación y precio», «Control y existencias»), unos 20 campos visibles:

| Paso | Campos hoy |
|---|---|
| 1 Datos | Código interno (SKU, se genera si se deja vacío), Nombre, Categoría (lista fija de 6: material, medicamento, implante, instrumental, esterilización, oficina), **Unidad de uso (texto libre)** |
| 2 Presentación y precio | Presentación de compra (nombre + cuántas unidades trae), Proveedor habitual, Costo de la presentación, Costo por unidad (se calculan entre sí), Código de barras |
| 3 Control y existencias | 4 casillas: lote, caducidad, número de serie, trazabilidad por paciente; Ubicación, Mínimo, Objetivo de reposición, «Ya tengo existencia», Cantidad, Lote, Caducidad |

Además, antes de poder guardar existencia hace falta tener un **almacén** creado, y la «preparación guiada» pide 5 cosas (almacenes, productos, existencias, mínimos, proveedores).

## 2. Qué le estorba al dentista

1. **La unidad de uso invita a contar gramos.** El texto de ayuda del propio formulario dice «pieza, par, ml o gramo». Es lo contrario de la metodología.
2. **Lenguaje de almacén:** SKU, código de barras, lote, número de serie, trazabilidad por paciente, ubicación, objetivo de reposición. Un dentista no piensa así.
3. **Tres números para «avisar cuando falta»** (mínimo, objetivo y ubicación). Basta uno: «avísame cuando queden N».
4. **Dos campos de costo** que se recalculan entre sí; confunde y casi nadie los necesita el primer día.
5. **Categoría fija de 6** que no dice nada de cómo se cuenta el producto.
6. **Existencia inicial pide ubicación, lote y caducidad** aunque el producto no los use.
7. **No hay forma de decir «esto dura varios pacientes».** Todo se descuenta en unidades enteras.

## 3. Propuesta: el alta en una sola pantalla, cuatro preguntas

1. **¿Qué es?** Nombre. SMYL sugiere el tipo por el nombre («resina», «gel», «adhesivo» → dura varios pacientes; «guantes», «aguja» → se gasta completo) y ofrece un **catálogo inicial** de materiales típicos ya clasificados, para confirmar en bloque.
2. **¿Cómo se usa?** Tres opciones con ejemplos:
   - **Se gasta completo** cada vez (guantes, agujas, cubrebocas, cartuchos de anestesia, brackets). Se cuenta por pieza y se descuenta solo al terminar la cita.
   - **Dura varios pacientes** (resina, adhesivo, gel, cemento, silicona). Se cuenta por **envase**; botón «Se terminó»; el rendimiento se aprende solo.
   - **Instrumental que no se gasta** (fresas, limas). No entra al conteo diario.
3. **¿Cuántos tienes?** Un solo número, con la unidad correcta según la respuesta anterior (piezas, o envases).
4. **¿Cuándo te avisamos?** «Avísame cuando queden ___». El objetivo de reposición se calcula (por ejemplo, el doble del aviso) y se puede cambiar en avanzado.

Todo lo demás queda en **«Más opciones»** (plegado): código interno, código de barras, categoría, proveedor y costos, presentación de compra (caja de N), lote, caducidad, número de serie, trazabilidad por paciente y ubicación.

### Qué se quita, mueve, cambia y agrega

| | Qué |
|---|---|
| **Quitar del flujo normal** | Lote, caducidad, serie, trazabilidad, código de barras, SKU, ubicación, objetivo de reposición, paso de «Control y existencias», obligación de crear almacén antes del primer producto |
| **Mover a «Más opciones»** | Categoría, proveedor, presentación de compra, costos |
| **Cambiar** | Unidad de uso: deja de ser texto libre; la fija el tipo de uso (pieza / envase). Texto de ayuda sin «ml o gramo». Mínimo + objetivo → un solo «avísame cuando queden». La preparación guiada baja de 5 pasos a 2 (agregar productos, contar lo que hay) |
| **Agregar** | Pregunta «¿Cómo se usa?», catálogo inicial, sugerencia por nombre, botón «Se terminó», rendimiento automático, conteo rápido, atajo «Se acabó un producto» |

## 4. Qué cambia en datos (requiere migración y revisión)

- `smyl_inventory_items`: columna `usage_mode` (`piece` por omisión, `container`, `tool`). Los productos actuales quedan en `piece`, así que **nada cambia solo**.
- Rendimiento por envase: valor estimado (usos por envase) y cuántos eventos lo respaldan; se recalcula cada vez que alguien toca «Se terminó».
- Evento «Se terminó» y evento «Se agotó»: se registran como movimientos de salida ya existentes (con motivo), para no abrir un segundo libro.
- Kits por tratamiento: para productos de envase la línea del kit pasa a ser «este tratamiento usa resina» **sin cantidad**; de ahí sale el cálculo de rendimiento.
- Caducidad y lote **siguen siendo posibles**, pero apagados por omisión. Restricción actual: la caducidad exige lote; en modo simple se usa un lote automático «INICIAL».
- Migración aditiva e idempotente, sentinel en `migration-sentinels.mjs`, pasa por `reviewer`, y la aplica la persona a mano en el SQL Editor.

## 5. Atajo en el celular cuando un producto se agota

**Dónde está hoy «el apartado de atajos»:** en **Consultorio → «Herramientas clínicas»** (`smyl-clinical-tools.js`: Periodontograma, Entrevista con MILA, Procedimiento, Fotografías guiadas, Simulador de carillas). La app instalada abre en Consultorio, así que ese es el lugar natural.

Propuesta:
- **Nueva tarjeta «Se acabó un producto»** en esa lista. Abre una lista con buscador y botones grandes (los productos más usados primero). Al elegir uno:
  - **«Abrí uno nuevo»** (hay más): descuenta un envase; si queda por debajo del aviso, avisa.
  - **«Ya no hay más»**: lo marca agotado y propone pedirlo al proveedor (el pedido y el mensaje por WhatsApp ya existen).
- Un toque para el producto, uno para la acción. Sin captura de cantidades.
- Solo la ve quien tiene permiso de registrar consumo de inventario (`state.canConsume`); los permisos se validan en el servidor.
- **Aclaración sobre los accesos del icono de la app** (`manifest-app.json → shortcuts`, el menú al mantener presionado el icono): hoy tiene Consultorio, Simulación rápida y Nuevo diseño. Esos accesos **solo funcionan en Android**; el iPhone no los soporta. Se puede agregar `app.html?ir=inventario-agotado` para Android, pero la tarjeta dentro de Consultorio es la que sirve en todos los celulares.

## 6. Fases propuestas

| Fase | Qué | Tamaño | Migración |
|---|---|---|---|
| 1 | Alta en una pantalla, 4 preguntas, «Más opciones», sugerencia por nombre, catálogo inicial | Mediano | Sí (`usage_mode`) |
| 2 | Botón «Se terminó» / «Ya no hay más» + tarjeta «Se acabó un producto» en Consultorio (+ acceso Android) | Mediano | Sí (rendimiento y eventos) |
| 3 | Rendimiento automático y avisos «se acaba en unas N semanas» | Mediano | Mismas tablas |
| 4 | Descuento automático del kit al terminar la cita (solo productos «se gasta completo») y conteo rápido semanal | Mediano | No |

## 7. Preguntas abiertas

1. ¿Necesitan **caducidad** en algunos productos (anestesia, resinas)? Si sí, queda como interruptor por producto.
2. ¿Una clínica tiene normalmente **una sola sucursal o almacén**? Si sí, se oculta ubicación y almacenes del flujo normal.
3. ¿Los **cartuchos de anestesia** se reutilizan entre pacientes? Hoy van en «se gasta completo».
4. ¿Quién puede tocar «Se terminó»: cualquier miembro con permiso de consumo, o solo el dentista?
5. ¿Con cuántos productos suele arrancar una clínica? Define el tamaño del catálogo inicial.

## Límites de esta revisión

No se probó nada en pantalla ni se leyó el flujo de «Registrar uso», «Conteo físico» ni la importación CSV a fondo; se revisaron para ubicar dónde engancha el cambio, no para rediseñarlos. Las cifras («unos 20 campos») son del formulario actual contado a mano.

## Estado de la fase 1 (2026-12-10)

Construida y verificada en local; **sin publicar**. Como no hubo respuesta a las preguntas abiertas, se tomaron estos valores por omisión (cambiarlos es sencillo):

| Pregunta | Valor usado |
|---|---|
| Caducidad | Sigue disponible, apagada por omisión, dentro de «Más opciones» (lote / caducidad / serie / trazabilidad) |
| Una o varias sucursales | No se tocó: la ubicación sigue en «Más opciones» y se usa la ubicación actual o la primera activa. Antes de agregar el primer producto sigue haciendo falta un almacén |
| Cartuchos de anestesia | «Se gasta completo» |
| Quién toca «Se terminó» | Pendiente: es de la fase 2 |
| Catálogo inicial | 31 productos típicos (16 se gastan completos, 11 duran varios pacientes, 3 instrumental) |

Qué incluye: migración `20270203120000_smyl_inventory_usage_mode.sql` (columna `usage_mode`, función `smyl_create_inventory_item` con el modo), `smyl-inventory-simple.js` (sugerencia por nombre, campos simples, «Productos típicos»), alta nueva en una pantalla con «Más opciones» y selector «Cómo se usa» al editar. Si la migración no está aplicada, la app conserva el formulario de siempre y no muestra la pregunta.

Lo que **no** incluye todavía: botón «Se terminó», tarjeta «Se acabó un producto» en Consultorio, rendimiento automático, descuento automático por cita, conteo rápido, y bajar la «preparación guiada» de 5 a 2 pasos.

## Estado de la fase 2 (2026-12-11)

Construida y probada en local; **sin publicar al escribir esto**. **No necesita migración nueva**: reutiliza `smyl_post_inventory_movement` y sus permisos del servidor.

- **«Se terminó un envase»** (productos «dura varios pacientes»): registra un **consumo de 1 envase sin paciente** con el motivo fijo «Se terminó un envase». Lo puede hacer quien tenga `inventory.consume` (o administre). Sale de la ubicación con más existencia y, si el producto controla lote, del lote vigente que caduca primero.
- **«Ya no hay más»**: deja en cero con un **ajuste de salida** (motivo «Se agotó: ya no hay más»), que el servidor exige a quien administra y ajusta (`inventory.manage` + ajustar). Quien solo consume ve el aviso «Hay N registrados; pide a quien administra que lo corrija con un conteo». Pide **dos toques** para no dejar en cero por accidente, y ofrece «Pedirlo ahora» (el pedido existente) si la persona puede pedir.
- **Ficha del producto:** botones «Se terminó un envase» (solo envases) y «Ya no hay más».
- **Tarjeta «Se acabó un producto»** en Consultorio → Herramientas clínicas: lista con buscador y los dos botones, sin pedir paciente. Solo se muestra a la cuenta titular o a quien tiene `inventory.read` + (`inventory.consume` o `inventory.manage`); el servidor lo vuelve a validar.
- Los dos eventos quedan identificables por su **motivo** en el libro de movimientos; el rendimiento automático (fase 3) los usará. Una equivocación se corrige desde Movimientos (reversa), como cualquier otro movimiento.

Valores por omisión usados: cualquier persona con permiso de consumo puede tocar «Se terminó»; cartuchos de anestesia como «se gasta completo». Sigue **sin** incluir el acceso del icono de la app para Android (`manifest-app.json`).


## Estado de la fase 3

Hecha (sin SQL): aviso «Se acaba en unas N semanas» en la lista (solo cuando faltan 4 semanas o menos) y sección «Cuándo se acaba» con rendimiento por envase en la ficha. Usa los avisos «Se terminó un envase» de las últimas 8 semanas; necesita al menos 2 envases y 14 días de historia. Pendiente: fase 4.


## Estado de la fase 4

Hecha (sin SQL): descuento automático del kit al terminar la cita (solo piezas que se gastan completas, una ubicación, existencia suficiente; con «Deshacer») y preparación guiada de 2 pasos. Pendiente: conteo rápido semanal con recordatorio y descuento con varias ubicaciones.


## Estado de la fase 5

Hecho (sin SQL): conteo rápido semanal con aviso a los 7 días, una cifra por producto y guardado solo de diferencias. Pendiente: recordatorio fuera de Inventario.
