// Alcance por sucursal para las funciones Edge que usan service role (que se saltan la RLS y los triggers).
// La base lo resuelve con smyl_actor_in_branch_explicit / smyl_actor_branch_ids_explicit (migración
// 20270101100000): el actor sale de la sesión, nunca del cuerpo de la petición. Falla cerrado.
export interface RpcClient {
  // deno-lint-ignore no-explicit-any
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<{ data: any; error: any }>;
}

// ¿Esta persona pertenece a esa sucursal? El dueño y el perfil «Todas las sucursales» pertenecen a todas.
export async function actorInBranch(
  admin: RpcClient,
  tenantId: string,
  actorId: string,
  branchId: string | null | undefined,
): Promise<boolean> {
  if (!tenantId || !actorId || !branchId) return false;
  try {
    const { data, error } = await admin.rpc("smyl_actor_in_branch_explicit", {
      p_actor: actorId,
      p_tenant: tenantId,
      p_branch: branchId,
    });
    return !error && data === true;
  } catch (_e) {
    return false;
  }
}

// Sucursales de la persona. `global` = puede ver todas (sin lista). Si algo falla, no ve ninguna.
export async function actorBranches(
  admin: RpcClient,
  tenantId: string,
  actorId: string,
): Promise<{ global: boolean; ids: Set<string> }> {
  const none = { global: false, ids: new Set<string>() };
  if (!tenantId || !actorId) return none;
  try {
    const global = await admin.rpc("smyl_actor_is_global_explicit", { p_actor: actorId, p_tenant: tenantId });
    if (global.error) return none;
    if (global.data === true) return { global: true, ids: new Set<string>() };
    const mine = await admin.rpc("smyl_actor_branch_ids_explicit", { p_actor: actorId, p_tenant: tenantId });
    if (mine.error || !Array.isArray(mine.data)) return none;
    const ids = (mine.data as unknown[]).map((row) => String(typeof row === "object" && row ? Object.values(row as Record<string, unknown>)[0] : row));
    return { global: false, ids: new Set(ids) };
  } catch (_e) {
    return none;
  }
}

// Conserva solo las filas de las sucursales de la persona. Las filas sin sucursal (null) solo las ve el perfil global.
export function filterByBranches<T>(
  scope: { global: boolean; ids: Set<string> },
  rows: T[],
  branchOf: (row: T) => string | null | undefined,
): T[] {
  if (scope.global) return rows;
  return rows.filter((row) => {
    const id = branchOf(row);
    return !!id && scope.ids.has(id);
  });
}
