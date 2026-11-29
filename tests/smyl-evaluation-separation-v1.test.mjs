import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
const workspace = read('smyl-case-workspace.js');
const mobileWorkspace = read('mobile/www/smyl-case-workspace.js');
const dental = read('smyl-dental-record.js');
const mobileDental = read('mobile/www/smyl-dental-record.js');
const photoReview = read('smyl-clinical-photo-review.js');
const evidenceCenter = read('smyl-evidence-center.js');
const evidenceIntegration = read('smyl-evidence-center-integration.js');
const fixture = read('tests/fixtures/smyl-clinical-flow-preview.html');

test('Evaluación presenta dos pasos: contexto y revisión (que termina con la impresión diagnóstica)', () => {
  assert.match(workspace, /evaluationTask\(ctx,'context','01','Contexto'/);
  assert.match(workspace, /evaluationTask\(ctx,'findings','02','Revisi[oó]n profesional'/);
  assert.doesNotMatch(workspace, /evaluationTask\(ctx,'closure'/, 'la conclusión ya no es un paso aparte');
  assert.match(workspace, /function buildImpression\(ctx\)/);
  assert.doesNotMatch(workspace, /evaluationTask\(ctx,'evidence'/, 'Archivos no debe ser un cuarto paso clínico');

  const taskCalls = workspace.match(/evaluationTask\(ctx,'(?:context|findings|closure)'/g) || [];
  assert.equal(taskCalls.length, 2);
  assert.match(workspace, /panel\.dataset\.task=id/, 'cada panel debe declarar su tarea clínica canónica');
});

test('el lenguaje distingue originales, revisión y hallazgos confirmados', () => {
  assert.match(workspace + evidenceCenter, /Archivos cl[ií]nicos/);
  assert.match(workspace, /Hallazgos radiogr[aá]ficos/);
  assert.match(workspace, /Revisi[oó]n profesional/);
  assert.match(workspace, /Impresi[oó]n diagn[oó]stica/);
});

test('la vista de control refleja los dos pasos y conserva cada herramienta en su responsabilidad', () => {
  assert.equal((fixture.match(/data-task-target=/g) || []).length, 2);
  assert.doesNotMatch(fixture, /data-task-(?:target|panel)="evidence"|preview-panel-evidence/);
  assert.match(fixture, /Paso 1 de 2 · Contexto/);

  const review = fixture.indexOf('id="preview-panel-findings"');
  const files = fixture.indexOf('class="cw-clinical-files-source"');
  const editor = fixture.indexOf('class="cw-advanced-editor"');
  const odontogram = fixture.indexOf('class="cw-clinical-map"');
  const impression = fixture.indexOf('class="cw-impression"');
  assert.ok(review >= 0 && files > review && editor > files,
    'Archivos clínicos y el editor deben permanecer dentro de Revisión profesional');
  assert.ok(odontogram > editor && impression > odontogram, 'el odontograma y, debajo, la impresión diagnóstica forman parte de la Revisión profesional');
  assert.doesNotMatch(fixture, /preview-panel-closure|Conclusión/, 'ya no hay un paso de conclusión aparte');
});

test('retirar una radiografía no es una acción destructiva primaria de la tarjeta', () => {
  const start = workspace.indexOf('function renderRadiographShelf');
  const end = workspace.indexOf('\n function ', start + 1);
  assert.ok(start > -1 && end > start, 'debe existir el listado radiográfico');
  const shelf = workspace.slice(start, end);

  assert.match(shelf, /archiveStudy/, 'la capacidad de archivar debe conservarse');
  assert.doesNotMatch(shelf, /actions\.append\(remove\)/, 'la acción destructiva no debe competir con Revisar');
  assert.match(shelf, /Más acciones|cw-radiograph-(?:overflow|menu)|Excluir de esta evaluaci[oó]n|Anular archivo/);
});

test('las radiografías se muestran una sola vez en su cola dedicada', () => {
  const start = workspace.indexOf('function renderEvidenceHistory');
  const end = workspace.indexOf('\n const radiographTypes', start);
  assert.ok(start > -1 && end > start, 'debe existir el resumen de archivos clínicos');
  const history = workspace.slice(start, end);

  assert.doesNotMatch(history, /studyItems\.forEach/, 'el historial general no debe volver a dibujar cada estudio');
  assert.match(history, /hasRadiographs&&file\.category==='radiograph'/, 'el espejo Patient360 tampoco debe duplicar una radiografía ya indexada');
  assert.match(history, /cola dedicada, sin duplicarlos aqu[ií]/);
});

test('el archivo clínico canónico reemplaza la cola radiográfica duplicada', () => {
  assert.match(evidenceIntegration, /radiographShelf\.dataset\.canonicalEvidence = 'true'/);
  assert.match(evidenceIntegration, /radiographShelf\.hidden = true/);
  assert.match(workspace, /dataset\.canonicalEvidence==='true'/);
  assert.match(evidenceCenter, /pendingSuggestions/);
});

test('una radiografía incierta o no utilizable no puede cerrar la evaluación', () => {
  assert.match(dental, /assistedReviewed=!!review&&pending===0&&workflow==='completed'&&report\?\.quality!=='unusable'/,
    'sólo un resultado completado y utilizable debe contar como revisión asistida resuelta');
  assert.match(dental, /rxResolved=studyItems\.filter\(study=>study\.reviewed\)\.length,rxUnresolved=Math\.max\(0,studyItems\.length-rxResolved\)/);
  // Sin Atención (o sin evidencia ligada) cualquier estudio sin resolver bloquea. Con Atención (Revisión profesional fase 2)
  // bloquea lo ligado y lo de esa fecha aunque no esté ligado; lo de otras fechas se informa.
  assert.match(workspace, /:hasProfessionalReview&&!photoPending&&!rxPending&&!rxUnresolved/,
    'cualquier estudio radiográfico sin resolver debe bloquear el diagnóstico');
  assert.match(workspace, /!encounterScope\.unreviewed&&!encounterScope\.sameDayUnlinked/,
    'con atención, lo ligado y lo de la misma fecha siguen bloqueando');
  assert.match(workspace, /hasRadiographReview=\(dental\?\.rxResolved\|\|0\)>0/,
    'la mera existencia de una fila de revisión no debe equivaler a una revisión concluida');
  assert.match(workspace, /resultados sin confirmar o las imágenes no utilizables no cierran la evaluación/);
});

test('la valoración manual y las fotografías canónicas no dependen de una simulación', () => {
  assert.match(dental, /manualReviewed=Array\.isArray\(study\.marks\)&&study\.marks\.length>0/);
  assert.match(workspace, /photoStudies=window\.SmylClinicalPhotoReview\?\.studies\?\./);
  assert.match(workspace, /collectEvidence\?\.\(ctx\.tenant,ctx\.patient,photoStudies\)/);
  assert.doesNotMatch(workspace, /const reviewDisabled=!entry\|\|/,
    'un paciente sin caso de simulación debe poder iniciar una valoración manual');
  assert.match(photoReview, /studies\(tenant, patient\)/);
});

test('el gate seguro permanece idéntico en web y PWA', () => {
  assert.equal(mobileWorkspace, workspace);
  assert.equal(mobileDental, dental);
});
