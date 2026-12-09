import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../.claude/agents/', import.meta.url);
const agents = Object.fromEntries(readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => {
  const text = readFileSync(new URL(f, dir), 'utf8');
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  assert.ok(m, `${f} debe empezar con frontmatter`);
  const meta = Object.fromEntries(m[1].split('\n').map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
  return [meta.name, { file: f, meta, body: text.slice(m[0].length) }];
}));

test('los agentes existen, con su modelo y sin pisar el nombre de archivo', () => {
  assert.deepEqual(Object.keys(agents).sort(), ['cofepris-guard', 'dental-radiology-analyst', 'evidence-reviewer', 'evidence-searcher', 'explorer', 'implementer', 'reviewer', 'tester']);
  assert.deepEqual(Object.fromEntries(Object.entries(agents).map(([n, a]) => [n, a.meta.model])), { 'cofepris-guard': 'opus', 'dental-radiology-analyst': 'opus', 'evidence-reviewer': 'opus', 'evidence-searcher': 'sonnet', explorer: 'haiku', implementer: 'sonnet', reviewer: 'opus', tester: 'sonnet' });
  for (const [name, a] of Object.entries(agents)) {
    assert.equal(a.file, `${name}.md`);
    assert.ok(a.meta.description.length > 40, `${name}: descripción`);
    assert.ok(a.body.trim().length > 200, `${name}: instrucciones`);
  }
});

test('solo el implementador escribe; el explorador no ejecuta nada y revisor y probador no editan', () => {
  const tools = (n) => agents[n].meta.tools.split(',').map((t) => t.trim());
  assert.deepEqual(tools('explorer'), ['Glob', 'Grep', 'Read'], 'solo lectura, sin Bash');
  for (const n of ['tester', 'reviewer']) { assert.ok(!tools(n).includes('Edit') && !tools(n).includes('Write'), `${n} no edita`); assert.ok(tools(n).includes('Bash')); }
  assert.ok(tools('implementer').includes('Edit') && tools('implementer').includes('Write'));
});

test('CLAUDE.md documenta el reparto y las reglas que no se negocian', () => {
  const md = readFileSync(new URL('../CLAUDE.md', import.meta.url), 'utf8');
  for (const n of ['explorer', 'implementer', 'tester', 'reviewer']) assert.match(md, new RegExp('`' + n + '`'));
  assert.match(md, /Verifica lo que reporta `explorer`/);
  assert.match(md, /pasa por `reviewer`/);
  assert.match(md, /No abras PR ni fusiones/);
  assert.match(md, /scripts\/migration-sentinels\.mjs/);
});

test('las reglas de los agentes coinciden con las del proyecto (copias móviles, versiones y migraciones a mano)', () => {
  const impl = agents.implementer.body, rev = agents.reviewer.body, tester = agents.tester.body;
  assert.match(impl, /mobile\/www\//); assert.match(impl, /CACHE_VERSION/); assert.match(impl, /a mano/); assert.match(impl, /migration-sentinels/);
  assert.match(rev, /security definer/); assert.match(rev, /Sin acceso/);
  assert.match(tester, /origin\/main/);
});
