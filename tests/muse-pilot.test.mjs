import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHmac} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {hash,token,validateAction,chatDto,messageDto,verifyWebhook} from '../supabase/functions/_shared/muse-core.mjs';
const base=createRequire(import.meta.url);
// Busca el módulo en SMYL_PGLITE_DIR, luego en el propio repositorio y al final en la ruta anterior (carpeta hermana).
const searchPaths=[...(process.env.SMYL_PGLITE_DIR?[path.resolve(process.env.SMYL_PGLITE_DIR)]:[]),fileURLToPath(new URL('../',import.meta.url)),path.resolve('../promodesk-calendar-voice/node_modules')];
function load(name){
  for(const dir of searchPaths){try{return base(base.resolve(name,{paths:[dir]}));}catch(e){if(e.code!=='MODULE_NOT_FOUND')throw e;}}
  // Sin la dependencia la suite se omite, como las demás pruebas con PGlite o Chromium; con SMYL_REQUIRE_PGLITE=1 falla.
  if(process.env.SMYL_REQUIRE_PGLITE==='1')throw new Error('No se encontró '+name+' (probado: '+searchPaths.join(', ')+'). Define SMYL_PGLITE_DIR o instala las dependencias.');
  return null;
}
const pgliteModule=load('@electric-sql/pglite');
const {PGlite}=pgliteModule||{};
const skip=pgliteModule?false:'Instala @electric-sql/pglite o define SMYL_PGLITE_DIR para correr esta suite.';
const test=(name,fn)=>nodeTest(name,{skip},fn);
const read=p=>readFile(new URL(p,import.meta.url),'utf8');

test('connector only permits four scoped actions and requires exact approval',async()=>{
  const id=randomUUID();
  for(const action of ['finance','income','clinical_context','assign','send','proxy']) assert.throws(()=>validateAction({action}));
  assert.throws(()=>validateAction({action:'list_chats',tenant_id:id}));
  assert.throws(()=>validateAction({action:'read_chat',conversation_id:'../other'}));
  assert.throws(()=>validateAction({action:'send_reply',draft_id:id,confirmation_token:token(),confirmed:false}));
  assert.throws(()=>validateAction({action:'send_reply',draft_id:id,confirmation_token:token(),confirmed:true,content:'alterado'}));
  assert.throws(()=>validateAction({action:'prepare_reply',conversation_id:id,content:' '}));
  assert.equal(validateAction({action:'send_reply',draft_id:id,confirmation_token:token(),confirmed:true}).draft_id,id);
  assert.equal((await hash(token())).length,64);
  assert.deepEqual(Object.keys(chatDto({id,contact_name:'Prueba',phone:'private',balance:50})),['id','name','channel','unread_count']);
  assert.equal('media_url' in messageDto({id,content:'Prueba',media_url:'secret'}),false);
});
test('webhook rejects tampering and old requests while allowing a freshly signed retry',async()=>{
  const secret=token(),now=Date.now();
  const sign=s=>'sha256='+createHmac('sha256',secret).update(s).digest('hex');
  const body=JSON.stringify({event_id:randomUUID(),sent_at:new Date(now).toISOString()});
  assert.equal(await verifyWebhook(body,sign(body),secret,now),true);
  assert.equal(await verifyWebhook(body+' ',sign(body),secret,now),false);
  assert.equal(await verifyWebhook(body,sign(body),secret,now+300001),false);
  assert.equal(await verifyWebhook(body,sign(body),'',now),false);
});

