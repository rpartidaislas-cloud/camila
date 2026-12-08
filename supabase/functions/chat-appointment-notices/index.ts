import { lanaRequest, smylAdmin } from "../_shared/lana-linked.ts";
import { authenticatedCron, runNotices } from "../_shared/chat-appointment-notices.mjs";

const deps = {
  async worker(action:string, data:Record<string,unknown>) {
    const result=await smylAdmin.rpc("smyl_chat_notice_worker",{p_action:action,p_data:data});
    if(result.error) throw new Error("notice_storage");
    return result.data;
  },
  send(tenant:string, conversation:string, id:string, body:Record<string,unknown>) {
    return lanaRequest(tenant,"/inbox/conversations/"+conversation+"/appointment-notice",{
      method:"POST", headers:new Headers({
        "X-SMYL-Actor-Id":tenant,"X-SMYL-Actor-Role":"owner","X-SMYL-Actor-Name-Encoded":"Agenda%20SMYL",
        "Idempotency-Key":id,"Content-Type":"application/json",
      }),body:JSON.stringify(body),
    },30000);
  },
};

Deno.serve(async (req:Request)=>{
  if(req.method!=="POST") return new Response(null,{status:405});
  if(!authenticatedCron(req.headers.get("X-SMYL-Cron-Secret"),(Deno.env.get("SMYL_REMINDERS_CRON_SECRET")||"").trim()))
    return new Response(null,{status:401});
  try {
    const summary=await runNotices(deps);
    return Response.json({summary},{status:summary.storage_error?503:200,headers:{"Cache-Control":"no-store"}});
  } catch {
    return Response.json({ok:false},{status:503});
  }
});
