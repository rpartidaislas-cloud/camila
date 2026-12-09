import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID as uid } from 'node:crypto';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { manejar,hmacHex } from '../supabase/functions/_shared/lana-scheduling-core.mjs';
import { authenticatedCron,runNotices } from '../supabase/functions/_shared/chat-appointment-notices.mjs';

// PGlite se busca en el proyecto o en SMYL_PGLITE_DIR (se omite si no está; falla con SMYL_REQUIRE_PGLITE=1).
async function loadPglite(){
  try{return await import('@electric-sql/pglite');}catch(e){}
  const dir=process.env.SMYL_PGLITE_DIR;
  if(!dir)return null;
  try{return await import(pathToFileURL(createRequire(path.join(dir,'noop.js')).resolve('@electric-sql/pglite')).href);}catch(e){return null;}
}
const pglite=await loadPglite();
if(!pglite&&process.env.SMYL_REQUIRE_PGLITE==='1')throw new Error('SMYL_REQUIRE_PGLITE=1 pero @electric-sql/pglite no está disponible.');
const PGlite=pglite&&pglite.PGlite;
const skip=pglite?false:'Instala @electric-sql/pglite o define SMYL_PGLITE_DIR para correr esta prueba.';

const read = f=>readFileSync(new URL(f, import.meta.url),'utf8');
const migration = f=>read('../supabase/migrations/'+f+'.sql');
const procedure = (file,name)=>{
  const sql=migration(file);
  const i=sql.indexOf('create or replace function public.'+name+'(');
  assert.ok(i>=0,name);
  return sql.slice(i,sql.indexOf('$$;',i)+3);
};

