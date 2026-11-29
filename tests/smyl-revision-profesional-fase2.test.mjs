import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const workspace = read('smyl-case-workspace.js');
const center = read('smyl-evidence-center.js');
const integration = read('smyl-evidence-center-integration.js');
const encounters = read('smyl-encounters.js');
const migration = read('supabase/migrations/20261206110000_smyl_encounter_evidence.sql');

test('migración aditiva: liga por fuente + id, sin borrar, sólo con la atención abierta', () => {
  assert.match(migration, /create table if not exists public\.smyl_encounter_evidence_links/);
  assert.match(migration, /source_type in \('patient_file', 'clinical_photo_study', 'dental_record'\)/);
  assert.match(migration, /v_enc\.status <> 'open'/);
  assert.match(migration, /revoke all on public\.smyl_encounter_evidence_links from public, anon, authenticated/);
  assert.match(migration, /grant select on public\.smyl_encounter_evidence_links to authenticated/);
  assert.doesNotMatch(migration, /\b(drop table|alter table public\.smyl_encounters)\b/i);
  assert.doesNotMatch(migration, /storage\./, 'no copia archivos');
});

test('la atención se lee por el módulo de Atenciones; la integración no consulta la base y degrada sin migración', () => {
  assert.match(encounters, /from\('smyl_encounters'\)\.select\('id,status,opened_at'\)/);
  assert.match(encounters, /from\('smyl_encounter_evidence_links'\)/);
  assert.match(encounters, /smyl_set_encounter_evidence/);
  assert.doesNotMatch(integration, /\.from\(|\.rpc\(|storage\.from/);
  assert.match(integration, /SmylEncounters\.openWithEvidence/);
  assert.match(integration, /catch \{\n\s*next = null; links = new Set\(\);/);
  assert.match(integration, /clearInterval\(state\.encounterTimer\)/);
});

test('sólo lo nuevo se liga solo; lo histórico nunca', () => {
  assert.match(integration, /function autoLinkNewEvidence\(state, items\)/);
  assert.match(integration, /entry\.before\.has\(encounterLinkKey\(sourceType, sourceId\)\)/);
  assert.match(integration, /!loaded\.loading && !loaded\.failed\.length \? \{ remaining: 1,/);
  assert.match(integration, /until: Date\.now\(\) \+ 120000/);
});

test('el centro ofrece ligar o quitar y filtra por la atención', () => {
  assert.match(center, /'Quitar de esta atención' : 'Ligar a esta atención'/);
  assert.match(center, /'Filtrar por atención'/);
  assert.match(center, /this\.scopeFilter === 'encounter' && !this\.inEncounter\(item\)/);
  assert.match(center, /En esta atención/);
});

test('el avance de la evaluación usa sólo la evidencia de la atención; lo de otras fechas no bloquea', () => {
  assert.match(workspace, /scopedReview=!!encounterScope&&encounterScope\.reviewable>0/);
  assert.match(workspace, /findingsComplete=scopedReview\?hasProfessionalReview&&!encounterScope\.pendingSuggestions&&!encounterScope\.unreviewed&&!encounterScope\.sameDayUnlinked/);
  assert.match(integration, /String\(item\.date\) >= openedDay/);
  assert.match(workspace, /no bloquean'\)\+' esta evaluación\.'/);
});

test('fuentes de un elemento: propia y alias, sin duplicados ni tipos ajenos', async () => {
  const start = integration.indexOf('  const ENCOUNTER_SOURCES');
  const end = integration.indexOf('  function itemInEncounter');
  const encounterSources = new Function(integration.slice(start, end) + 'return encounterSources;')();
  const item = { source: 'dental_record', id: 'rx-1', aliases: [{ source: 'dental_record', id: 'rx-1' }, { source: 'patient_file', id: 'f-1' }, { source: 'otro', id: 'x' }] };
  assert.deepEqual(encounterSources(item), [['dental_record', 'rx-1'], ['patient_file', 'f-1']]);
  assert.deepEqual(encounterSources({ source: 'patient_file', id: '' }), []);
});

test('avance por atención: cuenta lo ligado y lo de esa fecha; lo histórico sólo se informa', () => {
  const start = integration.indexOf('  const ENCOUNTER_SOURCES');
  const end = integration.indexOf('  function sourceState(state)');
  const scope = new Function('current', 'global', 'itemKey', 'announce', 'refresh', integration.slice(start, end) + 'return encounterScope;')(() => true, {}, item => item.id, () => {}, () => {});
  const state = {
    encounter: { id: 'e1', openedAt: '2026-11-29T16:00:00Z' },
    encounterLinks: new Set(['dental_record:rx-today']),
    stripSource: [
      { id: 'rx-today', source: 'dental_record', modality: 'radiograph_2d', status: 'review', pendingSuggestions: 2, date: '2026-11-29' },
      { id: 'rx-old', source: 'dental_record', modality: 'radiograph_2d', status: 'draft', pendingSuggestions: 0, date: '2024-05-01' },
      { id: 'rx-undated', source: 'dental_record', modality: 'radiograph_2d', status: 'draft', pendingSuggestions: 0, date: '' },
      { id: 'ph-same-day', source: 'clinical_photo_study', modality: 'photograph', status: 'draft', pendingSuggestions: 0, date: '2026-11-29' },
      { id: 'doc', source: 'patient_file', modality: 'document', status: 'draft', date: '2026-11-29' }
    ]
  };
  const result = scope(state);
  assert.equal(result.reviewable, 1);
  assert.equal(result.pendingSuggestions, 2);
  assert.equal(result.unreviewed, 1);
  assert.equal(result.sameDayUnlinked, 1, 'la foto del mismo día sin ligar sigue contando');
  assert.equal(result.otherPending, 2, 'lo histórico (con o sin fecha) se informa, no bloquea');
  state.stripSource[0].status = 'signed'; state.stripSource[0].pendingSuggestions = 0;
  state.stripSource[3].status = 'signed';
  const done = scope(state);
  assert.equal(done.unreviewed + done.sameDayUnlinked + done.pendingSuggestions, 0);
  assert.equal(scope({ ...state, encounter: null }), null, 'sin atención: comportamiento anterior');
});

test('fase 3: resumen de la atención en el panel y etiquetas de atenciones anteriores', async () => {
  const panel = read('smyl-encounter-panel.js');
  const summary = read('supabase/migrations/20261206120000_smyl_encounter_evidence_summary.sql');
  assert.match(summary, /create or replace function public\.smyl_encounter_evidence_summary\(p_encounter_id uuid\)/);
  assert.match(summary, /smyl_can_access_schedule_row/);
  assert.doesNotMatch(summary, /\b(insert|update|delete)\b\s+(into\s+)?public\./i, 'sólo lectura');
  assert.match(panel, /smyl_encounter_evidence_summary/);
  assert.match(panel, /!\(ov\.evidence && ov\.evidence\.restricted\)/, 'no consulta cuando el bloque está restringido');
  assert.match(panel, /archivada o reemplazada/);
  assert.match(encounters, /eq\('patient_id', patient\)\.is\('revoked_at', null\)/);
  assert.match(integration, /encounterHistory: item => itemEncounterHistory/);
  assert.match(center, /sec-study-encounter-chip is-past/);
  const Panel = (await import('../smyl-encounter-panel.js')).default || globalThis.SmylEncounterPanel;
  const block = Panel.blocks({ evidence: { links: [] }, encounter_evidence: { items: [{ available: true, kind: 'radiograph', label: 'Panorámica', date: '2026-11-29' }, { available: false }] } }).find(b => b.key === 'evidence');
  assert.equal(block.lines[0].startsWith('Radiografía · Panorámica · '), true);
  assert.equal(block.lines[1], 'Evidencia ligada no disponible (archivada o reemplazada)');
  const restricted = Panel.blocks({ evidence: { restricted: true }, encounter_evidence: { items: [{ available: true, kind: 'radiograph' }] } }).find(b => b.key === 'evidence');
  assert.deepEqual(restricted.lines, ['Sin acceso a este bloque']);
});
