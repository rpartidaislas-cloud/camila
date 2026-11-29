import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
const sql = read("supabase/migrations/20261213100000_smyl_open_cash_branch_scope.sql"), js = read("smyl-finance.js");

test("abrir caja: el servidor exige sucursal activa de la clínica y alcance financiero sobre ella", () => {
  assert.match(sql, /create or replace function public\.smyl_open_cash_session\(p_id uuid,p_branch_id uuid,p_opening_cash numeric\)/, "misma firma que la original");
  assert.match(sql, /b\.tenant_id=v_tenant and b\.id=p_branch_id and b\.active/);
  assert.match(sql, /not public\.smyl_can_access_finance_branch\(v_tenant,p_branch_id\)/);
  assert.match(sql, /exception when unique_violation then raise exception using errcode='23505',message='Ya tienes una caja abierta en esta sucursal\.'/, "conserva el aviso de caja repetida");
  assert.doesNotMatch(sql, /drop (table|column|function)|alter table/i);
  assert.equal(sql, read("docs/sql-abrir-caja-sucursal-pegar-en-supabase.sql").split("\n").slice(3).join("\n"));
});

test("caja de un día anterior: el aviso tiene «Hacer corte» directo y Cobrar pregunta antes (una vez por caja)", () => {
  assert.match(js, /session:old\.length===1\?first\.id:null/);
  assert.match(js, /if\(a\.cut\)\{openCloseCash\(a\.cut\);return;\}/);
  assert.match(js, /return t<day\.getTime\(\)&&Date\.now\(\)-t>6\*3600e3\?s:null;/, "no avisa por un turno que cruza la medianoche");
  assert.match(js, /else if\(!guardStaleCash\(openGuidedCollection\)\)openGuidedCollection\(\);/);
  assert.match(js, /function openPayment\(patientId,options\)\{options=options\|\|\{\};if\(guardStaleCash\(function\(\)\{openPayment\(patientId,options\);\}\)\)return;/);
  assert.match(js, /state\.staleAck\[s\.id\]=true/);
  for (const f of ["smyl-finance.js", "app.html", "sw.js"]) assert.equal(read("mobile/www/" + f), read(f), f);
});
