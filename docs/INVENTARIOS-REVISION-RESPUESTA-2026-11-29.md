# Inventarios de SMYL · Respuesta a la revisión de arquitectura y experiencia

Fecha: 29 de noviembre de 2026. Responde a la revisión «Inventarios de SMYL · Revisión de arquitectura y experiencia»
(base `2b2f83b4`). Claude Code verificó los hallazgos contra `origin/main` (que ya avanzó). **Solo lectura de código:
no se ejecutaron pruebas ni se reprodujeron escenarios en PGlite, ni se midió la interfaz.** No se hicieron cambios funcionales.

## Hallazgos verificados en el código

- **P0 alcance y costos (confirmado).**
  - La política de lectura de las tablas de inventario es de toda la clínica: `smyl_has_permission(tenant_id,'inventory.read')`,
    en `supabase/migrations/20261012300000_smyl_dental_inventory.sql` (bucle de políticas, ~líneas 122-125) sobre proveedores,
    ubicaciones, insumos, lotes, órdenes, movimientos y líneas. Ninguna usa `smyl_branch_access`
    (`20261118140000_smyl_branch_scope.sql`), que hoy solo protege escrituras y traslados
    (`20261119100000_smyl_inventory_procurement.sql`).
  - `smyl_inventory_appointment_material_detail` (`20261203200000_smyl_inventory_accuracy.sql`, ~línea 194) es
    `security definer`, solo valida permiso a nivel clínica y devuelve `l.unit_cost` de cualquier cita de la clínica.
  - Los costos (`unit_cost`, `reference_cost`) viven en las mismas tablas legibles con `inventory.read`; no hay permiso de costos.
- **P0 conteo duplicado (confirmado por lectura).** `smyl_post_inventory_count` compara cada renglón con el saldo actual y
  publica los ajustes después del ciclo: dos renglones iguales (saldo 10, esperado 10, contado 11) suman +1 dos veces y dejan
  saldo 12. La consulta de repetición por la misma clave ocurre antes de `pg_advisory_xact_lock`.
- **P1 filtros (confirmado).** `clearStockFilters` pone `allBranches=true` (`smyl-inventory.js`, ~línea 296) y el historial hace
  `if(h.loading)return` (~línea 386), descartando la consulta nueva mientras hay otra pendiente.

## Postura punto por punto

| Punto | Postura | Decisión o prueba que lo resuelve |
|---|---|---|
| P0 conteo | Acepto. Rechazar en la base los renglones repetidos por (insumo, lote o sin lote); la consolidación de subtotales por zona se hace en pantalla antes de confirmar. | Prueba SQL: duplicado rechazado y saldo intacto; misma clave con otra carga, rechazada. Evidencia pendiente: qué pasa hoy con dos envíos simultáneos con la misma clave (probable error de conflicto en vez de repetición; no reproducido). |
| P0 alcance y costos | Acepto: catálogo común, existencias y movimientos por sede, permiso explícito `inventory.costs`. Las políticas de fila no ocultan columnas: servir costos por funciones o vistas con ese permiso. | Pruebas negativas (pgTAP) con cuenta de una sola sucursal: lectura directa (movimientos, lotes, líneas, `reference_cost`), `smyl_inventory_movements_page`, detalle de material de la cita y exportaciones. |
| Traslados | Alternativa: ver el movimiento con acceso al origen **o** al destino, solo cantidades, sin costo. | Decisión de negocio de Ricardo. |
| Costo y cobro | Acepto separarlos: recibir y consumir no necesitan costo unitario; cobrar usa precio. | Inventario y finanzas con costo; clínica y almacén sin él. Por confirmar. |
| Libro y proyección | Acepto PostgreSQL y las funciones de escritura. Necesito evidencia antes de un saldo derivado. | Medir (p50/p95) instantánea e historial en una clínica sembrada con varias sedes y muchos movimientos; solo si no alcanza, proyectar con función de reconciliación contra el libro. |
| P1 filtros | Acepto. «Limpiar filtros» conserva la sede; cada consulta lleva versión y se descartan respuestas viejas. | Prueba de navegador con respuestas diferidas. |
| P1 carga y volumen | Acepto carga por vista. Evidencia para pasar de `OFFSET` a cursor. | Mismo banco de medición. |
| P1 compras | Acepto inventariar quién llama a la ruta anterior. Retirarla requiere evidencia. | Cero llamadas de versiones vigentes en 30 días (considerar apps móviles instaladas: `mobile/www/` es copia empaquetada). |
| P1 vencimientos | Acepto. Evidencia: si las sucursales tienen zona horaria propia para la fecha de negocio. | Revisar la tabla de sucursales. |
| Navegación | Acepto la dirección (tres vistas + Administrar) como hipótesis, no decisión. | Cronometrar las cuatro tareas con tres roles antes y después; después de permisos y conteo. |
| P2 | Acepto la prioridad. | Esperar definición de cuarentena y tránsito. |

## Perfiles y etiquetas (cómo está diseñado hoy)

- Cada clínica tiene roles (`smyl_roles`); cada persona tiene uno o varios (`smyl_member_roles`).
- Cada rol lleva permisos (`smyl_role_permissions`); el permiso es la «etiqueta» (`inventory.read`, `inventory.consume`,
  `inventory.adjust`, `inventory.purchase`, `finance.read`, `catalog.prices`…). Se editan en Mi clínica → Equipo → Editar rol
  (`smyl-clinic-admin.js`) y la base los comprueba con `smyl_has_permission(clínica, 'etiqueta')`; el dueño siempre tiene todo.
- La sucursal va aparte: `smyl_member_branches` y la etiqueta `branches.all` (vista global) vía `smyl_branch_access`.
- **Límite:** la lista de etiquetas es cerrada (restricción `smyl_role_permissions_permission_key_check`); una etiqueta nueva
  requiere migración. Hoy el inventario no aplica ni sucursal ni una etiqueta de costos al leer; esa es la brecha del P0.
- **Aplicación propuesta:** (1) `inventory.costs`, sembrada para Propietario, Administrador e Inventario (nadie pierde acceso);
  (2) lectura de existencias y movimientos con `smyl_branch_access`, con `branches.all` para toda la clínica; (3) costos solo
  para `inventory.costs`. Pendiente: confirmar cómo se rotulan en Editar rol («Ver costos», «Ver todas las sedes»).

## Decisiones de Ricardo (actualizado)

- **Costos:** inventario y finanzas. **Conteo:** los renglones repetidos se rechazan. **Traslados:** sin respuesta; se aplicó la propuesta (acceso al origen o destino, sin costo). Primera entrega implementada: migración `20261211100000_smyl_inventory_costs_scope.sql` (ver `docs/HANDOFF.md`).

## Decisiones que se pidieron (histórico)

1. ¿Qué roles pueden ver costos? (propuesta: inventario y finanzas)
2. En un traslado, ¿ve el movimiento quien solo tiene acceso al origen o solo al destino?
3. ¿Los renglones repetidos del conteo se rechazan o se suman por zonas antes de confirmar? (recomendación: rechazar en la
   base y sumar en pantalla)

Primer cambio propuesto: una sola entrega de permisos y conteo con pruebas negativas, antes de tocar la navegación.
