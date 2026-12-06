/* SMYL · Etapa 5: caja, pagos, recibos internos y preparación fiscal. */
(function(){
  'use strict';
  var state={cashReviews:[],cashThreshold:100,cashReviewReady:false,cutFilter:'all',creditApps:[],noShowFee:0,settingsReady:false,visitAppointments:[],visitCharges:[],noCharge:[],noChargeReady:false,loaded:false,loading:false,tenant:null,actor:null,tab:'accounts',accountFilter:'open',payPeriod:'today',payMethod:'',payFrom:'',payTo:'',fiscalFilter:'drafts',canRead:false,canManage:false,canCash:false,canSuperviseCash:false,canInvoice:false,patients:[],team:[],branches:[],services:[],appointments:[],proposals:[],proposalBatches:[],proposalDecisions:[],proposalDecisionItems:[],charges:[],payments:[],allocations:[],refunds:[],refundAllocations:[],receipts:[],sessions:[],adjustments:[],fiscal:[],drafts:[],issuer:null,pac:null,cancellations:[],fiscalReadiness:null,rolePermissions:[],memberRoles:[],truncated:[],shown:{accounts:50,payments:50,moves:12,cuts:5,invoices:50}};
  // Las cuatro pestañas de Cobros y caja. Los ids no cambian: Configuración abre «receipts» y «cash» por su id.
  var TABS=[['accounts','Por cobrar'],['cash','Caja'],['receipts','Pagos y recibos'],['fiscal','Facturación']],PAGE_ROWS=50;
  function moreRows(total,shown,key){return total>shown?'<div class="finance-more-rows"><span>Mostrando '+shown+' de '+total+'</span><button type="button" class="btn btn-secondary" data-more-rows="'+key+'">Mostrar '+Math.min(PAGE_ROWS,total-shown)+' más</button></div>':'';}
  function bindMoreRows(host,key,again){var b=host.querySelector('[data-more-rows="'+key+'"]');if(b)b.onclick=function(){state.shown[key]+=PAGE_ROWS;again();};}
  function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];});}
  function el(t,c,x){var n=document.createElement(t);if(c)n.className=c;if(x!=null)n.textContent=x;return n;}
  var byIndex=new WeakMap();
  // El dinero se suma en centavos enteros: con decimales, tres pagos de $33.40 no suman $100.20 y una cuenta ya pagada seguía «pendiente» con saldo $0.00.
  function cents(v){return Math.round(Number(v||0)*100);}
  function by(a,id){var e=byIndex.get(a);if(!e||e.n!==a.length){e={n:a.length,m:new Map()};a.forEach(function(x){e.m.set(x.id,x);});byIndex.set(a,e);}return e.m.get(id);}
  // Primer registro por otra columna (pago → recibo, pago → borrador, paciente → datos fiscales). Sin este índice cada fila recorría la tabla completa.
  var keyIndex=new WeakMap();
  function byKey(a,key,id){var all=keyIndex.get(a);if(!all){all={};keyIndex.set(a,all);}var e=all[key];if(!e||e.n!==a.length){e={n:a.length,m:new Map()};a.forEach(function(x){if(!e.m.has(x[key]))e.m.set(x[key],x);});all[key]=e;}return e.m.get(id);}
  // Índices de cuenta: se reconstruyen una vez por carga (no por paciente/cargo), de modo que Caja sea O(n).
  var acct=null;
  function acctIndex(){var k=[state.charges,state.payments,state.allocations,state.refunds,state.refundAllocations];if(acct&&acct.k.every(function(a,i){return a===k[i]&&acct.n[i]===a.length;}))return acct;var paid=new Map(),byPatient=new Map(),cr=new Map(),allocByPayment=new Map(),refundByPayment=new Map();function c(id){var r=cr.get(id);if(!r){r={rec:0,ref:0,app:0};cr.set(id,r);}return r;}function add(map,key,row){var l=map.get(key);if(!l){l=[];map.set(key,l);}l.push(row);}
    state.allocations.forEach(function(a){var v=cents(a.amount);paid.set(a.charge_id,(paid.get(a.charge_id)||0)+v);add(allocByPayment,a.payment_id,a);var p=by(state.payments,a.payment_id);if(p)c(p.patient_id).app+=v;});
    state.refundAllocations.forEach(function(a){paid.set(a.charge_id,(paid.get(a.charge_id)||0)-cents(a.amount));});
    state.charges.forEach(function(ch){add(byPatient,ch.patient_id,ch);});
    state.payments.forEach(function(p){var r=c(p.patient_id),t=Date.parse(p.paid_at)||0;r.rec+=cents(p.amount);if(t>=(r.lastAt||0)){r.lastAt=t;r.last=p.paid_at;}});
    state.refunds.forEach(function(r){add(refundByPayment,r.payment_id,r);var p=by(state.payments,r.payment_id);if(p)c(p.patient_id).ref+=cents(r.amount);});
    acct={k:k,n:k.map(function(a){return a.length;}),paid:paid,byPatient:byPatient,credit:cr,allocByPayment:allocByPayment,refundByPayment:refundByPayment};return acct;}
  function money(n){return Number(n||0).toLocaleString('es-MX',{style:'currency',currency:'MXN'});}
  function date(v,full){return v?new Intl.DateTimeFormat('es-MX',full?{dateStyle:'medium',timeStyle:'short'}:{day:'numeric',month:'short',year:'numeric'}).format(new Date(v)):'—';}
  function name(id){var p=by(state.patients,id)||serverAccounts.names[id];return p?[p.nombre,p.apellido].filter(Boolean).join(' '):'Paciente';}
  async function q(b){var r=await(typeof window.sbTimeout==='function'?window.sbTimeout(b):b);if(r&&r.error)throw r.error;return r?r.data:null;}
  // Carga TODAS las filas de una tabla de la clínica por páginas (PostgREST corta en 1000 y antes se cargaban solo los últimos 300–500 sin avisar,
  // lo que dejaba saldos y «por cobrar» incompletos). El orden incluye una columna única para que las páginas no se repitan ni se salten filas.
  var PAGE_SIZE=1000,PAGE_CAP=10000;
  function pageCap(){return Math.max(50,Number(window.__smylFinancePageCap)||PAGE_CAP);}
  function pageSize(){return Math.min(PAGE_SIZE,pageCap());} // (__smylFinancePageCap solo lo usan las pruebas de navegador)
  async function pageAll(table,cols,orders,tag,scope){
    var rows=[],from=0,tenant=state.tenant,size=pageSize();
    for(;;){
      var b=window.sb.from(table).select(cols).eq('tenant_id',tenant);
      if(scope)b=scope(b);
      orders.forEach(function(o){b=b.order(o[0],{ascending:o[1]});});
      var page=await q(b.range(from,from+size-1));
      if(!Array.isArray(page))throw new Error('No se pudo consultar la lista completa de movimientos.');
      rows.push.apply(rows,page);
      if(page.length<size)return rows;
      from+=size;
      if(!scope&&rows.length>=pageCap()){if(state.truncated.indexOf(tag||table)<0)state.truncated.push(tag||table);return rows;}
    }
  }
  function shiftRows(table,scope){
    return pageAll(table,'*',[['id',true]],null,scope);
  }
  function distinctRows(groups){
    var byId=new Map();
    groups.forEach(function(rows){rows.forEach(function(row){byId.set(row.id,row);});});
    return Array.from(byId.values());
  }
  async function shiftRowsForIds(table,column,ids){
    var groups=[];
    for(var i=0;i<ids.length;i+=60){
      var batch=ids.slice(i,i+60);
      groups.push(await shiftRows(table,function(query){return query.in(column,batch);}));
    }
    return distinctRows(groups);
  }
  async function loadCashSessions(){
    var groups=await Promise.all([
      shiftRows('smyl_cash_sessions',function(query){return query.eq('status','open');}),
      q(window.sb.from('smyl_cash_sessions').select('*').eq('tenant_id',state.tenant).eq('status','closed').order('closed_at',{ascending:false}).order('id',{ascending:false}).limit(100))
    ]);
    return distinctRows(groups).sort(function(a,b){return String(b.opened_at).localeCompare(String(a.opened_at));});
  }
  async function completeShiftHistory(history){
    // Los listados generales tienen un límite. El turno necesita también los movimientos anteriores a ese límite.
    var sessions=history.sessions,active=sessions.filter(function(s){return s.status==='open';});
    history.adjustments=await shiftRowsForIds('smyl_cash_adjustments','cash_session_id',sessions.map(function(s){return s.id;}));
    if(!active.length||!state.truncated.some(function(tag){return ['pagos','reembolsos','recibos'].includes(tag);}))return;
    var groups=await Promise.all(active.map(async function(s){
      var previousClose=sessions.filter(function(o){return o.status==='closed'&&o.branch_id===s.branch_id&&o.closed_at<=s.opened_at;}).map(function(o){return o.closed_at;}).sort().pop();
      var start=previousClose||s.opened_at;
      return distinctRows(await Promise.all([
        shiftRows('smyl_finance_payments',function(query){return query.eq('cash_session_id',s.id);}),
        shiftRows('smyl_finance_payments',function(query){return query.eq('branch_id',s.branch_id).gte('paid_at',start);})
      ]));
    }));
    var payments=distinctRows(groups),ids=payments.map(function(p){return p.id;});
    var extra=await Promise.all([
      shiftRowsForIds('smyl_finance_refunds','payment_id',ids),
      shiftRowsForIds('smyl_finance_refunds','refund_cash_session_id',active.map(function(s){return s.id;})),
      shiftRowsForIds('smyl_finance_receipts','payment_id',ids)
    ]);
    history.payments=distinctRows([history.payments,payments]);
    history.refunds=distinctRows([history.refunds,extra[0],extra[1]]);
    history.receipts=distinctRows([history.receipts,extra[2]]);
  }
  var inFlight=0;
  function busyButtons(on){var d=document.getElementById('finance-dialog');if(!d)return;d.querySelectorAll('form button:not([data-close])').forEach(function(b){b.disabled=on;});}
  // ── Intento de cobro o de cargo: la MISMA llave hasta conocer el resultado ──
  // Si el servidor registra el pago pero la respuesta se pierde, reintentar con una llave nueva lo duplicaría. Por eso el intento (id + llave) se
  // guarda en la sesión del navegador y se reutiliza mientras los datos sean los mismos; la base devuelve el movimiento ya registrado.
  var ATTEMPT_TTL=30*60*1000;
  function attemptFingerprint(parts){return JSON.stringify((parts||[]).map(function(x){return Array.isArray(x)?x.map(function(y){return Array.isArray(y)?y.join(':'):String(y);}).sort():String(x==null?'':x);}));}
  var attemptsInMemory=new Map();
  function attemptSlot(kind){
    var slot='smyl-finance-attempt-'+kind;
    return kind==='payment'&&state.tenant&&state.actor?slot+':'+state.tenant+':'+state.actor:slot;
  }
  function savedAttempt(kind){
    var slot=attemptSlot(kind),stored=attemptsInMemory.get(slot);
    if(stored)return stored;
    try{
      stored=JSON.parse(window.sessionStorage.getItem(slot)||'null');
      // Las versiones anteriores guardaban un único intento por pestaña, sin clínica.
      if(!stored&&kind==='payment'&&slot!=='smyl-finance-attempt-payment'){
        var old=JSON.parse(window.sessionStorage.getItem('smyl-finance-attempt-payment')||'null');
        if(old&&old.id&&old.key&&state.patients.some(function(p){return p.id===JSON.parse(old.fp)[0];})){
          old.status='unverified';saveAttempt(kind,old);
          window.sessionStorage.removeItem('smyl-finance-attempt-payment');stored=old;
        }
      }
    }catch(_){}
    return stored&&stored.fp&&stored.id&&stored.key?stored:null;
  }
  function saveAttempt(kind,record){
    var slot=attemptSlot(kind);
    attemptsInMemory.set(slot,record);
    try{window.sessionStorage.setItem(slot,JSON.stringify(record));}catch(_){}
  }
  function attemptRead(kind,fp){
    var r=savedAttempt(kind);
    if(r&&r.fp===fp&&(kind==='payment'||Date.now()-r.at<ATTEMPT_TTL))return r;
    return null;
  }
  function attemptOpen(kind,fp){
    var prior=attemptRead(kind,fp);
    if(prior)return {id:prior.id,key:prior.key,reused:true};
    var fresh={fp:fp,id:crypto.randomUUID(),key:crypto.randomUUID(),at:Date.now()};
    saveAttempt(kind,fresh);
    return {id:fresh.id,key:fresh.key,reused:false};
  }
  function attemptClose(kind,id){
    var slot=attemptSlot(kind),current=savedAttempt(kind);
    if(id&&(!current||current.id!==id))return;
    attemptsInMemory.delete(slot);
    try{window.sessionStorage.removeItem(slot);}catch(_){}
  }
  function paymentStatus(id,status){
    var current=savedAttempt('payment');
    if(current&&current.id===id)saveAttempt('payment',Object.assign({},current,{status:status}));
  }
  function paymentRequest(attempt){
    var parts=JSON.parse(attempt.fp);
    var allocations=parts[6].map(function(pair){
      var fields=pair.split(':');
      return {charge_id:fields[0],amount:Number(fields[1])};
    });
    return {p_id:attempt.id,p_idempotency_key:attempt.key,p_patient_id:parts[0],p_branch_id:parts[1],p_cash_session_id:parts[2]||null,p_amount:Number(parts[3]),p_method:parts[4],p_reference:parts[5],p_paid_at:new Date(attempt.at).toISOString(),p_allocations:allocations};
  }
  async function submitPayment(attempt){
    var result=await rpc('smyl_post_payment',paymentRequest(attempt));
    var payment=Array.isArray(result)?result[0]:result;
    if(!payment||payment.id!==attempt.id)throw new Error('Respuesta de cobro incompleta.');
    return payment;
  }
  async function checkPayment(attempt){
    // Una lista vacía en una respuesta válida es distinta de una consulta interrumpida.
    var tenant=state.tenant,actor=state.actor;
    try{
      var query=window.sb.from('smyl_finance_payments').select('id').eq('tenant_id',tenant).eq('id',attempt.id).limit(1);
      var rows=await q(query);
      if(!Array.isArray(rows)||tenant!==window.tenantId||state.actor!==actor)return 'unknown';
      var current=savedAttempt('payment');
      if(!current||current.id!==attempt.id)return 'stale';
      if(rows.some(function(row){return row.id===attempt.id;})){
        attemptClose('payment',attempt.id);
        return 'registered';
      }
      if(rows.length)return 'unknown';
      paymentStatus(attempt.id,'missing');
      return 'missing';
    }catch(_){return 'unknown';}
  }
  // Un error del servidor trae un código SQLSTATE o PGRST: el movimiento NO se registró. Cualquier otro (red, tiempo agotado) es incierto.
  function isDefiniteError(e){var c=String(e&&e.code||'');return /^[0-9A-Z]{5}$/.test(c)||/^PGRST\d+$/.test(c);}
  // Pago idéntico (mismo paciente, importe y forma) en los últimos minutos: puede ser un cobro repetido por error.
  function similarRecentPayment(patientId,amount,method,now){var limit=10*60*1000,t=now==null?Date.now():now,best=null;state.payments.forEach(function(p){if(p.patient_id!==patientId||p.method!==method||Math.round(Number(p.amount)*100)!==Math.round(Number(amount)*100))return;var age=t-new Date(p.paid_at).getTime();if(age>=0&&age<=limit&&(!best||age<best.age))best={payment:p,age:age};});return best;}
  async function rpc(n,a){inFlight++;busyButtons(true);try{return await q(window.sb.rpc(n,a));}finally{inFlight--;if(!inFlight)busyButtons(false);}}
  function message(e){var m=String(e&&(e.message||e.error_description||e.error)||'No se pudo completar la operación.');if(/row-level/i.test(m))return 'No tienes acceso a este registro: es de otra sucursal o de otra persona.';if(/^\s*(sin permiso\.?|42501)\s*$/i.test(m))return 'Tu rol no permite realizar esta acción. Pide el permiso a quien administra los roles.';if(/permiso|alcance|otra persona|ajena/i.test(m)&&!/^Error:/i.test(m))return m.replace(/^Error:\s*/i,'');if(/caja.*(abierta|cerrada)/i.test(m))return m;if(/40001|cambió/i.test(m))return 'La información cambió en otra sesión. Actualizamos antes de continuar.';return m.replace(/^Error:\s*/i,'');}
  function notify(text,tone,action){var h=document.getElementById('finance-feedback'),bf=document.getElementById('billing-feedback');if(bf&&bf.offsetParent!==null&&(!h||h.offsetParent===null)){if(h)h.replaceChildren();h=bf;}if(!h)return;clearTimeout(notify.timer);h.innerHTML=text?'<div class="finance-notice" data-tone="'+esc(tone||'info')+'"><span>'+esc(text)+'</span>'+(action?'<button type="button" class="finance-notice-action" data-notice-action>'+esc(action.label)+'</button>':'')+'<button type="button" data-notice-close>Cerrar</button></div>':'';var b=h.querySelector('[data-notice-close]');if(b)b.onclick=function(){h.replaceChildren();};var go=h.querySelector('[data-notice-action]');if(go)go.onclick=function(){h.replaceChildren();action.run();};if(text&&tone==='success')notify.timer=setTimeout(function(){h.replaceChildren();},action?15000:6000);}
  function capabilities(){var owner=window.miRolEquipo==='dueño',ids=new Set(state.memberRoles.filter(function(x){return x.user_id===state.actor;}).map(function(x){return x.role_id;})),p=new Set(state.rolePermissions.filter(function(x){return ids.has(x.role_id);}).map(function(x){return x.permission_key;})),cashAdopted=state.rolePermissions.some(function(x){return x.permission_key==='finance.cash';}),invoiceAdopted=state.rolePermissions.some(function(x){return x.permission_key==='finance.invoice';});state.canRead=owner||p.has('finance.read');state.canSchedule=owner||p.has('schedule.manage');state.canManage=owner||p.has('finance.manage');state.canCash=owner||p.has('finance.cash')||(p.has('finance.manage')&&!cashAdopted);state.canSuperviseCash=owner||p.has('finance.cash.supervise')||(p.has('finance.manage')&&!cashAdopted);state.canInvoice=owner||p.has('finance.invoice')||(p.has('finance.manage')&&!invoiceAdopted);var adopted=state.rolePermissions.some(function(x){return x.permission_key==='finance.refund';});state.canRefund=owner||p.has('finance.refund')||(p.has('finance.manage')&&!adopted);}
  function actorName(id){var member=state.team.find(function(row){return row.id===id;});return member&&member.nombre||(id===state.actor?'Mi usuario':'Usuario del equipo');}
  function opts(rows,label,selected){return rows.map(function(x){var s=typeof label==='function'?label(x):x[label];return '<option value="'+x.id+'"'+(x.id===selected?' selected':'')+'>'+esc(s)+'</option>';}).join('');}
  function dialog(html,modeClass){var d=document.getElementById('finance-dialog');if(d.parentNode!==document.body)document.body.append(d);d.classList.remove('finance-receipt-dialog');if(modeClass)d.classList.add(modeClass);d.innerHTML=html;d.showModal();d.querySelectorAll('form').forEach(function(fm){fm.addEventListener('submit',function(ev){if(inFlight>0){ev.preventDefault();ev.stopImmediatePropagation();}},true);});d.querySelectorAll('[data-close]').forEach(function(c){c.onclick=function(){d.close();};});return d;}
  function close(){document.getElementById('finance-dialog').close();}
  // Saldos en centavos enteros; las versiones en pesos (paidFor, balance…) solo dividen el resultado entre 100 para mostrarlo.
  function paidCents(charge){return acctIndex().paid.get(charge.id)||0;}
  function balanceCents(charge){return charge.status==='voided'?0:Math.max(0,cents(charge.total_amount)-paidCents(charge));}
  function sumBalance(list){return (list||[]).reduce(function(s,c){return s+balanceCents(c);},0)/100;}
  function creditCents(id){var r=acctIndex().credit.get(id);return r?Math.max(0,r.rec-r.ref-r.app):0;}
  function paidFor(charge){return paidCents(charge)/100;}
  function balance(charge){return balanceCents(charge)/100;}
  function patientBalance(id){return sumBalance(acctIndex().byPatient.get(id));}
  function patientCredit(id){return creditCents(id)/100;}
  function accountSnapshot(id){var ix=acctIndex(),charges=(ix.byPatient.get(id)||[]).filter(function(c){return c.status!=='voided';}),today=new Date();today.setHours(0,0,0,0);var totalC=charges.reduce(function(s,c){return s+cents(c.total_amount);},0),paidC=charges.reduce(function(s,c){return s+paidCents(c);},0),dueC=charges.reduce(function(s,c){return s+balanceCents(c);},0),open=charges.filter(function(c){return balanceCents(c)>0;}),overdue=open.filter(function(c){return c.due_on&&new Date(c.due_on+'T00:00:00')<today;}),next=open.filter(function(c){return c.due_on;}).sort(function(a,b){return String(a.due_on).localeCompare(String(b.due_on));})[0],creditC=creditCents(id),overdueC=overdue.reduce(function(s,c){return s+balanceCents(c);},0),openTotalC=open.reduce(function(s,c){return s+cents(c.total_amount);},0),first=overdue.reduce(function(m,c){return !m||String(c.due_on)<m?String(c.due_on):m;},''),paidInfo=ix.credit.get(id)||{};return {charges:charges,total:totalC/100,paid:paidC/100,due:dueC/100,credit:creditC/100,totalCents:totalC,dueCents:dueC,creditCents:creditC,overdueCents:overdueC,openTotalCents:openTotalC,overdueDays:first?Math.max(1,Math.round((today-new Date(first+'T00:00:00'))/86400000)):0,lastPaid:paidInfo.last||null,lastPaidAt:paidInfo.lastAt||0,overdue:overdue,next:next,progress:totalC?Math.min(100,Math.round(paidC/totalC*100)):0,last:charges.slice().sort(function(a,b){return new Date(b.created_at)-new Date(a.created_at);})[0]};}
  function dueLabel(charge){if(!charge||!charge.due_on)return 'Sin fecha de vencimiento';var today=new Date();today.setHours(0,0,0,0);var due=new Date(charge.due_on+'T00:00:00'),days=Math.round((due-today)/86400000);if(days<0)return 'Vencido hace '+Math.abs(days)+' día'+(Math.abs(days)===1?'':'s');if(days===0)return 'Vence hoy';if(days<=7)return 'Vence en '+days+' día'+(days===1?'':'s');return 'Vence '+date(charge.due_on);}
  function proposalBatch(proposal){return state.proposalBatches.find(function(x){return x.proposal_id===proposal.id&&x.proposal_revision===proposal.revision;});}
  function proposalDecision(proposal){return state.proposalDecisions.find(function(x){return x.proposal_id===proposal.id&&x.proposal_revision===proposal.revision;})||null;}
  function proposalDecisionItems(decision){return decision?state.proposalDecisionItems.filter(function(x){return x.decision_id===decision.id;}):[];}
  function proposalAcceptedItems(proposal){var decision=proposalDecision(proposal);if(!decision)return null;var accepted=new Set(proposalDecisionItems(decision).filter(function(x){return x.item_status==='accepted';}).map(function(x){return x.proposal_item_id;}));return (proposal.document.items||[]).filter(function(item){return accepted.has(item.id);});}
  function proposalTotal(proposal){return Number(proposal.total_cents||0)/100;}
  // Las pestañas son el resumen: cada una lleva su cifra y su aviso. Sustituyen a la pestaña «Resumen», que decía lo mismo tres veces
  // (cifras, lista de asuntos y un mapa de las pestañas) y además se quedaba visible encima de las otras cuatro.
  function tabFacts(){
    var midnight=new Date();midnight.setHours(0,0,0,0);var tomorrow=new Date(midnight);tomorrow.setDate(tomorrow.getDate()+1);
    var dayStart=midnight.getTime(),dayEnd=tomorrow.getTime(),dueC=0,overdueC=0,debtors=new Set(),collectedC=0,paidToday=0;
    state.charges.forEach(function(c){var b=balanceCents(c);if(b<=0)return;dueC+=b;debtors.add(c.patient_id);if(c.due_on&&new Date(c.due_on+'T00:00:00')<midnight)overdueC+=b;});
    var srvCounts=serverMode()?serverAccounts.counts:null;if(srvCounts){dueC=Number(srvCounts.due_cents)||0;overdueC=Number(srvCounts.overdue_cents)||0;debtors=new Set();for(var di=0;di<(Number(srvCounts.debtors)||0);di+=1)debtors.add('srv-'+di);}
    state.payments.forEach(function(p){var at=Date.parse(p.paid_at);if(at>=dayStart&&at<dayEnd){collectedC+=cents(p.amount);paidToday+=1;}});
    state.refunds.forEach(function(r){var at=Date.parse(r.refunded_at);if(at>=dayStart&&at<dayEnd)collectedC-=cents(r.amount);});
    var mine=state.sessions.filter(function(x){return x.status==='open'&&x.opened_by===state.actor;}),session=mine[0]||null,steps=billingSteps().slice(0,4),live=!!(state.facturapi&&state.facturapi.environment==='live');
    return {dueCents:dueC,overdueCents:overdueC,accounts:debtors.size,visits:pendingVisits().length,collectedCents:collectedC,paidToday:paidToday,session:session,sessions:mine.length,sessionOld:mine.some(function(x){return Date.now()-new Date(x.opened_at).getTime()>18*60*60*1000;}),cashCents:mine.reduce(function(sum,x){return sum+cashFlow(x).expected;},0),
      drafts:state.drafts.filter(function(d){return d.status!=='issued'&&d.status!=='cancelled';}).length,issued:state.drafts.filter(function(d){return d.status==='issued';}).length,fiscalReady:steps.every(function(x){return x.done;}),fiscalLive:live,fiscalArmed:st_armed(live)};
  }
  function plural(n,one,many){return n+' '+(n===1?one:many);}
  function sinceLabel(iso){var d=new Date(iso),time=new Intl.DateTimeFormat('es-MX',{hour:'numeric',minute:'2-digit'}).format(d);return d.toDateString()===new Date().toDateString()?(d.getHours()%12===1?'la ':'las ')+time:new Intl.DateTimeFormat('es-MX',{day:'numeric',month:'short'}).format(d)+', '+time;}
  // Texto sin acentos ni mayúsculas, para que «lopez» encuentre a «López».
  function fold(v){return String(v==null?'':v).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');}
  function dayOf(d,shift){return new Date(d.getFullYear(),d.getMonth(),d.getDate()+(shift||0));}
  // Fecha de una fila: «Hoy 6:46 p.m.», «Ayer 6:46 p.m.», «19 nov 9:46 p.m.» o «19 nov 2025» si es de otro año.
  function whenLabel(iso){var d=new Date(iso);if(!iso||isNaN(d.getTime()))return '—';var now=new Date(),t=d.getTime(),today=dayOf(now).getTime(),time=new Intl.DateTimeFormat('es-MX',{hour:'numeric',minute:'2-digit'}).format(d);if(t>=today&&t<dayOf(now,1).getTime())return 'Hoy '+time;if(t>=dayOf(now,-1).getTime()&&t<today)return 'Ayer '+time;return d.getFullYear()===now.getFullYear()?new Intl.DateTimeFormat('es-MX',{day:'numeric',month:'short'}).format(d)+' '+time:date(d);}
  // Día relativo sin hora: relDay(x,'','el ') → «hoy», «ayer» o «el 19 nov»; relDay(x,'de ','del ') → «de hoy», «de ayer» o «del 19 nov».
  function relDay(iso,near,far){var d=new Date(iso);if(!iso||isNaN(d.getTime()))return '';var now=new Date(),t=dayOf(d).getTime();return t===dayOf(now).getTime()?near+'hoy':t===dayOf(now,-1).getTime()?near+'ayer':far+(d.getFullYear()===now.getFullYear()?new Intl.DateTimeFormat('es-MX',{day:'numeric',month:'short'}).format(d):date(d));}
  function dayKey(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
  function parseDay(v){var m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v||''));return m?new Date(Number(m[1]),Number(m[2])-1,Number(m[3])):null;}
  // «Pagos y recibos» se consulta por periodo. Abre en Hoy, igual que la cifra de su pestaña; «Fechas» empieza en el mes anterior, que es lo que suele pedir el contador.
  var PAY_PERIODS=[['today','Hoy'],['week','7 días'],['month','Este mes'],['custom','Fechas']],METHOD_ORDER=['cash','card','transfer','check','other'],METHOD_PHRASE={cash:'en efectivo',card:'con tarjeta',transfer:'por transferencia',check:'con cheque',other:'con otra forma de pago'};
  function payRange(){
    var now=new Date(),first=dayOf(now),last=dayOf(now),text='hoy';
    if(state.payPeriod==='week'){first=dayOf(now,-6);text='en los últimos 7 días';}
    else if(state.payPeriod==='month'){first=new Date(now.getFullYear(),now.getMonth(),1);text='este mes';}
    else if(state.payPeriod==='custom'){var a=parseDay(state.payFrom),b=parseDay(state.payTo);if(a&&b){first=a<=b?a:b;last=a<=b?b:a;text=first.getTime()===last.getTime()?'el '+date(first):'del '+date(first)+' al '+date(last);}}
    return {from:first.getTime(),to:dayOf(last,1).getTime(),fromDay:dayKey(first),toDay:dayKey(last),text:text};
  }
  function setPayPeriod(period){
    if(period==='custom'&&!(parseDay(state.payFrom)&&parseDay(state.payTo))){var now=new Date();state.payFrom=dayKey(new Date(now.getFullYear(),now.getMonth()-1,1));state.payTo=dayKey(new Date(now.getFullYear(),now.getMonth(),0));}
    state.payPeriod=PAY_PERIODS.some(function(p){return p[0]===period;})?period:'today';state.shown.payments=PAGE_ROWS;renderPayments();renderTabs();
  }
  // Importe con signo legible: «−$200.00» (el mismo signo de las filas de reembolso).
  function signed(c){return (c<0?'−':'')+money(Math.abs(c)/100);}
  // Pagos y reembolsos del periodo, del más reciente al más antiguo. El total y el desglose son netos: pagos menos reembolsos.
  function paymentsView(){
    var range=payRange(),method=state.payMethod,events=[],byMethod={},total=0,paid=0,refunded=0;
    function add(kind,t,row,payment,amount){var m=payment?payment.method:'';byMethod[m]=(byMethod[m]||0)+amount;if(method&&m!==method)return;events.push({kind:kind,t:t,row:row,payment:payment,cents:amount});total+=amount;if(kind==='payment')paid+=1;else refunded+=1;}
    state.payments.forEach(function(p){var t=Date.parse(p.paid_at)||0;if(t>=range.from&&t<range.to)add('payment',t,p,p,cents(p.amount));});
    state.refunds.forEach(function(r){var t=Date.parse(r.refunded_at)||0;if(t>=range.from&&t<range.to)add('refund',t,r,by(state.payments,r.payment_id)||null,-cents(r.amount));});
    events.sort(function(a,b){return b.t-a.t;});
    return {range:range,events:events,totalCents:total,payments:paid,refunds:refunded,byMethod:byMethod};
  }
  // La tarjeta de «Pagos y recibos» muestra el MISMO periodo que el panel (neto de reembolsos, todas las formas de pago) para que no se contradigan.
  function periodFacts(){
    var r=payRange(),total=0,count=0,label={today:'Hoy',week:'Últimos 7 días',month:'Este mes'}[state.payPeriod]||r.text.charAt(0).toUpperCase()+r.text.slice(1);
    state.payments.forEach(function(p){var t=Date.parse(p.paid_at)||0;if(t>=r.from&&t<r.to){total+=cents(p.amount);count+=1;}});
    state.refunds.forEach(function(x){var t=Date.parse(x.refunded_at)||0;if(t>=r.from&&t<r.to)total-=cents(x.amount);});
    return {totalCents:total,payments:count,label:label};
  }
  // Qué fue cada pago: completo (sin etiqueta), abono (cubre solo parte de un cargo) o anticipo (no se aplicó a ningún cargo y queda a favor).
  function paymentFacts(p){
    var ix=acctIndex(),allocations=ix.allocByPayment.get(p.id)||[],amount=cents(p.amount),applied=0,partial=false,concepts=[];
    allocations.forEach(function(a){var charge=by(state.charges,a.charge_id),v=cents(a.amount);applied+=v;if(!charge)return;if(v<cents(charge.total_amount))partial=true;var label=receiptConcept(charge);if(concepts.indexOf(label)<0)concepts.push(label);});
    var refunded=Math.min(amount,(ix.refundByPayment.get(p.id)||[]).reduce(function(s,r){return s+cents(r.amount);},0));
    // Un reembolso primero deshace lo aplicado a cargos; solo el resto sale del saldo a favor.
    return {kind:!allocations.length?'advance':partial?'partial':'full',label:!allocations.length?'Anticipo':partial?'Abono':'Pago',concepts:concepts,concept:concepts.length?concepts[0]+(concepts.length>1?' + '+(concepts.length-1)+' más':''):'',creditCents:Math.max(0,(amount-applied)-Math.max(0,refunded-applied)),refundedCents:refunded};
  }
  // Estado de la factura de un pago, solo si ya tiene borrador o factura: 'en preparación', 'emitida' o 'cancelada'.
  function invoiceState(p){var d=byKey(state.drafts,'payment_id',p.id);return !d?'':d.status==='issued'?'emitida':d.status==='cancelled'?'cancelada':'en preparación';}
  var receiptLookup={query:'',tenant:null,rows:[],loading:false,error:'',many:false,request:0,timer:null};
  async function searchReceiptHistory(query,tenant){
    var exact=/^#?\s*(\d+)$/.exec(query),patients=[],payments=[],receipts=[];
    if(exact){
      var found=await q(window.sb.from('smyl_finance_receipts').select('*').eq('tenant_id',tenant).eq('folio',Number(exact[1])).maybeSingle());
      if(found){receipts=[found];var payment=await q(window.sb.from('smyl_finance_payments').select('*').eq('tenant_id',tenant).eq('id',found.payment_id).maybeSingle());if(payment){payments=[payment];patients=await q(window.sb.from('camila_pacientes').select('id,nombre,apellido').eq('tenant_id',tenant).eq('id',payment.patient_id))||[];}}
    }else{
      if(query.length<2)return {rows:[],many:false};
      patients=await q(window.sb.rpc('smyl_search_patients',{p_tenant_id:tenant,p_query:query,p_limit:20}))||[];
      if(tenant!==state.tenant)return {rows:[],many:false};
      var ids=patients.map(function(p){return p.id;});
      if(ids.length){payments=await pageAll('smyl_finance_payments','*',[['paid_at',false],['id',false]],null,function(b){return b.in('patient_id',ids);});if(tenant!==state.tenant)return {rows:[],many:false};var payIds=payments.map(function(p){return p.id;});if(payIds.length)receipts=await shiftRowsForIds('smyl_finance_receipts','payment_id',payIds);}
    }
    var payMap=new Map(payments.map(function(p){return [p.id,p];})),patientMap=new Map(patients.map(function(p){return [p.id,p];}));
    return {rows:receipts.map(function(r){var p=payMap.get(r.payment_id),patient=p&&patientMap.get(p.patient_id);return p?{receipt:r,payment:p,patient:patient||by(state.patients,p.patient_id)||null}:null;}).filter(Boolean).sort(function(a,b){return String(b.receipt.issued_at||'').localeCompare(String(a.receipt.issued_at||''))||Number(b.receipt.folio)-Number(a.receipt.folio);}),many:!exact&&patients.length===20};
  }
  function requestReceiptHistory(query){
    clearTimeout(receiptLookup.timer);var request=++receiptLookup.request,tenant=state.tenant;
    receiptLookup.query=query;receiptLookup.tenant=tenant;receiptLookup.rows=[];receiptLookup.error='';receiptLookup.many=false;receiptLookup.loading=Boolean(query);
    if(!query)return;
    receiptLookup.timer=setTimeout(async function(){try{var result=await searchReceiptHistory(query,tenant);if(request!==receiptLookup.request||tenant!==state.tenant)return;receiptLookup.rows=result.rows;receiptLookup.many=result.many;}catch(err){if(request!==receiptLookup.request||tenant!==state.tenant)return;receiptLookup.error='No se pudo buscar el historial. Intenta de nuevo.';}finally{if(request===receiptLookup.request&&tenant===state.tenant){receiptLookup.loading=false;renderPayments();}}},220);
  }
  async function openHistoricalReceipt(item,button){
    if(!item||!item.payment||item.receipt.tenant_id!==state.tenant)return;
    button.disabled=true;button.textContent='Abriendo…';
    try{
      var payment=item.payment,receipt=item.receipt,pid=payment.id,tenant=state.tenant;
      var related=await Promise.all([
        shiftRows('smyl_finance_payment_allocations',function(b){return b.eq('payment_id',pid);}),
        shiftRows('smyl_finance_refunds',function(b){return b.eq('payment_id',pid);}),
        shiftRows('smyl_cfdi_drafts',function(b){return b.eq('payment_id',pid);}),
        q(window.sb.from('smyl_patient_fiscal_profiles').select('*').eq('tenant_id',state.tenant).eq('patient_id',payment.patient_id))
      ]);
      if(tenant!==state.tenant)return;
      var chargeIds=Array.from(new Set(related[0].map(function(a){return a.charge_id;}).concat((receipt.snapshot&&receipt.snapshot.allocations||[]).map(function(a){return a.charge_id;})).filter(Boolean)));
      var charges=chargeIds.length?await shiftRowsForIds('smyl_finance_charges','id',chargeIds):[];
      if(tenant!==state.tenant)return;
      state.payments=distinctRows([state.payments,[payment]]);state.receipts=distinctRows([state.receipts,[receipt]]);state.allocations=distinctRows([state.allocations,related[0]]);state.refunds=distinctRows([state.refunds,related[1]]);state.drafts=distinctRows([state.drafts,related[2]]);state.fiscal=state.fiscal.filter(function(row){return row.patient_id!==payment.patient_id;}).concat(related[3]||[]);state.charges=distinctRows([state.charges,charges]);
      if(item.patient&&!by(state.patients,item.patient.id))state.patients.push(item.patient);
      acct=null;openReceiptDetails(receipt);
    }catch(err){notify('No se pudo abrir el recibo. Revisa la conexión e intenta de nuevo.','error');button.disabled=false;button.textContent='Abrir recibo';}
  }
  function renderReceiptMatches(host, query){
    if(receiptLookup.query!==query||receiptLookup.tenant!==state.tenant)requestReceiptHistory(query);
    var matches=receiptLookup.rows;
    var shown = matches.slice(0, state.shown.payments);
    var rows = shown.map(function(item){
      var receipt=item.receipt,payment=item.payment;
      var folio = String(receipt.folio).padStart(6, '0');
      var patient = esc(item.patient?[item.patient.nombre,item.patient.apellido].filter(Boolean).join(' '):name(payment.patient_id));
      return '<article class="finance-line" data-cols="payments" role="listitem">'
        + '<div class="finance-line-when">'+whenLabel(receipt.issued_at)+'</div>'
        + '<div class="finance-line-who"><strong class="finance-line-name">'+patient+'</strong><small>Recibo '+esc(folio)+'</small></div>'
        + '<div class="finance-line-how">'+esc(PAYMENT_METHODS[payment.method] || payment.method)+'</div>'
        + '<div class="finance-line-amount"><strong>'+money(payment.amount)+'</strong></div>'
        + '<div class="finance-line-actions"><button type="button" class="finance-link-action" data-open-receipt="'+esc(receipt.id)+'" aria-label="Abrir recibo '+esc(folio)+' de '+patient+'">Abrir recibo</button></div></article>';
    });
    host.innerHTML = '<header class="finance-group"><h2>'+(receiptLookup.loading?'Buscando en todo el historial…':receiptLookup.error?'No se pudo completar la búsqueda':plural(matches.length,'recibo encontrado','recibos encontrados'))+'</h2>'
      + (receiptLookup.many ? '<p>Hay muchos pacientes con ese nombre. Escribe nombre y apellido para afinar la búsqueda.</p>' : '')+'</header>'
      + (rows.length ? '<div class="finance-lines" role="list">'+rows.join('')+'</div>'+moreRows(matches.length,shown.length,'payments')
        : '<div class="finance-empty"><strong>'+(receiptLookup.loading?'Consultando recibos':receiptLookup.error?receiptLookup.error:'Sin coincidencias')+'</strong><p>'+(receiptLookup.error?'Revisa la conexión e intenta nuevamente.':'Prueba con el apellido del paciente o el folio completo del recibo.')+'</p>'+(receiptLookup.error?'<button type="button" class="btn btn-secondary" data-receipt-retry>Reintentar búsqueda</button>':'')+'</div>');
    host.querySelectorAll('[data-open-receipt]').forEach(function(button){
      button.onclick = function(){ openHistoricalReceipt(matches.find(function(item){return item.receipt.id===button.dataset.openReceipt;}),button); };
    });
    var retry=host.querySelector('[data-receipt-retry]');if(retry)retry.onclick=function(){requestReceiptHistory(query);renderPayments();};
    bindMoreRows(host,'payments',renderPayments);
  }
  function renderPayments(){
    var host=document.getElementById('finance-payments');if(!host||state.tab!=='receipts')return;
    var query=document.getElementById('finance-receipt-search').value.trim();
    document.getElementById('finance-pay-filters').hidden=Boolean(query);
    document.getElementById('finance-clear-search').hidden=!query;
    if(query){renderReceiptMatches(host,query);return;}
    var view=paymentsView(),events=view.events,shown=events.slice(0,state.shown.payments),page=document.getElementById('p-caja'),custom=state.payPeriod==='custom',from=document.getElementById('finance-pay-from'),to=document.getElementById('finance-pay-to'),counts=[];
    page.querySelectorAll('[data-pay-period]').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.payPeriod===state.payPeriod));});
    document.getElementById('finance-pay-range').hidden=!custom;
    if(custom){from.value=view.range.fromDay;to.value=view.range.toDay;}
    document.getElementById('finance-pay-method').value=state.payMethod;
    document.getElementById('finance-pay-export').disabled=!events.length;
    if(view.payments)counts.push(plural(view.payments,'pago','pagos'));if(view.refunds)counts.push(plural(view.refunds,'reembolso','reembolsos'));
    var split=state.payMethod?'':METHOD_ORDER.filter(function(m,i){return i<3||view.byMethod[m];}).map(function(m){return PAYMENT_METHODS[m]+' '+signed(view.byMethod[m]||0);}).join(' · '),
      phrase=state.payMethod?' '+METHOD_PHRASE[state.payMethod]:'',anyOlder=state.payPeriod==='today'&&(state.payments.length||state.refunds.length);
    function line(e){
      var p=e.payment,patient=esc(p?name(p.patient_id):'Paciente'),open=function(sub){return p?'<button type="button" class="finance-line-who" data-account="'+p.patient_id+'" title="Abrir la cuenta"><strong class="finance-line-name">'+patient+'</strong><small>'+sub+'</small></button>':'<div class="finance-line-who"><strong class="finance-line-name">Paciente</strong><small>'+sub+'</small></div>';},
        receipt=p&&byKey(state.receipts,'payment_id',p.id),how=p?'<span>'+esc(PAYMENT_METHODS[p.method]||p.method)+'</span>'+(p.reference?'<small>'+esc(p.reference)+'</small>':''):'<span>—</span>',
        see=receipt?'<button type="button" class="finance-link-action" data-open-receipt="'+receipt.id+'" aria-label="Recibo '+String(receipt.folio||0).padStart(6,'0')+' de '+patient+'">Recibo</button>':'<small>Sin recibo</small>';
      if(e.kind==='refund'){var r=e.row;return '<article class="finance-line" data-cols="payments" data-kind="refund" role="listitem"><div class="finance-line-when">'+whenLabel(r.refunded_at)+'</div>'+open('<span class="finance-tag" data-tone="danger">Reembolso</span> '+esc(r.reason||'Sin motivo capturado')+(p?' · pago '+relDay(p.paid_at,'de ','del '):''))+'<div class="finance-line-how">'+how+'</div><div class="finance-line-amount"><strong>'+signed(-cents(r.amount))+'</strong></div><div class="finance-line-actions">'+see+'</div></article>';}
      var f=paymentFacts(p),bits=[],invoice=invoiceState(p),left=cents(p.amount)-f.refundedCents;
      if(f.concept)bits.push(esc(f.concept));
      if(f.kind==='advance'&&!f.refundedCents)bits.push('Queda como saldo a favor');else if(f.creditCents>0)bits.push(money(f.creditCents/100)+' a favor');
      if(f.refundedCents)bits.push('<span class="finance-line-neg">'+(left>0?'Reembolsado '+money(f.refundedCents/100):'Reembolsado')+'</span>');
      if(invoice)bits.push('Factura '+invoice);
      return '<article class="finance-line" data-cols="payments" data-kind="'+f.kind+'" role="listitem"><div class="finance-line-when">'+whenLabel(p.paid_at)+'</div>'+open((f.kind==='advance'?'<span class="finance-tag" data-tone="ok">Anticipo</span> ':f.kind==='partial'?'<span class="finance-tag">Abono</span> ':'')+bits.join(' · '))+'<div class="finance-line-how">'+how+'</div><div class="finance-line-amount"><strong>'+money(p.amount)+'</strong></div><div class="finance-line-actions">'
        +(state.canManage&&state.canRefund&&left>0?'<details class="finance-row-menu"><summary aria-label="Más acciones del pago de '+patient+'">•••</summary><div><button type="button" data-refund="'+p.id+'">Reembolsar pago</button></div></details>':'')+see+'</div></article>';
    }
    host.innerHTML=events.length?'<div class="finance-total-strip" aria-live="polite"><strong>'+signed(view.totalCents)+'</strong><span>'+counts.join(' y ')+phrase+' '+view.range.text+'</span>'+(split?'<span>'+split+'</span>':'')+'</div><div class="finance-cols" data-cols="payments" aria-hidden="true"><span>Fecha</span><span>Paciente y concepto</span><span>Forma de pago</span><span>Importe</span><span></span></div><div class="finance-lines" role="list">'+shown.map(line).join('')+'</div>'+moreRows(events.length,shown.length,'payments')+'<p class="finance-list-foot">Los reembolsos aparecen en esta misma lista, en rojo y con su motivo.</p>'
      :'<div class="finance-empty"><strong>Sin pagos'+phrase+' '+view.range.text+'</strong><p>'+(state.payMethod?'Prueba con otra forma de pago o cambia el periodo.':state.payPeriod==='today'?'Los pagos que registres con «Cobrar» aparecerán aquí.':'Prueba con otro periodo.')+'</p>'+(anyOlder?'<button type="button" class="finance-link-action" data-pay-jump="week">Ver los últimos 7 días</button>':'')+'</div>';
    host.querySelectorAll('[data-account]').forEach(function(b){b.onclick=function(){openAccount(b.dataset.account);};});
    host.querySelectorAll('[data-open-receipt]').forEach(function(b){b.onclick=function(){openReceiptDetails(by(state.receipts,b.dataset.openReceipt));};});
    host.querySelectorAll('[data-refund]').forEach(function(b){b.onclick=function(){openRefund(by(state.payments,b.dataset.refund));};});
    var jump=host.querySelector('[data-pay-jump]');if(jump)jump.onclick=function(){setPayPeriod(jump.dataset.payJump);};
    bindMoreRows(host,'payments',renderPayments);
  }
  // Exporta a Excel lo mismo que se ve: periodo y forma de pago elegidos. Queda registrado en Seguridad antes de generarse el archivo
  // (como «reporte de administración»: es el tipo de exportación que el servidor ya acepta para cualquier rol que consulta la clínica).
  async function exportPayments(button){
    var view=paymentsView(),events=view.events,range=view.range;if(!events.length)return;
    button.disabled=true;
    try{
      if(!window.SmylSecurity||!window.SmylXlsx)throw new Error('La exportación no está disponible en este momento. Recarga la página.');
      await window.SmylSecurity.recordExport({export_type:'executive_csv',entity_type:'executive_report',entity_id:'pagos:'+range.fromDay+':'+range.toDay+':'+(state.payMethod||'todas'),record_count:events.length,purpose:'administration'});
    }catch(e){button.disabled=false;notify(e&&e.message||'No se pudo registrar la exportación.','error');return;}
    try{
      var member=function(id){var m=state.team.find(function(x){return x.id===id;});return m&&m.nombre||'';},rows=events.map(function(e){
        var p=e.payment,receipt=p&&byKey(state.receipts,'payment_id',p.id),branch=p&&by(state.branches,p.branch_id),f=p&&e.kind==='payment'?paymentFacts(p):null,invoice=f?invoiceState(p):'';
        return [e.kind==='refund'?e.row.refunded_at:p.paid_at,receipt?String(receipt.folio||0).padStart(6,'0'):'',p?name(p.patient_id):'Paciente',f?f.label:'Reembolso',f?f.concepts.join(', ')||'Saldo a favor':e.row.reason||'',p?PAYMENT_METHODS[p.method]||p.method:'',p&&p.reference||'',e.cents/100,branch&&branch.name||'',member(e.row.created_by),f?(invoice?invoice.charAt(0).toUpperCase()+invoice.slice(1):'Sin factura'):''];
      }),period=range.fromDay===range.toDay?date(parseDay(range.fromDay)):'Del '+date(parseDay(range.fromDay))+' al '+date(parseDay(range.toDay)),
        totals=[['Periodo',period],['Forma de pago',state.payMethod?PAYMENT_METHODS[state.payMethod]:'Todas'],['Pagos',{value:view.payments,type:'number'}],['Reembolsos',{value:view.refunds,type:'number'}],[{value:'Total cobrado (pagos menos reembolsos)',type:'bold'},{value:view.totalCents/100,type:'moneyBold'}]]
          .concat(state.payMethod?[]:METHOD_ORDER.filter(function(m){return view.byMethod[m];}).map(function(m){return [PAYMENT_METHODS[m],{value:view.byMethod[m]/100,type:'money'}];}),[['Generado',{value:new Date(),type:'datetime'}]]),
        file='pagos-'+range.fromDay+(range.toDay!==range.fromDay?'_a_'+range.toDay:'')+'.xlsx';
      await window.SmylXlsx.download(file,[
        {name:'Pagos',filter:true,columns:[{header:'Fecha',width:18,type:'datetime'},{header:'Recibo',width:10},{header:'Paciente',width:30},{header:'Tipo',width:12},{header:'Concepto',width:36},{header:'Forma de pago',width:16},{header:'Referencia',width:28},{header:'Importe',width:14,type:'money'},{header:'Sucursal',width:18},{header:'Registró',width:20},{header:'Factura',width:16}],rows:rows},
        {name:'Totales',columns:[{header:'Concepto',width:40},{header:'Valor',width:36}],rows:totals}]);
      notify('Se descargó '+file+' con '+plural(events.length,'movimiento','movimientos')+'.','success');
    }catch(e){notify('No se pudo generar el archivo. Intenta de nuevo.','error');}
    button.disabled=!paymentsView().events.length;
  }
  function renderTabs(){
    var page=document.getElementById('p-caja');if(!page||!page.querySelector('[data-finance-tab]'))return;
    var f=tabFacts(),due=[];if(state.canRead)renderNavBadge(f.visits);
    function put(tab,figure,note,tone){var b=page.querySelector('[data-finance-tab="'+tab+'"]');if(!b)return;b.querySelector('.finance-tab-figure').innerHTML=figure;b.querySelector('.finance-tab-note').innerHTML=note;if(tone)b.dataset.tone=tone;else delete b.dataset.tone;}
    if(f.overdueCents>0)due.push('<b>'+money(f.overdueCents/100)+' vencido</b>');
    if(f.visits)due.push(plural(f.visits,'cita sin cobrar','citas sin cobrar'));
    if(due.length<2)due.push(f.accounts?plural(f.accounts,'cuenta','cuentas'):(due.length?'':'Todo cobrado'));
    put('accounts',money(f.dueCents/100),due.filter(Boolean).join(' · '),f.overdueCents>0?'danger':f.visits?'warning':'');
    var pf=periodFacts();put('receipts',money(pf.totalCents/100),pf.label+' · '+(pf.payments?plural(pf.payments,'pago','pagos'):'sin pagos'),'');
    put('cash',f.session?money(f.cashCents/100):'Cerrada',f.session?(f.sessionOld?'Abierta hace más de 18 h':f.sessions>1?f.sessions+' cajas abiertas':'Abierta desde '+sinceLabel(f.session.opened_at)):(state.canCash?'Ábrela para empezar a cobrar':'Sin caja abierta'),f.session?(f.sessionOld?'warning':'ok'):'');
    var pendingReview=state.canSuperviseCash&&state.cashReviewReady?state.sessions.filter(function(x){return x.status==='closed'&&cutNeedsReview(x);}).length:0;
    if(pendingReview){var cashNote=page.querySelector('[data-finance-tab="cash"] .finance-tab-note');if(cashNote)cashNote.innerHTML+=' · <b>'+plural(pendingReview,'corte por revisar','cortes por revisar')+'</b>';var cashTab=page.querySelector('[data-finance-tab="cash"]');if(cashTab&&!cashTab.dataset.tone)cashTab.dataset.tone='warning';}
    put('fiscal',f.drafts?'<b>'+f.drafts+'</b> <small>'+(f.drafts===1?'borrador':'borradores')+'</small>':f.issued?'<b>'+f.issued+'</b> <small>'+(f.issued===1?'emitida':'emitidas')+'</small>':'Sin facturas',f.fiscalLive?(f.fiscalArmed?'En producción':'Producción pendiente'):f.fiscalReady?'En pruebas':'Falta configurar',f.fiscalLive?(f.fiscalArmed?'ok':'warning'):f.fiscalReady?'':'warning');
  }
  // Resumen ligero de la cuenta de UN paciente (para la tarjeta «Cuenta» del chat): consultas acotadas al paciente, no la carga completa de Cobros.
  function summarizeAccount(d,today){var paid=new Map(),n=function(x){return Math.round(Number(x||0)*100);};(d.allocations||[]).forEach(function(a){paid.set(a.charge_id,(paid.get(a.charge_id)||0)+n(a.amount));});(d.refundAllocations||[]).forEach(function(a){paid.set(a.charge_id,(paid.get(a.charge_id)||0)-n(a.amount));});var live=(d.charges||[]).filter(function(c){return c.status!=='voided';}),open=[],due=0;live.forEach(function(c){var b=Math.max(0,n(c.total_amount)-(paid.get(c.id)||0));if(b>0){open.push({due_on:c.due_on||null,balance:b});due+=b;}});var overdue=open.filter(function(c){return c.due_on&&String(c.due_on).slice(0,10)<today;}),nextList=open.filter(function(c){return c.due_on;}).sort(function(a,b){return String(a.due_on).localeCompare(String(b.due_on));});var ids=new Set((d.payments||[]).map(function(p){return p.id;})),received=(d.payments||[]).reduce(function(s,p){return s+n(p.amount);},0),refunded=(d.refunds||[]).filter(function(r){return ids.has(r.payment_id);}).reduce(function(s,r){return s+n(r.amount);},0),applied=(d.allocations||[]).filter(function(a){return ids.has(a.payment_id);}).reduce(function(s,a){return s+n(a.amount);},0);var pays=(d.payments||[]).slice().sort(function(a,b){return String(b.paid_at||'').localeCompare(String(a.paid_at||''));});return {due:due/100,credit:Math.max(0,received-refunded-applied)/100,openCount:open.length,overdueCount:overdue.length,overdueAmount:overdue.reduce(function(s,c){return s+c.balance;},0)/100,nextDue:nextList.length?String(nextList[0].due_on).slice(0,10):null,nextBalance:nextList.length?nextList[0].balance/100:0,lastPaymentAmount:pays.length?n(pays[0].amount)/100:0,chargeCount:live.length};}
  async function accountSummary(patientId){if(!window.sb||!window.tenantId||!patientId)return null;var t=window.tenantId,LIM=150;var first=await Promise.all([q(window.sb.from('smyl_finance_charges').select('id,status,total_amount,due_on').eq('tenant_id',t).eq('patient_id',patientId).order('created_at',{ascending:false}).limit(LIM)),q(window.sb.from('smyl_finance_payments').select('id,amount,paid_at').eq('tenant_id',t).eq('patient_id',patientId).order('paid_at',{ascending:false}).limit(LIM))]);var charges=first[0]||[],payments=first[1]||[],cids=charges.map(function(c){return c.id;}),pids=payments.map(function(p){return p.id;});var more=await Promise.all([cids.length?q(window.sb.from('smyl_finance_payment_allocations').select('charge_id,payment_id,amount').eq('tenant_id',t).in('charge_id',cids)):[],pids.length?q(window.sb.from('smyl_finance_payment_allocations').select('charge_id,payment_id,amount').eq('tenant_id',t).in('payment_id',pids)):[],pids.length?q(window.sb.from('smyl_finance_refunds').select('id,payment_id,amount').eq('tenant_id',t).in('payment_id',pids)):[],cids.length?q(window.sb.from('smyl_finance_refund_allocations').select('charge_id,amount').eq('tenant_id',t).in('charge_id',cids)):[]]);var seen={},allocations=[];(more[0]||[]).concat(more[1]||[]).forEach(function(a){var key=a.payment_id+':'+a.charge_id;if(!seen[key]){seen[key]=1;allocations.push(a);}});var d=new Date(),today=d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');var out=summarizeAccount({charges:charges,payments:payments,allocations:allocations,refunds:more[2]||[],refundAllocations:more[3]||[]},today);out.truncated=charges.length>=LIM||payments.length>=LIM;return out;}
  // Preferencia de contacto y último recordatorio de UN paciente (el chat los usa para bloquear, avisar y topar envíos).
  async function contactContext(patientId){var t=window.tenantId;if(!window.sb||!t||!patientId)return {pref:null,lastReminder:null};var out=await Promise.all([window.sb.from('smyl_collection_prefs').select('whatsapp_blocked,reason,updated_at').eq('tenant_id',t).eq('patient_id',patientId).maybeSingle().then(function(r){return r&&!r.error?r.data:null;},function(){return null;}),window.sb.from('smyl_collection_reminders').select('sent_at,template_name').eq('tenant_id',t).eq('patient_id',patientId).order('sent_at',{ascending:false}).limit(1).then(function(r){return r&&!r.error&&r.data&&r.data[0]||null;},function(){return null;})]);return {pref:out[0],lastReminder:out[1]};}
  // Últimos cargos y pagos de UN paciente (Ficha 360 del chat), del más reciente al más antiguo.
  async function recentMovements(patientId,limit){var t=window.tenantId;if(!window.sb||!t||!patientId)return [];var n=Math.min(Number(limit)||8,30);var out=await Promise.all([q(window.sb.from('smyl_finance_charges').select('id,concept,total_amount,status,created_at').eq('tenant_id',t).eq('patient_id',patientId).order('created_at',{ascending:false}).limit(n)),q(window.sb.from('smyl_finance_payments').select('id,amount,method,paid_at').eq('tenant_id',t).eq('patient_id',patientId).order('paid_at',{ascending:false}).limit(n))]);var methods={cash:'Efectivo',card:'Tarjeta',transfer:'Transferencia',check:'Cheque',other:'Otro'};return (out[0]||[]).map(function(c){return {id:'c'+c.id,kind:'charge',label:c.concept,amount:Number(c.total_amount),at:c.created_at,voided:c.status==='voided'};}).concat((out[1]||[]).map(function(p){return {id:'p'+p.id,kind:'payment',label:'Pago · '+(methods[p.method]||'Otro'),amount:Number(p.amount),at:p.paid_at};})).sort(function(a,b){return new Date(b.at)-new Date(a.at);}).slice(0,n);}
  // Qué se cobró en cada cita (concepto del cargo): dice el tratamiento que realmente se hizo. { appointment_id: [conceptos] }
  async function appointmentConcepts(appointmentIds){var t=window.tenantId,ids=(appointmentIds||[]).filter(Boolean).slice(0,60);if(!window.sb||!t||!ids.length)return {};var rows=await q(window.sb.from('smyl_finance_charges').select('appointment_id,concept,status').eq('tenant_id',t).in('appointment_id',ids));var map={};(rows||[]).forEach(function(c){if(c.status==='voided'||!c.appointment_id)return;(map[c.appointment_id]=map[c.appointment_id]||[]).push(c.concept);});return map;}
  // La política del expediente devuelve los vínculos de conversación visibles para esta persona.
  var chatLinks={},chatLinkVersion=0,CHAT_NAMES={whatsapp:'WhatsApp',instagram:'Instagram',messenger:'Messenger'};
  async function loadChatLinks(){
    var tenant=state.tenant,version=chatLinkVersion;
    if(!window.SmylInbox?.canAccess?.()||!tenant||state.chatLinksTenant===tenant)return;
    state.chatLinksTenant=tenant;
    try{
      var rows=await q(window.sb.from('camila_lana_handoffs').select('patient_id,lana_conversation_id,lana_channel,updated_at').eq('tenant_id',tenant).order('updated_at',{ascending:false}).limit(1000));
      if(version!==chatLinkVersion||window.tenantId!==tenant||!window.SmylInbox.canAccess())return;
      var map={};(rows||[]).forEach(function(r){if(!map[r.patient_id])map[r.patient_id]={conversation:r.lana_conversation_id,channel:r.lana_channel};});
      chatLinks=map;renderAccounts();renderFiscal();
    }catch(e){if(version===chatLinkVersion){chatLinks={};state.chatLinksTenant=null;}}
  }
  // Avisar al paciente por WhatsApp (plantillas «factura_disponible_v1» y «datos_facturacion_pendientes_v1»). Nunca envía solo:
  // abre el chat con la plantilla ya llenada y una persona la revisa y la manda. Solo si el paciente tiene un chat de WhatsApp vinculado.
  function waLink(patientId){var l=chatLinks[patientId];return l&&l.channel==='whatsapp'&&window.SmylInbox&&typeof window.SmylInbox.sendTemplate==='function'?l:null;}
  function patientFirstName(patientId){return String(name(patientId)).trim().split(/\s+/)[0]||'';}
  function clinicLabel(){var t=window.tenantData||{},c=t.config||{};return String(c.consultorio||t.nombre||'tu clínica').trim();}
  function invoiceFolio(d){var f=[d.invoice_series,d.invoice_folio].filter(function(x){return x!=null&&x!=='';}).join('-');return f||String(d.external_uuid||d.id||'').slice(0,8)||'—';}
  function whatsappInvoice(d){
    var link=d&&waLink(d.patient_id);if(!link)return;
    window.SmylInbox.sendTemplate(link.conversation,{preferred:['factura_disponible_v1'],variables:[patientFirstName(d.patient_id),invoiceFolio(d),clinicLabel()],
      missingText:'Para avisarle por WhatsApp que su factura está lista necesitas la plantilla «Factura disponible» aprobada por Meta.'});
  }
  function whatsappFiscalData(patientId){
    var link=waLink(patientId);if(!link)return;
    window.SmylInbox.sendTemplate(link.conversation,{preferred:['datos_facturacion_pendientes_v1'],variables:[patientFirstName(patientId),clinicLabel()],
      missingText:'Para pedirle sus datos fiscales por WhatsApp necesitas la plantilla «Faltan datos para tu factura» aprobada por Meta.'});
  }
  function resetChatLinks(){
    chatLinkVersion++;chatLinks={};state.chatLinksTenant=null;
    if(!state.loaded||!document.getElementById('finance-search'))return;
    renderAccounts();
    loadChatLinks();
  }
  window.addEventListener('smyl:inbox-access',resetChatLinks);
  window.addEventListener('smyl:chat-routing-changed',resetChatLinks);
  function openChat(patientId){var l=chatLinks[patientId];if(l&&window.SmylInbox&&typeof window.SmylInbox.open==='function')window.SmylInbox.open(l.conversation);}
  // Una cuenta comunica una sola situación financiera y una sola acción principal.
  // «Por cobrar» tiene cuatro vistas. Buscar por nombre encuentra cualquier cuenta, sin importar la vista elegida.
  var ACCOUNT_FILTERS=['open','overdue','credit','all'],ACCOUNT_TITLES={open:'Cuentas con saldo',overdue:'Cuentas vencidas',credit:'Saldos a favor',all:'Todas las cuentas'};
  function accountSearch(){var input=document.getElementById('finance-search');return fold(input&&input.value).trim();}
  function matchAccount(s,filter){return filter==='overdue'?s.overdue.length>0:filter==='open'?s.dueCents>0:filter==='credit'?s.creditCents>0:s.charges.length>0||s.creditCents>0;}
  // Orden: vencidas (más días primero), con saldo (mayor primero), a favor, liquidadas (pago más reciente) y sin movimientos.
  function accountRank(s){return s.overdue.length?0:s.dueCents>0?1:s.creditCents>0?2:s.charges.length?3:4;}
  function compareAccounts(a,b){var ra=accountRank(a.s),rb=accountRank(b.s),d=ra-rb;if(!d)d=ra===0?b.s.overdueDays-a.s.overdueDays||b.s.overdueCents-a.s.overdueCents:ra===1?b.s.dueCents-a.s.dueCents:ra===2?b.s.creditCents-a.s.creditCents:ra===3?b.s.lastPaidAt-a.s.lastPaidAt:0;return d||name(a.p.id).localeCompare(name(b.p.id),'es');}
  function setAccountFilter(filter){var input=document.getElementById('finance-search');if(input)input.value='';state.accountFilter=ACCOUNT_FILTERS.indexOf(filter)!==-1?filter:'open';state.shown.accounts=PAGE_ROWS;renderVisits();renderAccounts();}
  function meter(part,total){var pct=total>0?Math.max(2,Math.min(100,Math.round(part/total*100))):0;return '<i class="finance-meter" aria-hidden="true"><u style="width:'+pct+'%"></u></i><small>'+money(part/100)+' de '+money(total/100)+'</small>';}
  // Una fila por cuenta: nombre (abre la cuenta), lo pagado, el saldo alineado y un solo botón. Solo lo vencido lleva color.
  function accountLine(x){
    var s=x.s,id=x.p.id,label=esc(name(id)),debt=s.dueCents>0,late=s.overdue.length>0,creditOnly=!debt&&s.creditCents>0,settled=!debt&&!creditOnly&&s.charges.length>0,
      link=chatLinks[id],blocked=collectMeta.blocked[id],reminded=collectMeta.reminders[id],ago=reminded?daysAgo(reminded):null,sub,paid='',amount,menu=[];
    if(late)sub='<span class="finance-tag" data-tone="danger">Vencida</span> '+(s.overdueCents<s.dueCents?money(s.overdueCents/100)+' ':'')+'desde hace '+plural(s.overdueDays,'día','días')+(blocked?' · <span class="finance-tag">No contactar</span>':ago!==null?' · Avisado '+agoLabel(ago):'');
    else if(debt)sub=esc(s.next?dueLabel(s.next):'Sin fecha de vencimiento');
    else if(creditOnly||settled)sub=s.lastPaid?'Último pago '+relDay(s.lastPaid,'','el '):creditOnly?'Saldo a favor sin aplicar':'Sin saldo pendiente';
    else sub='Sin movimientos';
    if(debt&&s.creditCents>0)sub+=' · '+money(s.creditCents/100)+' a favor';
    if(debt)paid=s.openTotalCents>s.dueCents?meter(s.openTotalCents-s.dueCents,s.openTotalCents):'<small>Sin abonos todavía</small>';
    else if(creditOnly)paid='<small>Sin cargos pendientes</small>';
    else if(settled)paid=meter(s.totalCents,s.totalCents);
    amount=debt?'<strong>'+money(s.dueCents/100)+'</strong>':creditOnly?'<strong data-tone="ok">'+money(s.creditCents/100)+'</strong><small>a favor</small>':settled?'<strong data-tone="quiet">'+money(0)+'</strong><small>liquidada</small>':'<strong data-tone="quiet">—</strong>';
    if(late&&link&&!blocked&&link.channel==='whatsapp'&&window.SmylInbox&&window.SmylInbox.collect)menu.push('<button type="button" data-remind="'+id+'">'+(ago!==null&&ago<7?'Enviar otro recordatorio':'Enviar recordatorio')+'</button>');
    if(link)menu.push('<button type="button" data-chat="'+id+'">Abrir chat</button>');
    if(late&&!blocked)menu.push('<button type="button" data-contact-block="'+id+'">No contactar</button>');
    else if(late&&state.canManage)menu.push('<button type="button" data-contact-allow="'+id+'">Permitir recordatorios</button>');
    return '<article class="finance-line" data-cols="accounts" data-account-state="'+(late?'overdue':debt?'due':creditOnly?'credit':settled?'settled':'empty')+'" role="listitem"><button type="button" class="finance-line-who" data-account="'+id+'" title="Abrir la cuenta"><strong class="finance-line-name">'+label+'</strong><small>'+sub+'</small></button><div class="finance-line-paid">'+paid+'</div><div class="finance-line-amount"><span class="finance-sr">Saldo </span>'+amount+'</div><div class="finance-line-actions">'
      +(menu.length?'<details class="finance-row-menu"><summary aria-label="Más acciones para '+label+'">•••</summary><div>'+menu.join('')+'</div></details>':'')
      +(debt&&state.canManage?'<button type="button" class="btn btn-secondary" data-account-pay="'+id+'" aria-label="Cobrar a '+label+'">Cobrar</button>':'<button type="button" class="btn btn-secondary" data-account="'+id+'" aria-label="Ver la cuenta de '+label+'">Ver cuenta</button>')+'</div></article>';
  }
  // ── Cuentas desde el servidor cuando el navegador no alcanza a cargar todo (más de 10,000 filas) ──
  // Con pocos registros el cálculo del navegador y el del servidor dan EXACTAMENTE lo mismo (se probó contra datos al azar); al rebasar el tope el
  // navegador solo vería una parte, así que Por cobrar, los totales de las pestañas y la búsqueda de cuentas salen de la base, por páginas.
  var serverAccounts={key:'',rows:[],total:0,counts:null,loading:false,error:'',names:{}};
  function serverMode(){return state.truncated.length>0&&state.canRead&&Boolean(window.sb);}
  function todayISO(){var d=new Date();return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
  // Fila del servidor → la forma que ya entiende accountLine(): el navegador no necesita los cargos para dibujar la cuenta.
  function serverRowToItem(r){
    var today=new Date();today.setHours(0,0,0,0);
    var days=r.overdue_since?Math.max(1,Math.round((today-new Date(r.overdue_since+'T00:00:00'))/86400000)):0,lastPaid=r.last_payment_at||null;
    function fill(n){var a=[];for(var i=0;i<(Number(n)||0);i+=1)a.push({});return a;}
    return {p:{id:r.patient_id,nombre:r.nombre,apellido:r.apellido},s:{
      charges:fill(r.charges_count),overdue:fill(r.overdue_count),dueCents:Number(r.due_cents)||0,overdueCents:Number(r.overdue_cents)||0,creditCents:Number(r.credit_cents)||0,
      openTotalCents:Number(r.open_total_cents)||0,totalCents:Number(r.open_total_cents)||0,overdueDays:days,next:r.next_due_on?{due_on:r.next_due_on}:null,lastPaid:lastPaid,
      lastPaidAt:lastPaid?Date.parse(lastPaid)||0:0}};
  }
  async function loadServerAccounts(filter,search,append){
    var key=filter+'|'+search;
    if(serverAccounts.loading&&serverAccounts.loadingKey===key)return;
    serverAccounts.loading=true;serverAccounts.loadingKey=key;serverAccounts.error='';
    try{
      var today=todayISO(),offset=append&&serverAccounts.key===key?serverAccounts.rows.length:0;
      var calls=[q(window.sb.rpc('smyl_finance_account_summaries',{p_filter:filter||'all',p_search:search||'',p_limit:50,p_offset:offset,p_today:today}))];
      if(!serverAccounts.counts||!append)calls.push(q(window.sb.rpc('smyl_finance_account_counts',{p_today:today})));
      var out=await Promise.all(calls),rows=out[0]||[];
      rows.forEach(function(r){serverAccounts.names[r.patient_id]={id:r.patient_id,nombre:r.nombre,apellido:r.apellido};});
      serverAccounts.rows=(append&&serverAccounts.key===key)?serverAccounts.rows.concat(rows):rows;
      serverAccounts.total=rows.length?Number(rows[0].total_count)||rows.length:(append?serverAccounts.total:0);
      if(out[1]){var c=Array.isArray(out[1])?out[1][0]:out[1];serverAccounts.counts=c||null;}
      serverAccounts.key=key;
    }catch(e){serverAccounts.error=message(e);}
    finally{serverAccounts.loading=false;}
    if(state.tab==='accounts'){renderAccounts();}renderTabs();
  }
  function renderAccounts(){
    var host=document.getElementById('finance-accounts');if(!host||state.tab!=='accounts')return;
    var input=document.getElementById('finance-search'),typed=String(input&&input.value||'').trim(),search=fold(typed),filter=search?'':state.accountFilter,
      remote=serverMode(),fresh=remote&&serverAccounts.key===filter+'|'+typed;
    if(remote&&!fresh&&!serverAccounts.loading)loadServerAccounts(filter,typed,false);
    var all=remote?[]:state.patients.map(function(p){return {p:p,s:accountSnapshot(p.id)};}),
      rows=remote?(fresh?serverAccounts.rows.map(serverRowToItem):[]):all.filter(function(x){return search?fold(name(x.p.id)).indexOf(search)!==-1:matchAccount(x.s,filter);}).sort(compareAccounts),
      rowTotal=remote?(fresh?serverAccounts.total:0):rows.length,shown=remote?rows:rows.slice(0,state.shown.accounts),sum={due:0,late:0,credit:0};
    document.querySelectorAll('#p-caja [data-account-filter]').forEach(function(button){
      var f=button.dataset.accountFilter,count=button.querySelector('em');
      // Mientras se busca, ninguna vista queda marcada: la búsqueda recorre todas las cuentas.
      button.setAttribute('aria-pressed',String(f===filter));
      if(count){var sc=serverAccounts.counts;count.textContent=remote?(sc?String(f==='overdue'?sc.overdue_count:f==='credit'?sc.credit_count:f==='open'?sc.open_count:sc.all_count):'…'):String(all.filter(function(x){return matchAccount(x.s,f);}).length);}
    });
    if(remote&&serverAccounts.counts){sum.due=Number(serverAccounts.counts.due_cents)||0;sum.late=Number(serverAccounts.counts.overdue_cents)||0;sum.credit=Number(serverAccounts.counts.credit_cents)||0;}else rows.forEach(function(x){sum.due+=x.s.dueCents;sum.late+=x.s.overdueCents;sum.credit+=x.s.creditCents;});
    var title=search?'Resultados de «'+esc(typed)+'»':ACCOUNT_TITLES[filter],
      summary=!rowTotal?'':search?plural(rowTotal,'paciente','pacientes'):plural(rowTotal,'cuenta','cuentas')+(filter==='open'?' · '+money(sum.due/100):filter==='overdue'?' · '+money(sum.late/100)+' vencido':filter==='credit'?' · '+money(sum.credit/100)+' a favor':''),
      visits=pendingVisits().length,
      empty=remote&&!fresh?(serverAccounts.error?['No se pudieron cargar las cuentas',esc(serverAccounts.error)]:['Cargando cuentas…','Las cuentas se calculan en el servidor porque tu clínica tiene muchos registros.']):search?['Sin resultados para «'+esc(typed)+'»','Revisa cómo está escrito el nombre.']
        :filter==='open'?(visits?['No hay cuentas con saldo','Registra el cargo de las citas atendidas y aparecerán aquí.']:['Todo cobrado por ahora','Cuando un paciente termine su cita, aparecerá aquí para registrar su cargo.'])
        :filter==='overdue'?['Nadie con saldo vencido','Cuando un cargo pase su fecha de vencimiento, el paciente aparecerá aquí.']
        :filter==='credit'?['Nadie tiene saldo a favor','Los anticipos que aún no se usan aparecen aquí.']
        :['Aún no hay cuentas con movimientos','Usa «Cobrar» para registrar el primer cargo.'],
      foot=filter==='overdue'?'Ordenadas por días de atraso. Cada recordatorio se revisa antes de enviarse.':filter==='all'?'Toca el nombre de un paciente para abrir su cuenta completa. Quien no tiene movimientos aparece al buscarlo.':'Toca el nombre de un paciente para abrir su cuenta completa.';
    host.innerHTML='<header class="finance-group"><h2 id="finance-accounts-title">'+title+'</h2><p id="finance-account-summary" aria-live="polite">'+summary+'</p></header>'
      +(rows.length?'<div class="finance-cols" data-cols="accounts" aria-hidden="true"><span>Paciente</span><span>Pagado</span><span>Saldo</span><span></span></div><div class="finance-lines" role="list">'+shown.map(accountLine).join('')+'</div>'+(remote?(rowTotal>shown.length?'<div class="finance-more-rows"><span>Mostrando '+shown.length+' de '+rowTotal+'</span><button type="button" class="btn btn-secondary" data-more-server>Mostrar '+Math.min(PAGE_ROWS,rowTotal-shown.length)+' más</button></div>':''):moreRows(rows.length,shown.length,'accounts'))+'<p class="finance-list-foot">'+foot+'</p>'
        :'<div class="finance-empty"><strong>'+empty[0]+'</strong><p>'+empty[1]+'</p></div>');
    host.querySelectorAll('[data-account]').forEach(function(button){button.onclick=function(){openAccount(button.dataset.account);};});
    host.querySelectorAll('[data-account-pay]').forEach(function(button){button.onclick=function(){openPayment(button.dataset.accountPay,{mode:'balance'});};});
    host.querySelectorAll('[data-chat]').forEach(function(button){button.onclick=function(){openChat(button.dataset.chat);};});
    host.querySelectorAll('[data-remind]').forEach(function(button){button.onclick=function(){var item=chatLinks[button.dataset.remind];if(item)window.SmylInbox.collect(item.conversation);};});
    host.querySelectorAll('[data-contact-block]').forEach(function(button){button.onclick=function(){setCollectPref(button.dataset.contactBlock,true);};});
    host.querySelectorAll('[data-contact-allow]').forEach(function(button){button.onclick=function(){setCollectPref(button.dataset.contactAllow,false);};});
    if(remote){var more=host.querySelector('[data-more-server]');if(more)more.onclick=function(){more.disabled=true;loadServerAccounts(filter,typed,true);};}else bindMoreRows(host,'accounts',renderAccounts);
  }

  // ¿Este reembolso sacó efectivo de ESTA caja? Los nuevos guardan de qué caja salió el dinero; los históricos (sin método) se atribuyen
  // a la caja del pago original, como siempre, para que ningún corte cerrado cambie. Misma regla que smyl_cash_expected.
  function refundOnSession(r,s){if(r.refund_method)return r.refund_method==='cash'&&r.refund_cash_session_id===s.id;var p=by(state.payments,r.payment_id);return !!(p&&p.cash_session_id===s.id&&p.method==='cash');}
  // Efectivo de un turno, en centavos y por separado: lo cobrado, lo reembolsado y lo que entró o salió sin ser cobro.
  // Efectivo de un turno, en centavos: cuánto es cada renglón y cuántos movimientos lo forman. La suma es el efectivo que debe haber.
  function cashFlow(s){var out={opening:cents(s.opening_cash),collected:0,refunded:0,added:0,removed:0,payments:0,refunds:0,ins:0,outs:0};
    state.payments.forEach(function(p){if(p.cash_session_id===s.id&&p.method==='cash'){out.collected+=cents(p.amount);out.payments+=1;}});
    state.refunds.forEach(function(r){if(refundOnSession(r,s)){out.refunded+=cents(r.amount);out.refunds+=1;}});
    state.adjustments.forEach(function(a){if(a.cash_session_id!==s.id)return;if(a.direction==='in'){out.added+=cents(a.amount);out.ins+=1;}else{out.removed+=cents(a.amount);out.outs+=1;}});
    out.expected=out.opening+out.collected-out.refunded+out.added-out.removed;return out;}
  function cashExpected(s){return cashFlow(s).expected/100;}
  // Los mismos movimientos, uno por uno y del más reciente al más antiguo, para encontrar una diferencia sin adivinar.
  function cashMoves(s){
    var rows=[{kind:'open',at:s.opened_at,cents:cents(s.opening_cash),title:'Apertura',note:'Fondo inicial'}];
    state.payments.forEach(function(p){if(p.cash_session_id!==s.id||p.method!=='cash')return;var receipt=byKey(state.receipts,'payment_id',p.id);rows.push({kind:'payment',at:p.paid_at,cents:cents(p.amount),title:'Cobro · '+name(p.patient_id),note:receipt?'Recibo '+String(receipt.folio||0).padStart(6,'0'):'Sin recibo',receipt:receipt});});
    state.refunds.forEach(function(r){if(!refundOnSession(r,s))return;var p=by(state.payments,r.payment_id);rows.push({kind:'refund',at:r.refunded_at,cents:-cents(r.amount),title:'Reembolso · '+(p?name(p.patient_id):'Paciente'),note:r.reason||'Sin motivo capturado'});});
    state.adjustments.forEach(function(a){if(a.cash_session_id!==s.id)return;var entry=a.direction==='in';rows.push({kind:entry?'in':'out',at:a.created_at,cents:entry?cents(a.amount):-cents(a.amount),title:(entry?'Entrada':'Salida')+' · '+(a.reason||'Sin motivo'),note:'La registró '+actorName(a.created_by)});});
    return rows.sort(function(a,b){return (Date.parse(b.at)||0)-(Date.parse(a.at)||0);});
  }
  // «a las 8:02 a.m.», «a la 1:05 p.m.»
  function atClock(iso){var d=new Date(iso),time=new Intl.DateTimeFormat('es-MX',{hour:'numeric',minute:'2-digit'}).format(d);return (d.getHours()%12===1?'a la ':'a las ')+time;}
  function clock(iso){return new Intl.DateTimeFormat('es-MX',{hour:'numeric',minute:'2-digit'}).format(new Date(iso));}
  // Hora de un movimiento: sola si fue hoy; con su día si el turno viene de antes.
  function moveWhen(iso){var d=new Date(iso);if(!iso||isNaN(d.getTime()))return '—';return dayOf(d).getTime()===dayOf(new Date()).getTime()?clock(iso):whenLabel(iso);}
  // «hoy a las 8:02 a.m.», «ayer a las 6:10 p.m.», «el 19 nov a las 8:02 a.m.»
  function openedLabel(iso){return relDay(iso,'','el ')+' '+atClock(iso);}
  // Día de un corte: «Hoy», «Ayer», «19 nov» o «19 nov 2025».
  function dayLabel(iso){var t=relDay(iso,'','');return t?t.charAt(0).toUpperCase()+t.slice(1):'—';}
  function shiftSpan(s){var a=new Date(s.opened_at),b=new Date(s.closed_at);return dayOf(a).getTime()===dayOf(b).getTime()?clock(s.opened_at)+' a '+clock(s.closed_at):whenLabel(s.opened_at)+' a '+whenLabel(s.closed_at);}
  // Desglose del efectivo: cada renglón por separado, con su signo y cuántos movimientos lo forman. Los reembolsos solo aparecen si hubo.
  function ledgerRow(label,count,value,tone){return '<div'+(tone?' data-tone="'+tone+'"':'')+'><dt>'+label+(count?' <em>· '+count+'</em>':'')+'</dt><dd>'+value+'</dd></div>';}
  function cashLedger(flow){
    return ledgerRow('Fondo inicial',0,money(flow.opening/100))
      +ledgerRow('Cobros en efectivo',flow.payments,(flow.collected?'+ ':'')+money(flow.collected/100))
      +(flow.refunded?ledgerRow('Reembolsos en efectivo',flow.refunds,'− '+money(flow.refunded/100),'neg'):'')
      +ledgerRow('Entradas',flow.ins,(flow.added?'+ ':'')+money(flow.added/100))
      +ledgerRow('Salidas',flow.outs,(flow.removed?'− ':'')+money(flow.removed/100),flow.removed?'neg':'');
  }
  function ledgerTotal(label,centsValue){return '<div class="is-total"><dt>'+label+'</dt><dd>'+money(centsValue/100)+'</dd></div>';}
  function moveLine(m){
    // En celular la hora va junto a la nota (un renglón menos por movimiento); en pantallas anchas tiene su propia columna.
    var when=esc(moveWhen(m.at)),amount=m.kind==='open'?money(m.cents/100):(m.cents<0?'− ':'+ ')+money(Math.abs(m.cents)/100),copy='<span class="finance-line-name">'+esc(m.title)+'</span><small><span class="finance-line-time">'+when+' · </span>'+esc(m.note)+'</small>';
    return '<article class="finance-line" data-cols="moves" data-kind="'+m.kind+'" role="listitem"><div class="finance-line-when">'+when+'</div>'+(m.receipt?'<button type="button" class="finance-line-who" data-open-receipt="'+m.receipt.id+'" title="Abrir el recibo">'+copy+'</button>':'<div class="finance-line-who">'+copy+'</div>')+'<div class="finance-line-amount"><strong'+(m.cents<0?' data-tone="neg"':'')+'>'+amount+'</strong></div></article>';
  }
  // El corte guarda en sus notas la conciliación por forma de pago, el motivo de la diferencia y las notas del turno. Aquí se separan para mostrarlos;
  // un texto con otro formato (cortes antiguos) se muestra tal cual.
  function cutNotes(text){
    var out={kind:'',methods:[],reason:'',notes:'',raw:String(text||'').trim()},head=/^Cierre (del día|de turno)\. Conciliación: /.exec(out.raw);
    if(!head)return out;
    var rest=out.raw.slice(head[0].length),at=rest.indexOf('. Notas: ');
    if(at>=0){out.notes=rest.slice(at+9).trim();rest=rest.slice(0,at);}
    at=rest.indexOf('. Motivo: ');
    if(at>=0){out.reason=rest.slice(at+10).trim();rest=rest.slice(0,at);}
    rest.split('; ').forEach(function(part){var x=/^(.+?) esperado (\S+), reportado (\S+), diferencia (\S+)$/.exec(part.trim());if(x)out.methods.push({label:x[1],expected:x[2],declared:x[3],variance:x[4]});});
    if(!out.methods.length)return {kind:'',methods:[],reason:'',notes:'',raw:out.raw};
    out.kind=head[1]==='del día'?'Cierre del día':'Cierre de turno';out.raw='';return out;
  }
  // Detalle de un corte: los datos estructurados que guardó el servidor (close_reconciliation) y, si no los hay (cortes anteriores), el texto de las notas.
  function cutDetails(s){
    var r=s&&s.close_reconciliation;
    if(r&&typeof r==='object'&&Array.isArray(r.methods)&&r.methods.length){
      var L={cash:'Efectivo',card:'Tarjetas',transfer:'Transferencias',check:'Cheques',other:'Otros'};
      return {kind:r.type==='day'?'Cierre del día':'Cierre de turno',methods:r.methods.map(function(x){var v=Number(x.variance)||0;return {label:L[x.method]||String(x.method),expected:money(x.expected),declared:money(x.reported),variance:(v<0?'−':v>0?'+':'')+money(Math.abs(v))};}),reason:String(r.reason||''),notes:String(r.notes||''),raw:'',online:r.online&&typeof r.online==='object'?{count:Number(r.online.count)||0,total:Number(r.online.total)||0,truncated:r.online.truncated===true}:null};
    }
    return cutNotes(s&&s.close_notes);
  }
  function cutTag(c){return c===0?'<span class="finance-tag" data-tone="ok">Sin diferencia</span>':c<0?'<span class="finance-tag" data-tone="danger">Faltaron '+money(-c/100)+'</span>':'<span class="finance-tag" data-tone="warn">Sobraron '+money(c/100)+'</span>';}
  // Fila plegable de la columna lateral (la caja de alguien del equipo o un corte anterior): el resumen a la vista y su desglose al abrirla.
  function foldRow(attrs,title,sub,right,body){return '<details class="finance-fold"'+attrs+'><summary><b>'+title+'</b>'+right+'<small>'+sub+'</small></summary><div class="finance-fold-body">'+body+'</div></details>';}
  // ── Diferencias grandes: «Por revisar» hasta que un supervisor las revise ──
  function parseMoneyText(t){var n=Number(String(t==null?'':t).replace(/[^0-9.]/g,''));return isFinite(n)?n:0;}
  // La misma cuenta que hace el servidor: suma de las diferencias de cada forma de pago (en valor absoluto); los cortes anteriores, la del efectivo.
  function cutDifference(s){
    var r=s&&s.close_reconciliation;
    if(r&&Array.isArray(r.methods)&&r.methods.length)return r.methods.reduce(function(t,m){return t+Math.abs(Number(m.variance)||0);},0);
    var d=cutDetails(s);if(d.methods.length)return d.methods.reduce(function(t,m){return t+Math.abs(parseMoneyText(m.variance));},0);
    return Math.abs(cents(s&&s.variance))/100;
  }
  function cutReviewOf(s){return (state.cashReviews||[]).find(function(x){return x.session_id===s.id;})||null;}
  function cutNeedsReview(s){return Boolean(state.cashReviewReady&&!cutReviewOf(s)&&Math.round(cutDifference(s)*100)>Math.round(Number(state.cashThreshold)*100));}
  function canReviewCut(s){return Boolean(state.canSuperviseCash&&(state.actor===state.tenant||(s.opened_by!==state.actor&&s.closed_by!==state.actor)));}
  function cutReviewParts(s){
    if(!state.cashReviewReady)return {badge:'',block:''};
    var review=cutReviewOf(s),needs=cutNeedsReview(s),diff=cutDifference(s);
    if(review)return {badge:'<small class="cut-reviewed">Revisado por '+esc(actorName(review.reviewed_by))+'</small>',block:'<p class="finance-review-note" data-review="done"><b>Revisado</b> por '+esc(actorName(review.reviewed_by))+' · '+esc(date(review.reviewed_at,true))+(review.note?'. '+esc(review.note):'.')+'</p>'};
    if(!needs)return {badge:'',block:''};
    var why='La diferencia ('+money(diff)+') supera el umbral de '+money(state.cashThreshold)+'. ';
    return {badge:'<span class="finance-tag" data-tone="danger" data-review="pending">Por revisar</span>',
      block:'<div class="finance-review-note" data-review="pending"><p><b>Por revisar.</b> '+why+(canReviewCut(s)?'Antes de marcarla como revisada, escribe cómo se explicó.':(state.canSuperviseCash?'Debe revisarla otra persona: no puedes revisar un corte de tu propia caja.':'La revisa un supervisor de caja.'))+'</p>'
        +(canReviewCut(s)?'<button type="button" class="btn btn-primary" data-review-cut="'+s.id+'">Marcar como revisado</button>':'')+'</div>'};
  }
  // Lo que se sabe de un corte, una sola vez: lo usan la fila del historial y el PDF.
  function cutParts(s){
    var flow=cashFlow(s),expected=cents(s.expected_cash),counted=cents(s.counted_cash),variance=cents(s.variance),notes=cutDetails(s),branch=by(state.branches,s.branch_id),
      others=notes.methods.filter(function(m){return m.label!=='Efectivo'&&(m.expected!=='$0.00'||m.declared!=='$0.00');}),
      // El servidor guarda la diferencia del efectivo. Si el efectivo cuadró pero otra forma de pago no, la fila también lo avisa.
      uneven=others.filter(function(m){return !/^[-−]?\$0\.00$/.test(m.variance);}),
      tag=variance===0&&uneven.length?'<span class="finance-tag" data-tone="warn">Diferencia en '+esc(uneven.map(function(m){return m.label.toLowerCase();}).join(' y '))+'</span>':cutTag(variance),
      closer=s.closed_by&&s.closed_by!==s.opened_by?actorName(s.closed_by):'';
    return {flow:flow,expected:expected,counted:counted,variance:variance,notes:notes,branch:branch,others:others,uneven:uneven,tag:tag,closer:closer,explained:flow.expected===expected};
  }
  // El desglose se muestra solo si los movimientos cargados explican el total que guardó el servidor (los movimientos más antiguos no siempre se descargan).
  function cutBody(s,c){
    var notes=c.notes,flow=c.flow;
    return '<dl class="finance-breakdown">'+ledgerRow(notes.kind||'Turno',0,esc(shiftSpan(s))+(c.closer?' · lo cerró '+esc(c.closer):''))+(c.explained?cashLedger(flow):ledgerRow('Fondo inicial',0,money(flow.opening/100)))
      +ledgerTotal('Debía haber',c.expected)+ledgerRow('Se contó',0,money(c.counted/100))+ledgerRow('Diferencia',0,c.variance?(c.variance>0?'+':'−')+money(Math.abs(c.variance)/100):money(0),c.variance<0?'neg':'')+'</dl>'
      +(c.others.length?'<p class="finance-fold-note"><b>Otras formas de pago.</b> '+c.others.map(function(m){return esc(m.label)+': debía haber '+esc(m.expected)+' y se reportó '+esc(m.declared)+(c.uneven.indexOf(m)>=0?' ('+(/^[-−]/.test(m.variance)?'faltaron ':'sobraron ')+esc(m.variance.replace(/^[-−]/,''))+')':'');}).join(' · ')+'</p>':'')
      +(notes.online&&notes.online.count?'<p class="finance-fold-note"><b>Cobros en línea (Openpay).</b> '+plural(notes.online.count,'cobro','cobros')+' por '+money(notes.online.total)+', verificados automáticamente'+(notes.online.truncated?' (lista parcial)':'')+'.</p>':'')
      +(notes.reason?'<p class="finance-fold-note"><b>Motivo.</b> '+esc(notes.reason)+'</p>':'')
      +(notes.notes||notes.raw?'<p class="finance-fold-note"><b>Notas.</b> '+esc(notes.notes||notes.raw)+'</p>':'');
  }
  // Historial de cortes: una tabla (fecha, responsable, sucursal, debía haber, se contó, diferencia) y, al abrir una fila, su desglose y el PDF.
  function cutCols(multi){return '<div class="finance-cuts-cols'+(multi?' has-branch':'')+'" aria-hidden="true"><span>Fecha</span><span>Responsable</span>'+(multi?'<span>Sucursal</span>':'')+'<span>Debía haber</span><span>Se contó</span><span>Resultado</span><span></span></div>';}
  function cutRow(s){
    var c=cutParts(s),rv=cutReviewParts(s),multi=state.branches.length>1,when=dayLabel(s.closed_at);
    return '<details class="finance-cutline'+(multi?' has-branch':'')+'" data-cut="'+s.id+'"><summary><span class="cut-cell cut-when" data-label="Fecha"><b>'+esc(when)+'</b><small>'+esc(shiftSpan(s))+'</small></span>'
      +'<span class="cut-cell cut-who" data-label="Responsable"><b>'+esc(actorName(s.opened_by))+'</b>'+(c.closer?'<small>lo cerró '+esc(c.closer)+'</small>':'')+'</span>'
      +(multi?'<span class="cut-cell cut-branch" data-label="Sucursal">'+esc(c.branch?c.branch.name:'—')+'</span>':'')
      +'<span class="cut-cell cut-num" data-label="Debía haber">'+money(c.expected/100)+'</span><span class="cut-cell cut-num" data-label="Se contó">'+money(c.counted/100)+'</span><span class="cut-cell cut-status" data-label="Resultado">'+c.tag+rv.badge+'</span></summary>'
      +'<div class="finance-fold-body">'+cutBody(s,c)+rv.block+'<div class="finance-fold-actions"><button type="button" class="btn btn-secondary" data-print-cut="'+s.id+'">Imprimir o guardar en PDF</button></div></div></details>';
  }
  // Revisión de un corte con diferencia grande: la nota es obligatoria cuando supera el umbral (el servidor también lo exige).
  function openCutReview(s){
    if(!s||!canReviewCut(s))return notify('Solo otra persona con permiso de supervisar caja puede revisar este corte.','error');
    var diff=cutDifference(s),needsNote=cutNeedsReview(s),
      d=dialog('<form novalidate><h2>Marcar corte como revisado</h2><p>'+esc(dayLabel(s.closed_at))+' · caja de '+esc(actorName(s.opened_by))+'. Diferencia: <strong>'+money(diff)+'</strong> (umbral '+money(state.cashThreshold)+').</p><div class="finance-form-grid"><label class="wide">¿Cómo se explicó la diferencia?<textarea name="note" rows="3" maxlength="500" '+(needsNote?'required ':'')+'placeholder="Ej. Se contó dos veces el mismo billete y se corrigió con la responsable"></textarea><small>Queda guardado con tu nombre y la fecha. No cambia el corte ni la caja.</small></label></div><p class="finance-form-error" role="alert" data-form-error hidden></p><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Marcar como revisado</button></div></form>'),
      f=d.querySelector('form'),err=f.querySelector('[data-form-error]');
    f.onsubmit=async function(e){e.preventDefault();var note=String(f.elements.note.value||'').trim();
      if(needsNote&&note.length<3){err.textContent='Escribe cómo se explicó la diferencia antes de continuar.';err.hidden=false;return;}
      try{await rpc('smyl_review_cash_cut',{p_session_id:s.id,p_note:note});close();await reload('Corte marcado como revisado.');}catch(x){err.textContent=message(x);err.hidden=false;}};
  }
  // Monto desde el que un corte queda «Por revisar». 0 = cualquier diferencia.
  function openCashThreshold(){
    var d=dialog('<form novalidate><h2>Diferencias de caja</h2><p>Si la diferencia de un corte (sumando todas las formas de pago) es <strong>mayor</strong> a este monto, queda marcado «Por revisar» hasta que otra persona con permiso de supervisar caja lo revise y escriba cómo se explicó.</p><div class="finance-form-grid"><label class="wide">Monto (MXN)<input name="amount" type="number" min="0" max="1000000" step="0.01" inputmode="decimal" value="'+Number(state.cashThreshold).toFixed(2)+'" required></label><p class="wide finance-help">Con 0, todo corte con diferencia queda por revisar. Quien abrió o cerró la caja no puede revisar su propio corte (el titular de la clínica sí).</p></div><p class="finance-form-error" role="alert" data-form-error hidden></p><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Guardar</button></div></form>'),
      f=d.querySelector('form'),err=f.querySelector('[data-form-error]');
    f.onsubmit=async function(e){e.preventDefault();var n=Number(f.elements.amount.value);
      if(!Number.isFinite(n)||n<0||n>1000000){err.textContent='Escribe un monto entre 0 y 1,000,000.';err.hidden=false;return;}
      try{await rpc('smyl_set_cash_variance_threshold',{p_amount:n});close();await reload('Umbral de diferencias guardado.');}catch(x){err.textContent=message(x);err.hidden=false;}};
  }
  // PDF del corte: se arma con lo que ya está en pantalla (sin nombres de pacientes) y se imprime; en el navegador se elige «Guardar como PDF».
  function printCut(s){
    var c=cutParts(s),host=document.getElementById('finance-print');if(!host||!s)return;
    var branch=c.branch&&c.branch.name||'Clínica',flow=c.flow,v=c.variance,row=function(k,val,cls){return '<div class="finance-print-line'+(cls?' '+cls:'')+'"><span>'+k+'</span><strong>'+val+'</strong></div>';};
    var sign=function(n){return n?(n>0?'+ ':'− ')+money(Math.abs(n)/100):money(0);};
    var cash=c.explained?row('Fondo inicial',money(flow.opening/100))+row('Cobros en efectivo'+(flow.payments?' · '+flow.payments:''),money(flow.collected/100))+(flow.refunded?row('Reembolsos en efectivo',sign(-flow.refunded)):'')+row('Entradas'+(flow.ins?' · '+flow.ins:''),money(flow.added/100))+row('Salidas'+(flow.outs?' · '+flow.outs:''),money(flow.removed/100)):row('Fondo inicial',money(flow.opening/100));
    var methods=c.notes.methods.length?'<table class="finance-print-table"><thead><tr><th>Forma de pago</th><th>Debía haber</th><th>Se reportó</th><th>Diferencia</th></tr></thead><tbody>'+c.notes.methods.map(function(m){return '<tr><td>'+esc(m.label)+'</td><td>'+esc(m.expected)+'</td><td>'+esc(m.declared)+'</td><td>'+esc(m.variance)+'</td></tr>';}).join('')+'</tbody></table>':'';
    host.innerHTML='<header><span>CORTE DE CAJA</span><h1>'+esc(branch)+'</h1><p>'+esc(c.notes.kind||'Corte')+' · cerrado '+date(s.closed_at,true)+'</p></header>'
      +'<dl><dt>Responsable de la caja</dt><dd>'+esc(actorName(s.opened_by))+'</dd>'+(c.closer?'<dt>Cerró el corte</dt><dd>'+esc(c.closer)+'</dd>':'')+'<dt>Abierta</dt><dd>'+date(s.opened_at,true)+'</dd><dt>Cerrada</dt><dd>'+date(s.closed_at,true)+'</dd></dl>'
      +'<section class="finance-print-lines"><h2>Efectivo</h2>'+cash+row('Debía haber',money(c.expected/100),'total')+row('Se contó',money(c.counted/100))+row('Diferencia',v?(v>0?'+ ':'− ')+money(Math.abs(v)/100):'Sin diferencia')+'</section>'
      +(methods?'<section class="finance-print-lines"><h2>Conciliación por forma de pago</h2>'+methods+'</section>':'')
      +(c.notes.online&&c.notes.online.count?'<p class="finance-print-note"><b>Cobros en línea (Openpay):</b> '+plural(c.notes.online.count,'cobro','cobros')+' por '+money(c.notes.online.total)+', verificados automáticamente.</p>':'')
      +(c.notes.reason?'<p class="finance-print-note"><b>Motivo de la diferencia:</b> '+esc(c.notes.reason)+'</p>':'')+((c.notes.notes||c.notes.raw)?'<p class="finance-print-note"><b>Notas:</b> '+esc(c.notes.notes||c.notes.raw)+'</p>':'')
      +(function(){var r=cutReviewOf(s);if(r)return '<p class="finance-print-note"><b>Revisado por:</b> '+esc(actorName(r.reviewed_by))+' el '+date(r.reviewed_at,true)+(r.note?'. '+esc(r.note):'')+'</p>';return cutNeedsReview(s)?'<p class="finance-print-note"><b>Pendiente de revisión:</b> la diferencia ('+money(cutDifference(s))+') supera el umbral de '+money(state.cashThreshold)+'.</p>':'';})()
      +'<div class="finance-print-sign"><div><span></span>Responsable de la caja</div><div><span></span>Revisó (administración)</div></div>'
      +'<footer>Documento interno de control de caja generado desde SMYL el '+date(new Date().toISOString(),true)+'. No incluye datos de pacientes ni sustituye un comprobante fiscal.</footer>';
    document.body.classList.add('finance-cut-printing');window.print();setTimeout(function(){document.body.classList.remove('finance-cut-printing');},500);
  }
  function teamRow(s){
    var flow=cashFlow(s),branch=by(state.branches,s.branch_id);
    return foldRow(' data-open-session="'+s.id+'"',esc(actorName(s.opened_by)),esc(branch&&branch.name||'Sucursal')+' · abierta '+esc(openedLabel(s.opened_at)),'<strong class="finance-fold-amount">'+money(flow.expected/100)+'</strong>',
      '<dl class="finance-breakdown">'+cashLedger(flow)+ledgerTotal('Efectivo que debe haber',flow.expected)+'</dl>'+(state.canSuperviseCash?'<div class="finance-fold-actions"><button type="button" class="btn btn-secondary" data-supervise-cash="'+s.id+'">Hacer corte</button></div>':''));
  }

  // ── Caja cerrada útil y resumen por forma de pago ──────────────────────────────────────────────────────────────
  var METHOD_NAMES={cash:'Efectivo',card:'Tarjetas',transfer:'Transferencias',check:'Cheques',other:'Otros'};
  function myOpenSession(){return state.sessions.find(function(s){return s.status==='open'&&s.opened_by===state.actor;})||null;}
  function lastClosedSession(branchId){return state.sessions.filter(function(s){return s.status==='closed'&&s.closed_at&&(!branchId||s.branch_id===branchId);}).sort(function(a,b){return (Date.parse(b.closed_at)||0)-(Date.parse(a.closed_at)||0);})[0]||null;}
  // El fondo con el que se abrió la última caja de esa sucursal: lo más probable es que se quiera abrir igual. Siempre se puede cambiar.
  function suggestedFund(branchId){var last=lastClosedSession(branchId);return last?cents(last.opening_cash)/100:0;}
  function todayByMethod(){
    var out={total:0,count:0,by:{}},day=new Date().toDateString();
    state.payments.forEach(function(p){if(new Date(p.paid_at).toDateString()!==day)return;var c=cents(p.amount);out.by[p.method]=(out.by[p.method]||0)+c;out.total+=c;out.count+=1;});
    state.refunds.forEach(function(r){if(new Date(r.refunded_at).toDateString()!==day)return;var p=by(state.payments,r.payment_id),c=cents(r.amount);if(p)out.by[p.method]=(out.by[p.method]||0)-c;out.total-=c;});
    return out;
  }
  function methodRows(by,order){return order.filter(function(m){return by[m];}).map(function(m){return '<li><span>'+METHOD_NAMES[m]+'</span><b>'+money(by[m]/100)+'</b></li>';}).join('');}
  function closedPanel(){
    var today=todayByMethod(),branchId=myBranchId()||'',last=lastClosedSession(branchId||null),multi=state.branches.length>1,lastBranch=last&&by(state.branches,last.branch_id),lastVar=last?cents(last.variance):0;
    var lead=state.canCash?'Ábrela para empezar a cobrar: el efectivo, las tarjetas y las transferencias se registran dentro de una caja y se concilian en el corte.':'Tu rol puede consultar la caja, pero no abrirla ni operarla.';
    var todayHtml=today.count?'<strong>'+money(today.total/100)+'</strong><ul>'+methodRows(today.by,['cash','card','transfer','check','other'])+'</ul>':'<p>Todavía no hay cobros hoy.</p>';
    var lastHtml=last?'<p><b>'+esc(dayLabel(last.closed_at))+'</b> · '+esc(actorName(last.opened_by))+(multi&&lastBranch?' · '+esc(lastBranch.name):'')+'</p><p>Se contó '+money(cents(last.counted_cash)/100)+' '+cutTag(lastVar)+'</p>':'<p>Todavía no hay cortes anteriores.</p>';
    return '<section class="finance-closed" data-closed-panel><header class="finance-closed-head"><div><span class="finance-tag" data-tone="warn">Cerrada</span><h2>Tu caja está cerrada</h2><p>'+lead+'</p></div>'
      +(state.canCash?'<button type="button" class="btn btn-primary" id="finance-open-cash">Abrir caja</button>':'')+'</header>'
      +'<div class="finance-closed-grid"><div class="finance-closed-card"><h3>Cobrado hoy</h3>'+todayHtml+'</div><div class="finance-closed-card"><h3>Última caja</h3>'+lastHtml+'</div></div></section>';
  }
  // Mientras la caja está abierta se ve también lo cobrado con tarjeta, transferencia y cheque (el corte lo concilia): antes solo se veía el efectivo.
  function turnMethods(s,flow){
    var rows=[['cash',flow.collected]].concat(['card','transfer','check','other'].map(function(m){return [m,Math.round(closeMethodExpected(s,m)*100)];})).filter(function(r,i){return i===0||r[1]!==0;});
    return '<div class="finance-turn-methods" aria-label="Cobrado en este turno por forma de pago"><h3>Cobrado en este turno</h3><ul>'+rows.map(function(r){return '<li><span>'+METHOD_NAMES[r[0]]+'</span><b>'+money(r[1]/100)+'</b></li>';}).join('')+'</ul>'+(rows.length>1?'<p>Tarjetas, transferencias y cheques no entran al efectivo de la caja: se concilian al hacer el corte.</p>':'')+'</div>';
  }
  // Mi turno: quién y desde cuándo, los dos botones (una sola vez), el desglose completo y cada movimiento.
  function turnBlock(s,first){
    var flow=cashFlow(s),moves=cashMoves(s),shown=moves.slice(0,state.shown.moves),branch=by(state.branches,s.branch_id),old=Date.now()-new Date(s.opened_at).getTime()>18*60*60*1000;
    return '<section class="finance-turn" data-turn="'+s.id+'"><header class="finance-turn-head"><div><h2><span class="finance-tag" data-tone="ok">Abierta</span> Mi caja · '+esc(branch&&branch.name||'Sucursal')+'</h2><p>La abriste '+esc(openedLabel(s.opened_at))+'</p></div>'
      +(state.canCash?'<div class="finance-turn-actions"><button type="button" class="btn btn-secondary"'+(first?' id="finance-adjust"':'')+' data-adjust="'+s.id+'">Entrada o salida</button><button type="button" class="btn btn-secondary"'+(first?' id="finance-close-cash"':'')+' data-close-cash="'+s.id+'">Hacer corte</button></div>':'')+'</header>'
      +(old?'<p class="finance-session-warn" role="status">Lleva más de 18 horas abierta. Haz el corte para cerrar el turno.</p>':'')
      +'<div class="finance-expected"><span>Efectivo esperado en caja</span><strong>'+money(flow.expected/100)+'</strong></div>'+turnMethods(s,flow)
      +'<dl class="finance-breakdown">'+cashLedger(flow)+ledgerTotal('Efectivo que debe haber',flow.expected)+'</dl>'
      +'<div class="finance-group"><h2>Movimientos del turno</h2><p>'+plural(moves.length,'movimiento','movimientos')+'</p></div><div class="finance-lines" role="list">'+shown.map(moveLine).join('')+'</div>'
      +(moves.length>shown.length?'<div class="finance-more-rows"><span>Mostrando '+shown.length+' de '+moves.length+'</span><button type="button" class="btn btn-secondary" data-more-moves>Ver todos</button></div>':'')+'</section>';
  }
  function renderCash(){
    var host=document.getElementById('finance-cash');if(!host||state.tab!=='cash')return;
    var open=state.sessions.filter(function(s){return s.status==='open';}),mine=open.filter(function(s){return s.opened_by===state.actor;}),others=open.filter(function(s){return s.opened_by!==state.actor;}),
      // Cada quien ve sus cortes; quien supervisa la caja ve los de todo el equipo.
      allCuts=state.sessions.filter(function(s){return s.status==='closed'&&(state.canSuperviseCash||s.opened_by===state.actor||s.closed_by===state.actor);}).sort(function(a,b){return (Date.parse(b.closed_at)||0)-(Date.parse(a.closed_at)||0);}),pendingCuts=allCuts.filter(cutNeedsReview),cuts=state.cutFilter==='pending'&&pendingCuts.length?pendingCuts:allCuts,shownCuts=cuts.slice(0,state.shown.cuts);
    var main=mine.length?mine.map(function(s,i){return turnBlock(s,i===0);}).join(''):closedPanel();
    var team=others.length?'<section class="finance-cash-team"><div class="finance-group"><h2>Cajas abiertas del equipo</h2><p>'+plural(others.length,'abierta','abiertas')+'</p></div>'+others.map(teamRow).join('')+'</section>':'';
    var multi=state.branches.length>1,history='<section class="finance-cash-cuts"><div class="finance-group"><h2>Cortes anteriores</h2>'+(cuts.length?'<p>'+(cuts.length>shownCuts.length?'Últimos '+shownCuts.length:plural(cuts.length,'corte','cortes'))+'</p>':'')+'</div>'
      +(pendingCuts.length?'<div class="finance-review-strip" role="status"><p><b>'+plural(pendingCuts.length,'corte por revisar','cortes por revisar')+'</b> · la diferencia supera '+money(state.cashThreshold)+'.</p><div class="finance-chips" role="group" aria-label="Filtrar cortes"><button type="button" data-cut-filter="all" aria-pressed="'+(state.cutFilter!=='pending')+'">Todos</button><button type="button" data-cut-filter="pending" aria-pressed="'+(state.cutFilter==='pending')+'">Por revisar</button></div></div>':'')
      +(cuts.length?cutCols(multi)+shownCuts.map(cutRow).join('')+(cuts.length>shownCuts.length?'<div class="finance-more-rows"><button type="button" class="finance-link-action" data-more-cuts>Ver todos los cortes</button></div>':''):'<p class="finance-fold-empty">Aquí aparecerá cada corte: cuánto debía haber, cuánto se contó y la diferencia.</p>')+'</section>';
    host.innerHTML='<div class="finance-cash-grid"'+(team?'':' data-solo')+'><div class="finance-cash-main">'+main+'</div>'+(team?'<aside class="finance-cash-side" aria-label="Cajas abiertas del equipo">'+team+'</aside>':'')+'</div>'+history+'<p class="finance-list-foot">Todo cobro se registra dentro de una caja abierta. El efectivo cuenta para el efectivo esperado; tarjetas y transferencias se concilian al hacer el corte.</p>';
    var b=host.querySelector('#finance-open-cash');if(b)b.onclick=openCash;
    host.querySelectorAll('[data-adjust]').forEach(function(button){button.onclick=function(){openAdjustment(by(state.sessions,button.dataset.adjust));};});
    host.querySelectorAll('[data-close-cash]').forEach(function(button){button.onclick=function(){openCloseCash(by(state.sessions,button.dataset.closeCash));};});
    host.querySelectorAll('[data-supervise-cash]').forEach(function(button){button.onclick=function(){openCloseCash(by(state.sessions,button.dataset.superviseCash));};});
    host.querySelectorAll('[data-open-receipt]').forEach(function(button){button.onclick=function(){openReceiptDetails(by(state.receipts,button.dataset.openReceipt));};});
    host.querySelectorAll('[data-cut-filter]').forEach(function(button){button.onclick=function(){state.cutFilter=button.dataset.cutFilter;state.shown.cuts=5;renderCash();};});
    host.querySelectorAll('[data-review-cut]').forEach(function(button){button.onclick=function(e){e.preventDefault();openCutReview(by(state.sessions,button.dataset.reviewCut));};});
    host.querySelectorAll('[data-print-cut]').forEach(function(button){button.onclick=function(e){e.preventDefault();printCut(by(state.sessions,button.dataset.printCut));};});
    var moves=host.querySelector('[data-more-moves]');if(moves)moves.onclick=function(){state.shown.moves=Infinity;renderCash();};
    var more=host.querySelector('[data-more-cuts]');if(more)more.onclick=function(){state.shown.cuts=Infinity;renderCash();};
  }
  function fiscalReceiptItem(receipt){
    var ix=acctIndex(),payment=by(state.payments,receipt.payment_id),draft=byKey(state.drafts,'payment_id',receipt.payment_id),profile=payment&&byKey(state.fiscal,'patient_id',payment.patient_id),refund=payment?(ix.refundByPayment.get(payment.id)||[]).reduce(function(sum,r){return sum+cents(r.amount);},0):0,allocations=payment?(ix.allocByPayment.get(payment.id)||[]):[],allocated=allocations.reduce(function(sum,a){return sum+cents(a.amount);},0),fullyApplied=!!(payment&&allocations.length&&allocated===cents(payment.amount)&&allocations.every(function(a){var charge=by(state.charges,a.charge_id);return charge&&charge.status==='open'&&cents(a.amount)===cents(charge.total_amount);})),bucket=draft?(draft.status==='issued'?'issued':'draft'):'pending',code='ready',label='Listo para preparar',tone='paid';
    if(draft){code=bucket;label=bucket==='issued'?'Factura emitida':draft.sandbox_status==='blocked'?'Borrador con observaciones':'En preparación';tone=bucket==='issued'?'paid':'due';}
    else if(!payment){code='review';label='Pago no disponible';tone='danger';}
    else if(refund>0){code='review';label='Reembolso registrado';tone='danger';}
    else if(!fullyApplied){code='review';label='Pago por aplicar';tone='due';}
    else if(!profile){code='profile';label='Faltan datos fiscales';tone='due';}
    else if(!state.issuer||state.issuer.fiscal_status!=='reviewed'){code='issuer';label='Falta revisar emisor';tone='due';}
    return {receipt:receipt,payment:payment,draft:draft,profile:profile,bucket:bucket,code:code,label:label,tone:tone};
  }
  // Conceptos de un recibo: SIEMPRE los que se aplicaron al momento de cobrar (receipt.snapshot.allocations). Las aplicaciones posteriores de un
  // anticipo o saldo a favor son eventos nuevos de la cuenta del paciente y NO reescriben un recibo ya emitido. Solo un recibo sin fotografía
  // de aplicaciones (anterior a ese dato) cae a las aplicaciones actuales.
  function receiptLines(receipt){
    if(!receipt)return [];
    var snap=receipt.snapshot&&typeof receipt.snapshot==='object'?receipt.snapshot:null,list=snap&&Array.isArray(snap.allocations)?snap.allocations:null;
    if(!list){var payment=by(state.payments,receipt.payment_id);if(!payment)return [];list=acctIndex().allocByPayment.get(payment.id)||[];}
    return list.map(function(a){var charge=by(state.charges,a.charge_id);return charge?{charge:charge,amount:Number(a.amount||0)}:null;}).filter(Boolean);
  }
  // ── Facturación: una sola lista ──────────────────────────────────────────────────────────────────────
  // Borradores, emitidas y canceladas se filtran arriba. «Por facturar» trae los pagos completos que todavía no tienen factura (esa lista vivía en «Pagos y recibos»).
  // El proceso fiscal no cambia: cada fila muestra su estado en palabras llanas, un solo botón (el siguiente paso) y lo demás en «•••».
  var INVOICE_FILTERS=[['drafts','Borradores'],['issued','Emitidas'],['cancelled','Canceladas'],['pending','Por facturar']];
  function invoiceBucket(d){return d.status==='issued'?'issued':d.status==='cancelled'?'cancelled':'drafts';}
  // Una factura es real solo si la clínica está en producción y se emitió después de activarla (en producción el servidor timbra con la llave real o no timbra).
  // Lo demás son pruebas sin validez fiscal.
  function invoiceIsReal(d){var fp=state.facturapi||{};return !!(fp.environment==='live'&&fp.live_enabled_at&&d.stamped_at&&Date.parse(d.stamped_at)>=Date.parse(fp.live_enabled_at));}
  function rowMenu(label,items){return items.length?'<details class="finance-row-menu"><summary aria-label="'+label+'">•••</summary><div>'+items.join('')+'</div></details>':'';}
  function invoiceLine(d){
    var snap=d.fiscal_snapshot||{},report=d.sandbox_report||{},errors=Array.isArray(report.errors)?report.errors:[],receipt=byKey(state.receipts,'payment_id',d.payment_id),patient=esc(name(d.patient_id)),bucket=invoiceBucket(d),
      plan=state.cancellations.find(function(x){return x.draft_id===d.id&&(x.status==='planned'||x.status==='submitted');}),
      rejected=state.cancellations.filter(function(x){return x.draft_id===d.id&&x.status==='rejected';}).sort(function(a,b){return String(b.created_at).localeCompare(String(a.created_at));})[0],
      open=d.status==='draft'||d.status==='rejected',connected=pacConnected(),tag,tone='',notes=[],main='',menu=[],sub=[];
    if(d.status==='cancelled')tag='Cancelada';
    else if(d.status==='issued'){tag='Emitida';tone='ok';}
    else if(d.status==='submitted')tag='En proceso';
    else if(d.status==='rejected'){tag='Rechazada';tone='danger';}
    else if(d.sandbox_status==='passed'){tag='Borrador validado';tone='ok';}
    else if(d.sandbox_status==='blocked'){tag='Con observaciones';tone='warn';}
    else tag='Borrador sin validar';
    if(bucket!=='drafts'&&!invoiceIsReal(d))tag+=' de prueba';
    // Las observaciones de la validación se leen aquí mismo (antes solo se decía cuántas eran).
    errors.slice(0,3).forEach(function(e){var text=e&&typeof e==='object'?e.message:e;notes.push(esc(text||'Observación sin detalle'));});
    if(errors.length>3)notes.push('y '+(errors.length-3)+' más');
    if(d.provider_message)notes.push(esc(d.provider_message));
    if(open&&d.sandbox_status==='passed'&&state.facturapi&&!connected)notes.push('Para timbrar, conecta Facturapi en la configuración.');
    if(d.external_uuid)notes.push('Folio fiscal '+esc(d.external_uuid));
    if(d.last_emailed_at)notes.push('Enviada a '+esc(d.last_emailed_to||'el paciente')+' · '+esc(whenLabel(d.last_emailed_at)));
    if(plan){notes.push('Cancelación '+(plan.status==='submitted'?'enviada; esperando respuesta':'planeada; aún no se envía')+' (motivo '+esc(plan.reason_code)+')');if(plan.provider_message)notes.push(esc(plan.provider_message));}
    else if(d.status==='issued'&&rejected)notes.push('Cancelación rechazada'+(rejected.provider_message?': '+esc(rejected.provider_message):''));
    function item(attr,label,danger){return '<button type="button"'+(danger?' class="finance-menu-danger"':'')+' '+attr+'="'+d.id+'">'+label+'</button>';}
    function file(kind,label,primary){return '<button type="button"'+(primary?' class="btn btn-secondary"':'')+' data-download-cfdi="'+d.id+'" data-kind="'+kind+'">'+label+'</button>';}
    function button(attr,label){return '<button type="button" class="btn btn-secondary" '+attr+'="'+d.id+'">'+label+'</button>';}
    if(state.canInvoice){
      if(open){
        if(d.sandbox_status==='passed'&&connected){main=button('data-stamp-cfdi','Timbrar');menu.push(item('data-validate-cfdi','Validar de nuevo'));}
        else main=button('data-validate-cfdi',d.sandbox_status==='pending'?'Validar':'Validar de nuevo');
      }else if(d.status==='submitted')main=button('data-reconcile-cfdi','Verificar estado');
      else if(d.status==='issued'){
        if(plan&&plan.status==='submitted'){main=button('data-cancelcheck-cfdi','Verificar');menu.push(item('data-email-cfdi',d.last_emailed_at?'Reenviar por correo':'Enviar por correo'));}
        else main=button('data-email-cfdi',d.last_emailed_at?'Reenviar':'Enviar');
        menu.push(file('pdf','Descargar PDF'),file('xml','Descargar XML'));
        if(waLink(d.patient_id))menu.push(item('data-wa-cfdi','Avisar por WhatsApp'));
        if(!plan)menu.push(item('data-plan-cancel','Planear cancelación'));
        else if(plan.status==='planned'&&connected)menu.push(item('data-cancel-cfdi','Enviar cancelación',true));
      }else{main=file('acuse_pdf','Acuse PDF',true);menu.push(file('acuse_xml','Acuse XML'),file('pdf','Factura PDF'),file('xml','Factura XML'));}
    }
    if(receipt)menu.push('<button type="button" data-open-receipt="'+receipt.id+'">Ver recibo</button>');
    menu.push('<button type="button" data-fiscal-patient="'+d.patient_id+'">Datos fiscales del paciente</button>');
    if(receipt)sub.push('Recibo '+String(receipt.folio||0).padStart(6,'0'));
    if(d.invoice_series||d.invoice_folio)sub.push('Factura '+esc([d.invoice_series,d.invoice_folio].filter(function(x){return x!=null&&x!=='';}).join('-')));
    var rfc=snap.rfc||(byKey(state.fiscal,'patient_id',d.patient_id)||{}).rfc;if(rfc)sub.push(esc(rfc));
    return '<article class="finance-line" data-cols="invoices" data-draft-id="'+d.id+'" data-invoice-state="'+bucket+'" role="listitem"><button type="button" class="finance-line-who" data-account="'+d.patient_id+'" title="Abrir la cuenta"><strong class="finance-line-name">'+patient+'</strong><small>'+sub.join(' · ')+'</small></button>'
      +'<div class="finance-line-state"><span class="finance-tag"'+(tone?' data-tone="'+tone+'"':'')+'>'+tag+'</span>'+notes.map(function(n){return '<small>'+n+'</small>';}).join('')+'</div><div class="finance-line-amount"><strong>'+money(snap.amount)+'</strong></div><div class="finance-line-actions">'+rowMenu('Más acciones de la factura de '+patient,menu)+main+'</div></article>';
  }
  // Un pago por facturar: liquida sus cargos completos y todavía no tiene factura. Los abonos, anticipos y pagos con reembolso no se
  // facturan por separado, así que no entran a esta lista (siguen en «Pagos y recibos», cada uno con su recibo).
  function pendingLine(x){
    var receipt=x.receipt,p=x.payment,patient=esc(name(p.patient_id)),folio=String(receipt.folio||0).padStart(6,'0'),facts=paymentFacts(p),sub=['Recibo '+folio,esc(whenLabel(receipt.issued_at||p.paid_at))],
      state_=x.code==='profile'?'<span class="finance-tag">Faltan datos fiscales</span><small>Se piden al facturar.</small>':x.code==='issuer'?'<span class="finance-tag" data-tone="warn">Falta configurar</span><small>Revisa primero los datos fiscales de la clínica.</small>':'<small>Datos fiscales completos</small>';
    if(facts.concept)sub.push(esc(facts.concept));
    return '<article class="finance-line" data-cols="invoices" data-invoice-state="pending" data-invoice-code="'+x.code+'" role="listitem"><button type="button" class="finance-line-who" data-account="'+p.patient_id+'" title="Abrir la cuenta"><strong class="finance-line-name">'+patient+'</strong><small>'+sub.join(' · ')+'</small></button>'
      +'<div class="finance-line-state">'+state_+'</div><div class="finance-line-amount"><strong>'+money(p.amount)+'</strong></div><div class="finance-line-actions"><button type="button" class="finance-link-action" data-open-receipt="'+receipt.id+'" aria-label="Recibo '+folio+' de '+patient+'">Recibo</button>'
      +(state.canInvoice&&x.code==='profile'&&waLink(p.patient_id)?'<button type="button" class="finance-link-action" data-wa-fiscal="'+p.patient_id+'">Pedir datos por WhatsApp</button>':'')
      +(state.canInvoice?'<button type="button" class="btn btn-secondary" data-invoice-payment="'+p.id+'">Facturar</button>':'')+'</div></article>';
  }
  function setInvoiceFilter(filter){state.fiscalFilter=INVOICE_FILTERS.some(function(f){return f[0]===filter;})?filter:'drafts';state.shown.invoices=PAGE_ROWS;renderFiscal();}
  function renderFiscal(){
    var host=document.getElementById('finance-fiscal');if(!host||state.tab!=='fiscal')return;
    var filter=INVOICE_FILTERS.some(function(f){return f[0]===state.fiscalFilter;})?state.fiscalFilter:'drafts',counts={drafts:0,issued:0,cancelled:0,pending:0},total,rows;
    state.drafts.forEach(function(d){counts[invoiceBucket(d)]+=1;});
    // Por facturar: recibos sin borrador cuyo pago liquida sus cargos completos (los que el proceso fiscal admite). Los demás no se listan.
    var unbilled=state.receipts.filter(function(r){return !byKey(state.drafts,'payment_id',r.payment_id);}).map(fiscalReceiptItem).filter(function(x){return x.payment&&x.code!=='review';});counts.pending=unbilled.length;
    if(filter==='pending'){total=unbilled.length;rows=unbilled.sort(function(a,b){return String(b.receipt.issued_at||'').localeCompare(String(a.receipt.issued_at||''))||Number(b.receipt.folio||0)-Number(a.receipt.folio||0);}).slice(0,state.shown.invoices).map(pendingLine);}
    else{var list=state.drafts.filter(function(d){return invoiceBucket(d)===filter;});total=list.length;rows=list.slice(0,state.shown.invoices).map(invoiceLine);}
    var empty={drafts:['Sin borradores','Para facturar un pago, búscalo en «Por facturar» o abre su recibo en Pagos y recibos.'],issued:['Todavía no hay facturas emitidas','Aparecen aquí cuando un borrador se timbra.'],cancelled:['Sin facturas canceladas','Aquí quedan las facturas que se cancelen, con su acuse.'],pending:['Sin pagos por facturar','Aquí aparecen los pagos completos que todavía no tienen factura.']}[filter];
    host.innerHTML=fiscalStatusStrip()+'<div class="finance-list-tools"><div class="finance-chips" role="group" aria-label="Estado de las facturas">'+INVOICE_FILTERS.map(function(f){return '<button type="button" data-invoice-filter="'+f[0]+'" aria-pressed="'+String(f[0]===filter)+'">'+f[1]+' <em>'+counts[f[0]].toLocaleString('es-MX')+'</em></button>';}).join('')+'</div></div>'
      +(rows.length?'<div class="finance-cols" data-cols="invoices" aria-hidden="true"><span>Paciente</span><span>Estado</span><span>Importe</span><span></span></div><div class="finance-lines" role="list">'+rows.join('')+'</div>'+moreRows(total,rows.length,'invoices')
        :'<div class="finance-empty"><strong>'+empty[0]+'</strong><p>'+empty[1]+'</p>'+(filter==='drafts'&&counts.pending&&state.canInvoice?'<button type="button" class="finance-link-action" data-invoice-filter="pending">Ver pagos por facturar</button>':'')+'</div>')
      +'<p class="finance-list-foot">'+(filter==='pending'?'Aquí están los pagos que liquidan sus cargos completos y todavía no tienen factura. Los abonos y anticipos no se facturan por separado.':'Una factura siempre nace de un recibo. Los datos fiscales del paciente se editan en su ficha.')+'</p>';
    host.querySelectorAll('[data-invoice-filter]').forEach(function(b){b.onclick=function(){setInvoiceFilter(b.dataset.invoiceFilter);};});
    host.querySelectorAll('[data-account]').forEach(function(b){b.onclick=function(){openAccount(b.dataset.account);};});
    host.querySelectorAll('[data-open-receipt]').forEach(function(b){b.onclick=function(){openReceiptDetails(by(state.receipts,b.dataset.openReceipt));};});
    host.querySelectorAll('[data-invoice-payment]').forEach(function(b){b.onclick=function(){startInvoice(by(state.payments,b.dataset.invoicePayment));};});
    host.querySelectorAll('[data-fiscal-patient]').forEach(function(b){b.onclick=function(){openPatientBilling(b.dataset.fiscalPatient);};});
    host.querySelectorAll('[data-validate-cfdi]').forEach(function(b){b.onclick=function(){validateCfdiDraft(by(state.drafts,b.dataset.validateCfdi));};});
    host.querySelectorAll('[data-stamp-cfdi]').forEach(function(b){b.onclick=function(){openStamp(by(state.drafts,b.dataset.stampCfdi));};});
    host.querySelectorAll('[data-reconcile-cfdi]').forEach(function(b){b.onclick=function(){reconcileCfdi(by(state.drafts,b.dataset.reconcileCfdi));};});
    host.querySelectorAll('[data-email-cfdi]').forEach(function(b){b.onclick=function(){openEmailCfdi(by(state.drafts,b.dataset.emailCfdi));};});
    host.querySelectorAll('[data-download-cfdi]').forEach(function(b){b.onclick=function(){downloadCfdi(by(state.drafts,b.dataset.downloadCfdi),b.dataset.kind,b);};});
    host.querySelectorAll('[data-cancel-cfdi]').forEach(function(b){b.onclick=function(){openCancelSend(by(state.drafts,b.dataset.cancelCfdi));};});
    host.querySelectorAll('[data-cancelcheck-cfdi]').forEach(function(b){b.onclick=function(){checkCancellation(by(state.drafts,b.dataset.cancelcheckCfdi));};});
    host.querySelectorAll('[data-plan-cancel]').forEach(function(b){b.onclick=function(){planCfdiCancellation(by(state.drafts,b.dataset.planCancel));};});
    host.querySelectorAll('[data-wa-cfdi]').forEach(function(b){b.onclick=function(){whatsappInvoice(by(state.drafts,b.dataset.waCfdi));};});
    host.querySelectorAll('[data-wa-fiscal]').forEach(function(b){b.onclick=function(){whatsappFiscalData(b.dataset.waFiscal);};});
    var cfg=host.querySelector('#finance-open-billing-setup');if(cfg)cfg.onclick=openBillingSetup;
    bindMoreRows(host,'invoices',renderFiscal);
  }

  // ── Configuración de facturación (vive en Configuración → Cobros → Facturación) ──
  // Cuatro pasos para que la clínica quede lista: emisor, Facturapi, servicios con clave SAT y revisión del contador.
  // La llave de Facturapi la cifra la función `facturapi`; el navegador nunca la vuelve a ver.
  var REGIMES=[['601','General de Ley Personas Morales'],['603','Personas Morales con fines no lucrativos'],['605','Sueldos y salarios'],['606','Arrendamiento'],['612','Personas físicas con actividad empresarial y profesional'],['616','Sin obligaciones fiscales'],['621','Incorporación Fiscal'],['625','Plataformas tecnológicas'],['626','RESICO (Régimen Simplificado de Confianza)']];
  async function facturapiCall(body){
    var res=await window.sb.functions.invoke('facturapi',{body:body}),data=res&&res.data,err=res&&res.error;
    if(err&&err.context&&typeof err.context.json==='function'){try{data=await err.context.json();}catch(e){}}
    if(!data||data.error||!data.connection)throw new Error((data&&data.error)||'No se pudo consultar Facturapi.');
    return data.connection;
  }
  // Timbrado en Facturapi SANDBOX (sin validez fiscal). La función `facturapi` arma y envía el comprobante; aquí solo se pide y se muestra.
  var FORMAS_PAGO=[['01','Efectivo'],['02','Cheque nominativo'],['03','Transferencia electrónica de fondos'],['04','Tarjeta de crédito'],['28','Tarjeta de débito']];
  var FORMA_SUGERIDA={cash:'01',check:'02',transfer:'03',card:'04'};
  function pacConnected(){return !!(state.facturapi&&state.facturapi.status==='connected');}
  async function facturapiAction(body){
    var res=await window.sb.functions.invoke('facturapi',{body:body}),data=res&&res.data,err=res&&res.error;
    if(err&&err.context&&typeof err.context.json==='function'){try{data=await err.context.json();}catch(e){}}
    if(!data)throw new Error('No se pudo contactar a Facturapi.');
    if(data.error&&!data.draft)throw new Error(data.error);
    return data;
  }
  function openStamp(draft){
    if(!draft)return;
    if(!state.canInvoice)return notify('Tu rol no permite timbrar facturas.','error');
    var snap=draft.fiscal_snapshot||{},suggested=FORMA_SUGERIDA[snap.payment_method]||'';
    var d=dialog('<form><h2>Timbrar en sandbox</h2><p>'+esc(name(draft.patient_id))+' · '+money(snap.amount)+'</p><div class="finance-form-grid"><label class="wide">Forma de pago del cobro<select name="form" required><option value="">'+(suggested?'Elige':'Elige la forma de pago real')+'</option>'+FORMAS_PAGO.map(function(f){return '<option value="'+f[0]+'"'+(f[0]===suggested?' selected':'')+'>'+f[0]+' · '+esc(f[1])+'</option>';}).join('')+'</select></label></div><p class="finance-sandbox-note"><strong>Es una prueba.</strong> Se envía a Facturapi con la llave de pruebas: el comprobante no tiene validez fiscal y no llega al SAT real. Úsalo para revisar que todo salga bien antes de producción.</p><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary">Timbrar en sandbox</button></div></form>');
    d.querySelector('form').onsubmit=async function(e){
      e.preventDefault();
      var form=e.currentTarget.elements.form.value;if(!form)return;
      d.close();notify('Timbrando en Facturapi sandbox…','info');
      try{
        var out=await facturapiAction({action:'stamp',draft_id:draft.id,payment_form:form});
        await reload();
        if(out.error)notify(out.error,'error');else notify(out.message||'Comprobante timbrado en sandbox.',out.draft&&out.draft.status==='issued'?'success':'info');
      }catch(err){notify(message(err),'error');}
    };
  }
  // Cancelación en Facturapi SANDBOX: el plan guardado (motivo, UUID sustituto) es la autorización; aquí solo se confirma y se envía.
  function openCancelSend(draft){
    if(!draft)return;
    if(!state.canInvoice)return notify('Tu rol no permite cancelar facturas.','error');
    var plan=state.cancellations.find(function(x){return x.draft_id===draft.id&&x.status==='planned';});
    if(!plan)return notify('Primero planea la cancelación.','error');
    var live=!!(state.facturapi&&state.facturapi.environment==='live');
    if(live&&state.facturapi.live_cancellation!==true)return notify('La cancelación en producción aún no está habilitada en el servidor. Cancela este comprobante desde tu panel de Facturapi o pide que se habilite.','info');
    var labels={'01':'Errores con relación (sustituye a otro CFDI)','02':'Errores sin relación','03':'No se llevó a cabo la operación','04':'Operación nominativa en factura global'};
    var d=dialog('<form><h2>'+(live?'Cancelar ante el SAT (producción)':'Cancelar en Facturapi sandbox')+'</h2><p>'+esc(name(draft.patient_id))+' · '+money((draft.fiscal_snapshot||{}).amount)+'</p><dl class="finance-cancel-summary"><div><dt>Motivo</dt><dd>'+esc(plan.reason_code)+' · '+esc(labels[plan.reason_code]||'')+'</dd></div>'+(plan.replacement_uuid?'<div><dt>CFDI que lo sustituye</dt><dd>'+esc(plan.replacement_uuid)+'</dd></div>':'')+'</dl>'+(live?'<p class="finance-live-note"><strong>Es real.</strong> La cancelación se envía al SAT con tu llave de producción y no se puede deshacer. Si el paciente debe aceptarla, quedará «pendiente» hasta que responda.</p><label class="wide">Para confirmar escribe <strong>CANCELAR EN PRODUCCION</strong><input name="confirm_text" autocomplete="off" spellcheck="false" placeholder="CANCELAR EN PRODUCCION" required></label>':'<p class="finance-sandbox-note"><strong>Es una prueba.</strong> La cancelación se envía a Facturapi con la llave de pruebas; no afecta al SAT real. Si el paciente debe aceptarla, quedará «pendiente» hasta que responda.</p><label class="wide finance-confirm"><input name="confirm" type="checkbox" required> Confirmo que quiero cancelar este comprobante.</label>')+'<div class="finance-actions"><button type="button" data-close>Volver</button><button class="btn '+(live?'btn-danger':'btn-primary')+'">Cancelar comprobante</button></div></form>');
    d.querySelector('form').onsubmit=async function(e){
      e.preventDefault();var typed=live?String(new FormData(e.target).get('confirm_text')||''):'';d.close();notify(live?'Enviando la cancelación al SAT…':'Enviando la cancelación a Facturapi sandbox…','info');
      try{
        var out=await facturapiAction(live?{action:'cancel',draft_id:draft.id,confirm_text:typed}:{action:'cancel',draft_id:draft.id});
        await reload();
        if(out.error)notify(out.error,'error');else notify(out.message||'Cancelación enviada.',out.draft&&out.draft.status==='cancelled'?'success':'info');
      }catch(err){notify(message(err),'error');}
    };
  }
  async function checkCancellation(draft){
    if(!draft)return;
    notify('Consultando a Facturapi…','info');
    try{var out=await facturapiAction({action:'cancel_check',draft_id:draft.id});await reload();notify(out.message||'Estado actualizado.','success');}catch(err){notify(message(err),'error');}
  }
  // Envío del comprobante por correo: lo manda Facturapi (PDF y XML). Se puede cambiar el destinatario antes de enviar.
  function openEmailCfdi(draft){
    if(!draft)return;
    if(!state.canInvoice)return notify('Tu rol no permite enviar facturas.','error');
    var snap=draft.fiscal_snapshot||{};
    var d=dialog('<form><h2>Enviar comprobante por correo</h2><p>'+esc(name(draft.patient_id))+' · '+money(snap.amount)+'</p><div class="finance-form-grid"><label class="wide">Correo del paciente<input name="email" type="email" maxlength="254" required value="'+esc(snap.email||'')+'" placeholder="paciente@correo.com"></label></div><p class="finance-sandbox-note">Facturapi envía el PDF y el XML a esa dirección. Revisa que sea la correcta: el comprobante contiene datos fiscales del paciente.'+(draft.last_emailed_at?' Ya se envió antes a <strong>'+esc(draft.last_emailed_to||'el paciente')+'</strong>.':'')+'</p><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary">Enviar</button></div></form>');
    d.querySelector('form').onsubmit=async function(e){
      e.preventDefault();
      var email=e.currentTarget.elements.email.value.trim();if(!email)return;
      d.close();notify('Enviando el comprobante…','info');
      try{
        var out=await facturapiAction({action:'send_email',draft_id:draft.id,email:email});
        await reload();
        if(out.error)notify(out.error,'error');else notify(out.message||'Comprobante enviado.',out.draft&&out.draft.last_emailed_at?'success':'info');
      }catch(err){notify(message(err),'error');}
    };
  }
  async function reconcileCfdi(draft){
    if(!draft)return;
    notify('Consultando a Facturapi…','info');
    try{var out=await facturapiAction({action:'reconcile',draft_id:draft.id});await reload();notify(out.message||'Estado actualizado.','success');}catch(err){notify(message(err),'error');}
  }
  async function downloadCfdi(draft,kind,button){
    if(!draft)return;
    if(button)button.disabled=true;
    try{
      var out=await facturapiAction({action:'download',draft_id:draft.id,kind:kind});
      var bin=atob(out.base64),bytes=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
      var url=URL.createObjectURL(new Blob([bytes],{type:out.media_type})),a=document.createElement('a');
      a.href=url;a.download=out.filename||('cfdi.'+kind);document.body.append(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(url);},4000);
    }catch(err){notify(message(err),'error');}
    if(button)button.disabled=false;
  }
  async function loadFacturapi(){try{state.facturapi=await facturapiCall({action:'status'});}catch(e){state.facturapi={status:'unavailable',error:String(e&&e.message||e)};}}
  async function setPac(patch){
    var pac=state.pac||{};
    await rpc('smyl_set_cfdi_pac_readiness',{p_provider_name:patch.provider!=null?patch.provider:(pac.provider_name||''),p_authorization_checked:patch.auth!=null?patch.auth:!!pac.provider_authorization_checked_at,p_sandbox_confirmed:patch.sandbox!=null?patch.sandbox:!!pac.sandbox_account_confirmed_at,p_policy_reviewed:patch.policy!=null?patch.policy:!!pac.fiscal_policy_reviewed_at});
  }
  function billingSteps(){
    var issuer=state.issuer||{},pac=state.pac||{},fp=state.facturapi||{},checks={};
    ((state.fiscalReadiness&&state.fiscalReadiness.checks)||[]).forEach(function(c){checks[c.id]=c;});
    var pending=checks.services&&Number(checks.services.detail)||0,servicesDone=!!(checks.services&&checks.services.passed);
    var own=fp.mode==='own_key'&&fp.status==='connected',platform=fp.mode==='platform'&&fp.has_organization;
    var types=(fp.pending_steps||[]).map(function(x){return x.type;}),needsCsd=types.indexOf('certificate')>=0,needsManifest=types.indexOf('manifiesto')>=0;
    var issuerDone=issuer.fiscal_status==='reviewed',live=fp.environment==='live';
    var csdText,csdAction,csdRun,csdDone,csdExtra=[];
    if(own){csdDone=true;csdText='Cuenta propia de Facturapi conectada (pruebas)'+(fp.organization_name?' · '+esc(fp.organization_name):'')+' · llave ····'+esc(String(fp.key_fingerprint||'').slice(-4))+(fp.last_verified_at?' · verificada '+date(fp.last_verified_at,true):'');csdAction='Cambiar llave';csdRun=openFacturapiConnect;csdExtra=[{label:'Verificar',run:function(){facturapiRun('verify');}},{label:'Desconectar',run:function(){if(window.confirm('¿Desconectar Facturapi? Se borrará la llave guardada.'))facturapiRun('disconnect');}}];}
    else if(platform&&fp.production_ready){csdDone=true;csdText='Facturación activa'+(fp.csd_valid_until?' · CSD vigente hasta '+date(fp.csd_valid_until):'');csdAction='Cambiar CSD';csdRun=openCsdDialog;csdExtra=[{label:'Revisar de nuevo',run:function(){syncOrganization();}}];}
    else if(platform&&!needsCsd&&needsManifest){csdDone=false;csdText='Tu CSD ya está cargado'+(fp.csd_valid_until?' (vigente hasta '+date(fp.csd_valid_until)+')':'')+'. Falta firmar la Carta Manifiesto: es la autorización que le das a Facturapi, proveedor autorizado por el SAT, para timbrar facturas a nombre de la clínica. La firma el dueño del RFC con su e.firma, directo con Facturapi.';csdAction='Firmar Carta Manifiesto';csdRun=openManifestDialog;csdExtra=[{label:'Ya la firmé, revisar',run:syncOrganization},{label:'Cambiar CSD',run:openCsdDialog}];}
    else if(platform){csdDone=false;csdText='Falta subir el certificado de sello digital (CSD) de la clínica.'+(needsManifest?' Después tendrás que firmar la Carta Manifiesto.':'');csdAction='Subir CSD';csdRun=openCsdDialog;}
    else if(fp.status==='unavailable'){csdDone=false;csdText='No se pudo consultar Facturapi: '+esc(fp.error||'')+'.';csdAction='Reintentar';csdRun=function(){loadFacturapi().then(function(){renderBillingSetup();});};}
    else{csdDone=false;csdText=issuerDone?'SMYL crea tu cuenta de facturación y la liga a tu CSD, que es el certificado que te da el SAT para facturar. No necesitas registrarte en Facturapi.':'Primero completa los datos fiscales de la clínica.';csdAction='Activar y subir CSD';csdRun=issuerDone?openCsdDialog:function(){notify('Primero completa los datos fiscales de la clínica.','info');};csdExtra=issuerDone?[{label:'Tengo mi propia cuenta',run:openFacturapiConnect}]:[];}
    var basics=issuerDone&&csdDone&&servicesDone&&!!pac.fiscal_policy_reviewed_at;
    var prodText,prodAction,prodRun,prodDone=live,prodExtra=[];
    if(live){prodText='Facturando en producción desde '+date(fp.live_enabled_at,true)+' · llave ····'+esc(String(fp.live_key_fingerprint||'').slice(-4))+'. Las facturas se timbran y se envían al SAT.';prodAction='Volver a pruebas';prodRun=function(){if(window.confirm('¿Volver a pruebas? Dejarás de timbrar facturas reales hasta activar producción otra vez.'))facturapiRun('disable_live');};}
    else if(basics&&platform&&fp.production_ready){prodText='Todo está listo. Al activar producción, las facturas serán reales: se timbran y se envían al SAT, y solo se pueden cancelar, no borrar.';prodAction='Activar producción';prodRun=openLiveDialog;}
    else{prodText=own?'La producción se activa con la cuenta de SMYL, no con una cuenta propia.':'Disponible cuando completes los pasos anteriores.';prodAction='';prodRun=function(){};}
    return [
      {id:'issuer',title:'Datos fiscales de la clínica',done:issuerDone,
        text:issuerDone?esc(issuer.legal_name)+' · '+esc(issuer.rfc)+' · régimen '+esc(issuer.fiscal_regime):'Razón social, RFC, régimen y código postal que aparecerán en tus facturas.',
        action:issuer.tenant_id?'Editar':'Capturar datos',run:openIssuerFiscal},
      {id:'facturapi',title:'Tu certificado (CSD) y activación',done:csdDone,text:csdText,action:csdAction,run:csdRun,extra:csdExtra},
      {id:'services',title:'Servicios con clave del SAT',done:servicesDone,
        text:servicesDone?'Todos tus servicios activos tienen clave SAT, unidad e impuestos.':pending+(pending===1?' servicio necesita':' servicios necesitan')+' clave SAT, unidad e impuestos para poder facturarse.',
        action:servicesDone?'Ver servicios':'Revisar servicios',run:function(){window.ir('precios');}},
      {id:'policy',title:'Revisión con tu contador',done:!!pac.fiscal_policy_reviewed_at,
        text:pac.fiscal_policy_reviewed_at?'Confirmada '+date(pac.fiscal_policy_reviewed_at,true):'Tu contador confirma claves, impuestos y formas de pago.',
        action:pac.fiscal_policy_reviewed_at?'Quitar confirmación':'Ya lo revisó',run:async function(){try{await setPac({policy:!pac.fiscal_policy_reviewed_at});await reload(pac.fiscal_policy_reviewed_at?'Confirmación retirada.':'Revisión del contador confirmada.');}catch(e){notify(message(e),'error');}}},
      {id:'production',title:'Facturar en producción',done:prodDone,text:prodText,action:prodAction,run:prodRun,extra:prodExtra,muted:!prodDone&&!prodAction}
    ];
  }
  // Carta Manifiesto de Facturapi (misma solución que LANA). Firma el dueño del RFC con su e.firma en el módulo oficial de Facturapi,
  // incrustado solo bajo demanda: SMYL no recibe ni guarda la e.firma. Solo /embedded/ permite iframe; el portal público debe abrirse aparte.
  var MANIFEST_EMBED='https://www.facturapi.io/embedded/manifiesto',MANIFEST_PORTAL='https://www.facturapi.io/manifiesto',MANIFEST_POLL_MS=25000,MANIFEST_POLL_MAX=48;
  function manifestPending(){return ((state.facturapi&&state.facturapi.pending_steps)||[]).some(function(x){return x&&x.type==='manifiesto';});}
  function openManifestDialog(){
    if(!state.canInvoice)return notify('Tu rol no permite configurar la facturación.','error');
    var d=dialog('<div class="billing-manifest"><h2>Firma la Carta Manifiesto</h2><p>Con esta carta autorizas a Facturapi, proveedor autorizado por el SAT, a timbrar facturas a nombre de la clínica. <strong>Es un trámite de una sola vez.</strong></p><ul class="billing-manifest-list"><li>La firma <strong>el dueño del RFC</strong> con su <strong>e.firma</strong> (archivos .cer y .key y su contraseña). <strong>No es el CSD</strong> que ya subiste.</li><li>El formulario es de Facturapi: SMYL <strong>no ve ni guarda</strong> tu e.firma.</li><li>Al terminar, esta pantalla lo detecta sola; también puedes pulsar «Ya firmé, revisar».</li></ul><div class="billing-manifest-frame" data-manifest-frame hidden></div><div class="billing-manifest-status" data-manifest-status role="status" aria-live="polite"></div><div class="finance-actions"><button type="button" data-close>Cerrar</button><a class="btn btn-secondary" href="'+MANIFEST_PORTAL+'" target="_blank" rel="noopener noreferrer">Abrir en otra ventana</a><button type="button" class="btn btn-secondary" data-manifest-check>Ya firmé, revisar</button><button type="button" class="btn btn-primary" data-manifest-show>Mostrar formulario de firma</button></div></div>','finance-manifest-dialog');
    var frame=d.querySelector('[data-manifest-frame]'),status=d.querySelector('[data-manifest-status]'),show=d.querySelector('[data-manifest-show]'),check=d.querySelector('[data-manifest-check]'),timer=0,runs=0,busy=false;
    function stop(){clearInterval(timer);timer=0;d.classList.remove('finance-manifest-dialog');}
    d.addEventListener('close',stop,{once:true});
    async function verify(silent){
      if(busy)return false;busy=true;if(!silent){check.disabled=true;status.textContent='Consultando a Facturapi…';}
      try{
        await facturapiCall({action:'sync'});await loadFacturapi();
        if(!manifestPending()){stop();close();await reload('Listo: Facturapi ya tiene tu Carta Manifiesto.');renderBillingSetup();return true;}
        if(!silent)status.textContent='Facturapi todavía no ve la firma. Termina el formulario y vuelve a revisar.';
      }catch(err){if(!silent)status.textContent=String(err&&err.message||err);}
      finally{busy=false;if(!silent)check.disabled=false;}
      return false;
    }
    check.onclick=function(){verify(false);};
    show.onclick=function(){
      if(!frame.firstChild){
        var f=document.createElement('iframe');f.title='Firma de la Carta Manifiesto de Facturapi';f.src=MANIFEST_EMBED;f.referrerPolicy='no-referrer';
        f.setAttribute('sandbox','allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads allow-modals');
        frame.append(f);
      }
      frame.hidden=false;show.hidden=true;d.querySelector('.billing-manifest-list').hidden=true;status.textContent='Si el formulario no carga, usa «Abrir en otra ventana».';
      if(!timer)timer=setInterval(function(){if(document.visibilityState==='visible'&&++runs<=MANIFEST_POLL_MAX)verify(true);},MANIFEST_POLL_MS);
    };
  }
  async function syncOrganization(){try{await facturapiCall({action:'sync'});await loadFacturapi();await reload('Estado de Facturapi actualizado.');}catch(e){notify(String(e&&e.message||e),'error');}}
  function openCsdDialog(){
    if(!state.canInvoice)return notify('Tu rol no permite configurar la facturación.','error');
    var fp=state.facturapi||{},hasOrg=!!fp.has_organization;
    var d=dialog('<form class="billing-csd" autocomplete="off" novalidate><h2>Sube el CSD de la clínica</h2><p>El <strong>CSD</strong> (certificado de sello digital) es el que el SAT te da para facturar. <strong>No es tu e.firma</strong>. Si no lo tienes, genéralo gratis en <a href="https://www.sat.gob.mx/aplicacion/operacion/31274/genera-y-descarga-tus-archivos-a-travez-de-la-aplicacion-certifica" target="_blank" rel="noopener">Certifica del SAT</a>.</p><div class="finance-form-grid"><label class="wide billing-file">Certificado (.cer)<input name="cer" type="file" accept=".cer" required></label><label class="wide billing-file">Llave privada (.key)<input name="key" type="file" accept=".key" required></label><label class="wide">Contraseña de la llave privada<input name="password" type="password" autocomplete="new-password" spellcheck="false" maxlength="200" required></label></div><p class="billing-privacy">Los archivos y la contraseña viajan cifrados directo a Facturapi. SMYL <strong>no los guarda</strong> ni los registra. El RFC del certificado debe ser el de la clínica.</p><div class="finance-form-error" data-form-error hidden></div><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit">'+(hasOrg?'Subir CSD':'Activar y subir CSD')+'</button></div></form>');
    var f=d.querySelector('form'),err=f.querySelector('[data-form-error]'),submit=f.querySelector('[type=submit]');
    function fail(m){err.textContent=m;err.hidden=false;submit.disabled=false;submit.textContent=hasOrg?'Subir CSD':'Activar y subir CSD';}
    f.onsubmit=async function(e){e.preventDefault();err.hidden=true;
      var cer=f.elements.cer.files[0],key=f.elements.key.files[0],pw=f.elements.password.value;
      if(!cer||!/\.cer$/i.test(cer.name))return fail('Sube el archivo del certificado (termina en .cer).');
      if(!key||!/\.key$/i.test(key.name))return fail('Sube el archivo de la llave privada (termina en .key).');
      if(cer.size>65536||key.size>65536)return fail('Los archivos son demasiado grandes. Revisa que sean tu CSD.');
      if(!pw)return fail('Escribe la contraseña de tu llave privada.');
      submit.disabled=true;
      try{
        if(!hasOrg){submit.textContent='Creando tu cuenta de facturación…';await facturapiCall({action:'provision'});try{await setPac({provider:'Facturapi',auth:true,sandbox:true});}catch(pe){}}
        submit.textContent='Verificando tu certificado…';
        var fd=new FormData();fd.append('action','upload_csd');fd.append('cer',cer);fd.append('key',key);fd.append('password',pw);
        await facturapiCall(fd);
        f.elements.password.value='';close();await loadFacturapi();await reload('Certificado cargado. Revisa si Facturapi pide algún paso más.');
      }catch(ex){f.elements.password.value='';fail(String(ex&&ex.message||ex));}
    };
  }
  function openLiveDialog(){
    if(!state.canInvoice)return notify('Tu rol no permite activar producción.','error');
    var d=dialog('<form class="billing-live" novalidate><h2>Activar facturación en producción</h2><p class="billing-live-warn"><strong>Después de esto, las facturas serán reales.</strong> Se timbran, se envían al SAT y tienen validez fiscal. No se pueden borrar: solo cancelar ante el SAT, con los motivos que él permite.</p><ul class="billing-live-list"><li>Los datos fiscales de la clínica están revisados.</li><li>Tu CSD está cargado y su RFC coincide.</li><li>Tu contador confirmó claves, impuestos y formas de pago.</li></ul><div class="finance-form-grid"><label class="wide">Para confirmar escribe <strong>FACTURAR EN PRODUCCION</strong><input name="confirm" autocomplete="off" spellcheck="false" placeholder="FACTURAR EN PRODUCCION" required></label></div><div class="finance-form-error" data-form-error hidden></div><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-danger" type="submit" disabled>Activar producción</button></div></form>');
    var f=d.querySelector('form'),err=f.querySelector('[data-form-error]'),submit=f.querySelector('[type=submit]'),want='FACTURAR EN PRODUCCION';
    f.elements.confirm.addEventListener('input',function(){submit.disabled=this.value.trim().toUpperCase()!==want;});
    f.onsubmit=async function(e){e.preventDefault();err.hidden=true;submit.disabled=true;submit.textContent='Activando…';
      try{await facturapiCall({action:'enable_live',confirm_text:f.elements.confirm.value});close();await loadFacturapi();await reload('Producción activada. Las facturas ahora son reales.');}
      catch(ex){err.textContent=String(ex&&ex.message||ex);err.hidden=false;submit.textContent='Activar producción';submit.disabled=f.elements.confirm.value.trim().toUpperCase()!==want;}};
  }
  async function facturapiRun(a){
    try{await facturapiCall({action:a});if(a==='disconnect')await setPac({sandbox:false});await loadFacturapi();await reload(a==='verify'?'Llave verificada.':a==='disable_live'?'Volviste a pruebas. Ya no se timbran facturas reales.':'Facturapi desconectado.');}
    catch(e){notify(String(e&&e.message||e),'error');await loadFacturapi();renderBillingSetup();}
  }
  function renderBillingSetup(){
    var host=document.getElementById('billing-setup-body');if(!host)return;
    var steps=billingSteps(),basics=steps.slice(0,4),done=basics.filter(function(x){return x.done;}).length,live=!!(state.facturapi&&state.facturapi.environment==='live'),ready=done===basics.length,can=state.canInvoice;
    var armed=live&&state.facturapi&&state.facturapi.live_stamping===true;var title=live?(armed?'Estás facturando en producción':'Producción activada · timbrado real pendiente'):ready?'Tu clínica está lista para facturar':'Prepara tu clínica para facturar';
    var lead=live?(armed?'Las facturas que se emitan son reales: se timbran y se envían al SAT.':'Tu clínica ya está autorizada para producción, pero el servidor aún no permite timbrar facturas reales. Mientras tanto no se puede timbrar: vuelve a pruebas si necesitas probar.'):ready?'Los pasos están completos. Por ahora trabajas en pruebas: no se emite ninguna factura real hasta que actives producción.':'Completa estos pasos una sola vez. Mientras estés en pruebas no se emite ninguna factura real.';
    host.innerHTML='<header class="billing-setup-head"><div><span class="pro-eyebrow">FACTURACIÓN · '+(live?'PRODUCCIÓN':'PRUEBAS')+'</span><h2>'+title+'</h2><p>'+lead+'</p></div><div class="billing-setup-progress" aria-label="'+done+' de '+basics.length+' pasos completos"><strong>'+done+'/'+basics.length+'</strong><span><i style="width:'+Math.round(done/basics.length*100)+'%"></i></span></div></header><ol class="billing-setup-steps">'+steps.map(function(x,n){return '<li data-done="'+x.done+'" data-step="'+x.id+'" data-muted="'+!!x.muted+'" data-wide="'+!!((x.extra&&x.extra.length)||x.id==='facturapi')+'"><span class="billing-setup-mark" aria-hidden="true">'+(x.done?'✓':(n+1))+'</span><div><strong>'+x.title+'</strong><small>'+x.text+'</small></div>'+(can&&(x.action||(x.extra&&x.extra.length))?'<div class="billing-setup-actions">'+(x.action?'<button type="button" class="btn '+(x.done?'btn-secondary':'btn-primary')+'" data-bs="'+x.id+'">'+x.action+'</button>':'')+(x.extra||[]).map(function(e,i){return '<button type="button" class="btn btn-secondary" data-bs="'+x.id+':'+i+'">'+e.label+'</button>';}).join('')+'</div>':'')+'</li>';}).join('')+'</ol>'+(can?'':'<p class="billing-setup-note">Tu rol puede consultar esta configuración, pero no modificarla.</p>')+'<p class="billing-setup-note">Los datos fiscales de cada paciente se capturan desde su recibo o su ficha. SMYL nunca guarda tu CSD ni su contraseña.</p>';
    host.querySelectorAll('[data-bs]').forEach(function(b){b.onclick=function(){var k=b.dataset.bs.split(':'),st=steps.find(function(x){return x.id===k[0];});if(!st)return;(k[1]!=null?st.extra[Number(k[1])]:st).run();};});
  }
  async function ensureBilling(){await load(false);await loadFacturapi();renderBillingSetup();}
  function buildBillingHolder(){if(document.getElementById('billing-setup'))return;var h=el('div','');h.id='billing-setup-holder';h.hidden=true;var sec=el('section','billing-setup');sec.id='billing-setup';sec.setAttribute('aria-label','Configuración de facturación');var fb=el('div','');fb.id='billing-feedback';fb.setAttribute('aria-live','polite');var body=el('div','billing-setup-body');body.id='billing-setup-body';sec.append(fb,body);h.append(sec);document.body.append(h);}
  function openBillingSetup(){if(window.SmylSettingsHub&&window.SmylSettingsHub.openItem)window.SmylSettingsHub.openItem('cobros','Facturación');else notify('Abre Configuración → Cobros y caja → Facturación.','info');}
  function st_armed(live){return !!(live&&state.facturapi&&state.facturapi.live_stamping===true);}
  // El estado de la configuración fiscal en una línea, con las mismas palabras que la pestaña y un solo botón para terminarla.
  function fiscalStatusStrip(){
    var steps=billingSteps().slice(0,4),done=steps.filter(function(x){return x.done;}).length,ready=done===steps.length,live=!!(state.facturapi&&state.facturapi.environment==='live'),armed=st_armed(live),
      tone=live?(armed?'ok':'warn'):ready?'':'warn',tag=live?(armed?'En producción':'Producción pendiente'):ready?'En pruebas':'Falta configurar',
      title=live?(armed?'Las facturas que emitas son reales':'Falta habilitar el timbrado real'):ready?'Configuración completa':done+' de '+steps.length+' pasos listos',
      note=live?(armed?'Se timbran y llegan al SAT.':'El servidor aún no permite timbrar facturas reales.'):ready?'Las facturas de prueba no tienen validez fiscal. Activa producción en la configuración.':'Mientras esté en pruebas, las facturas no tienen validez fiscal.';
    return '<div class="finance-setup-strip" data-ready="'+ready+'"><div><strong><span class="finance-tag"'+(tone?' data-tone="'+tone+'"':'')+'>'+tag+'</span> '+title+'</strong><small>'+note+'</small></div>'
      +(ready?'':'<span class="finance-setup-steps" role="img" aria-label="'+done+' de '+steps.length+' pasos de configuración listos">'+steps.map(function(x){return '<i'+(x.done?' class="on"':'')+'></i>';}).join('')+'</span>')
      +'<button type="button" class="btn btn-secondary" id="finance-open-billing-setup">'+(ready?'Ver configuración':'Terminar configuración')+'</button></div>';
  }
  function openFacturapiConnect(){
    if(!state.canInvoice)return notify('Tu rol no permite configurar Facturapi.','error');
    var d=dialog('<form autocomplete="off" class="billing-connect"><h2>Conectar Facturapi</h2><p>Facturapi es el servicio que timbra tus facturas ante el SAT. Por ahora usamos su ambiente de <strong>pruebas</strong>: no se emite ninguna factura real.</p><ol class="billing-connect-help"><li>Entra a tu cuenta en <a href="https://dashboard.facturapi.io" target="_blank" rel="noopener">dashboard.facturapi.io</a> y revisa que estés en modo <strong>Pruebas</strong>.</li><li>Abre <strong>API Keys</strong> y copia la <strong>llave secreta de pruebas</strong> (empieza con <code>sk_test_</code>).</li><li>Pégala aquí. Se guarda cifrada y no vuelve a mostrarse.</li></ol><div class="finance-form-grid"><label class="wide">Llave secreta de pruebas<input name="key" type="password" autocomplete="off" spellcheck="false" maxlength="220" placeholder="sk_test_…" required></label></div><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Conectar y verificar</button></div></form>');
    d.querySelector('form').onsubmit=async function(e){e.preventDefault();var f=e.currentTarget,k=f.elements.key.value;
      try{await facturapiCall({action:'connect',api_key:k});f.elements.key.value='';close();
        try{await setPac({provider:'Facturapi',auth:true,sandbox:true});}catch(pe){notify('Facturapi quedó conectado, pero no se pudo actualizar la preparación: '+message(pe),'error');}
        await loadFacturapi();await reload('Facturapi conectado en sandbox.');}
      catch(err){notify(String(err&&err.message||err),'error');}};
  }


  // Filtro «Vencidas» de Por cobrar: pacientes con saldo vencido, ordenados por atraso, con último aviso, preferencia de contacto y acciones.
  var collectMeta={tenant:null,reminders:{},blocked:{}};
  async function loadCollectMeta(){if(collectMeta.tenant===state.tenant||!state.tenant)return;collectMeta.tenant=state.tenant;try{var since=new Date(Date.now()-30*86400000).toISOString();var out=await Promise.all([q(window.sb.from('smyl_collection_reminders').select('patient_id,sent_at').eq('tenant_id',state.tenant).gte('sent_at',since).order('sent_at',{ascending:false}).limit(3000)),q(window.sb.from('smyl_collection_prefs').select('patient_id,whatsapp_blocked').eq('tenant_id',state.tenant).eq('whatsapp_blocked',true).limit(2000))]);var rem={},blk={};(out[0]||[]).forEach(function(r){if(!rem[r.patient_id])rem[r.patient_id]=r.sent_at;});(out[1]||[]).forEach(function(r){blk[r.patient_id]=true;});collectMeta.reminders=rem;collectMeta.blocked=blk;renderAccounts();}catch(e){}}
  function daysAgo(iso){var t=new Date(iso||0).getTime();return t>0?Math.floor((Date.now()-t)/86400000):null;}
  function agoLabel(d){return d===0?'hoy':d===1?'ayer':'hace '+d+' días';}
  async function setCollectPref(patientId,blocked){if(!window.confirm(blocked?'¿Dejar de enviar recordatorios de cobro por WhatsApp a este paciente?':'¿Volver a permitir recordatorios de cobro por WhatsApp a este paciente?'))return;try{await rpc('smyl_set_collection_pref',{p_patient_id:patientId,p_blocked:blocked,p_reason:blocked?'Marcado desde Cobros y caja':null});if(blocked)collectMeta.blocked[patientId]=true;else delete collectMeta.blocked[patientId];renderAccounts();}catch(err){notify(message(err),'error');}}
  var teamTenant=null;
  async function loadFinanceTeam(){if(!state.tenant||teamTenant===state.tenant)return;teamTenant=state.tenant;try{state.team=await q(window.sb.from('camila_usuarios').select('id,nombre,email,activo').eq('tenant_id',state.tenant).eq('activo',true).limit(500))||[];renderCash();}catch(e){state.team=[];}}
  // Aviso fijo (no se borra solo) cuando alguna tabla llegó al tope de carga: los saldos podrían estar incompletos.
  function renderTruncationBanner(){
    var page=document.getElementById('p-caja'),old=document.getElementById('finance-truncation');
    if(!page)return;
    if(!state.truncated.length){if(old)old.remove();return;}
    var banner=old||el('div','finance-truncation');banner.id='finance-truncation';banner.setAttribute('role','alert');
    banner.textContent='Tu clínica tiene más de '+pageCap().toLocaleString('es-MX')+' registros de '+state.truncated.join(', ')+'. «Por cobrar», sus totales y la búsqueda de cuentas se calculan en el servidor y están completos; «Pagos y recibos» y «Caja» muestran los movimientos más recientes.';
    if(!old){var h1=page.querySelector('h1');if(h1)h1.after(banner);else page.prepend(banner);}
  }
  // Solo se dibuja la pestaña que se ve. Antes, cada cambio de pestaña volvía a dibujar las cinco: con miles de pagos tardaba segundos.
  function renderPanel(){
    document.querySelectorAll('#p-caja [data-finance-tab]').forEach(function(b){var on=b.dataset.financeTab===state.tab;b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;});
    document.querySelectorAll('#p-caja [data-finance-panel]').forEach(function(p){p.hidden=p.dataset.financePanel!==state.tab;});
    if(state.tab==='accounts'){renderVisits();renderAccounts();}
    else if(state.tab==='receipts')renderPayments();
    else if(state.tab==='cash')renderCash();
    else if(state.tab==='fiscal')renderFiscal();
  }
  function showTab(tab,filter){if(TABS.every(function(t){return t[0]!==tab;}))return;state.tab=tab;if(filter){state.accountFilter=filter;state.shown.accounts=PAGE_ROWS;}renderPanel();}
  // ── Avisos que no deben esperar a que alguien los busque: cajas olvidadas, un cobro sin confirmar y facturas atoradas ──
  // Lógica pura: recibe lo que necesita y devuelve [{kind,tone,text,tab,action}].
  function buildFinanceAlerts(input){
    var out=[],now=input.now==null?Date.now():input.now,sessions=input.sessions||[],actor=input.actor,supervise=Boolean(input.supervise),dayStart=new Date(now);dayStart.setHours(0,0,0,0);
    var old=sessions.filter(function(x){return x.status==='open'&&new Date(x.opened_at).getTime()<dayStart.getTime()&&(supervise||x.opened_by===actor);});
    if(old.length){var days=function(x){return Math.max(1,Math.floor((now-new Date(x.opened_at).getTime())/86400000));},first=old.slice().sort(function(a,b){return new Date(a.opened_at)-new Date(b.opened_at);})[0];
      out.push({kind:'cash',tone:'danger',text:old.length===1?'Hay una caja abierta desde hace '+days(first)+(days(first)===1?' día':' días')+' ('+(input.who?input.who(first):'')+'). Haz el corte para cerrar el turno.':'Hay '+old.length+' cajas abiertas de días anteriores; la más antigua lleva '+days(first)+(days(first)===1?' día':' días')+'. Haz el corte de cada una.',tab:'cash',action:'Ir a Caja',session:old.length===1?first.id:null});}
    var attempt=input.attempt;
    if(attempt&&attempt.amount>0&&(attempt.unverified||now-attempt.at>30*1000))out.push({kind:'attempt',tone:'warn',text:'Un cobro de '+input.money(attempt.amount)+' quedó sin confirmar. Verifica si se registró antes de volver a cobrar.',tab:'receipts',action:'Verificar pago',verify:true});
    var stuck=(input.drafts||[]).filter(function(d){var at=new Date(d.updated_at||d.submitted_at||d.created_at).getTime();return d.status==='submitted'&&at&&now-at>60*60*1000;});
    if(stuck.length)out.push({kind:'cfdi',tone:'warn',text:stuck.length===1?'Una factura lleva más de 1 hora en proceso. Verifica su estado.':stuck.length+' facturas llevan más de 1 hora en proceso. Verifica su estado.',tab:'fiscal',action:'Ir a Facturación'});
    return out;
  }
  function pendingAttempt(){
    var r=savedAttempt('payment');
    if(!r||r.status==='missing')return null;
    try{var parts=JSON.parse(r.fp);return {id:r.id,at:r.at,patientId:parts[0],amount:Number(parts[3])||0,method:parts[4],unverified:r.status==='unverified'};}catch(_){return null;}
  }
  function verifyPaymentDialog(att,automatic){
    if(!att||inFlight)return;
    var details=[name(att.patientId),money(att.amount),PAYMENT_METHODS[att.method]].filter(Boolean).join(' · ');
    var d=dialog('<form><header class="smyl-dialog-header"><div><h2>Verificar pago</h2><p>'+esc(details)+'</p></div><button type="button" data-close aria-label="Cerrar">×</button></header><p role="status" data-verification></p><div class="finance-actions"><button type="button" class="btn btn-primary" data-verify>Verificar pago</button></div></form>');
    if(window.SmylDialogSystem){window.SmylDialogSystem.enhance(d);d.dataset.smylDialogSize='small';}
    var status=d.querySelector('[data-verification]'),button=d.querySelector('[data-verify]');
    status.textContent='Consulta si el cobro quedó registrado.';
    function visible(){return d.open&&d.contains(button);}
    async function verified(){
      if(visible())close();
      await reload();
      var receipt=byKey(state.receipts,'payment_id',att.id);
      if(receipt)openReceiptDetails(receipt);else notify('El pago está registrado. Busca su recibo en Pagos y recibos.','success');
    }
    async function retry(){
      var current=savedAttempt('payment');
      if(!current||current.id!==att.id||current.status!=='missing'||inFlight)return;
      button.disabled=true;paymentStatus(att.id,'sending');
      try{
        await submitPayment(current);
      }catch(err){
        paymentStatus(att.id,'unverified');renderAlerts();
        if(visible()){
          status.textContent=(isDefiniteError(err)?message(err)+' ':'')+'Verifica el pago antes de volver a intentarlo.';
          button.disabled=false;button.textContent='Verificar pago';button.onclick=verify;
        }
        return;
      }
      attemptClose('payment',att.id);await verified();
    }
    async function verify(){
      button.disabled=true;status.textContent='Consultando el pago…';
      var result=await checkPayment(att);
      renderAlerts();
      if(result==='registered'){await verified();return;}
      if(!visible())return;
      if(result==='stale'){close();return;}
      button.disabled=false;
      if(result==='missing'){
        status.textContent='El pago aún no aparece registrado. Si lo reintentas, se usarán el mismo importe, paciente y referencia de cobro.';
        button.textContent='Reintentar cobro de '+money(att.amount);button.onclick=retry;
        button.hidden=!state.canManage;return;
      }
      status.textContent='No se pudo verificar el pago. Cuando recuperes la conexión, vuelve a consultarlo aquí.';
      button.focus();
    }
    button.onclick=verify;
    if(automatic)button.click();
  }
  function renderAlerts(){
    var host=document.getElementById('finance-alerts');if(!host)return;
    var list=buildFinanceAlerts({sessions:state.sessions,actor:state.actor,supervise:state.canSuperviseCash,who:function(x){return actorName(x.opened_by)+' · '+((by(state.branches,x.branch_id)||{}).name||'Sucursal');},attempt:pendingAttempt(),drafts:state.drafts,money:money});
    list.forEach(function(a){var cut=a.session&&by(state.sessions,a.session);a.cut=cut&&(cut.opened_by===state.actor?state.canCash:state.canSuperviseCash)?cut:null;if(a.cut)a.action='Hacer corte';});
    host.hidden=!list.length;
    host.innerHTML=list.map(function(a,i){return '<div class="finance-alert" data-tone="'+a.tone+'" role="status"><p>'+esc(a.text)+'</p><button type="button" class="btn btn-secondary" data-alert="'+i+'">'+esc(a.action)+'</button></div>';}).join('');
    Array.prototype.forEach.call(host.querySelectorAll('[data-alert]'),function(b){b.onclick=async function(){var a=list[Number(b.dataset.alert)];if(a.verify){var att=pendingAttempt();if(att)verifyPaymentDialog(att,true);return;}if(a.cut){openCloseCash(a.cut);return;}showTab(a.tab);};});
  }
  // Qué sucursales abarcan las cifras y dónde se registrará lo nuevo: sin esto «Pagos hoy $0» o «Por cobrar» no dicen de qué clínica hablan.
  function financeContext(){
    var branches=state.branches||[],mine=myBranchId(),mineName=mine?(by(branches,mine)||{}).name:'';
    var view=branches.length>1?'Vista financiera: todas tus sucursales ('+branches.length+')':'Vista financiera: '+esc((branches[0]||{}).name||'tu clínica');
    var where=mine?' · Los cobros nuevos se registran en '+esc(mineName||'tu sucursal'):(branches.length>1?' · Elige la sucursal al cobrar':'');
    return {text:view+where,view:view,where:where};
  }
  function renderContext(){var host=document.getElementById('finance-context');if(!host)return;var c=financeContext();host.innerHTML=c.view+c.where;}
  // Si tu caja abierta es de un día anterior, lo que cobres hoy se mezclaría con ese turno: se ofrece hacer el corte primero (y se puede seguir, una vez por caja).
  function staleMine(){var s=myOpenSession();if(!s)return null;var day=new Date();day.setHours(0,0,0,0);var t=new Date(s.opened_at).getTime();return t<day.getTime()&&Date.now()-t>6*3600e3?s:null;}
  state.staleAck=state.staleAck||{};
  function guardStaleCash(proceed){
    var s=staleMine();if(!s||state.staleAck[s.id])return false;
    var d=dialog('<form novalidate><h2>Tu caja es de un día anterior</h2><p>La abriste '+esc(openedLabel(s.opened_at))+(/\.$/.test(openedLabel(s.opened_at))?'':'.')+' Si cobras ahora, lo de hoy se suma a ese turno y el corte del efectivo se complica. Lo recomendable es hacer el corte y abrir una caja nueva.</p><div class="finance-actions"><button type="button" class="btn btn-secondary" data-stale-continue>Cobrar de todos modos</button><button type="button" class="btn btn-primary" data-stale-cut>Hacer corte ahora</button></div></form>');
    d.querySelector('[data-stale-cut]').onclick=function(){close();openCloseCash(s);};
    d.querySelector('[data-stale-continue]').onclick=function(){state.staleAck[s.id]=true;close();proceed();};
    return true;
  }
  // Sin caja propia abierta no se puede cobrar: el botón principal lleva a abrirla (y después sigue con el cobro).
  function syncCollectButton(){var b=document.querySelector('#p-caja #finance-guided-collection');if(!b)return;var needs=state.canCash&&!myOpenSession();b.textContent=needs?'Abrir caja para cobrar':'Cobrar';b.dataset.needsCash=needs?'true':'false';}
  function render(){syncCollectButton();if(TABS.every(function(t){return t[0]!==state.tab;}))state.tab='accounts';renderTruncationBanner();renderContext();renderAlerts();loadChatLinks();loadCollectMeta();loadFinanceTeam();renderTabs();renderFinanceActions();renderPanel();renderBillingSetup();var page=document.getElementById('p-caja');if(page)page.setAttribute('aria-busy','false');if(state.facturapi===undefined&&state.canManage){state.facturapi=null;loadFacturapi().then(function(){renderBillingSetup();renderTabs();renderFiscal();});}}
  function sk(k,o){return window.SmylSkeleton?window.SmylSkeleton.html(k,o):'<p>'+((o&&o.label)||'Cargando…')+'</p>';}
  function loadingSkeleton(on){if(on&&state.loaded)return;var map={'finance-accounts':['list',{rows:5,action:true,label:'Cargando cuentas por cobrar'}],'finance-receipts':['table',{rows:5,cols:5,label:'Cargando pagos'}],'finance-cash':['panel',{lines:4,label:'Cargando caja'}],'finance-fiscal':['table',{rows:4,cols:5,label:'Cargando facturación'}]};Object.keys(map).forEach(function(id){var h=document.getElementById(id);if(h)h.innerHTML=on?sk(map[id][0],map[id][1]):'';});var page=document.getElementById('p-caja');if(page)page.setAttribute('aria-busy',on?'true':'false');}
    async function load(force){if(!window.tenantId||state.loading||(state.loaded&&state.tenant===window.tenantId&&!force))return;state.loading=true;state.tenant=window.tenantId;state.truncated=[];loadingSkeleton(true);try{var u=await window.sb.auth.getUser();state.actor=u.data&&u.data.user&&u.data.user.id;var access=await Promise.all([q(window.sb.from('smyl_role_permissions').select('role_id,permission_key').eq('tenant_id',state.tenant)),q(window.sb.from('smyl_member_roles').select('user_id,role_id').eq('tenant_id',state.tenant))]);state.rolePermissions=access[0]||[];state.memberRoles=access[1]||[];capabilities();if(!state.canRead){document.getElementById('p-caja').innerHTML='<div class="finance-restricted"><strong>Acceso restringido a Cobros y caja</strong><p>Solicita el permiso financiero para consultar saldos y movimientos.</p></div>';return;}var rows=await Promise.all([pageAll('camila_pacientes','id,nombre,apellido',[['nombre',true],['id',true]],'pacientes'),q(window.sb.from('smyl_branches').select('id,name,is_default').eq('tenant_id',state.tenant).eq('active',true)),q(window.sb.from('smyl_services').select('id,name,reference_price,fiscal_status,sat_product_service_code,tax_treatment,tax_rate').eq('tenant_id',state.tenant).eq('active',true)),q(window.sb.from('smyl_appointments').select('id,patient_id,service_id,branch_id,starts_at,status').eq('tenant_id',state.tenant).order('starts_at',{ascending:false}).limit(300)),q(window.sb.from('smyl_proposals').select('id,patient_id,patient_name,revision,status,total_cents,approved_at,document,branch_id').eq('tenant_id',state.tenant).eq('status','approved').order('approved_at',{ascending:false}).limit(200)),q(window.sb.from('smyl_proposal_charge_batches').select('*').eq('tenant_id',state.tenant).order('created_at',{ascending:false}).limit(200)),pageAll('smyl_finance_charges','*',[['created_at',false],['id',false]],'cargos'),pageAll('smyl_finance_payments','*',[['paid_at',false],['id',false]],'pagos'),pageAll('smyl_finance_payment_allocations','*',[['payment_id',true],['charge_id',true]],'aplicaciones'),pageAll('smyl_finance_refunds','*',[['refunded_at',false],['id',false]],'reembolsos'),pageAll('smyl_finance_refund_allocations','*',[['refund_id',true],['charge_id',true]],'aplicaciones de reembolso'),pageAll('smyl_finance_receipts','*',[['folio',false],['id',false]],'recibos'),loadCashSessions(),null,q(window.sb.from('smyl_patient_fiscal_profiles').select('*').eq('tenant_id',state.tenant)),q(window.sb.from('smyl_cfdi_drafts').select('*').eq('tenant_id',state.tenant).order('created_at',{ascending:false}).limit(300)),q(window.sb.from('smyl_issuer_fiscal_profiles').select('*').eq('tenant_id',state.tenant).maybeSingle()),q(window.sb.from('smyl_cfdi_pac_readiness').select('*').eq('tenant_id',state.tenant).maybeSingle()),q(window.sb.from('smyl_cfdi_cancellation_plans').select('*').eq('tenant_id',state.tenant).order('created_at',{ascending:false}).limit(300)),q(window.sb.rpc('smyl_cfdi_readiness_report'))]);var history={};['patients','branches','services','appointments','proposals','proposalBatches','charges','payments','allocations','refunds','refundAllocations','receipts','sessions','adjustments','fiscal','drafts'].forEach(function(k,i){history[k]=rows[i]||[];});await completeShiftHistory(history);Object.assign(state,history);state.issuer=rows[16]||null;state.pac=rows[17]||null;state.cancellations=rows[18]||[];state.fiscalReadiness=rows[19]||null;try{state.paymentPlans=(await q(window.sb.from('smyl_payment_plans').select('*').eq('tenant_id',state.tenant).limit(500)))||[];state.paymentPlanItems=state.paymentPlans.length?(await q(window.sb.from('smyl_payment_plan_installments').select('plan_id,n,due_on,amount').eq('tenant_id',state.tenant).in('plan_id',state.paymentPlans.map(function(x){return x.id;})).limit(5000)))||[]:[];state.paymentPlansReady=true;}catch(e){state.paymentPlans=[];state.paymentPlanItems=[];state.paymentPlansReady=false;}try{state.proposalDecisions=(await q(window.sb.from('smyl_proposal_decisions').select('*').eq('tenant_id',state.tenant).order('created_at',{ascending:false}).limit(300)))||[];var decisionIds=state.proposalDecisions.map(function(row){return row.id;});state.proposalDecisionItems=decisionIds.length?(await q(window.sb.from('smyl_proposal_decision_items').select('decision_id,proposal_item_id,item_status,item_snapshot').eq('tenant_id',state.tenant).in('decision_id',decisionIds)))||[]:[];}catch(e){state.proposalDecisions=[];state.proposalDecisionItems=[];}try{state.creditApps=(await q(window.sb.from('smyl_finance_credit_applications').select('id,patient_id,charge_id,amount,created_at,created_by').eq('tenant_id',state.tenant).order('created_at',{ascending:false}).limit(1000)))||[];}catch(e){state.creditApps=[];}await loadVisits();await ensurePatientNames();state.loaded=true;render();notify('');}catch(e){loadingSkeleton(false);notify('No se pudo cargar Cobros y caja: '+message(e),'error');}finally{state.loading=false;}}
  // ── Pacientes pendientes de cargo ──────────────────────────────────────────────────────────────────────
  // Una cita en la que el paciente ya llegó (o está en consulta / terminó) y todavía no tiene cargo ni decisión «sin cargo».
  // No es una deuda: nada se cobra hasta que alguien elige los servicios en «Registrar cargo». Los servicios con precio $0
  // (p. ej. Revisión) no generan pendiente. Sólo se consideran las citas de los últimos 14 días.
  var NO_CHARGE_REASONS={review:'Revisión',warranty:'Garantía',courtesy:'Cortesía',other:'Otro'};
  function allAppointments(){var seen={},out=[];(state.visitAppointments||[]).concat(state.appointments||[]).forEach(function(a){if(a&&!seen[a.id]){seen[a.id]=1;out.push(a);}});return out.sort(function(a,b){return new Date(b.starts_at)-new Date(a.starts_at);});}
  // Precio por sucursal: si la sede de la cita o del cargo tiene precio propio se usa ese; si no, el precio base del servicio.
  // Consultorio donde trabaja la persona: el activo del selector bajo el logo (SmylBranchScope). '' si ve «Todos» o la clínica no tiene selector.
  function myBranchId(){var sc=window.SmylBranchScope,id=sc&&typeof sc.get==='function'?sc.get():null;if(!id||id===sc.ALL)return '';return state.branches.some(function(b){return b.id===id;})?id:'';}
  // Sucursal que se propone en un cobro: la de la persona; si no hay, la predeterminada de la clínica.
  function pickBranch(){return myBranchId()||(state.branches.find(function(b){return b.is_default;})||state.branches[0]||{}).id||'';}
  function priceFor(service,branchId){if(!service)return null;var own=branchId&&(state.branchPrices||[]).find(function(x){return x.service_id===service.id&&x.branch_id===branchId;});return own?Number(own.price):(service.reference_price==null?null:Number(service.reference_price));}
  async function loadBranchPrices(){try{state.branchPrices=(await q(window.sb.from('smyl_service_branch_prices').select('service_id,branch_id,price').eq('tenant_id',state.tenant)))||[];}catch(e){state.branchPrices=[];}}
  // Umbral de diferencias y revisiones de corte (migración 20261211100000). Sin ella nada de esto aparece y la caja sigue como antes.
  async function loadCashReview(){
    state.cashReviewReady=false;state.cashThreshold=100;state.cashReviews=[];
    try{
      var st=await q(window.sb.from('smyl_finance_settings').select('cash_variance_threshold').eq('tenant_id',state.tenant).maybeSingle());
      if(st&&st.cash_variance_threshold!=null)state.cashThreshold=Number(st.cash_variance_threshold)||0;
      state.cashReviews=(await q(window.sb.from('smyl_cash_reviews').select('session_id,reviewed_by,reviewed_at,note').eq('tenant_id',state.tenant)))||[];
      state.cashReviewReady=true;
    }catch(e){state.cashReviewReady=false;state.cashReviews=[];}
    if(typeof renderFinanceActions==='function')renderFinanceActions();
    if(state.loaded&&state.tab==='cash'&&typeof renderCash==='function')renderCash();
  }
  async function loadVisits(){await loadCashReview();await loadBranchPrices();var since=new Date(Date.now()-14*864e5).toISOString();
    try{var ap=await q(window.sb.from('smyl_appointments').select('id,patient_id,service_id,branch_id,starts_at,status,notes').eq('tenant_id',state.tenant).in('status',['arrived','in_progress','completed','no_show']).gte('starts_at',since).order('starts_at',{ascending:true}).limit(200));state.visitAppointments=ap||[];var ids=state.visitAppointments.map(function(a){return a.id;});state.visitCharges=ids.length?((await q(window.sb.from('smyl_finance_charges').select('appointment_id,status').eq('tenant_id',state.tenant).in('appointment_id',ids)))||[]):[];}catch(e){state.visitAppointments=[];state.visitCharges=[];}
    try{var st=await q(window.sb.from('smyl_finance_settings').select('no_show_fee').eq('tenant_id',state.tenant).maybeSingle());state.noShowFee=Number(st&&st.no_show_fee)||0;state.settingsReady=true;}catch(e){state.noShowFee=0;state.settingsReady=false;}
    try{state.noCharge=(await q(window.sb.from('smyl_appointment_no_charge').select('appointment_id,reason,decided_at').eq('tenant_id',state.tenant).gte('decided_at',since)))||[];state.noChargeReady=true;}catch(e){state.noCharge=[];state.noChargeReady=false;}
    // Citas ligadas a un concepto de la cotización ya cargado: no son «pendientes de cobro». Si la función aún no existe, todo sigue como antes.
    try{var linkIds=(state.visitAppointments||[]).map(function(a){return a.id;}).slice(0,300);state.quoteLinks=linkIds.length?((await q(window.sb.rpc('smyl_appointment_quote_links_for',{p_appointment_ids:linkIds})))||[]):[];}catch(e){state.quoteLinks=[];}}
  async function refreshVisits(){if(!state.loaded||state.refreshingVisits)return;state.refreshingVisits=true;try{await loadVisits();await ensurePatientNames();renderTabs();renderVisits();}finally{state.refreshingVisits=false;}}
  function pendingVisits(){var charged={},closed={},rank={completed:0,in_progress:1,arrived:2,no_show:3};state.visitCharges.forEach(function(c){if(c.status!=='voided')charged[c.appointment_id]=1;});state.noCharge.forEach(function(n){closed[n.appointment_id]=1;});(state.quoteLinks||[]).forEach(function(l){closed[l.appointment_id]=1;});
    return state.visitAppointments.filter(function(a){if(charged[a.id]||closed[a.id])return false;if(a.status==='no_show')return state.noShowFee>0;var s=by(state.services,a.service_id);return !(s&&s.reference_price!=null&&Number(s.reference_price)===0);}).sort(function(a,b){return (rank[a.status]-rank[b.status])||(new Date(a.starts_at)-new Date(b.starts_at));});}
  // Después de registrar un cargo o cerrar una visita sin cargo: cuántas quedan y un atajo a la siguiente.
  function notifyNextVisit(text){var rest=pendingVisits();if(!rest.length)return notify(text,'success');var a=rest[0];notify(text+' '+(rest.length===1?'Queda 1 pendiente.':'Quedan '+rest.length+' pendientes.'),'success',{label:'Siguiente: '+name(a.patient_id)+' →',run:function(){if(state.canManage)openCharge(a.patient_id,a.status==='no_show'?{due:'0',appointmentId:a.id,noShow:true}:{due:'0',appointmentId:a.id});}});}
  function closedVisits(){var byId={};state.visitAppointments.forEach(function(a){byId[a.id]=a;});return state.noCharge.filter(function(n){return byId[n.appointment_id];}).sort(function(a,b){return new Date(b.decided_at)-new Date(a.decided_at);}).slice(0,10).map(function(n){return {n:n,a:byId[n.appointment_id]};});}
  function visitPrice(a){var sv=by(state.services,a.service_id),price=sv&&Number(priceFor(sv,a.branch_id));return price>0&&a.status!=='no_show'?'Precio de lista <b>'+money(price)+'</b>':'';}
  function visitLabel(a){var s=by(state.services,a.service_id);return date(a.starts_at,true)+(s?' · '+s.name:'');}
  // Material usado por cita (viene de Inventario; solo informativo, nunca entra al recibo ni a la factura).
  function materialLine(d){if(!d||d.state!=='done')return '';return d.lines.map(function(l){return esc(l.name)+' × '+Number(l.quantity).toLocaleString('es-MX',{maximumFractionDigits:3});}).join(', ');}
  function materialCost(d){return d&&d.cost>0?' · Costo '+money(d.cost)+(d.uncosted>0?' (hay insumos sin costo)':''):(d&&d.uncosted>0?' · Algunos insumos no tienen costo':'');}
  async function fillVisitMaterial(host){var inv=window.SmylInventory;if(!inv||!inv.consumptionBatch)return;var apps=pendingVisits().filter(function(a){return a.status!=='no_show';}),res=await inv.consumptionBatch(apps);if(!host.isConnected)return;host.querySelectorAll('[data-visit-material]').forEach(function(n){var r=res[n.dataset.visitMaterial];if(!r||(r.state!=='pending'&&r.state!=='done'&&r.state!=='waived'))return;if(r.state==='done'){n.innerHTML='<i class="finance-material-chip" data-state="done">Material registrado</i>';}else if(r.state==='waived'){n.innerHTML='<i class="finance-material-chip" data-state="done">Sin material utilizado</i>';}else{n.innerHTML='<i class="finance-material-chip" data-state="pending">Material pendiente</i>'+(r.canRegister?' <button type="button" class="finance-material-link" data-material-register="'+esc(n.dataset.visitMaterial)+'">Registrar material</button>':' <small>Lo registra quien atendió.</small>');}n.hidden=false;});host.querySelectorAll('[data-material-register]').forEach(function(b){b.onclick=function(){var a=allAppointments().find(function(x){return x.id===b.dataset.materialRegister;});if(a)inv.openConsumption({patientId:a.patient_id,appointmentId:a.id,serviceId:a.service_id||'',professionalId:a.professional_id||''});};});}
  function renderVisits(){var host=document.getElementById('finance-visits');if(!host)return;
    if(state.tab!=='accounts'){host.hidden=true;host.innerHTML='';return;}
    var search=accountSearch(),inView=Boolean(search)||state.accountFilter==='open',pending=pendingVisits(),rows=search?pending.filter(function(a){return fold(name(a.patient_id)).indexOf(search)!==-1;}):pending,closed=inView&&!search?closedVisits():[];
    // Fuera de «Con saldo» las citas no se listan, pero nunca desaparecen sin aviso: queda una línea para volver a ellas.
    if(!inView){host.hidden=!pending.length;host.innerHTML=pending.length?'<button type="button" class="finance-visits-peek" data-visits-show>'+plural(pending.length,'cita atendida sin cobrar','citas atendidas sin cobrar')+' · <b>Ver</b></button>':'';var peek=host.querySelector('[data-visits-show]');if(peek)peek.onclick=function(){setAccountFilter('open');};return;}
    if(!rows.length&&!closed.length){host.hidden=true;host.innerHTML='';return;}
    var notes={in_progress:'sigue en consulta',arrived:'en sala de espera'},html='';
    if(rows.length)html+='<header class="finance-group"><h2>Citas atendidas sin cobrar <em>'+rows.length+'</em></h2><p>Registra lo que se hizo o márcala sin costo. Nada se cobra solo.</p></header><div class="finance-lines" role="list">'+rows.map(function(a){
      var service=by(state.services,a.service_id),noShow=a.status==='no_show',label=esc(name(a.patient_id)),sub=[whenLabel(a.starts_at)];
      if(service)sub.push(esc(service.name));if(notes[a.status])sub.push(notes[a.status]);if(String(a.notes||'').indexOf('Llegó sin cita')===0)sub.push('llegó sin cita');
      return '<article class="finance-line" data-cols="visits" data-visit-state="'+esc(a.status)+'" role="listitem"><div class="finance-line-who"><strong class="finance-line-name">'+label+'</strong><small>'+sub.join(' · ')+'</small><small class="finance-visit-material" data-visit-material="'+a.id+'" hidden></small></div><div class="finance-line-paid"><small>'+(noShow?'<span class="finance-tag">No vino</span>':visitPrice(a))+'</small></div><div class="finance-line-actions">'
        +(state.canManage?(noShow?(state.noChargeReady?'<button type="button" class="finance-link-action" data-visit-waive="'+a.id+'">Perdonar</button>':'')+'<button type="button" class="btn btn-secondary" data-visit-noshow="'+a.id+'">Cobrar inasistencia · '+money(state.noShowFee)+'</button>':(state.noChargeReady?'<button type="button" class="finance-link-action" data-visit-nocharge="'+a.id+'">Fue sin costo</button>':'')+'<button type="button" class="btn btn-secondary" data-visit-charge="'+a.id+'" aria-label="Registrar cargo de '+label+'">Registrar cargo</button>'):'<small>Tu rol puede consultar, no registrar cobros.</small>')+'</div></article>';}).join('')+'</div>';
    if(closed.length)html+='<details class="finance-visits-closed"><summary>Cerradas sin costo ('+closed.length+')</summary><div>'+closed.map(function(x){return '<div class="finance-visit-closed-row"><span><strong>'+esc(name(x.a.patient_id))+'</strong><small>'+esc(visitLabel(x.a))+' · '+esc(x.n.reason==='waived'?'Inasistencia perdonada':NO_CHARGE_REASONS[x.n.reason]||'Otro')+'</small></span>'+(state.canManage?'<button type="button" data-visit-reopen="'+x.a.id+'">Reabrir</button>':'')+'</div>';}).join('')+'</div></details>';
    host.hidden=false;host.innerHTML=html;
    if(rows.length)fillVisitMaterial(host).catch(function(){});
    host.querySelectorAll('[data-visit-charge]').forEach(function(b){b.onclick=function(){var a=state.visitAppointments.find(function(x){return x.id===b.dataset.visitCharge;});if(a)openCharge(a.patient_id,{due:'0',appointmentId:a.id});};});
    host.querySelectorAll('[data-visit-noshow]').forEach(function(b){b.onclick=function(){var a=state.visitAppointments.find(function(x){return x.id===b.dataset.visitNoshow;});if(a)openCharge(a.patient_id,{due:'0',appointmentId:a.id,noShow:true});};});
    host.querySelectorAll('[data-visit-waive]').forEach(function(b){b.onclick=function(){openNoCharge(b.dataset.visitWaive,true);};});
    host.querySelectorAll('[data-visit-nocharge]').forEach(function(b){b.onclick=function(){openNoCharge(b.dataset.visitNocharge);};});
    host.querySelectorAll('[data-visit-reopen]').forEach(function(b){b.onclick=async function(){b.disabled=true;try{await rpc('smyl_reopen_appointment_charge',{p_appointment_id:b.dataset.visitReopen});await reload('La visita volvió a pendientes de cargo.');}catch(err){b.disabled=false;notify(message(err),'error');}};});}
  function openNoCharge(appointmentId,waive){var a=state.visitAppointments.find(function(x){return x.id===appointmentId;});if(!a)return;
    var d=dialog('<form class="finance-nocharge" novalidate><h2>'+(waive?'Perdonar inasistencia':'Cerrar sin costo')+'</h2><p>'+esc(name(a.patient_id))+' · '+esc(visitLabel(a))+'. '+(waive?'No se le cobra la inasistencia y la cita deja de estar pendiente. ':'La visita deja de estar pendiente y no se genera ningún cobro. ')+'Queda registrado quién lo decidió.</p><div class="finance-form-grid">'+(waive?'<input type="hidden" name="reason" value="waived">':'<label class="wide">Motivo<select name="reason">'+Object.keys(NO_CHARGE_REASONS).map(function(k){return '<option value="'+k+'">'+NO_CHARGE_REASONS[k]+'</option>';}).join('')+'</select></label>')+'<label class="wide">Nota (opcional)<input name="note" maxlength="300" placeholder="'+(waive?'Ej. Avisó con tiempo':'Ej. Control a la semana de la limpieza')+'"></label></div><p class="finance-form-error" role="alert" data-form-error hidden></p><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit">'+(waive?'Perdonar':'Cerrar sin costo')+'</button></div></form>'),f=d.querySelector('form');
    f.onsubmit=async function(e){e.preventDefault();var err=f.querySelector('[data-form-error]');err.hidden=true;try{await rpc('smyl_mark_appointment_no_charge',{p_appointment_id:appointmentId,p_reason:f.elements.reason.value,p_note:f.elements.note.value.trim()});close();await reload();notifyNextVisit(waive?'Inasistencia perdonada.':'Visita cerrada sin costo.');}catch(ex){err.textContent=message(ex);err.hidden=false;}};}

  function openNoShowFee(){var d=dialog('<form class="finance-nocharge" novalidate><h2>Cobro por inasistencia</h2><p>Monto que se ofrece cobrar cuando un paciente no vino a su cita. <strong>Nunca se cobra solo</strong>: al marcar «No vino», la cita aparece en Cobros y caja y recepción elige «Cobrar inasistencia» o «Perdonar».</p><div class="finance-form-grid"><label class="wide">Monto (MXN)<input name="amount" type="number" min="0" max="1000000" step="0.01" inputmode="decimal" value="'+(state.noShowFee>0?Number(state.noShowFee).toFixed(2):'')+'" placeholder="Ej. 200"></label><p class="wide finance-help">Déjalo vacío o en 0 para apagarlo. Avisa a tus pacientes de esta política, por ejemplo en el recordatorio de la cita.</p></div><p class="finance-form-error" role="alert" data-form-error hidden></p><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Guardar</button></div></form>'),f=d.querySelector('form');
    f.onsubmit=async function(e){e.preventDefault();var err=f.querySelector('[data-form-error]');err.hidden=true;var amount=Number(f.elements.amount.value||0);if(!(amount>=0)||amount>1000000){err.textContent='Escribe un monto válido.';err.hidden=false;return;}try{await rpc('smyl_set_no_show_fee',{p_amount:amount});close();await reload(amount>0?'Cobro por inasistencia: '+money(amount)+'.':'Cobro por inasistencia apagado.');}catch(ex){err.textContent=message(ex);err.hidden=false;}};}
  async function reload(text){requestReceiptHistory('');state.loaded=false;serverAccounts.key='';serverAccounts.counts=null;serverAccounts.rows=[];state.chatLinksTenant=null;collectMeta.tenant=null;await load(true);if(text)notify(text,'success');window.dispatchEvent(new CustomEvent('smyl:finance-updated'));}
  // ── Plan de pagos (mensualidades) ──────────────────────────────────────────────────────────────────────
  // Es un calendario acordado sobre los cargos de una cotización aceptada: no crea cargos ni cobra nada. El estado de cada parcialidad sale de
  // comparar lo pagado en los cargos de ese lote con lo acumulado del calendario (SmylPaymentPlan.status).
  function planOf(batch){var plan=(state.paymentPlans||[]).find(function(x){return x.batch_id===batch.id;});return plan?{plan:plan,items:(state.paymentPlanItems||[]).filter(function(i){return i.plan_id===plan.id;})}:null;}
  function batchCharges(batch){return state.charges.filter(function(c){return c.proposal_batch_id===batch.id&&c.status!=='voided';});}
  function batchPaidCents(batch){return batchCharges(batch).reduce(function(sum,c){return sum+paidCents(c);},0);}
  function todayISO(){return new Date().toLocaleDateString('en-CA',{timeZone:'America/Mexico_City'});}
  function shortDate(iso){var p=String(iso||'').split('-');return p.length===3?new Intl.DateTimeFormat('es-MX',{day:'numeric',month:'short'}).format(new Date(+p[0],+p[1]-1,+p[2])):'';}
  function batchTitle(batch){var p=state.proposals.find(function(x){return x.id===batch.proposal_id;});return String(p&&p.document&&p.document.title||'Tratamiento').slice(0,80);}
  function paymentPlanPanel(patientId){
    if(!window.SmylPaymentPlan||state.paymentPlansReady===false)return '';
    var batches=state.proposalBatches.filter(function(b){return b.patient_id===patientId;});if(!batches.length)return '';
    return '<div class="finance-account-group">Plan de pagos</div><div class="finance-plans">'+batches.map(function(b){
      var found=planOf(b),title=esc(batchTitle(b));
      if(!found)return '<article class="finance-plan" data-plan-state="none"><div><strong>'+title+'</strong><small>'+money(b.total_amount)+' · sin plan de pagos</small></div>'+(state.canManage?'<button type="button" class="btn btn-secondary" data-plan-edit="'+b.id+'">Crear plan de pagos</button>':'')+'</article>';
      var st=window.SmylPaymentPlan.status(found.items,batchPaidCents(b),todayISO()),done=!st.next,total=found.items.length?Number(found.plan.installment_count):0;
      var summary=done?'Plan liquidado':st.overdue?st.overdue+(st.overdue===1?' parcialidad vencida':' parcialidades vencidas'):'Próximo pago: '+money(st.next.remaining/100)+' el '+shortDate(st.next.due_on);
      var changed=Math.round(Number(found.plan.base_amount)*100)!==batchCharges(b).reduce(function(sum,c){return sum+Math.round(Number(c.total_amount)*100);},0);
      var labels={paid:'Pagada',partial:'Pago parcial',overdue:'Vencida',upcoming:'Próxima'};
      return '<article class="finance-plan" data-plan-state="'+(done?'paid':st.overdue?'overdue':'ok')+'"><div class="finance-plan-head"><div><strong>'+title+'</strong><small>'+esc(window.SmylPaymentPlan.FREQUENCIES[found.plan.frequency]||'')+' · '+money(b.total_amount)+' · pagado '+money(st.paid/100)+'</small></div><span class="finance-badge" data-tone="'+(done?'paid':st.overdue?'danger':'due')+'">'+esc(summary)+'</span></div>'
        +(changed?'<p class="finance-plan-note">Los cargos de este tratamiento cambiaron después de armar el plan. Revísalo y guárdalo de nuevo.</p>':'')
        +'<ol class="finance-plan-list">'+st.items.map(function(i){return '<li data-state="'+i.state+'"><span>'+(i.n===0?'Anticipo':'Pago '+i.n+' de '+total)+'</span><span>'+esc(shortDate(i.due_on))+'</span><strong>'+money(i.cents/100)+'</strong><em>'+labels[i.state]+(i.state==='partial'||(i.state==='overdue'&&i.remaining<i.cents)?' · faltan '+money(i.remaining/100):'')+'</em></li>';}).join('')+'</ol>'
        +(state.canManage?'<div class="finance-plan-actions"><button type="button" class="btn btn-secondary" data-plan-edit="'+b.id+'">Cambiar plan</button><button type="button" class="finance-link-action" data-plan-delete="'+b.id+'">Quitar plan</button></div>':'')+'</article>';
    }).join('')+'</div>';
  }
  function openPaymentPlan(batchId,options){options=options||{};
    var batch=state.proposalBatches.find(function(x){return x.id===batchId;});if(!batch)return;
    if(!state.canManage)return notify('Tu rol no permite crear planes de pago.','error');
    var found=planOf(batch),today=todayISO(),proposal=state.proposals.find(function(x){return x.id===batch.proposal_id;});
    var downPct=Number(proposal&&proposal.document&&proposal.document.down_payment_pct)||0;
    var down=found?Number(found.plan.down_amount):(downPct>0?Math.round(Number(batch.total_amount||0)*downPct)/100:0);
    var count=found?Number(found.plan.installment_count):3,first=found?String(found.plan.first_due_on):window.SmylPaymentPlan.addMonths(today,1);
    if(first<today)first=today;
    var d=dialog('<form class="finance-nocharge finance-plan-form" novalidate><h2>Plan de pagos</h2><p>'+esc(batchTitle(batch))+' · <strong>'+money(batch.total_amount)+'</strong>. Es el calendario que acuerdas con el paciente: <strong>no cobra ni crea cargos</strong>. Cada pago que registres en su cuenta cuenta solo para la parcialidad que toque.</p><div class="finance-form-grid"><label>Anticipo hoy (MXN)<input name="down" type="number" min="0" step="0.01" inputmode="decimal" value="'+(down>0?down.toFixed(2):'0')+'"></label><label>Número de pagos<input name="count" type="number" min="1" max="24" step="1" inputmode="numeric" value="'+count+'"></label><label>Cada<select name="frequency"><option value="monthly">Mes</option><option value="biweekly">15 días</option><option value="weekly">Semana</option></select></label><label>Primer pago<input name="first" type="date" min="'+today+'" value="'+first+'"></label></div><div class="finance-plan-preview" data-plan-preview aria-live="polite"></div><p class="finance-form-error" role="alert" data-form-error hidden></p><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Guardar plan</button></div></form>'),f=d.querySelector('form');
    f.elements.frequency.value=found?found.plan.frequency:'monthly';
    var preview=f.querySelector('[data-plan-preview]'),err=f.querySelector('[data-form-error]');
    function plan(){return window.SmylPaymentPlan.schedule({totalCents:cents(batch.total_amount),downCents:cents(f.elements.down.value||0),count:f.elements.count.value,frequency:f.elements.frequency.value,firstDue:f.elements.first.value,today:today});}
    function paint(){var r=plan();err.hidden=true;if(!r.ok){preview.innerHTML='<p class="finance-plan-note">'+esc(r.error)+'</p>';return r;}preview.innerHTML='<ol class="finance-plan-list">'+r.items.map(function(i){return '<li><span>'+(i.n===0?'Anticipo':'Pago '+i.n+' de '+(r.items.length-(r.items[0].n===0?1:0)))+'</span><span>'+esc(shortDate(i.due_on))+'</span><strong>'+money(i.cents/100)+'</strong></li>';}).join('')+'</ol>';return r;}
    ['down','count','frequency','first'].forEach(function(name){f.elements[name].addEventListener('input',paint);f.elements[name].addEventListener('change',paint);});paint();
    f.onsubmit=async function(e){e.preventDefault();var r=paint();if(!r.ok){err.textContent=r.error;err.hidden=false;return;}
      try{await rpc('smyl_payment_plan_save',{p_batch_id:batch.id,p_count:Number(f.elements.count.value),p_frequency:f.elements.frequency.value,p_first_due:f.elements.first.value,p_down:Number(f.elements.down.value||0)});close();await reload('Plan de pagos guardado.');if(options.after==='account')openAccount(batch.patient_id);}catch(ex){err.textContent=message(ex);err.hidden=false;}};
  }
  async function deletePaymentPlan(batchId){var batch=state.proposalBatches.find(function(x){return x.id===batchId;});if(!batch||!state.canManage)return;
    if(!window.confirm('¿Quitar el plan de pagos de este tratamiento? Los cargos y pagos de la cuenta no cambian.'))return;
    try{await rpc('smyl_payment_plan_delete',{p_batch_id:batchId});close();await reload('Plan de pagos quitado.');openAccount(batch.patient_id);}catch(ex){notify(message(ex),'error');}}
  // Conceptos cargados de un lote de cotización, para planear sus citas (solo los que apuntan a un servicio del catálogo).
  function treatmentConcepts(batch){return state.charges.filter(function(c){return c.proposal_batch_id===batch.id&&c.status!=='voided'&&c.proposal_item_id&&c.proposal_id;}).map(function(c){return {item_id:c.proposal_item_id,proposal_id:c.proposal_id,service_id:c.service_id,label:c.concept};});}
  // Inicio de tratamiento guiado desde una cotización aceptada: cargos ✓ → anticipo → primera cita.
  // Cada paso abre el flujo existente (con sus permisos y confirmaciones); nada se cobra ni se agenda solo.
  function treatmentSteps(proposal,batch,already){
    var pid=proposal.patient_id,canSchedule=!!(window.SmylSchedule&&typeof window.SmylSchedule.forPatient==='function');
    // Anticipo que pidió la cotización (porcentaje de lo aceptado); el resto se cobra al realizar cada concepto.
    var downPct=Number(proposal&&proposal.document&&proposal.document.down_payment_pct)||0,downAmount=downPct>0?Math.round(Number(batch.total_amount||0)*downPct)/100:0;
    var d=dialog('<section class="finance-treatment-steps"><span>INICIAR TRATAMIENTO</span><h2>'+esc(proposal.patient_name||name(pid))+'</h2><p>'+(already?'Esta cotización ya tenía sus cargos.':'Cargos creados desde la cotización aceptada.')+' Sigue con el anticipo y la primera cita.</p><ol><li data-done="true"><b>✓</b><div><strong>Cargos en la cuenta</strong><small>'+(batch.charge_count||0)+' concepto(s) · '+money(batch.total_amount)+'</small></div></li><li><b>2</b><div><strong>Cobrar anticipo'+(downAmount>0?' · '+downPct+' % · '+money(downAmount):'')+'</strong><small>'+(downAmount>0?'Es lo que pidió la cotización. El resto se cobra al realizar cada concepto.':'Registra lo que deja hoy, o mándale un enlace para pagar con tarjeta o SPEI.')+'</small></div><div class="finance-treatment-step-actions"><button type="button" class="btn btn-primary" data-step-pay>Cobrar aquí</button>'+(onlinePayEnabled()?'<button type="button" class="btn btn-secondary" data-step-link>Mandar enlace de pago'+(downAmount>0?' · '+money(downAmount):'')+'</button>':'')+'</div></li>'+(state.canManage&&window.SmylPaymentPlan&&state.paymentPlansReady!==false?'<li><b>+</b><div><strong>Plan de pagos · opcional</strong><small>'+(planOf(batch)?'Ya tiene un plan: revísalo o cámbialo.':'Reparte el saldo en mensualidades con fechas, sin crear cargos nuevos.')+'</small></div><button type="button" class="btn btn-secondary" data-step-plan>'+(planOf(batch)?'Ver plan':'Armar plan')+'</button></li>':'')+(state.canSchedule&&window.SmylTreatmentScheduler&&treatmentConcepts(batch).length?'<li><b>+</b><div><strong>Planear las citas del tratamiento · opcional</strong><small>Propone una cita por cada concepto aceptado, con el primer hueco libre de cada dentista. Tú confirmas.</small></div><button type="button" class="btn btn-secondary" data-step-plan-visits>Planear citas</button></li>':'')+(canSchedule?'<li><b>3</b><div><strong>Agendar primera cita</strong><small>Abre Nueva cita con el paciente precargado.</small></div><button type="button" class="btn btn-secondary" data-step-schedule>Agendar</button></li>':'')+'</ol><div class="finance-treatment-actions"><button type="button" class="btn btn-secondary" data-step-account>Ver cuenta</button><button type="button" class="btn btn-secondary" data-close>Terminar</button></div></section>');
    var pay=d.querySelector('[data-step-pay]');if(pay){if(!state.canManage)pay.disabled=true;pay.onclick=function(){d.close();openPayment(pid,{mode:'balance',after:canSchedule?'schedule':'',amount:downAmount||0});};}
    // Enlace de pago de los cargos de esta cotización: por el anticipo que pidió la cotización o, sin anticipo, por el saldo de esos cargos (el servidor valida el monto).
    var lnk=d.querySelector('[data-step-link]');if(lnk){if(!state.canManage)lnk.disabled=true;lnk.onclick=function(){var ids=state.charges.filter(function(c){return c.proposal_batch_id===batch.id&&c.status!=='voided'&&balance(c)>0;}).map(function(c){return c.id;});if(!ids.length)return notify('Los cargos de esta cotización ya no tienen saldo pendiente.','error');openOnlineLink(pid,lnk,ids,downAmount>0?downAmount:0);};}
    var visitsBtn=d.querySelector('[data-step-plan-visits]');if(visitsBtn)visitsBtn.onclick=function(){d.close();window.SmylTreatmentScheduler.open({patientId:pid,patientName:proposal.patient_name||name(pid),branchId:batch.branch_id,concepts:treatmentConcepts(batch)});};
    var planBtn=d.querySelector('[data-step-plan]');if(planBtn)planBtn.onclick=function(){d.close();openPaymentPlan(batch.id,{after:'account'});};
    var sch=d.querySelector('[data-step-schedule]');if(sch)sch.onclick=function(){d.close();window.SmylSchedule.forPatient(pid);};
    d.querySelector('[data-step-account]').onclick=function(){d.close();openAccount(pid);};
  }
  // Conserva el recorrido «Crear cargos desde cotización aceptada», ahora limitado
  // en servidor a los conceptos aceptados de la decisión vigente.
  async function openProposalCharge(proposalId,patientId,options){options=options||{};
    if(!state.canManage)return notify('Tu rol no permite crear cargos.','error');
    var candidates=state.proposals.filter(function(p){return p.document&&p.document.schema===2&&(!patientId||p.patient_id===patientId);}),accepted=[];
    try{if(candidates.length)accepted=await q(window.sb.from('smyl_proposal_events').select('proposal_id,proposal_revision').eq('tenant_id',state.tenant).eq('event_type','accepted').in('proposal_id',candidates.map(function(p){return p.id;})));}catch(err){return notify('No se pudo comprobar la aceptación: '+message(err),'error');}
    var acceptedKeys=new Set((accepted||[]).map(function(e){return e.proposal_id+':'+e.proposal_revision;})),available=candidates.filter(function(p){var chosen=proposalAcceptedItems(p),acceptedValue=chosen&&chosen.reduce(function(sum,item){return sum+Number(item.unit_cents||0)*Number(item.quantity||0);},0);return acceptedKeys.has(p.id+':'+p.revision)||proposalBatch(p)||acceptedValue>0;}),selected=available.find(function(p){return p.id===proposalId;})||available.find(function(p){return !proposalBatch(p);})||available[0];
    if(!selected)return notify(proposalId?'La versión seleccionada todavía no tiene una aceptación registrada.':'No hay cotizaciones aceptadas pendientes de convertir.','error');
    var existing=proposalBatch(selected);if(existing&&options.guided&&existing.proposal_id===proposalId){treatmentSteps(selected,existing,true);return;}if(existing){state.tab='accounts';render();notify('Esta versión ya generó '+existing.charge_count+' cargo(s) por '+money(existing.total_amount)+'. No se duplicaron movimientos.','success');return;}
    var batchId=crypto.randomUUID(),idempotencyKey=crypto.randomUUID();
    function acceptedTotal(p){var items=proposalAcceptedItems(p);if(!items)return proposalTotal(p);return items.reduce(function(sum,item){return sum+Number(item.unit_cents||0)*Number(item.quantity||0);},0)/100;}
    var d=dialog('<form><h2>Crear cargos de lo aceptado</h2><p>Revisa los conceptos seleccionados por el paciente. Los pendientes y no aceptados no se cobrarán.</p><div class="finance-form-grid"><label class="wide">Cotización<select name="proposal" required>'+opts(available,function(p){return p.patient_name+' · versión '+p.revision+' · '+money(acceptedTotal(p));},selected.id)+'</select></label><label>Sucursal<select name="branch" required><option value="">Selecciona</option>'+opts(state.branches,'name',selected.branch_id||undefined)+'</select></label><label>Vencimiento<input name="due" type="date"></label><div class="wide finance-proposal-review" id="finance-proposal-review"></div><label class="wide finance-confirm"><input name="confirm" type="checkbox" required> Confirmo que estos conceptos fueron aceptados y deben registrarse en la cuenta del paciente.</label></div><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Crear cargos aceptados</button></div></form>'),f=d.querySelector('form');
    function preview(){selected=available.find(function(p){return p.id===f.elements.proposal.value;});var batch=proposalBatch(selected),decision=proposalDecision(selected),items=proposalAcceptedItems(selected)||(selected.document.items||[]);d.querySelector('#finance-proposal-review').innerHTML='<strong>'+esc(selected.patient_name)+'</strong><span>'+items.length+' concepto(s) aceptado(s) · '+money(acceptedTotal(selected))+'</span><ul>'+items.map(function(item){return '<li><span>'+esc(item.label)+'</span><strong>'+item.quantity+' × '+money(Number(item.unit_cents||0)/100)+'</strong></li>';}).join('')+'</ul>'+(decision?'<div class="finance-notice" data-tone="success"><span>Decisión por concepto verificada.</span></div>':'')+(batch?'<div class="finance-notice" data-tone="success"><span>Esta versión ya se convirtió; no se crearán duplicados.</span></div>':'')+'<div id="finance-sim-credit"></div>';f.querySelector('button[type=submit]').disabled=!!batch;if(!batch)simulationCredit(selected,items);}
    // Simulación cobrada y aún sin descontar: si la propuesta trae carillas, se ofrece descontarla (marcado por defecto).
    async function simulationCredit(proposal,acceptedItems){var box=d.querySelector('#finance-sim-credit');if(!box)return;var veneer=(acceptedItems||[]).some(function(item){return /carilla/i.test(String(item.label||'')+' '+String((item.service_snapshot&&item.service_snapshot.name)||''));});if(!veneer)return;var info;try{info=await rpc('smyl_patient_simulation_billing',{p_patient_id:proposal.patient_id});}catch(_){return;}if(!f.isConnected||selected!==proposal)return;var open=((info&&info.charges)||[]).filter(function(c){return !c.credited_charge_id;})[0];if(!open)return;box.innerHTML='<label class="finance-confirm"><input name="simcredit" type="checkbox" value="'+esc(open.charge_id)+'" checked> Descontar la simulación cobrada <strong>(−'+money(open.total)+')</strong> de las carillas</label>';}
    f.elements.proposal.onchange=function(){preview();if(selected&&selected.branch_id)f.elements.branch.value=selected.branch_id;};preview();
    f.onsubmit=async function(e){e.preventDefault();var x=new FormData(f),proposal=available.find(function(p){return p.id===x.get('proposal');});if(!proposal)return;try{var decision=proposalDecision(proposal),simCredit=x.get('simcredit'),args,rpcName;if(decision){args={p_batch_id:batchId,p_idempotency_key:idempotencyKey,p_decision_id:decision.id,p_branch_id:x.get('branch'),p_due_on:x.get('due')||null,p_simulation_charge_id:simCredit||null};rpcName='smyl_post_proposal_decision_charges_v1';}else{args={p_batch_id:batchId,p_idempotency_key:idempotencyKey,p_proposal_id:proposal.id,p_proposal_revision:proposal.revision,p_branch_id:x.get('branch'),p_due_on:x.get('due')||null};if(simCredit)args.p_simulation_charge_id=simCredit;rpcName=simCredit?'smyl_post_proposal_charges_v2':'smyl_post_proposal_charges';}var batch=await rpc(rpcName,args);if(Array.isArray(batch))batch=batch[0];close();state.tab='accounts';await reload((batch.charge_count||0)+' cargo(s) creados únicamente por los conceptos aceptados, por '+money(batch.total_amount)+'.');if(options.guided)treatmentSteps(proposal,batch,false);else openAccount(proposal.patient_id);}catch(err){notify(message(err),'error');}}
  }

  // Buscador de pacientes para las ventanas de Cobros: busca en el servidor (smyl_search_patients: nombre, apellido,
  // teléfono o correo, respetando permisos) y, si no está disponible, entre los pacientes ya cargados.
  function mountPatientPicker(f){var sel=f.querySelector('select[name="patient"]');if(!sel)return;var initial=sel.value,wrap=el('div','finance-patient-picker'),input=document.createElement('input'),hidden=document.createElement('input'),list=el('ul','finance-patient-results'),timer=null,active=-1,results=[];input.type='search';input.placeholder='Buscar por nombre, teléfono o correo';input.autocomplete='off';input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-expanded','false');hidden.type='hidden';hidden.name='patient';hidden.value=initial||'';list.setAttribute('role','listbox');list.hidden=true;if(initial)input.value=name(initial);wrap.append(input,hidden,list);sel.replaceWith(wrap);
    function label(p){return [p.nombre,p.apellido].filter(Boolean).join(' ')||'Paciente';}
    function show(rows,query){results=rows;active=-1;list.innerHTML=rows.length?rows.map(function(p,i){return '<li role="option" data-i="'+i+'"><strong>'+esc(label(p))+'</strong>'+(p.telefono||p.email?'<small>'+esc([p.telefono,p.email].filter(Boolean).join(' · '))+'</small>':'')+'</li>';}).join(''):'<li class="finance-patient-empty">'+(query.length<2?'Escribe al menos 2 letras o números.':'Sin coincidencias.')+'</li>';list.hidden=false;input.setAttribute('aria-expanded','true');list.querySelectorAll('[data-i]').forEach(function(li){li.onmousedown=function(ev){ev.preventDefault();pick(results[Number(li.dataset.i)]);};});}
    function pick(p){if(!p)return;if(!by(state.patients,p.id))state.patients.push({id:p.id,nombre:p.nombre,apellido:p.apellido});hidden.value=p.id;input.value=label(p);input.setCustomValidity('');list.hidden=true;input.setAttribute('aria-expanded','false');hidden.dispatchEvent(new Event('change',{bubbles:true}));}
    function local(query){var t=query.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,''),digits=query.replace(/\D/g,'');return state.patients.filter(function(p){var hay=[p.nombre,p.apellido].join(' ').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');return hay.indexOf(t)!==-1||(digits.length>=3&&String(p.telefono||'').replace(/\D/g,'').indexOf(digits)!==-1);}).slice(0,8);}
    async function search(query){if(query.length<2){show([],query);return;}var rows=null;try{rows=await q(window.sb.rpc('smyl_search_patients',{p_tenant_id:state.tenant,p_query:query,p_limit:8}));}catch(e){rows=null;}if(input.value.trim()!==query)return;show(Array.isArray(rows)?rows:local(query),query);}
    input.addEventListener('input',function(){if(hidden.value){hidden.value='';hidden.dispatchEvent(new Event('change',{bubbles:true}));}clearTimeout(timer);var query=input.value.trim();timer=setTimeout(function(){search(query);},200);});
    input.addEventListener('keydown',function(ev){var items=list.querySelectorAll('[data-i]');if(ev.key==='ArrowDown'||ev.key==='ArrowUp'){if(!items.length)return;ev.preventDefault();active=(active+(ev.key==='ArrowDown'?1:-1)+items.length)%items.length;items.forEach(function(li,i){li.setAttribute('aria-selected',String(i===active));});}else if(ev.key==='Enter'&&!list.hidden&&results.length){ev.preventDefault();pick(results[active<0?0:active]);}else if(ev.key==='Escape'&&!list.hidden){ev.preventDefault();ev.stopPropagation();list.hidden=true;input.setAttribute('aria-expanded','false');}});
    input.addEventListener('blur',function(){setTimeout(function(){list.hidden=true;input.setAttribute('aria-expanded','false');},120);});
    f.addEventListener('submit',function(ev){if(!hidden.value){ev.preventDefault();ev.stopImmediatePropagation();input.setCustomValidity('Elige al paciente de la lista.');input.reportValidity();}},true);}
  // Cobros cargaba sólo los primeros 500 pacientes: los que tenían cargos o pagos fuera de ese grupo no aparecían en las cuentas.
  async function ensurePatientNames(){var have={},missing={};state.patients.forEach(function(p){have[p.id]=1;});[state.charges,state.payments,state.appointments,state.visitAppointments,state.proposals,state.fiscal].forEach(function(rows){(rows||[]).forEach(function(r){if(r&&r.patient_id&&!have[r.patient_id])missing[r.patient_id]=1;});});var ids=Object.keys(missing);for(var i=0;i<ids.length;i+=100){try{var rows=await q(window.sb.from('camila_pacientes').select('id,nombre,apellido').eq('tenant_id',state.tenant).in('id',ids.slice(i,i+100)));(rows||[]).forEach(function(p){if(!have[p.id]){have[p.id]=1;state.patients.push(p);}});}catch(e){}}}
  // «Registrar cargo»: quién → qué se cobra → detalles. El total se ve en vivo y el IVA sigue la política fiscal del servicio
  // (el servidor lo vuelve a calcular). Un cargo con servicio revisado queda listo para facturar; uno con concepto libre no.
  function chargeTaxLabel(s){if(!s)return '';if(s.tax_treatment==='exempt')return 'IVA exento (servicio dental)';if(s.tax_treatment==='non_object')return 'No objeto de IVA';if(s.tax_treatment==='rate'&&s.tax_rate!=null)return 'IVA '+Math.round(Number(s.tax_rate)*100)+'%';return '';}
  function chargeInvoiceable(s){return !!(s&&s.fiscal_status==='reviewed'&&s.sat_product_service_code&&s.tax_treatment&&s.tax_treatment!=='pending');}
  function isoDay(offset){var d=new Date();d.setDate(d.getDate()+offset);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
  function chargeNum(v){var t=String(v==null?'':v).replace(/[$\s,]/g,'');return t===''?0:Number(t);}
  function chargeMath(f,service){var q=chargeNum(f.elements.quantity.value),p=chargeNum(f.elements.price.value),gross=Math.round(q*p*100)/100,dv=chargeNum(f.elements.discount.value),pct=f.elements.discountMode.value==='pct',disc=Math.round((pct?gross*dv/100:dv)*100)/100,base=Math.round((gross-disc)*100)/100,tax=0,auto=!!(service&&(service.tax_treatment==='exempt'||service.tax_treatment==='non_object'||(service.tax_treatment==='rate'&&service.tax_rate!=null)));if(auto)tax=service.tax_treatment==='rate'?Math.round(base*Number(service.tax_rate)*100)/100:0;else if(!service&&f.elements.addIva.checked)tax=Math.round(base*0.16*100)/100;return {q:q,p:p,gross:gross,disc:disc,base:base,tax:tax,total:Math.round((base+tax)*100)/100,autoTax:auto};}
  function openCharge(patientId,options){options=options||{};var branches=state.branches,defaultBranch=pickBranch(),mine=myBranchId(),d=dialog('<form class="finance-charge-form" novalidate><h2>Registrar cargo</h2><p>Queda en la cuenta del paciente. Si te equivocas, se cancela con un movimiento visible: nunca se edita en silencio.</p>'
    +'<div class="finance-form-grid"><label class="wide">Paciente<select name="patient" required><option value="">Selecciona</option>'+opts(state.patients,function(p){return name(p.id);},patientId)+'</select></label>'
    +'<h3 class="wide finance-form-section">¿Qué se cobra?</h3>'
    +'<label class="wide">Servicio<select name="service"><option value="">Otro concepto (sin servicio del catálogo)</option>'+state.services.map(function(s){return '<option value="'+s.id+'">'+esc(s.name)+'</option>';}).join('')+'</select></label>'
    +'<label class="wide" data-concept-wrap><span data-concept-label>Concepto</span><input name="concept" maxlength="240" required placeholder="Consulta, profilaxis, restauración…"></label>'
    +'<label><span class="smyl-field-label">Cantidad</span><input name="quantity" type="number" min="1" step="1" value="1" required inputmode="numeric"></label>'
    +'<label><span class="smyl-field-label">Precio unitario</span><span class="finance-money-input"><span>$</span><input name="price" type="text" inputmode="decimal" required placeholder="0.00" autocomplete="off"></span><small data-price-hint></small></label>'
    +'<button type="button" class="finance-link-action finance-discount-link" data-show-discount>Agregar descuento</button><label data-discount-wrap hidden>Descuento<span class="finance-discount-input"><input name="discount" type="text" inputmode="decimal" value="0" autocomplete="off"><select name="discountMode" aria-label="Tipo de descuento"><option value="amount">$</option><option value="pct">%</option></select></span></label>'
    +'<label class="wide finance-inline-check finance-free-iva" data-iva-wrap hidden><input type="checkbox" name="addIva"> Este concepto lleva IVA 16%</label>'
    +'<h3 class="wide finance-form-section">Detalles</h3>'
    +'<label data-appointment-wrap hidden>Cita<select name="appointment"><option value="">Sin vincular</option></select></label>'
    +'<p class="wide finance-material-note" data-charge-material hidden></p>'
    +'<label data-branch-wrap'+(branches.length<=1||mine?' hidden':'')+'>Sucursal<select name="branch">'+(branches.length?'':'<option value="">Sin sucursal</option>')+opts(branches,'name',defaultBranch)+'</select></label>'
    +(mine?'<p class="wide finance-branch-note" data-branch-note>Se registra en <strong>'+esc((by(branches,mine)||{}).name||'tu sucursal')+'</strong>.</p>':'')
    +'<div class="wide finance-due"><span>Vence</span><div class="finance-due-chips" role="group" aria-label="Vencimiento"><button type="button" data-due="0">Hoy</button><button type="button" data-due="15">15 días</button><button type="button" data-due="30">30 días</button><button type="button" data-due="none">Sin fecha</button><button type="button" data-due="custom">Otra fecha</button><input name="due" type="date" aria-label="Fecha de vencimiento" hidden></div><small data-due-help></small></div>'
    +'</div><section class="finance-charge-summary" aria-live="polite"><div><span>Subtotal</span><b data-sum="gross"></b></div><div><span>Descuento</span><b data-sum="disc"></b></div><div><span>IVA</span><b data-sum="tax"></b></div><div class="finance-charge-total"><span>Total a cobrar</span><b data-sum="total"></b></div><p data-invoice-status></p></section>'
    +'<p class="finance-form-error" role="alert" data-form-error hidden></p>'
    +'<div class="finance-actions"><div class="finance-actions-total" aria-live="polite"><span>Total a cobrar</span><b data-sum="total-foot"></b></div><button type="button" data-close>Cancelar</button><button type="submit" data-mode="charge">Guardar sin cobrar</button><button class="btn btn-primary" type="submit" data-mode="pay">Guardar y continuar al pago</button></div></form>'),f=d.querySelector('form'),mode=options.mode==='charge'?'charge':'pay';mountPatientPicker(f);
    function service(){return by(state.services,f.elements.service.value)||null;}
    function money2(v){return money(v);}
    function fillAppointments(){var pid=f.elements.patient.value,keep=f.elements.appointment.value,today=isoDay(0),list=allAppointments().filter(function(a){return a.patient_id===pid&&a.status!=='cancelled';}).slice(0,20);f.querySelector('[data-appointment-wrap]').hidden=!list.length;f.elements.appointment.innerHTML='<option value="">Sin vincular</option>'+list.map(function(a){return '<option value="'+a.id+'">'+esc(date(a.starts_at,true))+(String(a.starts_at).slice(0,10)===today?' · hoy':'')+'</option>';}).join('');var todays=list.find(function(a){return String(a.starts_at).slice(0,10)===today;});var want=options.appointmentId&&list.some(function(a){return a.id===options.appointmentId;})?options.appointmentId:'';if(want){f.elements.appointment.value=want;applyAppointment();options.appointmentId=null;}else if(keep&&list.some(function(a){return a.id===keep;}))f.elements.appointment.value=keep;else if(todays){f.elements.appointment.value=todays.id;applyAppointment();}}
    async function showChargeMaterial(){var n=f.querySelector('[data-charge-material]'),a=allAppointments().find(function(x){return x.id===f.elements.appointment.value;}),inv=window.SmylInventory;if(!n)return;n.hidden=true;n.innerHTML='';if(!a||!inv||!inv.consumptionDetail)return;var d=await inv.consumptionDetail(a.id);if(f.elements.appointment.value!==a.id)return;if(d.state==='done'){n.innerHTML='<b>Material usado en esta cita</b> (interno, no se cobra aparte): '+materialLine(d)+materialCost(d);n.hidden=false;return;}var r=(await inv.consumptionBatch([a]))[a.id];if(f.elements.appointment.value!==a.id)return;if(r&&r.state==='pending'){n.innerHTML='<b>Falta registrar el material de esta cita.</b> '+(r.canRegister?'Puedes cobrar y registrarlo después desde Inventario.':'Lo registra quien atendió.');n.hidden=false;}}
    // Con un servicio elegido, «Concepto» pasa a ser un detalle opcional (el nombre del servicio ya lo dice); sin servicio, es el concepto del cargo.
    function syncConcept(){var s=service(),label=f.querySelector('[data-concept-label]'),input=f.elements.concept;if(s){label.textContent='Detalle (opcional)';input.required=false;input.placeholder='Ej. pieza 14, sesión 2';}else{label.textContent='Concepto';input.required=true;input.placeholder='Consulta, profilaxis, restauración…';}}
    // El precio sigue a la sucursal del cargo, salvo que la persona ya lo haya escrito a mano.
    function repriceForBranch(){var s=service();if(!s||priceTouched)return;var listed=priceFor(s,f.elements.branch.value);if(listed!=null){f.elements.price.value=Number(listed).toFixed(2);update();}}
    // La sucursal del cargo es la de mi consultorio; si se liga una cita de otra sucursal, el cargo sigue a la cita (la nota lo dice) y, al quitarla, vuelve a la mía.
    function applyAppointment(){var a=allAppointments().find(function(x){return x.id===f.elements.appointment.value;});if(!a){if(mine&&f.elements.branch.value!==defaultBranch){f.elements.branch.value=defaultBranch;repriceForBranch();}update();return;}if(a.branch_id){f.elements.branch.value=a.branch_id;repriceForBranch();}if(a.service_id&&by(state.services,a.service_id)&&!f.elements.service.value){f.elements.service.value=a.service_id;applyService();}}
    function applyService(){var s=service();priceTouched=false;if(s){f.elements.concept.value='';var listed=priceFor(s,f.elements.branch.value);if(listed!=null)f.elements.price.value=Number(listed).toFixed(2);}syncConcept();update();}
    var priceTouched=false;f.elements.price.addEventListener('input',function(e){if(e.isTrusted)priceTouched=true;});
    f.elements.branch.addEventListener('change',repriceForBranch);
    function setDue(v){f.querySelectorAll('[data-due]').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.due===v));});if(v==='custom'){f.elements.due.hidden=false;f.elements.due.focus();update();return;}f.elements.due.hidden=true;f.elements.due.value=v==='none'?'':isoDay(Number(v));update();}
    function update(){var s=service(),m=chargeMath(f,s),ivaWrap=f.querySelector('[data-iva-wrap]');ivaWrap.hidden=!!s;var taxRow=f.querySelector('[data-sum="tax"]').parentNode;taxRow.hidden=!(m.tax>0);
      f.querySelector('[data-sum="gross"]').textContent=money2(m.gross);f.querySelector('[data-sum="disc"]').textContent=m.disc?'− '+money2(m.disc):money2(0);f.querySelector('[data-sum="tax"]').textContent=money2(m.tax);f.querySelector('[data-sum="total"]').textContent=money2(m.total);f.querySelector('[data-sum="total-foot"]').textContent=money2(m.total);
      var inv=f.querySelector('[data-invoice-status]');inv.dataset.tone=chargeInvoiceable(s)?'ok':'warn';inv.textContent=chargeInvoiceable(s)?'Facturable: el servicio tiene clave SAT y política de IVA revisadas.':s?'Se puede cobrar, pero aún no facturar: completa los datos fiscales de este servicio en Servicios y plantillas.':'Se puede cobrar, pero no facturar: los conceptos libres no llevan clave SAT. Elige un servicio del catálogo si el paciente pedirá factura.';
      var bn=f.querySelector('[data-branch-note]');if(bn){var cur=by(branches,f.elements.branch.value);bn.innerHTML='Se registra en <strong>'+esc(cur?cur.name:'tu sucursal')+'</strong>'+(mine&&f.elements.branch.value!==mine?' (la sucursal de la cita)':'')+'.';}
      var hint=f.querySelector('[data-price-hint]'),listedPrice=s?priceFor(s,f.elements.branch.value):null,branchRow=by(branches,f.elements.branch.value);hint.textContent=s&&listedPrice!=null?'Precio de lista'+(branchRow?' de '+branchRow.name:'')+': '+money(listedPrice):'';
      var help=f.querySelector('[data-due-help]');help.textContent=f.elements.due.value?'Si no se paga para esa fecha, aparecerá en «Por cobrar» → «Vencidas».':'Sin fecha: nunca aparecerá como vencido ni en «Vencidas».';}
    function fail(text){var e=f.querySelector('[data-form-error]');e.textContent=text;e.hidden=!text;}
    f.elements.patient.onchange=function(){fillAppointments();showChargeMaterial();};f.elements.appointment.onchange=function(){applyAppointment();showChargeMaterial();};f.elements.service.onchange=applyService;
    ['quantity','price','discount','discountMode','addIva'].forEach(function(k){f.elements[k].addEventListener('input',update);f.elements[k].addEventListener('change',update);});
    f.querySelectorAll('[data-due]').forEach(function(b){b.onclick=function(){setDue(b.dataset.due);};});f.elements.due.addEventListener('input',function(){f.querySelectorAll('[data-due]').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.due==='custom'));});update();});
    var showDiscount=f.querySelector('[data-show-discount]');showDiscount.onclick=function(){f.querySelector('[data-discount-wrap]').hidden=false;showDiscount.hidden=true;f.elements.discount.focus();};
    f.querySelectorAll('button[type="submit"]').forEach(function(b){b.addEventListener('click',function(){mode=b.dataset.mode;});});
    fillAppointments();showChargeMaterial();setDue(options.due==null?'0':String(options.due));syncConcept();update();
    if(options.noShow){var nsApp=allAppointments().find(function(x){return x.id===f.elements.appointment.value;});f.elements.service.value='';f.elements.concept.value='Inasistencia a cita'+(nsApp?' del '+new Intl.DateTimeFormat('es-MX',{day:'numeric',month:'short'}).format(new Date(nsApp.starts_at)):'');f.elements.price.value=Number(state.noShowFee).toFixed(2);update();}
    f.onsubmit=async function(e){e.preventDefault();fail('');var s=service(),m=chargeMath(f,s),pid=f.elements.patient.value,typed=f.elements.concept.value.trim(),concept=(s?s.name+(typed?' · '+typed:''):typed).slice(0,240);
      if(!pid)return fail('Elige al paciente.');if(concept.length<2)return fail('Escribe el concepto del cargo.');if(!(m.q>0))return fail('La cantidad debe ser mayor que cero.');if(!(m.p>=0)||f.elements.price.value.trim()==='')return fail('Escribe el precio unitario.');if(m.disc<0)return fail('El descuento no puede ser negativo.');if(m.disc>=m.gross)return fail('El descuento no puede ser igual o mayor que el importe.');if(!(m.total>0))return fail('El total debe ser mayor que cero.');
      var chargeAttempt=attemptOpen('charge',attemptFingerprint([pid,f.elements.branch.value,f.elements.appointment.value,s?s.id:'',concept,m.q,m.p,m.disc,m.autoTax?0:m.tax,f.elements.due.value]));try{var charge=await rpc('smyl_post_charge',{p_id:chargeAttempt.id,p_idempotency_key:chargeAttempt.key,p_patient_id:pid,p_branch_id:f.elements.branch.value||null,p_appointment_id:f.elements.appointment.value||null,p_service_id:s?s.id:null,p_proposal_id:null,p_concept:concept,p_quantity:m.q,p_unit_price:m.p,p_discount_amount:m.disc,p_tax_amount:m.autoTax?0:m.tax,p_due_on:f.elements.due.value||null});if(Array.isArray(charge))charge=charge[0];attemptClose('charge');close();var fromVisit=Boolean(f.elements.appointment.value),chargeText='Cargo registrado por '+money((charge&&charge.total_amount)||m.total)+'.';if(fromVisit){await reload();notifyNextVisit(chargeText);}else await reload(chargeText);if(mode==='pay'&&state.canManage)openPayment(pid,{chargeId:charge&&charge.id||chargeAttempt.id});}catch(err){if(isDefiniteError(err))attemptClose('charge');fail(isDefiniteError(err)?message(err):'No recibimos respuesta del servidor. Revisa tu conexión y vuelve a pulsar el botón para guardar: no se duplicará el cargo.');}};}
  var PAYMENT_METHODS={cash:'Efectivo',card:'Tarjeta',transfer:'Transferencia',check:'Cheque',other:'Otro'};
  function paymentReference(form){var m=form.elements.method.value,v=function(n){var field=form.elements[n];return field&&typeof field.value==='string'?field.value.trim():'';},bank=function(){var field=form.querySelector('[data-method-fields="'+m+'"] input[name="bank"]');return field?field.value.trim():'';},parts=[];if(m==='card'){if(v('terminal'))parts.push('Terminal '+v('terminal'));if(v('cardLast4'))parts.push('•••• '+v('cardLast4'));if(v('authorization'))parts.push('Aut. '+v('authorization'));}else if(m==='transfer'){if(bank())parts.push(bank());if(v('transferFolio'))parts.push('Folio '+v('transferFolio'));}else if(m==='check'){if(bank())parts.push(bank());if(v('checkNumber'))parts.push('Cheque '+v('checkNumber'));}else if(m==='other'&&v('otherDetail'))parts.push(v('otherDetail'));return parts.join(' · ').slice(0,180);}
  /* Aviso «Abrir caja» dentro del cobro: si quien cobra no tiene caja abierta en la sucursal elegida, se avisa y se puede abrir ahí mismo, sin perder lo capturado. */
  function cashBanner(form){
    var host=form.querySelector('[data-cash-banner]');
    if(!host){host=document.createElement('div');host.setAttribute('data-cash-banner','');host.className='finance-cash-banner';host.setAttribute('role','alert');var main=form.querySelector('.finance-payment-main');if(main)main.prepend(host);else form.prepend(host);}
    var branch=form.elements.branch&&form.elements.branch.value;
    if(!branch||cashSessionFor(branch)){host.hidden=true;host.replaceChildren();delete host.dataset.branch;return;}
    host.hidden=false;
    if(host.dataset.branch===branch&&host.firstChild)return;
    host.dataset.branch=branch;
    var mark=document.createElement('i');mark.setAttribute('aria-hidden','true');mark.textContent='!';
    var copy=document.createElement('div');
    var title=document.createElement('strong');title.textContent='La caja de esta sucursal está cerrada';
    var note=document.createElement('p');note.textContent=state.canCash?'Ábrela para poder cobrar en efectivo, tarjeta, transferencia, cheque o enlace de pago.':'Tu rol no permite abrir caja. Pide a quien tenga el permiso que la abra para poder cobrar.';
    copy.append(title,note);
    host.replaceChildren(mark,copy);
    if(!state.canCash)return;
    var row=document.createElement('div');row.className='finance-cash-banner-open';
    var label=document.createElement('label');label.append(document.createTextNode('Fondo inicial'));
    var input=document.createElement('input');input.type='number';input.min='0';input.step='0.01';input.inputMode='decimal';input.value='0';input.setAttribute('aria-label','Fondo inicial de la caja');label.append(input);
    var button=document.createElement('button');button.type='button';button.className='btn btn-primary';button.textContent='Abrir caja';
    var status=document.createElement('span');status.className='finance-cash-banner-status';status.setAttribute('role','status');
    button.onclick=async function(){
      var amount=Number(input.value);if(!(amount>=0)){status.textContent='Escribe el fondo inicial (puede ser 0).';return;}
      button.disabled=true;button.textContent='Abriendo…';status.textContent='';
      try{
        var res=await rpc('smyl_open_cash_session',{p_id:crypto.randomUUID(),p_branch_id:branch,p_opening_cash:amount});
        var row=Array.isArray(res)?res[0]:res;
        if(row&&row.id&&!state.sessions.some(function(x){return x.id===row.id;}))state.sessions.push(row);
        else if(!cashSessionFor(branch))state.sessions.push({id:crypto.randomUUID(),tenant_id:state.tenant,branch_id:branch,status:'open',opened_by:state.actor,opened_at:new Date().toISOString(),opening_cash:amount});
        host.hidden=true;host.replaceChildren();delete host.dataset.branch;
        renderPaymentCheck(form);
      }catch(err){button.disabled=false;button.textContent='Abrir caja';status.textContent=message(err);}
    };
    row.append(label,button,status);host.append(row);
  }
  function cashSessionFor(branchId){return state.sessions.find(function(s){return s.status==='open'&&s.opened_by===state.actor&&s.branch_id===branchId;})||null;}
  function paymentSnapshot(form){var x=new FormData(form),amount=Number(x.get('amount')||0),method=x.get('method'),rows=Array.from(form.querySelectorAll('[data-payment-charge]')),allocations=[],selectedDue=0,applied=0,issues=[];rows.forEach(function(row){var box=row.querySelector('input[name=charge]'),c=box&&by(state.charges,box.value),field=row.querySelector('[data-allocation]'),value=Number(field&&field.value||0),due=c?balance(c):0;if(!box||!box.checked||!c)return;selectedDue+=due;if(value<0||value>due)issues.push('Revisa el importe aplicado a '+c.concept+'.');if(value>0){allocations.push({charge_id:c.id,amount:Math.round(value*100)/100});applied+=value;}});applied=Math.round(applied*100)/100;var credit=Math.max(0,Math.round((amount-applied)*100)/100),session=state.sessions.find(function(s){return s.status==='open'&&s.opened_by===state.actor&&s.branch_id===x.get('branch');}),cash=method==='cash',reference=paymentReference(form),received=Number(x.get('cashReceived')||0),last4=String(x.get('cardLast4')||'').trim();if(!x.get('patient'))issues.push('Selecciona al paciente.');if(!x.get('branch'))issues.push('Selecciona la sucursal.');if(!(amount>0))issues.push('Captura un importe mayor que cero.');if(applied>amount)issues.push('La aplicación no puede superar el pago recibido.');if(!session)issues.push('Abre una caja para esta sucursal antes de cobrar.');if(cash&&received&&received<amount)issues.push('El efectivo recibido es menor que el importe del pago.');if(method==='card'&&last4&&!/^\d{4}$/.test(last4))issues.push('Escribe únicamente los últimos 4 dígitos de la tarjeta.');if(['card','transfer','check'].includes(method)&&!reference)issues.push('Agrega la referencia del pago para poder rastrearlo.');return {amount:amount,method:method,selectedDue:selectedDue,applied:applied,credit:credit,session:session,cash:cash,received:received,change:cash&&received>amount?Math.round((received-amount)*100)/100:0,reference:reference,allocations:allocations,issues:issues};}
  // Cobro con enlace (Openpay vía LANA): se cobran los cargos marcados por su saldo completo; el monto lo fija el servidor.
  function onlineSelection(form){var ids=[],total=0;form.querySelectorAll('input[name=charge]:checked').forEach(function(box){var c=by(state.charges,box.value);if(c&&balance(c)>0){ids.push(c.id);total+=balance(c);}});return {ids:ids,total:Math.round(total*100)/100};}
  function renderOnlineCheck(form){var host=form.querySelector('[data-payment-check]'),sel=onlineSelection(form),issues=[];if(!form.elements.patient.value)issues.push('Selecciona al paciente.');else if(!sel.ids.length)issues.push('Marca los cargos que quieres cobrar con el enlace.');else if(sel.total<10)issues.push('El monto mínimo para cobrar en línea es $10.');if(!issues.length&&!cashSessionFor(form.elements.branch.value))issues.push('Abre una caja para esta sucursal antes de cobrar en línea.');form.elements.amount.value=sel.total?sel.total.toFixed(2):'';host.dataset.ready=String(!issues.length);host.innerHTML='<div class="finance-payment-ready"><span>'+(issues.length?'Revisa antes de generar':'Listo para generar el enlace')+'</span><strong>'+money(sel.total)+' · Enlace de pago</strong><i>'+(issues.length?'!':'✓')+'</i></div><div class="finance-payment-totals"><div><span>Cargos</span><strong>'+sel.ids.length+'</strong></div><div><span>A cobrar</span><strong>'+money(sel.total)+'</strong></div></div>'+(issues.length?'<ul>'+issues.map(function(i){return '<li>'+esc(i)+'</li>';}).join('')+'</ul>':'<p>No se registra ningún pago todavía: se registra solo cuando el paciente pague.</p>');var submit=form.querySelector('[data-payment-submit]');if(submit)submit.disabled=!!issues.length;}
  function renderPaymentCheck(form){cashBanner(form);if(form.elements.method.value==='online')return renderOnlineCheck(form);var host=form.querySelector('[data-payment-check]'),s=paymentSnapshot(form);form.elements.reference.value=s.reference;host.dataset.ready=String(s.amount>0&&!s.issues.length);host.innerHTML='<div class="finance-payment-ready"><span>'+(s.issues.length?'Revisa antes de registrar':'Listo para registrar')+'</span><strong>'+money(s.amount)+' · '+esc(PAYMENT_METHODS[s.method]||s.method)+'</strong><i>'+(s.issues.length?'!':'✓')+'</i></div><div class="finance-payment-totals"><div><span>Se aplicará</span><strong>'+money(s.applied)+'</strong></div><div><span>Saldo a favor</span><strong>'+money(s.credit)+'</strong></div>'+(s.cash&&s.received?'<div><span>Cambio</span><strong>'+money(s.change)+'</strong></div>':'')+'</div>'+(s.credit>0&&form.querySelector('input[name=charge]:not(:checked)')?'<p class="finance-payment-surplus"><b>Sobran '+money(s.credit)+'.</b> Quedarán como saldo a favor porque hay cargos sin marcar. Márcalos si quieres aplicarlos.</p>':'')+(s.issues.length?'<ul>'+s.issues.map(function(i){return '<li>'+esc(i)+'</li>';}).join(''):'<p>El movimiento y el recibo interno se guardarán juntos. Podrás preparar la factura después.</p>');var submit=form.querySelector('[data-payment-submit]');if(submit)submit.disabled=!!s.issues.length;}
  function paymentPatientCard(form){var id=form.elements.patient.value,host=form.querySelector('[data-payment-patient]');if(!id){host.innerHTML='';return;}var s=accountSnapshot(id),last=state.payments.filter(function(p){return p.patient_id===id;}).sort(function(a,b){return new Date(b.paid_at)-new Date(a.paid_at);})[0];host.innerHTML='<div class="finance-payment-person"><span>'+esc(name(id).split(/\s+/).map(function(x){return x[0]||'';}).slice(0,2).join('').toUpperCase())+'</span><div><small>CUENTA DEL PACIENTE</small><strong>'+esc(name(id))+'</strong><p>'+(last?'Último pago '+date(last.paid_at):'Sin pagos anteriores')+'</p></div></div><dl><div><dt>Pendiente</dt><dd>'+money(s.due)+'</dd></div><div><dt>Vencido</dt><dd>'+money(s.overdueCents/100)+'</dd></div><div><dt>A favor</dt><dd>'+money(s.credit)+'</dd></div></dl>'+(s.creditCents>0&&s.dueCents>0&&state.canManage?'<div class="finance-credit-offer"><p>Tiene '+money(s.credit)+' a favor: puedes usarlo para pagar sus cargos sin cobrar de nuevo.</p><button type="button" class="btn btn-secondary" data-use-credit>Usar saldo a favor</button></div>':'');
    // Un solo cargo pendiente: se abre directo la ventana para aplicarlo; con varios, la cuenta del paciente para elegir a cuál.
    var use=host.querySelector('[data-use-credit]');if(use)use.onclick=function(){var open=(acctIndex().byPatient.get(id)||[]).filter(function(c){return c.status!=='voided'&&balanceCents(c)>0;});close();if(open.length===1)openApplyCredit(open[0]);else openAccount(id);};}
  function paymentMethodFields(form){var method=form.elements.method.value,submit=form.querySelector('[data-payment-submit]');if(submit)submit.textContent=method==='online'?'Generar enlace de pago':(submit.dataset.label||'Cobrar');form.elements.amount.readOnly=method==='online';form.querySelectorAll('[data-method-fields]').forEach(function(x){x.hidden=x.dataset.methodFields!==method;});form.querySelectorAll('[data-method]').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.method===method));});renderPaymentCheck(form);}
  function financeGuideIcon(type){var paths={balance:'<path d="M4 7.5h16v11H4z"/><path d="M4 10.5h16M8 15h4"/>',service:'<path d="M12 5v14M5 12h14"/>',proposal:'<path d="M7 3.5h7l4 4V20H7z"/><path d="M14 3.5V8h4M9.5 12h6M9.5 15h5"/>',advance:'<path d="M4 8h16v11H4z"/><path d="M12 3v10M8.5 6.5 12 3l3.5 3.5"/>'};return '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">'+paths[type]+'</svg>';}
  function openGuidedCollection(patientId){
    var d=dialog('<form class="finance-collection-guide" novalidate><header><div class="finance-guide-heading"><h2>Cobrar</h2></div><button type="button" data-close aria-label="Cerrar">×</button></header><div class="finance-guide-body"><label class="finance-guide-patient"><div><strong>¿A quién le cobras?</strong><small>Busca por nombre, teléfono o correo.</small></div><select name="patient" required><option value="">Selecciona</option>'+opts(state.patients,function(p){return name(p.id);},patientId)+'</select></label><section data-guide-account aria-live="polite"></section><section class="finance-guide-choice" hidden><div class="finance-guide-title"><div><strong>¿Qué quieres hacer?</strong></div></div><div data-guide-suggested></div><div class="finance-guide-more" data-guide-more-title hidden>Otras opciones</div><div data-guide-paths></div><div class="finance-guide-more" data-guide-off-title hidden>No disponible ahora</div><div data-guide-unavailable></div></section></div><footer><p>Revisarás el movimiento antes de guardarlo.</p><button type="button" data-close>Cancelar</button></footer></form>'),
      f=d.querySelector('form'),
      account=f.querySelector('[data-guide-account]'),
      choice=f.querySelector('.finance-guide-choice'),
      patientStep=f.querySelector('.finance-guide-patient'),
      suggested=f.querySelector('[data-guide-suggested]'),
      paths=f.querySelector('[data-guide-paths]'),
      unavailable=f.querySelector('[data-guide-unavailable]'),
      moreTitle=f.querySelector('[data-guide-more-title]'),
      offTitle=f.querySelector('[data-guide-off-title]');
    mountPatientPicker(f);
    function shortDay(v){return new Intl.DateTimeFormat('es-MX',{day:'numeric',month:'short'}).format(new Date(v));}
    // Una opción del cobro guiado: icono, título, dato útil y, si la sugerimos, insignia e importe.
    function option(kind,title,detail,extra){extra=extra||{};return '<button type="button" data-guide-path="'+kind+'"'+(extra.disabled?' disabled':'')+(extra.suggested?' class="is-suggested"':'')+'><span class="finance-guide-route-icon">'+financeGuideIcon(kind)+'</span><span class="finance-guide-route-copy"><strong>'+title+(extra.suggested?'<em class="finance-guide-badge">Sugerido</em>':'')+'</strong><small>'+detail+'</small></span>'+(extra.meta?'<span class="finance-guide-route-meta">'+extra.meta+'</span>':'')+'</button>';}
    function paint(){
      var id=f.elements.patient.value;
      if(!id){
        patientStep.hidden=false;
        choice.hidden=true;
        account.innerHTML='';
        suggested.innerHTML='';paths.innerHTML='';unavailable.innerHTML='';
        return;
      }
      var s=accountSnapshot(id),
        overdue=s.overdueCents/100,
        today=isoDay(0),
        appointment=state.appointments.find(function(a){return a.patient_id===id&&a.status!=='cancelled'&&String(a.starts_at).slice(0,10)===today;}),
        service=appointment&&appointment.service_id?by(state.services,appointment.service_id):null,
        lastPayment=state.payments.find(function(x){return x.patient_id===id;}),
        pending=state.proposals.filter(function(x){return x.patient_id===id&&!proposalBatch(x);}),
        pendingTotal=pending.reduce(function(n,x){return n+proposalTotal(x);},0),
        session=state.sessions.find(function(x){return x.status==='open'&&x.opened_by===state.actor;}),
        initials=name(id).split(/\s+/).map(function(x){return x[0]||'';}).slice(0,2).join('').toUpperCase(),
        accountTone=s.overdue.length?'danger':s.due>0?'due':'paid',
        accountLabel=s.overdue.length?'Con vencido':s.due>0?'Con saldo':s.credit>0?'Saldo a favor':'Al corriente',
        pick=s.due>0?'balance':appointment?'service':'';
      patientStep.hidden=true;
      choice.hidden=false;
      account.innerHTML='<article class="finance-guide-account"><span class="finance-guide-avatar">'+esc(initials)+'</span><div class="finance-guide-identity"><strong>'+esc(name(id))+'</strong>'+(appointment?'<p>Cita hoy · '+esc(new Intl.DateTimeFormat('es-MX',{timeStyle:'short'}).format(new Date(appointment.starts_at)))+(service?' · '+esc(service.name):'')+'</p>':'')+'</div><div class="finance-guide-status"><span class="finance-guide-chip" data-tone="'+accountTone+'">'+accountLabel+'</span>'+(session?'':'<button type="button" class="finance-guide-chip" data-tone="warn" data-guide-open-cash title="Hace falta una caja abierta para cobrar en efectivo.">Caja cerrada · Abrir</button>')+'<button type="button" class="finance-guide-change" data-guide-change>Cambiar</button></div><dl><div><dt>Por cobrar</dt><dd>'+money(s.due)+'</dd></div><div><dt>Vencido</dt><dd>'+money(overdue)+'</dd></div><div><dt>A favor</dt><dd>'+money(s.credit)+'</dd></div><div><dt>Último pago</dt><dd>'+(lastPayment?money(lastPayment.amount)+' · '+esc(shortDay(lastPayment.paid_at)):'—')+'</dd></div></dl></article>';
      var views={
        balance:option('balance','Cobrar saldo',s.due>0?(s.overdue.length?s.overdue.length+(s.overdue.length===1?' cargo vencido':' cargos vencidos')+' · ':'')+'Aplicar el pago a cargos pendientes.':'No hay cargos pendientes.',{disabled:s.due<=0,suggested:pick==='balance',meta:pick==='balance'?money(s.due):''}),
        service:option('service','Servicio de hoy',service?esc(service.name)+(priceFor(service,appointment&&appointment.branch_id)?' · lista '+money(priceFor(service,appointment&&appointment.branch_id)):''):'Agregar un servicio y cobrarlo.',{suggested:pick==='service'}),
        proposal:option('proposal','Cotización aceptada',pending.length?pending.length+(pending.length===1?' aprobada · ':' aprobadas · ')+money(pendingTotal):'Sin cotizaciones aprobadas por convertir.'),
        advance:option('advance','Recibir anticipo',s.credit>0?'Se suma a sus '+money(s.credit)+' a favor.':'Guardar el importe como saldo a favor.')
      },
      order=['balance','service','proposal','advance'],
      off=order.filter(function(k){return k==='balance'&&s.due<=0;}),
      main=order.filter(function(k){return k!==pick&&off.indexOf(k)<0;});
      suggested.innerHTML=pick?views[pick]:'';
      paths.innerHTML=main.map(function(k){return views[k];}).join('');
      unavailable.innerHTML=off.map(function(k){return views[k];}).join('');
      moreTitle.hidden=!(pick&&main.length);
      offTitle.hidden=!off.length;
      account.querySelector('[data-guide-change]').onclick=function(){var search=f.querySelector('.finance-patient-picker input[type="search"]');f.elements.patient.value='';if(search)search.value='';paint();if(search)search.focus();};
      var cash=account.querySelector('[data-guide-open-cash]');if(cash)cash.onclick=function(){close();openCash();};
      f.querySelectorAll('[data-guide-path]').forEach(function(button){button.onclick=function(){var path=button.dataset.guidePath;close();if(path==='balance')openPayment(id,{mode:'balance'});else if(path==='service')openCharge(id,{due:'0',mode:'pay'});else if(path==='proposal')openProposalCharge(null,id);else if(path==='advance')openPayment(id,{mode:'advance'});};});
      // Solo se enfoca la opción sugerida: sin sugerencia no se marca ninguna como si estuviera elegida.
      if(pick)requestAnimationFrame(function(){var first=suggested.querySelector('[data-guide-path]');if(first)first.focus();});
    }
    f.elements.patient.onchange=paint;
    paint();
  }
  // Texto del recibo para compartir (comprobante interno; no sustituye un CFDI).
  function receiptActionFeedback(button,text,tone){var root=button&&button.closest('.finance-receipt-detail'),host=root&&root.querySelector('[data-receipt-feedback]');if(!host)return;clearTimeout(host._timer);host.textContent=text;host.dataset.tone=tone||'ok';host._timer=setTimeout(function(){host.textContent='';host.removeAttribute('data-tone');},4200);}
  function receiptConcept(charge){var service=charge&&charge.service_id&&by(state.services,charge.service_id),raw=String(charge&&charge.concept||'').trim();if(service&&service.name)return service.name;if(!raw||/^\d+$/.test(raw))return 'Servicio clínico';return raw;}
  async function shareReceipt(payment,receipt,button){var folio=receipt?String(receipt.folio).padStart(6,'0'):'Pendiente',concepts=receiptLines(receipt).map(function(line){return receiptConcept(line.charge)+' · '+money(line.amount);}),text='SMYL · Pago confirmado\nRecibo #'+folio+'\n'+name(payment.patient_id)+'\n'+(concepts.length?concepts.join('\n')+'\n':'')+'Total pagado: '+money(payment.amount)+' MXN\n'+(PAYMENT_METHODS[payment.method]||payment.method)+' · '+date(payment.paid_at,true)+'\nComprobante interno; no sustituye un CFDI.';try{if(navigator.share){await navigator.share({title:'Recibo SMYL '+folio,text:text});receiptActionFeedback(button,'Recibo compartido correctamente.');}else{await navigator.clipboard.writeText(text);receiptActionFeedback(button,'Datos del recibo copiados.');}}catch(e){if(e&&e.name!=='AbortError')receiptActionFeedback(button,'No se pudo compartir. Intenta nuevamente.','error');}}
  function successIcon(name){var P={print:'M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v7H6z',share:'M12 16V4M8 8l4-4 4 4M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7',invoice:'M7 3h8l4 4v14H7zM15 3v4h4M10 12h6M10 16h6'};return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+(P[name]||'')+'"/></svg>';}
  function paymentSuccess(payment,receipt,snapshot,after){
    var folio=receipt?String(receipt.folio).padStart(6,'0'):'Pendiente',who=name(payment.patient_id),rows=[['Forma de pago',PAYMENT_METHODS[payment.method]||payment.method]];
    if(payment.reference)rows.push(['Referencia',payment.reference]);
    rows.push(['Aplicado a cargos',money(snapshot.applied)]);
    if(snapshot.credit>0)rows.push(['Saldo a favor',money(snapshot.credit),'credit']);
    rows.push(['Fecha',date(payment.paid_at||new Date().toISOString(),true)]);
    var d=dialog('<section class="finance-payment-success"><div class="finance-success-hero"><div class="finance-success-mark"><svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div><span class="finance-success-kicker">Pago registrado</span><h2>'+money(payment.amount)+'</h2><p>'+esc(who)+' · Recibo <strong>'+esc(folio)+'</strong></p></div>'
      +'<div class="finance-success-ticket"><dl>'+rows.map(function(r){return '<div'+(r[2]?' class="is-'+r[2]+'"':'')+'><dt>'+esc(r[0])+'</dt><dd>'+esc(r[1])+'</dd></div>';}).join('')+'</dl></div>'
      +(receipt?'<div class="finance-success-actions"><button type="button" data-success-open>Ver recibo</button><button type="button" data-success-print>'+successIcon('print')+'Imprimir recibo</button><button type="button" data-success-share>'+successIcon('share')+'Compartir</button>'+(state.canInvoice?'<button type="button" data-success-invoice>'+successIcon('invoice')+'Facturar</button>':'')+'</div>':'')
      +'<small>Este recibo es un comprobante interno y no sustituye una factura fiscal.</small>'
      +(after==='schedule'?'<button type="button" class="btn btn-primary" data-success-schedule>Siguiente: agendar primera cita</button><button type="button" class="btn btn-secondary" data-close>Terminar</button>':'<button type="button" class="btn btn-primary" data-close>Terminar</button>')+'</section>');var next=d.querySelector('[data-success-schedule]');if(next)next.onclick=function(){d.close();if(window.SmylSchedule&&typeof window.SmylSchedule.forPatient==='function')window.SmylSchedule.forPatient(payment.patient_id);};var open=d.querySelector('[data-success-open]');if(open)open.onclick=function(){openReceiptDetails(receipt);};var print=d.querySelector('[data-success-print]');if(print)print.onclick=function(){printReceipt(receipt);};var share=d.querySelector('[data-success-share]');if(share)share.onclick=function(){shareReceipt(payment,receipt,share);};var inv=d.querySelector('[data-success-invoice]');if(inv)inv.onclick=function(){d.close();startInvoice(payment);};}
  function openPayment(patientId,options){options=options||{};if(guardStaleCash(function(){openPayment(patientId,options);}))return;var pending=pendingAttempt();
    if(pending){verifyPaymentDialog(pending,false);return;}
    var defaultBranch=pickBranch(),mineBranch=myBranchId(),d=dialog('<form class="finance-payment-form" novalidate><header class="finance-payment-head"><div><h2>'+(options.mode==='advance'?'Recibir anticipo':'Cobrar')+'</h2><p>'+(options.mode==='advance'?'El importe quedará a favor del paciente hasta que decidas aplicarlo.':'Confirma paciente, forma de pago y aplicación.')+'</p></div><button type="button" data-close aria-label="Cerrar">×</button></header><div class="finance-payment-layout"><section class="finance-payment-main"><div class="finance-payment-section"><div class="finance-payment-section-head"><span>1</span><div><strong>¿A quién le cobras?</strong><small>Busca por nombre, teléfono o correo.</small></div></div><label class="finance-payment-search"><span class="sr-only">Paciente</span><select name="patient" required><option value="">Selecciona</option>'+opts(state.patients,function(p){return name(p.id);},patientId)+'</select></label><div data-payment-patient></div></div><div class="finance-payment-section"><div class="finance-payment-section-head"><span>2</span><div><strong>¿Cuánto recibió la clínica?</strong><small>Elige una opción o escribe otro importe.</small></div></div><div class="finance-payment-quick" data-payment-quick></div><label class="finance-payment-amount">Importe<span><b>$</b><input name="amount" type="number" min="0.01" step="0.01" inputmode="decimal" required placeholder="0.00"></span></label></div><div class="finance-payment-section"><div class="finance-payment-section-head"><span>3</span><div><strong>Forma de pago</strong><small>Solo pedimos los datos necesarios para rastrearlo.</small></div></div><input type="hidden" name="method" value="card"><input type="hidden" name="reference"><div class="finance-payment-methods" role="group" aria-label="Forma de pago"><button type="button" data-method="card" aria-pressed="true">Tarjeta</button><button type="button" data-method="transfer">Transferencia</button><button type="button" data-method="cash">Efectivo</button><button type="button" data-method="check">Cheque</button>'+(onlinePayEnabled()&&options.mode!=='advance'?'<button type="button" data-method="online">Enlace de pago</button>':'')+'</div><div class="finance-method-fields" data-method-fields="card"><label>Terminal<input name="terminal" maxlength="40" placeholder="Ej. Terminal 1"></label><label>Últimos 4 dígitos<input name="cardLast4" inputmode="numeric" maxlength="4" pattern="[0-9]{4}" placeholder="1234"></label><label>Autorización<input name="authorization" maxlength="60" placeholder="Folio de autorización"></label></div><div class="finance-method-fields" data-method-fields="transfer" hidden><label>Banco<input name="bank" maxlength="60" placeholder="Banco emisor"></label><label>Folio o clave<input name="transferFolio" maxlength="80" placeholder="Referencia bancaria"></label></div><div class="finance-method-fields" data-method-fields="cash" hidden><label>Efectivo recibido<input name="cashReceived" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0.00"></label></div><div class="finance-method-fields" data-method-fields="check" hidden><label>Banco<input name="bank" maxlength="60" placeholder="Banco"></label><label>Número de cheque<input name="checkNumber" maxlength="60"></label></div><div class="finance-method-fields finance-method-online" data-method-fields="online" hidden><p><strong>El paciente paga desde su celular</strong> con tarjeta o transferencia SPEI (Openpay). Se cobra el saldo completo de los cargos que marques. Al confirmarse el pago, el recibo se emite solo y el saldo se actualiza.</p></div></div></section><aside class="finance-payment-aside"><label'+(mineBranch?' hidden':'')+'>Sucursal<select name="branch" required><option value="">Selecciona</option>'+opts(state.branches,'name',defaultBranch)+'</select></label>'+(mineBranch?'<p class="finance-branch-note" data-branch-note>Se cobra en <strong>'+esc((by(state.branches,mineBranch)||{}).name||'tu sucursal')+'</strong>.</p>':'')+'<section id="finance-payment-open"></section><section class="finance-payment-check" data-payment-check aria-live="polite"></section></aside></div><footer class="finance-payment-footer"><p>El registro no realiza ningún cargo bancario.</p><div><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit" data-payment-submit data-label="'+(options.mode==='advance'?'Recibir anticipo':'Cobrar')+'">'+(options.mode==='advance'?'Recibir anticipo':'Cobrar')+'</button></div></footer></form>'),f=d.querySelector('form'),allocationMode=options.mode==='advance'?'advance':'debt';mountPatientPicker(f);
    var focusedChargeId=options.chargeId||null;
    function openCharges(){
      var id=f.elements.patient.value,
        open=state.charges.filter(function(c){return c.patient_id===id&&balance(c)>0;}).sort(function(a,b){return String(a.due_on||'9999').localeCompare(String(b.due_on||'9999'));}),
        host=d.querySelector('#finance-payment-open'),
        s=id?accountSnapshot(id):null,
        overdue=s?s.overdueCents/100:0,
        total=s?s.due:0,
        focused=open.find(function(c){return c.id===focusedChargeId;}),
        focusDue=focused?balance(focused):0;
      paymentPatientCard(f);
      d.querySelector('[data-payment-quick]').innerHTML=id?(focused?'<button type="button" data-quick="service">Servicio de hoy '+money(focusDue)+'</button>':'')+'<button type="button" data-quick="total">Liquidar '+money(total)+'</button>'+(overdue?'<button type="button" data-quick="overdue">Vencido '+money(overdue)+'</button>':'')+'<button type="button" data-quick="advance">Recibir anticipo</button>':'';
      if(!id){
        host.innerHTML='<div class="finance-payment-credit"><strong>Selecciona al paciente</strong><p>Primero consulta su cuenta para evitar duplicar cargos o aplicar un anticipo por error.</p></div>';
        renderPaymentCheck(f);
        return;
      }
      host.innerHTML=(allocationMode==='advance'?'<div class="finance-payment-credit finance-payment-credit-active"><strong>Anticipo seleccionado</strong><p>El importe no se aplicará a los cargos actuales; quedará disponible como saldo a favor.</p></div>':'')+(open.length?'<div class="finance-payment-open-head"><div><strong>Aplicar a cargos</strong><small>Marca los cargos que se pagan: el importe se reparte solo, del más antiguo al más reciente.</small></div><span>'+open.length+' pendiente'+(open.length===1?'':'s')+'</span></div><div class="finance-payment-charges">'+open.map(function(c){var due=balance(c);return '<div data-payment-charge><label><input type="checkbox" name="charge" value="'+c.id+'"'+(allocationMode==='debt'&&(!focusedChargeId||c.id===focusedChargeId)?' checked':'')+'><span><strong>'+esc(c.concept)+'</strong><small>'+dueLabel(c)+' · pendiente '+money(due)+'</small></span></label><span class="finance-allocation-input"><b>$</b><input data-allocation type="number" min="0" max="'+due+'" step="0.01" value="0" readonly tabindex="-1" aria-label="Se aplicará a '+esc(c.concept)+'"></span></div>';}).join('')+'</div>':'<div class="finance-payment-credit"><strong>Anticipo</strong><p>No hay cargos pendientes. El importe quedará como saldo a favor del paciente.</p></div>');
      if(allocationMode==='debt'&&(f.elements.amount.value===''||Number(f.elements.amount.value)===0))f.elements.amount.value=(focusedChargeId?focusDue:total)?(focusedChargeId?focusDue:total).toFixed(2):'';
      if(allocationMode==='advance')f.elements.amount.value='';
      autoAllocate();
      bindDynamic();
    }
    function autoAllocate(){if(f.elements.method.value==='online')f.elements.amount.value=String(onlineSelection(f).total||'');var left=Number(f.elements.amount.value||0);f.querySelectorAll('[data-payment-charge]').forEach(function(row){var box=row.querySelector('input[name=charge]'),field=row.querySelector('[data-allocation]'),c=by(state.charges,box.value),v=box.checked?Math.min(left,balance(c)):0;field.value=v?v.toFixed(2):'0';left=Math.round((left-v)*100)/100;});renderPaymentCheck(f);}
    function bindDynamic(){f.querySelectorAll('[data-quick]').forEach(function(b){b.onclick=function(){var s=accountSnapshot(f.elements.patient.value),advance=b.dataset.quick==='advance',service=b.dataset.quick==='service',value=service?balance(by(state.charges,focusedChargeId)):b.dataset.quick==='total'?s.due:b.dataset.quick==='overdue'?s.overdueCents/100:0;allocationMode=advance?'advance':'debt';if(!service)focusedChargeId=null;f.elements.amount.value=value?value.toFixed(2):'';if(advance)f.elements.amount.focus();openCharges();};});f.querySelectorAll('input[name=charge]').forEach(function(box){box.onchange=function(){if(allocationMode==='advance'){allocationMode='debt';var note=f.querySelector('.finance-payment-credit-active');if(note)note.remove();}autoAllocate();};});f.querySelectorAll('[data-allocation]').forEach(function(field){field.oninput=function(){renderPaymentCheck(f);};});}
    f.elements.patient.onchange=function(){focusedChargeId=null;allocationMode='debt';f.elements.amount.value='';f.querySelectorAll('[data-method-fields] input').forEach(function(i){i.value='';});f.elements.reference.value='';openCharges();paymentMethodFields(f);};f.elements.amount.addEventListener('input',autoAllocate);f.elements.branch.addEventListener('change',function(){renderPaymentCheck(f);});f.querySelectorAll('[data-method]').forEach(function(b){b.onclick=function(){f.elements.method.value=b.dataset.method;paymentMethodFields(f);};});f.querySelectorAll('[data-method-fields] input').forEach(function(i){i.addEventListener('input',function(){renderPaymentCheck(f);});});openCharges();paymentMethodFields(f);
    // Cobro con monto sugerido (por ejemplo, el anticipo de una cotización): se precarga y se aplica a los cargos abiertos.
    if(Number(options.amount)>0){f.elements.amount.value=Number(options.amount).toFixed(2);autoAllocate();}
    f.onsubmit=async function(e){
      e.preventDefault();
      var pending=pendingAttempt();
      if(pending){verifyPaymentDialog(pending,false);return;}
      if(f.elements.method.value==='online'){
        var sel=onlineSelection(f);renderOnlineCheck(f);
        if(sel.ids.length&&sel.total>=10)openOnlineLink(f.elements.patient.value,f.querySelector('[data-payment-submit]'),sel.ids);
        return;
      }
      var snapshot=paymentSnapshot(f);
      if(snapshot.issues.length){renderPaymentCheck(f);f.querySelector('[data-payment-check]').scrollIntoView({behavior:'smooth',block:'center'});return;}
      var x=new FormData(f),fp=attemptFingerprint([x.get('patient'),x.get('branch'),snapshot.session?snapshot.session.id:'',snapshot.amount,snapshot.method,snapshot.reference,snapshot.allocations.map(function(a){return [a.charge_id,a.amount];})]);
      var attempt=attemptOpen('payment',fp),paymentId=attempt.id;
      if(!attempt.reused){
        var twin=similarRecentPayment(x.get('patient'),snapshot.amount,snapshot.method);
        if(twin&&!window.confirm('Ya hay un pago igual de '+money(snapshot.amount)+' ('+(PAYMENT_METHODS[snapshot.method]||snapshot.method)+') de '+name(x.get('patient'))+' registrado hace '+Math.max(1,Math.round(twin.age/60000))+' min. ¿Registrar otro igual?')){attemptClose('payment',paymentId);return;}
      }
      paymentStatus(paymentId,'sending');
      var payment;
      try{
        payment=await submitPayment(savedAttempt('payment'));
      }catch(err){
        if(!attempt.reused&&/^(22[0-9A-Z]{3}|23503|23514|42501)$/.test(String(err&&err.code))){
          attemptClose('payment',paymentId);
          var host=f.querySelector('[data-payment-check]');host.dataset.ready='false';
          host.innerHTML='<div class="finance-payment-ready"><span>No se registró el pago</span><strong>'+esc(message(err))+'</strong><i>!</i></div>';return;
        }
        paymentStatus(paymentId,'unverified');renderAlerts();
        if(d.open&&d.contains(f))verifyPaymentDialog(pendingAttempt(),true);
        return;
      }
      attemptClose('payment',paymentId);close();await reload();
      paymentSuccess(payment,byKey(state.receipts,'payment_id',paymentId),snapshot,options.after);
    };}
  // Cuenta del paciente: estado y último pago arriba, cargos pendientes primero (liquidados plegados) y sus pagos con recibo.
  function openAccount(id){
    var snapshot=accountSnapshot(id),
      byRecent=function(a,b){return new Date(b.created_at)-new Date(a.created_at);},
      charges=state.charges.filter(function(c){return c.patient_id===id;}).sort(byRecent),
      open=charges.filter(function(c){return c.status!=='voided'&&balance(c)>0;}).sort(function(a,b){var da=a.due_on||'9999-12-31',db=b.due_on||'9999-12-31';return da<db?-1:da>db?1:byRecent(a,b);}),
      settled=charges.filter(function(c){return c.status!=='voided'&&balance(c)<=0;}),
      voided=charges.filter(function(c){return c.status==='voided';}),
      payments=state.payments.filter(function(p){return p.patient_id===id;}),
      refunds=state.refunds.filter(function(r){var p=by(state.payments,r.payment_id);return p&&p.patient_id===id;}),
      events=charges.map(function(c){return {kind:'charge',at:c.created_at,row:c};}).concat(voided.map(function(c){return {kind:'void',at:c.voided_at||c.created_at,row:c};}),payments.map(function(p){return {kind:'payment',at:p.paid_at,row:p};}),state.creditApps.filter(function(a){return a.patient_id===id;}).map(function(a){return {kind:'credit',at:a.created_at,row:a};}),refunds.map(function(r){return {kind:'refund',at:r.refunded_at,row:r};})).sort(function(a,b){return new Date(b.at)-new Date(a.at);}),
      last=payments.reduce(function(m,p){return !m||new Date(p.paid_at)>new Date(m.paid_at)?p:m;},null),
      tone=!charges.length?'':snapshot.overdue.length?'danger':snapshot.due>0?'due':'paid',
      label=!charges.length?'Sin cargos':snapshot.overdue.length?'Con vencido':snapshot.due>0?'Con saldo':'Al corriente',
      shortDay=function(v){return new Intl.DateTimeFormat('es-MX',{day:'numeric',month:'short'}).format(new Date(v));};
    function chargeRow(c){var paid=paidFor(c),bal=balance(c),pct=Number(c.total_amount)?Math.min(100,Math.round(paid/Number(c.total_amount)*100)):0,overdue=bal>0&&c.due_on&&new Date(c.due_on+'T23:59:59')<new Date(),st=bal<=0?['Pagado','paid']:overdue?['Vencido','danger']:['Pendiente','due'];return '<article data-charge-state="'+(bal<=0?'paid':overdue?'danger':'due')+'"><div class="finance-ledger-icon">+</div><div><strong>'+esc(c.concept)+'</strong><small>Registrado '+date(c.created_at,true)+(c.due_on&&bal>0?' · '+dueLabel(c):'')+'</small><i><u style="width:'+pct+'%"></u></i></div><aside><strong>'+money(bal>0?bal:c.total_amount)+'</strong><small>'+(bal>0?'de '+money(c.total_amount)+' · '+money(paid)+' pagado':'')+'</small><span class="finance-badge" data-tone="'+st[1]+'">'+st[0]+'</span>'+(state.canRefund&&paid<=0?'<button type="button" data-account-void="'+c.id+'">Anular cargo</button>':'')+(bal>0&&snapshot.creditCents>0&&state.canManage?'<button type="button" data-account-credit="'+c.id+'">Aplicar saldo a favor</button>':'')+'</aside></article>';}
    function eventRow(e){if(e.kind==='credit'){var a=e.row,ch=by(state.charges,a.charge_id);return '<article data-kind="credit"><div class="finance-ledger-icon">↔</div><div><strong>Saldo a favor aplicado · '+esc(ch?ch.concept:'cargo')+'</strong><small>'+date(a.created_at,true)+' · lo aplicó '+esc(actorName(a.created_by))+'. No entra dinero a la caja.</small></div><aside><strong>'+money(a.amount)+'</strong><span class="finance-badge" data-tone="paid">Aplicado</span></aside></article>';}if(e.kind==='refund'){var r=e.row;return '<article data-kind="refund"><div class="finance-ledger-icon">↩</div><div><strong>Reembolso</strong><small>'+date(r.refunded_at,true)+' · '+esc(r.reason||'Sin motivo capturado')+'</small></div><aside><strong>−'+money(r.amount)+'</strong><span class="finance-badge" data-tone="due">Reembolsado</span></aside></article>';}if(e.kind==='void'){var v=e.row;return '<article data-kind="void"><div class="finance-ledger-icon">×</div><div><strong>Cargo anulado · '+esc(v.concept)+'</strong><small>'+date(v.voided_at||v.created_at,true)+' · '+esc(v.void_reason||'Sin motivo capturado')+'</small></div><aside><strong>'+money(v.total_amount)+'</strong><span class="finance-badge" data-tone="danger">Anulado</span></aside></article>';}if(e.kind==='charge'){var c=e.row;return '<article data-kind="charge"><div class="finance-ledger-icon">+</div><div><strong>Cargo · '+esc(c.concept)+'</strong><small>'+date(c.created_at,true)+'</small></div><aside><strong>'+money(c.total_amount)+'</strong><span class="finance-badge" data-tone="'+(c.status==='voided'?'danger':'due')+'">'+(c.status==='voided'?'Anulado':'Registrado')+'</span></aside></article>';}var p=e.row,receipt=byKey(state.receipts,'payment_id',p.id),appliedC=(acctIndex().allocByPayment.get(p.id)||[]).reduce(function(n,a){return n+cents(a.amount);},0),refundedC=(acctIndex().refundByPayment.get(p.id)||[]).reduce(function(n,r){return n+cents(r.amount);},0),applied=appliedC/100,available=Math.max(0,cents(p.amount)-refundedC)/100,credit=Math.max(0,cents(p.amount)-appliedC-refundedC)/100;return '<article data-kind="payment"><div class="finance-ledger-icon">$</div><div><strong>'+money(p.amount)+' · '+esc(PAYMENT_METHODS[p.method]||p.method)+'</strong><small>'+date(p.paid_at,true)+(p.reference?' · '+esc(p.reference):'')+' · Aplicado '+money(applied)+(credit>0?' · A favor '+money(credit):'')+'</small></div><aside>'+(receipt?'<button type="button" data-account-receipt="'+receipt.id+'">Recibo '+String(receipt.folio).padStart(6,'0')+'</button><button type="button" data-account-share="'+p.id+'">Compartir</button>':'<small>Sin recibo</small>')+(state.canRefund&&available>0?'<button type="button" data-account-refund="'+p.id+'">Reembolsar</button>':'')+'</aside></article>';}
    var d=dialog('<form class="finance-account"><div class="finance-account-head"><div><span>CUENTA DEL PACIENTE</span><h2>'+esc(name(id))+'</h2><p><span class="finance-badge" data-tone="'+tone+'">'+label+'</span>'+(last?'<span class="finance-account-last">Último pago '+money(last.amount)+' · '+esc(shortDay(last.paid_at))+'</span>':'')+'</p></div><div><strong>'+snapshot.progress+'%</strong><small>cubierto</small></div></div><div class="finance-account-total"><div><span>Total cargado</span><strong>'+money(snapshot.total)+'</strong></div><div><span>Pagado</span><strong>'+money(snapshot.paid)+'</strong></div><div><span>Pendiente</span><strong>'+money(snapshot.due)+'</strong></div><div data-tone="credit"><span>A favor</span><strong>'+money(snapshot.credit)+'</strong></div></div><div class="finance-account-tabs" role="tablist"><button type="button" role="tab" data-account-tab="charges" aria-selected="true">Cargos'+(open.length?'<em>'+open.length+'</em>':'')+'</button><button type="button" role="tab" data-account-tab="payments" aria-selected="false">Historial'+(events.length?'<em data-quiet>'+events.length+'</em>':'')+'</button></div><section data-account-panel="charges">'+paymentPlanPanel(id)+(charges.length?'<div class="finance-account-group">Pendientes</div>'+(open.length?'<div class="finance-ledger finance-account-ledger">'+open.map(chargeRow).join('')+'</div>':'<div class="finance-account-none">Sin cargos pendientes</div>')+(settled.length?'<details class="finance-account-settled"'+(open.length?'':' open')+'><summary>Liquidados ('+settled.length+')</summary><div class="finance-ledger finance-account-ledger">'+settled.map(chargeRow).join('')+'</div></details>':'')+(voided.length?'<details class="finance-account-settled"><summary>Anulados ('+voided.length+')</summary><div class="finance-ledger finance-account-ledger">'+voided.map(function(c){return eventRow({kind:'void',row:c});}).join('')+'</div></details>':''):'<div class="finance-empty">Sin cargos</div>')+'</section><section data-account-panel="payments" hidden><p class="finance-history-note">Movimientos en orden cronológico. La fecha y hora provienen del registro seguro del sistema.</p>'+(events.length?'<div class="finance-ledger finance-account-ledger">'+events.map(eventRow).join('')+'</div>':'<div class="finance-empty">Aún no hay movimientos de este paciente</div>')+'</section><div class="finance-actions"><button type="button" data-close>Cerrar</button>'+(state.canManage?'<button type="button" id="account-charge">Registrar cargo</button>'+(snapshot.due>0?(onlinePayEnabled()?'<button type="button" id="account-link">Enlace de pago</button>':'')+'<button type="button" class="btn btn-primary" id="account-pay">Cobrar</button>':'<button type="button" class="btn btn-primary" id="account-advance">Recibir anticipo</button>'):'')+'</div></form>');
    d.querySelectorAll('[data-account-tab]').forEach(function(tab){tab.onclick=function(){d.querySelectorAll('[data-account-tab]').forEach(function(t){t.setAttribute('aria-selected',String(t===tab));});d.querySelectorAll('[data-account-panel]').forEach(function(panel){panel.hidden=panel.dataset.accountPanel!==tab.dataset.accountTab;});};});
    d.querySelectorAll('[data-account-receipt]').forEach(function(b){b.onclick=function(){openReceiptDetails(by(state.receipts,b.dataset.accountReceipt));};});
    d.querySelectorAll('[data-account-share]').forEach(function(b){b.onclick=function(){var pay=by(state.payments,b.dataset.accountShare);shareReceipt(pay,byKey(state.receipts,'payment_id',pay.id),b);};});
    d.querySelectorAll('[data-account-void]').forEach(function(b){b.onclick=function(){openVoidCharge(by(state.charges,b.dataset.accountVoid));};});
    d.querySelectorAll('[data-account-credit]').forEach(function(b){b.onclick=function(){openApplyCredit(by(state.charges,b.dataset.accountCredit));};});
    d.querySelectorAll('[data-account-refund]').forEach(function(b){b.onclick=function(){openRefund(by(state.payments,b.dataset.accountRefund));};});
    var c=d.querySelector('#account-charge');if(c)c.onclick=function(){close();openCharge(id,{mode:'charge'});};
    var p=d.querySelector('#account-pay');if(p)p.onclick=function(){close();openGuidedCollection(id);};
    var lk=d.querySelector('#account-link');if(lk)lk.onclick=function(){openOnlineLink(id,lk);};
    var adv=d.querySelector('#account-advance');if(adv)adv.onclick=function(){close();openPayment(id,{mode:'advance'});};
    d.querySelectorAll('[data-plan-edit]').forEach(function(b){b.onclick=function(){close();openPaymentPlan(b.dataset.planEdit,{after:'account'});};});
    d.querySelectorAll('[data-plan-delete]').forEach(function(b){b.onclick=function(){deletePaymentPlan(b.dataset.planDelete);};});
  }
  // El botón «Enlace de pago» queda oculto salvo en clínicas con cobro en línea activado: camila_tenants.config.pago_en_linea=true
  // (requiere OpenPay conectado a su cuenta de LANA). window.SMYL_ONLINE_PAY=true lo fuerza para pruebas (ver docs/HANDOFF.md).
  function onlinePayEnabled(){if(window.SMYL_ONLINE_PAY===true)return true;var t=window.tenantData,c=t&&t.config;return !!(c&&typeof c==='object'&&c.pago_en_linea===true);}
  // Cobro en línea (OpenPay vía LANA): la función smyl-pay calcula el saldo en el servidor y devuelve un enlace con token opaco.
  async function openOnlineLink(patientId,button,chargeIds,amount){
    if(!state.canManage)return notify('Tu rol no permite cobrar.','error');
    var label=button?button.textContent:'';if(button){button.disabled=true;button.textContent='Generando…';}
    try{
      var partial=Number(amount)>0?Math.round(Number(amount)*100)/100:0;
      var res=await window.sb.functions.invoke('smyl-pay',{body:Object.assign({action:'create',patient_id:patientId},chargeIds&&chargeIds.length?{charge_ids:chargeIds}:{},partial?{amount:partial}:{})});
      var data=res&&res.data,err=res&&res.error;
      if(err&&err.context&&typeof err.context.json==='function'){try{data=await err.context.json();}catch(e){}}
      if(!data||!data.url)throw new Error((data&&data.error)||'No se pudo generar el enlace de pago.');
      // Si el servidor aún no conoce el monto parcial, habría generado el enlace por el saldo completo: se cancela y no se ofrece.
      if(partial&&Math.abs(Number(data.amount)-partial)>0.009){try{if(data.link_id)await window.sb.functions.invoke('smyl-pay',{body:{action:'cancel',patient_id:patientId,link_id:data.link_id}});}catch(e){}throw new Error('El servicio de pago en línea todavía no admite cobrar solo el anticipo. Cobra el anticipo aquí o pide actualizar el servicio.');}
      var text='Hola '+(name(patientId).split(' ')[0]||'')+', este es tu enlace seguro para pagar '+(partial?'tu anticipo':chargeIds&&chargeIds.length?'tu tratamiento':'tu saldo')+' de '+money(data.amount)+' con tarjeta o transferencia: '+data.url;
      var hasChat=Boolean(waLink(patientId));
      var preview='';
      if(hasChat){var tpl0=window.SmylTemplateCatalog&&window.SmylTemplateCatalog.TEMPLATES?window.SmylTemplateCatalog.TEMPLATES.filter(function(t){return t.id==='cobro_enlace_pago_v1';})[0]:null;
        if(tpl0){var vals=[patientFirstName(patientId),money(data.amount),clinicLabel(),data.url];
          preview='<div class="finance-link-preview"><small>Así lo recibirá el paciente por WhatsApp</small><div class="finance-link-bubble"><p>'+esc(tpl0.body.replace(/\{\{\s*(\d+)\s*\}\}/g,function(m,n){return vals[Number(n)-1]!=null?vals[Number(n)-1]:m;}))+'</p><span>Plantilla «'+esc(tpl0.title)+'»</span></div></div>';}}
      var d=dialog('<section class="finance-link-ready"><span class="finance-link-mark" aria-hidden="true">✓</span><h2>Enlace de pago listo</h2><p class="finance-link-sub">'+(partial?'Anticipo a cobrar':'Saldo a cobrar')+' <strong>'+money(data.amount)+'</strong> · vence '+esc(date(data.expires_at,true))+'</p><div class="finance-link-field"><input readonly aria-label="Enlace de pago" value="'+esc(data.url)+'" onfocus="this.select()"><button type="button" id="link-copy">Copiar</button></div><p class="finance-link-hint">Al pagarse, el recibo se emite solo y el saldo se actualiza.</p>'+preview+(hasChat?'':'<p class="finance-link-note">Este paciente no tiene un chat de WhatsApp en Mensajes, así que no se puede mandar con la plantilla de la clínica. Copia el enlace o envíalo desde tu WhatsApp.</p>')+'<div class="finance-link-actions">'+(hasChat?'<button type="button" class="btn btn-primary" id="link-wa-template">Enviar por WhatsApp</button>':'<a class="btn btn-primary" id="link-wa" target="_blank" rel="noopener" href="https://wa.me/?text='+encodeURIComponent(text)+'">Enviar desde mi WhatsApp</a>')+'<button type="button" class="btn btn-secondary" data-close>Cerrar</button></div></section>');
      var tpl=d.querySelector('#link-wa-template');
      if(tpl)tpl.onclick=function(){var link=waLink(patientId);if(!link)return;close();
        window.SmylInbox.sendTemplate(link.conversation,{preferred:['cobro_enlace_pago_v1'],variables:[patientFirstName(patientId),money(data.amount),clinicLabel(),data.url],
          missingText:'Para mandar el enlace de pago por WhatsApp necesitas la plantilla «Enlace para pagar» aprobada por Meta.'});};
      var cp=d.querySelector('#link-copy');if(cp)cp.onclick=async function(){try{await navigator.clipboard.writeText(data.url);cp.textContent='Copiado ✓';setTimeout(function(){cp.textContent='Copiar';},2000);}catch(e){}};
    }catch(e){notify(String(e&&e.message||e),'error');}
    finally{if(button){button.disabled=false;button.textContent=label;}}
  }
  // Aplicar el saldo a favor de un paciente a uno de sus cargos pendientes. El dinero sale de sus pagos con remanente (los más antiguos primero);
  // los recibos no cambian. Lo hace la base de datos (smyl_apply_credit_to_charge) y repetir el envío no aplica dos veces.
  function openApplyCredit(charge){
    if(!charge||!state.canManage)return notify('Tu rol no permite aplicar saldo a favor.','error');
    var snap=accountSnapshot(charge.patient_id),owed=balanceCents(charge),credit=snap.creditCents,max=Math.min(owed,credit);
    if(max<=0)return notify('Este paciente no tiene saldo a favor para aplicar a este cargo.','error');
    var key=crypto.randomUUID(),id=crypto.randomUUID();
    var d=dialog('<form><h2>Aplicar saldo a favor</h2><p><strong>'+esc(charge.concept)+'</strong> · debe '+money(owed/100)+'. '+esc(name(charge.patient_id))+' tiene '+money(credit/100)+' a favor. El dinero sale de sus pagos con remanente; los recibos no cambian.</p><div class="finance-form-grid"><label>Importe a aplicar<input name="amount" type="number" min="0.01" max="'+(max/100).toFixed(2)+'" step="0.01" inputmode="decimal" value="'+(max/100).toFixed(2)+'" required></label></div><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary">Aplicar saldo</button></div></form>');
    d.querySelector('form').onsubmit=async function(e){e.preventDefault();var amount=Number(new FormData(e.currentTarget).get('amount')),c=cents(amount);if(!(c>0)||c>max)return notify('El importe no puede ser mayor a '+money(max/100)+'.','error');
      try{await rpc('smyl_apply_credit_to_charge',{p_id:id,p_idempotency_key:key,p_patient_id:charge.patient_id,p_charge_id:charge.id,p_amount:c/100});close();await reload('Saldo a favor aplicado: '+money(c/100)+'.');openAccount(charge.patient_id);}catch(err){notify(message(err),'error');}};
  }
  function openVoidCharge(charge){if(!charge||!state.canRefund)return notify('Tu rol no permite anular cargos. Pídelo a quien administra la caja.','error');if(paidFor(charge)>0)return notify('Este cargo tiene pagos aplicados. Reembolsa primero el pago correspondiente.','error');var d=dialog('<form><h2>Anular cargo</h2><p><strong>'+esc(charge.concept)+'</strong> · '+money(charge.total_amount)+'. El cargo no se borrará: quedará en el historial con fecha, hora y motivo.</p><div class="finance-form-grid"><label class="wide">Motivo de la anulación<input name="reason" maxlength="500" placeholder="Ej. cargo duplicado o servicio no realizado" required></label></div><div class="finance-actions"><button type="button" data-close>Conservar cargo</button><button class="btn btn-danger">Confirmar anulación</button></div></form>');d.querySelector('form').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);try{await rpc('smyl_void_charge',{p_charge_id:charge.id,p_reason:f.get('reason')});close();await reload('Cargo anulado y conservado en el historial.');openAccount(charge.patient_id);}catch(err){notify(message(err),'error');}};}
  // Cajas de las que esta persona puede sacar efectivo: abiertas, y suyas (o de cualquiera si supervisa).
  function cashSourcesForRefund(){return state.sessions.filter(function(x){return x.status==='open'&&(x.opened_by===state.actor?state.canCash:state.canSuperviseCash);});}
  function openRefund(payment){
    if(!state.canRefund)return notify('Solo un supervisor financiero puede reembolsar. Pídelo a quien administra la caja.','error');
    var already=(acctIndex().refundByPayment.get(payment.id)||[]).reduce(function(s,r){return s+cents(r.amount);},0),available=Math.max(0,cents(payment.amount)-already)/100;
    var attempt={id:crypto.randomUUID(),key:crypto.randomUUID()}; // el mismo intento = la misma llave: si se corta la conexión, reintentar no devuelve dos veces
    var sources=cashSourcesForRefund(),defaultMethod=PAYMENT_METHODS[payment.method]?payment.method:'cash';
    var methodOptions=['cash','card','transfer','check'].map(function(m){return '<option value="'+m+'"'+(m===defaultMethod?' selected':'')+'>'+esc(PAYMENT_METHODS[m]||m)+'</option>';}).join('');
    var sourceOptions=sources.map(function(x){return '<option value="'+x.id+'">'+esc('Caja de '+actorName(x.opened_by)+' · '+(by(state.branches,x.branch_id)||{name:'Sucursal'}).name)+'</option>';}).join('');
    var d=dialog('<form><h2>Registrar reembolso</h2><p>Disponible para reembolsar: '+money(available)+'. El movimiento quedará auditado con la forma y la caja de la que sale el dinero.</p>'
      +'<div class="finance-form-grid"><label>Importe<input name="amount" type="number" min="0.01" max="'+available+'" step="0.01" required></label>'
      +'<label>¿Cómo se devuelve?<select name="method">'+methodOptions+'</select></label>'
      +'<label class="wide" data-refund-cash><span>Caja de la que sale el efectivo</span>'+(sources.length?'<select name="cash_session">'+sourceOptions+'</select>':'<select name="cash_session" disabled><option value="">No hay caja abierta</option></select><small class="finance-field-note">Abre tu caja para devolver efectivo: el dinero sale de la caja y debe quedar en su corte.</small>')+'</label>'
      +'<label class="wide" data-refund-ref hidden><span>Referencia de la devolución</span><input name="reference" maxlength="200" placeholder="Folio, últimos 4 dígitos u operación"></label>'
      +'<label class="wide">Motivo<input name="reason" maxlength="500" required></label></div>'
      +'<div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" data-refund-submit>Confirmar reembolso</button></div></form>');
    var form=d.querySelector('form');
    function sync(){var cash=form.elements.method.value==='cash';form.querySelector('[data-refund-cash]').hidden=!cash;form.querySelector('[data-refund-ref]').hidden=cash||form.elements.method.value==='other';form.elements.reference.required=!cash&&form.elements.method.value!=='other';form.querySelector('[data-refund-submit]').disabled=cash&&!sources.length;}
    form.elements.method.onchange=sync;sync();
    form.onsubmit=async function(e){e.preventDefault();var f=new FormData(form),method=f.get('method'),button=form.querySelector('[data-refund-submit]');button.disabled=true;
      try{await rpc('smyl_refund_payment',{p_id:attempt.id,p_idempotency_key:attempt.key,p_payment_id:payment.id,p_amount:Number(f.get('amount')),p_reason:f.get('reason'),p_method:method,p_cash_session_id:method==='cash'?f.get('cash_session'):null,p_reference:method==='cash'?'':String(f.get('reference')||'').trim()});close();await reload('Reembolso registrado; los saldos fueron restituidos.');}
      catch(err){button.disabled=false;notify(message(err),'error');}};
  }
  function openCash(options){options=options||{};if(!state.canCash)return notify('Tu rol no permite abrir caja.','error');
    // Con una sucursal elegida arriba la caja se abre ahí y no se puede cambiar; viendo «todas» hay que elegir una (no se adivina). Con una sola sucursal, es esa.
    var scoped=myBranchId(),many=state.branches.length>1,fixed=scoped||(!many&&state.branches[0]&&state.branches[0].id)||'',fixedBranch=fixed&&by(state.branches,fixed),
      branchField=fixed?'<label>Sucursal<input type="text" value="'+esc(fixedBranch?fixedBranch.name:'')+'" readonly aria-readonly="true"><input type="hidden" name="branch" value="'+esc(fixed)+'"></label>'
        :'<label>Sucursal<select name="branch" required><option value="">Elige la sucursal</option>'+opts(state.branches,'name')+'</select></label>',
      d=dialog('<form class="finance-open-cash" novalidate><h2>Abrir mi caja</h2><p>Quedas como responsable de esta caja hasta hacer el corte.</p><div class="finance-form-grid">'+branchField
        +'<label>Fondo inicial<input name="opening" type="number" min="0" step="0.01" inputmode="decimal" value="'+(fixed?suggestedFund(fixed):'')+'" required></label>'
        +'<p class="wide finance-help" data-fund-hint></p>'+(scoped&&many?'<p class="wide finance-help">Estás viendo solo esta sucursal, por eso la caja se abre aquí. Para abrir otra, cambia de sucursal arriba.</p>':'')+'</div>'
        +'<p class="finance-form-error" role="alert" data-form-error hidden></p><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary">'+(options.thenCollect?'Abrir caja y cobrar':'Abrir caja')+'</button></div></form>'),
      form=d.querySelector('form'),fund=form.elements.opening,hint=form.querySelector('[data-fund-hint]'),err=form.querySelector('[data-form-error]');
    // El fondo se propone igual al de la última caja de esa sucursal; si la persona ya lo cambió, no se le pisa.
    function fundHint(){var id=form.elements.branch.value;hint.textContent=!id?'Elige la sucursal para proponerte el fondo de su última caja.':(lastClosedSession(id)?'Igual que la última caja de esta sucursal. Cámbialo si hoy empiezas con otro fondo.':'Todavía no hay una caja anterior en esta sucursal: escribe con cuánto empiezas.');}
    fundHint();fund.addEventListener('input',function(){fund.dataset.touched='1';});
    form.elements.branch.addEventListener('change',function(){err.hidden=true;if(!fund.dataset.touched)fund.value=form.elements.branch.value?suggestedFund(form.elements.branch.value):'';fundHint();});
    form.onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);if(!f.get('branch')){err.textContent='Elige la sucursal en la que abres la caja.';err.hidden=false;return;}
      try{await rpc('smyl_open_cash_session',{p_id:crypto.randomUUID(),p_branch_id:f.get('branch'),p_opening_cash:Number(f.get('opening'))});close();await reload('Caja abierta a tu nombre.');if(options.thenCollect&&myOpenSession())openGuidedCollection();}catch(x){err.textContent=message(x);err.hidden=false;}};}
  // «Entrada o salida»: dinero que entra o sale de la caja sin ser un cobro. El botón dice lo que se va a registrar.
  function openAdjustment(s){if(!s||!(s.opened_by===state.actor?state.canCash:state.canSuperviseCash))return notify(s&&s.opened_by!==state.actor?'Esta caja es de '+actorName(s.opened_by)+': solo su responsable o un supervisor puede registrar movimientos.':'Tu rol no permite registrar movimientos en esta caja.','error');var d=dialog('<form><h2>Entrada o salida</h2><p>Dinero que entra o sale de la caja sin ser un cobro. Caja de '+esc(actorName(s.opened_by))+'.</p><div class="finance-form-grid"><label>Tipo<select name="direction"><option value="out">Salida</option><option value="in">Entrada</option></select></label><label>Importe<input name="amount" type="number" min="0.01" step="0.01" inputmode="decimal" required></label><label class="wide">Motivo<input name="reason" maxlength="500" required placeholder="Ej. Compra de guantes"></label></div><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" data-adjust-submit>Registrar salida</button></div></form>'),form=d.querySelector('form');form.elements.direction.onchange=function(){form.querySelector('[data-adjust-submit]').textContent=form.elements.direction.value==='in'?'Registrar entrada':'Registrar salida';};form.onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);try{await rpc('smyl_post_cash_adjustment',{p_id:crypto.randomUUID(),p_idempotency_key:crypto.randomUUID(),p_cash_session_id:s.id,p_direction:f.get('direction'),p_amount:Number(f.get('amount')),p_reason:f.get('reason')});close();await reload(f.get('direction')==='in'?'Entrada registrada.':'Salida registrada.');}catch(err){notify(message(err),'error');}};}
  // Cobros en línea (Openpay): el proveedor los confirma solo, así que no se cuentan contra terminales ni comprobantes. Se reconocen por el
  // snapshot de su recibo (provider='openpay') y se reportan aparte en el corte; el servidor arma el mismo reporte al cerrar.
  function onlinePaymentIds(){var ids=new Set();state.receipts.forEach(function(r){if(r.snapshot&&r.snapshot.provider==='openpay'&&r.payment_id)ids.add(r.payment_id);});return ids;}
  function onlineForCut(s){
    var opened=new Date(s.opened_at).getTime(),start=opened,online=onlinePaymentIds(),reported=new Set();
    /* Igual que el servidor: el reporte arranca en el cierre de la caja anterior de la sucursal, para incluir lo cobrado con la caja cerrada. */
    state.sessions.forEach(function(o){if(o.id===s.id||o.status!=='closed'||o.branch_id!==s.branch_id||!o.closed_at)return;var c=new Date(o.closed_at).getTime();if(c<=opened&&(start===opened||c>start))start=c;});
    state.sessions.forEach(function(o){if(o.id===s.id)return;var items=o.close_reconciliation&&o.close_reconciliation.online&&o.close_reconciliation.online.items;(items||[]).forEach(function(it){reported.add(it.payment_id);});});
    var out={items:[],byMethod:{},totalCents:0};
    state.payments.forEach(function(p){
      if(!online.has(p.id)||reported.has(p.id)||p.branch_id!==s.branch_id||new Date(p.paid_at).getTime()<start)return;
      var refunded=state.refunds.filter(function(r){return r.payment_id===p.id;}).reduce(function(t,r){return t+cents(r.amount);},0),net=cents(p.amount)-refunded,receipt=byKey(state.receipts,'payment_id',p.id);
      out.items.push({payment_id:p.id,patient_id:p.patient_id,folio:receipt?receipt.folio:null,method:p.method,cents:net,paid_at:p.paid_at});
      out.byMethod[p.method]=(out.byMethod[p.method]||0)+net;out.totalCents+=net;
    });
    out.items.sort(function(a,b){return String(a.paid_at).localeCompare(String(b.paid_at));});
    return out;
  }
  function closePeriodPayments(s){var start=new Date(s.opened_at).getTime();return state.payments.filter(function(p){var at=new Date(p.paid_at).getTime();return p.branch_id===s.branch_id&&p.created_by===s.opened_by&&at>=start;});}
  function closeMethodExpected(s,method){
    if(method==='cash')return cashExpected(s);
    var start=new Date(s.opened_at).getTime(),online=onlinePaymentIds(),payments=closePeriodPayments(s).filter(function(p){return p.method===method&&!online.has(p.id);}),ids=new Set(payments.map(function(p){return p.id;})),received=payments.reduce(function(total,p){return total+cents(p.amount);},0),refunded=state.refunds.filter(function(r){return ids.has(r.payment_id)&&r.created_by===s.opened_by&&new Date(r.refunded_at).getTime()>=start;}).reduce(function(total,r){return total+cents(r.amount);},0);return (received-refunded)/100;
  }
  function closeDuration(openedAt){var minutes=Math.max(0,Math.round((Date.now()-new Date(openedAt).getTime())/60000)),hours=Math.floor(minutes/60),rest=minutes%60;return (hours?hours+' h ':'')+rest+' min';}
  // Corte de caja: por cada forma de pago, lo que debe haber, lo que se contó y la diferencia, con el total al final.
  // Lo que se guarda no cambia: el efectivo contado y, en las notas, la conciliación completa (el formato que lee «Cortes anteriores»).
  function openCloseCash(s,previousCounts){
    if(!s||!(s.opened_by===state.actor?state.canCash:state.canSuperviseCash))return notify(s&&s.opened_by!==state.actor?'Esta caja es de '+actorName(s.opened_by)+': solo su responsable o un supervisor puede cerrarla.':'Tu rol no permite cerrar esta caja.','error');
    var methods=['cash','card','transfer','check','other'],labels={cash:'Efectivo',card:'Tarjetas',transfer:'Transferencias',check:'Cheques',other:'Otros'},hints={cash:'Billetes y monedas',card:'Cierre de terminales',transfer:'Movimientos verificados',check:'Documentos recibidos',other:'Otros comprobantes'},expected={},branch=(by(state.branches,s.branch_id)||{}).name||'Sucursal';
    methods.forEach(function(method){expected[method]=closeMethodExpected(s,method);});
    var expectedTotal=methods.reduce(function(total,method){return total+expected[method];},0),onlineCut=onlineForCut(s),
      onlineLabels={card:'Tarjeta',transfer:'Transferencia',check:'Cheque',other:'Otro',cash:'Efectivo'},
      onlineHtml=onlineCut.items.length?'<details class="finance-cut-online" data-close-online><summary><div><strong>Cobros en línea · Openpay</strong><small>'+plural(onlineCut.items.length,'cobro','cobros')+' verificados automáticamente. No se cuentan: solo quedan en el reporte del corte.</small></div><b>'+money(onlineCut.totalCents/100)+'</b></summary><div class="finance-cut-online-list" role="list">'+onlineCut.items.map(function(it){return '<div role="listitem"><span>'+(it.folio?'Recibo '+String(it.folio).padStart(6,'0')+' · ':'')+esc(name(it.patient_id))+'</span><small>'+esc(onlineLabels[it.method]||it.method)+' · '+esc(sinceLabel(it.paid_at))+'</small><b>'+money(it.cents/100)+'</b></div>';}).join('')+'</div></details>':'';
    function diff(v){return Math.abs(v)<.01?money(0):(v>0?'+':'−')+money(Math.abs(v));}
    var d=dialog('<form class="finance-cut-form" novalidate><h2>Corte de caja</h2><p>'+esc(branch)+' · '+esc(actorName(s.opened_by))+' · abierta '+esc(openedLabel(s.opened_at))+' · '+esc(closeDuration(s.opened_at))+'</p>'
      +'<p class="finance-cut-lead">Cuenta el efectivo y revisa las demás formas de pago contra terminales y comprobantes. Escribe lo que encontraste.</p>'
      +'<div class="finance-cut-table" role="table" aria-label="Corte por forma de pago"><div class="finance-cut-row finance-cut-head" role="row"><span role="columnheader">Forma de pago</span><span role="columnheader">Debe haber</span><span role="columnheader">Se contó</span><span role="columnheader">Diferencia</span></div>'
      +methods.map(function(method){return '<div class="finance-cut-row" role="row" data-close-method="'+method+'"><div role="cell"><strong>'+labels[method]+'</strong><small>'+hints[method]+'</small></div><b role="cell" data-label="Debe haber">'+money(expected[method])+'</b><label class="finance-money-field" role="cell" data-label="Se contó"><span class="sr-only">'+labels[method]+': lo que se contó</span><span class="finance-money-box"><b aria-hidden="true">$</b><input name="count_'+method+'" data-close-count="'+method+'" type="number" min="0" step="0.01" inputmode="decimal" value="'+(expected[method]===0?'0.00':'')+'" required placeholder="0.00"></span></label><output role="cell" data-label="Diferencia" data-close-variance="'+method+'">—</output></div>';}).join('')
      +'<div class="finance-cut-row finance-cut-total" role="row"><strong role="cell">Total</strong><b role="cell" data-label="Debe haber">'+money(expectedTotal)+'</b><b role="cell" data-label="Se contó" data-close-declared>—</b><output role="cell" data-label="Diferencia" data-close-total>—</output></div></div>'
      +onlineHtml
      +'<details class="finance-cut-coins"><summary>Contar billetes y monedas <span>Opcional</span></summary><div>'+[1000,500,200,100,50,20,10,5,2,1,.5].map(function(value){return '<label><span>'+(value<1?'50¢':'$'+value.toLocaleString('es-MX'))+'</span><input type="number" min="0" step="1" inputmode="numeric" value="0" data-denomination="'+value+'" aria-label="Cuántos de '+(value<1?'50 centavos':value+' pesos')+'"></label>';}).join('')+'</div><p>La suma se escribe sola en el efectivo contado.</p></details>'
      +'<section class="finance-cut-issue" data-close-resolution hidden><div><strong data-close-resolution-total></strong><p>Elige el motivo para que quede registrado en el corte.</p></div><label>Motivo de la diferencia<select name="varianceReason"><option value="">Selecciona</option><option value="capture_error">Error de captura</option><option value="bank_pending">Movimiento bancario pendiente</option><option value="unregistered_income">Ingreso no registrado</option><option value="unregistered_withdrawal">Retiro no registrado</option><option value="terminal_difference">Diferencia de terminal</option><option value="other">Otro</option></select></label></section>'
      +'<div class="finance-form-grid"><label>Tipo de cierre<select name="closeType"><option value="shift">Cierre de turno</option><option value="day">Cierre del día</option></select></label><label class="wide">Notas del turno<textarea name="notes" maxlength="1000" placeholder="Opcional: incidencias, comprobantes pendientes o aclaraciones"></textarea></label></div>'
      +'<p role="status" data-cut-feedback hidden></p><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Hacer corte</button></div></form>'),f=d.querySelector('form'),resolution=f.querySelector('[data-close-resolution]'),reason=f.elements.varianceReason;
    // Una casilla vacía todavía no es una diferencia: el aviso y el motivo solo cuentan lo que ya se escribió.
    // Al guardar, el navegador señala la primera casilla que falte (antes el botón no hacía nada y no decía por qué).
    function snapshot(){var declared={},variances={},total=0,varianceTotal=0,complete=true,hasVariance=false;methods.forEach(function(method){var field=f.elements['count_'+method],raw=field.value,value=raw===''?NaN:Number(raw),blank=!Number.isFinite(value);if(blank){complete=false;value=0;}declared[method]=Math.round(value*100)/100;variances[method]=Math.round((declared[method]-expected[method])*100)/100;total+=declared[method];if(!blank){varianceTotal+=variances[method];if(Math.abs(variances[method])>=.01)hasVariance=true;}var output=f.querySelector('[data-close-variance="'+method+'"]');output.textContent=blank?'—':diff(variances[method]);output.dataset.tone=blank?'':Math.abs(variances[method])<.01?'ok':variances[method]>0?'over':'short';});total=Math.round(total*100)/100;varianceTotal=Math.round(varianceTotal*100)/100;f.querySelector('[data-close-declared]').textContent=complete?money(total):'—';var totalOut=f.querySelector('[data-close-total]');totalOut.textContent=complete?diff(varianceTotal):'—';totalOut.dataset.tone=!complete?'':Math.abs(varianceTotal)<.01?'ok':varianceTotal>0?'over':'short';resolution.hidden=!hasVariance;reason.required=hasVariance;f.querySelector('[data-close-resolution-total]').textContent=Math.abs(varianceTotal)<.01?'Las diferencias se compensan entre sí':(varianceTotal>0?'Sobran ':'Faltan ')+money(Math.abs(varianceTotal));return {declared:declared,variances:variances,total:total,varianceTotal:varianceTotal,complete:complete,hasVariance:hasVariance};}
    f.querySelectorAll('[data-close-count]').forEach(function(input){input.addEventListener('input',snapshot);});
    f.querySelectorAll('[data-denomination]').forEach(function(input){input.addEventListener('input',function(){var total=0;f.querySelectorAll('[data-denomination]').forEach(function(field){total+=Number(field.dataset.denomination)*Number(field.value||0);});f.elements.count_cash.value=(Math.round(total*100)/100).toFixed(2);snapshot();});});
    function restoreCounts(values){
      methods.forEach(function(method){f.elements['count_'+method].value=values.declared[method];});
      f.elements.varianceReason.value=values.reason;f.elements.notes.value=values.notes;f.elements.closeType.value=values.type;
    }
    var feedback=f.querySelector('[data-cut-feedback]');
    function cutFeedback(text){feedback.hidden=false;feedback.textContent=text;}
    if(previousCounts){restoreCounts(previousCounts);cutFeedback('Hubo movimientos nuevos. Revisa el total actualizado antes de confirmar.');}
    snapshot();
    var closing=false;
    f.onsubmit=async function(e){e.preventDefault();if(closing)return;var snap=snapshot();if(!f.reportValidity()||!snap.complete)return;var notes=f.elements.notes.value.trim();try{
      closing=true;
      var verified=await q(window.sb.rpc('smyl_cash_session_expected',{p_session_id:s.id}));
      if(verified==null||!Number.isFinite(Number(verified)))throw new Error('No se pudo verificar el efectivo del turno. Revisa la conexión y vuelve a intentar el corte.');
      if(!d.open||!d.contains(f))return;
      if(cents(verified)!==cents(expected.cash)){
        var counts={declared:snap.declared,reason:reason.value,notes:notes,type:f.elements.closeType.value};
        await reload();
        if(!state.loaded)throw new Error('No pudimos actualizar los movimientos. Tus importes siguen en el formulario.');
        if(!d.open||!d.contains(f))return;
        close();
        var updated=state.sessions.find(function(session){return session.id===s.id&&session.status==='open';});
        if(updated)openCloseCash(updated,counts);
        if(!updated)notify('Esta caja ya está cerrada.','info');
        return;
      }
      var audit='Cierre '+(f.elements.closeType.value==='day'?'del día':'de turno')+'. Conciliación: '+methods.map(function(method){return labels[method]+' esperado '+money(expected[method])+', reportado '+money(snap.declared[method])+', diferencia '+money(snap.variances[method]);}).join('; ')+(snap.hasVariance&&reason.value?'. Motivo: '+reason.options[reason.selectedIndex].text:'')+(notes?'. Notas: '+notes:'');var recon={type:f.elements.closeType.value==='day'?'day':'shift',methods:methods.map(function(method){return {method:method,expected:expected[method],reported:snap.declared[method]};}),reason:snap.hasVariance&&reason.value?reason.options[reason.selectedIndex].text:'',notes:notes};var row=await rpc('smyl_close_cash_session',{p_session_id:s.id,p_expected_revision:s.revision,p_counted_cash:snap.declared.cash,p_notes:audit.slice(0,1000),p_reconciliation:recon});if(Array.isArray(row))row=row[0];close();
      if(row&&row.expected_cash!=null&&cents(row.expected_cash)!==cents(expected.cash)){
        await reload('Corte guardado con el total final del turno. Consulta el desglose en Cortes anteriores.');return;
      }
      await reload('Corte guardado. '+(!snap.hasVariance?'Sin diferencia.':Math.abs(snap.varianceTotal)<.01?'Las diferencias se compensan entre sí.':(snap.varianceTotal>0?'Sobraron ':'Faltaron ')+money(Math.abs(snap.varianceTotal))+'.'));}catch(err){cutFeedback(message(err));}finally{closing=false;}};
  }
  // Alta/edición de datos fiscales del paciente (cliente de facturación): captura a mano o desde la constancia con IA.
  function openFiscal(patientId,afterSave){
    var current=state.fiscal.find(function(f){return f.patient_id===patientId;});
    if(!window.SmylFiscalCapture||!window.SmylFiscalRules){notify('El módulo de datos fiscales todavía está cargando. Intenta de nuevo.','error');return;}
    window.SmylFiscalCapture.open({tenant:state.tenant,actor:state.actor,patientId:patientId,patientName:name(patientId),current:current,
      onSaved:async function(){await reload('Datos fiscales guardados. Aún no se emitió ningún CFDI.');if(afterSave)await afterSave();}});
  }
  function fiscalReady(patientId){var profile=state.fiscal.find(function(f){return f.patient_id===patientId;});return !!profile&&(!window.SmylFiscalRules||window.SmylFiscalRules.perfilListo(profile));}
  // «Facturar» desde el recibo: si el paciente ya tiene datos válidos prepara el CFDI; si no, abre el alta de datos fiscales y continúa al guardarlos.
  function startInvoice(payment){
    if(!state.canInvoice)return notify('Tu rol no permite preparar facturas.','error');
    if(fiscalReady(payment.patient_id))return prepareCfdi(payment);
    openFiscal(payment.patient_id,function(){return prepareCfdi(payment);});
  }
  function openIssuerFiscal(){
    if(!state.canInvoice)return notify('Tu rol no permite configurar al emisor.','error');
    var current=state.issuer||{},regimes=REGIMES.slice();
    if(current.fiscal_regime&&!regimes.some(function(r){return r[0]===current.fiscal_regime;}))regimes.push([current.fiscal_regime,'Otro régimen']);
    var d=dialog('<form class="billing-issuer" novalidate><h2>Datos fiscales de la clínica</h2><p>Son los datos con los que se emitirán tus facturas. Cópialos de tu Constancia de Situación Fiscal. SMYL no guarda certificados ni contraseñas del SAT.</p><div class="finance-form-grid"><label class="wide">Razón social<input name="legal" maxlength="240" value="'+esc(current.legal_name||'')+'" placeholder="Como aparece en tu constancia, sin «S.A. de C.V.» si no lo lleva" autocomplete="organization" required></label><label>RFC<input name="rfc" maxlength="13" value="'+esc(current.rfc||'')+'" placeholder="12 o 13 caracteres" autocapitalize="characters" spellcheck="false" required></label><label>Código postal fiscal<input name="postal" inputmode="numeric" maxlength="5" value="'+esc(current.tax_postal_code||'')+'" placeholder="5 dígitos" required></label><label class="wide">Régimen fiscal<select name="regime" required><option value="">Elige tu régimen</option>'+regimes.map(function(r){return '<option value="'+r[0]+'"'+(r[0]===current.fiscal_regime?' selected':'')+'>'+r[0]+' · '+esc(r[1])+'</option>';}).join('')+'</select></label><label>Serie de facturas<input name="series" maxlength="10" value="'+esc(current.invoice_series||'A')+'" required><small>Prefijo del folio. Casi siempre es «A».</small></label><label class="wide finance-confirm"><input name="reviewed" type="checkbox" '+(current.fiscal_status==='reviewed'?'checked':'')+'> Confirmo que estos datos coinciden con mi Constancia de Situación Fiscal vigente.</label></div><div class="finance-form-error" data-form-error hidden></div><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Guardar datos</button></div></form>');
    var f=d.querySelector('form'),err=f.querySelector('[data-form-error]');
    f.elements.rfc.addEventListener('input',function(){this.value=this.value.toUpperCase().replace(/[^A-ZÑ&0-9]/g,'');});
    f.elements.postal.addEventListener('input',function(){this.value=this.value.replace(/\D/g,'');});
    f.onsubmit=async function(e){e.preventDefault();err.hidden=true;
      var legal=f.elements.legal.value.trim(),rfc=f.elements.rfc.value.trim().toUpperCase(),postal=f.elements.postal.value.trim(),series=f.elements.series.value.trim().toUpperCase();
      var problem=legal.length<2?'Escribe la razón social.':!/^[A-ZÑ&]{3,4}[0-9]{6}[A-Z0-9]{3}$/.test(rfc)?'El RFC no tiene un formato válido (12 caracteres para empresas, 13 para personas).':!f.elements.regime.value?'Elige el régimen fiscal.':!/^\d{5}$/.test(postal)?'El código postal fiscal debe tener 5 dígitos.':!/^[A-Z0-9-]{1,10}$/.test(series)?'La serie solo puede llevar letras, números y guiones (máximo 10).':!f.elements.reviewed.checked?'Confirma que revisaste los datos contra tu constancia.':'';
      if(problem){err.textContent=problem;err.hidden=false;return;}
      try{await rpc('smyl_save_issuer_fiscal_profile',{p_legal_name:legal,p_rfc:rfc,p_fiscal_regime:f.elements.regime.value,p_tax_postal_code:postal,p_invoice_series:series,p_reviewed:true});close();await reload('Datos fiscales guardados. No se transmitió información a terceros.');}
      catch(ex){err.textContent=message(ex);err.hidden=false;}};
  }
  function openPacReadiness(){var current=state.pac||{},d=dialog('<form><h2>Preparar PAC sandbox</h2><p>Registra únicamente el nombre del proveedor y confirmaciones operativas. Las credenciales y certificados nunca deben capturarse aquí.</p><div class="finance-form-grid"><label class="wide">Proveedor PAC seleccionado<input name="provider" maxlength="120" value="'+esc(current.provider_name||'')+'" placeholder="Proveedor autorizado consultado en SAT"></label><label class="wide finance-confirm"><input name="authorized" type="checkbox" '+(current.provider_authorization_checked_at?'checked':'')+'> Verifiqué al proveedor en la lista oficial vigente del SAT.</label><label class="wide finance-confirm"><input name="sandbox" type="checkbox" '+(current.sandbox_account_confirmed_at?'checked':'')+'> La clínica cuenta con acceso confirmado al ambiente sandbox.</label><label class="wide finance-confirm"><input name="policy" type="checkbox" '+(current.fiscal_policy_reviewed_at?'checked':'')+'> Contador o responsable fiscal revisó claves, impuestos, forma y método de pago.</label></div><div class="finance-fiscal-warning">Guardar esto no conecta al PAC ni valida credenciales. La integración servidor a servidor seguirá bloqueada hasta configurarla fuera del navegador.</div><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Guardar preparación</button></div></form>');d.querySelector('form').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);try{await rpc('smyl_set_cfdi_pac_readiness',{p_provider_name:f.get('provider'),p_authorization_checked:f.get('authorized')==='on',p_sandbox_confirmed:f.get('sandbox')==='on',p_policy_reviewed:f.get('policy')==='on'});close();await reload('Preparación fiscal actualizada. No se conectó ni se enviaron credenciales a un PAC.');}catch(err){notify(message(err),'error');}};}
  function planCfdiCancellation(draft){if(!draft)return;var labels={'01':'Errores con relación','02':'Errores sin relación','03':'No se llevó a cabo la operación','04':'Operación nominativa en factura global'},d=dialog('<form><h2>Planear cancelación</h2><p>Aquí solo se guarda el plan (motivo y, si aplica, el UUID del comprobante que sustituye). Después podrás enviarlo a Facturapi sandbox desde el comprobante.</p><div class="finance-form-grid"><label>Motivo SAT<select name="reason">'+Object.keys(labels).map(function(k){return '<option value="'+k+'">'+k+' · '+labels[k]+'</option>';}).join('')+'</select></label><label>UUID sustituto<input name="replacement" placeholder="Obligatorio sólo para motivo 01"></label><label class="wide">Nota interna<textarea name="note" maxlength="500"></textarea></label><label class="wide finance-confirm"><input name="confirm" type="checkbox" required> Entiendo que guardar el plan no cancela el CFDI: la cancelación se envía en un segundo paso.</label></div><div class="finance-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Guardar plan local</button></div></form>'),f=d.querySelector('form');function sync(){f.elements.replacement.required=f.elements.reason.value==='01';f.elements.replacement.disabled=f.elements.reason.value!=='01';if(f.elements.replacement.disabled)f.elements.replacement.value='';}f.elements.reason.onchange=sync;sync();f.onsubmit=async function(e){e.preventDefault();var x=new FormData(f);try{await rpc('smyl_plan_cfdi_cancellation',{p_id:crypto.randomUUID(),p_idempotency_key:crypto.randomUUID(),p_draft_id:draft.id,p_reason_code:x.get('reason'),p_replacement_uuid:x.get('replacement')||null,p_note:x.get('note')});close();await reload('Plan de cancelación guardado. Aún no se envió: hazlo desde el comprobante.');}catch(err){notify(message(err),'error');}};}
  function openPatientBilling(patientId){if(window.SmylPatient360&&window.SmylPatient360.forBilling){window.SmylPatient360.forBilling(patientId);return;}window.verPaciente(patientId);}
  async function prepareCfdi(payment){if(!state.canInvoice)return notify('Tu rol no permite preparar facturas.','error');var profile=state.fiscal.find(function(f){return f.patient_id===payment.patient_id;});if(!profile||!fiscalReady(payment.patient_id)){openFiscal(payment.patient_id,function(){return prepareCfdi(payment);});return;}if(!state.issuer||state.issuer.fiscal_status!=='reviewed'){state.tab='fiscal';render();notify('Completa y revisa primero los datos fiscales del emisor.','error');openIssuerFiscal();return;}if(!window.confirm('Se preparará un borrador CFDI 4.0 con emisor, receptor y conceptos pagados. Esto no consulta, timbra ni envía información al SAT o a un PAC.'))return;try{await rpc('smyl_prepare_cfdi_draft_v3',{p_id:crypto.randomUUID(),p_idempotency_key:crypto.randomUUID(),p_payment_id:payment.id});state.tab='fiscal';state.fiscalFilter='drafts';await reload('Borrador fiscal preparado con emisor, receptor y conceptos. Ejecuta la prevalidación local antes de conectar un PAC sandbox.');}catch(err){notify(message(err),'error');}}
  async function validateCfdiDraft(draft){if(!state.canInvoice)return notify('Tu rol no permite validar facturas.','error');if(!draft)return;if(!window.confirm('Se revisarán reglas locales de CFDI 4.0. Esta comprobación no consulta catálogos del SAT y no sustituye la validación de un PAC sandbox.'))return;try{var row=await rpc('smyl_validate_cfdi_draft_sandbox',{p_draft_id:draft.id});if(Array.isArray(row))row=row[0];await reload(row.sandbox_status==='passed'?'Prevalidación local aprobada. Aún falta validar y timbrar con un PAC sandbox.':'El borrador quedó bloqueado. Revisa los datos fiscales y las claves de servicio indicadas.');}catch(err){notify(message(err),'error');}}
  function openReceiptDetails(receipt){
    if(!receipt)return;var item=fiscalReceiptItem(receipt),payment=item.payment,lines=receiptLines(receipt),folio=String(receipt.folio||0).padStart(6,'0'),refund=payment?(acctIndex().refundByPayment.get(payment.id)||[]).reduce(function(sum,r){return sum+cents(r.amount);},0)/100:0,appliedC=lines.reduce(function(sum,line){return sum+cents(line.amount);},0),applied=appliedC/100,credit=Math.max(0,cents(payment&&payment.amount)-appliedC)/100,branch=payment&&by(state.branches,payment.branch_id),method=payment?(PAYMENT_METHODS[payment.method]||payment.method):'—',fiscalAction='';
    if(state.canInvoice&&payment){if(item.code==='ready')fiscalAction='<button type="button" class="btn btn-primary" data-receipt-invoice>Preparar factura</button>';else if(item.code==='profile')fiscalAction='<button type="button" class="btn btn-primary" data-receipt-profile>Completar datos fiscales</button>';else if(item.code==='issuer')fiscalAction='<button type="button" class="btn btn-primary" data-receipt-issuer>Configurar emisor</button>';else if(item.draft)fiscalAction='<button type="button" class="btn btn-primary" data-receipt-fiscal>Ir a Facturación</button>';else if(item.code==='review')fiscalAction='<button type="button" data-receipt-account>Revisar cuenta</button>';}
    var services=lines.length?lines.map(function(line){var charge=line.charge;return '<article><div><strong>'+esc(receiptConcept(charge))+'</strong><small>'+Number(charge.quantity||1)+' × '+money(charge.unit_price)+(Number(charge.discount_amount||0)>0?' · descuento '+money(charge.discount_amount):'')+'</small></div><strong>'+money(line.amount)+'</strong></article>';}).join(''):'<div class="finance-receipt-no-services"><strong>Saldo a favor</strong><p>Este pago todavía no está aplicado a un servicio.</p></div>';
    var fiscalCopy=item.code==='ready'?'Este pago está aplicado y puede iniciar su proceso fiscal.':item.code==='profile'?'Agrega los datos fiscales del paciente para preparar su factura.':item.code==='issuer'?'Revisa los datos fiscales de la clínica antes de preparar la factura.':item.code==='issued'?'La factura de este pago ya fue emitida.':item.draft?'El borrador fiscal está disponible para continuar su revisión.':item.label==='Pago por aplicar'?'Aplica el pago a sus conceptos antes de preparar una factura.':item.label==='Reembolso registrado'?'El recibo incluye un reembolso y requiere revisión antes de facturar.':'Revisa la cuenta para definir el siguiente paso fiscal.';
    var fiscalBadge=item.code==='issued'?'CFDI emitido':item.code==='ready'?'Listo para facturar':item.code==='review'?'Revisión necesaria':item.draft?'Borrador en proceso':'Pendiente';
    var paymentSummary=refund?'<div class="finance-receipt-adjustments" aria-label="Resumen después del reembolso"><div><span>Pago original</span><strong>'+money(payment&&payment.amount)+'</strong></div><div data-tone="danger"><span>Reembolsado</span><strong>−'+money(refund)+'</strong></div><div data-total><span>Neto del pago</span><strong>'+money(Math.max(0,Number(payment&&payment.amount||0)-refund))+'</strong></div></div>':'';
    var details='<details class="finance-receipt-meta"><summary><span><small>DATOS DEL PAGO</small> Método, sucursal y responsable</span><i aria-hidden="true">⌄</i></summary><dl><div><dt>Método</dt><dd>'+esc(method)+'</dd></div><div><dt>Sucursal</dt><dd>'+esc(branch&&branch.name||'Clínica')+'</dd></div><div><dt>Referencia</dt><dd>'+esc(payment&&payment.reference||'Sin referencia')+'</dd></div><div><dt>Registrado por</dt><dd>'+esc(actorName(payment&&payment.created_by||receipt.issued_by))+'</dd></div>'+(credit?'<div><dt>Saldo a favor</dt><dd>'+money(credit)+'</dd></div>':'')+(refund?'<div data-tone="danger"><dt>Reembolsado</dt><dd>−'+money(refund)+'</dd></div>':'')+'</dl></details>';
    var d=dialog('<section class="finance-receipt-detail"><header class="finance-receipt-head"><div><span class="finance-receipt-paid"><i aria-hidden="true">✓</i> Pago confirmado</span><h2>'+money(payment&&payment.amount)+' <em>MXN</em></h2><p>'+esc(payment?name(payment.patient_id):'Paciente')+' · '+esc(date(receipt.issued_at||(payment&&payment.paid_at),true))+'</p><small>Recibo #'+folio+'</small></div><button type="button" data-close aria-label="Cerrar recibo">×</button></header><div class="finance-receipt-detail-body"><section class="finance-receipt-services"><div><span>CONCEPTOS</span><h3>Servicios cobrados</h3></div>'+services+'<div class="finance-receipt-total"><span>Total pagado</span><strong>'+money(payment&&payment.amount)+' <em>MXN</em></strong></div>'+paymentSummary+'</section>'+details+'</div><footer class="finance-receipt-footer"><section class="finance-receipt-fiscal" data-tone="'+item.tone+'"><span aria-hidden="true">'+(item.tone==='paid'?'✓':'!')+'</span><div><div class="finance-receipt-fiscal-title"><small>FACTURACIÓN</small><em>'+esc(fiscalBadge)+'</em></div><strong>'+esc(item.label)+'</strong><p>'+esc(fiscalCopy)+'</p></div>'+fiscalAction+'</section><div class="finance-receipt-footer-actions"><div class="finance-receipt-action-copy"><strong>Compartir comprobante</strong><small>Entrega una copia al paciente.</small></div><div class="finance-receipt-action-buttons"><button type="button" data-receipt-print><span aria-hidden="true">⇩</span> Descargar o imprimir</button><button type="button" class="btn btn-primary" data-receipt-share><span aria-hidden="true">↗</span> Enviar recibo</button></div><p data-receipt-feedback aria-live="polite"></p></div><small class="finance-receipt-legal">Comprobante interno de pago. No sustituye un CFDI.</small></footer></section>','finance-receipt-dialog');
    (function(){var inv=window.SmylInventory,box=d.querySelector('.finance-receipt-services');if(!inv||!inv.consumptionDetail||!box)return;var ids=Array.from(new Set(lines.map(function(l){return l.charge.appointment_id;}).filter(Boolean)));if(!ids.length)return;Promise.all(ids.map(function(id){return inv.consumptionDetail(id);})).then(function(all){var done=all.filter(function(x){return x.state==='done';});if(!done.length||!d.contains(box))return;var cost=done.reduce(function(a,x){return a+x.cost;},0),rows=[];done.forEach(function(x){x.lines.forEach(function(l){rows.push('<li>'+esc(l.name)+' × '+Number(l.quantity).toLocaleString('es-MX',{maximumFractionDigits:3})+'</li>');});});box.insertAdjacentHTML('beforeend','<div class="finance-receipt-material"><span>MATERIAL USADO · SOLO INTERNO</span><ul>'+rows.join('')+'</ul><small>'+(cost>0?'Costo '+money(cost)+' · ':'')+'No aparece en el recibo ni en la factura.</small></div>');}).catch(function(){});})();
    var print=d.querySelector('[data-receipt-print]'),share=d.querySelector('[data-receipt-share]'),invoice=d.querySelector('[data-receipt-invoice]'),profile=d.querySelector('[data-receipt-profile]'),issuer=d.querySelector('[data-receipt-issuer]'),fiscal=d.querySelector('[data-receipt-fiscal]'),account=d.querySelector('[data-receipt-account]');if(print)print.onclick=function(){Promise.resolve(printReceipt(receipt)).then(function(){receiptActionFeedback(print,'Vista de impresión preparada.');});};if(share&&payment)share.onclick=function(){shareReceipt(payment,receipt,share);};if(invoice)invoice.onclick=function(){close();prepareCfdi(payment);};if(profile)profile.onclick=function(){close();openPatientBilling(payment.patient_id);};if(issuer)issuer.onclick=function(){close();state.tab='fiscal';render();openIssuerFiscal();};if(fiscal)fiscal.onclick=function(){close();state.tab='fiscal';state.fiscalFilter=invoiceBucket(item.draft);render();var target=document.querySelector('[data-draft-id="'+item.draft.id+'"]');if(target)target.scrollIntoView({block:'center'});};if(account)account.onclick=function(){close();openAccount(payment.patient_id);};
  }
  async function printReceipt(r){try{await window.SmylSecurity.recordExport({export_type:'receipt_pdf',entity_type:'receipt',entity_id:r.id,record_count:1,purpose:'fiscal'});}catch(e){notify(e.message||'No se pudo registrar la exportación.','error');return;}var p=by(state.payments,r.payment_id),host=document.getElementById('finance-print'),branch=p&&by(state.branches,p.branch_id),lines=receiptLines(r),concepts=lines.map(function(line){return '<div class="finance-print-line"><span>'+esc(receiptConcept(line.charge))+'</span><strong>'+money(line.amount)+'</strong></div>';}).join('');host.innerHTML='<header><span>PAGO CONFIRMADO</span><h1>Recibo #'+String(r.folio).padStart(6,'0')+'</h1><p>'+date(r.issued_at,true)+'</p></header><section class="finance-print-patient"><small>Paciente</small><h2>'+esc(p?name(p.patient_id):'Paciente')+'</h2></section><section class="finance-print-lines">'+(concepts||'<p>Pago pendiente de aplicar a servicios.</p>')+'<div class="finance-print-line total"><span>Total pagado</span><strong>'+money(p&&p.amount)+' MXN</strong></div></section><dl><dt>Método</dt><dd>'+esc(p?(PAYMENT_METHODS[p.method]||p.method):'—')+'</dd><dt>Sucursal</dt><dd>'+esc(branch?branch.name:'Clínica')+'</dd></dl><footer>Comprobante interno de pago. Este documento no es un CFDI ni sustituye una factura fiscal.</footer>';document.body.classList.add('finance-receipt-printing');window.print();setTimeout(function(){document.body.classList.remove('finance-receipt-printing');},500);}
  // La cabecera es la misma en las cuatro pestañas: un botón principal («Cobrar») y lo demás en «Más».
  // Abrir la caja, hacer el corte o terminar la configuración fiscal viven dentro de su pestaña, una sola vez.
  function renderFinanceActions(){
    var actions=document.querySelector('#p-caja .finance-head-actions');if(!actions)return;
    actions.innerHTML=state.canManage?'<details class="finance-more-actions finance-operations-menu"><summary>Más</summary><div><button type="button" id="finance-new-charge"><strong>Registrar cargo</strong><small>Anotar lo que un paciente debe por un servicio.</small></button><button type="button" id="finance-new-advance"><strong>Recibir anticipo</strong><small>El pago queda como saldo a favor del paciente.</small></button><button type="button" id="finance-from-proposal"><strong>Importar cotización</strong><small>Convertir una cotización aceptada en cargos.</small></button><button type="button" id="finance-no-show-fee"><strong>Política de inasistencia</strong><small>Cargo sugerido cuando un paciente no asiste.</small></button>'+(state.cashReviewReady?'<button type="button" id="finance-cash-threshold"><strong>Diferencias de caja</strong><small>Monto desde el que un corte queda por revisar.</small></button>':'')+'</div></details><button type="button" class="btn btn-primary" id="finance-guided-collection">Cobrar</button>':'';
    var menu=actions.querySelector('.finance-operations-menu');
    function bind(id,run){var b=actions.querySelector(id);if(b)b.onclick=function(){if(menu)menu.open=false;run();};}
    bind('#finance-guided-collection',function(){if(state.canCash&&!myOpenSession())openCash({thenCollect:true});else if(!guardStaleCash(openGuidedCollection))openGuidedCollection();});
    syncCollectButton();
    bind('#finance-new-charge',function(){openCharge(null,{mode:'charge'});});
    bind('#finance-from-proposal',function(){openProposalCharge();});
    bind('#finance-new-advance',function(){openPayment(null,{mode:'advance'});});
    bind('#finance-no-show-fee',function(){openNoShowFee();});
    bind('#finance-cash-threshold',function(){openCashThreshold();});
  }
  // La página se arma una sola vez, ya en su forma final (antes se armaba y otra rutina la reacomodaba).
  function build(){var page=el('section','pantalla finance-page');page.id='p-caja';
    page.innerHTML='<h1>Cobros y caja</h1><p class="finance-context" id="finance-context" aria-live="polite"></p><div class="finance-alerts" id="finance-alerts" role="region" aria-label="Avisos de Cobros y caja"></div><header class="finance-page-head finance-actionsbar"><div class="finance-head-actions"></div></header><div id="finance-feedback" aria-live="polite"></div>'
      +'<nav class="finance-tabcards" role="tablist" aria-label="Secciones de Cobros y caja">'+TABS.map(function(t){return '<button type="button" role="tab" id="finance-tab-'+t[0]+'" data-finance-tab="'+t[0]+'" aria-selected="'+String(t[0]===state.tab)+'" aria-controls="finance-panel-'+t[0]+'"'+(t[0]===state.tab?'':' tabindex="-1"')+'><span class="finance-tab-name">'+t[1]+'</span><strong class="finance-tab-figure">—</strong><small class="finance-tab-note"></small></button>';}).join('')+'</nav>'
      +'<section data-finance-panel="accounts" id="finance-panel-accounts" role="tabpanel" aria-labelledby="finance-tab-accounts"><article class="finance-card finance-list-card"><div class="finance-list-tools"><input id="finance-search" type="search" placeholder="Buscar paciente" aria-label="Buscar paciente por nombre" autocomplete="off"><div class="finance-chips" role="group" aria-label="Vistas de cuentas"><button type="button" data-account-filter="open" aria-pressed="true">Con saldo <em></em></button><button type="button" data-account-filter="overdue" aria-pressed="false">Vencidas <em></em></button><button type="button" data-account-filter="credit" aria-pressed="false">A favor <em></em></button><button type="button" data-account-filter="all" aria-pressed="false">Todas</button></div></div><section id="finance-visits" class="finance-visits" aria-live="polite" hidden></section><div id="finance-accounts"></div></article></section>'
      +'<section data-finance-panel="receipts" id="finance-panel-receipts" role="tabpanel" aria-labelledby="finance-tab-receipts" hidden><article class="finance-card finance-list-card"><div class="finance-receipts-toolbar"><div class="finance-list-tools finance-receipt-tools"><input type="search" id="finance-receipt-search" placeholder="Buscar recibo por paciente o folio" aria-label="Buscar recibo por paciente o folio en cualquier fecha" autocomplete="off"><button type="button" class="finance-link-action" id="finance-clear-search" hidden>Limpiar</button></div><div class="finance-list-tools" id="finance-pay-filters"><div class="finance-segment" role="group" aria-label="Periodo">'+PAY_PERIODS.map(function(p){return '<button type="button" data-pay-period="'+p[0]+'" aria-pressed="'+String(p[0]===state.payPeriod)+'">'+p[1]+'</button>';}).join('')+'</div><div class="finance-tools-end"><select id="finance-pay-method" aria-label="Forma de pago"><option value="">Todas las formas</option>'+METHOD_ORDER.map(function(m){return '<option value="'+m+'">'+PAYMENT_METHODS[m]+'</option>';}).join('')+'</select><button type="button" class="btn btn-secondary" id="finance-pay-export" title="Descarga en Excel los pagos del periodo">Exportar</button></div><div class="finance-date-range" id="finance-pay-range" hidden><label>Del <input type="date" id="finance-pay-from"></label><label>al <input type="date" id="finance-pay-to"></label></div></div></div><div id="finance-payments"></div></article></section>'
      +'<section data-finance-panel="cash" id="finance-panel-cash" role="tabpanel" aria-labelledby="finance-tab-cash" hidden><article class="finance-card finance-list-card finance-cash-card"><div id="finance-cash"></div></article></section>'
      +'<section data-finance-panel="fiscal" id="finance-panel-fiscal" role="tabpanel" aria-labelledby="finance-tab-fiscal" hidden><article class="finance-card finance-list-card finance-fiscal-card"><div id="finance-fiscal"></div></article></section>'
      +'<dialog id="finance-dialog" class="finance-dialog"></dialog>';
    document.querySelector('.contenido').append(page);var print=el('section','finance-print');print.id='finance-print';document.body.append(print);
    var tabs=Array.prototype.slice.call(page.querySelectorAll('[data-finance-tab]'));
    tabs.forEach(function(b,i){b.onclick=function(){showTab(b.dataset.financeTab);};b.onkeydown=function(e){if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft')return;e.preventDefault();var next=tabs[(i+(e.key==='ArrowRight'?1:tabs.length-1))%tabs.length];showTab(next.dataset.financeTab);next.focus();};});
    page.querySelectorAll('[data-account-filter]').forEach(function(b){b.onclick=function(){setAccountFilter(b.dataset.accountFilter);};});
    page.querySelector('#finance-search').oninput=function(){state.shown.accounts=PAGE_ROWS;renderVisits();renderAccounts();};
    var receiptSearch=page.querySelector('#finance-receipt-search');
    receiptSearch.oninput=function(){state.shown.payments=PAGE_ROWS;renderPayments();};
    page.querySelector('#finance-clear-search').onclick=function(){receiptSearch.value='';receiptSearch.oninput();receiptSearch.focus();};
    page.querySelectorAll('[data-pay-period]').forEach(function(b){b.onclick=function(){setPayPeriod(b.dataset.payPeriod);};});
    page.querySelector('#finance-pay-method').onchange=function(e){state.payMethod=e.currentTarget.value;state.shown.payments=PAGE_ROWS;renderPayments();};
    [['from','payFrom'],['to','payTo']].forEach(function(k){page.querySelector('#finance-pay-'+k[0]).onchange=function(e){if(!e.currentTarget.value)return;state[k[1]]=e.currentTarget.value;if(state.payFrom>state.payTo)state[k[0]==='from'?'payTo':'payFrom']=e.currentTarget.value;state.shown.payments=PAGE_ROWS;renderPayments();};});
    page.querySelector('#finance-pay-export').onclick=function(e){exportPayments(e.currentTarget);};
    // Un solo menú de fila abierto a la vez, y siempre a la vista: si la fila está al fondo de la pantalla, la página se desplaza lo justo;
    // y si es la última fila de la página (que recorta lo que se sale por abajo), el menú abre hacia arriba.
    page.addEventListener('toggle',function(e){var menu=e.target;if(!menu.classList||!menu.classList.contains('finance-row-menu')||!menu.open)return;page.querySelectorAll('.finance-row-menu[open]').forEach(function(other){if(other!==menu)other.open=false;});var box=menu.querySelector('div');menu.classList.remove('is-up');if(box&&box.getBoundingClientRect().bottom>page.getBoundingClientRect().bottom-4&&menu.getBoundingClientRect().top-page.getBoundingClientRect().top>box.offsetHeight+12)menu.classList.add('is-up');if(box)box.scrollIntoView({block:'nearest'});},true);
    page.querySelector('#finance-dialog').onclick=function(e){if(e.target===e.currentTarget)e.currentTarget.close();};
  }
  function navigation(){window.TITULOS.caja='Cobros y caja';var primary=document.querySelector('.pro-primary-nav');if(primary&&!primary.querySelector('[onclick="ir(\'caja\')"]')){var b=el('button','nav-item','Cobros y caja');b.type='button';b.setAttribute('onclick',"ir('caja')");var inventory=primary.querySelector('[onclick="ir(\'inventario\')"]');if(inventory)inventory.after(b);else primary.append(b);}var mobile=document.querySelector('.pro-mobile-nav');if(mobile&&!mobile.querySelector('[onclick="ir(\'caja\')"]')){var m=el('button','nav-item','Cobros y caja');m.type='button';m.setAttribute('onclick',"ir('caja')");var i=mobile.querySelector('[onclick="ir(\'inventario\')"]');if(i)i.after(m);else mobile.append(m);}}
  // ── Numerito en el menú: pacientes pendientes de cargo ─────────────────────────────────────────────────
  // Mismo criterio que la lista de Cobros (cita que llegó, sin cargo vigente, sin «sin cargo» y con servicio de precio ≠ $0), calculado con
  // la función de sólo lectura smyl_appointment_billing sin abrir Cobros. Sin permiso finance.read la función no devuelve nada y no se muestra.
  var navBadge={failures:0,busy:false,last:0};
  function renderNavBadge(count){document.querySelectorAll('[data-route="caja"]').forEach(function(button){var badge=button.querySelector('.pro-nav-count');if(!badge){badge=el('span','pro-nav-count');button.append(badge);}badge.textContent=count>99?'99+':String(count);badge.hidden=!count;if(count)badge.setAttribute('aria-label',count+(count===1?' paciente pendiente de cargo':' pacientes pendientes de cargo'));else badge.removeAttribute('aria-label');});navBadge.count=count;
    // El Inicio y el Centro de alertas suman «Cobros» a lo pendiente con este mismo conteo (solo si el rol puede leer finanzas).
    if(navBadge.sent!==count){navBadge.sent=count;window.dispatchEvent(new CustomEvent('smyl:billing-updated',{detail:{pending:count}}));}}
  async function refreshNavBadge(force){if(!window.tenantId||!window.sb||navBadge.busy||navBadge.failures>=3||document.visibilityState==='hidden')return;if(!force&&Date.now()-navBadge.last<15000)return;navBadge.busy=true;navBadge.last=Date.now();
    try{var since=new Date(Date.now()-14*864e5).toISOString(),ap=await q(window.sb.from('smyl_appointments').select('id').eq('tenant_id',window.tenantId).in('status',['arrived','in_progress','completed','no_show']).gte('starts_at',since).limit(200)),ids=(ap||[]).map(function(a){return a.id;}),rows=ids.length?await q(window.sb.rpc('smyl_appointment_billing',{p_appointment_ids:ids})):[];navBadge.failures=0;renderNavBadge((rows||[]).filter(function(r){return r.billing_state==='pending'||r.billing_state==='no_show_pending';}).length);}catch(e){navBadge.failures+=1;}finally{navBadge.busy=false;}}
  function startNavBadge(){var tries=0,boot=setInterval(function(){tries+=1;if(window.tenantId){clearInterval(boot);refreshNavBadge(true);}else if(tries>80)clearInterval(boot);},1500);setInterval(function(){refreshNavBadge(true);},90000);
    document.addEventListener('visibilitychange',function(){if(document.visibilityState==='visible')refreshNavBadge();});
    ['smyl:finance-updated','smyl:appointments-changed'].forEach(function(name){window.addEventListener(name,function(){refreshNavBadge(true);});});}

  function init(){
    build();
    var financeDialog=document.getElementById('finance-dialog');
    if(financeDialog&&financeDialog.parentNode!==document.body)document.body.append(financeDialog);
    buildBillingHolder();renderFinanceActions();navigation();startNavBadge();
    var previous=window.ir;
    window.ir=function(route){var result=previous(route);refreshNavBadge();if(route==='caja'){Promise.resolve(load(false)).then(function(){if(state.loaded)refreshVisits();});}return result;};
    window.SmylFinance=Object.freeze({
      reload:function(){return reload();},
      ensureBilling:ensureBilling,
      accountSummary:accountSummary,
      contactContext:contactContext,
      account:function(patientId){if(window.ir('caja')===false)return;function ready(){if(state.loading)return setTimeout(ready,60);if(!state.loaded)return load(true).then(ready);openAccount(patientId);}ready();},
      collect:function(patientId,patient){return new Promise(function(resolve){var waited=0,retried=false;function ready(){if(state.loading&&waited++<200)return setTimeout(ready,60);if(!state.loaded&&!retried){retried=true;return Promise.resolve(load(true)).then(ready,ready);}if(!state.loaded)return resolve({ok:false,reason:'load'});if(!state.canManage)return resolve({ok:false,reason:'role'});if(patientId&&patient&&!by(state.patients,patientId)){var parts=String(patient.name||'').trim().split(/\s+/);state.patients.push({id:patientId,nombre:patient.nombre||parts.shift()||'Paciente',apellido:patient.apellido||parts.join(' ')});}openGuidedCollection(patientId||'');resolve({ok:true});}ready();});},
      forPatient:function(patientId){if(window.ir('caja')===false)return;function ready(){if(state.loading)return setTimeout(ready,60);if(!state.loaded)return load(true).then(ready);if(!state.canManage)return notify('Tu rol puede consultar Cobros y caja, pero no registrar pagos.','error');openGuidedCollection(patientId);}ready();},
      fromProposal:function(id,options){if(window.ir('caja')===false)return;var refreshed=false;function ready(){if(state.loading)return setTimeout(ready,60);if((options&&options.decisionId&&!refreshed)||!state.loaded){refreshed=true;return load(true).then(ready);}openProposalCharge(id,null,options);}ready();},
      recentMovements:recentMovements,appointmentConcepts:appointmentConcepts});
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
