/* Private dental workspace. Saved, confirmed photo observations are projected separately. */
(function(){
 'use strict';
 const M=window.SmylDentalModel,bucket='smyl-radiographs';let active=null;
 const n=(tag,cls,text)=>{const e=document.createElement(tag);e.className=cls||'';if(text!=null)e.textContent=text;return e;};
 const button=(text,fn)=>{const e=n('button','dr-button',text);e.type='button';e.onclick=fn;return e;};
 const types={panoramic:'Panorámica',periapical:'Periapical',bitewing:'Aleta de mordida',other:'Otra radiografía'};
 function viewportNavigation(viewport,stage,options){
  let mouse=null,touch=null;const clamp=(value,min,max)=>Math.max(min,Math.min(max,value)),zoom=()=>Number(options.getZoom()),remember=()=>{if(!stage.offsetWidth||!stage.offsetHeight)return;options.remember?.(clamp((viewport.scrollLeft+viewport.clientWidth/2)/stage.offsetWidth,0,1),clamp((viewport.scrollTop+viewport.clientHeight/2)/stage.offsetHeight,0,1));};
  const state=()=>viewport.classList.toggle('is-zoomed',zoom()>1.01),zoomAt=(value,clientX,clientY,reset=false)=>{const rect=viewport.getBoundingClientRect(),localX=clientX==null?viewport.clientWidth/2:clamp(clientX-rect.left,0,viewport.clientWidth),localY=clientY==null?viewport.clientHeight/2:clamp(clientY-rect.top,0,viewport.clientHeight),x=(viewport.scrollLeft+localX)/Math.max(stage.offsetWidth,1),y=(viewport.scrollTop+localY)/Math.max(stage.offsetHeight,1),next=clamp(Number(value)||1,1,3);options.setZoom(next);options.apply();state();void stage.offsetWidth;viewport.scrollLeft=reset?0:x*stage.offsetWidth-localX;viewport.scrollTop=reset?0:y*stage.offsetHeight-localY;remember();};
  const distance=touches=>Math.hypot(touches[0].clientX-touches[1].clientX,touches[0].clientY-touches[1].clientY),middle=touches=>({x:(touches[0].clientX+touches[1].clientX)/2,y:(touches[0].clientY+touches[1].clientY)/2});
  viewport.tabIndex=0;viewport.setAttribute('aria-label','Visor radiográfico. Amplía y arrastra para recorrer la imagen.');state();
  viewport.addEventListener('pointerdown',event=>{if(event.pointerType==='touch'||options.blocked?.()||event.target.closest('button')||zoom()<=1.01)return;mouse={x:event.clientX,y:event.clientY,left:viewport.scrollLeft,top:viewport.scrollTop};viewport.classList.add('is-panning');viewport.setPointerCapture?.(event.pointerId);});
  viewport.addEventListener('pointermove',event=>{if(!mouse)return;event.preventDefault();viewport.scrollLeft=mouse.left-(event.clientX-mouse.x);viewport.scrollTop=mouse.top-(event.clientY-mouse.y);remember();});
  const release=()=>{mouse=null;viewport.classList.remove('is-panning');};viewport.addEventListener('pointerup',release);viewport.addEventListener('pointercancel',release);
  viewport.addEventListener('touchstart',event=>{if(options.blocked?.())return;if(event.touches.length===2)touch={kind:'pinch',distance:distance(event.touches)};else if(event.touches.length===1&&zoom()>1.01)touch={kind:'pan',x:event.touches[0].clientX,y:event.touches[0].clientY,left:viewport.scrollLeft,top:viewport.scrollTop};},{passive:true});
  viewport.addEventListener('touchmove',event=>{if(options.blocked?.())return;if(event.touches.length===2){event.preventDefault();const nextDistance=distance(event.touches),point=middle(event.touches),base=touch?.kind==='pinch'&&touch.distance?touch.distance:nextDistance;zoomAt(zoom()*(nextDistance/base),point.x,point.y);touch={kind:'pinch',distance:nextDistance};return;}if(event.touches.length===1&&zoom()>1.01){event.preventDefault();if(touch?.kind!=='pan')touch={kind:'pan',x:event.touches[0].clientX,y:event.touches[0].clientY,left:viewport.scrollLeft,top:viewport.scrollTop};viewport.scrollLeft=touch.left-(event.touches[0].clientX-touch.x);viewport.scrollTop=touch.top-(event.touches[0].clientY-touch.y);remember();}},{passive:false});
  viewport.addEventListener('touchend',()=>{touch=null;});viewport.addEventListener('touchcancel',()=>{touch=null;});viewport.addEventListener('scroll',remember,{passive:true});
  viewport.addEventListener('keydown',event=>{if(options.blocked?.())return;const step=48;if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key)&&zoom()>1.01){event.preventDefault();viewport.scrollBy({left:event.key==='ArrowLeft'?-step:event.key==='ArrowRight'?step:0,top:event.key==='ArrowUp'?-step:event.key==='ArrowDown'?step:0});remember();}else if(event.key==='+'||event.key==='='){event.preventDefault();zoomAt(zoom()+.25);}else if(event.key==='-'){event.preventDefault();zoomAt(zoom()-.25);}else if(event.key==='0'){event.preventDefault();zoomAt(1,null,null,true);}});
  return {zoomAt,reset:()=>zoomAt(1,null,null,true),restore:(x=.5,y=.5)=>requestAnimationFrame(()=>{viewport.scrollLeft=clamp(x,0,1)*stage.offsetWidth-viewport.clientWidth/2;viewport.scrollTop=clamp(y,0,1)*stage.offsetHeight-viewport.clientHeight/2;remember();})};
 }
 function input(label,value,max,tag='textarea'){
  const box=n('label','dr-field',label),e=n(tag);e.value=value||'';e.maxLength=max;if(tag==='textarea')e.rows=3;box.append(e);return {box,e};
 }
 const message=(ctx,text)=>{ctx.status.textContent=text;};
 const current=ctx=>active===ctx&&ctx.host.isConnected&&window.tenantId===ctx.tenant&&window.pacienteActual?.id===ctx.patient;
 async function checked(p){const r=await window.sbTimeout(p,20000);if(r.error)throw r.error;return r.data;}
 async function clinicalCapabilities(tenant){
  const data=await checked(sb.auth.getUser()),actor=data?.user?.id;
  if(!actor||data.user.is_anonymous!==false)return {actor:null,canRead:false,canWrite:false,canApprove:false};
  if(window.miRolEquipo==='dueño'&&actor===tenant)return {actor,canRead:true,canWrite:true,canApprove:true};
  const assignments=await checked(sb.from('smyl_member_roles').select('role_id').eq('tenant_id',tenant).eq('user_id',actor));
  const roleIds=(assignments||[]).map(row=>row.role_id);
  if(!roleIds.length)return {actor,canRead:false,canWrite:false,canApprove:false};
  const rows=await checked(sb.from('smyl_role_permissions').select('permission_key').eq('tenant_id',tenant).in('role_id',roleIds));
  const permissions=new Set((rows||[]).map(row=>row.permission_key));
  return {actor,canRead:permissions.has('clinical.read'),canWrite:permissions.has('clinical.write'),canApprove:permissions.has('clinical.approve')};
 }
 // These capabilities only shape the UI. Supabase RLS, storage policies and RPC checks remain authoritative.
 async function guard(ctx,permission='read'){
  const data=await checked(sb.auth.getUser()),allowed=permission==='approve'?ctx.canApprove:permission==='write'?ctx.canWrite:ctx.canRead;
  if(!current(ctx)||!allowed||!ctx.actor||data?.user?.id!==ctx.actor||data.user.is_anonymous!==false)throw new Error('Tu sesión o tus permisos clínicos cambiaron. Vuelve a abrir el expediente.');
 }
 function errorText(e){return e.code==='40001'?'La ficha cambió en otra sesión. Tus notas siguen aquí; recarga la ficha antes de guardar.':e.code==='PGRST205'||e.code==='42P01'||e.code==='PGRST202'?'Este espacio aún no está habilitado para guardar en la clínica.':e.code==='42501'?'Tu cuenta no tiene permiso para guardar en esta ficha.':e.message?.startsWith('Usa ')||e.message?.startsWith('El contenido')?e.message:'No pudimos confirmar la operación. Conserva esta pantalla y vuelve a intentar.';}
 function dispose(ctx){if(!ctx)return;ctx.dictation?.close?.();ctx.dictation=null;ctx.urls.forEach(URL.revokeObjectURL);ctx.urls=[];ctx.dialogs.forEach(d=>d.remove());}
 function mayLeave(){if(!active)return true;if(active.busy){alert('Espera a que termine el guardado o la carga.');return false;}return !active.dirty||confirm('Hay observaciones dentales sin guardar. ¿Salir y descartarlas?');}
 function dirty(ctx,source){if(!ctx.canWrite)return;ctx.dirty=true;if(source!=='periodontal')ctx.otherDentalChanges=true;applyAccess(ctx);message(ctx,'Cambios sin guardar · pulsa Guardar observaciones.');}
 function applyAccess(ctx){
  if(!ctx.form)return;
  ctx.form.disabled=!ctx.ready||ctx.busy;
  const editable=ctx.ready&&ctx.canWrite&&!ctx.busy;
  if(ctx.picker)ctx.picker.disabled=!ctx.ready||ctx.busy;
  [ctx.type,ctx.label,ctx.date,ctx.file].filter(Boolean).forEach(control=>control.disabled=!editable);
  if(ctx.save){ctx.save.hidden=!ctx.canWrite;ctx.save.disabled=!editable||!ctx.dirty;}
 }
 function archived(ctx,id){return ctx.archivedStudies?.has(String(id));}
 function activeStudies(ctx){return (ctx.doc.studies||[]).filter(study=>!archived(ctx,study.id));}
 function activeDuplicate(ctx,sha256){return activeStudies(ctx).find(study=>study.asset?.sha256===sha256)||null;}
 function activeFindings(ctx,tooth){return M.activeFindings?.(ctx.doc,{tooth:String(tooth||'')})||[];}
 // Piezas con evidencia que el dibujo nunca debe esconder: observaciones de foto del caso y de radiografía (sin descartar),
 // marcas de radiografía de estudios activos y hallazgos confirmados del centro de evidencia. Nada de esto vive en el modo de dentición.
 function evidenceTeeth(ctx,caseId){
  const review=(ctx.photoReviews||[]).find(r=>r.case_id===caseId),items=[...(review?.document.items||[]),...activeRxReviews(ctx).flatMap(r=>r.document.items||[])];
  const found=new Set(items.filter(item=>item.state!=='rejected').map(item=>String(item.tooth||'')));
  for(const study of activeStudies(ctx))for(const mark of study.marks||[])found.add(String(mark.tooth||''));
  for(const source of ctx.evidenceSources||[])found.add(String(source.tooth||''));
  return M.allTeeth.filter(tooth=>found.has(tooth));
 }
 // Piezas con evidencia que un modo ocultaría (permanente oculta temporales; temporal oculta permanentes; mixta no oculta nada).
 function evidenceHiddenBy(ctx,mode,caseId){return evidenceTeeth(ctx,caseId).filter(tooth=>mode==='permanent'?M.isPrimary(tooth):mode==='primary'?M.teeth.includes(tooth):false);}
 function findingEvents(ctx,tooth){return M.findingsForTooth?.(ctx.doc,String(tooth||''),{includeResolved:true,includeSuperseded:true})||[];}
 function savedFindingIds(ctx){return new Set((ctx.savedDoc?.findings?.events||[]).map(item=>item.id));}
 function findingSnapshot(ctx,tooth){
  const saved=savedFindingIds(ctx);
  const currentIds=new Set((M.findingsForTooth?.(ctx.doc,String(tooth||''),{includeResolved:true})||[]).map(item=>item.id));
  return findingEvents(ctx,tooth).map(item=>{const source=item.sourceRef?.id?ctx.evidenceIndex?.get(item.sourceRef.id)||null:null;return {...structuredClone(item),source:source?structuredClone(source):null,draft:!saved.has(item.id),superseded:!currentIds.has(item.id)};});
 }
 function evidenceDecisionState(finding){return finding?.latestDecision?.state||finding?.decision?.state||finding?.initial_state||'pending';}
 function evidenceSource(study,finding){
  const decision=finding?.latestDecision||finding?.decision||null,state=evidenceDecisionState(finding),correction=state==='corrected'&&decision?.correction&&typeof decision.correction==='object'?decision.correction:{},anatomy=correction.anatomy&&typeof correction.anatomy==='object'?correction.anatomy:finding?.anatomy||{},tooth=String(anatomy.fdi||'');
  return {id:String(finding.id),tooth:M.allTeeth.includes(tooth)?tooth:'',label:String(correction.label||finding.label||'Observación clínica').slice(0,160),studyId:String(study.id),studyLabel:String(study.display_name||study.label||study.viewLabel||'Fotografía clínica').slice(0,180),modality:String(study.modality||'photograph'),state,date:String(study.acquired_at||study.created_at||'')};
 }
 async function loadEvidenceSources(ctx,force=false){
  const service=window.SmylClinicalPhotoService;if(!service?.list)return;
  const token=(ctx.evidenceLoad||0)+1;ctx.evidenceLoad=token;
  try{
   await guard(ctx,'read');const result=await service.list(ctx.tenant,ctx.patient,{fresh:force,force});if(!current(ctx)||token!==ctx.evidenceLoad)return;
   const sources=[];for(const study of result?.studies||[])for(const finding of study.findings||[])if(finding?.id)sources.push(evidenceSource(study,finding));
   ctx.evidenceIndex=new Map(sources.map(source=>[source.id,source]));ctx.evidenceSources=sources.filter(source=>['confirmed','corrected'].includes(source.state)&&source.tooth);
   dispatchEvent(new CustomEvent('smyl:dental-context-updated',{detail:{tenant:ctx.tenant,patient:ctx.patient,reason:'evidence'}}));
  }catch(_){if(current(ctx)&&token===ctx.evidenceLoad){ctx.evidenceIndex=new Map();ctx.evidenceSources=[];dispatchEvent(new CustomEvent('smyl:dental-context-updated',{detail:{tenant:ctx.tenant,patient:ctx.patient,reason:'evidence'}}));}}
 }
 function conditionCode(value){
  return M.conditionCodeFromText?.(value)||'other';
 }
 function appendFinding(ctx,candidate){
  if(!current(ctx)||!ctx.canWrite||ctx.busy||!ctx.ready)throw new Error('La ficha cambió. Vuelve a seleccionar la pieza.');
  const event=M.createFinding(candidate),currentEvents=activeFindings(ctx,event.tooth);
  if(!M.allTeeth.includes(event.tooth)||!M.surfaceAllowed?.(event.tooth,event.surface)||!event.condition)throw new Error('Completa pieza, cara y condición antes de agregar.');
  if(currentEvents.some(item=>item.surface===event.surface&&item.condition.toLocaleLowerCase('es-MX')===event.condition.toLocaleLowerCase('es-MX')&&item.state===event.state))throw new Error('Este hallazgo ya está en el borrador de la pieza.');
  const findings=M.ensureFindings(ctx.doc);if(findings.events.length>=M.limits.events)throw new Error('Este expediente llegó al máximo de '+M.limits.events+' registros de hallazgos. No se agregó nada; avisa a soporte para ampliar el historial.');
  findings.events.push(event);if(!M.validate(ctx.doc,ctx.tenant,ctx.patient)){findings.events.pop();throw new Error('El hallazgo no es válido para esta pieza.');}
  dirty(ctx);renderTeeth(ctx);dispatchEvent(new CustomEvent('smyl:dental-context-updated',{detail:{tenant:ctx.tenant,patient:ctx.patient,reason:'draft',tooth:event.tooth,findingId:event.id}}));return event;
 }
 function duplicateCounts(ctx){const counts=new Map();activeStudies(ctx).forEach(study=>{const digest=study.asset?.sha256;if(digest)counts.set(digest,(counts.get(digest)||0)+1);});return counts;}
 function focusStudy(ctx,studyId){
  const index=activeStudies(ctx).findIndex(study=>study.id===studyId),card=index<0?null:ctx.studies?.querySelectorAll(':scope>.dr-study')?.[index],open=card?.querySelector('.dr-study-actions button');
  card?.scrollIntoView({block:'nearest',behavior:'smooth'});open?.focus({preventScroll:true});
 }
 function activeRxReviews(ctx){const ids=new Set(activeStudies(ctx).map(study=>study.id));return (ctx.rxReviews||[]).filter(row=>ids.has(row.study_id));}
 // Read-only UI progress. Counts never confer a diagnosis or approval.
 function periodontalContext(tenant,patient){
  const ctx=active;
  const readable=()=>!!ctx&&current(ctx)&&ctx.canRead&&ctx.tenant===tenant&&ctx.patient===patient&&document.getElementById('p-paciente-detalle')?.classList.contains('activa');
  if(!readable()||!window.SmylPeriodontalContext)return null;
  if(ctx.periodontalContext)return ctx.periodontalContext;
  function getFindings(tooth){
   if(!M.teeth.includes(tooth))return [];
   const findings=new Map();
   function add(id,source,label){if(id&&label)findings.set(source+'/'+id,{id,source,label,tooth});}
   for(const item of M.activeFindings(ctx.savedDoc,{tooth}))add(item.id,'clinical',M.findingLabel(item));
   for(const source of ctx.evidenceSources||[]){
    if(source.tooth===tooth&&['confirmed','corrected'].includes(source.state))add(source.id,'photo',source.label);
   }
   for(const {item} of photoNotes(ctx,tooth))add(item.id,'photo',item.text);
   for(const {item} of radiographNotes(ctx,tooth))add(item.id,'radiograph',item.text);
   return [...findings.values()];
  }
  ctx.periodontalContext=window.SmylPeriodontalContext.create(ctx,{model:M,readable,getFindings,
   markDirty:()=>dirty(ctx,'periodontal'),saveDocument:()=>save(ctx),
   readHistory:async cursor=>{
    await guard(ctx,'read');
    return checked(sb.rpc('smyl_periodontal_history',{p_patient_id:patient,p_before_revision:cursor,p_limit:20}));
   },
   notify:()=>dispatchEvent(new CustomEvent('smyl:periodontal-history',{detail:{tenant,patient}}))
  });
  return ctx.periodontalContext;
 }
 window.SmylDentalProgress={periodontal:periodontalContext,findings(tenant,patient){
  // Hallazgos vigentes del profesional (solo lectura), para sugerir servicios en el plan. null si el mapa aún no está listo.
  const ctx=active;if(!ctx||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient||!ctx.canRead||!ctx.ready||!ctx.doc)return null;
  // Incluye las piezas temporales (51-85): alimentan las sugerencias del plan y la seguridad de procedimiento igual que las permanentes.
  return (M.activeFindings?.(ctx.doc)||[]).map(f=>({id:f.id,tooth:String(f.tooth||''),surface:String(f.surface||''),conditionCode:String(f.conditionCode||''),condition:String(f.condition||'')}));
 },setDentition(tenant,patient,mode,caseId=null){
  // Cambia el modo de dentición del borrador (se guarda con «Guardar observaciones»). Nunca borra hallazgos: si el modo ocultaría
  // una pieza con registros vigentes, no cambia y devuelve cuáles son ('hidden'); si ocultaría una pieza con evidencia de foto,
  // radiografía o del centro de evidencia, tampoco cambia ('evidence'), porque el dibujo la seguiría mostrando en «Mixta».
  const ctx=active;if(!ctx||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient||!ctx.canWrite||!ctx.ready||ctx.busy)return {ok:false,reason:'unavailable'};
  if(typeof mode==='string'&&Object.prototype.hasOwnProperty.call(M.dentitions,mode)&&!M.hiddenByDentition(ctx.doc,mode).length){const evidence=evidenceHiddenBy(ctx,mode,caseId);if(evidence.length)return {ok:false,reason:'evidence',teeth:evidence};}
  const before=M.dentitionOf(ctx.doc),result=M.setDentition(ctx.doc,mode);
  if(!result.ok||M.dentitionOf(ctx.doc)===before)return result;
  if(!M.validate(ctx.doc,ctx.tenant,ctx.patient)){if(before==='permanent')delete ctx.doc.dentition;else ctx.doc.dentition=before;return {ok:false,reason:'invalid'};}
  dirty(ctx);renderTeeth(ctx);dispatchEvent(new CustomEvent('smyl:dental-context-updated',{detail:{tenant:ctx.tenant,patient:ctx.patient,reason:'dentition'}}));return result;
 },exploration(tenant,patient){
  // Resumen de solo lectura para la Historia clínica: lo ya guardado (nunca el borrador). El documento no se modifica fuera de este módulo.
  const ctx=active;if(!ctx||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient)return null;
  if(ctx.loadState==='restricted'||ctx.loadState==='error')return {state:ctx.loadState};
  if(!ctx.ready||!ctx.savedDoc)return {state:'loading'};
  return {state:'ready',document:ctx.savedDoc,revision:ctx.revision,updatedAt:ctx.updatedAt||null,updatedBy:ctx.updatedBy||null,
   studies:(ctx.savedDoc.studies||[]).filter(study=>!archived(ctx,study.id)).map(study=>({date:String(study.date||''),fileId:String(study.patientFileId||study.patient_file_id||study.original?.patientFileId||'')}))};
 },access(tenant,patient){
  const ctx=active;
  if(!ctx||!current(ctx)||ctx.patient!==patient||ctx.tenant!==tenant)return null;
  return {state:ctx.loadState||(ctx.ready?'ready':'loading'),canRead:ctx.canRead,canWrite:ctx.canWrite};
 },status(tenant,patient,caseId){
  const ctx=active;if(!ctx||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient||!ctx.canRead)return null;
  const review=(ctx.photoReviews||[]).find(r=>r.case_id===caseId),items=review?.document.items||[];
  const stages=review?.document.schema===3&&Array.isArray(review.document.workflow?.stages)?review.document.workflow.stages:[];
  const studies=activeStudies(ctx),duplicates=duplicateCounts(ctx),rxRows=activeRxReviews(ctx),rxItems=rxRows.flatMap(r=>r.document.items||[]);
   const toothNotes=Object.values(ctx.doc.teeth||{}),professionalFindings=M.activeFindings?.(ctx.doc)||[],findingTeeth=new Set(professionalFindings.map(item=>item.tooth));
  const studyItems=studies.map(study=>{
   const review=rxRows.find(row=>row.study_id===study.id),items=review?.document.items||[],workflow=review?.document.workflow?.state||'ready',report=review?.document.analysis?.report;
   const confirmed=items.filter(item=>item.state==='confirmed').length,pending=items.filter(item=>item.state==='pending').length,rejected=items.filter(item=>item.state==='rejected').length,total=confirmed+pending+rejected,reviewedCount=confirmed+rejected;
   const teeth=[...new Set(items.map(item=>String(item.tooth||'')).filter(tooth=>M.allTeeth.includes(tooth)))],manualReviewed=Array.isArray(study.marks)&&study.marks.length>0,assistedReviewed=!!review&&pending===0&&workflow==='completed'&&report?.quality!=='unusable',reviewed=manualReviewed||assistedReviewed;
   const original=study.original&&typeof study.original==='object'?study.original:{},asset=study.asset&&typeof study.asset==='object'?study.asset:{},metadata=study.metadata&&typeof study.metadata==='object'?study.metadata:{};
   const patientFileId=String(study.patientFileId||study.patient_file_id||original.patientFileId||original.patient_file_id||asset.patientFileId||asset.patient_file_id||metadata.patientFileId||metadata.patient_file_id||'');
   const sha256=String(study.sha256||asset.sha256||original.sha256||metadata.sha256||'');
   const storagePath=String(study.storagePath||study.storage_path||asset.storagePath||asset.storage_path||asset.path||original.storagePath||original.storage_path||original.path||metadata.storagePath||metadata.storage_path||'');
   return {id:study.id,label:study.label||types[study.type],type:study.type,date:study.date||'',patientFileId,sha256,storagePath,duplicateCount:duplicates.get(asset.sha256)||1,isDuplicate:(duplicates.get(asset.sha256)||0)>1,hasReview:!!review,reviewed,manualReviewed,assistedReviewed,workflow,quality:report?.quality||'',qualityNote:typeof report?.qualityNote==='string'?report.qualityNote.slice(0,400):'',limitations:Array.isArray(report?.limitations)?report.limitations.filter(value=>typeof value==='string').slice(0,8).map(value=>value.slice(0,400)):[],confirmed,pending,rejected,total,reviewedCount,reviewRevision:Number.isInteger(review?.revision)?review.revision:0,reviewUpdatedAt:typeof review?.updated_at==='string'?review.updated_at:'',teeth};
  }),rxResolved=studyItems.filter(study=>study.reviewed).length,rxUnresolved=Math.max(0,studyItems.length-rxResolved);
   return {ready:ctx.ready,dirty:ctx.dirty,busy:ctx.busy,canWrite:ctx.canWrite,photoLoaded:ctx.photoLoaded===true,periodontalStatus:ctx.savedDoc.periodontogram?.status||'',
   hasReview:!!review,pending:items.filter(i=>i.state==='pending').length,confirmed:items.filter(i=>i.state==='confirmed').length,
   rejected:items.filter(i=>i.state==='rejected').length,workflowTotal:stages.length,
   workflowCompleted:stages.filter(s=>s.state==='completed').length,
   workflowPending:stages.filter(s=>s.state!=='completed').length,studies:studies.length,archivedStudies:ctx.archivedStudies?.size||0,rxLoaded:ctx.rxLoaded===true,loadState:ctx.loadState||'',
   rxReviews:rxRows.length,rxPending:rxItems.filter(i=>i.state==='pending').length,rxResolved,rxUnresolved,rxReviewComplete:studyItems.length===0||rxUnresolved===0,canReviewStudies:ctx.canWrite&&ctx.canApprove,canManageStudies:ctx.canWrite&&ctx.archiveAvailable!==false,
   studyItems,
   rxConfirmed:rxItems.filter(i=>i.state==='confirmed').length,rxRejected:rxItems.filter(i=>i.state==='rejected').length,
    professionalFindings:professionalFindings.length,
    teeth:{total:new Set([...Object.keys(ctx.doc.teeth||{}),...findingTeeth]).size,pending:toothNotes.filter(note=>note.status==='pending').length,following:toothNotes.filter(note=>note.status==='following').length+professionalFindings.filter(item=>item.state==='following').length,done:toothNotes.filter(note=>note.status==='done').length}};
  },map(tenant,patient,caseId){
   const ctx=active;if(!ctx||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient||!ctx.canRead)return null;
   const review=(ctx.photoReviews||[]).find(r=>r.case_id===caseId),photoItems=review?.document.items||[];
   const rxItems=activeRxReviews(ctx).flatMap(r=>r.document.items||[]),teeth={},primaryTeeth={};
   for(const tooth of M.allTeeth){
     const note=ctx.doc.teeth[tooth],findings=activeFindings(ctx,tooth),photos=photoItems.filter(i=>i.tooth===tooth),radiographs=rxItems.filter(i=>i.tooth===tooth),surfaces={};
     for(const finding of findings){const surface=finding.surface;surfaces[surface]??={count:0,tone:M.findingTone?.(finding)||'condition'};surfaces[surface].count++;}
    // Las temporales van aparte (`primaryTeeth`) para no mezclarse con `teeth` (sólo permanentes: periodontograma y conteos); el plan las lee de ambos.
    (M.isPrimary(tooth)?primaryTeeth:teeth)[tooth]={
      periodontalSites:Object.keys(ctx.doc.periodontogram?.teeth[tooth]||{}).length,
      manual:!!note||findings.length>0,
     status:note?.status||'',
      findings:findings.length,
      findingLabels:findings.map(item=>M.findingLabel?.(item)||item.condition),
      surfaces,
     photo:photos.filter(i=>i.state==='confirmed').length,
     radiograph:radiographs.filter(i=>i.state==='confirmed').length,
     photoPending:photos.filter(i=>i.state==='pending').length,
     radiographPending:radiographs.filter(i=>i.state==='pending').length,
     pending:photos.filter(i=>i.state==='pending').length+radiographs.filter(i=>i.state==='pending').length
    };
   }
   const perioExam=ctx.savedDoc.periodontogram||null,perioVisit=perioExam?(ctx.periodontalContext?.getState?.().history||[]).find(visit=>visit.id===perioExam.id):null,periodontal=perioExam?{date:perioExam.date,status:perioExam.status,teeth:Object.keys(perioExam.teeth||{}).length,sites:Object.values(perioExam.teeth||{}).reduce((sum,sites)=>sum+Object.keys(sites||{}).length,0),clinician:perioVisit?.clinician||''}:null;
   // Evidencia (foto o radiografía sin descartar, marca de radiografía, centro de evidencia) en una pieza que el modo ocultaría
   // vuelve «mixta» el dibujo: nada se esconde.
   let dentition=M.effectiveDentition(ctx.doc);
   if(dentition!=='mixed'&&evidenceHiddenBy(ctx,dentition,caseId).length)dentition='mixed';
   return {ready:ctx.ready&&!ctx.busy,canWrite:ctx.canWrite,revision:ctx.revision,dentition,chosenDentition:M.dentitionOf(ctx.doc),primaryTeeth,periodontalConflict:!!ctx.perioConflict,periodontalSaved:!!ctx.savedDoc.periodontogram,periodontal,teeth};
    },findingsForTooth(tenant,patient,tooth){
     const ctx=active,id=String(tooth||'');if(!ctx||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient||!ctx.canRead||!M.allTeeth.includes(id))return null;
     return {tooth:id,ready:ctx.ready&&!ctx.busy,canWrite:ctx.canWrite,findings:findingSnapshot(ctx,id),evidenceSources:(ctx.evidenceSources||[]).filter(source=>source.tooth===id).map(source=>structuredClone(source)),legacy:structuredClone(ctx.doc.teeth[id]||null)};
    },addFinding(tenant,patient,candidate){
     const ctx=active;if(!ctx||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient)return false;
     return appendFinding(ctx,candidate);
   },openFindingSource(tenant,patient,findingId){
    const ctx=active,id=String(findingId||'');if(!ctx||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient||!ctx.canRead||!ctx.evidenceIndex?.has(id))return false;
    return window.SmylEvidenceCenterIntegration?.openFinding?.(tenant,patient,id)||false;
   },toothRadiographContext(tenant,patient,tooth){
    const ctx=active,id=String(tooth||'');if(!ctx||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient||!ctx.canRead||!M.allTeeth.includes(id)||ctx.rxLoaded!==true)return null;
    const studies=[];
    for(const study of activeStudies(ctx)){
     const review=activeRxReviews(ctx).find(row=>row.study_id===study.id),items=(review?.document.items||[]).filter(item=>String(item.tooth||'')===id),report=review?.document.analysis?.report;
     if(!items.length)continue;
     studies.push({id:study.id,label:study.label||types[study.type],type:study.type,date:study.date||'',quality:report?.quality||'',findings:items.map(item=>{const source=report?.observations?.find(observation=>observation.id===item.sourceId);return {id:item.id,state:item.state,text:typeof item.text==='string'?item.text.slice(0,500):'',sourceText:typeof source?.observation==='string'?source.observation.slice(0,500):'',x:Number.isFinite(item.x)?item.x:null,y:Number.isFinite(item.y)?item.y:null,w:Number.isFinite(item.w)?item.w:null,h:Number.isFinite(item.h)?item.h:null};})});
    }
    return {tooth:id,studies};
   },openTooth(tenant,patient,tooth){
   const ctx=active;if(!ctx||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient||!ctx.canRead||!M.allTeeth.includes(String(tooth))||!ctx.ready||ctx.busy)return false;
   toothDialog(ctx,String(tooth));return true;
  },openVoice(tenant,patient,preferredTooth){
   const ctx=active,dictation=window.SmylDentalDictation;
   if(!ctx||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient||!ctx.canWrite||!ctx.ready||ctx.busy||!dictation?.supported?.())return false;
   ctx.dictation?.close?.();
   let session=null;
    session=dictation.open({initialTooth:M.teeth.includes(String(preferredTooth||''))?String(preferredTooth):'',returnFocus:document.activeElement,onClose:()=>{if(ctx.dictation===session)ctx.dictation=null;},onPreview:candidate=>{
     if(!current(ctx)||!candidate?.tooth)return;dispatchEvent(new CustomEvent('smyl:dental-finding-preview',{detail:{tenant:ctx.tenant,patient:ctx.patient,candidate:{...candidate,conditionCode:conditionCode(candidate.condition)}}}));
    },onApply:candidate=>{
    if(!current(ctx)||!ctx.canWrite||ctx.busy||!M.teeth.includes(String(candidate?.tooth||'')))throw new Error('La ficha cambió. Vuelve a abrir el dictado.');
     appendFinding(ctx,{tooth:String(candidate.tooth),surface:String(candidate.surface||''),conditionCode:conditionCode(candidate.condition),condition:String(candidate.condition||'').trim(),state:'active',capture:'voice',supersedes:null,sourceRef:null});return true;
   }});
   ctx.dictation=session||null;return !!session;
  },openStudy(tenant,patient,studyId){
   const ctx=active,study=ctx?.doc?.studies?.find(item=>item.id===studyId);if(!ctx||!study||archived(ctx,studyId)||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient||!ctx.canRead||!ctx.ready||ctx.busy)return false;
   viewStudy(ctx,study);return true;
  },async previewStudy(tenant,patient,studyId){
   const ctx=active,study=ctx?.doc?.studies?.find(item=>item.id===studyId);if(!ctx||!study||archived(ctx,studyId)||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient||!ctx.canRead||!ctx.ready||ctx.busy)return null;
   try{return await imageBlob(ctx,study);}catch(_){return null;}
  },archiveStudy(tenant,patient,studyId){
   const ctx=active,study=ctx?.doc?.studies?.find(item=>item.id===studyId);if(!ctx||!study||archived(ctx,studyId)||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient||!ctx.canWrite||ctx.archiveAvailable===false||ctx.busy)return false;
   archiveStudyDialog(ctx,study);return true;
  },restoreStudy(tenant,patient,studyId){
   const ctx=active;if(!ctx||!archived(ctx,studyId)||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient||!ctx.canWrite||ctx.archiveAvailable===false||ctx.busy)return false;
   restoreStudy(ctx,studyId);return true;
  },planContext(tenant,patient,caseId){
   const ctx=active;
   const snapshot=()=>{
    if(!ctx||!current(ctx)||ctx.tenant!==tenant||ctx.patient!==patient||!ctx.canRead||!SmylCaseModel.uuid(caseId))return null;
    const review=(ctx.photoReviews||[]).find(r=>r.case_id===caseId),photoItems=review?.document.items||[];
    const stages=review?.document.schema===3&&Array.isArray(review.document.workflow?.stages)?review.document.workflow.stages:[];
    const rxItems=activeRxReviews(ctx).flatMap(r=>r.document.items||[]);
    const pending=photoItems.filter(i=>i.state==='pending').length+stages.filter(s=>s.state!=='completed').length+rxItems.filter(i=>i.state==='pending').length;
    const evidence=[];
    for(const [tooth,note] of Object.entries(ctx.doc.teeth||{})){
     const text=[note.observation&&'Observación del dentista: '+note.observation,note.action&&'Acción propuesta por el dentista: '+note.action].filter(Boolean).join('\n');
     if(text.trim())evidence.push({source:'manual_map',tooth,text:text.slice(0,1200)});
    }
     for(const finding of (M.activeFindings?.(ctx.doc)||[])){
      const text=[M.surfaceLabel?.(finding.surface,finding.tooth),finding.condition].filter(Boolean).join(': ');
      if(text)evidence.push({source:'professional_finding',tooth:finding.tooth,text:text.slice(0,1200)});
     }
    for(const item of photoItems.filter(i=>i.state==='confirmed'))evidence.push({source:'photo_confirmed',tooth:item.tooth||'',text:item.text.slice(0,1200)});
    for(const item of rxItems.filter(i=>i.state==='confirmed'))evidence.push({source:'radiograph_confirmed',tooth:item.tooth||'',text:item.text.slice(0,1200)});
    const limitations=[...(review?.document.analysis?.report?.limitations||[]),...activeRxReviews(ctx).flatMap(r=>r.document.analysis?.report?.limitations||[])].filter((v,i,a)=>typeof v==='string'&&v.trim()&&a.indexOf(v)===i).slice(0,20).map(v=>v.slice(0,400));
    const data={ready:ctx.ready&&!ctx.busy&&!ctx.dirty&&ctx.photoLoaded===true&&ctx.rxLoaded===true&&!!review&&pending===0,pending,evidence,limitations,caseId};
    return {...data,fingerprint:JSON.stringify(data)};
   };
   const value=snapshot();if(!value)return null;
   return {...value,isCurrent:()=>{const next=snapshot();return !!next&&next.fingerprint===value.fingerprint;}};
  }};
 // Does not grant access or save remotely. Existing save/RLS/versioning remain authoritative.
 window.SmylDentalDraft={capture(tenant,patient){
  const ctx=active;
  const valid=()=>!!ctx&&current(ctx)&&ctx.tenant===tenant&&ctx.patient===patient&&ctx.ready&&ctx.canWrite&&ctx.canApprove&&document.getElementById('p-paciente-detalle')?.classList.contains('activa');
  if(!valid())return null;
  return {isCurrent:valid,notes:()=>valid()?structuredClone(ctx.doc.teeth):{},async appendConfirmed(item,source){
   if(!valid()||ctx.busy)throw new Error('El mapa no está listo. Espera a que termine el guardado.');
   await guard(ctx,'write');await guard(ctx,'approve');if(!valid()||ctx.busy)throw new Error('La ficha cambió. Vuelve a abrir la revisión.');
   const note=window.SmylPhotoFindings.recordNote(item,source),old=ctx.doc.teeth[item.tooth]||{observation:'',action:'',status:'pending'};
   const observation=[old.observation,note].filter(Boolean).join('\n\n');
   if(observation.length>2000)throw new Error('Esta pieza ya tiene muchas notas. No se sobrescribió nada. Cierra la revisión y resume sus observaciones antes de añadir otra.');
   ctx.doc.teeth[item.tooth]={...old,observation};dirty(ctx);renderTeeth(ctx);
  }};
 }};
 function dialog(ctx,title){const d=n('dialog','dr-dialog');d.setAttribute('aria-label',title);d.append(n('h2','',title));document.body.append(d);ctx.dialogs.push(d);return d;}
 function photoNotes(ctx,tooth){return (ctx.photoReviews||[]).flatMap(r=>r.document.items.filter(i=>i.tooth===tooth&&i.state==='confirmed').map(i=>({item:i,row:r})));}
 function photoCard(ctx,entry,closeDialog){
  const {item,row}=entry,card=n('article','dr-note');
  card.append(n('strong','','Diente '+item.tooth+' · observación confirmada'),n('p','',item.text),n('small','','Revisión fotográfica privada · '+new Date(row.updated_at).toLocaleDateString('es-MX')));
  if(ctx.canWrite&&ctx.canApprove)card.append(button('Abrir revisión',()=>{if(!current(ctx))return;const target=document.querySelector('[data-review-case="'+row.case_id+'"]');if(target){closeDialog?.();target.click();}else message(ctx,'Espera a que carguen las simulaciones de esta ficha.');}));return card;
 }
 function radiographNotes(ctx,tooth){return activeRxReviews(ctx).flatMap(r=>r.document.items.filter(i=>i.tooth===tooth&&i.state==='confirmed').map(i=>({item:i,row:r,study:activeStudies(ctx).find(s=>s.id===r.study_id)}))).filter(x=>x.study);}
 function radiographCard(ctx,entry,closeDialog){
  const {item,row,study}=entry,card=n('article','dr-note dr-rx-note');
  card.append(n('strong','','Diente '+item.tooth+' · revisión radiográfica confirmada'),n('p','',item.text),n('small','',(study.label||types[study.type])+' · '+new Date(row.updated_at).toLocaleDateString('es-MX')));
  card.append(button('Abrir radiografía',()=>{closeDialog?.();viewStudy(ctx,study);}));return card;
 }
 async function loadPhotoReviews(ctx){
  const token=(ctx.photoLoad||0)+1;ctx.photoLoad=token;
  try{
   await guard(ctx,'read');const rows=await checked(sb.from('smyl_photo_reviews').select('*').eq('tenant_id',ctx.tenant).eq('patient_id',ctx.patient));
   if(!current(ctx)||token!==ctx.photoLoad)return;
   if(!Array.isArray(rows)||rows.some(r=>r.tenant_id!==ctx.tenant||r.patient_id!==ctx.patient||!SmylCaseModel.uuid(r.updated_by)||!SmylCaseModel.uuid(r.case_id)||!Number.isInteger(r.revision)||r.revision<1||!Number.isFinite(Date.parse(r.updated_at))||!SmylPhotoReviewModel.validate(r.document)))throw new Error('Revisión no verificada');
    ctx.photoLoaded=true;ctx.photoReviews=rows;ctx.photoStatus.textContent=rows.length?'El mapa incluye observaciones fotográficas confirmadas. Las sugerencias pendientes permanecen en su revisión.':'';renderTeeth(ctx);dispatchEvent(new CustomEvent('smyl:dental-context-updated',{detail:{tenant:ctx.tenant,patient:ctx.patient}}));
  }catch(e){if(current(ctx)&&token===ctx.photoLoad){ctx.photoLoaded=false;ctx.photoReviews=[];renderTeeth(ctx);ctx.photoStatus.textContent=['42P01','PGRST205'].includes(e.code)?'El guardado de revisiones fotográficas aún no está activado.':'No se pudieron actualizar las revisiones fotográficas; no se muestran hasta verificar su estado. Las notas manuales siguen disponibles.';}}
 }
 async function loadStudyArchives(ctx){
  try{
   await guard(ctx,'read');const rows=await checked(sb.from('smyl_dental_study_archives').select('study_id,status,reason,note,archived_at,archived_by,restored_at').eq('tenant_id',ctx.tenant).eq('patient_id',ctx.patient));
   if(!current(ctx))return;ctx.archiveAvailable=true;ctx.archivedStudies=new Map((rows||[]).filter(row=>row.status==='archived').map(row=>[row.study_id,row]));renderTeeth(ctx);renderStudies(ctx);dispatchEvent(new CustomEvent('smyl:dental-context-updated',{detail:{tenant:ctx.tenant,patient:ctx.patient}}));
  }catch(e){if(current(ctx)){ctx.archiveAvailable=false;ctx.archivedStudies=new Map();renderStudies(ctx);}}
 }
 async function loadRadiographReviews(ctx){
  const token=(ctx.rxLoad||0)+1;ctx.rxLoad=token;
  try{
   await guard(ctx,'read');const rows=await checked(sb.from('smyl_radiograph_reviews').select('*').eq('tenant_id',ctx.tenant).eq('patient_id',ctx.patient));
   if(!current(ctx)||token!==ctx.rxLoad)return;
   if(!Array.isArray(rows)||rows.some(r=>{const study=ctx.doc.studies.find(s=>s.id===r.study_id);return !study||!SmylRadiographReviewModel.validRow(r,study,ctx.tenant,ctx.patient);} ))throw new Error('Revisión radiográfica no verificada');
    ctx.rxLoaded=true;ctx.rxReviews=rows;ctx.rxStatus.textContent=rows.length?'Las observaciones radiográficas confirmadas están vinculadas a su imagen original. Las pendientes permanecen en su revisión.':'La revisión asistida es opcional. Nada se añade al mapa sin tu confirmación.';renderTeeth(ctx);renderStudies(ctx);dispatchEvent(new CustomEvent('smyl:dental-context-updated',{detail:{tenant:ctx.tenant,patient:ctx.patient}}));
  }catch(e){if(current(ctx)&&token===ctx.rxLoad){ctx.rxLoaded=false;ctx.rxReviews=[];renderTeeth(ctx);renderStudies(ctx);ctx.rxStatus.textContent=['42P01','PGRST205','PGRST202'].includes(e.code)?'La revisión asistida está preparada, pero su guardado privado aún no está activado.':'No se pudieron verificar las revisiones radiográficas; no se muestran hasta recuperar su estado.';}}
 }
 function toothDialog(ctx,tooth){
  if(!ctx.ready||ctx.busy)return;
  const old=ctx.doc.teeth[tooth]||{observation:'',action:'',status:'pending'},d=dialog(ctx,'Pieza '+tooth);d.classList.add('dr-tooth-dialog');
  const findings=findingSnapshot(ctx,tooth),findingSection=n('section','dr-finding-summary');findingSection.append(n('strong','','Hallazgos por cara'));
  if(findings.length)for(const finding of findings){const item=n('article','dr-finding-row');item.dataset.tone=M.findingTone?.(finding)||'condition';item.append(n('span','dr-finding-surface',finding.surface==='whole'?'P':finding.surface),n('div','',null),n('small','',finding.draft?'Borrador':'Registrado'));item.children[1].append(n('strong','',finding.condition),n('p','',M.surfaceLabel?.(finding.surface,tooth)||finding.surface));findingSection.append(item);}
  else findingSection.append(n('p','dr-help','Todavía no hay hallazgos estructurados en esta pieza. Selecciona una cara desde el odontograma.'));
  d.append(findingSection);
  photoNotes(ctx,tooth).forEach(entry=>d.append(photoCard(ctx,entry,()=>d.close())));
  radiographNotes(ctx,tooth).forEach(entry=>d.append(radiographCard(ctx,entry,()=>d.close())));
  const observation=input('Observación del dentista',old.observation,2000),action=input('Acción propuesta',old.action,2000);
  const state=n('select');state.setAttribute('aria-label','Estado');[['pending','Pendiente'],['following','En seguimiento'],['done','Realizado']].forEach(([v,t])=>state.add(new Option(t,v)));state.value=old.status;
  observation.e.readOnly=!ctx.canWrite;action.e.readOnly=!ctx.canWrite;state.disabled=!ctx.canWrite;
  const legacy=n('details','dr-legacy-editor'),legacySummary=n('summary','','Notas anteriores y seguimiento');legacy.append(legacySummary,observation.box,action.box,state,n('p','dr-help',ctx.canWrite?'Estas notas se conservan separadas de los hallazgos por cara.':'Modo consulta · tu rol no permite modificar observaciones clínicas.'));d.append(legacy);
  d.append(button('Volver',()=>d.close()));
  if(ctx.canWrite){const applyLegacy=button('Actualizar notas',()=>{if(!current(ctx))return;ctx.doc.teeth[tooth]={observation:observation.e.value,action:action.e.value,status:state.value};dirty(ctx);renderTeeth(ctx);d.close();});legacy.append(applyLegacy);}
  d.showModal();d.querySelector('button')?.focus();
 }
 function renderTeeth(ctx){
  ctx.map.replaceChildren();
  const svgNode=(tag,attrs)=>{const e=document.createElementNS('http://www.w3.org/2000/svg',tag);Object.entries(attrs).forEach(([k,v])=>e.setAttribute(k,v));return e;};
  const arch=svgNode('svg',{viewBox:'0 0 520 760',class:'dr-arch-base','aria-hidden':'true'});
  const curve='M125 348 C110 269 111 178 142 121 C166 76 206 62 260 62 C314 62 354 76 378 121 C409 178 410 269 395 348';
  arch.append(svgNode('path',{d:curve}),svgNode('path',{d:curve,transform:'translate(0 760) scale(1 -1)'}));ctx.map.append(arch);
  ctx.map.append(n('span','dr-arch-label dr-upper','Arcada superior'),n('span','dr-arch-label dr-lower','Arcada inferior'));
  // Original schematic occlusal silhouettes; positions are presentation only.
  const positions=[[235,64,-5,42,40],[191,74,-20,36,38],[156,100,-38,37,42],[133,141,-65,40,43],[123,187,-80,42,45],[120,240,-88,50,51],[121,296,-90,49,49],[125,348,-92,45,47]];
  const shapes={
   incisor:['M12 9 Q30 4 48 9 Q53 13 50 26 L45 47 Q42 53 30 54 Q18 53 15 47 L10 26 Q7 13 12 9Z','M15 17 Q30 12 45 17 M19 42 Q30 48 41 42'],
   canine:['M30 5 Q39 7 47 17 Q53 27 47 43 Q42 54 30 56 Q18 54 13 43 Q7 27 13 17 Q21 7 30 5Z','M18 22 L30 13 L42 22 M19 43 Q30 49 41 43'],
   premolar:['M16 7 Q24 4 30 8 Q39 3 46 11 Q54 20 50 32 Q53 44 43 51 Q35 57 28 52 Q17 56 11 44 Q5 32 10 20 Q9 12 16 7Z','M17 18 Q25 12 30 20 Q37 12 44 20 M17 41 Q24 48 30 40 Q36 48 43 39'],
   molar:['M12 8 Q22 3 30 8 Q40 3 49 12 Q55 19 51 30 Q56 40 48 49 Q40 57 30 52 Q20 57 11 49 Q4 41 8 30 Q3 18 12 8Z','M16 17 Q23 12 29 19 L35 15 Q42 12 46 21 M14 39 Q20 47 28 41 L34 45 Q42 48 46 39 M12 29 L19 30 M42 30 L49 28']
  };
  for(const [row,ids] of [[0,M.upper],[1,M.lower]])ids.forEach((id,i)=>{
   const unit=id%10,[px,py,angle,w,h]=positions[unit-1],left=i<8,x=left?px:520-px,y=row?760-py:py;
   const kind=unit<3?'incisor':unit===3?'canine':unit<6?'premolar':'molar';
    const note=ctx.doc.teeth[id],findings=activeFindings(ctx,String(id)),reviewed=photoNotes(ctx,String(id)).length,rxReviewed=radiographNotes(ctx,String(id)).length,b=button('',()=>toothDialog(ctx,String(id)));
    b.className='dr-tooth'+(findings.length?' dr-structured':note?' dr-noted dr-'+note.status:rxReviewed?' dr-rx-reviewed':reviewed?' dr-photo-reviewed':'');b.style.left=x/5.2+'%';b.style.top=y/7.6+'%';b.style.width=w/5.2+'%';b.style.height=h/7.6+'%';
   const crown=svgNode('svg',{viewBox:'0 0 60 60','aria-hidden':'true',class:'dr-crown'});
   crown.style.transform='rotate('+((left?angle:-angle)*(row?-1:1)+(row?180:0))+'deg) scale(1.15)';
   crown.append(svgNode('path',{d:shapes[kind][0],class:'dr-enamel'}),svgNode('path',{d:shapes[kind][1],class:'dr-fissure'}));
    b.append(crown,n('span','dr-tooth-number',String(id)));if(findings.length)b.append(n('span','dr-finding-count',String(findings.length)));b.dataset.toothKind=kind;
    b.setAttribute('aria-label','Diente '+id+(findings.length?' · '+findings.map(item=>M.findingLabel?.(item)||item.condition).join(' · '):note||reviewed||rxReviewed?' · con observación':' · sin observaciones'));b.disabled=!ctx.ready;
   ctx.map.append(b);
  });
  const legend=n('div','dr-map-legend');[['plain','Sin anotación'],['pending','Pendiente'],['following','En seguimiento'],['done','Realizado']].forEach(([state,label])=>{const item=n('span','dr-key dr-key-'+state,label);legend.append(item);});
  if((ctx.photoReviews||[]).some(r=>r.document.items.some(i=>i.state==='confirmed')))legend.append(n('span','dr-key dr-key-photo-reviewed','Observación fotográfica confirmada'));
  if((ctx.rxReviews||[]).some(r=>r.document.items.some(i=>i.state==='confirmed')))legend.append(n('span','dr-key dr-key-rx-reviewed','Revisión radiográfica confirmada'));
  ctx.map.append(legend);
  ctx.notes.replaceChildren();
  for(const [id,note] of Object.entries(ctx.doc.teeth)){
   const item=n('article','dr-note');item.append(button('Diente '+id,()=>toothDialog(ctx,id)),n('p','',note.observation||'Sin observación escrita'),n('p','',note.action||'Sin acción propuesta'),n('small','',{'pending':'Pendiente','following':'En seguimiento','done':'Realizado'}[note.status]));ctx.notes.append(item);
  }
   for(const finding of M.activeFindings?.(ctx.doc)||[]){const item=n('article','dr-note dr-structured-note');item.append(button('Pieza '+finding.tooth,()=>toothDialog(ctx,finding.tooth)),n('p','',M.surfaceLabel?.(finding.surface,finding.tooth)+' · '+finding.condition),n('small','',finding.state==='following'?'En seguimiento':'Hallazgo profesional'));ctx.notes.append(item);}
  for(const tooth of M.allTeeth)photoNotes(ctx,tooth).forEach(entry=>ctx.notes.append(photoCard(ctx,entry)));
  for(const tooth of M.allTeeth)radiographNotes(ctx,tooth).forEach(entry=>ctx.notes.append(radiographCard(ctx,entry)));
 }
 async function imageBlob(ctx,study){
  let blob=ctx.files.get(study.id);
  if(!blob){await guard(ctx,'read');blob=await checked(sb.storage.from(bucket).download(study.asset.path));}
  if(!(blob instanceof Blob)||blob.size!==study.asset.bytes||await M.hash(await blob.arrayBuffer())!==study.asset.sha256)throw new Error('Imagen no verificada');
  if(!current(ctx))throw new Error('La sesión cambió');return blob;
 }
 async function imageUrl(ctx,study){const blob=await imageBlob(ctx,study),url=URL.createObjectURL(blob);ctx.urls.push(url);return {blob,url};
 }
 function markDialog(ctx,study,mark,refresh){
  if(!ctx.canWrite)return;
  const d=dialog(ctx,'Registrar señal clínica'),note=input('Valoración profesional',mark.note,2000);d.classList.add('dr-mark-dialog');note.e.required=true;note.e.placeholder='Describe únicamente lo observado en esta imagen.';
  const tooth=n('select');tooth.setAttribute('aria-label','Diente relacionado');tooth.add(new Option('Observación general',''));M.teeth.forEach(t=>tooth.add(new Option('Diente '+t,t)));{const group=document.createElement('optgroup');group.label='Dientes temporales';M.primaryTeeth.forEach(t=>group.append(new Option('Diente '+t+' (temporal)',t)));tooth.append(group);}tooth.value=mark.tooth;
  const toothField=n('label','dr-field','Pieza relacionada');toothField.append(tooth);const actions=n('div','dr-dialog-actions');
  actions.append(button('Cancelar',()=>d.close()),button('Agregar al borrador',()=>{
   if(!current(ctx)||!note.e.reportValidity())return;
   const next={...mark,note:note.e.value.trim(),tooth:tooth.value};
   const index=study.marks.findIndex(m=>m.id===mark.id);if(index<0){if(study.marks.length>=50)return;study.marks.push(next);}else study.marks[index]=next;
   dirty(ctx);refresh();d.close();
  }));actions.lastChild.classList.add('dr-primary');d.append(n('p','dr-help','La ubicación proviene del punto marcado en la imagen.'),toothField,note.box,actions);d.showModal();note.e.focus();
 }
 function refreshStudyState(ctx,text){
  renderTeeth(ctx);renderStudies(ctx);message(ctx,text);dispatchEvent(new CustomEvent('smyl:dental-context-updated',{detail:{tenant:ctx.tenant,patient:ctx.patient}}));
 }
 function archiveStudyDialog(ctx,study,onDone){
  if(!ctx.canWrite||ctx.archiveAvailable===false||archived(ctx,study.id))return;
  const d=dialog(ctx,'Retirar evidencia'),review=(ctx.rxReviews||[]).find(row=>row.study_id===study.id),items=review?.document?.items||[],duplicates=duplicateCounts(ctx).get(study.asset?.sha256)||1,reason=n('select'),reasonField=n('label','dr-field','Motivo'),note=input('Nota opcional','',500,'textarea'),actions=n('div','dr-dialog-actions'),feedback=n('p','dr-action-feedback');
  [['duplicate','Archivo duplicado'],['wrong_patient','Paciente incorrecto'],['poor_quality','Calidad insuficiente'],['upload_error','Carga equivocada'],['other','Otro motivo']].forEach(([value,label])=>reason.add(new Option(label,value)));reason.value=duplicates>1?'duplicate':'other';reasonField.append(reason);
  const warning=n('div','dr-archive-explainer');warning.append(n('strong','','El original no se borrará'),n('p','',items.length?'Este estudio tiene '+items.length+' hallazgo'+(items.length===1?'':'s')+' asociado'+(items.length===1?'':'s')+'. Se ocultará del odontograma y de la cola activa, pero conservará su revisión y trazabilidad.':'Se ocultará del odontograma y de la cola activa. Podrás restaurarlo desde Evidencia archivada.'));
  if(duplicates>1)warning.append(n('span','dr-duplicate-confirm','SMYL detectó '+duplicates+' copias idénticas activas.'));
  const cancel=button('Cancelar',()=>d.close()),submit=button('Retirar del expediente activo',async()=>{if(!current(ctx)||ctx.busy)return;submit.disabled=true;feedback.textContent='Retirando evidencia…';try{await guard(ctx,'write');const row=await checked(sb.rpc('smyl_archive_dental_study',{p_patient_id:ctx.patient,p_study_id:study.id,p_reason:reason.value,p_note:note.e.value.trim()}));if(!current(ctx)||row?.study_id!==study.id||row?.status!=='archived')throw new Error('Respuesta no confirmada');ctx.archivedStudies.set(study.id,row);d.close();onDone?.();refreshStudyState(ctx,'Evidencia retirada de la vista activa. El original y su historial permanecen protegidos.');}catch(e){feedback.textContent=errorText(e);submit.disabled=false;}});submit.classList.add('dr-danger');actions.append(cancel,submit);feedback.setAttribute('role','status');d.append(warning,reasonField,note.box,feedback,actions);d.showModal();reason.focus();
 }
 async function restoreStudy(ctx,studyId){
  if(!ctx.canWrite||ctx.archiveAvailable===false||ctx.busy||!archived(ctx,studyId))return;
  ctx.busy=true;applyAccess(ctx);message(ctx,'Restaurando evidencia…');try{await guard(ctx,'write');const row=await checked(sb.rpc('smyl_restore_dental_study',{p_patient_id:ctx.patient,p_study_id:studyId}));if(!current(ctx)||row?.study_id!==studyId||row?.status!=='active')throw new Error('Respuesta no confirmada');ctx.archivedStudies.delete(studyId);refreshStudyState(ctx,'Evidencia restaurada en el odontograma y la cola activa.');}catch(e){if(current(ctx))message(ctx,errorText(e));}finally{ctx.busy=false;if(current(ctx))applyAccess(ctx);}
 }
 async function viewStudy(ctx,study){
   const reviewRecord=(ctx.rxReviews||[]).find(row=>row.study_id===study.id),reviewItems=reviewRecord?.document?.items||[],reviewUnusable=reviewRecord?.document?.analysis?.report?.quality==='unusable',reviewStatus=reviewUnusable?'Pendiente profesional':reviewItems.length?(reviewItems.some(item=>item.state==='pending')?'En revisión':'Revisada'):(study.marks?.length?'Borrador profesional':'Sin revisar');
   const d=dialog(ctx,study.label||types[study.type]),title=d.querySelector('h2'),header=n('header','dr-viewer-header'),identity=n('div'),headerActions=n('div','dr-viewer-header-actions'),loading=n('div','dr-viewer-loading'),closeButton=button('Volver al expediente',()=>d.close()),statusChip=n('span','dr-review-status',reviewStatus);let archiveButton=null;d.classList.add('dr-radiograph-dialog');statusChip.dataset.state=reviewStatus==='Revisada'?'reviewed':reviewStatus==='En revisión'||reviewStatus==='Borrador manual'||reviewStatus==='Pendiente manual'?'draft':'new';identity.append(n('span','dr-viewer-eyebrow','SMYL · RADIOGRAFÍA'),title,n('span','dr-viewer-meta',types[study.type]+(study.date?' · '+study.date:'')),statusChip);if(ctx.canWrite&&ctx.archiveAvailable!==false){archiveButton=button('Retirar evidencia',()=>archiveStudyDialog(ctx,study,()=>d.close()));archiveButton.classList.add('dr-viewer-archive');}headerActions.append(closeButton);header.append(identity,headerActions);loading.style.width='min(720px,100%)';loading.innerHTML=window.SmylSkeleton?'<div class="sk-region" role="status" aria-live="polite"><span class="sk-sr">Cargando imagen privada</span><span class="sk" aria-hidden="true" style="aspect-ratio:4/3;border-radius:12px"></span></div>':'Cargando imagen privada…';d.replaceChildren(header,loading);d.showModal();
  let url,blob;
  d.addEventListener('close',()=>{if(url){URL.revokeObjectURL(url);ctx.urls=ctx.urls.filter(u=>u!==url);}ctx.dialogs=ctx.dialogs.filter(item=>item!==d);d.remove();},{once:true});
  try{
   const image=await imageUrl(ctx,study);url=image.url;blob=image.blob;if(!current(ctx)||!d.open){URL.revokeObjectURL(url);return;}loading.remove();
   const workspace=n('div','dr-reading-workspace'),viewer=n('section','dr-viewer-pane'),panel=n('aside','dr-signal-pane'),tools=n('div','dr-tools'),zoom=n('input'),contrast=n('input'),brightness=n('input');
   Object.assign(zoom,{type:'range',min:1,max:3,step:.25,value:1});zoom.setAttribute('aria-label','Ampliar radiografía');Object.assign(contrast,{type:'range',min:60,max:180,step:5,value:100});contrast.setAttribute('aria-label','Contraste');Object.assign(brightness,{type:'range',min:60,max:160,step:5,value:100});brightness.setAttribute('aria-label','Brillo');
   const viewport=n('div','dr-viewport'),stage=n('div','dr-image-stage'),img=n('img'),marks=n('div','dr-marks'),list=n('div','dr-mark-list'),emptyMarks=n('div','dr-panel-empty'),mode=n('div','dr-placement-mode'),panelHead=n('header','dr-signal-head'),panelCount=n('span','dr-signal-count'),notes=input('Nota general del estudio',study.notes,4000),reviewBody=n('div','dr-review-body'),aiSupport=n('section','dr-ai-support'),notesDetails=n('details','dr-study-notes');let adding=false,selected=null,inverted=false;
   img.src=url;img.alt='Radiografía original · '+(study.label||types[study.type]);stage.append(img,marks);viewport.append(stage);panelHead.append(n('div','',null),panelCount);panelHead.firstChild.append(n('span','dr-viewer-eyebrow','REVISIÓN DEL ESTUDIO'),n('h3','','Revisión clínica'),n('p','','Registra tus observaciones y usa MILA sólo cuando necesites una segunda lectura.'));
   emptyMarks.append(n('span','dr-panel-empty-icon','＋'),n('strong','','Aún no hay observaciones clínicas'),n('p','','Revisa la imagen y marca una región para documentar tu valoración profesional.'));
   const zoomValue=n('output','dr-tool-value','100%'),contrastValue=n('output','dr-tool-value','100'),brightnessValue=n('output','dr-tool-value','100');
   const updateValues=()=>{zoomValue.textContent=Math.round(Number(zoom.value)*100)+'%';contrastValue.textContent=contrast.value;brightnessValue.textContent=brightness.value;};
   const applyView=()=>{stage.style.width=Number(zoom.value)*100+'%';img.style.filter='brightness('+brightness.value+'%) contrast('+contrast.value+'%) invert('+(inverted?1:0)+')';updateValues();},navigation=viewportNavigation(viewport,stage,{getZoom:()=>zoom.value,setZoom:value=>{zoom.value=value;},apply:applyView,blocked:()=>adding});zoom.oninput=()=>navigation.zoomAt(zoom.value);contrast.oninput=applyView;brightness.oninput=applyView;
   const control=(label,input,value)=>{const box=n('label','dr-tool-range'),head=n('span','dr-tool-label');head.append(n('span','',label),value);box.append(head,input);return box;};
   const zoomGroup=n('div','dr-zoom-group'),zoomOut=button('−',()=>navigation.zoomAt(Number(zoom.value)-.25)),zoomIn=button('+',()=>navigation.zoomAt(Number(zoom.value)+.25));zoomOut.setAttribute('aria-label','Alejar radiografía');zoomIn.setAttribute('aria-label','Ampliar radiografía');zoomGroup.append(zoomOut,zoomValue,zoomIn);
   const invert=button('Invertir',()=>{inverted=!inverted;invert.setAttribute('aria-pressed',String(inverted));applyView();});invert.setAttribute('aria-pressed','false');const reset=button('Restablecer',()=>{contrast.value=100;brightness.value=100;inverted=false;invert.setAttribute('aria-pressed','false');navigation.reset();applyView();});
   const addButton=button('Marcar región',()=>{if(!ctx.canWrite)return;adding=!adding;selected=null;refresh();});addButton.classList.add('dr-primary');addButton.hidden=!ctx.canWrite;
   const panelToggle=button('Ampliar imagen',()=>{const collapsed=workspace.classList.toggle('is-panel-collapsed');panelToggle.textContent=collapsed?'Mostrar revisión':'Ampliar imagen';panelToggle.setAttribute('aria-expanded',String(!collapsed));});panelToggle.classList.add('dr-panel-toggle');panelToggle.setAttribute('aria-controls','dr-review-panel');panelToggle.setAttribute('aria-expanded','true');panel.id='dr-review-panel';
   const adjustments=n('details','dr-image-adjustments'),adjustmentSummary=n('summary','','Ajustes de imagen'),adjustmentBody=n('div','dr-image-adjustment-popover');adjustmentSummary.setAttribute('aria-label','Abrir ajustes de imagen');adjustmentBody.append(control('Contraste',contrast,contrastValue),control('Brillo',brightness,brightnessValue),invert,reset);adjustments.append(adjustmentSummary,adjustmentBody);
   tools.append(zoomGroup,adjustments,addButton,panelToggle);updateValues();
   function refresh(){marks.replaceChildren();list.replaceChildren();study.marks.forEach((m,i)=>{
    const b=button(String(i+1),()=>{selected=m.id;adding=false;refresh();});b.className='dr-mark'+(selected===m.id?' is-selected':'');b.style.left=m.x*100+'%';b.style.top=m.y*100+'%';b.setAttribute('aria-label','Anotación manual '+(i+1)+(m.tooth?' · diente '+m.tooth:''));b.setAttribute('aria-pressed',String(selected===m.id));marks.append(b);
    const item=n('article','dr-note dr-signal-card'+(selected===m.id?' is-selected':'')),head=n('button','dr-signal-card-head');head.type='button';head.append(n('span','dr-signal-number',String(i+1)),n('span','',null));head.lastChild.append(n('strong','',m.tooth?'Pieza FDI '+m.tooth:'Región general'),n('small','','Observación profesional'));head.onclick=()=>{selected=m.id;adding=false;refresh();};item.append(head,n('p','',m.note||'Pendiente de describir'));
    if(selected===m.id&&ctx.canWrite){const actions=n('div','dr-signal-actions');actions.append(button('Editar observación',()=>markDialog(ctx,study,m,refresh)),button('Quitar del borrador',()=>{study.marks=study.marks.filter(x=>x.id!==m.id);selected=null;dirty(ctx);refresh();}));item.append(actions);}list.append(item);
   });if(!study.marks.length)list.append(emptyMarks);panelCount.textContent=study.marks.length+' '+(study.marks.length===1?'observación':'observaciones');addButton.textContent=adding?'Cancelar marca':'Marcar región';addButton.setAttribute('aria-pressed',String(adding));statusChip.textContent=study.marks.length?(ctx.dirty?'Borrador sin guardar':'Borrador profesional'):(reviewRecord?reviewStatus:'Sin revisar');statusChip.dataset.state=study.marks.length?'draft':reviewStatus==='Revisada'?'reviewed':reviewStatus==='En revisión'||reviewStatus==='Pendiente profesional'?'draft':'new';saveView.disabled=!ctx.dirty||ctx.busy;saveView.textContent=ctx.dirty?'Guardar cambios':'Guardado';footerTitle.textContent=ctx.dirty?'Cambios sin guardar':ctx.canWrite?'Revisión al día':'Modo consulta';footerMeta.textContent=ctx.dirty?'Guarda el borrador para conservar las observaciones.':ctx.canWrite?'No hay cambios pendientes.':'Tu rol permite revisar, no modificar.';mode.replaceChildren();if(adding){mode.append(n('strong','','Marca una región'),n('span','','Toca el punto que deseas documentar en la imagen.'));mode.hidden=false;}else mode.hidden=true;}
   img.onclick=e=>{if(!ctx.canWrite||!adding)return;const r=img.getBoundingClientRect();adding=false;markDialog(ctx,study,{id:crypto.randomUUID(),x:Math.max(0,Math.min(1,(e.clientX-r.left)/r.width)),y:Math.max(0,Math.min(1,(e.clientY-r.top)/r.height)),tooth:'',note:''},refresh);};
   const actionFeedback=n('p','dr-action-feedback');actionFeedback.setAttribute('role','status');const actionMessage=(text,kind='')=>{actionFeedback.className='dr-action-feedback '+kind;actionFeedback.textContent=text;};
   const assisted=button('Buscar sugerencias con MILA',async()=>{if(!current(ctx)||!ctx.ready){actionMessage('Vuelve a abrir el estudio desde la ficha del paciente.','is-error');return;}if(!ctx.canWrite||!ctx.canApprove){actionMessage('Tu rol necesita permisos para editar y aprobar revisiones clínicas asistidas.','is-error');return;}if(ctx.files.has(study.id)||ctx.dirty){actionMessage('Guarda primero el expediente. Después vuelve a abrir esta radiografía para solicitar sugerencias de MILA.','is-warning');message(ctx,'Guarda primero la radiografía y cualquier cambio pendiente.');return;}try{await guard(ctx,'write');await guard(ctx,'approve');}catch(e){actionMessage(errorText(e),'is-error');return;}if(typeof window.SmylRadiographReview?.open!=='function'){actionMessage('Las sugerencias de MILA no terminaron de cargar. Actualiza SMYL y vuelve a intentarlo.','is-error');return;}actionMessage('Preparando sugerencias privadas…');d.close();try{window.SmylRadiographReview.open({study,blob,tenant:ctx.tenant,patient:ctx.patient,current:()=>current(ctx)&&ctx.ready&&!ctx.dirty&&ctx.canWrite&&ctx.canApprove});}catch(_){message(ctx,'No se pudieron abrir las sugerencias de MILA. Actualiza SMYL y vuelve a intentarlo.');}});
   assisted.classList.add('dr-assisted-action');assisted.hidden=!(ctx.canWrite&&ctx.canApprove);
   // Revisión por pieza v2 (plan radiográfico, Etapa 4): sólo aparece si la clínica tiene la bandera qc_v2 y permiso clínico. El servidor vuelve a verificar todo.
   const perPiece=button('Revisión por pieza (v2)',async()=>{if(!current(ctx)||!ctx.ready){actionMessage('Vuelve a abrir el estudio desde la ficha del paciente.','is-error');return;}if(!ctx.canWrite||!ctx.canApprove){actionMessage('Tu rol necesita permisos para editar y aprobar revisiones clínicas asistidas.','is-error');return;}if(ctx.files.has(study.id)||ctx.dirty){actionMessage('Guarda primero el expediente. Después vuelve a abrir esta radiografía para la revisión por pieza.','is-warning');return;}try{await guard(ctx,'write');await guard(ctx,'approve');}catch(e){actionMessage(errorText(e),'is-error');return;}if(typeof window.SmylRadiographReviewV2?.open!=='function'){actionMessage('La revisión por pieza no terminó de cargar. Actualiza SMYL y vuelve a intentarlo.','is-error');return;}actionMessage('Abriendo revisión por pieza…');d.close();try{window.SmylRadiographReviewV2.open({study,blob,tenant:ctx.tenant,patient:ctx.patient,current:()=>current(ctx)&&ctx.ready&&!ctx.dirty&&ctx.canWrite&&ctx.canApprove,client:window.sb});}catch(_){message(ctx,'No se pudo abrir la revisión por pieza. Actualiza SMYL y vuelve a intentarlo.');}});
   perPiece.classList.add('dr-assisted-action','dr-assisted-v2');perPiece.hidden=true;
   try{window.SmylRadiographReviewV2?.available?.(window.sb).then(ok=>{perPiece.hidden=!(ctx.canWrite&&ctx.canApprove&&ok);}).catch(()=>{});}catch(_){}
   notes.e.readOnly=!ctx.canWrite;if(ctx.canWrite)notes.e.oninput=()=>{study.notes=notes.e.value;dirty(ctx);refresh();};const safety=n('div','dr-viewer-safety');safety.append(n('strong','','Original protegido'),n('span','','Arrastra para recorrer · pellizca con dos dedos para ampliar.'));
   const aiCopy=n('div','dr-ai-support-copy');aiCopy.append(n('span','dr-ai-support-icon','✦'),n('div','',null));aiCopy.lastChild.append(n('span','dr-ai-support-label','APOYO OPCIONAL'),n('strong','','Sugerencias de MILA'),n('p','','Solicita una segunda lectura cuando la necesites. Tú decides qué confirmar, editar o descartar.'));aiSupport.append(aiCopy,assisted,perPiece,actionFeedback,n('p','dr-help','MILA no sustituye tu revisión ni incorpora observaciones sin aprobación profesional.'));const notesSummary=n('summary','',null);notesSummary.append(n('span','','Nota general del estudio'),n('small','','Opcional'));notesDetails.append(notesSummary,notes.box,n('p','dr-help','Úsala sólo para contexto general. Cada observación conserva su propia descripción.'));reviewBody.append(list,aiSupport,notesDetails);
   const footer=n('footer','dr-viewer-footer'),footerState=n('div','dr-footer-state'),footerTitle=n('strong','',ctx.canWrite?'Revisión al día':'Modo consulta'),footerMeta=n('span','',ctx.canWrite?'No hay cambios pendientes.':'Tu rol permite revisar, no modificar.'),footerActions=n('div','dr-viewer-footer-actions'),saveView=button('Guardar cambios',async()=>{if(!ctx.dirty||ctx.busy)return;saveView.disabled=true;saveView.textContent='Guardando…';await save(ctx);if(!ctx.dirty){d.close();return;}saveView.disabled=false;saveView.textContent='Guardar cambios';});saveView.classList.add('dr-primary');saveView.hidden=!ctx.canWrite;saveView.disabled=!ctx.dirty;if(archiveButton){archiveButton.classList.add('dr-danger-action');footerActions.append(archiveButton);}footerActions.append(saveView);footerState.append(footerTitle,footerMeta);footer.append(footerState,footerActions);
   const restoreView=()=>navigation.restore(.5,.5);if(img.complete)restoreView();else img.addEventListener('load',restoreView,{once:true});viewer.append(tools,mode,viewport,safety);panel.append(panelHead,reviewBody);workspace.append(viewer,panel);d.append(workspace,footer);refresh();
  }catch(e){loading.textContent=errorText(e);}
 }
 function renderStudies(ctx){
  ctx.studies.replaceChildren();const studies=activeStudies(ctx),duplicates=duplicateCounts(ctx);
  if(!studies.length)ctx.studies.append(n('p','dr-help','Todavía no hay radiografías activas en esta ficha.'));
  studies.forEach(s=>{
   const review=(ctx.rxReviews||[]).find(r=>r.study_id===s.id),items=review?.document.items||[],unusable=review?.document?.analysis?.report?.quality==='unusable',summary=review?(unusable?'Sin evaluación de IA · revisión manual pendiente':items.filter(i=>i.state==='confirmed').length+' confirmadas · '+items.filter(i=>i.state==='pending').length+' por revisar'):'',card=n('article','dr-study'),meta=n('div','dr-study-meta'),actions=n('div','dr-study-actions');
   card.dataset.studyId=s.id;
   card.append(n('h4','',s.label||types[s.type]),n('p','',types[s.type]+(s.date?' · '+s.date:'')));
   if((duplicates.get(s.asset?.sha256)||0)>1)meta.append(n('span','dr-study-duplicate','Posible duplicado exacto'));
   const pendingUpload=ctx.files.has(s.id);
   meta.append(n('small','',pendingUpload?'Pendiente de guardar':summary||'Original privado'));
   const openStudy=button(pendingUpload&&ctx.canWrite?'Añadir notas':ctx.canWrite?'Abrir archivo':'Ver archivo',()=>viewStudy(ctx,s));
   if(pendingUpload)openStudy.classList.add('dr-intake-notes');
   actions.append(openStudy);
   if(ctx.canWrite){
    const remove=button(pendingUpload?'Descartar carga':'Retirar',()=>{
     if(pendingUpload){
      ctx.doc.studies=ctx.doc.studies.filter(item=>item.id!==s.id);ctx.files.delete(s.id);ctx.dirty=!SmylCaseModel.same(ctx.doc,ctx.savedDoc);applyAccess(ctx);message(ctx,ctx.dirty?'Cambios sin guardar · pulsa Guardar observaciones.':'Carga descartada. El expediente no cambió.');renderStudies(ctx);
      dispatchEvent(new CustomEvent('smyl:dental-study-preparation-cancelled',{detail:{tenant:ctx.tenant,patient:ctx.patient,studyId:s.id}}));
     }else archiveStudyDialog(ctx,s);
    });
    remove.classList.add('dr-secondary-danger');if(pendingUpload)remove.classList.add('dr-intake-discard');actions.append(remove);
   }
   card.append(meta,actions);ctx.studies.append(card);
  });
  const archivedItems=(ctx.doc.studies||[]).filter(study=>archived(ctx,study.id));if(archivedItems.length){const history=n('details','dr-archived-studies'),summary=n('summary','','Evidencia archivada ('+archivedItems.length+')'),list=n('div','dr-archived-list');archivedItems.forEach(study=>{const row=n('article','dr-archived-study'),data=ctx.archivedStudies.get(study.id);row.append(n('div','',null),button('Restaurar',()=>restoreStudy(ctx,study.id)));row.firstChild.append(n('strong','',study.label||types[study.type]),n('span','',(types[study.type]||'Radiografía')+' · '+({duplicate:'Duplicado',wrong_patient:'Paciente incorrecto',poor_quality:'Calidad insuficiente',upload_error:'Carga equivocada',other:'Otro motivo'}[data?.reason]||'Retirada')));list.append(row);});history.append(summary,list);ctx.studies.append(history);}
 }
 async function addFile(ctx,file){
  if(!file||!ctx.canWrite||ctx.busy||!ctx.ready)return;
  if(ctx.doc.studies.length>=M.limits.studies){
   // Antes se ignoraba en silencio. Las originales no se quitan del expediente (archivadas incluidas).
   message(ctx,'Este expediente llegó al máximo de '+M.limits.studies+' radiografías (las archivadas también cuentan). No se agregó la imagen; avisa a soporte para ampliar el archivo.');
   if(ctx.file)ctx.file.value='';
   dispatchEvent(new CustomEvent('smyl:dental-study-preparation-failed',{detail:{tenant:ctx.tenant,patient:ctx.patient,reason:'limit'}}));
   return;
  }
  let duplicateId='';ctx.busy=true;ctx.form.disabled=true;message(ctx,'Preparando imagen sin modificar el original…');
  try{
   await guard(ctx,'write');
   if(!['image/jpeg','image/png'].includes(file.type)||file.size<16||file.size>20971520)throw new Error('Usa una imagen JPG o PNG de hasta 20 MB. DICOM y PDF aún no están disponibles.');
   const sha256=await M.hash(await file.arrayBuffer()),duplicate=activeDuplicate(ctx,sha256);
   if(duplicate){duplicateId=duplicate.id;message(ctx,'Esta radiografía ya está registrada. No se creó otra copia; puedes abrir la existente en la lista.');dispatchEvent(new CustomEvent('smyl:dental-study-preparation-failed',{detail:{tenant:ctx.tenant,patient:ctx.patient,reason:'duplicate'}}));return;}
   const id=crypto.randomUUID(),asset=await M.asset(file,ctx.tenant,ctx.patient,id);
   // Decode locally to reject malformed images; never transcode original bytes.
   const url=URL.createObjectURL(file);try{await new Promise((resolve,reject)=>{const img=new Image(),timer=setTimeout(()=>{img.src='';reject(new Error('Imagen no legible'));},15000);img.onload=()=>{clearTimeout(timer);img.naturalWidth*img.naturalHeight<=80000000?resolve():reject(new Error('Imagen demasiado grande'));};img.onerror=()=>{clearTimeout(timer);reject(new Error('Imagen no legible'));};img.src=url;});}finally{URL.revokeObjectURL(url);}
   if(!current(ctx))return;
   ctx.doc.studies.push({id,type:ctx.type.value,label:ctx.label.value.trim(),date:ctx.date.value,asset,notes:'',marks:[]});ctx.files.set(id,file);dirty(ctx);renderStudies(ctx);{const left=M.limits.studies-ctx.doc.studies.length;if(left<=5)message(ctx,left?'Radiografía lista para guardar. Quedan '+left+(left===1?' espacio':' espacios')+' para radiografías en este expediente.':'Radiografía lista para guardar. Era el último espacio para radiografías en este expediente.');}dispatchEvent(new CustomEvent('smyl:dental-study-prepared',{detail:{tenant:ctx.tenant,patient:ctx.patient,studyId:id}}));
  }catch(e){message(ctx,errorText(e));dispatchEvent(new CustomEvent('smyl:dental-study-preparation-failed',{detail:{tenant:ctx.tenant,patient:ctx.patient,reason:'invalid'}}));}finally{ctx.busy=false;if(current(ctx)){ctx.file.value='';applyAccess(ctx);if(duplicateId)focusStudy(ctx,duplicateId);}}
 }
 async function save(ctx){
  if(!ctx.ready||!ctx.canWrite||ctx.busy||!ctx.dirty)return false;ctx.busy=true;applyAccess(ctx);message(ctx,'Guardando observaciones e imágenes privadas…');
  try{
   await guard(ctx,'write');const doc=structuredClone(ctx.doc);if(!M.validate(doc,ctx.tenant,ctx.patient))throw new Error('Documento no válido');
   for(const s of doc.studies){const file=ctx.files.get(s.id);if(!file)continue;await guard(ctx,'write');
    try{await checked(sb.storage.from(bucket).upload(s.asset.path,file,{contentType:s.asset.mime,upsert:false}));}
    catch(e){try{await window.SmylSecureFiles.verify(sb,bucket,s.asset.path,file,s.asset.sha256);}catch(_){throw e;}continue;}
    await window.SmylSecureFiles.verify(sb,bucket,s.asset.path,file,s.asset.sha256);
   }
   await guard(ctx,'write');const row=await checked(sb.rpc('smyl_save_dental_record',{p_patient_id:ctx.patient,p_expected_revision:ctx.revision,p_document:doc}));
   if(!current(ctx))return;if(!row||row.patient_id!==ctx.patient||row.tenant_id!==ctx.tenant||!M.validate(row.document,ctx.tenant,ctx.patient)||!SmylCaseModel.same(row.document,doc))throw new Error('Respuesta no confirmada');
    ctx.revision=row.revision;ctx.updatedAt=row.updated_at||ctx.updatedAt;ctx.updatedBy=row.updated_by||ctx.updatedBy;ctx.doc=row.document;ctx.savedDoc=structuredClone(row.document);ctx.dirty=false;ctx.files.clear();renderStudies(ctx);message(ctx,'Observaciones guardadas · versión '+row.revision+'. No se ha aprobado ningún tratamiento.');dispatchEvent(new CustomEvent('smyl:dental-context-updated',{detail:{tenant:ctx.tenant,patient:ctx.patient,reason:'saved'}}));
   ctx.perioDirty=false;ctx.otherDentalChanges=false;
   return true;
  }catch(e){if(current(ctx)){if(e.code==='40001'){ctx.ready=false;ctx.perioConflict=true;}message(ctx,errorText(e));}return false;}
  finally{ctx.busy=false;if(current(ctx))applyAccess(ctx);}
 }
 async function mount(){
  const screen=document.getElementById('p-paciente-detalle'),layout=screen?.querySelector('.clinic-layout');
  if(!layout||screen.querySelector('.dr-record')||!window.pacienteActual?.id)return;
  dispose(active);
  const host=n('section','dr-record'),ctx={host,tenant:window.tenantId,patient:pacienteActual.id,actor:null,canRead:false,canWrite:false,canApprove:false,archiveAvailable:false,archivedStudies:new Map(),doc:M.empty(),savedDoc:M.empty(),revision:0,ready:false,busy:false,dirty:false,files:new Map(),urls:[],dialogs:[],rxReviews:[],photoReviews:[],evidenceIndex:new Map(),evidenceSources:[]};active=ctx;
  host.append(n('p','dr-eyebrow','EXPEDIENTE DEL PACIENTE'),n('h2','','Mapa dental y radiografías'));
  ctx.status=n('p','dr-status','Cargando…');ctx.status.setAttribute('role','status');host.append(ctx.status);
  const form=n('fieldset','dr-form');ctx.form=form;form.disabled=true;
  const details=n('details','dr-section');details.append(n('summary','','Mapa dental'));
  details.append(n('p','dr-help','Dentición permanente · numeración FDI. Toca un diente para registrar una observación. Sin marca no significa sano: significa sin anotación.'));
  const orientation=n('div','dr-orientation');orientation.append(n('span','','Derecha del paciente'),n('span','','Izquierda del paciente'));details.append(orientation);
  ctx.map=n('div','dr-map');ctx.notes=n('div','dr-notes');details.append(ctx.map,ctx.notes);form.append(details);
  ctx.photoStatus=n('p','dr-help');details.append(ctx.photoStatus);
  const picker=n('select');ctx.picker=picker;picker.setAttribute('aria-label','Seleccionar diente');picker.add(new Option('Seleccionar diente…',''));M.teeth.forEach(t=>picker.add(new Option('Diente '+t,t)));const primaryGroup=document.createElement('optgroup');primaryGroup.label='Dientes temporales';M.primaryTeeth.forEach(t=>primaryGroup.append(new Option('Diente '+t+' (temporal)',t)));picker.append(primaryGroup);picker.onchange=()=>{if(picker.value)toothDialog(ctx,picker.value);picker.value='';};details.insertBefore(picker,ctx.map);
  const rx=n('details','dr-section');rx.append(n('summary','','Radiografías'),n('p','dr-help','Originales JPG o PNG, hasta 20 MB por imagen. PDF, DICOM y estudios 3D no se admiten en esta versión. El envío a IA siempre requiere autorización explícita para cada estudio.'));
  const fields=n('div','dr-upload-fields'),type=n('select');type.setAttribute('aria-label','Tipo de radiografía');Object.entries(types).forEach(([v,t])=>type.add(new Option(t,v)));ctx.type=type;
  const typeField=n('label','dr-field dr-study-type');typeField.append(n('span','','Tipo de estudio'),type);
  const label=input('Nombre del estudio · opcional','',100,'input'),date=input('Fecha del estudio · opcional','',10,'input');date.e.type='date';ctx.label=label.e;ctx.date=date.e;
  const file=n('input');file.type='file';file.accept='image/png,image/jpeg';file.setAttribute('aria-label','Subir radiografía');file.onchange=()=>addFile(ctx,file.files[0]);ctx.file=file;
  const fileField=n('label','dr-file-field'),fileCopy=n('span','dr-file-copy');fileCopy.append(n('strong','','Archivo del estudio'),n('small','','JPG o PNG · máximo 20 MB'));fileField.append(fileCopy,file);
  fields.append(typeField,label.box,date.box,fileField);rx.append(fields);ctx.studies=n('div','dr-studies');rx.append(ctx.studies);
  const ai=n('aside','dr-ai');ai.append(n('strong','','Revisión asistida · bajo control del dentista'),n('p','','La IA puede sugerir zonas visibles para comprobar. Tú ubicas, corriges y confirmas cada observación; nunca se convierte automáticamente en diagnóstico ni se comparte con el paciente.'));ctx.rxStatus=n('p','dr-help','Comprobando disponibilidad del guardado privado…');ai.append(ctx.rxStatus);rx.append(ai);form.append(rx);
  ctx.save=button('Guardar observaciones',()=>save(ctx));ctx.save.classList.add('dr-primary');ctx.save.disabled=true;form.append(ctx.save);host.append(form);layout.before(host);
  const skel=(kind,o)=>window.SmylSkeleton?window.SmylSkeleton.node(kind,o):null,loadingMap=skel('media',{count:8,label:'Cargando el mapa dental'}),loadingStudies=skel('media',{count:3,label:'Cargando radiografías'}),clearLoading=()=>{loadingMap?.remove();loadingStudies?.remove();};if(loadingMap)ctx.map.append(loadingMap);if(loadingStudies)ctx.studies.append(loadingStudies);
  if(pacienteActual._local){ctx.loadState='restricted';clearLoading();message(ctx,'Este expediente local no permite consultar ni guardar radiografías clínicas.');dispatchEvent(new CustomEvent('smyl:dental-record-loaded',{detail:{tenant:ctx.tenant,patient:ctx.patient}}));return;}
  try{
   Object.assign(ctx,await clinicalCapabilities(ctx.tenant));
   if(!current(ctx))return;
   if(!ctx.canRead){ctx.loadState='restricted';clearLoading();message(ctx,'Tu rol no permite consultar el mapa dental ni las radiografías. Solicita acceso clínico al administrador.');dispatchEvent(new CustomEvent('smyl:dental-record-loaded',{detail:{tenant:ctx.tenant,patient:ctx.patient}}));return;}
   await guard(ctx,'read');const row=await checked(sb.from('smyl_dental_records').select('*').eq('tenant_id',ctx.tenant).eq('patient_id',ctx.patient).maybeSingle());
    if(!current(ctx))return;if(row){if(row.tenant_id!==ctx.tenant||row.patient_id!==ctx.patient||!M.validate(row.document,ctx.tenant,ctx.patient))throw new Error('Registro no válido');ctx.doc=row.document;ctx.revision=row.revision;ctx.updatedAt=row.updated_at||null;ctx.updatedBy=row.updated_by||null;}M.ensureFindings(ctx.doc);ctx.savedDoc=structuredClone(ctx.doc);
   ctx.ready=true;applyAccess(ctx);renderTeeth(ctx);renderStudies(ctx);message(ctx,ctx.canWrite?(row?'Observaciones guardadas · versión '+row.revision:'Sin anotaciones. No se guarda automáticamente.'):(row?'Modo consulta · versión '+row.revision:'Modo consulta · aún no hay anotaciones.'));
   loadStudyArchives(ctx);loadPhotoReviews(ctx);loadRadiographReviews(ctx);loadEvidenceSources(ctx);
   dispatchEvent(new CustomEvent('smyl:dental-record-loaded',{detail:{tenant:ctx.tenant,patient:ctx.patient}}));
  }catch(e){if(current(ctx)){ctx.loadState='error';clearLoading();message(ctx,errorText(e));dispatchEvent(new CustomEvent('smyl:dental-record-loaded',{detail:{tenant:ctx.tenant,patient:ctx.patient}}));}}
 }
 function init(){
  const screen=document.getElementById('p-paciente-detalle');if(!screen)return;
  addEventListener('smyl:photo-review-saved',e=>{if(active&&current(active)&&e.detail?.tenant===active.tenant&&e.detail?.patient===active.patient)loadPhotoReviews(active);});
  addEventListener('smyl:radiograph-review-saved',e=>{if(active&&current(active)&&e.detail?.tenant===active.tenant&&e.detail?.patient===active.patient)loadRadiographReviews(active);});
  ['smyl:clinical-photo-indexed','smyl:clinical-photo-analysis','smyl:clinical-photo-decision','smyl:clinical-photo-manual-finding'].forEach(name=>addEventListener(name,e=>{if(active&&current(active)&&(!e.detail?.tenant||e.detail.tenant===active.tenant)&&(!e.detail?.patient||e.detail.patient===active.patient))loadEvidenceSources(active,true);}));
  const prior=window.verPaciente;window.verPaciente=function(id){if(!mayLeave())return;return prior(id);};
  const logout=window.cerrarSesion;if(logout)window.cerrarSesion=function(...args){if(!mayLeave())return;return logout.apply(this,args);};
  const route=window.ir;window.ir=function(target){if(target!=='paciente-detalle'&&!mayLeave())return false;const result=route(target);if(result!==false&&target!=='paciente-detalle'){dispose(active);active=null;}return result;};
  addEventListener('beforeunload',e=>{if(active&&(active.dirty||active.busy)){e.preventDefault();e.returnValue='';}});
  sb.auth.onAuthStateChange?.((event,session)=>{if(active&&active.actor&&(!session?.user||session.user.id!==active.actor||session.user.is_anonymous)){const ctx=active;dispose(ctx);active=null;ctx.host.replaceChildren(n('p','','La sesión cambió. Abre nuevamente la ficha.'));}});
  new MutationObserver(mount).observe(screen,{childList:true,subtree:true});mount();
 }
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
