// Entrevista con la voz de ElevenLabs (etapa 2): acción tts con celular vinculado, modo texto solo con autorización del paciente y regreso a la voz de OpenAI.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const fn = read('supabase/functions/mila-interview/index.ts');
const run = read('supabase/functions/_shared/mila-tts-run.ts');

test('apagada por defecto: solo con MILA_REALTIME_VOICE_PROVIDER=elevenlabs, clave y voz configuradas y el paciente con IA autorizada', () => {
  assert.match(fn, /MILA_REALTIME_VOICE_PROVIDER"\) \|\| "openai"\)\.toLowerCase\(\) === "elevenlabs" \? "elevenlabs" : "openai"/);
  assert.match(fn, /REALTIME_VOICE_PROVIDER === "elevenlabs" && Deno\.env\.get\("ELEVENLABS_API_KEY"\) && ajustesVoz\(Deno\.env\)\.voiceId && row\.patient_id/);
  assert.match(fn, /textOnly = \(await permisoIA\(admin, row\.tenant_id, String\(row\.patient_id\)\)\) === "allowed"/);
  assert.ok(fn.indexOf('permisoIA(admin, row.tenant_id') < fn.indexOf('await openCall(true, textOnly)'), 'primero la autorización, luego abrir la conversación');
});

test('la sesión de OpenAI pide solo texto únicamente en modo ElevenLabs y regresa a la voz de OpenAI si lo rechaza', () => {
  assert.match(fn, /\.\.\.\(textOnly \? \{ output_modalities: \["text"\] \} : \{\}\)/);
  assert.match(fn, /\.\.\.\(textOnly \? \{\} : \{ output: \{ voice: REALTIME_VOICE/);
  assert.match(fn, /!resp\.ok && textOnly && \/modalit\/i\.test\(answer\)[\s\S]{0,260}openCall\(true, false\)/);
  assert.match(fn, /realtime: \{ started_at: startedAt, total_seconds: [^,]+, \.\.\.\(textOnly \? \{ voice: "elevenlabs" \} : \{\}\) \}/, 'se recuerda el modo para autorizar la acción tts');
  assert.match(fn, /voice: textOnly \? "elevenlabs" : "openai"/);
});

test('acción tts: solo celular vinculado, con consentimiento, conversación abierta y en modo ElevenLabs; topes por entrevista', () => {
  const dispositivo = fn.indexOf('Este celular no está vinculado a la sesión.'), accion = fn.indexOf('if (action === "tts")');
  assert.ok(dispositivo > 0 && accion > dispositivo, 'después de comprobar el dispositivo');
  assert.ok(accion > fn.indexOf('Primero confirma tu fecha de nacimiento.'), 'después de la identidad de la entrevista previa');
  const bloque = fn.slice(accion, fn.indexOf('if (action === "realtime_alert")'));
  assert.match(bloque, /!row\.consent_at \|\| !rt\.started_at \|\| rt\.finished_at \|\| rt\.voice !== "elevenlabs"[\s\S]{0,140}409/);
  assert.match(bloque, /limpiarTextoVoz\(typeof body\.text === "string" \? body\.text : ""\)/);
  assert.match(bloque, /claveUso: `i:\$\{row\.id\}`/); assert.match(bloque, /usuarioHora: TTS_ENTREVISTA_POR_HORA/);
  assert.match(bloque, /tenantId: row\.tenant_id/, 'el tenant sale de la sesión, no del navegador');
  assert.doesNotMatch(bloque, /body\.tenant|body\.paciente|field\("tenant/);
});

test('el núcleo compartido anota antes de llamar al proveedor y no guarda el texto', () => {
  assert.ok(run.indexOf('outcome: "incomplete"') < run.indexOf('evaluarTopesTts(') && run.indexOf('evaluarTopesTts(') < run.indexOf('pedir(true)'));
  assert.doesNotMatch(run, /console\.(log|info)\(/);
  for (const e of run.match(/console\.error\([^)]*\)/g) || []) assert.doesNotMatch(e, /texto|body|raw/, e);
  assert.doesNotMatch(run, /insert\(\{[^}]*\btexto\b\s*[,:}]/);
  assert.match(fn, /import \{ generarVoz \} from "\.\.\/_shared\/mila-tts-run\.ts"/);
});

test('el cobro por segundos y el cierre de la entrevista no cambian', () => {
  assert.match(fn, /Math\.ceil\(\(Date\.now\(\) - Date\.parse\(rt\.started_at\)\) \/ 1000\)/);
  assert.match(fn, /usage_source: "client_reported_openai_response_done"/);
});
