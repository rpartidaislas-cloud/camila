import { test } from 'node:test';
import { createHmac } from 'node:crypto';
import assert from 'node:assert/strict';
import { handleMedia } from '../supabase/functions/_shared/lana-auto-media-core.mjs';

const secret = 'fixture-only-strong-signature-key-123456';
const uuid = n => String(n).repeat(8) + '-1234-4123-8345-123456789abc';
const now = Date.parse('2026-12-06T17:10:00Z');
const base = { version: 1, tenant_id: uuid(1), lana_tenant_id: uuid(2), conversation_id: uuid(3), at: now };
const request = { ...base, action:'claim', event_id:'a'.repeat(64), channel:'whatsapp',
  received_at: now - 5000, message:'Me interesan las carillas\n¿Me envías un video?' };
const row = { status:'claimed', claim_id:uuid(4), asset:uuid(1)+'/'+uuid(5)+'~carillas.mp4', kind:'video', reply_text:'Ejemplo de la clínica.' };
function run(body = request, options = {}) {
  const raw = JSON.stringify(body);
  const signature = 'sha256='+createHmac('sha256',secret).update('smyl-auto-media:v1\n'+raw).digest('hex');
  const calls = [];
  return handleMedia({ secret, now, raw, signature,
    rpc: async (name, args) => {
      calls.push({ name, args });
      if(name==='smyl_claim_auto_media') return options.row || row;
      if(name==='smyl_check_auto_media') return options.allowed ?? true;
      return {status:args.p_status};
    },
    sign: async (key,seconds) => { calls.push({ name:'sign', key, seconds });return 'https://signed.invalid/example'; },
    ...options
  }).then(result=>({ ...result, calls }));
}
test('unsigned, stale, malformed, wrong-purpose and replayed out-of-window requests fail before the database', async () => {
  const alt = 'sha256='+createHmac('sha256',secret).update(JSON.stringify(request)).digest('hex');
  for (const options of [{signature:''},{signature:alt},{secret:'short'},{raw:'{}'}, {raw:'x'.repeat(8200)}]) {
    const result = await run(request,options);
    assert.ok(result.status>=400);assert.equal(result.calls.length,0);
  }
  for(const extra of [{at:now-61000},{version:2},{channel:'email'},{conversation_id:''},{tenant_id:'clinic'},{received_at:now-86400000},{event_id:'raw phone'}]) {
    const result=await run({...request,...extra});
    assert.equal(result.status,400);assert.equal(result.calls.length,0);
  }
});
test('only a current claim can sign a single approved asset in the private clinic folder', async () => {
  const result=await run();
  assert.equal(result.status,200);assert.equal(result.body.text,row.reply_text);
  assert.deepEqual(result.calls.map(c=>c.name),['smyl_claim_auto_media','smyl_check_auto_media','sign']);
  assert.equal(result.calls[2].seconds,120);assert.equal(result.calls[2].key,row.asset);
  assert.equal(result.calls[0].args.p_lana_tenant_id,uuid(2));
  assert.equal(Object.hasOwn(result.body,'asset'),false);
  for (const patch of [{asset:row.asset.replace(uuid(1),uuid(9))},{asset:row.asset+'/other'},{kind:'audio'},{kind:'image'},{reply_text:''}]) {
    const invalid=await run(request,{row:{...row,...patch}});
    assert.equal(invalid.calls.some(c=>c.name==='sign'),false);
    assert.equal(invalid.calls.at(-1).args.p_status,'failed');
  }
  const revoked=await run(request,{allowed:false});
  assert.equal(revoked.calls.at(-1).args.p_status,'cancelled');assert.equal(revoked.body.url,undefined);
});
test('private uploads using the Storage-compatible separator are signed without widening the folder scope',async()=>{
  for (const [kind, ext] of [['image','png'],['video','mp4']]) {
    const asset=uuid(1)+'/'+uuid(5)+'--prueba-de-carillas.'+ext;
    const good=await run(request,{row:{...row,asset,kind}});
    assert.equal(good.calls.at(-1).key,asset);
    for (const path of [asset.replace('--','-'),asset.replace('--','--../'),asset.replace(uuid(1),uuid(8))]) {
      const bad=await run(request,{row:{...row,asset:path,kind}});
      assert.ok(!bad.calls.some(c=>c.name==='sign'));
    }
  }
});
test('no-match, repeat, ambiguity and duplicate cannot mint an attachment link',async()=>{
  for(const status of ['none','ambiguous','repeat','duplicate']) {
    const result=await run(request,{row:{status}});
    assert.deepEqual(result.body,{ok:true,status});assert.equal(result.calls.length,1);
  }
});
test('check and finish bind tenant, link and conversation, and require provider proof of acceptance',async()=>{
  const data={...base,claim_id:uuid(4)};
  const r=await run({...data,action:'check'});
  assert.equal(r.body.allowed,true);assert.equal(r.calls[0].args.p_conversation_id,uuid(3));
  for(const extra of [{status:'accepted'},{status:'unknown',provider_id:'x'},{status:'invalid'}]) {
    assert.equal((await run({...data,action:'finish',...extra})).status,400);
  }
  const a=await run({...data,action:'finish',status:'accepted',provider_id:'wamid.example'});
  assert.equal(a.calls[0].args.p_provider_id,'wamid.example');assert.equal(a.body.status,'accepted');
});
test('internal failures never disclose patient text, private URLs or error details',async()=>{
  for(const arg of ['rpc','sign']){
    const result=await run(request,{[arg]:async()=>{throw Error('private data');}});
    assert.equal(result.status,503);assert.deepEqual(result.body,{ok:false});
  }
});

test('gallery menus only expose known categories and formats and cannot sign files',async()=>{
  const choices=['image:overview','video:procedure','image:results','image:types','video:care'];
  const menu=await run(request,{row:{status:'menu',choices,extra:'private',asset:row.asset}});
  assert.deepEqual(menu.body,{ok:true,status:'menu',choices});
  assert.equal(menu.calls.length,1);
  for(const item of [[],['image:x'],['image:results',null],['https://example.invalid/auth'],[{}],Array(11).fill('image:overview')]){
    assert.equal((await run(request,{row:{status:'menu',choices:item}})).status,409);
  }
  assert.deepEqual((await run(request,{row:{status:'exhausted'}})).body,{ok:true,status:'exhausted'});
});
