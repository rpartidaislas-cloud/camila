import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const center = read('smyl-evidence-center.js');
const centerCss = read('smyl-evidence-center.css');
const integration = read('smyl-evidence-center-integration.js');
const workspace = read('smyl-case-workspace.js');
const workspaceCss = read('smyl-case-workspace.css');

test('la lista filtra por tipo, estado y categoría a la vez, con conteos', () => {
  assert.match(center, /this\.typeFilter = 'all'/);
  assert.match(center, /this\.stateFilter = 'all'/);
  const start = center.indexOf('visibleItems()');
  const body = center.slice(start, start + 500);
  assert.match(body, /item\.modality !== this\.typeFilter/);
  assert.match(body, /item\.status !== this\.stateFilter/);
  assert.match(body, /item\.categoryIds/);
  assert.match(center, /const visible = this\.visibleItems\(\)/);
  assert.match(center, /Limpiar filtros/);
  assert.match(center, /Ningún archivo coincide con los filtros/);
  assert.match(centerCss, /\.sec-facet-chip\[aria-pressed=true\]/);
});

test('los filtros usan los mismos tres estados de revisión en todos lados', () => {
  assert.match(center, /\['draft', 'Sin revisar'\], \['review', 'En revisión'\], \['signed', 'Revisadas'\]/);
});

test('el Diagnóstico muestra una tira con todo el archivo unificado y abre cada elemento', () => {
  assert.match(integration, /stripItems\(tenantValue, patientValue(?:, options)?\)/);
  assert.match(integration, /openStripItem\(tenantValue, patientValue, key\)/);
  assert.match(integration, /state\.stripSource = items/);
  assert.match(workspace, /function renderEvidenceStrip\(ctx,items\)/);
  assert.match(workspace, /SmylEvidenceCenterIntegration\?\.stripItems\?\.\(ctx\.tenant,ctx\.patient(?:,\{encounterId:ctx\.visitView\|\|''\})?\)/);
  assert.match(workspace, /SmylEvidenceCenterIntegration\?\.openStripItem\?\.\(ctx\.tenant,ctx\.patient,item\.key\)/);
  assert.match(workspace, /\+ Agregar/);
  assert.match(workspace, /strip\}\);/, 'la huella de render debe incluir la tira para refrescarla');
  assert.match(workspaceCss, /\.cw-evidence-strip-item/);
});

test('la tira no toca la base de datos ni guarda por su cuenta', () => {
  const fn = workspace.slice(workspace.indexOf('function renderEvidenceStrip'), workspace.indexOf('function renderEvidenceHistory'));
  assert.doesNotMatch(fn, /\.from\(|\.rpc\(|storage/);
  assert.doesNotMatch(integration.slice(integration.indexOf('stripItems(')), /\.rpc\(|supabase/i);
});

test('web y móvil publican los mismos archivos con versiones nuevas', () => {
  for (const f of ['smyl-evidence-center.js', 'smyl-evidence-center.css', 'smyl-evidence-center-integration.js', 'smyl-case-workspace.js', 'smyl-case-workspace.css', 'app.html', 'sw.js']) {
    assert.equal(read(f), read(`mobile/www/${f}`), `${f} debe ser idéntico en mobile/www`);
  }
  assert.match(read('app.html'), /smyl-case-workspace\.js\?v=71/);
  assert.match(read('sw.js'), /evidencia-lista-filtros-tira-diagnostico-v1/);
});
