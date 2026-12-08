import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../smyl-schedule-clock.js', import.meta.url), 'utf8');
const window = {};
vm.runInNewContext(source, { window, Intl, Date, Object, String, Number });
const clock = window.SmylScheduleClock;

test('la agenda interpreta día y hora en la zona de la sucursal', () => {
  const instant = clock.fromInputValue('2026-12-06T09:30', 'America/Mexico_City');
  assert.equal(instant.toISOString(), '2026-12-06T15:30:00.000Z');
  assert.equal(clock.toInputValue(instant, 'America/Mexico_City'), '2026-12-06T09:30');
  assert.equal(clock.dayKey(instant, 'America/Mexico_City'), '2026-12-06');
});

test('el mismo instante puede pertenecer a días distintos sin depender del dispositivo', () => {
  const instant = new Date('2026-12-07T04:30:00.000Z');
  assert.equal(clock.dayKey(instant, 'America/Mexico_City'), '2026-12-06');
  assert.equal(clock.dayKey(instant, 'Europe/Madrid'), '2026-12-07');
});

test('los límites del día respetan cambios estacionales de zona', () => {
  assert.equal(clock.startOfDay('2026-03-08', 'America/New_York').toISOString(), '2026-03-08T05:00:00.000Z');
  assert.equal(clock.startOfDay('2026-11-01', 'America/New_York').toISOString(), '2026-11-01T04:00:00.000Z');
});

test('una hora local inexistente por cambio estacional se rechaza en vez de recorrerse', () => {
  const missing = clock.fromInputValue('2026-03-08T02:30', 'America/New_York');
  assert.ok(Number.isNaN(missing.getTime()));
  const valid = clock.fromInputValue('2026-03-08T03:30', 'America/New_York');
  assert.equal(clock.toInputValue(valid, 'America/New_York'), '2026-03-08T03:30');
});

test('una zona inválida cae de forma segura a Ciudad de México', () => {
  assert.equal(clock.timezone('zona/inexistente'), 'America/Mexico_City');
  assert.equal(clock.addDays('2026-12-31', 1), '2027-01-01');
  assert.ok(Number.isNaN(clock.fromInputValue('fecha inválida', 'America/Mexico_City').getTime()));
});