test('WhatsApp firmado → SQL de agenda → revisión humana → aviso único al chat vinculado', {skip}, async t=>{
  const db=new PGlite();
  t.after(()=>db.close());
  const run=async (sql,...args)=>(await db.query(sql,args)).rows;
  const scalar=async (...args)=>Object.values((await run(...args))[0])[0];
  const config=(key,val)=>scalar('select set_config($1,$2,false)',key,val);
  const [clinic,lana,conv,proChat,offer,patient,service,branch,doctor,room,appointment]=Array.from({length:11},uid);
  const start=new Date(); start.setUTCDate(start.getUTCDate()+5);start.setUTCHours(15,0,0,0);
  const end=new Date(+start+3600000);
  const secret=uid();
  await db.exec(read('./fixtures/chat-request-approval.sql'));
  const base='20261217100000_smyl_tenant_suspension_block';
  for(const [file,name] of [
    [base,'smyl_inbox_available_slots_v2'],
    ['20261022120000_smyl_appointment_extra_time','smyl_validate_service_appointment_slot'],
    ['20261015123000_smyl_assistant_slot_selection','smyl_assistant_create_appointment_request'],
    ['20261128100000_smyl_ai_scheduling_request','smyl_ai_scheduling_create_request'],
    [base,'smyl_inbox_confirm_appointment_request'],
  ]) await db.exec(procedure(file,name));
  const sql=migration('20270128100000_smyl_chat_request_approval');
  await db.exec(sql);
  await db.exec(sql);
  await config('test.tenant',clinic);await config('test.actor',clinic);
  await config('test.branch',branch);await config('test.permissions','allowed');
  await run('insert into camila_tenants(id,config) values($1,$2)',clinic,{integraciones:{lana:{estado:'conectada',lana_tenant_id:lana}}});
  await run("insert into smyl_ai_scheduling_settings values($1,'request',1)",clinic);
  await run('insert into smyl_ai_scheduling_services values($1,$2)',clinic,service);
  await run("insert into smyl_services values($1,$2,'Servicio A',60,true,0,0)",clinic,service);
  await run("insert into smyl_professionals values($1,$2,$3,'Dra. Ejemplo',true,'General')",clinic,doctor,clinic);
  await run('insert into smyl_professional_services values($1,$2,$3)',clinic,doctor,service);
  await run('insert into smyl_professional_branches values($1,$2,$3)',clinic,doctor,branch);
  await run("insert into smyl_branches values($1,$2,'Centro','UTC',true)",clinic,branch);
  await run("insert into smyl_rooms values($1,$2,$3,'A',true)",clinic,room,branch);
  await run("insert into smyl_clinic_hours select $1,$2,i,'08:00','18:00',true from generate_series(0,6) i",clinic,branch);
  await run("insert into smyl_professional_hours select $1,$2,$3,i,'08:00','18:00',true from generate_series(0,6) i",clinic,doctor,branch);
  await run("insert into camila_pacientes values($1,$2,'Contacto','Provisional')",clinic,patient);
  await run("insert into camila_lana_handoffs values($1,$2,$3,'whatsapp','created_contact')",clinic,conv,patient);
  await run('insert into smyl_professional_whatsapp_links values ($1,$2,$3,true,now())',clinic,doctor,proChat);
  const option={service_id:service,branch_id:branch,professional_id:doctor,starts_at:start.toISOString(),ends_at:end.toISOString(),
    local_label:'Día de prueba a las 15:00',service_name:'Servicio A',branch_name:'Centro',professional_name:'Dra. Ejemplo'};
  await run("insert into smyl_assistant_slot_offers(tenant_id,lana_tenant_id,lana_conversation_id,offer_key,service_id,slots,expires_at) values($1,$2,$3,$4,$5,$6,now()+interval '30 minutes')",clinic,lana,conv,offer,service,JSON.stringify([{},option]));
  const worker=(action,data)=>scalar('select smyl_chat_notice_worker($1,$2)',action,data);
  const createRequest=q=>{
    assert.equal(q.channel,'whatsapp');
    return scalar('select smyl_whatsapp_create_request($1,$2,$3,$4,$5,$6,$7,true,$8)',q.tenantId,q.lanaTenantId,q.conversationId,q.offerKey,q.optionIndex,q.name,q.contact,q.privacyNoticeVersion);
  };
  const signed=async (over={},make=createRequest)=>{
    const now=new Date(),raw=JSON.stringify({contract_version:1,tenant_id:clinic,lana_tenant_id:lana,conversation_id:conv,action:'request',
      channel:'whatsapp',option_index:2,offer_key:offer,name:'Prueba Local',contact:'+525500000000',privacy_consent:true,
      privacy_notice_version:'chat-appointment-v1',occurred_at:now.toISOString(),...over});
    return manejar({raw,signature:'sha256='+await hmacHex(secret,raw),now,secret,
      deps:{allow:async()=>true,settings:async()=>({level:'request'}),lanaTenantMatches:async()=>true,createRequest:make,
        log:async e=>{ if(e.status==='error' && e.detail.message)throw new Error(e.detail.message); }}});
  };
  await t.test('Sin consentimiento, clave o recibo no hay acuse',async()=>{
    assert.equal((await signed({privacy_consent:false})).status,400);
    assert.equal((await signed({offer_key:null})).status,400);
    assert.equal((await signed({conversation_id:uid()})).status,404);
    assert.equal((await signed({},async()=>({status:'pending'}))).status,502);
    assert.equal(await scalar('select count(*)::int from smyl_appointment_requests'),0);
    await run("update smyl_assistant_slot_offers set expires_at=now()-interval '1 second'");
    assert.equal((await signed()).status,410);
    await run("update smyl_assistant_slot_offers set expires_at=now()+interval '30 minutes'");
  });
  let id;
  const approve=(key=appointment,verified=true,pid=patient)=>scalar('select smyl_approve_chat_request($1,$2,$3,$4)',id,key,verified,pid);
  const sent=[];
  const send=async (tenant,to,key,body)=>{sent.push({tenant,to,key,body});return {response:{ok:true},body:{ok:true,provider_id:uid()}}};
  await t.test('La oferta 2 queda por aprobar una sola vez, sin reservar cita definitiva',async()=>{
    const result=await signed();
    assert.equal(result.status,200,JSON.stringify(result.body));
    assert.equal(result.body.status,'created',JSON.stringify(result.body)); id=result.body.request.id;
    assert.equal((await signed()).body.status,'duplicate');
    assert.equal(await scalar("select count(*)::int from smyl_appointment_requests where status='pending'"),1);
    assert.equal(await scalar('select count(*)::int from smyl_appointments'),0);
    const [review]=await run('select * from smyl_chat_request_reviews()');
    assert.equal(review.request_id,id);assert.ok(review.can_approve && review.assigned_to_me && review.requires_manual_verification);
    assert.equal(review.linked_patient_id,patient);
    assert.deepEqual(await runNotices({worker,send}),{sent:1});
    assert.equal(sent[0].to,proChat);assert.equal(sent[0].body.expected_phone,null);assert.doesNotMatch(JSON.stringify(sent),/Prueba Local|Servicio A|525500/);
    assert.deepEqual(await runNotices({worker,send}),{});
  });
  await t.test('Bloqueo de otras sesiones, sedes, vínculos y confirmación directa sin revisión',async()=>{
    await config('test.branch',uid()); assert.deepEqual(await run('select * from smyl_chat_request_reviews()'),[]);
    await assert.rejects(approve());await config('test.branch',branch);
    await config('test.permissions','denied');await assert.rejects(approve());await config('test.permissions','allowed');
    await assert.rejects(approve(appointment,false));await assert.rejects(approve(appointment,true,uid()));
    await assert.rejects(run("update smyl_appointment_requests set status='accepted'"),/Por aprobar/);
    await assert.rejects(run("update smyl_appointment_requests set requested_start=requested_start+interval '1 hour'"),/Por aprobar/);
    await assert.rejects(run('insert into smyl_appointment_negotiations values($1,$2)',clinic,id),/Por aprobar/);
    await run('insert into smyl_appointment_negotiations values($1,$2)',clinic,uid());
    await run("insert into smyl_schedule_blocks values($1,$2,$3,$4,$5,$6,true)",clinic,doctor,branch,room,start,end);
    await assert.rejects(approve(),/bloqueado/);
    assert.equal(await scalar("select count(*)::int from smyl_chat_request_notices where kind='patient'"),0);
    await run('delete from smyl_schedule_blocks');
  });
  await t.test('Aprobación idempotente, rechazo de claves cruzadas y verificación antes del envío',async()=>{
    assert.equal(await approve(),appointment);assert.equal(await approve(),appointment);
    await assert.rejects(approve(uid()));
    assert.equal(await scalar("select count(*)::int from smyl_appointments where status='confirmed'"),1);
    assert.equal((await signed()).status,409);
    const [claim]=await worker('claim',{});assert.deepEqual(await worker('claim',{}),[]);
    assert.equal(await worker('prepare',{...claim,claim_id:uid()}),null);
    await run("update smyl_chat_request_notices set available_at=now()-interval '1 second' where kind='patient'");
    assert.deepEqual(await runNotices({worker,send}),{sent:1});
    assert.equal(sent[1].to,conv);assert.equal(sent[1].body.expected_phone,'+525500000000');
    assert.equal(sent[1].body.kind,'patient');assert.equal(sent[1].key,claim.id);
    assert.deepEqual(await runNotices({worker,send}),{});
    assert.equal(sent.length,2);
  });
  await t.test('Una cita movida no produce un aviso obsoleto, envío dudoso pasa a seguimiento manual',async()=>{
    await run("update smyl_chat_request_notices set status='pending',available_at=now() where kind='patient'");
    await run("update smyl_appointments set starts_at=starts_at+interval '1 hour'");
    assert.deepEqual(await runNotices({worker,send}),{skipped:1});
    assert.equal(sent.length,2);
    await run("update smyl_appointments set starts_at=starts_at-interval '1 hour'");
    await run("update smyl_chat_request_notices set status='pending',available_at=now() where kind='patient'");
    const uncertain=async()=>({response:{ok:false},body:{code:'send_unknown'}});
    assert.deepEqual(await runNotices({worker,send:uncertain}),{failed:1});
    assert.equal(await scalar('select request_id from smyl_chat_confirmation_issues()'),id);
    assert.ok(await scalar('select smyl_resolve_chat_confirmation($1)',id));
    assert.deepEqual(await run('select * from smyl_chat_confirmation_issues()'),[]);
  });
});
test('El programador no admite llamadas sin clave',()=>{
  assert.equal(authenticatedCron(null,''),false);assert.equal(authenticatedCron('x','x'),false);
  const s=uid();assert.equal(authenticatedCron(s,s),true);assert.equal(authenticatedCron(s,uid()),false);
});
