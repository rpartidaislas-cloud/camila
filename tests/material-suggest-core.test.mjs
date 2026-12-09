// Lógica pura de la sugerencia de material con IA (sin red ni base de datos).
import test from "node:test";
import assert from "node:assert/strict";
import {
  MATERIAL_SUGGEST_FEATURE, MATERIAL_SYSTEM, MATERIAL_SCHEMA, MAX_ITEMS_ENVIADOS, MAX_RENGLONES, MAX_CANTIDAD,
  topesMaterialDeEntorno, evaluarTopeMaterial, esFarmaco, prepararInventario, construirTextoMaterial, leerSugerencia, esUuid,
} from "../supabase/functions/_shared/material-suggest-core.mjs";

const U = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const fila = (n, name, extra = {}) => ({ item_id: U(n), item_name: name, category: "Consumibles", unit: "pieza", on_hand: 5, usable_on_hand: 5, unit_cost: 99, ...extra });
const env = (o) => ({ get: (k) => o[k] });

test("topes: predeterminados 40/400, se leen del entorno y valores inválidos caen al predeterminado", () => {
  assert.deepEqual(topesMaterialDeEntorno(env({})), { diario: 40, mensual: 400 });
  assert.deepEqual(topesMaterialDeEntorno(env({ MATERIAL_SUGGEST_DAILY_LIMIT: "5", MATERIAL_SUGGEST_MONTHLY_LIMIT: "50" })), { diario: 5, mensual: 50 });
  assert.deepEqual(topesMaterialDeEntorno(env({ MATERIAL_SUGGEST_DAILY_LIMIT: "abc", MATERIAL_SUGGEST_MONTHLY_LIMIT: "-3" })), { diario: 40, mensual: 400 });
});

test("evaluarTopeMaterial: bloquea al llegar al tope diario o mensual, con mensaje en español", () => {
  const t = { diario: 2, mensual: 5 };
  assert.equal(evaluarTopeMaterial(1, 1, t).permitido, true);
  const d = evaluarTopeMaterial(2, 2, t); assert.equal(d.permitido, false); assert.equal(d.periodo, "diario"); assert.match(d.mensaje, /límite diario de 2/);
  const m = evaluarTopeMaterial(1, 5, t); assert.equal(m.permitido, false); assert.equal(m.periodo, "mensual"); assert.match(m.mensaje, /límite mensual de 5/);
});

test("prepararInventario: solo existencia utilizable > 0, sin duplicados ni fármacos, por nombre y máx. 200; sin costos", () => {
  const r = prepararInventario([
    fila(1, "Resina A2"), fila(2, "Agujas"), fila(3, "Gasas", { on_hand: 0, usable_on_hand: 0 }),
    fila(4, "Cemento vencido", { on_hand: 3, usable_on_hand: 0 }), fila(5, "Lidocaína 2% con epinefrina"), fila(6, "Cápsulas", { category: "Anestésicos" }),
    fila(1, "Resina A2"), { item_id: "x", item_name: "Malo", on_hand: 4 }, fila(7, "  Algodón\n  rollo "),
  ]);
  assert.deepEqual(r.map((x) => x.name), ["Agujas", "Algodón rollo", "Resina A2"]);
  assert.deepEqual(Object.keys(r[0]).sort(), ["item_id", "name", "unit"]);
  const muchos = prepararInventario(Array.from({ length: 300 }, (_, i) => fila(i + 1, `Insumo ${String(i).padStart(3, "0")}`)));
  assert.equal(muchos.length, MAX_ITEMS_ENVIADOS);
  assert.deepEqual(prepararInventario(null), []);
});

test("esFarmaco reconoce anestésicos y medicamentos por nombre o categoría, y no marca material de consumo", () => {
  for (const n of ["Lidocaína 2%", "Articaína 4% con epinefrina", "Amoxicilina 500", "Ibuprofeno"]) assert.equal(esFarmaco({ item_name: n }), true, n);
  assert.equal(esFarmaco({ item_name: "X", category: "Anestesia" }), true);
  for (const n of ["Resina compuesta", "Guantes de nitrilo", "Aguja dental corta", "Ácido grabador"]) assert.equal(esFarmaco({ item_name: n, category: "Consumibles" }), false, n);
});

