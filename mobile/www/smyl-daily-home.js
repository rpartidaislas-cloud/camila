/* SMYL · Etapa 4: tablero diario de la clínica. */
(function () {
  'use strict';

  var state = { loading:false, loaded:false, loadedAt:0, loadedDay:'', refreshPending:false, tenant:null, appointments:[], requests:[], patients:[], services:[], messages:null, error:'', chats:null, chatsError:false, chatsLoading:false, chatsVersion:0, chatsAt:0, tasks:null, month:null, monthLoading:false, monthError:false, monthAt:0, access:null, accessTenant:null };
  var refreshTimer=null, dirty=false;

  function el(tag, cls, text) { var node=document.createElement(tag); if(cls)node.className=cls; if(text!=null)node.textContent=text; return node; }
  function esc(value) { return String(value==null?'':value).replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];}); }
  function startDay(value) { var d=new Date(value); d.setHours(0,0,0,0); return d; }
  function iso(value) { return new Date(value).toISOString(); }
  function fmtTime(value) { return new Intl.DateTimeFormat('es-MX',{hour:'numeric',minute:'2-digit',hour12:true}).format(new Date(value)).replace(/\s*([ap])\.?\s?m\.?/i,function(m,x){return ' '+x.toLowerCase()+'m';}); }
  function fmtDate(value) { return new Intl.DateTimeFormat('es-MX',{weekday:'long',day:'numeric',month:'long'}).format(value); }
  function capitalize(value) { value=String(value||''); return value.charAt(0).toUpperCase()+value.slice(1); }
  function byId(rows,id) { return rows.find(function(row){return row.id===id;}); }
  function patientName(id) { var p=byId(state.patients,id); return p?[p.nombre,p.apellido].filter(Boolean).join(' '):'Paciente'; }
  function serviceName(id) { var s=byId(state.services,id); return s&&s.name?s.name:'Cita dental'; }
  // Inicio por rol: lo que el rol puede ver/hacer. Si no se pudo leer (access=null) se muestra todo; quien manda siempre es la base de datos (RLS).
  function can(key) { if(key==='messages.read')return Boolean(window.SmylInbox && window.SmylInbox.canAccess && window.SmylInbox.canAccess()); var a=state.access; return !a||a.owner||a.perms.indexOf(key)!==-1; }
  function mineOnly() { var a=state.access; if(!a||!a.professionalId)return false; return can('schedule.manage')?flag('mine')==='1':true; }
  function activeAppointments() { var mine=mineOnly()?state.access.professionalId:null; return state.appointments.filter(function(row){return row.status!=='cancelled'&&(!mine||row.professional_id===mine);}); }
  function query(builder) { return Promise.resolve(typeof window.sbTimeout==='function'?window.sbTimeout(builder):builder).then(function(result){if(result&&result.error)throw result.error;return result&&result.data||[];}); }
  var STATUS={confirmed:'Confirmada',arrived:'Ya llegó',in_progress:'En consulta',completed:'Terminada',no_show:'No vino'};
  var renderedPriorities=null;
  function ymd(d) { return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0'); }
  function money(v) { return new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN',maximumFractionDigits:0}).format(Number(v)||0); }
  function flag(key,value) {
    try { var k='smyl_home_'+key+'_'+(window.tenantId||''); if(value===undefined)return window.localStorage.getItem(k); window.localStorage.setItem(k,value); } catch(_) {}
    return null;
  }
  function route(name) { if(typeof window.ir==='function')window.ir(name); }

  function refreshHeading(root) {
    root.querySelector('[data-home-date]').textContent=capitalize(fmtDate(new Date()));
    root.querySelector('[data-home-month-title]').textContent=monthTitle();
    var scope=branchScope(), label=scope&&scope.scopeLabel?scope.scopeLabel():'';
    root.querySelector('[data-home-scope]').textContent=label;
    root.querySelector('[data-home-scope]').hidden=!label;
  }
  // «Noviembre · Sucursal Centro»: el total del mes es de la sucursal que se está viendo, no de toda la clínica.
  function branchScope() { return window.SmylBranchScope||null; }
  function monthTitle() {
    var name=capitalize(new Intl.DateTimeFormat('es-MX',{month:'long'}).format(new Date()));
    var scope=branchScope(), label=scope&&scope.scopeLabel?scope.scopeLabel():'';
    return label?name+' · '+label:name;
  }

  function build() {
    var home=document.getElementById('p-dashboard');
    if(!home||document.getElementById('smyl-daily-home'))return;
    home.classList.add('has-daily-home');
    var section=el('section','daily-home'); section.id='smyl-daily-home';
    section.innerHTML=`
      <header class="daily-home-bar">
        <div class="daily-home-bar-copy">
          <h1>Hoy en tu clínica</h1>
          <div class="daily-home-bar-context"><p data-home-scope hidden></p><p data-home-date></p></div>
        </div>
        <div class="daily-home-bar-status"><small data-home-updated role="status">Actualizando agenda…</small></div>
      </header>
      <div class="daily-home-access-note" data-home-access-note role="status" hidden><strong>Inicio según tu acceso</strong><p>Tu perfil no tiene información disponible en este panel. Puedes continuar desde las opciones de tu menú.</p></div>
      <div class="daily-home-workbench">
        <section class="daily-home-month" aria-labelledby="daily-home-month-title">
          <header><h2 id="daily-home-month-title" data-home-month-title>Mes</h2><button type="button" data-home-open-reports>Ver informe <span aria-hidden="true">→</span></button></header>
          <div class="daily-home-metrics daily-home-metrics-month" data-home-month></div>
          <div class="daily-home-month-note" data-home-month-note role="status" hidden></div>
        </section>
        <div class="daily-home-columns">
          <div class="daily-home-primary-column">
            <section class="daily-home-card daily-home-now-card" aria-labelledby="daily-home-now-title">
              <header>
                <div><h2 id="daily-home-now-title">Agenda de hoy</h2><span class="daily-home-day-count" data-home-day-count></span></div>
                <div class="daily-home-card-actions">
                  <button type="button" class="daily-home-chip is-toggle" data-home-mine aria-pressed="false" hidden>Solo mis citas</button>
                  <button type="button" data-home-open-agenda>Abrir agenda</button>
                </div>
              </header>
              <div class="daily-home-chips" data-home-metrics hidden></div>
              <div data-home-next></div>
            </section>
          </div>
          <div class="daily-home-secondary-column">
            <section class="daily-home-card daily-home-priorities" aria-labelledby="daily-home-priorities-title">
              <header>
                <h2 id="daily-home-priorities-title" data-home-priority-title>Por resolver</h2>
                <span data-home-priority-count hidden></span>
              </header>
              <div data-home-priorities></div>
            </section>
            <section class="daily-home-card daily-home-chats" aria-labelledby="daily-home-chats-title">
              <header>
                <div><h2 id="daily-home-chats-title">Conversaciones</h2><span data-home-inbox-line hidden></span></div>
                <button type="button" data-home-open-inbox>Abrir bandeja</button>
              </header>
              <div class="daily-home-chat-strip" data-home-chats></div>
            </section>
          </div>
        </div>
        <section class="daily-home-card daily-home-chart" data-home-chart aria-labelledby="daily-home-chart-title" hidden>
          <header><div><h2 id="daily-home-chart-title">Cobros del mes</h2><span>Pagos menos reembolsos · MXN</span></div><button type="button" data-home-chart-reports>Ver detalle <span aria-hidden="true">→</span></button></header>
          <div data-home-chart-plot></div>
        </section>
      </div>`;
    var monthSection=section.querySelector('.daily-home-month');
    if(flag('month')==='1')section.querySelector('[data-home-month]').innerHTML='<div class="daily-home-skeleton"></div><div class="daily-home-skeleton"></div><div class="daily-home-skeleton"></div><div class="daily-home-skeleton"></div>'; else monthSection.hidden=true;
    refreshHeading(section);
    section.querySelector('[data-home-open-agenda]').onclick=function(){route('agenda');};
    section.querySelector('[data-home-open-inbox]').onclick=function(){route('inbox');};
    section.querySelector('[data-home-open-reports]').onclick=function(){route('reportes');};
    section.querySelector('[data-home-chart-reports]').onclick=function(){route('reportes');};
    section.querySelector('[data-home-mine]').onclick=function(){
      flag('mine',mineOnly()?'0':'1');
      applyAccess(); renderMetrics(); renderNext(); renderPriorities();
    };
    home.prepend(section);
    applyAccess();
    renderLoading();
  }

  function applyAccess() {
    var root=document.getElementById('smyl-daily-home'); if(!root)return;
    var pick=function(sel){return root.querySelector(sel);};
    var read=can('schedule.read'), messages=can('messages.read'), available=read||messages||can('clinic.read')||can('patients.read');
    var now=pick('.daily-home-now-card'), chats=pick('.daily-home-chats'), agenda=pick('[data-home-open-agenda]'), bench=pick('.daily-home-workbench'), primary=pick('.daily-home-primary-column'), columns=pick('.daily-home-columns'), inboxLine=pick('[data-home-inbox-line]');
    if(now)now.hidden=!read; if(agenda)agenda.hidden=!read;
    if(chats)chats.hidden=!messages; if(inboxLine&&!messages)inboxLine.hidden=true;
    if(bench){bench.classList.toggle('is-solo',!read);bench.hidden=!available;}
    var note=pick('[data-home-access-note]');if(note)note.hidden=available;
    if(primary)primary.hidden=!read;
    if(columns)columns.classList.toggle('is-solo',!read);
    root.dataset.scope=mineOnly()?'mine':'all';
  }

  // Permisos del rol y, si la persona está vinculada a un profesional, su id (para «Mis citas»). Solo lectura.
  async function loadAccess() {
    state.accessTenant=state.tenant;
    try {
      var owner=window.miRolEquipo==='dueño';
      var user=await window.sb.auth.getUser(), uid=user&&user.data&&user.data.user&&user.data.user.id;
      if(!uid){state.access=null;return;}
      var tenant=state.tenant;
      var res=await Promise.all([
        query(window.sb.from('smyl_member_roles').select('role_id').eq('tenant_id',tenant).eq('user_id',uid)),
        query(window.sb.from('smyl_professionals').select('id').eq('tenant_id',tenant).eq('user_id',uid).eq('active',true).limit(1))
      ]);
      var ids=(res[0]||[]).map(function(r){return r.role_id;}), perms=[];
      if(ids.length)perms=(await query(window.sb.from('smyl_role_permissions').select('permission_key').eq('tenant_id',tenant).in('role_id',ids))).map(function(r){return r.permission_key;});
      state.access={owner:owner,perms:perms,professionalId:res[1]&&res[1][0]?res[1][0].id:null};
    } catch(_) { state.access=null; }
  }

  function renderLoading() {
    var metrics=document.querySelector('[data-home-metrics]'), priorities=document.querySelector('[data-home-priorities]'), next=document.querySelector('[data-home-next]');
    renderedPriorities=null;
    var sk=function(k,o,fb){return window.SmylSkeleton?window.SmylSkeleton.html(k,o):fb;};
    if(metrics)metrics.hidden=true;
    if(priorities)priorities.innerHTML=sk('list',{rows:3,action:true,label:'Cargando prioridades'},'<div class="daily-home-loading"><i></i><i></i><i></i></div>');
    if(next)next.innerHTML=sk('list',{rows:3,label:'Cargando próximas citas'},'<div class="daily-home-loading compact"><i></i><i></i><i></i></div>');
    renderChats();
  }

  function priorityRows() {
    var now=Date.now(), tasks=[];
    if(!can('schedule.read'))return tasks;
    activeAppointments().forEach(function(a){
      var time=new Date(a.starts_at).getTime();
      if(a.status==='confirmed'&&time<now)tasks.push({rank:3,label:'¿YA LLEGÓ?',name:patientName(a.patient_id),detail:fmtTime(a.starts_at)+' · ya pasó su hora',action:'Ver en agenda'});
      else if(a.status==='no_show')tasks.push({rank:6,label:'NO VINO',name:patientName(a.patient_id),detail:fmtTime(a.starts_at)+' · ofrécele otra cita',action:'Ver en agenda'});
    });
    if(can('schedule.manage'))state.requests.filter(function(r){return r.status==='pending';}).forEach(function(r){tasks.push({rank:4,label:'PIDIÓ CITA',name:patientName(r.patient_id),detail:r.requested_start?'Prefiere '+fmtTime(r.requested_start):'Horario por acordar',action:'Revisar solicitud'});});
    return tasks.sort(function(a,b){return a.rank-b.rank;});
  }

  // El resumen de citas terminadas ya aparece al pie de la jornada.
  function chip(kind,count,one,many,tone) {
    return '<span class="daily-home-chip" data-kind="'+kind+'" data-tone="'+tone+'"><i aria-hidden="true"></i>'+count+' '+(count===1?one:many)+'</span>';
  }

  function renderMetrics() {
    var host=document.querySelector('[data-home-metrics]'); if(!host)return;
    var rows=activeAppointments();
    var clinic=rows.filter(function(a){return a.status==='arrived'||a.status==='in_progress';}).length;
    var waiting=rows.filter(function(a){return a.status==='confirmed';}).length;
    var chips=[];
    if(clinic)chips.push(chip('clinic',clinic,'en clínica','en clínica','active'));
    if(waiting)chips.push(chip('appointments',waiting,'por llegar','por llegar','neutral'));
    var a=state.access, canToggle=Boolean(a&&a.professionalId&&can('schedule.manage'));
    host.innerHTML=chips.join('');
    host.hidden=Boolean(state.error)||!chips.length;
    var toggle=document.querySelector('[data-home-mine]');
    if(toggle){toggle.hidden=!canToggle||Boolean(state.error); toggle.setAttribute('aria-pressed',String(mineOnly()));}
    var total=document.querySelector('[data-home-day-count]');
    if(total)total.textContent=!state.error&&rows.length?rows.length+(rows.length===1?' cita':' citas'):'';
    var inboxLine=document.querySelector('[data-home-inbox-line]');
    if(inboxLine){
      var unread=state.messages&&state.messages.loaded?Number(state.messages.unread):0;
      inboxLine.hidden=!(unread>0&&can('messages.read'));
      inboxLine.textContent=inboxLine.hidden?'':unread+' sin leer';
    }
  }

  function taskItems() {
    if(state.tasks)return state.tasks;
    var center=window.SmylTaskCenter;
    return center&&typeof center.getTasks==='function'?center.getTasks():null;
  }

  function resolvePriorityTasks() {
    var shared=taskItems(), tasks;
    // Misma fuente que el contador de Alertas, para que el Inicio y la campana nunca se contradigan.
    if(shared)tasks=shared.filter(function(item){
      // Only remove normal activity already visible in its own card. Operational
      // messaging errors and pending scheduling decisions remain in this queue.
      var clinicVisible=can('schedule.read')&&state.loaded&&!state.error;
      var chatsVisible=can('messages.read')&&state.chats&&!state.chatsError&&state.chats.some(function(chat){return chat.needs_human||Number(chat.unread_count)>0;});
      if(clinicVisible&&item.route==='agenda'&&item.owner==='Equipo clínico'&&item.detail==='Ya llegaron o están en consulta.')return false;
      if(chatsVisible&&item.route==='inbox'&&!item.open&&item.owner==='Atención al paciente'&&item.action==='Abrir mensajes')return false;
      return true;
    }).map(function(item){return {source:item.source,label:item.source,name:item.title,detail:item.detail,action:item.action,route:item.route,open:item.open,urgent:item.rank===1};});
    else tasks=priorityRows().map(function(item){return {source:'Agenda',label:item.label,name:item.name,detail:item.detail,action:item.action,route:'agenda',urgent:false};});
    return tasks;
  }

  function renderPriorities(tasks) {
    var host=document.querySelector('[data-home-priorities]'); if(!host)return;
    if(state.error&&!taskItems()){
      renderedPriorities=null;
      var unavailable=document.querySelector('[data-home-priority-count]'); if(unavailable)unavailable.hidden=true;
      host.innerHTML='<div class="daily-home-chats-note">Pendientes sin actualizar</div>';
      return;
    }
    tasks=tasks||resolvePriorityTasks();
    // Las notificaciones pueden repetir el mismo resumen. Mantén el foco en el botón activo.
    var signature=JSON.stringify(tasks);
    if(signature===renderedPriorities)return;
    renderedPriorities=signature;
    var count=document.querySelector('[data-home-priority-count]');
    var total=tasks.length;
    var areas=new Set(tasks.map(function(task){return String(task.source||'Agenda').toLowerCase();})).size;
    if(count){count.hidden=!total; count.textContent=areas+(areas===1?' área por revisar':' áreas por revisar');}
    if(!tasks.length){host.innerHTML='<div class="daily-home-empty"><span aria-hidden="true">✓</span><div><strong>Todo al día</strong></div></div>';return;}
    var shown=tasks.slice(0,3);
    host.innerHTML='<div class="daily-home-priority-list">'+shown.map(function(task,index){return '<article data-urgent="'+(task.urgent?'1':'0')+'"><i></i><div><span>'+esc(task.label)+'</span><strong>'+esc(task.name)+'</strong><small>'+esc(task.detail)+'</small></div><button type="button" data-index="'+index+'">'+esc(task.action)+'</button></article>';}).join('')+(tasks.length>shown.length?'<button type="button" class="daily-home-more" data-home-more-alerts>Ver todas las acciones <span aria-hidden="true">→</span></button>':'')+'</div>';
    host.querySelectorAll('button[data-index]').forEach(function(button){button.onclick=function(){var task=shown[Number(button.dataset.index)];route(task.route||'agenda');if(task.open==='operations'&&window.SmylInbox)setTimeout(window.SmylInbox.openOperations,0);};});
    var more=host.querySelector('[data-home-more-alerts]'); if(more)more.onclick=function(){route('notificaciones');};
  }

  function openAppointment(appointment) {
    route('agenda');
    if(appointment&&window.SmylSchedule&&typeof window.SmylSchedule.focusAppointment==='function') {
      Promise.resolve(window.SmylSchedule.focusAppointment(appointment.starts_at,appointment.branch_id,appointment.professional_id)).catch(function(){});
    }
  }

  // Highlight a real clinical status first; a scheduled appointment is never
  // presented as already in consultation merely because its time has arrived.
  function updateNextMarkup(host, markup) {
    if(host._nextMarkup===markup&&host._nextRoot===host.firstChild)return;
    var active=document.activeElement;
    var focusedId=host.contains(active)?active.getAttribute('data-appointment-id'):null;
    host.innerHTML=markup;
    host._nextMarkup=markup; host._nextRoot=host.firstChild;
    if(focusedId){
      var target=Array.from(host.querySelectorAll('[data-appointment-id]')).find(function(button){return button.dataset.appointmentId===focusedId;});
      if(target)target.focus({preventScroll:true});
    }
  }

  function renderNext() {
    var host=document.querySelector('[data-home-next]'); if(!host)return;
    var now=Date.now(), all=activeAppointments();
    var rows=all.filter(function(a){return a.status==='arrived'||a.status==='in_progress'||(a.status==='confirmed'&&new Date(a.ends_at||a.starts_at).getTime()>=now);}).sort(function(a,b){return new Date(a.starts_at)-new Date(b.starts_at);});
    var finished=all.filter(function(a){return a.status==='completed';}).sort(function(a,b){return new Date(b.starts_at)-new Date(a.starts_at);});
    if(!rows.length&&!finished.length){
      var emptyLabel=all.length?'Sin próximas citas hoy':mineOnly()?'Sin citas asignadas para hoy':'Sin citas programadas para hoy';
      updateNextMarkup(host,'<div class="daily-home-next-empty"><span aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18"/></svg></span><div><strong>'+emptyLabel+'</strong></div></div>');
      return;
    }
    var upcoming=rows.find(function(a){return new Date(a.starts_at).getTime()>=now&&a.status==='confirmed';});
    var featured=rows.find(function(a){return a.status==='in_progress';})||rows.find(function(a){return a.status==='arrived';})||upcoming||rows[0];
    var remaining=rows.filter(function(a){return a!==featured;}), shown=remaining.slice(0,4), html='', feature='';
    if(featured){
      var label=featured.status==='in_progress'?'En consulta':featured.status==='arrived'?'Paciente en clínica':featured===upcoming?'Próxima cita':'Por atender';
      var minutes=Math.round((new Date(featured.ends_at)-new Date(featured.starts_at))/60000);
      feature='<button type="button" class="daily-home-featured" data-home-featured data-appointment-id="'+esc(featured.id)+'" data-status="'+esc(featured.status)+'"><span class="daily-home-featured-label">'+label+'</span><span class="daily-home-featured-main"><time>'+esc(fmtTime(featured.starts_at))+'</time><span><strong>'+esc(patientName(featured.patient_id))+'</strong><small>'+esc(serviceName(featured.service_id))+(minutes>0?' · '+minutes+' min':'')+'</small></span></span><span class="daily-home-featured-action">Ver en agenda <span aria-hidden="true">→</span></span></button>';
    }
    shown.forEach(function(a){
      html+='<button type="button" data-appointment-id="'+esc(a.id)+'" data-status="'+esc(a.status)+'"'+(upcoming&&upcoming.id===a.id?' data-next="1"':'')+'><time>'+esc(fmtTime(a.starts_at))+'</time><span><strong>'+esc(patientName(a.patient_id))+'</strong><small>'+esc(serviceName(a.service_id))+'</small></span><em>'+esc(upcoming&&upcoming.id===a.id?'Próxima':(STATUS[a.status]||'Programada'))+'</em></button>';
    });
    if(remaining.length>shown.length)html+='<button type="button" class="daily-home-more" data-go-agenda>Ver toda la agenda <span aria-hidden="true">→</span></button>';
    var fold='';
    if(finished.length){
      var last=finished[0], text=finished.length===1?'1 cita terminada hoy ('+fmtTime(last.starts_at)+' · '+patientName(last.patient_id)+')':finished.length+' citas terminadas hoy';
      fold='<div class="daily-home-fold"><span><b aria-hidden="true">✓</b> '+esc(text)+'</span><button type="button" data-go-agenda>Ver</button></div>';
    }
    updateNextMarkup(host,(rows.length?feature+(shown.length?'<div class="daily-home-upcoming-label"><span>También hoy</span><span>Hora local</span></div><div class="daily-home-next-list daily-home-timeline">'+html+'</div>':''):'<div class="daily-home-next-empty"><strong>No quedan citas por atender hoy</strong></div>')+fold);
    host.querySelectorAll('button').forEach(function(button){button.onclick=function(){openAppointment(byId(all,button.dataset.appointmentId));};});
  }

  function chatCard(item) {
    var inbox=window.SmylInbox, urgent=Boolean(item.needs_human), unread=Number(item.unread_count)||0;
    var card=el('button','daily-home-chat'); card.type='button'; card.dataset.priority=urgent?'human':unread?'unread':'normal';
    var avatar=inbox&&inbox.buildAvatar?inbox.buildAvatar(item):el('span','smyl-inbox-avatar',String(item.contact_name||'P').charAt(0).toUpperCase());
    var top=el('span','daily-home-chat-top');
    top.append(el('strong','',item.contact_name||'Paciente'),el('time','',inbox&&inbox.timeLabel?inbox.timeLabel(item.last_message_at):''));
    var meta=el('span','daily-home-chat-meta');
    meta.append(el('span','daily-home-chat-channel',inbox&&inbox.channelLabel?inbox.channelLabel(item.channel):'Canal'));
    if(urgent)meta.append(el('span','daily-home-chat-flag','Necesita asesor'));
    else if(unread)meta.append(el('span','daily-home-chat-flag is-unread',unread+(unread===1?' sin leer':' sin leer')));
    var preview=el('span','daily-home-chat-preview',item.last_message?String(item.last_message).replace(/\s+/g,' ').trim():'Conversación sin vista previa');
    var copy=el('span','daily-home-chat-copy'); copy.append(top,preview,meta);
    card.append(avatar,copy);
    card.onclick=function(){if(inbox&&inbox.open)inbox.open(item.id);else route('inbox');};
    return card;
  }

  function renderChats() {
    var host=document.querySelector('[data-home-chats]'); if(!host)return;
    host.innerHTML='';
    if(!state.chats&&!state.chatsError){host.innerHTML='<div class="daily-home-chat-skeleton" role="status" aria-label="Cargando conversaciones"></div>';return;}
    if(state.chatsError&&!state.chats){
      var box=el('div','daily-home-chats-note'); box.append(el('span','','Mensajes no disponibles por el momento.'));
      var retry=el('button','','Reintentar'); retry.type='button'; retry.onclick=function(){loadChats(true);}; box.append(retry); host.append(box); return;
    }
    if(!state.chats||!state.chats.length){
      var empty=el('div','daily-home-empty'); empty.append(el('strong','','Sin conversaciones recientes'));
      host.append(empty); return;
    }
    var pending=state.chats.filter(function(item){return item.needs_human||Number(item.unread_count)>0;});
    var shown=pending.length?pending.slice(0,3):state.chats.slice(0,2);
    if(!pending.length)host.append(el('div','daily-home-chats-note','Sin conversaciones por atender · Recientes'));
    shown.forEach(function(item){host.append(chatCard(item));});
    if(state.chatsError)host.prepend(el('div','daily-home-chats-note','No se pudo actualizar. Se muestra la última consulta.'));
  }

  async function loadChats(force) {
    var inbox=window.SmylInbox;
    if(!inbox||typeof inbox.fetchRecent!=='function'||state.chatsLoading||!can('messages.read'))return;
    if(!force&&state.chats&&Date.now()-state.chatsAt<30000)return;
    state.chatsLoading=true; state.chatsError=false; if(!state.chats)renderChats();
    var version=state.chatsVersion;
    try {
      var rows=await inbox.fetchRecent(12);
      if (version!==state.chatsVersion||!can('messages.read')) return;
      state.chats=rows.slice().sort(function(a,b){
        if(Boolean(a.needs_human)!==Boolean(b.needs_human))return a.needs_human?-1:1;
        if(Boolean(Number(a.unread_count))!==Boolean(Number(b.unread_count)))return Number(a.unread_count)?-1:1;
        return new Date(b.last_message_at||0)-new Date(a.last_message_at||0);
      });
      state.chatsAt=Date.now();
    } catch(_) { if(version===state.chatsVersion)state.chatsError=true; }
    finally { if(version===state.chatsVersion){state.chatsLoading=false; renderChats(); if(state.loaded)renderPriorities();} }
  }

  function trend(current,previous,unit) {
    if(previous==null||current==null)return '';
    var value=unit==='money'?money(previous):unit==='pts'?previous+'%':String(previous);
    return '<span class="trend">Mes anterior a esta fecha: '+esc(value)+'</span>';
  }

  function monthTile(label,value,detail,routeName) {
    return '<button type="button" class="daily-home-stat" data-route="'+routeName+'"><span>'+esc(label)+'</span><strong>'+esc(value)+'</strong><small>'+detail+'</small></button>';
  }

  function renderMonth() {
    var section=document.querySelector('.daily-home-month'), host=document.querySelector('[data-home-month]'); if(!section||!host)return;
    var data=state.month, note=document.querySelector('[data-home-month-note]');
    if(note){
      note.hidden=!state.monthError&&!(data&&data.partial);
      note.innerHTML=note.hidden?'':(state.monthError?'No se pudieron actualizar los indicadores.':'Algunos indicadores no están disponibles.')+' <button type="button" data-home-retry-month>Reintentar</button>';
      var retry=note.querySelector('[data-home-retry-month]'); if(retry)retry.onclick=function(){loadMonth(true);};
    }
    if(!data){host.innerHTML='';section.hidden=!state.monthError;flag('month','0');renderChart();return;}
    flag('month','1');
    var tiles=[];
    if(data.finance){
      tiles.push(monthTile('Cobrado este mes',data.collected==null?'Sin dato':money(data.collected),trend(data.collected,data.prevCollected,'money')||'MXN · Pagos menos reembolsos','caja'));
      tiles.push(monthTile('Por cobrar',data.outstanding==null?'Sin dato':money(data.outstanding),'Saldo pendiente actual','caja'));
    }
    if(data.patients!==false)tiles.push(monthTile('Pacientes nuevos',data.newPatients==null?'Sin dato':String(data.newPatients),trend(data.newPatients,data.prevNewPatients)||'Registrados este mes','pacientes'));
    if(data.attendance!=null)tiles.push(monthTile('Asistencia',data.attendance+'%',trend(data.attendance,data.prevAttendance,'pts')||(data.attended+' de '+data.closed+' citas cerradas'),'reportes'));
    host.dataset.count=String(tiles.length); host.style.setProperty('--cols',String(tiles.length));
    host.innerHTML=tiles.join('');
    host.querySelectorAll('[data-route]').forEach(function(button){button.onclick=function(){route(button.dataset.route);};});
    section.hidden=!tiles.length&&!state.monthError;
    renderChart();
  }

  function renderChart() {
    var section=document.querySelector('[data-home-chart]'), host=document.querySelector('[data-home-chart-plot]'); if(!section||!host)return;
    var data=state.month, daily=data&&data.finance&&Array.isArray(data.daily)?data.daily:[];
    // Keep missing amounts missing. Zero and negative net receipts are real data.
    var series=daily.filter(function(row){return row&&/^\d{4}-\d{2}-\d{2}/.test(String(row.day));}).map(function(row){return {day:String(row.day).slice(0,10),value:row.collected!=null&&Number.isFinite(Number(row.collected))?Number(row.collected):null};}).sort(function(a,b){return a.day.localeCompare(b.day);});
    var points=series.filter(function(row){return row.value!=null;});
    section.hidden=!points.length||state.monthError;
    if(section.hidden){host.innerHTML='';return;}
    var values=points.map(function(p){return p.value;}), max=Math.max.apply(null,[0].concat(values)), min=Math.min.apply(null,[0].concat(values));
    var upper=max||(!min?1:0), range=upper-min, height=128, width=700, step=width/series.length;
    var y=function(value){return (upper-value)/range*height;}, zero=y(0);
    var bars=series.map(function(p,i){if(p.value==null)return '';var yy=y(p.value);return '<rect x="'+(i*step+step*.17).toFixed(2)+'" y="'+Math.min(yy,zero).toFixed(2)+'" width="'+(step*.66).toFixed(2)+'" height="'+Math.abs(yy-zero).toFixed(2)+'" class="daily-home-chart-bar'+(p.value<0?' is-negative':'')+'"><title>'+esc(p.day+' · '+money(p.value))+'</title></rect>';}).join('');
    var dateLabel=function(value){return value.slice(8,10)+'/'+value.slice(5,7);};
    var rows=series.map(function(p){return '<tr><th scope="row">'+esc(dateLabel(p.day))+'</th><td>'+esc(p.value==null?'Sin dato':money(p.value))+'</td></tr>';}).join('');
    host.innerHTML='<figure class="daily-home-chart-figure" aria-label="Cobros netos por día del mes, en pesos mexicanos"><div class="daily-home-chart-scale"><span>'+esc(money(max))+'</span><span>'+esc(money(min))+'</span></div><div class="daily-home-chart-canvas"><svg class="daily-home-chart-plot" viewBox="0 0 700 128" preserveAspectRatio="none" aria-hidden="true"><path class="daily-home-chart-grid" d="M0 1H700M0 64H700M0 127H700"/><path class="daily-home-chart-zero" d="M0 '+zero.toFixed(2)+'H700"/>'+bars+'</svg><div class="daily-home-chart-dates"><span>'+dateLabel(series[0].day)+'</span><span>'+dateLabel(series[series.length-1].day)+'</span></div></div></figure>'+(min<0?'<p class="daily-home-chart-caption">Los importes negativos reflejan más reembolsos que pagos.</p>':'')+'<details class="daily-home-chart-values"><summary>Ver importes por día</summary><table><thead><tr><th scope="col">Fecha</th><th scope="col">Cobro neto · MXN</th></tr></thead><tbody>'+rows+'</tbody></table></details>';
  }

  async function countRows(builder) {
    var result=await Promise.resolve(typeof window.sbTimeout==='function'?window.sbTimeout(builder):builder);
    if(result&&result.error)throw result.error;
    return result&&typeof result.count==='number'?result.count:null;
  }

  function onBranch(builder,branchId){ return branchId?builder.eq('branch_id',branchId):builder; }
  // Indicadores del mes (cobros y asistencia vienen de la función de reportes ejecutivos, que ya aplica los permisos de cada rol).
  async function loadMonth(force) {
    if(!window.tenantId||!window.sb||state.monthLoading)return;
    if(!force&&state.month&&Date.now()-state.monthAt<120000)return;
    state.monthLoading=true;
    // Antes de pedir los totales se espera a saber qué sucursal es la de esta cuenta (con tope de tiempo).
    var scope=branchScope();
    if(scope&&scope.whenReady){ try{ await scope.whenReady(); }catch(_){} }
    var branchId=scope&&scope.effectiveId?scope.effectiveId():null;
    var titleNode=document.querySelector('[data-home-month-title]'); if(titleNode)titleNode.textContent=monthTitle();
    var reportsAllowed=can('clinic.read'), patientsAllowed=can('patients.read');
    var today=new Date(), start=new Date(today.getFullYear(),today.getMonth(),1);
    var prevStart=new Date(today.getFullYear(),today.getMonth()-1,1), prevLast=new Date(today.getFullYear(),today.getMonth(),0);
    var prevEnd=new Date(prevStart.getFullYear(),prevStart.getMonth(),Math.min(today.getDate(),prevLast.getDate()));
    try {
      var rows=await Promise.allSettled([
        reportsAllowed?query(window.sb.rpc('smyl_executive_dashboard',{p_from:ymd(start),p_to:ymd(today),p_branch_id:branchId})):Promise.resolve(null),
        reportsAllowed?query(window.sb.rpc('smyl_executive_dashboard',{p_from:ymd(prevStart),p_to:ymd(prevEnd),p_branch_id:branchId})):Promise.resolve(null),
        patientsAllowed?countRows(onBranch(window.sb.from('camila_pacientes').select('id',{count:'exact',head:true}).eq('tenant_id',state.tenant||window.tenantId),branchId).gte('created_at',start.toISOString())):Promise.resolve(null),
        patientsAllowed?countRows(onBranch(window.sb.from('camila_pacientes').select('id',{count:'exact',head:true}).eq('tenant_id',state.tenant||window.tenantId),branchId).gte('created_at',prevStart.toISOString()).lt('created_at',new Date(prevEnd.getFullYear(),prevEnd.getMonth(),prevEnd.getDate()+1).toISOString())):Promise.resolve(null)
      ]);
      var cur=rows[0].status==='fulfilled'?rows[0].value:null, prev=rows[1].status==='fulfilled'?rows[1].value:null;
      var m=cur&&cur.metrics||null, pm=prev&&prev.metrics||null;
      var newPatients=rows[2].status==='fulfilled'?rows[2].value:null;
      var partial=rows[0].status==='rejected'||rows[2].status==='rejected';
      state.monthError=partial&&!m&&newPatients==null;
      if(!m&&newPatients==null){state.month=null;}
      else {
        var closed=m?Number(m.completed||0)+Number(m.no_show||0):0;
        state.month={
          finance:Boolean(m&&m.collected!=null&&(!cur.capabilities||cur.capabilities.finance!==false)),
          patients:patientsAllowed,
          partial:partial,
          daily:cur&&Array.isArray(cur.daily)?cur.daily:[],
          collected:m&&m.collected!=null?Number(m.collected):null, prevCollected:pm&&pm.collected!=null?Number(pm.collected):null,
          outstanding:m&&m.outstanding!=null?Number(m.outstanding):null,
          newPatients:newPatients, prevNewPatients:rows[3].status==='fulfilled'?rows[3].value:null,
          attendance:m&&m.attendance_rate!=null&&closed>0?Number(m.attendance_rate):null, prevAttendance:pm&&pm.attendance_rate!=null&&Number(pm.completed||0)+Number(pm.no_show||0)>0?Number(pm.attendance_rate):null,
          attended:m?Number(m.completed||0):0, closed:closed
        };
      }
      state.monthAt=Date.now();
    } catch(_) { state.month=null; state.monthError=true; }
    finally { state.monthLoading=false; renderMonth(); }
  }

  function renderError() {
    var next=document.querySelector('[data-home-next]'), updated=document.querySelector('[data-home-updated]');
    if(next){
      next.innerHTML='<div class="daily-home-error" role="status"><strong>No se pudo cargar la jornada.</strong><button type="button">Reintentar</button></div>';
      next.querySelector('button').onclick=function(){load(true);};
    }
    if(updated)updated.textContent=navigator.onLine===false?'Sin conexión · Agenda sin actualizar':'Agenda sin actualizar';
    applyAccess(); renderMetrics(); renderPriorities(); if(can('messages.read'))loadChats(false); loadMonth(false);
  }

  function render() {
    if(state.error){renderError();return;}
    var tasks=resolvePriorityTasks();
    applyAccess(); renderMetrics(tasks); renderPriorities(tasks); renderNext(); if(can('messages.read'))loadChats(false); loadMonth(false);
    renderUpdated();
  }

  function renderUpdated() {
    var updated=document.querySelector('[data-home-updated]'); if(!updated)return;
    var time=state.loadedAt?fmtTime(state.loadedAt):'';
    var label=can('schedule.read')?'Agenda':'Resumen';
    updated.textContent=navigator.onLine===false?'Sin conexión'+(time?' · Última consulta '+time:''):state.error?label+' sin actualizar':time?label+(label==='Agenda'?' actualizada':' actualizado')+' a las '+time:'Actualizando resumen…';
  }

  function homeVisible() {
    var page=document.getElementById('p-dashboard');
    return Boolean(page&&page.classList.contains('activa')&&document.visibilityState!=='hidden');
  }

  function requestRefresh() {
    dirty=true;
    window.clearTimeout(refreshTimer);
    if(!homeVisible()||navigator.onLine===false){renderUpdated();return;}
    refreshTimer=window.setTimeout(function(){
      if(state.loading){state.refreshPending=true;return;}
      dirty=false; state.monthAt=0; state.chatsAt=0; load(true);
    },200);
  }

  // Solo los nombres que hacen falta hoy (por lotes): no depende de cuántos pacientes tenga la clínica.
  async function namesFor(tenant,ids) {
    var unique=Array.from(new Set(ids.filter(Boolean))), out=[];
    for(var i=0;i<unique.length;i+=100)out=out.concat(await query(window.sb.from('camila_pacientes').select('id,nombre,apellido').eq('tenant_id',tenant).in('id',unique.slice(i,i+100))));
    return out;
  }

  async function load(force) {
    if(!window.tenantId||!window.sb||state.loading||(state.loaded&&state.tenant===window.tenantId&&!force))return;
    var home=document.getElementById('smyl-daily-home'); if(home)refreshHeading(home);
    state.loading=true; state.error=''; state.tenant=window.tenantId; if(!state.loaded)renderLoading();
    var start=startDay(new Date()), end=new Date(start); end.setDate(end.getDate()+1);
    try {
      if(!state.access||state.accessTenant!==state.tenant)await loadAccess();
      var rows=await Promise.all([
        can('schedule.read')?query(window.sb.from('smyl_appointments').select('id,patient_id,service_id,branch_id,professional_id,starts_at,ends_at,status').eq('tenant_id',state.tenant).gte('starts_at',iso(start)).lt('starts_at',iso(end)).order('starts_at')):Promise.resolve([]),
        can('schedule.manage')?query(window.sb.from('smyl_appointment_requests').select('id,patient_id,requested_start,status').eq('tenant_id',state.tenant).eq('status','pending').order('created_at')):Promise.resolve([]),
        can('schedule.read')?query(window.sb.from('smyl_services').select('id,name').eq('tenant_id',state.tenant).eq('active',true).order('name')):Promise.resolve([])
      ]);
      state.appointments=rows[0]||[]; state.requests=rows[1]||[]; state.services=rows[2]||[];
      state.patients=await namesFor(state.tenant,state.appointments.concat(state.requests).map(function(r){return r.patient_id;}));
      state.loaded=true; state.loadedAt=Date.now(); state.loadedDay=ymd(start);
      if(window.SmylLanaAttention&&typeof window.SmylLanaAttention.getSummary==='function')state.messages=window.SmylLanaAttention.getSummary();
      render();
    } catch(error) { state.error=(error&&error.message)||'Revisa tu conexión e intenta nuevamente.'; renderError(); }
    finally { state.loading=false; if(state.refreshPending){state.refreshPending=false;requestRefresh();} }
  }

  function init() {
    build();
    window.addEventListener('smyl:inbox-access',function(){state.chatsVersion++;state.chatsLoading=false;state.chatsError=false;state.chats=null;state.chatsAt=0;state.messages=null;applyAccess();if(state.loaded||state.error){renderChats();renderMetrics();if(can('messages.read'))loadChats(true);}});
    window.addEventListener('smyl:inbox-removed',function(event){if(state.chats){state.chats=state.chats.filter(function(item){return item.id!==event.detail.id;});renderChats();}});
    window.addEventListener('smyl:attention-updated',function(event){state.messages=event.detail||null;if(state.loaded||state.error){var tasks=resolvePriorityTasks();renderMetrics(tasks);renderPriorities(tasks);loadChats(false);}});
    window.addEventListener('smyl:task-center-updated',function(event){state.tasks=event.detail&&Array.isArray(event.detail.items)?event.detail.items:null;if(state.loaded||state.error){var tasks=resolvePriorityTasks();renderMetrics(tasks);renderPriorities(tasks);}});
    window.addEventListener('smyl:appointments-changed',requestRefresh);
    window.addEventListener('online',requestRefresh);
    window.addEventListener('offline',renderUpdated);
    document.addEventListener('visibilitychange',function(){
      if(!homeVisible())return;
      if(dirty||Date.now()-state.loadedAt>30000||state.loadedDay!==ymd(new Date()))requestRefresh();
      else {refreshHeading(document.getElementById('smyl-daily-home'));renderUpdated();}
    });
    window.setInterval(function(){
      if(!homeVisible())return;
      if(state.loadedDay!==ymd(new Date())){requestRefresh();return;}
      if(!state.error&&state.loaded){refreshHeading(document.getElementById('smyl-daily-home'));renderMetrics();renderNext();renderPriorities();renderUpdated();}
    },60000);
    var previous=window.ir;
    window.ir=function(routeName){var result=typeof previous==='function'?previous(routeName):undefined;if(routeName==='dashboard'){state.monthAt=0;state.chatsAt=0;dirty=false;load(true);}return result;};
    var originalDashboard=window.cargarDashboard;
    if(typeof originalDashboard==='function')window.cargarDashboard=async function(){var result=await originalDashboard.apply(this,arguments);await load(false);return result;};
    if(window.tenantId)load(false);
  }

  window.SmylDailyHome=Object.freeze({reload:function(){state.loaded=false;return load(true);}});
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
