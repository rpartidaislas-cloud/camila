import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const M = createRequire(import.meta.url)('../smyl-proposal-model.js');
const js = readFileSync(new URL('../smyl-proposals.js', import.meta.url), 'utf8');
const print = readFileSync(new URL('../smyl-proposal-print.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261209100000_smyl_proposal_list_price.sql', import.meta.url), 'utf8');

test('el modelo conserva el precio de lista solo cuando es mayor al precio final', () => {
  const doc = M.normalize({ items: [
    { label: 'a', quantity: 2, unit_cents: 90000, list_unit_cents: 100000 },
    { label: 'b', quantity: 1, unit_cents: 5000, list_unit_cents: 4000 },
    { label: 'c', quantity: 1, unit_cents: 5000, list_unit_cents: 5000 },
    { label: 'd', quantity: 1, unit_cents: null, list_unit_cents: 100 },
    { label: 'e', quantity: 1, unit_cents: 100, list_unit_cents: 1.5 },
  ] });
  assert.equal(doc.items[0].list_unit_cents, 100000);
  for (const i of doc.items.slice(1)) assert.equal('list_unit_cents' in i, false);
});

test('el resumen del descuento suma lista, final y ahorro por cantidad', () => {
  const d = M.discount(M.normalize({ items: [
    { label: 'a', quantity: 2, unit_cents: 90000, list_unit_cents: 100000 },
    { label: 'b', quantity: 1, unit_cents: 5000 },
  ] }));
  assert.deepEqual(d, { listCents: 205000, finalCents: 185000, savedCents: 20000, pct: 10 });
  assert.deepEqual(M.discount(M.normalize({ items: [{ label: 'x', quantity: 1, unit_cents: 100 }] })), { listCents: 100, finalCents: 100, savedCents: 0, pct: 0 });
});

test('el editor guarda y restaura el precio de lista; el paciente ve el precio tachado y el ahorro', () => {
  assert.match(js, /if\(pct>0\)row\.dataset\.listCents=String\(list\);else delete row\.dataset\.listCents/);
  assert.match(js, /built\.list_unit_cents=kept/);
  assert.match(js, /M\.listCents\(item\)!==null\)row\.dataset\.listCents/);
  assert.match(print, /proposal-list-price/);
  assert.match(print, /proposal-savings/);
  assert.match(print, /'Descuento'\+\(pricing\.pct/);
});

test('la migración acepta list_unit_cents, lo valida y no toca cotizaciones sin descuento', () => {
  assert.match(migration, /'unit_cents','list_unit_cents','currency','phase'/);
  assert.match(migration, /Invalid list price/);
  assert.match(migration, /\(item->>'list_unit_cents'\)::bigint<=\(item->>'unit_cents'\)::bigint/);
  assert.match(migration, /create or replace function public\.smyl_save_proposal_v2\(/);
});
