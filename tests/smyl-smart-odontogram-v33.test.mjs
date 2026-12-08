import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8');
const app = read('../app.html');
const worker = read('../sw.js');
const record = read('../smyl-dental-record.js');
const workspace = read('../smyl-case-workspace.js');
const styles = read('../smyl-case-workspace.css');
const fixture = read('./fixtures/smyl-clinical-flow-preview.html');

test('el tratamiento incorpora un odontograma FDI interactivo y longitudinal', () => {
  assert.match(workspace, /ODONTOGRAMA/);
  assert.match(workspace, /Valoración por pieza/);
  assert.match(workspace, /SmylToothMap\.render/);
  assert.match(workspace, /SmylDentalProgress\?\.openTooth/);
  assert.match(workspace, /cw-map-inspector/);
  assert.match(workspace, /cw-map-selected/);
  assert.match(workspace, /cw-map-edit/);
  assert.match(fixture, /preview-clinical-odontogram/);
  assert.match(fixture, /Pieza 11 · Incisivo central superior derecho/);
  assert.match(fixture, /smyl-tooth-map\.js\?v=2/);
});

test('el mapa conserva una sola fuente de verdad y separa cada origen', () => {
  assert.match(record, /map\(tenant,patient,caseId\)/);
  assert.match(record, /photoPending/);
  assert.match(record, /radiographPending/);
  assert.match(record, /pending:photos\.filter/);
  assert.match(record, /openTooth\(tenant,patient,tooth\)/);
  for (const source of ['Vista clínica', 'Hallazgos en fotos', 'Hallazgos radiográficos', 'Por revisar']) assert.match(workspace, new RegExp(source));
});

test('las sugerencias de IA nunca se presentan como hallazgo confirmado', () => {
  assert.match(workspace, /IA por revisar/);
  assert.match(styles, /cw-source-pending/);
  assert.match(styles, /stroke-dasharray/);
  assert.doesNotMatch(workspace, /confirmar automáticamente|diagnóstico automático/i);
});

