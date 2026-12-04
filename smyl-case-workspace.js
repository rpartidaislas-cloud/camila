/* Case workspace, stage 1: organize existing editors, not a new source of truth.
 * No network, storage, AI or implicit approval. Keep editor nodes and safeguards. */
(function () {
 'use strict';
 const n=(tag,cls,text)=>{const e=document.createElement(tag);e.className=cls||'';if(text!=null)e.textContent=text;return e;};
 const btn=(text,fn,primary=false)=>{const e=n('button',primary?'pc-primary':'pc-secondary',text);e.type='button';e.onclick=fn;return e;};
 const copy=(e,value)=>{if(e.textContent!==value)e.textContent=value;};
 const money=cents=>new Intl.NumberFormat('es-MX',{style:'currency',currency:'MXN',maximumFractionDigits:2}).format(Number(cents||0)/100);
 let active=null;
 const views=new Map();
 const valid=ctx=>ctx&&!ctx.revoked&&ctx.root.isConnected&&window.tenantId===ctx.tenant&&window.pacienteActual?.id===ctx.patient&&document.getElementById('p-paciente-detalle')?.classList.contains('activa');
 const moduleId=id=>id==='photos'||id==='review'?'evaluation':id==='share'?'approval':id;
 const viewKey=ctx=>String(ctx?.tenant||'')+'::'+String(ctx?.patient||'');
 function restoreView(ctx){
  const saved=views.get(viewKey(ctx))||{},stages=['evaluation','plan','approval','followup'],tasks=['context','findings'];
  const requested=saved.task==='evidence'||saved.task==='closure'?'findings':saved.task;
  return {stage:stages.includes(saved.stage)?saved.stage:'evaluation',task:tasks.includes(requested)?requested:'context'};
 }
 function rememberView(ctx){
  if(!ctx?.root?.isConnected)return;
  views.set(viewKey(ctx),{stage:moduleId(ctx.activeStage||'evaluation'),task:ctx.evaluationTask||'context'});
 }
 function showEvaluationTask(ctx,id,focus=true){
  if(!ctx?.evaluationTasks?.[id])return false;
  ctx.evaluationTask=id;
  if(ctx.clinicalMap&&id==='findings'&&ctx.clinicalMap.parentNode!==ctx.reviewPart.body)ctx.reviewPart.body.insertBefore(ctx.clinicalMap,ctx.reviewHelp);
  if(ctx.evaluationFlow)ctx.evaluationFlow.dataset.activeTask=id;
  for(const [key,task] of Object.entries(ctx.evaluationTasks)){
   const selected=key===id;task.panel.hidden=!selected;
   task.button.setAttribute('aria-selected',String(selected));
   task.button.tabIndex=selected?0:-1;
   if(selected)task.button.setAttribute('aria-current','step');else task.button.removeAttribute('aria-current');
  }
  const current=ctx.evaluationTasks[id];
  if(ctx.evaluationMobileProgress)copy(ctx.evaluationMobileProgress,'Paso '+Number(current.index)+' de '+Object.keys(ctx.evaluationTasks).length+' · '+current.title);
  updateEvaluationAction(ctx);
  rememberView(ctx);
  if(focus){const target=ctx.evaluationTasks[id];if(target.button.offsetParent!==null)target.button.focus({preventScroll:true});else{target.panel.tabIndex=-1;target.panel.focus({preventScroll:true});}target.panel.scrollIntoView({block:'start',behavior:'smooth'});}
  return true;
 }
 function evaluationTask(ctx,id,index,title,subtitle){
  const item=n('li',''),button=n('button','cw-evaluation-task'),number=n('span','cw-evaluation-task-number',index),copyBox=n('span','cw-evaluation-task-copy'),stateLabel=n('small','cw-evaluation-task-state','Pendiente');
  button.type='button';button.id='cw-evaluation-task-'+id;button.setAttribute('role','tab');button.setAttribute('aria-controls','cw-evaluation-panel-'+id);copyBox.append(n('strong','',title),n('small','',subtitle));button.append(number,copyBox,stateLabel);button.onclick=()=>showEvaluationTask(ctx,id);button.onkeydown=event=>{if(!['ArrowDown','ArrowRight','ArrowUp','ArrowLeft','Home','End'].includes(event.key))return;event.preventDefault();const ids=Object.keys(ctx.evaluationTasks),at=ids.indexOf(id),next=event.key==='Home'?0:event.key==='End'?ids.length-1:(at+(event.key==='ArrowUp'||event.key==='ArrowLeft'?-1:1)+ids.length)%ids.length;showEvaluationTask(ctx,ids[next]);};item.append(button);ctx.evaluationTaskList.append(item);
  const panel=n('section','cw-evaluation-panel');panel.id='cw-evaluation-panel-'+id;panel.dataset.task=id;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',button.id);const body=n('div','cw-evaluation-panel-body');panel.append(body);ctx.evaluationPanels.append(panel);
  const task={id,index,title,item,button,panel,root:panel,body,badge:stateLabel};ctx.evaluationTasks[id]=task;return task;
 }

 // <impression-glue>
 // ── Impresión diagnóstica ────────────────────────────────────────────────────────────────────────────────────────
 // La conclusión clínica se escribe en el paso de revisión y se guarda como «Valoración del profesional» del plan:
 // es el mismo dato (#clinic-assessment), así que no se escribe dos veces ni hay un segundo guardado.
 const planField=()=>document.getElementById('clinic-assessment');
 function impressionState(ctx,clinical){
  const field=planField(),available=!!clinical?.available&&!!field,text=available?field.value:'';
  const I=window.SmylDiagnosisImpression,written=I?I.isWritten(text):!!String(text).trim();
  if(available&&!clinical.dirty&&!clinical.saving)ctx.impressionSaved=text;
  const form=document.getElementById('clinic-form');
  return {available,text,written,done:!available||written,editable:available&&!form?.disabled,saving:!!clinical?.saving,planApproved:!!clinical?.ready,
   dirty:available&&!!clinical.dirty&&ctx.impressionSaved!==undefined&&text!==ctx.impressionSaved};
 }
 function buildImpression(ctx){
  const root=n('section','cw-impression');root.setAttribute('aria-labelledby','cw-impression-title');
  const head=n('header','cw-impression-head'),titles=n('div',''),title=n('strong','','Tu conclusión clínica');title.id='cw-impression-title';
  titles.append(n('span','cw-kicker','IMPRESIÓN DIAGNÓSTICA'),title,n('p','','Es la conclusión de este caso, no la nota de la visita: la nota de cada consulta se escribe y se firma en Consulta. Escríbela aquí o prepárala con lo que ya confirmaste. Es la misma «Valoración del profesional» del plan: no hay que escribirla dos veces.'));head.append(titles);
  const field=n('textarea','cw-impression-field');field.id='cw-impression-field';field.rows=6;field.maxLength=8000;field.setAttribute('aria-label','Impresión diagnóstica');field.placeholder='Hallazgos y valoración tras revisar al paciente.';
  field.addEventListener('input',()=>{const target=planField();if(!target||target.disabled)return;target.value=field.value;target.dispatchEvent(new Event('input',{bubbles:true}));});
  ctx.impressionDraft=btn('Preparar con hallazgos confirmados',()=>prepareImpression(ctx));
  ctx.impressionVisit=btn('Preparar con lo de esta consulta',()=>prepareImpressionVisit(ctx));ctx.impressionVisit.hidden=true;
  ctx.impressionDictate=btn('Dictar',()=>dictateImpression(ctx));ctx.impressionDictate.dataset.impressionAction='dictate';
  ctx.impressionSave=btn('Guardar impresión',()=>saveImpression(ctx));
  ctx.impressionStatus=n('span','cw-impression-status','');ctx.impressionStatus.setAttribute('role','status');
  const actions=n('div','cw-impression-actions');actions.append(ctx.impressionVisit,ctx.impressionDraft,ctx.impressionDictate,ctx.impressionSave,ctx.impressionStatus);ctx.impressionVisitNote=n('p','cw-impression-note','');ctx.impressionVisitNote.setAttribute('role','status');ctx.impressionVisitNote.hidden=true;
  ctx.impressionPrivacy=n('p','cw-impression-privacy','Al dictar, el navegador procesa tu voz. SMYL no guarda el audio.');ctx.impressionPrivacy.hidden=true;
  root.append(head,field,actions,ctx.impressionVisitNote,ctx.impressionPrivacy);ctx.impressionRoot=root;ctx.impressionField=field;
  return root;
 }
 function renderImpression(ctx,snapshot,imp){
  const root=ctx.impressionRoot,field=ctx.impressionField;if(!root||!field)return;
  root.hidden=!imp.available;if(!imp.available)return;
  field.readOnly=!imp.editable;
  if(document.activeElement!==field&&field.value!==imp.text)field.value=imp.text;
  const drafted=window.SmylDiagnosisImpression?.draft(snapshot)||'';ctx.impressionDrafted=drafted;
  ctx.impressionDraft.disabled=!imp.editable||!drafted;ctx.impressionDraft.title=drafted?'':'Todavía no hay hallazgos confirmados para armar el texto';
  const visitScope=window.SmylEvidenceCenterIntegration?.encounterScope?.(ctx.tenant,ctx.patient)||null;ctx.impressionVisitOpenedAt=visitScope?.openedAt||'';
  ctx.impressionVisit.hidden=!imp.editable||!ctx.impressionVisitOpenedAt||typeof window.SmylEncounters?.findingsSince!=='function';ctx.impressionVisit.disabled=!!ctx.impressionVisitBusy;
  ctx.impressionDictate.hidden=!imp.editable||!window.SmylDentalDictation?.supported?.();
  ctx.impressionSave.disabled=!imp.editable||!imp.dirty||imp.saving;copy(ctx.impressionSave,imp.saving?'Guardando…':'Guardar impresión');
  copy(ctx.impressionStatus,imp.saving?'Guardando…':imp.dirty?(imp.planApproved?'Sin guardar · al guardar, el plan aprobado vuelve a borrador':'Sin guardar'):imp.written?'Guardada con el plan':'Aún sin escribir');
  root.dataset.state=imp.written?(imp.dirty?'dirty':'saved'):'empty';
 }
 function prepareImpression(ctx){
  const field=planField(),mine=ctx.impressionField,I=window.SmylDiagnosisImpression;if(!field||field.disabled||!mine||!I||!ctx.impressionDrafted)return;
  const current=field.value,next=I.merge(current,ctx.impressionDrafted);if(next===current)return;
  if(I.isWritten(current)&&!window.confirm('Ya escribiste una impresión. ¿Agregar al final los hallazgos confirmados? No se borra lo que escribiste.'))return;
  field.value=next;field.dispatchEvent(new Event('input',{bubbles:true}));mine.value=next;mine.focus({preventScroll:true});
 }

 // «Preparar con lo de esta consulta»: hallazgos registrados desde que se abrió la consulta (comparando versiones del odontograma).
 // Es aproximado y de solo lectura; el texto es un borrador que se agrega al final y el profesional edita (mismo criterio que prepareImpression).
 async function prepareImpressionVisit(ctx){
  const field=planField(),mine=ctx.impressionField,I=window.SmylDiagnosisImpression,note=ctx.impressionVisitNote,openedAt=ctx.impressionVisitOpenedAt;
  if(!field||field.disabled||!mine||!I||!note||!openedAt||ctx.impressionVisitBusy)return;
  const say=(text)=>{note.textContent=text;note.hidden=!text;};
  const opened=new Date(openedAt),since=Number.isFinite(opened.getTime())?opened.toLocaleDateString('es-MX',{day:'numeric',month:'short'}):'';
  ctx.impressionVisitBusy=true;ctx.impressionVisit.disabled=true;say('Buscando lo registrado en esta consulta…');
  try{
   // La consulta se abre con la primera nota, receta o consumo, y los hallazgos suelen marcarse antes: la ventana empieza al inicio del día de apertura.
   const dayStart=Number.isFinite(opened.getTime())?new Date(opened.getFullYear(),opened.getMonth(),opened.getDate()).toISOString():openedAt;
   const result=await window.SmylEncounters.findingsSince(ctx.patient,dayStart,null);
   if(!valid(ctx))return;
   const label=event=>window.SmylDentalModel?.findingLabel?.(event)||('Pieza '+event.tooth+' · '+(event.condition||''));
   const drafted=I.draftVisit(result.events,{label,since});
   if(!drafted){say('No se registraron hallazgos nuevos en el odontograma desde el inicio del día en que abriste esta consulta'+(since?' ('+since+')':'')+'. Puedes usar «Preparar con hallazgos confirmados» para armar el texto con todo el expediente.');return;}
   const current=field.value,next=I.merge(current,drafted);
   if(next===current){say('Esos hallazgos ya están en la impresión.');return;}
   if(I.isWritten(current)&&!window.confirm('Ya escribiste una impresión. ¿Agregar al final lo registrado en esta consulta? No se borra lo que escribiste.'))return;
   field.value=next;field.dispatchEvent(new Event('input',{bubbles:true}));mine.value=next;mine.focus({preventScroll:true});
   say('Se agregó lo registrado desde el inicio del día en que abriste esta consulta'+(since?' ('+since+')':'')+'. Revisa y edita el texto: es un borrador.');
  }catch(error){
   say(/smyl_dental_findings_between|PGRST202|42883|schema cache|no disponibles/i.test(String(error&&error.message||''))?'Esta opción todavía no está disponible. Usa «Preparar con hallazgos confirmados».':'No pudimos consultar lo registrado en esta consulta. Intenta de nuevo o usa «Preparar con hallazgos confirmados».');
  }finally{ctx.impressionVisitBusy=false;if(ctx.impressionVisit)ctx.impressionVisit.disabled=false;}
 }
 function focusImpression(ctx){
  showEvaluationTask(ctx,'findings',false);
  const field=ctx.impressionField;if(!field||ctx.impressionRoot?.hidden)return;
  field.scrollIntoView({block:'center',behavior:'smooth'});field.focus({preventScroll:true});
 }
 function saveImpression(ctx){const save=document.getElementById('clinic-save');if(save&&!save.disabled)save.click();}
 function dictateImpression(ctx){
  const field=planField(),mine=ctx.impressionField,Recognition=window.SpeechRecognition||window.webkitSpeechRecognition;
  if(!field||field.disabled||!mine||!Recognition)return;
  if(ctx.impressionListening){try{ctx.impressionListening.stop();}catch(_){}return;}
  const recognition=new Recognition();recognition.lang='es-MX';recognition.continuous=false;recognition.interimResults=false;ctx.impressionListening=recognition;
  ctx.impressionPrivacy.hidden=false;copy(ctx.impressionDictate,'Detener');
  recognition.onresult=event=>{
   const heard=Array.prototype.map.call(event.results,r=>r[0]?.transcript||'').join(' ').replace(/\s+/g,' ').trim();if(!heard)return;
   const base=field.value.replace(/\s+$/,'');field.value=((base?base+' ':'')+heard).slice(0,8000);field.dispatchEvent(new Event('input',{bubbles:true}));mine.value=field.value;
  };
  const finish=()=>{ctx.impressionListening=null;copy(ctx.impressionDictate,'Dictar');};
  recognition.onend=finish;recognition.onerror=finish;
  try{recognition.start();}catch(_){finish();}
 }
 // </impression-glue>
 function updateEvaluationAction(ctx){
  if(!ctx?.evaluationCta)return;
  const task=ctx.evaluationTask||'context',flow=ctx.evaluationFlowState||{};
   ctx.evaluationCta.hidden=false;
  let label='Continuar a revisión',status='Contexto clínico pendiente',disabled=false,action=()=>showEvaluationTask(ctx,'findings');
  if(task==='context'){
   const context=ctx.contextState||{};
   disabled=!context.ready||context.state==='restricted';
   if(context.stale){label='Revisar contexto actualizado';status='El contexto cambió durante esta sesión';action=()=>ctx.openHistoryDrawer?.();}
   else if(context.reviewed){label='Continuar a revisión';status='Contexto revisado en esta sesión';action=()=>showEvaluationTask(ctx,'findings');}
   else{label=context.state==='attention'||context.state==='incomplete'?'Revisado y continuar':'Continuar a revisión';status=context.footer||'Confirma el contexto clínico';action=()=>{if(acknowledgeContext(ctx))showEvaluationTask(ctx,'findings');};}
  }
  else if(task==='findings'){
    status=flow.reviewStatus||ctx.reviewPart?.badge?.textContent||'Completa la revisión profesional';
    if(flow.findingsComplete){
      // Revisión terminada: el botón lleva a lo que falte, en este orden (contexto, impresión, guardado) y por último al plan.
      if(!flow.contextReviewed){label=ctx.contextState?.stale?'Revisar contexto actualizado':'Confirmar contexto';status='Falta confirmar el contexto clínico';action=()=>showEvaluationTask(ctx,'context');}
      else if(!flow.impressionDone){label='Escribir impresión diagnóstica';status='Falta tu impresión diagnóstica';action=()=>focusImpression(ctx);}
      else if(flow.impressionDirty){label=flow.impressionSaving?'Guardando…':'Guardar impresión';status='La impresión diagnóstica no está guardada';disabled=!!flow.impressionSaving;action=()=>saveImpression(ctx);}
      else{label='Continuar al plan';status='Diagnóstico listo para armar el plan';action=()=>open('plan');}
    }
    else if(flow.reviewSource==='radiograph'){
     // La cola ya contiene la única acción clínica de cada estudio. El pie informa avance,
     // pero no abre de nuevo la misma radiografía con otro nombre.
     ctx.evaluationCta.hidden=true;disabled=true;action=()=>{};
    }else{label=flow.reviewLabel||'Continuar revisión';disabled=!!flow.reviewDisabled;action=()=>{if(ctx.reviewAction)ctx.reviewAction();};}
  }
  if(ctx.evaluationFooterStatus)copy(ctx.evaluationFooterStatus,status);
  copy(ctx.evaluationCta,label);ctx.evaluationCta.disabled=disabled;ctx.evaluationAction=action;
  syncDock(ctx);
 }
 // Ruta del tratamiento: cuatro etapas con un estado claro y una sola acción principal.
 const ROUTE=[['evaluation','Diagnóstico'],['plan','Plan de tratamiento'],['approval','Presupuesto y aceptación'],['followup','En tratamiento']];
 const ROUTE_HINT={plan:'Puedes empezarlo; se recomienda confirmar el diagnóstico',approval:'Se habilita al aprobar el plan',followup:'Se habilita al aceptar el presupuesto'};
 // Aviso informativo (no bloquea nada): la exploración bucal de la Historia clínica está incompleta. Se calcula con lo ya cargado.
 function syncExplorationNotice(ctx){
  const el=ctx?.explorationNotice;if(!el)return;
  const status=window.SmylOralExploration?.status?.(ctx.tenant,ctx.patient);
  el.textContent=status?.notice||'';el.hidden=!status?.notice;
 }
 // Aviso (no bloquea): las piezas temporales aún no se presupuestan. Sólo aparece si hay hallazgos temporales vigentes.
 function syncPrimaryNotice(ctx){
  const el=ctx?.primaryNotice;if(!el)return;
  const count=window.SmylDentalProgress?.primaryFindings?.(ctx.tenant,ctx.patient)||0;
  el.textContent=count?'Las piezas temporales aún no se pueden presupuestar; se habilitará en la siguiente fase.':'';el.hidden=!count;
 }
 function open(id,focus=true){
  const ctx=active;if(!valid(ctx))return false;
  const requested=id;id=moduleId(id);if(!ctx.modules[id])return false;
  ctx.activeStage=requested==='approval'||requested==='followup'?requested:id;
  // One working section, without unmounting editors or losing drafts.
  const section=ctx.modules[id];
  // Keep every canonical editor mounted: changing stages only changes visibility.
  for(const [key,m] of Object.entries(ctx.modules)){
   const selected=key===id;m.details.hidden=!selected;m.details.dataset.active=String(selected);
  }
  if(requested==='review'||requested==='photos')showEvaluationTask(ctx,'findings',false);
  if(focus){
   const target=requested==='review'||requested==='photos'?ctx.reviewSection:section.details;
   section.summary.focus({preventScroll:true});(target||section.details).scrollIntoView({block:'start',behavior:'instant'});
  }
  syncNav(ctx);syncDock(ctx);
  rememberView(ctx);
  if(id==='plan'){syncExplorationNotice(ctx);syncPrimaryNotice(ctx);}
  return true;
 }

 function routeViewing(ctx){return ctx.activeStage==='approval'||ctx.activeStage==='followup'?ctx.activeStage:moduleId(ctx.activeStage);}
 function syncRoute(ctx){
  const f=ctx.routeFlags;if(!f||!ctx.nav)return;
  const skipped=f.skipped||{},current=ROUTE.map(r=>r[0]).find(id=>!f.done[id]&&!skipped[id])||'followup';ctx.routeCurrent=current;let done=0;
  ROUTE.forEach(([id],index)=>{const b=ctx.nav[id];if(!b)return;const isDone=!!f.done[id],isSkipped=!!skipped[id]&&!isDone;if(isDone)done++;
   const available=(id==='followup'&&ctx.orthodonticsAvailable&&!isDone&&id!==current)||(id==='plan'&&!isDone&&!isSkipped&&id!==current);
   const tone=isDone?'done':isSkipped?'skipped':id===current?'current':available?'available':'locked',text=isDone?'Listo':isSkipped?'Pendiente · seguiste sin completarlo':id===current?'En curso'+(f.status[id]?' · '+f.status[id]:''):available?(id==='plan'?ROUTE_HINT.plan:'Disponible para controles'):ROUTE_HINT[id]||'';
   b.dataset.route=tone;copy(b.querySelector('.cw-step-num'),isDone?'✓':isSkipped?'!':String(index+1));copy(b.querySelector('.cw-step-status'),text);b.setAttribute('aria-label',b.dataset.label+' · '+text);});
  if(ctx.routeFill)ctx.routeFill.style.width=Math.round(done/ROUTE.length*100)+'%';
  syncDock(ctx);
 }
 // Una sola acción principal, fija al pie: refleja el botón real de la etapa actual (no duplica su lógica).
 function syncDock(ctx){
  if(!ctx?.root||!ctx.routeFlags)return;
  if(!ctx.dock){ctx.dock=n('footer','cw-route-dock');ctx.dock.setAttribute('aria-label','Siguiente paso del tratamiento');const text=n('div','cw-route-dock-text');ctx.dockTitle=n('strong','');ctx.dockSub=n('span','');text.append(ctx.dockTitle,ctx.dockSub);ctx.dockButton=btn('',()=>ctx.dockRun?.(),true);ctx.dock.append(text,ctx.dockButton);ctx.root.append(ctx.dock);
   // Fija a la ventana pero alineada al área de Tratamiento (el contenedor con scroll no admite sticky).
   const place=()=>{if(!ctx.root.isConnected)return;const r=ctx.root.getBoundingClientRect();if(!r.width)return;ctx.dock.style.left=Math.round(r.left)+'px';ctx.dock.style.width=Math.round(r.width)+'px';const nav=document.querySelector('.pro-mobile-nav'),navUp=nav&&getComputedStyle(nav).display!=='none'?nav.offsetHeight:0;ctx.dock.style.bottom=navUp+'px';ctx.dock.dataset.floating=String(navUp>0);};ctx.placeDock=place;if(window.ResizeObserver){ctx.dockObserver=new ResizeObserver(place);ctx.dockObserver.observe(ctx.root);}addEventListener('resize',place,{passive:true});}
  ctx.placeDock?.();
  const order=ROUTE.map(r=>r[0]),current=ctx.routeCurrent||'evaluation',viewing=routeViewing(ctx),label=Object.fromEntries(ROUTE);
  let title='',sub='',action='',disabled=false,hidden=false,run=null;const accessibleFollowup=viewing==='followup'&&ctx.orthodonticsAvailable,flags=ctx.routeFlags,skippedNow=!!(flags.skipped&&flags.skipped.evaluation),operating=accessibleFollowup?'followup':(viewing&&order.includes(viewing)?viewing:current);
  // Solo se bloquea lo que de verdad depende de lo anterior (presupuesto sin plan aprobado, seguimiento sin presupuesto aceptado).
  // El diagnóstico guía: con el plan aprobado se puede seguir y queda constancia de la decisión.
  const lockedApproval=viewing==='approval'&&!flags.done.plan,lockedFollowup=viewing==='followup'&&!accessibleFollowup&&current!=='followup',
   past=!!viewing&&order.includes(viewing)&&order.indexOf(viewing)<order.indexOf(current)&&!!flags.done[viewing];
  if(lockedApproval||lockedFollowup||past){
   const target=lockedApproval?'plan':lockedFollowup?(flags.done.plan?'approval':'plan'):current;
   title=past?'Estás viendo una etapa terminada':'Esta etapa todavía no está disponible';sub=past?'Puedes consultarla o corregirla.':(ROUTE_HINT[viewing]||'')+'.';action='Ir a '+label[target];run=()=>open(target);
  }else if(operating==='evaluation'){
   const cta=ctx.evaluationCta;title='Diagnóstico · '+(ctx.evaluationFooterStatus?.textContent||'en curso');action=cta?.textContent||'Continuar';disabled=!!cta?.disabled;hidden=!cta||cta.hidden;run=()=>ctx.evaluationAction?.();
  }else if(operating==='plan'){
   const checks=ctx.planChecks||{};title='Plan de tratamiento · '+(ctx.routeFlags.status.plan||'');sub=['assessment','treatments'].map(id=>checks[id]?.textContent||'').filter(Boolean).join(' · ');action=ctx.planNext?.textContent||'Aprobar plan';disabled=!!ctx.planNext?.disabled;run=()=>ctx.planNext?.click();
  }else if(operating==='approval'){
   title='Presupuesto · '+(ctx.shareHint?.textContent||'prepáralo desde el plan aprobado');action=ctx.quoteButton?.textContent||'Preparar presupuesto';disabled=!!ctx.quoteButton?.disabled;run=()=>ctx.quoteButton?.click();
  }else{
   const ortho=accessibleFollowup&&ctx.orthodonticsPrimary;title=ortho?'Ortodoncia · seguimiento longitudinal':'En tratamiento · registra cada avance con su evolución';sub=ortho?'Registra el control como borrador clínico y fírmalo desde Consulta.':'El cierre se documenta con una evolución firmada; SMYL no cierra casos automáticamente.';action=ortho?ortho.textContent:(ctx.evolveButton?.textContent||'Registrar evolución');disabled=ortho?ortho.disabled:!ctx.evolveButton||ctx.evolveButton.disabled;run=()=>ortho?ortho.click():ctx.evolveButton?.click();
  }
  if(skippedNow&&(operating==='plan'||operating==='approval'))sub=(sub?sub+' · ':'')+'Diagnóstico pendiente';
  copy(ctx.dockTitle,title);copy(ctx.dockSub,sub);ctx.dockSub.hidden=!sub;copy(ctx.dockButton,action);ctx.dockButton.disabled=disabled;ctx.dockButton.hidden=hidden||!action;ctx.dockRun=run;
 }
 function module(ctx,id,index,title,subtitle){
  const details=n('section','cw-module'),summary=n('header','cw-summary'),text=n('span','cw-module-title');details.dataset.module=id;details.dataset.active='false';summary.id='cw-module-title-'+id;summary.tabIndex=-1;details.setAttribute('aria-labelledby',summary.id);
  const badge=n('span','cw-badge','Por completar'),sub=n('span','cw-subtitle',subtitle);
  text.append(n('strong','',title),sub);summary.append(text,badge);
  const body=n('div','cw-body');details.append(summary,body);ctx.root.append(details);
  const value={details,summary,body,badge,sub};ctx.modules[id]=value;
  return value;
 }
 function treatmentPart(index,title,subtitle){
  const root=n('section','cw-evaluation-part'),head=n('header','cw-evaluation-head'),titleWrap=n('div','cw-evaluation-title'),badge=n('span','cw-part-badge','Por revisar'),body=n('div','cw-evaluation-body');
  titleWrap.append(n('span','cw-part-number',index),n('div','',null));
  titleWrap.lastElementChild.append(n('strong','',title),n('small','',subtitle));
  head.append(titleWrap,badge);root.append(head,body);return {root,head,body,badge};
 }
 function syncNav(ctx){const stage=ctx.activeStage==='approval'||ctx.activeStage==='followup'?ctx.activeStage:moduleId(ctx.activeStage);for(const [id,b] of Object.entries(ctx.nav||{})){const mapped=moduleId(id),selected=!ctx.modules[mapped]?.details.hidden&&(mapped==='followup'?id===stage:mapped===stage);if(selected)b.setAttribute('aria-current','step');else b.removeAttribute('aria-current');}}
 function navState(ctx,id,label,tone='pending'){const button=ctx.nav?.[id];if(!button)return;button.dataset.state=tone;button.dataset.status=label;button.setAttribute('aria-label',button.dataset.label+' · '+label);}
 function state(ctx,id,label,tone='pending'){const m=ctx.modules[id];copy(m.badge,label);m.badge.dataset.state=tone;m.details.dataset.state=tone;for(const navId of Object.keys(ctx.nav||{}))if(moduleId(navId)===id)navState(ctx,navId,label,tone);}
 function partState(part,label,tone='pending'){if(!part)return;copy(part.badge,label);part.badge.dataset.state=tone;part.root.dataset.state=tone;if(part.button)part.button.dataset.state=tone;}
 function contextStatus(value,count){if(count)return count+' '+(count===1?'registro':'registros');return value==='no'?'Ninguno confirmado':value==='unknown'?'No se sabe':value==='yes'?'Falta detalle':'Por confirmar';}
 function contextMetric(label){const root=n('div',''),term=n('dt','',label),value=n('dd','','—'),detail=n('small','','Cargando');root.append(term,value,detail);return {root,value,detail};}
 function setContextMetric(metric,rows,status){const count=rows?.length||0;copy(metric.value,count?String(count):status==='no'?'0':'—');copy(metric.detail,contextStatus(status,count));metric.root.dataset.state=count?'attention':status==='no'?'done':'pending';}
 function renderContextDrawer(ctx){
  const model=ctx.contextState?.model;if(!model||!ctx.historyDrawerBody)return;
  ctx.historyDrawerBody.replaceChildren();
  const intro=n('p','cw-context-meta','Historia v'+model.historyRevision+(model.updatedAt?' · '+shortDate(model.updatedAt):''));ctx.historyDrawerBody.append(intro);
  const group=(title,rows,empty)=>{const section=n('section','cw-history-drawer-group');section.append(n('h4','',title));const list=n('div','');if(rows.length)rows.forEach(row=>{const item=n('article','');item.append(n('strong','',row.title),n('p','',row.detail));list.append(item);});else list.append(n('p','cw-context-meta',empty));section.append(list);ctx.historyDrawerBody.append(section);};
  group('Alertas médicas',(model.alerts||[]).map(value=>({title:'Alerta',detail:value})),'Sin alertas médicas registradas.');
  group('Alergias',(model.allergies||[]).map(row=>({title:row.substance||'Alergia',detail:row.summary||[row.reaction,row.severity].filter(Boolean).join(' · ')||'Sin detalle'})),'Sin alergias registradas.');
  group('Medicamentos',(model.medications||[]).map(row=>({title:row.name||'Medicamento',detail:row.summary||[row.dose,row.frequency].filter(Boolean).join(' · ')||'Sin detalle'})),'Sin medicamentos registrados.');
  group('Condiciones',(model.conditions||[]).map(row=>({title:row.name||'Condición',detail:row.summary||row.status||'Sin detalle'})),'Sin condiciones registradas.');
  const pending=model.coverage?.pending||[];if(pending.length)ctx.historyDrawerBody.append(n('p','cw-context-pending','Por confirmar: '+pending.join(', ')+'.'));
 }
 function openHistoryDrawer(ctx){
  if(!ctx?.historyDrawer)return false;renderContextDrawer(ctx);
  if(typeof ctx.historyDrawer.showModal==='function'&&!ctx.historyDrawer.open)ctx.historyDrawer.showModal();else ctx.historyDrawer.setAttribute('open','');
  ctx.historyDrawerClose?.focus({preventScroll:true});return true;
 }
 function acknowledgeContext(ctx,acceptChanges=false){
  const state=ctx?.contextState;if(!state?.ready||state.state==='restricted')return false;
  if(state.stale&&!acceptChanges){openHistoryDrawer(ctx);return false;}
  ctx.contextReviewSnapshot={historyRevision:state.model.historyRevision};renderContext(ctx);return true;
 }
 function renderContext(ctx){
  if(!ctx?.contextSummary)return null;
  const model=window.SmylPatient360?.context?.(ctx.tenant,ctx.patient)||null;
  if(!model){
   ctx.contextState={ready:false,state:'loading',reviewed:false,stale:false,model:null,footer:'Cargando contexto clínico'};
   if(ctx.contextFingerprint==='loading'){updateEvaluationAction(ctx);return ctx.contextState;}ctx.contextFingerprint='loading';
   ctx.contextSummary.dataset.state='loading';copy(ctx.contextTitle,'Cargando contexto clínico');copy(ctx.contextRevision,'Historia clínica');copy(ctx.contextMeta,'Esperando la información protegida del expediente.');ctx.contextAlerts.replaceChildren(window.SmylSkeleton?window.SmylSkeleton.node('text',{lines:2,label:'Cargando contexto clínico'}):n('p','cw-context-empty','Cargando contexto clínico…'));setContextMetric(ctx.contextMetrics.allergies,[],'pending');setContextMetric(ctx.contextMetrics.medications,[],'pending');setContextMetric(ctx.contextMetrics.conditions,[],'pending');updateEvaluationAction(ctx);return ctx.contextState;
  }
  const stale=!!ctx.contextReviewSnapshot&&ctx.contextReviewSnapshot.historyRevision!==model.historyRevision,reviewed=!!ctx.contextReviewSnapshot&&!stale;
  const attention=[...(model.alerts||[]).map(value=>({title:'Alerta médica',detail:value,tone:'attention'})),...(model.allergies||[]).map(row=>({title:'Alergia · '+(row.substance||'Sin especificar'),detail:row.summary||row.reaction||'Revisa el detalle en la historia.',tone:row.severity==='high'?'critical':'attention'}))];
  const pending=model.coverage?.pending||[],state=stale?'stale':model.state||'incomplete';
  const title=stale?'El contexto cambió':state==='attention'?(model.attentionCount||attention.length)+' '+((model.attentionCount||attention.length)===1?'dato puede':'datos pueden')+' modificar la atención':state==='ready'?'Contexto clínico confirmado':'Hay información clínica por confirmar';
  const footer=stale?'Actualiza la revisión antes de continuar':reviewed?'Contexto revisado en esta sesión':state==='attention'?(model.attentionCount||attention.length)+' por revisar antes de continuar':state==='incomplete'?pending.length+' '+(pending.length===1?'apartado pendiente':'apartados pendientes'):'Confirma el contexto clínico';
  ctx.contextState={ready:!!model.ready,state,reviewed,stale,model,footer};
  const fingerprint=JSON.stringify({historyRevision:model.historyRevision,updatedAt:model.updatedAt,state,reviewed,stale,attention:model.attentionCount,pending,alerts:model.alerts,allergies:model.allergies,conditions:model.conditions,medications:model.medications});
  if(ctx.contextFingerprint===fingerprint){updateEvaluationAction(ctx);return ctx.contextState;}ctx.contextFingerprint=fingerprint;
  ctx.contextSummary.dataset.state=state;copy(ctx.contextTitle,title);copy(ctx.contextRevision,'Historia v'+model.historyRevision+(model.updatedAt?' · '+shortDate(model.updatedAt):''));copy(ctx.contextMeta,footer+'.');
  ctx.contextAlerts.replaceChildren();
  const rows=attention.length?attention:pending.map(label=>({title:label,detail:'Pendiente de confirmar con el paciente.',tone:'pending'}));
  if(!rows.length){const item=n('article','cw-context-alert');item.dataset.state='done';item.append(n('span','','✓'),n('div','',null));item.lastChild.append(n('strong','','Sin alertas conocidas'),n('p','','Estado confirmado en esta versión de la historia.'));ctx.contextAlerts.append(item);}
  else rows.slice(0,3).forEach(row=>{const item=n('article','cw-context-alert');item.dataset.state=row.tone;item.append(n('span','',row.tone==='critical'?'!':row.tone==='attention'?'!':'?'),n('div','',null));item.lastChild.append(n('strong','',row.title),n('p','',row.detail));ctx.contextAlerts.append(item);});
  if(rows.length>3)ctx.contextAlerts.append(n('p','cw-context-more','+'+(rows.length-3)+' datos más en la historia clínica'));
  setContextMetric(ctx.contextMetrics.allergies,model.allergies,model.statuses?.allergies);setContextMetric(ctx.contextMetrics.medications,model.medications,model.statuses?.medications);setContextMetric(ctx.contextMetrics.conditions,model.conditions,model.statuses?.conditions);
  copy(ctx.contextReviewButton,state==='ready'?'Consultar contexto':stale?'Revisar cambios':'Ver detalles');ctx.contextReviewButton.disabled=!model.ready;renderContextDrawer(ctx);updateEvaluationAction(ctx);return ctx.contextState;
 }
 function mountContext(ctx,patient){
  ctx.contextSummary=n('section','cw-context-summary');ctx.contextSummary.setAttribute('aria-labelledby','cw-context-title');
  const head=n('header','cw-context-head'),copyBox=n('div');copyBox.append(n('span','cw-kicker','ANTES DE EVALUAR'),ctx.contextTitle=n('h3','','Cargando contexto clínico'),ctx.contextRevision=n('p','cw-context-meta','Historia clínica'));ctx.contextTitle.id='cw-context-title';ctx.contextReviewButton=btn('Revisar alertas',()=>openHistoryDrawer(ctx));head.append(copyBox,ctx.contextReviewButton);ctx.contextAlerts=n('div','cw-context-alerts');
  const grid=n('dl','cw-context-grid');ctx.contextMetrics={allergies:contextMetric('Alergias'),medications:contextMetric('Medicamentos'),conditions:contextMetric('Condiciones')};grid.append(ctx.contextMetrics.allergies.root,ctx.contextMetrics.medications.root,ctx.contextMetrics.conditions.root);
  const foot=n('footer','cw-context-foot');ctx.contextMeta=n('p','cw-context-meta','Cargando contexto clínico.');const admin=n('details','cw-context-admin');admin.append(n('summary','','Datos administrativos'));const adminGrid=n('dl','');[['Teléfono',patient.telefono||'Sin registrar'],['Correo',patient.email||'Sin registrar'],['Nacimiento',patient.fecha_nacimiento||patient.fechaNacimiento||'Sin registrar']].forEach(([label,value])=>{const item=n('div','');item.append(n('dt','',label),n('dd','',value));adminGrid.append(item);});admin.append(adminGrid);foot.append(ctx.contextMeta,admin);ctx.contextSummary.append(head,ctx.contextAlerts,grid,foot);ctx.contextPart.body.append(ctx.contextSummary);
  ctx.historyDrawer=n('dialog','cw-history-drawer');ctx.historyDrawer.setAttribute('aria-labelledby','cw-history-drawer-title');const drawerHead=n('header',''),drawerTitle=n('div');drawerTitle.append(n('span','cw-kicker','CONTEXTO CLÍNICO'),n('h3','','Historia para esta evaluación'));drawerTitle.lastChild.id='cw-history-drawer-title';ctx.historyDrawerClose=btn('Cerrar',()=>ctx.historyDrawer.close());drawerHead.append(drawerTitle,ctx.historyDrawerClose);ctx.historyDrawerBody=n('div','cw-history-drawer-body');const drawerFoot=n('footer',''),full=btn('Abrir historia completa',()=>{ctx.historyDrawer.close();window.SmylPatient360?.open('history');}),confirm=btn('Marcar como revisado',()=>{if(acknowledgeContext(ctx,true))ctx.historyDrawer.close();},true);drawerFoot.append(full,confirm);ctx.historyDrawer.append(drawerHead,ctx.historyDrawerBody,drawerFoot);ctx.historyDrawer.addEventListener('click',event=>{if(event.target===ctx.historyDrawer)ctx.historyDrawer.close();});ctx.contextPart.body.append(ctx.historyDrawer);ctx.openHistoryDrawer=()=>openHistoryDrawer(ctx);
 }
 function advancedPart(ctx,index){
  const sections=ctx.advancedSections||[];if(index!==1||!ctx.advancedEditor||!sections[index])return false;
  const content={title:'Agregar estudio radiográfico',subtitle:'Completa sólo los datos necesarios y conserva el original en el expediente.',steps:['Describe el estudio','Selecciona el archivo','Revisa y confirma']};
  ctx.advancedEditor.dataset.activePart='radiograph';copy(ctx.advancedTitle,content.title);copy(ctx.advancedSubtitle,content.subtitle);ctx.advancedGuide.replaceChildren();
  content.steps.forEach((label,step)=>{const item=n('span','');item.append(n('b','',String(step+1)),n('small','',label));ctx.advancedGuide.append(item);});
  sections.forEach((section,current)=>{section.hidden=current!==1;section.open=current===1;});return true;
 }
 function reviewPart(ctx,index){
  if(!advancedPart(ctx,index))return false;
  ctx.advancedEditor.hidden=false;
  if(ctx.advancedEditor)ctx.advancedEditor.open=true;
  ctx.advancedEditor?.scrollIntoView({block:'start',behavior:'smooth'});
  return true;
 }
 function openRadiographIntake(){
  const ctx=active;if(!valid(ctx))return false;
  if(!open('photos',false))return false;
  if(ctx.mapFilters?.radiograph)ctx.mapFilters.radiograph.click();
  else{ctx.mapFilter='radiograph';ctx.mapFingerprint='';renderClinicalMap(ctx,ctx.mapSnapshot);}
  if(!reviewPart(ctx,1))return false;
  return ctx.advancedEditor||false;
 }
 function renderEvidenceStrip(ctx,items){
  const strip=n('section','cw-evidence-strip');strip.setAttribute('aria-label','Evidencia clínica del paciente');
  const states={draft:'Sin revisar',review:'En revisión',signed:'Revisada',filed:'Archivado',superseded:'Sustituida'};
  const head=n('header','cw-evidence-strip-head');head.append(n('strong','',items.length?items.length+(items.length===1?' archivo':' archivos'):'Sin evidencia todavía'));
  const add=btn('+ Agregar',()=>{if(!window.SmylEvidenceCenterIntegration?.openAdd?.())window.SmylPatient360?.add?.('other');});add.classList.add('cw-evidence-strip-add');head.append(add);strip.append(head);
  if(!items.length){strip.append(n('p','cw-evidence-empty','Agrega radiografías, fotografías o documentos. Puedes continuar con la evaluación manual.'));return strip;}
  const row=n('ul','cw-evidence-strip-list');
  items.slice(0,12).forEach(item=>{const li=n('li',''),open=btn('',()=>{if(!window.SmylEvidenceCenterIntegration?.openStripItem?.(ctx.tenant,ctx.patient,item.key))showEvaluationTask(ctx,'findings');});open.classList.add('cw-evidence-strip-item');open.dataset.kind=item.modality;open.dataset.status=item.status;
   const tile=n('span','cw-evidence-strip-tile',item.modality==='radiograph_2d'?'RX':item.modality==='photograph'?'F':'DOC');tile.setAttribute('aria-hidden','true');
   if(item.hasThumb)window.SmylEvidenceCenterIntegration?.thumbnail?.(ctx.tenant,ctx.patient,item.key)?.then(url=>{if(!url||!tile.isConnected)return;const img=n('img','');img.alt='';img.onload=()=>{tile.replaceChildren(img);tile.dataset.loaded='true';};img.src=url;}).catch(()=>{});
   const when=Date.parse(item.date),meta=n('span','cw-evidence-strip-meta');meta.append(n('strong','',item.title||item.label),n('small','',[item.label,Number.isFinite(when)?new Date(when).toLocaleDateString('es-MX',{day:'numeric',month:'short',year:'numeric'}):''].filter(Boolean).join(' · ')));
   const state=n('span','cw-evidence-strip-state',states[item.status]||'Sin revisar');state.dataset.state=item.status;open.setAttribute('aria-label',(item.title||item.label)+', '+(states[item.status]||'Sin revisar'));open.append(tile,meta,state);li.append(open);row.append(li);});
  strip.append(row);if(items.length>12)strip.append(n('p','cw-evidence-strip-more','Mostrando los 12 más recientes. El archivo completo está en la pestaña Consulta.'));
  return strip;
 }

 // «Evaluación de la consulta del …»: dice qué visita se está evaluando y deja mirar la evidencia de otra consulta (smyl-visit-scope.js).
 // El selector solo filtra la tira de evidencia para consultar; el avance del Diagnóstico sigue midiéndose con la consulta abierta.
 function renderVisitScope(ctx){
  const host=ctx.visitScope,V=window.SmylVisitScope;if(!host||!V)return;
  const api=window.SmylEvidenceCenterIntegration,scope=api?.encounterScope?.(ctx.tenant,ctx.patient)||null,options=api?.encounterOptions?.(ctx.tenant,ctx.patient)||[];
  if(ctx.visitView&&!options.some(o=>o.id===ctx.visitView))ctx.visitView='';
  const fingerprint=JSON.stringify({scope:scope&&[scope.encounterId,scope.label,scope.linked],options:options.map(o=>[o.id,o.count,o.open]),view:ctx.visitView||''});
  if(ctx.visitScopeFingerprint===fingerprint)return;ctx.visitScopeFingerprint=fingerprint;
  V.render(host,{scope:scope&&{label:scope.label.replace('Atención','Consulta'),linked:scope.linked},options,view:ctx.visitView||'',
   onView:id=>{ctx.visitView=id;ctx.visitScopeFingerprint='';ctx.evidenceFingerprint='';refresh();},
   onToday:window.SmylPatient360?.open?()=>window.SmylPatient360.open('visits'):null});
 }
 function renderEvidenceHistory(ctx,files,dental,entry){
  if(!ctx.evidenceTimeline)return;
  const strip=window.SmylEvidenceCenterIntegration?.stripItems?.(ctx.tenant,ctx.patient,{encounterId:ctx.visitView||''})||null;
  const views=entry?.row?.document?.views||[],studyItems=dental?.studyItems||[],photoState={loaded:dental?.photoLoaded,reviewed:dental?.hasReview,pending:dental?.pending||0,workflowPending:dental?.workflowPending||0,confirmed:dental?.confirmed||0,rejected:dental?.rejected||0},fingerprint=JSON.stringify({files,studyItems,photoState,views:views.length,caseId:entry?.row?.id||'',strip});
  if(ctx.evidenceFingerprint===fingerprint)return;ctx.evidenceFingerprint=fingerprint;ctx.evidenceTimeline.replaceChildren();
  const aiPending=(dental?.pending||0)+(dental?.workflowPending||0)+(dental?.rxPending||0),aiConfirmed=(dental?.confirmed||0)+(dental?.rxConfirmed||0),compatible=views.length+studyItems.length,assistant=n('aside','cw-evidence-assistant');assistant.dataset.state=aiPending?'pending':aiConfirmed?'done':'neutral';
  const head=n('header','cw-evidence-compact'),metrics=n('div','cw-evidence-compact-metrics');const otherFiles=files?.counts?Object.entries(files.counts).filter(([category])=>category!=='clinical_photo'&&category!=='radiograph').reduce((sum,[,value])=>sum+(Number(value)||0),0):Math.max(0,(files?.total||0)-views.length-studyItems.length);[[views.length,'fotografía','fotografías'],[studyItems.length,'radiografía','radiografías'],[otherFiles,'documento','documentos']].forEach(([value,one,many])=>{const item=n('span','');item.append(n('strong','',String(value)),n('small','',value===1?one:many));metrics.append(item);});head.append(metrics);ctx.evidenceTimeline.append(head);
  const assistantCopy=n('div');assistantCopy.append(n('strong','',aiPending?aiPending+' '+(aiPending===1?'sugerencia pendiente':'sugerencias pendientes'):aiConfirmed?'Revisión al día':compatible?'Lista para revisar':'Revisión profesional'),n('p','',aiPending?'La IA sugiere; el dentista confirma.':compatible?'Cada archivo conserva su fuente y fecha.':'Puedes continuar aunque todavía no existan imágenes.'));
  const assistantStats=n('div','cw-evidence-ai-stats');assistantStats.append(n('span','',aiPending+(aiPending===1?' sugerencia pendiente':' sugerencias pendientes')),n('span','',aiConfirmed+(aiConfirmed===1?' sugerencia confirmada':' sugerencias confirmadas')));assistant.append(assistantCopy,assistantStats);ctx.evidenceTimeline.append(assistant);
  const hasRadiographs=studyItems.length>0,rows=[];
  if(views.length){const pending=photoState.pending+photoState.workflowPending,review=photoState.loaded===false?{tone:'neutral',label:'Estado sin comprobar'}:photoState.pending?{tone:'pending',label:photoState.pending+(photoState.pending===1?' sugerencia por confirmar':' sugerencias por confirmar')}:photoState.workflowPending?{tone:'pending',label:photoState.workflowPending+(photoState.workflowPending===1?' etapa por completar':' etapas por completar')}:photoState.confirmed?{tone:'done',label:photoState.confirmed+' confirmada'+(photoState.confirmed===1?'':'s')}:photoState.reviewed?{tone:'done',label:'Revisión completada'}:{tone:'available',label:'IA disponible'};rows.push({kind:'photo',label:'Sesión fotográfica',name:views.length+' fotografía'+(views.length===1?' clínica':'s clínicas'),at:entry?.row?.created_at||'',action:'session',review,button:pending?'Revisar pendientes':photoState.reviewed?'Consultar revisión':'Revisar con IA'});}
  (files?.items||[]).forEach(file=>{if(hasRadiographs&&file.category==='radiograph')return;rows.push({kind:file.category==='radiograph'?'radiograph':'file',label:file.label,name:file.name,at:file.capturedAt||file.createdAt,detail:Math.max(1,Math.round(file.size/1024))+' KB',action:'file',id:file.id,review:{tone:'manual',label:'Revisión profesional'},button:'Abrir'});});
  if(strip){ctx.evidenceTimeline.append(renderEvidenceStrip(ctx,strip));if(hasRadiographs){const foot=n('footer','cw-evidence-history-foot'),previous=btn('Revisar radiografías',()=>{showEvaluationTask(ctx,'findings');ctx.radiographShelf?.scrollIntoView({block:'start',behavior:'smooth'});});previous.classList.add('cw-evidence-previous');foot.append(previous);ctx.evidenceTimeline.append(foot);}return;}
  rows.sort((a,b)=>(Date.parse(b.at)||0)-(Date.parse(a.at)||0));const list=n('div','cw-evidence-list');
  if(!rows.length)list.append(n('p','cw-evidence-empty','Todavía no hay archivos clínicos. Puedes continuar con la evaluación manual.'));
  else{const row=rows[0],article=n('article','cw-evidence-item cw-evidence-latest');article.dataset.kind=row.kind;const icon=n('span','cw-evidence-icon',row.kind==='photo'?'F':row.kind==='radiograph'?'RX':'A'),copyBox=n('div');copyBox.append(n('span','','REGISTRO MÁS RECIENTE'),n('strong','',row.name));const when=Date.parse(row.at),detail=[Number.isFinite(when)?new Date(when).toLocaleDateString('es-MX',{day:'numeric',month:'short',year:'numeric'}):'Sin fecha',row.detail].filter(Boolean).join(' · '),meta=n('div','cw-evidence-meta');meta.append(n('small','',detail));const review=n('span','cw-evidence-review',row.review.label);review.dataset.state=row.review.tone;meta.append(review);copyBox.append(meta);const action=btn(row.button,()=>{if(row.action==='file')window.SmylPatient360?.openFile?.(ctx.tenant,ctx.patient,row.id);else if(row.action==='radiograph'){if(!window.SmylDentalProgress?.openStudy?.(ctx.tenant,ctx.patient,row.id))openRadiographEvidence(ctx);}else if(ctx.selected?.current())ctx.selected.review();});action.classList.add('cw-evidence-open');article.append(icon,copyBox,action);list.append(article);}
  ctx.evidenceTimeline.append(list);if(hasRadiographs){const foot=n('footer','cw-evidence-history-foot'),previous=btn('Revisar radiografías',()=>{showEvaluationTask(ctx,'findings');ctx.radiographShelf?.scrollIntoView({block:'start',behavior:'smooth'});});previous.classList.add('cw-evidence-previous');foot.append(n('p','','Los estudios radiográficos se revisan en su cola dedicada, sin duplicarlos aquí.'),previous);ctx.evidenceTimeline.append(foot);}
 }
 const radiographTypes={panoramic:'Panorámica',periapical:'Periapical',bitewing:'Aleta de mordida',other:'Otra radiografía'};
 function openRadiograph(ctx,id){
  if(!window.SmylDentalProgress?.openStudy?.(ctx.tenant,ctx.patient,id))openRadiographEvidence(ctx);
 }
 function radiographStatus(study){
  if(study.workflow==='unconfirmed')return {tone:'attention',label:'Sin resultado confirmado'};
  if(study.pending)return {tone:'pending',label:study.pending+' '+(study.pending===1?'hallazgo por revisar':'hallazgos por revisar')};
  if(study.confirmed)return {tone:'done',label:study.confirmed+' '+(study.confirmed===1?'hallazgo confirmado':'hallazgos confirmados')};
  if(study.reviewed)return {tone:'done',label:'Revisión completada'};
  return {tone:'neutral',label:'Pendiente de revisión'};
 }
 function radiographDate(value){
  const raw=String(value||'').trim(),dateOnly=raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);let date;
  if(dateOnly)date=new Date(Number(dateOnly[1]),Number(dateOnly[2])-1,Number(dateOnly[3]));else date=new Date(raw);
  return Number.isFinite(date.getTime())?date.toLocaleDateString('es-MX',{day:'numeric',month:'short',year:'numeric'}):'Sin fecha';
 }
 function radiographProgress(study){
  const confirmed=Number(study?.confirmed)||0,rejected=Number(study?.rejected)||0,pending=Number(study?.pending)||0;
  const total=Math.max(0,Number(study?.total)||(confirmed+rejected+pending)),reviewed=Math.min(total,Math.max(0,Number(study?.reviewedCount)||(confirmed+rejected)));
  return {total,reviewed,pending};
 }
 function radiographQueueMatch(study,filter){
  const progress=radiographProgress(study);
  if(filter==='pending')return progress.pending>0||study.workflow==='unconfirmed';
  if(filter==='reviewed')return progress.pending===0&&study.workflow==='completed';
  if(filter==='limited')return study.quality==='limited'||study.quality==='unusable';
  if(filter==='duplicates')return study.isDuplicate===true;
  return true;
 }
 function radiographQuality(study){
  return ({usable:{tone:'done',label:'Imagen utilizable'},limited:{tone:'attention',label:'Calidad limitada'},unusable:{tone:'danger',label:'No utilizable'}})[study.quality]||{tone:'neutral',label:'Calidad no evaluada'};
 }
 function radiographAction(study,canReview=true){
  const progress=radiographProgress(study);
  if(!canReview)return {label:'Ver estudio',state:'read-only'};
  if(study.workflow==='unconfirmed')return {label:'Resolver revisión',state:'unconfirmed'};
  if(progress.pending)return {label:'Revisar '+progress.pending+' '+(progress.pending===1?'sugerencia':'sugerencias'),state:'pending'};
  if(study.reviewed)return {label:'Ver revisión',state:'completed'};
  if(study.hasReview)return {label:'Continuar revisión',state:'in-progress'};
  return {label:'Iniciar revisión',state:'not-started'};
 }
 function renderRadiographShelf(ctx){
  if(!ctx.radiographShelf)return;
  if(ctx.radiographShelf.dataset.canonicalEvidence==='true'){ctx.radiographShelf.hidden=true;return;}
  const studies=[...(ctx.studyItems||[])].sort((a,b)=>(Date.parse(b.date)||0)-(Date.parse(a.date)||0)),tooth=String(ctx.selectedTooth||''),related=tooth?studies.filter(study=>(study.teeth||[]).includes(tooth)):studies,baseVisible=tooth&&related.length?related:studies,queueFilter=studies.length<4?'all':ctx.radiographQueueFilter||'all',visible=baseVisible.filter(study=>radiographQueueMatch(study,queueFilter)),pendingTotal=studies.reduce((sum,study)=>sum+radiographProgress(study).pending,0),unconfirmedTotal=studies.filter(study=>study.workflow==='unconfirmed').length,duplicateTotal=studies.filter(study=>study.isDuplicate).length;
  const fingerprint=JSON.stringify({studies,tooth,queueFilter});if(ctx.radiographShelfFingerprint===fingerprint){ctx.radiographShelf.hidden=!studies.length;return;}ctx.radiographShelfFingerprint=fingerprint;const token=(ctx.radiographPreviewToken||0)+1;ctx.radiographPreviewToken=token;ctx.radiographPreviewObserver?.disconnect();ctx.radiographShelf.replaceChildren();ctx.radiographShelf.hidden=!studies.length;if(!studies.length)return;
  const queueSummary=[studies.length+' '+(studies.length===1?'estudio':'estudios')];if(unconfirmedTotal)queueSummary.push(unconfirmedTotal+' '+(unconfirmedTotal===1?'estudio por revisar':'estudios por revisar'));if(pendingTotal)queueSummary.push(pendingTotal+' '+(pendingTotal===1?'sugerencia pendiente':'sugerencias pendientes'));if(duplicateTotal)queueSummary.push(duplicateTotal+' posible'+(duplicateTotal===1?' duplicado':'s duplicados'));
  const head=n('header','cw-radiograph-shelf-head'),copyBox=n('div'),summary=n('strong','',studies.length?queueSummary.join(' · '):'Sin estudios radiográficos');summary.setAttribute('aria-live','polite');copyBox.append(n('span','cw-kicker','ESTUDIOS RADIOGRÁFICOS'),summary,n('p','',tooth&&related.length?'Mostrando los estudios vinculados con la pieza '+tooth+'.':tooth?'La pieza '+tooth+' no tiene un estudio vinculado; se muestran todos.':'Consulta el avance de cada estudio y abre su revisión profesional.'));head.append(copyBox);
  if(tooth){const clear=btn('Quitar filtro',()=>{ctx.selectedTooth='';ctx.mapFingerprint='';renderClinicalMap(ctx,ctx.mapSnapshot);});clear.classList.add('cw-radiograph-clear');head.append(clear);}ctx.radiographShelf.append(head);
  if(studies.length>=4){const filters=n('div','cw-radiograph-queue-filters');filters.setAttribute('role','group');filters.setAttribute('aria-label','Filtrar estudios radiográficos');[['all','Todos'],['pending','Pendientes'],['reviewed','Revisados'],['limited','Calidad limitada'],['duplicates','Duplicados']].forEach(([id,label])=>{if(id==='duplicates'&&!duplicateTotal)return;const control=btn(label,()=>{ctx.radiographQueueFilter=id;ctx.radiographShelfFingerprint='';renderRadiographShelf(ctx);});control.setAttribute('aria-pressed',String(id===queueFilter));filters.append(control);});ctx.radiographShelf.append(filters);}
  if(!visible.length){const empty=n('div','cw-radiograph-empty cw-radiograph-filter-empty');empty.append(n('span','','RX'),n('div','',null));empty.lastChild.append(n('strong','','No hay estudios en este estado'),n('p','','Cambia el filtro para consultar el resto de la historia radiográfica.'));const reset=btn('Ver todos',()=>{ctx.radiographQueueFilter='all';ctx.radiographShelfFingerprint='';renderRadiographShelf(ctx);});empty.append(reset);ctx.radiographShelf.append(empty);return;}
  const grid=n('div','cw-radiograph-grid'),previewEntries=new WeakMap();grid.setAttribute('role','list');grid.setAttribute('aria-label','Cola de estudios radiográficos');
  const loadPreview=({study,card,placeholder,image})=>Promise.resolve(window.SmylDentalProgress.previewStudy(ctx.tenant,ctx.patient,study.id)).then(blob=>{
   if(!(blob instanceof Blob)||!valid(ctx)||ctx.radiographPreviewToken!==token||!card.isConnected){placeholder.textContent='Vista previa no disponible';return;}
   const url=URL.createObjectURL(blob);let released=false,timer;const release=()=>{if(released)return;released=true;clearTimeout(timer);URL.revokeObjectURL(url);};image.addEventListener('load',()=>{image.hidden=false;placeholder.hidden=true;release();},{once:true});image.addEventListener('error',()=>{placeholder.textContent='Vista previa no disponible';release();},{once:true});timer=setTimeout(release,30000);image.src=url;
  }).catch(()=>{if(card.isConnected)placeholder.textContent='Vista previa no disponible';});
  const observer=typeof IntersectionObserver==='function'?new IntersectionObserver(entries=>entries.forEach(entry=>{if(!entry.isIntersecting)return;const preview=previewEntries.get(entry.target);observer.unobserve(entry.target);if(preview)loadPreview(preview);}),{root:grid,rootMargin:'100px'}):null;ctx.radiographPreviewObserver=observer;
  visible.forEach((study,index)=>{
   const card=n('article','cw-radiograph-card'),media=n('div','cw-radiograph-media'),placeholder=n('span','cw-radiograph-placeholder','RX'),image=n('img'),body=n('div','cw-radiograph-card-body'),meta=n('div','cw-radiograph-card-meta'),status=radiographStatus(study),quality=radiographQuality(study),progress=radiographProgress(study),next=radiographAction(study,ctx.findingsActionState?.dental?.canReviewStudies===true),open=btn(next.label,()=>openRadiograph(ctx,study.id));card.dataset.related=String(!tooth||(study.teeth||[]).includes(tooth));card.dataset.nextAction=next.state;card.setAttribute('role','listitem');image.alt='Vista previa privada de '+study.label;image.hidden=true;media.append(placeholder,image);
   const date=radiographDate(study.date),kind=radiographTypes[study.type]||radiographTypes.other,pieces=(study.teeth||[]).length?'Piezas '+study.teeth.join(', '):'Sin piezas vinculadas';meta.append(n('span','cw-radiograph-kind-date',kind+' · '+date),n('span','cw-radiograph-pieces',pieces));const badges=n('div','cw-radiograph-badges'),badge=n('span','cw-radiograph-status',status.label),qualityBadge=n('span','cw-radiograph-status',quality.label);badge.dataset.tone=status.tone;qualityBadge.dataset.tone=quality.tone;badges.append(badge,qualityBadge);if(study.isDuplicate){const duplicate=n('span','cw-radiograph-status','Posible duplicado exacto');duplicate.dataset.tone='duplicate';badges.append(duplicate);}const progressBox=n('div','cw-radiograph-progress'),progressCopy=progress.total?progress.reviewed+' de '+progress.total+' revisados':study.workflow==='completed'?'Revisión completada sin hallazgos':'Sin hallazgos generados',progressLabel=n('span','',progressCopy),progressTrack=n('span','cw-radiograph-progress-track'),progressFill=n('i','');progressBox.setAttribute('aria-label',progressLabel.textContent);progressFill.style.width=(progress.total?Math.round(progress.reviewed/progress.total*100):study.workflow==='completed'?100:0)+'%';progressTrack.append(progressFill);progressBox.append(progressLabel,progressTrack);const actions=n('div','cw-radiograph-card-actions');actions.append(open);if(window.SmylDentalProgress?.archiveStudy&&ctx.findingsActionState?.dental?.canManageStudies){const menu=n('details','cw-radiograph-more'),summaryAction=n('summary','','Más acciones'),archive=btn('Archivar estudio',()=>{menu.open=false;window.SmylDentalProgress.archiveStudy(ctx.tenant,ctx.patient,study.id);});archive.classList.add('cw-radiograph-remove');menu.append(summaryAction,archive);actions.append(menu);}body.append(n('strong','',study.label),meta,badges,progressBox,actions);card.append(media,body);grid.append(card);
   if(window.SmylDentalProgress?.previewStudy){const preview={study,card,placeholder,image};if(observer){previewEntries.set(card,preview);observer.observe(card);}else if(index<2)loadPreview(preview);}
  });ctx.radiographShelf.append(grid);
 }
 // Las piezas temporales viajan aparte en el resumen (`primaryTeeth`) para que el plan nunca las lea como permanentes.
 const toothItem=(snapshot,tooth)=>snapshot?.teeth?.[tooth]||snapshot?.primaryTeeth?.[tooth]||null;
 function toothAnatomy(tooth){
  const id=String(tooth||''),quadrant=Number(id[0]),position=Number(id[1]),types={1:'Incisivo central',2:'Incisivo lateral',3:'Canino',4:'Primer premolar',5:'Segundo premolar',6:'Primer molar',7:'Segundo molar',8:'Tercer molar'};
  const primaryTypes={1:'Incisivo central temporal',2:'Incisivo lateral temporal',3:'Canino temporal',4:'Primer molar temporal',5:'Segundo molar temporal'};
  if(quadrant>=5&&quadrant<=8&&primaryTypes[position]){
   const arch=quadrant<7?'superior':'inferior',side=quadrant===5||quadrant===8?'derecho':'izquierdo';
   return 'Pieza '+id+' · '+primaryTypes[position]+' '+arch+' '+side;
  }
  if(!types[position]||quadrant<1||quadrant>4)return 'Pieza '+id;
  const arch=quadrant<3?'superior':'inferior',side=quadrant===1||quadrant===4?'derecho':'izquierdo';
  return 'Pieza '+id+' · '+types[position]+' '+arch+' '+side;
 }
 async function drawRadiographCrop(ctx,finding,canvas,marker,status,token){
  const blob=await window.SmylDentalProgress?.previewStudy?.(ctx.tenant,ctx.patient,finding.studyId);if(!(blob instanceof Blob))throw Error('preview');
  let image,revoke=()=>{};try{
   if(typeof createImageBitmap==='function')image=await createImageBitmap(blob);else{const url=URL.createObjectURL(blob);revoke=()=>URL.revokeObjectURL(url);image=await new Promise((resolve,reject)=>{const value=new Image();value.onload=()=>resolve(value);value.onerror=reject;value.src=url;});}
   if(!valid(ctx)||ctx.radiographCropToken!==token||!canvas.isConnected)return;
   const clamp=(value,min,max)=>Math.max(min,Math.min(max,value)),width=image.width||image.naturalWidth,height=image.height||image.naturalHeight,cx=clamp(Number(finding.x),0,1),cy=clamp(Number(finding.y),0,1),boxW=clamp(Number(finding.w)||.07,.02,.6),boxH=clamp(Number(finding.h)||.12,.02,.6),ratio=1.8;
   let cropW=clamp(Math.max(.22,boxW*3.4),.18,.64),cropH=Math.max(.2,boxH*2.8,cropW*width/(ratio*height));cropH=clamp(cropH,.18,.64);cropW=clamp(Math.max(cropW,cropH*ratio*height/width),.18,.72);
   const left=clamp(cx-cropW/2,0,1-cropW),top=clamp(cy-cropH/2,0,1-cropH),context=canvas.getContext('2d',{alpha:false});canvas.width=720;canvas.height=400;context.drawImage(image,left*width,top*height,cropW*width,cropH*height,0,0,canvas.width,canvas.height);
   marker.style.left=((cx-boxW/2-left)/cropW*100)+'%';marker.style.top=((cy-boxH/2-top)/cropH*100)+'%';marker.style.width=(boxW/cropW*100)+'%';marker.style.height=(boxH/cropH*100)+'%';canvas.hidden=false;marker.hidden=false;status.hidden=true;
  }finally{image?.close?.();revoke();}
 }
 function renderToothRadiographContext(ctx,tooth){
  const host=ctx.mapInspectorRadiographs;if(!host)return;host.replaceChildren();host.hidden=(ctx.mapFilter||'all')!=='radiograph'||!tooth;if(host.hidden)return;
  const context=window.SmylDentalProgress?.toothRadiographContext?.(ctx.tenant,ctx.patient,tooth);
  host.setAttribute('aria-live','polite');host.append(n('span','cw-kicker','RADIOGRAFÍA RELACIONADA'));
  if(!context){host.append(n('p','cw-help','No pudimos verificar el detalle radiográfico de esta pieza. Abre el estudio para revisarlo.'));return;}
  const studies=Array.isArray(context.studies)?context.studies:[],findings=Array.isArray(context.findings)?context.findings:studies.flatMap(study=>(Array.isArray(study.findings)?study.findings:[]).map(finding=>({...finding,studyId:finding.studyId||study.id,studyLabel:finding.studyLabel||study.label})));
  if(!findings.length){host.append(n('p','cw-help',studies.length?'Esta pieza no tiene señales radiográficas registradas.':'No hay estudios vinculados con esta pieza.'));return;}
  const ordered=[...findings].sort((a,b)=>(a.state==='confirmed'?-1:0)-(b.state==='confirmed'?-1:0)),preview=n('figure','cw-radiograph-crop'),caption=n('figcaption'),captionTitle=n('strong'),captionMeta=n('span'),view=n('div','cw-radiograph-crop-view'),canvas=n('canvas'),marker=n('span','cw-radiograph-crop-marker'),loading=n('span','cw-radiograph-crop-loading','Preparando recorte…'),detail=n('p','cw-radiograph-crop-detail'),switcher=n('div','cw-radiograph-crop-switcher'),open=btn('Abrir estudio completo',()=>{});canvas.hidden=true;marker.hidden=true;canvas.setAttribute('role','img');canvas.setAttribute('aria-label','Recorte de la radiografía correspondiente a la pieza '+tooth);caption.append(captionTitle,captionMeta);view.append(canvas,marker,loading);preview.append(caption,view,detail);open.classList.add('cw-radiograph-crop-open');
  const buttons=ordered.map((finding,index)=>{const control=btn(ordered.length===1?'Señal vinculada':'Señal '+(index+1),()=>select(finding,control));control.dataset.state=finding.state||'pending';control.setAttribute('aria-label','Mostrar señal '+(index+1)+' de la pieza '+tooth);switcher.append(control);return control;});
  const select=(finding,control)=>{buttons.forEach(button=>button.setAttribute('aria-pressed',String(button===control)));const study=studies.find(value=>value.id===finding.studyId),state=({pending:'Por revisar',confirmed:'Confirmada',corrected:'Corregida',rejected:'Descartada'})[finding.state]||'Sin decisión';copy(captionTitle,study?.label||finding.studyLabel||'Estudio radiográfico');copy(captionMeta,[state,study?radiographDate(study.date):''].filter(Boolean).join(' · '));copy(detail,finding.text||finding.sourceText||'Señal radiográfica por comprobar.');open.onclick=()=>openRadiograph(ctx,finding.studyId);canvas.hidden=true;marker.hidden=true;loading.hidden=false;loading.textContent=Number.isFinite(finding.x)&&Number.isFinite(finding.y)?'Preparando recorte…':'Esta señal no tiene un recuadro guardado.';const token=(ctx.radiographCropToken||0)+1;ctx.radiographCropToken=token;if(Number.isFinite(finding.x)&&Number.isFinite(finding.y))drawRadiographCrop(ctx,finding,canvas,marker,loading,token).catch(()=>{if(valid(ctx)&&ctx.radiographCropToken===token&&loading.isConnected){loading.hidden=false;loading.textContent='No pudimos mostrar el recorte. Abre el estudio completo.';}});};
  host.append(preview);if(ordered.length>1)host.append(switcher);host.append(open);select(ordered[0],buttons[0]);
 }
 function periodontalEditor(ctx){
  const access=()=>valid(ctx)?window.SmylDentalProgress?.periodontal?.(ctx.tenant,ctx.patient):null;
  if(!ctx.perioEditor&&ctx.perioHost&&window.SmylPeriodontalReview&&access()){
   ctx.perioEditor=window.SmylPeriodontalReview.mount(ctx.perioHost,{
    tenantId:ctx.tenant,patientId:ctx.patient,tooth:ctx.selectedTooth||'',
    preferenceKey:window.miUsuario?.id ? ctx.tenant+':'+window.miUsuario.id : '',
    getState:()=>access()?.getState()||{ready:false,canRead:false,canEdit:false},
    onChange:patch=>access()?.onChange(patch)??false,onStart:date=>access()?.onStart(date)??false,
    onApplyBatch:patches=>access()?.onApplyBatch(patches)??false,
    onSave:options=>access()?.onSave(options)??false,onHistory:()=>access()?.onHistory()??false,
    getFindings:tooth=>access()?.getFindings(tooth)||[],
    onSelectTooth:tooth=>{if(valid(ctx)){ctx.selectedTooth=String(tooth);renderClinicalMap(ctx,ctx.mapSnapshot);}}
   });
  }
  return ctx.perioEditor;
 }
 function disposePeriodontal(ctx){
  if(ctx?.perioEditor){ctx.perioEditor.destroy();ctx.perioEditor=null;ctx.mapFingerprint='';}
  ctx?.guidedPhotos?.dispose();if(ctx)ctx.guidedPhotos=null;
 }
 async function openChairside(tool,tenant,patient,{isCurrent=()=>true}={}){
  if(!['periodontal','guided-photos'].includes(tool))throw new Error('Herramienta clínica desconocida.');
  const screen=document.getElementById('p-paciente-detalle');
  const samePatient=()=>tenant&&patient&&window.tenantId===tenant&&window.pacienteActual?.id===patient&&
   !window.pacienteActual._local&&screen?.classList.contains('activa');
  const moduleReady=tool==='periodontal'?window.SmylPeriodontalReview&&window.SmylDentalProgress?.access:window.SmylGuidedPhotos?.open;
  if(!moduleReady||!window.SmylPatientFiles?.access||!window.SmylPatient360?.open)throw new Error('La herramienta clínica no terminó de cargar. Actualiza la página y vuelve a intentarlo.');
  const deadline=Date.now()+30000;
  while(Date.now()<deadline){
   if(!isCurrent()||!samePatient())throw new Error('Cambió el paciente o se canceló la apertura.');
   const ctx=active,profile=window.SmylPatientFiles.access(tenant,patient);
   const dental=tool==='periodontal'?window.SmylDentalProgress.access(tenant,patient):null;
   const access=tool==='periodontal'?[profile,dental]:[profile];
   if(access.some(item=>item?.state==='error'))throw new Error('No se pudo cargar el expediente clínico. Vuelve a abrirlo para reintentar.');
   if(access.some(item=>item?.state==='restricted'||(item?.state==='ready'&&!item.canRead)))throw new Error('Tu rol no permite consultar el expediente clínico.');
   if(ctx?.revoked&&ctx.patient===patient&&ctx.tenant===tenant)throw new Error('La sesión cambió. Vuelve a abrir el expediente.');
   if(valid(ctx)&&ctx.patient===patient&&ctx.tenant===tenant&&access.every(item=>item?.state==='ready')){
    if(tool==='guided-photos'&&!profile.canWrite)throw new Error('Tu rol no permite guardar fotografías en este expediente.');
    const current=()=>valid(ctx)&&ctx===active&&samePatient();
    if(!window.SmylPatient360.open('treatment')||!open('review',false))throw new Error('No se pudo abrir la revisión profesional del paciente.');
    if(tool==='periodontal'){
     const editor=periodontalEditor(ctx);
     if(!editor||!window.SmylDentalProgress.periodontal(tenant,patient)?.getState()?.ready)throw new Error('El periodontograma no está disponible. Vuelve a cargar el expediente.');
     ctx.mapFilter='periodontal';ctx.mapFingerprint='';renderClinicalMap(ctx,window.SmylDentalProgress.map?.(tenant,patient,ctx.selected?.row?.id));
     ctx.mapFilters?.periodontal?.focus({preventScroll:true});editor.open('chart');
    }else{
     ctx.guidedPhotos?.dispose();
     ctx.guidedPhotos=await window.SmylGuidedPhotos.open({tenant,patient,current,mayOpen:isCurrent,patientName:[window.pacienteActual.nombre,window.pacienteActual.apellido].filter(Boolean).join(' ')||'este paciente'});
    }
    return true;
   }
   await new Promise(resolve=>setTimeout(resolve,80));
  }
  throw new Error('El expediente tardó en cargar. Revisa la conexión y vuelve a intentarlo.');
 }
 function renderMapInspector(ctx,snapshot,totals){
  if(!ctx.mapInspectorTitle)return;
  const tooth=ctx.selectedTooth,item=tooth?toothItem(snapshot,tooth)||{}:null,radiographMode=(ctx.mapFilter||'all')==='radiograph';
  ctx.mapInspector.dataset.empty=String(!tooth);
  copy(ctx.mapInspectorTitle,tooth?toothAnatomy(tooth):'Selecciona una pieza');
  copy(ctx.mapInspectorMeta,tooth?(ctx.mapFilter==='radiograph'?'Revisa el recorte y la conclusión vinculada.':'Consulta la evidencia vinculada a esta pieza.'):'El mapa conserva la selección mientras cambias de capa.');
  ctx.mapInspectorFacts.replaceChildren();
  const addFact=(value,label,tone='neutral')=>{if(!value)return;const fact=n('span','cw-map-inspector-fact',String(value)+' '+label);fact.dataset.value=String(value);fact.dataset.tone=tone;ctx.mapInspectorFacts.append(fact);};
   if(tooth){
    if(item.periodontalSites&&ctx.mapFilter==='all')addFact(item.periodontalSites,'de 6 sitios periodontales registrados','neutral');
    addFact((item.findings||item.manual)?(item.findings||1):0,(item.findings||0)===1?'hallazgo clínico':'hallazgos clínicos',item.status==='done'?'done':'neutral');addFact(item.photo||0,'foto'+(item.photo===1?'':'s'),'done');addFact(item.radiograph||0,'hallazgo'+(item.radiograph===1?' RX':'s RX'),'done');addFact(item.pending||0,'por revisar','pending');
   if(!ctx.mapInspectorFacts.childElementCount)ctx.mapInspectorFacts.append(n('span','cw-map-inspector-fact','Sin registros en esta pieza'));
   const status={pending:'Pendiente de seguimiento',following:'En seguimiento',done:'Tratamiento realizado'}[item.status];
    copy(ctx.mapInspectorStatus,item.findings?item.findings+' '+(item.findings===1?'condición registrada por cara':'condiciones registradas por cara'):item.manual?(status||'Notas clínicas anteriores disponibles'):item.pending?'Sugerencias pendientes de revisión':'Sin valoración clínica registrada');
  }else{
   if((ctx.mapFilter||'all')==='radiograph'){addFact((ctx.studyItems||[]).length,'estudio'+((ctx.studyItems||[]).length===1?'':'s'),'done');addFact(totals.radiograph,'hallazgo'+(totals.radiograph===1?' confirmado':'s confirmados'),'done');addFact(totals.radiographPending,'por revisar','pending');}
   else{addFact(totals.annotated,'piezas relacionadas','done');addFact(totals.pending,'por revisar','pending');}
   if(!ctx.mapInspectorFacts.childElementCount)ctx.mapInspectorFacts.append(n('span','cw-map-inspector-fact','Sin registros en esta capa'));
   copy(ctx.mapInspectorStatus,'Selecciona una pieza para ver su contexto sin abrir el editor.');
  }
  ctx.mapInspectorStatus.hidden=!!tooth&&radiographMode;
  renderToothRadiographContext(ctx,tooth);
   const context=tooth?window.SmylDentalProgress?.findingsForTooth?.(ctx.tenant,ctx.patient,tooth):null;
   ctx.mapFindingEditor?.update?.({tooth:tooth||'',findings:context?.findings||[],evidenceSources:context?.evidenceSources||[],legacy:context?.legacy||null,canWrite:context?.canWrite!==false,ready:!!context?.ready});
   if(ctx.mapFindingEditorHost)ctx.mapFindingEditorHost.hidden=radiographMode;
   if(ctx.mapFilter==='periodontal'){
    ctx.mapFindingEditorHost.hidden=true;
    ctx.mapInspectorStatus.hidden=true;
    ctx.mapInspectorFacts.replaceChildren();
    copy(ctx.mapInspectorMeta,tooth?String(item?.periodontalSites||0)+' de 6 sitios con registro':'Elige la pieza que vas a explorar.');
   }
   ctx.mapEdit.hidden=radiographMode||!tooth||!context?.legacy;
   ctx.mapEdit.disabled=!snapshot?.ready||!tooth;
   periodontalEditor(ctx)?.update({tooth:tooth&&!/^[5-8]/.test(tooth)?tooth:''});
 }
  function openClinicalPhotoIntake(ctx){
   showEvaluationTask(ctx,'findings');
   requestAnimationFrame(()=>window.SmylEvidenceCenterIntegration?.openAdd?.('photograph'));
  }
  function openRadiographEvidence(ctx){
   showEvaluationTask(ctx,'findings');
   requestAnimationFrame(()=>window.SmylEvidenceCenterIntegration?.openAdd?.('radiograph_2d'));
  }
  function openClinicalPhotoReview(ctx,studyId){
   showEvaluationTask(ctx,'findings');
   requestAnimationFrame(()=>{const section=document.querySelector('.scpr-root');section?.scrollIntoView({block:'start',behavior:'smooth'});if(studyId)window.SmylClinicalPhotoReview?.open?.(studyId);else window.SmylClinicalPhotoReview?.openFirst?.();});
  }
 function syncFindingsAction(ctx){
  const state=ctx.findingsActionState;if(!state)return;
  const filter=ctx.mapFilter||'all',baseDisabled=!!state.reviewDisabled,data=ctx.sourceData||{};
   let label='Seleccionar una pieza',disabled=baseDisabled,action=()=>ctx.mapHost?.scrollIntoView({block:'center',behavior:'smooth'}),reviewSource='tooth',reviewStatus='';
  if(state.findingsComplete){
   if(!state.contextReviewed){label='Confirmar contexto';action=()=>showEvaluationTask(ctx,'context');}
   else if(!state.impressionDone){label='Escribir impresión diagnóstica';action=()=>focusImpression(ctx);}
   else{label='Continuar al plan';action=()=>open('plan');}
  }
  else if(filter==='periodontal'){
   const status=state.dental?.periodontalStatus||'',closed=status==='closed';
   label=closed?'Ver control cerrado':ctx.selectedTooth?'Registrar pieza '+ctx.selectedTooth:status==='draft'?'Continuar control':'Iniciar control periodontal';
   reviewSource='periodontal';reviewStatus=closed?'Control periodontal cerrado':state.dental?.dirty?'Cambios pendientes de guardar':status==='draft'?'Control periodontal en curso':'Sin control periodontal';
   disabled=!state.dental?.ready||!!state.dental?.busy;
   action=()=>periodontalEditor(ctx)?.open(ctx.selectedTooth?'tooth':'chart');
  }
  else if(filter==='manual'){
   label=ctx.selectedTooth?'Editar pieza '+ctx.selectedTooth:'Seleccionar una pieza';
   action=()=>ctx.selectedTooth?window.SmylDentalProgress?.openTooth(ctx.tenant,ctx.patient,ctx.selectedTooth):ctx.mapHost?.scrollIntoView({block:'center',behavior:'smooth'});
  }else if(filter==='photo'){
     reviewSource='photo';
    if(state.photoPending){label='Revisar fotografías pendientes';disabled=false;action=()=>openClinicalPhotoReview(ctx,state.firstPendingPhotoStudy||state.firstPhotoStudy);}
    else if(!state.photoCount){label='Agregar fotografías';disabled=false;action=()=>openClinicalPhotoIntake(ctx);}
    else{label=state.hasReview?'Revisar fotografías':'Analizar fotografías';disabled=false;action=()=>openClinicalPhotoReview(ctx,state.firstPhotoStudy);}
  }else if(filter==='radiograph'){
     reviewSource='radiograph';
    disabled=!state.dental?.ready||!!state.dental?.busy||state.dental?.canManageStudies===false;
    if(state.rxPending){label='Revisar '+state.rxPending+' '+(state.rxPending===1?'sugerencia':'sugerencias');reviewStatus='Faltan '+state.rxPending+' '+(state.rxPending===1?'sugerencia por revisar':'sugerencias por revisar');action=()=>{if(!data.firstStudy||!window.SmylDentalProgress?.openStudy?.(ctx.tenant,ctx.patient,data.firstStudy))openRadiographEvidence(ctx);};}
    else if(state.rxUnresolved){label='Continuar revisión';reviewStatus='Faltan '+state.rxUnresolved+' '+(state.rxUnresolved===1?'estudio por revisar':'estudios por revisar');action=()=>{if(!data.firstStudy||!window.SmylDentalProgress?.openStudy?.(ctx.tenant,ctx.patient,data.firstStudy))openRadiographEvidence(ctx);};}
    else if(data.firstStudy){label='Ver revisión';reviewStatus='Los estudios radiográficos están revisados';action=()=>{if(!window.SmylDentalProgress?.openStudy?.(ctx.tenant,ctx.patient,data.firstStudy))openRadiographEvidence(ctx);};}
    else{label='Agregar radiografía';reviewStatus='Todavía no hay estudios radiográficos';action=()=>openRadiographEvidence(ctx);}
  }else if(filter==='pending'){
    if(state.photoPending){reviewSource='photo';label='Revisar fotografías pendientes';disabled=false;action=()=>openClinicalPhotoReview(ctx,state.firstPendingPhotoStudy||state.firstPhotoStudy);}
    else if(state.rxPending){reviewSource='radiograph';label='Revisar '+state.rxPending+' '+(state.rxPending===1?'sugerencia':'sugerencias');reviewStatus='Faltan '+state.rxPending+' '+(state.rxPending===1?'sugerencia por revisar':'sugerencias por revisar');action=()=>{if(!data.firstStudy||!window.SmylDentalProgress?.openStudy?.(ctx.tenant,ctx.patient,data.firstStudy))openRadiographEvidence(ctx);};}
    else if(state.rxUnresolved){reviewSource='radiograph';label='Continuar revisión';reviewStatus='Faltan '+state.rxUnresolved+' '+(state.rxUnresolved===1?'estudio por revisar':'estudios por revisar');action=()=>{if(!data.firstStudy||!window.SmylDentalProgress?.openStudy?.(ctx.tenant,ctx.patient,data.firstStudy))openRadiographEvidence(ctx);};}
   else{label=ctx.selectedTooth?'Editar pieza '+ctx.selectedTooth:'Seleccionar una pieza';action=()=>ctx.selectedTooth?window.SmylDentalProgress?.openTooth(ctx.tenant,ctx.patient,ctx.selectedTooth):ctx.mapHost?.scrollIntoView({block:'center',behavior:'smooth'});}
   }else if(state.photoPending){reviewSource='photo';label='Revisar fotografías pendientes';disabled=false;action=()=>openClinicalPhotoReview(ctx,state.firstPendingPhotoStudy||state.firstPhotoStudy);}
   else if(state.rxPending){reviewSource='radiograph';label='Revisar '+state.rxPending+' '+(state.rxPending===1?'sugerencia':'sugerencias');reviewStatus='Faltan '+state.rxPending+' '+(state.rxPending===1?'sugerencia por revisar':'sugerencias por revisar');action=()=>{if(!data.firstStudy||!window.SmylDentalProgress?.openStudy?.(ctx.tenant,ctx.patient,data.firstStudy))openRadiographEvidence(ctx);};}
   else if(state.rxUnresolved){reviewSource='radiograph';label='Continuar revisión';reviewStatus='Faltan '+state.rxUnresolved+' '+(state.rxUnresolved===1?'estudio por revisar':'estudios por revisar');action=()=>{if(!data.firstStudy||!window.SmylDentalProgress?.openStudy?.(ctx.tenant,ctx.patient,data.firstStudy))openRadiographEvidence(ctx);};}
   else if(state.photoCount){reviewSource='photo';label=state.hasReview?'Continuar análisis':'Analizar fotografías';disabled=false;action=()=>openClinicalPhotoReview(ctx,state.firstPhotoStudy);}
  else if(ctx.selectedTooth){label='Editar pieza '+ctx.selectedTooth;action=()=>window.SmylDentalProgress?.openTooth(ctx.tenant,ctx.patient,ctx.selectedTooth);}
  ctx.reviewAction=action;
   ctx.evaluationFlowState={reviewComplete:state.evaluationComplete,findingsComplete:state.findingsComplete,contextReviewed:state.contextReviewed,impressionDone:state.impressionDone,impressionDirty:state.impressionDirty,impressionSaving:state.impressionSaving,reviewLabel:label,reviewDisabled:disabled,reviewSource,reviewStatus};updateEvaluationAction(ctx);
 }
 // «Dentición: Permanente · Mixta · Temporal». El cambio es un borrador del documento dental (se guarda con el resto) y nunca oculta piezas con registros vigentes.
 function syncDentitionControl(ctx,snapshot,filter){
  const host=ctx.mapDentition;if(!host||!window.SmylToothMap?.dentitionControl)return;
  host.hidden=!snapshot||filter==='periodontal';if(host.hidden)return;
  const mode=snapshot.dentition||'permanent',signature=[mode,!!snapshot.canWrite,!!snapshot.ready].join('|');
  if(host.dataset.signature===signature)return;host.dataset.signature=signature;
  const note=ctx.mapDentitionNote;
  host.replaceChildren(window.SmylToothMap.dentitionControl({value:mode,disabled:!snapshot.canWrite||!snapshot.ready,onChange:next=>{
   if(!valid(ctx))return;
   const result=window.SmylDentalProgress?.setDentition?.(ctx.tenant,ctx.patient,next);
   if(result?.ok){note.textContent='';return;}
   if(result?.reason==='hidden'){
    const list=result.teeth.slice(0,6).join(', ')+(result.teeth.length>6?' y '+(result.teeth.length-6)+' más':'');
    note.textContent='No se cambió a Dentición '+({permanent:'permanente',primary:'temporal'}[next]||'')+': hay registros vigentes en '+(result.teeth.length===1?'la pieza ':'las piezas ')+list+'. Márcalos como resueltos o usa Dentición mixta. Nada se borra.';
   }else note.textContent='No se pudo cambiar la dentición ahora. Espera a que termine de cargar el mapa.';
  }}),note);
 }
 function renderClinicalMap(ctx,snapshot){
  if(!ctx.mapHost||!window.SmylToothMap)return;
   ctx.mapSnapshot=snapshot;if(ctx.selectedTooth&&snapshot){const mode=snapshot.dentition||'permanent',primary=/^[5-8]/.test(String(ctx.selectedTooth));if((primary&&mode==='permanent')||(!primary&&mode==='primary'))ctx.selectedTooth='';}
   if(ctx.mapMila)ctx.mapMila.hidden=!snapshot?.canWrite||!window.SmylMilaInterview;if(ctx.mapVoice){const available=!!snapshot?.canWrite&&!!window.SmylDentalDictation?.supported?.();ctx.mapVoice.hidden=!available;ctx.mapVoice.disabled=!snapshot?.ready;}
   const filter=ctx.mapFilter||'all',fingerprint=JSON.stringify(snapshot||{})+'|'+filter+'|'+String(ctx.selectedTooth||'')+'|'+JSON.stringify(ctx.sourceData||{})+'|'+JSON.stringify(ctx.studyItems||[]);
  if(ctx.mapFingerprint===fingerprint)return;ctx.mapFingerprint=fingerprint;
  const totals={annotated:0,manual:0,photo:0,photoTeeth:0,photoPending:0,radiograph:0,radiographTeeth:0,radiographPending:0,pending:0,pendingTeeth:0};
  for(const item of [...Object.values(snapshot?.teeth||{}),...Object.values(snapshot?.primaryTeeth||{})]){
   if(item.manual||item.photo||item.radiograph||item.pending||item.periodontalSites)totals.annotated++;
   if(item.manual)totals.manual++;if(item.photo)totals.photoTeeth++;if(item.radiograph)totals.radiographTeeth++;if(item.pending)totals.pendingTeeth++;
   totals.photo+=item.photo||0;totals.photoPending+=item.photoPending||0;totals.radiograph+=item.radiograph||0;totals.radiographPending+=item.radiographPending||0;totals.pending+=item.pending||0;
  }
  syncDentitionControl(ctx,snapshot,filter);
  window.SmylToothMap.render(ctx.mapHost,{disabled:!snapshot?.ready,dentition:filter==='periodontal'?'permanent':(snapshot?.dentition||'permanent'),onSelect:tooth=>{
   ctx.selectedTooth=String(tooth);ctx.mapFingerprint='';renderClinicalMap(ctx,snapshot);syncFindingsAction(ctx);
   if(innerWidth<=700&&filter==='periodontal'&&ctx.perioEditor)ctx.perioEditor.open();
   else if(innerWidth<=1024)requestAnimationFrame(()=>ctx.mapInspector?.scrollIntoView({block:'nearest',behavior:'smooth'}));
  },state:tooth=>{
   if(filter==='periodontal'){
    const sites=snapshot?.teeth?.[tooth]?.periodontalSites||0,selected=String(tooth)===String(ctx.selectedTooth||'');
    return {selected,className:[sites?'cw-map-periodontal':'',selected?'cw-map-selected':''].filter(Boolean).join(' '),label:sites?sites+' de 6 sitios con registro':'Sin mediciones',count:sites};
   }
   const item=toothItem(snapshot,tooth)||{},selected=String(tooth)===String(ctx.selectedTooth||''),showManual=!!item.manual&&(filter==='all'||filter==='manual'),showPhoto=!!item.photo&&(filter==='all'||filter==='photo'),showRadiograph=!!item.radiograph&&(filter==='all'||filter==='radiograph'),sourcePending=filter==='photo'?item.photoPending:filter==='radiograph'?item.radiographPending:filter==='manual'?0:item.pending;
   const showPerio=filter==='all'&&item.periodontalSites>0;
   if(!showManual&&!showPhoto&&!showRadiograph&&!sourcePending&&!showPerio)return {selected,className:selected?'cw-map-selected':'',label:selected?'Seleccionada · sin registros en esta capa':'Sin anotación en esta capa'};
   const classes=[];if(showManual)classes.push('cw-map-manual','cw-map-'+(item.status||'pending'));if(showPhoto)classes.push('cw-source-photo');if(showRadiograph)classes.push('cw-source-radiograph');if(sourcePending)classes.push('cw-source-pending');if(selected)classes.push('cw-map-selected');
   const parts=[];if(selected)parts.push('seleccionada');if(showManual)parts.push('anotación clínica');if(showPhoto)parts.push(item.photo+' fotografía'+(item.photo===1?'':'s')+' confirmada'+(item.photo===1?'':'s'));if(showRadiograph)parts.push(item.radiograph+' hallazgo'+(item.radiograph===1?' RX confirmado':'s RX confirmados'));if(sourcePending)parts.push(sourcePending+' sugerencia'+(sourcePending===1?'':'s')+' por revisar');
    const count=(showManual?(item.findings||1):0)+(showPhoto?item.photo:0)+(showRadiograph?item.radiograph:0)+(sourcePending||0);
    if(showPerio){
     parts.push(item.periodontalSites+' de 6 sitios periodontales registrados');
     if(!showManual&&!showPhoto&&!showRadiograph)classes.push('cw-map-periodontal');
    }
    return {selected,className:classes.join(' '),count,label:[...parts,...(showManual?(item.findingLabels||[]):[])].join(' · '),surfaces:showManual?item.surfaces||{}:{}};
  }});
  const studyCount=(ctx.studyItems||[]).length,counts={all:totals.annotated,manual:totals.manual,photo:totals.photo+totals.photoPending,radiograph:studyCount,pending:totals.pending};
  counts.periodontal=Object.values(snapshot?.teeth||{}).filter(item=>item.periodontalSites>0).length;
  if(ctx.mapLegend)for(const key of ctx.mapLegend.children){
   const periodontalKey=key.classList.contains('cw-map-key-periodontal');
   key.hidden=filter==='periodontal'?!periodontalKey:periodontalKey&&(filter!=='all'||counts.periodontal===0);
  }
  Object.entries(ctx.mapFilters||{}).forEach(([id,button])=>{button.dataset.count=String(counts[id]||0);button.setAttribute('aria-pressed',String(id===filter));const unit=layerUnit(id,counts[id]||0);button.setAttribute('aria-label',button.dataset.label+' · '+unit);button.title=unit;if(ctx.mapFilterCounts?.[id])copy(ctx.mapFilterCounts[id],String(counts[id]));});
  const layers={all:{count:totals.annotated,summary:totals.annotated?totals.annotated+' '+(totals.annotated===1?'pieza relacionada':'piezas relacionadas'):'Comienza por seleccionar una pieza',detail:[totals.manual&&totals.manual+' clínicas',totals.photo&&totals.photo+' de fotos',totals.radiograph&&totals.radiograph+' hallazgos radiográficos',totals.pending&&totals.pending+' por revisar'].filter(Boolean).join(' · ')||'Sin hallazgos vinculados todavía.'},manual:{count:totals.manual,summary:totals.manual?totals.manual+' '+(totals.manual===1?'pieza con valoración':'piezas con valoración'):'Sin valoraciones clínicas',detail:totals.manual?'Sólo muestra registros confirmados por el profesional.':'Selecciona una pieza para registrar una valoración profesional.'},photo:{count:counts.photo,summary:counts.photo?counts.photo+' registro'+(counts.photo===1?' fotográfico':'s fotográficos'):'Sin registros fotográficos',detail:[totals.photo&&totals.photo+' confirmada'+(totals.photo===1?'':'s'),totals.photoPending&&totals.photoPending+' por revisar'].filter(Boolean).join(' · ')||'Agrega fotografías desde Archivos clínicos.'},radiograph:{count:studyCount,summary:studyCount?studyCount+' '+(studyCount===1?'estudio radiográfico':'estudios radiográficos'):'Sin estudios radiográficos',detail:[totals.radiograph&&totals.radiograph+' '+(totals.radiograph===1?'hallazgo confirmado':'hallazgos confirmados'),totals.radiographPending&&totals.radiographPending+' '+(totals.radiographPending===1?'hallazgo por revisar':'hallazgos por revisar')].filter(Boolean).join(' · ')||'Agrega el original una sola vez desde Archivos clínicos.'},pending:{count:totals.pending,summary:totals.pending?totals.pending+' sugerencia'+(totals.pending===1?' pendiente':'s pendientes'):'Sin pendientes de IA',detail:totals.pendingTeeth?totals.pendingTeeth+' '+(totals.pendingTeeth===1?'pieza requiere':'piezas requieren')+' revisión profesional.':'Nada se confirma automáticamente.'}},layer=layers[filter]||layers.all;
  if(filter==='periodontal'){
   layer.count=counts.periodontal;
   layer.summary=layerUnit('periodontal',layer.count);
   layer.detail='Selecciona una pieza para consultar sus seis sitios.';
  }
  copy(ctx.mapState,!snapshot?'No disponible':layer.summary);ctx.mapState.dataset.state=!snapshot?'neutral':filter==='pending'&&layer.count?'pending':layer.count?'done':'neutral';
  copy(ctx.mapSummary,layer.summary);copy(ctx.mapDetail,snapshot?layer.detail:'El mapa se habilitará cuando termine de cargar el expediente dental.');
  renderMapInspector(ctx,snapshot,totals);renderMapContext(ctx,filter,totals);renderPeriodontalSummary(ctx,filter,snapshot);renderRadiographShelf(ctx);syncFindingsAction(ctx);
 }
 function periodontalDate(value){const match=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(value||''));if(!match)return '';return new Date(Number(match[1]),Number(match[2])-1,Number(match[3])).toLocaleDateString('es-MX',{day:'numeric',month:'short',year:'numeric'});}
 function renderPeriodontalSummary(ctx,filter,snapshot){
  const host=ctx.perioSummary;if(!host)return;host.hidden=filter!=='periodontal'||!snapshot;if(host.hidden)return;
  const exam=snapshot.periodontal,fingerprint=JSON.stringify([exam,snapshot.periodontalConflict]);if(host.dataset.fingerprint===fingerprint)return;host.dataset.fingerprint=fingerprint;host.replaceChildren();
  const copyBox=n('div','cw-perio-summary-copy');copyBox.append(n('span','cw-kicker','CONTROL PERIODONTAL'));
  if(!exam){copyBox.append(n('strong','','Sin control periodontal registrado'),n('p','','Inicia un control para registrar sondaje, margen y sangrado por sitio.'));host.dataset.state='empty';host.append(copyBox);return;}
  const date=periodontalDate(exam.date),closed=exam.status==='closed';host.dataset.state=closed?'closed':'draft';
  copyBox.append(n('strong','',(closed?'Control cerrado':'Control en curso')+(date?' · '+date:'')));
  const facts=n('p','cw-perio-summary-facts');[exam.clinician||'',exam.teeth===1?'1 pieza con registro':exam.teeth+' piezas con registro',exam.sites===1?'1 sitio con registro':exam.sites+' sitios con registro'].filter(Boolean).forEach(text=>facts.append(n('span','',text)));copyBox.append(facts);
  if(snapshot.periodontalConflict)copyBox.append(n('p','cw-help','Otra persona modificó este control. Actualiza antes de seguir capturando.'));
  host.append(copyBox);
 }
 function layerUnit(id,value){const units={all:['pieza relacionada','piezas relacionadas'],periodontal:['pieza con registro','piezas con registro'],manual:['pieza con valoración','piezas con valoración'],photo:['hallazgo fotográfico','hallazgos fotográficos'],radiograph:['estudio','estudios'],pending:['sugerencia por revisar','sugerencias por revisar']}[id]||['registro','registros'];return value+' '+(value===1?units[0]:units[1]);}
 function renderMapContext(ctx,filter,totals){
  if(ctx.mapContext)ctx.mapContext.hidden=filter==='periodontal';
  if(filter==='periodontal')return;
  if(!ctx.mapContext)return;ctx.mapContext.replaceChildren();const data=ctx.sourceData||{},mode=n('div','');mode.dataset.mode=filter;
  const names={all:['EXPEDIENTE UNIFICADO','Hallazgos clínicos relacionados','Las notas, fotografías y radiografías conservan su origen.'],manual:['VALORACIÓN PROFESIONAL','Registro clínico por pieza','Sólo el profesional confirma o modifica un hallazgo.'],photo:['FOTOGRAFÍAS CLÍNICAS','Hallazgos fotográficos','Las sugerencias requieren revisión antes de incorporarse al mapa.'],radiograph:['ESTUDIOS RADIOGRÁFICOS','Hallazgos radiográficos','La interpretación asistida nunca confirma hallazgos automáticamente.'],pending:['REVISIÓN PENDIENTE','Sugerencias por confirmar','Revisa, edita o descarta cada sugerencia antes de continuar.']},meta=names[filter]||names.all;
  const intro=n('div',ctx.mapContextClasses.copy);intro.append(n('span','cw-kicker',meta[0]),n('strong','',meta[1]),n('p','',meta[2]));mode.append(intro);
  const metrics=n('div',ctx.mapContextClasses.metrics),items=filter==='manual'?[[totals.manual,'piezas clínicas','done'],[data.teethFollowing||0,'en seguimiento','pending']]:filter==='photo'?[[totals.photo,'fotografías','done'],[totals.photoPending,'por revisar','pending']]:filter==='radiograph'?[[data.studies||0,'estudios','radiograph'],[totals.radiograph,'hallazgos confirmados','done'],[totals.radiographPending,'hallazgos por revisar','pending']]:filter==='pending'?[[totals.pending,'sugerencias','pending'],[totals.pendingTeeth,'piezas','neutral']]:[[totals.annotated,'piezas','done'],[totals.pending,'por revisar','pending']];
  items.forEach(([value,label,tone])=>{if(!value)return;const chip=n('span',ctx.mapContextClasses.chip,value+' '+label);chip.dataset.value=String(value);chip.dataset.tone=tone;metrics.append(chip);});
  if(!metrics.childElementCount)metrics.append(n('span',ctx.mapContextClasses.chip,'Sin registros en esta capa'));
  mode.append(metrics);ctx.mapContext.append(mode);
 }
 function organizeReview(ctx,dental){
  if(!dental||dental.dataset.workspaceOrganized==='true')return;
  dental.dataset.workspaceOrganized='true';
  ctx.advancedSections=[...dental.querySelectorAll(':scope>.dr-form>.dr-section')];ctx.advancedSections.forEach((section,index)=>{section.open=false;section.dataset.cwPart=index===1?'radiograph':'odontogram';});
  const advanced=n('details','cw-advanced-editor'),summary=n('summary','');ctx.advancedTitle=n('strong','','Agregar estudio radiográfico');ctx.advancedSubtitle=n('small','','Completa sólo los datos necesarios y conserva el original en el expediente.');const summaryCopy=n('span','');summaryCopy.append(ctx.advancedTitle,ctx.advancedSubtitle);summary.append(n('span','cw-source-icon','✦'),summaryCopy,n('span','cw-advanced-toggle','Abrir'));ctx.advancedGuide=n('div','cw-advanced-guide');advanced.append(summary,ctx.advancedGuide);ctx.evidencePart.body.insertBefore(advanced,ctx.photoHint||null);advanced.append(dental);ctx.advancedEditor=advanced;advanced.hidden=true;advanced.addEventListener('toggle',()=>{ctx.advancedEditor.classList.toggle('is-open',advanced.open);ctx.advancedEditor.querySelector('.cw-advanced-toggle').textContent=advanced.open?'Cerrar':'Abrir';});advancedPart(ctx,1);advanced.hidden=true;
 }
 function shortDate(value){
  const when=Date.parse(value);return Number.isFinite(when)?new Date(when).toLocaleDateString('es-MX',{day:'numeric',month:'short',year:'numeric'}):'Sin registro';
 }
 function renderEvolution(ctx,progress,dental,clinical,activeTreatment){
  if(!ctx.evolution)return;
  const data={progress,dental:dental?.teeth||null,confirmed:(dental?.confirmed||0)+(dental?.rxConfirmed||0),plan:!!clinical?.ready,treatmentId:activeTreatment?.id||null};
  const fingerprint=JSON.stringify(data);if(ctx.evolutionFingerprint===fingerprint)return;ctx.evolutionFingerprint=fingerprint;ctx.evolution.replaceChildren();
  const notes=progress?.notes||{},appointments=progress?.appointments||{},teeth=dental?.teeth||{},confirmed=data.confirmed;
  const head=n('header','cw-evolution-head'),copyBox=n('div');copyBox.append(n('span','cw-kicker','HISTORIAL DEL TRATAMIENTO'),n('strong','','Qué se ha trabajado'),n('p','','Cada control conserva fecha, autor y versión. Lo anterior no se reemplaza.'));
  const ready=!!clinical?.ready&&!dental?.dirty&&!((dental?.pending||0)+(dental?.workflowPending||0)+(dental?.rxPending||0))&&!!notes.signed;
  const readiness=n('span','cw-evolution-readiness',ready?'Listo para documentar cierre':notes.drafts?'Evolución en borrador':notes.signed?'Seguimiento activo':'Primer control pendiente');readiness.dataset.state=ready?'done':notes.drafts?'pending':'neutral';head.append(copyBox,readiness);ctx.evolution.append(head);
  const metrics=n('dl','cw-evolution-metrics');[['Evoluciones',notes.total||0,(notes.signed||0)+' firmadas'],['Citas completadas',appointments.completed||0,appointments.upcoming?(appointments.upcoming+' próximas'):'Sin próxima cita'],['Piezas en seguimiento',teeth.following||0,(teeth.done||0)+' realizadas'],['Hallazgos confirmados',confirmed,'Revisión profesional']].forEach(([label,value,detail])=>{const item=n('div');item.append(n('dt','',label),n('dd','',String(value)),n('small','',detail));metrics.append(item);});ctx.evolution.append(metrics);
  const body=n('div','cw-evolution-body'),latest=n('section','cw-evolution-latest');latest.append(n('span','cw-kicker','ÚLTIMO CONTROL'),n('strong','',notes.latest?notes.latest.label:'Sin evolución registrada'),n('p','',notes.latest?shortDate(notes.latest.createdAt)+' · '+(notes.latest.status==='signed'?'Firmada e inmutable':'Borrador pendiente de firma'):'Registra la primera evolución para iniciar el historial clínico del caso.'));
  const accepted=n('section','cw-procedures');body.append(latest,accepted);ctx.evolution.append(body);ctx.procedureHost=accepted;
  const procedureOpts={tenant:ctx.tenant,patient:ctx.patient,treatmentId:activeTreatment?.id||null,patientName:[window.pacienteActual?.nombre,window.pacienteActual?.apellido].filter(Boolean).join(' '),canWrite:progress?.canWrite!==false};
  window.SmylProcedureSafety?.renderAccepted?.(accepted,procedureOpts);
  const actions=n('div','cw-evolution-actions');
  const evolve=window.SmylProcedureSafety?.openNext?btn('Registrar siguiente procedimiento',()=>window.SmylProcedureSafety.openNext(procedureOpts),true):btn(notes.drafts?'Continuar evolución':'Registrar evolución',()=>window.SmylPatientProgress?.newEvolution(),true);evolve.disabled=!progress?.ready||progress.canWrite===false;ctx.evolveButton=evolve;evolve.classList.add('cw-dock-mirrored');
  const map=btn('Actualizar odontograma',()=>{open('evaluation');ctx.mapHost?.scrollIntoView({block:'center',behavior:'smooth'});});
  const history=btn('Ver historial clínico',()=>window.SmylPatient360?.open('notes'));
  actions.append(evolve,map,history);ctx.evolution.append(actions,n('p','cw-evolution-note',ready?'El cierre se documenta con una evolución firmada y el odontograma actualizado; SMYL no cierra casos automáticamente.':'Completa los pendientes clínicos antes de documentar el cierre.'));
 }
 function mount(){
  const screen=document.getElementById('p-paciente-detalle'),layout=screen?.querySelector('.clinic-layout');
  if(!layout||window.pacienteActual?._local)return;
  if(active?.root.isConnected&&active.patient===window.pacienteActual?.id&&active.tenant===window.tenantId){if(!active.revoked)adopt(active);return;}
  disposePeriodontal(active);
  const patient=window.pacienteActual,root=n('section','cw-workspace'),ctx={root,layout,patient:patient.id,tenant:window.tenantId,actor:window.miUsuario?.id||window.tenantId,modules:{},selected:null,entries:null,receipts:new Map(),summary:null,proposalPrimeKey:''};active=ctx;const resume=restoreView(ctx);
  root.setAttribute('aria-label','Atención integral del paciente');layout.classList.add('cw-layout');screen.classList.add('cw-enhanced');
  const patientHead=n('header','cw-patient-head'),patientIdentity=n('div','cw-patient-identity'),patientActions=n('div','cw-patient-actions');
  patientIdentity.append(n('p','cw-kicker','PACIENTE ACTUAL'),n('h1','',[patient.nombre,patient.apellido].filter(Boolean).join(' ')||'Paciente'),n('p','cw-patient-meta',[patient.telefono||'Sin teléfono',patient.email||'Sin correo'].join(' · ')));
  ctx.patientStatus=n('span','cw-patient-status','Expediente protegido');
  patientActions.append(btn('Abrir Agenda',()=>window.ir('agenda')),btn('Editar datos',()=>window.abrirModalPaciente?.(patient.id)));
  patientHead.append(patientIdentity,ctx.patientStatus,patientActions);root.append(patientHead);
  const quick=n('nav','cw-quick-links');quick.setAttribute('aria-label','Áreas del expediente');
  [['Resumen','overview'],['Expediente','history'],['Tratamiento','plan'],['Actividad','appointments']].forEach(([label,key])=>{const action=btn(label,()=>key==='plan'?open('plan'):window.SmylPatient360?.open(key));action.dataset.patientSection=key;quick.append(action);});root.append(quick);
  ctx.overview=n('p','cw-stage-status');ctx.overview.setAttribute('role','status');root.append(ctx.overview);ctx.nav={};
  const evaluation=module(ctx,'evaluation','01','Diagnóstico','Seguridad clínica, odontograma y hallazgos confirmados.');evaluation.details.dataset.active='true';ctx.activeStage='evaluation';
  const plan=module(ctx,'plan','02','Plan de tratamiento','Valoración, procedimientos y fases.');plan.details.hidden=true;
  const approval=module(ctx,'approval','03','Presupuesto y aceptación','Presupuesto, consentimiento y decisión del paciente.');approval.details.hidden=true;
  const followup=module(ctx,'followup','04','En tratamiento','Citas, evoluciones y trabajo realizado.');followup.details.hidden=true;
  const progress=n('nav','cw-nav');progress.setAttribute('aria-label','Etapas del caso');
  ROUTE.forEach(([id,label],index)=>{const step=n('button','cw-step');step.type='button';step.dataset.label=label;step.dataset.route=index?'locked':'current';const text=n('span','cw-step-text');text.append(n('strong','',label),n('small','cw-step-status',index?'':'En curso'));step.append(n('span','cw-step-num',String(index+1)),text);step.onclick=()=>open(id);ctx.nav[id]=step;progress.append(step);});
  root.classList.add('cw-route-v1');ctx.overview.hidden=true;ctx.overview.before(progress);
  const chapters=window.SmylTreatments?.attach?.(ctx);if(chapters)progress.before(chapters);
  const findingsBox=window.SmylTreatments?.attachFindings?.(ctx);
  const routeBar=n('div','cw-route-bar');routeBar.setAttribute('aria-hidden','true');ctx.routeFill=n('span','');routeBar.append(ctx.routeFill);ctx.overview.before(routeBar);
  const evaluationFlow=n('section','cw-evaluation-flow');ctx.evaluationFlow=evaluationFlow;ctx.evaluationMobileProgress=n('p','cw-evaluation-mobile-progress','Paso 1 de 2 · Contexto');ctx.evaluationTaskList=n('ol','cw-evaluation-tasks');ctx.evaluationTaskList.setAttribute('role','tablist');ctx.evaluationTaskList.setAttribute('aria-label','Tareas de la evaluación');ctx.evaluationPanels=n('div','cw-evaluation-panels');ctx.evaluationTasks={};evaluationFlow.append(ctx.evaluationMobileProgress,ctx.evaluationTaskList,ctx.evaluationPanels);ctx.visitScope=n('section','cw-visit-scope');ctx.visitScope.setAttribute('aria-label','Consulta que se está evaluando');evaluation.body.append(ctx.visitScope,evaluationFlow);
  ctx.contextPart=evaluationTask(ctx,'context','01','Contexto','Historia y alertas');
  ctx.reviewPart=evaluationTask(ctx,'findings','02','Revisión profesional','Hallazgos e impresión');ctx.reviewSection=ctx.reviewPart.root;if(findingsBox)ctx.reviewPart.body.prepend(findingsBox);
  ctx.contextCopy=n('p','cw-evaluation-intro','Confirma la seguridad clínica antes de revisar imágenes.');ctx.contextPart.body.append(ctx.contextCopy);mountContext(ctx,patient);
  const versionNote=n('aside','cw-version-note'),versionCopy=n('div');versionCopy.append(n('strong','','Versiones guardadas'),n('p','','Cada guardado crea una nueva versión. Lo anterior no se reemplaza.'));ctx.planHistory=btn('Ver historial',()=>{const history=document.getElementById('clinic-history');if(!history)return;history.hidden=false;history.open=true;history.scrollIntoView({block:'start',behavior:'smooth'});});versionNote.append(n('span','','✓'),versionCopy,ctx.planHistory);
  const clinical=screen.querySelector('.clinic-workspace');if(clinical)plan.body.append(clinical);
  const sourceRoot=n('section','cw-clinical-files-source'),sourceBody=n('div','cw-clinical-files-source-body'),sourceBadge=n('span','cw-part-badge','Cargando');sourceRoot.setAttribute('aria-label','Archivos clínicos consultados en esta revisión');sourceBadge.hidden=true;sourceRoot.append(sourceBody,sourceBadge);ctx.evidencePart={root:sourceRoot,body:sourceBody,badge:sourceBadge};ctx.evidenceSection=sourceRoot;ctx.reviewPart.body.append(sourceRoot);
  ctx.evidenceTimeline=n('section','cw-evidence-history');ctx.photoHint=n('p','cw-help','Cada original se conserva una sola vez. Aquí sólo eliges qué fuente revisar.');ctx.photoHint.hidden=true;ctx.valuationEvidence=n('section','cw-valuation-evidence');ctx.valuationEvidence.hidden=true;ctx.valuationEvidence.setAttribute('aria-label','Archivos clínicos disponibles para revisión');ctx.evidencePart.body.append(ctx.valuationEvidence,ctx.evidenceTimeline,ctx.photoHint);
  const clinicalMap=n('section','cw-clinical-map'),mapHead=n('header','cw-clinical-map-head'),mapTitle=n('div');mapTitle.append(n('span','cw-kicker','ODONTOGRAMA'),n('strong','','Valoración por pieza'),n('p','','Relaciona hallazgos confirmados con cada pieza sin modificar los originales.'));
  const mapHeadActions=n('div','cw-clinical-map-head-actions');ctx.mapState=n('span','cw-part-badge','Cargando mapa');ctx.mapVoice=btn('Dictar hallazgo',()=>{if(valid(ctx))window.SmylDentalProgress?.openVoice?.(ctx.tenant,ctx.patient,ctx.selectedTooth);});ctx.mapVoice.classList.add('cw-map-voice');ctx.mapVoice.hidden=true;const voiceIcon=n('span','cw-map-voice-icon');voiceIcon.setAttribute('aria-hidden','true');ctx.mapVoice.prepend(voiceIcon);ctx.mapMila=btn('Exploración con MILA',()=>{if(valid(ctx))window.SmylMilaInterview?.open?.({tenant:ctx.tenant,patient:ctx.patient,mode:'exam',returnFocus:ctx.mapMila});});ctx.mapMila.classList.add('cw-map-voice');ctx.mapMila.hidden=!window.SmylMilaInterview;mapHeadActions.append(ctx.mapState,ctx.mapVoice,ctx.mapMila);mapHead.append(mapTitle,mapHeadActions);clinicalMap.append(mapHead);
  const layerGroup=n('section','cw-map-layer-group');layerGroup.append(n('span','cw-kicker','CAPAS DEL ODONTOGRAMA'));const filters=n('div','cw-map-filters');filters.setAttribute('role','group');filters.setAttribute('aria-label','Capas del odontograma');ctx.mapFilters={};ctx.mapFilterCounts={};
  [['all','Vista clínica'],['periodontal','Periodoncia'],['manual','Anotaciones'],['photo','Hallazgos en fotos'],['radiograph','Hallazgos radiográficos'],['pending','Por revisar']].forEach(([id,label])=>{const control=btn('',()=>{ctx.mapFilter=id;ctx.mapFingerprint='';renderClinicalMap(ctx,ctx.mapSnapshot);});control.classList.add('cw-map-filter');control.dataset.layer=id;control.dataset.label=label;const text=n('span','',label),count=n('small','cw-map-filter-count','0');control.append(text,count);ctx.mapFilters[id]=control;ctx.mapFilterCounts[id]=count;filters.append(control);});layerGroup.append(filters);clinicalMap.append(layerGroup);
  ctx.mapDentition=n('div','cw-map-dentition');ctx.mapDentition.hidden=true;ctx.mapDentitionNote=n('p','cw-help cw-map-dentition-note');ctx.mapDentitionNote.setAttribute('role','status');clinicalMap.append(ctx.mapDentition);
   ctx.radiographShelf=n('section','cw-radiograph-shelf');ctx.radiographShelf.setAttribute('aria-label','Estudios radiográficos del paciente');ctx.evidencePart.body.append(ctx.radiographShelf);
  const mapLayout=n('div','cw-clinical-map-layout'),mapStage=n('div','cw-map-stage');mapStage.append(n('div','dr-orientation',''));mapStage.firstChild.append(n('span','','Derecha del paciente'),n('span','','Izquierda del paciente'));ctx.mapHost=n('div','cw-clinical-odontogram');ctx.mapHost.setAttribute('aria-label','Odontograma FDI interactivo');mapStage.append(ctx.mapHost);
  const mapAside=n('aside','cw-map-aside cw-map-inspector');ctx.mapInspector=mapAside;ctx.mapSummary=n('strong','','Preparando el mapa');ctx.mapDetail=n('p','','Comprobando anotaciones clínicas y evidencia confirmada.');ctx.mapInspectorTitle=n('strong','cw-map-inspector-title','Selecciona una pieza');ctx.mapInspectorMeta=n('p','','El mapa conserva la selección mientras cambias de capa.');ctx.mapInspectorFacts=n('div','cw-map-inspector-facts');ctx.mapInspectorStatus=n('p','cw-help','Selecciona una pieza para registrar un hallazgo por cara.');ctx.mapInspectorRadiographs=n('section','cw-map-radiograph-context cw-map-inspector-radiograph');ctx.mapInspectorRadiographs.hidden=true;ctx.mapFindingEditorHost=n('section','cw-map-finding-editor');ctx.mapFindingEditorHost.setAttribute('aria-label','Registrar hallazgo dental');ctx.mapEdit=btn('Notas anteriores',()=>{if(valid(ctx)&&ctx.selectedTooth)window.SmylDentalProgress?.openTooth(ctx.tenant,ctx.patient,ctx.selectedTooth);});ctx.mapEdit.classList.add('cw-map-edit');ctx.mapFull=ctx.mapEdit;ctx.reviewText=n('p','cw-help');mapAside.append(n('span','cw-kicker','VISTA ACTUAL'),ctx.mapSummary,ctx.mapDetail,n('span','cw-kicker','PIEZA SELECCIONADA'),ctx.mapInspectorTitle,ctx.mapInspectorMeta,ctx.mapInspectorFacts,ctx.mapInspectorStatus,ctx.mapInspectorRadiographs,ctx.mapFindingEditorHost,ctx.mapEdit);ctx.mapFindingEditor=window.SmylDentalFindingEditor?.mount?.(ctx.mapFindingEditorHost,{onApply:candidate=>window.SmylDentalProgress?.addFinding?.(ctx.tenant,ctx.patient,candidate),onOpenSource:findingId=>window.SmylDentalProgress?.openFindingSource?.(ctx.tenant,ctx.patient,findingId)});mapLayout.append(mapStage,mapAside);clinicalMap.append(mapLayout);
  ctx.clinicalMap=clinicalMap;
  ctx.perioHost=n('div','cw-periodontal-host');mapAside.insertBefore(ctx.perioHost,ctx.mapFindingEditorHost);
  ctx.perioSummary=n('section','cw-perio-summary');ctx.perioSummary.setAttribute('aria-label','Control periodontal');ctx.perioSummary.hidden=true;clinicalMap.append(ctx.perioSummary);
  ctx.mapContext=n('section','cw-map-context');ctx.mapContextClasses={copy:'cw-map-context-copy',metrics:'cw-map-context-metrics',chip:'cw-map-context-chip'};clinicalMap.append(ctx.mapContext);
  const mapLegend=n('div','cw-map-legend');ctx.mapLegend=mapLegend;[['manual','Clínica'],['periodontal','Con registro periodontal'],['photo','Fotografía confirmada'],['radiograph','Hallazgo radiográfico confirmado'],['pending','IA por revisar']].forEach(([tone,label])=>mapLegend.append(n('span','cw-map-key cw-map-key-'+tone,label)));clinicalMap.append(mapLegend);
  ctx.reviewHelp=n('p','cw-help','La IA sugiere; el dentista confirma. Revisa cada fuente y decide qué hallazgos pasan a la conclusión clínica.');ctx.reviewPart.body.append(ctx.reviewHelp);
  ctx.reviewPart.body.insertBefore(clinicalMap,ctx.reviewHelp);clinicalMap.after(buildImpression(ctx));
  const evaluationFoot=n('footer','cw-evaluation-footer');ctx.evaluationFooterStatus=n('span','cw-evaluation-footer-status','Cargando contexto clínico');ctx.evaluationCta=btn('Continuar a revisión',()=>{if(valid(ctx)&&ctx.evaluationAction)ctx.evaluationAction();},true);ctx.evaluationCta.classList.add('cw-evaluation-cta','cw-dock-mirrored');evaluationFoot.append(ctx.evaluationFooterStatus,ctx.evaluationCta);evaluationFlow.append(evaluationFoot);showEvaluationTask(ctx,resume.task,false);
  const planProgress=n('ul','cw-checklist');ctx.planChecks={};
  for(const [id,label] of [['assessment','Completar valoración'],['treatments','Elegir tratamientos'],['approved','Aprobar plan']]){const item=n('li','',label);item.dataset.label=label;planProgress.append(item);ctx.planChecks[id]=item;}
  plan.body.prepend(planProgress);ctx.explorationNotice=n('p','p360-ex-notice');ctx.explorationNotice.setAttribute('role','status');ctx.explorationNotice.hidden=true;plan.body.prepend(ctx.explorationNotice);ctx.primaryNotice=n('p','p360-ex-notice cw-primary-notice');ctx.primaryNotice.setAttribute('role','status');ctx.primaryNotice.hidden=true;ctx.explorationNotice.after(ctx.primaryNotice);
  ctx.shareHint=n('p','cw-help');approval.body.append(ctx.shareHint);
  ctx.diagNotes=[plan,approval].map(m=>{const root=n('div','cw-diag-note'),text=n('span',''),button=btn('Completar diagnóstico',()=>{}),wrap=n('div','');root.setAttribute('role','status');root.hidden=true;wrap.append(text);root.append(wrap,button);m.body.prepend(root);return {root,text,button};});
  ctx.approvalSummary=n('section','cw-approval-summary');ctx.approvalSummary.hidden=true;ctx.approvalSummary.setAttribute('aria-label','Decisión del paciente sobre el presupuesto');
  const approvalSummaryHead=n('header','cw-approval-summary-head'),approvalSummaryText=n('div','');ctx.approvalState=n('strong','','Sin presupuesto');ctx.approvalStateCopy=n('p','','Prepara el presupuesto desde el plan aprobado.');approvalSummaryText.append(n('span','cw-kicker','DECISIÓN DEL PACIENTE'),ctx.approvalState,ctx.approvalStateCopy);ctx.approvalTotal=n('strong','cw-approval-total','');approvalSummaryHead.append(approvalSummaryText,ctx.approvalTotal);
  ctx.approvalFacts={};const approvalFacts=n('dl','cw-approval-facts');[['accepted','Aceptado'],['pending','Por decidir'],['rejected','No aceptado']].forEach(([key,label])=>{const item=n('div','');item.append(n('dt','',label),ctx.approvalFacts[key]=n('dd','','0'));approvalFacts.append(item);});ctx.approvalSummary.append(approvalSummaryHead,approvalFacts);approval.body.append(ctx.approvalSummary);
  approval.body.append(n('p','cw-share-copy','El presupuesto usa el plan aprobado. La presentación visual es opcional y nunca incluye antecedentes ni notas internas.'));
  ctx.planNext=btn('Aprobar plan',()=>document.getElementById('clinic-review')?.click(),true);const planFoot=n('div','cw-module-footer cw-dock-mirrored');planFoot.append(ctx.planNext);plan.body.append(planFoot);
  // El presupuesto se arma aquí mismo, dentro de la pestaña Tratamiento; Cotizaciones queda como bandeja de seguimiento.
  ctx.quoteHost=n('div','cw-quote-host');ctx.quoteHost.hidden=true;ctx.quoteHost.id='cw-quote-host';
  ctx.quoteButton=btn('Preparar presupuesto',()=>{const api=window.SmylProposals;if(!api)return;const opened=typeof api.mount==='function'&&api.mount(ctx.quoteHost,{patientId:ctx.patient,onClose:()=>{ctx.proposalPrimeKey='';refresh();ctx.quoteButton?.focus?.();}});if(opened)ctx.quoteHost.scrollIntoView?.({block:'start',behavior:'smooth'});else api.forPatient?.(ctx.patient);},true);
  ctx.shareButton=btn('Preparar presentación mySmyl',()=>{if(ctx.selected?.current())ctx.selected.present();});
  ctx.fixPlan=btn('Ir al plan',()=>{open('plan');document.getElementById('clinic-assessment')?.focus({preventScroll:true});});
  const actions=n('div','cw-action-row');actions.append(ctx.quoteButton,ctx.shareButton,ctx.fixPlan);approval.body.append(actions,ctx.quoteHost,n('p','cw-help','Preparar un presupuesto o crear un enlace no envía nada automáticamente. El profesional conserva la revisión final.'));
  ctx.history=btn('Consultar enlaces y solicitudes',()=>{if(valid(ctx)&&ctx.selected?.current())ctx.selected.present();});
  const past=n('details','cw-contact');past.append(n('summary','','Presentaciones anteriores'),n('p','cw-help','Consulta su vigencia o revoca un acceso desde «Enlaces anteriores y mensajes del paciente». Abrirlo no crea ni envía una propuesta.'),ctx.history);approval.body.append(past);
  ctx.orthodontics=window.SmylOrthodontics?.attach?.(ctx)||null;if(ctx.orthodontics)followup.body.append(ctx.orthodontics);
  ctx.evolution=n('section','cw-evolution');const progressBox=window.SmylTreatments?.attachProgress?.(ctx);if(progressBox)followup.body.append(progressBox);followup.body.append(ctx.evolution);
  ctx.followupButton=btn('Continuar seguimiento en Mensajes',()=>window.ir('inbox'),true);ctx.followupButton.hidden=true;ctx.followupActions=n('div','cw-action-row');ctx.followupActions.hidden=true;ctx.followupActions.append(ctx.followupButton);followup.body.append(ctx.followupActions);
  layout.append(root);adopt(ctx);refresh();open(resume.stage,false);
 }
 function adopt(ctx){
  const screen=document.getElementById('p-paciente-detalle'),gallery=screen.querySelector('.pc-gallery'),dental=screen.querySelector('.dr-record');
  if(dental?.dataset.workspaceOrganized==='true'){
   if(ctx.advancedEditor&&!ctx.advancedEditor.contains(dental))ctx.advancedEditor.append(dental);
  }else if(dental&&!ctx.reviewPart.body.contains(dental))ctx.reviewPart.body.insertBefore(dental,ctx.reviewHelp);
  organizeReview(ctx,dental);
 }
 function select(ctx,entry){
  ctx.selected=entry;
  for(const item of ctx.entries||[]){item.card.classList.toggle('cw-selected',item===entry);const radio=item.card.querySelector('.cw-case-choice input');if(radio)radio.checked=item===entry;}
  dispatchEvent(new CustomEvent('smyl:case-selection',{detail:{tenant:ctx.tenant,patient:ctx.patient,caseId:entry?.row.id||''}}));
  refresh();
 }
 function refresh(){
  const ctx=active;if(!valid(ctx)){disposePeriodontal(ctx);return;}
  const gallery=ctx.root.querySelector('.pc-gallery')||document.querySelector('#p-paciente-detalle [data-p360-panel="simulations"] .pc-gallery');
  if(gallery?.smylCaseEntries!==ctx.entries){
   ctx.entries=gallery?.smylCaseEntries||[];ctx.selected=null;
  }
  ctx.entries.forEach((entry,index)=>{
   if(entry.card.querySelector('.cw-case-choice'))return;
   const label=n('label','cw-case-choice'),radio=n('input');radio.type='radio';radio.name='cw-case';radio.value=entry.row.id;
   const when=Date.parse(entry.row.created_at),date=Number.isFinite(when)?new Date(when).toLocaleDateString('es-MX',{day:'numeric',month:'short',year:'numeric'}):'Sesión '+(index+1);
   label.append(radio,n('span','',date+(index===0?' · más reciente':'')));entry.card.prepend(label);radio.onchange=()=>{if(valid(ctx)&&entry.current())select(ctx,entry);};
  });
  if(!ctx.selected&&ctx.entries.length){select(ctx,ctx.entries[0]);return;}
  const entry=ctx.selected,views=entry?.row.document.views||[],count=views.length,pairs=views.filter(v=>v.result).length;
  const load=gallery?.dataset.loadState;
  const photoStatus=ctx.clinicalPhotoStatus||null,canonicalPhotoCount=photoStatus?Number(photoStatus.studies||0):0,canonicalPhotoResolved=photoStatus?Number(photoStatus.resolvedStudies||0):0,canonicalPhotoPending=photoStatus?Number((photoStatus.unresolvedStudies??photoStatus.pending)||0):0;
  const files=window.SmylPatient360?.files?.(ctx.tenant,ctx.patient),progress=window.SmylPatientProgress?.status?.(ctx.tenant,ctx.patient),clinical=window.SmylClinicalWorkflow?.status(ctx.tenant,ctx.patient),dental=window.SmylDentalProgress?.status(ctx.tenant,ctx.patient,entry?.row.id),photoStudies=window.SmylClinicalPhotoReview?.studies?.(ctx.tenant,ctx.patient)||[];let canonicalEvidence=[];try{canonicalEvidence=window.SmylEvidenceCenterIntegration?.collectEvidence?.(ctx.tenant,ctx.patient,photoStudies)||[];}catch{}const evidenceTotal=canonicalEvidence.length||Math.max(files?.total||0,count+(dental?.studies||0));
  const orthodonticEvidence=window.SmylPatientEvidenceFiles?.all?.(ctx.tenant,ctx.patient),orthodonticControls=window.SmylPatientProgress?.orthodonticControls?.(ctx.tenant,ctx.patient),orthodonticContext=window.SmylPatientProgress?.orthodonticContext?.(ctx.tenant,ctx.patient),activeTreatment=window.SmylTreatments?.current?.(ctx.patient);
  ctx.orthodonticsAvailable=!!(clinical?.orthodontics?.eligible||(orthodonticControls&&orthodonticControls.length));
  const photoCount=photoStatus?canonicalPhotoCount:count,photoPending=(dental?.pending||0)+(dental?.workflowPending||0)+canonicalPhotoPending,rxPending=dental?.rxPending||0;
  const evidenceLabel=evidenceTotal?evidenceTotal+(evidenceTotal===1?' archivo':' archivos'):load==='ready'?'Sin archivos':'Cargando documentación';
  const contextState=renderContext(ctx),contextReviewed=!!contextState?.reviewed&&!contextState.stale;
  const contextLabel=contextState?.stale?'Contexto actualizado':contextReviewed?(contextState.state==='ready'?'Revisado':'Revisado con pendientes'):contextState?.state==='attention'?(contextState.model?.attentionCount||0)+' por revisar':contextState?.state==='incomplete'?'Por confirmar':'Cargando';
  partState(ctx.contextPart,contextLabel,contextReviewed?(contextState.state==='ready'?'done':'neutral'):'pending');
  partState(ctx.evidencePart,evidenceLabel,evidenceTotal?'done':load==='error'||load==='unavailable'?'neutral':'pending');
  copy(ctx.photoHint,photoCount?photoCount+' fotografías clínicas originales disponibles.':'');
  renderEvidenceHistory(ctx,files,dental,entry);
  const rxUnresolved=Math.max(0,Number(dental?.rxUnresolved)||0),hasPhotoReview=!!dental?.hasReview||canonicalPhotoResolved>0,hasRadiographReview=(dental?.rxResolved||0)>0,hasRadiographActivity=(dental?.rxReviews||0)>0,hasManualReview=(dental?.teeth?.total||0)>0,hasProfessionalReview=hasPhotoReview||hasRadiographReview||hasManualReview,hasReviewActivity=hasProfessionalReview||hasRadiographActivity,photoProgressLoaded=!photoCount||!!photoStatus||dental?.photoLoaded===true,rxProgressLoaded=!(dental?.studies||0)||dental?.rxLoaded===true;
  // Fase 2: con una Atención abierta y evidencia ligada, el avance se mide sólo con esa evidencia; lo de otras fechas se informa pero no bloquea.
  const encounterScope=window.SmylEvidenceCenterIntegration?.encounterScope?.(ctx.tenant,ctx.patient)||null,scopedReview=!!encounterScope&&encounterScope.reviewable>0;
  renderVisitScope(ctx);
  const findingsComplete=scopedReview?hasProfessionalReview&&!encounterScope.pendingSuggestions&&!encounterScope.unreviewed&&!encounterScope.sameDayUnlinked&&!dental?.dirty&&photoProgressLoaded&&rxProgressLoaded:hasProfessionalReview&&!photoPending&&!rxPending&&!rxUnresolved&&!dental?.dirty&&photoProgressLoaded&&rxProgressLoaded;
  let reviewLabel=photoCount?'Fotografías por revisar':'Odontograma pendiente',reviewCopy=photoCount?'Analiza las fotografías y confirma únicamente las observaciones que quieras incorporar al expediente.':'Abre el odontograma y registra únicamente hallazgos confirmados por el profesional.';
  if(!dental?.ready){reviewLabel='No disponible';reviewCopy='Espera a que cargue el mapa o revisa el aviso de conexión de este módulo.';}
  else if(dental.dirty){reviewLabel='Cambios sin guardar';reviewCopy='Guarda las observaciones del mapa antes de continuar.';}
  else if(photoCount&&!photoStatus&&!dental.photoLoaded){reviewLabel='Por comprobar';reviewCopy='No se pudo confirmar el avance del análisis fotográfico. Ningún resultado dudoso se incorporó al mapa.';}
  else if(rxUnresolved){reviewLabel=rxUnresolved+' '+(rxUnresolved===1?'radiografía por concluir':'radiografías por concluir');reviewCopy='Cada estudio debe quedar revisado por el profesional. Los resultados sin confirmar o las imágenes no utilizables no cierran la evaluación.';}
  else if(canonicalPhotoCount&&canonicalPhotoPending===0){reviewLabel='Fotografías revisadas';reviewCopy=canonicalPhotoResolved+' '+(canonicalPhotoResolved===1?'toma resuelta':'tomas resueltas')+' con decisión profesional auditable. Esto no sustituye la exploración clínica.';}
  else if(dental.hasReview){reviewLabel=photoPending||rxPending?(photoPending+rxPending)+' por revisar':'Lista';reviewCopy=dental.confirmed+' observaciones confirmadas · '+dental.pending+' pendientes · '+dental.rejected+' descartadas. Esto no sustituye tu valoración clínica.';}
  else if(hasRadiographReview){reviewLabel=rxPending?rxPending+' por revisar':'Radiografías revisadas';reviewCopy=(dental.rxConfirmed||0)+' hallazgos radiográficos confirmados · '+(dental.rxRejected||0)+' descartados.';}
  else if(hasManualReview){reviewLabel='Valoración registrada';reviewCopy=(dental.teeth.total||0)+' '+(dental.teeth.total===1?'pieza documentada':'piezas documentadas')+' por el profesional.';}
  else if(dental.periodontalStatus&&!photoPending&&!rxPending){
   reviewLabel=dental.periodontalStatus==='closed'?'Periodoncia registrada':'Periodoncia en curso';
   reviewCopy=dental.periodontalStatus==='closed'?'Puedes consultar las mediciones y la nota del control periodontal.':'Continúa la exploración desde el odontograma.';
  }
  if(scopedReview&&dental?.ready&&!dental.dirty){
   const left=encounterScope.unreviewed+encounterScope.sameDayUnlinked,other=encounterScope.otherPending;
   reviewLabel=left?left+(left===1?' estudio por revisar':' estudios por revisar'):'Atención revisada';
   reviewCopy=encounterScope.label+': '+encounterScope.reviewable+(encounterScope.reviewable===1?' estudio ligado':' estudios ligados')+(encounterScope.pendingSuggestions?' · '+encounterScope.pendingSuggestions+(encounterScope.pendingSuggestions===1?' sugerencia pendiente':' sugerencias pendientes'):'')+'.'+(encounterScope.sameDayUnlinked?' '+encounterScope.sameDayUnlinked+(encounterScope.sameDayUnlinked===1?' estudio de esta fecha está sin ligar ni revisar; también cuenta':' estudios de esta fecha están sin ligar ni revisar; también cuentan')+'.':'')+(other?' '+other+(other===1?' estudio de otras fechas sigue sin revisar; no bloquea':' estudios de otras fechas siguen sin revisar; no bloquean')+' esta evaluación.':'');
  }
  if(dental?.studies&&dental.rxLoaded)reviewCopy+=' Radiografías: '+dental.studies+' guardadas · '+dental.rxReviews+' revisadas · '+dental.rxConfirmed+' confirmadas · '+dental.rxPending+' pendientes.';
  else if(dental?.studies&&!dental.rxLoaded)reviewCopy+=' El avance de radiografías aún no pudo comprobarse.';
  const impression=impressionState(ctx,clinical);
  const evaluationComplete=findingsComplete&&contextReviewed&&impression.done;
  partState(ctx.reviewPart,findingsComplete&&!impression.done?'Falta la impresión':reviewLabel,findingsComplete&&impression.done?'done':hasReviewActivity||findingsComplete?'neutral':'pending');copy(ctx.reviewText,reviewCopy);
  const reviewDisabled=!dental?.ready||dental.busy||dental.dirty;
  ctx.studyItems=dental?.studyItems||[];ctx.sourceData={photos:photoCount,photoPending,photoConfirmed:(dental?.confirmed||0)+(photoStatus?.reviewed||0),studies:ctx.studyItems.length,rxPending,rxUnresolved,rxConfirmed:dental?.rxConfirmed||0,firstStudy:ctx.studyItems.find(study=>!study.reviewed)?.id||ctx.studyItems[0]?.id||'',files:files?.total||0,teethFollowing:dental?.teeth?.following||0,teethDone:dental?.teeth?.done||0};
  ctx.findingsActionState={entry,dental,photoCount,photoPending,rxPending,rxUnresolved,findingsComplete,evaluationComplete,contextReviewed,impressionDone:impression.done,impressionDirty:impression.dirty,impressionSaving:impression.saving,reviewDisabled,hasReview:hasReviewActivity,firstPhotoStudy:photoStatus?.firstStudyId||'',firstPendingPhotoStudy:photoStatus?.firstPendingStudyId||''};
  const mapSnapshot=window.SmylDentalProgress?.map?.(ctx.tenant,ctx.patient,entry?.row.id);
  renderClinicalMap(ctx,mapSnapshot);renderImpression(ctx,mapSnapshot,impression);window.SmylTreatments?.syncFindings?.(ctx,mapSnapshot);
  syncFindingsAction(ctx);
  state(ctx,'evaluation',evaluationComplete?'Diagnóstico listo':contextState?.stale?'Contexto actualizado':!contextReviewed?'Contexto por revisar':hasReviewActivity?'Revisión en curso':'Requiere revisión',evaluationComplete?'done':hasReviewActivity?'neutral':'pending');
  const planComplete=evaluationComplete&&clinical?.ready;
  ctx.planHistory.disabled=!document.getElementById('clinic-history');
  state(ctx,'plan',clinical?.saving?'Guardando':clinical?.dirty?'Cambios sin guardar':clinical?.ready?'Plan aprobado':clinical?.saved?'Borrador guardado':clinical?.available?'Por completar':'No disponible',clinical?.ready?'done':'pending');
  for(const [id,done] of [['assessment',clinical?.assessment],['treatments',clinical?.treatments],['approved',clinical?.ready]]){const item=ctx.planChecks[id];copy(item,(done?'✓ ':'○ ')+item.dataset.label);item.dataset.done=String(!!done);}
  const diagnosisPending=[!contextReviewed?'contexto sin revisar':'',!findingsComplete?'hallazgos sin cerrar':'',!impression.done?'impresión diagnóstica sin escribir':''].filter(Boolean);
  if(!clinical?.ready){const reviewButton=document.getElementById('clinic-review');copy(ctx.planNext,'Aprobar plan');ctx.planNext.disabled=!reviewButton||reviewButton.disabled;ctx.planNext.onclick=()=>{if(!evaluationComplete&&!window.confirm('El diagnóstico no está completo ('+(diagnosisPending.join(', ')||'por cerrar')+').\n\nPuedes aprobar el plan y preparar el presupuesto de todos modos. Queda registrado que seguiste sin completarlo.\n\n¿Continuar?'))return;reviewButton?.click();};}
  else {copy(ctx.planNext,'Continuar al presupuesto');ctx.planNext.disabled=false;ctx.planNext.onclick=()=>open('approval');}
  // Constancia (una por revisión del plan): el diagnóstico guía, pero la decisión de seguir sin cerrarlo queda registrada con fecha y usuario.
  ctx.waived=ctx.waived||new Set();const waiveKey=String(clinical?.revision??'');
  if(clinical?.ready&&!evaluationComplete&&waiveKey&&!ctx.waived.has(waiveKey)){ctx.waived.add(waiveKey);window.SmylTreatments?.waiveDiagnosis?.(ctx.patient,clinical.revision,diagnosisPending.join(', '));}
  // Aviso (no bloqueo) en el plan y en el presupuesto mientras el diagnóstico siga pendiente.
  for(const note of ctx.diagNotes||[]){note.root.hidden=!!evaluationComplete;copy(note.text,'Diagnóstico pendiente'+(diagnosisPending.length?': '+diagnosisPending.join(' y '):'')+'. Puedes continuar con el plan y el presupuesto; '+(clinical?.ready?'tu decisión quedó registrada.':'al aprobar el plan se registra tu decisión.'));note.button.onclick=()=>{open('evaluation');showEvaluationTask(ctx,contextReviewed?'findings':'context');};}
  const quoteReady=!!clinical?.ready,eligible=pairs>0&&planComplete;
  renderEvolution(ctx,progress,dental,clinical,activeTreatment);
  window.SmylOrthodontics?.sync?.(ctx,{progress,clinical,treatment:activeTreatment,evidence:orthodonticEvidence,controls:orthodonticControls,controlContext:orthodonticContext});
   const receipt=ctx.receipts.get(entry?.row.id),presentationReady=eligible&&receipt&&Date.parse(receipt.expiresAt)>Date.now()&&receipt.revision===clinical?.revision;
   const treatmentId=activeTreatment?.id||null,proposalApi=window.SmylProposals,proposal=proposalApi?.summary?.(ctx.patient,treatmentId)||null,primeKey=treatmentId?ctx.tenant+':'+ctx.patient+':'+treatmentId:'',acceptedCount=Number(proposal?.acceptedCount||0),pendingCount=Number(proposal?.pendingCount||0),rejectedCount=Number(proposal?.rejectedCount||0),canActivate=!!proposal?.canActivate||acceptedCount>0;
   if(!proposal&&primeKey&&ctx.proposalPrimeKey!==primeKey&&typeof proposalApi?.primeSummary==='function'){
    ctx.proposalPrimeKey=primeKey;Promise.resolve(proposalApi.primeSummary(ctx.patient,treatmentId)).then(()=>{if(valid(ctx)&&ctx.proposalPrimeKey===primeKey)refresh();});
   }
   const proposalLabel=proposal?.label||(proposal?.state==='draft'?'Borrador':quoteReady?'Lista para preparar':'Pendiente');
   state(ctx,'approval',proposalLabel,canActivate?'done':proposal?'neutral':quoteReady?'neutral':'pending');
   state(ctx,'followup',canActivate?'Disponible':'Pendiente',canActivate?'neutral':'pending');
   ctx.approvalSummary.hidden=!proposal;
   if(proposal){copy(ctx.approvalState,proposalLabel);copy(ctx.approvalStateCopy,canActivate?(pendingCount?'Ya puedes iniciar lo aceptado y dar seguimiento a lo pendiente.':'La decisión quedó registrada y el tratamiento puede continuar.'):'Registra la decisión por procedimiento; crear un enlace no cuenta como aceptación.');copy(ctx.approvalTotal,proposal.totalCents==null?'':money(proposal.totalCents));copy(ctx.approvalFacts.accepted,acceptedCount+' · '+money(proposal.acceptedCents||0));copy(ctx.approvalFacts.pending,pendingCount+' · '+money(proposal.pendingCents||0));copy(ctx.approvalFacts.rejected,rejectedCount+' · '+money(proposal.rejectedCents||0));}
   copy(ctx.shareHint,!clinical?.ready?'Aprueba el plan para preparar el presupuesto.':proposal?'La aceptación se registra por procedimiento. La presentación mySmyl es opcional.':!pairs?'El plan ya puede presupuestarse. La presentación visual es opcional.':'Plan listo para presupuestar. Puedes añadir una comparación visual como presentación opcional.');
   ctx.quoteButton.classList.add('cw-dock-mirrored');const canQuote=!!window.SmylProposals;copy(ctx.quoteButton,proposal?'Revisar presupuesto':'Preparar presupuesto');ctx.quoteButton.disabled=!quoteReady||!canQuote;ctx.quoteButton.title=canQuote?'':'Cotizaciones todavía no está disponible.';ctx.shareButton.disabled=!eligible;ctx.fixPlan.hidden=!!clinical?.ready;ctx.followupButton.hidden=!canActivate;ctx.followupActions.hidden=!canActivate;
  ctx.history.disabled=!entry;
   if(presentationReady&&!proposal)copy(ctx.shareHint,'La presentación mySmyl está lista, pero todavía falta preparar el presupuesto y registrar la decisión del paciente.');
  // Ruta sugerida: no afirma que todo lo clínico quedó evaluado; el profesional decide.
   ctx.routeFlags={done:{evaluation:evaluationComplete,plan:!!clinical?.ready,approval:canActivate,followup:false},skipped:{evaluation:!evaluationComplete&&!!clinical?.ready},status:{evaluation:ctx.modules.evaluation.badge.textContent,plan:ctx.modules.plan.badge.textContent,approval:ctx.modules.approval.badge.textContent,followup:ctx.modules.followup.badge.textContent}};
  syncNav(ctx);syncRoute(ctx);window.SmylTreatments?.sync?.(ctx,{planSaved:!!clinical?.saved});window.SmylTreatments?.syncProgress?.(ctx);
 }
 function init(){
  const screen=document.getElementById('p-paciente-detalle');if(!screen)return;
  new MutationObserver(mount).observe(screen,{childList:true,subtree:true});
  // Local snapshots only. Never queries the database or runs an analysis.
  setInterval(refresh,400);mount();
  addEventListener('smyl:portal-created',e=>{const ctx=active,d=e.detail;if(valid(ctx)&&d?.tenant===ctx.tenant&&d.patient===ctx.patient){ctx.receipts.set(d.caseId,{expiresAt:d.expiresAt,revision:d.revision});refresh();}});
  addEventListener('smyl:portal-revoked',e=>{const ctx=active,d=e.detail;if(valid(ctx)&&d?.tenant===ctx.tenant&&d.patient===ctx.patient){ctx.receipts.delete(d.caseId);refresh();}});
  addEventListener('smyl:proposal-updated',e=>{const ctx=active,d=e.detail,patient=d?.patient||d?.patientId;if(valid(ctx)&&(!patient||patient===ctx.patient)){ctx.proposalPrimeKey='';refresh();}});
  addEventListener('smyl:proposal-decision-updated',e=>{const ctx=active,d=e.detail,patient=d?.patient||d?.patientId;if(valid(ctx)&&(!patient||patient===ctx.patient))refresh();});
  addEventListener('smyl:procedure-execution-updated',e=>{const ctx=active,d=e.detail;if(valid(ctx)&&d?.tenant===ctx.tenant&&d.patient===ctx.patient){ctx.evolutionFingerprint='';refresh();}});
  addEventListener('smyl:treatment-changed',e=>{const ctx=active,d=e.detail,patient=d?.patient||d?.patientId;if(valid(ctx)&&(!patient||patient===ctx.patient)){ctx.proposalPrimeKey='';refresh();}});
  addEventListener('smyl:patient-summary',e=>{const ctx=active,d=e.detail;if(!valid(ctx)||d?.tenant!==ctx.tenant||d.patient!==ctx.patient)return;ctx.summary=d;const parts=[];if(d.alerts)parts.push(d.alerts+' '+(d.alerts===1?'alerta clínica':'alertas clínicas'));if(d.nextAppointment){const when=new Date(d.nextAppointment);parts.push('Próxima cita · '+when.toLocaleDateString('es-MX',{day:'numeric',month:'short'})+' '+when.toLocaleTimeString('es-MX',{hour:'2-digit',minute:'2-digit'}));}copy(ctx.patientStatus,parts.join(' · ')||'Expediente al día');ctx.patientStatus.dataset.alerts=String(!!d.alerts);refresh();});
  addEventListener('smyl:patient-context-updated',e=>{const ctx=active,d=e.detail;if(!valid(ctx)||d?.tenant!==ctx.tenant||d.patient!==ctx.patient)return;ctx.contextFingerprint='';refresh();});
  addEventListener('smyl:dental-context-updated',e=>{const ctx=active,d=e.detail;if(!valid(ctx)||d?.tenant!==ctx.tenant||d.patient!==ctx.patient)return;ctx.mapFingerprint='';refresh();});
  addEventListener('smyl:dental-record-loaded',e=>{const ctx=active,d=e.detail;if(valid(ctx)&&d?.tenant===ctx.tenant&&d.patient===ctx.patient){syncExplorationNotice(ctx);syncPrimaryNotice(ctx);}});
  addEventListener('smyl:dental-context-updated',e=>{const ctx=active,d=e.detail;if(!valid(ctx)||d?.tenant!==ctx.tenant||d.patient!==ctx.patient)return;if(d.reason==='saved')syncExplorationNotice(ctx);syncPrimaryNotice(ctx);});
  addEventListener('smyl:periodontal-history',e=>{const ctx=active,d=e.detail;if(valid(ctx)&&d?.tenant===ctx.tenant&&d.patient===ctx.patient)ctx.perioEditor?.update();});
  addEventListener('smyl:dental-finding-preview',e=>{const ctx=active,d=e.detail,candidate=d?.candidate;if(!valid(ctx)||d?.tenant!==ctx.tenant||d.patient!==ctx.patient||!candidate?.tooth)return;ctx.selectedTooth=String(candidate.tooth);ctx.mapFingerprint='';renderClinicalMap(ctx,window.SmylDentalProgress?.map?.(ctx.tenant,ctx.patient,ctx.selected?.row?.id));ctx.mapFindingEditor?.preview?.(candidate);if(innerWidth<=1024)requestAnimationFrame(()=>ctx.mapFindingEditorHost?.scrollIntoView({block:'nearest',behavior:'smooth'}));});
  addEventListener('smyl:clinical-photo-status',e=>{const ctx=active,d=e.detail;if(!valid(ctx)||d?.tenant!==ctx.tenant||d.patient!==ctx.patient)return;ctx.clinicalPhotoStatus=d;refresh();});
  window.sb?.auth?.onAuthStateChange?.((event,session)=>{const ctx=active;if(ctx?.root.isConnected&&(session?.user?.id!==ctx.actor||session.user.is_anonymous)){views.clear();disposePeriodontal(ctx);ctx.revoked=true;ctx.entries=null;ctx.selected=null;ctx.receipts.clear();ctx.root.replaceChildren(n('p','cw-overview','La sesión cambió. Abre nuevamente el expediente con la cuenta autorizada.'));}});
 }
 // null = el expediente aún no termina de montarse; false = ya está listo pero no se puede presupuestar (plan sin aprobar); true = abierto.
 function openQuote(patient){const ctx=active;if(!valid(ctx)||ctx.patient!==patient||!ctx.quoteButton||!ctx.routeFlags)return null;if(ctx.quoteButton.disabled)return false;open('approval');ctx.quoteButton.click();return true;}
 // Lectura y atajos del diagnóstico para MILA: no guardan nada; el dictado usa el mismo botón «Dictar» y la conclusión se guarda solo con «Guardar impresión».
 function diagnosisStatus(patient){
  const ctx=active;if(!valid(ctx)||ctx.patient!==patient||!ctx.evaluationTasks)return null;
  const tasks=Object.values(ctx.evaluationTasks).map(t=>({id:t.id,title:t.title,state:String(t.badge?.textContent||'').trim()}));
  const field=ctx.impressionField,available=!!ctx.impressionRoot&&!ctx.impressionRoot.hidden;
  return {tasks,impression:{available,written:available&&!!String(field?.value||'').trim(),canDictate:available&&!!ctx.impressionDictate&&!ctx.impressionDictate.hidden&&!ctx.impressionDictate.disabled},
   cta:ctx.evaluationCta&&!ctx.evaluationCta.hidden?{label:String(ctx.evaluationCta.textContent||'').trim(),disabled:!!ctx.evaluationCta.disabled}:null};
 }
 function openDiagnosisTask(patient,id){const ctx=active;if(!valid(ctx)||ctx.patient!==patient)return false;open('evaluation');return showEvaluationTask(ctx,id);}
 function dictateImpressionFor(patient){
  const ctx=active;if(!valid(ctx)||ctx.patient!==patient)return false;
  open('evaluation');showEvaluationTask(ctx,'findings',false);
  const b=ctx.impressionDictate;if(!b||b.hidden||b.disabled||!ctx.impressionRoot||ctx.impressionRoot.hidden)return false;
  ctx.impressionRoot.scrollIntoView({block:'center',behavior:'instant'});
  if(ctx.impressionListening)return true;b.click();return true;
 }
 window.SmylCaseWorkspace={open,openQuote,diagnosisStatus,openDiagnosisTask,dictateImpression:dictateImpressionFor,openChairside,openRadiographIntake,context(tenant,patient){const ctx=active;if(!valid(ctx)||ctx.tenant!==tenant||ctx.patient!==patient)return null;const entry=ctx.selected;return entry&&entry.current()?{caseId:entry.row.id,isCurrent:()=>valid(ctx)&&ctx.selected===entry&&entry.current()}:null;}};
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
