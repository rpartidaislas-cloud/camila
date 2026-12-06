import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import test from 'node:test';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const T = createRequire(import.meta.url)('../smyl-plan-templates.js');
const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const sql = read('supabase/migrations/20261204100000_smyl_plan_templates.sql');
const lifecycle = read('supabase/migrations/20261206100500_smyl_plan_template_lifecycle.sql');
const svc = (id, o = {}) => ({ id, name: id, active: true, pricing_mode: 'fixed', reference_price: 1000, ...o });

test('un plan de la clínica apunta a servicios concretos y calcula su total con el catálogo vigente', () => {
  const services = [svc('a', { pricing_mode: 'per_tooth', reference_price: 900 }), svc('b', { reference_price: 18000 })];
  const tpl = T.fromRow({ id: 'r1', name: 'Mío', description: '', can_edit: true, mine: true, steps: [{ service_id: 'a', teeth: ['14', '15'] }, { service_id: 'gone', teeth: [] }, { service_id: 'b', teeth: [] }] });
  assert.equal(tpl.custom, true);
  const res = T.resolve(tpl, services);
  assert.deepEqual(res.steps.map((s) => !!s.service), [true, false, true]);
  assert.deepEqual(res.items.map((i) => i.service.id), ['a', 'b']);
  assert.equal(T.totalOf([{ service_id: 'a', teeth: ['14', '15'] }, { service_id: 'b', teeth: [] }], services).total, 19800);
  // si cambia la tarifa, el plan lo refleja sin tocarse
  assert.equal(T.totalOf([{ service_id: 'b', teeth: [] }], services, () => 20000).total, 20000);
  assert.equal(T.totalOf([{ service_id: 'a', teeth: [] }], [svc('a', { reference_price: null })]).complete, false);
});

test('guardar como plan tipo conserva solo los servicios del catálogo, en orden y con piezas', () => {
  const steps = T.stepsFromRows([{ serviceId: 's1', teeth: ['16'] }, { serviceId: '', teeth: [] }, { serviceId: 's2', teeth: [] }]);
  assert.deepEqual(steps, [{ service_id: 's1', teeth: ['16'] }, { service_id: 's2', teeth: [] }]);
});

test('una plantilla expone revisión, archivo reversible y fecha de actualización', () => {
  const tpl = T.fromRow({ id: 'r1', name: 'Mío', description: '', can_edit: true, mine: true, revision: 4, archived_at: '2026-12-01T10:00:00Z', updated_at: '2026-11-30T10:00:00Z', steps: [] });
  assert.equal(tpl.revision, 4);
  assert.equal(tpl.archived, true);
  assert.equal(tpl.updatedAt, '2026-11-30T10:00:00Z');
});

test('la tabla de planes no se abre a clientes y los permisos los decide la base de datos', () => {
  assert.match(sql, /alter table public\.smyl_plan_templates enable row level security;/);
  assert.match(sql, /revoke all on public\.smyl_plan_templates from public, anon, authenticated;/);
  assert.doesNotMatch(sql, /create policy/i, 'sin políticas: solo se accede por las funciones');
  assert.match(sql, /jsonb_array_length\(steps\) between 1 and 20/);
  // crear: clinical.write o catalog.manage
  assert.match(sql, /v_create := v_manage or public\.smyl_has_permission\(v_tenant, 'clinical\.write'\)/);
  // editar y borrar: catalog.manage cualquiera; quien solo escribe, únicamente lo suyo
  assert.match(sql, /not v_manage and v_row\.created_by <> auth\.uid\(\)/);
  assert.match(sql, /not v_manage and not \(public\.smyl_has_permission\(v_tenant, 'clinical\.write'\) and v_row\.created_by = auth\.uid\(\)\)/);
  // cada paso debe ser un servicio activo de LA clínica y las piezas válidas
  assert.match(sql, /s\.tenant_id = v_tenant and s\.id = \(v_step->>'service_id'\)::uuid and s\.active/);
  assert.match(sql, /\^\(\[1-4\]\[1-8\]\|\[5-8\]\[1-5\]\)\$/);
  assert.match(sql, /Ese plan no existe en tu clínica/, 'no se puede pisar el plan de otra clínica con un id ajeno');
  assert.match(sql, /grant execute on function public\.smyl_plan_template_save\(uuid, text, text, jsonb\) to authenticated;/);
  assert.match(sql, /create unique index if not exists smyl_plan_templates_name_idx/);
  assert.match(lifecycle, /add column if not exists revision integer not null default 1/);
  assert.match(lifecycle, /add column if not exists archived_at timestamptz/);
  assert.match(lifecycle, /p_expected_revision integer default null/);
  assert.match(lifecycle, /v_row\.revision <> p_expected_revision/);
  assert.match(lifecycle, /create or replace function public\.smyl_plan_template_archive/);
  assert.match(lifecycle, /perform public\.smyl_plan_template_archive\(p_id, true\)/, 'los clientes anteriores también archivan en lugar de borrar');
  assert.doesNotMatch(lifecycle, /delete from public\.smyl_plan_templates/);
});

test('la pantalla se llama Servicios y plantillas, separa la biblioteca y conecta con el plan del paciente', () => {
  const catalog = read('smyl-service-catalog.js');
  assert.match(catalog, /<h1>Servicios y plantillas<\/h1>/);
  assert.match(catalog, /data-catalog-tab="services"[\s\S]*data-catalog-tab="plans"/);
  assert.match(catalog, /window\.SmylPlanCatalog\.mount\(/);
  assert.doesNotMatch(read('smyl-navigation.js'), /'Servicios y tarifas'/);
  assert.match(read('smyl-navigation.js'), /\['Servicios y plantillas', 'precios', 'pricing'\]/);
  const ui = read('smyl-plan-catalog.js');
  for (const rpc of ['smyl_plan_templates_list', 'smyl_plan_template_save', 'smyl_plan_template_archive']) assert.match(ui, new RegExp(rpc));
  assert.match(ui, /Personalizar/);
  assert.match(ui, /Editar/);
  assert.match(ui, /p_expected_revision/);
  assert.doesNotMatch(ui, /innerHTML/, 'sin innerHTML: nombres y descripciones se pintan como texto');
  const clinic = read('smyl-clinic.js');
  assert.match(clinic, /function saveAsTemplate\(\)/);
  assert.match(clinic, /SmylPlanCatalog\.list\(\)/);
  assert.match(clinic, /SmylPlanTemplates\.fromRow/);
  for (const f of ['smyl-plan-catalog.js', 'smyl-plan-templates.js', 'smyl-service-catalog.js', 'smyl-service-catalog-stage1.css', 'smyl-clinic.js', 'smyl-clinic.css', 'app.html', 'sw.js']) {
    assert.equal(read('mobile/www/' + f), read(f), f + ' sincronizado');
  }
  const app = read('app.html');
  assert.match(app, /smyl-plan-templates\.js\?v=4[\s\S]{0,80}smyl-plan-catalog\.js\?v=2[\s\S]{0,200}smyl-clinic\.js\?v=\d+/, 'orden de carga');
  assertAssetVersionAtLeast(app, 'smyl-clinic.js', 39);
  assert.match(read('sw.js'), /smyl-plan-catalog\.js\?v=2/);
});
