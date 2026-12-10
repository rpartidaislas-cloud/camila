import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decidirMarketing, estadoDesdeRpc } from '../supabase/functions/_shared/marketing-consent-core.mjs';

const OK = { ok: true };
const casos = [
  // [descripción, entrada, esperado (ok | [status, code])]
  ['pide mercadotecnia, sin paciente', { required: 'marketing', linked: false, state: 'unavailable' }, [409, 'marketing_no_patient']],
  ['pide mercadotecnia, granted', { required: 'marketing', linked: true, state: 'granted' }, OK],
  ['pide mercadotecnia, revoked', { required: 'marketing', linked: true, state: 'revoked' }, [403, 'marketing_revoked']],
  ['pide mercadotecnia, unknown', { required: 'marketing', linked: true, state: 'unknown' }, [403, 'marketing_consent_missing']],
  ['pide mercadotecnia, error', { required: 'marketing', linked: true, state: 'unavailable' }, [503, 'marketing_unverifiable']],
  ['pide mercadotecnia, estado raro', { required: 'marketing', linked: true, state: 'otra-cosa' }, [503, 'marketing_unverifiable']],
  ['sin pedir, revoked + MARKETING', { linked: true, state: 'revoked', category: 'MARKETING', categoryKnown: true }, [403, 'marketing_revoked']],
  ['sin pedir, revoked + marketing minúsculas', { linked: true, state: 'revoked', category: 'marketing', categoryKnown: true }, [403, 'marketing_revoked']],
  ['sin pedir, revoked + UTILITY', { linked: true, state: 'revoked', category: 'UTILITY', categoryKnown: true }, OK],
  ['sin pedir, revoked + categoría desconocida', { linked: true, state: 'revoked', categoryKnown: false }, [503, 'marketing_unverifiable']],
  ['sin pedir, unknown + MARKETING (no cambia)', { linked: true, state: 'unknown', category: 'MARKETING', categoryKnown: true }, OK],
  ['sin pedir, granted + MARKETING', { linked: true, state: 'granted', category: 'MARKETING', categoryKnown: true }, OK],
  ['sin pedir, error de lectura y categoría desconocida', { linked: true, state: 'unavailable', categoryKnown: false }, [503, 'marketing_unverifiable']],
  ['sin pedir, error de lectura y MARKETING', { linked: true, state: 'unavailable', category: 'MARKETING', categoryKnown: true }, [503, 'marketing_unverifiable']],
  ['sin pedir, error de lectura y UTILITY sale', { linked: true, state: 'unavailable', category: 'UTILITY', categoryKnown: true }, OK],
  ['sin pedir, sin paciente', { linked: false, state: 'unavailable', category: 'MARKETING', categoryKnown: true }, OK],
  ['require_consent distinto de marketing se ignora', { required: 'otra', linked: false, state: 'unavailable' }, OK],
];

for (const [nombre, entrada, esperado] of casos) {
  test(`decidirMarketing: ${nombre}`, () => {
    const r = decidirMarketing(entrada);
    if (esperado === OK) return assert.deepEqual(r, OK);
    assert.equal(r.ok, false);
    assert.equal(r.status, esperado[0]);
    assert.equal(r.code, esperado[1]);
    assert.ok(r.error && /[a-záéíóú]/i.test(r.error));
  });
}

test('decidirMarketing: textos exactos para el dentista', () => {
  assert.equal(decidirMarketing({ required: 'marketing', linked: true, state: 'revoked' }).error, 'El paciente retiró su permiso para recibir promociones.');
  assert.equal(decidirMarketing({ required: 'marketing', linked: true, state: 'unknown' }).error, 'El paciente no ha autorizado recibir promociones. Regístralo en Privacidad del paciente.');
});

test('estadoDesdeRpc traduce la respuesta de smyl_patient_privacy_state', () => {
  assert.equal(estadoDesdeRpc({ data: 'granted', error: null }), 'granted');
  assert.equal(estadoDesdeRpc({ data: 'revoked', error: null }), 'revoked');
  assert.equal(estadoDesdeRpc({ data: 'unknown', error: null }), 'unknown');
  assert.equal(estadoDesdeRpc({ data: 'granted', error: { message: 'x' } }), 'unavailable');
  assert.equal(estadoDesdeRpc({ data: null, error: null }), 'unavailable');
  assert.equal(estadoDesdeRpc({ data: 'raro', error: null }), 'unavailable');
  assert.equal(estadoDesdeRpc(null), 'unavailable');
  assert.equal(estadoDesdeRpc(undefined), 'unavailable');
});

test('lana-inbox decide el permiso ANTES de enviar o programar la plantilla y no reenvía require_consent', () => {
  const src = readFileSync(new URL('../supabase/functions/lana-inbox/index.ts', import.meta.url), 'utf8');
  // La función de permiso decide y devuelve el rechazo.
  const helper = src.indexOf('async function marketingGate(');
  assert.ok(helper > 0, 'no existe marketingGate');
  const cuerpo = src.slice(helper, src.indexOf('\n}\n', helper));
  assert.match(cuerpo, /decidirMarketing\(\{/);
  assert.match(cuerpo, /return decision\.ok \? null : json\(decision\.status/);
  assert.match(cuerpo, /smyl_patient_privacy_state[\s\S]{0,120}p_purpose: "marketing"/);
  assert.match(cuerpo, /requireConsent === "marketing"/);
  // Envío inmediato: el permiso va antes del lanaRequest de envío.
  const bloque = src.indexOf('if (action === "send" && forwarded.type === "template")');
  const gateEnvio = src.indexOf('await marketingGate(', bloque);
  const envio = src.indexOf('const remote = await lanaRequest(auth.tenantId, path, {\n      method: "POST"');
  assert.ok(bloque > 0 && gateEnvio > bloque && envio > gateEnvio, 'la decisión debe ir antes del lanaRequest de envío');
  assert.match(src.slice(gateEnvio, gateEnvio + 200), /if \(gate\) return gate;/);
  // Plantilla programada: mismo permiso antes de mandarla a LANA.
  const prog = src.indexOf('if (action === "schedule") {');
  const gateProg = src.indexOf('await marketingGate(', prog);
  const envioProg = src.indexOf('/scheduled`, {', prog);
  assert.ok(prog > 0 && gateProg > prog && envioProg > gateProg, 'la plantilla programada también pasa por el permiso');
  assert.match(src.slice(gateProg, gateProg + 200), /if \(gate\) return gate;/);
  assert.doesNotMatch(src, /forwarded\.require_consent|forwarded\[["']require_consent/);
  // `require_consent` solo se lee del cuerpo (body.require_consent); nunca se escribe en lo que va a LANA.
  const usos = src.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n').match(/[\w.\]\["']*require_consent/g) || [];
  assert.ok(usos.length >= 2 && usos.every((u) => u === 'body.require_consent'), 'usos: ' + usos.join(', '));
});
