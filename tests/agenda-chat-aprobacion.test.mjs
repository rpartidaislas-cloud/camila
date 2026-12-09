import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

// jsdom se busca en el proyecto o en SMYL_JSDOM_DIR (carpeta con node_modules/jsdom); sin él se omiten las pruebas de pantalla.
const require=createRequire(import.meta.url);
let JSDOM=null;
try{({JSDOM}=require(require.resolve('jsdom',{paths:[...(process.env.SMYL_JSDOM_DIR?[resolve(process.env.SMYL_JSDOM_DIR)]:[]),resolve('.')]})));}catch{}
const pantalla={skip:JSDOM?false:'Define SMYL_JSDOM_DIR (carpeta con node_modules/jsdom) para ejecutar la pantalla de Agenda.'};

const read=file=>readFileSync(new URL(file,import.meta.url),'utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const review={request_id:'request-chat',assigned_to_me:true,can_approve:true,patient_linked:true,linked_patient_id:'linked',linked_patient_name:'Persona de prueba',professional_has_whatsapp:true,professional_has_account:true,delivery_status:'sent',requires_manual_verification:true};
const issue={request_id:'request-failed',lana_conversation_id:'thread-failed',professional_id:'pro',branch_id:'branch',starts_at:'2027-12-11T21:00:00Z',reason:'provider_rejected'};

async function clinic(t,{data=review,issues=[],manage=true,fail=false}={}){
  const dom=new JSDOM('<main class="contenido"><section id="p-notificaciones"></section></main><button class="btn-noti"></button>',{url:'https://example.test/',runScripts:'outside-only'});
  const w=dom.window,doc=w.document,find=s=>doc.querySelector(s);
  t.after(()=>dom.window.close());
  const calls=[],chats=[];
  w.HTMLElement.prototype.scrollIntoView=()=>{};
  w.HTMLDialogElement.prototype.showModal=function(){this.open=true;};
  w.HTMLDialogElement.prototype.close=function(){this.open=false;this.dispatchEvent(new w.Event('close'));};
  w.tenantId='clinic';w.miRolEquipo=manage?'dueño':'equipo';w.TITULOS={};w.ir=()=>{};w.SmylInbox={open:id=>chats.push(id)};
  const rows={
    smyl_branches:[{id:'branch',name:'Centro',active:true,is_default:true,timezone:'America/Mexico_City'}],
    smyl_professionals:[{id:'pro',display_name:'Profesional de prueba',active:true}],
    smyl_services:[{id:'svc',name:'Servicio de prueba',duration_minutes:60,active:true}],
    smyl_appointment_requests:[{id:'request-chat',status:'pending',source:'assistant',preferred_branch_id:'branch',preferred_professional_id:'pro',service_id:'svc',lana_conversation_id:'thread',requester_name:'Prueba <img onerror=alert(1)>',chat_consent_at:'2026-12-08T19:00:00Z',requested_start:'2027-12-11T21:00:00Z',requested_end:'2027-12-11T22:00:00Z'}],
  };
  const chain=data=>new Proxy({then(done){return Promise.resolve(done({data}));}},{get(target,key,api){return target[key]||(()=>api);}});
  w.sb={auth:{getUser:async()=>({data:{user:{id:'user'}}})},from:table=>chain(rows[table]||[]),rpc:async(name,args)=>{
    if(name==='smyl_chat_request_reviews')return data?{data:[data]}:{error:{code:'PGRST202'}};
    if(name==='smyl_chat_confirmation_issues')return {data:issues};
    if(name==='smyl_approve_chat_request'){
      calls.push([name,args]);
      if(fail)return {error:{message:'Ese horario ya está reservado.'}};
      rows.smyl_appointment_requests=[];
      return {data:args.p_appointment_id};
    }
    if(name==='smyl_resolve_chat_confirmation'){calls.push([name,args]);issues=[];return {data:true};}
    return {data:[]};
  }};
  await tick();
  w.eval(read('../smyl-schedule.js'));
  w.eval(read('../smyl-task-center.js'));
  w.SmylSchedule.openRequests();
  await tick();
  assert.equal(find('#schedule-feedback').textContent,'');
  assert.equal(find('#schedule-panel-requests').hidden,false);
  return {w,find,calls,chats,updateReview:next=>{data=next;}};
}

test('La solicitud del chat se destaca una vez, y se confirma solo tras verificar el vínculo de ese momento',pantalla,async t=>{
  const {w,find,calls}=await clinic(t);
  assert.equal(find('#schedule-request-count').textContent,'1');
  assert.match(find('[data-stage="chat-review"]').textContent,/Para tu aprobación.*Servicio de prueba.*Profesional de prueba.*Centro.*Verifica|Para tu aprobación.*Servicio de prueba.*Profesional de prueba.*Centro.*Comprueba/);
  assert.ok(!find('[data-stage="chat-review"] img'));
  const tasks=w.SmylTaskCenter.getTasks().filter(row=>row.open==='requests');
  assert.equal(tasks.length,1);assert.equal(tasks[0].owner,'Equipo clínico');
  assert.doesNotMatch(JSON.stringify(tasks),/Persona de prueba|request-chat|thread/);
  find('[data-chat-approve]').click();
  const submit=find('.schedule-chat-approval [type=submit]'),verify=find('[name=verified]');
  assert.equal(submit.disabled,true);assert.match(find('.schedule-chat-approval').textContent,/Persona de prueba/);
  submit.click();assert.equal(calls.length,0);verify.click();assert.equal(submit.disabled,false);
  submit.click();submit.click();await tick();
  assert.equal(calls.length,1);assert.equal(calls[0][0],'smyl_approve_chat_request');
  assert.equal(calls[0][1].p_request_id,'request-chat');assert.equal(calls[0][1].p_linked_patient_id,'linked');assert.equal(calls[0][1].p_verified,true);
  assert.match(calls[0][1].p_appointment_id,/^[a-f0-9-]{36}$/);
  assert.match(find('#schedule-feedback').textContent,/quedó en cola/);
  assert.equal(find('#schedule-request-count').textContent,'');
  assert.equal(w.SmylTaskCenter.getTasks().filter(row=>row.open==='requests').length,0);
});

test('Si falta el vínculo solo se navega al chat, y un perfil sin permisos no tiene acciones',pantalla,async t=>{
  const a=await clinic(t,{data:{...review,patient_linked:false,linked_patient_id:null,professional_has_account:false,professional_has_whatsapp:false,delivery_status:'skipped'}});
  assert.match(a.find('[data-stage="chat-review"]').textContent,/Sin cuenta ni WhatsApp/);
  assert.equal(a.find('[data-chat-approve]'),null);a.find('[data-request-chat]').click();
  assert.deepEqual(a.chats,['thread']);assert.equal(a.calls.length,0);
  const b=await clinic(t,{data:{...review,can_approve:false,assigned_to_me:false},manage:false});
  assert.equal(b.find('[data-stage="chat-review"] button'),null);
  const c=await clinic(t,{data:{...review,linked_patient_name:null}});
  assert.equal(c.find('[data-chat-approve]'),null);
  const d=await clinic(t,{data:{...review,can_approve:false,patient_linked:false,linked_patient_name:null,linked_patient_id:null},manage:false});
  assert.match(d.find('[data-stage="chat-review"]').textContent,/Requiere verificación de recepción/);
  assert.equal(d.find('[data-chat-approve]'),null);
});

test('El equipo puede volver desde el chat con una ficha provisional y aprobar solo tras verificar el permiso del profesional sin usuario',pantalla,async t=>{
  const noAccount={...review,assigned_to_me:false,professional_has_account:false,professional_has_whatsapp:false,delivery_status:'skipped'};
  const {w,find,chats,calls,updateReview}=await clinic(t,{data:{...noAccount,patient_linked:false,can_approve:false,linked_patient_id:null,linked_patient_name:null}});
  assert.equal(find('[data-chat-approve]'),null);
  w.SmylInbox.linkForAgenda=(conversationId,requestId)=>chats.push([conversationId,requestId]);
  find('[data-request-chat]').click();
  assert.deepEqual(chats,[['thread','request-chat']]);
  updateReview({...noAccount,linked_patient_id:'provisional',linked_patient_name:'Ficha provisional'});
  w.SmylSchedule.openRequests('request-chat');await tick();
  assert.match(find('[data-stage="chat-review"]').textContent,/Sin cuenta ni WhatsApp/);
  find('[data-chat-approve]').click();
  assert.match(find('.schedule-chat-approval').textContent,/Ficha provisional/);
  assert.match(find('.schedule-chat-approval label').textContent,/el profesional me confirmó/);
  const submit=find('.schedule-chat-approval [type=submit]');
  assert.equal(submit.disabled,true);
  find('[name=verified]').click();submit.click();await tick();
  assert.equal(calls.length,1);assert.equal(calls[0][1].p_linked_patient_id,'provisional');
  assert.equal(find('[data-chat-approve]'),null);
});

test('Sin el nuevo servicio se conserva el flujo anterior y no se cae Agenda',pantalla,async t=>{
  const {find}=await clinic(t,{data:null});
  assert.ok(find('[data-request-chat]'));assert.equal(find('[data-chat-approve]'),null);
});

test('Si el horario se ocupó no se muestra éxito y se conserva la misma clave al reintentar',pantalla,async t=>{
  const {find,calls}=await clinic(t,{data:{...review,assigned_to_me:false},fail:true});
  find('[data-chat-approve]').click();
  assert.match(find('.schedule-chat-approval label').textContent,/el profesional me confirmó/);
  for(let i=0;i<2;i++){
    find('[name=verified]').click();find('.schedule-chat-approval [type=submit]').click();await tick();
    assert.match(find('[data-dialog-error]').textContent,/ya no está disponible/);
    assert.equal(find('#schedule-dialog').open,true);assert.equal(find('[name=verified]').checked,false);
  }
  assert.equal(calls.length,2);assert.equal(calls[0][1].p_appointment_id,calls[1][1].p_appointment_id);
});

test('Cuando falla WhatsApp se requiere constancia humana para quitar la alerta, sin otra reserva',pantalla,async t=>{
  const {find,w,chats,calls}=await clinic(t,{issues:[issue]});
  assert.equal(find('#schedule-request-count').textContent,'2');
  find('[data-stage="chat-issue"] [data-request-chat]').click();assert.deepEqual(chats,['thread-failed']);
  w.confirm=()=>false;find('[data-chat-resolve]').click();assert.equal(calls.length,0);
  w.confirm=()=>true;find('[data-chat-resolve]').click();await tick();
  assert.equal(calls.length,1);assert.equal(calls[0][0],'smyl_resolve_chat_confirmation');assert.equal(calls[0][1].p_request_id,'request-failed');
  assert.equal(find('[data-chat-resolve]'),null);
  assert.equal(find('#schedule-request-count').textContent,'1');
});

test('Los recursos actualizados de agenda, campana y catálogo se distribuyen en web y móvil',()=>{
  for(const [file,min] of [['smyl-schedule.js',77],['smyl-schedule.css',43],['smyl-task-center.js',11],['smyl-template-catalog.js',13],['smyl-inbox.js',112]]){
    for(const manifest of ['app.html','sw.js'])assertAssetVersionAtLeast(read('../'+manifest),file,min);
    assert.equal(read('../'+file),read('../mobile/www/'+file));
  }
});
