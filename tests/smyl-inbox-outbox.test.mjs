import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { File } from 'node:buffer';

const inbox = fs.readFileSync(new URL('../smyl-inbox.js', import.meta.url), 'utf8');
const helpers = inbox.slice(inbox.indexOf("  var OUTBOX_DB = 'smyl-inbox-outbox-v1';"), inbox.indexOf('  function draftEnvelope()'));

function fakeIndexedDb() {
  const stores = new Map();
  const db = {
    objectStoreNames: { contains: name => stores.has(name) },
    createObjectStore(name) { stores.set(name, new Map()); },
    transaction(names) {
      const allowed = new Set(Array.isArray(names) ? names : [names]);
      const transaction = {
        pending: 0,
        objectStore(name) {
          if (!allowed.has(name)) throw new Error('Store outside transaction');
          const store = stores.get(name);
          const run = (method, value, key) => {
            const request = {};
            transaction.pending++;
            queueMicrotask(() => {
              try {
                if (method === 'get') request.result = store.get(value);
                else if (method === 'getAll') request.result = [...store.values()];
                else if (method === 'getAllKeys') request.result = [...store.keys()];
                else if (method === 'delete') store.delete(value);
                else if (method === 'add') {
                  if (store.has(key)) throw new Error('duplicate');
                  store.set(key, value);
                } else if (method === 'put') store.set(key, value);
                request.onsuccess?.();
                transaction.pending--;
                if (!transaction.pending) queueMicrotask(() => {
                  if (!transaction.pending) transaction.oncomplete?.();
                });
              } catch (error) { transaction.error = error; transaction.onerror?.(); }
            });
            return request;
          };
          return { get: value => run('get', value), getAll: () => run('getAll'), getAllKeys: () => run('getAllKeys'),
            put: (value, key) => run('put', value, key), add: (value, key) => run('add', value, key),
            delete: value => run('delete', value) };
        }
      };
      return transaction;
    }
  };
  return {
    stores,
    open() {
      const request = {};
      queueMicrotask(() => {
        request.result = db;
        request.onupgradeneeded?.();
        request.onsuccess?.();
      });
      return request;
    }
  };
}

// La llave clínica+persona la da SmylAccountIdentity.sessionScope (el chat no lee el tenant); aquí, la clínica de cada arnés.
const identityFor = tenant => ({ sessionScope:user => tenant && user ? tenant + ':' + user : '' });

function harness(indexedDB, tenant, user, conversation) {
  const state = { actor:{ id:user }, selectedId:conversation, pending:{} };
  const context = { state, window:{ SmylAccountIdentity:identityFor(tenant), indexedDB, crypto:webcrypto },
    TextEncoder, TextDecoder, Date, File, URL:{ createObjectURL:()=>'blob:test', revokeObjectURL:()=>{} },
    renderMessages:()=>{} };
  vm.runInNewContext(`${helpers}\n globalThis.outbox = { rememberPending, restorePending, purgeOutbox, outboxRemove };`, context);
  return { state, vmContext:context, ...context.outbox };
}

test('un texto pendiente sobrevive al reinicio cifrado y solo vuelve en su clínica y usuario', async () => {
  const indexedDB = fakeIndexedDb(), conversation = 'conversation-1';
  const first = harness(indexedDB, 'clinic-a', 'user-a', conversation);
  const pending = { key:'request-1', content:'Texto clínico privado', created_at:new Date().toISOString(), media_type:'text' };
  assert.equal(await first.rememberPending(conversation, pending), true);
  const record = [...indexedDB.stores.get('messages').values()][0];
  assert.ok(record.ciphertext instanceof ArrayBuffer);
  assert.doesNotMatch(JSON.stringify(record), /Texto clínico privado/);

  const reopened = harness(indexedDB, 'clinic-a', 'user-a', conversation);
  await reopened.restorePending(conversation);
  assert.equal(reopened.state.pending[conversation][0].content, 'Texto clínico privado');
  assert.equal(reopened.state.pending[conversation][0].status, 'unknown');
  const otherClinic = harness(indexedDB, 'clinic-b', 'user-a', conversation);
  await otherClinic.restorePending(conversation);
  assert.equal(otherClinic.state.pending[conversation], undefined);
  const otherUser = harness(indexedDB, 'clinic-a', 'user-b', conversation);
  await otherUser.restorePending(conversation);
  assert.equal(otherUser.state.pending[conversation], undefined);
  const noIdentity = harness(indexedDB, 'clinic-a', 'user-a', conversation);
  delete noIdentity.vmContext.window.SmylAccountIdentity;
  await noIdentity.restorePending(conversation);
  assert.equal(noIdentity.state.pending[conversation], undefined, 'sin la llave de sesión no se lee la cola');
  assert.equal(await noIdentity.rememberPending(conversation, { key:'request-1b', content:'Otro texto', created_at:new Date().toISOString(), media_type:'text' }), false, 'ni se guarda');
});

