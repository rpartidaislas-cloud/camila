// SMYL · Historial de cada generación de imagen del simulador (tabla smyl_simulation_generations, migración 20261216100000).
// Lógica pura, sin red ni base de datos: arma y recorta la fila que la Edge Function guarda con el rol de servicio.
// Los parámetros son objetos simples (el empaquetador del panel de Supabase no admite `x as y` ni desestructurar parámetros).

export const LIMITES = {
  requestId: 120, requestReason: 80, contractVersion: 40, prompt: 20000, provider: 40, model: 120, quality: 40,
  providerRequestId: 120, errorCode: 80, paramsBytes: 4096, analysisRequestId: 120, analysisBytes: 4096, parentRequestId: 120,
};
export const VEREDICTOS = ['aceptable', 'requiere_revision', 'rechazado', 'no_verificado'];
export const PERMISOS_IA = ['allowed', 'missing', 'revoked', 'unavailable'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function textoRecortado(valor, max) {
  if (typeof valor !== 'string') return null;
  const limpio = valor.trim();
  return limpio ? limpio.slice(0, max) : null;
}

function enteroOpcional(valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  const n = Math.round(Number(valor));
  return Number.isFinite(n) && n >= 0 && n <= 2147483647 ? n : null;
}

export function esUuid(valor) {
  return typeof valor === 'string' && UUID.test(valor);
}

// SHA-256 en hexadecimal (Web Crypto: Deno y Node 18+).
export async function sha256Hex(texto) {
  const bytes = new TextEncoder().encode(String(texto));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Parámetros de la simulación que declara el cliente (objetivo, arcada, tono, vista, estilo…).
// Solo objeto plano con valores simples; si no cumple o pasa de 4 KB se descarta (la generación sigue, sin parámetros).
export function parametrosSimulacion(crudo) {
  if (!crudo || typeof crudo !== 'object' || Array.isArray(crudo)) return {};
  const salida = {};
  const claves = Object.keys(crudo);
  if (claves.length > 40) return {};
  for (const clave of claves) {
    if (!/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(clave)) return {};
    const valor = crudo[clave];
    if (valor === null || typeof valor === 'boolean') salida[clave] = valor;
    else if (typeof valor === 'number') { if (!Number.isFinite(valor)) return {}; salida[clave] = valor; }
    else if (typeof valor === 'string') salida[clave] = valor.slice(0, 200);
    else return {};
  }
  return JSON.stringify(salida).length <= LIMITES.paramsBytes ? salida : {};
}

// Análisis previo de la foto (fase 3): solo un objeto plano y pequeño; si no cumple, no se guarda.
export function analisisParaFila(valor) {
  if (!valor || typeof valor !== 'object' || Array.isArray(valor)) return null;
  try { return JSON.stringify(valor).length <= LIMITES.analysisBytes ? valor : null; } catch { return null; }
}

// Fila lista para insertar. `datos.outcome` es 'success' o 'error'; el estado inicial es 'generated' o 'failed'.
export function filaGeneracion(datos) {
  const d = datos || {};
  const exito = d.outcome === 'success';
  const permiso = PERMISOS_IA.includes(d.patientAiPermission) ? d.patientAiPermission : null;
  const atestado = typeof d.consentAttestedAt === 'string' && !Number.isNaN(Date.parse(d.consentAttestedAt))
    ? new Date(Date.parse(d.consentAttestedAt)).toISOString() : null;
  const prompt = typeof d.prompt === 'string' && d.prompt ? d.prompt.slice(0, LIMITES.prompt) : null;
  // Las columnas de la fase 3 solo viajan cuando traen valor: así una generación normal no depende de que la migración 20261217101000 ya esté aplicada.
  const analisis = analisisParaFila(d.analysis);
  const idAnalisis = textoRecortado(d.analysisRequestId, LIMITES.analysisRequestId);
  // Fase 4 (verificador): igual, solo viajan con valor (migración 20261218100000).
  const idPadre = textoRecortado(d.parentRequestId, LIMITES.parentRequestId);
  const veredicto = VEREDICTOS.includes(d.verdict) ? d.verdict : null;
  return {
    ...(analisis ? { analysis: analisis } : {}),
    ...(idAnalisis ? { analysis_request_id: idAnalisis } : {}),
    ...(idPadre ? { parent_request_id: idPadre } : {}),
    ...(veredicto ? { verdict: veredicto } : {}),
    tenant_id: d.tenantId,
    actor_id: esUuid(d.actorId) ? d.actorId : null,
    patient_id: esUuid(d.patientId) ? d.patientId : null,
    consent_id: esUuid(d.consentId) ? d.consentId : null,
    consent_attested_at: atestado,
    patient_ai_permission: permiso,
    request_id: textoRecortado(d.requestId, LIMITES.requestId) || '',
    request_reason: textoRecortado(d.requestReason, LIMITES.requestReason),
    contract_version: textoRecortado(d.contractVersion, LIMITES.contractVersion),
    params: parametrosSimulacion(d.params),
    prompt,
    prompt_sha256: typeof d.promptSha256 === 'string' && /^[a-f0-9]{64}$/.test(d.promptSha256) ? d.promptSha256 : null,
    provider: textoRecortado(d.provider, LIMITES.provider),
    model: textoRecortado(d.model, LIMITES.model),
    quality: textoRecortado(d.quality, LIMITES.quality),
    provider_request_id: textoRecortado(d.providerRequestId, LIMITES.providerRequestId),
    elapsed_ms: enteroOpcional(d.elapsedMs),
    usage: d.usage && typeof d.usage === 'object' && !Array.isArray(d.usage) ? d.usage : null,
    input_bytes: enteroOpcional(d.inputBytes),
    output_bytes: enteroOpcional(d.outputBytes),
    outcome: exito ? 'success' : 'error',
    error_code: exito ? null : (textoRecortado(d.errorCode, LIMITES.errorCode) || 'unknown'),
    status: exito ? 'generated' : 'failed',
    status_at: new Date().toISOString(),
  };
}
