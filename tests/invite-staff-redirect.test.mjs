// La invitación de equipo debe llevar a la app real, nunca a localhost (Supabase manda al «Site URL» si el destino no está permitido).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../supabase/functions/invite-staff/index.ts', import.meta.url), 'utf8');
const start = source.indexOf('const APP_URL_DEFAULT');
const end = source.indexOf('const APP_URL = appBase');
const body = source.slice(start, end).replace(/: string \| undefined/g, '').replace(/\): string \{/, ') {').replace(/new Set\(\[/, 'new Set([');
const appBase = new Function(body + '; return appBase;')();

test('sin secret o con un valor no permitido usa el dominio de producción', () => {
  for (const raw of [undefined, '', '   ', 'http://localhost:3000', 'https://localhost', 'http://app.smyldesign.ai', 'https://evil.example', 'no-es-url', 'javascript:alert(1)']) {
    assert.equal(appBase(raw), 'https://app.smyldesign.ai', String(raw));
  }
});

test('acepta los dominios de SMYL y respeta la ruta de github.io', () => {
  assert.equal(appBase('https://app.smyldesign.ai'), 'https://app.smyldesign.ai');
  assert.equal(appBase('https://app.smyldesign.ai/'), 'https://app.smyldesign.ai');
  assert.equal(appBase('https://app.smyldesign.ai/ruta/ignorada'), 'https://app.smyldesign.ai');
  assert.equal(appBase('https://rpartidaislas-cloud.github.io/camila/'), 'https://rpartidaislas-cloud.github.io/camila');
});

test('la invitación usa esa base y conserva ?invite=1', () => {
  assert.match(source, /const APP_URL = appBase\(Deno\.env\.get\("APP_URL"\)\);/);
  assert.match(source, /redirectTo: `\$\{APP_URL\}\/app\.html\?invite=1`/);
  assert.doesNotMatch(source.replace(/\/\/.*$/gm, ''), /localhost/, 'ningún destino fijo a localhost fuera de comentarios');
});
