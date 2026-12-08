import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomUUID} from 'node:crypto';
import {acceptReply,approvedTemplates,deliverOne,dispatchDue} from '../supabase/functions/_shared/lana-aftercare-core.mjs';
const fixture=()=>({status:'ready',tenant_id:randomUUID(),conversation_id:randomUUID(),job_id:randomUUID(),kind:'followup',text:'Seguimiento ficticio',expected_phone:'520000000000',template_id:randomUUID(),template_body:'Seguimiento de prueba'});
test('catalog only includes approved static utility templates',()=>{
  const valid={id:randomUUID(),name:'seguimiento',language:'es_MX',variable_count:0,header_type:'NONE',body:'Ejemplo'};
  assert.deepEqual(approvedTemplates([valid,...[{header_type:'IMAGE'},{body:'Hola {{1}}'},{category:'MARKETING'},{variable_count:1},{status:'REJECTED'}].map(o=>({...valid,...o}))]),[{id:valid.id,name:valid.name,language:valid.language,body:valid.body}]);
});
test('only a recent signed reply for the aftercare domain can reach storage',async()=>{
  const now=Date.now(),secret=randomUUID();
  const msg={version:1,at:now,action:'reply',job_id:randomUUID(),tenant_id:randomUUID(),lana_tenant_id:randomUUID(),conversation_id:randomUUID(),event_id:'1'.repeat(64),answer:'contact',text:'never store this'};
  const raw=JSON.stringify(msg);
  const mac=(str,domain='smyl-aftercare:v1')=>'sha256='+createHmac('sha256',secret).update(domain+'\n'+str).digest('hex');
  let count=0;
  const worker=async (action,b)=>{count++;assert.equal(action,'reply');assert(!('text' in b));assert.equal(b.answer,'contact');return {status:'recorded'};};
  assert.equal(await acceptReply(raw,mac(raw),secret,worker,now),200);
  assert.equal(await acceptReply(raw,mac(raw,'smyl-auto-media:v1'),secret,worker,now),401);
  assert.equal(await acceptReply(raw,mac(raw),secret,worker,now+62000),400);
  assert.equal(await acceptReply(raw+' ',mac(raw),secret,worker,now),401);
  const other=JSON.stringify({...msg,answer:'diagnose'});
  assert.equal(await acceptReply(other,mac(other),secret,worker,now),400);
  assert.equal(count,1);
});
test('definitive block and provider uncertainty have separate terminal states',async()=>{
  for(const [remote,status] of [
    [{response:{ok:false},body:{ok:false,code:'whatsapp_template_required'}},'blocked'],
    [{response:{ok:false},body:{ok:false,code:'conversation_paused'}},'blocked'],
    [{response:{ok:false},body:{ok:false,code:'send_unknown'}},'unknown'],
    [{response:{ok:true},body:{ok:true,mode:'template'}},'unknown'],
    [{response:{ok:true},body:{ok:true,provider_id:'example',mode:'template',media_sent:false}},'sent'],
    [null,'unknown']
  ]) {
    const j=fixture();let hits=0,final;
    const worker=async (action,data)=>action==='finish'?(final=data):j;
    assert.equal(await deliverOne({worker,send:async req=>{hits++;assert.equal(req.job_id,j.job_id);assert.equal(req.body.template_body,j.template_body);if(!remote)throw Error('network');return remote;}}),status);
    assert.equal(hits,1);assert.equal(final.status,status);
  }
});
test('a new destination, missing consent or a foreign asset cannot receive a signed URL or dispatch',async()=>{
  for(const change of [{expected_phone:'520000000001'},{status:'blocked'},{asset:'wrong/a.png'}]) {
    const row=fixture();let sent=0,signed=0;
    if(change.asset)row.asset=change.asset;
    const worker=async (action,data)=>action==='finish'?data:action==='check'?{...row,...change}:row;
    assert.equal(await deliverOne({worker,sign:()=>{signed++;},send:()=>{sent++;}}),'blocked');assert.equal(sent,0);assert.equal(signed,0);
  }
});
test('job runner consumes a bounded batch and leaves an empty clinic untouched',async()=>{
  let hits=0;const r=await dispatchDue({worker:async()=>({status:'empty'}),send:()=>{hits++;}});
  assert.equal(r.empty,4);assert.equal(hits,0);
});
