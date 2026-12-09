import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const schedule = read('smyl-schedule.js');
const inbox = read('smyl-inbox.js');

test('la ficha de chat abre la solicitud exacta en Agenda y cierra la ficha superpuesta en móvil', async () => {
  const opened = [], closed = [];
  const sb = { rpc(name) {
    assert.equal(name, 'smyl_chat_request_reviews');
    return { select(fields) {
      assert.equal(fields, 'request_id');
      return { in(column, ids) {
        assert.equal(column, 'request_id');
        assert.deepEqual(ids, ['nueva', 'anterior']);
        return { data: [{request_id: 'nueva'}] };
      } };
    } };
  } };
  const win = { sb, SmylSchedule: {openRequests: value => opened.push(value)} };
  const body = inbox.slice(inbox.indexOf('  async function markAgendaReviews('), inbox.indexOf('  async function loadAppointmentContext('));
  const make = Function('window', 'hasPermission', 'currentAvailability', 'availabilitySession', 'state', 'contextDocked', 'closeContext', body + ';return {markAgendaReviews,openRequestReview};');
  const actions = make(win, key => key === 'schedule.read', () => true, {dialog:{close:()=>closed.push('modal')}}, {contextOpen:true}, () => false, focus => closed.push(focus));
  const rows = [{id:'nueva',status:'pending'}, {id:'anterior',status:'pending'}, {id:'aceptada',status:'accepted'}];
  await actions.markAgendaReviews(rows);
  assert.deepEqual(rows.map(r=>!!r.reviewInAgenda), [true,false,false]);
  actions.openRequestReview(rows[0].id);
  assert.deepEqual(opened, ['nueva']);assert.deepEqual(closed, ['modal',false]);
  const restricted=make({alert:text=>closed.push(text),SmylSchedule:win.SmylSchedule},()=>false);
  restricted.openRequestReview('anterior');
  assert.equal(opened.length,1);assert.match(closed[2], /Por aprobar/);
});

test('la confirmación desde Mensajes delega la verificación y respeta la guarda del servidor si la consulta de revisión falló', async () => {
  const opened = [], requests = [], state = {selectedId:'chat'};
  const body=inbox.slice(inbox.indexOf('  async function confirmAvailabilityRequest('),inbox.indexOf('  // El catálogo da los servicios asignados'));
  const make=Function('window','state','availabilitySession','openRequestReview','request','renderAvailabilityResults','currentAvailability','uuid',body+';return confirmAvailabilityRequest;');
  const confirm=make({confirm:()=>true},state,{},id=>opened.push(id),async(method,params,row)=>{
    requests.push(row.request_id);
    throw new Error('Verifica al paciente y el visto bueno del profesional en Agenda → Por aprobar.');
  },()=>{},()=>true,()=>'clave');
  await confirm({id:'marcada',reviewInAgenda:true});
  assert.deepEqual(requests,[]);
  await confirm({id:'respaldo'});
  assert.deepEqual(requests,['respaldo']);
  assert.deepEqual(opened,['marcada','respaldo']);
  assert.equal(state.availabilityAction,'');
});

test('al vincular vuelve a la solicitud original y descarta cualquier retorno si cambió la sesión', async () => {
  const handoffs=[],opened=[];
  // La llave de sesión (clínica + persona) la da SmylAccountIdentity; aquí depende de env.tenantId como en la app.
  const env={tenantId:'clinic',SmylAccountIdentity:{sessionScope:u=>env.tenantId&&u?env.tenantId+':'+u:''},ir:()=>true,SmylLanaHandoff:{open:id=>handoffs.push(id)},addEventListener:(_name,cb)=>env.linked=cb};
  const state={selectedId:'thread',clinical:{},patientLinkChecked:{}};
  const fn=inbox.slice(inbox.indexOf('  function outboxScopeFor('),inbox.indexOf('  function outboxScope()'))
    +inbox.slice(inbox.indexOf('  function sessionKey()'),inbox.indexOf('  async function loadAppointmentContext('));
  const event=inbox.slice(inbox.indexOf("  window.addEventListener('smyl:chat-patient-linked'"),inbox.indexOf('  function resetAvailabilityScope('));
  const make=Function('window','state','openRequestReview','document',`
    var accessEpoch=1,openSequence=1,accessUser='user-a';
    const canOperate=()=>true,hasPermission=()=>true,openConversation=async()=>true,selectedConversation=()=>({});
    const renderCareBar=()=>{}, renderThreadHeader=()=>{}, renderContext=()=>{}, refreshAvailabilityPatientIdentity=()=>{}, loadClinicalContext=()=>{};
    ${fn} ${event}
    return linkForAgenda;`);
  const link=make(env,state,id=>opened.push(id),{getElementById:()=>({classList:{contains:()=>true}})});
  await link('thread','request');
  assert.deepEqual(handoffs,['thread']);assert.deepEqual(opened,[]);
  env.linked({detail:{conversationId:'thread',patientId:'new-patient',created:true}});
  assert.deepEqual(opened,['request']);
  await link('thread','already-linked');assert.deepEqual(opened,['request','already-linked']);
  state.clinical={};await link('thread','ignored');env.tenantId='other';
  env.linked({detail:{conversationId:'thread',patientId:'another',created:true}});
  assert.deepEqual(opened,['request','already-linked']);
});

