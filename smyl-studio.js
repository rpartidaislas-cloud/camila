/* Two-moment workspace. Existing consent, persistence and generation remain authoritative. */
(function () {
  'use strict';
  var busy=false, selected='frontal', generating=false, addedView=null, pickerFocus=null, shadeCarousels={classical:null,vitableached:null,bleached:null}, shadeRenderedGuide=null, returnSettings=null, guidedStage=0, instructionRecognition=null, instructionListening=false, instructionBaseText='', instructionTranscript='', stepsNav=null, shareBlob=null;
  // TONOS SIMPLES (paso 2). ÚNICO lugar donde se editan: etiqueta para la persona, referencia interna (código de guía) y color de la muestra en pantalla.
  // Son una PREFERENCIA VISUAL, no una medición ni una promesa de blancura. Las referencias internas (Natural → A2, Blanco → A1, Muy blanco → 0M1)
  // están PENDIENTES de validarse visualmente con fotos reales; son configurables sin tocar nada más.
  var SIMPLE_TONES=[
    {id:'natural',label:'Natural',code:'A2',swatch:'#e2d3b6',detail:'Cambio discreto'},
    {id:'white',label:'Blanco',code:'A1',swatch:'#efe6d4',detail:'Más luminoso'},
    {id:'verywhite',label:'Muy blanco',code:'0M1',swatch:'#fbf8f1',detail:'El más blanco'}
  ];
  var SIMPLE_TONE_DEFAULT='white';
  function simpleToneByCode(code){return SIMPLE_TONES.find(function(item){return item.code===code;})||null;}
  function simpleToneDefaultCode(){return (SIMPLE_TONES.find(function(item){return item.id===SIMPLE_TONE_DEFAULT;})||SIMPLE_TONES[0]).code;}
  // Framing examples only. Never inserted into S.photos or sent to generation.
  var photoGuides={
    frontal:['icons/capture-frontal-v2.webp','Rostro de frente, sonrisa visible y cabeza recta.'],
    left:['icons/capture-left-v2.webp','Fotografía el lado izquierdo del paciente, sin inclinar la cabeza.'],
    right:['icons/capture-right-v2.webp','Fotografía el lado derecho del paciente, sin inclinar la cabeza.'],
    tresCuartos:['icons/capture-three-quarter-v2.webp','Rostro en diagonal, aproximadamente a 45°, con sonrisa visible.'],
    extraoral:['icons/capture-extraoral-v3.webp','Acerca la sonrisa y conserva los labios completos en el encuadre.'],
    intraoral:['icons/capture-intraoral-v3.webp','Dientes y encías de frente, con buena luz y enfoque.'],
    intraoralLeft:['icons/ui/capture-intraoral-left-v1.webp','Encuadra los dientes del lado izquierdo del paciente.'],
    intraoralRight:['icons/ui/capture-intraoral-right-v1.webp','Encuadra los dientes del lado derecho del paciente.']
  };
  var byId=function(id){return document.getElementById(id);};
  function element(tag,cls,text){var el=document.createElement(tag);if(cls)el.className=cls;if(text)el.textContent=text;return el;}
  function button(text,action,cls){var el=element('button',cls||'flow-secondary',text);el.type='button';el.onclick=action;return el;}
  function instructionText(value,persist){
    var note=String(value||'').replace(/\s+/g,' ').trimStart().slice(0,500),field=byId('flow-instructions'),legacy=document.querySelector('#smile-design-options textarea');
    if(field&&field.value!==note)field.value=note;
    S.smileDesign=SmylSmileModes.normalize(Object.assign({},S.smileDesign,{instructions:note}));
    if(legacy&&legacy.value!==note)legacy.value=note;
    if(byId('flow-instruction-count'))byId('flow-instruction-count').textContent=note.length+'/500';
    if(byId('flow-instruction-clear'))byId('flow-instruction-clear').hidden=!note.trim();
    if(persist!==false)saveProgress('s-vita');
    return note;
  }
  function instructionStatus(message,state){
    var status=byId('flow-instruction-voice-status');if(!status)return;
    status.textContent=message||'';status.dataset.state=state||'';
  }
  function instructionListeningState(active){
    instructionListening=!!active;
    var control=byId('flow-instruction-mic');if(!control)return;
    control.setAttribute('aria-pressed',String(instructionListening));
    control.querySelector('.flow-note-voice-label').textContent=instructionListening?'Detener y usar':'Grabar voz';
    control.querySelector('.flow-note-voice-icon').textContent=instructionListening?'■':'●';
  }
  function instructionVoiceConstructor(){return window.SpeechRecognition||window.webkitSpeechRecognition||null;}
  function stopInstructionVoice(){
    if(!instructionListening||!instructionRecognition)return;
    try{instructionRecognition.stop();}catch(_){instructionListeningState(false);}
  }
  function toggleInstructionVoice(){
    if(busy||generating)return;
    if(instructionListening){stopInstructionVoice();return;}
    var Recognition=instructionVoiceConstructor();
    if(!Recognition){instructionStatus('El dictado no está disponible en este navegador. Puedes escribir la indicación.','attention');return;}
    instructionRecognition=new Recognition();instructionRecognition.lang='es-MX';instructionRecognition.continuous=false;instructionRecognition.interimResults=true;instructionRecognition.maxAlternatives=1;
    instructionBaseText=(byId('flow-instructions')?.value||'').trim();instructionTranscript='';
    instructionRecognition.onstart=function(){instructionListeningState(true);instructionStatus('Escuchando… habla con naturalidad. Podrás corregir el texto antes de generar.','recording');};
    instructionRecognition.onresult=function(event){
      var parts=[];for(var i=0;i<event.results.length;i++){var phrase=event.results[i]?.[0]?.transcript;if(phrase)parts.push(phrase.trim());}
      instructionTranscript=parts.join(' ').replace(/\s+/g,' ').trim();
      var separator=instructionBaseText&&instructionTranscript&&!/[.!?]$/.test(instructionBaseText)?'. ':instructionBaseText&&instructionTranscript?' ':'';
      instructionText(instructionBaseText+separator+instructionTranscript,false);
    };
    instructionRecognition.onerror=function(event){
      var copy=event.error==='not-allowed'||event.error==='service-not-allowed'?'Activa el permiso del micrófono para dictar. También puedes escribir la indicación.':event.error==='no-speech'?'No escuché una instrucción. Intenta de nuevo o escríbela.':'No pude convertir la voz. Tu texto se conserva.';
      instructionStatus(copy,'attention');
    };
    instructionRecognition.onend=function(){
      instructionListeningState(false);instructionText(byId('flow-instructions')?.value||'',true);
      if(instructionTranscript)instructionStatus('Dictado añadido. Revísalo o edítalo antes de generar.','success');
      else if(byId('flow-instruction-voice-status')?.dataset.state==='recording')instructionStatus('No se añadió texto. Puedes volver a grabar o escribirlo.','attention');
      instructionRecognition=null;
    };
    try{instructionRecognition.start();}catch(_){instructionRecognition=null;instructionListeningState(false);instructionStatus('No pude iniciar el micrófono. Intenta de nuevo o escribe la indicación.','attention');}
  }
  function addInstructionPreset(text){
    if(busy||generating)return;
    var current=(byId('flow-instructions')?.value||'').trim(),exists=current.toLocaleLowerCase('es-MX').includes(text.toLocaleLowerCase('es-MX'));
    instructionText(exists?current:[current,text].filter(Boolean).join(current&&!/[.!?]$/.test(current)?'. ':current?' ':'') ,true);
    instructionStatus(exists?'Esta indicación ya estaba incluida.':'Indicación añadida. Puedes editarla antes de generar.',exists?'':'success');
    byId('flow-instructions')?.focus();
  }
  function realDentalArt(kind){
    var asset='icons/ui/dental-miniature-v1.webp',prefix='flow-real-'+kind;
    // Trace only the contact seam for emphasis; all crowns retain their raster geometry.
    var seam='M0 464 L96 464 Q120 491 151 485 Q197 519 236 503 Q293 549 352 526 L382 503 Q426 536 499 529 L526 523 Q540 549 604 550 L738 551 L768 548 L798 551 L932 550 Q996 549 1010 523 L1037 529 Q1110 536 1154 503 L1184 526 Q1243 549 1300 503 Q1339 519 1385 485 Q1416 491 1440 464 L1536 464';
    var upper=seam+' L1536 0 H0Z',lower=seam+' L1536 1024 H0Z';
    var defs='<defs><clipPath id="'+prefix+'-upper"><path d="'+upper+'"/></clipPath><clipPath id="'+prefix+'-lower"><path d="'+lower+'"/></clipPath>';
    function img(cls,clip){return '<image class="'+cls+'" href="'+asset+'" width="1536" height="1024"'+(clip?' clip-path="url(#'+clip+')"':'')+'/>';}
    var content='';
    if(kind==='alignment'){
      var edges=[239,374,523,768,1013,1162,1297],offsets=['-35px,35px','20px,-40px','-20px,45px','18px,-35px','-20px,40px','35px,-20px'];
      for(var i=0;i<6;i++){
        var clip=prefix+'-tooth-'+i;
        defs+='<clipPath id="'+clip+'"><rect x="'+edges[i]+'" y="180" width="'+(edges[i+1]-edges[i])+'" height="400"/></clipPath>';
        content+='<g class="flow-real-tooth" style="--tooth-motion:'+offsets[i]+';--tooth-turn:'+(i%2?5:-5)+'deg"><g clip-path="url(#'+prefix+'-upper)">'+img('',clip)+'</g></g>';
      }
    }else if(kind==='whitening'){
      // Mitad izquierda tal cual, mitad derecha más clara: solo cambia el color, no la forma.
      defs+='<clipPath id="'+prefix+'-right"><rect x="768" y="0" width="768" height="1024"/></clipPath>';
      content=img('flow-real-base')+'<g clip-path="url(#'+prefix+'-right)">'+img('flow-real-bright')+'</g><path class="flow-real-divider" d="M768 120 V790"/>';
    }else{
      content=img('flow-real-base');
      if(kind==='upper'||kind==='lower')content+=img('flow-real-focus',prefix+'-'+kind);
      var mark='';
      if(kind!=='lower')mark+='<path d="M350 181 Q768 117 1186 181"/>';
      if(kind!=='upper')mark+='<path d="M350 734 Q768 777 1186 734"/>';
      content+='<g class="flow-real-indicator">'+mark+'</g>';
    }
    return '<svg class="flow-choice-art flow-real-art flow-real-'+kind+'" data-arch-focus="'+kind+'" viewBox="'+(kind==='alignment'?'200 170 1136 460':'0 115 1536 685')+'" aria-hidden="true" focusable="false">'+defs+'</defs>'+content+'</svg>';
  }
  function playChoice(control){
    if(control.disabled||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    clearTimeout(control._flowMotionTimer);control.classList.remove('flow-choice-playing');
    void control.offsetWidth;control.classList.add('flow-choice-playing');
    control._flowMotionTimer=setTimeout(function(){control.classList.remove('flow-choice-playing');},850);
  }
  function proToneLabel(code){
    var guide=typeof guiaDeCodigoTono==='function'?guiaDeCodigoTono(code):'classical';
    if(guide!=='bleached')return 'VITA Classical '+code;
    return /^BL[1-4]$/.test(code)?'Ivoclar BL '+code:'VITA Bleached '+code;
  }
  function patientToneLabel(code){
    if(code==='current')return 'Conservar mi color';
    var simple=simpleToneByCode(code);
    return simple?simple.label:proToneLabel(code);
  }
  function currentShadeGuide(){return typeof normalizarGuiaTono==='function'?normalizarGuiaTono(S.shadeGuide):S.shadeGuide==='bleached'?'bleached':'classical';}
  function ensureShadeState(){
    if(typeof asegurarEstadoGuiaTono==='function')asegurarEstadoGuiaTono();
    else{
      S.shadeGuide=currentShadeGuide();
      S.shadeToneByGuide=Object.assign({classical:'A2',bleached:'BL2'},S.shadeToneByGuide||{});
      if(S.vitaMode!=='current'&&!S.vitaTone)S.vitaTone=S.shadeToneByGuide[S.shadeGuide];
    }
  }
  // Tres filas del carrusel profesional. VITA Bleached (0M1–0M3) e Ivoclar BL (BL1–BL4) son escalas distintas: nunca se presentan como equivalentes.
  var SHADE_ROWS=[
    {row:'classical',guide:'classical',head:'Guía VITA',title:'VITA Classical (A1–D4)',family:'VITA Classical'},
    {row:'vitableached',guide:'bleached',head:'VITA Bleached',title:'VITA Bleached (0M1–0M3)',family:'VITA Bleached'},
    {row:'bleached',guide:'bleached',head:'Ivoclar',title:'Ivoclar BL (BL1–BL4)',family:'Ivoclar BL'}
  ];
  var VITA_BLEACHED_COPY={'0M1':'Blanco muy luminoso','0M2':'Blanco luminoso','0M3':'Blanco suave'};
  function shadePool(row){
    if(row==='classical')return typeof tonosGuiaTono==='function'?tonosGuiaTono('classical'):(window.VITA_CLASSICAL||[]);
    if(row==='vitableached')return (window.LEGACY_BLEACHED_SHADES||[]).filter(function(shade){return /^0M[1-3]$/.test(shade.code);}).map(function(shade){return Object.assign({},shade,{copy:VITA_BLEACHED_COPY[shade.code]||shade.copy});});
    return (window.BLEACH_BL_SHADES||(typeof tonosGuiaTono==='function'?tonosGuiaTono('bleached'):[])||[]).slice().sort(function(a,b){return Number(b.L||0)-Number(a.L||0);});
  }
  function rowGuide(row){return row==='classical'?'classical':'bleached';}
  function rowTone(row){
    var pool=shadePool(row),tone=S.vitaMode==='current'?null:S.vitaTone;
    if(tone&&pool.some(function(shade){return shade.code===tone;}))return tone;
    var remembered=S.shadeToneByGuide?.[rowGuide(row)];
    if(remembered&&pool.some(function(shade){return shade.code===remembered;}))return remembered;
    return null;
  }
  function shadeCard(shade,row){
    var meta=SHADE_ROWS.find(function(item){return item.row===row;}),guide=rowGuide(row);
    var b=button('',function(){shadeCarousels[row]?.pick(shade.code);},'flow-vita-card');
    b.dataset.flowTone=shade.code;b.dataset.flowGuide=guide;b.dataset.flowRow=row;b.setAttribute('aria-label','Seleccionar '+meta.family+' '+shade.code);
    b.innerHTML='<span class="flow-veneer-stage" aria-hidden="true"><span class="flow-veneer-holder"></span><span class="flow-veneer"><img src="icons/vita/veneer-ceramic-v2.webp" width="560" height="724" alt="" draggable="false"></span><span class="flow-holder-brand"><img src="icons/smyl_logo.png" alt="" draggable="false"><b>'+shade.code+'</b></span></span><span class="flow-shade-check" aria-hidden="true">✓</span>';
    SmylVitaSamples.attachFilter(b.querySelector('.flow-veneer img'),shade.code);
    b.append(element('strong','',shade.code),element('small','',shade.copy||''));
    return b;
  }
  function renderShadeGuides(){
    var tracks={};SHADE_ROWS.forEach(function(item){tracks[item.row]=byId('flow-vita-'+item.row+'-track');});
    if(SHADE_ROWS.some(function(item){return !tracks[item.row];}))return;
    ensureShadeState();
    SHADE_ROWS.forEach(function(item){
      var row=item.row;
      shadeCarousels[row]?.destroy();shadeCarousels[row]=null;tracks[row].replaceChildren();
      shadePool(row).forEach(function(shade){tracks[row].append(shadeCard(shade,row));});
      shadeCarousels[row]=SmylShadeCarousel.attach({track:tracks[row],selector:'.flow-vita-card',key:'data-flow-tone',onSelect:function(code){chooseShadeToneForGuide(item.guide,code);},onSettle:function(){saveProgress('s-vita');},enabled:function(){return !busy&&!generating&&SmylSmileModes.normalize(S.smileDesign).mode!=='alignment';}});
      shadeCarousels[row].sync(rowTone(row));
    });
    shadeRenderedGuide='dual';
  }
  function chooseShadeToneForGuide(guide,code){
    if(busy||generating)return;
    ensureShadeState();S.shadeGuide=guide;S.shadeToneByGuide[guide]=code;
    seleccionarAparienciaRapida(code,null,false);syncPreferences();saveProgress('s-vita');
  }
  function chooseShadeTone(code){
    chooseShadeToneForGuide(typeof guiaDeCodigoTono==='function'?guiaDeCodigoTono(code):currentShadeGuide(),code);
  }
  function guidedObjectiveLabel(mode){return {whitening:'Aclarar',veneers:'Diseñar sonrisa',alignment:'Alinear',combined:'Diseñar sonrisa y alinear'}[mode]||'Aclarar';}
  function guidedArchLabel(arch){return {upper:'dientes de arriba',lower:'dientes de abajo',both:'dientes de arriba y de abajo'}[arch]||'dientes de arriba';}
  function currentToneCode(){return S.vitaMode==='current'?'current':S.vitaTone||simpleToneDefaultCode();}
  // Una línea breve con lo elegido, junto al botón principal: «Aclarar · Natural · dientes de arriba».
  function confirmLine(){
    var design=SmylSmileModes.normalize(S.smileDesign),parts=[guidedObjectiveLabel(design.mode)];
    if(SmylSmileModes.changesColor(design))parts.push(patientToneLabel(currentToneCode()));
    parts.push(guidedArchLabel(design.arch));
    return parts.join(' · ');
  }
  // Tres pasos: 1 Foto · 2 ¿Qué quieres ver? · 3 Resultado (la pantalla de resultado).
  function guidedMeta(stage){
    return [
      ['Paso 1 de 3 · Foto','Empieza con una fotografía','Te recomendamos una foto de frente, sonriendo y con buena luz.'],
      ['Paso 2 de 3 · ¿Qué quieres ver?','¿Qué quieres ver?','Elige una opción. Después podrás cambiarla.']
    ][stage]||[];
  }
  function advanceGuided(stage,moveFocus){
    guidedStage=stage;
    renderProgressive();
    if(moveFocus)requestAnimationFrame(function(){
      var config=byId('quick-config');
      config?.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});
      byId('quick-config-title')?.focus({preventScroll:true});
    });
  }
  function renderProgressive(){
    var config=byId('quick-config');if(!config||!byId('flow-progress'))return;
    if(!S.photos.length)guidedStage=0;else if(guidedStage===0)guidedStage=1;
    var meta=guidedMeta(guidedStage);
    byId('flow-progress-kicker').textContent=meta[0];
    byId('quick-config-title').textContent=meta[1];
    byId('flow-progress-copy').textContent=meta[2];
    byId('flow-progress-back').hidden=true;
    config.dataset.guidedStage=String(guidedStage);
    [byId('flow-stage-photo'),byId('flow-stage-want')].forEach(function(panel,index){if(panel)panel.hidden=index!==guidedStage;});
    byId('flow-progress-track').setAttribute('aria-valuenow',String(guidedStage+1));
    byId('flow-progress-track').setAttribute('aria-valuemax','3');
    byId('flow-progress-track').setAttribute('aria-valuetext',meta[0]);
    document.querySelectorAll('#flow-progress-track span').forEach(function(dot,index){
      dot.classList.toggle('done',index<guidedStage);dot.classList.toggle('current',index===guidedStage);
    });
    if(stepsNav)stepsNav.querySelectorAll('span').forEach(function(item,index){var current=index===guidedStage;item.classList.toggle('current',current);if(current)item.setAttribute('aria-current','step');else item.removeAttribute('aria-current');});
    if(byId('flow-confirm-line'))byId('flow-confirm-line').textContent=confirmLine();
  }
  function illustrateChoices(){
    var copyByKind={
      whitening:['Aclarar mis dientes','Solo el color'],
      alignment:['Verlos alineados','Posición de tus dientes'],
      veneers:['Diseñar mi sonrisa','Forma y color']
    };
    var root=byId('quick-objective-options');root.setAttribute('role','group');root.setAttribute('aria-label','¿Qué quieres ver?');
    root.querySelectorAll('button').forEach(function(b){
      var kind=b.dataset.quickObjective,copy=copyByKind[kind];
      if(!copy){b.hidden=true;return;}
      b.classList.add('flow-visual-choice');b.setAttribute('aria-label',copy[0]+'. '+copy[1]);
      b.innerHTML='<span class="flow-choice-check" aria-hidden="true">✓</span>'+realDentalArt(kind)+'<strong>'+copy[0]+'</strong>';
      var detail=element('small','',copy[1]);detail.id='flow-choice-detail-'+kind;b.append(detail);b.setAttribute('aria-describedby',detail.id);
      b.addEventListener('click',function(){playChoice(b);});
    });
  }
  function label(view){var entry=CASE_VIEW_GROUPS.flatMap(function(g){return g.views;}).find(function(v){return v[0]===view;});return entry?entry[1]:view;}
  function source(photo){return photo.dataUrl||'data:'+(photo.mimeType||'image/jpeg')+';base64,'+photo.b64;}
  function steps(active){
    var nav=element('nav','flow-steps');nav.setAttribute('aria-label','Pasos de la simulación');
    ['Foto','¿Qué quieres ver?','Resultado'].forEach(function(text,index){var item=element('span',index===active?'current':'',(index+1)+'  '+text);if(index===active)item.setAttribute('aria-current','step');nav.append(item);});return nav;
  }
  function openPhotos(){if(busy||generating)return;S.quickGuided=true;window.abrirConfiguracionRapida();}
  // «Cambiar color» desde el resultado: vuelve al paso 2 conservando la foto.
  function openToneSelection(){
    if(busy||generating)return;
    openPhotos();
    requestAnimationFrame(function(){advanceGuided(1,true);});
  }
  function existingResultPhoto(){return S.photos.find(function(p){return p.view===S.baVistaActual&&S.results?.[p.view];})||S.photos.find(function(p){return S.results?.[p.view];});}
  async function returnToResult(){
    if(busy||generating)return;
    var photo=existingResultPhoto();if(!photo){render();return;}
    if(returnSettings?.owner===progressKey()&&returnSettings.caseId===S.casoId&&returnSettings.result===S.results[returnSettings.view]){
      Object.assign(S,returnSettings.settings);window.SmylSmileModes?.sync();sincronizarOpcionesVita();sincronizarConfiguracionRapida();
    }
    returnSettings=null;
    // Navigation only: use the accepted pixels, never processPhotos/regenerate.
    await cambiarVistaBA(photo.view);renderDiagnostico();show('s-res');initBASlider();
  }
  function renderReturn(){
    var photo=existingResultPhoto();
    ['flow-return-result','flow-return-result-bottom'].forEach(function(id){var b=byId(id);if(b){b.hidden=!photo;b.disabled=busy||generating;}});
    byId('flow-existing-note').hidden=!photo;
    var batch=window.SmylPhotoBatch.summary(),remaining=batch.count-batch.ready,newCount=remaining-batch.review;
    byId('flow-generate').textContent=batch.count&&remaining===0?'Ver simulaciones':batch.review===remaining&&remaining>0?'Revisar simulaciones generadas':newCount>1?'Ver mi nueva sonrisa · '+newCount+' fotos':batch.count>1?'Ver mi nueva sonrisa · 1 foto pendiente':'Ver mi nueva sonrisa';
  }
  function pickerGroup(view){return CASE_VIEW_GROUPS.findIndex(function(g){return g.views.some(function(v){return v[0]===view;});});}
  function firstAvailable(group){return (group.views.find(function(v){return !S.photos.some(function(p){return p.view===v[0];});})||group.views[0])[0];}
  function updatePicker(){
    var groupIndex=pickerGroup(selected),loaded=S.photos.some(function(p){return p.view===selected;});
    document.querySelectorAll('[data-photo-group]').forEach(function(tab){var active=Number(tab.dataset.photoGroup)===groupIndex;tab.setAttribute('aria-selected',String(active));tab.tabIndex=active?0:-1;});
    document.querySelectorAll('[data-photo-panel]').forEach(function(panel){panel.hidden=Number(panel.dataset.photoPanel)!==groupIndex;});
    document.querySelectorAll('[data-photo-view]').forEach(function(card){
      var view=card.dataset.photoView,photo=S.photos.find(function(p){return p.view===view;}),chosen=view===selected,img=card.querySelector('img');
      card.setAttribute('aria-checked',String(chosen));card.tabIndex=chosen?0:-1;
      card.setAttribute('aria-label',label(view)+(photo?' · Añadida':''));
      img.src=photo?source(photo):photoGuides[view][0];
      card.querySelector('.flow-view-state').textContent=photo?'Añadida':'Ejemplo';
      card.classList.toggle('has-photo',!!photo);
    });
    byId('flow-picker-selected').textContent=label(selected);
    byId('flow-picker-hint').textContent=photoGuides[selected][1];
    byId('flow-picker-replace').hidden=!loaded;
  }
  function choose(view,referenceOnly){
    if(busy||generating)return;pickerFocus=document.activeElement;
    selected=photoGuides[view]?view:firstAvailable(CASE_VIEW_GROUPS[0]);
    byId('flow-picker-simulate').checked=referenceOnly!==true;
    updatePicker();byId('flow-picker').showModal();
    byId('flow-picker-body').scrollTop=0;
    byId('flow-picker').querySelector('[data-photo-view="'+selected+'"]').focus({preventScroll:true});
  }
  function pick(camera){
    byId('flow-picker').close();var input=byId('flow-upload');
    if(camera)input.setAttribute('capture','environment');else input.removeAttribute('capture');input.click();
  }
  function pickPrimary(camera){
    if(busy||generating)return;
    selected='frontal';
    var input=byId('flow-upload');
    if(camera)input.setAttribute('capture','user');else input.removeAttribute('capture');
    input.click();
  }
  async function upload(){
    var input=byId('flow-upload'),file=input.files[0],view=selected,firstPhoto=!S.photos.length;if(!file||busy||generating)return;
    if(!fotoPropiaPermitida(file)){input.value='';mostrarAvisoAplicacion('Fotografía no válida','Usa JPG, PNG o WebP de hasta 20 MB.');return;}
    if(S.photos.some(function(p){return p.view===view;})&&!window.confirm('Ya hay una foto de '+label(view).toLowerCase()+'. ¿Reemplazarla? Su simulación anterior se retirará de este caso.')){input.value='';return;}
    busy=true;render();
    try{
      var data=await leerFotoPropia(file),b64=await redimensionarFotoB64(data,1280,.92);
      var photo={view:view,b64:b64,mimeType:'image/jpeg',referenceOnly:!byId('flow-picker-simulate').checked},index=S.photos.findIndex(function(p){return p.view===view;});
      if(index<0)S.photos.push(photo);else S.photos[index]=photo;
      invalidarVistaCargada(view);S.quickGuided=true;S.independentIntraoral=S.photos.length===1&&view==='intraoral';addedView=view;saveProgress('s-vita');
    }catch(error){mostrarAvisoAplicacion('No se pudo cargar la foto','La fotografía anterior se conserva. Intenta con otro archivo.');}
    finally{busy=false;input.value='';render();if(firstPhoto&&S.photos.length)advanceGuided(1,true);}
  }
  function select(photo){if(busy||generating)return;S.photos=[photo].concat(S.photos.filter(function(p){return p!==photo;}));S.baVistaActual=photo.view;saveProgress('s-vita');render();}
  function professionalAnalysis(){return !CFG.modoProspecto&&(new URLSearchParams(location.search).get('workspace')==='professional'||(!!CFG.userId&&CFG.userId===CFG.tenantId));}
  function analysisPhoto(){var view=S.baVistaActual||'frontal';return S.results?.[view]?S.photos.find(function(p){return p.view===view;}):null;}
  function renderAnalysis(){
    var photo=analysisPhoto(),entry=byId('flow-analysis-entry');if(!entry)return;
    entry.hidden=!photo||!professionalAnalysis();
    var guideCount=photo?.analysisGuides?.items?.length||0;
    byId('flow-analysis-status').textContent=(photo?label(photo.view)+' · ':'')+(guideCount?guideCount+' guías en avance local (24 h) · aún sin guardar en su perfil':'Guías opcionales sobre la foto original de esta vista');
    byId('flow-analysis-open').textContent=guideCount?'Revisar guías':'Mostrar guías';
    byId('flow-analysis-open').disabled=busy||generating;
  }
  async function analyzePhoto(){
    var photo=analysisPhoto();if(!photo||busy||generating||!professionalAnalysis()||!byId('s-res').classList.contains('active'))return;
    var original=photo.adjustOriginal||source(photo),result=S.results[photo.view],ownerKey=progressKey(),focus=document.activeElement;
    var current=function(){return professionalAnalysis()&&progressKey()===ownerKey&&analysisPhoto()===photo&&S.results[photo.view]===result&&byId('s-res').classList.contains('active')&&(photo.adjustOriginal||source(photo))===original;};
    busy=true;render();
    try{
      await SmylAnalysisGuides.open({source:original,view:photo.view,label:label(photo.view),record:photo.analysisGuides,isCurrent:current,onSave:function(record){
        if(!current())return false;
        var prior=photo.analysisGuides,storage=progressStorage(),backup=null;
        try{
          backup=storage.getItem(ownerKey);photo.analysisGuides=record;saveProgress('s-res');
          var saved=JSON.parse(storage.getItem(ownerKey)||'null'),stored=saved?.photos?.find(function(p){return p.view===photo.view;});
          if(JSON.stringify(stored?.analysisGuides)===JSON.stringify(record))return true;
        }catch(_){}
        if(prior)photo.analysisGuides=prior;else delete photo.analysisGuides;
        try{if(backup!==null)storage.setItem(ownerKey,backup);}catch(_){}
        return false;
      }});
    }catch(_){mostrarAvisoAplicacion('No se pudieron abrir las guías','La fotografía se conserva. Verifica la sesión e intenta de nuevo.');}
    finally{busy=false;render();if(focus?.isConnected)focus.focus();}
  }
  async function adjustPhoto(photo){
    photo=photo||S.photos[0];if(!photo||busy||generating)return;
    busy=true;render();
    try{
      var original=photo.adjustOriginal||source(photo);
      var isFace=['frontal','left','right','tresCuartos'].includes(photo.view);
      var adjusted=await ajustarFotoAntesDeGuardar(original,{label:label(photo.view),aspectRatio:isFace?4/5:4/3,formatLabel:isFace?'Rostro · 4:5':'Sonrisa · 4:3',ratioLabel:isFace?'4:5':'4:3',guide:isFace?'face':'smile'});
      if(!adjusted||!S.photos.includes(photo)||adjusted===source(photo))return;
      if(S.results?.[photo.view]&&!confirm('El encuadre cambiará. Tendrás que generar de nuevo esta vista. ¿Aplicar ajuste?'))return;
      if(adjusted===original)delete photo.adjustOriginal;else photo.adjustOriginal=original;
      photo.b64=adjusted.split(',')[1];photo.mimeType=adjusted.slice(5,adjusted.indexOf(';'));delete photo.dataUrl;
      invalidarVistaCargada(photo.view);saveProgress('s-vita');
    }catch(e){mostrarAvisoAplicacion('No se pudo ajustar','Tu fotografía se conserva. Intenta de nuevo.');}
    finally{busy=false;render();}
  }
  function restorePhoto(){var photo=S.photos[0];if(!photo?.adjustOriginal||busy||generating)return;if(!confirm('¿Volver a la foto sin ajustar? Se retirará la simulación de esta vista, si existe.'))return;var original=photo.adjustOriginal;photo.b64=original.split(',')[1];photo.mimeType=original.slice(5,original.indexOf(';'));delete photo.dataUrl;delete photo.adjustOriginal;invalidarVistaCargada(photo.view);saveProgress('s-vita');render();}
  function syncPreferences(){
    ensureShadeState();
    if(shadeRenderedGuide!=='dual')renderShadeGuides();
    var design=SmylSmileModes.normalize(S.smileDesign),mode=design.mode;
    instructionText(design.instructions,false);
    var colorOn=SmylSmileModes.changesColor(design);
    // «Aclarar» siempre lleva un tono objetivo: conservar el color no tiene sentido ahí.
    if(mode==='whitening'&&S.vitaMode==='current')seleccionarTonoVita(S.shadeToneByGuide?.classical||simpleToneDefaultCode(),false,false);
    var tone=currentToneCode(),simple=simpleToneByCode(tone);
    byId('flow-color-section').hidden=!colorOn;
    byId('flow-keep-tone').hidden=mode==='whitening';
    byId('flow-keep-tone').setAttribute('aria-pressed',String(tone==='current'));byId('flow-keep-tone').classList.toggle('selected',tone==='current');
    byId('flow-tone-selected').innerHTML='<span>TONO ELEGIDO</span><strong></strong>';byId('flow-tone-selected').querySelector('strong').textContent=patientToneLabel(tone);
    // Tarjetas: «Diseñar mi sonrisa» queda marcada también con «También alinear mis dientes» (modo combinado).
    var cardMode=mode==='combined'?'veneers':mode;
    document.querySelectorAll('#quick-objective-options .flow-visual-choice').forEach(function(b){var on=b.dataset.quickObjective===cardMode;b.classList.toggle('selected',on);b.setAttribute('aria-pressed',String(on));});
    var alignBox=byId('flow-also-align');alignBox.checked=mode==='combined';byId('flow-also-align-row').hidden=mode!=='veneers'&&mode!=='combined';alignBox.disabled=busy||generating;
    byId('flow-advanced-ceramic').hidden=mode!=='veneers'&&mode!=='combined';
    document.querySelectorAll('[data-simple-tone]').forEach(function(b){var chosen=b.dataset.simpleCode===tone;b.classList.toggle('selected',chosen);b.setAttribute('aria-pressed',String(chosen));b.disabled=busy||generating||!colorOn;});
    byId('flow-tone-note').textContent=simple?'':tone==='current'?'Se conserva el color de tus dientes.':'Elegiste: '+patientToneLabel(tone)+'.';
    document.querySelectorAll('[data-flow-tone]').forEach(function(b){var chosen=b.dataset.flowGuide===currentShadeGuide()&&b.dataset.flowTone===tone;b.classList.toggle('selected',chosen);b.setAttribute('aria-pressed',String(chosen));b.disabled=busy||generating||!colorOn;});
    document.querySelectorAll('[data-shade-guide-step]').forEach(function(control){control.disabled=busy||generating||!colorOn;});
    SHADE_ROWS.forEach(function(item){shadeCarousels[item.row]?.sync(rowTone(item.row));});
    document.querySelectorAll('#quick-config .quick-choice').forEach(function(el){el.setAttribute('aria-pressed',String(el.classList.contains('selected')));});
    renderProgressive();
  }
  function render(){
    var stage=byId('flow-main-photo'),strip=byId('flow-photo-strip');stage.replaceChildren();strip.replaceChildren();var primary=S.photos[0];
    var photoWorkspace=byId('flow-photo-workspace'),prepareGrid=photoWorkspace?.parentElement;
    if(photoWorkspace)photoWorkspace.hidden=!primary;
    if(prepareGrid)prepareGrid.classList.toggle('photo-first',!primary);
    if(primary){
      var image=element('img');image.src=source(primary);image.alt=label(primary.view)+(primary.adjustOriginal?' · fotografía ajustada':' · fotografía original');stage.append(image,element('span','flow-photo-caption',(primary.referenceOnly?'Solo referencia':'Incluida en la simulación')+' · '+label(primary.view)));
      var readiness=element('div','flow-photo-readiness');readiness.innerHTML='<strong>Revisa la foto</strong><span><b aria-hidden="true">☺</b>Sonrisa visible</span><span><b aria-hidden="true">☀</b>Buena luz</span><span><b aria-hidden="true">◎</b>Rostro centrado</span>';stage.append(readiness);
      S.photos.forEach(function(photo){var item=button('',function(){select(photo);},'flow-thumb'+(photo===primary?' selected':''));item.setAttribute('aria-label','Seleccionar '+label(photo.view));item.setAttribute('aria-pressed',String(photo===primary));var thumb=element('img');thumb.src=source(photo);thumb.alt='';item.append(thumb,element('span','',label(photo.view)),element('small','',photo.referenceOnly?'Solo referencia':SmylPhotoBatch.state(photo)==='ready'?'✓ Lista':'✓ A simular'));strip.append(item);});
    }else{
      var empty=element('div','flow-empty');empty.innerHTML='<span class="flow-empty-symbol" aria-hidden="true">＋</span><h2>Empieza con una fotografía</h2><p>Del rostro o de cerca de los dientes.<br>La vista que quieras trabajar primero.</p>';empty.append(button('Tomar o subir foto',function(){choose();},'flow-primary'));stage.append(empty);
    }
    var photoMenu=byId('flow-photo-actions-menu');photoMenu.hidden=!primary;photoMenu.dataset.disabled=String(busy||generating);
    photoMenu.querySelector('summary').setAttribute('aria-disabled',String(!primary||busy||generating));
    if(!primary||busy||generating)photoMenu.removeAttribute('open');
    byId('flow-restore-photo').hidden=!primary?.adjustOriginal;byId('flow-add-photo').hidden=!primary;
    renderAnalysis();
    renderReturn();
    var added=S.photos.find(function(p){return p.view===addedView;});
    byId('flow-photo-count').textContent=busy?'Preparando fotografía…':added?'Foto lista · '+label(added.view):S.photos.length+' '+(S.photos.length===1?'fotografía':'fotografías')+' en este caso';
    var batch=SmylPhotoBatch.summary(),remaining=batch.count-batch.ready-batch.review;
    byId('flow-photo-role').hidden=!primary;
    byId('flow-photo-simulate').checked=!!primary&&!primary.referenceOnly;
    byId('flow-photo-simulate').disabled=busy||generating;
    byId('flow-generate').disabled=busy||generating||!batch.count;
    byId('flow-generate').classList.toggle('is-loading',generating);
    byId('flow-generate').setAttribute('aria-busy',String(generating));
    // Saldo del plan (lo descuenta el servidor al generar; aquí solo se informa).
    var quotaLeft=(typeof CFG!=='undefined'&&typeof CFG.limiteDiagnosticos==='number'&&typeof CFG.diagnosticosUsados==='number')?Math.max(0,CFG.limiteDiagnosticos-CFG.diagnosticosUsados):null;
    var quotaNote=quotaLeft===null?'':quotaLeft===0?' Ya no te quedan simulaciones este mes.':' Te '+(quotaLeft===1?'queda 1':'quedan '+quotaLeft)+' este mes.';
    byId('flow-generation-note').textContent=!primary?'Añadir la fotografía no consume simulaciones.':!batch.count?'Marca al menos una fotografía para simular.':remaining?(remaining===1?'Generar esta propuesta usa 1 simulación.':'Se generarán '+remaining+' fotos marcadas; cada una usa 1 simulación.')+quotaNote:batch.review?'Hay resultados listos para revisar. Abrirlos no consume otra simulación.':'Tus simulaciones están listas. Volver a verlas no consume otra simulación.';
    var ref=primary&&referenciaDentalMaestraParaVista(primary.view);
    byId('flow-reference-status').textContent=ref?.role==='original-anatomy'?'Apoyo para esta vista: '+label(ref.view)+'. Su original ayuda a interpretar los dientes. Se simula también si está marcada.':'Las fotos de cerca de los dientes son opcionales: pueden apoyar las fotos del rostro y también tener su propia simulación. Usa «Solo referencia» si no quieres simularlas.';
    byId('flow-reference-add').hidden=!!(ref?.role==='original-anatomy');
    document.querySelectorAll('#flow-photo-workspace button').forEach(function(el){el.disabled=busy||generating;});syncPreferences();
    document.querySelectorAll('#quick-objective-options button,#quick-arch-options button,#flow-instructions,#flow-instruction-mic,#flow-instruction-clear,.flow-note-chip,.flow-shade-arrow,#flow-keep-tone,#flow-more-tones').forEach(function(el){el.disabled=busy||generating;});
    if((busy||generating)&&instructionListening)stopInstructionVoice();
    renderProgressive();
  }
  async function generate(){if(busy||generating||!SmylPhotoBatch.targets().length)return;generating=true;render();try{await confirmarConfiguracionRapida();}catch(error){mostrarAvisoAplicacion('No se completó la selección',error.message+' Las fotos y las simulaciones aceptadas se conservan.');}finally{if(returnSettings&&S.results[returnSettings.view]!==returnSettings.result)returnSettings=null;generating=false;render();}}
  function init(){
    document.body.classList.add('smyl-organized');
    // Objetivo por defecto: «Aclarar mis dientes» (solo color). Sin esto, normalize() lo volvería «carillas» al primer render.
    if(!S.smileDesign)S.smileDesign={mode:'whitening',arch:'upper',alignmentStyle:'complete',instructions:'',stage:'initial'};
    // Tono simple por defecto («Blanco»), antes de que el estado de guías lo llene con A2.
    if(!S.vitaTone&&S.vitaMode!=='current'){S.vitaTone=simpleToneDefaultCode();S.shadeGuide=typeof guiaDeCodigoTono==='function'?guiaDeCodigoTono(S.vitaTone):'classical';}
    ensureShadeState();
    var initialDesign=SmylSmileModes.normalize(S.smileDesign);
    // Cada objetivo tiene su propio contrato: «Carillas» ya no se convierte en «Alinear y mejorar» (no mueve dientes que no se pidió mover).
    var intro=byId('s-intro'),hero=element('section','flow-home');
    hero.innerHTML='<img class="flow-home-logo" src="icons/smyl_logo.png" alt="SMYL"><div class="flow-eyebrow">ESTUDIO DE SONRISA</div><h1>Una fotografía.<br>Una nueva posibilidad.</h1><p>Sube una foto de tu sonrisa, elige qué quieres ver y compara.</p>';
    hero.append(button('Crear simulación',openPhotos,'flow-primary'));
    var consultorioLink=element('a','flow-panel-link','Ir al consultorio');consultorioLink.href='app.html?ir=consultorio';var panelLink=element('a','flow-panel-link','Ir a mi panel profesional');panelLink.href='app.html';hero.append(consultorioLink,panelLink,element('p','flow-home-note','Una foto de cerca de los dientes es opcional y puede servir como apoyo.'));intro.prepend(hero);
    var screen=element('div','screen quick-guided-active');screen.id='s-photos';var shell=element('div','flow-shell');
    shell.innerHTML='<header class="flow-heading"><a href="app.html" aria-label="Volver al panel profesional"><img src="icons/smyl_logo.png" alt="SMYL"></a><a class="flow-panel-link" href="app.html">Panel profesional</a></header>';stepsNav=steps(0);shell.append(stepsNav);
    var returnButton=button('← Volver a mi simulación',returnToResult,'flow-secondary flow-return-result');returnButton.id='flow-return-result';returnButton.hidden=true;shell.append(returnButton);
    var heading=element('div','flow-title');heading.innerHTML='<h1>Tu simulación</h1><p class="flow-muted">Tres pasos: foto, qué quieres ver y resultado.</p>';shell.append(heading);
    var layout=element('div','flow-prepare-grid'),photos=element('section','flow-photo-workspace');photos.id='flow-photo-workspace';
    photos.innerHTML='<div id="flow-main-photo" class="flow-main-photo"></div><div class="flow-photo-toolbar"><span id="flow-photo-count" role="status"></span></div><div id="flow-photo-strip" class="flow-photo-strip"></div>';
    var actions=photos.querySelector('.flow-photo-toolbar');
    var photoMenu=element('details','flow-photo-actions-menu');photoMenu.id='flow-photo-actions-menu';
    var photoMenuSummary=element('summary','','Editar foto');photoMenuSummary.setAttribute('aria-label','Abrir opciones para editar la fotografía');
    var photoMenuBody=element('div','flow-photo-actions-popover');
    function closePhotoMenu(){photoMenu.removeAttribute('open');}
    var adjust=button('Reencuadrar',function(){closePhotoMenu();adjustPhoto();},'flow-photo-action');adjust.id='flow-adjust-photo';adjust.title='Ampliar, encuadrar y enderezar';
    var edit=button('Reemplazar',function(){var photo=S.photos[0];if(!photo)return;closePhotoMenu();choose(photo.view,photo.referenceOnly);},'flow-photo-action');edit.id='flow-edit-photo';
    var restore=button('Restaurar original',function(){closePhotoMenu();restorePhoto();},'flow-photo-action');restore.id='flow-restore-photo';
    var remove=button('Quitar foto',function(){var photo=S.photos[0];if(!photo)return;closePhotoMenu();if(!window.confirm('¿Quitar '+label(photo.view).toLowerCase()+' de este caso? Se retirará también su resultado asociado.'))return;S.photos=S.photos.filter(function(p){return p!==photo;});invalidarVistaCargada(photo.view);saveProgress('s-vita');render();},'flow-photo-action flow-photo-action-danger');remove.id='flow-remove-photo';
    photoMenuBody.append(adjust,edit,restore,remove);photoMenu.append(photoMenuSummary,photoMenuBody);
    var add=button('Añadir otra foto',function(){choose();},'flow-secondary');add.id='flow-add-photo';actions.append(photoMenu,add);
    var role=element('label','flow-photo-role');role.id='flow-photo-role';var simulate=element('input');simulate.type='checkbox';simulate.id='flow-photo-simulate';simulate.onchange=function(){if(busy||generating||!S.photos[0])return;S.photos[0].referenceOnly=!simulate.checked;saveProgress('s-vita');render();};role.append(simulate,element('span','','Simular esta foto'),element('small','','Desmárcala para usarla solo como referencia.'));photos.append(role);
    var analysis=element('section','flow-analysis-entry');analysis.id='flow-analysis-entry';analysis.hidden=true;
    var analysisCopy=element('div');analysisCopy.append(element('strong','','Análisis avanzado'));var analysisStatus=element('small');analysisStatus.id='flow-analysis-status';analysisStatus.setAttribute('role','status');analysisCopy.append(analysisStatus);
    var analysisOpen=button('Mostrar guías',analyzePhoto);analysisOpen.id='flow-analysis-open';analysis.append(analysisCopy,analysisOpen);
    var reference=element('aside','flow-reference');reference.innerHTML='<p id="flow-reference-status"></p><small>Usa fotos de la misma persona. El apoyo no garantiza exactitud anatómica.</small>';
    var refAdd=button('Añadir foto de cerca de los dientes',function(){choose('intraoral',true);},'flow-text');refAdd.id='flow-reference-add';reference.append(refAdd);photos.append(reference);layout.append(photos);
    var config=byId('quick-config');config.querySelector('details').hidden=true;
    var progress=element('div','flow-progress');progress.id='flow-progress';progress.innerHTML='<div class="flow-progress-line"><span id="flow-progress-kicker"></span><button id="flow-progress-back" type="button" hidden>← Atrás</button></div><div id="flow-progress-track" class="flow-progress-track" role="progressbar" aria-label="Progreso de la simulación" aria-valuemin="1" aria-valuemax="3" aria-valuenow="1"><span></span><span></span><span></span></div>';config.prepend(progress);
    byId('flow-progress-back').onclick=function(){advanceGuided(0,true);};
    var configTitle=config.querySelector('h3'),configCopy=configTitle.nextElementSibling;configTitle.tabIndex=-1;configCopy.id='flow-progress-copy';
    var photoPrompt=element('section','flow-guided-photo');photoPrompt.id='flow-stage-photo';photoPrompt.innerHTML='<div class="flow-photo-coach" aria-hidden="true"><img src="icons/ui/smyl-face-capture-guide-v2.webp" width="1254" height="1254" alt="" draggable="false"></div><div class="flow-guided-photo-copy"><span class="flow-stage-badge">PRIMER PASO</span><strong>Usa una foto frontal sonriendo</strong><p>De frente, con buena luz y sin filtros. Conservamos siempre el original.</p><ul><li>Rostro centrado</li><li>Dientes visibles</li><li>Imagen nítida</li></ul></div>';
    var photoActions=element('div','flow-guided-photo-actions');photoActions.append(button('Tomar foto',function(){pickPrimary(true);},'flow-primary'),button('Elegir archivo',function(){pickPrimary(false);},'flow-secondary'),button('Usar otra vista',function(){choose();},'flow-text'));photoPrompt.append(photoActions,element('small','flow-upload-help','JPG, PNG o WebP · máximo 20 MB · subirla no consume simulaciones'));configCopy.after(photoPrompt);
    // PASO 2 · «¿Qué quieres ver?»: una sola pantalla. Tarjetas → color → «Más opciones» → un solo botón.
    var want=element('section','flow-want');want.id='flow-stage-want';configCopy.after(want);
    var objectiveTitle=config.querySelector(':scope > .quick-choice-title'),objectiveOptions=byId('quick-objective-options');
    objectiveTitle.hidden=true;
    illustrateChoices();
    var alignSwitch=element('label','flow-switch');alignSwitch.id='flow-also-align-row';alignSwitch.innerHTML='<input type="checkbox" id="flow-also-align" role="switch"><span class="flow-switch-track" aria-hidden="true"></span><span class="flow-switch-text">También alinear mis dientes</span>';
    alignSwitch.querySelector('input').addEventListener('change',function(){if(busy||generating)return;window.seleccionarObjetivoRapido(this.checked?'combined':'veneers',null);});
    want.append(objectiveOptions,alignSwitch);
    // Color: tres círculos + «Más tonos» (carrusel profesional). No aparece con «Verlos alineados».
    var color=element('section','flow-color');color.id='flow-color-section';
    color.innerHTML='<h4 class="flow-section-title" id="flow-color-title">¿Qué tan blancos?</h4><div class="flow-simple-tones" id="flow-simple-tones" role="group" aria-labelledby="flow-color-title"></div><p class="flow-tone-note" id="flow-tone-note" role="status"></p>';
    var simpleRow=color.querySelector('#flow-simple-tones');
    SIMPLE_TONES.forEach(function(item){
      var b=element('button','flow-simple-tone');b.type='button';b.dataset.simpleTone=item.id;b.dataset.simpleCode=item.code;b.setAttribute('aria-pressed','false');
      b.innerHTML='<span class="flow-tone-circle" aria-hidden="true"><i></i></span><strong></strong><small></small>';
      b.querySelector('.flow-tone-circle').style.setProperty('--tone-swatch',item.swatch);b.querySelector('strong').textContent=item.label;b.querySelector('small').textContent=item.detail;
      b.onclick=function(){if(busy||generating)return;chooseShadeTone(item.code);};simpleRow.append(b);
    });
    var moreTones=button('Más tonos',function(){var group=byId('flow-tone-group'),open=group.hidden;group.hidden=!open;moreTones.setAttribute('aria-expanded',String(open));moreTones.textContent=open?'Menos tonos':'Más tonos';},'flow-text flow-more-tones');moreTones.id='flow-more-tones';moreTones.setAttribute('aria-expanded','false');moreTones.setAttribute('aria-controls','flow-tone-group');
    color.append(moreTones);
    // Carrusel profesional (VITA y bleached) sin pasos: aparece solo si se pide «Más tonos».
    var appearanceLabel=byId('quick-appearance-options').previousElementSibling,tones=element('div');tones.id='flow-tone-group';tones.hidden=true;
    appearanceLabel.textContent='Más tonos';appearanceLabel.hidden=true;tones.append(appearanceLabel);
    byId('quick-appearance-options').hidden=true;config.querySelector('label[for="quick-vita-tone"]').hidden=true;byId('quick-vita-tone').hidden=true;
    var selectedTone=element('div','flow-tone-selected');selectedTone.id='flow-tone-selected';selectedTone.setAttribute('aria-live','polite');
    var vitaShell=element('section','flow-vita-shell');vitaShell.id='flow-shade-panel';vitaShell.setAttribute('aria-label','Más tonos: VITA y blanqueamiento');
    var comparison=element('div','flow-shade-comparison');
    SHADE_ROWS.forEach(function(entry){
      var row=element('section','flow-shade-row');row.dataset.guide=entry.guide;row.dataset.row=entry.row;row.setAttribute('aria-labelledby','flow-shade-title-'+entry.row);
      var head=element('div','flow-shade-row-head');head.innerHTML='<div><span>'+entry.head+'</span><strong id="flow-shade-title-'+entry.row+'">'+entry.title+'</strong></div><div class="flow-shade-controls"><button type="button" class="flow-shade-arrow" data-shade-guide-step="'+entry.row+'" data-shade-step="-1" aria-label="'+entry.family+' anterior">‹</button><button type="button" class="flow-shade-arrow" data-shade-guide-step="'+entry.row+'" data-shade-step="1" aria-label="'+entry.family+' siguiente">›</button></div>';
      var track=element('div','flow-vita-track');track.id='flow-vita-'+entry.row+'-track';track.setAttribute('aria-label',entry.title);
      row.append(head,track);comparison.append(row);
    });
    vitaShell.append(comparison,selectedTone);
    var keepTone=button('Conservar mi color',function(){if(busy||generating)return;seleccionarAparienciaRapida('current',null,false);syncPreferences();saveProgress('s-vita');},'flow-keep-tone');keepTone.id='flow-keep-tone';keepTone.setAttribute('aria-pressed','false');
    tones.append(vitaShell,keepTone,element('p','flow-tone-help','VITA Bleached (0M1–0M3) e Ivoclar BL (BL1–BL4) son escalas distintas; no son equivalentes. Es una referencia en pantalla: el tono real se confirma con una guía física en consulta.'));
    tones.classList.add('flow-guided-section');tones.dataset.stage='tone';
    color.append(tones);want.append(color);
    vitaShell.querySelectorAll('[data-shade-guide-step]').forEach(function(control){control.onclick=function(){shadeCarousels[control.dataset.shadeGuideStep]?.step(Number(control.dataset.shadeStep));};});
    window.addEventListener('smyl:shadeguidechange',function(){renderShadeGuides();syncPreferences();});
    renderShadeGuides();
    // «Más opciones» (cerrado): dientes de arriba/abajo, indicación por texto o voz y lo avanzado. Nada de esto es obligatorio.
    var more=element('details','flow-more');more.id='flow-more';more.append(element('summary','','Más opciones'));
    var moreBody=element('div','flow-more-body');more.append(moreBody);
    var archOptions=byId('quick-arch-options'),archTitle=archOptions.previousElementSibling;archTitle.textContent='¿Qué dientes?';archTitle.hidden=false;
    var archBox=element('div','flow-more-block');archBox.append(archTitle,archOptions);moreBody.append(archBox);
    var notes=element('details','flow-notes');notes.innerHTML='<summary>Añadir una indicación <span>Opcional</span></summary><div class="flow-note-heading"><div><strong>¿Quieres personalizar el resultado?</strong><span>Escribe o graba una indicación. Siempre podrás revisarla antes de generar.</span></div></div><label for="flow-instructions">Indicaciones adicionales</label><textarea id="flow-instructions" rows="3" maxlength="500" placeholder="Por ejemplo: conservar el tamaño de los dientes y un acabado natural." aria-describedby="flow-instruction-help flow-instruction-voice-status flow-instruction-count"></textarea><div class="flow-note-actions"><button id="flow-instruction-mic" class="flow-note-voice" type="button" aria-pressed="false"><span class="flow-note-voice-icon" aria-hidden="true">●</span><span class="flow-note-voice-label">Grabar voz</span></button><button id="flow-instruction-clear" class="flow-note-clear" type="button" hidden>Limpiar</button></div><p id="flow-instruction-voice-status" class="flow-note-status" role="status" aria-live="polite">La voz se convierte en texto editable. SMYL conserva únicamente el texto que decidas usar.</p><div class="flow-note-chips" aria-label="Indicaciones sugeridas"><button type="button" class="flow-note-chip" data-flow-instruction="Conservar el tamaño individual de los dientes.">Conservar tamaño</button><button type="button" class="flow-note-chip" data-flow-instruction="Mantener un acabado natural y preservar la encía.">Acabado natural</button><button type="button" class="flow-note-chip" data-flow-instruction="Cerrar todos los espacios visibles sin fusionar las piezas.">Contactos cerrados</button></div><div class="flow-note-help"><small id="flow-instruction-help">Complementan lo que elegiste; no cambian qué dientes se trabajan ni sustituyen la valoración clínica.</small><small id="flow-instruction-count">0/500</small></div>';
    moreBody.append(notes);
    var advanced=element('details','flow-advanced');advanced.id='flow-advanced';advanced.append(element('summary','','Opciones avanzadas'));
    var advancedBody=element('div','flow-advanced-body');advanced.append(advancedBody);
    var ceramic=element('div','flow-advanced-ceramic');ceramic.id='flow-advanced-ceramic';
    [byId('vita-construction-options'),document.querySelector('#s-vita .vita-options')].forEach(function(node){if(node)ceramic.append(node);});
    var ceramicHint=element('p','flow-muted','Solo cambian cómo se ve el acabado de «Diseñar mi sonrisa». Si no los tocas, se usa un acabado natural.');ceramic.prepend(ceramicHint);
    advancedBody.append(ceramic);
    advancedBody.append(reference);
    moreBody.append(advanced);want.append(more);
    var gen=config.querySelector('.quick-generate');want.append(gen);gen.id='flow-generate';gen.textContent='Ver mi nueva sonrisa';gen.removeAttribute('onclick');gen.onclick=generate;
    var confirm=element('p','flow-confirm-line');confirm.id='flow-confirm-line';confirm.setAttribute('aria-live','polite');gen.after(confirm);
    var genNote=element('p','flow-muted');genNote.id='flow-generation-note';confirm.after(genNote);
    var existingNote=element('p','flow-muted','Puedes volver sin generar. Al volver se conservan la simulación y sus opciones anteriores; los cambios de esta pantalla no se aplican.');existingNote.id='flow-existing-note';existingNote.hidden=true;gen.before(existingNote);
    var returnBottom=button('Volver a mi simulación',returnToResult,'flow-secondary');returnBottom.id='flow-return-result-bottom';returnBottom.hidden=true;genNote.after(returnBottom);
    var safety=config.querySelector('.quick-safety');if(safety)returnBottom.after(safety);
    layout.append(config);shell.append(layout);
    var picker=element('dialog','flow-picker');picker.id='flow-picker';picker.setAttribute('aria-labelledby','flow-picker-title');
    picker.innerHTML='<header class="flow-picker-head"><div><h2 id="flow-picker-title">¿Qué foto añadimos?</h2><p>Elige una vista. Después, toma o sube tu foto.</p></div></header>';
    var closePicker=button('×',function(){picker.close();},'flow-text');closePicker.setAttribute('aria-label','Cancelar');picker.querySelector('header').append(closePicker);
    var tabs=element('div','flow-photo-tabs');tabs.setAttribute('role','tablist');tabs.setAttribute('aria-label','Categorías de fotografías');picker.append(tabs);
    var pickerBody=element('div','flow-picker-body');pickerBody.id='flow-picker-body';
    CASE_VIEW_GROUPS.forEach(function(group,i){
      var tab=button(group.name,function(){if(pickerGroup(selected)!==i)selected=firstAvailable(group);updatePicker();pickerBody.scrollTop=0;},'flow-photo-tab');tab.id='flow-photo-tab-'+i;tab.dataset.photoGroup=i;tab.setAttribute('role','tab');tab.setAttribute('aria-controls','flow-photo-panel-'+i);tabs.append(tab);
      tab.addEventListener('keydown',function(e){var next;if(e.key==='ArrowRight'||e.key==='ArrowLeft')next=1-i;else if(e.key==='Home')next=0;else if(e.key==='End')next=1;else return;e.preventDefault();var target=byId('flow-photo-tab-'+next);target.click();target.focus();});
      var panel=element('section','flow-photo-panel');panel.id='flow-photo-panel-'+i;panel.dataset.photoPanel=i;panel.setAttribute('role','tabpanel');panel.setAttribute('aria-labelledby',tab.id);
      panel.append(element('p','flow-gallery-help',i?'Opcionales: puedes simularlas o usarlas como apoyo para las fotos de rostro.':'Empieza con una sola foto. Las demás vistas son opcionales.'));
      var grid=element('div','flow-view-grid');grid.setAttribute('role','radiogroup');grid.setAttribute('aria-label','Vista de '+group.name.toLowerCase());
      group.views.forEach(function(entry,index){
        var view=entry[0],card=button('',function(){selected=view;updatePicker();},'flow-view-card');card.dataset.photoView=view;card.setAttribute('role','radio');
        var img=element('img');img.alt='';img.width=512;img.height=512;img.draggable=false;
        var visual=element('span','flow-view-visual');visual.append(img);
        card.append(visual,element('span','flow-view-check','✓'),element('strong','',entry[1]),element('small','flow-view-state','Ejemplo'));card.querySelector('.flow-view-check').setAttribute('aria-hidden','true');
        card.addEventListener('keydown',function(e){var delta={ArrowRight:1,ArrowDown:1,ArrowLeft:-1,ArrowUp:-1}[e.key],next;if(delta)next=(index+delta+group.views.length)%group.views.length;else if(e.key==='Home')next=0;else if(e.key==='End')next=group.views.length-1;else return;e.preventDefault();var target=grid.children[next];target.click();target.focus();});grid.append(card);
      });panel.append(grid);pickerBody.append(panel);
    });
    pickerBody.append(element('p','flow-example-note','Ejemplos ilustrativos, no fotos de pacientes. Izquierda y derecha siempre son las del paciente.'));
    var footer=element('footer','flow-picker-footer');footer.innerHTML='<strong id="flow-picker-selected"></strong><p id="flow-picker-hint"></p><p id="flow-picker-replace" hidden>Ya añadida. Tomar o subir otra foto reemplazará esta vista.</p><label class="flow-photo-role"><input id="flow-picker-simulate" type="checkbox" checked><span>Simular esta foto</span><small>Desmárcala para usarla solo como referencia.</small></label>';
    var pickerActions=element('div','flow-picker-actions');pickerActions.append(button('Tomar foto',function(){pick(true);},'flow-primary'),button('Subir foto',function(){pick(false);}));footer.append(pickerActions,element('small','','Cargar fotos no consume simulaciones.'));picker.append(pickerBody,footer);
    picker.addEventListener('close',function(){if(pickerFocus?.isConnected)pickerFocus.focus({preventScroll:true});});
    var input=element('input');input.type='file';input.id='flow-upload';input.accept='image/jpeg,image/png,image/webp';input.hidden=true;input.onchange=upload;shell.append(input);screen.append(shell);document.body.append(screen,picker);
    byId('flow-instructions').addEventListener('input',function(){instructionText(this.value,true);});
    byId('flow-instruction-mic').addEventListener('click',toggleInstructionVoice);
    byId('flow-instruction-clear').addEventListener('click',function(){stopInstructionVoice();instructionText('',true);instructionStatus('Indicación eliminada. Puedes escribir o grabar otra.','');byId('flow-instructions').focus();});
    document.querySelectorAll('.flow-note-chip').forEach(function(control){control.addEventListener('click',function(){addInstructionPreset(control.dataset.flowInstruction||'');});});
    var previousSync=window.sincronizarConfiguracionRapida;window.sincronizarConfiguracionRapida=function(){previousSync();syncPreferences();};
    var previousOpen=window.abrirConfiguracionRapida;window.abrirConfiguracionRapida=function(){
      var photo=existingResultPhoto();
      if(byId('s-res').classList.contains('active')&&photo){
        var settings={smileDesign:JSON.parse(JSON.stringify(S.smileDesign||{}))};
        ['vitaTone','vitaMode','vitaFinish','vitaIntensity','vitaConstruction','shadeGuide','shadeToneByGuide','shadeCompareByGuide'].forEach(function(key){settings[key]=(key==='shadeToneByGuide'||key==='shadeCompareByGuide')?Object.assign({},S[key]||{}):S[key];});
        returnSettings={owner:progressKey(),caseId:S.casoId,view:photo.view,result:S.results[photo.view],settings:settings};
      }
      guidedStage=S.photos.length?1:0;
      previousOpen();render();show('s-photos');
    };
    var previousQuality=window.renderControlCalidadSimulacion;window.renderControlCalidadSimulacion=function(){var result=previousQuality.apply(this,arguments);renderAnalysis();return result;};
    var resHeader=byId('s-res').querySelector('.res-header');var oldNewPhoto=resHeader.querySelector('button[onclick="repetirFotografias()"]');if(oldNewPhoto)oldNewPhoto.hidden=true;
    var tools=element('details','flow-result-tools');tools.append(element('summary','','Opciones avanzadas'));var toolBody=element('div','flow-tool-body');tools.append(toolBody);
    toolBody.append(analysis);
    Array.from(resHeader.querySelectorAll('.res-vita-btn')).forEach(function(control){toolBody.append(control);});
    if(byId('btn-regenerar'))toolBody.append(byId('btn-regenerar'));
    ['btn-editor-diseno','btn-revision-clinica','diag-request-box'].forEach(function(id){if(byId(id))toolBody.append(byId(id));});byId('s-res').querySelector('.res-body').prepend(tools);
    var alignment=byId('ba-align-btn');
    if(alignment){alignment.removeAttribute('style');alignment.className='flow-secondary';alignment.textContent='Ajustar encuadre';toolBody.append(alignment);}
    var resultIntro=element('section','flow-result-intro');resultIntro.innerHTML='<div class="flow-result-kicker">PASO 3 DE 3</div><div class="flow-result-heading"><div><h1>Así podría verse tu sonrisa</h1><p>Desliza para comparar.</p></div><div class="flow-result-actions"><button type="button" class="flow-primary" id="flow-result-save">Guardar en su perfil</button><button type="button" class="flow-secondary" id="flow-result-share">Compartir</button><button type="button" class="flow-secondary" id="flow-result-retry">Probar otra variante</button><button type="button" class="flow-text" id="flow-result-color">Cambiar color</button></div></div><div id="flow-result-status" class="flow-result-status" role="status" aria-live="polite"></div><div id="flow-retry-confirm" class="flow-retry-confirm" role="alertdialog" aria-labelledby="flow-retry-text" hidden><p id="flow-retry-text">Generar otra versión usa una simulación.</p><div><button type="button" class="flow-primary" id="flow-retry-yes">Generar otra versión</button><button type="button" class="flow-text" id="flow-retry-no">Cancelar</button></div></div><div id="flow-share-panel" class="flow-share-panel" hidden><p id="flow-share-text"></p><div><button type="button" class="flow-secondary" id="flow-share-download">Descargar imagen</button><button type="button" class="flow-secondary" id="flow-share-whatsapp">Abrir WhatsApp con el texto</button></div></div><div class="flow-result-summary" aria-label="Resumen de la propuesta"><span id="flow-result-objective"></span></div><div class="flow-result-modes" role="tablist" aria-label="Modo de comparación"><button type="button" role="tab" data-result-mode="compare" aria-selected="true">Comparar</button><button type="button" role="tab" data-result-mode="original" aria-selected="false">Hoy</button><button type="button" role="tab" data-result-mode="proposal" aria-selected="false">Propuesta</button></div>';
    var baWrap=byId('ba-wrap');baWrap.before(resultIntro);
    // Una sola nota legal bajo la imagen y, debajo, «Lo que tomamos en cuenta» (frases fijas; nunca texto libre del modelo).
    var legalLine=element('p','flow-result-legal','Ilustración. No es diagnóstico ni promesa de resultado.');legalLine.id='flow-result-legal';baWrap.after(legalLine);
    var considered=element('section','flow-result-considered');considered.id='flow-result-considered';considered.setAttribute('aria-labelledby','flow-considered-title');considered.innerHTML='<h2 id="flow-considered-title">Lo que tomamos en cuenta</h2><ul id="flow-considered-list"></ul><p id="flow-considered-legal" class="flow-considered-legal"></p>';legalLine.after(considered);
    function setResultMode(mode){var position=mode==='original'?100:mode==='proposal'?0:50,over=byId('ba-over'),line=byId('ba-line');if(over)over.style.clipPath='inset(0 0 0 '+position+'%)';if(line)line.style.left=position+'%';document.querySelectorAll('[data-result-mode]').forEach(function(control){control.setAttribute('aria-selected',String(control.dataset.resultMode===mode));});}
    resultIntro.querySelectorAll('[data-result-mode]').forEach(function(control){control.onclick=function(){setResultMode(control.dataset.resultMode);};});
    var viewsHead=element('div','flow-result-section-head');viewsHead.id='flow-result-views-head';viewsHead.innerHTML='<div><span>OTRAS FOTOS</span><strong>Mira otra foto sin perder tu comparación</strong><small>Toca una foto para verla.</small></div>';byId('res-photos').before(viewsHead);
    var toneTool=button('Cambiar color',openToneSelection,'flow-secondary');toneTool.id='flow-result-tone-tool';toolBody.append(toneTool);
    var mobileDock=element('nav','flow-result-dock');mobileDock.setAttribute('aria-label','Acciones del resultado');var dockShare=button('Compartir',function(){runShare();},'flow-secondary'),dockPrimary=button('Guardar en su perfil',runResultPrimary,'flow-primary');dockPrimary.id='flow-result-dock-primary';dockShare.id='flow-result-dock-share';mobileDock.append(dockShare,dockPrimary);byId('res-photos').after(mobileDock);
    var resultPrimary=byId('flow-result-save'),resultStatus=byId('flow-result-status'),resultActionBusy=false;
    resultPrimary.onclick=runResultPrimary;
    function setResultStatus(message,state){resultStatus.textContent=message||'';resultStatus.dataset.state=state||'';}
    // En la vista profesional el guardado vive en «Guardar en un paciente» (smyl-patient-cases.js): el botón principal
    // lo usa y copia su texto (Guardar en paciente / Abrir ficha / Reintentar guardado) en vez de pedir un nombre oculto.
    function professionalEntry(){var b=byId('pc-save-entry');return b&&!b.closest('[hidden]')&&!document.documentElement.hasAttribute('data-consultorio-case')?b:null;}
    var observedEntry=null;
    function watchProfessionalEntry(){var b=byId('pc-save-entry');if(!b||observedEntry===b)return;observedEntry=b;var refresh=function(){updateResultPrimary(!!S._casoGuardado);};new MutationObserver(refresh).observe(b,{childList:true,characterData:true,subtree:true});var box=b.closest('section');if(box)new MutationObserver(refresh).observe(box,{attributes:true,attributeFilter:['hidden']});document.documentElement.classList.add('smyl-result-primary-saves');}
    function updateResultPrimary(saved){var pro=professionalEntry(),proLabel=pro&&pro.textContent.trim();var actionLabel=proLabel?(proLabel==='Guardar en un paciente'?'Guardar en paciente':proLabel):saved?'Guardado en su perfil ✓':'Guardar en su perfil';resultPrimary.textContent=actionLabel;dockPrimary.textContent=actionLabel;resultPrimary.disabled=resultActionBusy;dockPrimary.disabled=resultActionBusy;resultPrimary.setAttribute('aria-busy',String(resultActionBusy));dockPrimary.setAttribute('aria-busy',String(resultActionBusy));}
    function focusPatientName(){var target=byId('case-actions-box')||byId('fn');if(target)target.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth',block:'center'});setTimeout(function(){byId('fn')?.focus();},250);}
    async function runResultPrimary(){
      if(resultActionBusy)return;
      if(document.documentElement.hasAttribute('data-consultorio-case')){
        resultActionBusy=true;
        updateResultPrimary(false);
        setResultStatus('Guardando en el perfil del paciente…','working');
        try{
          var confirmed=await window.guardarCaso();
          setResultStatus(confirmed?'Simulación guardada en su perfil (aparte del expediente clínico).':'No se pudo confirmar el guardado. Vuelve a intentarlo.',confirmed?'success':'attention');
        }finally{resultActionBusy=false;updateResultPrimary(false);}
        return;
      }
      var pro=professionalEntry();if(pro){setResultStatus('','');pro.click();return;}
      if(S._casoGuardado){setResultStatus('Ya está guardado en su perfil. Para enviarlo, toca «Compartir».','success');return;}
      var name=byId('fn');if(!name||!name.value.trim()){setResultStatus('Completa el nombre del paciente para guardar el resultado.','attention');focusPatientName();return;}
      resultActionBusy=true;updateResultPrimary(false);setResultStatus('Guardando propuesta y fotografías en su perfil…','working');
      try{var saved=await window.guardarCaso();if(saved){updateResultPrimary(true);setResultStatus('Resultado guardado en su perfil.','success');}else setResultStatus('No se pudo guardar. Revisa tu conexión e intenta de nuevo.','attention');}
      catch(error){S._guardandoCaso=false;window.restaurarBotonGuardado?.(byId('btn-guardar'));console.error('[SMYL] Error al guardar desde el resultado:',error);setResultStatus('No se pudo guardar. Tu simulación sigue disponible.','attention');}
      finally{resultActionBusy=false;updateResultPrimary(!!S._casoGuardado);}
    }
    window.addEventListener('smyl:case-saved',function(){resultActionBusy=false;updateResultPrimary(true);setResultStatus('Resultado guardado en su perfil.','success');});
    // Lo que muestra el resultado es lo que se generó (no lo que se está eligiendo ahora): se toma de los datos de esa generación.
    function shownOptions(){var view=S.baVistaActual||'frontal',visual=S.simulationQualityByView?.[view]?.metrics?.trace?.visualOptions;return SmylSmileModes.normalize(Object.assign({},S.smileDesign,visual||{}));}
    function shownTone(){var view=S.baVistaActual||'frontal',visual=S.simulationQualityByView?.[view]?.metrics?.trace?.visualOptions;if(visual)return visual.current?'current':visual.shade||currentToneCode();return currentToneCode();}
    function renderConsiderations(){
      // Todo sale de la traza de la VISTA mostrada (la misma que usa veredictoDeVista), no de la última generación de otra vista.
      var view=S.baVistaActual||'frontal',design=shownOptions(),meta=S.simulationQualityByView?.[view]?.metrics?.trace||{},list=byId('flow-considered-list');
      if(!list)return;
      var codes=Array.isArray(meta.caseNoticeCodes)?meta.caseNoticeCodes:[],notes=codes.map(function(code){return window.SmylCaseRules?.resultNote(code);}).filter(Boolean);
      var data=window.SmylResultRules.considerations({mode:design.mode,arch:design.arch,toneLabel:SmylSmileModes.changesColor(design)?patientToneLabel(shownTone()):'',notes:notes,verdict:meta.verdict,reasons:meta.verdictReasons});
      list.replaceChildren();
      data.items.forEach(function(item){var li=element('li',item.kind==='warn'?'is-warn':'');li.textContent=item.text;list.append(li);});
      byId('flow-considered-legal').textContent=data.legal;
      byId('flow-result-legal').textContent=data.underImage;
    }
    function renderResultExperience(){var design=shownOptions();byId('flow-result-objective').textContent=guidedObjectiveLabel(design.mode)+(SmylSmileModes.changesColor(design)?' · '+patientToneLabel(shownTone()):'')+' · '+guidedArchLabel(design.arch);toneTool.textContent='Cambiar color';byId('flow-result-color').hidden=design.mode==='alignment';toneTool.hidden=design.mode==='alignment';renderConsiderations();updateResultPrimary(!!S._casoGuardado);}
    // «Probar otra variante»: una simulación más (se confirma antes). «Cambiar color»: vuelve al paso 2 conservando la foto.
    byId('flow-result-color').onclick=openToneSelection;
    byId('flow-result-retry').onclick=function(){if(busy||generating)return;byId('flow-retry-confirm').hidden=false;byId('flow-retry-yes').focus();};
    byId('flow-retry-no').onclick=function(){byId('flow-retry-confirm').hidden=true;byId('flow-result-retry').focus();};
    byId('flow-retry-yes').onclick=function(){byId('flow-retry-confirm').hidden=true;var again=byId('btn-regenerar');if(again&&!again.disabled)again.click();};
    // Compartir: archivo por el menú del sistema (Web Share) y descarga como respaldo. No exige guardar ni abrir el expediente; un resultado rechazado jamás se comparte.
    var shareBusy=false,shareFallback=null;
    function shareContext(){return window.contextoParaCompartir?window.contextoParaCompartir():{clinic:'',name:'',phone:'',responsible:null};}
    async function runShare(){
      if(shareBusy||busy||generating)return;
      var ctx=shareContext();
      if(!window.SmylShare.canShare(window.veredictoDeVista?window.veredictoDeVista(S.baVistaActual||'frontal'):S.lastGenerationMeta?.verdict)){setResultStatus(window.SmylShare.REJECTED_MESSAGE,'attention');return;}
      shareBusy=true;byId('flow-result-share').disabled=true;dockShare.disabled=true;byId('flow-share-panel').hidden=true;setResultStatus('Preparando la imagen…','working');
      try{
        var made=await window.prepararImagenParaCompartir();
        if(!made){setResultStatus('Todavía no hay una simulación para compartir.','attention');return;}
        var text=window.SmylShare.whatsappText({name:ctx.name,clinic:ctx.clinic});
        var outcome=await window.SmylShare.shareFile(made.blob,text);
        if(outcome==='shared')setResultStatus('Listo. La imagen se envió desde el menú de tu dispositivo.','success');
        else if(outcome==='cancelled')setResultStatus('','');
        else{
          shareFallback={blob:made.blob,text:text,phone:ctx.phone};
          byId('flow-share-text').textContent='Este dispositivo no puede adjuntar la imagen desde aquí. Descárgala y envíala por WhatsApp junto con el mensaje.';
          byId('flow-share-panel').hidden=false;setResultStatus('','');
        }
      }catch(error){console.error('[SMYL] No se pudo preparar la imagen para compartir:',error);setResultStatus('No pudimos preparar la imagen. Tu simulación sigue aquí: inténtalo de nuevo.','attention');}
      finally{shareBusy=false;byId('flow-result-share').disabled=false;dockShare.disabled=false;}
    }
    byId('flow-result-share').onclick=runShare;
    byId('flow-share-download').onclick=function(){if(shareFallback){window.SmylShare.download(shareFallback.blob);setResultStatus('Imagen descargada.','success');}};
    byId('flow-share-whatsapp').onclick=function(){if(shareFallback)window.open(window.SmylShare.whatsappUrl(shareFallback.phone,shareFallback.text),'_blank','noopener');};
    window.smylCompartirDesdeResultado=runShare;
    var resultQuality=window.renderControlCalidadSimulacion;window.renderControlCalidadSimulacion=function(){var result=resultQuality.apply(this,arguments);renderResultExperience();return result;};
    byId('s-res').querySelector('.res-logo').after(steps(2));watchProfessionalEntry();setTimeout(function(){watchProfessionalEntry();updateResultPrimary(!!S._casoGuardado);},0);updateResultPrimary(!!S._casoGuardado);renderResultExperience();render();
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
