import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ui = readFileSync(new URL('../smyl-reminders.js', import.meta.url), 'utf8');
const migration = readFileSync(new URL('../supabase/migrations/20261206100000_smyl_quote_auto_followup.sql', import.meta.url), 'utf8');

test('la configuración de mensajes automáticos incluye el seguimiento de cotizaciones', () => {
  assert.match(ui, /templateSection\('quote', 'Seguimiento de cotizaciones'/);
  assert.match(ui, /kind: 'quote', enabled: form\.elements\.quote_enabled\.checked/);
  assert.match(ui, /flowRow\('Seguimiento de cotizaciones', 'A los 3, 7 y 15 días si no responden'/);
  assert.match(ui, /de 5 activos/);
});

test('los datos de cotización solo se ofrecen en su sección y los de cita no', () => {
  assert.match(ui, /QUOTE_SOURCES = \['patient_first_name', 'patient_name', 'proposal_title', 'proposal_folio', 'clinic', 'text'\]/);
  assert.match(ui, /section === 'quote' \? QUOTE_SOURCES\.indexOf\(key\) >= 0 : !\/\^proposal_\/\.test\(key\)/);
});

test('la migración es aditiva, no abre la tabla a clientes y limita los escalones a 3, 7 y 15 días', () => {
  assert.match(migration, /add column if not exists quote_enabled boolean not null default false/);
  assert.match(migration, /revoke all on public\.smyl_quote_followup_messages from public, anon, authenticated/);
  assert.match(migration, /unique \(proposal_id, proposal_revision, step\)/);
  assert.match(migration, /array\[3, 7, 15\]/);
  assert.match(migration, /ev\.occurred_at >= s\.quote_since/);
  assert.doesNotMatch(migration, /grant (select|insert|update|delete) on public\.smyl_quote_followup_messages/);
});
