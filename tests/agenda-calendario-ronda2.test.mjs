import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const js = fs.readFileSync(new URL('../smyl-schedule.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../smyl-schedule.css', import.meta.url), 'utf8');
const clock = {
  parts() { return { hour: '09', minute: '30' }; },
  instant(key, hour, minute) { return new Date(`${key}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00-06:00`); }
};
const moveTarget = new Function('window', 'scheduleTimezone', 'calendarInstant', js.match(/function moveTarget\(a,dayKey\)\{[^\n]*\n/)[0] + ';return moveTarget;')({ SmylScheduleClock: clock }, () => 'America/Mexico_City', () => new Date(NaN));

test('mover cita en el mes: conserva la hora del día y cambia solo la fecha', () => {
  const a = { starts_at: '2026-11-17T15:30:00.000Z', branch_id: 'branch-1' };
  const d = moveTarget(a, '2026-11-19');
  assert.equal(d.toISOString(), '2026-11-19T15:30:00.000Z');
});
test('mes: solo las citas confirmadas se arrastran, con confirmación y el RPC de reprogramar con control de versión', () => {
  assert.match(js, /\.schedule-month-event\[data-status=confirmed\]'\)\.forEach\(function\(b\)\{b\.draggable=true/);
  assert.match(js, /function openMoveConfirm\(a,dayKey\)/);
  assert.match(js, /smyl_reschedule_appointment',\{p_appointment_id:a\.id,p_branch_id:a\.branch_id,p_room_id:a\.room_id\|\|null,p_starts_at:to\.toISOString\(\),p_expected_updated_at:a\.updated_at\}/);
  assert.match(js, /if\(state\.canManage\)\{\s*var dragging=null/);
  assert.match(css, /\.schedule-month-day\.is-drop/);
});
test('agenda: se actualiza sola cuando otra persona cambia una cita, sin interrumpir diálogos abiertos', () => {
  assert.match(js, /setInterval\(checkRemoteChanges,45000\)/);
  assert.match(js, /document\.hidden\|\|!state\.loaded\|\|state\.loading/);
  assert.match(js, /document\.querySelector\('dialog\[open\]'\)\)return;/);
  assert.match(js, /remote!==local/);
  for (const source of ['smyl_appointments', 'smyl_schedule_blocks', 'smyl_appointment_requests', 'smyl_appointment_reminders']) {
    assert.match(js, new RegExp(`stamp\\('${source}'`), `el refresco también observa ${source}`);
  }
});
test('mes: las flechas mueven el foco entre los días', () => {
  assert.match(js, /ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7/);
});
