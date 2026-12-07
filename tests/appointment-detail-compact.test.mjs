import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const schedule = read('smyl-schedule.js');
const styles = read('smyl-schedule.css');
const app = read('app.html');
const worker = read('sw.js');

test('la ficha de la cita prioriza la lectura y evita tarjetas anidadas', () => {
  assert.match(schedule, /sched-ficha-when/);
  assert.match(schedule, /sched-ficha-facts/);
  assert.match(styles, /\.sched-ficha-facts\{[^}]*grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
  assert.match(styles, /\.sched-ficha-facts li,[^}]*border:0[^}]*background:transparent/);
  assert.doesNotMatch(styles, /\.sched-ficha-when\{[^}]*linear-gradient/);
  assert.match(styles, /dialog\.schedule-dialog:has\(\.sched-ficha\)\{[^}]*width:min\(760px/);
});

test('mensajes, avisos y duración se abren sólo cuando hacen falta', () => {
  assert.match(schedule, /data-ficha-notices-wrap/);
  assert.match(schedule, /data-ficha-messages-wrap hidden/);
  assert.match(schedule, /messageWrap\.addEventListener\('toggle'/);
  assert.match(schedule, /!messageWrap\.open\|\|messageWrap\.dataset\.mounted/);
  assert.match(schedule, /sched-extra-adjust/);
  assert.match(styles, /\.sched-ficha-disclosure>summary\{[^}]*min-height:42px/);
});

test('la barra inferior conserva una sola jerarquía de acciones', () => {
  assert.match(schedule, /<details class="sched-ficha-more"><summary>Más acciones<\/summary>/);
  assert.match(schedule, /<div class="sched-ficha-main">'\+mainButton/);
  assert.match(schedule, /<div role="menu">'\+rescheduleButton\+patientButtons/);
  assert.match(schedule, /sched-ficha-menu-item[^>]*data-open-clinical-tools/);
  assert.match(schedule, /sched-ficha-menu-item[^>]*data-open-patient/);
  assert.match(styles, /\.sched-ficha-main \.btn\{min-height:38px/);
  assert.match(styles, /\.sched-ficha-menu-item\{[^}]*min-height:38px/);
  assert.match(styles, /body:has\(#schedule-dialog\[open\] \.sched-ficha\) :is\(\.fab-wrap,#smyl-mila-dock\)\{display:none!important\}/);
});

test('la ficha compacta se distribuye igual en web y PWA', () => {
  assertAssetVersionAtLeast(app, 'smyl-schedule.js', 75);
  assertAssetVersionAtLeast(app, 'smyl-schedule.css', 41);
  assertAssetVersionAtLeast(worker, 'smyl-schedule.js', 75);
  assertAssetVersionAtLeast(worker, 'smyl-schedule.css', 41);
  assert.match(worker, /appointment-detail-compact-v1/);
  for (const file of ['app.html', 'sw.js', 'smyl-schedule.js', 'smyl-schedule.css']) {
    assert.equal(read(file), read(`mobile/www/${file}`), `${file} no coincide con mobile/www`);
  }
});
