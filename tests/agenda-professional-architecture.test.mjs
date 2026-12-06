import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const schedule = read('../smyl-schedule.js');
const google = read('../smyl-google-calendar.js');

function functionBlocks(source, name) {
  const blocks = [];
  const matcher = new RegExp(`(?:async\\s+)?function\\s+${name}\\s*\\(`, 'g');
  let match;
  while ((match = matcher.exec(source))) {
    const start = source.indexOf('{', match.index);
    if (start < 0) continue;
    const block = readBlock(source, match.index, start);
    if (block) blocks.push(block);
  }
  return blocks;
}

function readBlock(source, functionStart, bodyStart) {
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  let depth = 0;
  for (let index = bodyStart; index < source.length; index += 1) {
    const char = source[index];
    const next = source[index + 1];
    if (lineComment) {
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      if (char === '*' && next === '/') {
        blockComment = false;
        index += 1;
      }
      continue;
    }
    if (quote) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === quote) quote = '';
      continue;
    }
    if (char === '/' && next === '/') {
      lineComment = true;
      index += 1;
      continue;
    }
    if (char === '/' && next === '*') {
      blockComment = true;
      index += 1;
      continue;
    }
    if (char === "'" || char === '"' || char === '`') {
      quote = char;
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) return source.slice(functionStart, index + 1);
    }
  }
  return '';
}

function functionBlock(source, name, predicate = () => true) {
  return functionBlocks(source, name).find(predicate) || '';
}

function count(source, expression) {
  return Array.from(source.matchAll(expression)).length;
}

function attribute(tag, name) {
  const match = new RegExp(`\\b${name}="([^"]*)"`).exec(tag);
  return match ? match[1] : null;
}

function dataTags(source, tagName, attributeName) {
  return source.match(new RegExp(`<${tagName}\\b[^>]*\\b${attributeName}="[^"]+"[^>]*>`, 'g')) || [];
}

