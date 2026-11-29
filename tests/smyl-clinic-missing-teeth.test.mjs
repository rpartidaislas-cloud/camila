import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const js = readFileSync(new URL('../smyl-clinic.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../smyl-clinic.css', import.meta.url), 'utf8');

test('el plan avisa cuántos servicios por pieza siguen sin piezas', () => {
  assert.match(js, /function paintMissingTeeth\(\)/);
  assert.match(js, /'Faltan piezas en ' \+ pending\.length \+ ' servicios\.'/);
  assert.match(js, /needsTeeth\(snap\) && !JSON\.parse\(row\.dataset\.teeth \|\| '\[\]'\)\.length/);
  assert.match(js, /paintMissingTeeth\(\);\n\s+renderSuggestions\(\)/);
  assert.match(js, /form\.append\(plan, suggestions, missing, list,/);
  assert.match(css, /\.clinic-missing-teeth\[hidden\]\{display:none\}/);
});
