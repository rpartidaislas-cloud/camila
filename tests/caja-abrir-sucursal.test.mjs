import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
const read = (f) => fs.readFileSync(new URL("../" + f, import.meta.url), "utf8");
const js = read("smyl-finance.js"), css = read("smyl-finance.css");

test("abrir caja: la sucursal elegida arriba queda fija; viendo todas hay que elegir una; con una sola, es esa", () => {
  const dlg = js.slice(js.indexOf("function openCash(options){"), js.indexOf("// «Entrada o salida»"));
  assert.match(dlg, /fixed=scoped\|\|\(!many&&state\.branches\[0\]&&state\.branches\[0\]\.id\)\|\|''/);
  assert.match(dlg, /readonly aria-readonly="true"><input type="hidden" name="branch"/);
  assert.match(dlg, /<option value="">Elige la sucursal<\/option>/);
  assert.match(dlg, /if\(!f\.get\('branch'\)\)\{err\.textContent='Elige la sucursal en la que abres la caja\.'/);
  assert.doesNotMatch(dlg, /opts\(state\.branches,'name',myBranchId\(\)\|\|undefined\)/, "ya no se preelige una sucursal por adivinanza");
});

test("abrir caja: las dos cajas de texto comparten altura y línea", () => {
  assert.match(css, /\.finance-open-cash \.finance-form-grid\{align-items:start\}/);
  assert.match(css, /\.finance-open-cash input:not\(\[type=hidden\]\),\.finance-open-cash select\{height:48px;box-sizing:border-box;width:100%\}/);
  for (const f of ["smyl-finance.js", "smyl-finance.css"]) assert.equal(read("mobile/www/" + f), read(f), f);
});
