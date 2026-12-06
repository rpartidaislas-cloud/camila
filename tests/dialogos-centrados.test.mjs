import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('app.html devuelve el margen automático a las ventanas modales justo después del reset global, sin especificidad', () => {
  for (const file of ['app.html', 'mobile/www/app.html']) {
    const html = read(file);
    const reset = html.indexOf('*{box-sizing:border-box;margin:0;padding:0}');
    const rule = html.indexOf(':where(dialog){margin:auto}');
    assert.ok(reset > 0 && rule > reset, file + ': la regla va después del reset');
    assert.ok(rule - reset < 600, file + ': la regla va junto al reset');
  }
});

test('el resguardo existe también en las copias móviles y no se pisa con un margen forzado', () => {
  assert.equal(read('app.html'), read('mobile/www/app.html'));
  assert.doesNotMatch(read('app.html'), /\bdialog(?::modal)?\s*\{[^}]*margin:\s*auto\s*!important/);
});
