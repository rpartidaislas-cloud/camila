import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const read = (path) => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const script = read('../smyl-clinic-admin.js');
const styles = read('../smyl-clinic-admin.css');

test('agregar doctor reutiliza una cuenta de la clínica sin reenviar correo', () => {
  assert.match(script, /function memberByEmail/);
  assert.match(script, /function professionalProfileForMember/);
  assert.match(script, /existing \? await configureExistingDoctor/);
  assert.match(script, /rpc\('smyl_create_professional'/);
  assert.match(script, /rpc\('smyl_set_member_role'/);
  assert.match(script, /rpc\('smyl_set_member_primary_branch'/);
  assert.match(script, /roleByCode\('odontologo'\)/);
  assert.match(script, /No fue necesario enviar otro correo/);
});

test('el correo sólo se usa para accesos realmente nuevos', () => {
  const detection = script.indexOf('var existing = memberByEmail(email)');
  const fetchInvite = script.indexOf("'/functions/v1/invite-staff'");
  assert.ok(detection > -1 && detection < fetchInvite);
  assert.match(script, /Ese correo ya pertenece a tu equipo/);
  assert.match(script, /Ese correo ya usa SMYL/);
});

test('integrantes y profesionales comparten una ficha sin compartir el espacio de configuración', () => {
  assert.match(script, /<h2>Equipo de la clínica<\/h2>/);
  assert.match(script, /professionalProfileForMember\(user\.id\)/);
  assert.match(script, /person\.doctor \? 'Atiende pacientes' : 'Integrante'/);
  assert.match(script, /data-ca-team-panel="people"/);
  assert.doesNotMatch(script, /data-ca-team-panel="professionals"/);
  assert.match(script, /\['doctors', 'Atienden pacientes'\]/);
  assert.match(script, /data-ca-team-panel="roles"/);
  assert.match(script, /state\.professionals\.filter\(function \(row\) \{ return !row\.user_id; \}\)/);
});

test('el módulo aplica escala legible, controles táctiles y composición responsive', () => {
  assert.match(styles, /SMYL UI v3 · Configuración de clínica y equipo/);
  assert.match(styles, /\.clinic-admin-page\s*\{[\s\S]*?font-size:14px/);
  assert.match(styles, /\.clinic-admin-field :is\(input,select,textarea\)\{[^}]*min-height:48px/);
  assert.match(styles, /\.clinic-admin-page \.btn\{[^}]*min-height:42px/);
  assert.match(styles, /@media\(max-width:760px\)/);
  assert.match(styles, /@media\(max-width:440px\)/);
});

test('la composición v47 responde al ancho real del módulo y no empalma tarjetas', () => {
  assert.match(script, /clinic-admin-team-panel/);
  assert.match(script, /clinic-admin-person-row/);
  assert.match(script, /No hay personas en esta vista/);
  assert.match(styles, /container:clinic-team \/ inline-size/);
  assert.match(styles, /\.clinic-admin-member-controls\{[^}]*grid-template-columns:minmax\(130px,\.8fr\) minmax\(180px,1\.2fr\)/);
  assert.match(styles, /\.clinic-admin-member select\{[^}]*max-width:100%[^}]*min-width:0/);
  assert.match(styles, /@container clinic-team \(min-width:1120px\)/);
  assert.match(styles, /@container clinic-team \(max-width:860px\)/);
  assert.match(styles, /@container clinic-team \(max-width:460px\)/);
});
