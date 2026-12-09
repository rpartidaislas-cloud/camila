/* SMYL · Etapa 2: agenda diaria, servicios y solicitudes de cita. */
(function () {
  'use strict';
  var DAYS = ['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'];
  var STATUS = { confirmed:'Confirmada', arrived:'Ya llegó', in_progress:'En consulta', completed:'Terminada', no_show:'No vino', cancelled:'Cancelada' };
  var NEXT = { confirmed:[['arrived','Ya llegó'],['no_show','No vino'],['cancelled','Cancelar cita']], arrived:[['in_progress','Pasar a consulta'],['cancelled','Cancelar cita']], in_progress:[['completed','Terminar consulta'],['cancelled','Cancelar cita']] };
  var state = { billing:{}, previsit:{}, canFinance:false, loaded:false, loading:false, reloadAfterLoad:false, calendarTodayPending:true, loadGeneration:0, loadingTenant:null, tenant:null, date:calendarDay(window.SmylScheduleClock?window.SmylScheduleClock.todayKey(window.SmylScheduleClock.fallbackTimezone):localDateKey(new Date())), view:'week', tab:'calendar', branch:'', professional:'', room:'', googleChangeId:null, canManage:false, canManagePatients:false, canReadClinical:false, branches:[], rooms:[], professionals:[], professionalBranches:[], services:[], professionalServices:[], hours:[], clinicHours:[], patients:[], appointments:[], blocks:[], requests:[], intakes:[], reminders:[], negotiations:[], negotiationProposals:[], negotiationDeliveries:[], roles:[], rolePermissions:[], memberRoles:[] };
  var loadGeneration = 0;
  state.chatReviews = [];
  state.confirmationIssues = [];

  // Agenda también funciona con una versión anterior del servidor durante el despliegue.
  async function requestInfo(name){
    try{
      var rows=await rpc(name,{});
      return Array.isArray(rows)?rows:[];
    }catch(error){
      if(error&&(/^(PGRST202|42883)$/.test(error.code)||/schema cache|does not exist/i.test(error.message||'')))return [];
      return null;
    }
  }
  function chatReview(request){
    if(!request||request.source!=='assistant'||!request.chat_consent_at||!request.lana_conversation_id)return null;
    return state.chatReviews.find(function(review){return review.request_id===request.id;})||null;
  }
  function issueFor(id){return state.confirmationIssues.find(function(issue){return issue.request_id===id;});}
  function requestSummary(row){
    var branch=byId(state.branches,row.preferred_branch_id||row.branch_id),professional=byId(state.professionals,row.preferred_professional_id||row.professional_id),service=byId(state.services,row.service_id);
    var start=row.requested_start||row.starts_at,branchId=branch&&branch.id;
    var when=start?fmtDate(new Date(start),{weekday:'short',day:'numeric',month:'short',year:'numeric'},branchId)+' · '+fmtTime(start,branchId)+(row.requested_end?' a '+fmtTime(row.requested_end,branchId):''):'Horario por acordar';
    return {when:when,where:[professional&&professional.display_name,branch&&branch.name].filter(Boolean).join(' · '),service:service&&service.name||'Servicio por revisar'};
  }
  function chatDeliveryNote(review){
    if(review.delivery_status==='failed')return 'El aviso al profesional falló. Confirma su disponibilidad directamente.';
    if(review.delivery_status==='sent')return 'Aviso enviado al profesional por WhatsApp.';
    if(!review.professional_has_account&&!review.professional_has_whatsapp)return 'Sin cuenta ni WhatsApp vinculados. El equipo debe consultar al profesional antes de aprobar.';
    if(!review.professional_has_whatsapp)return 'El profesional puede revisarla en Agenda. No tiene WhatsApp vinculado.';
    if(review.delivery_status==='pending'||review.delivery_status==='processing')return 'Aviso al profesional en proceso.';
    return 'Verifica la disponibilidad con el profesional antes de aprobar.';
  }
  function chatRequestCard(request,review,holdCopy){
    var details=requestSummary(request),id=esc(request.id),mine=review.assigned_to_me,actions=[];
    var linked=review.patient_linked&&review.linked_patient_id&&review.linked_patient_name;
    if(review.can_approve&&linked)actions.push('<button type="button" class="btn btn-primary" data-chat-approve="'+id+'">Aprobar y confirmar</button>');
    var canLink=state.canManagePatients&&state.canReadClinical&&!review.patient_linked&&!review.linked_patient_id;
    if(state.canMessage)actions.push('<button type="button" class="btn btn-secondary" data-request-chat="'+id+'"'+(canLink?' data-link-for-agenda':'')+'>'+(canLink?'Vincular paciente':'Abrir conversación')+'</button>');
    if(state.canManage)actions.push('<button type="button" class="schedule-request-link" data-request-reject="'+id+'">Rechazar</button>');
    var next='';
    if(Date.parse(request.requested_start)<=Date.now()||Date.parse(request.requester_expires_at)<=Date.now())next='La solicitud venció. Acuerda otro horario con el paciente.';
    else if(!review.patient_linked)next=review.linked_patient_id?'La ficha del chat cambió. Verifica el vínculo con la solicitud antes de continuar.':canLink&&state.canMessage?'Vincula al paciente desde Mensajes para aprobar la cita.':'Requiere verificación de recepción. El equipo con acceso a la ficha debe revisar el vínculo en Mensajes.';
    else if(!linked)next='Se necesita acceso a la ficha para verificar la identidad.';
    else if(!review.can_approve)next='El equipo autorizado debe revisar los datos y la disponibilidad antes de aprobar.';
    else if(review.requires_manual_verification)next='Comprueba que la ficha corresponde a quien solicitó la cita.';
    return '<article class="schedule-request schedule-chat-request" data-stage="chat-review" data-review-id="'+id+'" tabindex="-1" data-assigned="'+Boolean(mine)+'"><div><div class="schedule-request-stage"><span>'+(mine?'Para tu aprobación':'Por aprobar')+' · WhatsApp</span></div>'+
      '<strong>'+esc(request.requester_name||patientName(request.patient_id))+' · '+esc(details.service)+'</strong><small>'+esc(details.when)+'</small><small>'+esc(details.where)+'</small>'+
      (next?'<p class="schedule-chat-warning">'+esc(next)+'</p>':'')+'<small class="schedule-request-note">'+esc(chatDeliveryNote(review))+esc(holdCopy)+'</small></div><div>'+actions.join('')+'</div></article>';
  }
  function confirmationIssueCard(issue){
    var details=requestSummary(issue),id=esc(issue.request_id);
    return '<article class="schedule-request schedule-chat-request" data-stage="chat-issue"><div><div class="schedule-request-stage"><span>WhatsApp pendiente de revisión</span></div>'+
      '<strong>Cita confirmada · '+esc(details.when)+'</strong><small>'+esc(details.where)+'</small><p>Revisa si el aviso llegó. Si hace falta, contacta al paciente antes de marcarlo como resuelto.</p></div><div>'+
      (state.canMessage&&issue.lana_conversation_id?'<button type="button" class="btn btn-secondary" data-request-chat="'+id+'">Abrir conversación</button>':'')+
      (state.canManage?'<button type="button" class="btn btn-primary" data-chat-resolve="'+id+'">Ya avisé al paciente</button>':'')+'</div></article>';
  }
  function openChatApproval(id){
    var request=byId(state.requests,id),review=chatReview(request),tenant=state.tenant;
    if(!review||!review.can_approve||!review.patient_linked||!review.linked_patient_id||!review.linked_patient_name||tenant!==window.tenantId)return notify('Actualiza la agenda y verifica la ficha antes de aprobar.','error');
    var details=requestSummary(request),appointmentId=crypto.randomUUID(),busy=false;
    var d=dialog('<form class="schedule-chat-approval"><h2>Aprobar y confirmar cita</h2><p>Se volverá a comprobar la disponibilidad antes de reservar y poner en cola el aviso por WhatsApp.</p>'+
      '<div class="schedule-chat-summary"><strong>'+esc(details.service)+'</strong><span>'+esc(details.when)+'</span><span>'+esc(details.where)+'</span></div>'+
      '<dl><dt>Solicitud</dt><dd>'+esc(request.requester_name||'Sin nombre')+'</dd><dt>Ficha vinculada</dt><dd>'+esc(review.linked_patient_name)+'</dd></dl>'+
      (review.requires_manual_verification?'<p class="schedule-chat-warning">Revisa el vínculo antes de continuar. Si la ficha es provisional o los datos no coinciden, verifica la identidad en el chat.</p>':'')+
      '<label><input type="checkbox" required name="verified"><span>Verifiqué que la ficha corresponde a la persona que pidió la cita y '+(review.assigned_to_me?'puedo atenderla en este horario.':'el profesional me confirmó que puede atenderla en este horario.')+'</span></label>'+
      '<div class="schedule-dialog-actions"><button class="btn btn-secondary" type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit" disabled>Confirmar y avisar</button></div></form>');
    var form=d.querySelector('form'),check=form.elements.verified,submit=form.querySelector('[type=submit]'),cancel=form.querySelector('[data-close]');
    check.onchange=function(){submit.disabled=busy||!check.checked;};
    cancel.onclick=function(){if(!busy)close();};
    d.oncancel=function(event){if(busy)event.preventDefault();};
    d.addEventListener('close',function(){d.oncancel=null;},{once:true});
    form.onsubmit=async function(event){
      event.preventDefault();
      if(busy||!check.checked||tenant!==window.tenantId||!d.open)return;
      busy=true;submit.disabled=cancel.disabled=check.disabled=true;submit.textContent='Confirmando…';dialogError('');
      try{
        var saved=await rpc('smyl_approve_chat_request',{p_request_id:id,p_appointment_id:appointmentId,p_verified:true,p_linked_patient_id:review.linked_patient_id});
        if(!saved)throw new Error('No se recibió la confirmación. Actualiza la agenda antes de volver a intentar.');
        if(tenant!==window.tenantId)return;
        await refreshNegotiations('Cita confirmada. El aviso por WhatsApp quedó en cola.');
        if(window.SmylTaskCenter)window.SmylTaskCenter.reload();
        remindersChanged();syncGoogle();
      }catch(error){
        if(tenant!==window.tenantId||!d.open)return;
        busy=false;check.checked=false;check.disabled=cancel.disabled=false;submit.textContent='Confirmar y avisar';dialogError(message(error));
      }
    };
  }
  async function resolveChatIssue(button){
    var id=button.dataset.chatResolve,tenant=state.tenant;
    if(button.disabled||!state.canManage||tenant!==window.tenantId||!issueFor(id)||!window.confirm('¿Confirmas que ya avisaste al paciente? Se quitará la alerta sin enviar otro mensaje.'))return;
    button.disabled=true;
    try{
      await rpc('smyl_resolve_chat_confirmation',{p_request_id:id});
      if(tenant!==window.tenantId)return;
      await load(true);notify('Seguimiento registrado.','success');
      if(window.SmylTaskCenter)window.SmylTaskCenter.reload();
    }catch(error){button.disabled=false;if(tenant===window.tenantId)notify(message(error),'error');}
  }

  function startDay(value) { var d=new Date(value); d.setHours(0,0,0,0); return d; }
  function plusDays(value,n) { var d=new Date(value); d.setDate(d.getDate()+n); return d; }
  function localDateKey(value) { var d=startDay(value), y=d.getFullYear(),m=String(d.getMonth()+1).padStart(2,'0'),day=String(d.getDate()).padStart(2,'0'); return y+'-'+m+'-'+day; }
  function branchById(id) { return byId(state.branches,id)||(state.branches.find(function(x){return x.is_default;})||state.branches[0]||null); }
  function scheduleTimezone(branchId) { var b=branchById(branchId||state.branch);return window.SmylScheduleClock?window.SmylScheduleClock.timezone(b&&b.timezone):((b&&b.timezone)||'America/Mexico_City'); }
  function isoDay(value,branchId) { return window.SmylScheduleClock?window.SmylScheduleClock.dayKey(value,scheduleTimezone(branchId)):localDateKey(value); }
  function localInput(date,branchId) { if(window.SmylScheduleClock)return window.SmylScheduleClock.toInputValue(date,scheduleTimezone(branchId));var d=new Date(date);d.setMinutes(d.getMinutes()-d.getTimezoneOffset());return d.toISOString().slice(0,16); }
  function inputInstant(value,branchId) { return window.SmylScheduleClock?window.SmylScheduleClock.fromInputValue(value,scheduleTimezone(branchId)):new Date(value); }
  // Los objetos `state.date` representan un día del calendario, no un instante del dispositivo.
  // Toda hora reservable se convierte explícitamente en la zona de la sucursal antes de guardarse.
  function calendarInstant(day,hour,minute,branchId){var key=typeof day==='string'?day:localDateKey(day);if(window.SmylScheduleClock)return window.SmylScheduleClock.instant(key,Number(hour||0),Number(minute||0),scheduleTimezone(branchId));var d=new Date(key+'T00:00:00');d.setHours(Number(hour||0),Number(minute||0),0,0);return d;}
  function calendarDay(key){return new Date(String(key)+'T12:00:00');}
  function todayCalendarDay(branchId){var key=window.SmylScheduleClock?window.SmylScheduleClock.todayKey(scheduleTimezone(branchId)):localDateKey(new Date());return calendarDay(key);}
  function setCalendarToday(branchId){state.calendarTodayPending=false;state.date=todayCalendarDay(branchId);}
  function esc(value) { return String(value==null?'':value).replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];}); }
  function el(tag,cls,text){var n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;}
  function navButton(text,route){var b=el('button','nav-item',text);b.type='button';b.setAttribute('onclick',"ir('"+route+"')");return b;}
  // Sólo citas concluidas visibles para esta sesión. La fecha es la de la cita, no la de captura.
  async function patientCareHistory(patientId) {
    var client = window.sb, tenant = window.tenantId;
    if (!client || !tenant || !patientId) throw new Error('No se pudo consultar el historial de atención.');
    var visits = [], seen = new Set(), batch = 200, maximum = 1000;
    for (var offset = 0; offset < maximum; offset += batch) {
      var page = await query(client.from('smyl_appointments')
        .select('id,starts_at,branch_id,professional_id,branch:smyl_branches(name),professional:smyl_professionals(display_name)')
        .eq('tenant_id',tenant).eq('patient_id',patientId).eq('status','completed')
        .order('starts_at',{ascending:false}).order('id',{ascending:false}).range(offset,offset + batch));
      if (window.tenantId !== tenant || !Array.isArray(page)) throw new Error('No se pudo consultar el historial de atención.');
      page.slice(0,batch).forEach(function(row) {
        if (seen.has(row.id)) return;
        seen.add(row.id);
        visits.push({ attended_at: row.starts_at, branch_id: row.branch_id, branch_name: row.branch && row.branch.name || null,
          professional_id: row.professional_id, professional_name: row.professional && row.professional.display_name || null });
      });
      if (page.length <= batch) return { visits: visits, truncated: false };
    }
    return { visits: visits, truncated: true };
  }
  async function query(builder){var r=await(typeof window.sbTimeout==='function'?window.sbTimeout(builder):builder);if(r&&r.error)throw r.error;return r?r.data:null;}
  async function optionalQuery(builder){try{return await query(builder);}catch(error){if(error&&(error.code==='42P01'||error.code==='PGRST205'||/does not exist|schema cache/i.test(String(error.message||''))))return[];throw error;}}
  async function rpc(name,args){return query(window.sb.rpc(name,args));}
  function message(error){var m=String(error&&(error.message||error.error_description||error.error)||'No se pudo completar la operación.');if(/traslapa|reservado|ya tiene|bloqueado|23P01|exclusion constraint|no_overlap/i.test(m))return 'Ese horario ya no está disponible. Actualiza la agenda o elige otro.';if(/fuera del horario|disponibilidad/i.test(m))return m;if(/40001|otra sesión/i.test(m))return 'La cita cambió en otra sesión. Actualizamos la agenda para evitar sobrescribirla.';if(/permission|permiso|42501|row-level/i.test(m))return 'Tu rol no permite realizar esta acción.';return m.replace(/^Error:\s*/i,'');}
  function dialogError(text){var d=document.getElementById('schedule-dialog');if(!d||!d.open)return;var actions=d.querySelector('.schedule-dialog-actions');if(!actions)return;var box=d.querySelector('[data-dialog-error]');if(!text){if(box)box.remove();return;}if(!box){box=document.createElement('p');box.className='schedule-dialog-error';box.setAttribute('role','alert');box.dataset.dialogError='true';actions.parentNode.insertBefore(box,actions);}box.textContent=text;box.scrollIntoView({block:'nearest'});}
  function notify(text,tone){if(tone==='error')dialogError(text);var h=document.getElementById('schedule-feedback');if(!h)return;h.innerHTML=text?'<div class="schedule-notice" data-tone="'+esc(tone||'info')+'"><span>'+esc(text)+'</span><button type="button">Cerrar</button></div>':'';var b=h.querySelector('button');if(b)b.onclick=function(){h.replaceChildren();};}
  function byId(rows,id){return rows.find(function(r){return r.id===id;});}
  async function ensurePatients(ids,tenantId,generation){var tenant=tenantId||state.tenant,have={};state.patients.forEach(function(p){have[p.id]=true;});var missing=Array.from(new Set((ids||[]).filter(function(id){return id&&!have[id];})));for(var i=0;i<missing.length;i+=100){try{var rows=await query(window.sb.from('camila_pacientes').select('id,nombre,apellido,telefono,email').eq('tenant_id',tenant).in('id',missing.slice(i,i+100)));if(window.tenantId!==tenant||generation!=null&&generation!==loadGeneration)return;(rows||[]).forEach(function(r){if(!have[r.id]){have[r.id]=true;state.patients.push(r);}});}catch(_){}}}
  function patientName(id){var p=byId(state.patients,id);return p?[p.nombre,p.apellido].filter(Boolean).join(' '):'Paciente';}
  function intakeFor(requestId){return state.intakes.find(function(row){return row.appointment_request_id===requestId;})||null;}
  function intakePeriod(row){return ({morning:'Por la mañana',afternoon:'Por la tarde',any:'Horario por acordar'})[row&&row.requested_period]||'Horario por acordar';}
  function intakePreferredStart(row){if(!row||!row.requested_date)return null;var hour=row.requested_period==='afternoon'?15:9;return calendarInstant(row.requested_date,hour,0,row.preferred_branch_id);}
  function range(){
    var start;
    if(state.view==='day')start=startDay(state.date);
    else if(state.view==='agenda')start=startDay(state.date);
    else if(state.view==='month'){var first=new Date(state.date.getFullYear(),state.date.getMonth(),1);start=plusDays(startDay(first),-((first.getDay()+6)%7));}
    else start=plusDays(startDay(state.date),-((state.date.getDay()+6)%7));
    var days=state.view==='day'?1:state.view==='agenda'?14:state.view==='month'?42:7,end=plusDays(start,days),startKey=localDateKey(start),endKey=localDateKey(end),activeBranches=state.branch?state.branches.filter(function(branch){return branch.id===state.branch;}):state.branches.filter(function(branch){return branch.active!==false;}),zones=Array.from(new Set((activeBranches.length?activeBranches:[null]).map(function(branch){return scheduleTimezone(branch&&branch.id);}))),queryStart=start,queryEnd=end;
    if(window.SmylScheduleClock){
      var starts=zones.map(function(zone){return window.SmylScheduleClock.startOfDay(startKey,zone).getTime();}),ends=zones.map(function(zone){return window.SmylScheduleClock.startOfDay(endKey,zone).getTime();});
      queryStart=new Date(Math.min.apply(null,starts));queryEnd=new Date(Math.max.apply(null,ends));
      // En la primera carga todavía no conocemos las zonas de las sucursales. La envolvente
      // conservadora evita perder una semana si el día local cae en otro inicio de semana.
      if(!state.branches.length){queryStart=new Date(queryStart.getTime()-8*86400000);queryEnd=new Date(queryEnd.getTime()+8*86400000);}
    }
    return {start:start,end:end,startKey:startKey,endKey:endKey,queryStart:queryStart,queryEnd:queryEnd};
  }
  function fmtDate(d,opts,branchId){return window.SmylScheduleClock?window.SmylScheduleClock.format(d,scheduleTimezone(branchId),opts):new Intl.DateTimeFormat('es-MX',opts).format(d);}
  function fmtTime(d,branchId){return fmtDate(new Date(d),{hour:'numeric',minute:'2-digit',hour12:true},branchId).replace(/\s*([ap])\.?\s?m\.?/i,function(m,x){return ' '+x.toLowerCase()+'m';});}
  function clock(hhmm){var p=String(hhmm||'').split(':'),h=Number(p[0]),m=p[1]||'00';if(!isFinite(h))return String(hhmm||'');return (h%12||12)+':'+m.slice(0,2)+' '+(h<12?'am':'pm');}
  function fmtRange(a){var from=fmtTime(a.starts_at,a.branch_id),to=fmtTime(a.ends_at,a.branch_id);return (from.slice(-2)===to.slice(-2)?from.slice(0,-3):from)+' a '+to;}
  function durationLabel(a,s){var minutes=a&&a.starts_at&&a.ends_at?Math.round((new Date(a.ends_at)-new Date(a.starts_at))/60000):Number(s&&s.duration_minutes||0);return minutes?minutes+' min':'';}
  function reminderLabel(status,row){if(status==='processing'&&row&&row.provider_reference)return 'Programado en WhatsApp';if(status==='pending'&&row&&row.last_error)return 'En espera';return ({pending:'Pendiente',processing:'En proceso',sent:'Enviado',failed:'Requiere atención',cancelled:'Cancelado'})[status]||status;}
  function remindersChanged(){if(window.SmylReminders)window.SmylReminders.dispatch(true);}
  // Respuestas del paciente a los avisos («Confirmo mi asistencia» / «Necesito reprogramar»). Solo marcan: nunca cambian la cita.
  function ensureResponses(){
    if(state.responsesBusy||!window.sb||!state.tenant||Date.now()-(state.responsesAt||0)<30000)return;
    var tenantAtStart=state.tenant,generation=loadGeneration;state.responsesBusy=true;
    Promise.resolve(window.sb.from('smyl_appointment_patient_responses').select('appointment_id,response,appointment_starts_at,responded_at,ambiguous').eq('tenant_id',tenantAtStart).gte('appointment_starts_at',new Date(Date.now()-7*864e5).toISOString()).order('responded_at',{ascending:false}).limit(200)).then(function(result){
      state.responsesBusy=false;if(window.tenantId!==tenantAtStart||state.tenant!==tenantAtStart||generation!==loadGeneration)return;state.responsesAt=Date.now();if(result&&result.error)return;
      state.responses=result&&result.data||[];renderFocus();
    },function(){state.responsesBusy=false;if(window.tenantId===tenantAtStart&&state.tenant===tenantAtStart&&generation===loadGeneration)state.responsesAt=Date.now();});
  }
  // «Ofrecer horarios»: abre el chat de WhatsApp del paciente en «Agendar cita» (con «Sugerir horarios»). Nunca envía ni agenda solo.
  async function offerSlots(patientId,appointmentId){
    try{
      var rows=await query(window.sb.from('camila_lana_handoffs').select('lana_conversation_id').eq('tenant_id',state.tenant).eq('patient_id',patientId).eq('lana_channel','whatsapp').order('updated_at',{ascending:false}).limit(1));
      var id=rows&&rows[0]&&rows[0].lana_conversation_id;
      if(id&&window.SmylInbox&&window.SmylInbox.offerSlots){var ok=await window.SmylInbox.offerSlots(id);if(ok!==false)return;}
      notify('Este paciente no tiene un chat de WhatsApp vinculado. Abre su cita y reprográmala desde ahí.','info');
    }catch(_){notify('No pudimos abrir el chat del paciente. Abre su cita y reprográmala desde ahí.','error');}
    var a=byId(state.appointments,appointmentId);if(a)openAppointment(a);
  }
  // Vale solo la última respuesta y solo si la cita sigue en el mismo horario en que respondió.
  function responseFor(a){
    var row=(state.responses||[]).filter(function(r){return r.appointment_id===a.id;})[0];
    return row&&Date.parse(row.appointment_starts_at)===Date.parse(a.starts_at)?row:null;
  }
  // «¿Avisar?»: ofrece mandar por WhatsApp la plantilla por defecto al paciente y al dentista. Nunca envía solo.
  // Un horario que se liberó (cancelación o cambio): la lista de espera propone a quién ofrecérselo. Nunca agenda ni envía solo.
  function freeUp(a){try{if(!window.SmylWaitlist||!state.canManage||!a)return;window.SmylWaitlist.onSlotFreed({canManage:state.canManage,slot:{starts_at:a.starts_at,ends_at:a.ends_at,branch_id:a.branch_id,professional_id:a.professional_id,service_id:a.service_id}});}catch(_){}}
  async function offerNotice(event,id,previous){
    if(!window.SmylAppointmentNotice||!state.canMessage)return;
    try{
      var a=byId(state.appointments,id);if(!a||!a.patient_id)return;
      await ensurePatients([a.patient_id]);
      var s=byId(state.services,a.service_id),p=byId(state.professionals,a.professional_id),br=byId(state.branches,a.branch_id),pt=byId(state.patients,a.patient_id);
      await window.SmylAppointmentNotice.offer({event:event,tenant:state.tenant,appointment:a,previous:previous||null,patient:{id:a.patient_id,first:pt&&pt.nombre,last:pt&&pt.apellido},service:s&&s.name,professional:p&&p.display_name,branch:br,clinic:clinicLabel()});
    }catch(_){}
  }
  function syncGoogle(){if(window.SmylGoogleCalendar)window.SmylGoogleCalendar.sync();}
  function activeAppointments(){return state.appointments.filter(function(a){return a.status!=='cancelled';});}

  function capabilities(){var owner=window.miRolEquipo==='dueño';var authId=state.actor;var ids=new Set(state.memberRoles.filter(function(r){return r.user_id===authId;}).map(function(r){return r.role_id;}));var perms=new Set(state.rolePermissions.filter(function(r){return ids.has(r.role_id);}).map(function(r){return r.permission_key;}));state.canManage=owner||perms.has('schedule.manage');state.canManagePatients=owner||perms.has('patients.manage');state.canReadClinical=owner||perms.has('clinical.read');state.canUploadCloud=owner||(perms.has('cloud.read')&&perms.has('cloud.upload'));state.canMessage=owner||perms.has('messages.respond');state.canFinance=owner||perms.has('finance.read');}

  function renderHeader(){var r=range(),title;if(state.view==='day')title=fmtDate(r.start,{weekday:'long',day:'numeric',month:'long'});else if(state.view==='month')title=fmtDate(state.date,{month:'long',year:'numeric'});else if(state.view==='agenda')title='Próximos 14 días · '+fmtDate(r.start,{day:'numeric',month:'short'});else title=fmtDate(r.start,{day:'numeric',month:'short'})+' — '+fmtDate(plusDays(r.end,-1),{day:'numeric',month:'short',year:'numeric'});document.getElementById('schedule-period').textContent=title;document.getElementById('schedule-period').dataset.long=String(state.view==='day'||state.view==='month');var context=document.getElementById('schedule-context-date');if(context)context.textContent='Hoy · '+fmtDate(new Date(),{weekday:'long',day:'numeric',month:'long'});document.querySelectorAll('[data-schedule-view]').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.scheduleView===state.view));});}
  function todayAppointments(){return activeAppointments().filter(function(a){return isoDay(a.starts_at,a.branch_id)===isoDay(new Date(),a.branch_id);});}
  function renderMetrics(){var host=document.getElementById('schedule-metrics'),todayRows=todayAppointments(),chips=[],confirmed=todayRows.filter(function(a){return a.status==='confirmed';}).length,arrived=todayRows.filter(function(a){return a.status==='arrived';}).length,inProgress=todayRows.filter(function(a){return a.status==='in_progress';}).length;if(confirmed)chips.push([confirmed,confirmed===1?'por llegar':'por llegar']);if(arrived)chips.push([arrived,arrived===1?'en espera':'en espera']);if(inProgress)chips.push([inProgress,inProgress===1?'en consulta':'en consulta']);host.hidden=!chips.length;host.innerHTML=chips.map(function(x){return '<span><strong>'+x[0]+'</strong> '+x[1]+'</span>';}).join('');}
  function renderHiddenNote(){var cal=document.getElementById('schedule-calendar');if(!cal||!cal.parentNode)return;var note=document.getElementById('schedule-hidden-note');if(!note){note=document.createElement('div');note.id='schedule-hidden-note';note.className='schedule-hidden-note';cal.parentNode.insertBefore(note,cal);}
    var hidden=state.appointments.filter(function(a){return a.status!=='cancelled'&&!filterRow(a);}),parts=[];if(state.branch)parts.push((byId(state.branches,state.branch)||{}).name);if(state.professional)parts.push((byId(state.professionals,state.professional)||{}).display_name);if(state.room)parts.push((byId(state.rooms,state.room)||{}).name);parts=parts.filter(Boolean);
    if(!hidden.length||!parts.length){note.hidden=true;note.innerHTML='';return;}
    note.hidden=false;note.innerHTML='<span><strong>'+hidden.length+(hidden.length===1?' cita más':' citas más')+'</strong> de este periodo no se ven porque estás filtrando por '+esc(parts.join(' · '))+'.</span><button type="button" class="btn btn-secondary btn-sm" data-show-all>Ver todas</button>';
    note.querySelector('[data-show-all]').onclick=function(){state.branch='';state.professional='';state.room='';renderAll();};}
  function renderFocus(){
    var host=document.getElementById('schedule-focus'),now=Date.now(),visible=range(),today=todayAppointments(),tasks=[];
    function appointmentWhen(a){return fmtDate(new Date(a.starts_at),{weekday:'short',day:'numeric',month:'short'},a.branch_id)+', '+fmtTime(a.starts_at,a.branch_id);}
    if(now<visible.queryStart.getTime()||now>=visible.queryEnd.getTime()){
      host.hidden=false;
      host.innerHTML='<div class="schedule-focus-head"><div><h2>Estás viendo otra fecha</h2></div><button type="button" class="btn btn-secondary" data-focus-today>Volver a hoy</button></div>';
      host.querySelector('[data-focus-today]').onclick=function(){setCalendarToday(state.branch);state.view='day';state.tab='calendar';state.loaded=false;state.reuseStatic=true;load(true);};
      return;
    }
    (state.responses||[]).forEach(function(r){
      var a=byId(state.appointments,r.appointment_id);
      if(!a||a.status!=='confirmed'||r.response!=='reschedule'||responseFor(a)!==r||new Date(a.starts_at).getTime()<now)return;
      tasks.push({priority:0,label:'Pidió reprogramar',title:patientName(a.patient_id),detail:'Respondió al aviso · cita '+appointmentWhen(a),action:'Ofrecer horarios',appointment:a.id,offer:a.patient_id});
    });
    (state.responses||[]).forEach(function(r){
      var a=byId(state.appointments,r.appointment_id);
      if(!a||a.status!=='no_show'||r.response!=='rebook'||responseFor(a)!==r)return;
      tasks.push({priority:0,label:'Quiere reagendar',title:patientName(a.patient_id),detail:'Respondió al seguimiento · no vino el '+appointmentWhen(a),action:'Ofrecer horarios',appointment:a.id,offer:a.patient_id});
    });
    (state.appointments||[]).filter(function(a){return a.status==='confirmed'&&typeof a.notes==='string'&&a.notes.indexOf('Agendada por la IA')===0&&new Date(a.starts_at).getTime()>now&&now-new Date(a.created_at||0).getTime()<2*864e5;}).forEach(function(a){
      tasks.push({priority:2,label:'Agendada por la IA',title:patientName(a.patient_id),detail:'Cita '+appointmentWhen(a)+' · revisa que todo esté bien',action:'Abrir cita',appointment:a.id});
    });
    today.filter(function(a){return a.status==='confirmed'&&new Date(a.starts_at).getTime()<now;}).forEach(function(a){tasks.push({priority:1,label:'¿Ya llegó?',title:patientName(a.patient_id),detail:fmtTime(a.starts_at,a.branch_id)+' · ya pasó su hora',action:'Abrir cita',appointment:a.id});});
    today.filter(function(a){return a.status==='in_progress'||a.status==='arrived';}).forEach(function(a){tasks.push({priority:a.status==='in_progress'?2:3,label:a.status==='in_progress'?'En consulta':'Ya llegó',title:patientName(a.patient_id),detail:fmtTime(a.starts_at,a.branch_id)+' · '+STATUS[a.status],action:'Abrir cita',appointment:a.id});});
    state.requests.filter(function(r){return r.status==='pending';}).forEach(function(r){
      var intake=intakeFor(r.id),branchId=r.preferred_branch_id,detail=intake&&intake.requested_date?'Prefiere '+fmtDate(calendarDay(intake.requested_date),{day:'numeric',month:'short'},branchId)+' · '+intakePeriod(intake):r.requested_start?'Prefiere '+fmtDate(new Date(r.requested_start),{day:'numeric',month:'short'},branchId)+', '+fmtTime(r.requested_start,branchId):'Falta acordar horario';
      var review=chatReview(r);
      tasks.push({priority:review&&review.assigned_to_me?1:4,label:review&&review.assigned_to_me?'Para tu aprobación':intake?'Solicitud del perfil público':'Pidió cita',title:intake?intake.contact_name:r.requester_name||patientName(r.patient_id),detail:detail,action:'Ver solicitud',request:r.id});
    });
    state.confirmationIssues.forEach(function(issue){
      tasks.push({priority:1,label:'Revisar WhatsApp',title:'Confirmación sin entregar',detail:requestSummary(issue).when,action:'Ver aviso',request:issue.request_id});
    });
    state.reminders.filter(function(r){if(!remindersActive()||new Date(r.scheduled_for).getTime()<now-3*86400000)return false;return r.status==='failed'||(r.status==='pending'&&new Date(r.scheduled_for).getTime()<now);}).forEach(function(r){
      var a=byId(state.appointments,r.appointment_id),branchId=a&&a.branch_id,why=r.last_error?(/vinculada/i.test(r.last_error)?'sin WhatsApp vinculado':String(r.last_error).replace(/^Se omitió:\s*/i,'').slice(0,70)):'';
      tasks.push({priority:5,label:r.status==='failed'?'Aviso sin enviar':'Aviso por enviar',title:a?patientName(a.patient_id):'Cita programada',detail:fmtDate(new Date(r.scheduled_for),{day:'numeric',month:'short'},branchId)+', '+fmtTime(r.scheduled_for,branchId)+(why?' · '+why:''),action:a?'Abrir cita':'Ver conexiones',appointment:a&&a.id,channels:!a});
    });
    today.filter(function(a){var t=new Date(a.starts_at).getTime();return a.status==='confirmed'&&t>=now&&t<=now+2*60*60*1000;}).forEach(function(a){tasks.push({priority:6,label:'Próxima cita',title:patientName(a.patient_id),detail:fmtTime(a.starts_at,a.branch_id),action:'Ver cita',appointment:a.id});});
    today.filter(function(a){return a.status==='no_show';}).forEach(function(a){tasks.push({priority:7,label:'No vino',title:patientName(a.patient_id),detail:fmtTime(a.starts_at,a.branch_id)+' · ofrécele otra cita',action:'Ver cita',appointment:a.id});});
    tasks.sort(function(a,b){return a.priority-b.priority;});
    var pending=tasks.length;
    if(!pending){host.hidden=true;host.innerHTML='';return;}
    host.hidden=false;
    var open=focusOpen(),counts=[];
    tasks.forEach(function(t){var c=counts.find(function(x){return x.label===t.label;});if(c)c.n+=1;else counts.push({label:t.label,n:1});});
    host.classList.toggle('is-collapsed',!open);
    host.innerHTML='<div class="schedule-focus-head"><div class="schedule-focus-title"><span>Requiere atención</span><h2>'+(pending===1?'1 asunto por resolver':pending+' asuntos por resolver')+'</h2>'+(open?'':'<div class="schedule-focus-chips">'+counts.slice(0,3).map(function(c){return '<em>'+c.n+' · '+esc(c.label)+'</em>';}).join('')+(counts.length>3?'<em>+'+(counts.length-3)+' más</em>':'')+'</div>')+'</div><div class="schedule-focus-actions"><button type="button" class="btn btn-secondary" data-focus-all>Ver el día</button><button type="button" class="schedule-focus-toggle" data-focus-toggle aria-expanded="'+(open?'true':'false')+'" aria-controls="schedule-focus-list"><span aria-hidden="true">'+(open?'▴':'▾')+'</span> '+(open?'Ocultar':'Mostrar')+'</button></div></div><div class="schedule-focus-list" id="schedule-focus-list"'+(open?'':' hidden')+'>'+tasks.slice(0,5).map(function(t){return '<article><div><span>'+esc(t.label)+'</span><strong>'+esc(t.title)+'</strong><small>'+esc(t.detail)+'</small></div><button type="button" data-focus-appointment="'+esc(t.appointment||'')+'" data-focus-request="'+esc(t.request||'')+'" data-focus-channels="'+(t.channels?'true':'false')+'" data-focus-offer="'+esc(t.offer||'')+'">'+esc(t.action)+'</button></article>';}).join('')+(pending>5?'<p class="schedule-focus-more">y '+(pending-5)+' más · <button type="button" data-focus-all>ver el día</button></p>':'')+'</div>';
    var toggle=host.querySelector('[data-focus-toggle]');if(toggle)toggle.onclick=function(){setFocusOpen(!focusOpen());renderFocus();};
    host.querySelectorAll('[data-focus-all]').forEach(function(all){all.onclick=function(){setCalendarToday(state.branch);state.view='day';state.tab='calendar';state.loaded=false;state.reuseStatic=true;load(true);};});
    host.querySelectorAll('.schedule-focus-list article button').forEach(function(b){b.onclick=function(){if(b.dataset.focusOffer){offerSlots(b.dataset.focusOffer,b.dataset.focusAppointment);return;}if(b.dataset.focusRequest){state.tab='requests';renderAll();return;}if(b.dataset.focusChannels==='true'){window.ir('conexiones');return;}var a=byId(state.appointments,b.dataset.focusAppointment);if(a)openAppointment(a);};});
  }
  function filterRow(row){return(!state.branch||row.branch_id===state.branch)&&(!state.professional||row.professional_id===state.professional)&&(!state.room||row.room_id===state.room);}
  function accent(value){var key=String(value||'teal').toLowerCase();return ['teal','blue','amber','coral','violet','rose','green'].includes(key)?key:'teal';}
  function initials(value){return String(value||'P').split(/\s+/).filter(Boolean).slice(0,2).map(function(x){return x.charAt(0);}).join('').toUpperCase();}
  // ── Etiqueta de cobro (sólo lectura, sólo con permiso finance.read) ────────────────────────────────────
  // Por cobrar = el paciente llegó y aún no hay cargo ni decisión «sin cargo»; Saldo $X = hay cargo con saldo; Cobrada; Sin cargo.
  // Las citas de servicios con precio $0 (p. ej. Revisión) no llevan etiqueta. Si la función no existe todavía, no se muestra nada.
  var ARRIVED=['arrived','in_progress','completed','no_show'];
  function fmtMoney(n){return Number(n||0).toLocaleString('es-MX',{style:'currency',currency:'MXN',minimumFractionDigits:0,maximumFractionDigits:2});}
  function billingInfo(a){var b=state.canFinance&&state.billing[a.id];if(!b||ARRIVED.indexOf(a.status)<0)return null;if(b.billing_state==='no_charge'&&a.status==='no_show')return ['Perdonada','none'];return {pending:['Por cobrar','pending'],no_show_pending:['Inasistencia por cobrar','pending'],due:['Saldo '+fmtMoney(b.due_amount),'due'],paid:['Cobrada','paid'],covered:['Cubierta por cotización','paid'],no_charge:['Sin cargo','none']}[b.billing_state]||null;}
  // Cita ↔ concepto de la cotización: si lo que se hizo ya estaba cotizado y cargado, se liga para no cobrarlo otra vez.
  // Solo se ofrecen conceptos que ya tienen cargo (primero se inicia el tratamiento); nada se liga sin que la persona lo confirme.
  function quoteRow(d,a){
    var row=d.querySelector('[data-quote-row]');if(!row)return;var body=row.querySelector('[data-quote-body]');
    function chip(text,cls){var c=document.createElement('i');c.className=cls||'';c.textContent=text;return c;}
    function qty(n){return Number.isInteger(Number(n))?String(Number(n)):Number(n).toFixed(1);}
    // La fila «Cobro» de esta misma ficha se actualiza (por ejemplo, a «Cubierta por cotización») sin cerrarla.
    function repaintBilling(){var strong=d.querySelector('.sched-billing-row strong');if(!strong||!billingInfo(a))return;var st=state.billing[a.id].billing_state;strong.innerHTML=billingChip(a)+(['pending','no_show_pending','due'].indexOf(st)>=0?' <button type="button" class="sched-ficha-minor" data-go-finance>Ir a Cobros y caja</button>':'');var go=strong.querySelector('[data-go-finance]');if(go)go.onclick=function(){d.close();window.ir('caja');};}
    function refresh(){return load().then(function(){return loadBilling();}).then(function(){repaintBilling();window.dispatchEvent(new CustomEvent('smyl:finance-updated'));});}
    function act(label,fn){var b=document.createElement('button');b.type='button';b.className='sched-ficha-minor';b.textContent=label;b.onclick=function(){b.disabled=true;Promise.resolve(fn()).then(refresh,function(e){b.disabled=false;notify(message(e),'error');});};return b;}
    async function load(){
      var rows;try{rows=await rpc('smyl_appointment_quote_candidates',{p_appointment_id:a.id});}catch(e){row.hidden=true;return;}
      if(!d.contains(row))return;rows=rows||[];body.replaceChildren();
      var here=rows.filter(function(r){return r.linked_here;}),open=rows.filter(function(r){return !r.linked_here&&Number(r.remaining)>0;});
      if(!here.length&&!open.length){row.hidden=true;return;}row.hidden=false;
      here.forEach(function(r){var box=document.createElement('span');box.className='sched-quote-item';box.append(chip('✓ '+r.label,'sched-quote-linked'));if(state.canManage)box.append(act('Quitar',function(){return rpc('smyl_unlink_appointment_quote_item',{p_appointment_id:a.id,p_item_id:r.proposal_item_id});}));body.append(box);});
      if(state.canManage&&!here.length){
        open.slice(0,4).forEach(function(r){var box=document.createElement('span');box.className='sched-quote-item';if(r.suggested)box.append(chip('Sugerido','sched-quote-hint'));box.append(act('Ligar a «'+r.label+'»'+(Number(r.remaining)>1?' (quedan '+qty(r.remaining)+')':''),function(){return rpc('smyl_link_appointment_quote_item',{p_appointment_id:a.id,p_proposal_id:r.proposal_id,p_item_id:r.proposal_item_id});}));body.append(box);});
        var hint=document.createElement('small');hint.textContent='Esta cita puede ser parte de un tratamiento ya cotizado. Si la ligas, no vuelve a aparecer como pendiente de cobro.';body.append(hint);
      }
    }
    load();
  }
  function billingChip(a){var t=billingInfo(a);return t?'<i class="schedule-billing" data-billing="'+t[1]+'">'+esc(t[0])+'</i>':'';}
  /* Entrevista previa de MILA: marca por cita (enviada, en curso, respondida, con alerta o no enviada). */
  var PREVISIT={sent:['Historia enviada','Se envió la entrevista previa; el paciente aún no responde.'],link:['Historia enviada','Se generó el enlace de la entrevista previa; el paciente aún no responde.'],in_progress:['Respondiendo','El paciente abrió la entrevista previa.'],answered:['Historia lista','El paciente respondió la entrevista previa. Revísala en su ficha.'],failed:['No se envió','La entrevista previa no se pudo enviar por WhatsApp.'],expired:['Sin responder','El paciente no respondió la entrevista previa.']};
  function previsitInfo(a){var r=state.previsit[a.id];if(!r||!PREVISIT[r.state])return null;if((r.state==='expired'||r.state==='sent'||r.state==='link'||r.state==='failed')&&['completed','cancelled','no_show'].indexOf(a.status)>=0)return null;var alert=r.state==='answered'&&r.alerts>0;return {state:alert?'alert':r.state,label:alert?'⚠ Alerta en historia':PREVISIT[r.state][0],title:alert?'El paciente respondió la entrevista previa y MILA marcó una alerta. Revísala antes de atenderlo.':PREVISIT[r.state][1],row:r};}
  function previsitChip(a){var t=previsitInfo(a);return t?'<i class="schedule-previsit" data-previsit="'+t.state+'" title="'+esc(t.title)+'">'+esc(t.label)+'</i>':'';}
  async function loadPrevisit(){if(!window.sb||!window.SUPA_URL)return;var tenantAtStart=state.tenant,generation=loadGeneration,now=Date.now()-36*3600000;var ids=state.appointments.filter(function(a){return a.status!=='cancelled'&&new Date(a.ends_at||a.starts_at).getTime()>now;}).map(function(a){return a.id;}).slice(0,400);if(!ids.length){if(Object.keys(state.previsit).length&&window.tenantId===tenantAtStart&&generation===loadGeneration){state.previsit={};renderCalendar();}return;}try{var auth=await window.sb.auth.getSession(),token=auth&&auth.data&&auth.data.session&&auth.data.session.access_token;if(!token||window.tenantId!==tenantAtStart||state.tenant!==tenantAtStart||generation!==loadGeneration)return;var res=await fetch(window.SUPA_URL+'/functions/v1/mila-interview',{method:'POST',headers:{Authorization:'Bearer '+token,apikey:window.SUPA_KEY,'Content-Type':'application/json'},body:JSON.stringify({action:'previsit_overview',appointment_ids:ids})});if(!res.ok||window.tenantId!==tenantAtStart||state.tenant!==tenantAtStart||generation!==loadGeneration)return;var data=await res.json();if(window.tenantId!==tenantAtStart||state.tenant!==tenantAtStart||generation!==loadGeneration)return;state.previsit=data.items||{};state.previsitCanSend=!!data.can_send;renderCalendar();}catch(e){}}
  window.addEventListener('smyl:mila-pending-changed',function(){if(state.loaded)loadPrevisit();});
  window.addEventListener('smyl:mila-history-saved',function(){if(state.loaded)setTimeout(loadPrevisit,800);});
  async function loadBilling(){if(!state.canFinance||!window.sb)return;var tenantAtStart=state.tenant,generation=loadGeneration,ids=state.appointments.filter(function(a){return ARRIVED.indexOf(a.status)>=0;}).map(function(a){return a.id;}).slice(0,300);if(!ids.length){if(Object.keys(state.billing).length&&window.tenantId===tenantAtStart&&generation===loadGeneration){state.billing={};renderCalendar();}return;}try{var rows=await rpc('smyl_appointment_billing',{p_appointment_ids:ids});if(window.tenantId!==tenantAtStart||state.tenant!==tenantAtStart||generation!==loadGeneration)return;var map={};(rows||[]).forEach(function(r){map[r.appointment_id]=r;});state.billing=map;renderCalendar();}catch(e){}}
  window.addEventListener('smyl:finance-updated',function(){if(state.loaded)loadBilling();});
  function appointmentCard(a){var s=byId(state.services,a.service_id),p=byId(state.professionals,a.professional_id),room=byId(state.rooms,a.room_id),name=patientName(a.patient_id);return '<button type="button" class="schedule-appointment" data-status="'+a.status+'" data-accent="'+accent(p&&p.color_token)+'" data-appointment="'+a.id+'"><b aria-hidden="true">'+esc(initials(name))+'</b><span>'+fmtRange(a)+'</span><strong>'+esc(name)+'</strong>'+(isPendingPatient(byId(state.patients,a.patient_id))?'<mark class="schedule-pending-chip">Por registrar</mark>':'')+'<em>'+esc(s?s.name:'Tratamiento')+'</em><small>'+esc([state.professionals.length>1&&p?p.display_name:'',room?room.name:''].filter(Boolean).join(' · '))+'</small><i>'+esc(STATUS[a.status]||a.status)+'</i>'+billingChip(a)+previsitChip(a)+'</button>';}
  function blockCard(b){var p=byId(state.professionals,b.professional_id);return '<div class="schedule-block"><span>'+fmtTime(b.starts_at,b.branch_id)+'–'+fmtTime(b.ends_at,b.branch_id)+'</span><strong>'+esc(b.reason)+'</strong><small>'+esc(p?p.display_name:'Espacio bloqueado')+'</small></div>';}
  function visibleAppointments(){var visible=range();return state.appointments.filter(function(a){var key=isoDay(a.starts_at,a.branch_id);return filterRow(a)&&key>=visible.startKey&&key<visible.endKey;}).sort(function(a,b){return new Date(a.starts_at)-new Date(b.starts_at);});}
  function bindCalendar(host){host.querySelectorAll('[data-appointment]').forEach(function(b){b.onclick=function(){openAppointment(byId(state.appointments,b.dataset.appointment));};});host.querySelectorAll('[data-book-slot]').forEach(function(b){b.onclick=function(){var start=new Date(b.dataset.bookSlot);openNew(null,null,start,b.dataset.professional||'');};});host.querySelectorAll('[data-open-day]').forEach(function(b){b.onclick=function(){state.calendarTodayPending=false;state.date=calendarDay(b.dataset.openDay);state.view='day';state.loaded=false;state.reuseStatic=true;load(true);};});host.querySelectorAll('.schedule-month-day').forEach(function(c){c.onclick=function(e){if(e.target.closest('[data-appointment],[data-open-day]'))return;var b=c.querySelector('[data-open-day]');if(b)b.click();};});bindMonthExtras(host);host.querySelectorAll('[data-empty-settings]').forEach(function(b){b.onclick=function(){state.tab='settings';renderAll();};});}
  function dayAvailability(day){var rows=state.hours.filter(function(h){return h.active&&h.weekday===day.getDay()&&(!state.branch||h.branch_id===state.branch)&&(!state.professional||h.professional_id===state.professional);}),ids=new Set(rows.map(function(h){return h.professional_id;})),starts=rows.map(function(h){return h.starts_at.slice(0,5);}).sort(),ends=rows.map(function(h){return h.ends_at.slice(0,5);}).sort();return {rows:rows,count:ids.size,start:starts[0]||'',end:ends[ends.length-1]||'',professional:state.professional||(rows[0]&&rows[0].professional_id)||''};}
  function emptyWeek(host,days){var active=days.map(function(day){return {day:day,availability:dayAvailability(day)};}),available=active.filter(function(x){return x.availability.count;}).length,first=active.find(function(x){return x.availability.count;}),start=first?calendarInstant(first.day,Number(first.availability.start.slice(0,2))||9,Number(first.availability.start.slice(3,5))||0,state.branch):calendarInstant(days[0],9,0,state.branch);host.className='schedule-calendar week is-empty';host.innerHTML='<section class="schedule-week-empty"><div class="schedule-week-empty-copy"><div><h3>Semana sin citas</h3><p>Selecciona un día disponible para crear la primera cita.</p></div></div><div class="schedule-week-empty-actions">'+(state.canManage&&first?'<button type="button" class="btn btn-primary" data-book-slot="'+start.toISOString()+'" data-professional="'+esc(first.availability.professional)+'">Crear cita</button>':'')+'</div><div class="schedule-week-availability" aria-label="Disponibilidad de la semana">'+active.map(function(x){var a=x.availability;return '<button type="button" '+(a.count?'data-book-slot="'+calendarInstant(x.day,Number(a.start.slice(0,2))||9,Number(a.start.slice(3,5))||0,state.branch).toISOString()+'" data-professional="'+esc(a.professional)+'"':'data-empty-settings')+'><span>'+DAYS[x.day.getDay()]+' '+x.day.getDate()+'</span><strong>'+(a.count?clock(a.start)+' a '+clock(a.end):'Cerrado')+'</strong><small>'+(a.count?'Disponible':'Sin atención')+'</small></button>';}).join('')+'</div><footer><span>'+available+(available===1?' día disponible':' días disponibles')+' esta semana</span></footer></section>';}
  function renderWeek(host,r){var days=[];for(var i=0;i<7;i++)days.push(plusDays(r.start,i));var apps=visibleAppointments(),blocks=state.blocks.filter(function(b){return b.active&&filterRow(b);});if(!apps.length&&!blocks.length){emptyWeek(host,days);return;}if(window.SmylScheduleGrid)renderWeekGrid(host,days,apps,blocks);else renderWeekCards(host,days,apps,blocks);}
  function renderWeekCards(host,days,apps,blocks){host.className='schedule-calendar week';host.innerHTML=days.map(function(day){var key=localDateKey(day),dayApps=apps.filter(function(a){return isoDay(a.starts_at,a.branch_id)===key;}),dayBlocks=blocks.filter(function(b){return isoDay(b.starts_at,b.branch_id)===key;}),availability=dayAvailability(day),emptyStart=calendarInstant(day,Number(availability.start.slice(0,2))||9,Number(availability.start.slice(3,5))||0,state.branch);return '<section class="schedule-day" data-today="'+(key===isoDay(new Date()))+'"><header><span>'+DAYS[day.getDay()]+'</span><strong>'+day.getDate()+'</strong></header><div class="schedule-day-body">'+(dayApps.map(appointmentCard).join('')+dayBlocks.map(blockCard).join('')||(availability.count?'<button type="button" class="schedule-day-empty" data-book-slot="'+emptyStart.toISOString()+'" data-professional="'+esc(availability.professional)+'"><span>Sin citas</span><small>'+clock(availability.start)+' a '+clock(availability.end)+'</small><strong>+ Agendar</strong></button>':'<button type="button" class="schedule-day-empty" data-empty-settings data-closed="true"><span>Cerrado</span><small>Definir horario</small></button>'))+'</div></section>';}).join('');}
  // Semana como calendario: eje de horas, citas con la altura de su duración, horas cerradas en gris y línea de «ahora».
  var WK_PX=1.2;
  // «Pendientes de hoy»: por defecto va recogido (una sola línea con el resumen) para no quitarle espacio a la agenda; la elección se recuerda.
  // ¿Están activados los avisos automáticos (recordatorio o confirmación con plantilla de WhatsApp)? Sin eso los avisos nunca salen,
  // así que no tiene sentido pedirle a la persona que los «envíe»: las filas existen porque SMYL las crea con cada cita.
  function remindersActive(){var s=(state.reminderSettings||[])[0];return !!(s&&((s.enabled&&s.template_id)||(s.confirmation_enabled&&s.confirmation_template_id)));}
  function focusOpen(){try{return window.localStorage.getItem('smyl_schedule_focus_open')==='1';}catch(_){return false;}}
  function setFocusOpen(value){try{window.localStorage.setItem('smyl_schedule_focus_open',value?'1':'0');}catch(_){}}
  function weekFull(){try{return window.localStorage.getItem('smyl_schedule_week_full')==='1';}catch(_){return false;}}
  function setWeekFull(value){try{window.localStorage.setItem('smyl_schedule_week_full',value?'1':'0');}catch(_){}}
  function hourLabel(h){return (h%12||12)+' '+(h<12?'am':'pm');}
  function minuteOfDay(value,branchId){if(window.SmylScheduleClock){var p=window.SmylScheduleClock.parts(value,scheduleTimezone(branchId));return Number(p.hour)*60+Number(p.minute);}var d=new Date(value);return d.getHours()*60+d.getMinutes();}
  function weekEvent(a,top,height,lane,lanes){var G=window.SmylScheduleGrid,s=byId(state.services,a.service_id),p=byId(state.professionals,a.professional_id),room=byId(state.rooms,a.room_id),name=patientName(a.patient_id),who=[state.professionals.length>1&&p?p.display_name:'',room?room.name:''].filter(Boolean).join(' · ');return '<button type="button" class="schedule-appointment schedule-wk-event" data-status="'+a.status+'" data-accent="'+accent(p&&p.color_token)+'" data-size="'+G.size(height)+'" data-lanes="'+lanes+'" data-appointment="'+a.id+'" style="top:'+top+'px;height:'+height+'px;left:calc('+(lane*100/lanes)+'% + 2px);width:calc('+(100/lanes)+'% - 4px)"><span>'+fmtTime(a.starts_at,a.branch_id)+'</span><strong>'+esc(name)+'</strong>'+(isPendingPatient(byId(state.patients,a.patient_id))?'<mark class="schedule-pending-chip">Por registrar</mark>':'')+'<em>'+esc(s?s.name:'Tratamiento')+'</em><small>'+esc(who)+'</small><i>'+esc(STATUS[a.status]||a.status)+'</i>'+billingChip(a)+previsitChip(a)+'</button>';}
  function renderWeekGrid(host,days,apps,blocks){
    var G=window.SmylScheduleGrid,avail=days.map(dayAvailability),windows=[],spans=[];
    avail.forEach(function(a){if(a.count)windows.push([G.toMinutes(a.start),G.toMinutes(a.end)]);});
    apps.concat(blocks).forEach(function(x){spans.push([minuteOfDay(x.starts_at,x.branch_id),minuteOfDay(x.ends_at,x.branch_id)||1440]);});
    var whole=G.bounds(windows,spans),b=weekFull()?whole:G.compact(windows,spans),trimmed=b.start>whole.start||b.end<whole.end,height=Math.round((b.end-b.start)*WK_PX),todayKey=isoDay(new Date()),now=new Date(),nowParts=window.SmylScheduleClock?window.SmylScheduleClock.parts(now,scheduleTimezone()):{hour:now.getHours(),minute:now.getMinutes()},nowMin=Number(nowParts.hour)*60+Number(nowParts.minute);
    var labels='';for(var h=b.start/60;h<b.end/60;h++)labels+='<span style="top:'+Math.round((h*60-b.start)*WK_PX)+'px">'+hourLabel(h)+'</span>';
    var heads=days.map(function(day){var key=localDateKey(day);return '<header data-today="'+(key===todayKey)+'"><span>'+DAYS[day.getDay()]+'</span><strong>'+day.getDate()+'</strong></header>';}).join('');
    var lanes=days.map(function(day,index){
      var key=localDateKey(day),a=avail[index],open=a.count?[G.toMinutes(a.start),G.toMinutes(a.end)]:null,shade='';
      if(!open)shade='<i class="schedule-wk-closed" style="top:0;height:'+height+'px"></i>';
      else{var topEnd=Math.max(0,Math.min(height,Math.round((open[0]-b.start)*WK_PX))),botStart=Math.max(0,Math.min(height,Math.round((open[1]-b.start)*WK_PX)));if(topEnd>0)shade+='<i class="schedule-wk-closed" style="top:0;height:'+topEnd+'px"></i>';if(botStart<height)shade+='<i class="schedule-wk-closed" style="top:'+botStart+'px;height:'+(height-botStart)+'px"></i>';}
      var past='';if(key<todayKey)past='<i class="schedule-wk-past" style="top:0;height:'+height+'px"></i>';else if(key===todayKey&&nowMin>b.start)past='<i class="schedule-wk-past" style="top:0;height:'+Math.min(height,Math.round((nowMin-b.start)*WK_PX))+'px"></i>';
      var items=apps.filter(function(x){return isoDay(x.starts_at,x.branch_id)===key;}).map(function(x){var s=minuteOfDay(x.starts_at,x.branch_id),e=minuteOfDay(x.ends_at,x.branch_id);if(e<=s||isoDay(x.ends_at,x.branch_id)!==key)e=Math.min(1440,s+30);return {kind:'app',row:x,start:s,end:e};});
      var blockRows=blocks.filter(function(x){return isoDay(x.starts_at,x.branch_id)===key;}).map(function(x){var s=minuteOfDay(x.starts_at,x.branch_id),e=minuteOfDay(x.ends_at,x.branch_id);if(e<=s||isoDay(x.ends_at,x.branch_id)!==key)e=1440;var top=Math.round((Math.max(s,b.start)-b.start)*WK_PX),h=Math.max(20,Math.round((Math.min(e,b.end)-Math.max(s,b.start))*WK_PX));return '<div class="schedule-wk-block" style="top:'+top+'px;height:'+h+'px"><span>Bloqueado</span><strong>'+esc(x.reason)+'</strong></div>';}).join('');
      var events=G.lanes(items).map(function(x){var top=Math.round((x.start-b.start)*WK_PX),h=Math.max(30,Math.round((x.end-x.start)*WK_PX)-2);return weekEvent(x.row,top,h,x.lane,x.lanes);}).join('');
      var marker=key===todayKey&&nowMin>=b.start&&nowMin<b.end?'<div class="schedule-wk-now" style="top:'+Math.round((nowMin-b.start)*WK_PX)+'px"><i></i></div>':'';
      return '<section class="schedule-wk-lane" data-day="'+key+'" data-today="'+(key===todayKey)+'" data-professional="'+esc(a.professional)+'">'+shade+past+blockRows+events+marker+(state.canManage?'<b class="schedule-wk-ghost" hidden></b>':'')+'</section>';
    }).join('');
    host.className='schedule-calendar week has-grid';
    host.innerHTML='<div class="schedule-wk" data-start="'+b.start+'" data-end="'+b.end+'" style="--wk-h:'+height+'px;--wk-hour:'+(60*WK_PX)+'px"><div class="schedule-wk-corner"></div>'+heads+'<aside>'+labels+'</aside>'+lanes+'</div>'+((trimmed||weekFull())?'<div class="schedule-wk-foot"><button type="button" data-wk-toggle>'+(weekFull()?'Mostrar solo las citas':'Ver todo el horario ('+hourLabel(whole.start/60)+' a '+hourLabel(whole.end/60)+')')+'</button></div>':'');
    bindWeekGrid(host,days,b);
  }
  function bindWeekGrid(host,days,b){
    var G=window.SmylScheduleGrid,toggle=host.querySelector('[data-wk-toggle]');
    if(toggle)toggle.onclick=function(){setWeekFull(!weekFull());renderCalendar();};
    host.querySelectorAll('.schedule-wk-lane').forEach(function(lane){
      function slot(e){var rect=lane.getBoundingClientRect(),min=G.slotAt(e.clientY-rect.top,WK_PX,b.start,b.end),day=calendarInstant(lane.dataset.day,Math.floor(min/60),min%60,state.branch);return {min:min,date:day};}
      lane.addEventListener('mousemove',function(e){var ghost=lane.querySelector('.schedule-wk-ghost');if(!ghost)return;if(e.target.closest('[data-appointment]')){ghost.hidden=true;return;}var x=slot(e);ghost.hidden=false;ghost.style.top=Math.round((x.min-b.start)*WK_PX)+'px';ghost.textContent='+ '+fmtTime(x.date,state.branch);});
      lane.addEventListener('mouseleave',function(){var ghost=lane.querySelector('.schedule-wk-ghost');if(ghost)ghost.hidden=true;});
      lane.addEventListener('click',function(e){if(e.target.closest('[data-appointment]'))return;var x=slot(e),prof=state.professional||(state.professionals.length===1?state.professionals[0].id:lane.dataset.professional||'');openNew(null,null,x.date,prof);});
    });
  }
  function placeNow(){var grid=document.querySelector('#schedule-calendar .schedule-wk'),line=grid&&grid.querySelector('.schedule-wk-now');if(!line)return;var m=minuteOfDay(new Date(),state.branch),start=Number(grid.dataset.start),end=Number(grid.dataset.end);if(m<start||m>=end){line.hidden=true;return;}line.hidden=false;line.style.top=Math.round((m-start)*WK_PX)+'px';}
  function renderMonth(host,r){
    var apps=visibleAppointments(),days=[];
    for(var i=0;i<42;i++)days.push(plusDays(r.start,i));
    host.className='schedule-calendar month';
    host.innerHTML='<div class="schedule-month-weekdays">'+['Lun','Mar','Mié','Jue','Vie','Sáb','Dom'].map(function(x){return '<span>'+x+'</span>';}).join('')+'</div><div class="schedule-month-grid">'+days.map(function(day){
      var key=localDateKey(day),rows=apps.filter(function(a){return isoDay(a.starts_at,a.branch_id)===key;}),outside=day.getMonth()!==state.date.getMonth(),closed=state.hours.length>0&&!state.hours.some(function(h){return h.active&&h.weekday===day.getDay()&&(!state.branch||h.branch_id===state.branch);});
      return '<section class="schedule-month-day" data-outside="'+outside+'" data-closed="'+closed+'" data-today="'+(key===isoDay(new Date()))+'" title="Abrir el día para elegir horario"><button type="button" class="schedule-month-number" data-open-day="'+key+'" aria-label="Abrir '+esc(fmtDate(day,{day:'numeric',month:'long'}))+'">'+day.getDate()+'</button><div>'+rows.slice(0,3).map(function(a){
        var s=byId(state.services,a.service_id),p=byId(state.professionals,a.professional_id),who=patientName(a.patient_id),what=(s?s.name:'Cita')+' · '+(p?p.display_name:'Sin profesional'),time=fmtTime(a.starts_at,a.branch_id);
        return '<button type="button" class="schedule-month-event" data-appointment="'+a.id+'" data-status="'+esc(a.status)+'" data-accent="'+accent(p&&p.color_token)+'" title="'+esc(who+' · '+what+' · '+(STATUS[a.status]||''))+'" aria-label="'+esc(time+', '+who+', '+what+', '+(STATUS[a.status]||''))+'"><i aria-hidden="true"></i><span>'+time.replace(' ','')+'</span><strong>'+esc(who)+'</strong></button>';
      }).join('')+(rows.length>3?'<button type="button" class="schedule-month-more" data-open-day="'+key+'">+'+(rows.length-3)+' más</button>':'')+'</div>'+(closed&&!outside&&!rows.length?'<small class="schedule-month-closed">Cerrado</small>':'')+'</section>';
    }).join('')+'</div>';
  }
  // Mes: arrastrar una cita confirmada a otro día (misma hora) y moverse entre días con las flechas.
  function moveTarget(a,dayKey){var zone=scheduleTimezone(a.branch_id),p=window.SmylScheduleClock?window.SmylScheduleClock.parts(a.starts_at,zone):null;return p?window.SmylScheduleClock.instant(dayKey,Number(p.hour),Number(p.minute),zone):calendarInstant(dayKey,new Date(a.starts_at).getHours(),new Date(a.starts_at).getMinutes(),a.branch_id);}
  function openMoveConfirm(a,dayKey){
    var to=moveTarget(a,dayKey),who=patientName(a.patient_id),from=new Date(a.starts_at);
    var d=dialog('<form class="schedule-move-confirm"><h2>¿Mover esta cita?</h2><p><strong>'+esc(who)+'</strong><br>De '+esc(fmtDate(from,{weekday:'long',day:'numeric',month:'long'},a.branch_id))+' a <strong>'+esc(fmtDate(to,{weekday:'long',day:'numeric',month:'long'},a.branch_id))+'</strong>, a las '+esc(fmtTime(to,a.branch_id))+'.</p><p class="schedule-slots-hint">Se mantienen la hora, el profesional y el sillón. El sistema revisa choques y horario de la clínica; si no se puede, te avisa y la cita no cambia.</p><div class="schedule-dialog-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Mover cita</button></div></form>');
    d.querySelector('[data-close]').onclick=close;
    d.querySelector('form').onsubmit=async function(e){e.preventDefault();var b=e.currentTarget.querySelector('[type=submit]');b.disabled=true;try{await rpc('smyl_reschedule_appointment',{p_appointment_id:a.id,p_branch_id:a.branch_id,p_room_id:a.room_id||null,p_starts_at:to.toISOString(),p_expected_updated_at:a.updated_at});close();remindersChanged();notify('Cita movida al '+fmtDate(to,{weekday:'long',day:'numeric',month:'long'},a.branch_id)+'.','success');syncGoogle();state.loaded=false;await load(true);offerNotice('rescheduled',a.id,{starts_at:a.starts_at});freeUp(a);}catch(err){b.disabled=false;dialogError(message(err));}};
  }
  function bindMonthExtras(host){
    if(state.view!=='month')return;
    var grid=host.querySelector('.schedule-month-grid');if(!grid)return;
    if(state.canManage){
      var dragging=null;
      host.querySelectorAll('.schedule-month-event[data-status=confirmed]').forEach(function(b){b.draggable=true;b.addEventListener('dragstart',function(e){dragging=b.dataset.appointment;b.classList.add('is-dragging');try{e.dataTransfer.effectAllowed='move';e.dataTransfer.setData('text/plain',dragging);}catch(x){}});b.addEventListener('dragend',function(){dragging=null;b.classList.remove('is-dragging');host.querySelectorAll('.is-drop').forEach(function(c){c.classList.remove('is-drop');});});});
      host.querySelectorAll('.schedule-month-day').forEach(function(c){
        c.addEventListener('dragover',function(e){if(!dragging)return;e.preventDefault();try{e.dataTransfer.dropEffect='move';}catch(x){}c.classList.add('is-drop');});
        c.addEventListener('dragleave',function(e){if(!c.contains(e.relatedTarget))c.classList.remove('is-drop');});
        c.addEventListener('drop',function(e){if(!dragging)return;e.preventDefault();c.classList.remove('is-drop');var a=byId(state.appointments,dragging),key=(c.querySelector('[data-open-day]')||{}).dataset&&c.querySelector('[data-open-day]').dataset.openDay;dragging=null;if(!a||!key||key===isoDay(a.starts_at,a.branch_id))return;openMoveConfirm(a,key);});
      });
    }
    grid.addEventListener('keydown',function(e){
      var n=e.target&&e.target.closest&&e.target.closest('.schedule-month-number');if(!n)return;
      var step={ArrowLeft:-1,ArrowRight:1,ArrowUp:-7,ArrowDown:7}[e.key];if(!step)return;
      var all=Array.prototype.slice.call(grid.querySelectorAll('.schedule-month-number')),i=all.indexOf(n)+step;if(i<0||i>=all.length)return;e.preventDefault();all[i].focus();
    });
  }
  function localScheduleFingerprint(){function stamp(rows){var latest=(rows||[]).reduce(function(value,row){var next=Date.parse(row.updated_at||row.created_at||row.scheduled_for||0);return next>value?next:value;},0);return (rows||[]).length+':'+latest;}return [stamp(state.appointments),stamp(state.blocks),stamp(state.requests),stamp(state.reminders)].join('|');}
  // Refresco silencioso: incluye citas, bloqueos, solicitudes y avisos del rango visible.
  async function checkRemoteChanges(){
    try{
      if(document.hidden||!state.loaded||state.loading||!window.tenantId||state.tenant!==window.tenantId)return;
      var page=document.getElementById('p-agenda');if(!page||page.offsetParent===null||document.querySelector('dialog[open]'))return;
      state.responsesAt=0;ensureResponses();
      var tenantAtStart=state.tenant,r=range();
      async function stamp(table,column,status){var builder=window.sb.from(table).select('id,updated_at',{count:'exact'}).eq('tenant_id',tenantAtStart);if(column)builder=builder.gte(column,r.queryStart.toISOString()).lt(column,r.queryEnd.toISOString());if(status)builder=builder.eq('status',status);builder=builder.order('updated_at',{ascending:false}).limit(1);var result=await(typeof window.sbTimeout==='function'?window.sbTimeout(builder):builder);if(result&&result.error)throw result.error;var row=result&&result.data&&result.data[0];return Number(result&&result.count||0)+':'+(row?Date.parse(row.updated_at):0);}
      var values=await Promise.all([stamp('smyl_appointments','starts_at'),stamp('smyl_schedule_blocks','starts_at'),stamp('smyl_appointment_requests',null,'pending'),stamp('smyl_appointment_reminders','scheduled_for')]);
      if(window.tenantId!==tenantAtStart)return;
      var remote=values.join('|'),local=state.remoteFingerprint||localScheduleFingerprint();
      if(remote===local&&state.tab==='requests'){
        var reviewState=await Promise.all([requestInfo('smyl_chat_request_reviews'),requestInfo('smyl_chat_confirmation_issues')]);
        if(window.tenantId!==tenantAtStart||state.loading||document.querySelector('dialog[open]'))return;
        if(JSON.stringify(reviewState)!==JSON.stringify([state.chatReviews,state.confirmationIssues])||state.reviewReadError){
          state.reviewReadError=reviewState[0]===null||reviewState[1]===null;
          state.chatReviews=reviewState[0]||[];state.confirmationIssues=reviewState[1]||[];
          renderRequests();renderFocus();renderRequestCount();
        }
      }
      if(remote!==local&&!document.querySelector('dialog[open]')){state.loaded=false;state.reuseStatic=true;await load(true);}
    }catch(e){}
  }
  function renderAgenda(host){
    var apps=visibleAppointments(),groups=[];
    apps.forEach(function(a){var key=isoDay(a.starts_at,a.branch_id),group=groups.find(function(x){return x.key===key;});if(!group){group={key:key,date:calendarDay(key),branchId:a.branch_id,rows:[]};groups.push(group);}group.rows.push(a);});
    host.className='schedule-calendar agenda';
    host.innerHTML=groups.length?groups.map(function(group){return '<section class="schedule-agenda-day"><header><div><span>'+fmtDate(group.date,{weekday:'long'},group.branchId)+'</span><strong>'+fmtDate(group.date,{day:'numeric',month:'long'},group.branchId)+'</strong></div><button type="button" data-open-day="'+group.key+'">Ver día</button></header><div>'+group.rows.map(function(a){var s=byId(state.services,a.service_id),p=byId(state.professionals,a.professional_id),room=byId(state.rooms,a.room_id);return '<button type="button" class="schedule-agenda-row" data-appointment="'+a.id+'" data-status="'+a.status+'" data-accent="'+accent(p&&p.color_token)+'"><time>'+fmtRange(a)+'</time><b aria-hidden="true">'+esc(initials(patientName(a.patient_id)))+'</b><span><strong>'+esc(patientName(a.patient_id))+'</strong><small>'+esc(s?s.name:'Servicio')+'</small>'+billingChip(a)+previsitChip(a)+'</span><span><strong>'+esc(p?p.display_name:'Profesional')+'</strong><small>'+esc(room?room.name:'Espacio por asignar')+'</small></span><i>'+esc(STATUS[a.status]||a.status)+'</i></button>';}).join('')+'</div></section>';}).join(''):'<div class="schedule-empty"><strong>No hay citas en los próximos 14 días</strong><p>Cambia el periodo o crea una nueva cita.</p></div>';
  }
  function renderDayTimeline(host,r){
    var day=r.start,dayKey=localDateKey(day),configured=state.hours.filter(function(h){return h.active&&h.weekday===day.getDay()&&(!state.branch||h.branch_id===state.branch)&&(!state.professional||h.professional_id===state.professional);}),startHour=configured.length?Math.max(0,Math.floor(Math.min.apply(null,configured.map(function(h){var p=h.starts_at.split(':');return Number(p[0])+Number(p[1])/60;})))):8,endHour=configured.length?Math.min(24,Math.ceil(Math.max.apply(null,configured.map(function(h){var p=h.ends_at.split(':');return Number(p[0])+Number(p[1])/60;})))):20,total=Math.max(60,(endHour-startHour)*60),apps=visibleAppointments().filter(function(a){return isoDay(a.starts_at,a.branch_id)===dayKey;}),professionals=state.professionals.filter(function(p){return p.active&&(!state.professional||p.id===state.professional)&&apps.some(function(a){return a.professional_id===p.id;});});
    if(!professionals.length)professionals=state.professionals.filter(function(p){return p.active&&(!state.professional||p.id===state.professional);}).slice(0,4);
    var columns=professionals.length?professionals:[{id:'',display_name:'Agenda general',color_token:'teal'}],hours=[];
    for(var h=startHour;h<=endHour;h++)hours.push('<span style="top:'+((h-startHour)*60)+'px">'+hourLabel(h)+'</span>');
    host.className='schedule-calendar day';
    host.innerHTML='<div class="schedule-timeline" style="--resource-count:'+columns.length+'"><div class="schedule-time-corner">Hora</div>'+columns.map(function(p){return '<header data-accent="'+accent(p.color_token)+'"><b>'+esc(initials(p.display_name))+'</b><span><strong>'+esc(p.display_name)+'</strong><small>'+esc(p.specialty||'Profesional clínico')+'</small></span></header>';}).join('')+'<aside>'+hours.join('')+'</aside>'+columns.map(function(p){
      var rows=apps.filter(function(a){return !p.id||a.professional_id===p.id;}),branchId=state.branch||(rows[0]&&rows[0].branch_id)||((branchById()||{}).id),slots=[];
      for(var min=0;min<total;min+=15){var start=calendarInstant(dayKey,startHour+Math.floor(min/60),min%60,branchId),label=fmtTime(start,branchId);slots.push('<button type="button" data-book-slot="'+start.toISOString()+'" data-professional="'+esc(p.id)+'" style="top:'+min+'px" data-label="'+label+'" aria-label="Preparar cita a las '+label+'"></button>');}
      var nowLine='',nm=new Date();if(dayKey===isoDay(nm,branchId)){var nt=minuteOfDay(nm,branchId)-startHour*60;if(nt>=0&&nt<=total)nowLine='<div class="schedule-now-line" style="top:'+nt+'px"><span>'+fmtTime(nm,branchId)+'</span></div>';}
      var events=rows.map(function(a){var start=new Date(a.starts_at),end=new Date(a.ends_at),top=Math.max(0,minuteOfDay(start,a.branch_id)-startHour*60),height=Math.max(34,Math.min(total-top,(end-start)/60000)),live=state.canManage&&['confirmed','arrived','in_progress'].indexOf(a.status)>=0;return '<div class="schedule-timeline-event" data-event-id="'+a.id+'" data-top="'+top+'" data-height="'+height+'" data-size="'+(window.SmylScheduleGrid?window.SmylScheduleGrid.size(height):'l')+'" style="top:'+top+'px;height:'+height+'px">'+appointmentCard(a)+(live?'<span class="schedule-resize" data-resize title="Arrastra para dar más tiempo" aria-hidden="true"></span>':'')+'</div>';}).join('');
      return '<section class="schedule-resource-lane" data-accent="'+accent(p.color_token)+'">'+slots.join('')+events+nowLine+'</section>';
    }).join('')+'</div><p class="schedule-calendar-help">La vista sigue el horario configurado y permite preparar citas cada 15 minutos. El servidor valida tratamiento, buffers, profesional, sillón, bloqueos y apartados temporales.</p>';
  }

  /* Vista Día: arrastrar el borde inferior estira la cita (tiempo extra, bloques de 15 min);
     arrastrar el cuerpo la mueve de hora (sólo con mouse; en táctil se usa el botón "Cambiar horario"). */
  function minLabel(m){return m>=60?Math.floor(m/60)+' h'+(m%60?' '+m%60+' min':''):m+' min';}
  function bindTimelineDrag(host){
    if(state.view!=='day'||!state.canManage)return;
    var drag=null;
    function tip(box,text){var t=box.querySelector('.schedule-drag-tip');if(!t){t=document.createElement('div');t.className='schedule-drag-tip';box.appendChild(t);}t.textContent=text;}
    function finish(){if(!drag)return;var d=drag;drag=null;document.removeEventListener('pointermove',onMove);document.removeEventListener('pointerup',onUp);document.removeEventListener('pointercancel',onCancel);d.box.classList.remove('is-dragging');var t=d.box.querySelector('.schedule-drag-tip');if(t)t.remove();return d;}
    function onMove(e){
      if(!drag)return;var dy=e.clientY-drag.y0;
      if(!drag.moved&&Math.abs(dy)<5)return;
      if(!drag.moved){drag.moved=true;drag.box.classList.add('is-dragging');}
      var snapped=Math.round(dy/15)*15;
      if(drag.mode==='resize'){
        var minutes=Math.max(drag.base,Math.min(drag.base+240,drag.h0+snapped));
        drag.minutes=Math.round(minutes/15)*15;drag.box.style.height=Math.max(34,drag.minutes)+'px';
        var extra=drag.minutes-drag.base;tip(drag.box,minLabel(drag.minutes)+(extra>0?' · +'+extra+' min':' · estándar'));
      }else{
        var top=Math.max(0,drag.top0+snapped);drag.top=top;drag.box.style.top=top+'px';
        drag.start=new Date(drag.start0.getTime()+(top-drag.top0)*60000);tip(drag.box,fmtTime(drag.start,drag.a.branch_id)+' – '+fmtTime(new Date(drag.start.getTime()+drag.h0*60000),drag.a.branch_id));
      }
    }
    function onCancel(){var d=finish();if(d&&d.moved){renderCalendar();}}
    async function onUp(){
      var d=finish();if(!d)return;
      if(!d.moved)return;
      host.dataset.dragged='1';setTimeout(function(){delete host.dataset.dragged;},0);
      var a=d.a,movedFrom=null;
      try{
        if(d.mode==='resize'){
          var extra=d.minutes-d.base;if(extra===(a.extra_minutes||0)){renderCalendar();return;}
          await rpc('smyl_set_appointment_extra',{p_appointment_id:a.id,p_extra_minutes:extra,p_extra_reason:'',p_expected_updated_at:a.updated_at});
          notify(extra?'Cita ampliada: +'+extra+' min en total.':'Cita con su duración estándar.','success');
        }else{
          if(d.top===d.top0){renderCalendar();return;}
          await rpc('smyl_reschedule_appointment',{p_appointment_id:a.id,p_branch_id:a.branch_id,p_room_id:a.room_id||null,p_starts_at:d.start.toISOString(),p_expected_updated_at:a.updated_at});
          remindersChanged();notify('Cita movida a las '+fmtTime(d.start,a.branch_id)+'.','success');syncGoogle();movedFrom={starts_at:a.starts_at};
        }
        state.loaded=false;await load(true);if(movedFrom){offerNotice('rescheduled',a.id,movedFrom);freeUp(a);}
      }catch(err){notify(message(err),'error');renderCalendar();}
    }
    host.querySelectorAll('.schedule-timeline-event').forEach(function(box){
      var a=byId(state.appointments,box.dataset.eventId);if(!a)return;
      var handle=box.querySelector('[data-resize]');
      function begin(e,mode){
        if(e.button!==undefined&&e.button!==0)return;
        var s=byId(state.services,a.service_id),base=Math.max(15,Number(s&&s.duration_minutes||0));
        drag={mode:mode,box:box,a:a,y0:e.clientY,moved:false,h0:Number(box.dataset.height),top0:Number(box.dataset.top),top:Number(box.dataset.top),base:base,start0:new Date(a.starts_at),minutes:Number(box.dataset.height)};
        document.addEventListener('pointermove',onMove);document.addEventListener('pointerup',onUp);document.addEventListener('pointercancel',onCancel);
      }
      if(handle)handle.addEventListener('pointerdown',function(e){e.preventDefault();e.stopPropagation();begin(e,'resize');});
      if(a.status==='confirmed')box.addEventListener('pointerdown',function(e){if(e.pointerType==='touch'||e.target.closest('[data-resize]'))return;begin(e,'move');});
      box.addEventListener('click',function(e){if(host.dataset.dragged){e.stopPropagation();e.preventDefault();}},true);
    });
  }
  function renderCalendar(){var host=document.getElementById('schedule-calendar'),r=range();if(state.view==='month')renderMonth(host,r);else if(state.view==='agenda')renderAgenda(host);else if(state.view==='day')renderDayTimeline(host,r);else renderWeek(host,r);bindCalendar(host);bindTimelineDrag(host);}
  function ownBranchList(){var all=state.branches.filter(function(x){return x.active;}),scope=window.SmylBranchScope;if(!scope||!scope.isGlobal||scope.isGlobal()||!scope.branches)return all;var ids=scope.branches().map(function(r){return r.branch_id;});var mine=all.filter(function(x){return ids.indexOf(x.id)!==-1;});return mine.length?mine:all;}
  function renderFilters(){var branch=document.getElementById('schedule-branch'),prof=document.getElementById('schedule-professional');var scope=window.SmylBranchScope,canAll=!scope||!scope.isGlobal||scope.isGlobal(),own=ownBranchList();if(!canAll&&(!state.branch||!own.some(function(x){return x.id===state.branch;}))){var eff=scope.effectiveId&&scope.effectiveId();state.branch=own.some(function(x){return x.id===eff;})?eff:(own[0]?own[0].id:'');}branch.innerHTML=(canAll?'<option value="">Todas las sucursales</option>':'')+own.map(function(x){return '<option value="'+x.id+'">'+esc(x.name)+'</option>';}).join('');prof.innerHTML='<option value="">Todo el equipo</option>'+state.professionals.filter(function(x){return x.active;}).map(function(x){return '<option value="'+x.id+'">'+esc(x.display_name)+'</option>';}).join('');branch.value=state.branch;prof.value=state.professional;state.room='';[[branch,own.length<2],[prof,state.professionals.length<2]].forEach(function(pair){pair[0].hidden=pair[1];var field=pair[0].closest('.schedule-filter');if(field)field.hidden=pair[1];});}
  function renderRequestCount(){
    var count=document.getElementById('schedule-request-count');
    if(count)count.textContent=state.requests.filter(function(r){return r.status==='pending';}).length+state.confirmationIssues.length||'';
  }
  function renderRequests(){
    var h=document.getElementById('schedule-requests-list'),now=Date.now(),pending=state.requests.filter(function(r){return r.status==='pending';});
    pending.sort(function(a,b){var x=chatReview(a),y=chatReview(b);return (y&&y.assigned_to_me?1:0)-(x&&x.assigned_to_me?1:0);});
    var alerts=state.confirmationIssues.map(confirmationIssueCard).join('');
    if(state.reviewReadError)alerts+='<p class="schedule-chat-warning" role="alert">No se pudo revisar el estado de las solicitudes de WhatsApp. Vuelve a cargar la agenda.</p>';
    h.innerHTML=alerts+(pending.length?pending.map(function(r){
      var s=byId(state.services,r.service_id),p=byId(state.professionals,r.preferred_professional_id),room=byId(state.rooms,r.preferred_room_id),intake=intakeFor(r.id),neg=state.negotiations.find(function(x){return x.request_id===r.id;}),proposal=neg&&state.negotiationProposals.filter(function(x){return x.negotiation_id===neg.id;}).sort(function(a,b){return new Date(b.created_at)-new Date(a.created_at);})[0],delivery=proposal&&state.negotiationDeliveries.find(function(x){return x.proposal_id===proposal.id;}),held=r.slot_hold_expires_at&&new Date(r.slot_hold_expires_at).getTime()>now,holdCopy=r.slot_hold_expires_at?(held?' · Apartado temporalmente':' · Apartado vencido; volver a validar'):'',chatReq=r.source==='assistant'&&!intake&&Boolean(r.lana_conversation_id),name=intake?intake.contact_name:(r.requester_name||patientName(r.patient_id)),requestBranch=r.preferred_branch_id,preference=intake&&intake.requested_date?fmtDate(new Date(intake.requested_date+'T12:00:00'),{weekday:'short',day:'numeric',month:'short'},requestBranch)+' · '+intakePeriod(intake):r.requested_start?'Prefiere '+fmtDate(new Date(r.requested_start),{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'},requestBranch):'Horario por acordar',context=intake?[intake.phone,intake.email].filter(Boolean).join(' · '):[r.requester_contact,p&&p.display_name,room&&room.name].filter(Boolean).join(' · '),messageCopy=intake&&intake.patient_message||r.patient_message||'Sin mensaje adicional',stage=neg?({waiting_professional:'Espera al profesional',waiting_patient:'Espera al paciente',ready_to_confirm:'Listo para confirmar',needs_attention:'Requiere atención',expired:'Propuesta vencida'})[neg.state]||'En coordinación':'Sin enviar',expired=neg&&neg.response_due_at&&new Date(neg.response_due_at).getTime()<=now,slot=proposal?fmtDate(new Date(proposal.starts_at),{weekday:'short',day:'numeric',month:'short',hour:'numeric',minute:'2-digit'},proposal.branch_id||requestBranch):'',deliveryCopy=delivery?delivery.status==='failed'?'WhatsApp no enviado: '+(delivery.last_error||'requiere atención'):delivery.status==='responded'?'Respuesta recibida por WhatsApp':'WhatsApp enviado · esperando respuesta':'WhatsApp pendiente de envío';
      var review=chatReq&&chatReview(r);
      if(review&&!neg)return chatRequestCard(r,review,holdCopy);
      if(chatReq&&r.chat_consent_at&&state.reviewReadError&&!neg)return '<article class="schedule-request"><div><strong>'+esc(name)+'</strong><small>Actualiza la agenda para comprobar la solicitud.</small></div><div></div></article>';
      if(expired)stage='Propuesta vencida';var actions='';if(state.canManage){if(!r.patient_id&&chatReq)actions='<button class="btn btn-primary" data-request-chat="'+r.id+'">Abrir conversación</button><button class="btn btn-secondary" data-request-reject="'+r.id+'">Rechazar</button>';else if(!r.patient_id)actions='<button class="btn btn-primary" data-request-accept="'+r.id+'">Vincular paciente</button>';else if(!neg)actions='<button class="btn btn-primary" data-negotiation-start="'+r.id+'">Preparar confirmación</button><button class="btn btn-secondary" data-request-reject="'+r.id+'">Rechazar</button>';else if(expired&&neg.round_count<3)actions='<button class="btn btn-primary" data-negotiation-start="'+r.id+'">Volver a validar</button>';else if(neg.state==='waiting_professional')actions='<button class="btn btn-primary" data-professional-decision="confirm" data-negotiation="'+neg.id+'">Registrar confirmación</button><button class="btn btn-secondary" data-professional-decision="change" data-negotiation="'+neg.id+'">Cambiar horario</button><button class="schedule-request-link" data-professional-decision="reject" data-negotiation="'+neg.id+'">Registrar rechazo</button>';else if(neg.state==='waiting_patient')actions='<button class="btn btn-primary" data-patient-decision="accept" data-negotiation="'+neg.id+'">Registrar aceptación</button><button class="btn btn-secondary" data-patient-decision="other" data-negotiation="'+neg.id+'">Pidió opciones</button>';else if(neg.state==='ready_to_confirm')actions='<button class="btn btn-primary" data-negotiation-confirm="'+neg.id+'">Confirmar cita</button>';else if((neg.state==='needs_attention'||neg.state==='expired')&&neg.round_count<3)actions='<button class="btn btn-primary" data-negotiation-start="'+r.id+'">Nueva propuesta</button>';else actions='<span class="schedule-manual-note">Continúa por llamada o chat</span>';}
      return '<article class="schedule-request" data-public="'+Boolean(intake)+'" data-stage="'+esc(neg&&neg.state||'new')+'"><div><div class="schedule-request-stage"><span>'+esc(stage)+(neg?' · Ronda '+neg.round_count+' de 3':'')+(chatReq?' · Chat con IA':'')+'</span>'+(expired?'<b>Venció</b>':'')+'</div><strong>'+esc(name)+'</strong><small>'+esc(s?s.name:'Servicio por definir')+' · '+esc(slot||preference)+'</small>'+(context?'<small>'+esc(context)+'</small>':'')+'<p>'+esc(messageCopy)+'</p><small class="schedule-request-note">'+esc(neg?deliveryCopy:(chatReq&&!r.patient_id?'Pedida por el paciente en el chat. Abre la conversación, vincula al paciente y prepara la confirmación; nunca se confirma sola.':'Primero valida el horario y al profesional.'))+holdCopy+'</small></div>'+(actions?'<div>'+actions+'</div>':'')+'</article>';
    }).join(''):alerts?'':'<div class="schedule-empty"><strong>No hay solicitudes pendientes</strong><p>Aquí verás las solicitudes del asistente y del perfil público que requieren aprobación.</p></div>');
    h.querySelectorAll('[data-chat-approve]').forEach(function(b){b.onclick=function(){openChatApproval(b.dataset.chatApprove);};});
    h.querySelectorAll('[data-chat-resolve]').forEach(function(b){b.onclick=function(){resolveChatIssue(b);};});
    h.querySelectorAll('[data-request-accept]').forEach(function(b){b.onclick=function(){var request=byId(state.requests,b.dataset.requestAccept),intake=intakeFor(request.id);if(intake&&!request.patient_id)reviewPublicIntake(request,intake);else openNegotiation(request);};});
    h.querySelectorAll('[data-request-chat]').forEach(function(b){b.onclick=function(){
      var request=byId(state.requests,b.dataset.requestChat)||issueFor(b.dataset.requestChat);
      if(!request||!request.lana_conversation_id||!window.SmylInbox||!window.SmylInbox.open)return notify('Abre Mensajes y busca la conversación del paciente.','error');
      state.loaded=false;state.reuseStatic=true;
      if(b.hasAttribute('data-link-for-agenda')&&window.SmylInbox.linkForAgenda)return window.SmylInbox.linkForAgenda(request.lana_conversation_id,request.id);
      window.SmylInbox.open(request.lana_conversation_id);
    };});
    h.querySelectorAll('[data-request-reject]').forEach(function(b){b.onclick=function(){rejectRequest(b.dataset.requestReject);};});
    h.querySelectorAll('[data-negotiation-start]').forEach(function(b){b.onclick=function(){openNegotiation(byId(state.requests,b.dataset.negotiationStart));};});
    h.querySelectorAll('[data-professional-decision]').forEach(function(b){b.onclick=function(){professionalDecision(b.dataset.negotiation,b.dataset.professionalDecision);};});
    h.querySelectorAll('[data-patient-decision]').forEach(function(b){b.onclick=function(){patientDecision(b.dataset.negotiation,b.dataset.patientDecision);};});
    h.querySelectorAll('[data-negotiation-confirm]').forEach(function(b){b.onclick=function(){confirmNegotiation(b.dataset.negotiationConfirm);};});
  }
  function renderServices(){var h=document.getElementById('schedule-services-list');if(!h)return;h.innerHTML=state.services.filter(function(s){return s.active;}).map(function(s){var count=state.professionalServices.filter(function(x){return x.service_id===s.id;}).length;return '<article class="schedule-service"><i data-color="'+s.color_token+'"></i><div><strong>'+esc(s.name)+'</strong><small>'+s.duration_minutes+' min · '+esc(s.category)+(s.reference_price!=null?' · $'+Number(s.reference_price).toLocaleString('es-MX'):'')+'</small></div><span>'+count+' profesionales</span></article>';}).join('')||'<div class="schedule-empty"><strong>No hay servicios activos</strong><p>Actívalos desde Servicios y plantillas antes de crear citas.</p></div>';var card=h.closest('.schedule-card'),total=state.services.filter(function(s){return s.active;}).length;if(card){card.dataset.summary=total?(total+(total===1?' servicio':' servicios')):'Sin servicios';card.dataset.summaryTone=total?'ok':'warn';}}
  // Disponibilidad: una fila por profesional y sede con su semana resumida («Lun–Vie 9:00–18:00»). Se edita en su ficha (un solo camino).
  var WEEK_ORDER_S=[1,2,3,4,5,6,0],WEEK_SHORT_S=['Dom','Lun','Mar','Mié','Jue','Vie','Sáb'];
  function compactWeek(rows){var per={};rows.slice().sort(function(a,b){return a.starts_at.localeCompare(b.starts_at);}).forEach(function(x){(per[x.weekday]=per[x.weekday]||[]).push(x.starts_at.slice(0,5)+'–'+x.ends_at.slice(0,5));});var out=[],i=0;while(i<WEEK_ORDER_S.length){var key=(per[WEEK_ORDER_S[i]]||[]).join(', ');if(!key){i+=1;continue;}var j=i;while(j+1<WEEK_ORDER_S.length&&(per[WEEK_ORDER_S[j+1]]||[]).join(', ')===key)j+=1;out.push((j>i?WEEK_SHORT_S[WEEK_ORDER_S[i]]+'–'+WEEK_SHORT_S[WEEK_ORDER_S[j]]:WEEK_SHORT_S[WEEK_ORDER_S[i]])+' '+key);i=j+1;}return out.join(' · ');}
  function renderAvailability(){var h=document.getElementById('schedule-hours-list');var hours=state.hours.filter(function(x){return x.active;});var rows=[];state.professionals.forEach(function(p){var mine=(state.professionalBranches||[]).filter(function(x){return x.professional_id===p.id;});if(!mine.length){rows.push({p:p,br:null,text:''});return;}mine.forEach(function(link){var br=byId(state.branches,link.branch_id);if(!br||!br.active)return;rows.push({p:p,br:br,text:compactWeek(hours.filter(function(x){return x.professional_id===p.id&&x.branch_id===br.id;}))});});});
    // Una fila por profesional (con una línea por sede): menos filas y menos scroll.
    var order=[],byPro={};rows.forEach(function(r,i){if(!byPro[r.p.id]){byPro[r.p.id]=[];order.push(r.p.id);}byPro[r.p.id].push({r:r,i:i});});
    h.innerHTML=rows.length?order.map(function(id){var list=byPro[id],p=list[0].r.p;return '<article class="schedule-hour schedule-hour-pro"><strong>'+esc(p.display_name)+'</strong><ul class="schedule-hour-sites">'+list.map(function(x){var r=x.r,none=!r.text;return r.br?'<li data-empty="'+none+'"><span><b>'+esc(r.br.name)+'</b> · '+(none?'Sin horario':esc(r.text))+'</span>'+(state.canManage?'<button class="'+(none?'btn btn-primary':'btn btn-secondary')+'" data-hour-edit="'+x.i+'">'+(none?'Poner horario':'Editar horario')+'</button>':'')+'</li>':'<li data-empty="true"><span>Sin sede asignada · asígnala en Equipo</span></li>';}).join('')+'</ul></article>';}).join(''):'<div class="schedule-empty"><strong>Aún no hay profesionales</strong><p>Agrega a tu equipo en Configuración → Equipo y aquí verás el horario de cada uno.</p></div>';
    h.querySelectorAll('[data-hour-edit]').forEach(function(b){b.onclick=function(){var r=rows[Number(b.dataset.hourEdit)];if(window.SmylClinicAdmin&&window.SmylClinicAdmin.editHours)window.SmylClinicAdmin.editHours(r.p.id,r.br.id).then(function(ok){if(ok===false)notify('No pudimos abrir el horario. Entra a Configuración → Equipo.','error');});else notify('Entra a Configuración → Equipo para cambiar el horario.','info');};});
    // Resumen del encabezado cuando la sección está plegada.
    var card=h.closest('.schedule-card');if(card){var pros=order.length,missing=order.filter(function(id){return byPro[id].some(function(x){return !x.r.text;});}).length;card.dataset.summary=pros?(pros+(pros===1?' profesional':' profesionales')+(missing?' · '+missing+' sin horario':'')):'Sin profesionales';card.dataset.summaryTone=missing||!pros?'warn':'ok';}}
  function selectScheduleTab(name,focus){state.tab=name;renderAll();if(name==='waitlist'&&window.SmylWaitlist)window.SmylWaitlist.render(document.getElementById('schedule-waitlist'),{canManage:state.canManage});if(focus){var tab=document.querySelector('[data-schedule-tab="'+name+'"]');if(tab)tab.focus();}}
  function bindScheduleTabs(page){var list=page.querySelector('.schedule-tabs[data-operational]');if(!list)return;list.addEventListener('click',function(event){var tab=event.target.closest('[data-schedule-tab]');if(tab&&list.contains(tab))selectScheduleTab(tab.dataset.scheduleTab,false);});list.addEventListener('keydown',function(event){var tabs=Array.prototype.slice.call(list.querySelectorAll('[role="tab"]:not([hidden])')),current=event.target.closest('[role="tab"]'),index=tabs.indexOf(current),next=index;if(index<0)return;if(event.key==='ArrowLeft')next=(index-1+tabs.length)%tabs.length;else if(event.key==='ArrowRight')next=(index+1)%tabs.length;else if(event.key==='Home')next=0;else if(event.key==='End')next=tabs.length-1;else return;event.preventDefault();selectScheduleTab(tabs[next].dataset.scheduleTab,true);});}
  function renderAll(){
    if(window.SmylWaitlist)window.SmylWaitlist.loadCount();
    ensureResponses();renderHeader();renderFocus();renderMetrics();renderFilters();renderCalendar();renderHiddenNote();renderRequests();renderServices();renderAvailability();
    renderRequestCount();
    var page=document.getElementById('p-agenda'),settings=state.tab==='settings',operationalTabs=page&&page.querySelector('.schedule-tabs[data-operational]');
    if(page)page.dataset.section=settings?'settings':'operational';
    // Ajustes es una vista auxiliar, no una pestaña: el tablist operativo sale también del árbol accesible.
    if(operationalTabs)operationalTabs.hidden=settings;
    ['schedule-new','schedule-walkin','schedule-block','schedule-add-service','schedule-google-calendar'].forEach(function(id){var node=document.getElementById(id);if(node)node.hidden=!state.canManage;});
    document.querySelectorAll('[data-schedule-tab]').forEach(function(b){var on=b.dataset.scheduleTab===state.tab;b.setAttribute('aria-selected',String(on));b.tabIndex=on?0:-1;});
    document.querySelectorAll('[data-schedule-panel]').forEach(function(p){p.hidden=p.dataset.schedulePanel!==state.tab;});
    if(state.tab==='requests'&&state.focusRequestId&&state.loaded){
      var target=Array.from(document.querySelectorAll('[data-review-id]')).find(function(card){return card.dataset.reviewId===state.focusRequestId;});
      state.focusRequestId=null;if(target){target.focus();target.scrollIntoView({block:'nearest'});}
    }
    window.dispatchEvent(new CustomEvent('smyl:schedule-permissions',{detail:{canManage:state.canManage}}));
  }

  function sk(k,o){if(k==='slots')return window.SmylSkeleton?'<div class="schedule-slots-sk">'+window.SmylSkeleton.html('text',{lines:1,label:o.label})+'<div class="sk-row">'+'<span class="sk sk-chip"></span>'.repeat(6)+'</div></div>':'<p class="schedule-slots-hint">'+o.label+'…</p>';return window.SmylSkeleton?window.SmylSkeleton.html(k,o):'<p>'+((o&&o.label)||'Cargando…')+'</p>';}
  async function load(force){
    var tenantAtStart=window.tenantId,tenantChanged=Boolean(state.tenant&&state.tenant!==tenantAtStart);
    if(!tenantAtStart)return;
    if(state.loading&&state.loadingTenant===tenantAtStart){if(force)state.reloadAfterLoad=true;return;}
    if(state.loaded&&state.tenant===tenantAtStart&&!force)return;
    var generation=++loadGeneration;
    if(tenantChanged){state.branch='';state.professional='';state.room='';state.responses=[];state.responsesAt=0;state.calendarTodayPending=true;state.staticAt=0;}
    state.loading=true;state.reloadAfterLoad=false;state.loadingTenant=tenantAtStart;state.tenant=tenantAtStart;
    var rerun=false;
    var calendar=document.getElementById('schedule-calendar');if(calendar)calendar.innerHTML=sk('calendar',{label:'Cargando agenda',cells:state.view==='month'?35:21});
    try{
      var auth=await window.sb.auth.getUser();
      if(generation!==loadGeneration||window.tenantId!==tenantAtStart)return;
      state.actor=auth.data&&auth.data.user&&auth.data.user.id;
      var r=range(),keep=state.reuseStatic&&state.staticTenant===tenantAtStart&&Date.now()-(state.staticAt||0)<300000&&state.branches&&state.branches.length>0;
      state.reuseStatic=false;
      function S(k,fn){return keep?Promise.resolve(state[k]):fn();}
      var rows=await Promise.all([
        S('branches',function(){return query(window.sb.from('smyl_branches').select('id,name,phone,timezone,is_default,active').eq('tenant_id',tenantAtStart).order('is_default',{ascending:false}));}),
        S('rooms',function(){return query(window.sb.from('smyl_rooms').select('id,branch_id,name,active').eq('tenant_id',tenantAtStart).eq('active',true).order('name'));}),
        S('professionals',function(){return query(window.sb.from('smyl_professionals').select('id,display_name,specialty,color_token,active').eq('tenant_id',tenantAtStart).eq('active',true).order('display_name'));}),
        S('professionalBranches',function(){return query(window.sb.from('smyl_professional_branches').select('professional_id,branch_id').eq('tenant_id',tenantAtStart));}),
        S('services',function(){return query(window.sb.from('smyl_services').select('*').eq('tenant_id',tenantAtStart).order('name'));}),
        S('professionalServices',function(){return query(window.sb.from('smyl_professional_services').select('professional_id,service_id').eq('tenant_id',tenantAtStart));}),
        S('hours',function(){return query(window.sb.from('smyl_professional_hours').select('*').eq('tenant_id',tenantAtStart).order('weekday').order('starts_at'));}),
        S('clinicHours',function(){return query(window.sb.from('smyl_clinic_hours').select('branch_id,weekday,starts_at,ends_at,active').eq('tenant_id',tenantAtStart));}),
        query(window.sb.from('camila_pacientes').select('id,nombre,apellido,telefono,email').eq('tenant_id',tenantAtStart).order('updated_at',{ascending:false}).limit(200)),
        query(window.sb.from('smyl_appointments').select('*').eq('tenant_id',tenantAtStart).gte('starts_at',r.queryStart.toISOString()).lt('starts_at',r.queryEnd.toISOString()).order('starts_at')),
        query(window.sb.from('smyl_schedule_blocks').select('*').eq('tenant_id',tenantAtStart).gte('starts_at',r.queryStart.toISOString()).lt('starts_at',r.queryEnd.toISOString()).order('starts_at')),
        query(window.sb.from('smyl_appointment_requests').select('*').eq('tenant_id',tenantAtStart).eq('status','pending').order('created_at')),
        query(window.sb.from('smyl_appointment_reminders').select('id,appointment_id,reminder_type,scheduled_for,status,delivery_channel,attempt_count,last_error,provider_reference,provider_status,created_at,updated_at').eq('tenant_id',tenantAtStart).gte('scheduled_for',r.queryStart.toISOString()).lt('scheduled_for',r.queryEnd.toISOString()).order('scheduled_for')),
        S('rolePermissions',function(){return query(window.sb.from('smyl_role_permissions').select('role_id,permission_key').eq('tenant_id',tenantAtStart));}),
        S('memberRoles',function(){return query(window.sb.from('smyl_member_roles').select('user_id,role_id').eq('tenant_id',tenantAtStart));}),
        optionalQuery(window.sb.from('smyl_appointment_negotiations').select('*').eq('tenant_id',tenantAtStart).order('created_at',{ascending:false}).limit(100)),
        optionalQuery(window.sb.from('smyl_appointment_negotiation_proposals').select('*').eq('tenant_id',tenantAtStart).order('created_at',{ascending:false}).limit(200)),
        optionalQuery(window.sb.from('smyl_appointment_negotiation_deliveries').select('*').eq('tenant_id',tenantAtStart).order('created_at',{ascending:false}).limit(200)),
        optionalQuery(window.sb.from('smyl_reminder_settings').select('enabled,template_id,confirmation_enabled,confirmation_template_id').eq('tenant_id',tenantAtStart).limit(1)),
        Promise.resolve([]),
        requestInfo('smyl_chat_request_reviews'),
        requestInfo('smyl_chat_confirmation_issues')
      ]);
      if(generation!==loadGeneration||window.tenantId!==tenantAtStart)return;
      state.reviewReadError=rows[20]===null||rows[21]===null;
      state.chatReviews=rows[20]||[];
      state.confirmationIssues=rows[21]||[];
      ['branches','rooms','professionals','professionalBranches','services','professionalServices','hours','clinicHours','patients','appointments','blocks','requests','reminders','rolePermissions','memberRoles','negotiations','negotiationProposals','negotiationDeliveries','reminderSettings','intakes'].forEach(function(k,i){state[k]=rows[i]||[];});
      // Doctores por sucursal: quien no es del perfil «Todas las sucursales» solo ve en Agenda a los profesionales que atienden en sus sucursales.
      (function(){var scope=window.SmylBranchScope;if(!scope||!scope.isGlobal||scope.isGlobal()||!scope.branches)return;var ids=scope.branches().map(function(r){return r.branch_id;});if(!ids.length)return;var self={};state.professionals.forEach(function(p){if(p.user_id&&p.user_id===state.actor)self[p.id]=true;});var mine={};state.professionalBranches.forEach(function(x){if(ids.indexOf(x.branch_id)!==-1||self[x.professional_id])mine[x.professional_id]=true;});state.professionals=state.professionals.filter(function(p){return mine[p.id]||self[p.id];});})();
      if(state.calendarTodayPending){state.date=todayCalendarDay(state.branch);state.calendarTodayPending=false;state.reloadAfterLoad=true;}
      if(state.requests.length){state.intakes=await optionalQuery(window.sb.from('smyl_public_appointment_intakes').select('appointment_request_id,contact_name,email,phone,preferred_contact,requested_date,requested_period,patient_message,status').eq('tenant_id',tenantAtStart).in('appointment_request_id',state.requests.map(function(request){return request.id;})));}
      if(generation!==loadGeneration||window.tenantId!==tenantAtStart)return;
      await ensurePatients(state.appointments.map(function(a){return a.patient_id;}).concat(state.requests.map(function(request){return request.patient_id;})),tenantAtStart,generation);
      if(generation!==loadGeneration||window.tenantId!==tenantAtStart)return;
      capabilities();if(!keep)state.staticAt=Date.now();state.staticTenant=tenantAtStart;state.remoteFingerprint=localScheduleFingerprint();state.loaded=true;if(!state.reloadAfterLoad){renderAll();loadBilling();loadPrevisit();}
    }catch(e){if(generation===loadGeneration&&window.tenantId===tenantAtStart)notify('No se pudo cargar la agenda: '+message(e),'error');}
    finally{if(generation===loadGeneration){rerun=state.reloadAfterLoad&&window.tenantId===tenantAtStart;state.loading=false;state.loadingTenant=null;state.reloadAfterLoad=false;}}
    if(rerun){state.loaded=false;state.reuseStatic=true;return load(true);}
  }

  function options(rows,label,selected){return rows.map(function(x){var name=typeof label==='function'?label(x):x[label];return '<option value="'+x.id+'"'+(x.id===selected?' selected':'')+'>'+esc(name)+'</option>';}).join('');}
  function professionalCanService(professionalId,serviceId){if(!serviceId)return true;var assigned=state.professionalServices.filter(function(x){return x.professional_id===professionalId;});return !assigned.length||assigned.some(function(x){return x.service_id===serviceId;});}
  function professionalCanBranch(professionalId,branchId){return !branchId||state.professionalBranches.some(function(x){return x.professional_id===professionalId&&x.branch_id===branchId;});}
  function dialog(html){var d=document.getElementById('schedule-dialog');d.innerHTML=html;d.showModal();return d;}
  function close(){document.getElementById('schedule-dialog').close();}
  function defaultStart(){var zone=scheduleTimezone(),key=localDateKey(state.date),now=new Date(),parts=window.SmylScheduleClock?window.SmylScheduleClock.parts(now,zone):null,isToday=key===isoDay(now),hour=isToday?Math.max(9,Number(parts?parts.hour:now.getHours())+1):9;return calendarInstant(key,hour,0,state.branch);}
  function appointmentForm(request,appointment,patientId,preferredStart,preferredProfessional,walkIn,follow,proc){var patient=request&&request.patient_id||(appointment&&appointment.patient_id)||patientId||'';var service=request&&request.service_id||(appointment&&appointment.service_id)||(follow&&state.services.some(function(x){return x.active&&x.id===follow.serviceId;})?follow.serviceId:'')||(proc&&state.services.some(function(x){return x.active&&x.id===proc.serviceId;})?proc.serviceId:'')||'';var start=walkIn?new Date():request&&request.requested_start||(appointment&&appointment.starts_at)||preferredStart||defaultStart();if(!appointment){var q=new Date(start);q.setSeconds(0,0);if(!walkIn)q.setMinutes(Math.round(q.getMinutes()/15)*15);start=q;}var professional=appointment&&appointment.professional_id||request&&request.preferred_professional_id||preferredProfessional||state.professional||'';var branch=request&&request.preferred_branch_id||(appointment&&appointment.branch_id)||state.branch||(state.branches.find(function(x){return x.is_default;})||{}).id||'';var room=request&&request.preferred_room_id||(appointment&&appointment.room_id)||'';var boardMode=!appointment&&!request&&!walkIn&&!!window.SmylScheduleBoard,boardStart=boardMode&&!preferredStart;return '<form id="schedule-appointment-form"'+(walkIn?' data-walk-in':'')+(boardMode?' data-board data-init-professional="'+esc(professional)+'" data-init-branch="'+esc(state.branch||'')+'"':'')+'><h2>'+(walkIn?'Llegó sin cita':appointment?'Cambiar de horario':request?'Solicitud de cita':proc?'Agendar: '+esc(proc.label):follow?'Próxima cita':patientId?'Primera cita del tratamiento':'Nueva cita')+'</h2>'+(walkIn?'<p>Se crea una cita para ahora ('+esc(fmtTime(start,branch))+') y queda como «Ya llegó». Aparecerá en Cobros y caja para registrar el cargo.</p>':request?'<p>El paciente pidió este horario. Revisa y confirma.</p>':proc?'<p>La cita queda ligada a este procedimiento aceptado del plan. Elige el día y la hora.</p>':follow?'<p>Fecha sugerida por el servicio de hoy. Puedes cambiarla.</p>':patientId?'<p>Viene de una cotización aceptada. Elige el primer tratamiento.</p>':'')+'<div class="schedule-form-grid">'+((appointment||request)?'<label>Paciente<select name="patient" required disabled><option value="">Selecciona</option>'+options(state.patients.filter(function(x){return x.id===patient;}),function(x){return [x.nombre,x.apellido].filter(Boolean).join(' ');},patient)+'</select></label>':patientField(patient))+'<label>Tratamiento<select name="service" required '+(appointment||request?'disabled':'')+'><option value="">Selecciona</option>'+options(state.services.filter(function(x){return x.active;}),'name',service)+'</select></label><label>Atiende<select name="professional" required '+(appointment?'disabled':'')+'><option value="">Selecciona</option>'+options(state.professionals.filter(function(x){return professionalCanService(x.id,service)&&professionalCanBranch(x.id,branch);}), 'display_name',professional)+'</select></label><label'+(state.branches.filter(function(x){return x.active;}).length<2?' hidden':'')+'>Sucursal<select name="branch" required><option value="">Selecciona</option>'+options(state.branches.filter(function(x){return x.active;}),'name',branch)+'</select></label><label>Sillón<select name="room"><option value="">'+(state.rooms.some(function(x){return x.branch_id===branch;})?'Elige un sillón':'Sin sillones registrados')+'</option>'+options(state.rooms.filter(function(x){return !branch||x.branch_id===branch;}),'name',room)+'</select></label>'+((appointment||request)?'':'<label>Tiempo extra<select name="extra"><option value="0">Sin tiempo extra</option><option value="15">+15 min</option><option value="30">+30 min</option><option value="45">+45 min</option><option value="60">+1 hora</option><option value="90">+1 h 30 min</option><option value="120">+2 horas</option></select></label>')+'<div class="schedule-slots" data-slots aria-live="polite"'+(walkIn?' hidden':'')+'></div><details class="schedule-custom-time" data-custom-time'+(walkIn?' hidden':'')+'><summary>Escribir otra fecha u hora</summary><label>Día y hora<input name="starts" type="datetime-local" value="'+(boardStart?'':localInput(start,branch))+'" step="'+(walkIn?'60':'900')+'" required></label></details><section class="schedule-booking-check wide" data-booking-check aria-live="polite"></section><label class="wide">Nota para recepción<textarea name="notes" maxlength="2000" placeholder="Algo que recepción deba saber (opcional)">'+esc(appointment&&appointment.notes||'')+'</textarea></label></div><div class="schedule-dialog-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary" type="submit">'+(appointment?'Guardar cambio':walkIn?'Registrar llegada':'Confirmar cita')+'</button></div></form>';}
  // ── Horarios: misma regla que la base (hora local de la sucursal) ──
  function zoned(date,tz){try{var o={};new Intl.DateTimeFormat('en-US',{timeZone:tz||'America/Mexico_City',weekday:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(date).forEach(function(x){o[x.type]=x.value;});return {day:['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].indexOf(o.weekday),time:o.hour+':'+o.minute};}catch(_){return {day:date.getDay(),time:('0'+date.getHours()).slice(-2)+':'+('0'+date.getMinutes()).slice(-2)};}}
  function fitsHours(rows,from,to){return rows.some(function(h){return h.weekday===from.day&&String(h.starts_at).slice(0,5)<=from.time&&to.time<=String(h.ends_at).slice(0,5);});}
  function hoursIssues(branch,professional,start,end){var out=[];if(!branch)return out;var clinic=state.clinicHours.filter(function(h){return h.active&&h.branch_id===branch.id;}),own=professional?state.hours.filter(function(h){return h.active&&h.professional_id===professional.id&&h.branch_id===branch.id;}):[];if(!clinic.length)out.push('La sucursal no tiene horario semanal configurado. Agrégalo en Agenda, Disponibilidad; sin eso no se puede confirmar ninguna cita.');if(professional&&!own.length)out.push('El profesional no tiene horario semanal en esta sucursal. Agrégalo en Agenda, Disponibilidad.');if(!start||!end)return out;var a=zoned(start,branch.timezone),b=zoned(end,branch.timezone);if(a.day!==b.day)return out;if(clinic.length&&!fitsHours(clinic,a,b))out.push('La cita queda fuera del horario de la sucursal.');if(own.length&&!fitsHours(own,a,b))out.push('La cita queda fuera de la disponibilidad del profesional.');return out;}
  // ── Paciente: búsqueda con alta rápida ──
  function plain(v){return String(v==null?'':v).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();}
  var PENDING_PREFIX='Por registrar · ';
  function isPendingPatient(p){return !!p&&(p.registro_estado==='pendiente'||String(p.nombre||'').indexOf(PENDING_PREFIX)===0);}
  function pendingName(tel){return PENDING_PREFIX+String(tel||'').trim();}
  function patientLabel(p){return [p.nombre,p.apellido].filter(Boolean).join(' ');}
  function digitsOf(v){return String(v||'').replace(/\D/g,'');}
  function phoneKey(v){var d=digitsOf(v);if(d.length===10)return d;if(d.length===12&&d.slice(0,2)==='52')return d.slice(2);if(d.length===13&&d.slice(0,3)==='521')return d.slice(3);return d.length>=8&&d.length<=15?d:'';}
  function matchPatients(rows,q){var tokens=plain(q).split(/\s+/).filter(Boolean);if(!tokens.length)return rows;if(/^[0-9\s()+.-]+$/.test(q.trim())&&digitsOf(q).length>=3){var whole=digitsOf(q);return rows.filter(function(p){return digitsOf(p.telefono).indexOf(whole)>=0;});}return rows.filter(function(p){var hay=plain([p.nombre,p.apellido,p.email].join(' ')),phone=digitsOf(p.telefono);return tokens.every(function(t){var d=digitsOf(t);return hay.indexOf(t)>=0||(d.length>=3&&phone.indexOf(d)>=0);});});}
  function searchPatients(q){return matchPatients(state.patients,q).slice(0,8);}
  function missingRpc(err){var c=err&&err.code,m=String(err&&err.message||'');return c==='PGRST202'||c==='42883'||/could not find the function|does not exist/i.test(m);}
  // Búsqueda en el servidor: respeta el alcance del rol (RLS) y no depende de cuántos pacientes haya.
  async function searchRemote(q){try{return (await rpc('smyl_search_patients',{p_tenant_id:state.tenant,p_query:q,p_limit:8}))||[];}catch(err){if(!missingRpc(err))throw err;var raw=String(q||'').trim().toLowerCase().split(/\s+/).filter(Boolean)[0]||'',forms=[raw,plain(raw)].filter(function(v,i,a){return v&&a.indexOf(v)===i;}).map(function(v){return v.replace(/[%,()*\\]/g,' ').trim();}).filter(Boolean),expr=[];forms.forEach(function(v){['nombre','apellido','email','telefono'].forEach(function(col){expr.push(col+'.ilike.%'+v+'%');});});var rows=await query(window.sb.from('camila_pacientes').select('id,nombre,apellido,telefono,email').eq('tenant_id',state.tenant).or(expr.join(',')).limit(40));return matchPatients(rows||[],q).slice(0,8);}}
  function cachePatients(rows){var have={};state.patients.forEach(function(p){have[p.id]=true;});(rows||[]).forEach(function(r){if(!have[r.id]){state.patients.push(r);have[r.id]=true;}});}
  function patientField(selectedId,seed){var p=selectedId?byId(state.patients,selectedId):null;seed=seed||{};var seedName=String(seed.contact_name||''),value=p?patientLabel(p):seedName;return '<div class="schedule-patient" data-patient-field data-seed-name="'+esc(seedName)+'" data-seed-phone="'+esc(seed.phone||'')+'" data-seed-email="'+esc(seed.email||'')+'"><input type="hidden" name="patient" value="'+esc(p?p.id:'')+'"><div class="schedule-patient-combo"><label>Paciente<input id="schedule-patient-search" type="search" role="combobox" aria-expanded="false" aria-controls="schedule-patient-list" aria-autocomplete="list" autocomplete="off" spellcheck="false" placeholder="Buscar por nombre, teléfono o correo" value="'+esc(value)+'" required></label><ul id="schedule-patient-list" role="listbox" aria-label="Pacientes encontrados" hidden></ul></div><p class="schedule-patient-hint" data-patient-hint aria-live="polite">'+esc(p?[p.telefono,p.email].filter(Boolean).join(' · '):seedName?'Busca si ya existe o registra a la persona después de verificar sus datos.':'')+'</p><div class="schedule-patient-new" data-patient-new hidden><div class="schedule-patient-new-head"><strong>Paciente nuevo</strong><button type="button" class="btn btn-secondary btn-sm" data-patient-cancel>Cancelar</button></div><div class="schedule-patient-new-grid"><label>Nombre <small>(opcional si solo tienes el teléfono)</small><input data-np="nombre" maxlength="150" autocomplete="off"></label><label>Apellido<input data-np="apellido" maxlength="150" autocomplete="off"></label><label>Teléfono (WhatsApp)<input data-np="tel" type="text" inputmode="tel" maxlength="40" autocomplete="off" placeholder="33 1234 5678"></label><label>Correo<input data-np="email" type="text" inputmode="email" maxlength="254" autocomplete="off" placeholder="correo@ejemplo.com"></label></div><div data-patient-dups aria-live="polite"></div><div class="schedule-patient-new-actions"><button type="button" class="btn btn-primary" data-patient-save>Guardar paciente y usarlo</button></div></div></div>';}
  async function patientDuplicates(email,phone){var key=phoneKey(phone),mail=String(email||'').trim().toLowerCase();if(!key&&!mail)return [];try{var rows=await rpc('smyl_patient_duplicates',{p_tenant_id:state.tenant,p_email:mail,p_telefono:phone,p_exclude_id:null});return rows||[];}catch(_){return state.patients.filter(function(p){return (mail&&String(p.email||'').trim().toLowerCase()===mail)||(key&&phoneKey(p.telefono)===key);}).slice(0,5).map(function(p){return {id:p.id,name:patientLabel(p),email:p.email,phone:p.telefono,match:key&&phoneKey(p.telefono)===key?'telefono':'email'};});}}
  function bindPatientField(form){var wrap=form.querySelector('[data-patient-field]');if(!wrap)return;var input=wrap.querySelector('#schedule-patient-search'),hidden=wrap.querySelector('input[name="patient"]'),list=wrap.querySelector('#schedule-patient-list'),hint=wrap.querySelector('[data-patient-hint]'),panel=wrap.querySelector('[data-patient-new]'),dups=wrap.querySelector('[data-patient-dups]'),saveButton=wrap.querySelector('[data-patient-save]'),active=-1,shown=[],acknowledged=false,saving=false;
    function field(name){return panel.querySelector('[data-np="'+name+'"]');}
    function setPatient(p){hidden.value=p?p.id:'';if(p)input.value=patientLabel(p);hint.textContent=p?[p.telefono,p.email].filter(Boolean).join(' · '):'';wrap.dataset.selected=p?'true':'false';dialogError('');hidden.dispatchEvent(new Event('change',{bubbles:true}));}
    function closeList(){list.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');active=-1;}
    var results=state.patients.slice(0,8),searching=false,failed=false,seq=0,timer=null;
    function status(){return searching?'Buscando…':failed?'No se pudo buscar en el servidor. Se muestran pacientes ya cargados.':'';}
    function runSearch(){var q=input.value.trim(),mine=++seq;clearTimeout(timer);if(!q){results=state.patients.slice(0,8);searching=false;failed=false;renderList();return;}searching=true;failed=false;results=searchPatients(q);renderList();timer=setTimeout(async function(){try{var rows=await searchRemote(q);if(mine!==seq)return;cachePatients(rows);results=rows;failed=false;}catch(_){if(mine!==seq)return;results=searchPatients(q);failed=true;}searching=false;renderList();},250);}
    function renderList(){var q=input.value.trim();shown=results.map(function(p){return {kind:'patient',p:p};});shown.push({kind:'new',q:q});var note=status();list.innerHTML=(note?'<li role="presentation" class="schedule-patient-status">'+esc(note)+'</li>':'')+shown.map(function(it,i){var body=it.kind==='patient'?'<strong>'+esc(patientLabel(it.p))+'</strong><small>'+esc([it.p.telefono,it.p.email].filter(Boolean).join(' · ')||'Sin teléfono ni correo')+'</small>':'<strong>'+(q?'Registrar «'+esc(q)+'» como paciente nuevo':'Persona nueva (solo con su teléfono)')+'</strong><small>Se guarda como prospecto: pasa a Pacientes cuando llega a su primera cita</small>';return '<li role="option" id="schedule-patient-opt-'+i+'" data-i="'+i+'" data-kind="'+it.kind+'" aria-selected="'+(i===active)+'">'+body+'</li>';}).join('');list.hidden=false;input.setAttribute('aria-expanded','true');if(active>=0)input.setAttribute('aria-activedescendant','schedule-patient-opt-'+active);else input.removeAttribute('aria-activedescendant');var current=list.querySelector('[aria-selected="true"]');if(current)current.scrollIntoView({block:'nearest'});}
    function closePanel(){panel.hidden=true;wrap.classList.remove('wide');dups.replaceChildren();acknowledged=false;}
    function openPanel(q){var text=String(q||'').trim(),name='',last='',tel='',mail='',seedName=String(wrap.dataset.seedName||'');if(seedName&&plain(text)===plain(seedName)){var seeded=seedName.split(/\s+/).filter(Boolean);name=seeded.shift()||'';last=seeded.join(' ');tel=wrap.dataset.seedPhone||'';mail=wrap.dataset.seedEmail||'';}else if(text.indexOf('@')>=0)mail=text;else if(/^[\d\s()+-]{6,}$/.test(text))tel=text;else{var parts=text.split(/\s+/).filter(Boolean);name=parts.shift()||'';last=parts.join(' ');}field('nombre').value=name;field('apellido').value=last;field('tel').value=tel;field('email').value=mail;dups.replaceChildren();acknowledged=false;panel.hidden=false;wrap.classList.add('wide');hidden.value='';hint.textContent='';(name?field('apellido'):field('nombre')).focus();}
    function pick(i){var it=shown[i];if(!it)return;closeList();if(it.kind==='patient'){closePanel();setPatient(it.p);}else openPanel(it.q);}
    function composePhone(v){var raw=String(v||'').trim(),d=digitsOf(raw);if(!raw)return '';if(raw.charAt(0)==='+')return raw;return d.length===10?'+52 '+d:raw;}
    function fail(text){notify(text,'error');}
    async function savePanel(){if(saving)return;var nombre=field('nombre').value.trim(),apellido=field('apellido').value.trim(),tel=composePhone(field('tel').value),mail=field('email').value.trim();if(!nombre&&!tel){fail('Escribe el teléfono de la persona (o su nombre).');field('tel').focus();return;}if(tel&&!phoneKey(tel)){fail('Revisa el teléfono: usa 10 dígitos o el número con lada de país.');field('tel').focus();return;}var pending=!nombre;if(pending){nombre=pendingName(tel);apellido='';}if(mail&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)){fail('Revisa el correo del paciente.');field('email').focus();return;}saving=true;saveButton.disabled=true;dialogError('');try{if(!acknowledged){var hits=await patientDuplicates(mail,tel);if(hits.length){dups.innerHTML='<div class="schedule-patient-dups" role="alert"><strong>Ya existe un paciente con estos datos</strong>'+hits.map(function(h){return '<div><span>'+esc(h.name||'Paciente')+' · '+(h.match==='telefono'?'mismo teléfono':'mismo correo')+(h.phone||h.email?' · '+esc(h.phone||h.email):'')+'</span><button type="button" class="btn btn-secondary btn-sm" data-use-patient="'+esc(h.id)+'">Usar este paciente</button></div>';}).join('')+'<button type="button" class="btn btn-secondary btn-sm" data-patient-other>Es otra persona, registrar de todos modos</button></div>';return;}}
      var fields={tenant_id:state.tenant,nombre:nombre,apellido:apellido,telefono:tel,email:mail,ciclo_vida:'prospecto'};var scopeBranch=window.SmylBranchScope&&window.SmylBranchScope.effectiveId?window.SmylBranchScope.effectiveId():null;if(scopeBranch)fields.branch_id=scopeBranch;if(pending)fields.registro_estado='pendiente';var row,optional=['ciclo_vida','registro_estado'];for(var attempt=0;attempt<3&&!row;attempt++){try{row=await query(window.sb.from('camila_pacientes').insert([fields]).select('id,nombre,apellido,telefono,email').single());}catch(first){var text=String((first&&(first.code||''))+' '+(first&&first.message||'')),missing=optional.filter(function(c){return c in fields&&new RegExp(c).test(text);});if(!missing.length&&/schema cache|42703|PGRST204/i.test(text))missing=optional.filter(function(c){return c in fields;}).slice(0,1);if(!missing.length)throw first;missing.forEach(function(c){delete fields[c];});}}if(!row||!row.id)throw new Error('No se confirmó el alta del paciente.');state.patients.unshift(row);closePanel();setPatient(row);hint.textContent=(pending?'Se agendará como prospecto «por registrar»; completa sus datos cuando llegue':'Prospecto registrado y seleccionado')+(hint.textContent?' · '+hint.textContent:'');}catch(err){var code=err&&err.code;fail(code==='42501'?'Tu rol no permite registrar pacientes. Pide al propietario que active «Pacientes · gestionar».':code==='PGRST301'?'Tu sesión expiró. Vuelve a iniciar sesión y repite la acción.':message(err));}finally{saving=false;saveButton.disabled=false;}}
    input.addEventListener('input',function(){hidden.value='';hint.textContent='';wrap.dataset.selected='false';active=-1;runSearch();});
    input.addEventListener('focus',function(){if(hidden.value){input.select();return;}runSearch();});
    input.addEventListener('keydown',function(e){var open=!list.hidden;if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(!open){renderList();return;}active=(active+(e.key==='ArrowDown'?1:-1)+shown.length)%shown.length;renderList();}else if(e.key==='Enter'){if(open){e.preventDefault();if(active>=0)pick(active);else if(shown.filter(function(x){return x.kind==='patient';}).length===1)pick(0);}}else if(e.key==='Escape'&&open){e.preventDefault();e.stopPropagation();closeList();}else if(e.key==='Tab'){closeList();}});
    list.addEventListener('mousedown',function(e){e.preventDefault();});
    list.addEventListener('click',function(e){var li=e.target.closest('li[data-i]');if(li)pick(Number(li.dataset.i));});
    wrap.addEventListener('focusout',function(){setTimeout(function(){if(!wrap.contains(document.activeElement))closeList();},0);});
    panel.querySelector('[data-patient-cancel]').onclick=function(){closePanel();input.focus();};
    saveButton.onclick=savePanel;
    panel.addEventListener('input',function(){acknowledged=false;dups.replaceChildren();});
    panel.addEventListener('keydown',function(e){if(e.key==='Enter'&&e.target.matches('[data-np]')){e.preventDefault();savePanel();}});
    dups.addEventListener('click',function(e){var use=e.target.closest('[data-use-patient]'),other=e.target.closest('[data-patient-other]');if(use){var id=use.dataset.usePatient,found=byId(state.patients,id)||{id:id,nombre:(use.parentNode.querySelector('span').textContent||'Paciente').split(' · ')[0],apellido:'',telefono:'',email:''};if(!byId(state.patients,id))state.patients.unshift(found);closePanel();setPatient(found);}else if(other){acknowledged=true;savePanel();}});
  }
  function bookingSnapshot(form,appointment){var f=new FormData(form),service=byId(state.services,form.elements.service.value||(appointment&&appointment.service_id)),professional=byId(state.professionals,form.elements.professional.value||(appointment&&appointment.professional_id)),branch=byId(state.branches,f.get('branch')),room=byId(state.rooms,f.get('room')),startValue=f.get('starts'),parsedStart=startValue?inputInstant(startValue,branch&&branch.id):null,start=parsedStart&&!isNaN(parsedStart.getTime())?parsedStart:null,duration=Number(service&&service.duration_minutes||0),before=Number(service&&service.buffer_before_minutes||0),after=Number(service&&service.buffer_after_minutes||0),extra=Number(f.get('extra')||0),end=start&&duration?new Date(start.getTime()+(duration+extra)*60000):null,professionalId=professional&&professional.id,serviceId=service&&service.id,branchId=branch&&branch.id,branchRooms=state.rooms.filter(function(x){return x.branch_id===branchId;}),issues=[];if(startValue&&!start)issues.push('Esa hora no existe en la zona horaria de la sucursal. Elige otra.');if(professionalId&&serviceId&&!professionalCanService(professionalId,serviceId))issues.push('El profesional no tiene este servicio asignado.');if(professionalId&&branchId&&!professionalCanBranch(professionalId,branchId))issues.push('El profesional no está asignado a esta sucursal.');if(room&&branchId&&room.branch_id!==branchId)issues.push('El consultorio no pertenece a la sucursal elegida.');if(branchRooms.length&&!room)issues.push('Selecciona un sillón o consultorio para esta sucursal.');hoursIssues(branch,professional,start,end).forEach(function(x){issues.push(x);});return {service:service,professional:professional,branch:branch,room:room,start:start,end:end,duration:duration,extra:extra,before:before,after:after,issues:issues};}
  function renderBookingCheck(form,appointment){var host=form.querySelector('[data-booking-check]'),x=bookingSnapshot(form,appointment),branchId=x.branch&&x.branch.id,complete=x.service&&x.professional&&x.branch&&x.start,occupied=x.duration+x.extra+x.before+x.after,items=[['Dura',x.duration?x.duration+' min':'Elige un tratamiento'],['Reserva',occupied?occupied+' min'+(x.before||x.after?' con preparación':''):'—'],['Horario',x.start&&x.end?fmtRange({starts_at:x.start,ends_at:x.end,branch_id:branchId}):x.start?fmtDate(x.start,{weekday:'short',day:'numeric',month:'short'},branchId)+' · '+fmtTime(x.start,branchId):'Elige día y hora'],['Atiende',x.professional?x.professional.display_name:(form.hasAttribute('data-board')?'Elige una hora de la lista':'Elige quién atiende')],['Sillón',x.room?x.room.name:(x.branch&&state.rooms.some(function(r){return r.branch_id===x.branch.id;})?'Elige un sillón':'—')]];if(form.hasAttribute('data-board')&&state.branches.filter(function(b){return b.active;}).length>1)items.splice(4,0,['Sucursal',x.branch?x.branch.name:'—']);host.dataset.ready=String(!!complete&&!x.issues.length);host.dataset.tone=complete?(x.issues.length?'issue':'ready'):'pending';host.innerHTML='<div class="schedule-booking-head"><div><span>RESUMEN</span><strong>'+(complete&&!x.issues.length?'Todo en orden':'Falta completar')+'</strong></div><i>'+(complete&&!x.issues.length?'✓':complete?'!':'•')+'</i></div><div class="schedule-booking-summary">'+items.map(function(i){return '<div><span>'+i[0]+'</span><strong>'+esc(i[1])+'</strong></div>';}).join('')+'</div>'+(x.issues.length?'<ul>'+x.issues.map(function(i){return '<li>'+esc(i)+'</li>';}).join('')+'</ul>':'');}
  // ── Horas libres: sugerencias calculadas con lo que valida la base; al confirmar, el servidor decide ──
  var slotCache={};
  async function dayBusy(branchId,day){
    var key=state.tenant+'|'+branchId+'|'+day,hit=slotCache[key];if(hit&&Date.now()-hit.at<30000)return hit.data;
    var from=plusDays(new Date(day+'T00:00:00'),-1),to=plusDays(from,3),t=state.tenant;
    var settled=await Promise.all([
      query(window.sb.from('smyl_appointments').select('id,professional_id,room_id,service_id,status,starts_at,ends_at').eq('tenant_id',t).eq('branch_id',branchId).gte('starts_at',from.toISOString()).lt('starts_at',to.toISOString())),
      query(window.sb.from('smyl_schedule_blocks').select('professional_id,room_id,starts_at,ends_at').eq('tenant_id',t).eq('branch_id',branchId).eq('active',true).gte('ends_at',from.toISOString()).lt('starts_at',to.toISOString())),
      query(window.sb.from('smyl_appointment_requests').select('preferred_professional_id,preferred_room_id,requested_start,requested_end,service_id').eq('tenant_id',t).eq('status','pending').gt('slot_hold_expires_at',new Date().toISOString())).catch(function(){return [];})
    ]);
    function buffers(id){var x=byId(state.services,id);return {before:Number(x&&x.buffer_before_minutes||0),after:Number(x&&x.buffer_after_minutes||0)};}
    var data={
      appointments:(settled[0]||[]).map(function(a){var b=buffers(a.service_id);return {id:a.id,status:a.status,professional_id:a.professional_id,room_id:a.room_id,start:new Date(a.starts_at),end:new Date(a.ends_at),before:b.before,after:b.after};}),
      blocks:(settled[1]||[]).map(function(b){return {professional_id:b.professional_id,room_id:b.room_id,start:new Date(b.starts_at),end:new Date(b.ends_at)};}),
      holds:(settled[2]||[]).filter(function(h){return h.requested_start&&h.requested_end;}).map(function(h){var b=buffers(h.service_id);return {professional_id:h.preferred_professional_id,room_id:h.preferred_room_id,start:new Date(h.requested_start),end:new Date(h.requested_end),before:b.before,after:b.after};})
    };
    slotCache[key]={at:Date.now(),data:data};return data;
  }
  function slotsFor(snap,day,busy,appointment,step){
    var rooms=state.rooms.filter(function(r){return r.branch_id===snap.branch.id;}).map(function(r){return r.id;});
    return window.SmylScheduleSlots.freeSlots({day:day,tz:snap.branch.timezone,duration:snap.duration+(snap.extra||0),before:snap.before,after:snap.after,step:step,clinic:state.clinicHours.filter(function(h){return h.branch_id===snap.branch.id;}),pro:state.hours.filter(function(h){return h.professional_id===snap.professional.id&&h.branch_id===snap.branch.id;}),professionalId:snap.professional.id,roomIds:snap.room?[snap.room.id]:rooms,now:new Date(),appointments:busy.appointments,blocks:busy.blocks,holds:busy.holds,excludeId:appointment&&appointment.id});
  }
  // Horas libres del servidor (smyl_schedule_free_slots): misma regla que valida al confirmar y ve la agenda de toda la clínica.
  // Si la función todavía no está aplicada o falla, se usa el cálculo del navegador de arriba.
  var slotRpcOff=false,slotRpcCache={};
  async function serverSlots(snap,day,appointment){
    var W=window.SmylScheduleSlots,tz=snap.branch.timezone,next=window.SmylScheduleClock?window.SmylScheduleClock.addDays(day,1):isoDay(plusDays(new Date(day+'T12:00:00'),1),snap.branch.id);
    var key=[snap.service.id,snap.branch.id,snap.professional.id,snap.room?snap.room.id:'',snap.extra||0,appointment&&appointment.id||'',day].join('|'),hit=slotRpcCache[key];
    if(hit&&Date.now()-hit.at<20000)return hit.rows;
    var rows=await rpc('smyl_schedule_free_slots',{p_service_id:snap.service.id,p_from:W.instant(day,0,tz).toISOString(),p_to:W.instant(next,0,tz).toISOString(),p_branch_id:snap.branch.id,p_professional_id:snap.professional.id,p_room_id:snap.room?snap.room.id:null,p_extra_minutes:snap.extra||0,p_exclude_appointment_id:appointment&&appointment.id||null,p_limit:200});
    rows=(rows||[]).map(function(r){return {start:new Date(r.slot_start),end:new Date(r.slot_end),roomId:r.slot_room_id||''};});
    slotRpcCache[key]={at:Date.now(),rows:rows};return rows;
  }
  async function loadSlots(snap,day,appointment){
    if(!slotRpcOff){
      try{
        var all=await serverSlots(snap,day,appointment),tz=snap.branch.timezone,half=all.filter(function(x){return window.SmylScheduleSlots.zoneParts(x.start,tz).min%30===0;});
        return {list:half.length?half:all,step:half.length?30:15,server:true};
      }catch(err){if(missingRpc(err))slotRpcOff=true;}
    }
    var busy=await dayBusy(snap.branch.id,day),step=30,list=slotsFor(snap,day,busy,appointment,step);
    if(!list.length){step=15;list=slotsFor(snap,day,busy,appointment,step);}
    return {list:list,step:step,server:false};
  }
  function renderSlots(form,appointment){
    var host=form.querySelector('[data-slots]'),custom=form.querySelector('[data-custom-time]');if(!host||!window.SmylScheduleSlots){if(custom)custom.open=true;return;}
    var snap=bookingSnapshot(form,appointment);
    if(!snap.service||!snap.professional||!snap.branch){host.innerHTML='<p class="schedule-slots-hint">Elige el tratamiento y quién atiende para ver los horarios libres.</p>';return;}
    var branchId=snap.branch.id,current=form.elements.starts.value||'',day=current.slice(0,10)||isoDay(new Date(),branchId),time=current.slice(11,16),token=(host._token||0)+1;host._token=token;
    var today=todayCalendarDay(branchId),chips=[];
    for(var i=0;i<7;i++){var d=plusDays(today,i),key=localDateKey(d),weekday=window.SmylScheduleClock?window.SmylScheduleClock.weekday(key):d.getDay(),open=window.SmylScheduleSlots.windows(state.clinicHours.filter(function(h){return h.branch_id===branchId;}),weekday).length>0;chips.push('<button type="button" class="schedule-slot-day" data-slot-day="'+key+'" aria-pressed="'+(key===day)+'"'+(open?'':' disabled title="La clínica no abre este día"')+'>'+(i===0?'Hoy':i===1?'Mañana':DAYS[weekday]+' '+Number(key.slice(8,10)))+'</button>');}
    var head='<div class="schedule-slot-days" role="group" aria-label="Día">'+chips.join('')+'</div>';
    host.innerHTML=head+sk('slots',{label:'Buscando horarios libres'});
    function bindDays(){host.querySelectorAll('[data-slot-day]').forEach(function(b){b.onclick=function(){setStart(b.dataset.slotDay+'T'+(time||'09:00'));};});}
    function setStart(value){var input=form.elements.starts;input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));}
    bindDays();
    loadSlots(snap,day,appointment).then(function(res){
      if(host._token!==token)return;
      var list=res.list,step=res.step;
      var picked=snap.start?snap.start.getTime():0,body;
      if(!list.length&&custom)custom.open=true;
      if(!list.length)body='<p class="schedule-slots-hint">No hay horarios libres este día con '+esc(snap.professional.display_name)+'. Prueba otro día.</p>';
      else body='<div class="schedule-slot-times" role="group" aria-label="Horarios libres">'+list.map(function(x){return '<button type="button" class="schedule-slot-time" data-slot-start="'+x.start.toISOString()+'" data-slot-room="'+esc(x.roomId||'')+'" aria-pressed="'+(x.start.getTime()===picked)+'">'+esc(fmtTime(x.start,branchId))+'</button>';}).join('')+'</div><p class="schedule-slots-hint">'+(res.server?'Revisados con la agenda de toda la clínica. ':'')+'Horarios libres cada '+step+' min. Si necesitas otra hora, usa «Escribir otra fecha u hora»; el sistema la revisa al confirmar.</p>';
      host.innerHTML=head+body;bindDays();
      host.querySelectorAll('[data-slot-start]').forEach(function(b){b.onclick=function(){if(b.dataset.slotRoom&&!form.elements.room.value)form.elements.room.value=b.dataset.slotRoom;setStart(localInput(new Date(b.dataset.slotStart),branchId));};});
    }).catch(function(){if(host._token!==token)return;if(custom)custom.open=true;host.innerHTML=head+'<p class="schedule-slots-hint">No pudimos revisar los horarios libres. Escribe la hora; el sistema la revisa al confirmar.</p>';bindDays();});
  }
  // ── Tablero de disponibilidad (Nueva cita): ver qué hay libre por día, dentista y sucursal (smyl-schedule-board.js) ──
  // Dentista, sucursal y sillón pasan a «Elegir a mano»: al tocar una hora del tablero se llenan solos.
  function enhanceBoardForm(form){
    var details=form.querySelector('[data-custom-time]'),timeLabel=form.elements.starts&&form.elements.starts.closest('label');if(!details||!timeLabel)return;
    var grid=document.createElement('div');grid.className='schedule-custom-grid';
    ['professional','branch','room'].forEach(function(n){var c=form.elements[n],l=c&&c.closest('label');if(l)grid.appendChild(l);});
    details.insertBefore(grid,timeLabel);
    var summary=details.querySelector('summary');if(summary)summary.textContent='Elegir a mano dentista, sucursal y hora';
    ['professional','branch','starts'].forEach(function(n){if(form.elements[n])form.elements[n].required=false;});
    // Sin hora elegida todavía, dentista, sucursal y sillón empiezan vacíos: los define la hora que se toque (las preferencias van como filtro del tablero).
    if(!form.elements.starts.value){form.elements.professional.value='';form.elements.branch.value='';form.elements.room.value='';}
  }
  var boardBusyCache={};
  // Citas, bloqueos y apartados de TODAS las sucursales en el rango (un dentista no puede estar en dos sitios a la vez).
  async function rangeBusy(dayKeys){
    var t=state.tenant,key=t+'|'+dayKeys[0]+'|'+dayKeys.length,hit=boardBusyCache[key];if(hit&&Date.now()-hit.at<30000)return hit.data;
    var from=plusDays(new Date(dayKeys[0]+'T00:00:00'),-1),to=plusDays(new Date(dayKeys[dayKeys.length-1]+'T00:00:00'),2),cap=1000;
    var settled=await Promise.all([
      query(window.sb.from('smyl_appointments').select('id,professional_id,room_id,service_id,status,starts_at,ends_at').eq('tenant_id',t).gte('starts_at',from.toISOString()).lt('starts_at',to.toISOString()).limit(cap)),
      query(window.sb.from('smyl_schedule_blocks').select('professional_id,room_id,starts_at,ends_at').eq('tenant_id',t).eq('active',true).gte('ends_at',from.toISOString()).lt('starts_at',to.toISOString()).limit(cap)),
      query(window.sb.from('smyl_appointment_requests').select('preferred_professional_id,preferred_room_id,requested_start,requested_end,service_id').eq('tenant_id',t).eq('status','pending').gt('slot_hold_expires_at',new Date().toISOString()).limit(cap)).catch(function(){return [];})
    ]);
    function buffers(id){var x=byId(state.services,id);return {before:Number(x&&x.buffer_before_minutes||0),after:Number(x&&x.buffer_after_minutes||0)};}
    var data={
      appointments:(settled[0]||[]).map(function(a){var b=buffers(a.service_id);return {id:a.id,status:a.status,professional_id:a.professional_id,room_id:a.room_id,start:new Date(a.starts_at),end:new Date(a.ends_at),before:b.before,after:b.after};}),
      blocks:(settled[1]||[]).map(function(b){return {professional_id:b.professional_id,room_id:b.room_id,start:new Date(b.starts_at),end:new Date(b.ends_at)};}),
      holds:(settled[2]||[]).filter(function(h){return h.requested_start&&h.requested_end;}).map(function(h){var b=buffers(h.service_id);return {professional_id:h.preferred_professional_id,room_id:h.preferred_room_id,start:new Date(h.requested_start),end:new Date(h.requested_end),before:b.before,after:b.after};}),
      truncated:(settled[0]||[]).length>=cap||(settled[1]||[]).length>=cap
    };
    boardBusyCache[key]={at:Date.now(),data:data};return data;
  }
  function renderBoard(form){
    var host=form.querySelector('[data-slots]');if(!host||!window.SmylScheduleBoard)return;
    window.SmylScheduleBoard.render(host,{
      values:function(){var e=form.elements;return {serviceId:e.service.value,extra:Number(e.extra&&e.extra.value||0),professionalId:e.professional.value,branchId:e.branch.value,starts:e.starts.value};},
      initial:function(){return {professionalId:form.dataset.initProfessional||'',branchId:form.dataset.initBranch||''};},
      context:function(){var service=byId(state.services,form.elements.service.value);return {service:service,professionals:state.professionals.filter(function(x){return x.active!==false&&professionalCanService(x.id,service&&service.id);}),branches:state.branches.filter(function(x){return x.active;}),hours:state.hours,clinicHours:state.clinicHours,rooms:state.rooms};},
      loadBusy:rangeBusy,
      pick:function(slot){pickBoardSlot(form,slot);},
      // Horario que se tocó en la Agenda: se muestra desde que abre la ventana (antes solo se veía al elegir el tratamiento).
      preselected:function(){var e=form.elements,v=e.starts&&e.starts.value,branchId=e.branch&&e.branch.value;if(!v)return '';var d=inputInstant(v,branchId);if(isNaN(d.getTime()))return '';var pro=byId(state.professionals,e.professional.value);return fmtDate(d,{weekday:'long',day:'numeric',month:'long'},branchId)+' · '+fmtTime(d,branchId)+(pro?' con '+pro.display_name:'');},
      input:function(date,branchId){return localInput(date,branchId);},
      time:function(date,branchId){return fmtTime(date,branchId);}
    });
  }
  function pickBoardSlot(form,slot){
    var e=form.elements;e.branch.value=slot.branchId;if(form._refresh)form._refresh();
    e.professional.value=slot.professionalId;e.room.value=slot.roomId||'';
    e.starts.value=localInput(slot.start,slot.branchId);e.starts.dispatchEvent(new Event('input',{bubbles:true}));dialogError('');
  }
  function bindAppointmentForm(d,appointment){var form=d.querySelector('form'),branch=form.elements.branch,room=form.elements.room,professional=form.elements.professional,service=form.elements.service;if(form.hasAttribute('data-board'))enhanceBoardForm(form);function refresh(){var selectedProfessional=professional.value||(appointment&&appointment.professional_id)||'',selectedRoom=room.value||(appointment&&appointment.room_id)||'',professionals=state.professionals.filter(function(x){return professionalCanService(x.id,service.value)&&professionalCanBranch(x.id,branch.value);}),rooms=state.rooms.filter(function(x){return !branch.value||x.branch_id===branch.value;});if(!professional.disabled){professional.innerHTML='<option value="">Selecciona</option>'+options(professionals,'display_name',selectedProfessional);if(selectedProfessional&&professionals.some(function(x){return x.id===selectedProfessional;}))professional.value=selectedProfessional;}room.innerHTML='<option value="">'+(rooms.length?'Elige un sillón':'Sin sillones registrados')+'</option>'+options(rooms,'name',selectedRoom);if(selectedRoom&&rooms.some(function(x){return x.id===selectedRoom;}))room.value=selectedRoom;renderBookingCheck(form,appointment);if(form.hasAttribute('data-board'))renderBoard(form);else renderSlots(form,appointment);}form._refresh=refresh;form.addEventListener('change',refresh);form.addEventListener('input',function(e){if(e.target.name==='starts')refresh();dialogError('');});bindPatientField(form);refresh();return form;}
  function reviewPublicIntake(request,intake){
    if(!state.canManagePatients)return notify('Para vincular esta solicitud necesitas Agenda · gestionar y Pacientes · gestionar.','error');
    var service=byId(state.services,request.service_id),branch=byId(state.branches,request.preferred_branch_id),preferredContact=({phone:'Llamada',whatsapp:'WhatsApp',email:'Correo',any:'Cualquier medio'})[intake.preferred_contact]||'Cualquier medio',preferredDate=intake.requested_date?fmtDate(new Date(intake.requested_date+'T12:00:00'),{weekday:'long',day:'numeric',month:'long'})+' · '+intakePeriod(intake):'Sin fecha específica';
    var d=dialog('<form id="schedule-intake-form"><span class="schedule-status">SOLICITUD DEL PERFIL PÚBLICO</span><h2>Verifica a la persona antes de agendar</h2><p>Estos datos son una captación, no un expediente. Busca si la persona ya existe o regístrala después de confirmar su identidad.</p><section class="schedule-intake-summary"><div><span>Contacto</span><strong>'+esc(intake.contact_name)+'</strong><small>'+esc([intake.phone,intake.email].filter(Boolean).join(' · ')||'Sin contacto disponible')+'</small></div><div><span>Preferencia</span><strong>'+esc(preferredDate)+'</strong><small>'+esc([service&&service.name,branch&&branch.name,preferredContact].filter(Boolean).join(' · '))+'</small></div>'+(intake.patient_message?'<div class="wide"><span>Mensaje</span><p>'+esc(intake.patient_message)+'</p></div>':'')+'</section>'+patientField('',intake)+'<p class="schedule-intake-privacy">La vinculación requiere una decisión humana. SMYL no mezcla automáticamente estos datos con el historial clínico.</p><div class="schedule-dialog-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Vincular y continuar</button></div></form>');
    var form=d.querySelector('form');bindPatientField(form);d.querySelector('[data-close]').onclick=close;var search=form.querySelector('#schedule-patient-search');if(search)setTimeout(function(){search.focus();search.dispatchEvent(new Event('input',{bubbles:true}));},0);
    form.onsubmit=async function(event){event.preventDefault();var patientId=form.elements.patient.value;if(!patientId){notify('Selecciona un paciente existente o registra uno nuevo antes de continuar.','error');if(search)search.focus();return;}var button=form.querySelector('button[type="submit"]');button.disabled=true;button.textContent='Vinculando…';try{await rpc('smyl_link_public_appointment_intake',{p_request_id:request.id,p_patient_id:patientId});close();state.loaded=false;await load(true);var linked=byId(state.requests,request.id);notify('Contacto verificado y vinculado. Ahora prepara la confirmación.','success');if(linked)openNegotiation(linked);}catch(error){notify(message(error),'error');button.disabled=false;button.textContent='Vincular y continuar';}};
  }
  function negotiationById(id){return state.negotiations.find(function(x){return x.id===id;});}
  function negotiationRequest(id){var n=negotiationById(id);return n&&byId(state.requests,n.request_id);}
  // Con una respuesta 4xx/5xx supabase-js solo dice «Edge Function returned a non-2xx status code»: el motivo real viene en el cuerpo ({error}) y es lo que el equipo necesita ver.
  async function functionErrorMessage(error){try{var ctx=error&&error.context;if(ctx&&typeof ctx.json==='function'){var body=await ctx.json();if(body&&typeof body.error==='string'&&body.error.trim())return body.error.trim();}}catch(e){}return '';}
  async function dispatchNegotiation(id,recipient){var result=await window.sb.functions.invoke('appointment-negotiations',{body:{action:'dispatch',negotiation_id:id,recipient:recipient}});if(result.error){var detail=await functionErrorMessage(result.error);if(detail)throw new Error(detail);throw result.error;}if(result.data&&result.data.error)throw new Error(result.data.error);return result.data||{};}
  async function refreshNegotiations(text,tone){close();state.loaded=false;await load(true);if(text)notify(text,tone||'success');}
  function openNegotiation(request){
    if(!state.canManage)return notify('Tu rol no permite preparar confirmaciones.','error');
    if(!request||!request.patient_id)return notify('Primero vincula la solicitud con un paciente verificado.','error');
    var d=dialog(appointmentForm(request,null,null,intakePreferredStart(intakeFor(request.id)))),form=bindAppointmentForm(d,null),title=form.querySelector('h2'),copy=form.querySelector('h2+p'),submit=form.querySelector('button[type="submit"]');
    title.textContent='Preparar confirmación';if(copy)copy.textContent='El horario se aparta por 10 minutos mientras responde el profesional.';submit.textContent='Enviar al profesional';d.querySelector('[data-close]').onclick=close;
    form.onsubmit=async function(e){e.preventDefault();var snapshot=bookingSnapshot(form,null);if(snapshot.issues.length){dialogError(snapshot.issues[0]);renderBookingCheck(form,null);return;}var f=new FormData(form);submit.disabled=true;submit.textContent='Enviando…';try{var negotiationId=await rpc('smyl_start_appointment_negotiation',{p_request_id:request.id,p_professional_id:f.get('professional'),p_branch_id:f.get('branch'),p_room_id:f.get('room')||null,p_starts_at:snapshot.start.toISOString(),p_hold_minutes:10});try{await dispatchNegotiation(negotiationId,'professional');await refreshNegotiations('Confirmación enviada al profesional por WhatsApp.');}catch(sendError){await refreshNegotiations('La confirmación quedó preparada, pero WhatsApp requiere atención: '+message(sendError),'error');}}catch(err){dialogError(message(err));submit.disabled=false;submit.textContent='Enviar al profesional';}};
  }
  function professionalDecision(id,decision){
    var request=negotiationRequest(id);if(!request)return notify('No encontramos la solicitud de esta confirmación.','error');
    if(decision==='reject'){if(!window.confirm('¿Registrar que el profesional rechazó esta cita?'))return;rpc('smyl_professional_negotiation_decision',{p_negotiation_id:id,p_decision:'reject',p_branch_id:null,p_room_id:null,p_starts_at:null,p_hold_minutes:10}).then(function(){return refreshNegotiations('Solicitud rechazada por el profesional.');}).catch(function(err){notify(message(err),'error');});return;}
    if(decision==='confirm'){rpc('smyl_professional_negotiation_decision',{p_negotiation_id:id,p_decision:'confirm',p_branch_id:null,p_room_id:null,p_starts_at:null,p_hold_minutes:10}).then(function(){return dispatchNegotiation(id,'patient');}).then(function(){return refreshNegotiations('Profesional confirmado. Propuesta enviada al paciente por WhatsApp.');}).catch(async function(err){state.loaded=false;await load(true);notify('La respuesta quedó registrada, pero WhatsApp requiere atención: '+message(err),'error');});return;}
    var d=dialog(appointmentForm(request,null)),form=bindAppointmentForm(d,null),title=form.querySelector('h2'),copy=form.querySelector('h2+p'),submit=form.querySelector('button[type="submit"]');title.textContent='Proponer otro horario';if(copy)copy.textContent='SMYL volverá a validar sucursal, profesional y espacio.';submit.textContent='Enviar al paciente';d.querySelector('[data-close]').onclick=close;form.onsubmit=async function(e){e.preventDefault();var snapshot=bookingSnapshot(form,null);if(snapshot.issues.length){dialogError(snapshot.issues[0]);renderBookingCheck(form,null);return;}var f=new FormData(form);submit.disabled=true;try{await rpc('smyl_professional_negotiation_decision',{p_negotiation_id:id,p_decision:'change',p_branch_id:f.get('branch'),p_room_id:f.get('room')||null,p_starts_at:snapshot.start.toISOString(),p_hold_minutes:10});await dispatchNegotiation(id,'patient');await refreshNegotiations('Nuevo horario enviado al paciente por WhatsApp.');}catch(err){dialogError(message(err));submit.disabled=false;}};
  }
  async function patientDecision(id,decision){try{await rpc('smyl_patient_negotiation_decision',{p_negotiation_id:id,p_decision:decision,p_channel:'manual'});await refreshNegotiations(decision==='accept'?'Paciente aceptó. La cita está lista para confirmar.':'El paciente pidió otras opciones. Prepara una nueva propuesta.');}catch(err){notify(message(err),'error');}}
  async function confirmNegotiation(id){try{await rpc('smyl_confirm_appointment_negotiation',{p_negotiation_id:id,p_appointment_id:crypto.randomUUID()});await refreshNegotiations('Cita confirmada.');remindersChanged();syncGoogle();}catch(err){notify(message(err),'error');}}
  function openNew(request,patientId,preferredStart,preferredProfessional,opts){
    var walkIn=Boolean(opts&&opts.walkIn),followUp=Boolean(opts&&opts.followUp&&patientId);
    var proc=opts&&opts.procedure&&opts.procedure.executionId&&patientId&&!request?{executionId:String(opts.procedure.executionId),label:String(opts.procedure.label||'Procedimiento del plan'),serviceId:String(opts.procedure.serviceId||'')}:null;
    if(!state.canManage)return notify('Tu rol no permite confirmar citas.','error');
    if(request&&!request.patient_id){var intake=intakeFor(request.id);if(intake)return reviewPublicIntake(request,intake);return notify('Primero vincula esta solicitud con un paciente verificado.','error');}
    if(!state.services.some(function(service){return service.active;})){notify('Primero agrega al menos un servicio.','error');selectScheduleTab('settings');return;}
    var d=dialog(appointmentForm(request,null,patientId,preferredStart,preferredProfessional,walkIn,followUp?{serviceId:String(opts.serviceId||'')}:null,proc)),form=bindAppointmentForm(d,null),submit=form.querySelector('button[type="submit"]'),submitting=false;
    var appointmentId=crypto.randomUUID();
    d.querySelector('[data-close]').onclick=close;
    form.onsubmit=async function(event){
      event.preventDefault();if(submitting)return;
      if(!request&&!form.elements.patient.value){var search=form.querySelector('#schedule-patient-search');notify('Selecciona un paciente de la lista o registra uno nuevo antes de confirmar.','error');if(search)search.focus();return;}
      if(form.hasAttribute('data-board')&&(!form.elements.professional.value||!form.elements.branch.value||!form.elements.starts.value)){dialogError('Elige una hora disponible de la lista: así queda definido quién atiende y en qué sucursal.');var boardHost=form.querySelector('[data-slots]');if(boardHost)boardHost.scrollIntoView({behavior:'smooth',block:'center'});return;}
      var snapshot=bookingSnapshot(form,null);
      if(snapshot.issues.length){dialogError(snapshot.issues[0]);renderBookingCheck(form,null);form.querySelector('[data-booking-check]').scrollIntoView({behavior:'smooth',block:'center'});return;}
      var f=new FormData(form),savedStart=snapshot.start,savedBranch=f.get('branch'),savedPro=f.get('professional'),savedRoom=f.get('room'),originalLabel=submit.textContent;
      submitting=true;submit.disabled=true;submit.textContent='Guardando…';
      try{
        if(request){await rpc('smyl_accept_appointment_request',{p_request_id:request.id,p_appointment_id:appointmentId,p_professional_id:f.get('professional'),p_branch_id:savedBranch,p_room_id:savedRoom||null,p_starts_at:savedStart.toISOString()});}
        else{await rpc('smyl_create_appointment',{p_id:appointmentId,p_patient_id:f.get('patient'),p_professional_id:f.get('professional'),p_service_id:f.get('service'),p_branch_id:savedBranch,p_room_id:savedRoom||null,p_starts_at:savedStart.toISOString(),p_notes:walkIn?('Llegó sin cita'+(f.get('notes')?' · '+f.get('notes'):'')):(f.get('notes')||''),p_source:patientId&&!followUp&&!proc?'accepted_proposal':'manual',p_extra_minutes:Number(f.get('extra')||0)||undefined});}
        var linkWarning='';
        if(proc){try{await rpc('smyl_link_appointment_procedure',{p_appointment_id:appointmentId,p_execution_id:proc.executionId});}catch(linkErr){linkWarning='La cita se agendó, pero no se pudo ligar a «'+proc.label+'»: '+String(linkErr&&linkErr.message||'motivo desconocido');}}
        var googleChangeId=state.googleChangeId;state.googleChangeId=null;close();
        if(!walkIn&&!isNaN(savedStart.getTime())){state.calendarTodayPending=false;state.date=calendarDay(isoDay(savedStart,savedBranch));if(state.branch&&state.branch!==savedBranch)state.branch=savedBranch;if(state.professional&&state.professional!==savedPro)state.professional='';if(state.room&&state.room!==savedRoom)state.room='';}
        state.loaded=false;await load(true);remindersChanged();
        var savedBranchName=(byId(state.branches,savedBranch)||{}).name,multiBranch=state.branches.filter(function(branch){return branch.active;}).length>1;
        notify(walkIn||isNaN(savedStart.getTime())?'Cita guardada.':'Cita guardada: '+fmtDate(savedStart,{weekday:'short',day:'numeric',month:'short'},savedBranch)+' · '+fmtTime(savedStart,savedBranch)+(multiBranch&&savedBranchName?' en '+savedBranchName:'')+'.','success');
        if(linkWarning)notify(linkWarning,'error');
        if(!walkIn)offerNotice('confirmed',appointmentId);
        if(googleChangeId&&window.SmylGoogleCalendar){try{await window.SmylGoogleCalendar.completeCreate(googleChangeId,appointmentId);}catch(_){notify('La cita se guardó, pero falta vincularla con Google. Intenta sincronizar de nuevo.','error');}}else syncGoogle();
        if(walkIn){var made=await query(window.sb.from('smyl_appointments').select('id,patient_id,service_id,professional_id,updated_at').eq('tenant_id',state.tenant).eq('id',appointmentId).limit(1));if(made&&made[0])await transition(made[0],'arrived');if(opts.returnTo&&typeof window.ir==='function')window.ir(opts.returnTo);}
      }catch(err){submitting=false;submit.disabled=false;submit.textContent=originalLabel;notify(message(err),'error');}
    };
  }
  // Avisos de cita enviados (historial guardado): quién recibió qué y si salió bien. Sin el texto del mensaje.
  var NOTICE_EVENT={confirmed:'Cita confirmada',rescheduled:'Cambio de horario',cancelled:'Cancelación'};
  async function loadNotices(a,d){
    var host=d.querySelector('[data-ficha-notices]');if(!host)return;
    try{
      var rows=await query(window.sb.from('smyl_appointment_notice_log').select('event,audience,status,created_at').eq('tenant_id',state.tenant).eq('appointment_id',a.id).order('created_at',{ascending:false}).limit(12));
      var answer=await query(window.sb.from('smyl_appointment_patient_responses').select('response,appointment_starts_at,responded_at,ambiguous').eq('tenant_id',state.tenant).eq('appointment_id',a.id).order('responded_at',{ascending:false}).limit(1)).catch(function(){return [];});
      var valid=answer&&answer[0]&&Date.parse(answer[0].appointment_starts_at)===Date.parse(a.starts_at)?answer[0]:null;
      if(((!rows||!rows.length)&&!valid)||!d.open||!host.isConnected)return;
      rows=rows||[];
      var answerHtml=valid?'<li data-status="'+(valid.response==='confirmed'?'sent':'failed')+'"><span>Respuesta del paciente</span><strong>'+(valid.response==='confirmed'?'Confirmó su asistencia':valid.response==='rebook'?'Pidió reagendar su cita':valid.response==='reason_schedule'?'No reagendó: el horario no le va':valid.response==='reason_price'?'No reagendó: por el costo':valid.response==='reason_other'?'No reagendó: otro motivo':'Pidió reprogramar')+(valid.ambiguous?' (tiene otras citas próximas)':'')+' · '+esc(new Intl.DateTimeFormat('es-MX',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit',hour12:true}).format(new Date(valid.responded_at)))+'</strong></li>':'';
      host.innerHTML=answerHtml+rows.map(function(r){var when=new Intl.DateTimeFormat('es-MX',{day:'numeric',month:'short',hour:'numeric',minute:'2-digit',hour12:true}).format(new Date(r.created_at));return '<li data-status="'+(r.status==='sent'?'sent':'failed')+'"><span>'+esc((r.audience==='professional'?'Dentista':'Paciente')+' · '+(NOTICE_EVENT[r.event]||'Aviso'))+'</span><strong>'+(r.status==='sent'?'Enviado':'No se envió')+' · '+esc(when)+'</strong></li>';}).join('');
      host.hidden=false;var wrap=host.closest('[data-ficha-notices-wrap]');if(wrap){wrap.hidden=false;var summary=wrap.querySelector('summary small');if(summary)summary.textContent='Actividad reciente';}
    }catch(_){}
  }
  function openAppointment(a){
    var s=byId(state.services,a.service_id),p=byId(state.professionals,a.professional_id),br=byId(state.branches,a.branch_id),room=byId(state.rooms,a.room_id),name=patientName(a.patient_id);
    var next=(NEXT[a.status]||[]),main=next.filter(function(x){return x[0]!=='cancelled'&&x[0]!=='no_show';})[0],minor=next.filter(function(x){return x!==main;});
    var mainButton=state.canManage&&main?'<button type="button" class="btn btn-primary" data-transition="'+main[0]+'">'+main[1]+'</button>':'';
    var minorButtons=state.canManage?minor.map(function(x){return '<button type="button" class="sched-ficha-menu-item'+(x[0]==='cancelled'?' is-danger':'')+'" role="menuitem" data-transition="'+x[0]+'">'+x[1]+'</button>';}).join(''):'';
    var rescheduleButton=state.canManage&&a.status==='confirmed'?'<button type="button" class="sched-ficha-menu-item" role="menuitem" data-reschedule>Cambiar horario</button>':'';
    var linkedPatient=byId(state.patients,a.patient_id);
    var patientButtons='';
    if(state.canReadClinical&&a.patient_id){
      if(state.canUploadCloud&&window.SmylCloud&&window.SmylCloud.openFromAppointment)patientButtons+='<button type="button" class="sched-ficha-menu-item" role="menuitem" data-cloud-appointment>Subir archivos</button>';
      if(window.SmylClinicalTools&&typeof window.SmylClinicalTools.open==='function'){
        patientButtons+='<button type="button" class="sched-ficha-menu-item" role="menuitem" data-open-clinical-tools>Herramientas clínicas</button>';
      }
      patientButtons+='<button type="button" class="sched-ficha-menu-item" role="menuitem" data-open-patient>Ficha del paciente</button>';
      if(['arrived','in_progress','completed'].includes(a.status))patientButtons+='<button type="button" class="sched-ficha-menu-item" role="menuitem" data-open-care>Registrar la consulta</button>';
    }
    var reminderRows=state.reminders.filter(function(r){return r.appointment_id===a.id;}),reminders=reminderRows.map(function(r){return '<li data-status="'+esc(r.status)+'"><span>Aviso '+(r.reminder_type==='2h'?'2 horas':'24 horas')+' antes</span><strong>'+esc(reminderLabel(r.status,r))+'</strong></li>';}).join('');
    var minutes=durationLabel(a,s);
    var pv=previsitInfo(a),pvOpen=a.status==='confirmed'&&new Date(a.starts_at).getTime()>Date.now(),pvSend=state.previsitCanSend&&state.canReadClinical&&window.SmylMilaInterview&&pvOpen,pvReview=pv&&state.canReadClinical&&['answered','alert','in_progress'].indexOf(pv.state)>=0;
    var pvReason=pv&&pv.state==='failed'?({no_conversation:'El paciente aún no tiene conversación de WhatsApp con la clínica.',template_not_approved:'La plantilla aún no está aprobada por Meta.'}[pv.row.reason]||'WhatsApp no respondió.'):'';
    var previsitRow=(pv||pvSend)?'<li class="sched-ficha-previsit"><span>Historia previa</span><strong>'+(pv?previsitChip(a):'<small>Sin enviar</small>')+(pvReason?' <small>'+esc(pvReason)+'</small>':'')+(pvReview?' <button type="button" class="sched-ficha-minor" data-previsit-review>Revisar</button>':pvSend&&(!pv||['failed','expired'].indexOf(pv.state)>=0||pv.state==='sent'||pv.state==='link')?' <button type="button" class="sched-ficha-minor" data-previsit-send>'+(pv?'Reenviar':'Enviar entrevista')+'</button>':'')+'</strong></li>':'';
    var d=dialog('<div class="schedule-detail sched-ficha">'
      +'<header class="sched-ficha-head" data-accent="'+accent(p&&p.color_token)+'"><b aria-hidden="true">'+esc(initials(name))+'</b><div><h2>'+esc(name)+'</h2><p>'+esc(fmtDate(new Date(a.starts_at),{weekday:'long',day:'numeric',month:'long'},a.branch_id))+'</p></div><span class="schedule-status" data-status="'+a.status+'">'+esc(STATUS[a.status])+'</span><button type="button" class="sched-ficha-x" data-close aria-label="Cerrar">×</button></header>'
      +'<div class="sched-ficha-when"><strong>'+esc(fmtRange(a))+'</strong>'+(minutes?'<span>'+esc(minutes)+(a.extra_minutes?' · incluye +'+a.extra_minutes+' min extra':'')+'</span>':'')+'</div>'
      +'<ul class="sched-ficha-facts"><li><span>Tratamiento</span><strong>'+esc(s?s.name:'Sin tratamiento')+(minutes?' <small>'+esc(minutes)+'</small>':'')+'</strong></li>'
      +'<li><span>Atiende</span><strong>'+esc(p?p.display_name:'Sin asignar')+(p&&p.specialty?' <small>'+esc(p.specialty)+'</small>':'')+'</strong></li>'
      +'<li><span>Lugar</span><strong>'+esc([state.branches.length>1&&br?br.name:'',room?room.name:''].filter(Boolean).join(' · ')||(br?br.name:'Sin sillón'))+'</strong></li>'
      +(billingInfo(a)?'<li class="sched-billing-row"><span>Cobro</span><strong>'+billingChip(a)+(['pending','no_show_pending','due'].indexOf(state.billing[a.id].billing_state)>=0?' <button type="button" class="sched-ficha-minor" data-go-finance>Ir a Cobros y caja</button>':'')+'</strong></li>':'')
      +(a.patient_id&&state.canFinance&&!['cancelled','no_show'].includes(a.status)?'<li class="sched-quote-row" data-quote-row hidden><span>Cotización</span><strong data-quote-body></strong></li>':'')
      +(['in_progress','completed'].includes(a.status)?'<li class="sched-material-row" data-material-row hidden><span>Material</span><strong data-material-text></strong></li>':'')
      +(state.canManage&&['confirmed','arrived','in_progress'].includes(a.status)?'<li class="sched-extra"><span>Duración</span><strong><span class="sched-extra-now">'+(a.extra_minutes?'+'+a.extra_minutes+' min extra':'Estándar')+'</span><details class="sched-extra-adjust"><summary>Ajustar</summary><span class="sched-extra-chips">'+[15,30,60].map(function(n){return '<button type="button" data-extra="'+n+'"'+((a.extra_minutes||0)+n>240?' disabled':'')+'>+'+n+'</button>';}).join('')+(a.extra_minutes?'<button type="button" data-extra="0">Quitar</button>':'')+'</span></details></strong></li>':'')
      +(state.canReadClinical&&!a.patient_id?'<li><span>Expediente</span><strong>Esta cita no tiene un paciente vinculado.</strong></li>':'')
      +(a.patient_id?previsitRow:'')+(a.notes?'<li class="is-note"><span>Nota</span><strong>'+esc(a.notes)+'</strong></li>':'')+'</ul>'
      +'<details class="sched-ficha-disclosure" data-ficha-notices-wrap'+(reminders?'':' hidden')+'><summary><span>Avisos y respuestas</span><small>'+(reminderRows.length?(reminderRows.length+' programado'+(reminderRows.length===1?'':'s')):'Historial')+'</small></summary><div>'+(reminders?'<ul class="sched-ficha-reminders" aria-label="Avisos programados">'+reminders+'</ul>':'')+'<ul class="sched-ficha-reminders" data-ficha-notices aria-label="Avisos de cita enviados" hidden></ul></div></details>'
      +'<details class="sched-ficha-disclosure" data-ficha-messages-wrap hidden><summary><span>Escribir al paciente</span><small>WhatsApp, Instagram o Messenger</small></summary><section data-ficha-messages hidden></section></details>'
      +'<footer class="sched-ficha-actions">'+((rescheduleButton||patientButtons||minorButtons||a.status==='no_show'||a.status==='cancelled')?'<details class="sched-ficha-more"><summary>Más acciones</summary><div role="menu">'+rescheduleButton+patientButtons+((a.status==='no_show'||a.status==='cancelled')?'<button type="button" class="sched-ficha-menu-item" role="menuitem" data-open-inbox>Abrir chat</button>':'')+minorButtons+'</div></details>':'')+'<div class="sched-ficha-main">'+mainButton+'</div></footer></div>');
    quoteRow(d,a);
    d.querySelector('[data-close]').onclick=close;var rs=d.querySelector('[data-reschedule]');if(rs)rs.onclick=function(){d.close();openReschedule(a);};
    (function(){var row=d.querySelector('[data-material-row]');if(!row||!window.SmylInventory||!window.SmylInventory.consumptionStatus)return;window.SmylInventory.consumptionStatus(a).then(function(r){if(!r||(r.state!=='pending'&&r.state!=='done'&&r.state!=='waived')||!d.contains(row))return;var text=row.querySelector('[data-material-text]');if(r.state==='done'){text.innerHTML='<i class="schedule-billing" data-billing="paid">Registrado</i>';}else if(r.state==='waived'){text.innerHTML='<i class="schedule-billing" data-billing="paid">Sin material utilizado</i>';}else{text.innerHTML='<i class="schedule-billing" data-billing="pending">Pendiente</i> <button type="button" class="sched-ficha-minor" data-material-register>Registrar material</button>';text.querySelector('[data-material-register]').onclick=function(){close();window.SmylInventory.openConsumption({patientId:a.patient_id,appointmentId:a.id,serviceId:a.service_id||'',professionalId:a.professional_id||''});};}row.hidden=false;}).catch(function(){});})();
    d.querySelectorAll('[data-extra]').forEach(function(b){b.onclick=async function(){var n=Number(b.dataset.extra),total=n?(a.extra_minutes||0)+n:0;d.querySelectorAll('[data-extra]').forEach(function(x){x.disabled=true;});try{await rpc('smyl_set_appointment_extra',{p_appointment_id:a.id,p_extra_minutes:total,p_extra_reason:'',p_expected_updated_at:a.updated_at});close();state.loaded=false;await load(true);notify(total?'Cita ampliada: +'+total+' min en total.':'Cita con su duración estándar.','success');}catch(err){close();notify(message(err),'error');}};});
    var patient=d.querySelector('[data-open-patient]');if(patient)patient.onclick=function(){close();window.verPaciente(a.patient_id);};
    var uploadButton=d.querySelector('[data-cloud-appointment]');
    if(uploadButton)uploadButton.onclick=async function(){
      uploadButton.disabled=true;
      try {
        await window.SmylCloud.openFromAppointment({tenant:state.tenant,patientId:a.patient_id,appointmentId:a.id,patientName:name,
          when:fmtDate(new Date(a.starts_at),{day:'numeric',month:'long',year:'numeric'},a.branch_id)+' · '+fmtTime(a.starts_at,a.branch_id),
          isOpen:function(){return d.open && uploadButton.isConnected;},
          onSaved:function(text){
            if(!uploadButton.isConnected)return;
            var note=d.querySelector('[data-cloud-success]');
            if(!note){
              note=document.createElement('p');note.dataset.cloudSuccess='';note.setAttribute('role','status');
              uploadButton.closest('footer').before(note);
            }
            note.textContent=text;
          }});
      } catch(error){notify(message(error),'error');} finally {uploadButton.disabled=false;}
    };
    var toolsButton=d.querySelector('[data-open-clinical-tools]');
    if(toolsButton)toolsButton.onclick=function(){
      close();
      window.SmylClinicalTools.open({patientId:a.patient_id,patientName:linkedPatient?patientLabel(linkedPatient):'',appointmentId:a.id,branchId:a.branch_id||null});
    };
    var pvr=d.querySelector('[data-previsit-review]');if(pvr)pvr.onclick=function(){close();window.verPaciente(a.patient_id);};
    var pvs=d.querySelector('[data-previsit-send]');if(pvs)pvs.onclick=function(){var row=byId(state.patients,a.patient_id)||{};close();window.SmylMilaInterview.open({tenant:state.tenant,patient:a.patient_id,view:'previsit',previsitOnly:true,appointmentId:a.id,patientInfo:{id:a.patient_id,nombre:row.nombre||'',apellido:row.apellido||'',telefono:row.telefono||''}});};
    var goFinance=d.querySelector('[data-go-finance]');if(goFinance)goFinance.onclick=function(){close();window.ir('caja');};var care=d.querySelector('[data-open-care]');if(care)care.onclick=function(){close();if(window.SmylPatient360)SmylPatient360.forAppointment(a);};
    var inbox=d.querySelector('[data-open-inbox]');if(inbox)inbox.onclick=function(){close();window.ir('inbox');};
    d.querySelectorAll('[data-transition]').forEach(function(b){b.onclick=function(){transition(a,b.dataset.transition);};});
    var row=linkedPatient||{id:a.patient_id,nombre:'',apellido:''};
    loadNotices(a,d);
    var messageWrap=d.querySelector('[data-ficha-messages-wrap]');
    if(window.SmylScheduleMessage&&a.patient_id&&messageWrap){messageWrap.hidden=false;messageWrap.addEventListener('toggle',function(){if(!messageWrap.open||messageWrap.dataset.mounted)return;messageWrap.dataset.mounted='true';window.SmylScheduleMessage.mount(d.querySelector('[data-ficha-messages]'),{tenant:state.tenant,appointment:a,patient:{id:a.patient_id,first:row.nombre,last:row.apellido},service:s&&s.name,professional:p&&p.display_name,branch:br,clinic:clinicLabel(),canMessage:state.canMessage,close:close,onSent:function(text){notify(text,'success');}});});}
  }
  function clinicLabel(){var n=document.getElementById('sb-consultorio');var t=n&&n.textContent.trim();return t&&t!=='Mi Consultorio'?t:'';}
  var CANCEL_REASONS=['El paciente avisó','No contestó','Cambió de fecha','Falta de personal o de sillón','Otro motivo'];
  function openCancel(a){
    var d=dialog('<form class="sched-reason"><h2>¿Por qué se cancela?</h2><p>'+esc(patientName(a.patient_id))+' · '+esc(fmtDate(new Date(a.starts_at),{weekday:'long',day:'numeric',month:'long'},a.branch_id))+', '+esc(fmtTime(a.starts_at,a.branch_id))+'</p><div class="sched-reason-chips" role="radiogroup" aria-label="Motivo">'+CANCEL_REASONS.map(function(x,i){return '<label><input type="radio" name="reason" value="'+esc(x)+'"'+(i===0?' checked':'')+'><span>'+esc(x)+'</span></label>';}).join('')+'</div><label class="sched-reason-more" hidden>Cuéntanos más<input name="more" maxlength="200" placeholder="Escribe el motivo"></label><div class="schedule-dialog-actions"><button type="button" class="btn btn-secondary" data-back>Volver</button><button type="submit" class="btn btn-danger">Cancelar cita</button></div></form>');
    var form=d.querySelector('form'),more=form.querySelector('.sched-reason-more');
    form.addEventListener('change',function(){more.hidden=form.elements.reason.value!=='Otro motivo';if(!more.hidden)form.elements.more.focus();});
    d.querySelector('[data-back]').onclick=function(){openAppointment(a);};
    form.onsubmit=function(e){e.preventDefault();var reason=form.elements.reason.value;if(reason==='Otro motivo')reason=form.elements.more.value.trim();if(reason.length<2){form.elements.more.focus();return;}transition(a,'cancelled',reason);};
  }
  function openReschedule(a){var d=dialog(appointmentForm(null,a)),form=bindAppointmentForm(d,a);d.querySelector('[data-close]').onclick=close;form.onsubmit=async function(e){e.preventDefault();var snapshot=bookingSnapshot(e.currentTarget,a);if(snapshot.issues.length){renderBookingCheck(e.currentTarget,a);return;}var f=new FormData(e.currentTarget);try{await rpc('smyl_reschedule_appointment',{p_appointment_id:a.id,p_branch_id:f.get('branch'),p_room_id:f.get('room')||null,p_starts_at:snapshot.start.toISOString(),p_expected_updated_at:a.updated_at});close();state.loaded=false;await load(true);remindersChanged();notify('Cita cambiada de horario.','success');syncGoogle();offerNotice('rescheduled',a.id,{starts_at:a.starts_at});freeUp(a);}catch(err){close();state.loaded=false;await load(true);notify(message(err),'error');}};}
  async function transition(a,status,why){var reason=why||'';if(status==='cancelled'&&!reason){openCancel(a);return;}try{await rpc('smyl_transition_appointment',{p_appointment_id:a.id,p_status:status,p_reason:reason,p_expected_updated_at:a.updated_at});close();state.loaded=false;await load(true);window.dispatchEvent(new CustomEvent('smyl:appointments-changed'));remindersChanged();if(status==='completed')window.dispatchEvent(new CustomEvent('smyl:appointment-completed',{detail:{appointment:{id:a.id,patient_id:a.patient_id,service_id:a.service_id,professional_id:a.professional_id}}}));notify('Estado actualizado: '+STATUS[status]+'.','success');syncGoogle();if(status==='cancelled'){offerNotice('cancelled',a.id);freeUp(a);}}catch(err){close();state.loaded=false;await load(true);notify(message(err),'error');}}
  function openService(){var d=dialog('<form id="schedule-service-form"><h2>Agregar servicio</h2><p>La duración define el espacio reservado en agenda.</p><div class="schedule-form-grid"><label>Nombre<input name="name" maxlength="100" required placeholder="Valoración dental"></label><label>Categoría<input name="category" maxlength="50" value="general" required></label><label>Duración<select name="duration"><option>30</option><option>45</option><option selected>60</option><option>90</option><option>120</option></select></label><label>Precio de referencia<input name="price" type="number" min="0" step="0.01" placeholder="Opcional"></label></div><div class="schedule-dialog-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary">Guardar servicio</button></div></form>');d.querySelector('[data-close]').onclick=close;d.querySelector('form').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);try{await query(window.sb.from('smyl_services').insert({tenant_id:state.tenant,name:f.get('name'),category:f.get('category'),duration_minutes:Number(f.get('duration')),reference_price:f.get('price')?Number(f.get('price')):null,created_by:state.actor}));close();state.loaded=false;await load(true);notify('Servicio agregado.','success');}catch(err){notify(message(err),'error');}};}
  function openBlock(){var seed=defaultStart(),d=dialog('<form><h2>Bloquear horario</h2><p>Impide nuevas reservas para un profesional o espacio.</p><div class="schedule-form-grid"><label>Sucursal<select name="branch" required><option value="">Selecciona</option>'+options(state.branches.filter(function(x){return x.active;}),'name',state.branch)+'</select></label><label>Profesional<select name="professional"><option value="">Sin profesional</option>'+options(state.professionals,'display_name',state.professional)+'</select></label><label>Espacio<select name="room"><option value="">Sin espacio</option>'+options(state.rooms,'name')+'</select></label><label>Desde<input name="start" type="datetime-local" value="'+localInput(seed,state.branch)+'" required></label><label>Hasta<input name="end" type="datetime-local" value="'+localInput(new Date(seed.getTime()+60*60*1000),state.branch)+'" required></label><label class="wide">Motivo<input name="reason" maxlength="200" required placeholder="Reunión, mantenimiento, asunto personal"></label></div><div class="schedule-dialog-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary">Crear bloqueo</button></div></form>');d.querySelector('[data-close]').onclick=close;d.querySelector('form').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget),branchId=f.get('branch'),start=inputInstant(f.get('start'),branchId),end=inputInstant(f.get('end'),branchId);if(isNaN(start.getTime())||isNaN(end.getTime())){notify('Ese horario no existe en la zona horaria de la sucursal. Elige otra hora.','error');return;}try{await rpc('smyl_create_schedule_block',{p_branch_id:branchId,p_professional_id:f.get('professional')||null,p_room_id:f.get('room')||null,p_starts_at:start.toISOString(),p_ends_at:end.toISOString(),p_reason:f.get('reason'),p_block_type:'unavailable'});close();state.loaded=false;await load(true);notify('Horario bloqueado.','success');}catch(err){notify(message(err),'error');}};}
  async function rejectRequest(id){if(!window.confirm('¿Rechazar esta solicitud? No se creará ninguna cita.'))return;try{await rpc('smyl_reject_appointment_request',{p_request_id:id});state.loaded=false;await load(true);if(window.SmylTaskCenter)window.SmylTaskCenter.reload();notify('Solicitud rechazada.','success');}catch(e){notify(message(e),'error');}}
  async function deactivateService(id){if(!window.confirm('¿Desactivar este servicio para citas nuevas?'))return;try{await query(window.sb.from('smyl_services').update({active:false}).eq('tenant_id',state.tenant).eq('id',id));state.loaded=false;await load(true);}catch(e){notify(message(e),'error');}}

  function build(){
    var page=el('section','pantalla schedule-page');page.id='p-agenda';
    page.innerHTML='<header class="schedule-head"><div class="schedule-head-context"><h1>Agenda</h1><p class="schedule-head-date" id="schedule-context-date"></p><span class="schedule-head-sync" id="schedule-head-sync" data-google-sync-status data-state="unknown">Calendario de SMYL</span></div><div class="schedule-head-actions"><button class="btn btn-primary" id="schedule-new">Nueva cita</button><button type="button" class="schedule-more" id="schedule-more-toggle" aria-haspopup="menu" aria-expanded="false" aria-controls="schedule-more-menu">Más</button><div class="schedule-more-menu" id="schedule-more-menu" role="menu" hidden><button type="button" id="schedule-walkin" role="menuitem">Registrar llegada sin cita</button><button type="button" id="schedule-block" role="menuitem">Bloquear horario</button><button type="button" id="schedule-settings" data-schedule-settings role="menuitem">Ajustes de agenda</button></div></div></header><div id="schedule-feedback"></div><section id="schedule-focus" class="schedule-focus" aria-live="polite" hidden></section><section id="schedule-metrics" class="schedule-metrics" aria-label="Resumen de hoy" hidden></section><div class="schedule-tabs" data-operational role="tablist" aria-label="Secciones de la agenda"><button id="schedule-tab-calendar" role="tab" data-schedule-tab="calendar" aria-controls="schedule-panel-calendar" aria-selected="true" tabindex="0">Agenda</button><button id="schedule-tab-requests" role="tab" data-schedule-tab="requests" aria-controls="schedule-panel-requests" aria-selected="false" tabindex="-1">Por aprobar <span id="schedule-request-count"></span></button><button id="schedule-tab-waitlist" role="tab" data-schedule-tab="waitlist" aria-controls="schedule-panel-waitlist" aria-selected="false" tabindex="-1">Lista de espera <span id="schedule-waitlist-count"></span></button></div><section id="schedule-panel-calendar" role="tabpanel" aria-labelledby="schedule-tab-calendar" data-schedule-panel="calendar"><div class="schedule-toolbar"><div class="schedule-period-nav"><button id="schedule-prev" aria-label="Periodo anterior">‹</button><button id="schedule-today">Hoy</button><button id="schedule-next" aria-label="Periodo siguiente">›</button><strong id="schedule-period" aria-live="polite"><span class="sk sk-line is-lg" style="display:inline-block;width:150px;vertical-align:middle" aria-hidden="true"></span><span class="sk-sr">Cargando fechas…</span></strong></div><div class="schedule-filters"><label class="schedule-filter" for="schedule-branch"><span>Sucursal</span><select id="schedule-branch" aria-label="Filtrar sucursal"></select></label><label class="schedule-filter" for="schedule-professional"><span>Profesional</span><select id="schedule-professional" aria-label="Filtrar profesional"></select></label><div class="schedule-view-toggle" aria-label="Vista de agenda"><button data-schedule-view="month">Mes</button><button data-schedule-view="week" aria-pressed="true">Semana</button><button data-schedule-view="day">Día</button><button data-schedule-view="agenda">Lista</button></div></div></div><div id="schedule-calendar" class="schedule-calendar week"></div></section><section id="schedule-panel-requests" role="tabpanel" aria-labelledby="schedule-tab-requests" data-schedule-panel="requests" hidden><div class="schedule-section-title"><div><h2>Citas por aprobar</h2><p>Solicitudes que todavía necesitan una decisión del equipo.</p></div></div><div id="schedule-requests-list"></div></section><section id="schedule-panel-waitlist" role="tabpanel" aria-labelledby="schedule-tab-waitlist" data-schedule-panel="waitlist" hidden><div id="schedule-waitlist" class="schedule-waitlist"></div></section><section id="schedule-panel-settings" data-schedule-panel="settings" hidden><div class="schedule-section-title"><div><button type="button" class="schedule-settings-shortcut" id="schedule-settings-back">← Volver a Agenda</button><h2>Ajustes de agenda</h2><p>Horarios del equipo y servicios disponibles para reservar.</p></div></div><div class="schedule-settings-grid"><article class="schedule-card"><div class="schedule-section-title"><div><h2>Servicios activos</h2><p>La configuración completa vive en Servicios y plantillas.</p></div><button class="btn btn-secondary" id="schedule-add-service">Abrir catálogo</button></div><div id="schedule-services-list"></div></article><article class="schedule-card"><div class="schedule-section-title"><div><h2>Horario de tu equipo</h2><p>Disponibilidad por profesional y sucursal.</p></div></div><div id="schedule-hours-list"></div></article></div></section><dialog id="schedule-dialog" class="schedule-dialog"></dialog>';
    document.querySelector('.contenido').append(page);bindScheduleTabs(page);
    function closeMore(){var menu=page.querySelector('#schedule-more-menu'),toggle=page.querySelector('#schedule-more-toggle');menu.hidden=true;toggle.setAttribute('aria-expanded','false');}
    var moreToggle=page.querySelector('#schedule-more-toggle'),moreMenu=page.querySelector('#schedule-more-menu');
    moreToggle.onclick=function(){var open=moreMenu.hidden;moreMenu.hidden=!open;moreToggle.setAttribute('aria-expanded',String(open));if(open){var first=moreMenu.querySelector('button:not([hidden])');if(first)first.focus();}};
    page.addEventListener('keydown',function(event){
      if(event.key==='Escape'&&!moreMenu.hidden){closeMore();moreToggle.focus();return;}
      if(event.key==='Tab'&&!moreMenu.hidden&&moreMenu.contains(document.activeElement)){
        var tabItems=Array.prototype.slice.call(moreMenu.querySelectorAll('[role="menuitem"]:not([hidden])')),tabIndex=tabItems.indexOf(document.activeElement),leavesMenu=event.shiftKey?tabIndex===0:tabIndex===tabItems.length-1;
        if(leavesMenu)window.setTimeout(closeMore,0);
        return;
      }
      if(moreMenu.hidden||!['ArrowDown','ArrowUp','Home','End'].includes(event.key))return;
      var items=Array.prototype.slice.call(moreMenu.querySelectorAll('[role="menuitem"]:not([hidden])')),current=items.indexOf(document.activeElement),next=event.key==='Home'?0:event.key==='End'?items.length-1:event.key==='ArrowDown'?(current+1+items.length)%items.length:(current-1+items.length)%items.length;
      if(items[next]){event.preventDefault();items[next].focus();}
    });
    document.addEventListener('click',function(event){if(!moreMenu.hidden&&!event.target.closest('.schedule-head-actions'))closeMore();});
    page.querySelectorAll('[data-schedule-view]').forEach(function(button){button.onclick=function(){state.view=button.dataset.scheduleView;try{localStorage.setItem('smyl-schedule-view',state.view);}catch(e){}state.loaded=false;state.reuseStatic=true;load(true);};});
    function step(direction){state.calendarTodayPending=false;if(state.view==='month')state.date=new Date(state.date.getFullYear(),state.date.getMonth()+direction,1,12);else state.date=plusDays(state.date,direction*(state.view==='day'?1:state.view==='agenda'?14:7));state.loaded=false;state.reuseStatic=true;load(true);}
    page.querySelector('#schedule-prev').onclick=function(){step(-1);};page.querySelector('#schedule-next').onclick=function(){step(1);};page.querySelector('#schedule-today').onclick=function(){setCalendarToday(state.branch);state.loaded=false;state.reuseStatic=true;load(true);};
    page.querySelector('#schedule-branch').onchange=function(){var wasToday=localDateKey(state.date)===isoDay(new Date(),state.branch);state.branch=this.value;if(wasToday)setCalendarToday(state.branch);state.loaded=false;state.reuseStatic=true;load(true);};page.querySelector('#schedule-professional').onchange=function(){state.professional=this.value;renderCalendar();};
    page.querySelector('#schedule-walkin').onclick=function(){closeMore();openNew(null,null,null,null,{walkIn:true});};page.querySelector('#schedule-new').onclick=function(){openNew(null);};page.querySelector('#schedule-block').onclick=function(){closeMore();openBlock();};page.querySelector('#schedule-settings').onclick=function(){closeMore();selectScheduleTab('settings');page.querySelector('#schedule-settings-back').focus();};page.querySelector('#schedule-settings-back').onclick=function(){selectScheduleTab('calendar',true);};page.querySelector('#schedule-add-service').onclick=function(){window.ir('precios');};page.querySelector('#schedule-dialog').onclick=function(event){if(event.target===event.currentTarget)event.currentTarget.close();};
  }
  function consolidateServiceSettings(){var card=document.getElementById('schedule-services-list')?.closest('.schedule-card'),button=document.getElementById('schedule-add-service');if(card){var title=card.querySelector('h2'),copy=card.querySelector('.schedule-section-title p');if(title)title.textContent='Servicios activos';if(copy)copy.textContent='Consulta aquí lo disponible para citas. Precios, duración y claves fiscales se administran en un solo catálogo.';}if(button){button.textContent='Abrir Servicios y plantillas';button.onclick=function(){window.ir('precios');};}}
  function navigation(){window.TITULOS.agenda='Agenda';var primary=document.querySelector('.pro-primary-nav');if(primary&&!primary.querySelector('[onclick="ir(\'agenda\')"]')){var b=navButton('Agenda','agenda'),clinic=primary.querySelector('[onclick="ir(\'clinica\')"]');if(clinic)clinic.after(b);else primary.prepend(b);}var mobile=document.querySelector('.pro-mobile-nav');if(mobile&&!mobile.querySelector('[onclick="ir(\'agenda\')"]')){var m=navButton('Agenda','agenda'),clinicM=mobile.querySelector('[onclick="ir(\'clinica\')"]');if(clinicM)clinicM.after(m);else mobile.prepend(m);}}
  // Otros módulos (Cobros) piden «Llegó sin cita»: se abre la Agenda (el diálogo vive en su pantalla), se espera a que cargue y al terminar se regresa a donde estaban.
  function canNavigate(){return typeof window.ir==='function';}
  function openRequests(requestId){
    if(!canNavigate())return;
    state.focusRequestId=requestId||null;state.tab='requests';state.loaded=false;state.reuseStatic=true;
    if(window.ir('agenda')===false)return;
    if(!state.loading)load(true);
  }
  // Agenda resuelve la clínica con la sesión actual. Mensajes solo recibe parejas de profesional y sede.
  async function chatProfessionalHours() {
    var tenant = window.tenantId;
    if (!window.sb || !tenant) throw new Error('No pudimos verificar los turnos de Agenda. Intenta de nuevo.');
    var hours = await window.sb.from('smyl_professional_hours').select('professional_id,branch_id').eq('tenant_id', tenant).eq('active', true);
    if (tenant !== window.tenantId || hours.error || !Array.isArray(hours.data)) throw new Error('No pudimos verificar los turnos de Agenda. Intenta de nuevo.');
    return hours.data;
  }
  // Desde el chat se consulta la agenda de un día sin modificar las citas.
  async function dayAppointmentsForKey(key){
    if(!window.sb||!window.tenantId||!/^\d{4}-\d{2}-\d{2}$/.test(String(key)))throw new Error('sin conexión');
    var tenantAtStart=window.tenantId,branches=state.branch?state.branches.filter(function(branch){return branch.id===state.branch;}):state.branches.filter(function(branch){return branch.active!==false;}),zones=(branches.length?branches:[null]).map(function(branch){return scheduleTimezone(branch&&branch.id);}),nextKey=window.SmylScheduleClock?window.SmylScheduleClock.addDays(key,1):localDateKey(plusDays(calendarDay(key),1)),starts=zones.map(function(zone){return window.SmylScheduleClock?window.SmylScheduleClock.startOfDay(key,zone):new Date(key+'T00:00:00');}),ends=zones.map(function(zone){return window.SmylScheduleClock?window.SmylScheduleClock.startOfDay(nextKey,zone):new Date(nextKey+'T00:00:00');}),from=new Date(Math.min.apply(null,starts.map(function(value){return value.getTime();}))),to=new Date(Math.max.apply(null,ends.map(function(value){return value.getTime();})));
    var request=window.sb.from('smyl_appointments').select('id,patient_id,professional_id,service_id,branch_id,starts_at,ends_at,status').eq('tenant_id',tenantAtStart).gte('starts_at',from.toISOString()).lt('starts_at',to.toISOString()).neq('status','cancelled').order('starts_at');
    if(state.branch)request=request.eq('branch_id',state.branch);
    var result=await request;if(result.error)throw result.error;if(window.tenantId!==tenantAtStart)throw new Error('La clínica cambió durante la consulta.');
    var rows=(result.data||[]).filter(function(row){return isoDay(row.starts_at,row.branch_id)===key;}),names={},ids=Array.from(new Set(rows.map(function(row){return row.patient_id;}).filter(Boolean)));
    if(ids.length){var people=await window.sb.from('camila_pacientes').select('id,nombre,apellido').eq('tenant_id',tenantAtStart).in('id',ids);if(window.tenantId!==tenantAtStart)throw new Error('La clínica cambió durante la consulta.');(people.data||[]).forEach(function(person){names[person.id]=patientLabel(person);});}
    return rows.map(function(row){return {starts_at:row.starts_at,ends_at:row.ends_at,status:row.status,service_id:row.service_id,professional_id:row.professional_id,branch_id:row.branch_id,patient:names[row.patient_id]||'Paciente'};});
  }
  function init(){try{var savedView=localStorage.getItem('smyl-schedule-view');if(['month','week','day','agenda'].indexOf(savedView)>=0)state.view=savedView;}catch(e){}if(window.matchMedia&&window.matchMedia('(max-width:700px)').matches)state.view='day';setInterval(placeNow,60000);setInterval(checkRemoteChanges,45000);build();consolidateServiceSettings();navigation();var previous=window.ir;window.ir=function(route){var result=previous(route);if(route==='agenda'){if(state.loaded)loadBilling();load(false);setTimeout(checkRemoteChanges,0);}return result;};window.addEventListener('smyl:appointments-changed',function(event){var detail=event&&event.detail;if(!detail||detail.source==='agenda')return;state.loaded=false;state.reuseStatic=true;var page=document.getElementById('p-agenda');if(page&&page.offsetParent!==null&&!state.loading)load(true);});window.SmylSchedule=Object.freeze({openRequests:openRequests,canManage:function(){return !!state.canManage;},formatDateTime:function(value,appointmentId){var appointment=appointmentId&&byId(state.appointments,appointmentId),branchId=appointment&&appointment.branch_id||state.branch;return fmtDate(new Date(value),{dateStyle:'medium',timeStyle:'short'},branchId);},openAppointmentAction:async function(id,action){
  // Desde la Ficha 360 del chat: lleva a la Agenda y abre «Cambiar horario» o «Cancelar» de esa cita (con su paso «¿Avisar?»).
  if(!id||!window.sb||!window.tenantId)throw new Error('sin conexión');
  if(typeof window.ir==='function')window.ir('agenda');
  for(var i=0;i<60&&(state.loading||!state.loaded||state.tenant!==window.tenantId);i+=1){if(!state.loading&&!state.loaded)await load(false);else await new Promise(function(r){setTimeout(r,150);});}
  if(!state.canManage)throw new Error('Tu rol no permite cambiar citas.');
  var a=byId(state.appointments,id);
  if(!a){var rows=await query(window.sb.from('smyl_appointments').select('*').eq('tenant_id',state.tenant).eq('id',id).limit(1));a=rows&&rows[0];}
  if(!a)throw new Error('No encontramos la cita.');
  if(a.status!=='confirmed')throw new Error('Solo se puede cambiar una cita confirmada.');
  if(action==='cancel')openCancel(a);else openReschedule(a);
},visitInfo:async function(branchId,serviceId){if(!window.sb||!window.tenantId)throw new Error('sin conexión');var t=window.tenantId;var rows=await Promise.all([branchId?window.sb.from('smyl_branches').select('*').eq('tenant_id',t).eq('id',branchId).maybeSingle():Promise.resolve({data:null}),serviceId?window.sb.from('smyl_services').select('*').eq('tenant_id',t).eq('id',serviceId).maybeSingle():Promise.resolve({data:null})]);return {branch:rows[0]&&rows[0].data||null,service:rows[1]&&rows[1].data||null};},chatProfessionalHours:chatProfessionalHours,dayAppointments:dayAppointmentsForKey,// Citas de UN paciente para la Ficha 360 del chat: fecha, servicio, dentista, sucursal y estado (RLS aplica alcance por rol/sucursal).
patientCareHistory:patientCareHistory,
focusAppointment:async function(startsAt,branchId,professionalId){var d=new Date(startsAt);if(isNaN(d.getTime()))return;state.calendarTodayPending=false;state.date=calendarDay(isoDay(d,branchId));if(state.branch&&branchId&&state.branch!==branchId)state.branch=branchId;if(state.professional&&professionalId&&state.professional!==professionalId)state.professional='';state.room='';for(var i=0;i<60&&state.loading;i++)await new Promise(function(r){setTimeout(r,100);});if(state.loaded){state.loaded=false;state.reuseStatic=true;await load(true);}},
patientVisits:async function(patientId,limit){if(!window.sb||!window.tenantId||!patientId)throw new Error('sin conexión');var t=window.tenantId;var rows=await query(window.sb.from('smyl_appointments').select('id,starts_at,ends_at,status,service_id,professional_id,branch_id').eq('tenant_id',t).eq('patient_id',patientId).order('starts_at',{ascending:false}).limit(Math.min(Number(limit)||30,60)))||[];function ids(k){return Array.from(new Set(rows.map(function(r){return r[k]}).filter(Boolean)))}function names(table,cols,key,label){var list=ids(key);if(!list.length)return Promise.resolve({});return optionalQuery(window.sb.from(table).select(cols).eq('tenant_id',t).in('id',list)).then(function(data){var map={};(data||[]).forEach(function(x){map[x.id]=x[label]});return map;},function(){return {};});}var maps=await Promise.all([names('smyl_services','id,name','service_id','name'),names('smyl_professionals','id,display_name','professional_id','display_name'),names('smyl_branches','id,name','branch_id','name')]);return rows.map(function(r){return{id:r.id,starts_at:r.starts_at,ends_at:r.ends_at,status:r.status,professional_id:r.professional_id,service_id:r.service_id,service:maps[0][r.service_id]||'Servicio dental',professional:maps[1][r.professional_id]||'',branch:maps[2][r.branch_id]||''}});},openWalkIn:function(opts){if(!canNavigate()||window.ir('agenda')===false)return;function ready(){if(state.loading)return setTimeout(ready,60);if(!state.loaded)return load(true).then(ready);openNew(null,null,null,'',{walkIn:true,returnTo:opts&&opts.returnTo});}ready();},reload:function(){state.loaded=false;return load(true);},bookAt:function(value){if(window.ir('agenda')===false)return;state.googleChangeId=value&&value.changeId||null;function ready(){if(state.loading)return setTimeout(ready,60);if(!state.loaded)return load(true).then(ready);state.tab='calendar';renderAll();openNew(null,null,value&&value.start?new Date(value.start):null,'');}ready();},bookFor:function(p){if(!p||!p.id||window.ir('agenda')===false)return;function ready(){if(state.loading)return setTimeout(ready,60);if(!state.loaded)return load(true).then(ready);cachePatients([p]);openNew(null,null);var form=document.getElementById('schedule-appointment-form'),wrap=form&&form.querySelector('[data-patient-field]');if(!wrap)return;var hidden=wrap.querySelector('input[name="patient"]'),input=wrap.querySelector('#schedule-patient-search'),hint=wrap.querySelector('[data-patient-hint]');hidden.value=p.id;input.value=patientLabel(p);if(hint)hint.textContent=[p.telefono,p.email].filter(Boolean).join(' · ');wrap.dataset.selected='true';hidden.dispatchEvent(new Event('change',{bubbles:true}));}ready();},forPatient:function(patientId,preferredStart,opts){if(window.ir('agenda')===false)return;function ready(){if(state.loading)return setTimeout(ready,60);if(!state.loaded)return load(true).then(ready);ensurePatients([patientId]).then(function(){openNew(null,patientId,preferredStart,null,opts);});}ready();}});}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
