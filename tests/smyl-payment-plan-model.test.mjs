import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const P = createRequire(import.meta.url)('../smyl-payment-plan-model.js');
const cents = (items) => items.map((i) => i.cents);

test('reparte el saldo en parcialidades iguales y la última absorbe los centavos', () => {
  const r = P.schedule({ totalCents: 1000000, downCents: 0, count: 3, frequency: 'monthly', firstDue: '2026-12-09', today: '2026-11-29' });
  assert.equal(r.ok, true);
  assert.deepEqual(cents(r.items), [333333, 333333, 333334]);
  assert.equal(r.items.reduce((s, i) => s + i.cents, 0), 1000000);
});

test('el anticipo es la parcialidad 0, de hoy, y se resta del reparto', () => {
  const r = P.schedule({ totalCents: 1000000, downCents: 100000, count: 3, frequency: 'monthly', firstDue: '2026-12-09', today: '2026-11-29' });
  assert.deepEqual(r.items.map((i) => [i.n, i.due_on, i.cents]), [[0, '2026-11-29', 100000], [1, '2026-12-09', 300000], [2, '2027-01-09', 300000], [3, '2027-02-09', 300000]]);
});

test('las fechas siguen la frecuencia y los meses cortos caen en su último día, como la base de datos', () => {
  assert.equal(P.addMonths('2027-01-31', 1), '2027-02-28');
  assert.equal(P.addMonths('2027-01-31', 2), '2027-03-31');
  assert.equal(P.addMonths('2028-01-31', 1), '2028-02-29');
  assert.equal(P.addMonths('2026-12-15', 1), '2027-01-15');
  const w = P.schedule({ totalCents: 40000, count: 2, frequency: 'weekly', firstDue: '2026-12-30', today: '2026-12-01' });
  assert.deepEqual(w.items.map((i) => i.due_on), ['2026-12-30', '2027-01-06']);
  const b = P.schedule({ totalCents: 40000, count: 2, frequency: 'biweekly', firstDue: '2026-12-30', today: '2026-12-01' });
  assert.deepEqual(b.items.map((i) => i.due_on), ['2026-12-30', '2027-01-13']);
});

test('rechaza datos que la base de datos también rechaza', () => {
  const base = { totalCents: 1000000, downCents: 0, count: 3, frequency: 'monthly', firstDue: '2026-12-09', today: '2026-11-29' };
  assert.equal(P.schedule({ ...base, count: 0 }).ok, false);
  assert.equal(P.schedule({ ...base, count: 25 }).ok, false);
  assert.equal(P.schedule({ ...base, frequency: 'daily' }).ok, false);
  assert.equal(P.schedule({ ...base, firstDue: '2026-11-01' }).ok, false);
  assert.equal(P.schedule({ ...base, downCents: 1000000 }).ok, false);
  assert.match(P.schedule({ ...base, count: 24, downCents: 999000 }).error, /al menos \$1\.00/);
  assert.equal(P.schedule({ ...base, totalCents: 0 }).ok, false);
});

const plan = [{ n: 0, due_on: '2026-11-29', amount: '1000.00' }, { n: 1, due_on: '2026-12-09', amount: '3000.00' }, { n: 2, due_on: '2027-01-09', amount: '3000.00' }, { n: 3, due_on: '2027-02-09', amount: '3000.00' }];

test('el estado sale de comparar lo pagado con lo acumulado del calendario', () => {
  let s = P.status(plan, 0, '2026-11-30');
  assert.deepEqual(s.items.map((i) => i.state), ['overdue', 'upcoming', 'upcoming', 'upcoming']);
  assert.equal(s.overdue, 1);
  assert.equal(s.next.n, 0);

  s = P.status(plan, 100000, '2026-11-30');
  assert.deepEqual(s.items.map((i) => i.state), ['paid', 'upcoming', 'upcoming', 'upcoming']);
  assert.equal(s.next.n, 1);

  s = P.status(plan, 250000, '2026-12-01');
  assert.deepEqual(s.items.map((i) => i.state), ['paid', 'partial', 'upcoming', 'upcoming']);
  assert.equal(s.next.remaining, 150000);

  s = P.status(plan, 250000, '2026-12-20');
  assert.deepEqual(s.items.map((i) => i.state), ['paid', 'overdue', 'upcoming', 'upcoming']);
  assert.equal(s.next.remaining, 150000);
  assert.equal(s.overdue, 1);

  s = P.status(plan, 1000000, '2030-01-01');
  assert.deepEqual(s.items.map((i) => i.state), ['paid', 'paid', 'paid', 'paid']);
  assert.equal(s.next, null);
  assert.equal(s.paid, 1000000);
});

test('un pago adelantado cubre las siguientes parcialidades y nunca pasa del total', () => {
  const s = P.status(plan, 1200000, '2026-12-01');
  assert.equal(s.paid, 1000000);
  assert.equal(s.items.every((i) => i.state === 'paid'), true);
});