test('un adjunto pendiente se recupera cifrado; revocar el acceso purga archivo y clave', async () => {
  const indexedDB = fakeIndexedDb(), conversation = 'conversation-2';
  const first = harness(indexedDB, 'clinic-a', 'user-a', conversation);
  const file = new File([new Uint8Array([1, 2, 3, 4])], 'radiografia.png', { type:'image/png' });
  assert.equal(await first.rememberPending(conversation, { key:'request-2', content:'Imagen', file,
    created_at:new Date().toISOString(), media_type:'image' }), true);
  const record = [...indexedDB.stores.get('messages').values()][0];
  assert.ok(record.file_ciphertext instanceof ArrayBuffer);
  assert.doesNotMatch(JSON.stringify(record), /radiografia\.png/);

  const reopened = harness(indexedDB, 'clinic-a', 'user-a', conversation);
  await reopened.restorePending(conversation);
  const restored = reopened.state.pending[conversation][0];
  assert.equal(restored.file.name, 'radiografia.png');
  assert.deepEqual([...new Uint8Array(await restored.file.arrayBuffer())], [1, 2, 3, 4]);
  await reopened.purgeOutbox('clinic-a:user-a');
  assert.equal(indexedDB.stores.get('messages').size, 0);
  assert.equal(indexedDB.stores.get('keys').size, 0);
});

test('al abrir y guardar limpia vencidos de todos los chats sin tocar mensajes vivos ni claves legadas necesarias', async () => {
  const indexedDB = fakeIndexedDb();
  const owner = harness(indexedDB, 'clinic-a', 'user-a', 'live-a');
  const other = harness(indexedDB, 'clinic-b', 'user-b', 'expired-b');
  const legacy = harness(indexedDB, 'clinic-c', 'user-c', 'live-c');
  const pending = (key, content) => ({key, content, created_at:new Date().toISOString(), media_type:'text'});
  assert.equal(await owner.rememberPending('live-a', pending('live-a-1', 'Mensaje actual')), true);
  assert.equal(await owner.rememberPending('expired-a', pending('expired-a-1', 'Contenido vencido A')), true);
  assert.equal(await other.rememberPending('expired-b', pending('expired-b-1', 'Contenido vencido B')), true);
  assert.equal(await legacy.rememberPending('live-c', pending('live-c-1', 'Mensaje legado vigente')), true);
  await Promise.all([owner, other, legacy].map(h => h.vmContext.outboxCleanupPromise));

  const messages = indexedDB.stores.get('messages'), keys = indexedDB.stores.get('keys');
  const record = key => [...messages.values()].find(item => item.id.endsWith(':' + key));
  const legacyRecord = record('live-c-1');
  keys.set('clinic-c:user-c', legacyRecord.crypto_key);
  delete legacyRecord.crypto_key;
  keys.set('clinic-b:user-b', record('expired-b-1').crypto_key);
  record('expired-a-1').expires_at = Date.now() - 1;
  record('expired-b-1').expires_at = Date.now() - 1;

  const reopened = harness(indexedDB, 'clinic-a', 'user-a', 'live-a');
  await reopened.restorePending('live-a');
  await reopened.vmContext.outboxCleanupPromise;
  assert.equal(record('expired-a-1'), undefined);
  assert.equal(record('expired-b-1'), undefined);
  assert.ok(record('live-a-1'));
  assert.ok(record('live-c-1'));
  assert.equal(keys.has('clinic-b:user-b'), false, 'la clave legada de un scope vencido se elimina');
  assert.equal(keys.has('clinic-c:user-c'), true, 'la clave legada necesaria permanece');

  const reopenedLegacy = harness(indexedDB, 'clinic-c', 'user-c', 'live-c');
  await reopenedLegacy.restorePending('live-c');
  assert.equal(reopenedLegacy.state.pending['live-c'][0].content, 'Mensaje legado vigente');

  assert.equal(await owner.rememberPending('expired-after-open', pending('expired-later', 'Otro vencido')), true);
  await owner.vmContext.outboxCleanupPromise;
  record('expired-later').expires_at = Date.now() - 1;
  assert.equal(await owner.rememberPending('new-a', pending('new-a-1', 'Mensaje nuevo')), true);
  await owner.vmContext.outboxCleanupPromise;
  assert.equal(record('expired-later'), undefined, 'guardar provoca limpieza sin esperar a reabrir el chat vencido');
  assert.ok(record('new-a-1'));
});

