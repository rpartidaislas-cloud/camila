import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const js = readFileSync(new URL('../smyl-inbox.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../smyl-inbox.css', import.meta.url), 'utf8');

test('marcar como atendida aparece en las opciones solo con permiso de gestión', () => {
  assert.match(js, /conversation\.needs_human && canOperate\(conversation, 'messages\.manage'\)\) \{\s*var resolveButton/);
  assert.match(js, /'Marcar como atendida'/);
  assert.match(js, /options\.append\(resolveButton\)/);
  assert.doesNotMatch(js, /host\.append\(resolveButton\)/);
});

test('responder desde el equipo quita Por atender en silencio', () => {
  assert.match(js, /if \(conversation && conversation\.needs_human\) resolveAttention\(conversation, true\);/);
  assert.match(js, /async function resolveAttention\(conversation, silent\)[\s\S]*canOperate\(conversation, 'messages\.manage'\)/);
  assert.match(js, /if \(!silent\) window\.alert/);
});

test('la opción de atención tiene tamaño táctil y contraste', () => {
  assert.match(css, /\.smyl-thread-resolve-option\s*\{/);
  assert.match(css, /min-height:44px/);
});

test('mobile/www tiene copias idénticas', () => {
  for (const f of ['smyl-inbox.js', 'smyl-inbox.css', 'app.html', 'sw.js']) {
    assert.equal(readFileSync(new URL('../' + f, import.meta.url), 'utf8'), readFileSync(new URL('../mobile/www/' + f, import.meta.url), 'utf8'));
  }
});
