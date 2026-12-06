import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (file) => fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const schedule = read('smyl-schedule.js');
const board = read('smyl-schedule-board.js');

function block(name, source = schedule) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `falta ${name}`);
  const body = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  for (let index = body; index < source.length; index += 1) {
    const char = source[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}' && --depth === 0) return source.slice(start, index + 1);
  }
  return '';
}

test('el rango visible consulta la envolvente de todas las zonas activas', () => {
  const range = block('range');
  assert.match(range, /activeBranches=state\.branch\?/);
  assert.match(range, /zones=Array\.from\(new Set\([\s\S]*scheduleTimezone\(branch&&branch\.id\)/);
  assert.match(range, /Math\.min\.apply\(null,starts\)/);
  assert.match(range, /Math\.max\.apply\(null,ends\)/);
  assert.match(range, /startKey:startKey,endKey:endKey/);
  assert.match(block('visibleAppointments'), /key>=visible\.startKey&&key<visible\.endKey/);
});

test('cambiar de sucursal vuelve a consultar y conserva hoy en la zona elegida', () => {
  assert.match(schedule, /function todayCalendarDay\(branchId\)/);
  assert.match(schedule, /function setCalendarToday\(branchId\)/);
  assert.match(schedule, /#schedule-branch[\s\S]*wasToday=localDateKey\(state\.date\)===isoDay\(new Date\(\),state\.branch\)[\s\S]*state\.loaded=false;state\.reuseStatic=true;load\(true\)/);
  assert.match(schedule, /#schedule-today[\s\S]*setCalendarToday\(state\.branch\)/);
  assert.match(schedule, /state\.date=calendarDay\(isoDay\(savedStart,savedBranch\)\)/);
});

test('una interacción durante una carga deja una recarga pendiente en vez de perderla', () => {
  const start = schedule.indexOf('async function load(force)');
  const load = schedule.slice(start, schedule.indexOf('\n  function options', start));
  assert.ok(start >= 0 && load.length > 0, 'falta la carga principal');
  assert.match(load, /state\.loading&&state\.loadingTenant===tenantAtStart/);
  assert.match(load, /if\(force\)state\.reloadAfterLoad=true/);
  assert.match(load, /rerun=state\.reloadAfterLoad&&window\.tenantId===tenantAtStart/);
  assert.match(load, /if\(rerun\)\{state\.loaded=false;state\.reuseStatic=true;return load\(true\);\}/);
  assert.match(load, /if\(!state\.reloadAfterLoad\)\{renderAll\(\);loadBilling\(\);loadPrevisit\(\);\}/);
  assert.match(load, /tenantChanged=Boolean\(state\.tenant&&state\.tenant!==tenantAtStart\)/);
  assert.match(load, /if\(tenantChanged\)\{state\.branch='';state\.professional='';state\.room=''/, 'los filtros de otra clínica no deben sobrevivir al cambio de tenant');
  assert.match(load, /state\.calendarTodayPending=true/, 'la nueva clínica debe calcular hoy con su propia zona');
});

test('inputs, sugerencias y tablero usan la zona de la sucursal del horario', () => {
  const slots = block('renderSlots');
  const form = block('appointmentForm');
  const focus = block('renderFocus');
  assert.match(form, /localInput\(start,branch\)/);
  assert.match(slots, /todayCalendarDay\(branchId\)/);
  assert.match(slots, /fmtTime\(x\.start,branchId\)/);
  assert.match(slots, /localInput\(new Date\(b\.dataset\.slotStart\),branchId\)/);
  assert.match(schedule, /localInput\(slot\.start,slot\.branchId\)/);
  assert.match(board, /api\.input\(s\.start, g\.branchId\)/);
  assert.match(board, /api\.time\(s\.start, g\.branchId\)/);
  assert.match(focus, /fmtTime\(a\.starts_at,a\.branch_id\)/);
  assert.match(focus, /fmtDate\(new Date\(a\.starts_at\),\{weekday:'short',day:'numeric',month:'short'\},a\.branch_id\)/);
});

