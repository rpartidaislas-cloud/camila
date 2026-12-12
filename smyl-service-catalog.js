/* SMYL · Catálogo dental activable por clínica. */
(function () {
  'use strict';
  var M=window.SmylServiceCatalogModel;
  if(!M)return;
  var state={tab:'services',loaded:false,loading:false,tenant:null,actor:null,canManage:false,canPrices:false,canInv:false,services:[],branches:[],branchPrices:[],query:'',category:'all',show:'all',bulk:false,sel:{},profs:[],profSvc:[],aiIds:{},relLoaded:false,aiAvailable:false,canSchedule:false,canAi:false,catRows:[],catsOk:false,showEmpty:false,openCats:{}};
  function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];});}
  function money(v){return v==null?'Precio pendiente':Number(v).toLocaleString('es-MX',{style:'currency',currency:'MXN'});}
  function label(rows,key){var x=rows.find(function(r){return r[0]===key;});return x?x[1]:key;}
  async function query(builder){var r=await(typeof window.sbTimeout==='function'?window.sbTimeout(builder):builder);if(r&&r.error)throw r.error;return r?r.data:null;}
  function notice(text,tone){var h=document.getElementById('catalog-feedback');if(h)h.innerHTML=text?'<div class="catalog-notice" data-tone="'+esc(tone||'info')+'">'+esc(text)+'</div>':'';}
  function build(){var page=document.getElementById('p-precios');if(!page||page.dataset.catalogBuilt)return;page.dataset.catalogBuilt='true';page.innerHTML='<header class="catalog-head"><h1>Servicios y plantillas</h1><p>Precios, claves y plantillas de tratamiento que usan Agenda, cotizaciones y Cobros y caja.</p><div class="catalog-head-actions"><button type="button" class="catalog-bulk-toggle" id="catalog-cats-open" hidden>Categorías</button><button type="button" class="catalog-bulk-toggle" id="catalog-bulk-toggle" aria-pressed="false" hidden>Editar varios</button><button type="button" class="btn btn-primary" id="catalog-custom">+ Servicio personalizado</button></div></header><nav class="catalog-tabs" role="tablist" aria-label="Servicios y plantillas"><button type="button" role="tab" id="catalog-tab-services" data-catalog-tab="services" aria-selected="true" aria-controls="catalog-pane-services">Servicios</button><button type="button" role="tab" id="catalog-tab-plans" data-catalog-tab="plans" aria-selected="false" aria-controls="catalog-pane-plans">Plantillas de tratamiento</button></nav><div id="catalog-feedback" aria-live="polite"></div><div id="catalog-pane-services" role="tabpanel" aria-labelledby="catalog-tab-services"><section class="catalog-readiness"><div><strong id="catalog-readiness-title"><span class="sk sk-line is-lg" style="display:inline-block;width:190px;vertical-align:middle" aria-hidden="true"></span><span class="sk-sr">Preparando resumen…</span></strong><p id="catalog-readiness-copy">Revisaremos precio e información fiscal de cada servicio activo.</p></div><div class="catalog-readiness-side"><b id="catalog-readiness-count"></b><div class="catalog-progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-label="Avance de configuración"><i id="catalog-progress-bar"></i></div></div></section><section class="catalog-toolbar"><label><span>Buscar servicio</span><input id="catalog-search" type="search" placeholder="Limpieza, carilla, ortodoncia…"></label><label><span>Categoría</span><select id="catalog-category"><option value="all">Todas las categorías</option></select></label><label class="catalog-empty-toggle"><input type="checkbox" id="catalog-show-empty"> <span>Mostrar vacías</span></label><div class="catalog-toggle" role="group" aria-label="Filtrar servicios"><button data-catalog-show="all" aria-pressed="true">Todos</button><button data-catalog-show="active">Activos</button><button data-catalog-show="noprice">Sin precio<em data-catalog-count="noprice" hidden></em></button><button data-catalog-show="pending">Falta fiscal<em data-catalog-count="pending" hidden></em></button></div></section><div id="catalog-bulkbar" class="catalog-bulkbar" role="region" aria-label="Edición en bloque" hidden></div><div id="catalog-list" class="catalog-list"></div></div><div id="catalog-pane-plans" role="tabpanel" aria-labelledby="catalog-tab-plans" hidden></div><dialog id="catalog-dialog" class="catalog-dialog"></dialog><dialog id="catalog-bulk-dialog" class="catalog-dialog catalog-bulk-dialog"></dialog><dialog id="catalog-cat-dialog" class="catalog-dialog catalog-cat-dialog"></dialog><div id="precios-lista" hidden></div><button id="btn-guardar-precios" hidden type="button"></button>';var sel=page.querySelector('#catalog-category');fillCategoryFilter();page.querySelector('#catalog-search').oninput=function(){state.query=this.value.toLowerCase().trim();render();};sel.onchange=function(){state.category=this.value;render();};page.querySelectorAll('[data-catalog-show]').forEach(function(b){b.onclick=function(){state.show=b.dataset.catalogShow;render();};});page.querySelector('#catalog-custom').onclick=function(){openEditor(null,null);};page.querySelector('#catalog-show-empty').onchange=function(){state.showEmpty=this.checked;render();};page.querySelector('#catalog-cats-open').onclick=openCategoriesDialog;page.querySelectorAll('[data-catalog-tab]').forEach(function(b){b.onclick=function(){selectTab(b.dataset.catalogTab);};});}
  // Pestañas: «Servicios» (lo de siempre) y «Planes» (planes tipo de la clínica, smyl-plan-catalog.js).
  function selectTab(tab){var page=document.getElementById('p-precios');if(!page)return;state.tab=tab==='plans'?'plans':'services';page.querySelectorAll('[data-catalog-tab]').forEach(function(b){b.setAttribute('aria-selected',String(b.dataset.catalogTab===state.tab));});page.querySelector('#catalog-pane-services').hidden=state.tab!=='services';page.querySelector('#catalog-pane-plans').hidden=state.tab!=='plans';var actions=page.querySelector('.catalog-head-actions');if(actions)actions.hidden=state.tab!=='services';if(state.tab==='plans'&&window.SmylPlanCatalog)window.SmylPlanCatalog.mount(page.querySelector('#catalog-pane-plans'),{tenant:state.tenant,services:state.services,canManage:state.canManage,prices:priceFor});}
  function priceFor(serviceId){var scope=window.SmylBranchScope&&typeof window.SmylBranchScope.get==='function'?window.SmylBranchScope.get():null;if(scope&&window.SmylBranchScope&&scope!==window.SmylBranchScope.ALL){var own=state.branchPrices.find(function(x){return x.service_id===serviceId&&x.branch_id===scope;});if(own)return Number(own.price);}var sv=state.services.find(function(x){return x.id===serviceId;});return sv&&sv.reference_price!=null?Number(sv.reference_price):null;}
  // Roles: «Gestionar servicios» (catalog.manage o la administración general) y «Cambiar precios» (catalog.prices).
  async function capabilities(){var auth=await window.sb.auth.getUser();state.actor=auth.data&&auth.data.user&&auth.data.user.id;state.canManage=false;state.canPrices=false;state.canInv=false;var owner=window.miRolEquipo==='dueño';state.canSchedule=false;state.canAi=false;if(owner){state.canManage=true;state.canPrices=true;state.canSchedule=true;state.canAi=true;state.canInv=true;return;}var roles=await query(window.sb.from('smyl_member_roles').select('role_id').eq('tenant_id',state.tenant).eq('user_id',state.actor));var ids=(roles||[]).map(function(x){return x.role_id;});if(!ids.length)return;var perms=await query(window.sb.from('smyl_role_permissions').select('permission_key').eq('tenant_id',state.tenant).in('role_id',ids)),keys=(perms||[]).map(function(x){return x.permission_key;}),general=keys.indexOf('settings.manage')>=0,adopted=keys.some(function(k){return k.indexOf('catalog.')===0;});state.canManage=general||keys.indexOf('catalog.manage')>=0;state.canSchedule=keys.indexOf('schedule.manage')>=0;state.canAi=general;state.canInv=keys.indexOf('inventory.manage')>=0;
    // Si la clínica aún no estrena las funciones del catálogo (migración sin aplicar), se conserva el comportamiento anterior; la base de datos es la que manda.
    state.canPrices=keys.indexOf('catalog.prices')>=0||(general&&!adopted);}

  // Quién realiza cada servicio y cuáles ofrece la IA: se leen aparte para que, si faltan permisos o la migración, el catálogo siga funcionando.
  async function loadRelations(){state.relLoaded=false;state.aiAvailable=false;state.profs=[];state.profSvc=[];state.aiIds={};try{var t=state.tenant,r=await Promise.all([query(window.sb.from('smyl_professionals').select('id,display_name,active').eq('tenant_id',t).eq('active',true).order('display_name')),query(window.sb.from('smyl_professional_services').select('professional_id,service_id').eq('tenant_id',t))]);state.profs=r[0]||[];state.profSvc=r[1]||[];state.relLoaded=true;}catch(e){state.relLoaded=false;}try{var ai=await query(window.sb.from('smyl_ai_scheduling_services').select('service_id').eq('tenant_id',state.tenant));(ai||[]).forEach(function(x){state.aiIds[x.service_id]=true;});state.aiAvailable=true;}catch(e){state.aiAvailable=false;}}
  function profIdsFor(serviceId){var active={};state.profs.forEach(function(p){active[p.id]=true;});return state.profSvc.filter(function(x){return x.service_id===serviceId&&active[x.professional_id];}).map(function(x){return x.professional_id;});}
  function sk(k,o){return window.SmylSkeleton?window.SmylSkeleton.html(k,o):'<p>'+((o&&o.label)||'Cargando…')+'</p>';}
  function loadingSkeleton(on){if(on&&state.loaded)return;var h=document.getElementById('catalog-list');if(h)h.innerHTML=on?sk('table',{rows:7,cols:4,label:'Cargando catálogo de servicios'}):'';}
  async function load(force){if(!window.tenantId||state.loading||(state.loaded&&state.tenant===window.tenantId&&!force))return;state.loading=true;state.tenant=window.tenantId;loadingSkeleton(true);try{await capabilities();state.services=await query(window.sb.from('smyl_services').select('*').eq('tenant_id',state.tenant).order('category').order('name'))||[];await loadBranchPrices();await loadCategories();await loadRelations();state.loaded=true;notice(state.catsErr?'No se pudieron cargar las categorías. Se muestran las de siempre.':'',state.catsErr?'error':'');render();}catch(e){loadingSkeleton(false);notice('No se pudo cargar el catálogo: '+(e.message||'error de red'),'error');}finally{state.loading=false;}}
  // Precio por sucursal: el precio base queda en el servicio y aquí solo se guardan las excepciones de cada sede.
  async function loadCategories(){state.catsErr=false;try{state.catRows=(await query(window.sb.from('smyl_service_categories').select('key,name,sort_order,hidden').eq('tenant_id',state.tenant)))||[];state.catsOk=true;}catch(e){state.catRows=[];state.catsOk=false;var m=String(e&&e.message||'');if(!(e&&(e.code==='42P01'||e.code==='PGRST205'))&&!/smyl_service_categories/i.test(m))state.catsErr=true;}}
  async function loadBranchPrices(){try{state.branches=(await query(window.sb.from('smyl_branches').select('id,name,is_default,active').eq('tenant_id',state.tenant).eq('active',true).order('is_default',{ascending:false}).order('name')))||[];state.branchPrices=(await query(window.sb.from('smyl_service_branch_prices').select('service_id,branch_id,price').eq('tenant_id',state.tenant)))||[];}catch(e){state.branchPrices=[];}}
  function branchPriceFor(serviceId,branchId){var r=state.branchPrices.find(function(x){return x.service_id===serviceId&&x.branch_id===branchId;});return r?Number(r.price):null;}
  function branchPriceCount(serviceId){return state.branchPrices.filter(function(x){return x.service_id===serviceId;}).length;}
  function branchPricesBlock(existing,base){
    if(!existing||!state.canPrices||state.branches.length<2)return '';
    var n=branchPriceCount(existing.id),basePrice=existing.reference_price;
    return '<details class="catalog-branch-prices wide"'+(n?' open':'')+'><summary><span>Precio por sucursal</span><em>'+(n?n+(n===1?' sede con precio propio':' sedes con precio propio'):'Todas usan el precio base')+'</em></summary><div class="catalog-branch-body"><p>Deja el campo vacío para que la sede use el precio base'+(basePrice==null?'':' ('+money(basePrice)+')')+'. Solo captura las sedes que cobran distinto; lo ya cobrado o cotizado no cambia.</p><div class="catalog-branch-rows">'+state.branches.map(function(b){var own=branchPriceFor(existing.id,b.id);return '<label><span>'+esc(b.name)+(b.is_default?' <small>Principal</small>':'')+'</span><span class="catalog-money"><b>$</b><input type="number" min="0" step="0.01" inputmode="decimal" data-branch-price="'+b.id+'" value="'+(own==null?'':own)+'" placeholder="'+(basePrice==null?'Por definir':Number(basePrice).toFixed(2))+'"></span></label>';}).join('')+'</div><div class="catalog-branch-actions"><button type="button" class="catalog-save-branch" data-save-branch-prices>Guardar precios por sucursal</button><small data-branch-msg role="status"></small></div></div></details>';
  }
  async function saveBranchPrices(existing,root){
    var msg=root.querySelector('[data-branch-msg]'),button=root.querySelector('[data-save-branch-prices]'),inputs=Array.prototype.slice.call(root.querySelectorAll('[data-branch-price]'));
    button.disabled=true;msg.textContent='Guardando…';
    try{
      var changes=[];
      inputs.forEach(function(input){var raw=input.value.trim(),next=raw===''?null:Number(raw);if(next!==null&&(!Number.isFinite(next)||next<0||next>9999999999.99))throw new Error('Revisa los precios: deben ser números iguales o mayores a cero.');if(next!==branchPriceFor(existing.id,input.dataset.branchPrice))changes.push([input.dataset.branchPrice,next]);});
      if(!changes.length){msg.textContent='No hay cambios.';return;}
      for(var i=0;i<changes.length;i++)await query(window.sb.rpc('smyl_set_service_branch_price',{p_service_id:existing.id,p_branch_id:changes[i][0],p_price:changes[i][1]}));
      await loadBranchPrices();
      var count=branchPriceCount(existing.id),summary=root.querySelector('summary em');if(summary)summary.textContent=count?count+(count===1?' sede con precio propio':' sedes con precio propio'):'Todas usan el precio base';
      msg.textContent='Precios por sucursal guardados.';render();
      window.SmylSchedule&&window.SmylSchedule.reload&&window.SmylSchedule.reload();
    }catch(e){msg.textContent=(e&&e.message)||'No se pudieron guardar los precios.';}
    finally{button.disabled=false;}
  }
  function serviceFor(p){return state.services.find(function(s){return s.template_key===p.key;});}
  function matches(name,category,active,pending,missingPrice){var text=String(name||'').toLowerCase();if(state.query&&text.indexOf(state.query)<0)return false;if(state.category!=='all'&&category!==state.category)return false;if(state.show==='active'&&!active)return false;if(state.show==='noprice'&&(!active||!missingPrice))return false;if(state.show==='pending'&&(!active||!pending))return false;return true;}
  // ---- Categorías de la clínica: las 14 de siempre + lo que la clínica cambió o agregó (smyl_service_categories). ----
  function cats(){return M.mergeCategories(state.catRows);}
  function catByKey(k){return cats().filter(function(c){return c.key===k;})[0]||null;}
  function catKeyOf(row){var k=row&&row.category;return catByKey(k)?k:'other';}
  function catName(k){var c=catByKey(k);return c?c.name:'Otros';}
  function catOpts(current){return cats().filter(function(c){return !c.hidden||c.key===current;}).map(function(c){return '<option value="'+esc(c.key)+'"'+(c.key===current?' selected':'')+'>'+esc(c.name)+(c.hidden?' (oculta)':'')+'</option>';}).join('');}
  function svcCount(k){return state.services.filter(function(s){return catKeyOf(s)===k;}).length;}
  function newCatKey(){var k;do{k='c_'+Math.random().toString(36).slice(2,8).replace(/[^a-z0-9]/g,'x');}while(catByKey(k));return k;}
  function catNameError(name,exceptKey){var n=String(name||'').trim();if(!n)return 'Escribe el nombre de la categoría.';if(n.length>60)return 'El nombre admite hasta 60 caracteres.';var low=n.toLowerCase();if(cats().some(function(c){return c.key!==exceptKey&&c.name.toLowerCase()===low;}))return 'Ya existe una categoría llamada «'+n+'».';return '';}
  async function createCategory(name){
    var err=catNameError(name);if(err)throw new Error(err);
    var sorts=cats().map(function(c){return c.sort;}),row={tenant_id:state.tenant,key:newCatKey(),name:String(name).trim(),sort_order:(sorts.length?Math.max.apply(null,sorts):0)+10,hidden:false};
    await query(window.sb.from('smyl_service_categories').insert(row).select('key'));
    state.catRows.push({key:row.key,name:row.name,sort_order:row.sort_order,hidden:false});return row.key;
  }
  // Aviso breve con «Deshacer».
  var toastTimer=null;
  function toast(text,undo){
    var t=document.getElementById('catalog-toast');if(!t){t=document.createElement('div');t.id='catalog-toast';t.className='catalog-toast';t.setAttribute('role','status');document.body.appendChild(t);}
    t.textContent='';var m=document.createElement('span');m.textContent=text;t.appendChild(m);
    if(undo){var b=document.createElement('button');b.type='button';b.textContent='Deshacer';b.onclick=function(){t.hidden=true;undo();};t.appendChild(b);}
    t.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(function(){t.hidden=true;},9000);
  }
  // Mover servicios = cambiar smyl_services.category (misma política y mismos permisos que editar el servicio). No cambia precio, citas, cobros, factura ni formato de nota.
  function missingMsg(n){return 'No se pudo mover '+n+(n===1?' servicio':' servicios')+'. Revisa tus permisos.';}
  async function moveServices(ids,key,silent){
    var rows=state.services.filter(function(x){return ids.indexOf(x.id)>=0&&x.category!==key;});
    if(!rows.length)return;
    var prev={};rows.forEach(function(x){(prev[x.category]=prev[x.category]||[]).push(x.id);});
    var done;
    try{
      var res=await query(window.sb.from('smyl_services').update({category:key}).eq('tenant_id',state.tenant).in('id',rows.map(function(x){return x.id;})).select('id'));
      done=(res||[]).map(function(r){return r.id;});
    }catch(e){notice('No se pudo mover: '+dbMsg(e),'error');return;}
    var moved=rows.filter(function(x){return done.indexOf(x.id)>=0;}),missing=rows.length-moved.length;
    moved.forEach(function(x){x.category=key;});
    if(!moved.length){notice(missingMsg(missing),'error');return;}
    state.openCats[key]=true;render();
    if(missing)notice(missingMsg(missing),'error');
    if(!silent)toast((moved.length===1?'Movido':'Movidos '+moved.length)+' a «'+catName(key)+'»',async function(){
      var back={};moved.forEach(function(x){var o=Object.keys(prev).filter(function(k){return prev[k].indexOf(x.id)>=0;})[0];(back[o]=back[o]||[]).push(x.id);});
      var failed=0,ok=[];
      try{for(var k in back){if(Object.prototype.hasOwnProperty.call(back,k)){var r2=await query(window.sb.from('smyl_services').update({category:k}).eq('tenant_id',state.tenant).in('id',back[k]).select('id'));var got=(r2||[]).map(function(r){return r.id;});back[k].forEach(function(id){if(got.indexOf(id)>=0)ok.push([id,k]);else failed++;});}}}
      catch(e){ok.forEach(function(p){var sv=state.services.find(function(x){return x.id===p[0];});if(sv)sv.category=p[1];});render();notice('No se pudo deshacer: '+dbMsg(e),'error');return;}
      ok.forEach(function(p){var sv=state.services.find(function(x){return x.id===p[0];});if(sv)sv.category=p[1];});render();
      if(failed)notice(missingMsg(failed),'error');else toast('Se deshizo el cambio.');
    });
  }
  // Elegir una categoría (con «+ Nueva categoría…») en una ventana pequeña. Devuelve la clave o null.
  function pickCategory(opts){return new Promise(function(resolve){
    var d=document.getElementById('catalog-bulk-dialog'),done=false;
    d.innerHTML='<form novalidate><header><div><h2>'+esc(opts.title)+'</h2><p>'+esc(opts.help||'')+'</p></div><button type="button" data-close aria-label="Cerrar">×</button></header><div class="cat-pick" role="group" aria-label="Categorías">'+cats().filter(function(c){return !c.hidden;}).map(function(c){return '<button type="button" class="cat-pick-b" data-pick="'+esc(c.key)+'">'+esc(c.name)+'</button>';}).join('')+(state.catsOk?'<button type="button" class="cat-pick-b cat-pick-new" data-pick-new>+ Nueva categoría…</button>':'')+'</div><label class="catalog-bulk-field cat-pick-name" hidden><span>Nombre de la categoría</span><input name="newname" maxlength="60" autocomplete="off"></label><p class="catalog-form-error" role="alert" hidden></p><div class="catalog-dialog-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary" type="submit" hidden>Crear y elegir</button></div></form>';
    function finish(v){if(done)return;done=true;d.close();resolve(v);}
    var err=d.querySelector('.catalog-form-error'),nameBox=d.querySelector('.cat-pick-name'),go=d.querySelector('[type=submit]');
    d.querySelectorAll('[data-close]').forEach(function(b){b.onclick=function(){finish(null);};});d.oncancel=function(e){e.preventDefault();finish(null);};
    d.querySelectorAll('[data-pick]').forEach(function(b){b.onclick=function(){finish(b.dataset.pick);};});
    var nb=d.querySelector('[data-pick-new]');if(nb)nb.onclick=function(){nameBox.hidden=false;go.hidden=false;d.querySelector('[name=newname]').focus();};
    d.querySelector('form').onsubmit=async function(e){e.preventDefault();err.hidden=true;go.disabled=true;try{finish(await createCategory(d.querySelector('[name=newname]').value));}catch(x){err.textContent=x.message||'No se pudo crear la categoría.';err.hidden=false;go.disabled=false;}};
    d.showModal();
  });}
  async function moveWithPicker(ids,bulk){
    var key=await pickCategory({title:'Mover '+ids.length+(ids.length===1?' servicio a…':' servicios a…'),help:'Solo cambia de categoría: precio, citas, cobros y formato de nota no se tocan.'+(bulk?' Los planes o propuestas en borrador con estos servicios pedirán recargar.':'')});
    if(key)await moveServices(ids,key);
  }
  // Menú «⋯» de cada servicio: Editar y Mover a…
  function closeMenu(){var m=document.getElementById('catalog-menu');if(m){var t=m._trigger;m.remove();if(t){t.setAttribute('aria-expanded','false');}}document.removeEventListener('mousedown',menuOutside,true);document.removeEventListener('keydown',menuKey,true);}
  function menuOutside(e){var m=document.getElementById('catalog-menu');if(m&&!m.contains(e.target)&&!(m._trigger&&m._trigger.contains(e.target)))closeMenu();}
  function menuKey(e){var m=document.getElementById('catalog-menu');if(!m)return;if(e.key==='Escape'){e.preventDefault();var t=m._trigger;closeMenu();if(t)t.focus();}else if(e.key==='ArrowDown'||e.key==='ArrowUp'){var items=Array.prototype.slice.call(m.querySelectorAll('button:not([hidden])')),i=items.indexOf(document.activeElement);e.preventDefault();var n=e.key==='ArrowDown'?(i+1)%items.length:(i-1+items.length)%items.length;if(items[n])items[n].focus();}}
  function openMenu(trigger,row){
    closeMenu();var m=document.createElement('div');m.id='catalog-menu';m.className='catalog-menu';m.setAttribute('role','menu');m._trigger=trigger;
    function items(list){return list.map(function(x){return '<button type="button" role="menuitem" data-k="'+esc(x[0])+'"'+(x[2]?' class="is-on"':'')+'>'+esc(x[1])+'</button>';}).join('');}
    function main(){m.innerHTML=items([['edit','Editar'],['move','Mover a…  ▸']]);m.querySelector('[data-k=edit]').onclick=function(){closeMenu();openEditor(row,null);};m.querySelector('[data-k=move]').onclick=moveList;}
    function moveList(){
      var cur=catKeyOf(row);m.innerHTML='<p class="catalog-menu-h">Mover a</p>'+items(cats().filter(function(c){return !c.hidden||c.key===cur;}).map(function(c){return ['m:'+c.key,c.name,c.key===cur];}))+(state.catsOk?'<button type="button" role="menuitem" data-k="new" class="catalog-menu-new">+ Nueva categoría…</button>':'');
      m.querySelectorAll('[data-k^="m:"]').forEach(function(b){b.onclick=function(){var k=b.dataset.k.slice(2);closeMenu();if(k!==cur)moveServices([row.id],k);else trigger.focus();};});
      var nb=m.querySelector('[data-k=new]');if(nb)nb.onclick=function(){closeMenu();moveWithPicker([row.id]);};
      place();var f=m.querySelector('.is-on')||m.querySelector('button');if(f)f.focus();
    }
    function place(){var rr=trigger.getBoundingClientRect(),h=Math.min(m.offsetHeight||240,window.innerHeight-16);m.style.top=Math.max(8,Math.min(rr.bottom+4,window.innerHeight-h-8))+'px';}
    main();document.body.appendChild(m);trigger.setAttribute('aria-expanded','true');
    var r=trigger.getBoundingClientRect(),w=Math.min(280,window.innerWidth-16);m.style.width=w+'px';place();m.style.left=Math.max(8,Math.min(r.right-w,window.innerWidth-w-8))+'px';
    document.addEventListener('mousedown',menuOutside,true);document.addEventListener('keydown',menuKey,true);var f0=m.querySelector('button');if(f0)f0.focus();
  }
  function fillCategoryFilter(){var sel=document.getElementById('catalog-category');if(!sel)return;var cur=state.category;sel.innerHTML='<option value="all">Todas las categorías</option>'+cats().map(function(c){return '<option value="'+esc(c.key)+'">'+esc(c.name)+'</option>';}).join('');sel.value=catByKey(cur)||cur==='all'?cur:'all';if(sel.value!==cur)state.category=sel.value;}
  // Nombre de una categoría nueva (desde «Editar servicio»). Devuelve la clave creada o null.
  function pickNewCategory(){return new Promise(function(resolve){
    var d=document.getElementById('catalog-bulk-dialog'),done=false;
    d.innerHTML='<form novalidate><header><div><h2>Nueva categoría</h2><p>Se crea al instante y queda elegida para este servicio.</p></div><button type="button" data-close aria-label="Cerrar">×</button></header><label class="catalog-bulk-field"><span>Nombre de la categoría</span><input name="newname" maxlength="60" autocomplete="off" required></label><p class="catalog-form-error" role="alert" hidden></p><div class="catalog-dialog-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Crear</button></div></form>';
    function finish(v){if(done)return;done=true;d.close();resolve(v);}
    var err=d.querySelector('.catalog-form-error');
    d.querySelectorAll('[data-close]').forEach(function(b){b.onclick=function(){finish(null);};});d.oncancel=function(e){e.preventDefault();finish(null);};
    d.querySelector('form').onsubmit=async function(e){e.preventDefault();err.hidden=true;var go=d.querySelector('[type=submit]');go.disabled=true;try{finish(await createCategory(d.querySelector('[name=newname]').value));}catch(x){err.textContent=x.message||'No se pudo crear la categoría.';err.hidden=false;go.disabled=false;}};
    d.showModal();d.querySelector('input').focus();
  });}
  function bindCatalogList(host){
    host.querySelectorAll('[data-svc-menu]').forEach(function(b){b.onclick=function(){var row=state.services.find(function(x){return x.id===b.dataset.svcMenu;});if(!row)return;if(document.getElementById('catalog-menu')&&document.getElementById('catalog-menu')._trigger===b){closeMenu();return;}openMenu(b,row);};});
    host.querySelectorAll('[data-add-in]').forEach(function(b){b.onclick=function(){openEditor(null,null,{category:b.dataset.addIn});};});
    host.querySelectorAll('details.catalog-group').forEach(function(dt){dt.ontoggle=function(){state.openCats[dt.dataset.cat]=dt.open;};});
    // Arrastrar un servicio sobre el encabezado de otra categoría (solo con ratón).
    var dragId=null;
    host.querySelectorAll('[data-drag]').forEach(function(a){
      a.ondragstart=function(e){if(e.target.closest&&e.target.closest('button,input,a')&&e.target!==a){e.preventDefault();return;}dragId=a.dataset.drag;try{e.dataTransfer.setData('text/plain',dragId);e.dataTransfer.effectAllowed='move';}catch(x){}a.classList.add('is-dragging');};
      a.ondragend=function(){dragId=null;a.classList.remove('is-dragging');host.querySelectorAll('.is-drop').forEach(function(x){x.classList.remove('is-drop');});};
    });
    host.querySelectorAll('details.catalog-group>summary').forEach(function(sm){
      var key=sm.parentNode.dataset.cat;
      sm.ondragover=function(e){if(!dragId)return;var row=state.services.find(function(x){return x.id===dragId;});if(!row||catKeyOf(row)===key)return;e.preventDefault();try{e.dataTransfer.dropEffect='move';}catch(x){}sm.classList.add('is-drop');};
      sm.ondragleave=function(){sm.classList.remove('is-drop');};
      sm.ondrop=function(e){e.preventDefault();sm.classList.remove('is-drop');var id=dragId;dragId=null;if(id)moveServices([id],key);};
    });
  }
  // Ventana «Categorías»: crear, renombrar, ordenar y ocultar (se guarda en lote).
  function openCategoriesDialog(){
    var d=document.getElementById('catalog-cat-dialog'),work=cats().map(function(c){return {key:c.key,name:c.name,hidden:c.hidden,custom:c.custom,saved:c.saved,isNew:false,origName:c.name,origHidden:c.hidden,origSort:c.sort,pos:c.pos};}),removed=[];
    function dirty(){d.dataset.smylDirty='true';}
    function paint(focusKey,focusKind){
      var list=d.querySelector('.cat-list');list.innerHTML=work.map(function(c,i){var n=svcCount(c.key),removable=c.custom&&n===0;
        return '<li class="cat-row'+(c.hidden?' is-off':'')+'" data-key="'+esc(c.key)+'" draggable="true"><span class="cat-grip" aria-hidden="true">⠿</span><span class="cat-arrows"><button type="button" data-up aria-label="Subir '+esc(c.name)+'"'+(i===0?' disabled':'')+'>↑</button><button type="button" data-down aria-label="Bajar '+esc(c.name)+'"'+(i===work.length-1?' disabled':'')+'>↓</button></span><input class="cat-name" maxlength="60" value="'+esc(c.name)+'" aria-label="Nombre de la categoría"><small>'+(c.isNew?'nueva':n+(n===1?' servicio':' servicios'))+(c.hidden?' · oculta':'')+'</small><label class="svc-sw cat-vis"><span class="svc-sw-t"><strong class="cat-sr">Visible</strong></span><input type="checkbox" role="switch" data-vis aria-label="Visible: '+esc(c.name)+'"'+(c.hidden?'':' checked')+'><span class="svc-sw-ui" aria-hidden="true"></span></label>'+(removable?'<button type="button" class="cat-del" data-del aria-label="Borrar '+esc(c.name)+'">Borrar</button>':'')+'</li>';}).join('');
      list.querySelectorAll('li').forEach(function(li,i){var c=work[i];
        li.querySelector('.cat-name').oninput=function(){c.name=this.value;dirty();};
        li.querySelector('[data-vis]').onchange=function(){c.hidden=!this.checked;li.classList.toggle('is-off',c.hidden);dirty();};
        li.querySelector('[data-up]').onclick=function(){work.splice(i-1,0,work.splice(i,1)[0]);dirty();paint(c.key,'up');};
        li.querySelector('[data-down]').onclick=function(){work.splice(i+1,0,work.splice(i,1)[0]);dirty();paint(c.key,'down');};
        var del=li.querySelector('[data-del]');if(del)del.onclick=function(){if(!c.isNew)removed.push(c.key);work.splice(i,1);dirty();paint();};
        li.ondragstart=function(e){if(e.target&&e.target.tagName==='INPUT'){e.preventDefault();return;}d._drag=c.key;try{e.dataTransfer.setData('text/plain',c.key);e.dataTransfer.effectAllowed='move';}catch(x){}li.classList.add('is-dragging');};
        li.ondragend=function(){d._drag=null;li.classList.remove('is-dragging');list.querySelectorAll('.is-drop').forEach(function(x){x.classList.remove('is-drop');});};
        li.ondragover=function(e){if(d._drag&&d._drag!==c.key){e.preventDefault();li.classList.add('is-drop');}};
        li.ondragleave=function(){li.classList.remove('is-drop');};
        li.ondrop=function(e){e.preventDefault();li.classList.remove('is-drop');var from=work.findIndex(function(x){return x.key===d._drag;});if(from<0)return;var item=work.splice(from,1)[0],to=work.findIndex(function(x){return x.key===c.key;});work.splice(to,0,item);d._drag=null;dirty();paint(item.key);};
      });
      if(focusKey){var tgt=list.querySelector('li[data-key="'+focusKey+'"] '+(focusKind==='up'?'[data-up]:not([disabled])':focusKind==='down'?'[data-down]:not([disabled])':'.cat-name'));if(!tgt&&focusKind){tgt=list.querySelector('li[data-key="'+focusKey+'"] .cat-name');}if(tgt)tgt.focus();}
    }
    d.innerHTML='<form novalidate><header><div><h2>Categorías</h2><p>El orden se usa en Servicios y en la Consulta. Arrastra ⠿ o usa las flechas para ordenar.</p></div><button type="button" data-close aria-label="Cerrar">×</button></header><ul class="cat-list"></ul><button type="button" class="catalog-link cat-add" data-cat-add>+ Nueva categoría</button><p class="catalog-form-error" role="alert" hidden></p><div class="catalog-dialog-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Guardar</button></div></form>';
    paint();
    var err=d.querySelector('.catalog-form-error');
    d.querySelector('[data-cat-add]').onclick=function(){var k=newCatKey();while(work.some(function(w){return w.key===k;}))k=newCatKey();work.push({key:k,name:'',hidden:false,custom:true,saved:false,isNew:true,origName:'',origHidden:false,origSort:0,pos:999});dirty();paint(k);};
    d.querySelectorAll('[data-close]').forEach(function(b){b.onclick=function(){d.close();};});
    d.querySelector('form').onsubmit=async function(e){
      e.preventDefault();err.hidden=true;
      var seen={};for(var i=0;i<work.length;i++){var nm=String(work[i].name||'').trim();if(!nm){err.textContent='Todas las categorías necesitan nombre.';err.hidden=false;return;}if(nm.length>60){err.textContent='El nombre admite hasta 60 caracteres.';err.hidden=false;return;}var low=nm.toLowerCase();if(seen[low]){err.textContent='Hay dos categorías llamadas «'+nm+'».';err.hidden=false;return;}seen[low]=1;}
      var rows=[];work.forEach(function(c,i){var nm=String(c.name).trim(),sort=i*10,changed=c.isNew||nm!==c.origName||c.hidden!==c.origHidden||sort!==c.origSort;if(changed||c.saved)rows.push({tenant_id:state.tenant,key:c.key,name:nm,sort_order:sort,hidden:!!c.hidden});});
      var go=d.querySelector('[type=submit]');go.disabled=true;
      try{
        if(rows.length)await query(window.sb.from('smyl_service_categories').upsert(rows,{onConflict:'tenant_id,key'}).select('key'));
        if(removed.length)await query(window.sb.from('smyl_service_categories').delete().eq('tenant_id',state.tenant).in('key',removed).select('key'));
        d.dataset.smylDirty='false';d.close();await loadCategories();render();notice('Categorías guardadas.','success');
      }catch(x){err.textContent=/todavía tiene servicios|no se borran/i.test(String(x&&x.message))?x.message:'No se pudieron guardar las categorías: '+dbMsg(x);err.hidden=false;go.disabled=false;}
    };
    d.showModal();
  }
  function card(row,preset){var active=!!row&&row.active,pending=!row||row.fiscal_status!=='reviewed',missingPrice=!!row&&row.reference_price==null,noProf=!!row&&active&&state.relLoaded&&!profIdsFor(row.id).length,incomplete=active&&(pending||missingPrice||noProf),name=row?row.name:preset.name,patientName=row&&row.patient_name!==row.name?row.patient_name:'',category=row?catKeyOf(row):preset.category;if(!matches(name+' '+patientName,category,active,pending,active&&missingPrice))return '';var scope=row?label(M.scopes,row.scope_type):label(M.scopes,preset.scope_type),mode=row?row.pricing_mode:preset.pricing_mode,minutes=row?row.duration_minutes:preset.duration_minutes,flags='';if(!row)flags='<span class="catalog-flag" data-tone="off">Disponible</span>';else if(!active)flags='<span class="catalog-flag" data-tone="off">Desactivado</span>';else{if(missingPrice)flags+='<span class="catalog-flag" data-tone="warn">Falta precio</span>';if(pending)flags+='<span class="catalog-flag" data-tone="info">Falta fiscal</span>';if(noProf)flags+='<span class="catalog-flag" data-tone="warn" title="Ningún profesional lo realiza: no aparece en la Agenda ni en el asistente.">Sin profesional</span>';if(!incomplete)flags='<span class="catalog-flag" data-tone="ok">Listo para operar</span>';if(rqOk()&&effRQ(row))flags+='<span class="catalog-flag" data-tone="info" title="Si el plan del paciente lo lleva, Cotizaciones avisa «Por cotizar».">Requiere presupuesto</span>';if(enOk()&&row.en_consulta===true)flags+='<span class="catalog-flag" data-tone="info" title="Sale como botón al llenar la nota de la consulta.">En consulta</span>';if(state.aiAvailable&&state.aiIds[row.id])flags+='<span class="catalog-flag" data-tone="ai" title="El asistente puede sugerir horarios de este servicio.">La IA lo ofrece</span>';}return '<article class="catalog-service" data-active="'+active+'" data-ready="'+(!incomplete&&active)+'"'+(row&&state.canManage&&!state.bulk?' draggable="true" data-drag="'+row.id+'"':'')+'><div class="catalog-service-main"><h3>'+(state.bulk&&row&&state.canManage?'<label class="catalog-bulk-check"><input type="checkbox" data-bulk-id="'+row.id+'"'+(state.sel[row.id]?' checked':'')+' aria-label="Seleccionar '+esc(name)+'"></label>':'')+esc(name)+'</h3>'+(patientName?'<small class="catalog-patient-name">Paciente: '+esc(patientName)+'</small>':'')+'<p>'+esc(scope)+(mode&&mode!=='fixed'&&label(M.pricingModes,mode)!==scope?' · '+esc(label(M.pricingModes,mode)):'')+' · '+esc(minutes)+' min'+(row&&branchPriceCount(row.id)?' · precio varía por sede':'')+'</p><div class="catalog-flags">'+flags+'</div></div><div class="catalog-service-actions">'+(row?'':'<span class="catalog-off">Sin activar</span>')+(state.canManage?(row?'<button type="button" role="switch" class="catalog-switch" aria-checked="'+active+'" aria-label="'+(active?'Servicio activo: desactivar ':'Servicio desactivado: activar ')+esc(name)+'" data-toggle="'+row.id+'" data-next="'+(!active)+'"></button><button type="button" data-edit="'+row.id+'">Editar</button><button type="button" class="catalog-more-btn" data-svc-menu="'+row.id+'" aria-haspopup="menu" aria-expanded="false" aria-label="Más acciones de '+esc(name)+'">⋯</button>':'<button type="button" class="catalog-activate" data-activate="'+preset.key+'">Activar y configurar</button>'):'<span class="catalog-readonly">Sólo lectura</span>')+'</div></article>';}
  function customCard(row){var incomplete=row.active&&(row.reference_price==null||row.fiscal_status!=='reviewed');if(!matches(row.name+' '+row.patient_name,catKeyOf(row),row.active,row.fiscal_status!=='reviewed',row.active&&row.reference_price==null))return '';return card(row,{name:row.name,category:row.category,scope_type:row.scope_type,pricing_mode:row.pricing_mode,duration_minutes:row.duration_minutes,sat_product_service_code:row.sat_product_service_code});}
  function render(){var host=document.getElementById('catalog-list');if(!host||!state.loaded)return;var activeRows=state.services.filter(function(x){return x.active;}),active=activeRows.length,pending=activeRows.filter(function(x){return x.fiscal_status!=='reviewed';}).length,missingPrice=activeRows.filter(function(x){return x.reference_price==null;}).length,ready=activeRows.filter(function(x){return x.reference_price!=null&&x.fiscal_status==='reviewed';}).length,progress=active?Math.round(ready/active*100):0;var parts=[];if(missingPrice)parts.push(missingPrice+(missingPrice===1?' servicio sin precio':' servicios sin precio'));if(pending)parts.push(pending+(pending===1?' con revisión fiscal pendiente':' con revisión fiscal pendiente'));document.getElementById('catalog-readiness-title').textContent=active?(parts.length?parts.join(' · '):'Catálogo listo: precio y revisión fiscal al día'):'Activa los primeros servicios de la clínica';document.getElementById('catalog-readiness-copy').textContent=active?(missingPrice?(state.canPrices?'Pon precio a los servicios que vas a cotizar. La revisión fiscal se necesita para facturar.':'Los precios los define quien tiene permiso para cambiarlos. La revisión fiscal se necesita para facturar.'):pending?'Ya puedes cotizar y agendar. La revisión fiscal se necesita para facturar.':'El catálogo activo tiene precio e información fiscal revisada.'):'Elige únicamente los tratamientos que realmente ofrece la clínica.';document.getElementById('catalog-readiness-count').textContent=active?ready+' de '+active+(active===1?' listo':' listos'):'';document.querySelectorAll('[data-catalog-count]').forEach(function(em){var n=em.dataset.catalogCount==='noprice'?missingPrice:pending;em.textContent=String(n);em.hidden=!n;});document.getElementById('catalog-progress-bar').style.width=progress+'%';document.getElementById('catalog-progress-bar').parentElement.setAttribute('aria-valuenow',String(progress));document.querySelectorAll('[data-catalog-show]').forEach(function(b){b.setAttribute('aria-pressed',String(b.dataset.catalogShow===state.show));});var html='',presetKeys={};M.presets.forEach(function(p){presetKeys[p.key]=1;});var byCat={};cats().forEach(function(c){byCat[c.key]=[];});
    M.presets.forEach(function(p){var sv=serviceFor(p),k=sv?catKeyOf(sv):p.category;(byCat[k]||byCat.other).push(card(sv,p));});
    state.services.filter(function(x){return !x.template_key||!presetKeys[x.template_key];}).forEach(function(x){byCat[catKeyOf(x)].push(customCard(x));});
    var filtering=!!(state.query||state.category!=='all'||state.show!=='all'),emptyToo=state.showEmpty||!active;
    cats().forEach(function(cat){var inner=byCat[cat.key].join(''),n=state.services.filter(function(s){return s.active&&catKeyOf(s)===cat.key;}).length;if(!inner&&!(state.showEmpty&&!filtering))return;if(!n&&!emptyToo&&!filtering)return;
      html+='<details class="catalog-group" data-cat="'+esc(cat.key)+'"'+(filtering||state.openCats[cat.key]?' open':'')+'><summary><span>'+esc(cat.name)+'</span>'+(cat.hidden?'<em class="catalog-cat-hidden">oculta</em>':'')+'<small>'+n+(n===1?' activo':' activos')+'</small></summary><div>'+inner+(state.canManage?'<button type="button" class="catalog-add-here" data-add-in="'+esc(cat.key)+'">+ Agregar servicio aquí</button>':'')+'</div></details>';});
    host.innerHTML=html||'<div class="catalog-empty"><strong>No encontramos servicios</strong><p>Cambia el filtro o crea un servicio personalizado.</p></div>';bindCatalogList(host);host.querySelectorAll('[data-activate]').forEach(function(b){b.onclick=function(){openEditor(null,M.presets.find(function(p){return p.key===b.dataset.activate;}));};});host.querySelectorAll('[data-edit]').forEach(function(b){b.onclick=function(){openEditor(state.services.find(function(s){return s.id===b.dataset.edit;}),null);};});host.querySelectorAll('[data-price-for]').forEach(function(input){input.onchange=function(){var current=input.dataset.current||'';if(input.value===''&&current){input.value=current;return;}if(input.value!==''&&current!==''&&Number(input.value)===Number(current))return;savePrice(input.dataset.priceFor,input.value,input);};input.onkeydown=function(e){if(e.key==='Enter'){e.preventDefault();input.blur();}};});host.querySelectorAll('[data-toggle]').forEach(function(b){b.onclick=function(){toggle(b.dataset.toggle,b.dataset.next==='true');};});document.getElementById('catalog-custom').hidden=!state.canManage;document.getElementById('catalog-cats-open').hidden=!(state.canManage&&state.catsOk);fillCategoryFilter();bulkBind(host);}
  function opts(rows,current){return rows.map(function(x){return '<option value="'+x[0]+'"'+(x[0]===current?' selected':'')+'>'+esc(x[1])+'</option>';}).join('');}
  // La columna prep_instructions llega con la migración 20261122120000: sin ella el campo no se muestra ni se envía (así guardar servicios nunca falla).
  function prepFieldAvailable(existing){var rows=existing?[existing]:state.services||[];return !rows.length||rows.some(function(x){return x&&Object.prototype.hasOwnProperty.call(x,'prep_instructions');});}

  // «Tipo de consulta»: qué plantilla pide la Consulta al atender este servicio. La columna llega con la migración 20270122100000:
  // sin ella (el catálogo se lee con select('*')) el campo no se muestra ni se envía, así guardar servicios nunca falla.
  var CONSULTA_TIPOS=[['','Automático (por el nombre)'],['limpieza','Limpieza'],['resina','Resina'],['extraccion','Extracción'],['endodoncia','Endodoncia'],['otro','Otro']];
  function ctOk(){return state.services.some(function(x){return x&&Object.prototype.hasOwnProperty.call(x,'consulta_tipo');});}
  // Interruptor de sí/no: una fila completa con el interruptor a la derecha (casilla real, la etiqueta completa se puede tocar).
  function switchRow(name,title,hint,on,cls){return '<label class="svc-sw '+(cls||'')+'"><span class="svc-sw-t"><strong>'+esc(title)+'</strong><small>'+esc(hint)+'</small></span><input type="checkbox" role="switch" name="'+name+'"'+(on?' checked':'')+'><span class="svc-sw-ui" aria-hidden="true"></span></label>';}
  // «Formato de nota»: botones segmentados; el valor es el mismo consulta_tipo (vacío = automático por el nombre).
  var SEG_LABELS={'':'Automático',limpieza:'Limpieza',resina:'Resina',extraccion:'Extracción',endodoncia:'Endodoncia',otro:'Nota libre'};
  function consultaTipoField(existing){
    if(!ctOk())return '';
    var cur=existing&&existing.consulta_tipo?existing.consulta_tipo:'';
    return '<fieldset class="svc-seg-set catalog-consulta-tipo"><legend>Formato de nota</legend><div class="svc-seg">'+CONSULTA_TIPOS.map(function(x){return '<label class="svc-seg-b"><input type="radio" name="consulta_tipo" value="'+x[0]+'"'+(x[0]===cur?' checked':'')+'><span>'+esc(SEG_LABELS[x[0]]||x[1])+'</span></label>';}).join('')+'</div><small class="catalog-hint">Define qué nota se llena al atender este servicio. «Automático» la elige por el nombre.</small></fieldset>';
  }
  // «Frecuente en la consulta»: sale en «★ Frecuentes» al elegir el servicio de hoy. La columna llega con la migración 20270123120000;
  // sin ella el campo no se muestra ni se envía (guardar servicios nunca falla).
  function enOk(){return state.services.some(function(x){return x&&Object.prototype.hasOwnProperty.call(x,'en_consulta');});}
  function enConsultaField(existing){
    if(!enOk())return '';
    return switchRow('en_consulta','Frecuente en la consulta','Sale en «★ Frecuentes» al elegir el servicio de hoy.',!!(existing&&existing.en_consulta===true),'catalog-en-consulta');
  }
  // «Lo de siempre»: valores habituales de la nota por servicio (consulta_defaults) y cada cuánto sugerir la próxima cita (next_visit_days).
  // Columnas de la migración 20270128110000; sin ellas el bloque no se muestra ni se envía. Los campos salen de SmylConsultaPlantillas
  // (se lee al abrir el editor, no al cargar el archivo). Es una sugerencia: el doctor la revisa y firma en la consulta.
  var NEXT_VISIT=[[7,'En 1 semana'],[14,'En 2 semanas'],[30,'En 1 mes'],[90,'En 3 meses'],[180,'En 6 meses'],[365,'En 1 año']];
  function cdOk(){return ctOk()&&state.services.some(function(x){return x&&Object.prototype.hasOwnProperty.call(x,'consulta_defaults');});}
  function nvOk(){return state.services.some(function(x){return x&&Object.prototype.hasOwnProperty.call(x,'next_visit_days');});}
  function plantillas(){var P=window.SmylConsultaPlantillas;return P&&P.PROCEDURES&&typeof P.clean==='function'?P:null;}
  var LDS_BOX='display:block;min-height:44px;box-sizing:border-box;width:100%;';
  // Anestesia «de siempre» (clave reservada _anestesia de consulta_defaults; la plantilla la ignora): Sin definir (no guarda la clave) / Sin anestesia / un anestésico con cartuchos y técnica.
  function safetyLib(){var S=window.SmylProcedureSafety;return S&&S.ANESTHETICS?S:null;}
  function ldsAnesField(P,PSx,values){
    if(!PSx||typeof P.cleanAnesthesia!=='function')return '';
    var cur=P.cleanAnesthesia(values,PSx),mode=!cur?'':cur.none?'none':cur.agent,max=PSx.MAX_CARTRIDGES||12,carts=cur&&cur.carts?cur.carts:1,tech=cur&&cur.technique?cur.technique:'',i,ops='';
    ops+='<option value=""'+(mode===''?' selected':'')+'>Sin definir</option><option value="none"'+(mode==='none'?' selected':'')+'>Sin anestesia</option>';
    PSx.ANESTHETICS.forEach(function(a){ops+='<option value="'+esc(a.id)+'"'+(mode===a.id?' selected':'')+'>'+esc(a.label)+'</option>';});
    var cs='';for(i=1;i<=max;i++)cs+='<option value="'+i+'"'+(i===carts?' selected':'')+'>'+i+'</option>';
    var ts='<option value="">Sin definir</option>'+P.TECHNIQUES.map(function(t){return '<option value="'+esc(t)+'"'+(t===tech?' selected':'')+'>'+esc(t)+'</option>';}).join('');
    var show=mode&&mode!=='none';
    return '<div class="lds-f lds-anes" data-lds-anes style="margin-top:10px"><span class="catalog-label">Anestesia</span>'
      +'<select data-an="mode" aria-label="Anestesia de siempre" style="'+LDS_BOX+'">'+ops+'</select>'
      +'<div data-an-extra'+(show?'':' hidden')+' style="display:'+(show?'grid':'none')+';grid-template-columns:1fr 2fr;gap:8px;margin-top:6px"><label><span class="catalog-label">Cartuchos</span><select data-an="carts" aria-label="Cartuchos de anestesia" style="'+LDS_BOX+'">'+cs+'</select></label>'
      +'<label><span class="catalog-label">Técnica</span><select data-an="technique" aria-label="Técnica de anestesia" style="'+LDS_BOX+'">'+ts+'</select></label></div>'
      +'<small class="catalog-hint">En la consulta se propone y el doctor la confirma; nunca se registra sola.</small></div>';
  }
  function ldsAnesSync(scope){
    var m=scope.querySelector('[data-an="mode"]'),x=scope.querySelector('[data-an-extra]');if(!m||!x)return;
    var on=!!m.value&&m.value!=='none';x.hidden=!on;x.style.display=on?'grid':'none';
  }
  function ldsInner(tipo,values){
    var P=plantillas(),proc=P&&tipo&&Object.prototype.hasOwnProperty.call(P.PROCEDURES,tipo)?P.PROCEDURES[tipo]:null;
    // «Qué se hizo» (texto libre de Nota libre/Otro) no se prellena en la consulta: no se ofrece aquí.
    var fields=proc?proc.fields.filter(function(f){return f.key!=='que';}):[];
    var PSx=safetyLib();
    if(!fields.length&&!(proc&&PSx&&typeof P.cleanAnesthesia==='function'))return '';
    var v=P.clean(tipo,values),h='<legend>Lo de siempre</legend><small class="catalog-hint">Se prellena en la consulta; el doctor lo revisa antes de firmar.</small>';
    fields.forEach(function(f){
      var cur=v[f.key];
      h+='<div class="lds-f" style="margin-top:10px"><span class="catalog-label">'+esc(f.label)+'</span>';
      if(f.type==='one')h+='<select data-k="'+esc(f.key)+'" aria-label="'+esc(f.label)+'" style="'+LDS_BOX+'"><option value="">—</option>'+f.options.map(function(o){return '<option value="'+esc(o)+'"'+(o===cur?' selected':'')+'>'+esc(o)+'</option>';}).join('')+'</select>';
      else if(f.type==='many')h+='<div style="display:flex;flex-wrap:wrap;gap:6px">'+f.options.map(function(o){return '<label style="display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 12px;border:1px solid #d5dde7;border-radius:8px;background:#fff;cursor:pointer"><input type="checkbox" data-k="'+esc(f.key)+'" value="'+esc(o)+'"'+(cur&&cur.indexOf(o)>=0?' checked':'')+'><span>'+esc(o)+'</span></label>';}).join('')+'</div>';
      else h+='<input type="text" data-k="'+esc(f.key)+'" maxlength="'+(f.max||120)+'" aria-label="'+esc(f.label)+'" value="'+esc(cur||'')+'" style="'+LDS_BOX+'">';
      h+='</div>';
    });
    return h+ldsAnesField(P,PSx,values);
  }
  function ldsField(existing){
    if(!cdOk()||!plantillas())return '';
    var tipo=existing&&existing.consulta_tipo?existing.consulta_tipo:'',inner=ldsInner(tipo,existing&&existing.consulta_defaults);
    return '<fieldset class="svc-seg-set catalog-lds" data-lds data-tipo="'+esc(tipo)+'"'+(inner?'':' hidden')+'>'+inner+'</fieldset>';
  }
  // Lee lo capturado en el bloque y lo limpia con la plantilla del tipo: solo claves y opciones válidas; vacío = null.
  function ldsRead(scope,tipo){
    var P=plantillas(),box=scope.querySelector('[data-lds]');
    if(!P||!box||!tipo)return null;
    var raw={};
    Array.prototype.forEach.call(box.querySelectorAll('[data-k]'),function(el){
      var k=el.getAttribute('data-k');
      if(el.type==='checkbox'){if(el.checked)(raw[k]=raw[k]||[]).push(el.value);}
      else if(el.value)raw[k]=el.value;
    });
    var out=P.clean(tipo,raw);delete out.que;
    var am=box.querySelector('[data-an="mode"]'),PSx=safetyLib();
    if(am&&PSx&&typeof P.cleanAnesthesia==='function'&&am.value){
      var ac=box.querySelector('[data-an="carts"]'),at=box.querySelector('[data-an="technique"]');
      var cand=am.value==='none'?{none:true}:{agent:am.value,carts:Number(ac&&ac.value),technique:at?at.value:''};
      var cl=P.cleanAnesthesia({_anestesia:cand},PSx);if(cl)out[P.ANES_KEY||'_anestesia']=cl;
    }
    return Object.keys(out).length?out:null;
  }
  // Al cambiar el tipo se redibuja con los campos del nuevo tipo; lo que no aplica se descarta.
  function ldsRedraw(scope,newTipo){
    var box=scope.querySelector('[data-lds]');if(!box)return;
    var old=box.getAttribute('data-tipo')||'',kept=old?ldsRead(scope,old):null;
    box.textContent='';
    var inner=ldsInner(newTipo,kept||{});
    if(inner){box.insertAdjacentHTML('beforeend',inner);box.hidden=false;}else box.hidden=true;
    box.setAttribute('data-tipo',newTipo||'');
  }
  function nextVisitField(existing){
    if(!nvOk())return '';
    var cur=existing&&existing.next_visit_days!=null?Number(existing.next_visit_days):null,opts=NEXT_VISIT.slice();
    if(cur!=null&&isFinite(cur)&&!opts.some(function(o){return o[0]===cur;}))opts.push([cur,'En '+cur+' días']);
    return '<label class="catalog-next-visit" style="display:block;margin-top:12px"><span class="catalog-label">Próxima cita sugerida</span><select name="next_visit_days" style="'+LDS_BOX+'"><option value="">Sin sugerencia</option>'+opts.map(function(o){return '<option value="'+o[0]+'"'+(o[0]===cur?' selected':'')+'>'+esc(o[1])+'</option>';}).join('')+'</select></label>';
  }
  function nextVisitRead(form){var el=form.elements.next_visit_days;var n=el&&el.value!==''?Number(el.value):null;return n!=null&&isFinite(n)?n:null;}
  function consultaSection(existing){return consultaTipoField(existing)+ldsField(existing)+nextVisitField(existing)+enConsultaField(existing);}
  // Estado del servicio (mismos cálculos de la lista) y resumen fiscal.
  function fisMissing(r){var m=[];if(!r.sat_product_service_code)m.push('ClaveProdServ');if(!r.sat_unit_code)m.push('ClaveUnidad');if(!r.tax_object_code)m.push('ObjetoImp');if(!r.tax_treatment||r.tax_treatment==='pending')m.push('IVA');return m;}
  function fisSummary(r){if(r.fiscal_status==='reviewed')return 'Revisada';var m=fisMissing(r);return m.length?'Falta: '+m.join(', '):'Falta revisar';}
  function statusPills(existing,base){
    var out='',cat=catByKey(catKeyOf(base))&&[base.category,catName(catKeyOf(base))];
    if(existing){
      var pending=base.fiscal_status!=='reviewed',noPrice=base.reference_price==null,noProf=existing.active&&state.relLoaded&&!profIdsFor(existing.id).length;
      if(!existing.active)out+='<span class="svc-pill g">Desactivado</span>';
      else{if(!pending&&!noPrice&&!noProf)out+='<span class="svc-pill ok">Listo para operar</span>';if(noPrice)out+='<span class="svc-pill w">Falta precio</span>';if(pending)out+='<span class="svc-pill w" data-pill-fiscal>Falta fiscal</span>';if(noProf)out+='<span class="svc-pill w">Sin profesional</span>';}
    }else out+='<span class="svc-pill g">Sin guardar</span>';
    if(cat)out+='<span class="svc-pill g" data-pill-cat>'+esc(cat[1])+'</span>';
    return out;
  }
  function edNav(consultaHtml,availHtml,base,matHtml){
    var items=[['datos','Datos',''],['consulta','En la consulta',consultaHtml],['agenda','Agenda y asistente',availHtml],['material','Material del servicio',matHtml],['paciente','Para el paciente',true],['facturacion','Facturación',true]];
    return '<nav class="svc-ed-nav" aria-label="Secciones">'+items.filter(function(x){return x[2]===''||x[2];}).map(function(x,i){return '<button type="button" class="svc-ed-nav-b'+(i===0?' is-on':'')+'" data-go="'+x[0]+'"'+(x[0]==='facturacion'&&fisMissing(base).length&&base.fiscal_status!=='reviewed'?' data-warn="true"':'')+'>'+esc(x[1])+'</button>';}).join('')+'</nav>';
  }
  // «Disponibilidad» del servicio: quién lo realiza y si la IA puede ofrecerlo. Se guarda junto con el servicio.
  // «Requiere presupuesto»: si el plan del paciente lleva este servicio, Cotizaciones avisa «Por cotizar». Solo existe cuando la base ya tiene la columna.
  var QUOTE_CATEGORIES=['surgery','prosthodontic','aesthetic','orthodontic','implantology','endodontic'];
  function rqOk(){return state.services.some(function(x){return 'requires_quote' in x;});}
  // null = según la categoría; true/false = decisión explícita de la clínica.
  function effRQ(row){return row&&row.requires_quote!=null?row.requires_quote===true:QUOTE_CATEGORIES.indexOf(row&&row.category)>=0;}
  function quoteSwitch(existing,base){
    if(!rqOk()||!state.canManage)return '';
    var on=existing?effRQ(existing):effRQ(base);
    return switchRow('requires_quote','Requiere presupuesto','Si el plan del paciente lleva este servicio, Cotizaciones te avisa «Por cotizar». Los servicios sin esta marca se cobran directo en la cita.',on,'catalog-ai-switch');
  }
  function initials(n){var w=String(n||'').replace(/^(Dr\.?|Dra\.?|Lic\.?)\s+/i,'').trim().split(/\s+/).filter(Boolean);return ((w[0]||'?').charAt(0)+(w.length>1?w[1].charAt(0):'')).toUpperCase();}
  function availabilityBlock(existing,base){
    var whoOk=state.canSchedule&&state.relLoaded&&state.profs.length>0,aiOk=state.canAi&&state.aiAvailable,rq=quoteSwitch(existing,base);
    if(!whoOk&&!aiOk&&!rq)return '';
    var chosen=existing?profIdsFor(existing.id):[];
    var who=whoOk?'<fieldset class="catalog-who"><legend>Quién lo realiza</legend><div class="catalog-chips">'+state.profs.map(function(p){var nm=p.display_name||'Profesional';return '<label class="catalog-chip"><input type="checkbox" name="who" value="'+esc(p.id)+'"'+(chosen.indexOf(p.id)>=0?' checked':'')+'><i aria-hidden="true">'+esc(initials(nm))+'</i><span>'+esc(nm)+'</span></label>';}).join('')+'<button type="button" class="catalog-chip catalog-chip-all" data-who-all><i aria-hidden="true">+</i><span>Marcar todos</span></button></div><small>Solo ellos reciben citas de este servicio, en la Agenda y con el asistente.</small></fieldset>':'';
    var ai=aiOk?switchRow('ai_offer','La IA puede ofrecerlo','El asistente podrá sugerir horarios de este servicio a los pacientes. Tú confirmas cada cita.',!!(existing&&state.aiIds[existing.id]),'catalog-ai-switch'):'';
    return '<div class="catalog-avail">'+who+ai+rq+'</div>';
  }
  async function saveRelations(id,form){
    var msg='',boxes=form.querySelectorAll('[name="who"]');
    if(boxes.length){try{var want=Array.prototype.filter.call(boxes,function(b){return b.checked;}).map(function(b){return b.value;}),have=profIdsFor(id),add=want.filter(function(x){return have.indexOf(x)<0;}),del=have.filter(function(x){return want.indexOf(x)<0;});
      if(add.length)await query(window.sb.from('smyl_professional_services').upsert(add.map(function(pid){return {tenant_id:state.tenant,professional_id:pid,service_id:id};}),{onConflict:'tenant_id,professional_id,service_id',ignoreDuplicates:true}).select('professional_id'));
      if(del.length)await query(window.sb.from('smyl_professional_services').delete().eq('tenant_id',state.tenant).eq('service_id',id).in('professional_id',del).select('professional_id'));
    }catch(e){msg='no se pudo guardar quién lo realiza ('+(e.message||'error')+').';}}
    var sw=form.querySelector('[name="ai_offer"]');
    if(sw&&sw.checked!==!!state.aiIds[id]){try{var r=await query(window.sb.rpc('smyl_set_ai_services',{p_service_ids:[id],p_allowed:sw.checked}));if(r&&r.turned_off)msg=(msg?msg+' ':'')+'la IA quedó apagada porque ya no tiene servicios que ofrecer.';}catch(e){msg=(msg?msg+' ':'')+'no se pudo cambiar «La IA puede ofrecerlo» ('+(e.message||'error')+').';}}
    return msg;
  }
  // La base solo admite un servicio ACTIVO por nombre (sin importar mayúsculas). Se avisa en español y, al activar una plantilla, se reutiliza el que ya existía.
  function sameName(a,b){return String(a||'').trim().toLowerCase()===String(b||'').trim().toLowerCase();}
  function dupName(name,exceptId){return state.services.find(function(x){return x.active&&x.id!==exceptId&&sameName(x.name,name);});}
  function dbMsg(e){var m=String((e&&e.message)||'');return /smyl_services_name_idx|duplicate key/i.test(m)?'ya existe un servicio activo con ese nombre. Cambia el nombre o edita ese servicio.':(m||'error');}
  // ---- «Material del servicio»: kit de insumos por cita (smyl_service_materials). Nada se guarda sin «Guardar material del servicio». ----
  var matCur=null;
  var MAT_ERR={quota:'Llegaste al límite de sugerencias de IA por ahora. Intenta más tarde.',credits:'Se acabaron los créditos de IA. Recárgalos para seguir.',forbidden:'No tienes permiso para pedir sugerencias de material.',bad_request:'No se pudo preparar la petición. Intenta de nuevo.',ai_error:'La IA no respondió bien. Intenta de nuevo.',unavailable:'La sugerencia con IA no está disponible por ahora.',ai_not_configured:'La sugerencia con IA no está disponible por ahora.'};
  var MAT_GENERIC='No se pudo obtener la sugerencia. Intenta de nuevo.';
  function matNoAccess(e){var c=String(e&&e.code||''),m=String(e&&e.message||'');return c==='42501'||c==='PGRST301'||c==='401'||c==='403'||/permission denied|row-level security|No puedes/i.test(m);}
  function matSku(){var a='ABCDEFGHIJKLMNPQRSTUVWXYZ0123456789',s='IA-',i;for(i=0;i<6;i++)s+=a.charAt(Math.floor(Math.random()*a.length));return s;}
  function matUuid(){return window.crypto&&window.crypto.randomUUID?window.crypto.randomUUID():'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g,function(){return Math.floor(Math.random()*16).toString(16);});}
  function matByItem(m,id){return m.catalog.filter(function(x){return x.id===id;})[0]||null;}
  function matExpectedOf(rows){return rows.map(function(r){return {item_id:r.item_id,expected_quantity:Number(r.expected_quantity)};}).sort(function(a,b){return a.item_id<b.item_id?-1:a.item_id>b.item_id?1:0;});}
  function matQtyOk(v){var s=String(v==null?'':v).trim();return /^\d+(\.\d{1,3})?$/.test(s)&&Number(s)>0&&Number(s)<=99999999;}
  function matSection(existing){return state.canInv&&existing&&existing.id&&existing.active?'<p class="svc-mat-note">Cantidades aproximadas por cita. No sugiere dosis ni decisiones clínicas.</p><div data-mat-body><p class="svc-mat-msg">Cargando material…</p></div>':'';}
  function matBind(d,existing,edForm){
    var host=d.querySelector('[data-mat-body]');if(!host||!existing){matCur=null;return;}
    var m={svc:existing.id,status:'loading',catalog:[],lines:[],expected:[],missing:[],suggesting:false,dirty:false,formDirty:d.dataset.smylDirty==='true',note:'',err:'',saving:false,sugMsg:'',ai:false};
    matCur=m;
    function live(){return matCur===m&&d.open&&host.isConnected;}
    function dirty(){if(m.note==='Material guardado.'){m.note='';var sn=host.querySelector('[data-mat-note]');if(sn)sn.remove();}m.dirty=true;d.dataset.smylDirty='true';var h=host.querySelector('[data-mat-dirty]');if(h)h.hidden=false;}
    function outside(ev){if(!(ev.target.closest&&ev.target.closest('[data-sec="material"]')))m.formDirty=true;}
    edForm.addEventListener('input',outside,true);edForm.addEventListener('change',outside,true);
    function mk(tag,cls,text,attrs){var e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;if(attrs)Object.keys(attrs).forEach(function(k){e.setAttribute(k,attrs[k]);});return e;}
    function btn(text,attr,cls){var b=mk('button',cls||'btn btn-secondary svc-mat-btn',text,{type:'button'});if(attr)b.setAttribute(attr,'');return b;}
    function readError(e){return matNoAccess(e)?'Sin acceso':'No se pudo cargar el material';}
    async function loadKit(){
      m.status='loading';m.err='';paint();
      try{
        var r=await Promise.all([query(window.sb.from('smyl_service_materials').select('item_id,expected_quantity').eq('tenant_id',state.tenant).eq('service_id',m.svc)),query(window.sb.from('smyl_inventory_items').select('id,name,unit,active').eq('tenant_id',state.tenant))]);
        if(!live())return;
        var rows=(r[0]||[]).map(function(x){return {item_id:x.item_id,expected_quantity:Number(x.expected_quantity)};});
        m.catalog=(r[1]||[]).map(function(x){return {id:x.id,name:String(x.name||''),unit:String(x.unit||''),active:x.active!==false};});
        m.expected=matExpectedOf(rows);
        m.lines=m.expected.map(function(x){return {item_id:x.item_id,qty:String(x.expected_quantity),ai:false};});
        m.status='ok';m.dirty=false;m.ai=false;m.sugMsg='';
      }catch(e){if(!live())return;m.status=matNoAccess(e)?'noaccess':'error';m.err=readError(e);}
      paint();
    }
    function paint(){
      host.textContent='';
      if(m.status==='loading'){host.appendChild(mk('p','svc-mat-msg','Cargando material…'));return;}
      if(m.status!=='ok'){var p=mk('p','svc-mat-msg',m.err,{role:'alert','data-mat-error':m.status});host.appendChild(p);if(m.status==='error'){var rb=btn('Reintentar','data-mat-retry');rb.onclick=loadKit;host.appendChild(rb);}return;}
      var list=mk('div','svc-mat-list');
      if(!m.lines.length)list.appendChild(mk('p','svc-mat-empty','Este servicio todavía no tiene material.'));
      m.lines.forEach(function(l,i){
        var it=matByItem(m,l.item_id),row=mk('div','svc-mat-row',null,{'data-mat-row':l.item_id}),nm=mk('span','svc-mat-name',it?it.name:'Insumo no disponible');
        if(l.ai)nm.appendChild(mk('em','svc-mat-chip','IA',{'data-mat-chip':''}));
        var q=mk('input','svc-mat-qty',null,{type:'number',min:'0.001',step:'0.001',inputmode:'decimal','aria-label':'Cantidad de '+(it?it.name:'insumo')});q.value=l.qty;
        q.oninput=function(){l.qty=q.value;dirty();};
        q.onkeydown=function(ev){if(ev.key==='Enter')ev.preventDefault();};
        var u=mk('span','svc-mat-unit',it?it.unit:''),rm=btn('Quitar','data-mat-remove');rm.setAttribute('aria-label','Quitar '+(it?it.name:'insumo'));
        rm.onclick=function(){m.lines.splice(i,1);dirty();paint();};
        row.appendChild(nm);row.appendChild(q);row.appendChild(u);row.appendChild(rm);list.appendChild(row);
      });
      host.appendChild(list);
      var inKit={};m.lines.forEach(function(l){inKit[l.item_id]=1;});
      var avail=m.catalog.filter(function(x){return x.active&&!inKit[x.id];}).sort(function(a,b){return a.name.localeCompare(b.name);});
      var sel=mk('select','svc-mat-add',null,{'data-mat-add':'','aria-label':'Agregar material'});sel.appendChild(mk('option',null,avail.length?'Agregar material…':'No hay más insumos para agregar',{value:''}));
      avail.forEach(function(x){sel.appendChild(mk('option',null,x.name+' ('+x.unit+')',{value:x.id}));});
      sel.disabled=!avail.length;
      sel.onchange=function(){if(!sel.value)return;if(m.lines.length>=100){m.note='El kit admite hasta 100 materiales.';paint();return;}m.lines.push({item_id:sel.value,qty:'1',ai:false});dirty();paint();};
      host.appendChild(sel);
      if(m.ai)host.appendChild(mk('p','svc-mat-ai','Sugerido por IA: revisa cantidades y guarda para confirmarlo.',{'data-mat-ai-note':''}));
      if(m.sugMsg)host.appendChild(mk('p','svc-mat-msg',m.sugMsg,{role:'status','data-mat-sug-msg':''}));
      var acts=mk('div','svc-mat-actions'),ai=btn(m.suggesting?'Buscando sugerencia…':'Sugerir con IA','data-mat-suggest');ai.disabled=m.suggesting||m.saving;ai.onclick=suggest;
      var sv=btn(m.saving?'Guardando…':'Guardar material del servicio','data-mat-save','btn btn-primary svc-mat-btn');sv.disabled=m.saving||m.suggesting;sv.onclick=save;
      var dh=mk('span','svc-mat-dirty','Material sin guardar',{'data-mat-dirty':''});dh.hidden=!m.dirty;
      acts.appendChild(ai);acts.appendChild(sv);acts.appendChild(dh);host.appendChild(acts);
      if(m.err||m.note)host.appendChild(mk('p','svc-mat-error',m.err||m.note,{role:'alert','data-mat-note':''}));
      if(m.missing.length){
        var box=mk('div','svc-mat-missing',null,{'data-mat-missing':''});box.appendChild(mk('h4',null,'No está en tu inventario'));
        box.appendChild(mk('p','svc-mat-hint','Precio y existencias los pones tú en Inventario.'));
        m.missing.forEach(function(r){
          var row=mk('div','svc-mat-mrow',null,{'data-mat-missing-row':''});
          if(r.done){row.appendChild(mk('span','svc-mat-name',r.name+' ('+r.unit+')'));row.appendChild(mk('span','svc-mat-done','Dado de alta'));}
          else{
            var n=mk('input','svc-mat-mname',null,{type:'text',maxlength:'160','aria-label':'Nombre del insumo'}),un=mk('input','svc-mat-munit',null,{type:'text',maxlength:'30','aria-label':'Unidad del insumo'});n.value=r.name;un.value=r.unit;
            n.oninput=function(){r.name=n.value;};un.oninput=function(){r.unit=un.value;};
            n.onkeydown=un.onkeydown=function(ev){if(ev.key==='Enter')ev.preventDefault();};
            var b=btn(r.busy?'Dando de alta…':'Dar de alta en Inventario','data-mat-create');b.disabled=!!r.busy;b.onclick=function(){create(r);};
            row.appendChild(n);row.appendChild(un);row.appendChild(b);
            if(r.err)row.appendChild(mk('p','svc-mat-error',r.err,{role:'alert'}));
          }
          box.appendChild(row);
        });
        host.appendChild(box);
      }
    }
    async function errBody(err){var data=null;if(err&&err.context&&typeof err.context.json==='function'){try{data=await err.context.json();}catch(x){}}var st=err&&err.context&&err.context.status;return {data:data,status:st};}
    async function suggest(){
      if(m.suggesting||m.saving||m.status!=='ok')return;
      m.suggesting=true;m.err='';m.note='';m.sugMsg='';paint();
      var data=null,fail='';
      try{
        var res=await window.sb.functions.invoke('material-suggest',{body:{mode:'service_kit',service_id:m.svc}});
        data=res&&res.data;
        if(res&&res.error){var b=await errBody(res.error);data=b.data;if(!data||data.ok!==false){data=data||{};if(b.status===401)data={ok:false,code:'unauth'};}}
        if(!data||data.ok!==true){var c=data&&data.code,t=data&&typeof data.error==='string'&&data.error.trim();fail=t||(c==='unauth'?'Tu sesión expiró. Vuelve a entrar.':MAT_ERR[c])||MAT_GENERIC;}
      }catch(e){fail=MAT_GENERIC;}
      if(!live())return;
      m.suggesting=false;
      if(fail){m.err=fail;paint();return;}
      var added=0,items=Array.isArray(data.items)?data.items:[],miss=Array.isArray(data.missing)?data.missing:[],have={};
      m.lines.forEach(function(l){have[l.item_id]=1;});
      items.forEach(function(x){
        if(!x||typeof x.item_id!=='string'||have[x.item_id])return;
        var it=matByItem(m,x.item_id),q=Math.round(Number(x.quantity)*1000)/1000;
        if(!it||!it.active||!(q>0)||q>99999999||m.lines.length>=100)return;
        have[x.item_id]=1;m.lines.push({item_id:x.item_id,qty:String(q),ai:true});added++;
      });
      // Lo que ya está en el catálogo (aunque esté inactivo o fuera de lo que vio la IA) no se ofrece dar de alta otra vez.
      var seen={},key=function(t){return String(t||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'').replace(/\s+/g,' ').trim();};m.missing=m.missing.filter(function(r){return r.done;});m.missing.forEach(function(r){seen[key(r.name)]=1;});m.catalog.forEach(function(it){seen[key(it.name)]=1;});
      var newMiss=0;
      miss.forEach(function(x){
        var n=x&&typeof x.name==='string'?x.name.trim().slice(0,160):'',u=x&&typeof x.unit==='string'?x.unit.trim().slice(0,30):'';
        if(n.length<2||seen[key(n)])return;seen[key(n)]=1;
        m.missing.push({id:matUuid(),sku:matSku(),name:n,unit:u||'pieza',done:false,busy:false,err:''});newMiss++;
      });
      if(added){m.ai=true;dirty();}
      if(!items.length&&!miss.length)m.sugMsg='La IA no encontró material para sugerir.';
      else if(!added&&!newMiss)m.sugMsg='Todo lo que sugirió la IA ya está en el kit o en tu inventario.';
      paint();
    }
    async function create(r){
      if(r.busy||r.done)return;
      var name=String(r.name||'').trim(),unit=String(r.unit||'').trim();
      if(name.length<2){r.err='Escribe el nombre del insumo.';paint();return;}
      if(!unit){r.err='Escribe la unidad (pieza, ml, caja…).';paint();return;}
      r.busy=true;r.err='';paint();
      function call(){return window.sb.rpc('smyl_create_inventory_item',{p_id:r.id,p_item:{sku:r.sku,name:name,unit:unit,category:'material',track_lot:false,track_expiry:false,track_serial:false,requires_patient_trace:false},p_setup:{location_id:null,quantity:null,minimum:0,target:0}});}
      var res,ex=null;
      try{
        res=await call();
        if(res&&res.error&&(res.error.code==='23505'||/duplicate key|unique/i.test(String(res.error.message||'')))){r.sku=matSku();res=await call();}
        if(res&&res.error)ex=res.error;
      }catch(e){ex=e;}
      r.busy=false;
      if(!live())return;
      if(ex){r.err=matNoAccess(ex)?'Sin acceso para dar de alta insumos.':'No se pudo dar de alta: '+String(ex.message||'error').slice(0,160);paint();return;}
      r.name=name;r.unit=unit;r.done=true;
      if(!matByItem(m,r.id))m.catalog.push({id:r.id,name:name,unit:unit,active:true});
      if(!m.lines.some(function(l){return l.item_id===r.id;}))m.lines.push({item_id:r.id,qty:'1',ai:true});
      m.ai=true;dirty();paint();
    }
    async function save(){
      if(m.saving||m.suggesting||m.status!=='ok')return;
      m.err='';m.note='';
      for(var i=0;i<m.lines.length;i++){if(!matQtyOk(m.lines[i].qty)){var it=matByItem(m,m.lines[i].item_id);m.note='Revisa la cantidad de '+(it?it.name:'un insumo')+': debe ser mayor a 0, con máximo 3 decimales.';paint();return;}}
      var lines=m.lines.map(function(l){return {item_id:l.item_id,expected_quantity:Number(l.qty)};});
      m.saving=true;paint();
      var ex=null;
      try{var res=await window.sb.rpc('smyl_save_treatment_kit',{p_service_id:m.svc,p_lines:lines,p_expected:m.expected});if(res&&res.error)ex=res.error;}catch(e){ex=e;}
      if(!live())return;
      m.saving=false;
      if(ex){
        if(String(ex.code)==='40001'){await loadKit();if(live()){m.note='El material cambió en otra sesión. Se cargó la versión actual; revisa y vuelve a intentarlo.';paint();}return;}
        m.note=matNoAccess(ex)?'Sin acceso para guardar el material.':'No se pudo guardar el material: '+String(ex.message||'error').slice(0,160);paint();return;
      }
      m.expected=matExpectedOf(lines);m.dirty=false;m.ai=false;m.sugMsg='';m.lines.forEach(function(l){l.ai=false;});
      d.dataset.smylDirty=m.formDirty?'true':'false';
      m.note='Material guardado.';paint();
      var ok=host.querySelector('[data-mat-note]');if(ok){ok.className='svc-mat-msg';ok.setAttribute('role','status');}
    }
    loadKit();
  }
  function openEditor(existing,preset,seed){var adopt=null;if(!existing&&preset){var same=state.services.find(function(x){return !x.template_key&&sameName(x.name,preset.name);});if(same){adopt=preset;existing=same;preset=null;}}var base=M.normalize(existing||preset||{name:'',category:(seed&&seed.category)||'other',scope_type:'session',pricing_mode:'fixed',duration_minutes:60}),d=document.getElementById('catalog-dialog'),title=existing?'Editar servicio':preset?'Activar servicio':'Nuevo servicio',otherName=!!base.name&&base.name!==base.patient_name,reviewed=base.fiscal_status==='reviewed';
    var consultaHtml=consultaSection(existing),availHtml=availabilityBlock(existing,base),matHtml=matSection(existing),prepHtml=(prepFieldAvailable(existing)?'<label class="wide"><span class="catalog-label">Instrucciones antes de la cita <em>Opcional</em></span><textarea name="prep_instructions" maxlength="400" rows="2" placeholder="Ej. Llega 10 minutos antes y trae tus estudios previos.">'+esc(base.prep_instructions)+'</textarea><small class="catalog-hint">Se incluye en el mensaje de confirmación que recibe el paciente.</small></label>':'').replace('<label class="wide">','<label>'),pills=statusPills(existing,base);
    d.innerHTML='<form id="catalog-form" class="svc-ed" novalidate><header class="svc-ed-head"><div><span class="svc-ed-eye">'+esc(title)+'</span><h2 data-ed-name>'+esc(base.patient_name||base.name||'Servicio nuevo')+'</h2><div class="svc-ed-pills">'+pills+'</div><p>'+(existing?'Los cambios aplican a nuevas citas y cotizaciones; las existentes no cambian.':'Define cómo se llama, cuánto cuesta y cuánto dura.')+'</p></div><button type="button" data-close aria-label="Cerrar">×</button></header><div class="svc-ed-mid">'+edNav(consultaHtml,availHtml,base,matHtml||false)+'<div class="svc-ed-body"><section class="svc-ed-sec" data-sec="datos"><h3>Datos</h3><div class="catalog-form-grid svc-ed-grid"><label class="svc-ed-name">Nombre del servicio<input name="patient_name" maxlength="120" required value="'+esc(base.patient_name||base.name)+'"><small>Así lo verá el paciente.'+(otherName?'':' <button type="button" class="catalog-link" data-show-internal>Usar otro nombre interno</button>')+' <button type="button" class="catalog-link catalog-ai-link" data-ai-all title="Con el nombre del servicio, la IA llena especialidad, duración, textos y toda la parte fiscal (SAT, unidad, objeto de impuesto e IVA). El precio no se toca.">✦ Sugerir todo con IA</button></small></label><label class="wide catalog-internal"'+(otherName?'':' hidden')+'>Nombre interno<input name="name" maxlength="100" value="'+esc(otherName?base.name:'')+'" placeholder="Como lo llama tu equipo"></label><p class="wide catalog-ai-status" data-ai-status role="status" hidden></p><label>Categoría<select name="category">'+catOpts(base.category)+(state.catsOk&&state.canManage?'<option value="__new__">+ Nueva categoría…</option>':'')+'</select></label><label>Duración<span class="catalog-money"><input name="duration_minutes" type="number" min="10" max="480" step="5" required value="'+base.duration_minutes+'"><b>min</b></span></label><label class="catalog-price-field"><span class="catalog-label">Precio (MXN)'+(state.canPrices?'':' <em class="catalog-locked">Tu rol no puede cambiarlo</em>')+'</span><span class="catalog-money"'+(state.canPrices?'':' data-locked="true"')+'><b>$</b><input name="reference_price" type="number" min="0" step="0.01" inputmode="decimal" value="'+(base.reference_price==null?'':base.reference_price)+'" placeholder="Por definir"'+(state.canPrices?'':' disabled aria-describedby="catalog-price-locked"')+'></span>'+(state.canPrices?'':'<small id="catalog-price-locked">Pide a quien administra los precios que lo actualice.</small>')+'</label>'+branchPricesBlock(existing,base)+'<details class="catalog-more wide"><summary><span>Más opciones</span><em>Unidad clínica y forma de cobro</em></summary><div class="catalog-more-body"><label>Se aplica a<select name="scope_type">'+opts(M.scopes,base.scope_type)+'</select></label><label>Cómo se cobra<select name="pricing_mode">'+opts(M.pricingModes,base.pricing_mode)+'</select></label></div></details></div></section>'+(consultaHtml?'<section class="svc-ed-sec" data-sec="consulta"><h3>En la consulta</h3>'+consultaHtml+'</section>':'')+''+(availHtml?'<section class="svc-ed-sec" data-sec="agenda"><h3>Agenda y asistente</h3>'+availHtml+'</section>':'')+(matHtml?'<section class="svc-ed-sec" data-sec="material"><h3>Material del servicio</h3>'+matHtml+'</section>':'')+'<section class="svc-ed-sec" data-sec="paciente"><h3>Para el paciente</h3><div class="catalog-form-grid svc-ed-grid svc-ed-2"><label><span class="catalog-label">Descripción para el paciente <em>Opcional</em></span><textarea name="description" maxlength="2000">'+esc(base.description)+'</textarea></label>'+prepHtml+'</div><div class="svc-ed-prev" data-prev><b>Así le llega en la confirmación</b><span data-prev-text></span></div></section><section class="svc-ed-sec" data-sec="facturacion"><details class="catalog-fiscal wide"><summary><span>Facturación (SAT)</span><em data-fis-sum data-tone="'+(reviewed?'ok':'warn')+'">'+esc(fisSummary(base))+'</em></summary><div class="catalog-fiscal-body"><p><strong>La clave SAT es una sugerencia editable.</strong> Solo hace falta para facturar; la selección final corresponde al emisor y debe validarse con su contador o PAC. La unidad clínica (pieza, arcada o sesión) no sustituye la ClaveUnidad fiscal.</p><div class="catalog-sat-search"><label><span class="catalog-label">Buscar clave del SAT <em class="catalog-optional">Escribe el servicio</em></span><div class="catalog-sat-row"><input type="search" data-sat-q maxlength="60" autocomplete="off" placeholder="Ej. limpieza dental, extracción, ortodoncia"><button type="button" class="btn btn-secondary" data-sat-go>Buscar</button></div></label><div class="catalog-sat-results" data-sat-results role="listbox" aria-label="Claves del SAT encontradas" hidden></div></div><label class="catalog-tax"><span class="catalog-label">Tratamiento de IVA</span><select name="tax_treatment">'+opts(M.taxTreatments,base.tax_treatment)+'</select><small>Los servicios dentales profesionales suelen ir exentos de IVA; tu contador lo confirma. Define también el ObjetoImp.</small></label><div class="catalog-fiscal-grid"><label><span class="catalog-label">ClaveProdServ'+(base.sat_product_service_code&&!reviewed?' <em class="catalog-suggested">Sugerida</em>':'')+'</span><input name="sat_product_service_code" inputmode="numeric" maxlength="8" value="'+esc(base.sat_product_service_code||'')+'"></label><label><span class="catalog-label">ClaveUnidad</span><input name="sat_unit_code" maxlength="8" value="'+esc(base.sat_unit_code||'')+'" placeholder="Pendiente"></label><label><span class="catalog-label">ObjetoImp</span><input name="tax_object_code" maxlength="2" value="'+esc(base.tax_object_code||'')+'" placeholder="Pendiente"></label></div><label class="catalog-check"><input name="fiscal_reviewed" type="checkbox" '+(reviewed?'checked':'')+'><span>Confirmo que el emisor/contador revisó las claves fiscales de este servicio.</span></label></div></details></section></div></div><p class="catalog-form-error" role="alert" hidden></p><div class="catalog-dialog-actions"><span>Puedes guardar sin la revisión fiscal; quedará marcado «Falta fiscal».</span><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Guardar</button></div></form>';
    if(adopt){var hp=d.querySelector('header p');if(hp)hp.textContent='Ya tenías «'+existing.name+'» creado: se conserva con sus citas y queda ligado a este servicio del catálogo.';}
    d.showModal();d.querySelectorAll('[data-close]').forEach(function(b){b.onclick=function(){d.close();};});
    // Editor por secciones: navegación lateral, vista previa del mensaje y resumen fiscal en vivo (todo con textContent).
    var edForm=d.querySelector('form'),edNames=d.querySelector('[data-ed-name]'),edPrev=d.querySelector('[data-prev-text]');
    function edVal(n){var c=edForm.elements[n];return c?String(c.value||'').trim():'';}
    function edPreview(){var n=edVal('patient_name')||'este servicio',pr=edVal('prep_instructions');if(edPrev)edPrev.textContent='«Tu cita de '+n+' es el [fecha].'+(pr?' '+pr:'')+'»';}
    function edLive(){
      if(edNames)edNames.textContent=edVal('patient_name')||'Servicio nuevo';edPreview();
      var row={sat_product_service_code:edVal('sat_product_service_code'),sat_unit_code:edVal('sat_unit_code'),tax_object_code:edVal('tax_object_code'),tax_treatment:edVal('tax_treatment'),fiscal_status:edForm.elements.fiscal_reviewed&&edForm.elements.fiscal_reviewed.checked?'reviewed':'pending'};
      var em=d.querySelector('[data-fis-sum]');if(em){em.textContent=fisSummary(row);em.dataset.tone=row.fiscal_status==='reviewed'?'ok':'warn';}
      var fb=d.querySelector('[data-go="facturacion"]');if(fb){if(row.fiscal_status!=='reviewed'&&fisMissing(row).length)fb.dataset.warn='true';else delete fb.dataset.warn;}
      var cp=d.querySelector('[data-pill-cat]'),cat=catByKey(edVal('category'))&&[edVal('category'),catName(edVal('category'))];if(cp&&cat)cp.textContent=cat[1];
    }
    edForm.addEventListener('change',function(ev){var t=ev.target;if(t&&t.name==='consulta_tipo')ldsRedraw(edForm,t.value);if(t&&t.getAttribute&&t.getAttribute('data-an')==='mode')ldsAnesSync(edForm);});edForm.addEventListener('input',edLive);edForm.addEventListener('change',edLive);edLive();matBind(d,existing,edForm);
    function edActive(id){d.querySelectorAll('[data-go]').forEach(function(b){b.classList.toggle('is-on',b.dataset.go===id);});}
    d.querySelectorAll('[data-go]').forEach(function(b){b.onclick=function(){var sec=d.querySelector('[data-sec="'+b.dataset.go+'"]');if(!sec)return;edActive(b.dataset.go);try{sec.scrollIntoView({block:'start',behavior:'smooth'});}catch(x){sec.scrollIntoView();}};});
    setTimeout(function(){var sc=d.querySelector('.smyl-dialog-body');if(!sc)return;sc.onscroll=function(){var secs=Array.prototype.slice.call(d.querySelectorAll('[data-sec]')),top=sc.getBoundingClientRect().top,cur=secs[0];secs.forEach(function(x){if(x.getBoundingClientRect().top-top<=80)cur=x;});if(sc.scrollTop+sc.clientHeight>=sc.scrollHeight-4)cur=secs[secs.length-1];if(cur)edActive(cur.dataset.sec);};},0);
    var catSel=d.querySelector('select[name="category"]');
    if(catSel){var catPrev=catSel.value;catSel.onchange=async function(){
      if(catSel.value!=='__new__'){catPrev=catSel.value;return;}
      catSel.value=catPrev;var key=await pickNewCategory();
      if(key){var o=document.createElement('option');o.value=key;o.textContent=catName(key);catSel.insertBefore(o,catSel.querySelector('option[value="__new__"]'));catSel.value=key;catPrev=key;catSel.dispatchEvent(new Event('change',{bubbles:true}));}
    };}
    var branchBlock=d.querySelector('.catalog-branch-prices');if(branchBlock&&existing)branchBlock.querySelector('[data-save-branch-prices]').onclick=function(){saveBranchPrices(existing,branchBlock);};
    var internal=d.querySelector('.catalog-internal'),showInternal=d.querySelector('[data-show-internal]'),errorBox=d.querySelector('.catalog-form-error');
    function fail(text){errorBox.textContent=text;errorBox.hidden=!text;if(text){try{errorBox.scrollIntoView({block:'nearest'});}catch(x){}}}
    if(showInternal)showInternal.onclick=function(){internal.hidden=false;showInternal.remove();var input=internal.querySelector('input');input.value=d.querySelector('[name="patient_name"]').value;input.focus();};
    // Buscador de ClaveProdServ: consulta el catálogo oficial del SAT por medio de Facturapi (la función no necesita producción).
    var satQ=d.querySelector('[data-sat-q]'),satGo=d.querySelector('[data-sat-go]'),satBox=d.querySelector('[data-sat-results]');
    function satShow(html){satBox.innerHTML=html;satBox.hidden=false;}
    async function satCall(body){
      var res=await window.sb.functions.invoke('facturapi',{body:body}),data=res&&res.data,err=res&&res.error;
      if(err&&err.context&&typeof err.context.json==='function'){try{data=await err.context.json();}catch(x){}}
      if(!data||data.error)throw new Error(((data&&data.error)||'No se pudo consultar. Revisa que Facturapi esté conectado en Configuración → Facturación.')+(data&&data.detail?' Detalle técnico: '+data.detail:''));
      return data;
    }
    function satItem(r,ai){return '<button type="button" role="option" data-sat-pick="'+esc(r.key)+'"'+(ai?' data-ai="true"':'')+'><b>'+esc(r.key)+'</b><span>'+esc(r.description)+(r.reason?'<em>'+esc(r.reason)+'</em>':'')+'</span></button>';}
    // Qué pasó con cada búsqueda (código de Facturapi y cuántas claves), para entender un resultado vacío.
    function satDiag(list){if(!Array.isArray(list)||!list.length)return '';return '<br><small>Detalle técnico: '+list.map(function(x){return '«'+esc(x.q)+'» → '+(x.status?'Facturapi '+esc(x.status):'sin respuesta')+', '+esc(x.n)+' claves';}).join(' · ')+'</small>';}
    function satRender(data){
      var picks=Array.isArray(data.suggestions)?data.suggestions:[],picked={};picks.forEach(function(r){picked[r.key]=1;});
      var others=(Array.isArray(data.candidates)?data.candidates:[]).filter(function(r){return !picked[r.key];}).slice(0,8);
      if(!picks.length&&!others.length){satShow('<p class="catalog-sat-note">No encontré claves para este servicio. Prueba el buscador con otra palabra.'+satDiag(data.diagnostico)+'</p>');return;}
      satShow((picks.length?'<p class="catalog-sat-note"><strong>Sugeridas por la IA</strong> (de la mejor a la menos buena)</p>'+picks.map(function(r){return satItem(r,true);}).join(''):'<p class="catalog-sat-note">La IA no encontró una clave clara. Estas son las más cercanas del catálogo:</p>')
        +(picks.length&&others.length?'<p class="catalog-sat-note">Otras claves encontradas</p>':'')+others.map(function(r){return satItem(r,false);}).join('')
        +'<p class="catalog-sat-note">La IA solo elige entre claves reales del catálogo del SAT. Confírmala con tu contador.</p>');
    }
    // «Sugerir todo con IA»: llena el formulario completo menos el precio. Es una sugerencia: los campos quedan marcados y «Deshacer» devuelve lo anterior.
    var aiBtn=d.querySelector('[data-ai-all]'),aiStatus=d.querySelector('[data-ai-status]'),aiPrev=null;
    function aiSay(html){aiStatus.innerHTML=html;aiStatus.hidden=!html;}
    async function aiAll(){
      var form=d.querySelector('form'),name=(form.elements.patient_name.value||'').trim();
      if(name.length<2){aiSay('Escribe primero el nombre del servicio.');return;}
      aiBtn.disabled=true;aiBtn.textContent='Pensando…';aiSay('La IA está preparando una sugerencia…');
      try{
        var data=await satCall({action:'suggest_service',name:name}),f=data.fields||{},prev={fields:{},sat:{}},changed=[];
        d.querySelectorAll('.catalog-ai-filled').forEach(function(el){el.classList.remove('catalog-ai-filled');});
        [['category','Especialidad',false],['scope_type','Se aplica a',false],['pricing_mode','Cómo se cobra',false],['duration_minutes','Duración',false],['description','Descripción',true],['prep_instructions','Instrucciones',true]].forEach(function(row){
          var el=form.elements[row[0]],v=f[row[0]];
          if(!el||v==null||v===''||String(el.value)===String(v))return;
          // Los textos que la persona ya escribió no se pisan; las listas y la duración sí (traen un valor por omisión).
          if(row[2]&&el.value.trim())return;
          prev.fields[row[0]]=el.value;el.value=v;el.classList.add('catalog-ai-filled');changed.push(row[1]);if(row[0]==='scope_type'||row[0]==='pricing_mode'){var mo=d.querySelector('.catalog-more');if(mo)mo.open=true;}
        });
        var sat=data.sat,reviewed=form.elements.fiscal_reviewed&&form.elements.fiscal_reviewed.checked,closest=false;
        // La parte fiscal se llena aquí mismo (clave SAT, unidad, IVA y objeto de impuesto). La casilla «Revisada» la marca siempre una persona.
        if(!reviewed){
          var code=form.elements.sat_product_service_code,unit=form.elements.sat_unit_code,obj=form.elements.tax_object_code,tax=form.elements.tax_treatment,picks=(sat&&sat.suggestions)||[],near=(sat&&sat.candidates)||[],best=picks[0]||near[0];
          prev.sat={code:code.value,unit:unit.value,obj:obj.value};
          if(best&&code.value!==best.key){code.value=best.key;code.classList.add('catalog-ai-filled');changed.push('Clave del SAT');closest=!picks[0];}
          if(!unit.value){unit.value='E48';unit.classList.add('catalog-ai-filled');changed.push('Unidad');}
          if(tax&&f.tax_treatment&&f.tax_treatment!=='pending'&&tax.value!==f.tax_treatment){prev.fields.tax_treatment=tax.value;tax.value=f.tax_treatment;tax.classList.add('catalog-ai-filled');tax.dispatchEvent(new Event('change'));changed.push('Tratamiento de IVA');}
          if(!obj.value){obj.value=tax&&tax.value==='non_object'?'01':'02';obj.classList.add('catalog-ai-filled');changed.push('Objeto de impuesto');}
          var det=d.querySelector('.catalog-fiscal');if(det&&(best||(tax&&tax.value!=='pending')))det.open=true;
        }
        if(sat)satRender(sat);
        aiPrev=prev;
        aiSay((changed.length?'La IA llenó: <strong>'+esc(changed.join(', '))+'</strong>. Revísalo y ajusta lo que haga falta; nada se guarda hasta que pulses Guardar. ':'La IA no encontró nada nuevo que llenar. ')+(closest?'La clave del SAT es la más cercana del catálogo; confírmala. ':'')+(changed.length?'La revisión fiscal («Revisada») la confirmas tú. ':'')+(data.sat_note?esc(data.sat_note)+' ':'')+(changed.length?'<button type="button" class="catalog-link" data-ai-undo>Deshacer</button>':''));
      }catch(x){aiSay('<span data-error>'+esc(x.message||'No se pudo sugerir.')+'</span>');}
      finally{aiBtn.disabled=false;aiBtn.textContent='Sugerir todo con IA';}
    }
    aiBtn.onclick=aiAll;
    aiStatus.onclick=function(ev){
      if(!(ev.target.closest&&ev.target.closest('[data-ai-undo]'))||!aiPrev)return;
      var form=d.querySelector('form');
      Object.keys(aiPrev.fields).forEach(function(k){form.elements[k].value=aiPrev.fields[k];});
      if(aiPrev.sat){form.elements.sat_product_service_code.value=aiPrev.sat.code;form.elements.sat_unit_code.value=aiPrev.sat.unit;form.elements.tax_object_code.value=aiPrev.sat.obj;}
      d.querySelectorAll('.catalog-ai-filled').forEach(function(el){el.classList.remove('catalog-ai-filled');});
      aiPrev=null;aiSay('Sugerencia deshecha: el formulario quedó como estaba.');
    };
    async function satSearch(){
      var q=satQ.value.replace(/\s+/g,' ').trim();
      if(q.length<3){satShow('<p class="catalog-sat-note">Escribe al menos 3 letras del servicio.</p>');return;}
      satGo.disabled=true;satGo.textContent='Buscando…';satShow('<p class="catalog-sat-note">Buscando en el catálogo del SAT…</p>');
      try{
        var data=await satCall({action:'search_sat_products',q:q});
        if(!Array.isArray(data.results))throw new Error('No se pudo buscar.');
        if(!data.results.length&&data.diagnostico){satShow('<p class="catalog-sat-note">No encontré claves con ese texto.'+satDiag(data.diagnostico)+'</p>');return;}
        satShow(data.results.length?data.results.map(function(r){return '<button type="button" role="option" data-sat-pick="'+esc(r.key)+'"><b>'+esc(r.key)+'</b><span>'+esc(r.description)+'</span></button>';}).join(''):'<p class="catalog-sat-note">No encontré claves con ese texto. Prueba con otra palabra (por ejemplo «dentista» u «odontología»).</p>');
      }catch(x){satShow('<p class="catalog-sat-note" data-error>'+esc(x.message||'No se pudo buscar.')+'</p>');}
      finally{satGo.disabled=false;satGo.textContent='Buscar';}
    }
    // Al elegir el tratamiento de IVA, el ObjetoImp se ajusta solo (exento y con IVA: 02; no objeto: 01).
    var taxSel=d.querySelector('[name="tax_treatment"]');
    function taxSync(){var obj=d.querySelector('[name="tax_object_code"]');if(taxSel.value==='non_object')obj.value='01';else if(taxSel.value==='exempt'||taxSel.value==='rate')obj.value='02';}
    taxSel.addEventListener('change',taxSync);
    satGo.onclick=satSearch;var whoAll=d.querySelector('[data-who-all]');if(whoAll)whoAll.onclick=function(){d.querySelectorAll('[name="who"]').forEach(function(b){b.checked=true;});};
    satQ.onkeydown=function(ev){if(ev.key==='Enter'){ev.preventDefault();satSearch();}};
    satQ.onfocus=function(){if(!satQ.value){var seed=d.querySelector('[name="patient_name"]');satQ.value=seed&&seed.value?seed.value.trim():'';}};
    satBox.onclick=function(ev){
      var pick=ev.target.closest&&ev.target.closest('[data-sat-pick]');if(!pick)return;
      var form=d.querySelector('form'),unit=form.elements.sat_unit_code,object=form.elements.tax_object_code,filled=[];
      form.elements.sat_product_service_code.value=pick.dataset.satPick;
      // Unidad y objeto de impuesto: solo se sugieren si están vacíos (E48 = unidad de servicio, 02 = sí objeto de impuesto; un servicio dental exento también es 02).
      if(!unit.value){unit.value='E48';filled.push('unidad E48');}
      if(!object.value){object.value='02';filled.push('objeto de impuesto 02');}
      satShow('<p class="catalog-sat-note" data-ok>Clave '+esc(pick.dataset.satPick)+' elegida'+(filled.length?' (también se sugirió '+esc(filled.join(' y '))+')':'')+'. Es una sugerencia: confírmala con tu contador.</p>');
    };
    d.querySelector('form').onsubmit=async function(e){e.preventDefault();fail('');if(existing&&matCur&&matCur.svc===existing.id&&matCur.dirty&&!window.confirm('El material del servicio tiene cambios sin guardar y se perderán. ¿Guardar el servicio de todos modos?'))return;var f=new FormData(e.currentTarget),patientName=String(f.get('patient_name')||'').trim(),name=internal.hidden?patientName:String(f.get('name')||'').trim()||patientName,row=M.normalize({template_key:existing?(adopt?adopt.key:existing.template_key):(preset&&preset.key)||null,name:name,patient_name:patientName,description:f.get('description'),prep_instructions:f.get('prep_instructions'),category:f.get('category'),specialty:(existing&&existing.specialty)||(preset&&preset.specialty)||f.get('category'),scope_type:f.get('scope_type'),pricing_mode:f.get('pricing_mode'),duration_minutes:Number(f.get('duration_minutes')),reference_price:f.get('reference_price'),sat_product_service_code:f.get('sat_product_service_code'),sat_unit_code:f.get('sat_unit_code'),tax_object_code:f.get('tax_object_code'),tax_treatment:f.get('tax_treatment'),fiscal_status:f.get('fiscal_reviewed')?'reviewed':'pending',active:true});if(rqOk()&&state.canManage)row.requires_quote=!!f.get('requires_quote');if(ctOk())row.consulta_tipo=String(f.get('consulta_tipo')||'')||null;if(enOk())row.en_consulta=!!f.get('en_consulta');if(cdOk()&&plantillas())row.consulta_defaults=ldsRead(e.currentTarget,row.consulta_tipo);if(nvOk())row.next_visit_days=nextVisitRead(e.currentTarget);if(!state.canPrices){if(existing)row.reference_price=existing.reference_price;else row.reference_price=null;}if(!prepFieldAvailable(existing)&&!row.prep_instructions)delete row.prep_instructions;var clash=dupName(row.name,existing&&existing.id);if(clash){fail('Ya hay un servicio activo llamado «'+clash.name+'». Cambia el nombre o edita ese servicio.');return;}var errors=M.validate(row,state.catRows.map(function(r){return r.key;}));if(errors.length){fail(errors.join(' '));if(errors.some(function(x){return /Clave|ObjetoImp|fiscal|IVA/i.test(x);}))d.querySelector('.catalog-fiscal').open=true;return;}if(!state.canPrices&&existing)delete row.reference_price;row.fiscal_reviewed_by=row.fiscal_status==='reviewed'?state.actor:null;row.fiscal_reviewed_at=row.fiscal_status==='reviewed'?new Date().toISOString():null;try{if(existing)await query(window.sb.from('smyl_services').update(row).eq('tenant_id',state.tenant).eq('id',existing.id));else{row.id=crypto.randomUUID();row.tenant_id=state.tenant;row.created_by=state.actor;await query(window.sb.from('smyl_services').insert(row));}var relMsg=await saveRelations(existing?existing.id:row.id,d.querySelector('form'));d.close();state.loaded=false;await load(true);window.SmylSchedule&&window.SmylSchedule.reload&&window.SmylSchedule.reload();notice(relMsg?'Servicio guardado, pero '+relMsg:'Servicio guardado. Las cotizaciones existentes no cambian.',relMsg?'error':'success');}catch(err){fail('No se pudo guardar: '+dbMsg(err));}};}
  // Precio escrito en la fila: solo cambia reference_price (la validación de rango es la misma del modelo).
  async function savePrice(id,value,input){if(!state.canPrices)return;var price=value===''?null:Number(value);if(price==null)return;if(!Number.isFinite(price)||price<0||price>9999999999.99){notice('El precio está fuera del rango permitido.','error');if(input)input.focus();return;}try{await query(window.sb.from('smyl_services').update({reference_price:price}).eq('tenant_id',state.tenant).eq('id',id));state.loaded=false;await load(true);window.SmylSchedule&&window.SmylSchedule.reload&&window.SmylSchedule.reload();notice('Precio guardado. Las cotizaciones existentes no cambian.','success');}catch(e){notice('No se pudo guardar el precio: '+(e.message||'error'),'error');}}

  // ---- Edición en bloque: elegir varios servicios y cambiar precio, duración, revisión fiscal o disponibilidad de una vez. ----
  function selectedIds(){var known={};state.services.forEach(function(x){known[x.id]=true;});return Object.keys(state.sel).filter(function(id){return state.sel[id]&&known[id];});}
  function bulkBind(host){var t=document.getElementById('catalog-bulk-toggle');if(t){t.hidden=!state.canManage;t.setAttribute('aria-pressed',String(state.bulk));t.textContent=state.bulk?'Salir de edición en bloque':'Editar varios';t.onclick=function(){state.bulk=!state.bulk;if(!state.bulk)state.sel={};render();};}host.querySelectorAll('[data-bulk-id]').forEach(function(i){i.onchange=function(){if(i.checked)state.sel[i.dataset.bulkId]=true;else delete state.sel[i.dataset.bulkId];bulkBar();};});bulkBar();}
  function bulkBar(){var bar=document.getElementById('catalog-bulkbar');if(!bar)return;if(!state.bulk||!state.canManage){bar.hidden=true;bar.innerHTML='';return;}var n=selectedIds().length;bar.hidden=false;bar.innerHTML='<strong>'+(n?n+(n===1?' servicio seleccionado':' servicios seleccionados'):'Elige los servicios que quieres cambiar')+'</strong><div class="catalog-bulk-actions"><button type="button" data-bulk-all>Elegir los visibles</button><button type="button" data-bulk-none'+(n?'':' disabled')+'>Limpiar</button>'+(state.canPrices?'<button type="button" data-bulk-do="price"'+(n?'':' disabled')+'>Precio</button>':'')+'<button type="button" data-bulk-do="duration"'+(n?'':' disabled')+'>Duración</button>'+(state.canSchedule&&state.relLoaded&&state.profs.length?'<button type="button" data-bulk-do="who"'+(n?'':' disabled')+'>Quién lo realiza</button>':'')+(state.canAi&&state.aiAvailable?'<button type="button" data-bulk-do="aion"'+(n?'':' disabled')+'>La IA lo ofrece</button><button type="button" data-bulk-do="aioff"'+(n?'':' disabled')+'>Quitar de la IA</button>':'')+'<button type="button" data-bulk-do="move"'+(n?'':' disabled')+'>Mover a categoría…</button><button type="button" data-bulk-do="fiscal"'+(n?'':' disabled')+'>Marcar fiscal revisada</button><button type="button" data-bulk-do="on"'+(n?'':' disabled')+'>Activar</button><button type="button" data-bulk-do="off"'+(n?'':' disabled')+'>Desactivar</button></div>';bar.querySelector('[data-bulk-all]').onclick=function(){document.querySelectorAll('#catalog-list [data-bulk-id]').forEach(function(i){i.checked=true;state.sel[i.dataset.bulkId]=true;});bulkBar();};var none=bar.querySelector('[data-bulk-none]');none.onclick=function(){state.sel={};document.querySelectorAll('#catalog-list [data-bulk-id]').forEach(function(i){i.checked=false;});bulkBar();};bar.querySelectorAll('[data-bulk-do]').forEach(function(b){b.onclick=function(){bulkDo(b.dataset.bulkDo);};});}
  function bulkAsk(opts){return new Promise(function(resolve){var d=document.getElementById('catalog-bulk-dialog');d.innerHTML='<form novalidate><header><div><h2>'+esc(opts.title)+'</h2><p>'+esc(opts.help)+'</p></div><button type="button" data-close aria-label="Cerrar">×</button></header><label class="catalog-bulk-field"><span>'+esc(opts.label)+'</span><span class="catalog-money">'+(opts.prefix?'<b>'+opts.prefix+'</b>':'')+'<input name="value" type="number" inputmode="decimal" min="'+opts.min+'" max="'+opts.max+'" step="'+opts.step+'" required>'+(opts.suffix?'<b>'+opts.suffix+'</b>':'')+'</span></label><p class="catalog-form-error" role="alert" hidden></p><div class="catalog-dialog-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Aplicar</button></div></form>';var done=false;function finish(v){if(done)return;done=true;d.close();resolve(v);}d.querySelectorAll('[data-close]').forEach(function(b){b.onclick=function(){finish(null);};});d.oncancel=function(e){e.preventDefault();finish(null);};d.querySelector('form').onsubmit=function(e){e.preventDefault();var v=d.querySelector('input').value,n=Number(v),err=d.querySelector('.catalog-form-error');if(v===''||!Number.isFinite(n)||n<opts.min||n>opts.max||(opts.integer&&!Number.isInteger(n))){err.textContent=opts.error;err.hidden=false;return;}finish(n);};d.showModal();d.querySelector('input').focus();});}

  function bulkAskWho(n){return new Promise(function(resolve){var d=document.getElementById('catalog-bulk-dialog');d.innerHTML='<form novalidate><header><div><h2>Quién lo realiza</h2><p>Para '+n+(n===1?' servicio elegido.':' servicios elegidos.')+' Solo los profesionales marcados cambian; los demás se quedan como están.</p></div><button type="button" data-close aria-label="Cerrar">×</button></header><div class="catalog-bulk-mode"><label><input type="radio" name="mode" value="add" checked> Agregar a</label><label><input type="radio" name="mode" value="remove"> Quitar de</label></div><div class="catalog-chips">'+state.profs.map(function(p){return '<label class="catalog-chip"><input type="checkbox" name="who" value="'+esc(p.id)+'"><span>'+esc(p.display_name||'Profesional')+'</span></label>';}).join('')+'</div><p class="catalog-form-error" role="alert" hidden></p><div class="catalog-dialog-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Aplicar</button></div></form>';var done=false;function finish(v){if(done)return;done=true;d.close();resolve(v);}d.querySelectorAll('[data-close]').forEach(function(b){b.onclick=function(){finish(null);};});d.oncancel=function(e){e.preventDefault();finish(null);};d.querySelector('form').onsubmit=function(e){e.preventDefault();var ids=Array.prototype.filter.call(d.querySelectorAll('[name="who"]'),function(b){return b.checked;}).map(function(b){return b.value;}),err=d.querySelector('.catalog-form-error');if(!ids.length){err.textContent='Elige al menos un profesional.';err.hidden=false;return;}finish({mode:d.querySelector('[name="mode"]:checked').value,ids:ids});};d.showModal();});}
  async function bulkWrite(ids,patch){await query(window.sb.from('smyl_services').update(patch).eq('tenant_id',state.tenant).in('id',ids));}
  async function bulkDo(kind){var ids=selectedIds();if(!ids.length)return;var rows=state.services.filter(function(x){return ids.indexOf(x.id)>=0;}),text='';try{
    if(kind==='price'){if(!state.canPrices)return;var price=await bulkAsk({title:'Precio para '+ids.length+(ids.length===1?' servicio':' servicios'),help:'Cambia el precio base. Las cotizaciones y cobros existentes no cambian; los precios propios de cada sucursal se conservan.',label:'Precio (MXN)',prefix:'$',min:0,max:9999999999.99,step:'0.01',error:'Escribe un precio válido.'});if(price==null)return;await bulkWrite(ids,{reference_price:price});text='Precio actualizado en '+ids.length+(ids.length===1?' servicio.':' servicios.');}
    else if(kind==='duration'){var mins=await bulkAsk({title:'Duración para '+ids.length+(ids.length===1?' servicio':' servicios'),help:'Aplica a nuevas citas; las ya agendadas no cambian.',label:'Duración',suffix:'min',min:10,max:480,step:'5',integer:true,error:'Escribe entre 10 y 480 minutos.'});if(mins==null)return;await bulkWrite(ids,{duration_minutes:mins});text='Duración actualizada en '+ids.length+(ids.length===1?' servicio.':' servicios.');}
    else if(kind==='move'){await moveWithPicker(ids,true);return;}
    else if(kind==='fiscal'){var ready=rows.filter(function(x){return x.sat_product_service_code&&x.sat_unit_code&&x.tax_object_code&&x.tax_treatment&&x.tax_treatment!=='pending'&&x.fiscal_status!=='reviewed';}),skipped=rows.length-ready.length;if(!ready.length){notice('Ningún servicio elegido tiene todas sus claves fiscales (SAT, unidad, objeto de impuesto e IVA). Complétalas en «Editar» y vuelve a intentarlo.','error');return;}if(!window.confirm('Confirmas que el emisor o su contador revisó las claves fiscales de '+ready.length+(ready.length===1?' servicio?':' servicios?')))return;await bulkWrite(ready.map(function(x){return x.id;}),{fiscal_status:'reviewed',fiscal_reviewed_by:state.actor,fiscal_reviewed_at:new Date().toISOString()});text=ready.length+(ready.length===1?' servicio marcado como revisado.':' servicios marcados como revisados.')+(skipped?' '+skipped+' se omitieron por tener claves incompletas o estar ya revisados.':'');}
    else if(kind==='who'){if(!state.canSchedule)return;var pick=await bulkAskWho(ids.length);if(!pick)return;if(pick.mode==='add'){var pairs=[];ids.forEach(function(sid){pick.ids.forEach(function(pid){pairs.push({tenant_id:state.tenant,professional_id:pid,service_id:sid});});});await query(window.sb.from('smyl_professional_services').upsert(pairs,{onConflict:'tenant_id,professional_id,service_id',ignoreDuplicates:true}).select('professional_id'));text='Se agregaron '+pick.ids.length+(pick.ids.length===1?' profesional':' profesionales')+' a '+ids.length+(ids.length===1?' servicio.':' servicios.');}else{await query(window.sb.from('smyl_professional_services').delete().eq('tenant_id',state.tenant).in('service_id',ids).in('professional_id',pick.ids).select('professional_id'));text='Se quitaron '+pick.ids.length+(pick.ids.length===1?' profesional':' profesionales')+' de '+ids.length+(ids.length===1?' servicio.':' servicios.');}}
    else if(kind==='aion'||kind==='aioff'){if(!state.canAi)return;var allow=kind==='aion',use=allow?rows.filter(function(x){return x.active;}).map(function(x){return x.id;}):ids;if(!use.length){notice('Los servicios desactivados no se pueden ofrecer con la IA. Actívalos primero.','error');return;}var res=await query(window.sb.rpc('smyl_set_ai_services',{p_service_ids:use,p_allowed:allow}));text=(allow?'La IA puede ofrecer ':'La IA ya no ofrece ')+use.length+(use.length===1?' servicio.':' servicios.')+(allow&&use.length<ids.length?' '+(ids.length-use.length)+' desactivados se omitieron.':'')+(res&&res.turned_off?' Como ya no quedan servicios, la IA se apagó.':'');}
    else if(kind==='on'||kind==='off'){var on=kind==='on';if(!on&&!window.confirm('¿Desactivar '+ids.length+(ids.length===1?' servicio?':' servicios?')+' Su historial se conserva y dejan de ofrecerse para nuevas citas.'))return;await bulkWrite(ids,{active:on});text=(on?'Activados: ':'Desactivados: ')+ids.length+(ids.length===1?' servicio.':' servicios.');}
    state.sel={};state.loaded=false;await load(true);window.SmylSchedule&&window.SmylSchedule.reload&&window.SmylSchedule.reload();notice(text,'success');
  }catch(e){notice('No se pudo aplicar el cambio: '+dbMsg(e),'error');}}
  async function toggle(id,active){try{await query(window.sb.from('smyl_services').update({active:active}).eq('tenant_id',state.tenant).eq('id',id));state.loaded=false;await load(true);window.SmylSchedule&&window.SmylSchedule.reload&&window.SmylSchedule.reload();notice(active?'Servicio disponible para nuevas citas.':'Servicio desactivado sin borrar su historial.','success');}catch(e){notice('No se pudo actualizar: '+dbMsg(e),'error');}}
  function init(){build();window.TITULOS.precios='Servicios y plantillas';var previous=window.ir;window.ir=function(route){var result=previous(route);if(route==='precios')load(false);return result;};window.SmylServiceCatalog=Object.freeze({reload:function(){state.loaded=false;return load(true);}});}
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init);else init();
})();
