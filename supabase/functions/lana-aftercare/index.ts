import { makeCors } from '../_shared/cors.ts';
import { requireUser } from '../_shared/auth.ts';
import { lanaRequest, smylAdmin } from '../_shared/lana-linked.ts';
import { acceptReply, acceptTrial, approvedTemplates, dispatchDue, signedAction } from '../_shared/lana-aftercare-core.mjs';

const worker = async (action:string,data:Record<string,unknown>) => {
  const {data:result,error}=await smylAdmin.rpc('smyl_aftercare_worker',{p_action:action,p_data:data});
  if(error)throw new Error('aftercare_storage');
  return result;
};
const headers = (tenant:string,key?:string) => new Headers({
  'X-SMYL-Actor-Id':tenant,'X-SMYL-Actor-Role':'owner','X-SMYL-Actor-Name-Encoded':'SMYL%20Posconsulta',
  ...(key?{'Idempotency-Key':key}:{}),
});
const deps = {
  worker,
  sign:async (asset:string)=>{
    const {data,error}=await smylAdmin.storage.from('smyl-assistant-media').createSignedUrl(asset,180);
    if(error||!data?.signedUrl)throw new Error('asset_unavailable');
    return data.signedUrl;
  },
  send:({tenant_id,conversation_id,job_id,body}:{tenant_id:string;conversation_id:string;job_id:string;body:unknown})=>
    lanaRequest(tenant_id,'/inbox/conversations/'+conversation_id+'/aftercare',
      {method:'POST',headers:headers(tenant_id,job_id),body:JSON.stringify(body)},30000),
};
function sameSecret(given:string,expected:string){
  if(expected.length<32||given.length!==expected.length)return false;
  let diff=0;
  for(let i=0;i<given.length;i++)diff|=given.charCodeAt(i)^expected.charCodeAt(i);
  return diff===0;
}
Deno.serve(async req=>{
  const cors=makeCors(req);
  const json=(status:number,body:unknown)=>Response.json(body,{status,headers:{...cors,'Cache-Control':'no-store'}});
  if(req.method==='OPTIONS')return new Response('ok',{headers:cors});
  if(req.method!=='POST')return json(405,{ok:false});
  try{
    if(req.headers.has('X-SMYL-Cron-Secret')){
      if(!sameSecret(req.headers.get('X-SMYL-Cron-Secret')||'',(Deno.env.get('SMYL_REMINDERS_CRON_SECRET')||'').trim()))return json(401,{ok:false});
      const summary=await dispatchDue(deps);
      return json(summary.error?503:200,{ok:!summary.error,summary});
    }
    if(!req.body||Number(req.headers.get('content-length'))>4096)return json(413,{ok:false});
    const reader=req.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
    let size=0, raw='';
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size+=value.byteLength;
      if(size>4096){await reader.cancel();return json(413,{ok:false});}
      raw+=decoder.decode(value,{stream:true});
    }
    raw+=decoder.decode();
    if(req.headers.has('X-SMYL-Signature')&&signedAction(raw)==='trial'){
      const redeem=async (data:Record<string,unknown>)=>{
        const {data:result,error}=await smylAdmin.rpc('smyl_aftercare_trial_redeem',{p_data:data});
        if(error)throw new Error('aftercare_storage');
        return result;
      };
      const r=await acceptTrial(raw,req.headers.get('X-SMYL-Signature'),(Deno.env.get('SMYL_LANA_SCHEDULING_SECRET')||'').trim(),redeem);
      return json(r.status,r.body);
    }
    if(req.headers.has('X-SMYL-Signature')){
      const status=await acceptReply(raw,req.headers.get('X-SMYL-Signature'),(Deno.env.get('SMYL_LANA_SCHEDULING_SECRET')||'').trim(),worker);
      return json(status,{ok:status===200});
    }
    const auth=await requireUser(req,cors);
    if(auth.response)return auth.response;
    const tenant=auth.tenantId;
    if(!tenant||auth.user?.id!==tenant)return json(403,{ok:false});
    let b;
    try{b=JSON.parse(raw);}catch{return json(400,{ok:false});}
    if(b?.action!=='templates'||b.tenant_id!==tenant)return json(403,{ok:false});
    const remote=await lanaRequest(tenant,'/inbox/whatsapp/templates',{method:'GET',headers:headers(tenant)});
    if(!remote.response.ok)return json(502,{error:'No se pudieron verificar las plantillas de WhatsApp.'});
    return json(200,{ok:true,templates:approvedTemplates(remote.body.templates)});
  } catch {return json(503,{ok:false,error:'No se pudo completar la operación de posconsulta.'});}
});
