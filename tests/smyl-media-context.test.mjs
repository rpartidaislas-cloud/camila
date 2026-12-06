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

test('a short same-format reminder can repeat an explicit request in the same patient thread', () => {
  for (const [before, again] of [
    ['Solicito foto de carillas', 'La foto.'], ['Solicito un vídeo de carillas', 'El video.'],
    ['¿Me mandas una foto de carillas?', 'La foto por favor.'], ['Quisiera ver imágenes de ortodoncia', 'Las imágenes.']
  ]) {
    const previous = { ...first, content: before }, reminder = { ...last, content: again };
    assert.equal(requestText(again, prior(previous, assistant, reminder)), before + '\n' + again);
    assert.equal(requestText(again, prior(previous, { ...assistant, author_type: 'staff' }, reminder)), again);
    assert.equal(requestText(again, prior({ ...previous, tenant_id: 'other' }, reminder)), again);
  }
});

test('reiteration never borrows a mixed, private, sensitive, unrelated or merely descriptive request', () => {
  for (const before of ['Solicito video de carillas', 'No quiero una foto de carillas', 'Solicito foto de carillas y video',
    'Solicito foto de carillas e implantes', 'Solicito foto de carillas con dolor', 'Solicito foto de mi expediente',
    'Solicito foto de carillas para el doctor', 'Solicito foto de la clínica', 'Solicito foto de carillas con a@b.com',
    'Solicito foto de carillas 33 1234 5678', 'Solicito foto de carillas www.ejemplo.com', 'Vi una foto de carillas',
    'Te envío una foto de carillas', 'Solicito foto de carillas o blanqueamiento', 'La foto.']) {
    assert.equal(requestText('La foto.', before), 'La foto.', before);
  }
  for (const again of ['El video.', 'Una foto de implantes.', '¿Me mandas una foto?', 'La foto y el video.', 'La foto de mi caso.']) {
    assert.equal(requestText(again, 'Solicito foto de carillas'), again);
  }
  assert.equal(requestText('Ya no quiero la foto.', 'Solicito foto de carillas'), '');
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
