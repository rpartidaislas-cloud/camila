import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
let JSDOM;
try { ({JSDOM} = createRequire(import.meta.url)('jsdom')); }
catch {
  try { ({JSDOM} = createRequire(path.join(process.env.SMYL_JSDOM_DIR || path.resolve(root,'../../.tmp/assistant-ui-tools'),'loader.cjs'))('jsdom')); }
  catch (err) { if (process.env.SMYL_REQUIRE_DOM === '1') throw err; }
}
const domOnly = {skip:!JSDOM};
const script = readFileSync(path.join(root,'smyl-aftercare.js'),'utf8');
const wait = () => new Promise(resolve=>setTimeout(resolve,10));
const follow = '¿Cómo te sientes después de tu consulta? Responde con una opción. 1. Me siento bien 2. Tengo molestias 3. Quiero hablar con el doctor';
function init(t, changes={}) {
  const dom = new JSDOM('<body><main></main></body>',{runScripts:'outside-only'});
  const w = dom.window, d = w.document;
  w.tenantId = 'clinic';
  w.confirm = ()=>true;
  t.after(()=>w.close());
  w.eval(script);
  const calls = [], jobs = [];
  const protocol = {service_name:'Tratamiento de prueba',service_id:'service',instructions:'Indicaciones revisadas por la clínica.',
    enabled:true,revision:4,asset:'clinic/archivo.mp4',followup_hours:24,followup_template_id:'t',followup_template_name:'seguimiento',followup_template_body:follow};
  let current = true;
  const data = {protocols:[protocol],consent:true,linked:true,can_send:true,jobs,suggested_service_id:'service',...changes};
  const db = {
    functions:{async invoke(name,{body}) {
      assert.equal(name,'lana-aftercare'); assert.equal(body.action,'templates'); assert.equal(body.tenant_id,'clinic');
      return {data:{templates:[{id:'t',name:'seguimiento',body:follow},{id:'other',name:'documentos',body:'Otro texto'}]}};
    }},
    async rpc(name,{p_action:action,p_data:o}) {
      if (name==='smyl_aftercare_trial') {
        assert.equal(action,undefined); assert.equal(JSON.stringify(o),JSON.stringify({tenant_id:'clinic',service_id:'service'}));
        calls.push({action:'trial',...o});
        return data.trialError ? {error:data.trialError} : {data:{code:'7988F4',expires_at:'2026-01-01T12:30:00Z',service_name:protocol.service_name}};
      }
      assert.equal(name,'smyl_aftercare'); assert.equal(o.tenant_id,'clinic');
      calls.push({action,...o});
      if (action==='list') return {data:{protocols:data.protocols,branches:[{id:'office',name:'Sucursal de prueba'}],professionals:[{id:'doctor',name:'Profesional de prueba'}]}};
      if (action==='save') return {data:{protocol:{...o,revision:1}}};
      if (action==='note') return {data};
      if (action==='enqueue') {
        for (const kind of ['instructions','followup']) if (o[kind]) jobs.push({kind,id:kind,service_id:o.service_id,service_name:protocol.service_name,status:'queued'});
        return {data:{jobs}};
      }
      if (action==='cancel') jobs.find(j=>j.id===o.job_id).status='cancelled';
      if (action==='resolve') jobs.find(j=>j.id===o.job_id).resolved_at='2026-01-01T12:00:00Z';
      return {data:{ok:true}};
    }
  };
  const env = {clinic:'clinic',patient:'patient',note:{id:'note',status:'signed',tenant_id:'clinic',patient_id:'patient'},db,
    name:'Paciente de prueba',current:()=>current,services:[{id:'service',name:protocol.service_name}],files:[{path:protocol.asset,mime:'video/mp4'},{path:'clinic/voz.m4a',mime:'audio/mp4'}]};
  const q = selector=>d.querySelector(selector);
  const button = text=>Array.from(d.querySelectorAll('button')).find(b=>b.textContent === text);
  const input = name=>q('[name="'+name+'"]');
  const change = (node,value)=>{node.value=value;node.dispatchEvent(new w.Event('input',{bubbles:true}));node.dispatchEvent(new w.Event('change',{bubbles:true}));};
  const open = ()=>w.SmylAftercare.openNote(env);
  const admin = ()=>w.SmylAftercare.mountSettings(q('main'),env);
  return {q,button,change,input,calls,w,d,data,jobs,env,open,admin,leave:()=>{current=false;}};
}
test('signed-note aftercare requires tenant, patient, signature, channel, consent and professional approval',domOnly,async t=>{
  for (const props of [{can_send:false},{linked:false},{consent:false},{protocols:[]}]) {
    const f=init(t,props);
    f.env.note.status='draft'; f.open(); assert.equal(f.q('dialog'),null);
    f.env.note.status='signed'; f.env.note.patient_id='elsewhere'; f.open(); assert.equal(f.q('dialog'),null);
    f.env.note.patient_id='patient'; f.open(); await wait();
    assert.equal(f.input('instructions'),null); assert.equal(f.calls.length,1);
    f.button('Cerrar').click();
  }
});
test('aftercare is opt-in, previews fallbacks, drops authorization on edits, schedules once and allows cancellation and resolution',domOnly,async t=>{
  const f=init(t); f.open(); await wait();
  const submit=f.button('Programar en WhatsApp');
  const check=name=>f.input(name).click();
  for (const name of ['instructions','include_media','followup','confirmed']) assert.equal(f.input(name).checked,false);
  assert.equal(submit.disabled,true); check('instructions'); check('include_media'); check('followup');
  assert.match(f.q('.ac-fallback').textContent,/seguimiento/); check('confirmed'); assert.equal(submit.disabled,false);
  f.change(f.q('textarea'),'Indicaciones personalizadas'); assert.equal(submit.disabled,true);
  assert.match(f.q('.ac-fallback').textContent,/sin sustituir tu texto/);
  check('confirmed'); submit.click(); submit.click(); await wait();
  assert.deepEqual(f.calls.filter(c=>c.action==='enqueue'),[{action:'enqueue',tenant_id:'clinic',note_id:'note',service_id:'service',
    revision:4,confirmed:true,instructions:true,followup:true,include_media:true,text:'Indicaciones personalizadas'}]);
  assert.equal(f.input('instructions'),null);assert.equal(f.jobs.length,2);
  f.button('Cancelar envío').click(); await wait();assert.equal(f.jobs[0].status,'cancelled');
  f.jobs[1].status='sent'; f.jobs[1].answer='discomfort'; f.button('Actualizar').click(); await wait();
  assert.match(f.q('.ac-answer').textContent,/Tengo molestias/);
  f.button('Marcar como atendido').click(); await wait(); assert.ok(f.jobs[1].resolved_at);
  assert.match(f.q('.ac-answer').textContent,/Atendido/);
});
test('stale patient may not enqueue, no implicit opt in on a new treatment, never render unsafe content',domOnly,async t=>{
  const f=init(t); f.data.protocols[0].instructions='<script>alert(1)</script>'; f.open(); await wait();
  f.input('instructions').click(); f.input('confirmed').click(); f.leave();
  f.button('Programar en WhatsApp').click(); await wait();
  assert.equal(f.q('script'),null); assert.equal(f.calls.some(c=>c.action==='enqueue'),false);
});
test('failure keeps the clinical note intact, requires review again and does not claim success',domOnly,async t=>{
  const f=init(t); const base=f.env.db.rpc;
  f.env.db.rpc=(name,p)=>p.p_action==='enqueue'?Promise.resolve({error:{code:'42501'}}):base(name,p);
  f.open(); await wait(); f.input('followup').click(); f.input('confirmed').click(); f.button('Programar en WhatsApp').click(); await wait();
  assert.equal(f.input('confirmed').checked,false); assert.equal(f.q('[role=status]').dataset.warn,'true'); assert.equal(f.jobs.length,0);
});
test('owner configures a scoped protocol, explicit review and WhatsApp template outside 24 h',domOnly,async t=>{
  const f=init(t,{protocols:[]}); const controller=f.admin(); f.button('Configurar').click(); await wait();
  f.button('Nuevo protocolo').click(); assert.equal(f.input('enabled').checked,false);
  let [service,media,branch,doctor]=f.d.querySelectorAll('select');
  f.change(service,'service'); f.change(f.q('textarea'),'Texto revisado');
  assert.equal(Array.from(media.options).some(o=>o.value.endsWith('m4a')),false);
  f.change(media,'clinic/archivo.mp4'); f.change(branch,'office'); f.change(doctor,'doctor');
  f.input('enabled').click(); const save=f.button('Guardar protocolo');assert.equal(save.disabled,true);
  const templates=f.d.querySelectorAll('details')[2]; templates.open=true; await wait();
  const opts=templates.querySelectorAll('select'); assert.deepEqual(Array.from(opts[1].options,o=>o.value),['','t']);
  f.change(opts[1],'t'); f.input('approved').click(); assert.equal(save.disabled,false);
  f.change(f.q('input[type=number]'),'199');assert.equal(save.disabled,true);assert.equal(f.input('approved').checked,false);
  f.change(f.q('input[type=number]'),'24');f.input('approved').click();save.click();await wait();
  const data=f.calls.find(c=>c.action==='save');
  assert.equal(data.followup_template_id,'t');assert.equal(data.followup_template_body,follow);
  assert.equal(data.branch_id,'office');assert.equal(data.professional_id,'doctor');assert.equal(data.revision,0);
  controller.dispose();assert.equal(f.q('dialog'),null);
});
test('unknown sends require review, cannot be reenqueued, and previously blocked attempts can be resolved',domOnly,async t=>{
  const f=init(t); f.jobs.push({id:'x',service_name:'Prueba',service_id:'service',kind:'followup',status:'unknown'});
  f.open();await wait();assert.equal(f.input('followup'),null);assert.ok(f.button('Marcar como atendido'));
  f.button('Marcar como atendido').click();await wait();assert.ok(f.jobs[0].resolved_at);assert.equal(f.input('followup'),null);
  f.jobs[0].status='blocked';f.jobs[0].resolved_at=null;f.button('Actualizar').click();await wait();
  assert.ok(f.button('Marcar como atendido'));assert.ok(f.input('followup'));
});

test('el ensayo por WhatsApp muestra un código de un solo uso y explica que no toca pacientes',domOnly,async t=>{
  const f=init(t); f.admin(); f.button('Configurar').click(); await wait();
  f.q('[aria-label="Probar por WhatsApp Tratamiento de prueba"]').click(); await wait();
  assert.deepEqual(f.calls.at(-1),{action:'trial',tenant_id:'clinic',service_id:'service'});
  assert.equal(f.q('.ac-code').textContent,'PRUEBA 7988F4');
  assert.match(f.q('.ac-body').textContent,/una sola vez/);
  assert.match(f.q('.ac-body').textContent,/no se envía nada a pacientes ni se registra en ningún expediente/);
  f.button('Volver').click();
  assert.ok(f.button('Nuevo protocolo'),'regresa a la lista');
  const g=init(t,{trialError:{code:'P0001',message:'Generaste muchos códigos de prueba en la última hora. Espera un poco antes de generar otro.'}});
  g.admin(); g.button('Configurar').click(); await wait();
  g.q('[aria-label="Probar por WhatsApp Tratamiento de prueba"]').click(); await wait();
  assert.equal(g.q('.ac-code'),null);
  assert.match(g.q('.ac-notice').textContent,/muchos códigos/);
});
