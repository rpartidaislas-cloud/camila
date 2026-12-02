// Tipo de cambio USD→MXN (FIX del Banco de México, serie SF43718). Lógica PURA y probada; la Edge Function `fx-update` solo la conecta
// con la red y la base de datos. El margen de seguridad NO se suma aquí: vive solo en smyl_cost_settings.fx_buffer_pct.
// Nunca se escribe el token ni el secreto en mensajes, logs ni respuestas.
export const BANXICO_URL = 'https://www.banxico.org.mx/SieAPIRest/service/v1/series/SF43718/datos/oportuno';
export const FX_SOURCE = 'banxico_fix';
export const RATE_MIN = 5;
export const RATE_MAX = 60;
export const MAX_CHANGE_RATIO = 0.10;
export const FETCH_TIMEOUT_MS = 15000;
export const MAX_RETRIES = 2;
export const RETRY_WAIT_MS = [1000, 3000];

// Comparación de tiempo constante (no se detiene en la primera diferencia).
export function constantTimeEqual(a, b) {
  const enc = new TextEncoder();
  const x = enc.encode(String(a)), y = enc.encode(String(b));
  const len = Math.max(x.length, y.length);
  let diff = x.length ^ y.length;
  for (let i = 0; i < len; i += 1) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// «17.4321» o «17,4321» (también «1,017.50»). Devuelve un número con 4 decimales o null (N/E, vacío, no numérico, fuera de 5–60).
export function parseRate(value) {
  if (value === null || value === undefined) return null;
  let s = String(value).trim().replace(/\s+/g, '');
  if (!s || /^n\/?[ed]$/i.test(s)) return null;
  if (s.includes(',') && s.includes('.')) s = s.replace(/,/g, '');
  else if (s.includes(',')) s = s.replace(',', '.');
  if (!/^\d{1,3}(\.\d+)?$/.test(s)) return null;
  const n = Math.round(Number(s) * 10000) / 10000;
  return Number.isFinite(n) && n >= RATE_MIN && n <= RATE_MAX ? n : null;
}

// «dd/mm/yyyy» → «yyyy-mm-dd» si es una fecha real; si no, null.
export function parseBanxicoDate(value) {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(value ?? '').trim());
  if (!m) return null;
  const d = Number(m[1]), mo = Number(m[2]), y = Number(m[3]);
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d || y < 2000) return null;
  return `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

// Respuesta del SIE → { ok:true, rate, rateDate } | { ok:false, reason: 'sin_dato' | 'respuesta_invalida' }.
export function parseBanxicoResponse(json) {
  const series = json && json.bmx && json.bmx.series;
  const serie = Array.isArray(series) ? series[0] : null;
  const datos = serie && Array.isArray(serie.datos) ? serie.datos : null;
  if (!datos) return { ok: false, reason: 'respuesta_invalida' };
  if (!datos.length) return { ok: false, reason: 'sin_dato' };
  const last = datos[datos.length - 1] || {};
  const rateDate = parseBanxicoDate(last.fecha);
  if (!rateDate) return { ok: false, reason: 'respuesta_invalida' };
  const rate = parseRate(last.dato);
  if (rate === null) return { ok: false, reason: 'sin_dato' };
  return { ok: true, rate, rateDate };
}

// Decide si se guarda. current = { fx_usd_mxn, fx_rate_date, fx_source } de smyl_cost_settings (puede venir vacío).
export function decideUpdate(parsed, current) {
  if (!parsed || !parsed.ok) return { update: false, reason: (parsed && parsed.reason) || 'respuesta_invalida' };
  const cur = current || {};
  const old = cur.fx_usd_mxn === null || cur.fx_usd_mxn === undefined ? null : Number(cur.fx_usd_mxn);
  const oldDate = cur.fx_rate_date ? String(cur.fx_rate_date).slice(0, 10) : null;
  if (oldDate && parsed.rateDate < oldDate) return { update: false, reason: 'fecha_anterior' };
  if (old !== null && Number.isFinite(old) && oldDate === parsed.rateDate && Math.abs(old - parsed.rate) < 0.00005) return { update: false, reason: 'sin_cambios' };
  if (old !== null && Number.isFinite(old) && old > 0 && Math.abs(parsed.rate - old) / old > MAX_CHANGE_RATIO) return { update: false, reason: 'cambio_excesivo' };
  return { update: true };
}

// Consulta al Banco de México con tiempo límite y reintentos. deps: { fetch, sleep }. No reintenta 4xx (401/403 incluidos).
export async function fetchBanxico(token, deps) {
  const doFetch = deps.fetch, sleep = deps.sleep;
  let lastStatus = 0;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await doFetch(BANXICO_URL, { method: 'GET', headers: { 'Bmx-Token': token, Accept: 'application/json' }, signal: ctrl.signal });
      lastStatus = res.status;
      if (res.ok) return { ok: true, json: await res.json() };
      if (res.status >= 400 && res.status < 500) return { ok: false, status: res.status, retryable: false };
    } catch (_e) {
      lastStatus = 0;
    } finally {
      clearTimeout(timer);
    }
    if (attempt < MAX_RETRIES) await sleep(RETRY_WAIT_MS[attempt] ?? 3000);
  }
  return { ok: false, status: lastStatus, retryable: true };
}

// Manejador completo. entrada: { method, header(name), secret, token, deps }.
// deps: { fetch, sleep, readSettings(), saveRate(rate, rateDate), log(msg, data) }.
// Devuelve { status, body }. 401 sin detalle; todo lo demás responde JSON { updated, rate?, rate_date?, reason? }.
export async function manejar(input) {
  const method = String(input.method || '').toUpperCase();
  if (method !== 'POST') return { status: 405, body: { updated: false, reason: 'metodo_no_permitido' } };
  const secret = String(input.secret || '');
  const sent = input.header('x-cron-secret');
  if (!secret || !sent || !constantTimeEqual(sent, secret)) return { status: 401, body: { error: 'no_autorizado' } };
  const token = String(input.token || '');
  if (!token) { input.deps.log('fx-update: falta BANXICO_TOKEN en el entorno'); return { status: 500, body: { updated: false, reason: 'no_configurado' } }; }
  const deps = input.deps;
  const got = await fetchBanxico(token, deps);
  if (!got.ok) { deps.log('fx-update: Banxico no respondió', { status: got.status }); return { status: 502, body: { updated: false, reason: 'banxico_no_disponible' } }; }
  const parsed = parseBanxicoResponse(got.json);
  let current;
  try { current = await deps.readSettings(); } catch (_e) { deps.log('fx-update: no se pudo leer smyl_cost_settings'); return { status: 500, body: { updated: false, reason: 'error_interno' } }; }
  const decision = decideUpdate(parsed, current);
  if (!decision.update) {
    if (decision.reason === 'cambio_excesivo') deps.log('fx-update: cambio mayor al 10 %, se conserva el valor anterior', { anterior: current && current.fx_usd_mxn, nuevo: parsed.rate, fecha: parsed.rateDate });
    else if (decision.reason !== 'sin_cambios') deps.log('fx-update: sin actualizar', { reason: decision.reason });
    return { status: 200, body: { updated: false, reason: decision.reason } };
  }
  try { await deps.saveRate(parsed.rate, parsed.rateDate); } catch (_e) { deps.log('fx-update: no se pudo guardar el tipo de cambio'); return { status: 500, body: { updated: false, reason: 'error_interno' } }; }
  return { status: 200, body: { updated: true, rate: parsed.rate, rate_date: parsed.rateDate } };
}
