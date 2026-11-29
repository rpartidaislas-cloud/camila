import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
const js = read("smyl-finance.js"), sql = read("supabase/migrations/20261211110000_smyl_cash_variance_review.sql");

test("migración: umbral por clínica, revisión por corte, permisos y sin tocar cortes existentes", () => {
  assert.match(sql, /add column if not exists cash_variance_threshold numeric\(12,2\) not null default 100/);
  assert.match(sql, /smyl_has_permission\(v_tenant, 'finance\.manage'\)/);
  assert.match(sql, /smyl_has_permission\(v_tenant, 'finance\.cash\.supervise'\)/);
  assert.match(sql, /auth\.uid\(\) <> v_tenant and \(auth\.uid\(\) = v_session\.opened_by or auth\.uid\(\) = v_session\.closed_by\)/, "nadie revisa su propia caja salvo el titular");
  assert.match(sql, /v_diff > v_threshold and char_length\(v_note\) < 3/, "la nota es obligatoria solo sobre el umbral");
  assert.match(sql, /sum\(abs\(coalesce\(\(m ->> 'variance'\)::numeric, 0\)\)\)/, "la diferencia suma todas las formas de pago en valor absoluto");
  assert.match(sql, /revoke all on public\.smyl_cash_reviews from public, anon, authenticated;\ngrant select on public\.smyl_cash_reviews to authenticated;/, "el navegador solo lee");
  assert.doesNotMatch(sql, /drop (table|column|function)|alter table public\.smyl_cash_sessions/i);
  assert.equal(sql, read("docs/sql-umbral-diferencias-caja-pegar-en-supabase.sql").split("\n").slice(3).join("\n"));
});

test("pantalla: usa las dos funciones, calcula igual que el servidor y se apaga sola sin la migración", () => {
  assert.match(js, /rpc\('smyl_review_cash_cut',\{p_session_id:s\.id,p_note:note\}\)/);
  assert.match(js, /rpc\('smyl_set_cash_variance_threshold',\{p_amount:n\}\)/);
  assert.match(js, /Math\.round\(cutDifference\(s\)\*100\)>Math\.round\(Number\(state\.cashThreshold\)\*100\)/, "supera = estrictamente mayor");
  assert.match(js, /state\.actor===state\.tenant\|\|\(s\.opened_by!==state\.actor&&s\.closed_by!==state\.actor\)/, "misma regla de separación que el servidor");
  assert.match(js, /catch\(e\)\{state\.cashReviewReady=false;state\.cashReviews=\[\];\}/, "sin migración no aparece nada");
  assert.match(js, /id="finance-cash-threshold"/);
  assert.match(js, /Revisado por:/, "el PDF del corte incluye la revisión");
  for (const f of ["smyl-finance.js", "smyl-finance.css", "app.html", "sw.js"]) assert.equal(read("mobile/www/" + f), read(f), f);
});
