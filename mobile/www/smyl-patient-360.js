/* SMYL · Etapa 3: Ficha clínica 360 sobre los módulos clínicos existentes. */
(function(){
  'use strict';
  var H=window.SmylHistoryModel;
  if(!H){console.error('SMYL: falta smyl-history-model.js antes de smyl-patient-360.js');return;}
  var arr=H.arr,csv=H.csv,historyDate=H.date,defaultHistory=H.defaultHistory,historyRecords=H.records,historySeverity=H.severityLabel,historyConditionStatus=H.conditionStatusLabel,
    allergySummary=H.summaries.allergy,conditionSummary=H.summaries.condition,medicationSummary=H.summaries.medication,surgerySummary=H.summaries.surgery,
    historyStatus=H.status,historyStatusText=H.statusText,historyNeedsDetail=H.needsDetail,historyStatusReviewed=H.reviewed,historyMissing=H.missing,
    historyPendingLabels=H.pendingLabels,historyCoverage=H.coverage,conciseHistoryValue=H.conciseValue;
  var NOTE_TYPES={initial:'Nota inicial',progress:'Evolución',procedure:'Procedimiento',postoperative:'Postoperatorio',emergency:'Urgencia',consultation:'Interconsulta'};
  var FILE_TYPES={clinical_photo:'Fotografía clínica',radiograph:'Radiografía',laboratory:'Laboratorio',consent:'Consentimiento',referral:'Referencia',prescription:'Receta',other:'Otro'};
  var state=null, sequence=0;
  function n(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;}
  function sk(k,o){return window.SmylSkeleton?window.SmylSkeleton.html(k,o):'<p>'+((o&&o.label)||'Cargando')+'…</p>';}
  function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];});}
  async function q(builder){var r=await(typeof window.sbTimeout==='function'?window.sbTimeout(builder):builder);if(r&&r.error)throw r.error;return r?r.data:null;}
  async function rpc(name,args){return q(window.sb.rpc(name,args));}
  function msg(e){var m=String(e&&(e.message||e.error_description||e.error)||'No se pudo completar la operación.');if(/40001|otra sesión/i.test(m))return 'La ficha cambió en otra sesión. Actualiza antes de continuar.';if(/42501|permiso|row-level/i.test(m))return 'Tu rol no permite realizar esta acción.';return m.replace(/^Error:\s*/i,'');}
  function current(s){return s&&state===s&&s.token===sequence&&window.tenantId===s.tenant&&window.pacienteActual&&window.pacienteActual.id===s.patient&&s.root.isConnected;}
  function notify(s,text,tone){if(!current(s))return;s.feedback.innerHTML=text?'<div class="p360-notice" data-tone="'+esc(tone||'info')+'" role="'+(tone==='error'?'alert':'status')+'">'+esc(text)+'</div>':'';if(text&&s.feedback.scrollIntoView)s.feedback.scrollIntoView({block:'nearest'});}
  function date(v,withTime){if(!v)return 'Sin fecha';return new Intl.DateTimeFormat('es-MX',withTime?{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'}:{day:'numeric',month:'short',year:'numeric'}).format(new Date(v));}
  function historyDateMax(type){var now=new Date(),value=now.getFullYear()+'-'+String(now.getMonth()+1).padStart(2,'0');return type==='month'?value:value+'-'+String(now.getDate()).padStart(2,'0');}
  function calculatePermissions(s){var owner=window.miRolEquipo==='dueño';var ids=new Set(s.memberRoles.filter(function(x){return x.user_id===s.actor;}).map(function(x){return x.role_id;}));var perms=new Set(s.rolePermissions.filter(function(x){return ids.has(x.role_id);}).map(function(x){return x.permission_key;}));s.canRead=owner||perms.has('clinical.read');s.canWrite=owner||perms.has('clinical.write');s.canApprove=owner||perms.has('clinical.approve');s.canFinanceRead=owner||perms.has('finance.read');s.canFinanceManage=owner||perms.has('finance.manage');s.canInventoryManage=owner||perms.has('inventory.manage');s.canInventoryConsume=owner||perms.has('inventory.manage')||perms.has('inventory.consume');}
  function chipList(values,empty){return values.length?values.map(function(x){return '<span>'+esc(x)+'</span>';}).join(''):'<small>'+esc(empty)+'</small>';}
  function upcomingAppointment(s){return s.appointments.filter(function(a){return a.status!=='cancelled'&&new Date(a.starts_at).getTime()>=Date.now();}).sort(function(a,b){return new Date(a.starts_at)-new Date(b.starts_at);})[0]||null;}
  function priority(s,d){var missing=historyMissing(d),draft=s.notes.find(function(x){return x.status==='draft';});if(missing.length)return {label:'Completar historia clínica',copy:'Confirma '+missing.slice(0,2).join(' y ')+(missing.length>2?' y '+(missing.length-2)+' dato'+(missing.length===3?'':'s')+' más.':'.'),action:'history',cta:'Completar historia'};if(draft)return {label:'Continuar evolución en borrador',copy:'Hay una nota pendiente de revisión antes de firmarla.',action:'notes',cta:'Abrir borrador'};if(!upcomingAppointment(s))return {label:'Agendar seguimiento',copy:'No hay una próxima cita registrada para este paciente.',action:'appointment',cta:'Agendar cita'};return {label:'Preparar próxima atención',copy:'Revisa el resumen antes de la cita del '+date(upcomingAppointment(s).starts_at)+'.',action:'assistant',cta:'Preparar atención'};}
  function runPriority(s,action){if(action==='notes'&&s.canWrite)return showSection(s,'visits');if(action==='history'||action==='notes'||action==='files')return showSection(s,action);if(action==='appointment'){if(window.SmylSchedule&&window.SmylSchedule.forPatient)return window.SmylSchedule.forPatient(s.patient);if(window.SmylCareTasks&&window.SmylCareTasks.open)return window.SmylCareTasks.open('appointment',s.patient);return window.ir('agenda');}if(action==='assistant')openAssistant(s);}
  function assistantModel(s){var d=Object.assign(defaultHistory(),s.history?s.history.document:{}),alerts=arr(d.alerts).concat(H.recordsOf(d,'allergy').map(function(x){return 'Alergia: '+x.substance;})),missing=historyMissing(d),next=upcomingAppointment(s),lastNote=s.notes[0],items=[];items.push(alerts.length?alerts.length+' alerta'+(alerts.length===1?' clínica visible':'s clínicas visibles'):'No hay alertas registradas');items.push(s.notes.length?s.notes.length+' evolución'+(s.notes.length===1?'':'es')+' en el expediente':'Aún no hay evoluciones clínicas');items.push(next?'Próxima cita: '+date(next.starts_at,true):'Sin próxima cita registrada');return {items:items,missing:missing,next:priority(s,d),last:lastNote?noteTitle(lastNote)+' · '+date(lastNote.created_at):'Sin nota clínica reciente'};}
  function openAssistant(s){var model=assistantModel(s),dlg=dialog(s,'<div class="p360-assistant"><div class="p360-assistant-head"><span aria-hidden="true">✦</span><div><small>ASISTENTE DE FICHA</small><h2>Resumen previo a la atención</h2><p>Organiza la información existente para reducir la revisión manual.</p></div></div><div class="p360-assistant-grid"><section><h3>En un vistazo</h3><ul>'+model.items.map(function(x){return '<li>'+esc(x)+'</li>';}).join('')+'</ul><p class="p360-assistant-last"><strong>Último registro</strong>'+esc(model.last)+'</p></section><section><h3>Por confirmar</h3>'+(model.missing.length?'<p>'+esc(model.missing.join(', '))+'.</p>':'<p>La historia clínica tiene sus campos esenciales registrados.</p>')+'<h3>Siguiente paso sugerido</h3><p>'+esc(model.next.label)+'. '+esc(model.next.copy)+'</p></section></div><aside><strong>Apoyo, no diagnóstico.</strong> Esta ayuda ordena datos del expediente; no decide tratamientos, no modifica registros y requiere revisión profesional.</aside><div class="p360-actions"><button type="button" class="btn btn-secondary" data-close>Cerrar</button><button type="button" class="btn btn-primary" data-assistant-next>Continuar con el siguiente paso</button></div></div>');dlg.querySelector('[data-assistant-next]').onclick=function(){s.dialog.close();runPriority(s,model.next.action==='assistant'?'notes':model.next.action);};}
  /* Un solo nombre por estado de cita, el mismo que usa la Agenda (smyl-schedule.js). Nunca se muestra el código en inglés. */
  function appointmentStatus(value){return VISIT_STATUS[value]||'Registrada';}
  function noteStatus(value){return value==='signed'?'Firmada':value==='draft'?'Borrador':String(value||'Registrada');}
  function fileStatus(value){return value==='active'?'Disponible':value==='archived'?'Archivado':String(value||'Registrado');}
  function timelineStatus(item){var labels={documented:'Actualizado',reviewed:'Revisado',updated:'Actualizado',draft:'Borrador',approved:'Aprobada',presented:'Presentada',accepted:'Aceptada',declined:'No aceptada',changes_requested:'Requiere cambios',open:'Pendiente de cobro',voided:'Cancelado',paid:'Pagado',refunded:'Reembolsado',issued:'Emitido',submitted:'Enviado',rejected:'Rechazado',cancelled:'Cancelado',linked:'Vinculada',pending_review:'Por revisar',dismissed:'Descartado',registered:'Registrada',signed:'Firmado'};if(item.event_type==='appointment')return appointmentStatus(item.status);if(item.event_type==='clinical_note')return noteStatus(item.status);if(item.event_type==='file')return fileStatus(item.status);return labels[item.status]||String(item.status||'Registrado').replace(/_/g,' ');}
  function timelineGroup(item){var type=item.event_type||'';if(type==='appointment')return 'appointments';if(type==='file')return 'files';if(type==='proposal'||type==='proposal_event')return 'proposals';if(type==='cfdi'||type.indexOf('finance_')===0)return 'finance';if(type.indexOf('conversation_')===0)return 'messages';return 'clinical';}
  function timelineKind(item){var labels={appointment:'Atención',clinical_note:'Evolución',file:'Archivo',dental_record:'Odontograma',photo_review:'Fotografías',radiograph_review:'Radiografía',radiograph_source:'Radiografía',radiograph_report:'Informe radiográfico',clinical_plan:'Plan de tratamiento',proposal:'Cotización',proposal_event:'Cotización',finance_charge:'Administrativo',finance_charge_voided:'Administrativo',finance_payment:'Administrativo',finance_refund:'Administrativo',finance_receipt:'Administrativo',cfdi:'Facturación',conversation_link:'Conversación',conversation_file:'Conversación'};return labels[item.event_type]||'Actividad';}
  function latestPastAppointment(s){var now=Date.now();return s.appointments.filter(function(row){return row.status!=='cancelled'&&(row.status==='completed'||new Date(row.starts_at).getTime()<now);}).sort(function(a,b){return new Date(b.starts_at)-new Date(a.starts_at);})[0]||null;}
  function timelineHtml(s){var rows=s.timeline,visible=s.timelineExpanded?rows:rows.slice(0,3);if(!visible.length)return '<p class="p360-empty">Aún no hay actividad registrada.</p>';return visible.map(function(item){return '<button type="button" class="p360-timeline-row" data-timeline-type="'+esc(item.event_type)+'" data-timeline-id="'+esc(item.reference_id||'')+'"><i data-type="'+esc(item.event_type)+'" aria-hidden="true"></i><span><small>'+esc(timelineKind(item))+'</small><strong>'+esc(item.title)+'</strong><em>'+date(item.event_at,true)+' · '+esc(timelineStatus(item))+'</em></span><b aria-hidden="true">→</b></button>';}).join('')+(rows.length>3?'<button type="button" class="p360-timeline-more" data-timeline-more>'+(s.timelineExpanded?'Mostrar menos':'Ver toda la actividad')+'</button>':'');}
  function openTimelineItem(s,type,id){if(type==='appointment')return showSection(s,'appointments');if(type==='clinical_note')return showSection(s,'notes');if(type==='file'){if(id&&s.files.some(function(file){return file.id===id;}))return openStoredFile(s,id);return showSection(s,'files');}if(['dental_record','photo_review','radiograph_review','radiograph_source','radiograph_report','clinical_plan','proposal','proposal_event'].includes(type))return showSection(s,'treatment');if(type==='cfdi'||type.indexOf('finance_')===0)return showSection(s,'billing');if(type.indexOf('conversation_')===0&&typeof window.ir==='function')return window.ir('inbox');return showSection(s,'overview');}
  function bindOverview(s){
    var priorityButton=s.overview.querySelector('[data-p360-priority]');if(priorityButton)priorityButton.onclick=function(e){runPriority(s,e.currentTarget.dataset.p360Priority);};
    s.overview.querySelectorAll('[data-p360-domain]').forEach(function(button){button.onclick=function(){showSection(s,button.dataset.p360Domain);};});
    s.overview.querySelectorAll('[data-p360-go]').forEach(function(button){button.onclick=function(){showSection(s,button.dataset.p360Go);};});
    s.overview.querySelectorAll('[data-timeline-type]').forEach(function(button){button.onclick=function(){openTimelineItem(s,button.dataset.timelineType,button.dataset.timelineId);};});
    bindVisitsAndFiles(s);
    var more=s.overview.querySelector('[data-timeline-more]');if(more)more.onclick=function(){s.timelineExpanded=!s.timelineExpanded;renderOverview(s);};
  }
  // Resumen: una sola lista de citas (con «Material utilizado» por cita) y una sola sección de imágenes y estudios (subir, abrir, archivar).
  function bindVisitsAndFiles(s){
    var vm=s.overview.querySelector('[data-p360-visits-more]');if(vm)vm.onclick=function(){s.visitsExpanded=!s.visitsExpanded;renderOverview(s);var sec=s.overview.querySelector('[aria-labelledby="p360-visits-title"]');var nb=s.overview.querySelector('[data-p360-visits-more]');if(nb)nb.focus({preventScroll:true});else if(sec&&sec.scrollIntoView)sec.scrollIntoView({block:'nearest'});};
    var ag=s.overview.querySelector('[data-open-agenda]');if(ag)ag.onclick=function(){window.ir('agenda');};
    s.overview.querySelectorAll('[data-materials]').forEach(function(button){button.onclick=function(){var appointment=s.appointments.find(function(a){return a.id===button.dataset.materials;}),service=appointment&&s.services.find(function(x){return x.id===appointment.service_id;});if(!appointment)return;if(!window.SmylInventory||!window.SmylInventory.openConsumption){notify(s,'El módulo de inventario todavía está cargando.','info');return;}window.SmylInventory.openConsumption({patientId:s.patient,appointmentId:appointment.id,serviceId:appointment.service_id||'',professionalId:appointment.professional_id||'',reason:'Material utilizado · '+(service?service.name:'atención dental')});};});
    var up=s.overview.querySelector('[data-upload]');if(up)up.onclick=function(){var ev=window.SmylEvidenceCenterIntegration;try{if(ev&&typeof ev.openAdd==='function'&&ev.openAdd()===true)return;}catch(e){}openFile(s);};
    s.overview.querySelectorAll('[data-open-file]').forEach(function(b){b.onclick=function(){openStoredFile(s,b.dataset.openFile);};});
    s.overview.querySelectorAll('[data-archive-file]').forEach(function(b){b.onclick=function(){archiveFile(s,b.dataset.archiveFile);};});
  }
  // Contexto del paciente (Resumen): saldo, próxima cita, última visita y el recorrido de sus citas. Todo sale de lo que la ficha ya
  // carga (citas, cuenta de Cobros); el saldo solo lo ve quien tiene acceso a Cobros y las citas, quien puede leer el expediente.
  var VISIT_STATUS={confirmed:'Confirmada',arrived:'Ya llegó',in_progress:'En consulta',completed:'Terminada',no_show:'No vino',cancelled:'Cancelada',scheduled:'Agendada',pending:'Pendiente',checked_in:'Ya llegó',rescheduled:'Cambio de horario'};
  function apptWhen(v){var d=new Date(v);if(!v||isNaN(d.getTime()))return 'Sin fecha';return new Intl.DateTimeFormat('es-MX',{weekday:'short',day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}).format(d);}
  function apptService(s,a){var x=(s.services||[]).find(function(row){return row.id===a.service_id;});return x?x.name:'Cita dental';}
  function apptWho(s,a){var pro=(s.professionals||[]).find(function(row){return row.id===a.professional_id;}),branch=(s.branches||[]).length>1?(s.branches||[]).find(function(row){return row.id===a.branch_id;}):null;return [pro?pro.display_name:'',branch?branch.name:''].filter(Boolean).join(' · ');}
  function upcomingAppointments(s){var now=Date.now();return s.appointments.filter(function(a){return ['cancelled','no_show','completed'].indexOf(a.status)<0&&new Date(a.starts_at).getTime()>=now;}).sort(function(a,b){return new Date(a.starts_at)-new Date(b.starts_at);});}
  function pastAppointments(s){var now=Date.now();return s.appointments.filter(function(a){return ['cancelled','no_show','completed'].indexOf(a.status)>=0||new Date(a.starts_at).getTime()<now;}).sort(function(a,b){return new Date(b.starts_at)-new Date(a.starts_at);});}
  function pluralize(n,one,many){return n+' '+(n===1?one:many);}
  function balanceCard(s){
    if(!s.canFinanceRead)return '';
    var F=window.SmylFinance,a=s.account,body,due=false;
    if(s.accountError)body='<strong class="p360-ctx-value">No disponible</strong><small>No se pudo consultar la cuenta. Ábrela en Cobros.</small>';
    else if(!a)body=sk('text',{lines:2,label:'Consultando saldo'});
    else{due=a.due>0;var tone=a.overdueCount>0?'overdue':due?'due':'ok',status=due?money(a.due)+' por cobrar':a.credit>0?money(a.credit)+' a favor':a.chargeCount?'Al corriente':'Sin cargos';
      body='<strong class="p360-ctx-value" data-tone="'+tone+'">'+esc(status)+'</strong><small>'+(a.overdueCount>0?esc(pluralize(a.overdueCount,'cargo vencido','cargos vencidos'))+' ('+esc(money(a.overdueAmount))+')':a.chargeCount?esc(pluralize(a.chargeCount,'cargo registrado','cargos registrados')):'Todavía no tiene cargos')+'</small>';}
    return '<article class="p360-card p360-context-card" data-context="balance"><span class="p360-ctx-label">SALDO</span>'+body+(F&&typeof F.account==='function'&&a?'<button type="button" class="p360-ctx-action" data-p360-ctx-account>'+(due?'Cobrar':'Abrir cuenta')+'</button>':'')+'</article>';
  }
  function nextCard(s){
    var list=upcomingAppointments(s),next=list[0];
    if(!next)return '<article class="p360-card p360-context-card" data-context="next"><span class="p360-ctx-label">PRÓXIMA CITA</span><strong class="p360-ctx-value">Sin cita próxima</strong><small>No tiene nada agendado.</small><button type="button" class="p360-ctx-action" data-p360-ctx-schedule>Agendar cita</button></article>';
    return '<article class="p360-card p360-context-card" data-context="next"><span class="p360-ctx-label">PRÓXIMA CITA</span><strong class="p360-ctx-value">'+esc(apptWhen(next.starts_at))+'</strong><small>'+esc([apptService(s,next),apptWho(s,next)].filter(Boolean).join(' · '))+'</small><span class="p360-visit-status" data-status="'+esc(next.status)+'">'+esc(appointmentStatus(next.status))+'</span>'+(list.length>1?'<small class="p360-ctx-more">'+esc('y '+pluralize(list.length-1,'cita más','citas más'))+'</small>':'')+'<button type="button" class="p360-ctx-action" data-p360-ctx-schedule>Agendar cita</button></article>';
  }
  function lastVisitCard(s){
    var past=pastAppointments(s),done=past.filter(function(a){return a.status==='completed';}),missed=past.filter(function(a){return a.status==='no_show';}).length,last=done[0];
    return '<article class="p360-card p360-context-card" data-context="last"><span class="p360-ctx-label">ÚLTIMA VISITA</span><strong class="p360-ctx-value">'+(last?esc(date(last.starts_at)):'Sin visitas')+'</strong><small>'+(last?esc([apptService(s,last),apptWho(s,last)].filter(Boolean).join(' · ')):'Aún no tiene visitas terminadas.')+'</small>'+(done.length||missed?'<small class="p360-ctx-more">'+esc(pluralize(done.length,'visita terminada','visitas terminadas')+(missed?' · '+pluralize(missed,'inasistencia','inasistencias'):''))+'</small>':'')+'</article>';
  }
  // Todo vacío (sin cargos, sin cita próxima, sin visitas): una sola línea en vez de tres tarjetas casi iguales. Si falta saldo por cargar o falla, se muestran las tarjetas.
  function contextEmpty(s){var a=s.account;if(s.canFinanceRead&&(s.accountError||!a||a.due>0||a.credit>0||a.chargeCount>0))return false;return !upcomingAppointments(s).length&&!pastAppointments(s).filter(function(x){return x.status==='completed'||x.status==='no_show';}).length;}
  function compactContext(s){
    var showAccount=s.canFinanceRead&&!!s.account&&!!window.SmylFinance&&typeof window.SmylFinance.account==='function';
    return '<div class="p360-context-compact" data-context="compact"><p>'+(s.canFinanceRead?'Sin cargos · ':'')+'Sin cita próxima · Primera visita</p><span class="p360-context-compact-actions">'+(showAccount?'<button type="button" class="p360-ctx-action" data-p360-ctx-account>Abrir cuenta</button>':'')+'<button type="button" class="p360-ctx-action" data-p360-ctx-schedule>Agendar cita</button></span></div>';
  }
  function contextHtml(s){
    var cards=contextEmpty(s)?compactContext(s):'<div class="p360-context-grid">'+balanceCard(s)+nextCard(s)+lastVisitCard(s)+'</div>';
    return '<section class="p360-summary-section p360-context" aria-labelledby="p360-context-title"><h2 class="p360-summary-title" id="p360-context-title">Contexto del paciente</h2>'+cards+'</section>';
  }
  function visitRow(s,a,past){var canConsume=s.canInventoryManage&&['in_progress','completed'].indexOf(a.status)>=0;return '<li data-status="'+esc(a.status)+'"><time>'+esc(past?date(a.starts_at):apptWhen(a.starts_at))+'</time><div><strong>'+esc(apptService(s,a))+'</strong><small>'+esc(apptWho(s,a)||'Sin profesional asignado')+'</small></div><div class="p360-appointment-actions"><span class="p360-visit-status" data-status="'+esc(a.status)+'">'+esc(appointmentStatus(a.status))+'</span>'+(canConsume?'<button type="button" data-materials="'+esc(a.id)+'">Material utilizado</button>':'')+'</div></li>';}
  // Imágenes y estudios y Diseño de sonrisa ya no son pestañas: el resumen los muestra y lleva a donde viven («Consulta» y «Tratamiento»).
  function studiesHtml(s){
    var files=(s.files||[]).slice().sort(function(a,b){return String(b.created_at||'').localeCompare(String(a.created_at||''));});
    var body=files.length
      ? '<div class="p360-file-grid">'+files.map(function(f){return '<article><div><span>'+esc(FILE_TYPES[f.category]||'Archivo')+'</span><strong>'+esc(f.display_name)+'</strong><small>'+date(f.created_at,true)+' · '+Math.max(1,Math.round(f.size_bytes/1024))+' KB</small></div><div><button type="button" data-open-file="'+esc(f.id)+'">Abrir</button>'+(s.canWrite?'<button type="button" data-archive-file="'+esc(f.id)+'">Archivar</button>':'')+'</div></article>';}).join('')+'</div>'
      : '<p class="p360-empty">Todavía no hay imágenes ni estudios.</p>';
    return '<section class="p360-summary-section" data-p360-studies aria-labelledby="p360-studies-title"><div class="p360-summary-heading"><div><h2 class="p360-summary-title" id="p360-studies-title">Imágenes y estudios</h2><p>Radiografías, fotografías y documentos del paciente · JPG, PNG, WebP o PDF · máximo 20 MB. Agrega fotografías clínicas desde Evidencia o Fotografías guiadas: es la misma pantalla de evidencia, y radiografías y fotografías se revisan en Tratamiento → Diagnóstico.</p></div><span class="p360-studies-links">'+(s.canWrite?'<button class="btn btn-primary" type="button" data-upload>Agregar evidencia</button>':'')+'<button type="button" class="p360-ctx-link" data-p360-go="files">Abrir imágenes y estudios</button><button type="button" class="p360-ctx-link" data-p360-go="smile">Diseño de sonrisa</button></span></div><article class="p360-card p360-studies-card">'+body+'</article></section>';
  }
  function visitsHtml(s){
    var up=upcomingAppointments(s),past=pastAppointments(s),all=!!s.visitsExpanded;
    function column(title,rows,total,empty,isPast){return '<article class="p360-card p360-visits-card"><h3>'+esc(title)+' <em>'+total+'</em></h3>'+(rows.length?'<ul>'+rows.map(function(a){return visitRow(s,a,isPast);}).join('')+'</ul>':'<p class="p360-empty">'+esc(empty)+'</p>')+'</article>';}
    return '<section class="p360-summary-section" aria-labelledby="p360-visits-title"><div class="p360-summary-heading"><div><h2 class="p360-summary-title" id="p360-visits-title">Citas y visitas</h2><p>Lo que viene y lo que ya pasó</p></div>'+'<span class="p360-studies-links">'+(up.length>4||past.length>6?'<button type="button" class="p360-ctx-link" data-p360-visits-more aria-expanded="'+all+'">'+(all?'Ver menos':'Ver todas')+'</button>':'')+'<button type="button" class="p360-ctx-link" data-open-agenda>Abrir agenda</button></span></div><div class="p360-visits-grid">'+column('Próximas',all?up:up.slice(0,4),up.length,'No hay citas por venir.',false)+column('Anteriores',all?past:past.slice(0,6),past.length,'Todavía no tiene citas anteriores.',true)+'</div></section>';
  }
  function bindContext(s){
    var account=s.overview.querySelector('[data-p360-ctx-account]');if(account)account.onclick=function(){if(window.SmylFinance&&typeof window.SmylFinance.account==='function')window.SmylFinance.account(s.patient);};
    var schedule=s.overview.querySelector('[data-p360-ctx-schedule]');if(schedule)schedule.onclick=function(){if(window.SmylCareTasks&&typeof window.SmylCareTasks.open==='function')window.SmylCareTasks.open('appointment',s.patient);else if(typeof window.ir==='function')window.ir('agenda');};
  }
  function renderSafety(s){var host=s.root.querySelector('[data-p360-safety]');if(!host)return;if(!s.canRead){host.hidden=true;host.replaceChildren();return;}var b=H.safetyBand((s.history&&s.history.document)||{}),line=function(cls,txt){var x=document.createElement('span');x.className=cls;x.textContent=txt;return x;};host.dataset.tone=b.tone;host.replaceChildren(line('p360-safety-allergy',b.allergyText));b.alerts.forEach(function(a){host.append(line('p360-safety-alert','Alerta médica: '+a));});if(b.mentalText){var ml=line('p360-safety-alert',b.mentalText);ml.dataset.safetyMental='';host.append(ml);}if(!b.confirmed&&s.canWrite){var go=document.createElement('button');go.type='button';go.className='p360-safety-action';go.dataset.confirmAllergies='';go.textContent='Confirmar en Historia clínica';go.onclick=function(){showSection(s,'history');};host.append(go);}else{var rv=document.createElement('button');rv.type='button';rv.className='p360-safety-action p360-safety-review';rv.dataset.p360SafetyReview='';rv.textContent='Revisar en Historia clínica';rv.onclick=function(){showSection(s,'history');};host.append(rv);}host.hidden=false;applySafetyVisibility(s);}
  function renderOverview(s){renderSafety(s);
    var d=Object.assign(defaultHistory(),s.history?s.history.document:{}),alerts=arr(d.alerts),band=H.safetyBand(d),allergyInBand=!!s.canRead&&band.confirmed,next=priority(s,d),lastAppointment=latestPastAppointment(s),lastAppointmentText=lastAppointment?date(lastAppointment.starts_at):'Sin citas registradas';
    s.overview.innerHTML=(alerts.length?'<section class="p360-alerts" aria-label="Alerta clínica"><span class="p360-alert-icon" aria-hidden="true">!</span><div class="p360-alert-copy"><strong>Alerta clínica</strong><div>'+chipList(alerts,'')+'</div></div><button type="button" data-p360-go="history">Revisar</button></section>':'')+
      contextHtml(s)+
      '<section class="p360-summary-section" aria-labelledby="p360-today-title"><h2 class="p360-summary-title" id="p360-today-title">Hoy</h2><div class="p360-today-grid"><article class="p360-priority"><div><span>SIGUIENTE PASO</span><h2>'+esc(next.label)+'</h2><p>'+esc(next.copy)+'</p></div><div class="p360-priority-actions"><button type="button" class="btn btn-primary" data-p360-priority="'+esc(next.action)+'">'+esc(next.cta)+'</button></div></article><article class="p360-card p360-health-card"><div class="p360-section-head"><div><h2>Datos clave</h2></div><button type="button" data-p360-go="history">Ver historia</button></div><dl>'+(allergyInBand?'':'<div><dt>Alergias</dt><dd>'+esc(band.allergies.length?band.allergies.map(function(x){return x.name;}).join(', '):conciseHistoryValue(d,'allergies','allergies_status','Ninguna conocida'))+'</dd></div>')+'<div><dt>Condiciones</dt><dd>'+esc(conciseHistoryValue(d,'conditions','conditions_status','Ninguna registrada'))+'</dd></div><div><dt>Medicamentos</dt><dd>'+esc(conciseHistoryValue(d,'medications','medications_status','Ninguno registrado'))+'</dd></div><div><dt>Última cita</dt><dd>'+esc(lastAppointmentText)+'</dd></div></dl></article></div></section>'+
      visitsHtml(s)+studiesHtml(s)+
      '<section class="p360-summary-section" aria-labelledby="p360-activity-title"><div class="p360-summary-heading"><div><h2 class="p360-summary-title" id="p360-activity-title">Actividad reciente</h2><p>Últimos cambios del expediente</p></div></div><article class="p360-card p360-activity-card"><div class="p360-timeline">'+timelineHtml(s)+'</div></article></section>';
    bindOverview(s);bindContext(s);
  }
  function historyField(label,name,value,placeholder,wide,help){
    var id='p360-history-'+name;
    return '<label class="p360-history-field'+(wide?' wide':'')+'" for="'+esc(id)+'"><span>'+esc(label)+'</span><input id="'+esc(id)+'" name="'+esc(name)+'" value="'+esc(value||'')+'" placeholder="'+esc(placeholder||'')+'" autocomplete="off" maxlength="1000">'+(help?'<small>'+esc(help)+'</small>':'')+'</label>';
  }
  function historyTextarea(label,name,value,placeholder){
    var id='p360-history-'+name;
    return '<label class="p360-history-field wide" for="'+esc(id)+'"><span>'+esc(label)+'</span><textarea id="'+esc(id)+'" name="'+esc(name)+'" placeholder="'+esc(placeholder||'')+'" maxlength="4000">'+esc(value||'')+'</textarea></label>';
  }
  /* Salud mental: casillas rápidas + otra condición, y qué le ayuda en consulta (opcional). Los nombres de campo los lee H.buildDocument. */
  function historyMentalFields(d){
    var m=H.mentalOf(d),quick=H.MENTAL_HEALTH_OPTIONS,other=m.names.filter(function(n){return quick.indexOf(n)<0;});
    var boxes=quick.map(function(n,i){var id='p360-history-mental-'+i;return '<label class="p360-history-check" for="'+id+'"><input id="'+id+'" type="checkbox" name="mental_health_opt" value="'+esc(n)+'"'+(m.names.indexOf(n)>=0?' checked':'')+'><span>'+esc(n)+'</span></label>';}).join('');
    var comfort=H.COMFORT_OPTIONS.map(function(o,i){var id='p360-history-comfort-'+i;return '<label class="p360-history-check" for="'+id+'"><input id="'+id+'" type="checkbox" name="comfort_options" value="'+esc(o[0])+'"'+(arr(d.comfort_options).indexOf(o[0])>=0?' checked':'')+'><span>'+esc(o[1])+'</span></label>';}).join('');
    return '<fieldset class="p360-history-group"><legend>Condiciones de salud mental</legend>'+boxes+'</fieldset>'+historyField('Otra condición de salud mental','mental_health_other',other.join(', '),'Ej. trastorno de pánico',true,'Separa con comas si son varias.')+'<fieldset class="p360-history-group"><legend>¿Qué le ayuda a sentirse tranquilo(a) en consulta? (opcional)</legend>'+comfort+'</fieldset>'+historyField('Qué le ayuda o qué prefiere evitar','comfort_notes',d.comfort_notes,'Ej. no le gustan los ruidos fuertes',true,'Se mostrará en rojo junto a las alergias como recordatorio de cómo tratar al paciente.');
  }
  function historyDateField(label,name,value,type,help){
    type=type==='month'?'month':'date';var id='p360-history-'+name,helpId=id+'-help';
    return '<label class="p360-history-field p360-history-date" data-kind="date" for="'+esc(id)+'"><span>'+esc(label)+' <em>Opcional</em></span><input id="'+esc(id)+'" name="'+esc(name)+'" type="'+type+'" value="'+esc(value||'')+'" max="'+historyDateMax(type)+'" aria-describedby="'+esc(helpId)+'"><small id="'+esc(helpId)+'">'+esc(help||'Registra la fecha sólo si está confirmada.')+'</small></label>';
  }
  function historyRecordInput(label,name,value,placeholder,type,extra){
    type=type||'text';
    return '<label class="p360-history-field"><span>'+esc(label)+'</span><input name="'+esc(name)+'[]" type="'+esc(type)+'" value="'+esc(value||'')+'" placeholder="'+esc(placeholder||'')+'" autocomplete="off" maxlength="240"'+(type==='date'?' max="'+historyDateMax('date')+'"':'')+(extra||'')+'></label>';
  }
  function historyRecordSelect(label,name,value,options){
    return '<label class="p360-history-field"><span>'+esc(label)+'</span><select name="'+esc(name)+'[]">'+options.map(function(option){return '<option value="'+esc(option[0])+'"'+(value===option[0]?' selected':'')+'>'+esc(option[1])+'</option>';}).join('')+'</select></label>';
  }
  function historyRepeatEntry(kind,row,index){
    row=row||{};var number=String(index+1).padStart(2,'0'),fields='';
    if(kind==='allergy')fields=historyRecordInput('Sustancia o material',H.inputName('allergy','substance'),row.substance,'Ej. penicilina')+historyRecordInput('Reacción conocida',H.inputName('allergy','reaction'),row.reaction,'Ej. urticaria')+historyRecordSelect('Gravedad',H.inputName('allergy','severity'),row.severity,[['','Por confirmar'],['low','Baja'],['moderate','Moderada'],['high','Alta']]);
    if(kind==='condition')fields=historyRecordInput('Condición médica',H.inputName('condition','name'),row.name,'Ej. hipertensión')+historyRecordInput('Fecha del diagnóstico',H.inputName('condition','diagnosed_at'),row.diagnosed_at,'','month',' max="'+historyDateMax('month')+'"')+historyRecordSelect('Estado',H.inputName('condition','status'),row.status,[['','Seleccionar'],['active','Activa'],['controlled','Controlada'],['resolved','Resuelta'],['unknown','Por confirmar']]);
    if(kind==='medication')fields=historyRecordInput('Medicamento',H.inputName('medication','name'),row.name,'Nombre genérico o comercial')+historyRecordInput('Dosis',H.inputName('medication','dose'),row.dose,'Ej. 500 mg')+historyRecordInput('Frecuencia',H.inputName('medication','frequency'),row.frequency,'Ej. cada 8 horas')+historyRecordInput('¿Para qué lo toma?',H.inputName('medication','reason'),row.reason,'Ej. la presión')+historyRecordInput('Inicio o último ajuste',H.inputName('medication','changed_at'),row.changed_at,'','date');
    if(kind==='surgery')fields=historyRecordInput('Procedimiento o motivo',H.inputName('surgery','procedure'),row.procedure,'Ej. apendicectomía')+historyRecordInput('Fecha',H.inputName('surgery','date'),row.date,'','date');
    return '<article class="p360-history-repeat-item" data-history-entry="'+esc(kind)+'"><header><strong><span data-history-entry-number>'+number+'</span> '+esc(({allergy:'Alergia',condition:'Condición',medication:'Medicamento',surgery:'Cirugía u hospitalización'})[kind])+'</strong><button type="button" data-history-remove>Quitar</button></header><div class="p360-history-repeat-grid">'+fields+'</div></article>';
  }
  function historyRepeater(kind,title,copy,records){
    records=records.length?records:[{}];
    return '<fieldset class="p360-history-repeater wide" data-history-repeater="'+esc(kind)+'"><legend>'+esc(title)+'</legend><div class="p360-history-repeater-head"><p>'+esc(copy)+'</p><button type="button" data-history-add="'+esc(kind)+'">+ Agregar</button></div><div class="p360-history-repeat-list" data-history-list>'+records.map(function(row,index){return historyRepeatEntry(kind,row,index);}).join('')+'</div></fieldset>';
  }
  function renumberHistoryRepeater(list){list.querySelectorAll('[data-history-entry-number]').forEach(function(label,index){label.textContent=String(index+1).padStart(2,'0');});}
  function bindHistoryRepeaters(form){
    form.addEventListener('click',function(event){
      var add=event.target.closest('[data-history-add]');
      if(add){var repeater=add.closest('[data-history-repeater]'),list=repeater.querySelector('[data-history-list]'),kind=add.dataset.historyAdd,count=list.querySelectorAll('[data-history-entry]').length;if(count>=20)return;list.insertAdjacentHTML('beforeend',historyRepeatEntry(kind,{},count));renumberHistoryRepeater(list);var item=list.lastElementChild,input=item&&item.querySelector('input,select');if(input)input.focus();return;}
      var remove=event.target.closest('[data-history-remove]');
      if(remove){var item=remove.closest('[data-history-entry]'),list=item.parentElement,items=list.querySelectorAll('[data-history-entry]');if(items.length===1){item.querySelectorAll('input').forEach(function(input){input.value='';});item.querySelectorAll('select').forEach(function(select){select.value='';});}else item.remove();renumberHistoryRepeater(list);}
    });
  }
  function historyStatusEditor(name,question,value,fields){
    var options=[['no','No'],['yes','Sí'],['unknown','No se sabe'],['pending','Pendiente']];
    return '<section class="p360-history-status-block" data-history-status-block="'+esc(name)+'" data-state="'+esc(value)+'"><fieldset class="p360-history-status"><legend>'+esc(question)+'</legend><div class="p360-history-status-options">'+options.map(function(option){var id='p360-history-'+name+'-'+option[0];return '<label for="'+esc(id)+'"><input id="'+esc(id)+'" type="radio" name="'+esc(name)+'_status" value="'+esc(option[0])+'"'+(value===option[0]?' checked':'')+'><span>'+esc(option[1])+'</span></label>';}).join('')+'</div><p data-history-status-message aria-live="polite" hidden></p></fieldset><div class="p360-history-status-details" data-history-status-details'+(value==='yes'?'':' hidden')+'>'+fields+'</div></section>';
  }
  function historyEditPanel(key,title,copy,fields,active,tone){
    return '<section class="p360-history-panel" data-history-panel="'+esc(key)+'" data-tone="'+esc(tone||'clinical')+'"'+(active?'':' hidden')+' aria-labelledby="p360-history-panel-'+esc(key)+'"><header><h3 id="p360-history-panel-'+esc(key)+'" tabindex="-1">'+esc(title)+'</h3><p>'+esc(copy)+'</p></header><div class="p360-form-grid">'+fields+'</div></section>';
  }
  function historyDetailsHaveValue(details){return Array.from(details.querySelectorAll('input:not([type="radio"]),textarea,select')).some(function(control){return control.type==='checkbox'?control.checked:String(control.value||'').trim();});}
  function historyDetailsComplete(block){
    var names={alerts:['alerts'],allergies:['allergy_substance[]'],conditions:['condition_name[]'],medications:['medication_name[]'],surgeries:['surgery_procedure[]'],dental:['dental_history','last_dental_visit'],habits:['habits'],mental_health:['mental_health_opt','mental_health_other']}[block.dataset.historyStatusBlock]||[];
    return names.some(function(name){return Array.from(block.querySelectorAll('[name="'+name+'"]')).some(function(control){return control.type==='checkbox'?control.checked:String(control.value||'').trim();});});
  }
  function refreshHistoryStatus(block,requested){
    var details=block.querySelector('[data-history-status-details]'),message=block.querySelector('[data-history-status-message]'),value=requested||((block.querySelector('input[type="radio"]:checked')||{}).value||'pending');
    if(value!=='yes'&&historyDetailsHaveValue(details)){value='yes';var yes=block.querySelector('input[value="yes"]');if(yes)yes.checked=true;if(message){message.textContent='Este apartado conserva información. Quita los registros antes de marcar otra respuesta.';message.hidden=false;}}else if(message){message.textContent='';message.hidden=true;}
    block.dataset.state=value;details.hidden=value!=='yes';
  }
  function setHistoryStep(form,index,focus){
    var panels=Array.from(form.querySelectorAll('[data-history-panel]')),steps=Array.from(form.querySelectorAll('[data-history-step]'));index=Math.max(0,Math.min(panels.length-1,index));form.dataset.historyStep=String(index);
    panels.forEach(function(panel,panelIndex){panel.hidden=panelIndex!==index;});steps.forEach(function(step,stepIndex){if(stepIndex===index)step.setAttribute('aria-current','step');else step.removeAttribute('aria-current');});
    var workspace=form.closest('.p360-history-workspace'),progress=workspace&&workspace.querySelector('[data-history-progress]'),previous=form.querySelector('[data-history-prev]'),next=form.querySelector('[data-history-next]'),save=form.querySelector('[data-history-save]');if(progress)progress.textContent='Sección '+(index+1)+' de '+panels.length;if(previous)previous.hidden=index===0;if(next)next.hidden=index===panels.length-1;if(save)save.hidden=false;
    if(focus){var reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches,behavior=reduced?'auto':'smooth',heading=panels[index].querySelector('h3');if(heading)heading.focus({preventScroll:true});steps[index].scrollIntoView({behavior:behavior,block:'nearest',inline:'nearest'});panels[index].scrollIntoView({behavior:behavior,block:'start'});}
  }
  function bindHistoryEditor(form){
    bindHistoryRepeaters(form);form.querySelectorAll('[data-history-status-block]').forEach(function(block){refreshHistoryStatus(block);});
    form.querySelectorAll('[data-history-step]').forEach(function(step,index){step.onclick=function(){setHistoryStep(form,index,true);};});
    form.querySelector('[data-history-prev]').onclick=function(){setHistoryStep(form,Number(form.dataset.historyStep||0)-1,true);};form.querySelector('[data-history-next]').onclick=function(){setHistoryStep(form,Number(form.dataset.historyStep||0)+1,true);};
    form.addEventListener('input',function(){form.dataset.dirty='1';});form.addEventListener('change',function(){form.dataset.dirty='1';});
    form.addEventListener('change',function(event){var radio=event.target.closest('.p360-history-status input[type="radio"]');if(radio)refreshHistoryStatus(radio.closest('[data-history-status-block]'),radio.value);});setHistoryStep(form,0,false);
  }
  function validateHistoryEditor(form){
    var invalid=Array.from(form.querySelectorAll('[data-history-status-block]')).find(function(block){var checked=block.querySelector('input[type="radio"]:checked');return checked&&checked.value==='yes'&&!historyDetailsComplete(block);});
    if(!invalid)return true;
    var message=invalid.querySelector('[data-history-status-message]');if(message){message.textContent='Agrega el detalle antes de guardar este apartado.';message.hidden=false;}
    var panel=invalid.closest('[data-history-panel]'),panels=Array.from(form.querySelectorAll('[data-history-panel]')),index=panels.indexOf(panel);setHistoryStep(form,index<0?0:index,true);var control=invalid.querySelector('[data-history-status-details] input, [data-history-status-details] textarea, [data-history-status-details] select');if(control)control.focus({preventScroll:true});return false;
  }
  function historyPrepareAdd(form,kind){
    var info={allergy:['allergies',0],medication:['medications',1]}[kind];if(!info)return;
    setHistoryStep(form,info[1],true);
    var block=form.querySelector('[data-history-status-block="'+info[0]+'"]'),yes=block&&block.querySelector('input[value="yes"]');
    if(yes){yes.checked=true;refreshHistoryStatus(block,'yes');}
    var list=form.querySelector('[data-history-repeater="'+kind+'"] [data-history-list]');if(!list)return;
    var last=list.lastElementChild,empty=last&&Array.from(last.querySelectorAll('input')).every(function(input){return !String(input.value||'').trim();});
    if(!empty){var add=form.querySelector('[data-history-add="'+kind+'"]');if(add)add.click();}
    var item=list.lastElementChild,control=item&&item.querySelector('input,select');if(control)control.focus();
  }
  function openHistoryEditor(s,step,addKind){
    historyForm(s,true);
    var form=s.historyHost.querySelector('form');if(!form)return;
    if(addKind)historyPrepareAdd(form,addKind);else if(step)setHistoryStep(form,step,true);
  }
  async function historyActors(s,ids){
    var names={},unique=Array.from(new Set(ids.filter(Boolean)));
    (s.professionals||[]).forEach(function(row){if(row.user_id&&row.display_name)names[row.user_id]=row.display_name;});
    var missing=unique.filter(function(id){return !names[id];});
    if(missing.length){try{var users=await q(window.sb.from('camila_usuarios').select('id,nombre').eq('tenant_id',s.tenant).in('id',missing));(users||[]).forEach(function(row){if(row.nombre)names[row.id]=row.nombre;});}catch(e){}}
    return names;
  }
  async function openHistoryVersions(s){
    var limit=H.VERSION_LIMIT,dlg=dialog(s,'<div class="p360-hv"><header class="p360-hv-head"><div><h2>Historial de cambios</h2></div><button type="button" class="btn btn-secondary" data-close>Cerrar</button></header><div class="p360-hv-wait">'+sk('list',{rows:4,plain:true,action:true,label:'Cargando el historial'})+'</div></div>');
    function bindClose(){var close=dlg.querySelector('[data-close]');if(close)close.onclick=function(){dlg.close();};}
    function waiting(){return dlg.open&&dlg.querySelector('.p360-hv-wait');}
    try{
      var rows=await q(window.sb.from('smyl_patient_history_versions').select('revision,document,updated_by,updated_at').eq('tenant_id',s.tenant).eq('patient_id',s.patient).order('revision',{ascending:false}).limit(limit+1));
      if(!waiting())return;
      var entries=H.versionEntries(rows||[],{limit:limit}),names=await historyActors(s,entries.map(function(entry){return entry.updated_by;}));
      if(!waiting())return;
      entries.forEach(function(entry){entry.when=date(entry.updated_at,true);entry.who=entry.updated_by===s.actor?'Tú':names[entry.updated_by]||'Miembro del equipo';});
      dlg.innerHTML=window.SmylHistoryRead.renderVersions({entries:entries,more:(rows||[]).length>limit});
    }catch(e){
      if(!waiting())return;
      dlg.innerHTML=window.SmylHistoryRead.renderVersionsMessage(msg(e),'error');
    }
    bindClose();
  }
  /* «Por confirmar»: cambios propuestos a los antecedentes. Es una sección más del menú de la historia, pero solo existe si hay algo que confirmar o se está proponiendo (Más → Proponer cambio). */
  function mountProposals(s){
    var host=s.historyHost,main=host.querySelector('.p360-hc-main'),index=host.querySelector('.p360-hc-index');if(!main||!index)return;
    var band=document.createElement('section');band.className='p360-hc-band';band.id='p360-hc-proposals';band.dataset.tone='proposals';band.tabIndex=-1;band.setAttribute('aria-labelledby','p360-hc-proposals-t');band.setAttribute('data-p360-proposals','');band.setAttribute('data-p360-hideable','');band.hidden=true;
    main.insertBefore(band,main.querySelector('.p360-hc-footer')||null);
    var btn=document.createElement('button');btn.type='button';btn.dataset.hcGoto='proposals';btn.hidden=true;var dot=document.createElement('span');dot.className='p360-hc-dot';dot.dataset.state='pending';dot.setAttribute('aria-hidden','true');btn.append(dot,document.createTextNode('Por confirmar'));
    index.insertBefore(btn,index.querySelector('.p360-hc-progress')||null);
    window.SmylEncounterPanel.mount(band,{mode:'proposals',tenant:s.tenant,patient:s.patient,canWrite:s.canWrite,canApprove:s.canApprove,actor:s.actor,onProposals:function(n){
      btn.hidden=band.hidden;
      var list=host.querySelector('.p360-hc-summary ul'),chip=host.querySelector('[data-hc-prop-chip]');
      if(!list)return;
      if(!n){if(chip)chip.remove();return;}
      if(!chip){chip=document.createElement('li');chip.dataset.hcPropChip='';chip.dataset.state='pending';var lab=document.createElement('span');lab.textContent='Antecedentes';var b=document.createElement('b');chip.append(lab,b);var go=document.createElement('button');go.type='button';go.className='p360-hc-chip-go';go.dataset.hcJump='proposals';go.textContent='Revisar';chip.append(go);list.append(chip);}
      chip.querySelector('b').textContent=n+(n===1?' cambio por confirmar':' cambios por confirmar');
    }});
  }
  function bindHistoryRead(s){
    var host=s.historyHost,buttons=Array.from(host.querySelectorAll('[data-hc-goto]')),bands=Array.from(host.querySelectorAll('.p360-hc-band'));
    host.querySelectorAll('[data-hc-versions]').forEach(function(button){button.onclick=function(){openHistoryVersions(s);};});
    host.querySelectorAll('[data-history-edit]').forEach(function(button){button.onclick=function(){openHistoryEditor(s,0);};});
    host.querySelectorAll('[data-hc-mila-previsit]').forEach(function(button){button.hidden=!window.SmylMilaInterview;button.onclick=function(){if(window.SmylMilaInterview)window.SmylMilaInterview.open({tenant:s.tenant,patient:s.patient,view:'previsit',returnFocus:button});};});
    host.querySelectorAll('[data-hc-mila]').forEach(function(button){button.hidden=!window.SmylMilaInterview;button.onclick=function(){if(window.SmylMilaInterview)window.SmylMilaInterview.open({tenant:s.tenant,patient:s.patient,mode:'history',returnFocus:button});};});
    host.querySelectorAll('[data-hc-edit]').forEach(function(button){button.onclick=function(){openHistoryEditor(s,Number(button.dataset.hcStep||0));};});
    host.querySelectorAll('[data-hc-propose]').forEach(function(button){button.onclick=function(){if(!window.SmylEncounterPanel||!window.SmylEncounterPanel.startProposing)return;var go=window.SmylEncounterPanel.startProposing(s.tenant,s.patient);Promise.resolve(go).then(function(){setTimeout(function(){var jump=host.querySelector('[data-hc-goto="proposals"]');if(jump)jump.click();},60);});};});
    host.querySelectorAll('[data-hc-add]').forEach(function(button){button.onclick=function(){openHistoryEditor(s,0,button.dataset.hcAdd);};});
    function mark(key){buttons.forEach(function(button){if(button.dataset.hcGoto===key)button.setAttribute('aria-current','true');else button.removeAttribute('aria-current');});}
    buttons.forEach(function(button){button.onclick=function(){var band=host.querySelector('#p360-hc-'+button.dataset.hcGoto);if(!band)return;var reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;mark(button.dataset.hcGoto);band.scrollIntoView({behavior:reduced?'auto':'smooth',block:'start'});band.focus({preventScroll:true});};});
    if(window.SmylHistoryTabs)window.SmylHistoryTabs.attach(host);
    if(buttons.length)mark(buttons[0].dataset.hcGoto);
    if('IntersectionObserver' in window&&bands.length){var observer=new IntersectionObserver(function(entries){var visible=entries.filter(function(entry){return entry.isIntersecting;}).sort(function(a,b){return a.boundingClientRect.top-b.boundingClientRect.top;})[0];if(visible)mark(visible.target.dataset.tone);},{rootMargin:'-15% 0px -70% 0px'});bands.forEach(function(band){observer.observe(band);});}
  }
  /* Borrador de MILA (entrevista desde el celular): se muestra arriba del editor con la cita que respalda cada dato.
   * Nada se guarda hasta que el profesional revisa y pulsa "Guardar historia" (mismo guardado versionado de siempre). */
  function milaBanner(mila){
    var added=(mila.added||[]).slice(0,30),evidence=(mila.evidence||[]).slice(0,40),follow=(mila.follow_ups||[]).slice(0,6),review=(mila.needs_review||[]).slice(0,8);
    return '<section class="p360-mila-draft" role="status"><header><span class="p360-mila-badge">MILA</span><div><strong>Borrador sugerido por MILA'+(added.length?' · '+added.length+(added.length===1?' dato nuevo':' datos nuevos'):'')+'</strong><p>Revisa cada sección con el paciente antes de guardar. Nada se guarda automáticamente; lo que ya estaba registrado se conserva.'+(mila.source==='form'?' Origen: formulario que llenó el paciente antes de su cita.':'')+(mila.consentAt?' Consentimiento registrado el '+esc(date(mila.consentAt,true))+'.':'')+'</p></div></header>'
      +(added.length?'<ul class="p360-mila-added">'+added.map(function(x){return '<li>'+esc(x)+'</li>';}).join('')+'</ul>':'<p>MILA no encontró datos nuevos para agregar.</p>')
      +(review.length?'<div class="p360-mila-warn"><strong>Verifica</strong><ul>'+review.map(function(x){return '<li>'+esc(x)+'</li>';}).join('')+'</ul></div>':'')
      +(follow.length?'<div class="p360-mila-follow"><strong>Falta preguntar o confirmar</strong><ul>'+follow.map(function(x){return '<li>'+esc(x)+'</li>';}).join('')+'</ul></div>':'')
      +(evidence.length?'<details class="p360-mila-evidence"><summary>Ver de dónde salió cada dato</summary><ul>'+evidence.map(function(x){return '<li><strong>'+esc(x.label)+'</strong><q>'+esc(x.quote||'Sin cita')+'</q>'+(x.verified?'':'<em>Cita no encontrada textual</em>')+'</li>';}).join('')+'</ul></details>':'')
      +'</section>';
  }
  function applyMilaSuggestion(tenant,patient,suggestion,meta){
    var s=state;if(!current(s)||s.loadState!=='ready'||s.tenant!==tenant||s.patient!==patient||!s.canWrite||!suggestion||!suggestion.document)return false;
    var merged=H.mergeSuggestion(s.history?s.history.document:{},suggestion.document);
    s.milaInterviewId=meta&&meta.interviewId||null;renderMilaPending(s);
    showSection(s,'history');
    historyForm(s,true,{document:merged.document,added:merged.added,evidence:suggestion.evidence,follow_ups:suggestion.follow_ups,needs_review:suggestion.needs_review,consentAt:meta&&meta.consentAt||null,source:suggestion.source||''});
    // Si se sale sin guardar, el navegador avisa: el borrador de MILA no está en el expediente todavía.
    window.onbeforeunload=function(){var f=s.historyHost&&s.historyHost.querySelector('.p360-mila-draft');return f?'Hay un borrador de MILA sin guardar.':undefined;};
    var banner=s.historyHost.querySelector('.p360-mila-draft');if(banner&&banner.scrollIntoView)banner.scrollIntoView({block:'start'});
    return true;
  }
  /* Respuestas de MILA que la clínica aceptó pero aún no pasan al expediente (smyl_interview_intake_patient_pending).
   * Nada entra a la historia sin que el profesional revise y pulse «Guardar historia»; este aviso solo lleva al mismo editor de siempre.
   * Si la función del servidor aún no está aplicada, el error se ignora y la ficha funciona igual. Todo texto va con textContent. */
  var SAID_KEYS={'Alergias':'allergies','Alertas médicas':'alerts','Condiciones médicas':'conditions','Medicamentos actuales':'medications','Cirugías y hospitalizaciones':'surgeries','Antecedentes dentales':'dental','Hábitos relevantes':'habits','Contacto de emergencia':'emergency'};
  var SAID_NO={alerts:'no tiene alertas médicas',allergies:'no tiene alergias',conditions:'no tiene condiciones médicas',medications:'no toma medicamentos',surgeries:'no tiene cirugías ni hospitalizaciones',dental:'no refirió antecedentes dentales',habits:'no refirió hábitos de riesgo',emergency:'no dio contacto de emergencia'};
  function milaSaid(a,key){
    var d=a&&a.document||{},cov=a&&a.coverage&&a.coverage[key]||'',list=[];
    if(key==='alerts')list=H.arr(d.alerts).map(function(x){return String(x==null?'':x).trim();}).filter(Boolean);
    else if(key==='allergies')list=H.recordsOf(d,'allergy').map(H.summaries.allergy);
    else if(key==='conditions')list=H.recordsOf(d,'condition').map(H.summaries.condition);
    else if(key==='medications')list=H.recordsOf(d,'medication').map(H.summaries.medication);
    else if(key==='surgeries')list=H.recordsOf(d,'surgery').map(H.summaries.surgery);
    else if(key==='dental')list=[String(d.dental_history||'').trim(),d.last_dental_visit?'Última visita: '+H.date(d.last_dental_visit):''].filter(Boolean);
    else if(key==='habits')list=[String(d.habits||'').trim()].filter(Boolean);
    else list=[String(d.emergency_contact||'').trim()].filter(Boolean);
    if(list.length){var said=list.join('; ');return 'Dijo en la entrevista: '+said+(/[.!?]$/.test(said)?'':'.');}
    var st=cov||(key==='emergency'?'':String(d[key+'_status']||''));
    if(st==='no')return 'Dijo en la entrevista: '+SAID_NO[key]+'.';
    if(st==='unknown')return 'Dijo en la entrevista: no sabe o prefirió no responder.';
    if(st==='yes')return 'Dijo en la entrevista: que sí, sin dar detalle.';
    return 'No se preguntó en la entrevista.';
  }
  /* Vista de Historia: bajo cada sección con algo «por confirmar», una línea gris con lo que dijo la persona (solo lectura, no es expediente). */
  function decorateMilaSaid(s){
    var host=s.historyHost;if(!host)return;
    host.querySelectorAll('[data-p360-said]').forEach(function(x){x.remove();});
    var p=s.milaPending;if(!p||!p.pending||p.answers_hidden||!p.answers||!host.querySelector('.p360-hc'))return;
    var model=H.readModel((s.history&&s.history.document)||{},{});
    model.sections.forEach(function(sec){
      var lines=[];
      sec.rows.forEach(function(row){var key=SAID_KEYS[row.label];if(!key)return;if(row.state==='pending'||(key==='emergency'&&row.text==='Sin registrar'))lines.push([row.label,milaSaid(p.answers,key)]);});
      var band=lines.length&&host.querySelector('#p360-hc-'+sec.key);if(!band)return;
      var box=document.createElement('div');box.className='p360-hc-said';box.dataset.p360Said='';
      lines.forEach(function(l){var line=document.createElement('p'),b=document.createElement('strong');b.textContent=l[0]+': ';line.append(b,document.createTextNode(l[1]));box.append(line);});
      band.append(box);
    });
  }
  function renderMilaPending(s){
    var host=s.root&&s.root.querySelector('[data-p360-mila-pending]');if(!host)return;
    var p=s.milaPending;host.replaceChildren();
    if(!current(s)||!p||!p.pending||s.milaInterviewId||s.milaFinishing){host.hidden=true;return;}
    var copy=document.createElement('div'),title=document.createElement('strong');copy.className='p360-mila-pending-copy';
    if(p.answers_hidden){title.textContent='MILA tiene respuestas de esta persona · Sin acceso';copy.append(title);host.append(copy);host.hidden=false;return;}
    if(p.blocked){title.textContent='La historia ya quedó guardada. Las respuestas de MILA se cerrarán cuando se marque la urgencia «Ya la contactamos» en «Urgencias».';copy.append(title);host.append(copy);host.hidden=false;return;}
    var pa=window.pacienteActual||{},who=[pa.nombre,pa.apellido].filter(Boolean).join(' ')||'esta persona';
    title.textContent='MILA tiene respuestas de '+who+' del '+date(p.submitted_at)+' sin pasar al expediente';
    var note=document.createElement('small');note.textContent='Nada entra al expediente hasta que revises y pulses «Guardar historia».'+(p.retention_expires_at?' Si no se pasan, se borran solas el '+date(p.retention_expires_at)+'.':'');
    copy.append(title,note);host.append(copy);
    var actions=document.createElement('div');actions.className='p360-mila-pending-actions';
    if(s.canWrite){var go=document.createElement('button');go.type='button';go.className='btn btn-primary';go.dataset.p360MilaReview='';go.textContent='Revisar y guardar';go.disabled=!!s.milaBusy;go.onclick=function(){openMilaPending(s);};actions.append(go);}
    if(p.can_discard){var no=document.createElement('button');no.type='button';no.className='btn btn-secondary';no.dataset.p360MilaDiscard='';no.textContent='Descartar respuestas';no.disabled=!!s.milaBusy;no.onclick=function(){discardMilaPending(s);};actions.append(no);}
    if(actions.children.length)host.append(actions);
    host.hidden=false;
  }
  /* Prepara las respuestas igual que smyl-interview-intake.js (openPatient) y abre el editor de siempre. */
  function openMilaPending(s){
    var p=s.milaPending;if(!current(s)||!p||!p.pending||!p.answers||s.milaBusy||p.blocked)return;
    var open=s.historyHost&&s.historyHost.querySelector('#p360-history-form');
    if(open&&open.dataset.dirty==='1'&&!window.confirm('Hay cambios sin guardar en la historia. Si abres las respuestas de MILA se descartan. ¿Continuar?'))return;
    var a=p.answers,aE=H.applyConditionEdits?H.applyConditionEdits(a):a,note=aE&&aE.patient_correction?String(aE.patient_correction).trim():'';
    var a2=note?Object.assign({},aE,{needs_review:['Corrección de la persona: '+note].concat(H.arr(aE.needs_review))}):aE;
    if(!applyMilaSuggestion(s.tenant,s.patient,a2,{interviewId:p.id,consentAt:p.privacy_consent_at||null}))notify(s,'No se pudo abrir el editor de historia. Tu rol quizá no puede editar la historia clínica. Las respuestas siguen guardadas.','error');
  }
  function discardMilaPending(s){
    var p=s.milaPending;if(!current(s)||!p||!p.pending||!p.can_discard||s.milaBusy)return;
    if(!window.confirm('¿Descartar las respuestas de MILA? Se borrarán sin pasar al expediente. No se puede deshacer.'))return;
    s.milaBusy=true;renderMilaPending(s);
    rpc('smyl_interview_intake_patient_done',{p_id:p.id,p_patient:s.patient}).then(function(){
      s.milaBusy=false;if(s.milaPending&&s.milaPending.id===p.id)s.milaPending=null;
      if(!current(s))return;renderMilaPending(s);decorateMilaSaid(s);notify(s,'Se descartaron las respuestas de MILA. No se agregó nada al expediente.','success');
    },function(e){s.milaBusy=false;if(!current(s))return;renderMilaPending(s);notify(s,msg(e),'error');});
  }
  /* Después de guardar la historia con el borrador de ESTA entrevista, la copia temporal se borra. Si falla, la historia ya está guardada. */
  function finishMilaPending(s,id){
    var p=s.milaPending;if(!id||!p||p.id!==id)return;
    s.milaFinishing=id;renderMilaPending(s);
    rpc('smyl_interview_intake_patient_done',{p_id:id,p_patient:s.patient}).then(function(){
      s.milaFinishing=null;if(s.milaPending&&s.milaPending.id===id)s.milaPending=null;
      if(current(s)){renderMilaPending(s);decorateMilaSaid(s);}
    },function(e){
      s.milaFinishing=null;if(!current(s))return;
      if(/55000|urgencia sin atender/i.test(String(e&&(e.code||'')+' '+(e&&e.message||'')))){p.blocked=true;renderMilaPending(s);return;}
      renderMilaPending(s);
      notify(s,'La historia quedó guardada. No se pudieron borrar las respuestas guardadas de MILA ('+msg(e)+'). Puedes usar «Descartar respuestas» en el aviso.','info');
    });
  }
  function loadMilaPending(s){
    if(!s.canRead||!window.sb)return;
    rpc('smyl_interview_intake_patient_pending',{p_patient:s.patient}).then(function(r){
      if(!current(s))return;
      s.milaPending=r&&r.ok&&r.pending?r:null;renderMilaPending(s);decorateMilaSaid(s);
    },function(){/* función aún no aplicada (PGRST202/42883) u otro error: la ficha sigue sin aviso */});
  }
  window.SmylPatientHistoryMila=Object.freeze({apply:applyMilaSuggestion,available:function(tenant,patient){var s=state;return !!(current(s)&&s.loadState==='ready'&&s.tenant===tenant&&s.patient===patient&&s.canWrite);}});
  // Historia clínica → «Exploración bucal» (solo lectura). Va después de los antecedentes; «Ver» lleva a la captura actual (Tratamiento → Diagnóstico) sin moverla.
  function openExploration(s,target){
    if(!current(s))return;
    if(target==='studies'){showSection(s,'files');return;}
    if(target==='background'){var bg=s.historyHost&&s.historyHost.querySelector('#p360-hc-background');if(bg){if(!bg.hasAttribute('tabindex'))bg.tabIndex=-1;bg.scrollIntoView({behavior:'smooth',block:'start'});bg.focus({preventScroll:true});}return;}
    var W=window.SmylCaseWorkspace;
    if(target==='periodontal'&&W&&W.openChairside){W.openChairside('periodontal',s.tenant,s.patient,{isCurrent:function(){return current(s);}}).catch(function(e){notify(s,msg(e),'error');});return;}
    showSection(s,'treatment');s.root.scrollIntoView({behavior:'smooth',block:'start'});
    if(W&&W.openDiagnosisTask)W.openDiagnosisTask(s.patient,'findings');
  }
  function mountExploration(s,after){
    if(!window.SmylOralExploration)return;
    Promise.resolve(after).catch(function(){}).then(function(){if(!current(s)||!s.historyHost.isConnected)return;window.SmylOralExploration.mount({host:s.historyHost,tenant:s.tenant,patient:s.patient,canRead:!!s.canRead,canWrite:!!s.canWrite,actor:s.actor,studyFiles:function(){return s.files;},actors:function(ids){return historyActors(s,ids);},go:function(t){openExploration(s,t);},isCurrent:function(){return current(s);}});});
  }
  function historyForm(s,editing,mila){
    var d=Object.assign(defaultHistory(),mila&&editing?mila.document:s.history?s.history.document:{});
    s.informant=H.cleanInformant?H.cleanInformant(d.informant):null; /* quién contestó la entrevista: se conserva al guardar la historia */
    var alerts=arr(d.alerts),allergyRecords=historyRecords(d,'allergy_records'),conditionRecords=historyRecords(d,'condition_records'),medicationRecords=historyRecords(d,'medication_records'),surgeryRecords=historyRecords(d,'surgery_records'),allergies=allergyRecords.map(function(row){return row.substance;}).filter(Boolean),revision=s.history?s.history.revision:0;
    var alertsStatus=historyStatus(d,'alerts_status',alerts.length),allergiesStatus=historyStatus(d,'allergies_status',allergyRecords.length),conditionsStatus=historyStatus(d,'conditions_status',conditionRecords.length),medicationsStatus=historyStatus(d,'medications_status',medicationRecords.length),surgeriesStatus=historyStatus(d,'surgeries_status',surgeryRecords.length),dentalStatus=historyStatus(d,'dental_status',d.dental_history||d.last_dental_visit),habitsStatus=historyStatus(d,'habits_status',d.habits);
    var mentalStatus=historyStatus(d,'mental_health_status',arr(d.mental_health).length);
    var updated=s.history&&s.history.updated_at?date(s.history.updated_at,true):'Sin actualización registrada';
    if(!editing){
      if(!window.SmylHistoryRead){s.historyHost.textContent='No se pudo cargar la vista de la historia clínica. Recarga la página.';return;}
      s.historyHost.innerHTML=window.SmylHistoryRead.render(H.readModel(d,{updated:updated,revision:revision,canWrite:!!s.canWrite}));
      bindHistoryRead(s);decorateMilaSaid(s);
      var bgMount=window.SmylClinicalBackground?window.SmylClinicalBackground.mount({host:s.historyHost,tenant:s.tenant,patient:s.patient,canAct:!!s.canWrite,isCurrent:function(){return current(s);}}):null;mountExploration(s,bgMount);
      if(s.canWrite&&window.SmylMilaInterview&&window.SmylMilaInterview.renderPending)window.SmylMilaInterview.renderPending(s.historyHost,s.tenant,s.patient);
      if(window.SmylEncounterPanel)mountProposals(s);
    }else{
      var safetyFields=historyStatusEditor('alerts','¿Hay alertas médicas relevantes?',alertsStatus,historyField('Alertas médicas','alerts',alerts.join(', '),'Ej. anticoagulantes, marcapasos',true,''))+historyStatusEditor('allergies','¿Tiene alergias conocidas?',allergiesStatus,historyRepeater('allergy','Alergias','Registra sustancia, reacción y gravedad.',allergyRecords))+historyStatusEditor('mental_health','¿Tiene alguna condición de salud mental?',mentalStatus,historyMentalFields(d));
      var medicalFields=historyStatusEditor('conditions','¿Tiene condiciones médicas?',conditionsStatus,historyRepeater('condition','Condiciones médicas','Una fila por diagnóstico.',conditionRecords))+historyStatusEditor('medications','¿Toma medicamentos actualmente?',medicationsStatus,historyRepeater('medication','Medicamentos actuales','Una fila por medicamento.',medicationRecords))+historyStatusEditor('surgeries','¿Tiene cirugías u hospitalizaciones previas?',surgeriesStatus,historyRepeater('surgery','Cirugías y hospitalizaciones','Registra únicamente eventos confirmados.',surgeryRecords));
      var dentalFields=historyStatusEditor('dental','¿Hay antecedentes dentales relevantes?',dentalStatus,historyTextarea('Antecedentes dentales','dental_history',d.dental_history,'Tratamientos previos, complicaciones o sensibilidad.')+historyDateField('Última visita dental','last_dental_visit',d.last_dental_visit,'date','Si no recuerda la fecha, déjala vacía.'));
      var contextFields=historyStatusEditor('habits','¿Hay hábitos o factores de riesgo?',habitsStatus,historyField('Hábitos relevantes','habits',d.habits,'Ej. bruxismo, tabaco, respiración oral',true,''));
      var extraFields=historyField('Contacto de emergencia','emergency_contact',d.emergency_contact,'Nombre y teléfono',false,'')+historyTextarea('Notas adicionales','notes',d.notes,'Información confirmada que no corresponde a otra sección.');
      var stepper='<nav class="p360-history-stepper" aria-label="Secciones de la historia clínica"><button type="button" data-history-step="attention"><span>Atención</span><small>Alertas y alergias</small></button><button type="button" data-history-step="medical"><span>Salud</span><small>Condiciones y medicamentos</small></button><button type="button" data-history-step="dental"><span>Dental</span><small>Antecedentes</small></button><button type="button" data-history-step="habits"><span>Hábitos</span><small>Factores de riesgo</small></button><button type="button" data-history-step="extra"><span>Complementaria</span><small>Contacto y notas</small></button></nav>';
      var panels=historyEditPanel('attention','Alertas para la atención','Confirma primero lo que puede modificar la atención.',safetyFields,true,'priority')+historyEditPanel('medical','Salud médica','Registra únicamente datos confirmados.',medicalFields,false,'clinical')+historyEditPanel('dental','Antecedentes dentales','Resume lo relevante para la atención odontológica.',dentalFields,false,'clinical')+historyEditPanel('habits','Hábitos y factores de riesgo','Incluye sólo lo que aporta contexto clínico.',contextFields,false,'clinical')+historyEditPanel('extra','Información complementaria','Datos de apoyo separados de las alertas clínicas.',extraFields,false,'administrative');
      s.historyHost.innerHTML='<article class="p360-history-workspace p360-history-edit"><header class="p360-history-header"><div><h2>Historia clínica</h2><p><span data-history-progress>Sección 1 de 5</span> · Última confirmación: '+esc(updated)+'</p></div></header>'+(mila&&editing?milaBanner(mila):'')+'<form id="p360-history-form"><div class="p360-history-editor-shell">'+stepper+'<div class="p360-history-panels">'+panels+'</div></div><div class="p360-actions p360-history-actions"><p>Al guardar se crea una nueva versión del expediente.</p><button type="button" class="btn btn-secondary" data-history-cancel>Cancelar</button><button type="button" class="btn btn-secondary" data-history-prev hidden>Anterior</button><button type="button" class="btn btn-secondary" data-history-next>Continuar</button><button type="submit" class="btn btn-primary" data-history-save>Guardar historia</button></div></form></article>';
      s.historyHost.querySelectorAll('[data-history-cancel]').forEach(function(button){button.onclick=function(){var dirty=s.historyHost.querySelector('form');if(dirty&&dirty.dataset.dirty==='1'&&!window.confirm(s.milaInterviewId?'El borrador de MILA no se ha guardado. Seguirá disponible arriba de la historia para revisarlo después. ¿Salir del editor?':'Hay cambios sin guardar. ¿Descartarlos?'))return;s.milaInterviewId=null;window.onbeforeunload=null;renderMilaPending(s);historyForm(s,false);};});
      var form=s.historyHost.querySelector('form');
      bindHistoryEditor(form);if(mila)form.dataset.dirty='1';
      form.onsubmit=function(e){e.preventDefault();if(validateHistoryEditor(form))saveHistory(s,new FormData(form));};
    }
    s.historyHost.querySelectorAll('[data-record-tab]').forEach(function(button){button.onclick=function(){showSection(s,button.dataset.recordTab);};});
    s.historyHost.querySelectorAll('[data-record-link]').forEach(function(button){button.onclick=function(){if(button.dataset.recordLink==='p360-dental'){openExploration(s,'findings');return;}showSection(s,'treatment');setTimeout(function(){var target=document.getElementById(button.dataset.recordLink);if(target)target.scrollIntoView({behavior:'smooth',block:'start'});},0);};});
  }
  async function saveHistory(s,f){
    var doc=H.buildDocument(f);if(s.informant)doc.informant=s.informant;
    try{s.history=await rpc('smyl_save_patient_history',{p_patient_id:s.patient,p_expected_revision:s.history?s.history.revision:0,p_document:doc});
      var doneId=s.milaInterviewId;if(doneId){dispatchEvent(new CustomEvent('smyl:mila-history-saved',{detail:{interviewId:doneId,patient:s.patient}}));s.milaInterviewId=null;}window.onbeforeunload=null;await reloadTimeline(s);historyForm(s,false);renderOverview(s);announcePatientContext(s);notify(s,'Historia clínica actualizada.','success');finishMilaPending(s,doneId);}catch(e){notify(s,msg(e),'error');}
  }
  function noteTitle(row){return NOTE_TYPES[row.note_type]||'Nota clínica';}
  function noteSummary(row){var d=row.document||{},base=d.assessment||d.subjective||d.objective||d.plan||'Borrador sin contenido',proc=window.SmylProcedureSafety&&window.SmylProcedureSafety.line?window.SmylProcedureSafety.line(d.procedure):'',ortho=window.SmylOrthodontics&&window.SmylOrthodontics.noteLine?window.SmylOrthodontics.noteLine(d.orthodontics):'';return [ortho,base,proc?'Procedimiento: '+proc:''].filter(Boolean).join(' · ');}
  // Cita de hoy del paciente (la más avanzada: en curso, llegó, atendida, confirmada): el procedimiento se registra sobre ella y puede ligarse a su concepto cotizado.
  function todayVisitRow(s){var start=new Date();start.setHours(0,0,0,0);var end=start.getTime()+864e5,rank={in_progress:0,arrived:1,completed:2,confirmed:3};var rows=(s.appointments||[]).filter(function(a){var t=new Date(a.starts_at).getTime();return rank[a.status]!==undefined&&t>=start.getTime()&&t<end;}).sort(function(a,b){return rank[a.status]-rank[b.status]||new Date(a.starts_at)-new Date(b.starts_at);});return rows.length?rows[0]:null;}function todayVisitId(s){var r=todayVisitRow(s);return r?r.id:null;}
  function aftercareAvailable(s,row){return !!(window.SmylAftercare&&s.canRead&&row&&row.status==='signed');}
  function openAftercare(s,id){
    if(!current(s))return;
    var row=s.notes.find(function(n){return n.id===id;});if(!aftercareAvailable(s,row))return;
    var pa=window.pacienteActual||{},visit=(s.appointments||[]).find(function(a){return a.id===row.appointment_id;});
    window.SmylAftercare.openNote({db:window.sb,clinic:s.tenant,patient:s.patient,note:row,isOwner:s.actor===s.tenant,name:[pa.nombre,pa.apellido].filter(Boolean).join(' '),serviceId:visit&&visit.service_id,current:function(){return current(s);}});
  }
  function offerAftercare(s,id){
    if(!current(s)||!aftercareAvailable(s,s.notes.find(function(n){return n.id===id;})))return;
    var notice=s.feedback.querySelector('.p360-notice');if(!notice)return;
    var b=document.createElement('button');b.type='button';b.className='ac-shortcut';b.textContent='Preparar indicaciones y seguimiento';b.onclick=function(){openAftercare(s,id);};notice.append(b);
  }
  function noteArticle(s,row){var addenda=s.addenda.filter(function(a){return a.note_id===row.id;});return '<article class="p360-note"><div><span class="p360-status" data-status="'+row.status+'">'+(row.status==='signed'?'Firmada':'Borrador')+'</span><h3>'+esc(noteTitle(row))+'</h3><p>'+esc(noteSummary(row))+'</p>'+(missingOf(row).length?'<small class="p360-missing">Falta para firmar: '+esc(missingOf(row).join(', '))+'.</small>':'')+'<small>'+date(row.created_at,true)+' · revisión '+row.revision+(row.status==='signed'&&row.signed_name?' · Firmó '+esc(row.signed_name)+(row.signed_license?' · Céd. '+esc(row.signed_license):'')+(row.signed_at?' · '+date(row.signed_at,true):''):'')+'</small>'+(addenda.length?'<div class="p360-addenda"><strong>Adendas</strong>'+addenda.map(function(a){return '<p>'+esc(a.content)+'<small>'+esc(a.reason)+' · '+date(a.created_at,true)+'</small></p>';}).join('')+'</div>':'')+'</div><div>'+(procedureDraft(s,row)?'<button data-resume-procedure="'+row.id+'">Retomar procedimiento</button>':'')+(isCardDraft(s,row)&&s.canWrite?cardSignHint():(row.status==='draft'&&s.canWrite?'<button data-edit-note="'+row.id+'">'+(procedureDraft(s,row)?'Editar nota':'Editar')+'</button>':'')+(row.status==='draft'&&s.canApprove&&!missingOf(row).length?'<button data-sign-note="'+row.id+'">Firmar</button>':''))+(aftercareAvailable(s,row)?'<button type="button" data-aftercare-note="'+row.id+'">Indicaciones y seguimiento</button>':'')+(row.status==='signed'&&s.canApprove?'<button data-addendum="'+row.id+'">Agregar adenda</button>':'')+'</div></article>';}
  function todoItem(s,row){var miss=missingOf(row);return '<div class="p360-todo-item"><span><strong>'+esc(noteTitle(row))+'</strong><small>Borrador · '+date(row.created_at,true)+'</small>'+(miss.length?'<small class="p360-missing">Falta: '+esc(miss.join(', '))+'</small>':'')+'</span><span>'+(isCardDraft(s,row)&&s.canWrite?cardSignHint():(procedureDraft(s,row)?'<button data-resume-procedure="'+row.id+'">Retomar</button>':(s.canWrite?'<button data-edit-note="'+row.id+'">Editar</button>':''))+(s.canApprove&&!miss.length?'<button data-sign-note="'+row.id+'">Firmar</button>':''))+'</span></div>';}
  /* Consulta: primero lo de hoy (alergias, botones, borradores por terminar), luego las notas (borradores primero) y al final el historial plegado. */
  /* Borrador que está escribiendo la tarjeta de «Consulta de hoy»: se guarda y se firma ahí (cobro e inventario ocurren al firmar en la tarjeta), no desde estas listas. */
  function isCardDraft(s,row){return !!(s.protocol&&s.protocol.note&&s.protocol.note.id&&s.protocol.note.id===row.id&&!s.protocol.note.signed&&!(s.protocol.materials&&s.protocol.materials.noteSaved)&&row.status==='draft');}
  function cardSignHint(){return '<span class="p360-card-sign"><small>Se firma en la consulta de hoy</small><button type="button" data-focus-card-sign>Ir a firmar</button></span>';}
  function focusCardSign(s){showSection(s,'visits');setTimeout(function(){var b=s.notesHost&&s.notesHost.querySelector('.pc-save');if(b){if(b.scrollIntoView)b.scrollIntoView({behavior:'smooth',block:'center'});b.focus({preventScroll:true});}},0);}
  function noteHosts(s){return [s.notesHost,s.noteListHost].filter(Boolean);}
  function eachInNotes(s,sel,fn){noteHosts(s).forEach(function(h){h.querySelectorAll(sel).forEach(fn);});}
  function renderNotes(s){var drafts=s.notes.filter(function(n){return n.status==='draft';}),shownAbove=s.canWrite?drafts.slice(0,3):[],ordered=drafts.slice(shownAbove.length).concat(s.notes.filter(function(n){return n.status!=='draft';}));
    var today=s.canWrite?'<article class="p360-card p360-today" data-p360-today-card><div class="p360-today-actions"><div class="p360-others"><button type="button" class="btn btn-secondary" data-p360-others-btn aria-haspopup="menu" aria-expanded="false">Otras notas ▾</button><div class="p360-others-menu" role="menu" aria-label="Otras notas" hidden>'+(window.SmylProcedureSafety&&window.SmylProcedureSafety.open?'<button type="button" role="menuitem" class="btn btn-secondary" data-new-procedure>Registrar procedimiento</button>':'')+'<button type="button" role="menuitem" class="btn btn-secondary" data-new-note>Nueva nota</button><button type="button" role="menuitem" class="btn btn-secondary" data-evaluate-visit>Evaluar el caso</button></div></div></div><div class="p360-today-state" data-p360-today-state></div><div data-p360-protocol></div>'+(drafts.length?'<div class="p360-todo"><strong>Por terminar ('+drafts.length+')</strong>'+drafts.slice(0,3).map(function(r){return todoItem(s,r);}).join('')+(drafts.length>3?'<small>y '+(drafts.length-3)+' más en Historia clínica → «Notas clínicas»</small>':'')+'</div>':'')+'</article>':'';
    s.notesHost.innerHTML=(today||'<article class="p360-card"><p class="p360-empty">Las notas clínicas del paciente están en Historia clínica.</p></article>')+'<details class="p360-card p360-enc-history" data-p360-hideable hidden><summary><strong data-p360-history-title>Consultas anteriores</strong></summary><div data-p360-history></div></details>';
    s.noteListHost.innerHTML='<article class="p360-card"><div class="p360-section-head"><div><span>REGISTRO LONGITUDINAL</span><h2>Notas clínicas</h2><p>Las notas firmadas quedan inmutables. Las correcciones posteriores se agregan como adendas. La conclusión del caso (impresión diagnóstica) se escribe en Tratamiento → Diagnóstico.</p></div></div><div class="p360-note-list">'+(ordered.length?ordered.map(function(r){return noteArticle(s,r);}).join(''):(shownAbove.length?'<div class="p360-empty">Tus borradores recientes están en Consulta, en «Por terminar». Aún no hay notas firmadas.</div>':'<div class="p360-empty">Todavía no hay notas clínicas.</div>'))+'</div></article>';
    var nextAppt=function(){var n=upcomingAppointments(s).filter(function(a){return a.status!=='arrived'&&a.status!=='in_progress';})[0];return n?apptWhen(n.starts_at):null;},goSchedule=function(o){if(window.SmylCareTasks&&typeof window.SmylCareTasks.open==='function'){if(o&&o.preferredStart)window.SmylCareTasks.open('appointment',s.patient,o.preferredStart,{serviceId:o.serviceId||'',followUp:true});else window.SmylCareTasks.open('appointment',s.patient);}else if(typeof window.ir==='function')window.ir('agenda');},th=s.notesHost.querySelector('[data-p360-today-state]'),hh=s.notesHost.querySelector('[data-p360-history]');if(window.SmylEncounterPanel){var base={tenant:s.tenant,patient:s.patient,canWrite:s.canWrite,canApprove:s.canApprove,actor:s.actor};if(th)window.SmylEncounterPanel.mount(th,Object.assign({mode:'today',onNewNote:function(){var b=s.notesHost.querySelector('[data-new-note]');if(b)b.click();},onNewProcedure:s.notesHost.querySelector('[data-new-procedure]')?function(){var b=s.notesHost.querySelector('[data-new-procedure]');if(b)b.click();}:null,onOpenDrafts:function(){var t=s.notesHost.querySelector('.p360-todo');if(t&&t.scrollIntoView)t.scrollIntoView({behavior:'smooth',block:'center'});},account:function(){return s.canFinanceRead&&!s.accountError?s.account||null:null;},onCharge:s.canFinanceRead&&window.SmylFinance&&typeof window.SmylFinance.account==='function'?function(){window.SmylFinance.account(s.patient);}:null,nextAppointment:nextAppt,onSchedule:goSchedule,onReviewProposals:function(){showSection(s,'history');var t=s.historyHost&&s.historyHost.querySelector('[data-p360-proposals]');if(t&&t.scrollIntoView)t.scrollIntoView({behavior:'smooth',block:'start'});}},base));if(hh)window.SmylEncounterPanel.mount(hh,Object.assign({mode:'history',onCount:function(c,extra){var t=s.notesHost.querySelector('[data-p360-history-title]');if(t)t.textContent=c?'Consultas anteriores ('+c+')':'Consultas anteriores';var d=s.notesHost.querySelector('.p360-enc-history');if(d)d.hidden=!c&&!extra;}},base));}
    var mb=s.notesHost.querySelector('[data-p360-others-btn]'),mm=s.notesHost.querySelector('.p360-others-menu');if(mb&&mm){var closeMenu=function(){mm.hidden=true;mb.setAttribute('aria-expanded','false');};mb.onclick=function(){var open=mm.hidden;mm.hidden=!open;mb.setAttribute('aria-expanded',String(open));if(open){var f=mm.querySelector('button');if(f)f.focus();}};mm.onclick=function(e){if(e.target.closest&&e.target.closest('button'))closeMenu();};mm.onkeydown=function(e){if(e.key==='Escape'){closeMenu();mb.focus();}};}var ev=s.notesHost.querySelector('[data-evaluate-visit]');if(ev)ev.onclick=function(){showSection(s,'treatment');setTimeout(function(){try{if(window.SmylCaseWorkspace&&window.SmylCaseWorkspace.open)window.SmylCaseWorkspace.open('evaluation');}catch(e){}},150);};
    eachInNotes(s,'[data-aftercare-note]',function(x){x.onclick=function(){openAftercare(s,x.dataset.aftercareNote);};});
    var b=s.notesHost.querySelector('[data-new-note]');if(b)b.onclick=function(){openNote(s,null);};var procOpts=function(){var pa=window.pacienteActual||{};return {tenant:s.tenant,patient:s.patient,patientName:[pa.nombre,pa.apellido].filter(Boolean).join(' '),appointmentId:todayVisitId(s),encounterId:window.SmylEncounterPanel&&window.SmylEncounterPanel.openEncounterId(s.tenant,s.patient)||null};};var pb=s.notesHost.querySelector('[data-new-procedure]');if(pb)pb.onclick=function(){window.SmylProcedureSafety.open(procOpts());};var ph=s.notesHost.querySelector('[data-p360-protocol]');var protoCtl=null;if(ph&&window.SmylProtocolChecklist)protoCtl=window.SmylProtocolChecklist.mount(ph,{patient:s.patient,tenant:s.tenant,onOpenEvidence:function(){showSection(s,'treatment');setTimeout(function(){try{if(window.SmylCaseWorkspace&&window.SmylCaseWorkspace.open)window.SmylCaseWorkspace.open('review');}catch(e){}},0);},onAddEvidence:function(o){var ev=window.SmylEvidenceCenterIntegration;try{if(ev&&typeof ev.openAdd==='function'&&ev.openAdd(undefined,{tooth:(o&&o.teeth&&o.teeth[0])||''})===true)return;}catch(e){}openFile(s);},headerActions:function(){return s.notesHost.querySelector('.p360-others');},statusLine:function(){return s.notesHost.querySelector('[data-p360-today-state]');},safety:function(){var b=H.safetyBand((s.history&&s.history.document)||{});return b.mentalText?Object.assign({},b,{alerts:b.alerts.concat([b.mentalText])}):b;},procedureOptions:procOpts,patientLine:function(){var pa=window.pacienteActual||{},r=todayVisitRow(s);return {name:[pa.nombre,pa.apellido].filter(Boolean).join(' '),birth:pa.fecha_nacimiento||'',when:r&&r.starts_at?new Date(r.starts_at).toLocaleTimeString('es-MX',{hour:'numeric',minute:'2-digit'}):''};},offerAftercare:function(id){if(!id||!current(s))return;var has=function(){return s.notes.find(function(n){return n.id===id;});};if(has()){openAftercare(s,id);return;}refreshClinical(s).then(function(){if(current(s)&&has())openAftercare(s,id);},function(){notify(s,'No pudimos preparar las indicaciones. Abre la nota firmada en la lista de notas.','error');});},onSchedule:goSchedule,onOpenPlan:function(){showSection(s,'treatment');},onQuote:function(){if(window.SmylProposals&&window.SmylProposals.forPatient)window.SmylProposals.forPatient(s.patient);},marketingConsent:function(){return window.SmylProtocolChecklist.readMarketingConsent(s.patient);},nextAppointment:nextAppt,nextAppointmentAt:function(){var n=upcomingAppointments(s).filter(function(a){return a.status!=='arrived'&&a.status!=='in_progress';})[0];if(!n)return null;var b=(s.branches||[]).find(function(x){return x&&x.id===n.branch_id&&typeof x.timezone==='string'&&x.timezone;});return {at:n.starts_at,timeZone:b?b.timezone:clinicTimezone(s)};},findChat:function(){return window.SmylProtocolChecklist.findWhatsappChat(s.tenant,s.patient);},canInventory:!!s.canInventoryConsume,canManageInventory:!!s.canInventoryManage,appointment:function(){var r=todayVisitRow(s);return r?{id:r.id,branchId:r.branch_id||'',serviceId:r.service_id||'',status:r.status||'',startsAt:r.starts_at||''}:null;},state:s.protocol,onChange:function(st){s.protocol=st;},showName:false,onConfirmAllergies:function(){showSection(s,'history');}});applySafetyVisibility(s);if(protoCtl&&typeof protoCtl.setPlanItem==='function'&&typeof window.SmylProtocolChecklist.loadPlanItem==='function'){var planRow=todayVisitRow(s);window.SmylProtocolChecklist.loadPlanItem(planRow?{id:planRow.id}:null,s.protocol).then(function(res){protoCtl.setPlanItem(res);},function(){});}eachInNotes(s,'[data-edit-note]',function(x){x.onclick=function(){openNote(s,s.notes.find(function(r){return r.id===x.dataset.editNote;}));};});eachInNotes(s,'[data-resume-procedure]',function(x){x.onclick=function(){var row=s.notes.find(function(r){return r.id===x.dataset.resumeProcedure;});if(row)resumeProcedure(s,row);};});eachInNotes(s,'[data-focus-card-sign]',function(x){x.onclick=function(){focusCardSign(s);};});eachInNotes(s,'[data-sign-note]',function(x){x.onclick=function(){signNote(s,x.dataset.signNote);};});eachInNotes(s,'[data-addendum]',function(x){x.onclick=function(){openAddendum(s,x.dataset.addendum);};});}
  function dialog(s,html){s.dialog.innerHTML=html;s.dialog.showModal();var c=s.dialog.querySelector('[data-close]');if(c)c.onclick=function(){s.dialog.close();};return s.dialog;}
  function procedureDraft(s,row){return !!(row&&row.status==='draft'&&row.note_type==='procedure'&&row.document&&typeof row.document.procedure==='object'&&row.document.procedure&&window.SmylProcedureSafety&&window.SmylProcedureSafety.open&&s.canWrite);}
  function missingOf(row){try{return row&&row.status==='draft'&&row.note_type==='procedure'&&row.document&&row.document.procedure&&window.SmylProcedureSafety&&window.SmylProcedureSafety.missing?window.SmylProcedureSafety.missing(row.document.procedure):[];}catch(e){return [];}}
  function resumeProcedure(s,row){var pa=window.pacienteActual||{};window.SmylProcedureSafety.open({tenant:s.tenant,patient:s.patient,patientName:[pa.nombre,pa.apellido].filter(Boolean).join(' '),note:{id:row.id,revision:row.revision,document:row.document}});}
  function openNote(s,row,appointment){var d=row?row.document:{},linkedProfessional=row&&row.professional_id||appointment&&appointment.professional_id||'';var dlg=dialog(s,'<form id="p360-note-form"><h2>'+(row?'Editar nota clínica':appointment?'Evolución de la cita':'Nueva nota clínica')+'</h2><p>'+(appointment?'La nota quedará vinculada a esta cita. ':'')+'Usa campos SOAP y registra solo información clínica confirmada.</p><div class="p360-form-grid"><label>Tipo<select name="type" '+(row?'disabled':'')+'>'+Object.keys(NOTE_TYPES).map(function(k){return '<option value="'+k+'"'+((row&&row.note_type===k)||(!row&&appointment&&k==='progress')?' selected':'')+'>'+NOTE_TYPES[k]+'</option>';}).join('')+'</select></label><label>Profesional<select name="professional"><option value="">Sin asignar</option>'+s.professionals.map(function(p){return '<option value="'+p.id+'"'+(linkedProfessional===p.id?' selected':'')+'>'+esc(p.display_name)+'</option>';}).join('')+'</select></label><label class="wide">Subjetivo · lo referido por el paciente<textarea name="subjective">'+esc(d.subjective||'')+'</textarea></label><label class="wide">Objetivo · hallazgos observados<textarea name="objective">'+esc(d.objective||'')+'</textarea></label><label class="wide">Valoración clínica<textarea name="assessment">'+esc(d.assessment||'')+'</textarea></label><label class="wide">Diagnóstico<input name="diagnosis" maxlength="500" value="'+esc(d.diagnosis||'')+'"></label><label>Código CIE-10 (opcional)<input name="diagnosis_code" maxlength="12" placeholder="Ej. K02.1" value="'+esc(d.diagnosis_code||'')+'"></label><label>Pronóstico<select name="prognosis">'+['','Bueno','Reservado','Malo'].map(function(v){return '<option value="'+v+'"'+((d.prognosis||'')===v?' selected':'')+'>'+(v||'Sin definir')+'</option>';}).join('')+'</select></label><label class="wide">Plan e indicaciones<textarea name="plan">'+esc(d.plan||'')+'</textarea></label></div><div class="p360-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary">Guardar borrador</button></div></form>');dlg.querySelector('form').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget),doc={subjective:String(f.get('subjective')||'').trim(),objective:String(f.get('objective')||'').trim(),assessment:String(f.get('assessment')||'').trim(),diagnosis:String(f.get('diagnosis')||'').trim(),diagnosis_code:String(f.get('diagnosis_code')||'').trim().toUpperCase(),prognosis:String(f.get('prognosis')||''),plan:String(f.get('plan')||'').trim()};if(doc.diagnosis_code&&!/^[A-Z][0-9]{2}(\.[0-9A-Z]{1,4})?$/.test(doc.diagnosis_code)){notify(s,'El código CIE-10 no tiene un formato válido (ej. K02.1).','error');return;}if(row&&d&&d.procedure)doc.procedure=d.procedure;if(row&&d&&d.orthodontics)doc.orthodontics=d.orthodontics;try{if(row)await rpc('smyl_update_clinical_note',{p_id:row.id,p_expected_revision:row.revision,p_document:doc});else await rpc('smyl_create_clinical_note',{p_id:crypto.randomUUID(),p_patient_id:s.patient,p_appointment_id:appointment?appointment.id:null,p_professional_id:f.get('professional')||null,p_note_type:f.get('type'),p_document:doc});s.dialog.close();await refreshClinical(s);notify(s,appointment?'Evolución vinculada a la cita y guardada como borrador.':'Borrador clínico guardado.','success');}catch(err){notify(s,msg(err),'error');}};}
  /* Un borrador hecho en la tarjeta de la consulta («Guardar borrador» solo guarda): si se firma aquí, la cuenta y el material no se registran solos. Se reconoce por la línea «Servicios: …» o «Materiales: …» del plan. */
  function consultaDraft(row){return !!(row&&row.status==='draft'&&row.note_type==='procedure'&&row.document&&/(^|\n)(Servicios|Materiales): /.test(String(row.document.plan||'')));}
  var CONSULTA_DRAFT_TEXT='Firmar desde aquí no registra la cuenta ni el material de la consulta: revisa en Cobros e Inventario si ya quedaron registrados y, si no, regístralos ahí.';
  async function signNote(s,id){var row=s.notes.find(function(x){return x.id===id;}),fromCard=consultaDraft(row);if(!row||!window.confirm('Al firmar, esta nota quedará inmutable con tu nombre y cédula. ¿Confirmas que revisaste su contenido?'+(fromCard?'\n\n'+CONSULTA_DRAFT_TEXT:'')))return;if(window.SmylAuthGuard&&!(await window.SmylAuthGuard.reauthenticate(window.sb,'firmar la nota clínica')))return;try{await rpc('smyl_sign_clinical_note',{p_id:id,p_expected_revision:row.revision});await refreshClinical(s);var linked=!!(row.document&&row.document.procedure&&row.document.procedure.execution_id);if(linked)dispatchEvent(new CustomEvent('smyl:procedure-execution-updated',{detail:{tenant:s.tenant,patient:s.patient,noteId:id}}));notify(s,(linked?'Nota firmada. El procedimiento vinculado quedó completado; las correcciones futuras deberán registrarse como adenda.':'Nota firmada. Las correcciones futuras deberán registrarse como adenda.')+(fromCard?' '+CONSULTA_DRAFT_TEXT:''),fromCard?'warning':'success');offerAftercare(s,id);}catch(e){notify(s,msg(e),'error');}}
  function openAddendum(s,id){var dlg=dialog(s,'<form><h2>Agregar adenda</h2><p>La nota original no cambiará. Esta corrección quedará fechada y vinculada.</p><div class="p360-form-grid"><label class="wide">Motivo<input name="reason" maxlength="500" required></label><label class="wide">Contenido de la adenda<textarea name="content" maxlength="8000" required></textarea></label></div><div class="p360-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary">Guardar adenda</button></div></form>');dlg.querySelector('form').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);try{await rpc('smyl_add_clinical_note_addendum',{p_note_id:id,p_content:f.get('content'),p_reason:f.get('reason')});s.dialog.close();await refreshClinical(s);notify(s,'Adenda agregada sin modificar la nota firmada.','success');}catch(err){notify(s,msg(err),'error');}};}
  // «Datos del paciente»: datos generales (se editan con el formulario de alta de siempre, que valida duplicados y
  // consentimiento) y datos fiscales (formulario de Cobros: catálogos del SAT y Constancia leída por IA que la persona revisa).
  var GENEROS={femenino:'Femenino',masculino:'Masculino',otro:'Otro'};
  function canEditPatient(){return typeof window.editarPacienteActual==='function';}
  function editPatient(){var s=state;if(s&&s.drawer&&s.drawer.open)closeDatos(s);if(canEditPatient())window.editarPacienteActual();}
  function demographicsLine(p){var parts=[age(p&&p.fecha_nacimiento),GENEROS[p&&p.genero]||''].filter(Boolean);return parts.length?'<p class="p360-demographics" data-p360-demographics>'+esc(parts.join(' · '))+'</p>':'';}
  function age(value){if(!value)return '';var b=new Date(value+'T12:00:00'),t=new Date();if(isNaN(b.getTime()))return '';var y=t.getFullYear()-b.getFullYear();if(t.getMonth()<b.getMonth()||(t.getMonth()===b.getMonth()&&t.getDate()<b.getDate()))y--;return y>=0?y+(y===1?' año':' años'):'';}
  // Teléfono y correo viven solo aquí: si faltan, la propia fila ofrece agregarlos con el formulario de alta de siempre.
  function contactRow(label,value){if(value||!canEditPatient())return dataRow(label,value);return '<div><dt>'+esc(label)+'</dt><dd class="is-empty">Sin registrar <button type="button" class="p360-inline-link" data-p360-edit-patient>Agregar</button></dd></div>';}
  function dataRow(label,value,empty){return '<div><dt>'+esc(label)+'</dt><dd'+(value?'':' class="is-empty"')+'>'+(value?esc(value):esc(empty||'Sin registrar'))+'</dd></div>';}
  function fiscalReady(f){var R=window.SmylFiscalRules;return R&&typeof R.perfilListo==='function'?R.perfilListo(f):!!(f&&f.rfc&&f.legal_name&&f.fiscal_regime&&f.tax_postal_code&&f.cfdi_use);}
  function regimeLabel(code){var R=window.SmylFiscalRules,r=R&&R.REGIMENES&&R.REGIMENES[code];return code?(r?code+' · '+r.name:code):'';}
  function useLabel(code){var R=window.SmylFiscalRules,u=R&&R.USOS&&R.USOS.find(function(x){return x.code===code;});return code?(u?code+' · '+(u.label||u.name||''):code):'';}
  function fiscalAddress(f){var line=[f.street,f.exterior_number?'#'+f.exterior_number:'',f.interior_number?'Int. '+f.interior_number:''].filter(Boolean).join(' ');return [line,f.neighborhood?'Col. '+f.neighborhood:'',f.municipality||f.locality,f.state].filter(Boolean).join(', ');}
  // Sucursal de registro: quien puede editar al paciente la asigna (si falta) o la cambia desde aquí, sin ir a Ajustes.
  function branchRow(label,p,branch){var has=!!p.branch_id,name=branch?branch.name:(window.SmylPatientBranch?window.SmylPatientBranch.branchName(p.branch_id):''),can=canEditPatient()&&window.SmylPatientBranch;
    return '<div><dt>'+esc(label)+'</dt><dd'+(name?'':' class="is-empty"')+'>'+esc(name||(has?'Sucursal registrada':'Sin asignar'))+(can?' <button type="button" class="p360-inline-link'+(has?'':' is-warn')+'" data-p360-branch>'+(has?'Cambiar':'Asignar sucursal')+'</button>':'')+'</dd></div>';}
  function assignBranch(s,name){var p=window.pacienteActual;if(!current(s)||!p||!window.SmylPatientBranch)return;
    window.SmylPatientBranch.open({patientId:s.patient,patientName:name||'Paciente',currentBranchId:p.branch_id||null,currentBranchName:p.branch_id&&(((s.branches||[]).find(function(b){return b.id===p.branch_id;})||{}).name)||'',onDone:function(id){
      var pa=window.pacienteActual;if(pa&&pa.id===s.patient)pa.branch_id=id;
      if(!current(s))return;renderDatos(s);
      var label=((s.branches||[]).find(function(b){return b.id===id;})||{}).name||window.SmylPatientBranch.branchName(id);
      var text=label?'Sucursal del paciente: '+label+'.':'Sucursal del paciente actualizada.';
      if(s.datosHost){var ok=n('p','p360-notice',text);ok.dataset.tone='success';ok.setAttribute('role','status');s.datosHost.insertBefore(ok,s.datosHost.firstChild);}
      notify(s,text,'success');
      var again=s.datosHost&&s.datosHost.querySelector('[data-p360-branch]');if(again)again.focus({preventScroll:true});}});}
  function renderDatos(s){
    if(!s.datosHost)return;var p=window.pacienteActual&&window.pacienteActual.id===s.patient?window.pacienteActual:{},name=[p.nombre,p.apellido].filter(Boolean).join(' ');
    var branch=(s.branches||[]).find(function(b){return b.id===p.branch_id;}),pro=(s.professionals||[]).find(function(x){return x.id===p.professional_id;}),birth=p.fecha_nacimiento?date(p.fecha_nacimiento+'T12:00:00')+(age(p.fecha_nacimiento)?' · '+age(p.fecha_nacimiento):''):'';
    var general='<article class="p360-card p360-datos-card"><div class="p360-section-head"><div><span>DATOS GENERALES</span><h2>Información del paciente</h2><p>Contacto y datos de registro. Se usan para citas, mensajes y recordatorios.</p></div>'+(canEditPatient()?'<button type="button" class="btn btn-secondary" data-p360-edit-patient>Editar datos</button>':'')+'</div><dl class="p360-datos-list">'+
      dataRow('Nombre completo',name)+contactRow('Teléfono / WhatsApp',p.telefono)+contactRow('Correo',p.email)+dataRow('Fecha de nacimiento',birth)+dataRow('Género',GENEROS[p.genero]||'')+branchRow('Sucursal',p,branch)+dataRow('Profesional de cabecera',pro?pro.display_name:'',p.professional_id?'Profesional registrado':'Sin asignar')+dataRow('Cómo nos conoció',p.origen)+dataRow('Mensajes por WhatsApp',p.consentimiento_whatsapp?'Autorizados':'',  'Sin autorización')+
      '</dl>'+(p.notas?'<div class="p360-datos-notes"><strong>Notas administrativas</strong><p>'+esc(p.notas)+'</p></div>':'')+'</article>';
    var fiscal='';
    if(s.canFinanceRead){var f=s.fiscal||null,ready=f&&fiscalReady(f),R=window.SmylFiscalRules,canCapture=s.canFinanceManage&&window.SmylFiscalCapture&&R;
      fiscal='<article class="p360-card p360-fiscal-card"><div class="p360-section-head"><div><span>FACTURACIÓN</span><h2>Datos fiscales</h2><p>Solo se usan para emitir su factura (CFDI 4.0). Los ve quien tiene acceso a Cobros.</p></div><span class="p360-fiscal-status" data-state="'+(ready?'ready':f?'incomplete':'empty')+'">'+(ready?'Listos para facturar':f?'Revisar datos':'Sin datos fiscales')+'</span></div>'+
        (f?'<dl class="p360-datos-list">'+dataRow('RFC',f.rfc)+dataRow('Nombre o razón social',f.legal_name)+dataRow('Régimen fiscal',regimeLabel(f.fiscal_regime))+dataRow('Código postal fiscal',f.tax_postal_code)+dataRow('Uso de la factura',useLabel(f.cfdi_use))+dataRow('Correo para la factura',f.email,'Se usará el correo del paciente')+(fiscalAddress(f)?dataRow('Domicilio fiscal',fiscalAddress(f)):'')+(f.sat_status?dataRow('Estatus en el padrón',f.sat_status):'')+'</dl>'+(ready?'':'<p class="p360-fiscal-warning">Algún dato no cumple las reglas del SAT. Revísalo antes de facturar o la factura se rechazará.</p>')
          :'<div class="p360-fiscal-empty"><strong>¿El paciente pidió factura?</strong><p>Sube su Constancia de Situación Fiscal y la IA llena los datos; tú los revisas antes de guardar. El archivo no se guarda.</p></div>')+
        (canCapture?'<div class="p360-actions">'+(f?'<button type="button" class="btn btn-secondary" data-p360-fiscal>Editar datos fiscales</button>':'<button type="button" class="btn btn-primary" data-p360-fiscal>Agregar datos fiscales</button>')+'</div>':(s.canFinanceManage?'':'<p class="p360-readonly">Tu rol puede consultar estos datos, pero no modificarlos.</p>'))+'</article>';}
    s.datosHost.innerHTML='<div class="p360-datos-grid">'+general+fiscal+accountCard(s)+'</div>';
    var acct=s.datosHost.querySelector('[data-p360-account]');if(acct)acct.onclick=function(){closeDatos(s);window.SmylFinance.account(s.patient);};
    s.datosHost.querySelectorAll('[data-p360-edit-patient]').forEach(function(b){b.onclick=editPatient;});
    var bb=s.datosHost.querySelector('[data-p360-branch]');if(bb)bb.onclick=function(){assignBranch(s,name);};
    var fb=s.datosHost.querySelector('[data-p360-fiscal]');if(fb)fb.onclick=function(){window.SmylFiscalCapture.open({tenant:s.tenant,actor:s.actor,patientId:s.patient,patientName:name||'el paciente',current:s.fiscal||{},onError:function(m){notify(s,m,'error');},onSaved:async function(){try{s.fiscal=await q(window.sb.from('smyl_patient_fiscal_profiles').select('*').eq('tenant_id',s.tenant).eq('patient_id',s.patient).maybeSingle());}catch(e){}if(!current(s))return;renderDatos(s);renderFlags(s);notify(s,'Datos fiscales guardados.','success');}});};
  }
  function openDatos(s){if(!current(s)||!s.drawer)return;renderDatos(s);if(!s.drawer.open){if(typeof s.drawer.showModal==='function')s.drawer.showModal();else s.drawer.setAttribute('open','');}var c=s.drawer.querySelector('[data-p360-close-datos]');if(c)c.focus({preventScroll:true});}
  function closeDatos(s){if(s&&s.drawer&&s.drawer.open)s.drawer.close();var b=s&&s.root.querySelector('[data-p360-open-datos]');if(b)b.focus({preventScroll:true});}
  function money(v){return Number(v||0).toLocaleString('es-MX',{style:'currency',currency:'MXN'});}
  // Avisos junto al nombre: solo lo administrativo que pide acción (los ve quien tiene acceso a Cobros).
  function renderFlags(s){if(!s.flagsHost)return;var flags=[];if(s.canFinanceRead){var a=s.account;if(a&&a.due>0)flags.push(['warn',money(a.due)+' por cobrar']);if(s.fiscal&&!fiscalReady(s.fiscal))flags.push(['warn','Revisar datos fiscales']);}
    s.flagsHost.innerHTML=flags.map(function(f){return '<button type="button" class="p360-flag is-'+f[0]+'" data-p360-open-datos>'+esc(f[1])+'</button>';}).join('');s.flagsHost.hidden=!flags.length;s.flagsHost.querySelectorAll('[data-p360-open-datos]').forEach(function(b){b.onclick=function(){openDatos(s);};});}
  async function loadAccount(s){var F=window.SmylFinance;if(!s.canFinanceRead||!F||typeof F.accountSummary!=='function')return;try{var r=await Promise.all([F.accountSummary(s.patient),typeof F.recentMovements==='function'?F.recentMovements(s.patient,5):Promise.resolve([])]);if(!current(s))return;s.account=r[0];s.movements=r[1]||[];}catch(e){s.account=null;s.movements=[];s.accountError=true;}if(!current(s))return;renderFlags(s);if(s.canRead&&s.overview)renderOverview(s);if(s.drawer&&s.drawer.open)renderDatos(s);}
  function accountCard(s){var a=s.account,F=window.SmylFinance;if(!s.canFinanceRead)return '';var body;
    if(s.accountError)body='<p class="p360-readonly">No se pudo consultar la cuenta. Ábrela en Cobros.</p>';
    else if(!a)body=sk('text',{lines:2,label:'Consultando cuenta'});
    else{var status=a.due>0?money(a.due)+' por cobrar':a.credit>0?money(a.credit)+' a favor':a.chargeCount?'Al corriente':'Sin cargos registrados';
      body='<p class="p360-account-balance" data-state="'+(a.overdueCount>0?'overdue':a.due>0?'due':'ok')+'">'+esc(status)+'</p>'+(a.overdueCount>0?'<p class="p360-fiscal-warning">'+a.overdueCount+(a.overdueCount===1?' cargo vencido':' cargos vencidos')+' ('+esc(money(a.overdueAmount))+').</p>':'')+
        ((s.movements||[]).length?'<ul class="p360-move-list">'+s.movements.map(function(m){return '<li class="is-'+m.kind+(m.voided?' is-voided':'')+'"><span><strong>'+esc(m.label)+'</strong><small>'+date(m.at)+(m.voided?' · cancelado':'')+'</small></span><b>'+esc(money(m.amount))+'</b></li>';}).join('')+'</ul>':'');}
    return '<article class="p360-card p360-account-card"><div class="p360-section-head"><div><span>CUENTA</span><h2>Saldo y pagos</h2></div></div>'+body+(F&&typeof F.account==='function'?'<div class="p360-actions"><button type="button" class="btn btn-secondary" data-p360-account>Ver cuenta completa</button></div>':'')+'</article>';}
  // Tras editar con el formulario de paciente, la ficha (mismo paciente) no se reconstruye: refresca encabezado y datos.
  function refreshPatientIdentity(s){var p=window.pacienteActual;if(!current(s)||!p||p.id!==s.patient)return;var name=[p.nombre,p.apellido].filter(Boolean).join(' ')||'Paciente',h=s.root.querySelector('.p360-patient-copy h1');if(h)h.textContent=name;renderDatos(s);}
  async function storePatientFile(s,file,details) {
    function requireCurrent() {
      if (!current(s) || !s.canWrite || !document.getElementById('p-paciente-detalle')?.classList.contains('activa') || (details.isCurrent && !details.isCurrent()))
        throw new Error('El expediente o los permisos cambiaron. Vuelve a abrir el paciente.');
    }
    requireCurrent();
    var photo = details.category === 'clinical_photo', allowed = ['image/jpeg','image/png','image/webp'];
    if (!photo) allowed.push('application/pdf');
    if (!file || !file.size || file.size > (photo ? 10 : 20)*1048576) throw new Error('Selecciona un archivo de hasta '+(photo ? 10 : 20)+' MB.');
    if (!allowed.includes(file.type)) throw new Error('Formato no permitido.');
    var id=details.id || crypto.randomUUID(), safe=file.name.replace(/[^a-zA-Z0-9._-]+/g,'_').slice(-120)||'archivo';
    var path=s.tenant+'/'+s.patient+'/'+id+'/'+safe;
    var hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer());
    var sha=Array.from(new Uint8Array(hash),x=>x.toString(16).padStart(2,'0')).join('');
    var bucket=window.sb.storage.from('smyl-clinical-files');
    try {
      requireCurrent();
      var upload=await bucket.upload(path,file,{contentType:file.type,upsert:false});
      if(upload.error && !(details.id && /duplicate|already exists|409/i.test([upload.error.message,upload.error.statusCode].join(' ')))) throw upload.error;
      await window.SmylSecureFiles.verify(window.sb,'smyl-clinical-files',path,file,sha);
      requireCurrent();
      var row=await rpc('smyl_register_patient_file',{p_id:id,p_patient_id:s.patient,p_appointment_id:details.appointmentId||null,p_category:details.category,p_display_name:file.name,p_storage_path:path,p_mime_type:file.type,p_size_bytes:file.size,p_sha256:sha,p_notes:details.notes||'',p_captured_at:details.capturedAt||null});
      if (!row || row.id !== id || row.patient_id !== s.patient || row.tenant_id !== s.tenant) throw new Error('No se pudo confirmar el original en este expediente.');
      return row;
    } catch(error) {
      // A response can be lost after registration. Recover the same verified original on retry.
      if (details.id && current(s)) {
        try {
          var saved=await q(window.sb.from('smyl_patient_files').select('*').eq('id',id).eq('tenant_id',s.tenant).eq('patient_id',s.patient).maybeSingle());
          if (saved && saved.status==='active' && saved.sha256===sha && saved.storage_path===path) return saved;
        } catch(_) {}
      }
      try { await rpc('smyl_discard_unregistered_file',{p_storage_path:path}); } catch(_) {}
      throw error;
    }
  }
  function announceFile(s,row,indexingFailed) {
    if (!current(s)) return;
    if (!s.files.some(item=>item.id===row.id)) s.files.unshift(row);
    renderOverview(s);
    dispatchEvent(new CustomEvent('smyl:patient-file-created',{detail:{tenant:s.tenant,patient:s.patient,fileId:row.id,category:row.category,indexingFailed:!!indexingFailed}}));
  }
  function openFile(s,options){options=options||{};var photoFlow=options.workflow==='clinical_photo',accept=options.accept||'image/jpeg,image/png,image/webp,application/pdf',title=options.title||'Agregar archivo clínico',copyText=options.description||'Se guardará cifrado en tránsito y dentro del espacio privado de la clínica.',availableTypes=Object.keys(FILE_TYPES).filter(function(k){return photoFlow||k!=='clinical_photo';}),dlg=dialog(s,'<form><h2>'+esc(title)+'</h2><p>'+esc(copyText)+'</p><div class="p360-form-grid"><label>Tipo<select name="category">'+availableTypes.map(function(k){return '<option value="'+k+'">'+FILE_TYPES[k]+'</option>';}).join('')+'</select></label><label>Fecha de captura<input name="captured" type="date"></label><label class="wide">Archivo<input name="file" type="file" accept="'+esc(accept)+'" required></label><label class="wide">Notas<textarea name="notes" maxlength="1000"></textarea></label></div>'+(photoFlow?'<p class="p360-file-clinical-note"><strong>Original clínico.</strong> Se guardará una sola vez. La valoración asistida utilizará este mismo archivo y nunca confirmará hallazgos automáticamente.</p>':'')+'<div class="p360-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary">'+esc(options.submitLabel||'Subir archivo')+'</button></div></form>');
    dlg.querySelector('form').onsubmit=async function(e){
      e.preventDefault();
      var form=e.currentTarget,f=new FormData(form),file=form.elements.file.files[0],row;
      var submit=form.querySelector('.p360-actions .btn-primary');
      if(submit.disabled)return;
      submit.disabled=true;
      try {
        row=await storePatientFile(s,file,{category:f.get('category'),notes:f.get('notes'),capturedAt:f.get('captured')?new Date(f.get('captured')+'T12:00:00').toISOString():null});
        if(typeof options.onSaved==='function')await options.onSaved(row);
        if(!current(s))return;
        s.dialog.close();announceFile(s,row);
        notify(s,options.successMessage||'Archivo verificado y guardado en la ficha privada.','success');
      } catch(err) {
        if(!current(s))return;
        if(row){s.dialog.close();announceFile(s,row,true);}
        notify(s,row?'La fotografía quedó guardada, pero no se pudo preparar para valoración asistida. Puedes abrirla desde Evidencia; no se duplicó el archivo.':msg(err),'error');
      } finally {submit.disabled=false;if(row&&current(s))refreshFiles(s).catch(()=>{});}
    };
  }
  var THUMBS=new Map(),THUMB_TYPES={'image/jpeg':1,'image/png':1,'image/webp':1},THUMB_TTL=240000;
  /* Miniatura: URL firmada de corta vida (5 min) con caché por archivo; solo imágenes de este expediente. */
  function thumbnailUrl(s,id){var f=s.files.find(function(x){return x.id===id;});if(!f||!THUMB_TYPES[f.mime_type]||!f.storage_path)return Promise.resolve(null);var hit=THUMBS.get(f.id);if(hit&&hit.exp>Date.now())return hit.promise;var promise=window.sb.storage.from('smyl-clinical-files').createSignedUrl(f.storage_path,300).then(function(r){return r&&!r.error&&r.data?r.data.signedUrl:null;},function(){return null;});THUMBS.set(f.id,{promise:promise,exp:Date.now()+THUMB_TTL});promise.then(function(url){if(!url)THUMBS.delete(f.id);});return promise;}
  async function openStoredFile(s,id){var f=s.files.find(function(x){return x.id===id;});if(!f)return;try{var result=await window.sb.storage.from('smyl-clinical-files').createSignedUrl(f.storage_path,60);if(result.error)throw result.error;window.open(result.data.signedUrl,'_blank','noopener,noreferrer');}catch(e){notify(s,msg(e),'error');}}
  async function archiveFile(s,id){if(!window.confirm('¿Archivar este archivo? Permanecerá en auditoría y dejará de mostrarse en la ficha activa.'))return;try{await rpc('smyl_archive_patient_file',{p_id:id});await refreshFiles(s);notify(s,'Archivo archivado.','success');}catch(e){notify(s,msg(e),'error');}}
  // Cada pestaña contesta una sola pregunta, en el orden de la visita: Resumen → Consulta → Historia clínica → Tratamiento.
  var TAB_QUESTIONS={overview:'Antes de atender',history:'¿Qué tiene el paciente?',treatment:'¿Qué le vamos a hacer?'};
  // Si el paciente ya llegó a su cita de hoy (o está en consulta), la ficha abre directo en Consulta.
  function arrivedToday(s){var tz=clinicTimezone(s),day=function(value){try{return new Date(value).toLocaleDateString('en-CA',{timeZone:tz});}catch(e){return '';}},today=day(Date.now());return (s.appointments||[]).some(function(a){return a&&(a.status==='arrived'||a.status==='in_progress')&&a.starts_at&&day(a.starts_at)===today;});}
  // Etapa 4 (opción B): Consentimientos viven en Tratamiento y Privacidad en «Datos del paciente». Los módulos esperan la estructura de la Historia
  // (.p360-hc-index + .p360-hc-main); se les da una propia, sin índice. Se montan solo con clinical.read, igual que antes en Historia.
  function movedBandHost(cls){var h=n('div','p360-moved-bands '+cls);h.innerHTML='<div class="p360-hc-index" hidden></div><div class="p360-hc-main"><footer class="p360-hc-footer" hidden></footer></div>';return h;}
  function mountMovedBands(s){if(!s.canRead)return;var opts=function(host){return {host:host,tenant:s.tenant,patient:s.patient,canAct:!!s.canWrite,isCurrent:function(){return current(s);}};};
    if(window.SmylInformedConsent&&s.consentsHost)window.SmylInformedConsent.mount(opts(s.consentsHost));
    if(window.SmylPatientPrivacyPanel&&s.privacyHost){s.privacyHost.hidden=false;window.SmylPatientPrivacyPanel.mount(Object.assign(opts(s.privacyHost),{phone:(window.pacienteActual||{}).telefono||'',patientRow:window.pacienteActual}));}}
  /* En «Consulta» la tarjeta del protocolo ya muestra las alergias: la franja de arriba se oculta (la tarjeta muestra alergias, alertas médicas y el enlace para confirmar) mientras la tarjeta esté montada y la persona pueda escribir. */
  function applySafetyVisibility(s){var host=s.root&&s.root.querySelector('[data-p360-safety]');if(!host)return;var card=s.notesHost&&s.notesHost.querySelector('.nt-live');host.classList.toggle('p360-safety-dup',s.tab==='visits'&&!!s.canWrite&&!!card);}
  function showSection(s,key){
    // Accesos: billing/datos abren el panel lateral; notes/appointments/files viven en «Consulta»; simulations/smile en «Tratamiento» (el diseño de sonrisa va antes del plan).
    if(key==='billing'||key==='datos'){openDatos(s);return;}
    var focus=key==='notes'||key==='appointments'||key==='files'?key:'';if(key==='notes')key='history';else if(key==='appointments'||key==='files')key='overview';if(key==='simulations'||key==='smile')key='treatment';
    var PANELS={overview:['overview'],history:['history','notelist'],visits:['notes'],treatment:['simulations']},panels=PANELS[key]||[key],treatment=key==='treatment',layout=document.getElementById('p-paciente-detalle')&&document.getElementById('p-paciente-detalle').querySelector('.clinic-layout');
    s.tab=key;s.root.querySelectorAll('[data-p360-tab]').forEach(function(b){b.setAttribute('aria-selected',String(b.dataset.p360Tab===key));});
    var question=s.root.querySelector('[data-p360-tab-question]');if(question)question.textContent=TAB_QUESTIONS[key]||'';if(question)question.hidden=!question.textContent;var start=s.root.querySelector('[data-p360-start-visit]');if(start)start.hidden=!(key==='overview'&&s.canRead);
    applySafetyVisibility(s);
    s.root.querySelectorAll('.p360-root > [data-p360-panel]').forEach(function(p){p.hidden=panels.indexOf(p.dataset.p360Panel)===-1;});
    if(layout)layout.classList.toggle('p360-treatment-hidden',!treatment);
    if(s.consentsHost)s.consentsHost.hidden=!treatment;
    if(focus){var target=focus==='appointments'?s.overview.querySelector('[aria-labelledby="p360-visits-title"]'):focus==='files'?s.overview.querySelector('[data-p360-studies]'):s.root.querySelector('.p360-root > [data-p360-panel="notelist"]');if(target&&target.scrollIntoView)target.scrollIntoView({behavior:'smooth',block:'start'});}
  }
  function linkExistingSections(s){var screen=document.getElementById('p-paciente-detalle'),dental=screen.querySelector('.dr-record'),plan=screen.querySelector('.clinic-layout');if(dental){dental.id='p360-dental';dental.dataset.p360External='true';}if(plan){plan.id='p360-plan';plan.dataset.p360External='true';}}
  async function reloadTimeline(s){s.timeline=await rpc('smyl_patient_timeline',{p_patient_id:s.patient,p_limit:100})||[];}
  async function refreshClinical(s){var rows=await Promise.all([q(window.sb.from('smyl_clinical_notes').select('*').eq('tenant_id',s.tenant).eq('patient_id',s.patient).order('created_at',{ascending:false})),reloadTimeline(s)]);s.notes=rows[0]||[];s.addenda=s.notes.length?await q(window.sb.from('smyl_clinical_note_addenda').select('*').eq('tenant_id',s.tenant).in('note_id',s.notes.map(function(n){return n.id;})).order('created_at',{ascending:true}))||[]:[];renderNotes(s);renderOverview(s);}
  function clinicTimezone(s){var rows=(s.branches||[]).filter(function(b){return b&&typeof b.timezone==='string'&&b.timezone;}),row=rows.find(function(b){return b.is_default;})||rows[0];return row?row.timezone:'America/Mexico_City';}
  async function refreshFiles(s){try{s.files=await q(window.sb.from('smyl_patient_files').select('*').eq('tenant_id',s.tenant).eq('patient_id',s.patient).eq('status','active').order('created_at',{ascending:false}))||[];s.filesError=false;s.filesLoaded=true;}catch(error){s.filesError=true;throw error;}await reloadTimeline(s);renderOverview(s);}
  async function load(s){try{var auth=await window.sb.auth.getUser();s.actor=auth.data&&auth.data.user&&auth.data.user.id;var access=await Promise.all([q(window.sb.from('smyl_role_permissions').select('role_id,permission_key').eq('tenant_id',s.tenant)),q(window.sb.from('smyl_member_roles').select('user_id,role_id').eq('tenant_id',s.tenant))]);if(!current(s))return;[s.rolePermissions,s.memberRoles]=access;calculatePermissions(s);if(!s.canRead)s.loadState='restricted';if(!s.canRead&&!s.canFinanceRead){s.root.innerHTML='<div class="p360-no-access"><strong>Ficha restringida</strong><p>Tu rol no permite consultar el expediente clínico ni la información administrativa.</p></div>';return;}var skip=function(value){return Promise.resolve(value);},rows=await Promise.all([s.canRead?q(window.sb.from('smyl_patient_histories').select('*').eq('tenant_id',s.tenant).eq('patient_id',s.patient).maybeSingle()):skip(null),s.canRead?q(window.sb.from('smyl_clinical_notes').select('*').eq('tenant_id',s.tenant).eq('patient_id',s.patient).order('created_at',{ascending:false})):skip([]),s.canRead?q(window.sb.from('smyl_patient_files').select('*').eq('tenant_id',s.tenant).eq('patient_id',s.patient).eq('status','active').order('created_at',{ascending:false})):skip([]),s.canRead?q(window.sb.from('smyl_appointments').select('*').eq('tenant_id',s.tenant).eq('patient_id',s.patient).order('starts_at',{ascending:false}).limit(100)):skip([]),s.canRead?q(window.sb.from('smyl_services').select('id,name').eq('tenant_id',s.tenant)):skip([]),s.canRead?q(window.sb.from('smyl_professionals').select('id,display_name,user_id').eq('tenant_id',s.tenant).eq('active',true)):skip([]),s.canRead?rpc('smyl_patient_timeline',{p_patient_id:s.patient,p_limit:100}):skip([]),s.canFinanceRead?q(window.sb.from('smyl_patient_fiscal_profiles').select('*').eq('tenant_id',s.tenant).eq('patient_id',s.patient).maybeSingle()):skip(null),q(window.sb.from('smyl_branches').select('id,name,timezone,is_default').eq('tenant_id',s.tenant)).catch(function(){return [];})]);if(!current(s))return;[s.history,s.notes,s.files,s.appointments,s.services,s.professionals,s.timeline,s.fiscal,s.branches]=rows;s.addenda=s.canRead&&s.notes.length?await q(window.sb.from('smyl_clinical_note_addenda').select('*').eq('tenant_id',s.tenant).in('note_id',s.notes.map(function(n){return n.id;})).order('created_at',{ascending:true}))||[]:[];if(!current(s))return;s.root.querySelectorAll('[data-p360-clinical]').forEach(function(x){x.hidden=!s.canRead;});if(s.canRead){renderOverview(s);historyForm(s,false);renderNotes(s);mountMovedBands(s);}renderDatos(s);renderFlags(s);loadAccount(s);if(s.canRead){showSection(s,s.tab==='overview'?(arrivedToday(s)?'visits':'overview'):s.tab);}else openDatos(s);if(s.canRead){var upcoming=upcomingAppointment(s);dispatchEvent(new CustomEvent('smyl:patient-summary',{detail:{tenant:s.tenant,patient:s.patient,alerts:H.safetyBand((s.history&&s.history.document)||{}).count,nextAppointment:upcoming&&upcoming.starts_at||null}}));announcePatientContext(s);s.loadState='ready';}if(window.SmylPatientBranch&&window.SmylPatientBranch.logAccess)window.SmylPatientBranch.logAccess(s.patient,'ficha');notify(s,'');loadMilaPending(s);}catch(e){if(current(s)){s.loadState='error';notify(s,'No se pudo cargar la ficha del paciente: '+msg(e),'error');}}}
  function build(screen,layout){var patient=window.pacienteActual;if(!patient||patient._local)return;var root=n('section','p360-root'),name=[patient.nombre,patient.apellido].filter(Boolean).join(' ')||'Paciente',initials=name.split(/\s+/).slice(0,2).map(function(x){return x.charAt(0);}).join('').toUpperCase();root.dataset.patientId=patient.id;var s={token:++sequence,tenant:window.tenantId,patient:patient.id,root:root,tab:'overview',history:null,notes:[],addenda:[],files:[],appointments:[],services:[],professionals:[],timeline:[],timelineExpanded:false,simulationSummary:null,fiscal:null,rolePermissions:[],memberRoles:[]};s.identityStamp=patient.updated_at;state=s;root.innerHTML='<header class="p360-title p360-title-clean"><span class="p360-avatar" aria-hidden="true">'+esc(initials)+'</span><div class="p360-patient-copy"><span class="p360-eyebrow">EXPEDIENTE CLÍNICO'+(patient.record_number ? ' · EXP-'+esc(patient.record_number) : '')+'</span><h1>'+esc(name)+'</h1>'+demographicsLine(patient)+'<div class="p360-admin-flags" data-p360-flags></div></div><button type="button" class="p360-datos-button" data-p360-open-datos>Datos del paciente</button></header><div class="p360-safety" data-p360-safety role="note" aria-label="Alergias y alertas médicas" hidden></div><div class="p360-mila-pending" data-p360-mila-pending role="note" aria-label="Respuestas de MILA sin pasar al expediente" hidden></div><div class="p360-feedback"></div><nav class="p360-tabs" aria-label="Áreas principales de la ficha"><button data-p360-tab="overview" data-p360-clinical>Resumen</button><button data-p360-tab="visits" data-p360-clinical>Consulta</button><button data-p360-tab="history" data-p360-clinical>Historia clínica</button><button data-p360-tab="treatment" data-p360-clinical>Tratamiento</button></nav><div class="p360-tab-head" data-p360-clinical><p class="p360-tab-question" data-p360-tab-question></p><button type="button" class="btn btn-primary p360-tab-primary" data-p360-start-visit hidden>Empezar consulta</button></div><section data-p360-panel="overview" data-p360-clinical></section><section data-p360-panel="history" data-p360-clinical hidden></section><section data-p360-panel="notelist" data-p360-clinical hidden></section><section data-p360-panel="notes" data-p360-clinical hidden></section><section data-p360-panel="simulations" data-p360-clinical hidden></section><dialog class="p360-dialog"></dialog><dialog class="p360-drawer" aria-labelledby="p360-drawer-title"><header class="p360-drawer-head"><div><span>ADMINISTRATIVO</span><h2 id="p360-drawer-title">Datos del paciente</h2></div><button type="button" class="p360-drawer-close" data-p360-close-datos aria-label="Cerrar datos del paciente">Cerrar</button></header><section data-p360-panel="datos"></section><div data-p360-privacy-slot></div></dialog>';s.feedback=root.querySelector('.p360-feedback');s.overview=root.querySelector('[data-p360-panel="overview"]');s.historyHost=root.querySelector('[data-p360-panel="history"]');s.notesHost=root.querySelector('[data-p360-panel="notes"]');s.noteListHost=root.querySelector('[data-p360-panel="notelist"]');s.simulationsHost=root.querySelector('[data-p360-panel="simulations"]');s.datosHost=root.querySelector('[data-p360-panel="datos"]');s.dialog=root.querySelector('dialog.p360-dialog');s.drawer=root.querySelector('dialog.p360-drawer');s.flagsHost=root.querySelector('[data-p360-flags]');root.querySelectorAll('[data-p360-tab]').forEach(function(b){b.onclick=function(){showSection(s,b.dataset.p360Tab);};});s.dialog.onclick=function(e){if(e.target===e.currentTarget)e.currentTarget.close();};s.drawer.onclick=function(e){if(e.target===e.currentTarget)closeDatos(s);};root.querySelector('[data-p360-start-visit]').onclick=function(){showSection(s,'visits');s.root.scrollIntoView({behavior:'smooth',block:'start'});};root.querySelector('[data-p360-open-datos]').onclick=function(){openDatos(s);};root.querySelector('[data-p360-close-datos]').onclick=function(){closeDatos(s);};screen.querySelectorAll('.p360-treatment-consents').forEach(function(x){x.remove();});s.consentsHost=movedBandHost('p360-treatment-consents');s.consentsHost.hidden=true;s.privacyHost=movedBandHost('p360-datos-privacy');s.privacyHost.hidden=true;root.querySelector('[data-p360-privacy-slot]').replaceWith(s.privacyHost);layout.before(root);layout.after(s.consentsHost);layout.classList.add('p360-treatment-hidden');notify(s,'Cargando expediente…');load(s);linkExistingSections(s);}
  function patientContext(s){
    if(!current(s)||!s.canRead)return null;
    var d=Object.assign(defaultHistory(),s.history?s.history.document:{}),clean=function(value){return String(value==null?'':value).trim();};
    var alerts=Object.freeze(arr(d.alerts).map(clean).filter(Boolean).slice(0,40));
    var allergies=Object.freeze(H.recordsOf(d,'allergy').slice(0,H.MAX_RECORDS).map(function(row){return Object.freeze({substance:clean(row.substance),reaction:clean(row.reaction),severity:clean(row.severity),summary:H.summaries.allergy(row)});}));
    var conditions=Object.freeze(H.recordsOf(d,'condition').slice(0,H.MAX_RECORDS).map(function(row){return Object.freeze({name:clean(row.name),diagnosedAt:clean(row.diagnosed_at),status:clean(row.status),summary:H.summaries.condition(row)});}));
    var medications=Object.freeze(H.recordsOf(d,'medication').slice(0,H.MAX_RECORDS).map(function(row){return Object.freeze({name:clean(row.name),dose:clean(row.dose),frequency:clean(row.frequency),reason:clean(row.reason),changedAt:clean(row.changed_at),summary:H.summaries.medication(row)});}));
    var statuses=Object.freeze({alerts:H.status(d,'alerts_status',alerts.length),allergies:H.status(d,'allergies_status',allergies.length),conditions:H.status(d,'conditions_status',conditions.length),medications:H.status(d,'medications_status',medications.length)});
    var pending=Object.freeze(H.pendingLabels(d).slice()),coverage=Object.freeze({done:H.coverage(d),total:6,pending:pending});
    var safetyPending=!H.reviewed(d,'alerts_status',alerts.length)||!H.reviewed(d,'allergies_status',allergies.length),attentionCount=alerts.length+allergies.length;
    return Object.freeze({ready:true,historyRevision:s.history?s.history.revision:0,updatedAt:s.history&&s.history.updated_at||'',canWrite:!!s.canWrite,state:attentionCount?'attention':safetyPending||pending.length?'incomplete':'ready',attentionCount:attentionCount,safetyPending:safetyPending,coverage:coverage,statuses:statuses,alerts:alerts,allergies:allergies,conditions:conditions,medications:medications});
  }
  function announcePatientContext(s){var context=patientContext(s);if(!context)return;dispatchEvent(new CustomEvent('smyl:patient-context-updated',{detail:{tenant:s.tenant,patient:s.patient,historyRevision:context.historyRevision}}));}
  function orthoText(value,max){return String(value==null?'':value).trim().slice(0,max||500);}
  function orthoList(value,max){return arr(value).map(function(item){return orthoText(item,240);}).filter(Boolean).slice(0,max||20);}
  function orthodonticControls(s){
    return s.notes.filter(function(note){return note&&note.document&&note.document.orthodontics;}).map(function(note){
      var source=note.document.orthodontics||{},appliance=source.appliance||{},next=source.nextControl||{},professional=s.professionals.find(function(row){return row.id===note.professional_id;});
      return Object.freeze({
        id:note.id,status:note.status,revision:note.revision,noteType:note.note_type,createdAt:note.created_at||'',signedAt:note.signed_at||'',signedName:orthoText(note.signed_name,160),
        appointmentId:note.appointment_id||null,professionalId:note.professional_id||null,professionalName:professional?orthoText(professional.display_name,160):'',
        treatmentId:source.treatmentId||null,controlType:orthoText(source.controlType,40),phase:orthoText(source.phase,40),
        appliance:Object.freeze({type:orthoText(appliance.type,40),arches:orthoText(appliance.arches,40),currentAligner:Number(appliance.currentAligner)||null,totalAligners:Number(appliance.totalAligners)||null,upperWire:orthoText(appliance.upperWire,80),lowerWire:orthoText(appliance.lowerWire,80),elastics:orthoText(appliance.elastics,160)}),
        changes:Object.freeze(orthoList(source.changes,20)),cooperation:orthoText(source.cooperation,40),hygiene:orthoText(source.hygiene,40),discomfort:orthoText(source.discomfort,80),incidents:Object.freeze(orthoList(source.incidents,20)),
        nextControl:Object.freeze({recommendedWeeks:Number(next.recommendedWeeks)||null,objectives:Object.freeze(orthoList(next.objectives,20))}),patientInstructions:Object.freeze(orthoList(source.patientInstructions,20))
      });
    });
  }
  function orthodonticContext(s){
    return Object.freeze({
      ready:s.loadState==='ready',canWrite:!!s.canWrite,canApprove:!!s.canApprove,
      professionals:Object.freeze(s.professionals.map(function(row){return Object.freeze({id:row.id,name:orthoText(row.display_name,160)}); })),
      appointments:Object.freeze(s.appointments.filter(function(row){return row.status!=='cancelled';}).slice(0,100).map(function(row){return Object.freeze({id:row.id,startsAt:row.starts_at||'',status:row.status||'',professionalId:row.professional_id||null,serviceId:row.service_id||null});}))
    });
  }
  function mount(){var screen=document.getElementById('p-paciente-detalle'),layout=screen&&screen.querySelector('.clinic-layout');if(!layout||!window.pacienteActual||window.pacienteActual._local)return;var existing=screen.querySelector('.p360-root');if(existing&&existing.dataset.patientId===window.pacienteActual.id){if(state){linkExistingSections(state);if(state.identityStamp!==window.pacienteActual.updated_at){state.identityStamp=window.pacienteActual.updated_at;refreshPatientIdentity(state);}}return;}if(existing)existing.remove();build(screen,layout);}
  // Safe longitudinal snapshot for treatment UI. Clinical note bodies never leave this module.
  window.SmylPatientProgress=Object.freeze({
    status:function(tenant,patient){
      var s=state;if(!current(s)||!s.canRead||s.tenant!==tenant||s.patient!==patient)return null;
      var signed=s.notes.filter(function(note){return note.status==='signed';});
      var drafts=s.notes.filter(function(note){return note.status==='draft';});
      var completed=s.appointments.filter(function(appointment){return appointment.status==='completed';});
      var upcoming=s.appointments.filter(function(appointment){return appointment.status!=='cancelled'&&new Date(appointment.starts_at).getTime()>=Date.now();}).sort(function(a,b){return new Date(a.starts_at)-new Date(b.starts_at);});
      var latest=s.notes[0];
      return {ready:true,canWrite:s.canWrite,notes:{total:s.notes.length,signed:signed.length,drafts:drafts.length,latest:latest?{type:latest.note_type,label:noteTitle(latest),status:latest.status,createdAt:latest.created_at,appointmentId:latest.appointment_id||null}:null},appointments:{total:s.appointments.length,completed:completed.length,upcoming:upcoming.length,nextAt:upcoming[0]&&upcoming[0].starts_at||null,lastAt:completed[0]&&completed[0].starts_at||null},timeline:s.timeline.slice(0,4).map(function(item){return {eventType:item.event_type||'',title:item.title||'Actividad clínica',status:item.status||'',eventAt:item.event_at||null};})};
    },
    orthodonticControls:function(tenant,patient){var s=state;if(!current(s)||!s.canRead||s.tenant!==tenant||s.patient!==patient)return null;return orthodonticControls(s);},
    orthodonticContext:function(tenant,patient){var s=state;if(!current(s)||!s.canRead||s.tenant!==tenant||s.patient!==patient)return null;return orthodonticContext(s);},
    newEvolution:function(){var s=state;if(!current(s)||!s.canWrite)return false;showSection(s,'visits');openNote(s,null);var select=s.dialog.querySelector('select[name="type"]');if(select)select.value='progress';return true;}
  });
  window.SmylPatientFiles=Object.freeze({
    access:function(tenant,patient){
      var s=state;if(!current(s)||s.tenant!==tenant||s.patient!==patient)return null;
      return {state:s.loadState||'loading',canRead:!!s.canRead,canWrite:!!s.canWrite};
    },
    guidedOriginals:function(tenant,patient){
      var s=state;if(!current(s)||!s.canRead||s.loadState!=='ready'||s.tenant!==tenant||s.patient!==patient)return [];
      return s.files.filter(row=>row.category==='clinical_photo'&&row.tenant_id===tenant&&row.patient_id===patient&&row.notes?.startsWith('Serie fotográfica guiada ')).map(row=>Object.assign({},row));
    },
    saveGuidedPhoto:async function(tenant,patient,file,details){
      var s=state;if(!current(s)||!s.canRead||!s.canWrite||s.loadState!=='ready'||s.tenant!==tenant||s.patient!==patient)throw new Error('Tu rol no permite guardar fotografías en este expediente.');
      var row=await storePatientFile(s,file,Object.assign({},details,{category:'clinical_photo'}));
      announceFile(s,row);if(current(s))refreshFiles(s).catch(()=>{});return row;
    },
    /* Guarda un archivo clínico sin abrir el cuadro «Agregar archivo» (lo usa Archivos clínicos para agregar varios a la vez).
       Misma validación, mismo almacén privado y mismo registro que el cuadro: solo cambia que no pide los datos otra vez. */
    saveFile:async function(tenant,patient,file,details){
      var s=state;if(!current(s)||!s.canRead||!s.canWrite||s.loadState!=='ready'||s.tenant!==tenant||s.patient!==patient)throw new Error('Tu rol no permite guardar archivos en este expediente.');
      var category=details&&FILE_TYPES[details.category]?details.category:'other',appointmentId=details&&details.appointmentId&&s.appointments.some(function(a){return a.id===details.appointmentId;})?details.appointmentId:null;
      var row=await storePatientFile(s,file,Object.assign({},details,{category:category,appointmentId:appointmentId}));
      announceFile(s,row);if(current(s))refreshFiles(s).catch(()=>{});return row;
    },
    add:function(category,options){var s=state;if(!current(s)||!s.canWrite||!FILE_TYPES[category])return false;openFile(s,options);var select=s.dialog.querySelector('select[name="category"]'),submit=s.dialog.querySelector('form .p360-actions .btn-primary');if(select){select.value=category;if(options&&options.lockCategory)select.closest('label').hidden=true;}if(submit)submit.type='submit';return true;}});
  // Full, read-only evidence feed for clinical workspaces. The compact `files()`
  // summary intentionally keeps its eight-item limit for existing dashboards.
  window.SmylPatientEvidenceFiles=Object.freeze({all:function(tenant,patient){var s=state;if(!current(s)||!s.canRead||s.tenant!==tenant||s.patient!==patient)return null;var counts={};s.files.forEach(function(file){counts[file.category]=(counts[file.category]||0)+1;});return {ready:(s.loadState==='ready'||s.filesLoaded===true)&&!s.filesError,error:s.filesError===true||(s.loadState==='error'&&s.filesLoaded!==true),timezone:clinicTimezone(s),total:s.files.length,counts:counts,items:s.files.map(function(file){return {id:file.id,category:file.category,label:FILE_TYPES[file.category]||'Archivo',name:file.display_name,capturedAt:file.captured_at||'',createdAt:file.created_at||'',size:file.size_bytes||0};})};}});
  function init(){var screen=document.getElementById('p-paciente-detalle');if(!screen)return;document.addEventListener('click',function(e){document.querySelectorAll('.p360-others-menu:not([hidden])').forEach(function(m){if(!m.parentNode.contains(e.target)){m.hidden=true;var b=m.parentNode.querySelector('[data-p360-others-btn]');if(b)b.setAttribute('aria-expanded','false');}});});new MutationObserver(mount).observe(screen,{childList:true,subtree:true});['smyl:case-selection','smyl:dental-context-updated'].forEach(function(name){addEventListener(name,function(event){var s=state,detail=event.detail;if(current(s)&&s.tab==='overview'&&detail&&detail.tenant===s.tenant&&detail.patient===s.patient)renderOverview(s);});});addEventListener('smyl:patient-simulations-updated',function(event){var s=state,detail=event.detail;if(!current(s)||!detail||detail.tenant!==s.tenant||detail.patient!==s.patient)return;s.simulationSummary=detail;if(s.tab==='overview')renderOverview(s);});mount();addEventListener('smyl:clinical-note-created',function(e){var s=state,d=e&&e.detail;if(current(s)&&d&&d.patient===s.patient&&d.tenant===s.tenant)refreshClinical(s);});
  window.SmylPatient360=Object.freeze({context:function(tenant,patient){var s=state;if(!current(s)||s.tenant!==tenant||s.patient!==patient)return null;return patientContext(s);},files:function(tenant,patient){var s=state;if(!current(s)||!s.canRead||s.tenant!==tenant||s.patient!==patient)return null;var counts={};s.files.forEach(function(file){counts[file.category]=(counts[file.category]||0)+1;});return {ready:(s.loadState==='ready'||s.filesLoaded===true)&&!s.filesError,error:s.filesError===true||(s.loadState==='error'&&s.filesLoaded!==true),timezone:clinicTimezone(s),total:s.files.length,counts:counts,items:s.files.slice(0,8).map(function(file){return {id:file.id,category:file.category,label:FILE_TYPES[file.category]||'Archivo',name:file.display_name,capturedAt:file.captured_at||'',createdAt:file.created_at||'',size:file.size_bytes||0};})};},reloadFiles:function(tenant,patient){var s=state;if(!current(s)||!s.canRead||s.tenant!==tenant||s.patient!==patient)return false;refreshFiles(s).catch(function(){});return true;},appointmentOptions:function(tenant,patient){var s=state;if(!current(s)||!s.canRead||s.tenant!==tenant||s.patient!==patient)return [];var since=Date.now()-90*86400000;return s.appointments.filter(function(a){return a.status!=='cancelled'&&new Date(a.starts_at).getTime()>=since;}).sort(function(a,b){return new Date(b.starts_at)-new Date(a.starts_at);}).slice(0,30).map(function(a){var d=new Date(a.starts_at);return {id:a.id,label:d.toLocaleDateString('es-MX',{day:'numeric',month:'short',year:'numeric'})+' · '+d.toLocaleTimeString('es-MX',{hour:'2-digit',minute:'2-digit'})};});},thumbnail:function(tenant,patient,id){var s=state;if(!current(s)||!s.canRead||s.tenant!==tenant||s.patient!==patient)return Promise.resolve(null);return thumbnailUrl(s,id);},openFile:function(tenant,patient,id){var s=state;if(!current(s)||!s.canRead||s.tenant!==tenant||s.patient!==patient||!s.files.some(function(file){return file.id===id;}))return false;openStoredFile(s,id);return true;},open:function(key){var s=state;if(!current(s))return false;if(key==='billing'||key==='datos'){openDatos(s);return true;}var tab=s.root.querySelector('[data-p360-tab="'+key+'"]'),panel=s.root.querySelector('[data-p360-panel="'+key+'"]');if((tab&&tab.hidden)||(!tab&&!panel))return false;showSection(s,key);s.root.scrollIntoView({behavior:'smooth',block:'start'});if(tab)tab.focus({preventScroll:true});return true;},newNote:function(){var s=state;if(!current(s)||!s.canWrite)return false;showSection(s,'visits');openNote(s,null);return true;},forBilling:function(patientId){if(!patientId)return false;window.verPaciente(patientId);var attempts=0;function ready(){var s=state;if(current(s)&&s.patient===patientId&&s.canFinanceRead){openDatos(s);s.root.scrollIntoView({behavior:'smooth',block:'start'});return;}if(attempts++<120)setTimeout(ready,50);}ready();return true;},forAppointment:function(appointment){if(!appointment||!appointment.id||!appointment.patient_id)return false;window.verPaciente(appointment.patient_id);var attempts=0;function ready(){var s=state;if(!current(s)){if(attempts++<100)setTimeout(ready,60);return;}showSection(s,'visits');var existing=s.notes.find(function(note){return note.appointment_id===appointment.id;});if(existing){if(existing.status==='draft'&&s.canWrite)openNote(s,existing);else notify(s,'Esta cita ya tiene una evolución firmada. Agrega una adenda si necesitas corregirla.','success');return;}if(!s.canWrite){notify(s,'Tu rol puede consultar la atención, pero no crear una evolución clínica.','error');return;}openNote(s,null,appointment);}ready();return true;}});}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
