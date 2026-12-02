# Tipo de cambio del dólar (USD → MXN) automático

SMYL calcula el costo en pesos de la inteligencia artificial a partir de precios en dólares. Esta guía deja que el dólar se actualice solo, todos los días hábiles, con el **FIX oficial del Banco de México**. Se hace una sola vez.

**Qué hace la función `fx-update`:** pregunta a Banxico el FIX del día y guarda ese número **tal cual** (sin margen). Si Banxico falla, conserva el último valor. Si el nuevo valor cambia más de 10 % de golpe, no lo guarda y lo anota (puede ser un error). El **margen de seguridad** se guarda aparte (`fx_buffer_pct`) y se suma al calcular el costo.

## Paso 1 · Pedir el token gratuito de Banxico
1. Entra al servicio web del SIE de Banxico: https://www.banxico.org.mx/SieAPIRest/service/v1
2. Busca la opción para solicitar el **token** y pídelo con tu correo. Es gratis; te llega por correo.
3. Guárdalo en un lugar privado. **No lo pegues en chats, en el código ni en documentos.**

## Paso 2 · Crear los dos secretos en Supabase
En Supabase: **Edge Functions → Secrets** (Secretos). Crea:
- `BANXICO_TOKEN`: el token que te llegó por correo.
- `SMYL_FX_CRON_SECRET`: un texto largo y aleatorio que inventes tú (por ejemplo, 40 o más letras y números mezclados). Sirve para que solo el horario automático pueda llamar a la función.

## Paso 3 · Aplicar la migración
En el **SQL Editor** de SMYL pega y ejecuta `supabase/migrations/20261220100000_smyl_fx_auto_update.sql`. Agrega las columnas de fecha/fuente, la tabla de historial y la consulta que usa la tarjeta «Consumo de simulaciones». No borra nada.

## Paso 4 · Desplegar la función
Crea una función llamada `fx-update` y pega el contenido de `docs/bundles/fx-update.single-file.ts`. (Con la CLI: `supabase functions deploy fx-update`; `supabase/config.toml` ya la deja sin verificación de sesión porque la protege el secreto.)

**Importante si la pegas en el panel:** abre la función `fx-update` y **apaga el interruptor *Enforce JWT verification***. Por defecto viene encendido y este proyecto usa claves `sb_publishable_…`, que no son JWT: la puerta de entrada de Supabase rechazaría el horario automático y fallaría sin hacer ruido. Con el interruptor apagado el encabezado `Authorization` es opcional: la función se protege sola con `x-cron-secret`. Si prefieres dejarlo encendido, necesitas la clave anon de tipo JWT y enviarla en `Authorization: Bearer …`.

## Paso 5 · Probarla una vez a mano
Desde una terminal (cambia los marcadores; **no** guardes tus valores reales en ningún archivo del proyecto):

```
curl -s -X POST "<TU_URL>/functions/v1/fx-update" \
  -H "Content-Type: application/json" \
  -H "x-cron-secret: <TU_SECRETO>" \
  -d '{}'
```

Cómo leer la respuesta:
- `{"updated":true,"rate":17.4321,"rate_date":"2026-12-02"}`: guardó el dólar de esa fecha.
- `{"updated":false,"reason":"sin_cambios"}`: ya estaba ese valor para esa fecha (es normal si lo repites).
- `{"updated":false,"reason":"sin_dato"}`: Banxico no publicó todavía el dato (N/E). Se reintenta mañana.
- `{"updated":false,"reason":"cambio_excesivo"}`: el valor cambió más de 10 %; se conservó el anterior (ver paso 9).
- `{"updated":false,"reason":"banxico_no_disponible"}`: Banxico no respondió o rechazó el token (revisa `BANXICO_TOKEN`).
- `{"error":"no_autorizado"}`: el secreto del encabezado no coincide con `SMYL_FX_CRON_SECRET`.
- Un 401 con otro texto (por ejemplo `Invalid JWT`) es de la **puerta de entrada de Supabase, no de la función**: olvidaste apagar *Enforce JWT verification* (paso 4).

## Paso 6 · Programar el horario (pg_cron + pg_net)
1. En Supabase, **Database → Extensions**: activa `pg_cron` y `pg_net`.
2. En el SQL Editor crea el trabajo. Corre de lunes a viernes a las 19:00 UTC (13:00 hora del centro de México), después de que Banxico publica el FIX de las 12:00:

```sql
select cron.schedule('smyl-fx-update', '0 19 * * 1-5', $$
  select net.http_post(
    url := '<TU_URL>/functions/v1/fx-update',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', '<TU_SECRETO>'),
    body := '{}'::jsonb) $$);
```

**Aviso:** el secreto queda escrito en la definición del trabajo y lo puede ver quien tenga acceso a la base de datos (Supabase lo advierte para `pg_net`). Si prefieres no dejarlo ahí, es opcional guardarlo en **Vault** (Database → Vault) con el nombre `smyl_fx_cron_secret` y leerlo así dentro del trabajo: `'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'smyl_fx_cron_secret')`.

`pg_net` no reintenta por sí solo; por eso la función ya reintenta con Banxico y, si no puede, conserva el último valor. Para quitar el horario: `select cron.unschedule('smyl-fx-update');`

## Paso 7 · Revisar que funciona
```sql
select * from smyl_fx_history order by rate_date desc limit 5;
select fx_usd_mxn, fx_buffer_pct, fx_updated_at, fx_source from smyl_cost_settings;
```
En la app, la tarjeta «Consumo de simulaciones» (Plan y consumo) muestra una línea como «Dólar usado para el cálculo: $18.38 MXN · actualizado hace 1 día · Banxico FIX». Esa línea no revela el margen ni el FIX puro (son internos de SMYL; los ves tú con las consultas SQL de arriba). Si pasan más de 3 días sin actualizar, la línea cambia a «Tipo de cambio sin actualizar hace N días».

## Paso 8 · El margen de seguridad
El margen cubre variaciones del dólar entre actualizaciones. Lo recomendado es **5 %**. Hoy el valor inicial es 8 %. Para cambiarlo:
```sql
update smyl_cost_settings set fx_buffer_pct = 5;
```
La función **nunca** toca este número y guarda el FIX puro: el costo final es precio en USD × FIX × (1 + margen).

## Paso 9 · Si algo falla
- **Banxico no responde o aún no publica:** se conserva el último valor y la línea de la tarjeta avisará cuando pasen más de 3 días.
- **Cambio de más de 10 %:** no se guarda. Queda en los registros de la función (Edge Functions → fx-update → Logs: «cambio mayor al 10 %»). Si el cambio es real (por ejemplo, una devaluación fuerte), fuerza el valor a mano:
```sql
begin;
update smyl_cost_settings
   set fx_usd_mxn = 19.50, fx_updated_at = now(), fx_rate_date = current_date, fx_source = 'manual';
insert into smyl_fx_history(rate_date, rate, source)
values (current_date, 19.50, 'manual')
on conflict (rate_date, source) do update set rate = excluded.rate, fetched_at = now();
commit;
```
  (Cambia 19.50 por el valor real.) Con esto queda rastro en el historial. Después, el siguiente FIX (si su fecha no es anterior a hoy) se compara contra ese valor.
- **Un dato raro:** solo se aceptan valores entre 5 y 60 pesos por dólar.

*Nota: este flujo se probó con respuestas simuladas de Banxico; la primera prueba real es el paso 5.*
