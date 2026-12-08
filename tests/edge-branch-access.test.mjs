import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL('../' + f, import.meta.url), 'utf8');

// Fase 2B: las funciones edge usan la llave de servicio, que se salta las reglas de la base de datos. Cada una debe
// comprobar por sí misma que quien llama pueda ver el objeto que pide (su sucursal y su asignación).
test('meta-send solo envía a conversaciones que la persona puede ver', () => {
  const src = read('supabase/functions/meta-send/index.ts');
  const check = src.indexOf('smyl_chat_visible');
  assert.ok(check > 0, 'consulta smyl_chat_visible');
  assert.match(src, /p_actor:\s*user\.id/, 'el actor sale de la sesión, no del cuerpo');
  assert.ok(check < src.indexOf('enviarWhatsApp(canalRow'), 'la comprobación va antes de enviar nada a Meta');
  assert.match(src, /visible\.data !== true/);
});
