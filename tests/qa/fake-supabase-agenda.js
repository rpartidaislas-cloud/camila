(function(){
  const T='11111111-1111-4111-8111-111111111111';
  const now=new Date().toISOString();
  const db={
    camila_tenants:[{id:T,nombre:'Dd',email:'dd@clinica.mx',plan:'profesional',limite_diagnosticos:40,diagnosticos_usados:0,activo:true,vence_en:new Date(Date.now()+30*864e5).toISOString(),config:{},created_at:now}],
    camila_usuarios:[],
    camila_pacientes:[
      {id:'p1000000-0000-4000-8000-000000000001',tenant_id:T,nombre:'Paciente de LANA',apellido:'',email:'',telefono:'523337749962',created_at:now,notas:'',alertas_medicas:[]},
      {id:'p2000000-0000-4000-8000-000000000002',tenant_id:T,nombre:'Rich',apellido:'',email:'',telefono:'3313445614',created_at:now,notas:'',alertas_medicas:[]},
      {id:'p3000000-0000-4000-8000-000000000003',tenant_id:T,nombre:'La doña 2',apellido:'',email:'',telefono:'',created_at:now,notas:'',alertas_medicas:[]},
    ],
  };
  const now2=Date.now(),iso=(h)=>new Date(now2-h*3600e3).toISOString();
  db.smyl_services=[{id:'s1',tenant_id:T,name:'Limpieza dental',reference_price:800,active:true,fiscal_status:'reviewed',tax_treatment:'exempt',tax_rate:0},{id:'s2',tenant_id:T,name:'Revisión',reference_price:0,active:true,fiscal_status:'reviewed',tax_treatment:'exempt',tax_rate:0}];
  db.smyl_branches=[{id:'b1',tenant_id:T,name:'Principal',is_default:true,active:true}];
  const P1='p1000000-0000-4000-8000-000000000001',P2='p2000000-0000-4000-8000-000000000002',P3='p3000000-0000-4000-8000-000000000003';
  db.smyl_appointments=[
    {id:'a1',tenant_id:T,patient_id:P1,service_id:'s1',branch_id:'b1',starts_at:iso(2),status:'arrived'},
    {id:'a2',tenant_id:T,patient_id:P2,service_id:'s1',branch_id:'b1',starts_at:iso(3),status:'in_progress'},
    {id:'a3',tenant_id:T,patient_id:P3,service_id:'s1',branch_id:'b1',starts_at:iso(5),status:'completed'},
    {id:'a4',tenant_id:T,patient_id:P1,service_id:'s2',branch_id:'b1',starts_at:iso(1),status:'arrived'},
    {id:'a5',tenant_id:T,patient_id:P2,service_id:'s1',branch_id:'b1',starts_at:iso(24),status:'completed'},
    {id:'a6',tenant_id:T,patient_id:P3,service_id:'s1',branch_id:'b1',starts_at:iso(-24),status:'confirmed'},
    {id:'a8',tenant_id:T,patient_id:P3,service_id:'s1',branch_id:'b1',starts_at:iso(26),status:'no_show'}];
  db.smyl_finance_settings=[];
  db.smyl_finance_charges=[{id:'c1',tenant_id:T,patient_id:P2,appointment_id:'a5',status:'open',total_amount:800,paid:800,created_at:iso(20),concept:'Limpieza',due_on:null},{id:'c2',tenant_id:T,patient_id:P2,appointment_id:'a2',status:'open',total_amount:1200,paid:500,created_at:iso(2),concept:'Resina',due_on:null}];
  db.smyl_appointment_no_charge=[];
  db.smyl_professionals=[{id:'pr1',tenant_id:T,display_name:'Dra. Ana',specialty:'General',color_token:'teal',active:true}];
  db.smyl_rooms=[{id:'r1',tenant_id:T,branch_id:'b1',name:'Sillón 1',active:true}];
  db.smyl_appointments.forEach(a=>{a.professional_id='pr1';a.room_id='r1';a.ends_at=new Date(new Date(a.starts_at).getTime()+3600e3).toISOString();a.updated_at=a.starts_at;a.extra_minutes=0;});
  window.__db=db;
  window.__calls=[];
  function chain(table){
    const q={table,filters:[],single:false,op:null,payload:null,opts:null};
    const api=new Proxy(function(){},{
      get(_,prop){
        if(prop==='then'){return (res,rej)=>{
          if(window.__missing&&window.__missing.includes(table)){window.__calls.push(['from',table]);return Promise.resolve({data:null,error:{code:'42P01',message:'relation "'+table+'" does not exist'}}).then(res,rej);}
          if(window.__failing&&window.__failing.includes(table)){return Promise.resolve({data:null,error:{code:'XX000',message:'boom'}}).then(res,rej);}
          const WR=window.__fakeWrites&&(table==='smyl_service_categories'||table==='smyl_services');
          if(WR&&q.op){
            const all=db[table]=db[table]||[];
            const hit=r=>q.filters.every(f=>f[2]==='in'?f[1].includes(r[f[0]]):r[f[0]]===f[1]);
            const list=Array.isArray(q.payload)?q.payload:[q.payload];
            window.__calls.push(['write',table,q.op,JSON.parse(JSON.stringify(q.payload||null)),q.filters.slice()]);
            if(q.op==='insert')list.forEach(x=>all.push(Object.assign({},x)));
            if(q.op==='upsert'){const ks=String((q.opts&&q.opts.onConflict)||'').split(',').filter(Boolean);list.forEach(x=>{const m=all.find(r=>ks.every(k=>r[k]===x[k]));if(m)Object.assign(m,x);else all.push(Object.assign({},x));});}
            if(q.op==='update')all.filter(hit).filter(r=>!(window.__denyIds||[]).includes(r.id)).forEach(r=>Object.assign(r,q.payload));
            if(q.op==='delete'){for(let i=all.length-1;i>=0;i--)if(hit(all[i]))all.splice(i,1);}
            q.wasUpdate=q.op==='update';q.op=null;
          }
          let rows=(db[table]||[]).slice();
          q.filters.forEach(f=>{rows=rows.filter(r=>f[2]==='in'?f[1].includes(r[f[0]]):r[f[0]]===f[1]);});
          if(q.wasUpdate)rows=rows.filter(r=>!(window.__denyIds||[]).includes(r.id));
          let out={data:q.single?(rows[0]||null):rows,error:null,count:rows.length};
          window.__calls.push(['from',table]);
          return Promise.resolve(out).then(res,rej);
        };}
        if(prop==='in'){return (c,v)=>{q.filters.push([c,v,'in']);return api;};}
        if(prop==='eq'){return (c,v)=>{q.filters.push([c,v]);return api;};}
        if(prop==='insert'||prop==='upsert'||prop==='update'){return (p,o)=>{q.op=prop;q.payload=p;q.opts=o;return api;};}
        if(prop==='delete'){return ()=>{q.op='delete';return api;};}
        if(prop==='maybeSingle'||prop==='single'){return ()=>{q.single=true;return api;};}
        return ()=>api;
      }
    });
    return api;
  }
  const rpcData={
    smyl_has_permission:true, smyl_can_edit_professional_profile:true, smyl_current_tenant:T,
  };
  function client(){
    const user={id:T,email:'dd@clinica.mx',user_metadata:{},is_anonymous:false};
    const session={access_token:'fake.jwt.token',user,expires_at:Math.floor(Date.now()/1000)+3600};
    return {
      auth:{
        getSession:async()=>({data:{session},error:null}),
        getUser:async()=>({data:{user},error:null}),
        onAuthStateChange:()=>({data:{subscription:{unsubscribe(){}}}}),
        signOut:async()=>({error:null}),
      },
      from:chain,
      rpc:async(name,args)=>{window.__calls.push(['rpc',name,args]);if(name==='smyl_set_no_show_fee'){const row=db.smyl_finance_settings[0];if(row)row.no_show_fee=args.p_amount;else db.smyl_finance_settings.push({tenant_id:T,no_show_fee:args.p_amount});return {data:args.p_amount,error:null};}if(name==='smyl_appointment_billing'){const fee=Number((db.smyl_finance_settings[0]||{}).no_show_fee||0);return {data:args.p_appointment_ids.map(id=>{const a=db.smyl_appointments.find(x=>x.id===id);if(!a||!['arrived','in_progress','completed','no_show'].includes(a.status))return null;const ch=db.smyl_finance_charges.filter(c=>c.appointment_id===id&&c.status!=='voided');const svc=db.smyl_services.find(x=>x.id===a.service_id);if(ch.length){const total=ch.reduce((n,c)=>n+Number(c.total_amount),0);const paid=ch.reduce((n,c)=>n+Number(c.paid||0),0);return {appointment_id:id,billing_state:total-paid>0?'due':'paid',charged_amount:total,due_amount:Math.max(total-paid,0)};}if(db.smyl_appointment_no_charge.some(n=>n.appointment_id===id))return {appointment_id:id,billing_state:'no_charge',charged_amount:0,due_amount:0};if(a.status==='no_show')return {appointment_id:id,billing_state:fee>0?'no_show_pending':'free',charged_amount:0,due_amount:0};if(svc&&Number(svc.reference_price)===0)return {appointment_id:id,billing_state:'free',charged_amount:0,due_amount:0};return {appointment_id:id,billing_state:'pending',charged_amount:0,due_amount:0};}).filter(Boolean),error:null};}if(name==='smyl_mark_appointment_no_charge'){db.smyl_appointment_no_charge.push({tenant_id:T,appointment_id:args.p_appointment_id,reason:args.p_reason,decided_at:new Date().toISOString()});return {data:null,error:null};}if(name==='smyl_reopen_appointment_charge'){db.smyl_appointment_no_charge=db.smyl_appointment_no_charge.filter(n=>n.appointment_id!==args.p_appointment_id);return {data:null,error:null};}if(name==='smyl_post_charge'){const row={id:args.p_id,tenant_id:T,patient_id:args.p_patient_id,appointment_id:args.p_appointment_id,status:'open',total_amount:args.p_unit_price,concept:args.p_concept,created_at:new Date().toISOString()};db.smyl_finance_charges.push(row);return {data:[row],error:null};}return {data:name in rpcData?rpcData[name]:[],error:null};},
      functions:{invoke:async(name)=>{window.__calls.push(['fn',name]);return {data:{},error:null};}},
      storage:{from:()=>({createSignedUrl:async()=>({data:null,error:null}),getPublicUrl:()=>({data:{publicUrl:''}}),list:async()=>({data:[],error:null}),upload:async()=>({data:{},error:null})})},
      channel:()=>{const c={on:()=>c,subscribe:()=>c,unsubscribe(){}};return c;},
      removeChannel(){},
    };
  }
  window.supabase={createClient:client};
})();
