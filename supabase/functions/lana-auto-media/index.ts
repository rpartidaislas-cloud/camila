import { createClient } from 'npm:@supabase/supabase-js@2';
import { handleMedia, MAX_BODY } from '../_shared/lana-auto-media-core.mjs';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const secret = (Deno.env.get('SMYL_LANA_SCHEDULING_SECRET') || '').trim();
const reply = (status: number, body: unknown) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
Deno.serve(async req => {
  if (req.method !== 'POST') return reply(405, { ok: false });
  if (!req.headers.has('X-SMYL-Signature')) return reply(401, { ok: false });
  if (!req.body || Number(req.headers.get('content-length')) > MAX_BODY) return reply(413, { ok: false });
  try {
    const reader = req.body.getReader();
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let size = 0, raw = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY) { await reader.cancel(); return reply(413, { ok: false }); }
      raw += decoder.decode(value, { stream: true });
    }
    raw += decoder.decode();
    const response = await handleMedia({
      raw, signature: req.headers.get('X-SMYL-Signature'), secret,
      rpc: async (name: string, params: Record<string, unknown>) => {
        const { data, error } = await db.rpc(name, params);
        if (error) throw new Error('unavailable');
        return data;
      },
      sign: async (path: string, seconds: number) => {
        const { data, error } = await db.storage.from('smyl-assistant-media').createSignedUrl(path, seconds);
        if (error || !data?.signedUrl) throw new Error('unavailable');
        return data.signedUrl;
      },
    });
    return reply(response.status, response.body);
  } catch { return reply(400, { ok: false }); }
});
