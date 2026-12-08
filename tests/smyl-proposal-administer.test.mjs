import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { assertAssetVersionAtLeast } from './helpers/asset-version.mjs';

const read = (p) => fs.readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const js = read('smyl-proposals.js');

test('la cotización se alimenta del Tratamiento y ya no invita a armar la lista otra vez', () => {
  assert.match(js, /La lista viene del Tratamiento: ahí se arma\./);
  assert.match(js, /Arma la lista de servicios en Tratamiento y vuelve aquí; se actualiza sola\./);
  // el armado manual queda como extra escondido, no como acción principal
  assert.match(js, /proposal-extras[\s\S]{0,200}Agregar un concepto extra · material, laboratorio…/);
  assert.match(js, /b\('\+ Servicio del catálogo',openServicePicker\)/);
  assert.doesNotMatch(js, /b\('\+ Agregar servicio',openServicePicker,'btn btn-primary'\)/, 'ya no es el botón principal');
});

test('el descuento general parte del precio de lista, no se acumula y se restaura con 0 %', () => {
  assert.match(js, /function applyDiscount\(value\)/);
  assert.match(js, /pct<0\|\|pct>90/, 'solo de 0 a 90 %');
  assert.match(js, /list\*\(1-pct\/100\)/, 'siempre desde el precio de lista');
  assert.match(js, /row\.dataset\.priceManual=pct>0\?'1':''/, 'un precio descontado no lo pisa el cambio de sucursal; con 0 % vuelve a seguirla');
  assert.match(js, /function paintDiscounts\(\)/);
  assert.match(js, /Ahorro para el paciente: /);
  // El cálculo no toca el documento guardado: solo escribe el precio final de cada renglón.
  assert.match(js, /input\.value=\(Math\.round\(list\*\(1-pct\/100\)\)\/100\)\.toFixed\(2\)/);
});

test('web y móvil publican la cotización con sus versiones nuevas', () => {
  for (const f of ['smyl-proposals.js', 'smyl-proposals.css', 'app.html', 'sw.js']) assert.equal(read('mobile/www/' + f), read(f), f + ' sincronizado');
  assertAssetVersionAtLeast(read('app.html'), 'smyl-proposals.js', 37);
  assertAssetVersionAtLeast(read('app.html'), 'smyl-proposals.css', 26);
  assertAssetVersionAtLeast(read('sw.js'), 'smyl-proposals.js', 37);
  assert.match(read('smyl-proposals.css'), /\.proposal-discount\{/);
});
