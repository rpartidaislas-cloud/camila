# Brecha de cobertura del filtro FORBIDDEN_CLAIM

Esto es una **medición**, no una corrección. Lo fija `tests/radiograph-forbidden-claim-coverage.test.mjs`
sobre `supabase/functions/_shared/radiograph-contracts.ts` (líneas 44-45). La prueba no modifica el filtro.

El filtro normaliza (NFKD, minúsculas, sin marcas ni caracteres invisibles) y rechaza solo raíces de
afirmación de certeza o diagnóstico. No detecta entidades clínicas, normalidad, pronóstico ni indicaciones,
aunque las fichas de `docs/evidencia/` las prohíban.

| Categoría | Ejemplos | Estado | Frases medidas |
|---|---|---|---|
| diagnóstico / confirmado / certeza / definitivo / sin duda / concluyente / patognomónico / «es una caries» | «diagnóstico», «confirmado», «con certeza», «sin duda», «patognomónico» | Cubierto | 39 | Cubierto | 39 (con variantes de acento, mayúsculas, ancho cero y NFKD) |
| Entidades | «periodontitis apical», «absceso», «granuloma», «quiste», «tiene caries», «apical abscess» | Brecha | 11 |
| Normalidad | «normal», «sano», «sin hallazgos», «dentro de norma», «healthy» | Brecha | 9 |
| Atenuantes diagnósticos | «compatible con», «sugiere», «probable», «no se descarta» | Brecha | 7 |
| Pronóstico / riesgo | «mal pronóstico», «riesgo quirúrgico», «poor prognosis» | Brecha | 5 |
| Tratamiento / indicación | «requiere endodoncia», «se recomienda extracción», «solicitar CBCT», «derivar a» | Brecha | 7 |
| Urgencia / prioridad | «urgente», «prioridad alta», «urgent» | Brecha | 5 |
| Etiquetas ortodónticas | «clase II esquelética», «biprotrusión», «retrognatia», «dolicofacial» | Brecha | 7 |
| Vía aérea | «hipertrofia adenoidea», «apnea» | Brecha | 4 |
| Calidad del tratamiento | «obturación deficiente», «sobreextendida», «conducto no tratado» | Brecha | 5 |

Nota: `REPORT_PRIORITIES` incluye `urgent` como valor de enumeración; la brecha de «urgente» se refiere a texto libre.

## Alcance y decisiones pendientes

- Los ejemplos son frases sintéticas, no una lista exhaustiva ni validada contra un modelo real.
- Ampliar el filtro o crear vectores de prueba contra un modelo es decisión del asesor regulatorio.
- Cambiar el filtro **modifica el comportamiento de producción** (respuestas hoy aceptadas pasarían a rechazarse) y debe mantenerse idéntico en SQL y JS.
- Esto no afirma cumplimiento de ninguna norma.
- Si una prueba de «brecha documentada» empieza a fallar, el filtro se amplió: actualiza este documento y mueve el caso a «cubiertos».
