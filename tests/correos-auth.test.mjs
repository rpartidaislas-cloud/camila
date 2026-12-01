import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const read = (file) => fs.readFileSync(new URL('../' + file, import.meta.url), 'utf8');

test('«Cambiar mi contraseña» vuelve a la app con ?recovery=1 para mostrar el formulario de contraseña nueva', () => {
  for (const file of ['smyl-my-account.js', 'mobile/www/smyl-my-account.js']) {
    assert.match(read(file), /resetPasswordForEmail\(email, \{ redirectTo: root\.location\.origin \+ root\.location\.pathname \+ '\?recovery=1' \}\)/);
  }
});

test('la invitación del equipo apunta por omisión al dominio de la app y no a github.io', () => {
  for (const file of ['supabase/functions/invite-staff/index.ts', 'docs/bundles/invite-staff.single-file.ts']) {
    const src = read(file);
    assert.match(src, /Deno\.env\.get\("APP_URL"\) \|\| "https:\/\/app\.smyldesign\.ai"/);
    assert.doesNotMatch(src, /github\.io\/camila"/);
  }
});

test('las 6 plantillas de correo de Supabase Auth están en español, con la variable obligatoria y con el logo de SMYL y sin imágenes externas', () => {
  const files = { 'invitacion.html': 'ConfirmationURL', 'recuperar-contrasena.html': 'ConfirmationURL', 'confirmar-registro.html': 'ConfirmationURL', 'enlace-magico.html': 'ConfirmationURL', 'cambio-correo.html': 'NewEmail', 'codigo-verificacion.html': 'Token' };
  for (const [name, variable] of Object.entries(files)) {
    const html = read('docs/correos-auth/' + name);
    assert.match(html, /<html lang="es">/);
    assert.match(html, new RegExp('\\{\\{ \\.' + variable + ' \\}\\}'), name);
    assert.doesNotMatch(html, /<script|https?:\/\/(?!app\.smyldesign\.ai)[^"'\s]*\.(png|jpg|gif|svg)/i, name);
    assert.deepEqual(html.match(/<img[^>]*>/g).map((tag) => tag.match(/src="([^"]+)"/)[1]), ['https://app.smyldesign.ai/icons/smyl_logo.png'], 'solo el logo de SMYL, alojado en el dominio de la app');
    assert.match(html, /<img[^>]* alt="smyl"/, 'el logo tiene texto alternativo');
    assert.match(html, /contacto@smyldesign\.ai/);
  }
  const doc = read('docs/CORREOS_AUTH_HOSTINGER.md');
  for (const name of Object.keys(files)) assert.ok(doc.includes(name), name + ' está en la guía');
  assert.doesNotMatch(doc, /password\s*[:=]\s*\S{6,}/i, 'la guía no lleva contraseñas');
});
