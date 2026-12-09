// La invitación de equipo debe llevar a la app real, nunca a localhost (Supabase manda al «Site URL» si el destino no está permitido).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const source = readFileSync(new URL('../supabase/functions/invite-staff/index.ts', import.meta.url), 'utf8');
const start = source.indexOf('const APP_URL_DEFAULT');
const end = source.indexOf('const APP_URL = appBase');
const bundle = readFileSync(new URL('../docs/bundles/invite-staff.single-file.ts', import.meta.url), 'utf8');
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
  assert.match(source, /const APP_URL = appBase\(Deno\.env\.get\("APP_URL"\) \|\| "https:\/\/app\.smyldesign\.ai"\);/);
  assert.match(source, /redirectTo: `\$\{APP_URL\}\/app\.html\?invite=1`/);
  assert.doesNotMatch(source.replace(/\/\/.*$/gm, ''), /localhost/, 'ningún destino fijo a localhost fuera de comentarios');
});

test('reenviar invitación: la función renueva la pendiente sin contarla de nuevo y la pantalla ofrece el botón', () => {
  assert.match(source, /const resend = body\?\.resend === true;/);
  assert.ok(source.indexOf('if (resend) {') < source.indexOf('const limiteUsuarios'), 'el reenvío no pasa por el tope del plan');
  assert.match(source, /\.eq\("status", "pending"\)/);
  assert.match(source, /expires_at: new Date\(Date\.now\(\) \+ 7 \* 86400000\)/);
  assert.match(source, /smyl_invitation_id: pending\.id/, 'conserva la misma invitación (no crea otra)');
  const admin = readFileSync(new URL('../smyl-clinic-admin.js', import.meta.url), 'utf8');
  assert.match(admin, /body: JSON\.stringify\(\{ email: email, resend: true \}\)/);
  assert.match(admin, /Reenviar invitación/);
  assert.match(admin, /if \(state\.canTeam\) \{\s*var resend/);
  assert.equal(admin, readFileSync(new URL('../mobile/www/smyl-clinic-admin.js', import.meta.url), 'utf8'));
});

test('el paquete de un solo archivo para el panel de Supabase incluye lo mismo', () => {
  assert.match(bundle, /function appBase\(raw/);
  assert.match(bundle, /const resend = body\?\.resend === true;/);
});
