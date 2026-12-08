import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

// Fase 2B: las funciones edge usan la llave de servicio, que se salta las reglas de la base de datos. Cada una debe
// comprobar por sí misma que quien llama pueda ver el objeto que pide (su sucursal y su asignación).
test('meta-send solo envía a conversaciones que la persona puede ver', () => {
  const src = read('supabase/functions/meta-send/index.ts');
  const check = src.indexOf('smyl_chat_visible');
  assert.ok(check > 0, 'consulta smyl_chat_visible');
  assert.match(src, /p_actor:\s*user\.id/, 'el actor sale de la sesión, no del cuerpo');
  assert.ok(check < src.indexOf('enviarWhatsApp(canalRow'), 'la comprobación va antes de enviar nada a Meta');
  assert.match(src, /visible\.data !== true/);
});

test('el helper de sucursal de las funciones edge falla cerrado y usa el actor explícito', async () => {
  const src = read('supabase/functions/_shared/branch-scope.ts');
  assert.match(src, /smyl_actor_in_branch_explicit/);
  assert.match(src, /smyl_actor_is_global_explicit/);
  assert.match(src, /smyl_actor_branch_ids_explicit/);
  assert.match(src, /return !error && data === true/);
  assert.doesNotMatch(src, /auth\.uid|getUser/, 'no resuelve el actor aquí: lo recibe del llamador');
});

test('la migración 2B define las ayudas con actor explícito solo para service_role', () => {
  const sql = read('supabase/migrations/20270127100000_smyl_branch_actor_helpers.sql');
  for (const fn of ['smyl_actor_is_global_explicit(uuid, uuid)', 'smyl_actor_branch_ids_explicit(uuid, uuid)', 'smyl_actor_in_branch_explicit(uuid, uuid, uuid)', 'smyl_actor_patient_in_branches_explicit(uuid, uuid, uuid)']) {
    assert.ok(sql.includes(`revoke all on function public.${fn} from public, anon, authenticated;`), fn + ' sin acceso para usuarios');
    assert.ok(sql.includes(`grant execute on function public.${fn} to service_role;`), fn + ' solo service_role');
  }
  assert.match(sql, /v_scope='clinic' and not public\.smyl_actor_has_permission_explicit\(p_actor,p_tenant,'branches\.all'\)/, 'degrada clinic igual que smyl_effective_scope');
  assert.match(sql, /p_actor is null or public\.smyl_actor_can_access_patient_explicit\(p_actor, p_tenant_id, p\.id, 'patients'\)/, 'los candidatos de vinculación se filtran por actor');
});

test('lana-inbox: vinculación de pacientes, catálogo y horarios respetan la sucursal de quien llama', () => {
  const src = read('supabase/functions/lana-inbox/index.ts');
  assert.match(src, /p_actor: actor\.id,\n\s*\}\),\n\s*\]\);/, 'los candidatos se piden con el actor');
  assert.match(src, /actorCanAccessPatient\(admin, tenantId, actor\.id, selectedPatientId, "patients"\)/, 'el paciente elegido se valida');
  assert.match(src, /previous\.data\?\.patient_id && !\(await actorCanAccessPatient/, 'el vínculo previo del chat también');
  assert.match(src, /restricted: true/, 'un vínculo a otra sucursal no revela quién es');
  assert.match(src, /async function availabilityCatalog\(actor: Actor, tenantId: string\)/);
  assert.match(src, /filterByBranches\(scope, branchesResult\.data/);
  assert.equal((src.match(/actorInBranch\(admin, tenantId, actor\.id, branchId\)/g) || []).length, 2, 'horarios y solicitud de cita validan la sucursal');
});

test('mila-actions, smyl-proposal-share, appointment-negotiations, mila-interview y secure-clinical-file comprueban el alcance', () => {
  const actions = read('supabase/functions/mila-actions/index.ts');
  assert.match(actions, /actorInBranch\(admin, tenantId, userId, branchId\)/, 'agendar con MILA exige pertenecer a la sucursal');
  assert.match(actions, /async function canReviewNote/);
  assert.equal((actions.match(/canReviewNote\(tenantId, user\.id, noteId\)/g) || []).length, 2, 'aprobar y descartar notas');
  const share = read('supabase/functions/smyl-proposal-share/index.ts');
  assert.match(share, /actorInBranch\(admin, tenantId, user\.id, alcance\.branch_id\)/);
  assert.ok(share.indexOf('permitidaPorAlcance') < share.indexOf('if (body.action === "list")'), 'se comprueba antes de listar, revocar o crear');
  const negotiations = read('supabase/functions/appointment-negotiations/index.ts');
  assert.match(negotiations, /actorId && !\(await actorInBranch\(admin, tenantId, actorId, proposal\.branch_id\)\)/);
  assert.match(negotiations, /actorHeaders\(auth\.user, auth\.tenantId\), auth\.user\.id\)/, 'la sesión de la persona se pasa al envío; el callback firmado no');
  const interview = read('supabase/functions/mila-interview/index.ts');
  assert.match(interview, /row\.kind === "previsit" && !\(await actorCanAccessPatient\(admin, tenantId, userId, String\(row\.patient_id\), "clinical"\)\)/);
  assert.match(interview, /filterByBranches\(scope, own \|\| \[\]/);
  const file = read('supabase/functions/secure-clinical-file/index.ts');
  assert.match(file, /bucket === 'smyl-clinical-files'/);
  assert.ok(file.indexOf("actorCanAccessPatient(admin, auth.tenantId!") < file.indexOf('admin.storage.from(bucket).download(path)'), 'antes de descargar, verificar o borrar');
});

test('la migración de correcciones de 2A: guard solo en escrituras directas, tablas clínicas por paciente y aviso claro en la lista de espera', () => {
  const sql = read('supabase/migrations/20270127110000_smyl_branch_guard_fixes.sql');
  assert.equal((sql.match(/pg_trigger_depth\(\) > 1/g) || []).length, 2, 'los dos guards omiten efectos secundarios de otros triggers');
  assert.match(sql, /smyl_guard_branch_write\(%L, %L\)', t, 'branch_id', 'patient'/);
  assert.match(sql, /Este paciente ya está en la lista de espera de otra sucursal/);
  assert.match(sql, /smyl_is_global_actor\(v_tenant\)/);
  assert.doesNotMatch(sql, /\bupdate\s+public\.\w+\s+set\s+branch_id/i, 'no reclasifica datos');
});

test('lana-inbox: horarios sin sucursal en la petición se filtran, la lectura del vínculo previo falla cerrado y el cliente dice «Sin acceso»', () => {
  const src = read('supabase/functions/lana-inbox/index.ts');
  assert.match(src, /const scope = branchId \? null : await actorBranches\(admin, tenantId, actor\.id\);/);
  assert.match(src, /scope && !scope\.global \? \[\.\.\.scope\.ids\] : \[null\]/, 'quien no es global pregunta por cada una de sus sucursales (el límite no se gasta en otras sedes)');
  assert.match(src, /\.slice\(0, limit\)/);
  assert.match(src, /if \(scope\) slots = filterByBranches\(scope, slots/);
  assert.match(src, /if \(previous\.error\) return json\(500/);
  const client = read('smyl-lana-handoff.js');
  assert.match(client, /existing_link\.restricted/);
  assert.match(client, /Sin acceso: esta conversación está vinculada a un expediente de otra sucursal\./);
  assert.equal(read('mobile/www/smyl-lana-handoff.js'), client, 'copia móvil igual');
});
