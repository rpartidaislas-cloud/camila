// Actualización automática del tipo de cambio USD→MXN (FIX del Banco de México). La llama un trabajo programado (pg_cron + pg_net),
// NO una persona: no usa sesión de usuario. Se autentica con el encabezado `x-cron-secret` (secreto SMYL_FX_CRON_SECRET, comparación de
// tiempo constante) y escribe con el rol de servicio. Guarda el FIX puro; el margen vive en smyl_cost_settings.fx_buffer_pct.
// verify_jwt=false en config.toml. La lógica pura está en _shared/fx-banxico.mjs. Guía: docs/FX_TIPO_DE_CAMBIO.md.
import { createClient } from "npm:@supabase/supabase-js@2";
import { makeCors } from "../_shared/cors.ts";
import { manejar, FX_SOURCE } from "../_shared/fx-banxico.mjs";

const SB_URL = Deno.env.get("SUPABASE_URL") || Deno.env.get("SB_URL") || "";
const SB_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || Deno.env.get("SB_SERVICE_ROLE_KEY") || "";
const CRON_SECRET = (Deno.env.get("SMYL_FX_CRON_SECRET") || "").trim();
const BANXICO_TOKEN = (Deno.env.get("BANXICO_TOKEN") || "").trim();
const admin = createClient(SB_URL, SB_SERVICE_ROLE_KEY);

const deps = {
  fetch: (url: string, init: RequestInit) => fetch(url, init),
  sleep: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)),
  log: (message: string, data?: Record<string, unknown>) => console.error("[fx-update]", message, data ? JSON.stringify(data) : ""),
  readSettings: async () => {
    const { data, error } = await admin.from("smyl_cost_settings").select("fx_usd_mxn, fx_rate_date, fx_source").eq("id", true).maybeSingle();
    if (error) throw new Error("db_error");
    return data;
  },
  saveRate: async (rate: number, rateDate: string) => {
    const hist = await admin.from("smyl_fx_history").upsert({ rate_date: rateDate, rate, source: FX_SOURCE, fetched_at: new Date().toISOString() }, { onConflict: "rate_date,source" });
    if (hist.error) throw new Error("db_error");
    const upd = await admin.from("smyl_cost_settings").update({ fx_usd_mxn: rate, fx_updated_at: new Date().toISOString(), fx_rate_date: rateDate, fx_source: FX_SOURCE }).eq("id", true);
    if (upd.error) throw new Error("db_error");
  },
};

Deno.serve(async (req: Request): Promise<Response> => {
  const cors = makeCors(req, "POST, OPTIONS");
  const send = (status: number, body: Record<string, unknown>) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
  try {
    const result = await manejar({ method: req.method, header: (n: string) => req.headers.get(n), secret: CRON_SECRET, token: BANXICO_TOKEN, deps });
    return send(result.status, result.body);
  } catch (_error) {
    console.error("[fx-update] error inesperado");
    return send(500, { updated: false, reason: "error_interno" });
  }
});