test('la carga descarta respuestas de otra generación o clínica antes de tocar el estado', () => {
  const load = functionBlock(schedule, 'load', (block) => /state\.loading/.test(block) && /Promise\.all/.test(block));
  assert.ok(load, 'Debe existir la carga principal de Agenda');

  const firstAwait = load.indexOf('await ');
  const setup = load.slice(0, firstAwait);
  const tenant = /(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*window\.tenantId\b/.exec(setup);
  const generation = /(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*\+\+([A-Za-z_$][\w$]*)/.exec(setup);
  assert.ok(tenant, 'load debe capturar el tenant antes del primer await');
  assert.ok(generation, 'load debe abrir una generación antes del primer await');
  assert.match(schedule, new RegExp(`(?:var|let)\\s+${generation[2]}\\s*=\\s*0\\b`));

  const commit = load.search(/state\[[^\]]+\]\s*=\s*rows\[/);
  assert.ok(commit > firstAwait, 'Debe poder localizarse el commit de las filas cargadas');
  const guardArea = load.slice(firstAwait, commit);
  const guards = Array.from(guardArea.matchAll(/if\s*\(([^)]*)\)/g), (item) => item[1]);
  const currentGuard = guards.find((expression) =>
    expression.includes(generation[1]) && expression.includes(generation[2]) &&
    expression.includes(tenant[1]) && /window\.tenantId/.test(expression)
  );
  assert.ok(currentGuard, 'Debe comprobar en una misma guardia la generación y el tenant vigentes');
  assert.doesNotMatch(load, /\.eq\('tenant_id',\s*state\.tenant\)/, 'Las consultas en vuelo deben usar el tenant capturado');
  assert.match(load, new RegExp(`\\.eq\\('tenant_id',\\s*${tenant[1]}\\)`));
});

test('Nueva cita conserva una clave idempotente por formulario y bloquea envíos repetidos', () => {
  const openNew = functionBlock(schedule, 'openNew');
  assert.ok(openNew, 'Debe existir openNew');
  const submitAt = openNew.indexOf('.onsubmit');
  assert.ok(submitAt > 0, 'Debe existir un manejador submit comprobable');
  const setup = openNew.slice(0, submitAt);
  const id = /(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*crypto\.randomUUID\(\)/.exec(setup);
  const datasetId = /([A-Za-z_$][\w$]*)\.dataset\.([A-Za-z_$][\w$]*)\s*=\s*crypto\.randomUUID\(\)/.exec(setup);
  assert.ok(id || datasetId, 'El formulario debe crear una clave idempotente antes del submit');
  const submit = openNew.slice(submitAt);
  const idExpression = id ? id[1] : `${datasetId[1]}.dataset.${datasetId[2]}`;
  assert.match(submit, new RegExp(`p_(?:id|appointment_id)\\s*:\\s*${idExpression.replaceAll('.', '\\.') }\\b`));
  assert.doesNotMatch(submit, /p_(?:id|appointment_id):\s*crypto\.randomUUID\(\)/);
  const disableAt = submit.search(/\.disabled\s*=\s*true/);
  const submitAwait = submit.indexOf('await ');
  assert.ok(disableAt >= 0 && disableAt < submitAwait, 'El control de envío debe bloquearse antes de iniciar la operación');
});

test('el ciclo principal no repinta dos veces la nota de filtros', () => {
  const renderAll = functionBlock(schedule, 'renderAll');
  assert.ok(renderAll, 'Debe existir renderAll');
  assert.equal(count(renderAll, /renderHiddenNote\s*\(/g), 1);
});

test('las pestañas operativas implementan el patrón ARIA y teclado completo', () => {
  const build = functionBlock(schedule, 'build');
  assert.ok(build, 'Debe existir el constructor profesional activo');
  const tablist = /<[^>]*class="[^"]*\bschedule-tabs\b[^"]*"[^>]*>/.exec(build);
  assert.ok(tablist && attribute(tablist[0], 'role') === 'tablist', 'El grupo debe declararse como tablist');

  const tabs = dataTags(build, 'button', 'data-schedule-tab');
  const panels = dataTags(build, 'section', 'data-schedule-panel');
  for (const name of ['calendar', 'requests', 'waitlist']) {
    const tab = tabs.find((tag) => attribute(tag, 'data-schedule-tab') === name);
    const panel = panels.find((tag) => attribute(tag, 'data-schedule-panel') === name);
    assert.ok(tab, `Falta la pestaña operativa ${name}`);
    assert.ok(panel, `Falta el panel operativo ${name}`);
    assert.equal(attribute(tab, 'role'), 'tab');
    assert.ok(attribute(tab, 'id'), `${name} necesita id estable`);
    assert.ok(attribute(tab, 'aria-controls'), `${name} necesita aria-controls`);
    assert.equal(attribute(panel, 'role'), 'tabpanel');
    assert.equal(attribute(panel, 'id'), attribute(tab, 'aria-controls'));
    assert.equal(attribute(panel, 'aria-labelledby'), attribute(tab, 'id'));
  }

  for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) assert.match(schedule, new RegExp(`['"]${key}['"]`));
  assert.match(schedule, /(?:addEventListener\(['"]keydown['"]|\.onkeydown\s*=)/);
  assert.match(schedule, /\.focus\s*\(/);
  assert.match(schedule, /\.tabIndex\s*=|setAttribute\(['"]tabindex['"]/);
});

test('Horarios y ajustes salen de las pestañas de trabajo diario', () => {
  const build = functionBlock(schedule, 'build');
  const tabs = dataTags(build, 'button', 'data-schedule-tab');
  assert.ok(!tabs.some((tag) => attribute(tag, 'data-schedule-tab') === 'settings'));
  const settings = /<(?:button|a)\b[^>]*\bdata-schedule-settings(?:="[^"]*")?[^>]*>/.exec(build);
  assert.ok(settings, 'Horarios y ajustes deben conservar una entrada propia fuera del flujo operativo');
  const tablist = /<div class="schedule-tabs"[\s\S]*?<\/div>/.exec(build);
  assert.ok(tablist && !tablist[0].includes('data-schedule-settings'), 'La entrada de ajustes no debe pertenecer al tablist');
  const renderAll = functionBlock(schedule, 'renderAll');
  assert.match(renderAll, /operationalTabs\.hidden=settings/, 'El tablist operativo debe salir del árbol accesible mientras se muestran Ajustes');
});

test('Google Calendar sólo se ofrece a quien puede gestionar la Agenda', () => {
  const renderAll = functionBlock(schedule, 'renderAll');
  const attach = functionBlock(google, 'attach');
  const changes = functionBlock(google, 'renderChanges');
  assert.match(schedule, /canManage:function\(\)\{return !!state\.canManage;\}/, 'Agenda debe exponer el permiso ya resuelto');
  assert.match(renderAll, /schedule-google-calendar[\s\S]*node\.hidden=!state\.canManage/, 'Agenda debe ocultar la configuración de Google a roles operativos');
  assert.match(attach, /canManageSchedule\(\)/, 'Google debe comprobar el permiso antes de habilitar su acción');
  assert.match(changes, /!canManageSchedule\(\)/, 'Los cambios externos no deben presentarse a un rol sin gestión');
  assert.match(google, /setInterval\(function \(\) \{[\s\S]*?!canManageSchedule\(\)[\s\S]*?return;[\s\S]*?\}, 60000\)/, 'La actualización periódica no debe consultar Google sin permiso');
  assert.match(functionBlock(google, 'handleCallback'), /!canManageSchedule\(\)/, 'El regreso de OAuth debe volver a comprobar el permiso');
});

test('las métricas sin actividad no ocupan tarjetas vacías', () => {
  const metrics = functionBlock(schedule, 'renderMetrics');
  assert.ok(metrics, 'Debe existir renderMetrics');
  const filtersBeforeRender = /\.filter\s*\([^)]*\)[\s\S]*\.map\s*\(/.test(metrics);
  const pushesOnlyWhenPresent = /if\s*\([^)]*\)\s*[A-Za-z_$][\w$]*\.push\s*\(/.test(metrics);
  assert.ok(filtersBeforeRender || pushesOnlyWhenPresent, 'Las tarjetas deben crearse sólo para métricas con actividad');
  assert.match(metrics, /\.hidden\s*=\s*!?[A-Za-z_$][\w$]*\.length/, 'El grupo completo debe ocultarse cuando queda vacío');
});

test('Google Calendar aísla conexión por tenant y muestra un estado operativo visible', () => {
  assert.match(google, /(?:var|let)\s+connectionTenant\s*=\s*(?:null|['"]{2})/);
  const status = functionBlock(google, 'loadStatus');
  assert.ok(status, 'Debe existir loadStatus');
  const firstAwait = status.indexOf('await ');
  const tenant = /(?:var|let|const)\s+([A-Za-z_$][\w$]*)\s*=\s*window\.tenantId\b/.exec(status.slice(0, firstAwait));
  assert.ok(tenant, 'El estado de Google debe capturar el tenant antes de consultar');
  const connectionCommit = status.indexOf('connection =', firstAwait);
  assert.ok(connectionCommit > firstAwait, 'Debe asignar la conexión sólo después de recibirla');
  const guardArea = status.slice(firstAwait, connectionCommit);
  assert.match(guardArea, new RegExp(`window\\.tenantId\\s*!==\\s*${tenant[1]}|${tenant[1]}\\s*!==\\s*window\\.tenantId`));
  assert.match(status.slice(connectionCommit), new RegExp(`connectionTenant\\s*=\\s*${tenant[1]}`));
  assert.match(google, /data-google-sync-status/);
  const visibleStates = ['Sincronizado', 'Requiere atención', 'Sin conexión'].filter((label) => google.includes(label));
  assert.equal(visibleStates.length, 3, 'El estado visible debe explicar listo, atención y desconexión');
});

test('el regreso de OAuth conserva el estado de navegación existente', () => {
  const callback = functionBlock(google, 'handleCallback');
  assert.ok(callback, 'Debe existir handleCallback');
  assert.doesNotMatch(callback, /replaceState\s*\(\s*\{\s*\}/);
  assert.match(callback, /replaceState\s*\(\s*(?:window\.)?history\.state/);
});

test('la pestaña dinámica de Google comparte la misma semántica accesible', () => {
  const panel = functionBlock(google, 'ensureReviewPanel');
  assert.ok(panel, 'Debe existir ensureReviewPanel');
  assert.match(panel, /role[^\n]{0,80}tab|setAttribute\(['"]role['"],\s*['"]tab['"]\)/);
  assert.match(panel, /schedule-tab-google|\.id\s*=\s*['"][^'"]*google/);
  assert.match(panel, /aria-controls|setAttribute\(['"]aria-controls['"]/);
  assert.match(panel, /tabpanel/);
  assert.match(panel, /aria-labelledby/);
  assert.doesNotMatch(panel, /data-schedule-tab=["']settings["']/, 'Google no debe depender de una pestaña de ajustes eliminada');
});

test('Google Calendar cierra el menú Más antes de abrir su diálogo', () => {
  const closeMenu = functionBlock(google, 'closeScheduleMore');
  const attach = functionBlock(google, 'attach');
  assert.ok(closeMenu, 'Debe existir un cierre explícito del menú Más');
  assert.match(closeMenu, /schedule-more-menu/);
  assert.match(closeMenu, /\.hidden\s*=\s*true/);
  assert.match(closeMenu, /schedule-more-toggle/);
  assert.match(closeMenu, /aria-expanded['"],\s*['"]false/);
  assert.match(attach, /addEventListener\(['"]click['"],[\s\S]*closeScheduleMore\(\)[\s\S]*open\(\)/);
});

test('el menú Más se cierra al salir con Tab o Shift+Tab', () => {
  const build = functionBlock(schedule, 'build');
  assert.match(build, /event\.key===['"]Tab['"]/);
  assert.match(build, /moreMenu\.contains\(document\.activeElement\)/);
  assert.match(build, /event\.shiftKey\?tabIndex===0:tabIndex===tabItems\.length-1/);
  assert.match(build, /setTimeout\(closeMore,0\)/);
});

test('el refresco multifuente compara la misma marca temporal que cargó', () => {
  assert.match(schedule, /smyl_appointment_reminders[^\n]*updated_at/);
  const fingerprint = functionBlock(schedule, 'localScheduleFingerprint');
  const remote = functionBlock(schedule, 'checkRemoteChanges');
  assert.match(fingerprint, /row\.updated_at/);
  assert.match(remote, /stamp\('smyl_appointment_reminders','scheduled_for'\)/);
});

test('semana, día y movimiento convierten horas en la zona de la sucursal', () => {
  const emptyWeek = functionBlock(schedule, 'emptyWeek');
  const weekCards = functionBlock(schedule, 'renderWeekCards');
  const day = functionBlock(schedule, 'renderDayTimeline');
  const move = functionBlock(schedule, 'moveTarget');
  const dayApi = functionBlock(schedule, 'dayAppointmentsForKey');
  assert.match(emptyWeek, /calendarInstant/);
  assert.match(weekCards, /calendarInstant/);
  assert.doesNotMatch(weekCards, /\.setHours\(/);
  assert.match(day, /calendarInstant/);
  assert.match(day, /minuteOfDay\([^,]+,a\.branch_id\)/);
  assert.doesNotMatch(day, /\.getHours\(/);
  assert.match(move, /SmylScheduleClock\.parts/);
  assert.match(move, /SmylScheduleClock\.instant/);
  assert.match(dayApi, /startOfDay/);
  assert.match(dayApi, /isoDay\(row\.starts_at,row\.branch_id\)/);
});

test('el menú Más conserva navegación completa por teclado', () => {
  const build = functionBlock(schedule, 'build');
  for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End', 'Escape']) assert.match(build, new RegExp(`['"]${key}['"]`));
  assert.match(build, /role="menu"/);
  assert.match(build, /role="menuitem"/);
});

test('confirmaciones y cambios de Google muestran la hora de la sucursal', () => {
  assert.match(schedule, /fmtDate\(savedStart,\{weekday:'short',day:'numeric',month:'short'\},savedBranch\)/);
  assert.match(schedule, /fmtTime\(savedStart,savedBranch\)/);
  assert.match(schedule, /formatDateTime:function\(value,appointmentId\)/);
  assert.match(schedule, /appointment&&appointment\.branch_id\|\|state\.branch/);
  const format = functionBlock(google, 'fmt');
  const copy = functionBlock(google, 'changeCopy');
  assert.match(format, /SmylSchedule\.formatDateTime\(value, appointmentId\)/);
  assert.match(format, /timeZone: zone/);
  assert.match(copy, /fmt\(change\.proposed_start, change\.appointment_id\)/);
});
