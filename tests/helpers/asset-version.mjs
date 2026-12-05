// Comprueba que un recurso del cliente (app.html, sw.js, copia móvil) se publique con una versión
// de caché (?v=N) igual o mayor a la de la etapa que lo introdujo. Así la prueba no se rompe cada vez
// que otra etapa sube el número.
import assert from 'node:assert/strict';

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// Todas las versiones con que `asset` aparece en `text` (p. ej. 'smyl-connections.js' -> [35]).
export function assetVersions(text, asset) {
  const re = new RegExp(`(?<![\\w-])${escape(asset)}\\?v=(\\d+)`, 'g');
  return [...String(text).matchAll(re)].map((m) => Number(m[1]));
}

// Falla si el recurso no aparece o si alguna aparición tiene una versión menor que `min`.
export function assertAssetVersionAtLeast(text, asset, min, label = '') {
  const prefix = label ? `${label}: ` : '';
  const versions = assetVersions(text, asset);
  assert.ok(versions.length > 0, `${prefix}falta ${asset}?v=N (mínimo v${min})`);
  const low = versions.filter((v) => v < min);
  assert.ok(low.length === 0, `${prefix}${asset} está en v${low.join(', v')}; se esperaba v${min} o mayor`);
}

// Posición de la primera aparición de `asset?v=N` (para comprobar orden de carga sin fijar N); -1 si no está.
export function assetIndex(text, asset) {
  const m = new RegExp(`(?<![\\w-])${escape(asset)}\\?v=\\d+`).exec(String(text));
  return m ? m.index : -1;
}