test('revocar acceso al chat purga el outbox aunque el servidor devuelva un actor sin permiso', async () => {
  const indexedDB = fakeIndexedDb(), conversation = 'conversation-3';
  const prior = harness(indexedDB, 'clinic-a', 'user-a', conversation);
  assert.equal(await prior.rememberPending(conversation, {
    key:'request-3', content:'Pendiente confidencial', created_at:new Date().toISOString(), media_type:'text'
  }), true);
  assert.equal(indexedDB.stores.get('messages').size, 1);

  const refreshSource = inbox.slice(inbox.indexOf('  function refreshAccess()'), inbox.indexOf('  function hasPermission('));
  const purgeSource = inbox.slice(inbox.indexOf('  function purgeCurrentOutbox()'), inbox.indexOf('  async function rememberPending('));
  let purge = null, purgeDone;
  const context = {
    accessRequest:null, accessEpoch:0, activeOutboxScope:'clinic-a:user-a', accessUser:'user-a',
    request:async () => ({ actor:{id:'user-a', chat_access:'none'} }),
    purgeOutbox:scope => { purge = scope; purgeDone = prior.purgeOutbox(scope); return purgeDone; },
    setChatActor:() => {}, chatEnabled:() => false,
    document:{querySelector:() => null}, node:() => ({}), window:{ir:() => {}, SmylAccountIdentity:identityFor('clinic-a')}
  };
  const scopeSource = inbox.slice(inbox.indexOf('  function outboxScopeFor('), inbox.indexOf('  function outboxScope()'));
  vm.runInNewContext(`${scopeSource}\n${purgeSource}\n${refreshSource}\n globalThis.runRefresh = refreshAccess;`, context);
  await context.runRefresh();
  assert.equal(purge, 'clinic-a:user-a');
  await purgeDone;
  assert.equal(indexedDB.stores.get('messages').size, 0);
  assert.equal(indexedDB.stores.get('keys').size, 0);

  assert.equal(await prior.rememberPending(conversation, {
    key:'request-3b', content:'Otra prueba', created_at:new Date().toISOString(), media_type:'text'
  }), true);
  purge = null; purgeDone = null; context.activeOutboxScope = '';
  await context.runRefresh();
  assert.equal(purge, 'clinic-a:user-a', 'también se purga al recargar antes de reabrir la bandeja');
  await purgeDone;
  assert.equal(indexedDB.stores.get('messages').size, 0);
});

test('texto con archivo sugerido conserva ambos después de recargar la PWA', async () => {
  const indexedDB = fakeIndexedDb(), conversationId = 'conversation-4';
  const first = harness(indexedDB, 'clinic-a', 'user-a', conversationId);
  const file = new File([new Uint8Array([7, 8, 9])], 'indicaciones.pdf', {type:'application/pdf'});
  const suggestions = new WeakSet([file]);
  const input = { value:'Adjunto las indicaciones de prueba' };
  const form = {dataset:{}, elements:{message:input}};
  Object.assign(first.vmContext, {
    selectedConversation:() => ({id:conversationId, channel:'instagram', can_operate:true}),
    canOperate:() => true, liveWhatsappWindow:() => null,
    suggestedAttachments:suggestions, uuid:() => 'request-4',
    attachmentUploadKind:() => 'document',
    fitComposerText:() => {}, clearEncryptedDraft:() => {}, renderComposerContext:() => {},
    requestAnimationFrame:() => {}, scrollThreadBottom:() => {}, showSaveWarning:() => {},
    submitMessage:() => {}, sendAttachment:() => {}, document:{querySelector:() => null},
    accessEpoch:0
  });
  first.state.attachment = file;
  first.state.replyTo = null;
  const sendSource = inbox.slice(inbox.indexOf('  async function sendMessage(event)'), inbox.indexOf('  function attachmentKind(file)'));
  vm.runInNewContext(`${sendSource}\n globalThis.runSend = sendMessage;`, first.vmContext);
  await first.vmContext.runSend({preventDefault:() => {}, currentTarget:form});

  const reopened = harness(indexedDB, 'clinic-a', 'user-a', conversationId);
  await reopened.restorePending(conversationId);
  const recovered = reopened.state.pending[conversationId][0];
  assert.equal(recovered.content, 'Adjunto las indicaciones de prueba');
  const recoveredFiles = Object.values(recovered).filter(value => value instanceof File);
  assert.equal(recoveredFiles.length, 1, 'el archivo de seguimiento debe sobrevivir con el texto');
  assert.equal(recoveredFiles[0].name, 'indicaciones.pdf');
  assert.deepEqual([...new Uint8Array(await recoveredFiles[0].arrayBuffer())], [7, 8, 9]);
});

