import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const A = createRequire(import.meta.url)('../smyl-account-identity.js');

test('la cuenta dice quién es: nombre de integrante, rol y especialidad', () => {
  const owner = A.describe({ owner: true, roles: [{ name: 'Dentista' }], professional: { display_name: 'Dra. Ana López', specialty: 'Endodoncia' }, email: 'a@example.invalid', clinic: 'Clínica de prueba' });
  assert.equal(owner.name, 'Dra. Ana López');
  assert.equal(owner.role, 'Propietario · Dentista');
  assert.equal(owner.initials, 'AL');
  assert.equal(owner.isProfessional, true);
  const staff = A.describe({ owner: false, roles: [{ code: 'receptionist' }], fallbackName: 'Circulo' });
  assert.deepEqual([staff.name, staff.role, staff.isProfessional], ['Circulo', 'Recepción', false]);
  assert.equal(A.describe({ owner: false, roles: [], fallbackName: '' }).role, 'Integrante del equipo');
  assert.equal(A.describe({ owner: true, roles: [{ name: 'Propietario' }] }).role, 'Propietario', 'no repite el rol de dueño');
  assert.equal(A.describe({ owner: false, roles: [{ name: 'A' }, { name: 'B' }, { name: 'C' }] }).role, 'A · B +1');
});

test('sólo lectura, sin almacenamiento local y con texto seguro', () => {
  const src = read('smyl-account-identity.js');
  assert.doesNotMatch(src, /localStorage|sessionStorage|indexedDB/);
  assert.doesNotMatch(src, /\.(insert|update|upsert|delete|rpc)\(/);
  assert.match(src, /from\('smyl_member_roles'\)/);
  assert.match(src, /from\('smyl_professionals'\)/);
  assert.match(read('smyl-auth-guard.js'), /secondFactorStatus: secondFactorStatus/);
  for (const file of ['app.html', 'mobile/www/app.html']) assert.match(read(file), /smyl-account-identity\.js\?v=2/);
  for (const file of ['sw.js', 'mobile/www/sw.js']) assert.match(read(file), /smyl-account-identity\.js\?v=2/);
  assert.match(read('mobile/scripts/sync-web.js'), /smyl-account-identity\.js/);
});

test('el pie de derechos y LANA queda siempre abajo en todos los módulos', () => {
  const css = read('smyl-professional-v3.css');
  assert.match(css, /body\.smyl-ui-governed \.main\{display:flex;flex-direction:column\}/);
  assert.match(css, /\.main>\.contenido\{flex:1 0 auto;width:100%;position:relative;padding-bottom:76px\}/);
  assert.match(css, /\.contenido>#app-copyright\{position:absolute;/);
  assert.match(css, /:has\(\.smyl-inbox-page\.activa\) #app-copyright\{display:flex!important/, 'también en Mensajería (escritorio y tableta)');
  assert.doesNotMatch(css, /@media\(max-width:760px\)\{body\.smyl-ui-governed \.contenido>#app-copyright\{display:none\}\}/, 'ya no se oculta en celular');
});

test('sessionScope separa por clínica y persona, y sin alguna de las dos no da llave', () => {
  const prior = globalThis.tenantId;
  try {
    globalThis.tenantId = 'clinic-a';
    assert.equal(A.sessionScope('user-a'), 'clinic-a:user-a');
    assert.equal(A.sessionScope(''), '');
    assert.equal(A.sessionScope(null), '');
    globalThis.tenantId = 'clinic-b';
    assert.equal(A.sessionScope('user-a'), 'clinic-b:user-a');
    globalThis.tenantId = undefined;
    assert.equal(A.sessionScope('user-a'), '');
  } finally { globalThis.tenantId = prior; }
});
