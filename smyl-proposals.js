/* Stage 4: professional proposal workspace; no automatic messaging or AI calls. */
(function(){
  'use strict';
  var M=SmylProposalModel,ctx=null,sequence=0,lineSequence=0,embed=null;
  var proposalSummaries=new Map(),proposalSummaryFreshness=new Map(),patientSummaryKeys=new Map(),summaryPrimeInflight=new Map();
  function n(tag,cls,text){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e;}
  function b(text,fn,cls){var e=n('button',cls||'btn btn-secondary',text);e.type='button';e.addEventListener('click',fn);return e;}
  function skel(kind,opts){return window.SmylSkeleton?window.SmylSkeleton.node(kind,opts):notice((opts&&opts.label)||'Cargando…');}
  function notice(text,error){var e=n('p','clinic-notice'+(error?' clinic-error':''),text);e.setAttribute('role',error?'alert':'status');return e;}
  function field(label,id,value,type){var wrap=n('div','clinic-field'),input=n(type==='textarea'?'textarea':'input'),lbl=n('label','',label);input.id=id;lbl.htmlFor=id;if(type&&type!=='textarea')input.type=type;input.value=value==null?'':value;wrap.append(lbl,input);return wrap;}
  async function checked(query){var res=await sbTimeout(query,30000);if(res.error)throw res.error;return res.data;}
  async function capabilities(tenant){if(window.miRolEquipo==='dueño')return {read:true,write:true,approve:true,followup:true,finance:true};var auth=await window.sb.auth.getUser(),actor=auth.data&&auth.data.user&&auth.data.user.id;if(!actor)return {read:false,write:false,approve:false,followup:false};var assignments=await checked(window.sb.from('smyl_member_roles').select('role_id').eq('tenant_id',tenant).eq('user_id',actor)),ids=(assignments||[]).map(function(x){return x.role_id;});if(!ids.length)return {read:false,write:false,approve:false,followup:false};var rows=await checked(window.sb.from('smyl_role_permissions').select('permission_key').eq('tenant_id',tenant).in('role_id',ids)),perms=new Set((rows||[]).map(function(x){return x.permission_key;}));return {read:perms.has('proposal.read'),write:perms.has('proposal.write'),approve:perms.has('proposal.approve'),followup:perms.has('proposal.followup'),finance:perms.has('finance.read')};}
  function errorText(error){if(['40001','PT409'].includes(error.code))return 'El plan o la propuesta cambió, o su vigencia terminó. Conservamos tus cambios; vuelve a cargar la propuesta o actualiza su plan y revisa de nuevo.';if(/Manual quote item cannot claim|Invalid quote item v2|Invalid service link/i.test(String(error&&error.message||'')))return 'Falta actualizar la base de datos de SMYL para agregar servicios del catálogo y etapas a la cotización.';if(/Service is unavailable or changed|Service snapshot mismatch/i.test(String(error&&error.message||'')))return 'Un servicio del catálogo cambió o se desactivó. Quítalo y vuelve a agregarlo desde «Agregar servicio».';if(['42P01','PGRST202','PGRST205'].includes(error.code))return 'Propuestas aún no está habilitado en la base de datos. Falta activar esta etapa.';return SmylClinicalModel.errorMessage(error);}
  function feedback(text,error){var host=document.getElementById('proposal-feedback');if(host)host.replaceChildren(notice(text,error));}
  function patientCacheKey(patientId,tenant){return String(tenant||window.tenantId||'')+':'+String(patientId||'');}
  function summaryKey(patientId,treatmentId,tenant){return patientCacheKey(patientId,tenant)+':'+String(treatmentId||'current');}
  function rememberSummary(row,summary){
    if(!row||!row.patient_id||!summary)return summary;
    var key=summaryKey(row.patient_id,row.treatment_id,row.tenant_id),freshness=Date.parse(row.updated_at||'')||0,previous=proposalSummaryFreshness.get(key);
    // Una consulta/lista puede devolver varias cotizaciones del mismo capítulo.
    // La antigua nunca debe sobrescribir la decisión de la más reciente.
    if(previous&&freshness<previous.updatedAt)return proposalSummaries.get(key)||summary;
    proposalSummaries.set(key,summary);proposalSummaryFreshness.set(key,{updatedAt:freshness,proposalId:row.id,revision:row.revision});patientSummaryKeys.set(patientCacheKey(row.patient_id,row.tenant_id),key);return summary;
  }
  function cachedSummary(patientId,treatmentId){
    var exact=proposalSummaries.get(summaryKey(patientId,treatmentId));if(exact)return exact;
    // Cuando el expediente pide un capítulo concreto nunca se reutiliza el último
    // resumen del paciente: podría pertenecer a un tratamiento ya cerrado.
    if(treatmentId)return null;
    return proposalSummaries.get(patientSummaryKeys.get(patientCacheKey(patientId)))||null;
  }
  async function primeSummary(patientId,treatmentId){
    if(!patientId||!window.sb||typeof tenantId==='undefined'||!tenantId)return null;
    var cached=cachedSummary(patientId,treatmentId);if(cached)return Object.assign({},cached);
    var tenant=tenantId,key=summaryKey(patientId,treatmentId,tenant);if(summaryPrimeInflight.has(key))return summaryPrimeInflight.get(key);
    var task=(async function(){
      try{
        var query=sb.from('smyl_proposals').select('id,tenant_id,patient_id,treatment_id,revision,status,document,total_cents,updated_at').eq('tenant_id',tenant).eq('patient_id',patientId);
        query=treatmentId?query.eq('treatment_id',treatmentId):query;
        var row=await checked(query.order('updated_at',{ascending:false}).limit(1).maybeSingle());if(!row)return null;
        var legacy=await checked(sb.from('smyl_proposal_events').select('event_type,occurred_at,created_at').eq('tenant_id',tenant).eq('proposal_id',row.id).eq('proposal_revision',row.revision).order('occurred_at',{ascending:false}).order('created_at',{ascending:false}).limit(1).maybeSingle());
        var decision=null,items=[];
        try{decision=await checked(sb.from('smyl_proposal_decisions').select('*').eq('tenant_id',tenant).eq('proposal_id',row.id).eq('proposal_revision',row.revision).maybeSingle());if(decision)items=await checked(sb.from('smyl_proposal_decision_items').select('decision_id,proposal_item_id,item_status,item_snapshot').eq('tenant_id',tenant).eq('decision_id',decision.id))||[];}
        catch(error){if(!isMissingDecisionFeature(error))throw error;}
        if(tenant!==tenantId)return null;
        var summary=rememberSummary(row,M.decisionSummary(row.document,decision,items,legacy));
        window.dispatchEvent(new CustomEvent('smyl:proposal-decision-updated',{detail:{patientId:row.patient_id,treatmentId:row.treatment_id||null,proposalId:row.id,summary:summary,source:'database'}}));
        return Object.assign({},summary);
      }catch(_){return null;}finally{summaryPrimeInflight.delete(key);}
    })();summaryPrimeInflight.set(key,task);return task;
  }
  // Modo incrustado: el mismo editor se monta dentro de la pestaña Tratamiento del paciente (en vez de abrir Cotizaciones).
  function rootEl(){return embed&&embed.host&&embed.host.isConnected?embed.host:document.getElementById('p-propuestas');}
  function closeEmbed(){var e=embed;embed=null;if(e&&e.host){e.host.replaceChildren();e.host.hidden=true;}if(e&&typeof e.onClose==='function')e.onClose();}
  function backToList(){if(embed){closeEmbed();return;}loadList();}
  function cleanup(){if(ctx)Object.values(ctx.files).forEach(function(f){if(f)URL.revokeObjectURL(f.url);});ctx=null;sequence++;}
  function leave(){if(ctx&&ctx.busy){alert('Espera a que termine la operación.');return false;}if(ctx&&ctx.dirty&&!confirm('Hay cambios sin guardar en la propuesta. ¿Quieres descartarlos?'))return false;cleanup();return true;}
  // Sucursal de la propuesta: el precio de cada concepto sale del precio de esa sede (si tiene uno propio) y queda congelado al guardar.
  function branchById(id){return ((ctx&&ctx.branches)||[]).find(function(b){return b.id===id;})||null;}
  function branchLabel(id){var b=branchById(id);return b?b.name:'';}
  // Dónde se atenderá: dirección y teléfono de la sede, para el paciente (vista previa y PDF).
  function branchDetail(id){var b=branchById(id);if(!b)return '';return [[b.address_line,b.city,b.state].filter(Boolean).join(', '),b.phone?'Tel. '+b.phone:''].filter(Boolean).join(' · ');}
  function withBranch(row){var multi=ctx&&ctx.branches&&ctx.branches.length>1;row.branch_label=multi?branchLabel(row.branch_id):'';row.branch_detail=multi?branchDetail(row.branch_id):'';return row;}
  function branchUnitCents(item,branchId){
    if(!item||!item.service_id)return undefined;
    var own=(ctx.branchPrices||[]).find(function(x){return x.service_id===item.service_id&&x.branch_id===branchId;});
    if(own)return Math.round(Number(own.price)*100);
    var snap=item.service_snapshot;
    return snap&&snap.reference_price!=null?Math.round(Number(snap.reference_price)*100):undefined;
  }
  function currentBranchId(){var select=document.getElementById('proposal-branch');return select?select.value||null:(ctx&&ctx.branchId)||null;}
  function repriceDocument(doc,branchId){doc.items.forEach(function(item){var cents=branchUnitCents(item,branchId);if(cents!==undefined)item.unit_cents=cents;});}
  function repriceLines(branchId){
    var changes=[];
    document.querySelectorAll('.proposal-item').forEach(function(row){
      if(row.dataset.priceManual==='1')return;
      var meta=JSON.parse(row.dataset.itemMeta||'{}'),cents=branchUnitCents(meta,branchId),input=row.querySelector('[data-field="price"]');
      if(cents===undefined||!input)return;
      var next=(cents/100).toFixed(2);if(input.value!==next)changes.push([input,next]);
    });
    return changes;
  }
  var listBranches=new Map();
  function rowFromForm(){
    var doc={schema:2,title:document.getElementById('proposal-title').value.trim(),introduction:document.getElementById('proposal-intro').value.trim(),terms:document.getElementById('proposal-terms').value.trim(),valid_until:document.getElementById('proposal-valid').value,items:[],photos:null};
    document.querySelectorAll('.proposal-item').forEach(function(row){var meta=JSON.parse(row.dataset.itemMeta||'{}');doc.items.push(Object.assign(meta,{label:row.querySelector('[data-field="label"]').value.trim(),area:row.querySelector('[data-field="area"]').value.trim(),quantity:Number(row.querySelector('[data-field="quantity"]').value),unit_cents:M.cents(row.querySelector('[data-field="price"]').value),currency:'MXN',phase:M.phaseKey((row.querySelector('[data-field="phase"]')||{}).value||meta.phase)}));var built=doc.items[doc.items.length-1],kept=Number(row.dataset.listCents);if(Number.isSafeInteger(kept)&&Number.isSafeInteger(built.unit_cents)&&kept>built.unit_cents)built.list_unit_cents=kept;});
    var downSel=document.getElementById('proposal-down');if(downSel&&downSel.value!=='')doc.down_payment_pct=Number(downSel.value);
    if(document.getElementById('proposal-include-photos').checked)doc.photos={before_path:ctx.files.before?ctx.files.before.path:ctx.photoPaths?.before_path||'',simulation_path:ctx.files.simulation?ctx.files.simulation.path:ctx.photoPaths?.simulation_path||'',view:document.getElementById('proposal-view').value};
    return {...ctx.row,document:doc,plan_revision:ctx.plan.revision,branch_id:currentBranchId()};
  }
  function changed(){if(!ctx)return;ctx.dirty=JSON.stringify(rowFromForm().document)!==ctx.saved||ctx.plan.revision!==ctx.row.plan_revision;document.getElementById('proposal-approval-check').checked=false;controls();}
  function latestLegacyEvent(){var rows=ctx&&ctx.events||[];return rows[rows.length-1]||null;}
  function currentDecisionSummary(){return ctx?M.decisionSummary(ctx.row.document,ctx.decision,ctx.decisionItems,latestLegacyEvent()):null;}
  function acceptedCurrent(){var summary=currentDecisionSummary();return !!(summary&&summary.canActivate);}
  function publishDecisionSummary(){
    if(!ctx)return null;var summary=rememberSummary(ctx.row,currentDecisionSummary());
    window.dispatchEvent(new CustomEvent('smyl:proposal-decision-updated',{detail:{patientId:ctx.row.patient_id,treatmentId:ctx.row.treatment_id||null,proposalId:ctx.row.id,summary:summary}}));return summary;
  }
  // ── Descuento sobre el precio de lista ─────────────────────────────────────────────────────────────────────
  function listCentsOf(row){var meta=JSON.parse(row.dataset.itemMeta||'{}');return branchUnitCents(meta,currentBranchId());}
  function applyDiscount(value){
    var pct=Number(String(value||'').replace(',','.'));
    if(!isFinite(pct)||pct<0||pct>90){feedback('Escribe un descuento entre 0 y 90 %.',true);return;}
    var changed_=0;
    document.querySelectorAll('.proposal-item').forEach(function(row){
      var list=listCentsOf(row),input=row.querySelector('[data-field="price"]');
      if(list===undefined||!input)return;
      input.value=(Math.round(list*(1-pct/100))/100).toFixed(2);row.dataset.priceManual=pct>0?'1':'';if(pct>0)row.dataset.listCents=String(list);else delete row.dataset.listCents;changed_++;
    });
    if(!changed_){feedback('Ningún concepto tiene precio de lista para descontar. Ponle precio a los servicios en Servicios y plantillas.',true);return;}
    feedback(pct>0?'Descuento de '+pct+' % aplicado a '+changed_+(changed_===1?' concepto':' conceptos')+'.':'Precios de lista restaurados.');changed();
  }
  // Muestra, por concepto y en el resumen, cuánto se descuenta frente al precio de lista.
  function paintDiscounts(){
    var listTotal=0,finalTotal=0,any=false;
    document.querySelectorAll('.proposal-item').forEach(function(row){
      var note=row.querySelector('.proposal-item-discount');if(note)note.remove();
      var list=listCentsOf(row),input=row.querySelector('[data-field="price"]'),qty=Number((row.querySelector('[data-field="quantity"]')||{}).value)||1;
      if(list===undefined||!input||input.value==='')return;
      var cents=Math.round(Number(String(input.value).replace(',','.'))*100);if(!isFinite(cents))return;
      listTotal+=list*qty;finalTotal+=cents*qty;
      if(cents<list){any=true;var pct=Math.round((1-cents/list)*100);var tag=n('small','proposal-item-discount','Descuento '+pct+' % · precio de lista '+M.money(list));input.closest('.clinic-field')&&input.closest('.clinic-field').append(tag);}
    });
    var side=document.getElementById('proposal-discount-note');
    if(side)side.textContent=any&&listTotal>finalTotal?'Ahorro para el paciente: '+M.money(listTotal-finalTotal)+' ('+Math.round((1-finalTotal/listTotal)*100)+' % sobre el precio de lista).':'';
  }
  function controls(){
    if(!ctx)return;
    document.getElementById('proposal-form').disabled=ctx.busy||ctx.historical||!ctx.access.write;
    var doc=rowFromForm().document,approved=ctx.row.status==='approved'&&!ctx.dirty&&!ctx.stale;
    document.getElementById('proposal-state').textContent=ctx.busy?'Procesando…':ctx.historical?'Histórica · solo lectura':ctx.stale?'Plan actualizado: requiere revisión':ctx.dirty?'Cambios sin guardar':approved?'Aprobada · no enviada':ctx.row.revision?'Borrador guardado':'Borrador nuevo';
    paintDiscounts();
    document.getElementById('proposal-estimate').textContent=doc.items.some(function(i){return i.unit_cents===null;})?'Total por completar':M.money(M.total(doc));
    var downNote=document.getElementById('proposal-down-note');if(downNote){var dp=M.downPayment(doc,M.total(doc));downNote.textContent=dp>0&&!doc.items.some(function(i){return i.unit_cents===null;})?'Anticipo al aceptar ('+doc.down_payment_pct+' %): '+M.money(dp)+'.':'';}
    document.getElementById('proposal-save').disabled=ctx.busy||ctx.historical||ctx.stale||!ctx.access.write;
    document.getElementById('proposal-preview').disabled=ctx.busy||!ctx.access.write;
    document.getElementById('proposal-export').disabled=ctx.busy||!approved;
    var summary=currentDecisionSummary(),accepted=!!(summary&&summary.canActivate),charge=document.getElementById('proposal-to-charges');if(charge)charge.disabled=ctx.busy||ctx.historical||!approved||ctx.stale||!accepted||summary.acceptedCents<=0;
    var schedule=document.getElementById('proposal-to-schedule');if(schedule)schedule.disabled=ctx.busy||ctx.historical||!approved||ctx.stale||!accepted;
    var activation=document.getElementById('proposal-activation-state');if(activation){activation.textContent=accepted?(summary.state==='partial'?'Activación parcial':'Lista para activar'):'Esperando aceptación';activation.dataset.state=accepted?summary.state:'pending';}
    var activationFold=document.querySelector('.proposal-activation');if(activationFold&&accepted&&!activationFold.dataset.autoOpened){activationFold.open=true;activationFold.dataset.autoOpened='true';}
    var activationCopy=document.getElementById('proposal-activation-copy');if(activationCopy)activationCopy.textContent=accepted?(summary.acceptedCount+' concepto(s) aceptado(s) por '+M.money(summary.acceptedCents)+'. Caja solo registrará esos conceptos; Agenda conserva sus validaciones propias.'):'Registra primero la presentación y la decisión por concepto. Aprobar internamente no autoriza cargos ni citas.';
    var followup=document.getElementById('proposal-followup');if(followup)followup.disabled=ctx.busy||ctx.historical||!approved||!ctx.row.revision;
    var shareBtn=document.getElementById('proposal-share');if(shareBtn)shareBtn.disabled=ctx.busy||ctx.historical||!approved||!ctx.access.followup;
    var eventButton=document.getElementById('proposal-record-event');if(eventButton)eventButton.disabled=ctx.busy||ctx.historical||ctx.eventsLoading||!approved||!ctx.access.followup||ctx.decisionFinal;
    ['proposal-event-type','proposal-event-channel','proposal-event-note'].forEach(function(id){var input=document.getElementById(id);if(input)input.disabled=ctx.busy||ctx.historical||ctx.eventsLoading||!approved||!ctx.access.followup||ctx.decisionFinal;});
    document.querySelectorAll('[data-proposal-line-decision]').forEach(function(input){input.disabled=ctx.busy||ctx.historical||ctx.eventsLoading||!approved||!ctx.access.followup||ctx.decisionFinal;});
    var allAccepted=document.getElementById('proposal-accept-all');if(allAccepted)allAccepted.disabled=ctx.busy||ctx.historical||ctx.eventsLoading||!approved||!ctx.access.followup||ctx.decisionFinal;var decisionButton=document.getElementById('proposal-save-decision');if(decisionButton)decisionButton.disabled=ctx.busy||ctx.historical||ctx.eventsLoading||!approved||!ctx.access.followup||ctx.decisionFinal;
    ['proposal-add','proposal-add-service'].forEach(function(id){var btn=document.getElementById(id);if(btn)btn.disabled=ctx.busy||ctx.historical||!ctx.access.write||doc.items.length>=20;});
    document.getElementById('proposal-photo-inputs').hidden=!document.getElementById('proposal-include-photos').checked;
    document.getElementById('proposal-approve').disabled=ctx.busy||ctx.historical||ctx.stale||!ctx.access.approve||!document.getElementById('proposal-approval-check').checked;
  }

  // ── Servicios del catálogo dentro de la cotización ───────────────────────────────────────────────────────────────
  // Cualquier servicio activo de la clínica (limpieza, implante, resina, ortodoncia…) puede ir en la cotización con su precio de la sucursal
  // y su copia congelada; el servidor valida que el servicio siga vigente. «Otro concepto» queda para lo que no esté en el catálogo.
  async function loadCatalog(){
    if(ctx.services)return ctx.services;
    var rows=await checked(sb.from('smyl_services').select('*').eq('tenant_id',ctx.tenant).eq('active',true).order('category').order('name'));
    ctx.services=(rows||[]).filter(function(x){return x&&x.id&&x.name;});return ctx.services;
  }
  function servicePriceLabel(service){var snap=SmylClinicalModel.snapshot(service),cents=branchUnitCents({service_id:service.id,service_snapshot:snap},currentBranchId());return cents===undefined?'Por definir':M.money(cents);}
  var PRICING_HINT={per_tooth:'por pieza',per_surface:'por superficie',per_quadrant:'por cuadrante',per_arch:'por arcada',per_session:'por sesión',per_phase:'por etapa',package:'paquete',from:'desde',fixed:''};
  async function openServicePicker(){
    if(!ctx||ctx.busy||ctx.historical)return;var current=ctx;
    var dlg=n('dialog','proposal-service-dialog'),form=n('form');form.method='dialog';
    var head=n('header');head.append(n('h2','','Agregar servicio'),n('p','','Elige de los servicios dados de alta en tu clínica. El precio es el de la sucursal de esta cotización.'));
    var search=n('input','proposal-service-search');search.type='search';search.placeholder='Buscar: limpieza, implante, resina…';search.setAttribute('aria-label','Buscar servicio');
    var list=n('div','proposal-service-list'),status=n('p','proposal-service-empty');status.setAttribute('role','status');
    var foot=n('footer'),done=b('Listo',function(){dlg.close();},'btn btn-primary');status.style.cssText='flex:1;margin:0;padding:0;align-self:center;text-align:left';foot.append(status,done);
    form.append(head,search,list,foot);dlg.append(form);document.body.append(dlg);
    dlg.addEventListener('close',function(){dlg.remove();});dlg.showModal();
    list.replaceChildren(skel('list',{rows:4,avatar:false,label:'Cargando servicios'}));
    var services;try{services=await loadCatalog();}catch(error){list.replaceChildren(notice('No se pudo cargar el catálogo de servicios.',true));return;}
    if(ctx!==current)return;
    function pick(service){
      if(document.querySelectorAll('.proposal-item').length>=20){status.textContent='La cotización admite hasta 20 conceptos.';return;}
      var snap=SmylClinicalModel.snapshot(service),cents=branchUnitCents({service_id:service.id,service_snapshot:snap},currentBranchId());
      addLine({id:'quote-'+crypto.randomUUID(),treatment_id:null,service_id:service.id,service_revision:service.catalog_revision,service_snapshot:snap,teeth:[],surfaces:[],
        label:snap.patient_name||snap.name,area:'',quantity:1,unit_cents:cents===undefined?null:cents,phase:'treat'});
      changed();status.textContent='✓ Agregado: '+(snap.patient_name||snap.name)+'. Ajusta cantidad, etapa o precio en la lista; puedes agregar otro.';
    }
    function render(){
      var term=search.value.trim().toLocaleLowerCase('es-MX'),shown=services.filter(function(x){return !term||(x.name+' '+(x.patient_name||'')+' '+(x.category||'')+' '+(x.specialty||'')).toLocaleLowerCase('es-MX').includes(term);});
      list.replaceChildren();if(!shown.length){list.append(n('p','proposal-service-empty',services.length?'Ningún servicio coincide con la búsqueda.':'Todavía no hay servicios activos. Dalos de alta en Servicios.'));return;}
      var lastCat=null;shown.forEach(function(service){
        var cat=service.category||'Otros';if(cat!==lastCat){list.append(n('div','proposal-service-group',cat));lastCat=cat;}
        var btn=n('button','proposal-service-option');btn.type='button';
        btn.append(n('strong','',service.patient_name||service.name),n('small','',[service.name!==service.patient_name?service.name:'',PRICING_HINT[service.pricing_mode]||''].filter(Boolean).join(' · ')||' '),n('span','proposal-service-price',servicePriceLabel(service)));
        btn.addEventListener('click',function(){pick(service);});list.append(btn);
      });
    }
    search.addEventListener('input',render);render();search.focus();
  }
  // Una cotización nueva sale con vigencia y condiciones ya escritas (editables); la clínica puede fijar las suyas en config.proposal_defaults.
  var DEFAULT_TERMS='Los importes están expresados en pesos mexicanos e incluyen los tratamientos listados en esta propuesta. Cualquier tratamiento adicional que resulte necesario se acordará contigo antes de realizarse. La propuesta puede ajustarse si cambia tu valoración clínica.';
  function applyProposalDefaults(doc){
    var cfg=(window.tenantData&&window.tenantData.config&&window.tenantData.config.proposal_defaults)||{},days=Number(cfg.valid_days)||30,d=new Date(Date.now()+Math.min(Math.max(days,1),365)*86400000);
    if(!doc.valid_until)doc.valid_until=d.toLocaleDateString('en-CA',{timeZone:'America/Mexico_City'});
    if(!doc.terms)doc.terms=String(cfg.terms||DEFAULT_TERMS).slice(0,3000);
    if(!doc.introduction&&cfg.introduction)doc.introduction=String(cfg.introduction).slice(0,3000);
    if(doc.down_payment_pct===undefined){var pct=Number(cfg.down_payment_pct===undefined?30:cfg.down_payment_pct);doc.down_payment_pct=Number.isInteger(pct)&&pct>=0&&pct<=100?pct:30;}
    return doc;
  }
  function addLine(item){
    if(document.querySelectorAll('.proposal-item').length>=20)return;item=item||{label:'',area:'',quantity:1,unit_cents:null};lineSequence++;
    var row=n('article','proposal-item'),meta=M.metadata(item,lineSequence-1);row.dataset.itemMeta=JSON.stringify(meta);if(M.listCents(item)!==null)row.dataset.listCents=String(M.listCents(item));
    [['Concepto','label',item.label,'text'],['Zona · opcional','area',item.area,'text'],['Cantidad','quantity',item.quantity,'number'],['Precio por unidad · MXN','price',item.unit_cents===null?'':(item.unit_cents/100).toFixed(2),'text']].forEach(function(e){var f=field(e[0],'proposal-line-'+lineSequence+'-'+e[1],e[2],e[3]);f.lastChild.dataset.field=e[1];if(e[1]==='quantity'){f.lastChild.min='1';f.lastChild.max='100';f.lastChild.step='1';}else{f.lastChild.maxLength=e[1]==='price'?10:200;}if(e[1]==='price'){f.lastChild.inputMode='decimal';f.lastChild.placeholder='Por definir';}row.append(f);});
    var priceInput=row.querySelector('[data-field="price"]');if(priceInput)priceInput.addEventListener('input',function(ev){if(ev.isTrusted)row.dataset.priceManual='1';});
    if(meta.teeth.length){var target=n('p','proposal-item-target','Mapa dental · piezas '+meta.teeth.join(', ')+(meta.surfaces.length?' · superficies '+meta.surfaces.join(', '):''));row.append(target);}
    var phaseWrap=n('div','clinic-field proposal-phase-field'),phaseLabelEl=n('label','','Etapa del tratamiento'),phaseSelect=n('select');phaseSelect.id='proposal-line-'+lineSequence+'-phase';phaseLabelEl.htmlFor=phaseSelect.id;phaseSelect.dataset.field='phase';M.phases.forEach(function(ph){phaseSelect.append(new Option(ph[1],ph[0]));});phaseSelect.value=meta.phase;phaseWrap.append(phaseLabelEl,phaseSelect);row.append(phaseWrap);
    if(meta.service_snapshot&&meta.service_snapshot.fiscal_status!=='reviewed')row.append(n('small','proposal-item-fiscal proposal-item-fiscal-warn','Servicio con datos fiscales por revisar (en Servicios). El paciente no lo ve.'));
    if(meta.service_id&&!meta.treatment_id)row.append(n('small','proposal-item-fiscal','Servicio del catálogo'));
    row.append(b('Quitar concepto',function(){row.remove();changed();},'clinic-remove'));document.getElementById('proposal-items').append(row);
  }
  // Simulaciones guardadas del paciente (camila_casos): se ofrecen aquí para no subir las dos fotos a mano.
  function imageSource(value){
    var v=String(value||'');
    if(/^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/i.test(v))return v;
    if(/^[A-Za-z0-9+/=]{200,}$/.test(v))return 'data:image/jpeg;base64,'+v;
    try{var u=new URL(v,window.location.origin);return u.protocol==='https:'?u.href:'';}catch(_){return '';}
  }
  async function fileFrom(value,name){
    var src=imageSource(value);if(!src)throw new Error('no image');
    var res=await fetch(src);if(!res.ok)throw new Error('image fetch');
    var blob=await res.blob();return new File([blob],name,{type:/^image\/(jpeg|png|webp)$/.test(blob.type)?blob.type:'image/jpeg'});
  }
  async function useCase(entry){
    var current=ctx;if(!current||current.busy)return;
    feedback('Trayendo la simulación del paciente…');
    try{
      var full=await checked(sb.from('camila_casos').select('id,foto_frontal,simulacion_url').eq('id',entry.id).eq('tenant_id',current.tenant).eq('paciente_id',current.row.patient_id).single());
      if(!full||!full.foto_frontal||!full.simulacion_url){feedback('Esa simulación no tiene la foto original o el resultado frontal. Sube las imágenes a mano.',true);return;}
      var before=await fileFrom(full.foto_frontal,'original.jpg'),simulation=await fileFrom(full.simulacion_url,'simulacion.jpg');
      if(ctx!==current)return;
      await selectPhoto('before',before);await selectPhoto('simulation',simulation);
      if(ctx!==current||!current.files.before||!current.files.simulation){feedback('No pudimos leer las imágenes. Sube las dos a mano.',true);return;}
      document.getElementById('proposal-include-photos').checked=true;document.getElementById('proposal-view').value='frontal';document.getElementById('proposal-pair-check').checked=true;
      var inputs=document.getElementById('proposal-photo-inputs');if(inputs)inputs.hidden=false;
      var det=document.getElementById('proposal-photo-details');if(det)det.open=true;
      changed();feedback('Simulación agregada a la cotización. Revisa la comparación y guarda.');
    }catch(_){if(ctx===current)feedback('No pudimos traer la simulación. Sube las dos imágenes a mano.',true);}
  }
  async function loadCaseOptions(){
    var current=ctx,host=document.getElementById('proposal-case-pick');if(!current||!host||!current.row.patient_id)return;
    try{
      var rows=await checked(sb.from('camila_casos').select('id,created_at,simulacion_url').eq('tenant_id',current.tenant).eq('paciente_id',current.row.patient_id).not('simulacion_url','is',null).order('created_at',{ascending:false}).limit(5));
      if(ctx!==current||!rows||!rows.length)return;
      host.replaceChildren();host.hidden=false;
      var head=n('strong','','Simulaciones de este paciente');host.append(head,n('small','','Elige una para incluir la foto original y la simulación frontal, sin subir archivos.'));
      var list=n('ul');rows.forEach(function(r){
        var li=n('li'),when=r.created_at?new Date(r.created_at).toLocaleDateString('es-MX',{day:'numeric',month:'short',year:'numeric'}):'Sin fecha';
        var thumb=imageSource(r.simulacion_url);if(thumb&&thumb.indexOf('https:')===0){var img=n('img');img.src=thumb;img.alt='Simulación del '+when;img.loading='lazy';li.append(img);}
        li.append(n('span','','Simulación del '+when),b('Usar en la cotización',function(){useCase(r);},'btn btn-secondary btn-sm'));list.append(li);
      });
      host.append(list);
      var sum=document.querySelector('#proposal-photo-details > summary');if(sum&&sum.textContent.indexOf('simulación disponible')<0)sum.textContent+=' · simulación disponible';
    }catch(_){}
  }
  async function selectPhoto(kind,file){
    var current=ctx;if(!file||!current||current.busy)return;
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>8*1024*1024){feedback('Usa una foto JPG, PNG o WebP de hasta 8 MB.',true);return;}
    current.busy=true;controls();var url=URL.createObjectURL(file);
    try{
      var image=new Image();image.src=url;await image.decode();
      if(image.width*image.height>60000000)throw new Error('Image too large');
      var scale=Math.min(1,1600/Math.max(image.width,image.height)),canvas=document.createElement('canvas');canvas.width=Math.round(image.width*scale);canvas.height=Math.round(image.height*scale);var g=canvas.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,canvas.width,canvas.height);g.drawImage(image,0,0,canvas.width,canvas.height);
      var blob=await new Promise(function(resolve){canvas.toBlob(resolve,'image/jpeg',.92);});if(!blob)throw new Error('Image unavailable');
      if(ctx!==current)return;
      if(current.files[kind])URL.revokeObjectURL(current.files[kind].url);
      current.files[kind]={blob:blob,url:URL.createObjectURL(blob),path:current.tenant+'/'+current.row.id+'/'+crypto.randomUUID()+'-'+kind+'.jpg',uploaded:false};
      document.getElementById('proposal-photo-'+kind).src=current.files[kind].url;document.getElementById('proposal-photo-'+kind).hidden=false;
      document.getElementById('proposal-pair-check').checked=false;changed();
    }catch(_){if(ctx===current)feedback('No pudimos leer esa fotografía. Intenta con otro archivo.',true);}
    finally{URL.revokeObjectURL(url);current.busy=false;if(ctx===current)controls();}
  }
  function validForm(approve){
    var doc=rowFromForm().document,problem=M.valid(doc,approve);
    if(!problem&&approve&&ctx.branches.length>1&&!currentBranchId())return 'Elige la sucursal donde se atenderá esta propuesta.';
    var invalidPrice=Array.from(document.querySelectorAll('[data-field="price"]')).some(function(input){return input.value.trim()!==''&&M.cents(input.value)===null;});
    if(invalidPrice)return 'Revisa los precios. Escribe, por ejemplo, 1250.50, sin símbolo $ ni separadores de miles.';
    if(problem)return problem;
    if(doc.photos&&(!doc.photos.before_path||!doc.photos.simulation_path))return 'Carga tanto la foto original como su simulación, o desactiva la comparación.';
    if(doc.photos&&!document.getElementById('proposal-pair-check').checked)return 'Confirma que las dos imágenes corresponden al paciente y a la misma vista.';
    return '';
  }
  async function uploadPhotos(current,doc){
    if(!doc.photos)return;
    for(var key of ['before','simulation']){
      var file=current.files[key];if(!file||file.uploaded)continue;
      var res=await sbTimeout(sb.storage.from('smyl-proposal-photos').upload(file.path,file.blob,{contentType:'image/jpeg',upsert:false}),30000);
      // UUID path is stable for this selected file; a timeout may have completed.
      if(res.error&&String(res.error.statusCode)!=='409')throw res.error;
      await window.SmylSecureFiles.verify(sb,'smyl-proposal-photos',file.path,file.blob);
      file.uploaded=true;
    }
  }
  async function assetsFor(row,current,useLocal){
    var assets={};if(!row.document.photos)return assets;
    for(var kind of ['before','simulation']){
      if(useLocal&&current.files[kind])assets[kind]=current.files[kind].url;
      else{var path=row.document.photos[kind==='before'?'before_path':'simulation_path'];var data=await checked(sb.storage.from('smyl-proposal-photos').createSignedUrl(path,300));if(!data?.signedUrl)throw new Error('Photo unavailable');assets[kind]=data.signedUrl;}
    }
    return assets;
  }
  async function saveRpc(current,row,approve){
    var args={p_id:row.id,p_tenant_id:current.tenant,p_patient_id:row.patient_id,p_plan_revision:row.plan_revision,p_expected_revision:current.row.revision||0,p_document:row.document,p_approve:approve};
    var treatmentId=row.treatment_id||current.plan.treatment_id||null;
    if(treatmentId){
      try{return await checked(sb.rpc('smyl_save_proposal_v4',Object.assign({},args,{p_branch_id:row.branch_id||null,p_treatment_id:treatmentId})));}
      catch(error){
        if(!/smyl_save_proposal_v4|PGRST202|42883|schema cache/i.test(String(error&&(error.message||'')+' '+(error&&error.code||''))))throw error;
        current.treatmentUnsupported=true;
      }
    }
    if(current.branches.length>1||row.branch_id){
      try{return await checked(sb.rpc('smyl_save_proposal_v3',Object.assign({},args,{p_branch_id:row.branch_id||null})));}
      catch(error){
        // Si la base aún no tiene la función nueva, se guarda como antes (sin sucursal) y se avisa.
        if(!/smyl_save_proposal_v3|PGRST202|42883|schema cache/i.test(String(error&&(error.message||'')+' '+(error&&error.code||''))))throw error;
        current.branchUnsupported=true;
      }
    }
    return checked(sb.rpc('smyl_save_proposal_v2',args));
  }
  async function save(approve){
    if(!ctx||ctx.busy||ctx.historical||ctx.stale||!ctx.access.write||(approve&&!ctx.access.approve))return;
    var problem=validForm(approve);if(problem){feedback(problem,true);document.getElementById('proposal-preview-dialog').close();return;}
    if(approve&&!document.getElementById('proposal-approval-check').checked)return;
    var current=ctx,row=rowFromForm();current.busy=true;document.getElementById('proposal-form').disabled=true;controls();
    document.getElementById('proposal-preview-dialog').close();
    try{
      await uploadPhotos(current,row.document);
      var saved=await saveRpc(current,row,approve);
      if(Array.isArray(saved))saved=saved[0];
      if(!saved||saved.id!==row.id||saved.tenant_id!==current.tenant||saved.patient_id!==row.patient_id||!saved.revision)throw new Error('Unconfirmed save');
      if(ctx!==current)return;
      current.row=saved;current.photoPaths=saved.document.photos;current.saved=JSON.stringify(saved.document);current.dirty=false;current.events=[];current.decision=null;current.decisionItems=[];current.decisionFinal=false;
      feedback((approve?'Propuesta aprobada y guardada. Ya puedes preparar el PDF; no se ha enviado a nadie.':'Borrador guardado. Los cambios aún necesitan revisión.')+(current.branchUnsupported?' La sucursal no se guardó: falta actualizar la base de datos con el SQL de sucursales.':'')+(current.treatmentUnsupported?' La asociación al capítulo clínico requiere actualizar la base de datos.':''));
      document.getElementById('proposal-versions').open=false;
      renderEvents();if(approve)loadEvents();
    }catch(error){if(ctx===current){feedback(errorText(error),true);if(['40001','PT409'].includes(error.code))current.stale=true;}}
    finally{current.busy=false;if(ctx===current){document.getElementById('proposal-form').disabled=false;controls();}}
  }
  async function preview(){
    if(!ctx||ctx.busy)return;var problem=validForm(false);if(problem){feedback(problem,true);return;}
    var current=ctx;current.busy=true;controls();document.getElementById('proposal-feedback').replaceChildren();
    try{var row=rowFromForm(),assets=await assetsFor(row,current,true);if(ctx!==current)return;
      var host=document.getElementById('proposal-preview-paper');withBranch(row);host.replaceChildren(SmylProposalPrint.render(row,assets,false));
      await Promise.all(Array.from(host.querySelectorAll('img')).map(function(img){return img.decode();}));
      document.getElementById('proposal-approval-check').checked=false;document.getElementById('proposal-preview-dialog').showModal();
    }catch(error){if(ctx===current)feedback('No se pudo preparar la vista previa. Revisa las fotografías y vuelve a intentar.',true);}
    finally{current.busy=false;if(ctx===current)controls();}
  }
  // ── Compartir con el paciente (enlace privado, propuesta.html) ─────────────────────────────────────────────
  // El doctor elige qué viaja; plan y precios siempre. Se envía una copia congelada: si edita después, no cambia lo ya enviado.
  async function shareCall(body){
    var res=await window.sb.functions.invoke('smyl-proposal-share',{body:body}),data=res&&res.data,err=res&&res.error;
    if(err&&err.context&&typeof err.context.json==='function'){try{data=await err.context.json();}catch(e){}}
    if(!data||data.error)throw new Error((data&&data.error)||'No se pudo completar la acción.');
    return data;
  }
  function shareWhen(v){return v?new Date(v).toLocaleDateString('es-MX',{day:'numeric',month:'short'}):'';}
  var shareStateLabel={active:'Activo',accepted:'Aceptado',revoked:'Cancelado',expired:'Vencido'};
  function shareDate(v){return v?new Date(v).toLocaleString('es-MX',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'';}
  async function openShare(){
    if(!ctx||ctx.busy||ctx.historical||ctx.dirty||ctx.stale||ctx.row.status!=='approved'||!ctx.access.followup)return;
    var doc=ctx.row.document||{},hasTeeth=(doc.items||[]).some(function(i){return i.teeth&&i.teeth.length;}),hasPhotos=!!(doc.photos&&doc.photos.before_path&&doc.photos.simulation_path);
    var dlg=n('dialog','proposal-share-dialog');dlg.style.cssText='border:1px solid #DCE4EC;border-radius:16px;padding:20px;width:min(520px,calc(100% - 28px));';
    var form=n('form');form.method='dialog';
    function check(id,text,on,disabled){var l=n('label','clinic-confirm'),c=n('input');c.type='checkbox';c.id=id;c.checked=!!on;c.disabled=!!disabled;l.append(c,document.createTextNode(' '+text));return l;}
    form.append(n('h2','','Compartir con el paciente'),n('p','proposal-small','Se genera un enlace privado con lo que elijas. El paciente ve una copia de hoy: si editas la propuesta después, crea otro enlace.'));
    form.append(check('share-plan','Plan y precios (siempre)',true,true));
    if(hasTeeth)form.append(check('share-odontogram','Odontograma: dónde se hará el tratamiento',false));
    if(hasPhotos)form.append(check('share-photos','Fotografías y simulación (antes/después)',false));
    form.append(check('share-history','Resumen de historial',false));
    var hist=n('textarea');hist.id='share-history-text';hist.rows=4;hist.maxLength=1200;hist.hidden=true;hist.placeholder='Escribe solo lo que quieres que el paciente vea. No se copia nada del expediente automáticamente.';hist.style.cssText='width:100%;margin:6px 0';
    form.append(hist);
    var pay=n('textarea');pay.id='share-payment';pay.rows=2;pay.maxLength=500;pay.placeholder='Formas de pago (opcional). Ej. Contado, transferencia o tarjeta; pregunta por parcialidades.';pay.style.cssText='width:100%;margin:10px 0 6px';form.append(pay);
    var days=n('select');days.id='share-days';[7,15,30].forEach(function(d){days.append(new Option('Vence en '+d+' días',String(d)));});days.value='15';days.style.cssText='width:100%;margin-bottom:10px';form.append(days);
    var status=n('div');status.id='share-status';form.append(status);
    var list=n('div','proposal-event-list');list.id='share-list';form.append(list);
    var actions=n('div','proposal-actions');actions.style.cssText='display:flex;gap:8px;justify-content:flex-end;margin-top:12px';
    var close=b('Cerrar',function(){dlg.close();});var make=b('Crear enlace',null,'btn btn-primary');make.type='submit';actions.append(close,make);form.append(actions);dlg.append(form);document.body.append(dlg);
    dlg.addEventListener('close',function(){dlg.remove();});
    dlg.querySelector('#share-history').onchange=function(e){hist.hidden=!e.target.checked;};
    function note(text,error){status.replaceChildren(notice(text,error));}
    async function refresh(){
      try{var res=await shareCall({action:'list',proposal_id:ctx.row.id});list.replaceChildren();
        (res.shares||[]).forEach(function(sh){var row=n('div','proposal-event-row');row.style.cssText='display:flex;justify-content:space-between;gap:8px;padding:6px 0;border-top:1px solid #E5E7EB;font-size:13px';
          var info=(shareStateLabel[sh.state]||sh.state)+' · '+shareDate(sh.created_at)+(sh.open_count?' · abierto '+sh.open_count+' vez(es)':' · sin abrir')+(sh.accepted_at?' · aceptó '+shareDate(sh.accepted_at):sh.interested_at?' · le interesa':'');
          row.append(n('span','',info));if(sh.state==='active'||sh.state==='accepted'){row.append(b('Cancelar',async function(){try{await shareCall({action:'revoke',proposal_id:ctx.row.id,share_id:sh.id});refresh();}catch(e){note(e.message,true);}}));}
          list.append(row);});
      }catch(e){/* la lista es informativa */}
    }
    form.onsubmit=async function(e){
      e.preventDefault();make.disabled=true;
      var sections={odontogram:!!dlg.querySelector('#share-odontogram')&&dlg.querySelector('#share-odontogram').checked,photos:!!dlg.querySelector('#share-photos')&&dlg.querySelector('#share-photos').checked,history:dlg.querySelector('#share-history').checked};
      try{
        var out=await shareCall({action:'create',proposal_id:ctx.row.id,sections:sections,history_summary:hist.value,payment_note:pay.value,expires_days:Number(days.value)});
        var box=n('div');box.append(n('p','proposal-small','Enlace listo. Vence '+shareDate(out.expires_at)+'. Cualquiera que lo tenga puede ver esta propuesta: envíalo solo al paciente.'));
        var input=n('input');input.readOnly=true;input.value=out.url;input.style.cssText='width:100%;margin:6px 0';input.onfocus=function(){input.select();};
        var row=n('div');row.style.cssText='display:flex;gap:8px;flex-wrap:wrap';
        var copy=b('Copiar enlace',async function(){try{await navigator.clipboard.writeText(out.url);copy.textContent='Copiado';}catch(e2){}});
        var wa=n('a','btn btn-secondary','Enviar por WhatsApp');wa.target='_blank';wa.rel='noopener';wa.href='https://wa.me/?text='+encodeURIComponent('Hola, aquí está tu propuesta de tratamiento: '+out.url);
        row.append(copy,wa);box.append(input,row);status.replaceChildren(box);refresh();
      }catch(err){note(err.message,true);}
      make.disabled=false;
    };
    dlg.showModal();refresh();
  }
  async function exportPDF(){
    if(!ctx||ctx.busy||ctx.dirty||ctx.stale||ctx.row.status!=='approved')return;
    var current=ctx;current.busy=true;controls();
    try{
      var row=await checked(sb.rpc('smyl_proposal_for_export',{p_id:current.row.id,p_revision:current.row.revision}));if(Array.isArray(row))row=row[0];
      if(!row||row.id!==current.row.id||row.tenant_id!==current.tenant||row.status!=='approved'||row.revision!==current.row.revision)throw new Error('Unconfirmed export');
      await window.SmylSecurity.recordExport({export_type:'proposal_pdf',entity_type:'proposal',entity_id:row.id,record_count:1,purpose:'patient_copy'});
      var assets=await assetsFor(row,current,false);if(ctx!==current)return;
      var print=document.getElementById('proposal-print');withBranch(row);print.replaceChildren(SmylProposalPrint.render(row,assets,true));
      await Promise.all(Array.from(print.querySelectorAll('img')).map(function(img){return img.decode();}));
      document.body.classList.add('proposal-exporting');window.print();
      feedback('Se abrió la impresión. Elige “Guardar como PDF”. El archivo no se envía automáticamente.');
    }catch(error){if(ctx===current){feedback(errorText(error),true);if(['40001','PT409'].includes(error.code))current.stale=true;}}
    finally{current.busy=false;if(ctx===current)controls();}
  }
  async function refreshPlan(){
    if(!ctx||ctx.busy||ctx.historical)return;
    if(!confirm('Se cargarán los conceptos del plan revisado actual y se borrarán los precios de este borrador. ¿Continuar?'))return;
    var current=ctx;current.busy=true;controls();
    try{var plan=await checked(sb.from('smyl_clinical_plans').select('*').eq('tenant_id',current.tenant).eq('patient_id',current.row.patient_id).single());
      if(plan.status!=='reviewed')throw new Error('Plan not reviewed');if(ctx!==current)return;
      current.plan=plan;current.stale=false;document.getElementById('proposal-items').replaceChildren();M.fromPlan(plan).items.forEach(addLine);changed();
      feedback('Plan actualizado. Completa los precios y revisa otra vez.');
    }catch(_){feedback('El plan actual todavía no está revisado. Completa su revisión en la ficha del paciente.',true);}
    finally{current.busy=false;if(ctx===current)controls();}
  }
  async function versions(){
    if(!ctx||!ctx.row.revision||!document.getElementById('proposal-versions').open)return;
    var current=ctx,host=document.getElementById('proposal-version-list');host.replaceChildren(skel('list',{rows:3,avatar:false,label:'Cargando versiones'}));
    try{var rows=await checked(sb.from('smyl_proposal_versions').select('revision,snapshot').eq('tenant_id',current.tenant).eq('proposal_id',current.row.id).order('revision',{ascending:false}).limit(25));if(ctx!==current)return;host.replaceChildren();rows.forEach(function(v){var d=n('details','clinic-version'),r=v.snapshot;d.append(n('summary','','Versión '+v.revision+' · '+(r.status==='approved'?'Aprobada en ese momento':'Borrador')),n('p','',r.document.title+' · '+M.money(r.total_cents)+' · Plan '+r.plan_revision),n('p','','Guardada: '+new Date(r.updated_at).toLocaleString('es-MX')));var list=n('ul');r.document.items.forEach(function(item){list.append(n('li','',item.label+' · '+item.quantity+' × '+(item.unit_cents===null?'Por definir':M.money(item.unit_cents))));});d.append(list);host.append(d);});host.append(n('small','','Últimas 25 versiones. Una aprobación anterior no aprueba cambios posteriores.'));}
    catch(_){if(ctx===current)host.replaceChildren(notice('No se pudo cargar el historial.',true));}
  }
  var eventLabels={presented:'Presentada al paciente',accepted:'Aceptada por el paciente',partially_accepted:'Aceptada parcialmente',declined:'No aceptada',changes_requested:'Solicitó cambios'};
  var channelLabels={in_person:'En la clínica',email:'Correo electrónico',whatsapp:'WhatsApp',phone:'Llamada',other:'Otro medio'};
  function isMissingDecisionFeature(error){return /smyl_proposal_decisions|smyl_record_proposal_decision_v1|PGRST202|PGRST205|42P01|42883|schema cache/i.test(String(error&&(error.message||'')+' '+(error&&error.code||'')));}
  function decisionRowsFromForm(){
    var accepted=[],rejected=[],pending=[];
    var inputs=Array.from(document.querySelectorAll('[data-proposal-line-decision]'));
    (ctx&&ctx.row.document.items||[]).forEach(function(item){var checked=inputs.find(function(input){return input.dataset.itemId===item.id&&input.checked;}),value=checked?checked.value:'pending';(value==='accepted'?accepted:value==='rejected'?rejected:pending).push(item.id);});
    return {accepted:accepted,rejected:rejected,pending:pending};
  }
  function selectedDecisionSummary(){
    if(!ctx)return null;var values=decisionRowsFromForm(),items=[];
    values.accepted.forEach(function(id){items.push({proposal_item_id:id,item_status:'accepted'});});
    values.rejected.forEach(function(id){items.push({proposal_item_id:id,item_status:'declined'});});
    values.pending.forEach(function(id){items.push({proposal_item_id:id,item_status:'pending'});});
    return M.decisionSummary(ctx.row.document,{id:'draft'},items,null);
  }
  function renderDecisionTotals(summary){
    var host=document.getElementById('proposal-decision-totals');if(!host||!summary)return;
    host.replaceChildren();[
      ['Aceptado',summary.acceptedCount,M.money(summary.acceptedCents),'accepted'],
      ['Pendiente',summary.pendingCount,M.money(summary.pendingCents),'pending'],
      ['No aceptado',summary.rejectedCount,M.money(summary.rejectedCents),'rejected']
    ].forEach(function(value){var item=n('div','proposal-decision-total');item.dataset.state=value[3];item.append(n('span','',value[0]+' · '+value[1]),n('strong','',value[2]));host.append(item);});
  }
  function renderDecisionEditor(){
    var host=document.getElementById('proposal-line-decisions');if(!host||!ctx)return;host.replaceChildren();
    var latest=latestLegacyEvent(),presented=(ctx.events||[]).some(function(event){return event.event_type==='presented';}),summary=currentDecisionSummary();
    if(ctx.decisionUnsupported){host.append(n('p','proposal-event-empty','La decisión por concepto estará disponible al actualizar la base de datos. Las decisiones anteriores siguen visibles en el historial.'));return;}
    if(!presented&&!ctx.decision){host.append(n('p','proposal-event-empty','Primero registra que la propuesta fue presentada al paciente. Después podrás guardar su decisión por cada concepto.'));return;}
    var intro=n('div','proposal-decision-intro');intro.append(n('strong','',ctx.decision?'Decisión guardada por concepto':'¿Qué decidió sobre cada concepto?'),n('p','',ctx.decision?'Esta versión ya quedó registrada. Para cambiar importes o decisiones prepara una nueva versión.':'Marca cada procedimiento. Solo lo aceptado podrá convertirse en cargos.'));
    host.append(intro);
    var saved=new Map((ctx.decisionItems||[]).map(function(item){return [String(item.proposal_item_id),item.item_status==='declined'?'rejected':item.item_status];}));
    if(!saved.size&&latest&&latest.event_type==='accepted')(ctx.row.document.items||[]).forEach(function(item){saved.set(item.id,'accepted');});
    if(!saved.size&&latest&&latest.event_type==='declined')(ctx.row.document.items||[]).forEach(function(item){saved.set(item.id,'rejected');});
    (ctx.row.document.items||[]).forEach(function(item,index){
      var card=n('fieldset','proposal-line-decision'),legend=n('legend'),copy=n('span','proposal-line-decision-copy');copy.append(n('strong','',item.label),n('small','',[item.area,item.quantity+' × '+M.money(item.unit_cents||0)].filter(Boolean).join(' · ')));legend.append(n('span','proposal-line-number',String(index+1)),copy);card.append(legend);
      var options=n('div','proposal-line-options');options.setAttribute('role','radiogroup');
      [['accepted','Aceptar'],['pending','Decidir después'],['rejected','No aceptar']].forEach(function(option){var label=n('label','proposal-line-option'),input=n('input');input.type='radio';input.name='proposal-line-decision-'+index;input.dataset.proposalLineDecision='';input.dataset.itemId=item.id;input.value=option[0];input.checked=(saved.get(item.id)||'pending')===option[0];input.addEventListener('change',function(){renderDecisionTotals(selectedDecisionSummary());});label.dataset.state=option[0];label.append(input,n('span','',option[1]));options.append(label);});
      card.append(options);host.append(card);
    });
    var totals=n('div','proposal-decision-totals');totals.id='proposal-decision-totals';host.append(totals);renderDecisionTotals(ctx.decision?summary:selectedDecisionSummary());
    if(!ctx.decision&&!ctx.decisionFinal){var allButton=b('Aceptó todo el plan',function(){document.querySelectorAll('[data-proposal-line-decision][value="accepted"]').forEach(function(input){input.checked=true;});renderDecisionTotals(selectedDecisionSummary());recordDecision();},'btn btn-secondary');allButton.id='proposal-accept-all';var saveButton=b('Guardar decisión',recordDecision,'btn btn-primary');saveButton.id='proposal-save-decision';host.append(allButton,saveButton,n('p','proposal-privacy','La decisión queda asociada a esta versión. Los conceptos pendientes o rechazados nunca se enviarán a Caja; para decidirlos después prepara una nueva versión.'));}
    else if(ctx.decision)host.append(n('p','proposal-decision-saved','Decisión registrada · '+new Date(ctx.decision.occurred_at||ctx.decision.created_at).toLocaleString('es-MX')));
    if(latest&&latest.event_type==='changes_requested'&&!ctx.decision)host.append(n('p','proposal-event-empty','El paciente solicitó cambios. Prepara una nueva versión antes de registrar otra decisión.'));
  }
  function renderEvents(){
    var host=document.getElementById('proposal-event-list');if(!host||!ctx)return;host.replaceChildren();
    var rows=ctx.events||[],latest=rows[rows.length-1],summary=currentDecisionSummary();ctx.decisionFinal=!!ctx.decision||(!!latest&&['accepted','declined','changes_requested'].includes(latest.event_type));
    var state=document.getElementById('proposal-decision-state');if(state){state.textContent=ctx.decision?summary.label:(latest?eventLabels[latest.event_type]:'Sin presentar');state.dataset.state=ctx.decision?summary.state:(latest?.event_type||'pending');}
    if(!rows.length)host.append(n('p','proposal-event-empty','Aún no hay una presentación registrada para esta versión.'));
    var tracking=document.querySelector('.proposal-tracking');if(tracking&&latest?.event_type==='presented')tracking.open=true;
    rows.slice().reverse().forEach(function(row){var item=n('article','proposal-event'),copy=n('div');copy.append(n('strong','',eventLabels[row.event_type]||row.event_type),n('small','',new Date(row.occurred_at).toLocaleString('es-MX')+' · '+(channelLabels[row.channel]||row.channel)));if(row.note)copy.append(n('p','',row.note));item.append(copy);host.append(item);});
    var type=document.getElementById('proposal-event-type');if(type){type.replaceChildren();type.append(new Option('Presentada al paciente','presented'));type.disabled=ctx.decisionFinal||rows.some(function(row){return row.event_type==='presented';});}
    var presentationControls=document.getElementById('proposal-presentation-controls');if(presentationControls)presentationControls.hidden=ctx.decisionFinal||rows.some(function(row){return row.event_type==='presented';});
    renderDecisionEditor();rememberSummary(ctx.row,summary);controls();
  }
  async function loadDecision(current){
    current.decision=null;current.decisionItems=[];current.decisionUnsupported=false;
    try{
      var decision=await checked(sb.from('smyl_proposal_decisions').select('*').eq('tenant_id',current.tenant).eq('proposal_id',current.row.id).eq('proposal_revision',current.row.revision).maybeSingle());
      if(decision){current.decision=decision;current.decisionItems=await checked(sb.from('smyl_proposal_decision_items').select('decision_id,proposal_item_id,item_status,item_snapshot').eq('tenant_id',current.tenant).eq('decision_id',decision.id))||[];}
    }catch(error){if(isMissingDecisionFeature(error))current.decisionUnsupported=true;else throw error;}
  }
  async function loadEvents(){
    if(!ctx||!ctx.row.revision)return;var current=ctx;current.eventsLoading=true;controls();
    try{var rows=await checked(sb.from('smyl_proposal_events').select('id,proposal_id,proposal_revision,event_type,channel,note,occurred_at,created_at').eq('tenant_id',current.tenant).eq('proposal_id',current.row.id).eq('proposal_revision',current.row.revision).order('occurred_at',{ascending:true}).order('created_at',{ascending:true}));await loadDecision(current);if(ctx!==current)return;current.events=rows||[];renderEvents();}
    catch(_){if(ctx===current){var host=document.getElementById('proposal-event-list');if(host)host.replaceChildren(notice('No se pudo cargar el seguimiento.',true));}}
    finally{current.eventsLoading=false;if(ctx===current)controls();}
  }
  async function recordDecision(){
    if(!ctx||ctx.busy||ctx.historical||!ctx.access.followup||ctx.row.status!=='approved'||ctx.dirty||ctx.stale||ctx.decisionFinal||ctx.decisionUnsupported)return;
    var values=decisionRowsFromForm(),channel=document.getElementById('proposal-event-channel').value,note=document.getElementById('proposal-event-note').value.trim(),summary=selectedDecisionSummary();
    if(!values.accepted.length&&!values.rejected.length){feedback('Marca al menos un concepto como aceptado o no aceptado. Puedes dejar los demás para decidir después.',true);return;}
    if(!values.accepted.length&&values.rejected.length&&!note){feedback('Escribe brevemente el motivo cuando no se acepta ningún concepto.',true);return;}
    var message=summary.state==='accepted'?'Guardar la aceptación de todos los conceptos?':summary.state==='partial'?'Guardar esta aceptación parcial? Caja solo podrá cobrar '+values.accepted.length+' concepto(s).':'Guardar que estos conceptos no fueron aceptados?';
    if(!confirm(message))return;
    var current=ctx,signature=JSON.stringify([values.accepted.slice().sort(),values.rejected.slice().sort(),values.pending.slice().sort(),channel,note]);
    if(!current.decisionDraftOperation||current.decisionDraftOperation.signature!==signature)current.decisionDraftOperation={id:crypto.randomUUID(),occurredAt:new Date().toISOString(),signature:signature};
    var operation=current.decisionDraftOperation;current.busy=true;controls();
    try{
      var saved=await checked(sb.rpc('smyl_record_proposal_decision_v1',{p_operation_id:operation.id,p_proposal_id:current.row.id,p_proposal_revision:current.row.revision,p_accepted_item_ids:values.accepted,p_rejected_item_ids:values.rejected,p_pending_item_ids:values.pending,p_channel:channel,p_note:note,p_occurred_at:operation.occurredAt}));if(Array.isArray(saved))saved=saved[0];if(!saved||saved.proposal_id!==current.row.id||saved.proposal_revision!==current.row.revision)throw new Error('Unconfirmed proposal decision');
      if(ctx!==current)return;await loadDecision(current);current.decisionDraftOperation=null;document.getElementById('proposal-event-note').value='';renderEvents();var finalSummary=publishDecisionSummary();feedback(finalSummary.state==='partial'?'Decisión parcial guardada. Caja solo podrá crear cargos por los conceptos aceptados.':'Decisión guardada por concepto.');
    }catch(error){if(ctx===current)feedback(errorText(error),true);}
    finally{current.busy=false;if(ctx===current)controls();}
  }
  async function recordEvent(){
    if(!ctx||ctx.busy||ctx.historical||!ctx.access.followup||ctx.row.status!=='approved'||ctx.dirty||ctx.stale||ctx.decisionFinal)return;
    var type=document.getElementById('proposal-event-type').value,channel=document.getElementById('proposal-event-channel').value,note=document.getElementById('proposal-event-note').value.trim();
    if(['declined','changes_requested'].includes(type)&&!note){feedback('Explica brevemente el motivo para conservar el contexto del seguimiento.',true);return;}
    var message=type==='presented'?'Registrar que esta versión fue presentada al paciente?':'Registrar “'+eventLabels[type]+'”? Esta decisión quedará en el historial de la versión.';
    if(!confirm(message))return;
    var current=ctx,eventId=crypto.randomUUID();current.busy=true;controls();
    try{var saved=await checked(sb.rpc('smyl_record_proposal_event',{p_event_id:eventId,p_proposal_id:current.row.id,p_proposal_revision:current.row.revision,p_event_type:type,p_channel:channel,p_note:note,p_occurred_at:new Date().toISOString()}));if(Array.isArray(saved))saved=saved[0];if(!saved||saved.id!==eventId||saved.proposal_id!==current.row.id||saved.proposal_revision!==current.row.revision)throw new Error('Unconfirmed proposal event');if(ctx!==current)return;current.events=(current.events||[]).concat(saved);document.getElementById('proposal-event-note').value='';renderEvents();feedback(type==='presented'?'Presentación registrada. Ahora puedes capturar la decisión informada por el paciente.':'Decisión registrada para esta versión.');}
    catch(error){if(ctx===current)feedback(errorText(error),true);}
    finally{current.busy=false;if(ctx===current)controls();}
  }
  // El estado se calcula en SmylProposalModel.stage (probado en tests/smyl-quote-stages.test.mjs).
  var quotePlans=new Map(),quoteBatches=new Map(),quoteDecisions=new Map(),quoteFinanceVisible=true;
  function proposalPlanKey(row){return String(row.patient_id||'')+':'+String(row.plan_revision||'');}
  async function loadProposalPlans(tenant,rows){
    quotePlans=new Map();if(!rows.length)return;
    var patientIds=Array.from(new Set(rows.map(function(row){return row.patient_id;}).filter(Boolean))),revisions=Array.from(new Set(rows.map(function(row){return row.plan_revision;}).filter(Boolean)));
    if(!patientIds.length||!revisions.length)return;
    var currentRows=[],versionRows=[];
    try{currentRows=await checked(sb.from('smyl_clinical_plans').select('patient_id,revision,status,treatment_id').eq('tenant_id',tenant).in('patient_id',patientIds));}
    catch(_){try{currentRows=await checked(sb.from('smyl_clinical_plans').select('patient_id,revision,status').eq('tenant_id',tenant).in('patient_id',patientIds));}catch(__){currentRows=[];}}
    try{versionRows=await checked(sb.from('smyl_clinical_versions').select('patient_id,revision,status,treatment_id').eq('tenant_id',tenant).in('patient_id',patientIds).in('revision',revisions));}
    catch(_){try{versionRows=await checked(sb.from('smyl_clinical_versions').select('patient_id,revision,status').eq('tenant_id',tenant).in('patient_id',patientIds).in('revision',revisions));}catch(__){versionRows=[];}}
    var currentByPatient=new Map((currentRows||[]).map(function(plan){return [plan.patient_id,plan];})),versions=new Map((versionRows||[]).map(function(plan){return [String(plan.patient_id)+':'+String(plan.revision),plan];}));
    rows.forEach(function(row){
      var current=currentByPatient.get(row.patient_id)||null,version=versions.get(proposalPlanKey(row))||null,sameTreatment=!row.treatment_id||!current||!current.treatment_id||current.treatment_id===row.treatment_id;
      // En el capítulo activo sí se compara con el plan corriente para detectar
      // cambios. En capítulos cerrados se usa la versión inmutable que originó
      // la cotización, sin marcarla obsoleta por el capítulo siguiente.
      quotePlans.set(proposalPlanKey(row),sameTreatment?(current||version):(version||null));
    });
  }
  function proposalStage(row,event){
    var sig=shareSignals.get(row.id);
    return M.stage({row:row,event:event,decision:quoteDecisions.get(row.id+':'+row.revision)||null,share:sig||null,plan:quotePlans.get(proposalPlanKey(row))||null,batch:quoteBatches.get(row.id+':'+row.revision)||null,financeVisible:quoteFinanceVisible});
  }
  // ── Cotizaciones: tablero con importes, días sin respuesta y acciones rápidas por etapa ──
  var quoteChats={};
  function quoteAge(iso){var t=new Date(iso||0).getTime();return t>0?Math.max(0,Math.floor((Date.now()-t)/86400000)):null;}
  function quoteAgeLabel(d){return d===null?'':d===0?'hoy':d===1?'ayer':'hace '+d+' días';}
  function quoteFirstName(row){return String(row.patient_name||'').trim().split(/\s+/)[0]||'';}
  function quoteTitle(row){return String(row.document&&row.document.title||'Plan de tratamiento').replace(/\s+/g,' ').trim().slice(0,80);}
  function quoteClinic(row){var t=window.tenantData||{},c=t.config||{};return String(row.clinic_name||c.consultorio||t.nombre||'tu clínica').trim();}
  function quoteTotal(row){return row.document.items.some(function(i){return i.unit_cents===null;})?null:row.total_cents;}
  // ── Seguimiento de cotizaciones presentadas: 3, 7 y 15 días sin respuesta ──
  var QUOTE_TIERS=[3,7,15],quoteFollowups=new Map();
  var shareSignals=new Map();
  function followupKey(row){return row.id+':'+row.revision;}
  // item: {event,stage}; followups: lista de {followed_at} de esa versión (cualquier orden).
  function quoteFollowupState(stageKey,event,followups){
    if(stageKey!=='awaiting'||!event)return {due:false,count:0,exhausted:false,label:''};
    var d=quoteAge(event.occurred_at),list=(followups||[]).slice().sort(function(a,b){return String(b.followed_at).localeCompare(String(a.followed_at));}),k=list.length,last=k?quoteAge(list[0].followed_at):null;
    if(d===null)return {due:false,count:k,exhausted:false,label:''};
    if(k>=QUOTE_TIERS.length)return {due:false,count:k,exhausted:true,label:'Ya se dieron '+k+' seguimientos: registra la respuesta o ciérrala.'};
    var due=d>=QUOTE_TIERS[k]&&(k===0||(last!==null&&last>=3));
    var label=due?'Seguimiento '+(k+1)+' de '+QUOTE_TIERS.length+' recomendado.':(k?'Último seguimiento '+quoteAgeLabel(last)+' ('+k+' de '+QUOTE_TIERS.length+').':'');
    return {due:due,count:k,exhausted:false,label:label};
  }
  var QUOTE_URGENT=['changes_requested','expired','stale','link_accepted','interested'];
  function quoteNeedsAttention(stageKey,fu){return !!(fu&&fu.due)||QUOTE_URGENT.includes(stageKey);}
  function renderQuoteBadge(count){
    document.querySelectorAll('.pro-app-nav [data-route="propuestas"]').forEach(function(button){
      var badge=button.querySelector('.pro-nav-count');if(!badge){badge=n('span','pro-nav-count');button.append(badge);}
      badge.textContent=count>99?'99+':String(count);badge.hidden=!count;badge.setAttribute('aria-label',count+(count===1?' cotización requiere seguimiento':' cotizaciones requieren seguimiento'));
    });
  }
  // Contador del menú: consulta ligera (sólo la vigencia del documento) cada 10 minutos con la pestaña visible.
  var quoteNeedCount=0;
  var quoteBadgeBusy=false;
  async function refreshQuoteBadge(){
    if(quoteBadgeBusy||document.visibilityState!=='visible'||typeof tenantId==='undefined'||!tenantId||!window.sb)return;quoteBadgeBusy=true;
    try{
      var tenant=tenantId,access=await capabilities(tenant);if(!access.read){renderQuoteBadge(0);return;}
      var rows=await checked(sb.from('smyl_proposals').select('id,patient_id,treatment_id,plan_revision,revision,status,valid:document->>valid_until').eq('tenant_id',tenant).eq('status','approved').order('updated_at',{ascending:false}).limit(100));
      if(!rows.length){renderQuoteBadge(0);return;}
      var ids=rows.map(function(r){return r.id;});
      var events=await checked(sb.from('smyl_proposal_events').select('proposal_id,proposal_revision,event_type,occurred_at,created_at').eq('tenant_id',tenant).in('proposal_id',ids).order('occurred_at',{ascending:false}).order('created_at',{ascending:false}));
      var follows=[];try{follows=await checked(sb.from('smyl_proposal_followups').select('proposal_id,proposal_revision,followed_at').eq('tenant_id',tenant).in('proposal_id',ids));}catch(_){follows=[];}
      var latest=new Map(),byKey=new Map();(events||[]).forEach(function(e){var k=e.proposal_id+':'+e.proposal_revision;if(!latest.has(k))latest.set(k,e);});
      (follows||[]).forEach(function(f){var k=f.proposal_id+':'+f.proposal_revision;if(!byKey.has(k))byKey.set(k,[]);byKey.get(k).push(f);});
      try{await loadProposalPlans(tenant,rows);}catch(_){quotePlans=new Map();}
      var count=0;rows.forEach(function(r){var k=r.id+':'+r.revision,ev=latest.get(k),stage=proposalStage({id:r.id,patient_id:r.patient_id,plan_revision:r.plan_revision,revision:r.revision,status:r.status,document:{valid_until:r.valid}},ev);if(quoteNeedsAttention(stage.key,quoteFollowupState(stage.key,ev,byKey.get(k))))count++;});
      try{if(access.write){var need=await checked(sb.rpc('smyl_patients_needing_quote',{p_limit:50}));quoteNeedCount=(need||[]).length;}}catch(_){quoteNeedCount=0;}
      renderQuoteBadge(count+quoteNeedCount);
    }catch(_){}finally{quoteBadgeBusy=false;}
  }
  function proposalDashboard(rows,latestEvents,list,access){
    var items=rows.map(function(row){return {row:row,event:null,stage:null,fu:null};});
    function restage(){items.forEach(function(item){item.event=latestEvents.get(item.row.id+':'+item.row.revision);item.stage=proposalStage(item.row,item.event);item.fu=quoteFollowupState(item.stage.key,item.event,quoteFollowups.get(followupKey(item.row)));});updateBadge();}
    function updateBadge(){renderQuoteBadge(items.filter(function(item){return quoteNeedsAttention(item.stage.key,item.fu);}).length+quoteNeedCount);}
    restage();
    var metrics=n('section','proposal-metrics');
    function sum(list2){return list2.reduce(function(s,item){var t=quoteTotal(item.row);return s+(t||0);},0);}
    function renderMetrics(){
      var decisions=items.filter(function(item){return ['accepted','partial','converted','declined','changes_requested'].includes(item.stage.key);}),accepted=items.filter(function(item){return item.stage.key==='accepted'||item.stage.key==='partial'||item.stage.key==='converted';}).length,rate=decisions.length?Math.round(accepted*100/decisions.length):null;
      var ready=items.filter(function(item){return item.stage.key==='ready';}),awaiting=items.filter(function(item){return item.stage.key==='awaiting';}),stale=awaiting.filter(function(item){var d=quoteAge(item.event&&item.event.occurred_at);return d!==null&&d>=5;});
      metrics.replaceChildren();[
        ['Por presentar',ready.length,ready.length?M.money(sum(ready))+' · versiones aprobadas':'versiones aprobadas'],
        ['Esperando respuesta',awaiting.length,awaiting.length?M.money(sum(awaiting))+(stale.length?' · '+stale.length+' sin respuesta hace 5+ días':' · presentadas sin decisión'):'presentadas sin decisión'],
        ['Requieren acción',items.filter(function(item){return ['expired','changes_requested','draft','stale','link_accepted','interested'].includes(item.stage.key);}).length,'respuestas por enlace, cambios, planes actualizados o borradores'],
        ['Aceptación',rate===null?'—':rate+'%',decisions.length+' decisiones registradas']
      ].forEach(function(metric){var card=n('article');card.append(n('span','',metric[0]),n('strong','',String(metric[1])),n('small','',metric[2]));metrics.append(card);});
    }
    var toolbar=n('div','proposal-list-toolbar'),filters=n('div','proposal-filters'),search=n('input');search.type='search';search.placeholder='Buscar paciente o propuesta';search.setAttribute('aria-label','Buscar cotizaciones');
    var currentFilter='action';[['action','Por atender'],['followup','Dar seguimiento'],['all','Todas'],['accepted','Aceptadas'],['draft','Borradores']].forEach(function(entry){var button=b(entry[1],function(){currentFilter=entry[0];filters.querySelectorAll('button').forEach(function(item){item.setAttribute('aria-pressed',String(item===button));});render();});button.setAttribute('aria-pressed',String(entry[0]===currentFilter));filters.append(button);});toolbar.append(filters,search);
    async function record(item,type,channel,note){
      var eventId=crypto.randomUUID(),saved=await checked(sb.rpc('smyl_record_proposal_event',{p_event_id:eventId,p_proposal_id:item.row.id,p_proposal_revision:item.row.revision,p_event_type:type,p_channel:channel,p_note:note||'',p_occurred_at:new Date().toISOString()}));
      if(Array.isArray(saved))saved=saved[0];if(!saved||saved.id!==eventId||saved.proposal_id!==item.row.id)throw new Error('Unconfirmed proposal event');
      latestEvents.set(item.row.id+':'+item.row.revision,saved);restage();renderMetrics();renderBanner();render();return saved;
    }
    async function logFollowup(item,channel){
      var at=await checked(sb.rpc('smyl_log_proposal_followup',{p_proposal_id:item.row.id,p_proposal_revision:item.row.revision,p_channel:channel}));
      var key=followupKey(item.row),list=(quoteFollowups.get(key)||[]).concat({followed_at:typeof at==='string'?at:new Date().toISOString()});quoteFollowups.set(key,list);restage();renderBanner();render();
    }
    function followupDialog(item){
      var dialog=n('dialog','proposal-quick-dialog'),form=n('form');form.append(n('h3','','Registrar seguimiento · '+item.row.patient_name),n('p','','Anota que ya le diste seguimiento a esta cotización (por ejemplo, una llamada). Sirve para no repetir avisos y planear el siguiente.'));
      var chan=n('select');[['phone','Llamada'],['whatsapp','WhatsApp'],['in_person','En consulta'],['email','Correo'],['other','Otro']].forEach(function(o){chan.append(new Option(o[1],o[0]));});var cl=n('label','','Canal');cl.append(chan);form.append(cl);
      var error=n('p','proposal-quick-error');error.setAttribute('role','alert');error.hidden=true;form.append(error);
      var actions=n('div','proposal-quick-actions'),cancel=n('button','btn btn-secondary','Cancelar'),ok=n('button','btn btn-primary','Guardar');cancel.type='button';ok.type='submit';actions.append(cancel,ok);form.append(actions);dialog.append(form);
      cancel.onclick=function(){dialog.close();};dialog.addEventListener('close',function(){dialog.remove();});
      form.onsubmit=async function(ev){ev.preventDefault();ok.disabled=true;error.hidden=true;try{await logFollowup(item,chan.value);dialog.close();}catch(err){ok.disabled=false;error.textContent=errorText(err);error.hidden=false;}};
      document.body.append(dialog);if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');
    }
    function decisionDialog(item,mode){
      var dialog=n('dialog','proposal-quick-dialog'),form=n('form'),title=mode==='presented'?'Marcar como presentada':'Registrar respuesta del paciente';
      form.append(n('h3','',title+' · '+item.row.patient_name),n('p','','Se guarda en el historial de esta versión. No es una firma ni un consentimiento.'));
      var kind=null;
      if(mode==='decision'){var sel=n('select');[['accepted','Aceptó'],['changes_requested','Pidió cambios'],['declined','No aceptó']].forEach(function(o){sel.append(new Option(o[1],o[0]));});sel.setAttribute('aria-label','Respuesta');kind=sel;var lab=n('label','','Respuesta');lab.append(sel);form.append(lab);}
      var chan=n('select');[['in_person','En consulta'],['whatsapp','WhatsApp'],['phone','Teléfono'],['email','Correo'],['other','Otro']].forEach(function(o){chan.append(new Option(o[1],o[0]));});var cl=n('label','','Canal');cl.append(chan);form.append(cl);
      var note=n('textarea');note.rows=3;note.maxLength=1000;note.placeholder=mode==='presented'?'Nota opcional':'Motivo o nota (obligatoria si pidió cambios o no aceptó)';var nl=n('label','','Nota');nl.append(note);form.append(nl);
      var error=n('p','proposal-quick-error');error.setAttribute('role','alert');error.hidden=true;form.append(error);
      var actions=n('div','proposal-quick-actions'),cancel=n('button','btn btn-secondary','Cancelar'),ok=n('button','btn btn-primary','Guardar');cancel.type='button';ok.type='submit';actions.append(cancel,ok);form.append(actions);dialog.append(form);
      cancel.onclick=function(){dialog.close();};dialog.addEventListener('close',function(){dialog.remove();});
      form.onsubmit=async function(ev){ev.preventDefault();var type=mode==='presented'?'presented':kind.value,text=note.value.trim();if((type==='declined'||type==='changes_requested')&&!text){error.textContent='Escribe el motivo para dejarlo en el historial.';error.hidden=false;return;}ok.disabled=true;error.hidden=true;
        try{await record(item,type,chan.value,text);dialog.close();}catch(err){ok.disabled=false;error.textContent=errorText(err);error.hidden=false;}};
      document.body.append(dialog);if(dialog.showModal)dialog.showModal();else dialog.setAttribute('open','');
    }
    function whatsapp(item){
      var link=quoteChats[item.row.patient_id];if(!link||link.channel!=='whatsapp'||!window.SmylInbox||typeof window.SmylInbox.sendTemplate!=='function')return;
      var follow=item.stage.key==='awaiting',names=follow?['cotizacion_seguimiento_v1','cotizacion_lista_v1']:['cotizacion_lista_v1'];
      window.SmylInbox.sendTemplate(link.conversation,{preferred:names,variables:[quoteFirstName(item.row),quoteTitle(item.row),quoteClinic(item.row)],missingText:'No hay una plantilla de cotización aprobada todavía. Solicítala en Mensajería → Plantillas; Meta suele tardar de unos minutos a 48 horas.',
        onSent:function(){if(item.stage.key==='ready'&&access.followup){record(item,'presented','whatsapp','Enviada por WhatsApp desde Cotizaciones').catch(function(){});}else if(item.stage.key==='awaiting'&&access.followup){logFollowup(item,'whatsapp').catch(function(){});}}});
    }
    // El paciente aceptó en el enlace: el equipo lo confirma y queda como evento de la versión (presentada → aceptada).
    async function confirmLinkAcceptance(item){
      if(!confirm('¿Confirmaste con '+item.row.patient_name+' que acepta esta cotización? Se registrará como aceptada por enlace. No sustituye el consentimiento informado.'))return;
      try{
        if(!item.event||item.event.event_type!=='presented')await record(item,'presented','other','Compartida con el paciente por enlace');
        await record(item,'accepted','other','Aceptó en el enlace compartido; confirmado por el equipo');
      }catch(err){alert(errorText(err));}
    }
    function actionsFor(item){
      var key=item.stage.key,box=n('div','proposal-row-actions');
      box.append(b(key==='stale'&&access.write?'Actualizar con el plan':access.write||access.followup?'Abrir':'Consultar',function(){open(item.row.id);}));
      if(access.followup&&key==='link_accepted')box.append(b('Confirmar aceptación',function(){confirmLinkAcceptance(item);}));
      if(key==='interested'&&window.SmylSchedule&&typeof window.SmylSchedule.forPatient==='function')box.append(b('Agendar cita',function(){window.SmylSchedule.forPatient(item.row.patient_id);}));
      if(access.followup&&key==='interested'&&item.event&&item.event.event_type==='presented')box.append(b('Registrar respuesta',function(){decisionDialog(item,'decision');}));
      if(access.followup&&key==='ready')box.append(b('Marcar presentada',function(){decisionDialog(item,'presented');}));
      if(access.followup&&key==='awaiting')box.append(b('Registrar respuesta',function(){decisionDialog(item,'decision');}));
      if(access.followup&&key==='awaiting')box.append(b('Registré un seguimiento',function(){followupDialog(item);}));
      var link=quoteChats[item.row.patient_id];
      if(link&&link.channel==='whatsapp'&&(key==='ready'||key==='awaiting')&&window.SmylInbox&&typeof window.SmylInbox.sendTemplate==='function')box.append(b(key==='awaiting'?'Dar seguimiento por WhatsApp':'Enviar por WhatsApp',function(){whatsapp(item);}));
      if((key==='accepted'||key==='partial')&&window.SmylFinance&&typeof window.SmylFinance.fromProposal==='function')box.append(b('Iniciar tratamiento',function(){window.SmylFinance.fromProposal(item.row.id,{guided:true});},'btn btn-primary'));
      if(key==='converted'&&access.finance&&window.SmylFinance&&typeof window.SmylFinance.fromProposal==='function')box.append(b('Anticipo y cita',function(){window.SmylFinance.fromProposal(item.row.id,{guided:true});}));
      if(link&&window.SmylInbox&&typeof window.SmylInbox.open==='function')box.append(b('Abrir chat',function(){window.SmylInbox.open(link.conversation);}));
      return box;
    }
    function render(){var term=search.value.trim().toLocaleLowerCase('es-MX'),visible=items.filter(function(item){var matches=!term||(item.row.patient_name+' '+item.row.document.title).toLocaleLowerCase('es-MX').includes(term);if(!matches)return false;if(currentFilter==='all')return true;if(currentFilter==='action')return item.stage.action;if(currentFilter==='followup')return item.fu.due||QUOTE_URGENT.includes(item.stage.key);if(currentFilter==='accepted')return item.stage.key==='accepted'||item.stage.key==='partial'||item.stage.key==='converted';return item.stage.key==='draft';}).sort(function(a,b){return (a.stage.priority-(a.fu.due?3:0))-(b.stage.priority-(b.fu.due?3:0))||new Date(b.row.updated_at)-new Date(a.row.updated_at);});list.replaceChildren();if(!visible.length){list.append(notice(term?'No hay cotizaciones que coincidan con la búsqueda.':'No hay cotizaciones en este estado.'));return;}visible.forEach(function(item){var row=item.row,card=n('article','proposal-list-row'),text=n('div');var wait=item.stage.key==='awaiting'?quoteAge(item.event&&item.event.occurred_at):null;text.append(n('h2','',row.patient_name),n('p','',row.document.title+' · Versión '+row.revision+(row.branch_id&&listBranches.get(row.branch_id)&&listBranches.size>1?' · Sede '+listBranches.get(row.branch_id):'')),n('small','proposal-list-status',item.stage.label),n('small','proposal-list-detail',item.stage.detail+(wait!==null&&wait>=5?' Sin respuesta '+quoteAgeLabel(wait)+'.':'')+(item.fu.label?' '+item.fu.label:'')));text.children[2].dataset.state=item.stage.key;var sig=shareSignals.get(row.id);if(sig&&(sig.accepted||sig.interested||sig.opens)){var shareNote=n('small','proposal-list-detail proposal-share-note',sig.accepted?'Enlace: aceptó el plan · '+shareWhen(sig.accepted):sig.interested?'Enlace: le interesa y quiere agendar · '+shareWhen(sig.interested):'Enlace: lo abrió '+sig.opens+(sig.opens===1?' vez':' veces')+' · última '+shareWhen(sig.lastOpened));shareNote.style.cssText='font-weight:600;color:'+(sig.accepted?'#047857':sig.interested?'#B45309':'#475569');text.append(shareNote);}card.append(text,n('strong','',quoteTotal(row)===null?'Por completar':M.money(row.total_cents)),actionsFor(item));list.append(card);});}
    var banner=n('section','proposal-followup-banner');banner.hidden=true;
    function renderBanner(){
      var due=items.filter(function(item){return item.fu.due;}),other=items.filter(function(item){return QUOTE_URGENT.includes(item.stage.key);}).length;banner.replaceChildren();
      if(!due.length&&!other){banner.hidden=true;return;}
      var total=due.reduce(function(sumValue,item){return sumValue+(quoteTotal(item.row)||0);},0),text=n('div');
      text.append(n('strong','',due.length?due.length+(due.length===1?' cotización para dar seguimiento hoy':' cotizaciones para dar seguimiento hoy')+(total?' · '+M.money(total):''):other+(other===1?' cotización requiere revisión':' cotizaciones requieren revisión')),n('small','',due.length?'Presentadas sin respuesta a los 3, 7 o 15 días. Tú revisas y confirmas cada mensaje; nada se envía solo.':'Respondieron por el enlace, pidieron cambios, cambió su plan o venció la vigencia.'));
      banner.append(text,b('Ver',function(){currentFilter='followup';filters.querySelectorAll('button').forEach(function(item){item.setAttribute('aria-pressed',String(item.textContent==='Dar seguimiento'));});render();}));banner.hidden=false;
    }
    renderMetrics();renderBanner();
    search.addEventListener('input',render);return {metrics:metrics,banner:banner,toolbar:toolbar,render:render};
  }
  function editor(){
    var root=rootEl();root.replaceChildren();
    root.append(b(embed?'← Volver al paciente':'← Cotizaciones',function(){if(leave())backToList();},'clinic-back'));
    var header=n('header','proposal-heading'),title=n('div');title.append(n('p','pro-eyebrow','PREPARAR PROPUESTA'),n('h1','',ctx.row.patient_name));var badge=n('span','clinic-state');badge.id='proposal-state';header.append(title,badge);root.append(header);
    var message=n('div');message.id='proposal-feedback';root.append(message);
    var layout=n('div','proposal-layout'),form=n('fieldset','proposal-editor');form.id='proposal-form';
    var doc=M.normalize(ctx.row.document);ctx.row.document=doc;
    form.append(field('Título','proposal-title',doc.title));
    if(ctx.branches.length>1){
      var branchField=n('label','proposal-branch-field');branchField.append(n('span','','Sucursal'));
      var branchSelect=document.createElement('select');branchSelect.id='proposal-branch';branchSelect.append(new Option('Selecciona la sucursal…',''));
      ctx.branches.forEach(function(branch){branchSelect.append(new Option(branch.name,branch.id));});branchSelect.value=ctx.branchId||'';
      branchSelect.onchange=function(){
        var next=branchSelect.value,changes=next?repriceLines(next):[];
        if(changes.length&&!window.confirm('¿Actualizar '+changes.length+(changes.length===1?' precio':' precios')+' al precio de '+branchLabel(next)+'? Los precios que escribiste a mano no se cambian.')){}
        else changes.forEach(function(change){change[0].value=change[1];});
        ctx.branchId=next;changed();
      };
      branchField.append(branchSelect,n('small','','Define el precio de lista de cada concepto y dónde se atenderá.'));form.append(branchField);
    }
    form.append(field('Mensaje para el paciente · opcional','proposal-intro',doc.introduction,'textarea'));
    var quotation=n('div','clinic-section-heading');quotation.append(n('h2','','Tratamiento e inversión'),n('p','','La lista viene del Tratamiento: ahí se arma. Aquí ajustas el precio final, aplicas un descuento y envías. No se copian las notas clínicas internas.'));
    var items=n('div');items.id='proposal-items';
    // La lista se arma en Tratamiento. Aquí solo se actualiza desde él; los extras (material, laboratorio…) quedan aparte.
    var extras=n('details','clinic-secondary proposal-extras');extras.append(n('summary','','Agregar un concepto extra · material, laboratorio…'));
    var add=b('+ Concepto extra',function(){addLine();changed();});add.id='proposal-add';
    var addService=b('+ Servicio del catálogo',openServicePicker);addService.id='proposal-add-service';
    var extraRow=n('div','proposal-add-row');extraRow.append(addService,add);extras.append(n('p','proposal-extras-note','Solo para lo que no está en el plan. Los servicios del tratamiento se arman en Tratamiento y aquí se actualizan solos.'),extraRow);
    // Descuento general: baja el precio de cada concepto desde su precio de lista (aplicarlo otra vez no lo acumula; 0 % lo restaura).
    var discount=n('div','proposal-discount');discount.id='proposal-discount';
    var discLabel=n('label','','Descuento general'),discInput=document.createElement('input');discInput.type='number';discInput.id='proposal-discount-pct';discInput.min='0';discInput.max='90';discInput.step='1';discInput.placeholder='0';discInput.inputMode='numeric';discLabel.htmlFor=discInput.id;
    var discPct=n('span','proposal-discount-pct','%');
    var discApply=b('Aplicar descuento',function(){applyDiscount(discInput.value);},'btn btn-secondary');discApply.id='proposal-discount-apply';
    discount.append(discLabel,n('div','proposal-discount-field'),discApply,n('small','','Se calcula sobre el precio de lista de cada concepto. También puedes cambiar el precio de uno en su fila.'));discount.querySelector('.proposal-discount-field').append(discInput,discPct);
    form.append(quotation,items,discount,extras);
    var photo=n('details','clinic-secondary');photo.id='proposal-photo-details';photo.append(n('summary','','Comparación de sonrisa · opcional'));var casePick=n('div','proposal-case-pick');casePick.id='proposal-case-pick';casePick.hidden=true;photo.append(casePick);
    var include=n('label','clinic-confirm'),includeCheck=n('input');includeCheck.type='checkbox';includeCheck.id='proposal-include-photos';includeCheck.checked=!!doc.photos;include.append(includeCheck,document.createTextNode('Incluir foto original y simulación'));photo.append(include);
    var inputs=n('div');inputs.id='proposal-photo-inputs';
    inputs.append(notice('Carga las dos imágenes de este paciente. No se buscan casos por nombre ni se generan imágenes nuevas. Se guardarán de forma privada al guardar la propuesta.'));
    var vf=n('div','clinic-field'),vl=n('label','','Vista'),vs=n('select');vs.id='proposal-view';vl.htmlFor=vs.id;Object.entries(M.views).forEach(function(e){vs.append(new Option(e[1],e[0]));});vs.value=doc.photos?.view||'frontal';vf.append(vl,vs);inputs.append(vf);
    vs.addEventListener('change',function(){document.getElementById('proposal-pair-check').checked=false;});
    var upload=n('div','proposal-upload-pair');
    [['before','Fotografía original'],['simulation','Simulación generada']].forEach(function(entry){var wrap=n('div','clinic-field'),lbl=n('label','',entry[1]),input=n('input');input.type='file';input.accept='image/jpeg,image/png,image/webp';input.id='proposal-file-'+entry[0];lbl.htmlFor=input.id;input.addEventListener('change',function(){selectPhoto(entry[0],input.files[0]);});var image=n('img');image.id='proposal-photo-'+entry[0];image.alt=entry[1];image.hidden=true;wrap.append(lbl,input,image);upload.append(wrap);});
    var confirm=n('label','clinic-confirm'),check=n('input');check.type='checkbox';check.id='proposal-pair-check';check.checked=!!doc.photos;confirm.append(check,document.createTextNode('Verifiqué que ambas imágenes son de este paciente y de la misma vista. La segunda es una simulación.'));inputs.append(upload,confirm);photo.append(inputs);form.append(photo);
    var downField=n('label','proposal-branch-field');downField.append(n('span','','Anticipo al aceptar'));
    var downSelect=document.createElement('select');downSelect.id='proposal-down';downSelect.append(new Option('Sin anticipo',''));
    var downOptions=[10,20,30,40,50];if(Number.isInteger(doc.down_payment_pct)&&downOptions.indexOf(doc.down_payment_pct)<0&&doc.down_payment_pct>0)downOptions.push(doc.down_payment_pct);
    downOptions.sort(function(a,c){return a-c;}).forEach(function(v){downSelect.append(new Option(v+' %',String(v)));});
    downSelect.value=Number.isInteger(doc.down_payment_pct)&&doc.down_payment_pct>0?String(doc.down_payment_pct):'';
    downField.append(downSelect,n('small','','Lo que deja el paciente al aceptar. El resto se cobra al realizar cada concepto.'));
    form.append(field('Válida hasta','proposal-valid',doc.valid_until,'date'),downField,field('Qué incluye y condiciones','proposal-terms',doc.terms,'textarea'));
    var side=n('aside','proposal-summary');side.append(n('p','pro-eyebrow','TODO EN UNA PROPUESTA'),n('h2','','Lista para conversar.'));var total=n('strong');total.id='proposal-estimate';var downNoteEl=n('p','proposal-down-note');downNoteEl.id='proposal-down-note';var discNoteEl=n('p','proposal-down-note proposal-discount-note');discNoteEl.id='proposal-discount-note';side.append(total,discNoteEl,downNoteEl,n('p','','MXN · Importe estimado. Aclara en las condiciones lo incluido, impuestos y forma de pago.'));
    var saveButton=b('Guardar borrador',function(){save(false);});saveButton.id='proposal-save';var previewButton=b('Vista previa y revisión',preview,'btn btn-primary');previewButton.id='proposal-preview';var exportButton=b('Guardar como PDF',exportPDF);exportButton.id='proposal-export';var shareButton=b('Compartir con el paciente',openShare);shareButton.id='proposal-share';side.append(saveButton,previewButton,exportButton,shareButton,n('p','proposal-privacy','El paciente solo verá la propuesta. Antecedentes y notas internas no se incluyen.'));
    var tracking=n('details','proposal-tracking proposal-fold'),trackingHead=n('summary','proposal-fold-head'),trackingTitle=n('div');trackingTitle.append(n('p','pro-eyebrow','SEGUIMIENTO'),n('h2','','Decisión del paciente'));var decision=n('span','proposal-decision-state','Sin presentar');decision.id='proposal-decision-state';decision.dataset.state='pending';trackingHead.append(trackingTitle,decision);var eventList=n('div','proposal-event-list');eventList.id='proposal-event-list';eventList.append(n('p','proposal-event-empty','Aprueba la propuesta para iniciar el seguimiento.'));var typeWrap=n('label','clinic-field'),typeLabel=n('span','','Resultado'),typeSelect=n('select');typeSelect.id='proposal-event-type';typeSelect.append(new Option('Presentada al paciente','presented'));typeWrap.append(typeLabel,typeSelect);var channelWrap=n('label','clinic-field'),channelLabel=n('span','','Medio'),channelSelect=n('select');channelSelect.id='proposal-event-channel';Object.entries(channelLabels).forEach(function(entry){channelSelect.append(new Option(entry[1],entry[0]));});channelWrap.append(channelLabel,channelSelect);var noteWrap=n('label','clinic-field'),noteLabel=n('span','','Nota de la conversación · opcional'),note=n('textarea');note.id='proposal-event-note';note.maxLength=1000;note.rows=3;note.placeholder='Acuerdo, duda o motivo comunicado por el paciente';noteWrap.append(noteLabel,note);var presentationControls=n('div','proposal-presentation-controls');presentationControls.id='proposal-presentation-controls';var eventButton=b('Registrar presentación',recordEvent);eventButton.id='proposal-record-event';presentationControls.append(typeWrap,eventButton);var lineDecisions=n('div','proposal-line-decisions');lineDecisions.id='proposal-line-decisions';tracking.append(trackingHead,eventList,presentationControls,channelWrap,noteWrap,lineDecisions,n('p','proposal-privacy','Es un registro del equipo sobre lo comunicado por el paciente. No sustituye firma, consentimiento informado ni autorización clínica.'));side.append(tracking);
    var activation=n('details','proposal-activation proposal-fold'),activationHead=n('summary','proposal-fold-head'),activationTitle=n('div');activationTitle.append(n('p','pro-eyebrow','ACTIVACIÓN'),n('h2','','Iniciar tratamiento'));var activationState=n('span','proposal-decision-state','Esperando aceptación');activationState.id='proposal-activation-state';activationState.dataset.state='pending';activationHead.append(activationTitle,activationState);var activationCopy=n('p','proposal-activation-copy','Registra primero la presentación y la decisión por concepto. Aprobar internamente no autoriza cargos ni citas.');activationCopy.id='proposal-activation-copy';var activationActions=n('div','proposal-activation-actions'),chargeButton=b('Crear cargos en Caja',function(){if(!window.SmylFinance)return;if(ctx.decision)SmylFinance.fromProposal(ctx.row.id,{guided:true,decisionId:ctx.decision.id});else SmylFinance.fromProposal(ctx.row.id,{guided:true});}),scheduleButton=b('Agendar primera cita',function(){if(window.SmylSchedule)SmylSchedule.forPatient(ctx.row.patient_id);});chargeButton.id='proposal-to-charges';scheduleButton.id='proposal-to-schedule';activationActions.append(chargeButton,scheduleButton);activation.append(activationHead,activationCopy,activationActions,n('p','proposal-privacy','La aceptación no sustituye el consentimiento informado. Caja y Agenda vuelven a validar permisos, importes y disponibilidad.'));side.append(activation);
    if(window.SmylLana){var followup=b('Seguimiento por mensajería',function(){SmylLana.open();});followup.id='proposal-followup';side.append(followup);}
    var tools=n('details','clinic-secondary');tools.append(n('summary','',ctx.historical?'Opciones de consulta':'Actualizar o recargar'));if(!ctx.historical)tools.append(b('Usar plan revisado actual',refreshPlan));tools.append(b('Recargar propuesta guardada',function(){var id=ctx.row.id;if(leave())open(id);}));side.append(tools);
    layout.append(form,side);root.append(layout);doc.items.forEach(addLine);
    document.getElementById('proposal-title').maxLength=150;document.getElementById('proposal-intro').maxLength=3000;document.getElementById('proposal-terms').maxLength=3000;
    var hist=n('details','clinic-secondary');hist.id='proposal-versions';hist.append(n('summary','','Historial de propuestas'));var list=n('div');list.id='proposal-version-list';hist.append(list);hist.addEventListener('toggle',versions);root.append(hist);
    form.addEventListener('input',changed);form.addEventListener('change',changed);controls();
    if(ctx.historical)feedback('Esta cotización pertenece a un tratamiento cerrado. Se conserva en modo consulta y puede exportarse sin mezclarla con el capítulo activo.');
    else if(ctx.stale)feedback('Esta propuesta pertenece a otra versión del plan. Usa el plan revisado actual antes de aprobar o exportar.',true);
    else if(!doc.items.length)feedback('Este plan no tiene servicios con cobro. Arma la lista de servicios en Tratamiento y vuelve aquí; se actualiza sola.');
    if(ctx.row.revision)loadEvents();
    if(doc.photos){var current=ctx;assetsFor(ctx.row,ctx,false).then(function(assets){if(ctx!==current)return;Object.keys(assets).forEach(function(key){var img=document.getElementById('proposal-photo-'+key);img.src=assets[key];img.hidden=false;});}).catch(function(){if(ctx===current)feedback('No se pudieron cargar las fotos guardadas. La propuesta conserva sus referencias; vuelve a intentar antes de exportar.',true);});}
  }
  async function open(id,patientId){
    if(!tenantId)return;
    if(!leave())return;
    var tenant=tenantId,token=++sequence,root=rootEl();root.replaceChildren(skel('detail',{label:'Preparando propuesta'}));
    try{
      var access=await capabilities(tenant);if(!access.read||(!id&&!access.write)){root.replaceChildren(notice(access.read?'Tu rol puede consultar cotizaciones, pero no preparar una nueva.':'Tu rol no permite consultar cotizaciones.',true),b(embed?'Volver al paciente':'Volver a Cotizaciones',backToList));return;}
      var row=id?await checked(sb.from('smyl_proposals').select('*').eq('tenant_id',tenant).eq('id',id).single()):null;
      var patient=await checked(sb.from('camila_pacientes').select('id,nombre,apellido').eq('tenant_id',tenant).eq('id',row?row.patient_id:patientId).single());
      if(!patient)throw new Error('Patient not available');
      var currentPlan=await checked(sb.from('smyl_clinical_plans').select('*').eq('tenant_id',tenant).eq('patient_id',patient.id).maybeSingle()),plan=currentPlan,historical=false;
      if(row){
        try{
          var referencedPlan=await checked(sb.from('smyl_clinical_versions').select('*').eq('tenant_id',tenant).eq('patient_id',patient.id).eq('revision',row.plan_revision).maybeSingle()),sourceTreatment=row.treatment_id||(referencedPlan&&referencedPlan.treatment_id)||null;
          historical=!!referencedPlan&&(!currentPlan||(sourceTreatment&&currentPlan.treatment_id&&sourceTreatment!==currentPlan.treatment_id));
          if(historical||!currentPlan)plan=referencedPlan;
        }catch(_){}
      }
      if(token!==sequence||tenant!==tenantId)return;
      if(!plan||(!row&&plan.status!=='reviewed')){
        // Sin plan revisado no se cotiza: se explica y se lleva al expediente de ese paciente, no a la lista general.
        var who=[patient.nombre,patient.apellido].filter(Boolean).join(' ')||'este paciente',gate=n('section','proposal-plan-gate');
        gate.append(n('p','pro-eyebrow','ANTES DE COTIZAR'),n('h2','',plan?'El plan de '+who+' tiene cambios sin revisar':who+' todavía no tiene plan de tratamiento'),n('p','','La cotización toma los tratamientos, piezas y precios de la propuesta clínica revisada. Te llevamos a su expediente, en Tratamiento → Propuesta; al revisarla, pulsa «Cotizar ahora».'));
        var go=b('Ir a la propuesta de '+who,function(){openPlanForQuote(patient.id);},'btn btn-primary');go.id='proposal-gate-open';
        gate.append(go,b(embed?'Volver al paciente':'Volver a Cotizaciones',backToList));root.replaceChildren(gate);return;}
      if(token!==sequence||tenant!==tenantId)return;
      if(!row){var config=tenantData?.config||{};row={id:crypto.randomUUID(),tenant_id:tenant,patient_id:patient.id,treatment_id:plan.treatment_id||null,patient_name:[patient.nombre,patient.apellido].filter(Boolean).join(' '),clinic_name:config.consultorio||tenantData?.nombre||'Clínica dental',professional_name:config.doctor||'',plan_revision:plan.revision,revision:0,status:'draft',document:applyProposalDefaults(M.fromPlan(plan))};}else row.document=M.normalize(row.document);
      var branches=[],branchPrices=[];
      try{branches=await checked(sb.from('smyl_branches').select('id,name,is_default,address_line,city,state,phone').eq('tenant_id',tenant).eq('active',true).order('is_default',{ascending:false}).order('name'))||[];branchPrices=await checked(sb.from('smyl_service_branch_prices').select('service_id,branch_id,price').eq('tenant_id',tenant))||[];}catch(_){branchPrices=[];}
      var scopeBranch=window.SmylBranchScope&&typeof SmylBranchScope.get==='function'?SmylBranchScope.get():null,mineBranch=scopeBranch&&scopeBranch!==SmylBranchScope.ALL&&branches.some(function(b){return b.id===scopeBranch;})?scopeBranch:'';
      // La cotización nace en el consultorio activo de la persona (los precios siguen a la sucursal); si no hay, la predeterminada.
      var initialBranch=row.branch_id||mineBranch||(branches.length>1?((branches.find(function(b){return b.is_default;})||{}).id||''):((branches[0]&&branches[0].id)||null));
      ctx={branches:branches,branchPrices:branchPrices,branchId:initialBranch,row:row,tenant:tenant,plan:plan,access:access,historical:historical,files:{},photoPaths:row.document.photos,saved:JSON.stringify(row.document),dirty:!id,busy:false,events:[],eventsLoading:false,decision:null,decisionItems:[],decisionDraftOperation:null,decisionUnsupported:false,decisionFinal:false,stale:!historical&&(plan.status!=='reviewed'||row.plan_revision!==plan.revision)};if(!id&&ctx.branchId)repriceDocument(ctx.row.document,ctx.branchId);editor();if(access.write&&!historical)loadCaseOptions();
    }catch(error){if(token===sequence)root.replaceChildren(notice(errorText(error),true),b(embed?'Volver al paciente':'Volver a Cotizaciones',backToList));}
  }
  function toQuoteSection(rows){
    var sec=n('section','proposal-toquote'),head=n('header'),copy=n('div');
    copy.append(n('strong','','Por cotizar · '+rows.length),n('p','','Planes revisados con tratamientos que requieren presupuesto y todavía no tienen cotización.'));head.append(copy);sec.append(head);
    var list=n('ul'),shown=rows.slice(0,5);
    function row(r){var li=n('li'),text=n('div');text.append(n('strong','',r.patient_name||'Paciente'),n('small','',(r.concepts||[]).slice(0,4).join(' · ')+((r.concepts||[]).length>4?' · …':'')));li.append(text,b('Preparar presupuesto',function(){window.SmylProposals.forPatient(r.patient_id);},'btn btn-primary btn-sm'));return li;}
    shown.forEach(function(r){list.append(row(r));});sec.append(list);
    if(rows.length>shown.length){var more=b('Ver los '+(rows.length-shown.length)+' restantes',function(){rows.slice(5).forEach(function(r){list.append(row(r));});more.remove();},'btn btn-secondary btn-sm');sec.append(more);}
    return sec;
  }
  async function loadList(){
    var root=document.getElementById('p-propuestas');root.replaceChildren();
    var head=n('header','proposal-heading'),copy=n('div');copy.append(n('p','pro-eyebrow','SEGUIMIENTO COMERCIAL'),n('h1','','Cotizaciones'),n('p','','Seguimiento de lo que preparaste para tus pacientes. Cada cotización nace del plan clínico revisado del paciente.'));head.append(copy);root.append(head);
    if(!tenantId){root.append(notice('Inicia sesión para consultar las propuestas de tu clínica.'));return;}
    var tenant=tenantId,token=++sequence;
    if(window.SmylLana)head.append(b('Seguimiento por mensajería',function(){SmylLana.open();},'btn btn-secondary lana-entry'));
    var launch=n('div','proposal-launch proposal-from-patient'),launchCopy=n('div');
    launchCopy.append(n('strong','','Nueva cotización'),n('p','','Elige al paciente y se abre con los tratamientos de su plan revisado. Si aún no tiene plan, te llevamos a su expediente para revisarlo.'));
    var newQuote=b('Nueva cotización',function(){if(window.SmylCareTasks&&typeof window.SmylCareTasks.open==='function')window.SmylCareTasks.open('quote');else ir('pacientes');},'btn btn-primary');newQuote.id='proposal-new';
    launch.append(launchCopy,newQuote);root.append(launch);
    var list=n('div','proposal-list');root.append(list);list.append(skel('cards',{count:4,label:'Cargando propuestas'}));
    try{
      var access=await capabilities(tenant);if(!access.read){list.replaceChildren(notice('Tu rol no permite consultar cotizaciones.',true));launch.hidden=true;return;}if(!access.write)launch.hidden=true;
      var rows=await checked(sb.from('smyl_proposals').select('id,patient_id,treatment_id,patient_name,clinic_name,plan_revision,revision,status,total_cents,updated_at,document,branch_id').eq('tenant_id',tenant).order('updated_at',{ascending:false}).limit(100));
      listBranches=new Map();try{(await checked(sb.from('smyl_branches').select('id,name').eq('tenant_id',tenant))||[]).forEach(function(b){listBranches.set(b.id,b.name);});}catch(_){}
      var events=rows.length?await checked(sb.from('smyl_proposal_events').select('proposal_id,proposal_revision,event_type,channel,note,occurred_at,created_at').eq('tenant_id',tenant).in('proposal_id',rows.map(function(row){return row.id;})).order('occurred_at',{ascending:false}).order('created_at',{ascending:false})):[];
      var latestEvents=new Map();(events||[]).forEach(function(event){var key=event.proposal_id+':'+event.proposal_revision;if(!latestEvents.has(key))latestEvents.set(key,event);});
      quoteDecisions=new Map();
      try{
        var decisions=rows.length?await checked(sb.from('smyl_proposal_decisions').select('*').eq('tenant_id',tenant).in('proposal_id',rows.map(function(row){return row.id;}))):[],decisionIds=(decisions||[]).map(function(row){return row.id;}),decisionItems=decisionIds.length?await checked(sb.from('smyl_proposal_decision_items').select('decision_id,proposal_item_id,item_status,item_snapshot').eq('tenant_id',tenant).in('decision_id',decisionIds)):[],itemsByDecision=new Map();
        (decisionItems||[]).forEach(function(item){if(!itemsByDecision.has(item.decision_id))itemsByDecision.set(item.decision_id,[]);itemsByDecision.get(item.decision_id).push(item);});
        (decisions||[]).forEach(function(decision){var row=rows.find(function(candidate){return candidate.id===decision.proposal_id&&candidate.revision===decision.proposal_revision;});if(!row)return;var summary=M.decisionSummary(row.document,decision,itemsByDecision.get(decision.id)||[],latestEvents.get(row.id+':'+row.revision));quoteDecisions.set(row.id+':'+row.revision,summary);rememberSummary(row,summary);});
        rows.forEach(function(row){if(!quoteDecisions.has(row.id+':'+row.revision))rememberSummary(row,M.decisionSummary(row.document,null,[],latestEvents.get(row.id+':'+row.revision)));});
      }catch(error){if(!isMissingDecisionFeature(error))throw error;quoteDecisions=new Map();}
      quoteFollowups=new Map();try{if(rows.length){var follows=await checked(sb.from('smyl_proposal_followups').select('proposal_id,proposal_revision,followed_at').eq('tenant_id',tenant).in('proposal_id',rows.map(function(row){return row.id;})));(follows||[]).forEach(function(f){var k=f.proposal_id+':'+f.proposal_revision;if(!quoteFollowups.has(k))quoteFollowups.set(k,[]);quoteFollowups.get(k).push(f);});}}catch(_){quoteFollowups=new Map();}
      // Plan del capítulo correspondiente (y el vigente solo cuando se trata del
      // mismo capítulo) más los lotes de cargos ya creados.
      quotePlans=new Map();quoteBatches=new Map();quoteFinanceVisible=!!access.finance;
      try{await loadProposalPlans(tenant,rows);}catch(_){quotePlans=new Map();}
      if(quoteFinanceVisible&&rows.length){try{(await checked(sb.from('smyl_proposal_charge_batches').select('proposal_id,proposal_revision,created_at').eq('tenant_id',tenant).in('proposal_id',rows.map(function(row){return row.id;})))||[]).forEach(function(batch){quoteBatches.set(batch.proposal_id+':'+batch.proposal_revision,batch);});}catch(_){quoteBatches=new Map();}}
      // Aviso de enlaces compartidos: qué pacientes abrieron su enlace, les interesa o aceptaron. Es informativo; si falla, la lista sigue igual.
      shareSignals=new Map();try{if(rows.length){var shares=await checked(sb.from('smyl_proposal_shares').select('proposal_id,proposal_revision,status,expires_at,open_count,last_opened_at,interested_at,accepted_at').eq('tenant_id',tenant).in('proposal_id',rows.map(function(row){return row.id;})).order('created_at',{ascending:false}));var currentRev=new Map(rows.map(function(row){return [row.id,row.revision];}));(shares||[]).forEach(function(sh){if(sh.proposal_revision!==currentRev.get(sh.proposal_id))return;var cur=shareSignals.get(sh.proposal_id)||{opens:0,interested:null,accepted:null,lastOpened:null};cur.opens+=sh.open_count||0;if(sh.interested_at&&(!cur.interested||sh.interested_at>cur.interested))cur.interested=sh.interested_at;if(sh.accepted_at&&(!cur.accepted||sh.accepted_at>cur.accepted))cur.accepted=sh.accepted_at;if(sh.last_opened_at&&(!cur.lastOpened||sh.last_opened_at>cur.lastOpened))cur.lastOpened=sh.last_opened_at;shareSignals.set(sh.proposal_id,cur);});}}catch(_){shareSignals=new Map();}
      var currentChats={};
      if(window.SmylInbox?.canAccess?.()){
        try{
          var ids=Array.from(new Set(rows.map(function(row){return row.patient_id;}).filter(Boolean)));
          if(ids.length){
            var handoffs=await checked(sb.from('camila_lana_handoffs').select('patient_id,lana_conversation_id,lana_channel,updated_at').eq('tenant_id',tenant).in('patient_id',ids).order('updated_at',{ascending:false}));
            (handoffs||[]).forEach(function(h){if(!currentChats[h.patient_id])currentChats[h.patient_id]={conversation:h.lana_conversation_id,channel:h.lana_channel};});
          }
        }catch(_){}
      }
      if(token!==sequence||tenant!==tenantId)return;list.replaceChildren();
      quoteChats=window.SmylInbox?.canAccess?.()?currentChats:{};
      // «Por cotizar»: planes revisados que llevan servicios con «Requiere presupuesto» y todavía no tienen cotización. Solo informa; nada se crea ni se envía.
      var toQuote=[];if(access.write){try{toQuote=(await checked(sb.rpc('smyl_patients_needing_quote',{p_limit:50})))||[];}catch(_){toQuote=[];}}
      if(token!==sequence||tenant!==tenantId)return;quoteNeedCount=toQuote.length;
      var dashboard=proposalDashboard(rows,latestEvents,list,access);if(toQuote.length)root.insertBefore(toQuoteSection(toQuote),launch);root.insertBefore(dashboard.metrics,launch);root.insertBefore(dashboard.banner,launch);root.insertBefore(dashboard.toolbar,list);dashboard.render();
      if(!rows.length)list.replaceChildren(notice('Todavía no hay presentaciones guardadas. Abre un paciente y completa su recorrido para preparar la primera.'));
      root.append(n('p','proposal-privacy','Indicadores calculados sobre las últimas 100 propuestas visibles. La tasa usa únicamente decisiones registradas; no interpreta silencios como rechazo ni este seguimiento como firma o consentimiento.'));
    }catch(error){if(token===sequence){list.replaceChildren(notice(errorText(error),true),b('Volver a intentar',loadList));}}
  }
  // Sin plan revisado no se cotiza: abre el expediente del paciente directo en Tratamiento → Propuesta, con una guía
  // y el botón «Cotizar ahora» que solo continúa cuando la propuesta ya está revisada.
  function openPlanForQuote(patientId){
    if(!patientId||typeof window.verPaciente!=='function'){if(typeof window.ir==='function')window.ir('pacientes');return false;}
    var tenant=window.tenantId;Promise.resolve(window.verPaciente(patientId)).catch(function(){});
    var tries=0;(function ready(){
      var flow=window.SmylClinicalWorkflow;
      var done=flow&&typeof flow.focus==='function'&&flow.focus(tenant,patientId,function(){if(window.SmylProposals)window.SmylProposals.forPatient(patientId);},{title:'Para cotizar, termina la propuesta',text:'Escribe la valoración, elige los tratamientos y pulsa «Revisar propuesta». Después usa «Cotizar ahora».',action:'Cotizar ahora'});
      if(!done&&tries++<100)setTimeout(ready,80);
      else if(!done&&window.SmylCaseWorkspace&&typeof window.SmylCaseWorkspace.open==='function')window.SmylCaseWorkspace.open('plan');
    })();
    return true;
  }
  function quoteInPatient(patientId){
    var ws=window.SmylCaseWorkspace,p360=window.SmylPatient360;
    if(!patientId||typeof window.verPaciente!=='function'||!ws||typeof ws.openQuote!=='function'||!p360||typeof p360.open!=='function')return false;
    if(ctx&&!leave())return true;
    var tenant=window.tenantId;
    var detail=document.getElementById('p-paciente-detalle'),alreadyOpen=!!(window.pacienteActual&&window.pacienteActual.id===patientId&&detail&&detail.classList.contains('activa'));
    if(!alreadyOpen)Promise.resolve(window.verPaciente(patientId)).catch(function(){});
    var tries=0;(function ready(){
      if(window.tenantId!==tenant)return;
      var result=null;
      try{p360.open('treatment');result=ws.openQuote(patientId);}catch(_){result=false;}
      if(result===true)return;
      if(result===null&&tries++<80)return setTimeout(ready,100);
      // No se pudo: pantalla de Cotizaciones, que explica por qué (por ejemplo, plan sin aprobar).
      if(window.ir('propuestas')!==false)open(null,patientId);
    })();
    return true;
  }
  function init(){
    document.querySelectorAll('.pro-primary-nav .pro-next').forEach(function(e){e.remove();});
    var dialog=n('dialog','proposal-preview-dialog');dialog.id='proposal-preview-dialog';dialog.setAttribute('aria-label','Vista de la propuesta para el paciente');
    var toolbar=n('header','proposal-preview-toolbar');toolbar.append(n('strong','','Vista para el paciente'),b('Cerrar',function(){if(!ctx?.busy)dialog.close();}));var paper=n('div');paper.id='proposal-preview-paper';
    var bottom=n('footer','proposal-preview-footer'),label=n('label','clinic-confirm'),check=n('input');check.type='checkbox';check.id='proposal-approval-check';label.append(check,document.createTextNode('Revisé el plan, los importes, las condiciones y las imágenes. Apruebo esta versión para presentarla al paciente.'));
    check.addEventListener('change',controls);var approve=b('Aprobar esta versión',function(){save(true);},'btn btn-primary');approve.id='proposal-approve';bottom.append(label,approve);dialog.append(toolbar,paper,bottom);document.body.append(dialog);dialog.addEventListener('cancel',function(e){if(ctx?.busy)e.preventDefault();});
    var print=n('div');print.id='proposal-print';document.body.append(print);
    addEventListener('afterprint',function(){document.body.classList.remove('proposal-exporting');print.replaceChildren();});
    addEventListener('beforeunload',function(e){if(ctx&&(ctx.dirty||ctx.busy)){e.preventDefault();e.returnValue='';}});
    // Primary navigation always returns to the section's list, including when
    // its editor is already open. Keep the same dirty/busy guard on that path.
    var previous=window.ir;window.ir=function(route){if(ctx&&!leave())return false;var result=previous(route);if(result===false)return false;if(route==='propuestas'){embed=null;loadList();}else sequence++;return result;};
    var logout=window.cerrarSesion;window.cerrarSesion=function(){if(leave())logout();};
    function resetChatLinks(){
      quoteChats={};
      var page=document.getElementById('p-propuestas');
      if(page?.classList.contains('activa')&&page.querySelector('.proposal-list')&&!ctx)loadList();
    }
    window.addEventListener('smyl:inbox-access',resetChatLinks);
    window.addEventListener('smyl:chat-routing-changed',resetChatLinks);
    setTimeout(refreshQuoteBadge,7000);setInterval(refreshQuoteBadge,600000);
    window.SmylProposals={
      // Cotizar a un paciente: se abre su pestaña Tratamiento con el presupuesto ahí mismo. Si no se puede (plan sin aprobar o sin expediente),
      // se usa la pantalla de Cotizaciones de siempre, que explica qué falta. `options.page` fuerza esa pantalla.
      forPatient:function(patientId,options){if(!(options&&options.page)&&quoteInPatient(patientId))return;if(window.ir('propuestas')!==false)open(null,patientId);},
      openSaved:function(id){if(window.ir('propuestas')!==false)open(id);},
      // Monta el editor de presupuesto dentro de otra pantalla (la pestaña Tratamiento del paciente), sin salir de ella.
      mount:function(host,options){options=options||{};if(!host||!options.patientId)return false;if(ctx&&!leave())return false;embed={host:host,onClose:options.onClose||null};host.hidden=false;open(options.id||null,options.patientId);return true;},
      unmount:function(){if(embed&&leave())closeEmbed();},
      openPlan:openPlanForQuote,
      summary:function(patientId,treatmentId){var value=cachedSummary(patientId,treatmentId);return value?Object.assign({},value):null;},
      primeSummary:primeSummary
    };
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
