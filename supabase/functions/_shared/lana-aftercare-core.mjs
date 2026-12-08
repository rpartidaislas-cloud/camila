// Only the private worker supplies destinations. Never accept a phone number, text or media URL from cron.
const uid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const utf8 = new TextEncoder();
const reason = {
  whatsapp_template_required:'Fuera de las 24 horas de WhatsApp se requiere una plantilla aprobada. Revisa el chat.',
  whatsapp_template_invalid:'Verifica la plantilla de utilidad aprobada y su contenido.',
  template_unavailable:'La plantilla dejó de estar disponible. Verifica su aprobación y contenido.',
  conversation_missing:'El número no coincide con una conversación de paciente verificada.',
  whatsapp_optout:'El contacto no admite mensajes automáticos.',
  conversation_paused:'El chat está pausado o requiere atención del equipo.',
  channel_unavailable:'Revisa la conexión de WhatsApp de la clínica.',
  inbox_rate_limited:'Se alcanzó el límite de mensajes. Revisa el chat.',
  attachment_upload_failed:'No se pudo comprobar el archivo. Revisa el material en la biblioteca.',
  provider_rejected:'WhatsApp rechazó el mensaje. Revisa el chat.',
  invalid_aftercare:'Revisa el archivo, el mensaje y las opciones de seguimiento.',
  aftercare_changed:'Cambió la autorización, el canal o la ventana de atención.',
  aftercare_unavailable:'No se pudo verificar la autorización. Revisa el chat.',
  inbox_forbidden:'Revisa los permisos y la conexión de la clínica.',
  template_invalid:'La plantilla no coincide con la versión aprobada.',
};
const uncertain = {status:'unknown',reason:'Entrega sin confirmar. Revisa el chat antes de volver a contactar al paciente.'};
export function approvedTemplates(items) {
  return (Array.isArray(items)?items:[]).filter(t => t && uid.test(t.id) &&
    t.header_type==='NONE' && t.variable_count===0 && (!t.category || t.category==='UTILITY') &&
    (!t.status || t.status==='APPROVED') && typeof t.body==='string' && t.body.trim() && t.body.length<=2000 && !t.body.includes('{{'))
    .map(({id,name,language,body})=>({id,name,language,body:body.trim()}));
}
// Verifica la firma de LANA antes de mirar el contenido. Devuelve el cuerpo o un código HTTP.
async function signedBody(raw,signature,secret) {
  if (typeof raw!=='string'||utf8.encode(raw).length>4096 || !secret || secret.length<32 || !/^sha256=[a-f0-9]{64}$/.test(signature||'')) return 401;
  const key=await crypto.subtle.importKey('raw',utf8.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['verify']);
  const bytes=Uint8Array.from(signature.slice(7).match(/../g),p=>parseInt(p,16));
  if(!await crypto.subtle.verify('HMAC',key,bytes,utf8.encode('smyl-aftercare:v1\n'+raw)))return 401;
  try { return JSON.parse(raw); } catch { return 400; }
}
export function signedAction(raw) {
  try { const a=JSON.parse(raw)?.action; return typeof a==='string'?a:null; } catch { return null; }
}
// Ensayo: canjea un código de prueba. Solo regresa el estado y, si es válido, el texto del protocolo.
export async function acceptTrial(raw,signature,secret,redeem,now=Date.now()) {
  const b=await signedBody(raw,signature,secret);
  if (typeof b==='number') return {status:b,body:{ok:false}};
  if (b?.version!==1 || b.action!=='trial' || !Number.isSafeInteger(b.at) || Math.abs(now-b.at)>60000 ||
      ![b.tenant_id,b.lana_tenant_id].every(v=>typeof v==='string' && uid.test(v)) ||
      !/^[a-f0-9]{64}$/.test(b.event_id) || typeof b.code!=='string' || !/^[0-9A-F]{6}$/.test(b.code)) return {status:400,body:{ok:false}};
  const r=await redeem({tenant_id:b.tenant_id,lana_tenant_id:b.lana_tenant_id,code:b.code,event_id:b.event_id});
  const status=['valid','used','expired','unknown'].includes(r?.status)?r.status:'unknown';
  if (status!=='valid') return {status:200,body:{ok:true,status}};
  const service_name=String(r.service_name||'').slice(0,120), instructions=String(r.instructions||'').trim().slice(0,1000);
  if (!service_name || !instructions) return {status:200,body:{ok:true,status:'unknown'}};
  return {status:200,body:{ok:true,status,service_name,instructions}};
}
export async function acceptReply(raw,signature,secret,worker,now=Date.now()) {
  const b=await signedBody(raw,signature,secret);
  if (typeof b==='number') return b;
  if (b?.version!==1 || b.action!=='reply' || !Number.isSafeInteger(b.at) || Math.abs(now-b.at)>60000 ||
      ![b.tenant_id,b.lana_tenant_id,b.conversation_id,b.job_id].every(v=>typeof v==='string' && uid.test(v)) ||
      !/^[a-f0-9]{64}$/.test(b.event_id) || !['well','discomfort','contact','review'].includes(b.answer))return 400;
  const {tenant_id,lana_tenant_id,conversation_id,job_id,event_id,answer}=b;
  const result=await worker('reply',{tenant_id,lana_tenant_id,conversation_id,job_id,event_id,answer});
  return result?.status==='recorded'?200:409;
}

