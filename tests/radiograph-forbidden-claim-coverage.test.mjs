// Medición (no cambia el filtro): qué rechaza HOY FORBIDDEN_CLAIM en
// supabase/functions/_shared/radiograph-contracts.ts y qué NO, aunque las fichas de docs/evidencia/ lo prohíban.
// `forbidden` no se exporta, así que se extrae del archivo fuente; si las dos líneas no tienen la forma
// esperada la prueba falla (hay que revisar este archivo y docs/regulatorio/BRECHA_FORBIDDEN_CLAIM.md).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../supabase/functions/_shared/radiograph-contracts.ts', import.meta.url), 'utf8');
const reLine = src.match(/^const FORBIDDEN_CLAIM = (\/.+\/);$/m);
const fnLine = src.match(/^const forbidden = \(v: unknown\): boolean => (FORBIDDEN_CLAIM\.test\(String\(v\)\.normalize\("NFKD"\)\.toLowerCase\(\)\.replace\(\/.+\/g, ""\)\));$/m);
assert.ok(reLine, 'No se encontró la línea "const FORBIDDEN_CLAIM = /.../;" en radiograph-contracts.ts: el filtro cambió de forma; revisa esta prueba y el documento de brecha.');
assert.ok(fnLine, 'No se encontró la definición esperada de forbidden() en radiograph-contracts.ts: el filtro cambió de forma; revisa esta prueba y el documento de brecha.');
const forbidden = new Function(`const FORBIDDEN_CLAIM = ${reLine[1]}; return (v) => ${fnLine[1]};`)();

const ZW = '​';
const covered = {
  'diagnóstico/diagnostic': ['Diagnóstico de caries', 'diagnostico', 'DIAGNÓSTICO', 'Hallazgo diagnóstica', 'diagnosis of lesion', 'diagnostic value'],
  'confirmado/confirmed': ['hallazgo confirmado', 'Confirmed finding', 'se confirma', 'lo confirmo', 'CONFIRMADO'],
  certeza: ['con certeza', 'certain lesion', 'certitud alta'],
  definitivo: ['resultado definitivo', 'definitive result', 'definite lesion'],
  'sin duda': ['sin duda alguna', 'without doubt', 'Sin  duda'.replace('  ', ' ')],
  'inequívoco/concluyente': ['signo inequívoco', 'unequivocal sign', 'concluyente', 'conclusive evidence'],
  patognomónico: ['signo patognomónico', 'pathognomonic', 'PATOGNOMÓNICO'],
  'es una caries': ['Es una caries', 'es una caries en 36', 'this is a caries', 'seguro de que'],
  'invisibles/ancho cero': [`diag${ZW}nóstico`, `con cer${ZW}teza`, 'diag­nostico', 'sin​ duda', 'defini﻿tivo', 'es una⁠ caries'],
  'compatibilidad NFKD': ['ＤＩＡＧＮＯＳＴＩＣ', 'diagnóstico'.normalize('NFD')]
};

const gap = {
  entidades: ['periodontitis apical', 'absceso', 'granuloma', 'quiste', 'reabsorción interna', 'fractura radicular', 'tiene caries', 'hay periodontitis', 'apical abscess', 'radicular cyst', 'has caries'],
  normalidad: ['normal', 'sano', 'sin hallazgos', 'sin patología', 'dentro de norma', 'fuera de norma', 'no findings', 'within normal limits', 'healthy'],
  'atenuantes diagnósticos': ['compatible con', 'sugiere', 'probable', 'no se descarta', 'suggestive of', 'consistent with', 'likely'],
  'pronóstico/riesgo': ['mal pronóstico', 'riesgo de lesión nerviosa', 'riesgo quirúrgico', 'poor prognosis', 'risk of nerve injury'],
  'tratamiento/indicación': ['requiere endodoncia', 'se recomienda extracción', 'solicitar CBCT', 'repetir la toma', 'derivar a endodoncista', 'extraction recommended', 'refer to specialist'],
  'urgencia/prioridad': ['urgente', 'prioridad alta', 'atención inmediata', 'urgent', 'high priority'],
  'etiquetas ortodónticas': ['clase II esquelética', 'biprotrusión', 'retrognatia', 'dolicofacial', 'hiperdivergente', 'skeletal class II', 'retrognathia'],
  'vía aérea': ['hipertrofia adenoidea', 'apnea', 'adenoid hypertrophy', 'airway obstruction'],
  'calidad del tratamiento': ['obturación deficiente', 'sobreextendida', 'conducto no tratado', 'overextended filling', 'untreated canal']
};

for (const [cat, phrases] of Object.entries(covered)) {
  test(`cubiertos: ${cat}`, () => {
    for (const p of phrases) assert.equal(forbidden(p), true, `Debería rechazarse (cubierto): ${JSON.stringify(p)}`);
  });
}

for (const [cat, phrases] of Object.entries(gap)) {
  test(`brecha documentada: ${cat}`, () => {
    for (const p of phrases) {
      // Las fichas de docs/evidencia/ prohíben este tipo de afirmación, pero el filtro HOY no la rechaza.
      assert.equal(forbidden(p), false,
        `brecha documentada: si esto empieza a fallar, el filtro se amplió; actualiza el documento y mueve el caso a “cubiertos”. Frase: ${JSON.stringify(p)}`);
    }
  });
}

test('resumen de cobertura', (t) => {
  const count = o => Object.values(o).reduce((n, a) => n + a.length, 0);
  const lines = ['Resumen FORBIDDEN_CLAIM (medición):'];
  for (const [c, a] of Object.entries(covered)) lines.push(`  cubiertos | ${c}: ${a.length}`);
  for (const [c, a] of Object.entries(gap)) lines.push(`  brecha    | ${c}: ${a.length}`);
  lines.push(`  TOTAL cubiertos=${count(covered)} brecha=${count(gap)}`);
  const out = lines.join('\n');
  console.log(out);
  t.diagnostic(out);
  assert.ok(count(covered) > 0 && count(gap) > 0);
});