test('el chat avisa a la Agenda cada vez que crea o confirma una cita', () => {
  assert.match(inbox, /function announceAppointmentsChanged\(\) \{\s+try \{ window\.dispatchEvent\(new CustomEvent\('smyl:appointments-changed', \{ detail: \{ source: 'inbox' \} \}\)\)/);
  // agendar directo desde el calendario del chat
  assert.match(inbox, /action: 'appointment_confirm', conversation_id: session\.id, request_id: created\.request_id \}, uuid\(\)\);\s+announceAppointmentsChanged\(\);/);
  // confirmar una solicitud pendiente
  assert.match(inbox, /requestRow\.appointment_id = data\.appointment_id;\s+announceAppointmentsChanged\(\);/);
});

test('la Agenda se marca como vieja con ese aviso y se vuelve a leer, sin reaccionar a sus propios avisos', () => {
  assert.match(schedule, /window\.addEventListener\('smyl:appointments-changed',function\(event\)\{var detail=event&&event\.detail;if\(!detail\|\|detail\.source==='agenda'\)return;state\.loaded=false;state\.reuseStatic=true;/);
  assert.match(schedule, /page&&page\.offsetParent!==null&&!state\.loading\)load\(true\)/);
  // el aviso propio de la Agenda no lleva detalle: se ignora (si no, recargaría dos veces)
  assert.match(schedule, /window\.dispatchEvent\(new CustomEvent\('smyl:appointments-changed'\)\)/);
});

test('al abrir la Agenda se comprueba al momento si hay citas más nuevas, sin esperar el sondeo de 45 s', () => {
  assert.match(schedule, /if\(route==='agenda'\)\{if\(state\.loaded\)loadBilling\(\);load\(false\);setTimeout\(checkRemoteChanges,0\);\}/);
  assert.match(schedule, /setInterval\(checkRemoteChanges,45000\)/);
});

test('web y móvil entregan lo mismo', () => {
  for (const file of ['smyl-schedule.js', 'smyl-inbox.js', 'app.html', 'sw.js']) assert.equal(read(file), read(`mobile/www/${file}`), file);
});

test('sin llave de sesión (no cargó la identidad) el chat no sigue a Agenda', async () => {
  const opened=[];
  const env={ir:()=>true,addEventListener:()=>{}};
  const state={selectedId:'thread',clinical:{thread:{linked:true,patient:{id:'p'}}},patientLinkChecked:{}};
  const fn=inbox.slice(inbox.indexOf('  function outboxScopeFor('),inbox.indexOf('  function outboxScope()'))
    +inbox.slice(inbox.indexOf('  function sessionKey()'),inbox.indexOf('  async function loadAppointmentContext('));
  const link=Function('window','state','openRequestReview',`
    var accessEpoch=1,openSequence=1,accessUser='user-a';
    const canOperate=()=>true,hasPermission=()=>true,openConversation=async()=>true,selectedConversation=()=>({});
    ${fn} return linkForAgenda;`)(env,state,id=>opened.push(id));
  await link('thread','request');
  assert.deepEqual(opened,[]);
  assert.doesNotMatch(inbox,/window\.tenantId/);
});
