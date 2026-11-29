# Inventario y compras dental de SMYL

## Objetivo

La etapa 4 incorpora inventario operativo dentro de SMYL, separado de LANA y adaptado a una clínica dental. El saldo no es un campo editable: se calcula desde un libro de movimientos confirmados para conservar trazabilidad de cada entrada y salida.

## Alcance funcional

- Catálogo de materiales, medicamentos, implantes, instrumental, esterilización y consumibles administrativos.
- Proveedores y ubicaciones por sucursal, gabinete, área clínica, esterilización o carro móvil.
- Órdenes de compra y recepciones parciales o completas.
- Lotes, caducidad y número de serie según el control definido por insumo.
- Entradas, traslados, consumos clínicos, mermas y ajustes.
- Consumo vinculado opcionalmente a paciente, cita y profesional; obligatorio para insumos configurados con trazabilidad por paciente.
- Mínimos por insumo y ubicación, alertas de reposición y caducidad próxima.
- Compensaciones para corregir movimientos sin modificar el registro original.
- Materiales esperados por servicio preparados en `smyl_service_materials` para la automatización operativa posterior.

## Modelo de integridad

Las existencias se reconstruyen sumando cantidades que entran a una ubicación y restando las que salen. Los movimientos y sus líneas son inmutables. Una equivocación se corrige con un movimiento opuesto ligado al original.

Las operaciones sensibles usan RPC transaccionales e idempotencia:

- `smyl_post_inventory_movement`
- `smyl_create_purchase_order`
- `smyl_receive_purchase_order`
- `smyl_cancel_purchase_order`
- `smyl_reverse_inventory_movement`

La recepción crea el lote y el movimiento de entrada en la misma transacción. La salida valida existencia por ubicación, insumo y lote bajo bloqueo transaccional, por lo que dos usuarios no pueden consumir la misma última existencia simultáneamente.

## Seguridad

Todas las tablas usan `tenant_id` y RLS. `inventory.read` permite consultar; `inventory.manage` administra catálogo y ejecuta movimientos. El navegador no puede insertar ni modificar directamente compras, lotes o el libro de movimientos.

Los implantes u otros insumos críticos pueden activar lote, serie y trazabilidad obligatoria por paciente. Los lotes caducados no se consumen clínicamente: deben registrarse como merma.

## Implementación

- Migraciones `20261012300000` a `20261012320000`.
- Interfaz `smyl-inventory.js` y `smyl-inventory.css`.
- Pruebas `tests/dental-inventory-stage4.test.mjs`.

## Siguiente etapa

La etapa 5 es caja y facturación: cargos desde el plan, pagos parciales, saldos, recibos, devoluciones, cortes y preparación para CFDI bajo autorización explícita.

## Exactitud de existencias (noviembre 2026)

Migración `20261203200000_smyl_inventory_accuracy.sql` (aditiva) y `smyl-inventory-ux.js`.

- **Física vs utilizable.** `smyl_inventory_snapshot` devuelve `on_hand` (todo lo que hay), `usable_on_hand` y `expired_on_hand`. El mínimo, «Por reponer» y los pedidos sugeridos usan lo utilizable: un lote caducado no cuenta como existencia suficiente (sigue visible y debe darse de baja como merma).
- **Una operación, una identidad.** Cada guardado (consumo, movimiento, conteo, importación, corrección) conserva su `id` y clave mientras los datos no cambien. El botón se bloquea durante el guardado; si se pierde la respuesta se consulta `smyl_inventory_operation_status` antes de repetir, y el reintento usa la misma clave.
- **Conteo físico atómico.** `smyl_post_inventory_count` aplica entradas y salidas en una sola transacción, es idempotente por clave y rechaza el conteo (`40001`, `count_conflict`) si el saldo cambió mientras se contaba, indicando qué líneas cambiaron.
- **Series.** Una serie es una pieza: cantidad 1 por línea, sin repetir la misma serie en recepciones ni existir dos veces en stock (disparador `smyl_inventory_serial_guard`). La recepción pide una serie por pieza.
- **Controles posteriores.** `smyl_set_inventory_item_controls` activa lote/caducidad/paciente sin duplicar el producto (la existencia sin lote se asigna a un lote inicial con dos movimientos visibles); la serie exige existencia en cero; quitar lote o serie exige existencia en cero.
- **Importación CSV.** `smyl_import_inventory_items`: todo o nada, idempotente, con columnas `controla_lote`, `controla_caducidad`, `controla_serie`, `trazabilidad_paciente`, `lote`, `caducidad` y valores por omisión revisables.
- **Material por cita.** Un solo criterio para Inventario, Agenda y Cobros (`smyl_inventory_appointment_material`): consumo vigente = no compensado. «Sin material utilizado» se guarda en servidor (`smyl_declare_no_material`, con quién y cuándo), no solo en el navegador.
- **Historial.** `smyl_inventory_movements_page`: búsqueda, filtros (tipo, ubicación, fechas) y paginación en servidor.

### Pendiente / decisiones
- **Costos por permiso (`inventory.costs`)**: hoy quien puede consultar inventario ve costos (insumos, pedidos, líneas de movimiento, pestaña Costos). Separarlo exige filtrar en servidor (vista o RPC sin costos), reportes, impresión y mensajes; no se hizo en este bloque.
- **Instrumental reutilizable**: la esterilización ya tiene su bitácora en Cumplimiento (`smyl_daily_sanitation_log`); cualquier trazabilidad de instrumental debe enlazarse a esa fuente en lugar de crear otra.
- **Ampliaciones posteriores** (no esenciales): cuarentena, devoluciones, apertura de envases, lectura de códigos, tránsito real y consulta de pacientes por lote.
