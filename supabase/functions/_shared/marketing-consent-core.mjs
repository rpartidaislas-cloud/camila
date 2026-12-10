// Permiso de mercadotecnia del paciente para mensajes de WhatsApp (finalidad 'marketing' de Privacidad).
// Lógica pura: la Edge Function lana-inbox la usa ANTES de mandar una plantilla a LANA.
// El navegador solo puede endurecer la regla (require_consent = 'marketing'); nunca relajarla.

/** Convierte la respuesta de smyl_patient_privacy_state ({data,error}) en 'granted' | 'revoked' | 'unknown' | 'unavailable'. */
export function estadoDesdeRpc(result) {
  if (!result || result.error) return 'unavailable';
  const state = result.data;
  if (state === 'granted' || state === 'revoked' || state === 'unknown') return state;
  return 'unavailable';
}

const RECHAZOS = {
  noPatient: { ok: false, status: 409, code: 'marketing_no_patient', error: 'Este chat no está vinculado a un paciente: no se puede comprobar su permiso para promociones.' },
  revoked: { ok: false, status: 403, code: 'marketing_revoked', error: 'El paciente retiró su permiso para recibir promociones.' },
  missing: { ok: false, status: 403, code: 'marketing_consent_missing', error: 'El paciente no ha autorizado recibir promociones. Regístralo en Privacidad del paciente.' },
  unverifiable: { ok: false, status: 503, code: 'marketing_unverifiable', error: 'No se pudo comprobar el permiso de promociones del paciente. Inténtalo en un momento.' },
};

/**
 * @param {{required?: string|null, linked: boolean, state: string, category?: string|null, categoryKnown?: boolean}} input
 * @returns {{ok: true} | {ok: false, status: number, code: string, error: string}}
 */
export function decidirMarketing({ required, linked, state, category, categoryKnown } = {}) {
  if (required === 'marketing') {
    if (!linked) return { ...RECHAZOS.noPatient };
    if (state === 'granted') return { ok: true };
    if (state === 'revoked') return { ...RECHAZOS.revoked };
    if (state === 'unknown') return { ...RECHAZOS.missing };
    return { ...RECHAZOS.unverifiable };
  }
  // Cualquier otra plantilla del chat: solo se bloquea la de mercadotecnia de quien retiró su permiso.
  // Si no se pudo leer el permiso de un chat vinculado, una plantilla de mercadotecnia (o de categoría desconocida) tampoco sale.
  if (linked && (state === 'revoked' || state === 'unavailable')) {
    if (!categoryKnown) return { ...RECHAZOS.unverifiable };
    if (String(category || '').trim().toUpperCase() === 'MARKETING') return state === 'revoked' ? { ...RECHAZOS.revoked } : { ...RECHAZOS.unverifiable };
  }
  return { ok: true };
}