test('al confirmar el texto restaurado, el archivo sugerido queda listo para revisión manual', () => {
  const conversationId = 'conversation-5';
  const pending = {id:'pending:request-5', key:'request-5', content:'Te comparto una guía',
    status:'unknown', restored:true, followupKey:'followup-5',
    followupFile:new File([new Uint8Array([10])], 'guia.pdf', {type:'application/pdf'})};
  const state = {messages:{}, pending:{[conversationId]:[pending]}};
  const source = inbox.slice(inbox.indexOf('  function stageFollowup('), inbox.indexOf('  function atThreadBottom()'));
  const context = {state, URL:{revokeObjectURL:() => {}}, outboxRemove:() => {},
    attachmentUploadKind:() => 'document', Date, Map};
  vm.runInNewContext(`${source}\n globalThis.runMerge = mergeMessages;`, context);
  context.runMerge(conversationId, [{id:'server-5',client_request_id:'request-5',content:pending.content,
    created_at:new Date().toISOString(), status:'sent'}], false);
  const followup = state.pending[conversationId].find(item => item.status === 'file_ready');
  assert.equal(followup?.status, 'file_ready');
  assert.equal(followup.followupFile.name, 'guia.pdf');
});

test('una plantilla de cobro restaurada sin paciente guardado (registro anterior) pide verificar el registro sin repetir la operación', () => {
  const conversationId = 'conversation-6';
  const pending = {id:'pending:request-6', key:'request-6', content:'Recordatorio de pago ficticio',
    status:'unknown', restored:true,
    extra:{type:'template', template_id:'template-6', template_variables:['Paciente de prueba']},
    aftercare:{kind:'collection', route:'caja', template:'pago_pendiente_v1'}};
  const state = {messages:{}, pending:{[conversationId]:[pending]}};
  const source = inbox.slice(inbox.indexOf('  function stageFollowup('), inbox.indexOf('  function atThreadBottom()'));
  let called = 0;
  pending.onSent = () => { called++; };
  const context = {state, URL:{revokeObjectURL:() => {}}, outboxRemove:() => {}, Date, Map};
  vm.runInNewContext(`${source}\n globalThis.runMerge = mergeMessages;`, context);
  context.runMerge(conversationId, [{id:'server-6',client_request_id:'request-6',content:pending.content,
    created_at:new Date().toISOString(), status:'sent'}], false);
  const verification = state.pending[conversationId].find(item => item.status === 'verify_action');
  assert.equal(verification?.status, 'verify_action');
  assert.equal(verification.aftercare.route, 'caja');
  assert.equal(called, 0, 'la conciliación no debe reejecutar la RPC de cobro');
});

test('si falla el registro vinculado después de enviar una plantilla, queda verificación manual', async () => {
  const conversationId = 'conversation-7';
  const pending = {id:'pending:request-7', key:'request-7', content:'Recordatorio de pago ficticio',
    status:'sending', aftercare:{kind:'collection', route:'caja', template:'pago_pendiente_v1'},
    onSent:async () => { throw new Error('Registro indisponible'); }};
  const state = {selectedId:conversationId, messages:{}, pending:{[conversationId]:[pending]}};
  const source = inbox.slice(inbox.indexOf('  function stageFollowup('), inbox.indexOf('  function atThreadBottom()'));
  let deleted = false;
  const context = {state, URL:{revokeObjectURL:() => {}},
    outboxRemove:() => { deleted = true; }, renderMessages:() => {}, Date, Map};
  vm.runInNewContext(`${source}\n globalThis.runMerge = mergeMessages;`, context);
  context.runMerge(conversationId, [{id:'server-7',client_request_id:'request-7',content:pending.content,
    created_at:new Date().toISOString(), status:'sent'}], false);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(state.pending[conversationId].some(item => item.status === 'verify_action'), true);
  assert.equal(deleted, false, 'el registro local debe permanecer hasta la verificación de la persona');
});

