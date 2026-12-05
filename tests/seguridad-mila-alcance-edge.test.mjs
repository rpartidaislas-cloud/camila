// CR-08: las funciones Edge de MILA usan service role (sin RLS); el alcance por paciente se valida en el servidor.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as scope from '../supabase/functions/_shared/patient-scope.ts';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');
const ACTOR = 'a0000000-0000-4000-8000-000000000001', TENANT = 't0000000-0000-4000-8000-000000000001';
const fake = (allowed, { fail = false, throws = false } = {}) => ({
  calls: [],
  rpc(fn, args) {
    this.calls.push({ fn, args });
    if (throws) throw new Error('red caída');
    if (fail) return Promise.resolve({ data: null, error: { message: 'x' } });
    return Promise.resolve({ data: allowed.includes(args.p_patient), error: null });
  },
});

test('actorCanAccessPatient: usa el actor de la sesión, el dominio pedido y falla cerrado', async () => {
  const ok = fake(['p1']);
  assert.equal(await scope.actorCanAccessPatient(ok, TENANT, ACTOR, 'p1', 'clinical'), true);
  assert.deepEqual(ok.calls[0], { fn: 'smyl_actor_can_access_patient_explicit', args: { p_actor: ACTOR, p_tenant: TENANT, p_patient: 'p1', p_domain: 'clinical' } });
  assert.equal(await scope.actorCanAccessPatient(ok, TENANT, ACTOR, 'p2', 'clinical'), false);
  assert.equal(await scope.actorCanAccessPatient(fake(['p1'], { fail: true }), TENANT, ACTOR, 'p1'), false, 'error de la base = negar');
  assert.equal(await scope.actorCanAccessPatient(fake(['p1'], { throws: true }), TENANT, ACTOR, 'p1'), false, 'excepción = negar');
  assert.equal(await scope.actorCanAccessPatient(ok, TENANT, '', 'p1'), false);
  assert.equal(await scope.actorCanAccessPatient(ok, TENANT, ACTOR, ''), false);
});

test('filterAccessiblePatients: conserva solo los pacientes visibles', async () => {
  const rows = [{ id: 'p1' }, { id: 'p2' }, { id: 'p3' }];
  const out = await scope.filterAccessiblePatients(fake(['p1', 'p3']), TENANT, ACTOR, rows, (r) => r.id, 'patients');
  assert.deepEqual(out.map((r) => r.id), ['p1', 'p3']);
  assert.deepEqual(await scope.filterAccessiblePatients(fake([], { fail: true }), TENANT, ACTOR, rows, (r) => r.id), []);
});

test('contrato: cada función de MILA con paciente valida el alcance antes de operar', () => {
  const actions = read('supabase/functions/mila-actions/index.ts');
  assert.match(actions, /getPatient\(tenantId, userId, patientId, "schedule"\)/);
  assert.match(actions, /getPatient\(tenantId, userId, patientId, "patients"\)/);
  assert.match(actions, /filterAccessiblePatients\(admin, tenantId, user\.id,/);
  assert.doesNotMatch(actions, /getPatient\(tenantId, patientId\)/);
  for (const f of ['mila-clinical-dictation', 'mila-transcribe', 'mila-realtime-session']) assert.match(read(`supabase/functions/${f}/index.ts`), /actorCanAccessPatient\(admin, tenantId, user\.id, pacienteId, "clinical"\)/, f);
  const interview = read('supabase/functions/mila-interview/index.ts');
  assert.equal((interview.match(/actorCanAccessPatient\(admin, tenantId, userId, patientId, "clinical"\)/g) || []).length, 3, 'create, previsit_create y pending');
  assert.match(interview, /Sin acceso a este paciente/);
});

test('contrato: los bundles incluyen el alcance por paciente', () => {
  for (const f of ['mila-actions', 'mila-interview', 'mila-transcribe', 'mila-realtime-session']) assert.match(read(`docs/bundles/${f}.single-file.ts`), /smyl_actor_can_access_patient_explicit/, f);
});
