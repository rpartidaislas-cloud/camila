import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const app = read('../app.html');
const script = read('../smyl-daily-home.js');
const styles = read('../smyl-daily-home.css');
const dashboardStyles = read('../smyl-dashboard-v2.css');
const attention = read('../smyl-lana-attention.js');
const worker = read('../sw.js');

function functionSource(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `no se encontró ${name}`);
  const body = source.indexOf('{', start);
  let depth = 0;
  for (let index = body; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}' && --depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`la función ${name} quedó incompleta`);
}

test('Inicio prioriza la agenda, los asuntos y las conversaciones sin duplicar el menú', () => {
  for (const label of ['Todo al día','Agenda de hoy','en clínica','por llegar','terminada','Conversaciones','Por resolver','Mes']) assert.match(script, new RegExp(label));
  for (const route of ["route('agenda')","route('inbox')","route('reportes')"]) assert.match(script, new RegExp(route.replace(/[()]/g,'\\$&')));
  assert.doesNotMatch(script, /data-home-task=|data-home-new-appointment|daily-home-shortcuts|window\.abrirModalPaciente|SmylCareTasks\.open\('appointment'\)/);
  assert.doesNotMatch(script, /insert\(|update\(|delete\(/);
});

test('Resumen diario consulta datos protegidos por clínica', () => {
  for (const table of ['smyl_appointments','smyl_appointment_requests','camila_pacientes','smyl_services']) assert.match(script, new RegExp("from\\('"+table+"'\\)"));
  assert.match(script, /eq\('tenant_id',state\.tenant\)/);
  assert.match(script, /gte\('starts_at'/);
  assert.match(script, /lt\('starts_at'/);
});

test('Mensajería publica solo su resumen operativo al Inicio', () => {
  assert.match(attention, /smyl:attention-updated/);
  assert.match(attention, /getSummary: summary/);
  assert.match(script, /SmylLanaAttention\.getSummary/);
  assert.match(script, /smyl:attention-updated/);
});

test('las conversaciones que necesitan asesor no se cuentan como mensajes sin leer', () => {
  const inbox = {}, metrics = {};
  const document = {querySelector: selector => ({'[data-home-metrics]': metrics, '[data-home-inbox-line]': inbox})[selector]};
  const state = {messages:{loaded:true, unread:0, total:4}};
  const render = new Function('document','state','activeAppointments','can',
    `${functionSource(script, 'renderMetrics')}; return renderMetrics;`)(document,state,() => [],() => true);
  render();
  assert.equal(inbox.hidden, true);
  state.messages.unread = 2;
  render();
  assert.equal(inbox.hidden, false);
  assert.equal(inbox.textContent, '2 sin leer');
});

test('el resumen mensual conserva los ceros reales y distingue los datos ausentes', async () => {
  const section = {}, host = { dataset:{}, style:{setProperty(){}}, querySelectorAll:() => [] };
  const document = {querySelector: selector => selector === '[data-home-month]' ? host : selector === '.daily-home-month' ? section : null};
  const state = {month:{finance:true, collected:0, outstanding:null, newPatients:null, attendance:null}};
  const render = new Function('document','state','flag','esc','renderChart',
    ['money','trend','monthTile','renderMonth'].map(name => functionSource(script,name)).join('\n') + '; return renderMonth;'
  )(document,state,() => {},String,() => {});
  render();
  assert.match(host.innerHTML, /Cobrado este mes<\/span><strong>\$0<\/strong>/);
  assert.match(host.innerHTML, /Por cobrar<\/span><strong>Sin dato<\/strong>/);
  assert.match(host.innerHTML, /Pacientes nuevos<\/span><strong>Sin dato<\/strong>/);
  state.month = {finance:true, collected:10838, prevCollected:500, outstanding:10, newPatients:16, prevNewPatients:1, attendance:null};
  render();
  assert.match(host.innerHTML, /Mes anterior a esta fecha: \$500/);
  assert.match(host.innerHTML, /Mes anterior a esta fecha: 1/);
  assert.doesNotMatch(host.innerHTML, /2068%|1500%/, 'la comparación no amplifica cambios con bases pequeñas');
  const count = new Function('window', 'async ' + functionSource(script,'countRows') + '; return countRows;')({});
  assert.equal(await count({count:null}), null);
  assert.equal(await count({count:0}), 0);
});

test('La mesa de trabajo se distribuye en web, PWA y vista de QA', () => {
  assert.match(app, /smyl-daily-home\.css\?v=17/);
  assert.match(app, /smyl-daily-home\.js\?v=24/);
  assert.match(app, /smyl-dashboard-v2\.css\?v=4/);
  const template = app.indexOf('smyl-ui-template-v3.css?v=');
  assert.ok(template >= 0 && app.indexOf('smyl-dashboard-v2.css?v=4') > template, 'la capa del dashboard debe gobernar después de la plantilla global');
  assert.match(app, /smyl-clinic-setup\.js\?v=10/);
  assert.match(app, /smyl-lana-attention\.js\?v=6/);
  assert.match(worker, /meta-cards-v13/);
  assert.match(worker, /patient-simulations-v70/);
  assert.match(worker, /smyl-daily-home\.js\?v=24/);
  assert.match(worker, /smyl-daily-home\.css\?v=17/);
  assert.match(worker, /inicio-sin-nueva-cita-v1/);
  assert.match(worker, /smyl-dashboard-v2\.css\?v=4/);
  assert.match(worker, /dashboard-operativo-v3/);
  assert.match(styles, /daily-home-metrics/);
  assert.match(styles, /--smyl-primary/);
  assert.match(dashboardStyles, /daily-home-workbench/);
  assert.match(dashboardStyles, /grid-template-columns:\s*minmax\(0, 1\.5fr\) minmax\(290px, 1fr\)/);
  assert.match(dashboardStyles, /@container clinic-home \(max-width: 760px\)/);
  assert.match(dashboardStyles, /grid-template-columns: repeat\(var\(--cols, 4\)/, 'la carga mensual muestra cuatro esqueletos sin celda huérfana');
  assert.match(dashboardStyles, /@media \(pointer: coarse\)[\s\S]*?\.daily-home-card-actions button,[\s\S]*?min-height: 44px/, 'el filtro de mis citas mantiene un objetivo táctil de 44 px');
  assert.match(read('./fixtures/smyl-daily-home-stage4-preview.html'), /smyl-dashboard-v2\.css/);
  assert.equal(script, read('../mobile/www/smyl-daily-home.js'));
  assert.equal(styles, read('../mobile/www/smyl-daily-home.css'));
  assert.equal(dashboardStyles, read('../mobile/www/smyl-dashboard-v2.css'));
});

test('Inicio conserva a la vista las conversaciones recientes de Meta y prioriza atención', () => {
  assert.match(script, /Conversaciones/);
  assert.match(script, /fetchRecent\(12\)/);
  assert.match(script, /needs_human/);
  assert.match(script, /unread_count/);
  assert.match(script, /Sin conversaciones por atender · Recientes/, 'los chats recientes se distinguen de los pendientes');
  assert.match(script, /Necesita asesor/);
  assert.match(script, /inbox\.open\(item\.id\)/);
  assert.doesNotMatch(script, /last_message\|\|/);
  assert.doesNotMatch(script, /loadList|openConversation|insert\(|update\(/);
  assert.match(styles, /#lana-attention-dashboard\{display:none!important\}/);
  assert.match(dashboardStyles, /\.daily-home-chat-strip\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
  const inbox = read('../smyl-inbox.js');
  assert.match(inbox, /fetchRecent: async function \(limit\)/);
  assert.match(inbox, /filter: 'all', limit: Math\.max\(1, Math\.min\(12/);
});

test('Inicio comparte pendientes con el Centro de alertas y calcula los indicadores del mes con permisos del servidor', () => {
  const center = read('../smyl-task-center.js');
  assert.match(center, /getTasks:function\(\)\{return state\.loaded\?tasks\(\):null;\}/);
  assert.match(center, /detail:\{pending:items\.length,unread_news:unread,items:items\}/);
  assert.match(script, /SmylTaskCenter/);
  assert.match(script, /function renderPriorities\(tasks\)[\s\S]*?data-home-priority-count/);
  assert.match(script, /smyl:task-center-updated/);
  assert.match(script, /rpc\('smyl_executive_dashboard',\{p_from:ymd\(start\),p_to:ymd\(today\),p_branch_id:branchId\}\)/);
  assert.match(script, /data\.finance/);
  assert.match(script, /Cobrado este mes/);
  assert.match(script, /Por cobrar/);
  assert.match(script, /Pacientes nuevos/);
  assert.match(script, /Asistencia/);
  assert.doesNotMatch(script, /smyl_finance_(charges|payments)/, 'los cobros salen de la función de reportes, no de tablas');
  assert.match(script, /Ver todas las acciones/);
  assert.match(script, /data-home-featured data-appointment-id=/);
  assert.match(script, /STATUS=\{confirmed:'Confirmada',arrived:'Ya llegó'/);
  assert.match(styles, /\.daily-home-timeline button\[data-status="no_show"\] em/);
});

test('atención cuenta áreas únicas y conserva las acciones de cada aviso', () => {
  const host = { innerHTML: '', querySelectorAll: () => [], querySelector: () => null };
  const count = { textContent: '', hidden: true };
  const state = {error:''};
  let shared = [];
  const document = {
    querySelector(selector) {
      return ({
        '[data-home-priorities]': host,
        '[data-home-priority-count]': count,
      })[selector] || null;
    },
  };
  const renderPriorities = new Function(
    'document', 'taskItems', 'resolvePriorityTasks', 'esc', 'route', 'window', 'setTimeout', 'state',
    `let renderedPriorities=null; ${functionSource(script, 'renderPriorities')}; return renderPriorities;`,
  )(
    document,
    () => shared,
    () => [],
    value => String(value),
    () => {},
    {},
    setTimeout,
    state,
  );
  const task = {
    source: 'Agenda', label: 'Agenda', name: 'Cita por confirmar', detail: 'El paciente espera respuesta.',
    action: 'Revisar', route: 'agenda', urgent: true,
  };
  renderPriorities([task, {...task, name:'6 avisos sin enviar'}]);
  assert.equal(count.textContent, '1 área por revisar');
  assert.match(host.innerHTML, /6 avisos sin enviar/);
  renderPriorities([task, {...task, source:'Seguridad', name:'25 señales'}]);
  assert.equal(count.textContent, '2 áreas por revisar');
  renderPriorities([]);
  assert.equal(count.hidden, true);
  assert.match(host.innerHTML, /Todo al día/);
  state.error = 'No disponible';
  shared = null;
  renderPriorities();
  assert.match(host.innerHTML, /Pendientes sin actualizar/);
  assert.doesNotMatch(host.innerHTML, /Todo al día/);
  shared = [task];
  renderPriorities([task]);
  assert.match(host.innerHTML, /Cita por confirmar/);
  assert.equal(count.textContent, '1 área por revisar');
});

test('el Inicio y el panel reservan su espacio para no «saltar» mientras cargan', () => {
  assert.match(app, /<body class="smyl-professional smyl-management-v3 smyl-ui-governed">/);
  assert.match(app, /smyl_sidebar_collapsed[^<]*smyl-sidebar-collapsed/);
  assert.match(script, /if\(!state\.loaded\)renderLoading\(\);/);
  assert.match(script, /flag\('month'\)==='1'/);
  assert.match(dashboardStyles, /\.daily-home-chat-skeleton \{ height: 76px/);
  assert.match(read('../smyl-clinic-setup.js'), /host\.append\(section\)/, 'la configuración pendiente va al final de Inicio');
});

test('la bandeja de Mensajes se precarga y no abre una conversación en segundo plano', () => {
  const inbox = read('../smyl-inbox.js');
  assert.match(inbox, /function autoOpenFirst\(\)/);
  assert.match(inbox, /classList\.contains\('activa'\)/);
  assert.match(inbox, /loadList\(true\); loadBranches\(\); loadStages\(\);\s*\}, 2500\)/);
  assert.match(inbox, /else \{ sync\(\); loadOperations\(false\); autoOpenFirst\(\); \}/);
});

test('Inicio muestra indicadores antes de la jornada, conserva cronología y configuración opcional', () => {
  const setup = read('../smyl-clinic-setup.js');
  assert.match(script, /class="daily-home-bar"/);
  assert.doesNotMatch(script, /daily-home-hero|daily-home-kpi-section|function metric\(/, 'sin banner ni tarjetas de conteo repetidas');
  assert.match(script, /function chip\(kind,count,one,many,tone\)/);
  assert.match(script, /class="daily-home-fold"/, 'las citas terminadas se pliegan en una línea');
  assert.match(script, /daily-home-stat/);
  assert.match(styles, /\.daily-home-next-list\.daily-home-timeline\{display:block\}/, 'la jornada es una sola columna en todos los anchos');
  assert.match(script, /daily-home-primary-column/);
  assert.match(script, /daily-home-secondary-column/);
  assert.ok(script.indexOf('<section class="daily-home-month"') < script.indexOf('<div class="daily-home-columns"'), 'los indicadores preceden a las columnas');
  assert.match(dashboardStyles, /\.daily-home-card,[\s\S]*?background: var\(--home-surface\)/, 'las superficies separan las tareas');
  assert.match(setup, /info\.done >= info\.total \|\| hiddenToday\(\)/, 'la tarjeta se oculta al completar los pasos obligatorios o cuando se ocultó hoy');
  assert.match(setup, /Ocultar por hoy/);
  assert.match(setup, /smyl_clinic_setup_hidden_/);
});

test('Inicio por rol: oculta lo que el rol no puede usar y limita la jornada a las citas propias si no administra la agenda', () => {
  assert.match(script, /function can\(key\)/);
  assert.match(script, /from\('smyl_member_roles'\)\.select\('role_id'\)/);
  assert.match(script, /from\('smyl_role_permissions'\)\.select\('permission_key'\)/);
  assert.match(script, /from\('smyl_professionals'\)\.select\('id'\)\.eq\('tenant_id',tenant\)\.eq\('user_id',uid\)/);
  assert.match(script, /professional_id/);
  assert.match(script, /function mineOnly\(\)[\s\S]*?can\('schedule\.manage'\)\?flag\('mine'\)==='1':true/);
  assert.match(script, /now\.hidden=!read/);
  assert.match(script, /chats\.hidden=!messages/);
  assert.match(script, /if\(!can\('schedule\.read'\)\)return tasks;/);
  assert.match(script, /Solo mis citas/);
  // Si no se pueden leer los permisos se muestra todo: la base de datos (RLS) sigue siendo la que decide qué datos llegan.
  assert.match(script, /catch\(_\) \{ state\.access=null; \}/);
  assert.match(styles, /\.daily-home-workbench\.is-solo/);
  assert.doesNotMatch(script, /insert\(|update\(|delete\(/);
});

test('Por resolver quita contexto ya visible y conserva decisiones, fallos operativos y datos sin actualizar', () => {
  const clinic = {source:'Agenda', owner:'Equipo clínico', route:'agenda', title:'2 pacientes en la clínica', detail:'Ya llegaron o están en consulta.', action:'Abrir agenda'};
  const messages = {source:'Mensajes', owner:'Atención al paciente', route:'inbox', title:'3 conversaciones necesitan atención', action:'Abrir mensajes'};
  const decisions = [
    {source:'Agenda', owner:'Recepción', route:'agenda', title:'Cita sin marcar', action:'Revisar citas'},
    {source:'Agenda', owner:'Recepción', route:'agenda', title:'Cita por aprobar', action:'Ver solicitudes'},
    {source:'Agenda', owner:'Recepción', route:'agenda', title:'Aviso sin enviar', action:'Ver avisos'},
    {source:'Mensajes', owner:'Administración', route:'inbox', title:'Bloqueo operativo', open:'operations', action:'Revisar operación'},
    {source:'Mensajes', owner:'Administración', route:'inbox', title:'Señal operativa', open:'operations', action:'Ver diagnóstico'},
    {source:'Seguridad', owner:'Administración', route:'seguridad', title:'Señal de seguridad', action:'Abrir seguridad'},
    {source:'Cobros y caja', owner:'Recepción', route:'caja', title:'Cobro pendiente', action:'Cobrar'},
    {source:'Inventario', owner:'Administración', route:'inventario', title:'Lote por caducar', action:'Revisar lotes'},
  ];
  const shared = [clinic, messages, ...decisions];
  const state = {loaded:true, error:'', chats:[{needs_human:true}], chatsError:false};
  const permissions = new Set(['schedule.read', 'messages.read']);
  const resolve = new Function('taskItems','priorityRows','can','state',
    functionSource(script,'resolvePriorityTasks') + '; return resolvePriorityTasks;'
  )(() => shared, () => [], key => permissions.has(key), state);
  assert.deepEqual(resolve().map(task => task.name), decisions.map(task => task.title));
  state.chatsError = true;
  assert(resolve().some(task => task.name === messages.title), 'un error de chats no debe ocultar su aviso');
  state.chatsError = false;
  state.chats = [];
  assert(resolve().some(task => task.name === messages.title), 'sin conversaciones cargadas no existe contexto que sustituya el aviso');
  state.error = 'Agenda no disponible';
  assert(resolve().some(task => task.name === clinic.title));
  state.error = '';
  permissions.clear();
  assert.equal(resolve().length, shared.length, 'sin secciones visibles no se eliminan tareas por duplicidad');
});

test('la atención destacada respeta estados reales y no repite el paciente en las siguientes citas', () => {
  const now = Date.parse('2026-12-06T16:00:00Z');
  class FixedDate extends Date { static now() { return now; } }
  const host = {innerHTML:'', firstChild:null, contains:() => false, querySelectorAll:() => []};
  let rows = [
    {id:'waiting', patient_id:'p1', status:'arrived', starts_at:'2026-12-06T15:30:00Z', ends_at:'2026-12-06T16:30:00Z'},
    {id:'current', patient_id:'p2', status:'in_progress', starts_at:'2026-12-06T15:45:00Z', ends_at:'2026-12-06T16:45:00Z'},
    {id:'next', patient_id:'p3', status:'confirmed', starts_at:'2026-12-06T17:00:00Z', ends_at:'2026-12-06T18:00:00Z'},
    {id:'started', patient_id:'p4', status:'confirmed', starts_at:'2026-12-06T15:50:00Z', ends_at:'2026-12-06T16:50:00Z'},
  ];
  const render = new Function('document','activeAppointments','Date','mineOnly','esc','fmtTime','patientName','serviceName','STATUS','openAppointment','byId',
    ['updateNextMarkup','renderNext'].map(name => functionSource(script,name)).join('\n') + '; return renderNext;'
  )({querySelector:() => host}, () => rows, FixedDate, () => false, String, String, String, () => 'Valoración', {confirmed:'Confirmada',arrived:'Ya llegó',in_progress:'En consulta'}, () => {}, () => {});
  for (const [id, label] of [['current','En consulta'], ['waiting','Paciente en clínica'], ['next','Próxima cita'], ['started','Por atender']]) {
    render();
    assert.match(host.innerHTML, new RegExp('data-home-featured data-appointment-id="' + id + '"'));
    assert.match(host.innerHTML, new RegExp('daily-home-featured-label">' + label));
    assert.equal((host.innerHTML.match(new RegExp('data-appointment-id="' + id + '"', 'g')) || []).length, 1);
    if (id === 'started') assert.doesNotMatch(host.innerHTML, /daily-home-featured-label">En consulta/, 'pasar la hora no confirma la llegada');
    rows = rows.filter(row => row.id !== id);
  }
  render();
  assert.match(host.innerHTML, /Sin citas programadas para hoy/);
  assert.doesNotMatch(host.innerHTML, /data-home-featured/);
});

test('el gráfico representa ceros y reembolsos reales, omite ausencias y no inventa importes sin permiso', () => {
  const section = {}, host = {innerHTML:''};
  const state = {month:{finance:true, daily:[
    {day:'2026-12-01T00:00:00+00:00', collected:0},
    {day:'2026-12-02T00:00:00+00:00', collected:null},
    {day:'2026-12-03T00:00:00+00:00', collected:-250},
    {day:'2026-12-04T00:00:00+00:00', collected:500},
  ]}, monthError:false};
  const render = new Function('document','state','esc',
    ['money','renderChart'].map(name => functionSource(script,name)).join('\n') + '; return renderChart;'
  )({querySelector:selector => selector === '[data-home-chart]' ? section : host}, state, String);
  render();
  assert.equal(section.hidden, false);
  assert.equal((host.innerHTML.match(/<rect /g) || []).length, 3);
  assert.match(host.innerHTML, /01\/12<\/th><td>\$0<\/td>/);
  assert.match(host.innerHTML, /03\/12<\/th><td>-\$250<\/td>/);
  assert.match(host.innerHTML, /02\/12<\/th><td>Sin dato<\/td>/);
  assert.doesNotMatch(host.innerHTML, /<title>2026-12-02/, 'el día sin dato conserva su hueco sin convertirse en una barra de cero');
  assert.match(host.innerHTML, /class="daily-home-chart-bar is-negative"/);
  assert.doesNotMatch(host.innerHTML, /height="-|NaN|Infinity/);
  state.month.daily = [{day:'2026-12-01', collected:0}];
  render();
  assert.equal(section.hidden, false, 'cero es una observación válida');
  assert.doesNotMatch(host.innerHTML, /NaN|Infinity/);
  state.month.daily = [{day:'2026-12-01', collected:-100}];
  render();
  assert.match(host.innerHTML, /height="128\.00"/);
  state.month.daily = [{day:'2026-12-01', collected:null}, {day:'2026-12-02', collected:100}, {day:'2026-12-03', collected:null}];
  render();
  assert.match(host.innerHTML, /daily-home-chart-dates"><span>01\/12<\/span><span>03\/12<\/span>/, 'los extremos del eje incluyen los días sin importe');
  assert.equal((host.innerHTML.match(/<rect /g) || []).length, 1);
  state.month.finance = false;
  render();
  assert.equal(section.hidden, true);
  assert.equal(host.innerHTML, '');
  state.month.finance = true;
  state.monthError = true;
  render();
  assert.equal(section.hidden, true, 'un error no se presenta como cobros válidos');
  state.monthError = false;
  state.month.daily = [{day:'2026-12-01', collected:null}];
  render();
  assert.equal(section.hidden, true);
});

test('el resumen mensual distingue datos parciales, error completo y permisos', () => {
  const section = {}, host = {innerHTML:'',dataset:{},style:{setProperty(){}},querySelectorAll:() => []};
  const note = {hidden:true,innerHTML:'',querySelector:() => null};
  const state = {month:{finance:true, patients:false, collected:0, outstanding:0, daily:[], partial:true},monthError:false};
  const nodes = {'.daily-home-month':section, '[data-home-month]':host, '[data-home-month-note]':note};
  const render = new Function('document','state','flag','esc','renderChart',
    ['money','trend','monthTile','renderMonth'].map(name => functionSource(script,name)).join('\n') + '; return renderMonth;'
  )({querySelector:selector => nodes[selector] || null},state,() => {},String,() => {});
  render();
  assert.equal(note.hidden, false);
  assert.match(note.innerHTML, /Algunos indicadores no están disponibles/);
  assert.match(host.innerHTML, /\$0/);
  assert.doesNotMatch(host.innerHTML, /Pacientes nuevos/);
  state.month = null;
  state.monthError = true;
  render();
  assert.equal(section.hidden, false);
  assert.equal(host.innerHTML, '');
  assert.match(note.innerHTML, /No se pudieron actualizar los indicadores/);
  assert.match(note.innerHTML, /Reintentar/);
  state.monthError = false;
  render();
  assert.equal(section.hidden, true);
  assert.equal(note.hidden, true);
});