test('sin almacenamiento seguro, pulsar Enviar dos veces sobre el mismo pendiente conserva una sola clave', async () => {
  const conversationId = 'conversation-8', sentKeys = [];
  const state = {selectedId:conversationId, pending:{}, attachment:null, replyTo:null};
  const input = {value:'Mensaje ficticio de prueba'};
  const form = {dataset:{}, elements:{message:input}};
  let sequence = 0;
  const context = {state, accessEpoch:0,
    selectedConversation:() => ({id:conversationId, channel:'instagram', can_operate:true}),
    canOperate:() => true, liveWhatsappWindow:() => null,
    suggestedAttachments:new WeakSet(), uuid:() => `request-${++sequence}`,
    rememberPending:async () => false, submitMessage:(_content, key) => { sentKeys.push(key); },
    renderMessages:() => {}, requestAnimationFrame:() => {}, scrollThreadBottom:() => {},
    showSaveWarning:() => {}, document:{querySelector:() => ({textContent:''})}
  };
  const source = inbox.slice(inbox.indexOf('  async function sendMessage(event)'), inbox.indexOf('  function attachmentKind(file)'));
  vm.runInNewContext(`${source}\n globalThis.runSend = sendMessage;`, context);
  const event = {preventDefault:() => {}, currentTarget:form};
  await context.runSend(event);
  await context.runSend(event);
  assert.deepEqual(sentKeys, ['request-1']);
  assert.equal(state.pending[conversationId].length, 1);
});

test('WhatsApp vencido comprueba texto y archivo antes de bloquear un reenvío', async () => {
  const source = inbox.slice(inbox.indexOf('  async function sendFollowupAttachment('), inbox.indexOf('  function latestMessageTime()'));
  for (const kind of ['text', 'followup']) {
    for (const delivered of [true, false]) {
      const item = {key:`${kind}-${delivered}`, conversation_id:'conversation-9',
        created_at:new Date().toISOString(), status:'unknown', content:'Contenido ficticio',
        followupReady:kind === 'followup', followupFile:kind === 'followup' ? new File(['x'], 'guia.txt', {type:'text/plain'}) : null};
      const calls = [];
      const state = {selectedId:'conversation-9', conversations:[{id:'conversation-9', channel:'whatsapp'}]};
      const context = {state, Date, FormData,
        canOperate:() => true, liveWhatsappWindow:() => ({freeform_allowed:false}),
        renderMessages:() => {},
        request:async method => {
          calls.push(method);
          return {messages:delivered ? [{client_request_id:item.key}] : []};
        },
        mergeMessages:(_id, messages) => {
          if (messages.some(message => message.client_request_id === item.key)) item.reconciled = true;
        },
        requestForm:async () => { calls.push('POST archivo'); return {}; },
        submitMessage:() => { calls.push('POST texto'); },
        attachmentUploadKind:() => 'document', outboxRemove:() => {},
        confirmPending:() => {}, refreshSentConversation:() => {},
        ambiguousSendError:() => false, render:() => {}, requestAnimationFrame:() => {}, scrollThreadBottom:() => {}
      };
      vm.runInNewContext(`${source}\n globalThis.checkText = retryPending; globalThis.checkFile = sendFollowupAttachment;`, context);
      if (kind === 'text') await context.checkText(item);
      else await context.checkFile(item);
      assert.deepEqual(calls, ['GET'], `${kind}: debe conciliar y no reenviar con la ventana vencida`);
      assert.equal(Boolean(item.reconciled), delivered, `${kind}: debe reconocer si ya llegó`);
    }
  }
});

