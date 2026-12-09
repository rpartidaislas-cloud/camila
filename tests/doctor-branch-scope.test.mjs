import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

function fn(src, header) {
  const a = src.lastIndexOf(header);
  assert.ok(a >= 0, 'no se encontró ' + header);
  const m = src.slice(a).match(/as \$(\w*)\$/);
  const start = a + m.index + m[0].length;
  const tag = '$' + m[1] + '$;';
  return src.slice(a, src.indexOf(tag, start) + tag.length);
}

test('Fase 4: la validación de horario solo cambia el bloqueo (el de un profesional vale en todas las sucursales)', () => {
  const original = fn(read('supabase/migrations/20261022120000_smyl_appointment_extra_time.sql'), 'create or replace function public.smyl_validate_service_appointment_slot(');
  const migrated = fn(read('supabase/migrations/20270128120000_smyl_doctor_branch_scope.sql'), 'create or replace function public.smyl_validate_service_appointment_slot(');
  const expected = original.replace(
    "where b.tenant_id=p_tenant_id and b.active and b.branch_id=p_branch_id\n      and (b.professional_id=p_professional_id or (p_room_id is not null and b.room_id=p_room_id))",
    "where b.tenant_id=p_tenant_id and b.active\n      and (b.professional_id=p_professional_id or (b.branch_id=p_branch_id and p_room_id is not null and b.room_id=p_room_id))");
  assert.notEqual(expected, original, 'el reemplazo esperado existe en la definición vigente');
  assert.equal(migrated, expected, 'la copia es idéntica a la definición vigente salvo ese bloqueo (si falla, otra migración la cambió: reconciliar)');
});

test('Fase 4: las horas libres (Horas libres y Lana) usan la misma regla de bloqueos que la validación', () => {
  const m = read('supabase/migrations/20270128120000_smyl_doctor_branch_scope.sql');
  const a = fn(read('supabase/migrations/20261027120000_smyl_schedule_free_slots.sql'), 'create or replace function public.smyl_schedule_free_slots(');
  const aNew = fn(m, 'create or replace function public.smyl_schedule_free_slots(');
  const aExp = a.replace("where bl.tenant_id = v_tenant and bl.active and bl.branch_id = p_branch_id\n          and bl.professional_id = p_professional_id", "where bl.tenant_id = v_tenant and bl.active\n          and bl.professional_id = p_professional_id");
  assert.notEqual(aExp, a);
  assert.equal(aNew, aExp, 'smyl_schedule_free_slots: igual a la vigente salvo el bloqueo del profesional');
  const b = fn(read('supabase/migrations/20261217100000_smyl_tenant_suspension_block.sql'), 'create or replace function public.smyl_inbox_available_slots_v2(');
  const bNew = fn(m, 'create or replace function public.smyl_inbox_available_slots_v2(');
  const bExp = b.replace("where bl.tenant_id=p_tenant_id and bl.active and bl.branch_id=c.branch_id\n          and bl.professional_id=c.professional_id", "where bl.tenant_id=p_tenant_id and bl.active\n          and bl.professional_id=c.professional_id");
  assert.notEqual(bExp, b);
  assert.equal(bNew, bExp, 'smyl_inbox_available_slots_v2: igual a la vigente salvo el bloqueo del profesional');
  assert.match(m, /a\.status in \('arrived', 'in_progress'\)\)\) then/, 'una consulta en curso también impide quitar la sucursal');
});

test('Fase 4: la migración reemplaza la última definición de cada función de alcance y de la política de citas', () => {
  const sql = read('supabase/migrations/20270128120000_smyl_doctor_branch_scope.sql');
  for (const name of ['smyl_can_access_schedule_row', 'smyl_can_access_patient', 'smyl_patient_ids_in_scope', 'smyl_actor_can_access_patient_explicit', 'smyl_validate_service_appointment_slot']) {
    assert.match(sql, new RegExp(`create or replace function public\\.${name}\\(`), name);
  }
  assert.match(sql, /smyl_my_branch_ids\(p_tenant\)/);
  assert.match(sql, /smyl_actor_branch_ids_explicit\(p_actor,p_tenant\)/, 'la ruta con llave de servicio usa las sucursales del actor');
  assert.match(sql, /create policy smyl_appointments_read/);
  assert.match(sql, /errcode = '23503'/, 'quitar a un profesional con citas futuras se rechaza en el servidor');
  assert.doesNotMatch(sql, /\bupdate\s+public\.\w+\s+set\s+branch_id/i, 'no reclasifica datos');
});

test('Agenda y Equipo muestran solo a los profesionales y personas de las sucursales de la cuenta (orden en pantalla)', () => {
  const sched = read('smyl-schedule.js'), admin = read('smyl-clinic-admin.js');
  assert.match(sched, /Doctores por sucursal: quien no es del perfil/);
  assert.match(sched, /state\.professionals=state\.professionals\.filter\(function\(p\)\{return mine\[p\.id\]\|\|self\[p\.id\];\}\)/, 'el propio doctor nunca desaparece de su Agenda');
  assert.match(admin, /function visiblePeople\(people\)/);
  assert.match(admin, /return visiblePeople\(people\);/);
  assert.match(admin, /person\.user\.id === state\.actor\) return true/, 'la persona siempre se ve a sí misma');
  for (const f of ['smyl-schedule.js', 'smyl-clinic-admin.js', 'app.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), f + ' móvil igual');
});