test("el texto para la IA lleva solo servicio e insumos (nombre y unidad), indexados; sin paciente ni costos", () => {
  const items = prepararInventario([fila(1, "Resina A2", { unit: "jeringa", unit_cost: 1234.5, sku: "SKU-SECRETO" }), fila(2, "Guantes")]);
  const t = construirTextoMaterial({ name: "Resina posterior", category: "operatoria", consulta_tipo: "resina", reference_price: 999, patient_id: U(9) }, items);
  assert.match(t, /Procedimiento: Resina posterior/); assert.match(t, /Categoría: operatoria/); assert.match(t, /Tipo de consulta: resina/);
  assert.match(t, /0\. Guantes/); assert.match(t, /1\. Resina A2 — jeringa/);
  assert.doesNotMatch(t, /1234|SKU-SECRETO|999|0000000/);
  const sin = construirTextoMaterial({ name: "Limpieza" }, items);
  assert.doesNotMatch(sin, /Categoría|Tipo de consulta/);
});

test("el prompt es una sugerencia en español: solo de la lista, sin fármacos, máx. 12, lista vacía si nada aplica", () => {
  assert.match(MATERIAL_SYSTEM, /SUGERENCIA/); assert.match(MATERIAL_SYSTEM, /SOLO insumos de la lista/); assert.match(MATERIAL_SYSTEM, /índice/);
  assert.match(MATERIAL_SYSTEM, /No sugieras anestésicos, medicamentos ni fármacos/); assert.match(MATERIAL_SYSTEM, new RegExp(`Máximo ${MAX_RENGLONES} renglones`));
  assert.match(MATERIAL_SYSTEM, /lista vacía/);
  assert.doesNotMatch(MATERIAL_SYSTEM, /paciente:|nombre del paciente/i);
});

test("el esquema no usa restricciones que la API rechaza (maxItems, minimum, maximum)", () => {
  assert.doesNotMatch(JSON.stringify(MATERIAL_SCHEMA), /maxItems|minItems|minimum|maximum/);
  assert.equal(MATERIAL_SCHEMA.additionalProperties, false);
});

test("leerSugerencia: valida índices, duplicados y cantidades; redondea a 3 decimales y descarta lo inválido", () => {
  const items = prepararInventario([fila(1, "A"), fila(2, "B"), fila(3, "C")]);
  const t = (items_) => JSON.stringify({ items: items_ });
  assert.deepEqual(leerSugerencia(t([{ index: 0, quantity: 2 }, { index: 2, quantity: 1.23456 }]), items), [{ item_id: U(1), quantity: 2 }, { item_id: U(3), quantity: 1.235 }]);
  const malos = [{ index: 3, quantity: 1 }, { index: -1, quantity: 1 }, { index: 1.5, quantity: 1 }, { index: "1", quantity: 1 }, { index: 1, quantity: 0 }, { index: 1, quantity: -2 },
    { index: 1, quantity: 50.001 }, { index: 1, quantity: "3" }, { index: 1, quantity: 0.0004 }, null, "x", { index: 1 }];
  assert.deepEqual(leerSugerencia(t(malos), items), []);
  assert.deepEqual(leerSugerencia(t([{ index: 1, quantity: 50 }, { index: 1, quantity: 2 }]), items), [{ item_id: U(2), quantity: MAX_CANTIDAD }]);
  assert.deepEqual(leerSugerencia(t([]), items), []);
});

test("leerSugerencia: tope de 12 renglones; respuesta ilegible = null (error de la IA)", () => {
  const items = prepararInventario(Array.from({ length: 20 }, (_, i) => fila(i + 1, `Insumo ${String(i).padStart(2, "0")}`)));
  const r = leerSugerencia(JSON.stringify({ items: items.map((_, i) => ({ index: i, quantity: 1 })) }), items);
  assert.equal(r.length, MAX_RENGLONES);
  for (const x of ["", "no es json", "null", "[]", JSON.stringify({ items: "x" }), JSON.stringify({})]) assert.equal(leerSugerencia(x, items), null, String(x));
});

test("constantes y uuid", () => {
  assert.equal(MATERIAL_SUGGEST_FEATURE, "material_suggest");
  assert.equal(esUuid(U(1)), true); assert.equal(esUuid("123"), false); assert.equal(esUuid(null), false);
});
