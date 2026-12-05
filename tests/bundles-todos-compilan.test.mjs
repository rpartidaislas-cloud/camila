import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import vm from 'node:vm';

// Todos los bundles de docs/bundles se pueden pegar en el panel de Supabase. Un nombre declarado dos veces en el nivel superior
// (p. ej. un módulo compartido que reexporta lo que importó de otro) compila en el repositorio pero da BOOT_ERROR en el panel.
// Esta prueba compila CADA bundle tal como se pega, no una lista fija.
const dir = new URL('../docs/bundles/', import.meta.url);
const bundles = readdirSync(dir).filter((f) => f.endsWith('.single-file.ts')).sort();

test('hay bundles que revisar', () => assert.ok(bundles.length >= 40, `solo ${bundles.length}`));

for (const file of bundles) {
  test(`${file} compila como un solo archivo`, (t) => {
    if (typeof stripTypeScriptTypes !== 'function') return t.skip('Node sin stripTypeScriptTypes');
    const source = readFileSync(new URL(file, dir), 'utf8');
    const nombres = [...source.matchAll(/^import \{([^}]+)\} from /gm)].flatMap((m) => m[1].split(',').map((x) => x.trim().split(/\s+as\s+/).pop()));
    assert.equal(new Set(nombres).size, nombres.length, `import duplicado → ${nombres.filter((x, i) => nombres.indexOf(x) !== i)}`);
    const sinRemotos = source.replace(/^import [^\n]*\n/gm, '');
    assert.doesNotThrow(() => new vm.Script(stripTypeScriptTypes(sinRemotos).replace(/^export /gm, ''), { filename: file.replace(/\.ts$/, '.js') }), `${file} no compila`);
  });
}

test('el generador no vuelve a declarar un nombre que un módulo compartido solo reexporta', () => {
  const gen = readFileSync(new URL('../scripts/bundle-edge-function.mjs', import.meta.url), 'utf8');
  assert.match(gen, /importedHere/);
  const lana = readFileSync(new URL('lana-ia-interruptor.single-file.ts', dir), 'utf8');
  for (const name of ['rolParaInterruptor', 'decidirAsistentePublico']) {
    const declarations = [...lana.matchAll(/^const \{([^}]+)\} = \(\(\) => \{/gm)].filter((m) => m[1].split(',').map((x) => x.trim()).includes(name));
    assert.equal(declarations.length, 1, `${name} se declara una sola vez en el nivel superior`);
  }
});