// Cobro restaurado tras reiniciar: se vuelve a registrar con la misma llave del mensaje (el servidor no duplica).
function restoredCobro({ rpc, linked = false, patient = 'patient-9' } = {}) {
  const conversationId = 'conversation-9';
  const pending = {id:'pending:request-9', key:'request-9', content:'Recordatorio de pago ficticio',
    status:'unknown', restored:true, outboxScope:'clinic-a:user-a',
    aftercare:{kind:'collection', route:'caja', template:'pago_pendiente_v1', patient_id:patient, linked}};
  const state = {selectedId:conversationId, messages:{}, pending:{[conversationId]:[pending]},
    accountContext:{[conversationId]:{patientId:patient, lastReminder:null}}};
  const calls = [], removed = [];
  const source = inbox.slice(inbox.indexOf('  function stageFollowup('), inbox.indexOf('  function atThreadBottom()'))
    + inbox.slice(inbox.indexOf('  async function logCobroReminder('), inbox.indexOf('  var QUOTE_PLANTILLAS'));
  const context = {state, URL:{revokeObjectURL:() => {}}, Date, Map, Promise, Object, String,
    outboxRemove:(id, key) => { removed.push(key); }, renderMessages:() => {}, renderContext:() => {},
    window:{sb:{rpc:async (name, args) => { calls.push([name, args]); return rpc(calls.length, args); }}}};
  vm.runInNewContext(`${source}\n globalThis.runMerge = mergeMessages;`, context);
  context.runMerge(conversationId, [{id:'server-9', client_request_id:'request-9', content:pending.content,
    created_at:new Date().toISOString(), status:'sent'}], false);
  const settle = () => new Promise(resolve => setImmediate(resolve));
  return {state, calls, removed, conversationId, settle,
    verification:() => state.pending[conversationId].find(item => item.status === 'verify_action')};
}

test('un cobro restaurado se registra con la llave del mensaje y sale de la cola sin pedir verificación', async () => {
  const run = restoredCobro({rpc:() => ({data:'2026-12-07T10:00:00.000Z', error:null})});
  await run.settle();
  assert.equal(run.calls.length, 1);
  assert.equal(run.calls[0][0], 'smyl_log_collection_reminder');
  assert.deepEqual({...run.calls[0][1]}, {p_request_key:'request-9', p_patient_id:'patient-9',
    p_template:'pago_pendiente_v1', p_conversation_id:'conversation-9'});
  assert.deepEqual(run.removed, ['request-9']);
  assert.equal(run.verification(), undefined);
  assert.equal(run.state.accountContext[run.conversationId].lastReminder.sent_at, '2026-12-07T10:00:00.000Z',
    'el tope semanal ve el registro');
});

test('si el registro del cobro restaurado falla, queda verificación manual y el registro local', async () => {
  const run = restoredCobro({rpc:() => ({data:null, error:{code:'42501', message:'Sin permiso'}})});
  await run.settle();
  assert.equal(run.calls.length, 1);
  assert.deepEqual(run.removed, []);
  assert.match(run.verification().content, /el recordatorio de cobro/);
});

test('con un servidor sin la llave, un cobro restaurado no se registra a ciegas (podría duplicarse)', async () => {
  const run = restoredCobro({rpc:() => ({data:null, error:{code:'PGRST202', message:'Could not find the function'}})});
  await run.settle();
  assert.equal(run.calls.length, 1, 'no reintenta sin llave');
  assert.deepEqual(run.removed, []);
  assert.ok(run.verification());
});

test('un cobro restaurado con acción vinculada registra el cobro y pide verificar solo la acción', async () => {
  const run = restoredCobro({linked:true, rpc:() => ({data:'2026-12-07T10:00:00.000Z', error:null})});
  await run.settle();
  assert.equal(run.calls.length, 1);
  assert.match(run.verification().content, /la acción vinculada/);
  assert.deepEqual(run.removed, []);
});

test('un envío nuevo con servidor anterior a la llave se registra como antes, una vez', async () => {
  const calls = [];
  const source = inbox.slice(inbox.indexOf('  async function logCobroReminder('), inbox.indexOf('  var QUOTE_PLANTILLAS'));
  const context = {state:{selectedId:null, accountContext:{c:{patientId:'p'}}}, Object, String, Date, renderContext:() => {},
    window:{sb:{rpc:async (name, args) => { calls.push(args); return 'p_request_key' in args ? {error:{code:'PGRST202'}} : {data:null, error:null}; }}}};
  vm.runInNewContext(`${source}\n globalThis.log = logCobroReminder;`, context);
  await context.log({id:'c'}, 'pago_pendiente_v1', 'request-10');
  assert.equal(calls.length, 2);
  assert.equal('p_request_key' in calls[1], false);
});