test('la interacción es legible, filtrable y adaptativa', () => {
  for (const filter of ["'all','Vista clínica'", "'manual','Anotaciones'", "'photo','Hallazgos en fotos'", "'radiograph','Hallazgos radiográficos'", "'pending','Por revisar'"]) {
    assert.match(workspace, new RegExp(filter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(workspace, /cw-map-filter-count/);
  assert.match(styles, /@media\(max-width:900px\)/);
  assert.match(styles, /@media\(max-width:760px\)/);
  assert.match(styles, /min-height:44px/);
});

test('el mapa y el inspector preceden a la explicación secundaria', () => {
  const map = workspace.indexOf('cw-clinical-map-layout');
  const context = workspace.indexOf('cw-map-context');
  assert.ok(map >= 0, 'falta el layout principal del mapa');
  assert.ok(context > map, 'la explicación secundaria no debe desplazar al mapa');
  assert.doesNotMatch(workspace, /cw-source-workspace/);
  assert.doesNotMatch(workspace, /cw-source-mode|cw-source-suggestion/);
  assert.match(fixture, /cw-map-aside cw-map-inspector/);
  assert.ok(fixture.indexOf('cw-clinical-map-layout') < fixture.indexOf('cw-map-context'));
});

test('las capas resumen sólo actividad útil y conservan una única acción primaria', () => {
  assert.match(workspace, /cw-map-context-chip/);
  assert.match(workspace, /dataset\.value=String\(/);
  assert.match(workspace, /Sin registros en esta capa/);
  assert.match(fixture, /filter\(\(\[value\]\)=>value>0\)/);
  assert.equal((fixture.match(/class="pc-primary cw-evaluation-cta"/g) || []).length, 1);
});

test('Rayos X separa estudios de hallazgos y permite abrir cada original privado', () => {
  assert.match(record, /async previewStudy\(tenant,patient,studyId\)/);
  assert.match(record, /return await imageBlob\(ctx,study\)/);
  assert.match(record, /teeth=\[\.\.\.new Set\(items\.map/);
  assert.match(workspace, /cw-radiograph-shelf/);
  assert.match(workspace, /cw-radiograph-grid/);
  assert.match(workspace, /SmylDentalProgress\.previewStudy/);
  assert.match(workspace, /URL\.createObjectURL\(blob\)/);
  assert.match(workspace, /URL\.revokeObjectURL\(url\)/);
  assert.match(workspace, /IntersectionObserver/);
  assert.match(workspace, /dateOnly=raw\.match/);
  assert.match(workspace, /radiograph:studyCount/);
  assert.match(workspace, /estudio radiográfico/);
  assert.match(workspace, /hallazgo por revisar/);
  assert.doesNotMatch(workspace, /asset\.path|signedUrl/);
  assert.match(styles, /cw-radiograph-card/);
  assert.match(styles, /scroll-snap-type:x proximity/);
});

test('la cola radiografica mide avance por estudio y no confunde señales con estudios', () => {
  assert.match(record, /reviewedCount/);
  assert.match(record, /total/);
  assert.match(record, /confirmed[^\n]+rejected|rejected[^\n]+confirmed/);
  assert.match(record, /qualityNote/);
  assert.match(record, /limitations/);
  assert.match(record, /reviewUpdatedAt/);
  assert.match(workspace, /radiographQueueFilter/);
  for (const label of ['Todos', 'Pendientes', 'Revisados', 'Calidad limitada']) {
    assert.match(workspace, new RegExp(label));
  }
  assert.match(workspace, /aria-pressed/);
  assert.match(workspace, /aria-live/);
  assert.match(workspace, /setAttribute\('role','list'\)/);
  assert.match(workspace, /setAttribute\('role','listitem'\)/);
  assert.match(workspace, /reviewedCount/);
  assert.match(workspace, /total/);
  assert.match(workspace, /openRadiograph\(ctx,study\.id\)/);
  for (const label of ['Iniciar revisión', 'Resolver revisión', 'Continuar revisión', 'Ver revisión', 'Ver estudio']) {
    assert.match(workspace, new RegExp(label));
  }
  assert.match(workspace, /Revisar '\+progress\.pending\+' '/);
  assert.doesNotMatch(workspace, /asset\.path|signedUrl|storage_path/);
});

test('el inspector de pieza reutiliza el mismo odontograma y deriva a la revisión oficial', () => {
  assert.match(record, /toothRadiographContext\(tenant,patient,tooth\)/);
  assert.match(record, /sourceText/);
  for (const coordinate of ['x', 'y', 'w', 'h']) assert.match(record, new RegExp(`${coordinate}:Number\\.isFinite\\(item\\.${coordinate}\\)`));
  assert.match(workspace, /toothRadiographContext/);
  assert.match(workspace, /drawRadiographCrop/);
  assert.match(workspace, /previewStudy/);
  assert.match(workspace, /Abrir estudio completo/);
  assert.match(workspace, /openRadiograph\(ctx/);
  assert.match(workspace, /cw-map-radiograph-context/);
  assert.match(workspace, /cw-radiograph-crop-view/);
  assert.match(workspace, /mapInspectorStatus\.hidden=!!tooth&&radiographMode/);
  assert.match(workspace, /mapEdit\.hidden=radiographMode/);
  assert.match(styles, /cw-map-radiograph-context/);
  assert.match(styles, /cw-radiograph-crop-marker/);
  assert.equal((workspace.match(/n\('div','cw-clinical-odontogram'/g) || []).length, 1);
  assert.equal((fixture.match(/class="cw-clinical-odontogram"/g) || []).length, 1);
  assert.doesNotMatch(workspace, /smyl_radiograph_decide_candidate|p_expected_revision/);
});

test('web, móvil y PWA publican la misma versión', () => {
  assert.match(app, /smyl-dental-record\.js\?v=44/);
  assertAssetVersionAtLeast(app, 'smyl-case-workspace.css', 36);
  assertAssetVersionAtLeast(app, 'smyl-case-workspace.js', 52);
  assert.match(worker, /evaluation-separation-v79/);
  for (const file of ['app.html', 'sw.js', 'smyl-dental-dictation.js', 'smyl-dental-dictation.css', 'smyl-dental-record.js', 'smyl-case-workspace.js', 'smyl-case-workspace.css']) {
    assert.equal(read('../' + file), read('../mobile/www/' + file));
  }
});
