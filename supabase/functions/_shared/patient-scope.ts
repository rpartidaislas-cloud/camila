// Alcance por paciente para las funciones Edge que usan service role (que se saltan la RLS).
// Un valor que declara el navegador no decide la regla: la base la resuelve con
// smyl_actor_can_access_patient_explicit (mismo criterio que periodontal-summary).
// Falla cerrado: ante cualquier error o respuesta que no sea `true`, el acceso se niega.
export interface RpcClient {
  // deno-lint-ignore no-explicit-any
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: any; error: any }>;
}

// Dominios válidos en la base: patients, schedule, clinical, messages, finance (otro valor se niega).
export async function actorCanAccessPatient(
  admin: RpcClient,
  tenantId: string,
  actorId: string,
  patientId: string,
  domain = "clinical",
): Promise<boolean> {
  if (!tenantId || !actorId || !patientId) return false;
  try {
    const { data, error } = await admin.rpc("smyl_actor_can_access_patient_explicit", {
      p_actor: actorId,
      p_tenant: tenantId,
      p_patient: patientId,
      p_domain: domain,
    });
    return !error && data === true;
  } catch (_e) {
    return false;
  }
}

// Conserva solo las filas cuyo paciente puede ver quien llama. `idOf` lee el id del paciente de la fila.
export async function filterAccessiblePatients<T>(
  admin: RpcClient,
  tenantId: string,
  actorId: string,
  rows: T[],
  idOf: (row: T) => string,
  domain = "clinical",
): Promise<T[]> {
  const checks = await Promise.all(
    rows.map((row) => actorCanAccessPatient(admin, tenantId, actorId, idOf(row), domain)),
  );
  return rows.filter((_row, i) => checks[i]);
}

// Casos de simulación (camila_casos): con paciente rige el alcance del paciente; un prospecto (aún sin paciente) lo ve quien
// tiene el permiso clínico, como hasta ahora; otro caso sin paciente lo ve quien lo creó y el perfil global. Falla cerrado.
export interface CaseScopeRow {
  paciente_id?: string | null;
  user_id?: string | null;
  es_prospecto?: boolean | null;
}

export async function actorCanAccessCase(
  admin: RpcClient,
  tenantId: string,
  actorId: string,
  row: CaseScopeRow | null | undefined,
): Promise<boolean> {
  if (!tenantId || !actorId || !row) return false;
  if (row.paciente_id) return await actorCanAccessPatient(admin, tenantId, actorId, row.paciente_id, "clinical");
  if (row.es_prospecto === true) return true;
  if (row.user_id && row.user_id === actorId) return true;
  try {
    const { data, error } = await admin.rpc("smyl_actor_is_global_explicit", { p_actor: actorId, p_tenant: tenantId });
    return !error && data === true;
  } catch (_e) {
    return false;
  }
}
