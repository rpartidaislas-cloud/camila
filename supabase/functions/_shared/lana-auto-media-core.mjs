// Private LANA → SMYL bridge. No patient identifiers except a scoped conversation
// id and a digest of the inbound event. No message text or bearer URLs in logs.
export const MAX_BODY = 8192;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const encoder = new TextEncoder();
const reject = status => ({ status, body: { ok: false } });
const ok = data => ({ status: 200, body: { ok: true, ...data } });
const checks = ['accepted','failed','cancelled','unknown'];

async function authorized(secret, raw, signature) {
  if (!secret || secret.length < 32 || !/^sha256=[0-9a-f]{64}$/.test(signature || '')) return false;
  const bytes = Uint8Array.from(signature.slice(7).match(/../g), pair => Number.parseInt(pair, 16));
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);
  return crypto.subtle.verify('HMAC', key, bytes, encoder.encode('smyl-auto-media:v1\n' + raw));
}

export async function handleMedia({ secret, raw, signature, now = Date.now(), rpc, sign }) {
  if (typeof raw !== 'string' || encoder.encode(raw).length > MAX_BODY) return reject(413);
  if (!(await authorized(secret, raw, signature))) return reject(401);
  let b;
  try { b = JSON.parse(raw); } catch { return reject(400); }
  if (b?.version !== 1 || !Number.isFinite(b.at) || Math.abs(now - b.at) > 60000 ||
      ![b.tenant_id, b.lana_tenant_id, b.conversation_id].every(id => typeof id === 'string' && uuid.test(id))) return reject(400);
  const scope = { p_tenant_id: b.tenant_id, p_lana_tenant_id: b.lana_tenant_id, p_conversation_id: b.conversation_id };
  const check = args => rpc('smyl_check_auto_media', args);
  const finish = (args, status, id = null) => rpc('smyl_finish_auto_media', { ...args, p_status: status, p_provider_id: id });
  try {
    if (b.action === 'claim') {
      if (!['whatsapp','instagram','messenger'].includes(b.channel) ||
          typeof b.event_id !== 'string' || !/^[a-f0-9]{64}$/.test(b.event_id) ||
          typeof b.message !== 'string' || !b.message.trim() || b.message.length > 1600 ||
          !Number.isFinite(b.received_at) || now - b.received_at >= 86400000 || b.received_at > now + 60000) return reject(400);
      const row = await rpc('smyl_claim_auto_media', { ...scope, p_channel: b.channel, p_event_id: b.event_id, p_message: b.message });
      if (row?.status === 'menu') {
        if (!Array.isArray(row.choices) || !row.choices.length || row.choices.length > 10 ||
            !row.choices.every(x => typeof x === 'string' && /^(image|video):(overview|types|procedure|results|care)$/.test(x))) return reject(409);
        return ok({ status: 'menu', choices: row.choices });
      }
      if (['none','ambiguous','repeat','duplicate','exhausted'].includes(row?.status)) return ok({ status: row.status });
      if (row?.status !== 'claimed' || !uuid.test(row.claim_id)) return reject(409);
      const args = { ...scope, p_claim_id: row.claim_id };
      try {
        const [folder, name, ...rest] = String(row.asset || '').split('/');
        const valid = row.kind === 'image' ? /\.(?:jpe?g|png)$/i : row.kind === 'video' ? /\.mp4$/i : null;
        if (!valid || folder !== b.tenant_id || rest.length || !/^[a-f0-9-]{36}(?:--|~)[a-zA-Z0-9._-]{1,120}$/.test(name || '') ||
            !valid.test(name) || typeof row.reply_text !== 'string' || !row.reply_text.trim() || row.reply_text.length > 1000) {
          await finish(args, 'failed');
          return reject(409);
        }
        if (await check(args) !== true) { await finish(args, 'cancelled'); return ok({ status: 'none' }); }
        const url = await sign(row.asset, 120);
        if (typeof url !== 'string' || !url.startsWith('https://')) throw new Error('unavailable');
        return ok({ status: 'claimed', claim_id: row.claim_id, url, kind: row.kind, text: row.reply_text });
      } catch {
        await finish(args, 'failed').catch(() => {});
        return reject(503);
      }
    }
    if (typeof b.claim_id !== 'string' || !uuid.test(b.claim_id)) return reject(400);
    const args = { ...scope, p_claim_id: b.claim_id };
    if (b.action === 'check') return ok({ allowed: await check(args) === true });
    if (b.action !== 'finish' || !checks.includes(b.status)) return reject(400);
    const provider = b.provider_id ?? null;
    if (b.status === 'accepted' ? (typeof provider !== 'string' || !/^[\x21-\x7e]{1,512}$/.test(provider)) : provider !== null) return reject(400);
    const result = await finish(args, b.status, provider);
    return ok({ status: result?.status });
  } catch {
    return reject(503);
  }
}
