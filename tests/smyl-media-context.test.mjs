import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const window = { tenantId: 'clinic' };
vm.runInNewContext(readFileSync(new URL('../smyl-media-context.js', import.meta.url), 'utf8'), { window });
const { previousPatientText, requestText, matchesFormat } = window.SmylMediaContext;
const conv = { id: 'thread', tenant_id: 'clinic', channel: 'whatsapp' };
const first = { id: 'm1', author_type: 'patient', role: 'user', content: 'Me interesan las carillas', created_at: '2026-12-06T10:00:00Z' };
const assistant = { id: 'm2', role: 'assistant', author_type: 'assistant', content: '¿De qué tratamiento necesitas información?' };
const last = { ...first, id: 'm3', content: '¿Tienes un video?', created_at: '2026-12-06T10:22:00Z' };
const prior = (...items) => previousPatientText(items, items.at(-1), conv);

test('continuity is limited to a recent text by this patient, ignoring assistant output', () => {
  assert.equal(prior(first, assistant, last), first.content);
  assert.equal(prior(first, last), first.content);
  assert.equal(prior(first, assistant, { ...last, created_at: '2026-12-06T10:30:00Z' }), first.content);
  assert.equal(prior(first, { ...last, created_at: '2026-12-06T10:30:01Z' }), '');
  assert.equal(prior(first, { ...last, created_at: null }), '');
  assert.equal(prior(first, { ...last, created_at: '2026-12-06T09:59:59Z' }), '');
  assert.equal(prior(first, { ...first, id: 'm4', content: 'Gracias' }, last), 'Gracias');
  assert.equal(prior(first, assistant), '');
  assert.equal(prior(first, { ...last, media_type: 'image', content: '📷 Imagen' }), '');
  assert.equal(prior({ ...first, media_type: 'video' }, last), '');
});

test('continuity never walks past team replies, unknown actors, deleted records or scope boundaries', () => {
  for (const props of [{ deleted: true }, { deleted_at: 'now' }, { author_type: 'team' }, { author_type: 'staff' },
      { role: 'system' }, { tenant_id: 'other' }, { conversation_id: 'other' }, { channel: 'instagram' }]) {
    assert.equal(prior(first, { ...first, ...props, id: 'm4' }, last), '', JSON.stringify(props));
    assert.equal(prior(first, { ...last, ...props }), '', JSON.stringify(props));
  }
});

test('only a short follow-up requesting media may borrow the previous subject', () => {
  for (const text of ['¿Tienes un video?', '¿Me envías fotos?', '¿Y cómo se ven?', '¿Podrían mostrarme ejemplos?', '¿Una nota de voz?', '¿Tienen un antes y después?']) {
    assert.equal(requestText(text, first.content), first.content + '\n' + text, text);
  }
  for (const text of ['¿Qué cuesta?', 'Sí', '¿Ahora me mandas videos de implantes?', '¿Fotos del consultorio?', '¿Un video de ortodoncia?', '¿Tienes fotos de carillas?']) {
    assert.equal(requestText(text, first.content), text);
  }
  for (const text of ['No me envíen fotos', 'Ya no quiero videos', 'Sin fotos', 'BAJA', 'No me mandes nada']) {
    assert.equal(requestText(text, first.content), '');
  }
  for (const text of ['No quiero carillas', '¿Tienes fotos de carillas?', 'Correo a@b.com', 'Mi teléfono 3312345678', 'https://example.org', 'a'.repeat(481)]) {
    assert.equal(requestText(last.content, text), last.content);
  }
  assert.equal(requestText(last.content, 'Tengo dolor con las carillas'), 'Tengo dolor con las carillas\n' + last.content);
});

test('an explicit file type cannot be substituted by another format', () => {
  assert.equal(matchesFormat('¿Videos?', 'foo.mp4'), true);
  assert.equal(matchesFormat('¿Una foto?', 'foo.mp4'), false);
  assert.equal(matchesFormat('¿Una imagen?', 'foo.PNG'), true);
  assert.equal(matchesFormat('¿Tendrás fotografías?', 'foo.m4a'), false);
  assert.equal(matchesFormat('¿Una nota de voz?', 'foo.m4a'), true);
  assert.equal(matchesFormat('¿Un audio?', 'foo.mp4', 'audio/mp4'), true);
  assert.equal(matchesFormat('¿Tienes ejemplos?', 'foo.png'), true);
  assert.equal(matchesFormat('¿Fotos o videos?', 'foo.mp4'), true);
  assert.equal(matchesFormat('¿Fotos o videos?', 'foo.mp3'), false);
});