// Claim under a row lock, revalidate immediately before dispatch, and never retry an uncertain provider response.
export async function deliverOne({worker,sign,send}) {
  const row=await worker('claim',{});
  if(row.status!=='ready')return row.status;
  const job_id=row.job_id;
  const finish=async state=>(await worker('finish',{job_id,...state})).status;
  let media;
  if(row.asset) {
    try {
      const [folder,object,...rest]=row.asset.split('/');
      if(folder!==row.tenant_id||rest.length||!/^[a-f0-9-]{36}(?:--|~)[a-zA-Z0-9._-]{1,120}$/.test(object)||
        !(row.media_kind==='image'?/\.(png|jpe?g)$/i.test(object):row.media_kind==='video'&&/\.mp4$/i.test(object)))throw Error();
      const url=await sign(row.asset);
      if(typeof url!=='string'||!url.startsWith('https://'))throw Error();
      media={kind:row.media_kind,url};
    } catch {return finish({status:'blocked',reason:reason.attachment_upload_failed});}
  }
  const current=await worker('check',{job_id});
  if(current?.status!=='ready')return current?.status||'skip';
  if(['tenant_id','conversation_id','expected_phone','text','kind','asset','media_kind','template_id','template_body'].some(k=>row[k]!==current[k]))
    return finish({status:'blocked',reason:reason.aftercare_changed});
  const {tenant_id,conversation_id,expected_phone,kind,text,template_id,template_body}=current;
  let remote;
  try {
    remote=await send({tenant_id,conversation_id,job_id,body:{tenant_id,kind,text,expected_phone,
      ...(template_id?{template_id,template_body,template_variables:[]}:{}),...(media?{media}:{})}});
  } catch {return finish(uncertain);}
  const r=remote?.body;
  if(remote?.response?.ok && r?.ok===true && typeof r.provider_id==='string' && /^[\x21-\x7e]{1,512}$/.test(r.provider_id)
    && ((r.mode==='template' && template_id && r.media_sent===false) ||
        (media?r.mode===media.kind&&r.media_sent===true:r.mode==='text'&&r.media_sent===false))) {
    return finish({status:'sent',provider_id:r.provider_id,mode:r.mode,media_sent:r.media_sent});
  }
  if(!remote?.response?.ok && r?.ok===false && Object.hasOwn(reason,r.code))return finish({status:'blocked',reason:reason[r.code]});
  return finish(uncertain);
}

export async function dispatchDue(deps,now=Date.now) {
  const counts={sent:0,blocked:0,unknown:0};
  const start=now();
  // At most four concurrent recipients. Each task is claimed immediately before it is dispatched.
  for(let batch=0;batch<4 && now()-start<34000;batch++) {
    const rows=await Promise.all(Array.from({length:4},()=>deliverOne(deps).catch(()=> 'error')));
    for(const key of rows)counts[key]=(counts[key]||0)+1;
    if(rows.includes('empty')||rows.includes('error'))break;
  }
  return counts;
}
