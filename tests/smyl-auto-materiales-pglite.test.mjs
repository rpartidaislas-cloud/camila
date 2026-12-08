import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { randomUUID, createHash } from 'node:crypto';
import path from 'node:path';

const require = createRequire(path.resolve(process.env.SMYL_PGLITE_DIR || '.', 'loader.cjs'));
let PGlite;
try { ({ PGlite } = require('@electric-sql/pglite')); }
catch (error) { if (process.env.SMYL_REQUIRE_PGLITE === '1') throw error; }
const oldMigration = readFileSync(new URL('../supabase/migrations/20261122210000_smyl_assistant_media_replies.sql', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20270121100000_smyl_auto_materiales.sql', import.meta.url), 'utf8');
const gallerySql = readFileSync(new URL('../supabase/migrations/20270123100000_smyl_galeria.sql', import.meta.url), 'utf8');
const natural = readFileSync(new URL('../supabase/migrations/20270121103000_smyl_solicitudes_naturales.sql', import.meta.url), 'utf8');
const compatibility = readFileSync(new URL('../supabase/migrations/20270121101500_smyl_materiales_compatibilidad.sql', import.meta.url), 'utf8');
const event = text => createHash('sha256').update(text).digest('hex');

// Also reusable by the isolated, offline Edge integration harness.
export async function createAutoMediaFixture(t) {
  if (!PGlite) throw new Error('PGlite is required for this fixture.');
  const db = new PGlite();
  if (t?.after) t.after(() => db.close());
  const clinic = '11111111-1111-4111-8111-111111111111', other = '22222222-2222-4222-8222-222222222222';
  const lana = '33333333-3333-4333-8333-333333333333', otherLana = '44444444-4444-4444-8444-444444444444';
  const staff = '55555555-5555-4555-8555-555555555555', service = '66666666-6666-4666-8666-666666666666';
  const inactive = '77777777-7777-4777-8777-777777777777', foreignService = '88888888-8888-4888-8888-888888888888';
  const conversation = '99999999-9999-4999-8999-999999999999';
  const assets = {
    image: clinic + '/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa~ejemplo.png',
    jpeg: clinic + '/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb~ejemplo.jpg',
    video: clinic + '/cccccccc-cccc-4ccc-8ccc-cccccccccccc~ejemplo.mp4',
    audio: clinic + '/dddddddd-dddd-4ddd-8ddd-dddddddddddd~ejemplo.m4a',
    foreign: other + '/eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee~ejemplo.png',
  };
  await db.exec(`create schema auth;create schema storage;
    create role anon;create role authenticated;create role service_role bypassrls;
    create table public.camila_tenants(id uuid primary key,config jsonb not null default '{}');
    create table public.smyl_services(id uuid primary key,tenant_id uuid not null references camila_tenants(id),name text,active boolean not null default true);
    create table storage.objects(bucket_id text,name text,metadata jsonb,unique(bucket_id,name));
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    alter table storage.objects enable row level security;
    grant usage on schema storage,auth,public to authenticated,anon,service_role;
    grant select,insert on storage.objects to authenticated;
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('smyl.actor',true),'')::uuid$$;
    create function public.smyl_current_tenant() returns uuid language sql stable as $$select nullif(current_setting('smyl.clinic',true),'')::uuid$$;
    create function public.smyl_has_permission(uuid,text) returns boolean language sql stable as $$select current_setting('smyl.can_chat',true)='yes'$$;`);
  await db.exec(oldMigration);
  await db.exec(migration);
  await db.exec(migration); // Safe migration reapplication must preserve grants/data.
  await db.exec(compatibility);
  await db.exec(compatibility);
  await db.exec(natural);
  await db.exec(natural);
  await db.exec(gallerySql);
  await db.exec(gallerySql);
  for (const [id, linked] of [[clinic, lana], [other, otherLana]]) {
    await db.query('insert into camila_tenants(id,config) values($1,$2)', [id, JSON.stringify({ integraciones: { lana: { estado: 'conectada', lana_tenant_id: linked.toUpperCase() } } })]);
  }
  await db.query('insert into smyl_services values($1,$2,$3,true),($4,$2,$5,false),($6,$7,$8,true)', [service, clinic, 'Carillas', inactive, 'Inactivo', foreignService, other, 'Ajeno']);
  for (const [kind, asset] of Object.entries(assets)) {
    const mime = kind === 'video' ? 'video/mp4' : kind === 'audio' ? 'audio/mp4' : kind === 'jpeg' ? 'image/jpeg' : 'image/png';
    await db.query("insert into storage.objects values('smyl-assistant-media',$1,$2)", [asset, JSON.stringify({ mimetype: mime, size: 1024 })]);
  }
  const admin = async () => db.exec('reset role');
  const owner = async (tenant = clinic, actor = tenant, canChat = true) => {
    await admin();
    await db.query("select set_config('smyl.clinic',$1,false),set_config('smyl.actor',$2,false),set_config('smyl.can_chat',$3,false)", [tenant, actor, canChat ? 'yes' : 'no']);
    await db.exec('set role authenticated');
  };
  const server = async () => { await admin(); await db.exec('set role service_role'); };
  const json = async (sql, params = []) => (await db.query(sql, params)).rows[0].result;
  const draft = extra => ({ title: 'Ejemplos de carillas', text: 'Te comparto información de la clínica.', asset: assets.image,
    topics: ['carillas', 'carilla'], requests: ['foto', 'fotos', 'imagen', 'imágenes', 'video', 'videos', 'videíto', 'ejemplos', 'audio'], exclude: ['en mí', 'dolor'],
    channels: ['instagram', 'whatsapp', 'messenger'], service_id: service, auto_channels: ['instagram'], ...extra });
  const edit = (action, id, revision, value = null, message = '', channel = 'instagram') => json('select public.smyl_edit_media_rule($1,$2,$3,$4,$5,$6) as result', [action, id, revision, value === null ? null : JSON.stringify(value), message, channel]);
  const confirmation = value => ({ auto_confirmed: true, service_id: value.service_id, auto_channels: value.auto_channels, asset: value.asset });
  const activate = async (value = draft(), message = '¿Me muestras fotos de carillas?', channel = 'instagram') => {
    await owner();
    const id = randomUUID();
    const saved = await edit('save', id, 0, value);
    const checked = await edit('test', id, 1, null, message, channel);
    assert.equal(checked.matched, true);
    if (value.auto_channels?.length) assert.equal(checked.auto_matched, true);
    await edit('activate', id, 1, value.auto_channels?.length ? confirmation(saved.rule.draft) : null);
    return id;
  };
  const claim = (key, message = '¿Me muestras fotos de carillas?', extra = {}) => json('select public.smyl_claim_auto_media($1,$2,$3,$4,$5,$6) as result', [extra.clinic || clinic, extra.lana || lana, extra.conversation || conversation, extra.channel || 'instagram', extra.eventId ?? event(key), message]);
  const check = (id, extra = {}) => json('select public.smyl_check_auto_media($1,$2,$3,$4) as result', [extra.clinic || clinic, extra.lana || lana, extra.conversation || conversation, id]);
  const finish = (id, status, provider = '', extra = {}) => json('select public.smyl_finish_auto_media($1,$2,$3,$4,$5,$6) as result', [extra.clinic || clinic, extra.lana || lana, extra.conversation || conversation, id, status, provider]);
  const preview = (message, channel = 'instagram') => json('select public.smyl_preview_auto_media($1,$2) as result', [message, channel]);
  await owner();
  return { db, clinic, other, lana, otherLana, staff, service, inactive, foreignService, conversation, assets, admin, owner, server, draft, edit, confirmation, activate, claim, check, finish, preview, event };
}

if (process.env.SMYL_AUTO_MEDIA_FIXTURE_ONLY !== '1') {

test('gallery opt-in requires verifiable authorization, rotates within a single category and never guesses', { skip: !PGlite }, async t => {
  const f=await createAutoMediaFixture(t);
  const gallery={category:'results',origin:'case',consent:true};
  const first=f.draft({gallery}), second=f.draft({gallery,asset:f.assets.jpeg});
  const movie=f.draft({gallery:{category:'procedure',origin:'educational',consent:false},asset:f.assets.video});
  const activate=async(d,message='Fotos de carillas')=>{
    await f.owner(); const id=randomUUID();
    const saved=await f.edit('save',id,0,d);assert.deepEqual(saved.rule.draft.gallery,d.gallery);
    const probe=await f.edit('test',id,1,null,message);assert.equal(probe.auto_matched,true);
    await assert.rejects(f.edit('activate',id,1,f.confirmation(d)),/expresamente/);
    await f.edit('activate',id,1,{...f.confirmation(d),gallery:d.gallery});
    return id;
  };
  for (const bad of [null,{...gallery,consent:false},{...gallery,category:'private'},{...gallery,origin:'other'},{...gallery,other:'unapproved'}]) {
    await assert.rejects(f.edit('save',randomUUID(),0,f.draft({gallery:bad})),/autorización/);
  }
  await assert.rejects(f.edit('save',randomUUID(),0,f.draft({gallery,auto_channels:[]})),/galería/);
  const id1=await activate(first),id2=await activate(second);await activate(movie,'Video de carillas');
  assert.equal((await f.preview('Fotos de carillas')).status,'match');
  const rejected=[
      "Quiero que ya ni me manden fotos de carillas",
      "Fotos de carillas, estoy sufriendo una alergia",
      "Quiero fotos de carillas, soy alérgico a la resina",
      "Fotos de carillas, tengo presión en el pecho",
      "Fotos de carillas, quiero contactar a recepción",
      "Dejen de enviarme fotos de carillas",
      "Evita enviarme fotos de carillas",
      "Prefiero que dejen de mandarme fotos de carillas",
      "Deja de compartir fotos de carillas",
      "Eviten enviarme fotos de carillas",
      "Paren de enviar fotos de carillas",
      "Dejar de enviar fotos de carillas",
      "Quiero fotos de carillas, me sangran las encías",
      "¿Me mandas fotos de carillas? estoy sangrando",
      "Fotos de carillas, me estoy ahogando",
      "Quiero fotos de carillas, tengo mucha dificultad para respirar",
      "Quiero fotos de carillas, me falta el aire",
      "Mándame fotos de carillas, siento que me ahogo",
      "Fotos de carillas, tengo hemorragia",
      "Fotos de carillas con problemas respiratorios",
      "Quiero fotos de carillas, me duelen las encías"
  ];
  for (const message of rejected) assert.equal((await f.preview(message)).status,'none',message);
  assert.equal((await f.preview('Quiero ver fotos de carillas para elegir')).status,'match');
  const menu=await f.preview('Quiero ejemplos de carillas');
  assert.deepEqual(await f.preview('Me gustaría conocer más sobre las carillas'),menu);
  assert.deepEqual(await f.preview('Información de carillas'),menu);
  assert.deepEqual(await f.preview('Información de implantes'),{status:'none'});
  assert.deepEqual(await f.preview('Me interesa mi radiografía de carillas'),{status:'none'});
  assert.deepEqual(menu,{status:'menu',choices:['image:results','video:procedure']});
  assert.equal((await f.preview('Quiero ejemplos de carillas','whatsapp')).status,'none');
  await f.server();
  assert.equal((await f.claim('before','Quiero ejemplos de carillas\nQuiero ver más ejemplos')).status,'none');
  const a=await f.claim('one','Quiero ejemplos de carillas\nFoto de resultados');
  assert.equal(a.status,'claimed');assert.equal(await f.check(a.claim_id),true);
  await f.finish(a.claim_id,'accepted','a');
  assert.equal((await f.claim('one','Fotos de carillas')).status,'duplicate');
  for(const message of ['Otra foto','Dolor de carillas\nOtra foto','Tengo una cita\nOtra foto','No quiero fotos de carillas','Carillas\nQuiero ver más ejemplos con dolor','Carillas\nMi foto','Fotos de implantes\nOtra foto','Otra foto de mi expediente','Mis carillas\nMás ejemplos','Fotos de carillas\nNo quiero más ejemplos']){
    assert.equal((await f.claim(message,message)).status,'none',message);
  }
  for (const message of [...rejected,'Me sangran las carillas\nOtra foto','Dejen de enviar carillas\nQuiero ver más ejemplos']) {
    assert.equal((await f.claim('denied-'+message,message)).status,'none',message);
  }
  const b=await f.claim('two','Foto de resultados\nOtra foto');
  assert.equal(b.status,'claimed');assert.notEqual(a.asset,b.asset);await f.finish(b.claim_id,'accepted','b');
  assert.equal((await f.claim('three','Otra foto\nQuiero ver más ejemplos')).status,'exhausted');
  const v=await f.claim('four','Otra foto\nOtro video');
  assert.equal(v.status,'claimed');assert.equal(v.kind,'video');
  await f.finish(v.claim_id,'accepted','c');
  assert.equal((await f.claim('five','Otro video\nMás ejemplos')).status,'exhausted');
  const other=await f.claim('other','Fotos de carillas',{conversation:randomUUID()});
  assert.equal(other.status,'claimed');
  await f.owner();
  await f.edit('pause',id1,1);await f.edit('pause',id2,1);
  await f.server();assert.equal(await f.check(other.claim_id),false);
  await f.owner();await assert.rejects(f.db.query("select public.smyl_gallery_pick($1,null,'instagram','Fotos de carillas')",[f.clinic]),/permission denied/i);
});

test('Storage uses safe names and private trials only reach the intended active WhatsApp conversation', {skip: !PGlite}, async t=>{
  const f=await createAutoMediaFixture(t);
  const path=f.clinic+'/'+randomUUID()+'--foto-carillas.png';
  const upload=name=>f.db.query("insert into storage.objects values ('smyl-assistant-media',$1,$2)",[name, JSON.stringify({mimetype:'image/png'})]);
  await upload(path);
  await assert.rejects(upload(path.replace(f.clinic,f.other)),/row-level security/i);
  await assert.rejects(upload(path.replace('--','-')),/row-level security/i);
  const id=await f.activate(f.draft({asset:path,auto_channels:['whatsapp','instagram']}),'¿Me muestras fotos de carillas?','whatsapp');
  const scope=async value=>{
    await f.admin();
    await f.db.query("update smyl_media_rules set active_version=jsonb_set(active_version,'{private_trial}',$1) where id=$2",[JSON.stringify(value),id]);
  };
  await scope({chat:f.conversation,until_epoch:Math.floor(Date.now()/1000)+300});
  await f.owner();
  assert.equal((await f.db.query("select * from smyl_suggest_media_reply('Fotos de carillas','whatsapp')")).rows.length,0);
  assert.equal((await f.preview('Fotos de carillas','whatsapp')).status,'none');
  await f.server();
  const claim=(key,c=f.conversation,channel='whatsapp')=>f.claim(key,'¿Me muestras fotos de carillas?',{conversation:c,channel});
  assert.equal((await claim('wrong',randomUUID())).status,'none');
  assert.equal((await claim('instagram',f.conversation,'instagram')).status,'none');
  const allowed=await claim('right');
  assert.equal(allowed.status,'claimed');assert.equal(await f.check(allowed.claim_id),true);
  for(const trial of [{chat:f.conversation,until_epoch:1},null,{}, {chat:f.conversation,until_epoch:'9999999999'}]){
    await scope(trial);await f.server();
    assert.equal((await claim('invalid')).status,'none');
    assert.equal(await f.check(allowed.claim_id),false);
  }
});

test('automatic drafts preserve legacy manual behavior and validate tenant/service/format choices', { skip: !PGlite }, async t => {
  const f = await createAutoMediaFixture(t);
  await t.test('legacy clients normalize to manual and cannot inherit auto flags', async () => {
    const id = randomUUID(), legacy = f.draft(); delete legacy.auto_channels; delete legacy.service_id;
    const saved = await f.edit('save', id, 0, legacy);
    assert.deepEqual(saved.rule.draft.auto_channels, []); assert.equal(saved.rule.draft.service_id, '');
    const tested = await f.edit('test', id, 1, null, 'Fotos de carillas');
    assert.equal(tested.matched, true); assert.equal(tested.auto_matched, false);
    await f.edit('activate', id, 1);
    assert.deepEqual(await f.preview('Fotos de carillas'), { status: 'none' });
    assert.equal((await f.db.query('select * from smyl_suggest_media_reply($1,$2)', ['Fotos de carillas', 'instagram'])).rows.length, 1);
  });
  await t.test('foreign, inactive, malformed and non-string services fail without saving', async () => {
    for (const service_id of [f.foreignService, f.inactive, 'not-a-uuid', null, 123]) {
      await assert.rejects(f.edit('save', randomUUID(), 0, f.draft({ service_id })), /tratamiento/i);
    }
  });
  await t.test('automatic channels are explicit, unique subsets of manual channels', async () => {
    for (const auto_channels of [null, true, ['email'], ['whatsapp'], ['instagram', 'instagram'], [123]]) {
      await assert.rejects(f.edit('save', randomUUID(), 0, f.draft({ channels: ['instagram'], auto_channels })), /canales/i);
    }
  });
  await t.test('automatic files must be private, local JPG/PNG/MP4 and audio stays manual', async () => {
    await assert.rejects(f.edit('save', randomUUID(), 0, f.draft({ asset: f.assets.foreign })), /archivo/i);
    await assert.rejects(f.edit('save', randomUUID(), 0, f.draft({ asset: f.assets.audio })), /JPG\/PNG/);
    await assert.rejects(f.edit('save', randomUUID(), 0, f.draft({ asset: '' })), /JPG\/PNG/);
    const id = randomUUID();
    await f.edit('save', id, 0, f.draft({ asset: f.assets.audio, auto_channels: [] }));
    assert.equal((await f.edit('test', id, 1, null, 'Audio de carillas')).matched, true);
    await f.edit('activate', id, 1);
  });
  await t.test('missing service may remain draft but cannot authorize automatic activation', async () => {
    const id = randomUUID(); await f.edit('save', id, 0, f.draft({ service_id: '' }));
    const result = await f.edit('test', id, 1, null, 'Fotos de carillas');
    assert.equal(result.matched, true); assert.equal(result.auto_matched, false);
    await assert.rejects(f.edit('activate', id, 1, f.confirmation(f.draft({ service_id: '' }))), /tratamiento/i);
  });
});

test('automatic tests require current intent, matching format/channel and explicit current-version approval', { skip: !PGlite }, async t => {
  const f = await createAutoMediaFixture(t), id = randomUUID(), value = f.draft();
  await f.edit('save', id, 0, value);
  await t.test('current request and previous patient topic combine without copying a prior request', async () => {
    const result = await f.edit('test', id, 1, null, 'Me interesan las carillas\n¿Me muestras imágenes?');
    assert.equal(result.matched, true); assert.equal(result.auto_matched, true);
  });
  await t.test('one selected automatic channel must pass, manual-only test does not authorize auto', async () => {
    const result = await f.edit('test', id, 1, null, 'Fotos de carillas', 'whatsapp');
    assert.equal(result.matched, true); assert.equal(result.auto_matched, false);
    await assert.rejects(f.edit('activate', id, 1, f.confirmation(value)), /Prueba el envío automático/);
  });
  await t.test('no activation from an old client, stale acknowledgement or a different file', async () => {
    await f.edit('test', id, 1, null, 'Fotos de carillas');
    for (const ack of [null, {}, { ...f.confirmation(value), auto_confirmed: false }, { ...f.confirmation(value), asset: f.assets.video }, { ...f.confirmation(value), service_id: f.inactive }, { ...f.confirmation(value), auto_channels: ['whatsapp'] }]) {
      await assert.rejects(f.edit('activate', id, 1, ack), /Confirma expresamente/);
    }
    await f.edit('activate', id, 1, f.confirmation(value));
  });
  await t.test('save revisions invalidate tests and legacy edits never inherit automatic channels', async () => {
    const changed = { ...value, text: 'Versión nueva.' }; delete changed.auto_channels; delete changed.service_id;
    const result = await f.edit('save', id, 1, changed);
    assert.equal(result.rule.auto_tested_revision, null); assert.equal(result.rule.tested_revision, null);
    assert.deepEqual(result.rule.draft.auto_channels, []);
    await assert.rejects(f.edit('activate', id, 1), /cambió/);
    await assert.rejects(f.edit('activate', id, 2), /Prueba esta versión/);
    assert.deepEqual((await f.preview('Fotos de carillas')).status, 'match', 'editing draft preserves previously published version');
  });
  await t.test('a failed latest test clears automatic approval', async () => {
    const next = randomUUID(); await f.edit('save', next, 0, value);
    await f.edit('test', next, 1, null, 'Fotos de carillas');
    const result = await f.edit('test', next, 1, null, 'El video no sirve');
    assert.equal(result.auto_matched, false); assert.equal(result.rule.auto_tested_revision, null);
    await assert.rejects(f.edit('activate', next, 1, f.confirmation(value)), /Prueba/);
  });
  await t.test('manual test also refuses a file of the wrong requested format', async () => {
    const result = await f.edit('test', randomUUID(), 1, null, 'Video de carillas').catch(e => e);
    assert.match(result.message, /cambió/);
    const own = randomUUID(); await f.edit('save', own, 0, f.draft({ auto_channels: [] }));
    assert.equal((await f.edit('test', own, 1, null, 'Video de carillas')).matched, false);
  });
});

test('preview and claim share safe automatic candidates, never mutate or retain patient test messages', { skip: !PGlite }, async t => {
  const f = await createAutoMediaFixture(t);
  const imageRule = await f.activate();
  const videoRule = await f.activate(f.draft({ asset: f.assets.video }), 'Video de carillas por favor');
  await t.test('direct requests and short follow-ups keep the format and require a treatment', async () => {
    for (const m of ['Solicito foto de carillas', 'Hola, solicito una foto de carillas', 'Solicito foto de carillas\nLa foto.', 'Carillas\nSolicito la foto']) {
      assert.deepEqual(await f.preview(m), { status: 'match', rule_id: imageRule }, m);
    }
    for (const m of ['Solicito video de carillas', 'Solicito video de carillas\nEl video.', 'Necesito ver un video de carillas']) {
      assert.deepEqual(await f.preview(m), { status: 'match', rule_id: videoRule }, m);
    }
    for (const m of ['La foto.', 'El video.', 'La foto de carillas me gusto', 'Solicito borrar la foto de carillas', 'No solicito foto de carillas', 'Te mando foto de carillas\nLa foto.', 'Solicito foto de carillas con dolor', 'Solicito foto y video de carillas', 'Solicito foto de mis carillas']) {
      assert.deepEqual(await f.preview(m), { status: 'none' }, m);
    }
  });

  await t.test('explicit nominal and conversational requests match the requested kind', async () => {
    for (const message of ['Fotos de carillas', '¿Me muestras imágenes de carillas?', 'Quiero ver fotos de carillas', 'Fotos antes y después de carillas']) {
      assert.deepEqual(await f.preview(message), { status: 'match', rule_id: imageRule });
    }
    for (const message of ['Video de carillas por favor', 'Carillas\n¿Y tienes un video?', 'Carillas\n¿Me puedes mandar un videíto?']) {
      assert.deepEqual(await f.preview(message), { status: 'match', rule_id: videoRule });
    }
  });
  await t.test('narrative, incoming media, sensitive/personal, mixed topics and generic examples never auto-send', async () => {
    for (const message of ['El video de carillas no sirve', 'Ayer vi una foto de carillas', 'Te envío un video de carillas', 'Tengo fotos de carillas', 'Quiero saber el precio de carillas, vi fotos', 'Te puedo mandar una foto de carillas', 'Me mandaste fotos de carillas', 'Fotos de carillas e implantes', 'Fotos y video de carillas', 'Carillas\n¿Me mandas un video de implantes?', 'Carillas en mí\n¿Tienes un video?', 'Tengo dolor con las carillas\n¿Tienes un video?', 'Fotos de mi expediente de carillas', 'No quiero fotos de carillas', 'Ejemplos de carillas', 'Carillas\nSí', 'Carillas\nFoto de mis dientes']) {
      assert.deepEqual(await f.preview(message), { status: 'none' }, message);
      await f.server(); assert.equal((await f.claim(message, message)).status, 'none', message); await f.owner();
    }
  });
  await t.test('preview respects channel and only owner can inspect auto matching', async () => {
    assert.deepEqual(await f.preview('Fotos de carillas', 'whatsapp'), { status: 'none' });
    await f.owner(f.clinic, f.staff); await assert.rejects(f.preview('Fotos de carillas'));
    await f.owner(f.other); assert.deepEqual(await f.preview('Fotos de carillas'), { status: 'none' });
    await f.owner();
  });
  await t.test('ambiguity does not reserve or choose a random matching asset', async () => {
    const duplicate = await f.activate(f.draft({ asset: f.assets.jpeg }));
    assert.deepEqual(await f.preview('Fotos de carillas'), { status: 'ambiguous' });
    await f.server(); assert.equal((await f.claim('ambiguous')).status, 'ambiguous');
    await f.owner(); await f.edit('pause', duplicate, 1);
    await f.admin(); assert.equal((await f.db.query('select count(*)::int as n from smyl_auto_media_deliveries')).rows[0].n, 0);
  });
});

test('service-only claims are bound, idempotent, rechecked and suppress repeat/unknown deliveries for 24 hours', { skip: !PGlite }, async t => {
  const f = await createAutoMediaFixture(t); const id = await f.activate();
  let first;
  await t.test('claim/finish/check and private delivery rows deny browser roles', async () => {
    await assert.rejects(f.claim('forbidden'), /permission denied/i);
    await assert.rejects(f.check(randomUUID()), /permission denied/i);
    await assert.rejects(f.finish(randomUUID(), 'failed'), /permission denied/i);
    await assert.rejects(f.db.query('select * from smyl_auto_media_deliveries'), /permission denied/i);
    await f.db.exec('reset role;set role anon'); await assert.rejects(f.claim('anonymous'), /permission denied/i);
  });
  await t.test('invalid event, unknown channel and a different LANA binding fail closed', async () => {
    await f.server();
    assert.equal((await f.claim('wrong', undefined, { lana: f.otherLana })).status, 'none');
    assert.equal((await f.claim('wrong', undefined, { channel: 'email' })).status, 'none');
    assert.equal((await f.claim('wrong', undefined, { eventId: 'not-a-hash' })).status, 'none');
  });
  await t.test('one event reserves once and one asset cannot be reserved twice in a conversation', async () => {
    const [a, b] = await Promise.all([f.claim('event-a'), f.claim('event-a')]);
    assert.deepEqual([a.status, b.status].sort(), ['claimed', 'duplicate']); first = a.status === 'claimed' ? a : b;
    assert.equal(first.kind, 'image'); assert.equal(first.asset, f.assets.image);
    assert.equal(await f.check(first.claim_id), true);
    assert.equal((await f.claim('event-b')).status, 'repeat');
    assert.equal(await f.check(first.claim_id, { conversation: randomUUID() }), false);
  });
  await t.test('terminal outcomes cannot be downgraded; accepted and unknown suppress repeats', async () => {
    assert.deepEqual(await f.finish(first.claim_id, 'accepted', 'provider:' + 'x'.repeat(500)), { status: 'accepted' });
    assert.equal(await f.check(first.claim_id), false);
    assert.deepEqual(await f.finish(first.claim_id, 'failed'), { status: 'accepted' });
    assert.equal((await f.claim('event-c')).status, 'repeat');
    const another = await f.claim('event-d', undefined, { conversation: randomUUID() });
    assert.equal(another.status, 'claimed');
    const convo = (await f.db.query('select conversation_id from smyl_auto_media_deliveries where id=$1', [another.claim_id])).rows[0].conversation_id;
    await f.finish(another.claim_id, 'unknown', '', { conversation: convo });
    assert.equal((await f.claim('event-e', undefined, { conversation: convo })).status, 'repeat');
  });
  await t.test('failed/cancelled can be requested by a different event, the original event stays duplicate', async () => {
    for (const status of ['failed', 'cancelled']) {
      const conversation = randomUUID(), delivery = await f.claim(status, undefined, { conversation });
      await f.finish(delivery.claim_id, status, '', { conversation });
      assert.equal((await f.claim(status, undefined, { conversation })).status, 'duplicate');
      assert.equal((await f.claim(status + '-next', undefined, { conversation })).status, 'claimed');
    }
  });
  await t.test('old reservations stop suppressing new events but event idempotency remains', async () => {
    await f.admin(); await f.db.query("update smyl_auto_media_deliveries set created_at=now()-interval '25 hours' where id=$1", [first.claim_id]);
    await f.server(); assert.equal((await f.claim('after-24h')).status, 'claimed');
    assert.equal((await f.claim('event-a')).status, 'duplicate');
  });
  await t.test('pause, inactive treatment, missing asset, changed snapshot and disconnected binding revoke a pending send', async () => {
    const conversation = randomUUID(), delivery = await f.claim('check-changes', undefined, { conversation });
    assert.equal(await f.check(delivery.claim_id, { conversation }), true);
    await f.admin(); await f.db.query('update smyl_services set active=false where id=$1', [f.service]);
    await f.server(); assert.equal(await f.check(delivery.claim_id, { conversation }), false);
    assert.equal((await f.claim('inactive', undefined, { conversation: randomUUID() })).status, 'none');
    await f.admin(); await f.db.query('update smyl_services set active=true where id=$1', [f.service]);
    await f.db.query("update storage.objects set metadata='{}' where name=$1", [f.assets.image]);
    await f.server(); assert.equal(await f.check(delivery.claim_id, { conversation }), false);
    await f.admin(); await f.db.query('update storage.objects set metadata=$1 where name=$2', [JSON.stringify({ mimetype: 'image/png' }), f.assets.image]);
    await f.db.query("update smyl_media_rules set active_version=jsonb_set(active_version,'{text}','\"Changed\"') where id=$1", [id]);
    await f.server(); assert.equal(await f.check(delivery.claim_id, { conversation }), false);
    await f.owner(); await f.edit('activate', id, 1, f.confirmation(f.draft())); await f.edit('pause', id, 1);
    await f.server(); assert.equal(await f.check(delivery.claim_id, { conversation }), false);
    await f.owner(); await f.edit('activate', id, 1, f.confirmation(f.draft()));
    await f.admin(); await f.db.query("update camila_tenants set config=jsonb_set(config,'{integraciones,lana,estado}','\"desconectada\"') where id=$1", [f.clinic]);
    await f.server(); assert.equal(await f.check(delivery.claim_id, { conversation }), false);
    assert.equal((await f.claim('disconnected')).status, 'none');
    assert.deepEqual(await f.finish(delivery.claim_id, 'cancelled', '', { conversation }), { status: 'cancelled' });
  });
  await t.test('no patient messages are stored in reservation records', async () => {
    await f.admin();
    const records = (await f.db.query('select to_jsonb(d)::text as row from smyl_auto_media_deliveries d')).rows;
    assert.ok(records.length > 0);
    for (const record of records) { assert.ok(!record.row.includes('¿Me muestras')); assert.ok(!record.row.includes('p_message')); }
  });
});
}