test('database enforces clinic, user, branch, assignment, revocation and single send',async t=>{
  const db=new PGlite();t.after(()=>db.close());
  await db.exec(await read('./fixtures/radiograph-contracts/pglite-base.sql'));
  await db.exec(await read('../supabase/migrations/20261116100000_smyl_conversation_branches.sql'));
  await db.exec(`alter role service_role bypassrls;
    alter table smyl_branches add column active boolean not null default true;
    create table smyl_chat_member_access(tenant_id uuid,user_id uuid,chat_mode text,primary key(tenant_id,user_id));
    create table smyl_professional_whatsapp_links(tenant_id uuid,lana_conversation_id uuid,active boolean);
    create table smyl_chat_assignments(tenant_id uuid,conversation_id uuid,assignee_id uuid,version integer default 0,primary key(tenant_id,conversation_id));`);
  // Execute the production chat policy, not a mock of role/branch decisions.
  const chat=await read('../supabase/migrations/20261118150000_smyl_chat_access_and_private_handoff.sql');
  await db.exec(chat.slice(chat.indexOf('create or replace function public.smyl_chat_mode('),chat.indexOf('create or replace function public.smyl_chat_assistants(')));
  await db.exec(await read('../supabase/migrations/20261127151000_smyl_muse_pilot.sql'));
  const [tenant,other,user,otherUser,branch,foreignBranch,conv,foreignConv,connection,draft]=Array.from({length:10},randomUUID);
  const q=(s,a=[])=>db.query(s,a);const value=async(s,a=[]) => (await q(s,a)).rows[0]?.v;
  await q('insert into auth.users(id) select unnest($1::uuid[])',[[tenant,other,user,otherUser]]);
  await q('insert into camila_tenants(id) values($1),($2)',[tenant,other]);
  await q('insert into camila_usuarios(id,tenant_id) values($1,$2),($3,$4)',[user,tenant,otherUser,other]);
  await q("insert into smyl_chat_member_access values($1,$2,'agent'),($3,$4,'agent')",[tenant,user,other,otherUser]);
  await q('insert into smyl_branches(id,tenant_id) values($1,$2),($3,$2)',[branch,tenant,foreignBranch]);
  await q('insert into smyl_member_branches(tenant_id,user_id,branch_id) values($1,$2,$3)',[tenant,user,branch]);
  await q('insert into smyl_conversation_branches(tenant_id,conversation_id,branch_id) values($1,$2,$3)',[tenant,conv,branch]);
  await q('insert into smyl_chat_assignments values($1,$2,$3,1),($4,$5,$6,1)',[tenant,conv,user,other,foreignConv,otherUser]);
  await q('insert into smyl_muse_settings(tenant_id) values($1)',[tenant]);
  await q('insert into smyl_muse_members values($1,$2,true)',[tenant,user]);
  const secretHash=await hash(token()),confirmation=await hash(token());
  await q('insert into smyl_muse_connections(id,tenant_id,user_id,token_hash,allow_replies,whatsapp_alerts) values($1,$2,$3,$4,true,true)',[connection,tenant,user,secretHash]);
  const allowed=(conversation=conv,write=false)=>value('select smyl_muse_allowed($1,$2,$3) v',[connection,conversation,write]);
  assert.equal(await allowed(),false,'disabled by default');
  await q('update smyl_muse_settings set enabled=true where tenant_id=$1',[tenant]);
  assert.equal(await allowed(),true);
  await q('insert into smyl_professional_whatsapp_links values($1,$2,true)',[tenant,conv]);
  assert.equal(await allowed(),false,'internal doctor notification channel is excluded');
  await db.exec('delete from smyl_professional_whatsapp_links');
  assert.equal(await allowed(foreignConv),false,'other clinic');
  assert.equal(await allowed(conv,true),false,'writes separately gated');
  await q('update smyl_muse_settings set allow_replies=true where tenant_id=$1',[tenant]);
  assert.equal(await allowed(conv,true),true);
  await q('update smyl_conversation_branches set branch_id=$1 where conversation_id=$2',[foreignBranch,conv]);
  assert.equal(await allowed(),false,'assignment does not bypass branch');
  await q('update smyl_conversation_branches set branch_id=$1 where conversation_id=$2',[branch,conv]);
  await q('update camila_usuarios set activo=false where id=$1',[user]);assert.equal(await allowed(),false);
  await q('update camila_usuarios set activo=true where id=$1',[user]);
  await q("update smyl_chat_member_access set chat_mode='none' where user_id=$1",[user]);assert.equal(await allowed(),false);
  await q("update smyl_chat_member_access set chat_mode='agent' where user_id=$1",[user]);
  await q('insert into smyl_muse_drafts(id,connection_id,conversation_id,assignment_version,content,confirmation_hash) values($1,$2,$3,1,$4,$5)',[draft,connection,conv,'Mensaje de prueba',confirmation]);
  const claim=(key=confirmation)=>value('select smyl_muse_claim_draft($1,$2,$3) v',[connection,draft,key]);
  await assert.rejects(claim(await hash('wrong')),{code:'42501'});
  await q('update smyl_chat_assignments set version=2 where conversation_id=$1',[conv]);
  await assert.rejects(claim(),{code:'42501'});
  await q('update smyl_chat_assignments set version=1 where conversation_id=$1',[conv]);
  const results=await Promise.all([claim(),claim()]);
  assert.equal(results.filter(r=>r.claimed).length,1,'concurrent calls claim one send');
  assert.equal(results.find(r=>!r.claimed).status,'sending');
  await q('update smyl_muse_connections set revoked_at=now() where id=$1',[connection]);
  assert.equal(await allowed(),false);await assert.rejects(claim(),{code:'42501'});
  await q('update smyl_muse_connections set revoked_at=null,request_count=60 where id=$1',[connection]);
  await assert.rejects(q('select * from smyl_muse_authenticate($1)',[secretHash]),/MUSE_RATE_LIMIT/);
  await q('update smyl_muse_connections set request_count=0,expires_at=now()-interval \'1 second\' where id=$1',[connection]);assert.equal(await allowed(),false);
  await q('update smyl_muse_connections set expires_at=now()+interval \'1 day\' where id=$1',[connection]);
  await db.exec("update smyl_muse_drafts set updated_at=now()-interval '6 minutes'; select smyl_muse_cleanup();");
  assert.equal(await value('select status v from smyl_muse_drafts where id=$1',[draft]),'unknown');
  await q('update smyl_chat_assignments set assignee_id=null,version=2 where conversation_id=$1',[conv]);
  await q('update smyl_chat_assignments set assignee_id=$1,version=3 where conversation_id=$2',[user,conv]);
  assert.equal(await value('select count(*)::int v from smyl_muse_alerts'),1,'assignment queues alert');
  const first=await q('select * from smyl_muse_claim_alerts()');const second=await q('select * from smyl_muse_claim_alerts()');
  assert.equal(first.rows.length,1);assert.equal(second.rows.length,0);
  await db.exec('set role authenticated');
  for(const tbl of ['smyl_muse_connections','smyl_muse_drafts','smyl_muse_alerts','smyl_muse_audit']) await assert.rejects(q(`select * from ${tbl}`),{code:'42501'});
  await assert.rejects(q('select smyl_muse_allowed($1)',[connection]),{code:'42501'});
});
