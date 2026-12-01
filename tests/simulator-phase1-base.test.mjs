import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Fase 1 del rediseño del simulador (docs/SIMULADOR_REVISION_2026-12-01.md, 0.8 y 0.13).
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const server = read('supabase/functions/claude/index.ts');
const visual = read('visual-simulation.js');
const batch = read('smyl-photo-batch.js');
const studio = read('smyl-studio.js');

test('servidor: una simulación ligada a un paciente consulta su autorización de IA; revocada se rechaza siempre', () => {
  const start = server.indexOf('} else if (body?.action !== CLINICAL_PHOTO_ANALYSIS_ACTION) {');
  assert.ok(start > 0);
  const branch = server.slice(start, start + 1600);
  assert.match(branch, /if \(pacienteDelExpediente && tenantEfectivo\) \{\s*const permiso = await permisoIA\(usageAdmin, tenantEfectivo, pacienteDelExpediente\);/);
  // Revocada: siempre. Faltante o no verificable: solo con la bandera de despliegue gradual.
  assert.match(branch, /if \(negada && \(permiso === "revoked" \|\| Deno\.env\.get\("SMYL_REQUIRE_SIM_AI_CONSENT"\) === "true"\)\)/);
  // Las acciones del expediente siguen por su propia rama, sin cambios.
  assert.match(server, /const accionesDelExpediente = new Set\(\[RADIOGRAPH_ACTION, RADIOGRAPH_MAP_ACTION, TREATMENT_PLAN_ACTION\]\);/);
});

test('cliente: cada generación manda la autorización (casilla individual o del lote) y el paciente del consultorio', () => {
  assert.match(visual, /async function request\(\{endpoint, headers, input, options, requestId, aiConsent, patientId, simulationConsentId, view, caseAnalysisRequestId, promptFacts, removeAppliance, adultConfirmed, blockOverridden\}\)/);
  assert.match(visual, /aiConsent:typeof aiConsent==='string'\?aiConsent:null,patientId:typeof patientId==='string'&&patientId\?patientId:null,/);
  assert.match(visual, /const aiConsent=\(context\.batch&&context\.batch\.consentAt\)\|\|new Date\(\)\.toISOString\(\);/);
  assert.match(batch, /const consentAt=new Date\(\)\.toISOString\(\);/);
  assert.match(batch, /batch:\{isCurrent:current,key:row\.key,consentAt,shared\}/);
  assert.match(read('simulacion-rapida.html'), /patientId:function\(\)\{return simulacionDeConsultorio&&CFG\.consultorioPatientId\?String\(CFG\.consultorioPatientId\):null;\}/);
  assert.doesNotMatch(visual + batch, /Tengo autorización para enviar/);
});

for (const page of ['simulacion.html', 'simulacion-rapida.html']) {
  test(`${page}: la revisión clínica recibe la foto ORIGINAL de la misma vista y la simulación en su columna`, () => {
    const html = read(page);
    const fn = html.slice(html.indexOf('async function abrirRevisionClinica'), html.indexOf('async function abrirRevisionClinica') + 3500);
    assert.match(fn, /var fotoOriginal = \(S\.photos \|\| \[\]\)\.find\(function \(p\) \{ return p\.view === view; \}\);/);
    assert.doesNotMatch(fn, /p\.view === 'frontal'/, 'no se empareja una original frontal con una simulación lateral');
    assert.match(fn, /subirResultadoAStorage\(originalDato, casoId, 'original'\)/);
    assert.match(fn, /frontal:'simulacion_url',right:'simulacion_url_der'/);
    assert.match(fn, /body: JSON\.stringify\(filaCaso\)/);
    assert.match(html, /\(prefijo === 'original' \? 'original_' : 'simulacion_'\)/);
  });
}

test('«Carillas» es un objetivo propio y el contrato v4 no recibe órdenes de diseño obligatorias', () => {
  assert.doesNotMatch(studio, /initialDesign\.mode==='veneers'.*mode:'combined'/);
  const html = read('simulacion.html');
  assert.doesNotMatch(html, /var stylePrompt/);
  assert.match(html, /generationOptions\.editorRevision\s*\? ' CLINICAL AND EDITOR PRESCRIPTION \(mandatory where specific\): '/);
  assert.match(html, /AESTHETIC CONTEXT \(reference only; IMAGE 1 already contains the approved geometry/);
});

test('las simulaciones se guardan en el perfil, aparte del expediente clínico, con declaración de uso previsto', () => {
  assert.match(studio, /Guardar en su perfil/);
  assert.doesNotMatch(studio, /Guardar en expediente/);
  assert.match(visual, /Ilustración estética de una posible apariencia: no diagnostica, no detecta enfermedades, no indica tratamientos ni predice resultados\./);
});
