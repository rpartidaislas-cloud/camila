// Jobs are private to SMYL. Do not accept destination numbers or overrides from callers.
export function authenticatedCron(value, secret) {
  if (typeof secret !== 'string' || secret.length < 32 || typeof value !== 'string' || value.length !== secret.length) return false;
  let difference = 0;
  for (let i=0; i<secret.length; i++) difference |= value.charCodeAt(i) ^ secret.charCodeAt(i);
  return difference === 0;
}

const retryable = new Set(['send_in_progress','notice_unavailable','inbox_rate_limited','transport_unavailable']);
const known = new Set([...retryable,'whatsapp_template_required','whatsapp_optout','conversation_missing','channel_unavailable',
  'inbox_forbidden','invalid_appointment_notice','appointment_elapsed','idempotency_conflict','provider_rejected','send_unknown']);

async function deliver({worker,send}, claim) {
  const {id,claim_id} = claim;
  const lock = {id,claim_id};
  const prepared = await worker('prepare',lock);
  if (!prepared) return 'skipped';
  const {conversation_id,...body} = prepared;
  let status = 'failed', reason = 'send_unknown';
  try {
    const result = await send(body.tenant_id,conversation_id,id,body);
    if (result.response.ok && result.body?.ok === true && typeof result.body.provider_id === 'string' && result.body.provider_id.trim()) {
      status = 'sent';
    } else if (known.has(result.body?.code)) {
      reason = result.body.code;
    } else if (result.response.status === 429) reason='inbox_rate_limited';
  } catch {
    // The same key is mandatory even after a timeout. LANA reconciles it before any new attempt.
    reason='transport_unavailable';
  }
  if (status!=='sent' && retryable.has(reason)) status='retry';
  const receipt = await worker('finish',{...lock,status,reason:status==='sent'?null:reason});
  return receipt?.status || 'stale';
}

export async function runNotices(deps) {
  const jobs=await deps.worker('claim',{});
  if (!Array.isArray(jobs)) throw new Error('invalid_batch');
  const results=await Promise.allSettled(jobs.map(job=>deliver(deps,job)));
  const summary={};
  for (const result of results) {
    const key=result.status==='fulfilled'?result.value:'storage_error';
    summary[key]=(summary[key]||0)+1;
  }
  return summary;
}
