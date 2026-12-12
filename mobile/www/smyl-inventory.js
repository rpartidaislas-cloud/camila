/* SMYL · Etapa 4: inventario y compras dental. */
(function(){
  'use strict';
  var TYPES={receipt:'Recepción',transfer:'Traslado',consumption:'Consumo clínico',waste:'Merma',adjustment_in:'Ajuste de entrada',adjustment_out:'Ajuste de salida',reversal:'Compensación'};
  var state={canAdjust:false,canPurchase:false,canConsume:false,accessTenant:null,pendingMaterial:[],lastMoves:[],loaded:false,loading:false,tenant:null,actor:null,tab:'stock',stockFilter:'all',expiryRange:'all',location:'',canRead:false,canManage:false,branches:[],rooms:[],locations:[],items:[],suppliers:[],reorders:[],orders:[],orderLines:[],movements:[],movementLines:[],patients:[],appointments:[],professionals:[],services:[],serviceMaterials:[],snapshot:[],lots:[],rolePermissions:[],memberRoles:[]};
  function esc(v){return String(v==null?'':v).replace(/[&<>"']/g,function(c){return({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c];});}
  function el(t,c,x){var n=document.createElement(t);if(c)n.className=c;if(x!=null)n.textContent=x;return n;}
  function by(rows,id){return rows.find(function(x){return x.id===id;});}
  function fmt(n){return Number(n||0).toLocaleString('es-MX',{maximumFractionDigits:3});}
  function money(n){return n==null?'—':Number(n).toLocaleString('es-MX',{style:'currency',currency:'MXN'});}
  // Fase 3 — helpers puros (probados en tests/inventario-fase3.test.mjs)
  function orderMessage(order,sup,loc,lines,items){var rows=(lines||[]).map(function(l){var it=(items||[]).find(function(x){return x.id===l.item_id;});return '• '+fmt(l.ordered_quantity)+' × '+(it?it.name:'Insumo')+(it&&it.package_label?' ('+it.package_label+')':'');});return ['Hola'+(sup&&sup.contact_name?' '+sup.contact_name:'')+', quisiera hacer el siguiente pedido'+(order&&order.reference?' ('+order.reference+')':'')+':','',rows.join('\n'),'',(loc?'Entrega en: '+loc.name+'.':''),(order&&order.expected_on?'Fecha esperada: '+order.expected_on+'.':''),'Gracias, quedo atento a su confirmación.'].filter(function(x,i,a){return x!==''||(i>0&&a[i-1]!=='');}).join('\n').trim();}
  function waPhone(v){var d=String(v==null?'':v).replace(/\D/g,'');if(d.length===10)return '52'+d;if(d.length===12&&d.slice(0,2)==='52')return d;if(d.length===13&&d.slice(0,3)==='521')return '52'+d.slice(3);return d.length>=11?d:'';}
  function countDiffs(rows,counts){var out=[];(rows||[]).forEach(function(r){var k=r.item_id+'|'+(r.lot_id||'');var raw=counts[k];if(raw==null||String(raw).trim()==='')return;var n=Number(raw);if(!Number.isFinite(n)||n<0)return;var diff=Math.round((n-Number(r.on_hand||0))*1000)/1000;if(diff!==0)out.push({item_id:r.item_id,lot_id:r.lot_id||null,counted:n,system:Number(r.on_hand||0),diff:diff});});return out;}
  // «Sin movimiento»: existencia que no se ha movido en N días (última entrada o salida por insumo y ubicación).
  function staleRows(snapshot,lastMoves,now,days){var idx={};(lastMoves||[]).forEach(function(m){idx[m.location_id+'|'+m.item_id]=Date.parse(m.last_moved_at);});var limit=(now||Date.now())-(days||90)*86400000;return (snapshot||[]).filter(function(x){var t=idx[x.location_id+'|'+x.item_id];return Number(x.on_hand)>0&&t!=null&&Number.isFinite(t)&&t<limit;});}
  // Fase 4 — importación CSV y etiquetas con código de barras (probados en tests/inventario-fase4.test.mjs)
  var IMPORT_COLUMNS=['sku','nombre','categoria','unidad','costo_unitario','presentacion','unidades_por_presentacion','codigo_barras','minimo','objetivo','existencia','controla_lote','controla_caducidad','controla_serie','trazabilidad_paciente','lote','caducidad'];
  var IMPORT_CATEGORIES=['material','medicamento','implante','instrumental','esterilización','oficina'];
  function parseCsv(text){var t=String(text==null?'':text).replace(/^﻿/,''),first=t.split(/\r?\n/)[0]||'',delim=(first.split(';').length>first.split(',').length)?';':',',rows=[],row=[],cur='',q=false;for(var i=0;i<t.length;i++){var c=t[i];if(q){if(c==='"'){if(t[i+1]==='"'){cur+='"';i++;}else q=false;}else cur+=c;}else if(c==='"')q=true;else if(c===delim){row.push(cur);cur='';}else if(c==='\n'||c==='\r'){if(c==='\r'&&t[i+1]==='\n')i++;row.push(cur);cur='';rows.push(row);row=[];}else cur+=c;}if(cur!==''||row.length){row.push(cur);rows.push(row);}return rows.filter(function(r){return r.some(function(x){return String(x).trim()!=='';});});}
  function importHeader(v){return String(v||'').trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').replace(/[^a-z0-9]+/g,'_').replace(/^_|_$/g,'');}
  function importNum(v){var t=String(v==null?'':v).replace(/[$\s]/g,'');if(t==='')return null;if(/^\d{1,3}(\.\d{3})+,\d+$/.test(t))t=t.replace(/\./g,'').replace(',','.');else if(/^\d+,\d+$/.test(t))t=t.replace(',','.');else t=t.replace(/,/g,'');var n=Number(t);return Number.isFinite(n)?n:NaN;}
  // Devuelve {rows:[{line,data,errors,warnings}],missing:[columnas obligatorias que faltan]}
  function validateImport(matrix,existingSkus,defaults){var dflt=defaults||{},tf=function(v){var t=String(v==null?'':v).trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');return t===''?null:/^(si|s|1|true|x|yes|y|verdadero)$/.test(t)?true:/^(no|n|0|false|falso)$/.test(t)?false:NaN;},dt=function(v){var t=String(v==null?'':v).trim();if(!t)return null;var m=t.match(/^(\d{4})-(\d{2})-(\d{2})$/);if(!m){var k=t.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);if(k)t=k[3]+'-'+('0'+k[2]).slice(-2)+'-'+('0'+k[1]).slice(-2);m=t.match(/^(\d{4})-(\d{2})-(\d{2})$/);}if(!m)return NaN;var x=new Date(t+'T00:00:00Z');return Number.isNaN(x.getTime())||x.toISOString().slice(0,10)!==t?NaN:t;},head=(matrix[0]||[]).map(importHeader),idx={};head.forEach(function(h,i){if(h&&idx[h]==null)idx[h]=i;});var missing=['sku','nombre'].filter(function(k){return idx[k]==null;}),seen={},existing={};(existingSkus||[]).forEach(function(k){existing[String(k).toLowerCase()]=1;});if(missing.length)return {rows:[],missing:missing};var out=[];matrix.slice(1).forEach(function(r,n){var g=function(k){return idx[k]==null?'':String(r[idx[k]]==null?'':r[idx[k]]).trim();},errors=[],warnings=[],d={sku:g('sku'),name:g('nombre'),category:g('categoria').toLowerCase()||'material',unit:g('unidad')||'pieza',cost:importNum(g('costo_unitario')),label:g('presentacion'),packQty:importNum(g('unidades_por_presentacion')),barcode:g('codigo_barras'),min:importNum(g('minimo')),target:importNum(g('objetivo')),stock:importNum(g('existencia')),lot:g('lote'),expires:dt(g('caducidad')),trackLot:tf(g('controla_lote')),trackExpiry:tf(g('controla_caducidad')),trackSerial:tf(g('controla_serie')),trace:tf(g('trazabilidad_paciente'))},key=d.sku.toLowerCase();if(!d.sku||d.sku.length>60)errors.push('SKU vacío o de más de 60 caracteres');if(d.name.length<2||d.name.length>160)errors.push('Nombre de 2 a 160 caracteres');if(key&&seen[key])errors.push('SKU repetido en el archivo (línea '+seen[key]+')');if(key&&existing[key])errors.push('Ese SKU ya existe en el catálogo');if(key&&!seen[key])seen[key]=n+2;if(IMPORT_CATEGORIES.indexOf(d.category)<0)errors.push('Categoría no válida ('+d.category+')');['cost','packQty','min','target','stock'].forEach(function(k){if(Number.isNaN(d[k])||(d[k]!=null&&d[k]<0))errors.push('Número no válido en '+k);});['trackLot','trackExpiry','trackSerial','trace'].forEach(function(k){if(Number.isNaN(d[k]))errors.push('Usa sí/no en '+k);});if(Number.isNaN(d.expires))errors.push('Caducidad no válida (usa AAAA-MM-DD o DD/MM/AAAA)');if(d.packQty!=null&&!(d.packQty>0))errors.push('Las unidades por presentación deben ser mayores a cero');if((d.packQty!=null&&!d.label)||(d.packQty==null&&d.label))errors.push('Presentación y unidades por presentación van juntas');if(d.min!=null&&d.target!=null&&d.target<d.min)errors.push('El objetivo es menor al mínimo');var pick=function(v,def){return v===null||Number.isNaN(v)?!!def:v;};d.trackSerial=pick(d.trackSerial,dflt.serial);d.trackExpiry=pick(d.trackExpiry,dflt.expiry)||!!d.expires;d.trace=pick(d.trace,dflt.trace);d.trackLot=pick(d.trackLot,dflt.lot)||d.trackExpiry||d.trackSerial||d.trace||!!d.lot;if(d.lot&&!g('controla_lote')&&!dflt.lot)warnings.push('Trae lote: se controlará por lote');if(d.trackSerial&&d.stock>0)errors.push('Un producto con serie no se importa con existencia: se recibe pieza por pieza');if(d.trackExpiry&&d.stock>0&&!d.expires)errors.push('Falta la caducidad de la existencia inicial');if(d.trackLot&&!d.trackSerial&&d.stock>0&&!d.lot)warnings.push('Sin lote: la existencia entrará como lote INICIAL');out.push({line:n+2,data:d,errors:errors,warnings:warnings});});return {rows:out,missing:[]};}
  var CODE128=['212222','222122','222221','121223','121322','131222','122213','122312','132212','221213','221312','231212','112232','122132','122231','113222','123122','123221','223211','221132','221231','213212','223112','312131','311222','321122','321221','312212','322112','322211','212123','212321','232121','111323','131123','131321','112313','132113','132311','211313','231113','231311','112133','112331','132131','113123','113321','133121','313121','211331','231131','213113','213311','213131','311123','311321','331121','312113','312311','332111','314111','221411','431111','111224','111422','121124','121421','141122','141221','112214','112412','122114','122411','142112','142211','241211','221114','413111','241112','134111','111242','121142','121241','114212','124112','124211','411212','421112','421211','212141','214121','412121','111143','111341','131141','114113','114311','411113','411311','113141','114131','311141','411131','211412','211214','211232','2331112'];
  // Code 128-B (ASCII 32–126). Devuelve los anchos alternos barra/espacio, o null si el texto no se puede codificar.
  function code128Widths(text){var t=String(text==null?'':text);if(!t||t.length>40)return null;var codes=[104],sum=104;for(var i=0;i<t.length;i++){var v=t.charCodeAt(i)-32;if(v<0||v>94)return null;codes.push(v);sum+=v*(i+1);}codes.push(sum%103);codes.push(106);return codes.map(function(c){return CODE128[c];}).join('').split('').map(Number);}
  function barcodeSvg(text,height){var w=code128Widths(text);if(!w)return '';var x=10,rects='';w.forEach(function(n,i){if(i%2===0)rects+='<rect x="'+x+'" y="0" width="'+n+'" height="'+(height||50)+'"/>';x+=n;});return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 '+(x+10)+' '+(height||50)+'" preserveAspectRatio="none" fill="#000">'+rects+'</svg>';}
  function expiryBuckets(snapshot){var b={expired:0,d30:0,d90:0};(snapshot||[]).forEach(function(x){if(!(Number(x.on_hand)>0)||x.days_to_expiry==null)return;var d=Number(x.days_to_expiry);if(d<0)b.expired++;else if(d<=30)b.d30++;else if(d<=90)b.d90++;});return b;}
  function date(v){return v?new Intl.DateTimeFormat('es-MX',{day:'numeric',month:'short',year:'numeric'}).format(new Date(v)):'—';}
  async function q(b){var r=await(typeof window.sbTimeout==='function'?window.sbTimeout(b):b);if(r&&r.error)throw r.error;return r?r.data:null;}
  async function rpc(n,a){return q(window.sb.rpc(n,a));}
  async function readInventoryRows(makeQuery,sortKeys) {
    const rows=[], size=500;
    for(let start=0;;start+=size) {
      let query=makeQuery();
      if(typeof query.range!=='function')return (await q(query))||[];
      for(const key of sortKeys) query=query.order(key);
      const page=(await q(query.range(start,start+size-1)))||[];
      rows.push(...page);
      if(page.length<size)return rows;
    }
  }
  function error(e){var m=String(e&&(e.message||e.error_description||e.error)||'No se pudo completar la operación.');if(/existencia insuficiente/i.test(m))return 'La existencia cambió o no alcanza en ese lote. Actualiza y vuelve a intentarlo.';if(/40001|cambió/i.test(m))return 'La información cambió en otra sesión. Actualizamos antes de continuar.';if(/42501|permiso|row-level/i.test(m))return 'Tu rol no permite realizar esta acción.';return m.replace(/^Error:\s*/i,'');}
  function dialogError(text){var d=document.getElementById('inventory-dialog');if(!d||!d.open)return false;var form=d.querySelector('form');if(!form)return false;var box=form.querySelector('[data-dialog-error]');if(!box){box=document.createElement('p');box.className='inventory-form-error';box.setAttribute('role','alert');box.dataset.dialogError='1';var actions=form.querySelector('.inventory-actions:last-of-type');if(actions)form.insertBefore(box,actions);else form.append(box);}box.textContent=text||'';box.hidden=!text;if(text&&box.scrollIntoView)box.scrollIntoView({block:'nearest'});return true;}
  function notify(text,tone){if(tone==='error'&&text&&dialogError(text))return;var h=document.getElementById('inventory-feedback');if(!h)return;var liveRole=tone==='error'?'alert':'status';h.innerHTML=text?'<div class="inventory-notice" data-tone="'+esc(tone||'info')+'" role="'+liveRole+'"><span>'+esc(text)+'</span><button type="button">Cerrar</button></div>':'';var b=h.querySelector('button');if(b)b.onclick=function(){h.replaceChildren();};}
  function capabilities(){var owner=window.miRolEquipo==='dueño',ids=new Set(state.memberRoles.filter(function(x){return x.user_id===state.actor;}).map(function(x){return x.role_id;})),p=new Set(state.rolePermissions.filter(function(x){return ids.has(x.role_id);}).map(function(x){return x.permission_key;}));state.canRead=owner||p.has('inventory.read');state.canManage=owner||p.has('inventory.manage');
    // Funciones finas: ajustar y comprar se exigen además de administrar; si la clínica aún no tiene ninguna asignada (migración sin aplicar), quien administra conserva el acceso.
    var tenantKeys=new Set(state.rolePermissions.map(function(x){return x.permission_key;}));
    function extra(key){return owner||p.has(key)||(state.canManage&&!tenantKeys.has(key));}
    state.canAdjust=state.canManage&&extra('inventory.adjust');state.canPurchase=state.canManage&&extra('inventory.purchase');
    // Registrar consumo se puede dar sin administrar el inventario (se suma a consultar).
    state.canConsume=state.canRead&&(state.canManage||p.has('inventory.consume'));}
  function options(rows,label,selected){if(rows===state.locations){rows=rows.filter(function(x){return x.active!==false;});label=function(x){var b=by(state.branches,x.branch_id);return (b?b.name+' · ':'')+x.name;};}return rows.map(function(x){var v=typeof label==='function'?label(x):x[label];return '<option value="'+x.id+'"'+(x.id===selected?' selected':'')+'>'+esc(v)+'</option>';}).join('');}
  function dialog(html){var d=document.getElementById('inventory-dialog');delete d.dataset.saving;d.removeAttribute('data-plain');d.innerHTML=html;d.showModal();var c=d.querySelector('[data-close]');if(c)c.onclick=function(){d.close();};return d;}
  function close(){document.getElementById('inventory-dialog').close();}
  // ── Identidad estable de cada operación ────────────────────────────────────────────────────────────────────────
  // Una misma operación (mismo formulario y mismos datos) conserva su identidad durante guardado y reintentos: un doble clic o
  // un reintento tras perder la respuesta llega al servidor con la MISMA clave y no duplica el movimiento.
  var operations={},operationSeq=0;
  function newScope(prefix){operationSeq+=1;return (prefix||'op')+':'+operationSeq;}
  function identity(scope,signature){var o=operations[scope];if(!o){o={id:crypto.randomUUID(),key:crypto.randomUUID(),at:new Date().toISOString(),signature:signature,unresolved:false};operations[scope]=o;}return o;}
  function release(scope){delete operations[scope];}
  function ambiguous(err){var text=String(err&&(err.message||err)||''),code=err&&(err.code||err.status);return !code||/timeout|network|fetch|conexi|tiempo|abort/i.test(text);}
  async function operationFound(key){try{var r=await rpc('smyl_inventory_operation_status',{p_idempotency_key:key});return !!(r&&r.found);}catch(e){return false;}}
  // Antes de reintentar con datos distintos, comprueba si el intento anterior sí llegó al servidor.
  async function resolveIdentity(scope,signature,statusKey){var o=operations[scope];if(!o)return identity(scope,signature);if(o.signature===signature)return o;
    if(o.unresolved){if(await operationFound(statusKey?statusKey(o):o.key)){release(scope);var done=new Error('Esta operación ya se había registrado. Actualizamos el inventario.');done.code='already_done';throw done;}}
    release(scope);return identity(scope,signature);}
  function once(form,fn){return async function(e){if(e&&e.preventDefault)e.preventDefault();if(form.dataset.saving==='1')return;form.dataset.saving='1';var buttons=Array.prototype.slice.call(form.querySelectorAll('button:not([data-close])'));buttons.forEach(function(b){b.disabled=true;});try{await fn(e);}finally{if(form.isConnected){form.dataset.saving='';buttons.forEach(function(b){b.disabled=false;});}}};}
  async function postMovement(scope,params){var sig=JSON.stringify(params),op=await resolveIdentity(scope,sig);
    try{var r=await rpc('smyl_post_inventory_movement',Object.assign({p_id:op.id,p_idempotency_key:op.key},params,{p_occurred_at:op.at}));release(scope);return r;}
    catch(err){if(ambiguous(err)){op.unresolved=true;if(await operationFound(op.key)){release(scope);return op.id;}}throw err;}}
  // PostgREST corta cada respuesta a 1,000 filas: se pide por páginas para que el selector no pierda pacientes.
  function patientName(id){var p=by(state.patients,id);return p?[p.nombre,p.apellido].filter(Boolean).join(' '):'Sin paciente';}
  function reorderTarget(x){var r=state.reorders.find(function(level){return level.item_id===x.item_id&&level.location_id===x.location_id;});return Number(r&&r.target_quantity||x.minimum_quantity||0);}
  // Lo ya pedido y aún no recibido (pedidos abiertos al mismo destino) cuenta como «en camino»: así no se sugiere pedir dos veces lo mismo.
  function incomingQuantity(x){var total=0;state.orderLines.forEach(function(l){if(l.item_id!==x.item_id)return;var o=by(state.orders,l.purchase_order_id);if(!o||!['ordered','partially_received'].includes(o.status)||o.destination_location_id!==x.location_id)return;total+=Math.max(0,Number(l.ordered_quantity||0)-Number(l.received_quantity||0));});return total;}
  // Existencia física (todo lo que hay) vs utilizable (sin lotes caducados). Reponer y mínimos se calculan con lo utilizable.
  function usableQty(x){return x&&x.usable_on_hand!=null?Number(x.usable_on_hand):Number(x&&x.on_hand||0);}
  function expiredQty(x){return x&&x.expired_on_hand!=null?Number(x.expired_on_hand):0;}
  function suggestedPurchase(x){return Math.max(0,reorderTarget(x)-usableQty(x)-incomingQuantity(x));}
  // Proveedor habitual: el del pedido más reciente (no cancelado) que incluyó el insumo y que sigue activo.
  function usualSupplier(itemId){var pref=by(state.items,itemId),prefSup=pref&&pref.preferred_supplier_id&&by(state.suppliers,pref.preferred_supplier_id);if(prefSup&&prefSup.active)return prefSup.id;var best=null;state.orderLines.forEach(function(l){if(l.item_id!==itemId)return;var o=by(state.orders,l.purchase_order_id);if(!o||o.status==='cancelled')return;if(!best||new Date(o.ordered_at)>new Date(best.ordered_at))best=o;});var sup=best&&by(state.suppliers,best.supplier_id);return sup&&sup.active?sup.id:'';}
  function rowsToOrder(){var seen={};return state.snapshot.filter(function(x){if(!x.below_minimum||suggestedPurchase(x)<=0)return false;if(state.location&&x.location_id!==state.location)return false;var k=x.item_id+'|'+x.location_id;if(seen[k])return false;seen[k]=1;return true;});}
  function openSuggestedOrders(){if(window.SmylInventoryProcurement)return window.SmylInventoryProcurement.openPurchase({shortages:true});
    var groups={},order=[];
    rowsToOrder().forEach(function(x){var sup=usualSupplier(x.item_id),key=(sup||'none')+'|'+x.location_id;if(!groups[key]){groups[key]={key:key,supplier:sup,location:x.location_id,locationName:x.location_name,lines:[]};order.push(key);}groups[key].lines.push({item_id:x.item_id,quantity:suggestedPurchase(x),name:x.item_name,unit:x.unit});});
    var list=order.map(function(k){return groups[k];}),multiLocation=new Set(list.map(function(g){return g.location;})).size>1;
    var d=dialog('<div class="inventory-suggested"><h2>Pedidos sugeridos</h2><p>Agrupados por el proveedor al que les compraste la última vez. Revisa cada uno antes de crearlo; lo que ya viene en camino se descuenta.</p>'+(list.length?list.map(function(g){var sup=by(state.suppliers,g.supplier);return '<section class="inventory-suggested-group"><header><div><b>'+esc(sup?sup.name:'Sin proveedor habitual')+'</b>'+(multiLocation?'<small>Destino: '+esc(g.locationName)+'</small>':'')+'</div><button type="button" class="btn btn-primary" data-create="'+esc(g.key)+'">Crear pedido</button></header><ul>'+g.lines.map(function(l){return '<li><span>'+esc(l.name)+'</span><b>'+fmt(l.quantity)+' '+esc(l.unit)+'</b></li>';}).join('')+'</ul></section>';}).join(''):'<p class="inventory-suggested-empty">No hay nada por reponer.</p>')+'<div class="inventory-actions"><button type="button" class="btn btn-secondary" data-close>Cerrar</button></div></div>');
    d.dataset.plain='1';
    d.querySelectorAll('[data-create]').forEach(function(b){b.onclick=function(){var g=groups[b.dataset.create];d.close();if(g)openOrder({supplier:g.supplier,destination:g.location,lines:g.lines.map(function(l){return {item_id:l.item_id,quantity:l.quantity};})});};});
  }
  // Consumo al cerrar la cita: Inventario conoce el kit de cada tratamiento; cuando una cita termina propone registrar el material,
  // y deja una lista de citas terminadas sin material para que no se pierda ningún consumo.
  async function ensureAccess(){
    if(!window.tenantId||!window.sb)return false;
    if(state.accessTenant===window.tenantId)return state.canConsume;
    try{var a=await window.sb.auth.getUser();state.actor=a.data&&a.data.user&&a.data.user.id;var access=await Promise.all([q(window.sb.from('smyl_role_permissions').select('role_id,permission_key').eq('tenant_id',window.tenantId)),q(window.sb.from('smyl_member_roles').select('user_id,role_id').eq('tenant_id',window.tenantId))]);state.rolePermissions=access[0]||[];state.memberRoles=access[1]||[];capabilities();state.accessTenant=window.tenantId;}catch(e){return false;}
    return state.canConsume;
  }
  function missingRpc(e){return /PGRST202|42883|schema cache|Could not find the function|does not exist/i.test(String(e&&(e.code||'')+' '+(e&&e.message||'')));}
  // Un solo criterio para Inventario, Agenda, Consulta y Cobros: consumo vigente = consumo de la cita NO compensado.
  // Sin la migración nueva se aplica el mismo criterio con consultas directas (y la declaración «No se usó» del navegador).
  async function materialStates(ids){
    var out={},list=Array.from(new Set((ids||[]).filter(Boolean)));list.forEach(function(id){out[id]={live:0,reversed:0,declared:false};});if(!list.length)return out;var t=window.tenantId;
    try{for(var i=0;i<list.length;i+=200){var rows=await rpc('smyl_inventory_appointment_material',{p_appointment_ids:list.slice(i,i+200)})||[];rows.forEach(function(r){out[r.appointment_id]={live:Number(r.live_count||0),reversed:Number(r.reversed_count||0),declared:!!r.declared_none};});}return out;}
    catch(e){if(!missingRpc(e))throw e;}
    var skip=dismissedSet();
    for(var j=0;j<list.length;j+=100){var mv=await q(window.sb.from('smyl_inventory_movements').select('id,appointment_id').eq('tenant_id',t).eq('movement_type','consumption').in('appointment_id',list.slice(j,j+100)))||[];if(!mv.length)continue;var rev=await q(window.sb.from('smyl_inventory_movements').select('reversal_of').eq('tenant_id',t).in('reversal_of',mv.map(function(m){return m.id;})))||[],reversed=new Set(rev.map(function(r){return r.reversal_of;}));mv.forEach(function(m){if(reversed.has(m.id))out[m.appointment_id].reversed+=1;else out[m.appointment_id].live+=1;});}
    list.forEach(function(id){out[id].declared=skip.has(id);});return out;
  }
  function materialState(st){return st.live>0?'done':st.declared?'waived':'pending';}
  async function consumptionStatus(app){
    try{
      if(!app||!app.id||!app.service_id)return {state:'none'};
      if(!await ensureAccess())return {state:'denied'};
      var t=window.tenantId,kit=await q(window.sb.from('smyl_service_materials').select('item_id').eq('tenant_id',t).eq('service_id',app.service_id).limit(1));
      if(!kit||!kit.length)return {state:'none'};
      var st=(await materialStates([app.id]))[app.id];
      return {state:materialState(st)};
    }catch(e){return {state:'none'};}
  }
  // Cobros: estado del material por cita (una consulta por lote) y detalle de lo usado (solo lectura).
  async function consumptionBatch(apps){
    var out={};try{
      var list=(apps||[]).filter(function(a){return a&&a.id;});list.forEach(function(a){out[a.id]={state:'none'};});
      if(!list.length)return out;
      await ensureAccess();if(!state.canRead&&!state.canConsume)return out;
      var t=window.tenantId,sids=Array.from(new Set(list.map(function(a){return a.service_id;}).filter(Boolean)));
      if(!sids.length)return out;
      var kits=await q(window.sb.from('smyl_service_materials').select('service_id').eq('tenant_id',t).in('service_id',sids)),kitSet=new Set((kits||[]).map(function(k){return k.service_id;}));
      var withKit=list.filter(function(a){return a.service_id&&kitSet.has(a.service_id);});if(!withKit.length)return out;
      var states=await materialStates(withKit.map(function(a){return a.id;}));
      withKit.forEach(function(a){out[a.id]={state:materialState(states[a.id]),canRegister:state.canConsume};});
    }catch(e){}
    return out;
  }
  async function consumptionDetail(appointmentId){
    try{
      await ensureAccess();if(!appointmentId||(!state.canRead&&!state.canConsume))return {state:'none',lines:[],cost:0,uncosted:0};
      var t=window.tenantId,lines=null,items=[];
      try{var rows=await rpc('smyl_inventory_appointment_material_detail',{p_appointment_id:appointmentId})||[];lines=rows.map(function(r){return {item_id:r.item_id,quantity:r.quantity,unit_cost:r.cost_hidden?0:r.unit_cost};});items=rows.map(function(r){return {id:r.item_id,name:r.item_name,unit:r.unit};});}
      catch(e){if(!missingRpc(e))throw e;}
      if(lines===null){
        var mv=await q(window.sb.from('smyl_inventory_movements').select('id').eq('tenant_id',t).eq('appointment_id',appointmentId).eq('movement_type','consumption'));
        if(!mv||!mv.length)return {state:'none',lines:[],cost:0,uncosted:0};
        var ids=mv.map(function(m){return m.id;}),rev=await q(window.sb.from('smyl_inventory_movements').select('reversal_of').eq('tenant_id',t).in('reversal_of',ids)),reversed=new Set((rev||[]).map(function(r){return r.reversal_of;})),live=ids.filter(function(id){return !reversed.has(id);});
        if(!live.length)return {state:'none',lines:[],cost:0,uncosted:0};
        lines=await q(window.sb.from('smyl_inventory_movement_lines').select('item_id,quantity,unit_cost').eq('tenant_id',t).in('movement_id',live))||[];var itemIds=Array.from(new Set(lines.map(function(l){return l.item_id;})));items=itemIds.length?await q(window.sb.from('smyl_inventory_items').select('id,name,unit').eq('tenant_id',t).in('id',itemIds)):[];
      }
      return summarizeUsed(lines||[],items||[]);
    }catch(e){return {state:'none',lines:[],cost:0,uncosted:0};}
  }
  // Agrupa las líneas por insumo y suma el costo con el que salió cada una; las que no tienen costo se cuentan aparte.
  function summarizeUsed(lines,items){var by2={},cost=0,uncosted=0;lines.forEach(function(l){var q2=Number(l.quantity||0),it=items.find(function(x){return x.id===l.item_id;}),row=by2[l.item_id]||(by2[l.item_id]={name:it?it.name:'Insumo',unit:it?it.unit:'',quantity:0});row.quantity+=q2;if(l.unit_cost==null)uncosted+=q2;else cost+=q2*Number(l.unit_cost);});var out=Object.keys(by2).map(function(k){return by2[k];});return {state:out.length?'done':'none',lines:out,cost:Math.round(cost*100)/100,uncosted:uncosted};}
  function materialContext(app){return {patientId:app.patient_id||'',appointmentId:app.id,serviceId:app.service_id||'',professionalId:app.professional_id||''};}
  function dismissedKey(){return 'smyl-inventory-no-material-'+(window.tenantId||'');}
  function dismissedSet(){try{return new Set(JSON.parse(localStorage.getItem(dismissedKey())||'[]'));}catch(e){return new Set();}}
  function dismissMaterial(id){try{var set=dismissedSet();set.add(id);localStorage.setItem(dismissedKey(),JSON.stringify(Array.from(set).slice(-300)));}catch(e){}}
  // «Sin material utilizado» se guarda en servidor (compartido y auditable). Si la migración aún no existe, queda solo en este navegador.
  async function declareNoMaterial(id){try{await rpc('smyl_declare_no_material',{p_appointment_id:id,p_note:'Declarado desde Inventario'});return 'server';}catch(e){if(!missingRpc(e))throw e;dismissMaterial(id);return 'local';}}
  // Las declaraciones que antes solo vivían en este navegador se suben una vez, para que el resto del equipo las vea.
  async function migrateLocalDeclarations(){var set=dismissedSet();if(!set.size||!state.canConsume)return;var sent=0;for(var id of Array.from(set)){try{await rpc('smyl_declare_no_material',{p_appointment_id:id,p_note:'Importada del navegador'});sent++;}catch(e){if(missingRpc(e))return;}}try{localStorage.removeItem(dismissedKey());}catch(e){}}
  async function loadPendingMaterial(){
    state.pendingMaterial=[];
    if(!state.canConsume)return;
    var kits=new Set(state.serviceMaterials.map(function(x){return x.service_id;})),cutoff=Date.now()-14*86400000;
    await migrateLocalDeclarations();
    var candidates=state.appointments.filter(function(a){return a.status==='completed'&&a.service_id&&kits.has(a.service_id)&&new Date(a.starts_at).getTime()>=cutoff;});
    if(!candidates.length)return;
    try{var states=await materialStates(candidates.map(function(a){return a.id;}));state.pendingMaterial=candidates.filter(function(a){return materialState(states[a.id])==='pending';});}catch(e){state.pendingMaterial=[];state.pendingMaterialError=true;}
  }
  function openPendingMaterial(){
    var rows=state.pendingMaterial;
    var d=dialog('<div class="inventory-pending"><h2>Citas sin material registrado</h2><p>Citas terminadas en los últimos 14 días cuyo tratamiento tiene kit. Registra lo que se usó para que las existencias queden al día. «Sin material utilizado» queda guardado con tu nombre y fecha, y lo ve todo el equipo.</p><ul>'+(rows.length?rows.map(function(a){var svc=by(state.services,a.service_id);return '<li data-id="'+a.id+'"><div><b>'+esc(patientName(a.patient_id))+'</b><small>'+esc(date(a.starts_at))+' · '+esc(svc?svc.name:'Tratamiento')+'</small></div><span><button type="button" class="btn btn-primary" data-register="'+a.id+'">Registrar material</button><button type="button" class="inventory-link" data-nomaterial="'+a.id+'">Sin material utilizado</button></span></li>';}).join(''):'<li class="inventory-pending-empty">No hay citas pendientes.</li>')+'</ul><div class="inventory-actions"><button type="button" class="btn btn-secondary" data-close>Cerrar</button></div></div>');
    d.dataset.plain='1';
    d.querySelectorAll('[data-register]').forEach(function(b){b.onclick=function(){var a=by(state.appointments,b.dataset.register);d.close();if(a)openKitConsumption(materialContext(a));};});
    d.querySelectorAll('[data-nomaterial]').forEach(function(b){b.onclick=async function(){b.disabled=true;try{var where=await declareNoMaterial(b.dataset.nomaterial);state.pendingMaterial=state.pendingMaterial.filter(function(a){return a.id!==b.dataset.nomaterial;});b.closest('li').remove();renderInventoryFocus();if(where==='local')notify('Se guardó solo en este navegador porque el servidor aún no tiene la actualización de inventario.','info');if(!state.pendingMaterial.length)d.close();}catch(err){b.disabled=false;notify(error(err),'error');}};});
  }
  var toastTimer=null;
  function closeMaterialToast(){clearTimeout(toastTimer);var t=document.getElementById('inventory-material-toast');if(t)t.remove();}
  // Fase 4: si todo el kit se gasta completo y alcanza la existencia, se descuenta solo; si algo no cuadra, se pregunta como siempre.
  async function autoDeductKit(app){
    var S=window.SmylInventorySimple;if(!S||!S.autoKitPlan||!app||!app.id||!app.service_id)return null;
    try{
      if(!state.loaded||state.tenant!==window.tenantId)await load(false);
      if(!state.canConsume)return null;
      var plan=S.autoKitPlan({kit:state.serviceMaterials.filter(function(x){return x.service_id===app.service_id;}),items:state.items,locations:state.locations,snapshot:state.snapshot});
      if(!plan.ok)return null;
      var st=(await materialStates([app.id]))[app.id];if(materialState(st)!=='pending')return null;
      var id=await postMovement('autokit:'+app.id,{p_movement_type:'consumption',p_source_location_id:plan.location_id,p_destination_location_id:null,p_patient_id:app.patient_id||null,p_appointment_id:app.id,p_professional_id:app.professional_id||myProfessionalId()||null,p_reason:S.AUTO_REASON,p_lines:plan.lines});
      state.finishEvents=null;
      try{await reload();}catch(e){}
      return {id:typeof id==='string'?id:'',count:plan.lines.length};
    }catch(e){return null;}
  }
  function autoDeductToast(done){
    closeMaterialToast();
    var toast=el('div','inventory-toast');toast.id='inventory-material-toast';toast.setAttribute('role','status');
    toast.innerHTML='<div><b>Material descontado</b><span>El kit de esta cita se descontó solo ('+done.count+(done.count===1?' producto':' productos')+').</span></div><div class="inventory-toast-actions">'+(done.id?'<button type="button" class="inventory-link" data-undo>Deshacer</button>':'')+'<button type="button" class="btn btn-primary" data-ok>Listo</button></div>';
    document.body.appendChild(toast);
    toast.querySelector('[data-ok]').onclick=closeMaterialToast;
    var u=toast.querySelector('[data-undo]');if(u)u.onclick=function(){closeMaterialToast();reverseMovement(done.id);};
    toastTimer=setTimeout(closeMaterialToast,20000);
  }
  async function suggestMaterialAfterClose(app){
    var status=await consumptionStatus(app);
    if(status.state!=='pending')return;
    var auto=await autoDeductKit(app);
    if(auto){autoDeductToast(auto);return;}
    closeMaterialToast();
    var toast=el('div','inventory-toast');toast.id='inventory-material-toast';toast.setAttribute('role','status');
    toast.innerHTML='<div><b>Cita terminada</b><span>El tratamiento tiene kit de material. ¿Registras lo que se usó?</span></div><div class="inventory-toast-actions"><button type="button" class="inventory-link" data-later>Después</button><button type="button" class="btn btn-primary" data-register>Registrar material</button></div>';
    document.body.appendChild(toast);
    toast.querySelector('[data-later]').onclick=closeMaterialToast;
    toast.querySelector('[data-register]').onclick=function(){closeMaterialToast();window.SmylInventory.openConsumption(materialContext(app));};
    toastTimer=setTimeout(closeMaterialToast,30000);
  }
  // La misma colección de lotes alimenta los avisos, sus contadores y la lista.
  function datedLots() {
    const snapshotDate = state.snapshot.find(row => row.nearest_expiry && row.days_to_expiry != null);
    const today = new Date();
    const day = 86400000;
    const baseline = snapshotDate
      ? Date.parse(snapshotDate.nearest_expiry) - Number(snapshotDate.days_to_expiry) * day
      : Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    const items = new Map(state.items.filter(item => item.active !== false).map(item => [item.id, item]));
    const locations = new Map(state.locations.filter(loc => loc.active !== false).map(loc => [loc.id, loc]));
    return state.lots.filter(lot => lot.expires_on && Number(lot.on_hand) > 0 && items.has(lot.item_id)
      && locations.has(lot.location_id) && inScope(lot.location_id,(locations.get(lot.location_id)||{}).branch_id)).map(lot => ({
        ...lot, item: items.get(lot.item_id), location: locations.get(lot.location_id),
        days_to_expiry: Math.round((Date.parse(lot.expires_on) - baseline) / day)
      })).filter(lot => lot.days_to_expiry <= 90).sort((a,b) => a.days_to_expiry - b.days_to_expiry);
  }
  const expiryRanges = {expired:'Vencidos', d30:'De hoy a 30 días', d90:'De 31 a 90 días'};
  function expiryRange(days) { return days < 0 ? 'expired' : days <= 30 ? 'd30' : 'd90'; }

  function renderInventoryFocus(lots) {
    const host = document.getElementById('inventory-alerts');
    const counts = expiryBuckets(lots);
    const actions = [];
    if (state.stockFilter !== 'expiry') {
      Object.keys(expiryRanges).forEach(key => {
        const n = counts[key];
        if (!n) return;
        const label = n === 1 ? '1 lote' : n + ' lotes';
        const suffix = key === 'expired' ? (n === 1 ? ' vencido' : ' vencidos')
          : key === 'd30' ? ' · 0–30 días' : ' · 31–90 días';
        actions.push('<button type="button" class="inventory-chip" data-tone="'+(key === 'expired' ? 'danger' : 'warning')+'" data-focus-expiry="'+key+'"><i aria-hidden="true"></i>'+label+suffix+'</button>');
      });
    }
    if (state.canConsume && state.pendingMaterial.length) actions.push('<button type="button" class="inventory-chip" data-focus-pending>'+state.pendingMaterial.length+' citas con material pendiente</button>');
    const pending = state.orders.filter(order => ['ordered','partially_received'].includes(order.status));
    if (pending.length) actions.push('<button type="button" class="inventory-chip" data-focus-orders>'+pending.length+(pending.length===1?' compra por recibir':' compras por recibir')+'</button>');
    host.innerHTML = actions.join('');
    host.querySelectorAll('[data-focus-expiry]').forEach(button => button.onclick = () => {
      state.expiryRange = button.dataset.focusExpiry;
      document.getElementById('inventory-search').value = '';
      state.stockFilter = 'expiry';
      renderStock();
      document.getElementById('inventory-expiry-range').focus();
    });
    const orders = host.querySelector('[data-focus-orders]');
    if (orders) orders.onclick = () => selectSection('orders');
    const pendingButton = host.querySelector('[data-focus-pending]');
    if (pendingButton) pendingButton.onclick = openPendingMaterial;
  }

  function renderFirstUse(host) {
    const hasLocation = state.locations.some(l=>l.active !== false);
    const title = hasLocation ? 'Agrega tu primer producto' : 'Prepara tu inventario';
    const description = hasLocation ? 'Registra el material, su unidad de uso y, si lo conoces, su proveedor.'
      : 'Crea el almacén donde guardarás los productos de la clínica.';
    host.innerHTML='<section class="inventory-first-use"><h2>'+title+'</h2><p>'+description+'</p>'
      +(state.canManage?'<button type="button" class="btn btn-primary" data-first>'+(hasLocation?'Agregar producto':'Crear almacén')+'</button>'+(hasLocation&&window.SmylInventorySimple?' <button type="button" class="btn btn-secondary" data-starter>Cargar productos típicos</button>':'')
        :'<p class="inventory-first-note">Pide a quien administra el inventario que complete este paso.</p>')+'</section>';
    const first=host.querySelector('[data-first]');
    if(first) first.onclick=()=>{if(hasLocation)openItem();else openLocation();};
    const starter=host.querySelector('[data-starter]'); if(starter) starter.onclick=()=>openStarter();
  }
  function productMatches(item, search) {
    return [item.name,item.sku,item.category,item.barcode].some(v => String(v || '').toLocaleLowerCase('es').includes(search));
  }
  function renderExpiryList(host, lots, search) {
    const counts = expiryBuckets(lots);
    const rangeSelect = document.getElementById('inventory-expiry-range');
    rangeSelect.innerHTML = '<option value="all">Todos los plazos ('+lots.length+')</option>' + Object.entries(expiryRanges).map(([key,label]) =>
      '<option value="'+key+'">'+label+' ('+counts[key]+')</option>').join('');
    rangeSelect.value = state.expiryRange;
    const matches = lots.filter(lot => (state.expiryRange === 'all' || expiryRange(lot.days_to_expiry) === state.expiryRange)
      && (productMatches(lot.item, search) || [lot.lot_code,lot.serial_number].some(v => String(v||'').toLowerCase().includes(search))));
    host.innerHTML = matches.length ? '<div class="inventory-products">'+matches.map(lot => {
      const location = by(state.branches,lot.location.branch_id);
      const lotDate = new Intl.DateTimeFormat('es-MX',{dateStyle:'medium',timeZone:'UTC'}).format(new Date(lot.expires_on));
      return '<article class="inventory-product"><div class="inventory-product-line"><div><strong>'+esc(lot.item.name)+'</strong><small>'+esc([lot.lot_code && 'Lote '+lot.lot_code,lot.serial_number && 'Serie '+lot.serial_number,location?.name,lot.location.name].filter(Boolean).join(' · '))+'</small></div><div><strong>'+fmt(lot.on_hand)+' '+esc(lot.item.unit)+'</strong><small>'+ (lot.days_to_expiry<0?'Venció el ':'Vence el ')+esc(lotDate)+'</small></div></div></article>';
    }).join('')+'</div>' : filteredEmpty('Sin lotes en este filtro');
    host.querySelectorAll('[data-clear-filters]').forEach(b=>b.onclick=clearStockFilters);
  }

  function productLocation(row) {
    const suggested = suggestedPurchase(row), incoming = incomingQuantity(row);
    const branch = by(state.branches,row.branch_id);
    const label = [branch?.name,row.location_name].filter(Boolean).join(' · ');
    const canRequest = state.purchasingPolicy?.configured && state.purchasingPolicy?.can_request && state.purchasingPolicy.mode === 'centralized' && !state.purchasingPolicy.can_central;
    const canOrder = state.purchasingPolicy ? state.purchasingPolicy.can_buy || canRequest : state.canPurchase;
    return '<div class="inventory-location-line"><div><b>'+esc(label)+'</b><small>'+(expiredQty(row)>0?fmt(usableQty(row))+' utilizables de '+fmt(row.on_hand)+' '+esc(row.unit)+' · <span class="inventory-expired-note">'+fmt(expiredQty(row))+' vencidas, no cuentan</span>':fmt(row.on_hand)+' '+esc(row.unit))+' · Mínimo '+fmt(row.minimum_quantity)
      +(incoming?' · En camino '+fmt(incoming):'')+(suggested?' · Sugerido pedir '+fmt(suggested):'')+'</small></div><div class="inventory-row-actions">'
      +(canOrder && row.below_minimum && suggested>0?'<button type="button" data-reponer="'+esc(row.item_id)+'" data-location="'+esc(row.location_id)+'">'+(canRequest?'Solicitar al centro':'Preparar pedido')+'</button>':'')
      +(state.canManage?'<button type="button" data-reorder="'+esc(row.item_id)+'" data-location="'+esc(row.location_id)+'">Mínimos</button>':'')+'</div></div>';
  }
  // El selector general de SMYL elige el consultorio activo. Inventario lo respeta por omisión (solo sus almacenes);
  // quien administra puede ver todos los consultorios y siempre puede elegir un almacén en concreto.
  function branchScopeId() { return !state.allBranches && window.SmylInventoryUx ? window.SmylInventoryUx.activeBranchId() : ''; }
  function inScope(locationId, branchId) { if (state.location) return locationId === state.location; const b = branchScopeId(); return !b || branchId === b; }
  function renderLoadError(message) {
    const host = document.getElementById('inventory-stock'); if (!host) return;
    const alerts = document.getElementById('inventory-alerts'); if (alerts) alerts.innerHTML = '';
    host.innerHTML = '<div class="inventory-empty" data-state="error" role="alert"><strong>No pudimos consultar el inventario</strong><p>'+esc(message||'Revisa tu conexión e inténtalo de nuevo.')+' Esto no significa que las existencias estén en cero.</p><button type="button" class="btn btn-secondary" data-inventory-retry>Reintentar</button></div>';
    host.querySelector('[data-inventory-retry]').onclick=()=>reload();
  }
  function clearStockFilters() {
    state.stockFilter='all'; state.expiryRange='all'; state.location=''; state.allBranches=true;
    const search=document.getElementById('inventory-search'); if(search) search.value='';
    const sel=document.getElementById('inventory-location'); if(sel) sel.value='';
    render();
  }
  function filteredEmpty(title) {
    return '<div class="inventory-empty" data-state="filtered"><strong>'+esc(title||'Sin productos en este filtro')+'</strong><p>Hay productos en tu inventario, pero ninguno coincide con lo que estás viendo.</p><div class="inventory-actions"><button type="button" class="btn btn-secondary" data-clear-filters>Ver todos</button></div></div>';
  }
  function renderStock() {
    if (state.loadError && !state.loaded) { renderLoadError(state.loadError); return; }
    const host = document.getElementById('inventory-stock');
    const panel = document.querySelector('[data-inventory-panel="stock"]');
    const search = document.getElementById('inventory-search').value.trim().toLocaleLowerCase('es');
    const firstUse = !state.items.some(item => item.active !== false);
    panel.classList.toggle('inventory-first',firstUse);
    const lots = datedLots();
    renderInventoryFocus(lots);
    if (window.SmylInventoryUx) { window.SmylInventoryUx.renderContext(); window.SmylInventoryUx.renderReadiness(); }
    const add = document.getElementById('inventory-create-product');
    add.hidden = !state.canManage || firstUse;
    document.getElementById('inventory-range-field').hidden = state.stockFilter !== 'expiry';
    const scoped = state.snapshot.filter(row => inScope(row.location_id,row.branch_id));
    const stale = new Set(staleRows(scoped,state.lastMoves));
    const minimumsDefined = state.reorders.some(r => Number(r.minimum_quantity) > 0);
    const counts = {low:new Set(scoped.filter(row=>row.below_minimum).map(row=>row.item_id)).size,expiry:lots.length,stale:new Set([...stale].map(row=>row.item_id)).size};
    panel.querySelectorAll('[data-stock-filter]').forEach(b => {
      const key=b.dataset.stockFilter;
      b.setAttribute('aria-pressed',String(key===state.stockFilter));
      const count=b.querySelector('span');
      if(count) count.textContent=(key==='low'&&!minimumsDefined)?'—':counts[key];
      if(key==='low') b.title=minimumsDefined?'':'Aún no hay mínimos definidos: sin ellos no se puede avisar qué falta.';
    });
    if (firstUse) { renderFirstUse(host); return; }
    if (state.stockFilter==='expiry') { renderExpiryList(host,lots,search); return; }
    const locationsByItem = new Map();
    scoped.forEach(row => {
      if (!locationsByItem.has(row.item_id)) locationsByItem.set(row.item_id,[]);
      locationsByItem.get(row.item_id).push(row);
    });
    const suppliers = new Map(state.suppliers.filter(p=>p.active!==false).map(p=>[p.id,p.name]));
    const suppliersByItem = new Map();
    for (const link of state.supplierItems || []) {
      if (!suppliers.has(link.supplier_id)) continue;
      if (!suppliersByItem.has(link.item_id)) suppliersByItem.set(link.item_id,new Set());
      suppliersByItem.get(link.item_id).add(link.supplier_id);
    }
    const cards = [];
    for (const item of state.items) {
      if (item.active===false || !productMatches(item,search)) continue;
      const rows = locationsByItem.get(item.id) || [];
      if (state.location && !rows.length) continue;
      const low = rows.some(row=>row.below_minimum);
      if (state.stockFilter==='low' && !low || state.stockFilter==='stale' && !rows.some(row=>stale.has(row))) continue;
      const total=rows.reduce((sum,row)=>sum+Number(row.on_hand),0);
      const linked = suppliersByItem.get(item.id) || new Set();
      const preferred = suppliers.get(item.preferred_supplier_id);
      if(preferred) linked.add(item.preferred_supplier_id);
      const supplierNames = [...linked].map(id=>suppliers.get(id));
      const supplierText = preferred || supplierNames[0] || 'Vincular proveedor';
      const more = supplierNames.length>1?' +'+(supplierNames.length-1):'';
      const seller = state.canManage ? '<button type="button" class="inventory-seller" data-item-suppliers="'+esc(item.id)+'" aria-label="Proveedores de '+esc(item.name)+'">'+esc(supplierText+more)+'</button>' : esc(preferred||'');
      const meta = [item.sku,item.category,item.requires_patient_trace?'Trazabilidad por paciente':''].filter(Boolean).join(' · ');
      const usable=rows.reduce((sum,row)=>sum+usableQty(row),0), expiredTotal=rows.reduce((sum,row)=>sum+expiredQty(row),0);
      cards.push('<article class="inventory-product"><div class="inventory-product-line"><div><button type="button" class="inventory-product-name" data-product="'+esc(item.id)+'" aria-label="Abrir ficha de '+esc(item.name)+'"><strong>'+esc(item.name)+'</strong></button><small>'+esc(meta)+'</small></div><div><strong>'+fmt(total)+' '+esc(item.unit==='pieza' && total!==1?'piezas':item.unit)+'</strong>'
        +(expiredTotal>0?'<small class="inventory-expired-note">'+fmt(usable)+' utilizables · '+fmt(expiredTotal)+' vencidas</small>':'')+(low?'<small class="inventory-shortage">Por reponer</small>':'')+'</div><div>'+seller+'</div></div><details><summary>Detalle del producto</summary>'
        +rows.map(productLocation).join('')+(state.canManage?'<button type="button" class="inventory-link" data-edit-item="'+esc(item.id)+'">Editar producto</button>':'')+'</details></article>');
    }
    const batchOrder = state.stockFilter==='low' && !search && state.canPurchase && (!state.purchasingPolicy || state.purchasingPolicy.can_buy) && rowsToOrder().length>1;
    host.innerHTML = cards.length ? (batchOrder?'<div class="inventory-actions"><button type="button" data-suggest-orders>Preparar pedido de faltantes</button></div>':'')+'<div class="inventory-products"><div class="inventory-product-columns inventory-product-line" aria-hidden="true"><span>Producto</span><span>En existencia</span><span>Proveedor</span></div>'+cards.join('')+'</div>' : filteredEmpty('Sin productos en este filtro');
    host.querySelectorAll('[data-product]').forEach(b=>b.onclick=()=>window.SmylInventoryUx&&window.SmylInventoryUx.openProduct(b.dataset.product));
    paintForecast();
    host.querySelectorAll('[data-clear-filters]').forEach(b=>b.onclick=clearStockFilters);
    host.querySelectorAll('[data-item-suppliers]').forEach(b=>b.onclick=()=>window.SmylInventoryProcurement ? window.SmylInventoryProcurement.openItemSuppliers(b.dataset.itemSuppliers) : openItem(b.dataset.itemSuppliers));
    host.querySelectorAll('[data-edit-item]').forEach(b=>b.onclick=()=>openItem(b.dataset.editItem));
    host.querySelectorAll('[data-reorder]').forEach(b=>b.onclick=()=>openReorder(b.dataset.reorder,b.dataset.location));
    host.querySelectorAll('[data-reponer]').forEach(b=>b.onclick=()=>{
      const row=scoped.find(r=>r.item_id===b.dataset.reponer && r.location_id===b.dataset.location);
      if(row) openOrder({supplier:usualSupplier(row.item_id),destination:row.location_id,lines:[{item_id:row.item_id,quantity:suggestedPurchase(row)}]});
    });
    const batch=host.querySelector('[data-suggest-orders]');
    if(batch) batch.onclick=openSuggestedOrders;
  }

  // Historial: búsqueda, filtros y paginación en servidor (antes solo se veían los últimos 100 movimientos).
  var HISTORY_BLANK={q:'',type:'',location:'',from:'',to:''};
  state.history={rows:[],total:0,offset:0,limit:50,loading:false,error:'',legacy:false,loaded:false,filters:Object.assign({},HISTORY_BLANK)};
  function historyActive(){var f=state.history.filters;return !!(f.q||f.type||f.location||f.from||f.to);}
  function historyParams(offset){var f=state.history.filters;return {p_search:f.q||null,p_types:f.type?[f.type]:null,p_location_id:f.location||null,p_item_id:null,p_patient_id:null,p_from:f.from?new Date(f.from+'T00:00:00').toISOString():null,p_to:f.to?new Date(new Date(f.to+'T00:00:00').getTime()+86400000).toISOString():null,p_limit:state.history.limit,p_offset:offset};}
  async function ensurePatientIds(ids){var have={};state.patients.forEach(function(p){have[p.id]=1;});var need=Array.from(new Set(ids.filter(function(id){return id&&!have[id];})));for(var i=0;i<need.length;i+=100){try{var rows=await q(window.sb.from('camila_pacientes').select('id,nombre,apellido').eq('tenant_id',state.tenant).in('id',need.slice(i,i+100)));state.patients=state.patients.concat(rows||[]);}catch(e){}}}
  function legacyHistoryRows(){var f=state.history.filters,term=String(f.q||'').toLowerCase();return state.movements.filter(function(m){if(f.type&&m.movement_type!==f.type)return false;if(f.location&&m.source_location_id!==f.location&&m.destination_location_id!==f.location)return false;var day=String(m.occurred_at||'').slice(0,10);if(f.from&&day<f.from)return false;if(f.to&&day>f.to)return false;var lines=state.movementLines.filter(function(l){return l.movement_id===m.id;});if(term&&String(m.reason||'').toLowerCase().indexOf(term)<0&&!lines.some(function(l){var it=by(state.items,l.item_id);return it&&(it.name+' '+it.sku).toLowerCase().indexOf(term)>=0;}))return false;return true;}).map(function(m){return Object.assign({},m,{reversed:state.movements.some(function(x){return x.reversal_of===m.id;}),lines:state.movementLines.filter(function(l){return l.movement_id===m.id;}).map(function(l){var it=by(state.items,l.item_id);return {item_name:it?it.name:'Insumo',unit:it?it.unit:'',quantity:l.quantity};})});});}
  async function loadHistory(reset){
    var h=state.history;if(h.loading||!state.loaded&&!state.tenant)return;h.loading=true;h.error='';if(reset){h.offset=0;}renderMovements();
    try{
      if(h.legacy){h.rows=legacyHistoryRows();h.total=h.rows.length;}
      else{var rows=await rpc('smyl_inventory_movements_page',historyParams(reset?0:h.offset))||[];h.rows=reset?rows:h.rows.concat(rows);h.total=rows.length?Number(rows[0].total_count):(reset?0:h.total);h.offset=h.rows.length;await ensurePatientIds(h.rows.map(function(r){return r.patient_id;}));}
      h.loaded=true;
    }catch(e){if(missingRpc(e)){h.legacy=true;h.rows=legacyHistoryRows();h.total=h.rows.length;h.loaded=true;await ensurePatientIds(h.rows.map(function(r){return r.patient_id;}));}else h.error=error(e);}
    finally{h.loading=false;renderMovements();}
  }
  function renderMovements(){
    var host=document.getElementById('inventory-movements');if(!host)return;var h=state.history,summary=document.getElementById('inventory-history-summary'),more=document.getElementById('inventory-history-more'),clear=document.getElementById('inventory-history-clear');
    if(clear)clear.hidden=!historyActive();
    var sel=document.getElementById('inventory-history-location');if(sel&&sel.options.length!==state.locations.length+1){var keep=h.filters.location;sel.innerHTML='<option value="">Todas</option>'+options(state.locations,'name');sel.value=keep||'';}
    if(more)more.innerHTML='';
    if(h.error){summary.textContent='';host.innerHTML='<div class="inventory-empty" data-state="error" role="alert"><strong>No pudimos consultar el historial</strong><p>'+esc(h.error)+' No significa que no haya movimientos.</p><button type="button" class="btn btn-secondary" data-history-retry>Reintentar</button></div>';host.querySelector('[data-history-retry]').onclick=function(){loadHistory(true);};return;}
    if(!h.loaded){summary.textContent='';host.innerHTML=h.loading?sk('list',{count:4,label:'Cargando movimientos'}):'';return;}
    var rows=h.rows;
    summary.textContent=rows.length?('Mostrando '+rows.length+' de '+h.total+(h.total===1?' movimiento':' movimientos')+(historyActive()?' con estos filtros':'')+(h.legacy?'. Vista limitada a los últimos 100; actualiza el servidor para buscar en todo el historial.':'')):'';
    host.innerHTML=rows.length?rows.map(function(m){var src=by(state.locations,m.source_location_id),dst=by(state.locations,m.destination_location_id),reversed=!!m.reversed;return '<article class="inventory-movement"><div class="inventory-movement-icon" data-type="'+m.movement_type+'">'+(m.movement_type==='transfer'?'↔':m.destination_location_id?'+':'−')+'</div><div><span>'+esc(TYPES[m.movement_type]||m.movement_type)+(reversed?' · <em class="inventory-corrected">Corregido</em>':'')+'</span><strong>'+(m.lines||[]).map(function(l){return fmt(l.quantity)+' '+esc(l.unit||'')+' '+esc(l.item_name||'Insumo')+(l.lot_code?' · lote '+esc(l.lot_code):'')+(l.serial_number?' · serie '+esc(l.serial_number):'');}).join(' · ')+'</strong><small>'+date(m.occurred_at)+' · '+esc(src?src.name:'Origen externo')+(dst?' → '+esc(dst.name):'')+(m.patient_id?' · '+esc(patientName(m.patient_id)):'')+'</small><p>'+esc(m.reason)+'</p></div>'+(state.canAdjust&&!reversed&&m.movement_type!=='reversal'?'<button data-reverse="'+m.id+'">Corregir</button>':'')+'</article>';}).join('')
      :(h.loading?sk('list',{count:3,label:'Buscando movimientos'}):(historyActive()?'<div class="inventory-empty" data-state="filtered"><strong>Ningún movimiento coincide</strong><p>Prueba otra búsqueda o ajusta las fechas.</p><button type="button" class="btn btn-secondary" data-history-clear>Limpiar filtros</button></div>':'<div class="inventory-empty"><strong>Aún no hay movimientos</strong><p>Las recepciones, consumos, traslados y mermas aparecerán aquí.</p></div>'));
    host.querySelectorAll('[data-reverse]').forEach(function(b){b.onclick=function(){reverseMovement(b.dataset.reverse);};});
    var clr=host.querySelector('[data-history-clear]');if(clr)clr.onclick=clearHistoryFilters;
    if(more&&!h.legacy&&rows.length<h.total)more.innerHTML='<button type="button" class="btn btn-secondary" data-history-more'+(h.loading?' disabled':'')+'>Mostrar '+Math.min(h.limit,h.total-rows.length)+' más</button>';
    var mb=more&&more.querySelector('[data-history-more]');if(mb)mb.onclick=function(){loadHistory(false);};
  }
  function clearHistoryFilters(){state.history.filters=Object.assign({},HISTORY_BLANK);['q','type','location','from','to'].forEach(function(k){var n=document.getElementById('inventory-history-'+(k==='q'?'q':k));if(n)n.value='';});loadHistory(true);}
  function bindHistoryFilters(){var timer=null;function read(){var f=state.history.filters;f.q=document.getElementById('inventory-history-q').value.trim();f.type=document.getElementById('inventory-history-type').value;f.location=document.getElementById('inventory-history-location').value;f.from=document.getElementById('inventory-history-from').value;f.to=document.getElementById('inventory-history-to').value;}
    document.getElementById('inventory-history-q').oninput=function(){clearTimeout(timer);timer=setTimeout(function(){read();loadHistory(true);},300);};
    ['type','location','from','to'].forEach(function(k){document.getElementById('inventory-history-'+k).onchange=function(){read();loadHistory(true);};});
    document.getElementById('inventory-history-clear').onclick=clearHistoryFilters;}
  function orderStatus(s){return {ordered:'Por recibir',partially_received:'Recepción parcial',received:'Recibido',cancelled:'Cancelado'}[s]||s;}
  function renderOrders(){if(window.SmylInventoryProcurement)return window.SmylInventoryProcurement.renderOrders();var h=document.getElementById('inventory-orders');h.innerHTML=state.orders.length?state.orders.map(function(o){var sup=by(state.suppliers,o.supplier_id),loc=by(state.locations,o.destination_location_id),lines=state.orderLines.filter(function(l){return l.purchase_order_id===o.id;}),total=lines.reduce(function(a,l){return a+Number(l.ordered_quantity)*Number(l.unit_cost||0);},0),ordered=lines.reduce(function(a,l){return a+Number(l.ordered_quantity||0);},0),received=lines.reduce(function(a,l){return a+Number(l.received_quantity||0);},0),progress=ordered?Math.min(100,Math.round(received/ordered*100)):0,open=o.status==='ordered'||o.status==='partially_received';return '<article class="inventory-order"><div class="inventory-order-main"><span class="inventory-badge" data-status="'+o.status+'">'+orderStatus(o.status)+'</span><h3>'+esc(o.reference||'Pedido '+o.id.slice(0,8))+'</h3><p>'+esc(sup?sup.name:'Proveedor')+' · '+esc(loc?loc.name:'Destino')+'</p><small>'+lines.length+' insumos · '+money(total)+(o.expected_on?' · Esperado '+date(o.expected_on):'')+'</small><div class="inventory-order-progress"><div><span style="width:'+progress+'%"></span></div><small>'+fmt(received)+' de '+fmt(ordered)+' unidades recibidas · '+progress+'%</small></div></div><div>'+(state.canPurchase&&open?'<button class="btn btn-primary" data-receive="'+o.id+'">Recibir</button>':'')+(state.canPurchase&&open?'<button data-send-order="'+o.id+'">Enviar al proveedor</button>':'')+(state.canPurchase&&o.status==='ordered'?'<button data-cancel-order="'+o.id+'">Cancelar</button>':'')+'</div></article>';}).join(''):'<div class="inventory-empty"><strong>No hay pedidos</strong><p>Crea una orden para registrar la compra antes de recibir lotes.</p></div>';h.querySelectorAll('[data-receive]').forEach(function(b){b.onclick=function(){openReceive(by(state.orders,b.dataset.receive));};});h.querySelectorAll('[data-send-order]').forEach(function(b){b.onclick=function(){openSendOrder(by(state.orders,b.dataset.sendOrder));};});h.querySelectorAll('[data-cancel-order]').forEach(function(b){b.onclick=function(){cancelOrder(by(state.orders,b.dataset.cancelOrder));};});}
  function renderKits(){
    var host=document.getElementById('inventory-kits');
    if(!host)return;
    var groups=state.services.filter(function(service){return service.active!==false;}).map(function(service){
      return {service:service,lines:state.serviceMaterials.filter(function(line){return line.service_id===service.id;})};
    }).filter(function(group){return group.lines.length;});
    host.innerHTML=groups.length?groups.map(function(group){
      return '<article class="inventory-kit"><div><span>TRATAMIENTO</span><strong>'+esc(group.service.name)+'</strong><small>'+group.lines.length+(group.lines.length===1?' material configurado':' materiales configurados')+'</small></div><div class="inventory-kit-materials">'+group.lines.map(function(line){var item=by(state.items,line.item_id);return '<div class="inventory-kit-material"><span>'+fmt(line.expected_quantity)+' '+esc(item?item.unit:'')+' · '+esc(item?item.name:'Insumo')+'</span>'+(state.canManage?'<button type="button" aria-label="Retirar '+esc(item?item.name:'material')+'" data-remove-kit="'+group.service.id+'" data-item="'+line.item_id+'" data-item-name="'+esc(item?item.name:'material')+'">×</button>':'')+'</div>';}).join('')+'</div></article>';
    }).join(''):'<div class="inventory-empty"><strong>Aún no hay kits por tratamiento</strong><p>Configura los materiales habituales y SMYL los propondrá al registrar una atención.</p></div>';
    host.querySelectorAll('[data-remove-kit]').forEach(function(button){button.onclick=function(){removeServiceMaterial(button.dataset.removeKit,button.dataset.item,button.dataset.itemName);};});
  }
  async function removeServiceMaterial(serviceId,itemId,itemName){
    if(!await confirmAction({title:'¿Retirar '+itemName+' de este kit?',text:'Los consumos ya registrados no cambiarán.',confirm:'Retirar del kit',danger:true}))return;
    try{await rpc('smyl_remove_service_material',{p_service_id:serviceId,p_item_id:itemId});await reload('Material retirado del kit con registro de auditoría.');}catch(err){notify(error(err),'error');}
  }
  // Costo por unidad (IVA incluido): promedio de las compras recibidas; sin compras, el costo de referencia del insumo.
  function purchaseCosts(){
    var totals={};
    state.orderLines.forEach(function(line){var quantity=Number(line.received_quantity||0),cost=line.unit_cost==null?null:Number(line.unit_cost);if(quantity<=0||cost==null)return;var entry=totals[line.item_id]||(totals[line.item_id]={quantity:0,value:0});entry.quantity+=quantity;entry.value+=quantity*cost;});
    return Object.keys(totals).reduce(function(index,itemId){var entry=totals[itemId];index[itemId]=entry.quantity?entry.value/entry.quantity:null;return index;},{});
  }
  function referenceCosts(){
    var index=purchaseCosts();
    state.items.forEach(function(item){if(index[item.id]==null&&item.reference_cost!=null)index[item.id]=Number(item.reference_cost);});
    return index;
  }
  function invNum(v){var t=String(v==null?'':v).replace(/[$\s,]/g,'');if(t==='')return null;var n=Number(t);return Number.isFinite(n)?n:NaN;}
  function invRound(n){return Math.round(n*10000)/10000;}
  function invUnitCost(packCost,packQty){return packQty>0&&packCost!=null&&Number.isFinite(packCost)?invRound(packCost/packQty):null;}
  function invPackCost(unitCost,packQty){return packQty>0&&unitCost!=null&&Number.isFinite(unitCost)?invRound(unitCost*packQty):null;}
  // Valor en existencia: existencia × costo por unidad. Los insumos con existencia y sin costo se cuentan aparte, no se valoran en cero.
  function stockValue(rows,costs){var total=0,missing={};(rows||[]).forEach(function(x){var q=Number(x.on_hand||0);if(q<=0)return;var c=costs[x.item_id];if(c==null)missing[x.item_id]=1;else total+=q*c;});return {total:total,missing:Object.keys(missing).length};}
  // Consumo por profesional y por tratamiento (filas de smyl_inventory_consumption_report + totales de registros).
  function usageSummary(rows,totals){
    var byPro={},bySvc={},all={cost:0,uncosted:0};
    (rows||[]).forEach(function(r){var cost=Number(r.cost||0),qty=Number(r.quantity||0),unc=Number(r.uncosted_quantity||0),pk=r.professional_id||'none',sk=r.service_id||'none';
      var p=byPro[pk]||(byPro[pk]={id:r.professional_id||null,name:r.professional_name||'Sin profesional',cost:0,uncosted:0,movements:0,items:[]});
      p.cost+=cost;p.uncosted+=unc;p.items.push({name:r.item_name,unit:r.unit,quantity:qty,cost:cost,uncosted:unc});
      var v=bySvc[sk]||(bySvc[sk]={id:r.service_id||null,name:r.service_name||'Sin tratamiento',cost:0,uncosted:0,movements:0});
      v.cost+=cost;v.uncosted+=unc;all.cost+=cost;all.uncosted+=unc;});
    (totals||[]).forEach(function(t){var m=Number(t.movements||0),p=byPro[t.professional_id||'none'],v=bySvc[t.service_id||'none'];if(p)p.movements+=m;if(v)v.movements+=m;});
    function sorted(map){return Object.keys(map).map(function(k){return map[k];}).sort(function(a,b){return b.cost-a.cost||b.movements-a.movements;});}
    var professionals=sorted(byPro);professionals.forEach(function(p){p.items.sort(function(a,b){return b.cost-a.cost||b.quantity-a.quantity;});});
    return {professionals:professionals,services:sorted(bySvc),total:all};
  }
  function usagePeriod(kind,now){
    now=now||new Date();function iso(d){return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0');}
    var end=new Date(now.getFullYear(),now.getMonth(),now.getDate()),start;
    if(kind==='month'){start=new Date(now.getFullYear(),now.getMonth(),1);}
    else if(kind==='lastMonth'){start=new Date(now.getFullYear(),now.getMonth()-1,1);end=new Date(now.getFullYear(),now.getMonth(),0);}
    else{var days=kind==='90'?89:29;start=new Date(end);start.setDate(start.getDate()-days);}
    return {from:iso(start),to:iso(end),key:kind+':'+iso(start)+':'+iso(end)};
  }
  function myProfessionalId(){var p=state.professionals.find(function(x){return x.user_id&&x.user_id===state.actor;});return p?p.id:'';}
  function kitCost(serviceId,costs){
    var lines=state.serviceMaterials.filter(function(line){return line.service_id===serviceId;}),known=0,missing=[];
    lines.forEach(function(line){var cost=costs[line.item_id],item=by(state.items,line.item_id);if(cost==null)missing.push(item?item.name:'Insumo');else known+=Number(line.expected_quantity)*cost;});
    return {lines:lines,known:known,missing:missing,complete:!!lines.length&&!missing.length};
  }
  function movementReference(movement,costs){
    var lines=state.movementLines.filter(function(line){return line.movement_id===movement.id;}),known=0,missing=[],frozen=0;
    lines.forEach(function(line){var cost=line.unit_cost==null?costs[line.item_id]:Number(line.unit_cost),item=by(state.items,line.item_id);if(cost==null)missing.push(item?item.name:'Insumo');else{known+=Number(line.quantity)*cost;if(line.unit_cost!=null)frozen++;}});
    return {known:known,missing:missing,complete:!!lines.length&&!missing.length,frozen:!!lines.length&&frozen===lines.length,lines:lines};
  }
  function renderCosts(){
    var host=document.getElementById('inventory-costs');if(!host)return;
    const value=stockValue(state.snapshot,referenceCosts());
    document.getElementById('inventory-stock-value').innerHTML='<div class="inventory-valuation"><div><span>Valor en existencia</span><strong>'+money(value.total)+'</strong></div><small>IVA incluido'+(value.missing?' · '+value.missing+' sin costo registrado':'')+'</small></div>';
    var costs=referenceCosts(),activeItems=state.items.filter(function(item){return item.active;}),priced=activeItems.filter(function(item){return costs[item.id]!=null;}).length,kits=state.services.filter(function(service){return state.serviceMaterials.some(function(line){return line.service_id===service.id;});}),consumptions=state.movements.filter(function(movement){return movement.movement_type==='consumption'&&!state.movements.some(function(row){return row.reversal_of===movement.id;});}),wastes=state.movements.filter(function(movement){return movement.movement_type==='waste'&&!state.movements.some(function(row){return row.reversal_of===movement.id;});}),wasteValue=wastes.reduce(function(total,movement){return total+movementReference(movement,costs).known;},0);
    host.innerHTML='<section class="inventory-cost-intro"><div><span>LECTURA OPERATIVA</span><h2>Costos y uso de materiales</h2><p>Las salidas nuevas conservan el costo confirmado por el servidor; los registros anteriores usan una referencia visible cuando existe.</p></div><span class="inventory-cost-label">COSTO DE MATERIAL, NO UTILIDAD</span></section><section class="inventory-cost-metrics"><article><span>Cobertura de costos</span><strong>'+priced+' de '+activeItems.length+'</strong><small>insumos con costo (compra o referencia)</small></article><article><span>Kits configurados</span><strong>'+kits.length+'</strong><small>tratamientos con materiales previstos</small></article><article><span>Consumos visibles</span><strong>'+consumptions.length+'</strong><small>entre los últimos movimientos cargados</small></article><article><span>Valor de merma</span><strong>'+money(wasteValue)+'</strong><small>con costo congelado o referencia disponible</small></article></section><div class="inventory-cost-grid">'+(kits.length?kits.map(function(service){var kit=kitCost(service.id,costs),observed=consumptions.filter(function(movement){var appointment=by(state.appointments,movement.appointment_id);return appointment&&appointment.service_id===service.id;}),values=observed.map(function(movement){return movementReference(movement,costs);}),completeValues=values.filter(function(value){return value.complete;}),frozenValues=completeValues.filter(function(value){return value.frozen;}),average=completeValues.length?completeValues.reduce(function(total,value){return total+value.known;},0)/completeValues.length:null,price=service.reference_price==null?null:Number(service.reference_price),remainder=kit.complete&&price!=null?price-kit.known:null;return '<article class="inventory-cost-card" data-complete="'+String(kit.complete)+'"><header><div><span>TRATAMIENTO</span><h3>'+esc(service.name)+'</h3></div><span>'+kit.lines.length+(kit.lines.length===1?' material':' materiales')+'</span></header><div class="inventory-cost-values"><div><span>Kit de referencia</span><strong>'+(kit.lines.length?(kit.complete?money(kit.known):money(kit.known)+' parcial'):'—')+'</strong></div><div><span>Precio de referencia</span><strong>'+(price==null?'Sin definir':money(price))+'</strong></div><div><span>Uso observado</span><strong>'+(average==null?'Sin costo completo':money(average)+' prom.')+'</strong></div></div>'+(remainder==null?'':'<div class="inventory-cost-remainder"><span>Resto antes de honorarios, laboratorio, impuestos y otros gastos</span><strong>'+money(remainder)+'</strong></div>')+'<footer><div>'+(kit.missing.length?'<strong>Falta precio en '+kit.missing.length+(kit.missing.length===1?' material':' materiales')+'</strong><small>'+esc(kit.missing.join(' · '))+'</small>':'<strong>Kit con costo de referencia completo</strong><small>'+frozenValues.length+' de '+observed.length+' atenciones con costo histórico congelado</small>')+'</div><button type="button" data-open-kit="'+service.id+'">Ver kit</button></footer></article>';}).join(''):'<div class="inventory-empty inventory-cost-empty"><strong>Configura el primer kit</strong><p>Después de asociar materiales a un tratamiento, SMYL mostrará su costo de referencia aquí.</p></div>')+'</div><aside class="inventory-cost-boundary"><strong>Lectura transparente</strong><span>Los consumos nuevos usan el costo congelado al confirmarse. Los anteriores no se reescriben: cuando no tienen costo histórico, se muestran con la referencia actual de compras recibidas.</span></aside>';
    host.querySelectorAll('[data-open-kit]').forEach(function(button){button.onclick=function(){selectSection('catalog');var kitsButton=document.querySelector('[data-catalog="kits"]');if(kitsButton)kitsButton.click();var kitHost=document.getElementById('inventory-kits');if(kitHost)kitHost.scrollIntoView({behavior:'smooth',block:'start'});};});
  }
  function openServiceMaterial(){if(window.SmylInventoryProcurement)return window.SmylInventoryProcurement.openKit(arguments[0]);
    var activeServices=state.services.filter(function(x){return x.active!==false;}),activeItems=state.items.filter(function(x){return x.active;});
    if(!activeServices.length){notify('Primero agrega un tratamiento activo en Catálogo de servicios.','error');return;}
    if(!activeItems.length){notify('Primero agrega al menos un insumo al inventario.','error');return;}
    var d=dialog('<form><h2>Agregar material a un tratamiento</h2><p>SMYL lo propondrá automáticamente al registrar el material utilizado en una cita.</p><div class="inventory-form-grid"><label>Tratamiento<select name="service" required><option value="">Selecciona</option>'+options(activeServices,'name')+'</select></label><label>Insumo<select name="item" required><option value="">Selecciona</option>'+options(activeItems,'name')+'</select></label><label>Cantidad habitual<input name="quantity" type="number" min="0.001" step="0.001" required placeholder="1"></label><div class="inventory-kit-note wide"><strong>Configuración segura</strong><span>Puedes agregar, ajustar o retirar materiales. Cada retiro requiere permiso y queda registrado en auditoría.</span></div></div><div class="inventory-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary">Guardar en kit</button></div></form>');
    d.querySelector('form').onsubmit=async function(e){
      e.preventDefault();
      var f=new FormData(e.currentTarget),row={tenant_id:state.tenant,service_id:f.get('service'),item_id:f.get('item'),expected_quantity:Number(f.get('quantity')),updated_by:state.actor,updated_at:new Date().toISOString()};
      try{await q(window.sb.from('smyl_service_materials').upsert(row,{onConflict:'tenant_id,service_id,item_id'}));close();await reload('Kit del tratamiento actualizado.');}catch(err){notify(error(err),'error');}
    };
  }
  function renderCatalog(){if(window.SmylInventoryProcurement)return window.SmylInventoryProcurement.renderCatalog();var costsAll=referenceCosts(),items=document.getElementById('inventory-items'),sup=document.getElementById('inventory-suppliers'),loc=document.getElementById('inventory-locations');items.innerHTML=state.items.filter(function(x){return x.active;}).map(function(x){var flags=[x.track_lot?'Lote':'',x.track_expiry?'Caducidad':'',x.track_serial?'Serie':'',x.requires_patient_trace?'Paciente':''].filter(Boolean);var cost=costsAll[x.id],pack=x.package_quantity?x.package_label+' con '+fmt(x.package_quantity):'';return '<article><div><strong>'+esc(x.name)+'</strong><small>'+esc(x.sku)+' · '+esc(x.category)+' · '+esc(x.unit)+'</small><small>'+(cost!=null?money(cost)+' por '+esc(x.unit)+' (IVA incluido)':'Sin costo')+(pack?' · '+esc(pack):'')+'</small></div><span>'+esc(flags.join(' · ')||'Control simple')+'</span>'+(state.canManage?'<button type="button" class="inventory-link" data-edit-item="'+x.id+'">Editar</button>':'')+'</article>';}).join('')||'<div class="inventory-empty">Agrega el primer insumo dental.</div>';items.querySelectorAll('[data-edit-item]').forEach(function(b){b.onclick=function(){openItem(b.dataset.editItem);};});sup.innerHTML=state.suppliers.filter(function(x){return x.active;}).map(function(x){return '<article><div><strong>'+esc(x.name)+'</strong><small>'+esc(x.contact_name||x.email||x.phone||'Sin contacto')+'</small></div></article>';}).join('')||'<div class="inventory-empty">Agrega un proveedor.</div>';loc.innerHTML=state.locations.filter(function(x){return x.active;}).map(function(x){var b=by(state.branches,x.branch_id);return '<article><div><strong>'+esc(x.name)+'</strong><small>'+esc(b?b.name:'Sucursal')+' · '+esc(x.location_type)+'</small></div></article>';}).join('')||'<div class="inventory-empty">Configura una ubicación.</div>';renderKits();}
  // Consumo por profesional y tratamiento (reporte del servidor, sin el tope de los últimos movimientos).
  function renderUsage(){
    var host=document.getElementById('inventory-costs');if(!host||state.tab!=='costs')return;
    var section=document.getElementById('inventory-usage');if(!section){section=el('section','inventory-usage');section.id='inventory-usage';host.append(section);}
    var period=usagePeriod(state.usagePeriod||'30'),cache=state.usage;
    section.innerHTML='<div class="inventory-usage-head"><div><span>CONSUMO REAL</span><h2>Quién usó qué material</h2><p>Consumo clínico confirmado, con el costo con el que salió (IVA incluido). Las correcciones por compensación no se cuentan.</p></div><label>Periodo<select data-usage-period><option value="30">Últimos 30 días</option><option value="month">Este mes</option><option value="lastMonth">Mes anterior</option><option value="90">Últimos 90 días</option></select></label></div><div data-usage-body></div>';
    var sel=section.querySelector('[data-usage-period]');sel.value=state.usagePeriod||'30';sel.onchange=function(){state.usagePeriod=sel.value;state.usage=null;renderUsage();};
    var body=section.querySelector('[data-usage-body]');
    if(!cache||cache.key!==period.key){body.innerHTML=sk('table',{rows:4,cols:4,label:'Consultando consumo'});loadUsage(period);return;}
    if(cache.error){body.innerHTML='<div class="inventory-empty"><strong>No se pudo cargar el reporte</strong><p>'+esc(cache.error)+'</p></div>';return;}
    var sum=usageSummary(cache.rows,cache.totals);
    if(!sum.professionals.length){body.innerHTML='<div class="inventory-empty"><strong>Sin consumo en este periodo</strong><p>Cuando se registre material utilizado en una atención, aparecerá aquí por profesional.</p></div>';return;}
    var costs=referenceCosts();
    body.innerHTML='<div class="inventory-usage-total"><strong>'+money(sum.total.cost)+'</strong><span>costo de material consumido'+(sum.total.uncosted>0?' · hay '+fmt(sum.total.uncosted)+' unidades sin costo que no suman':'')+'</span></div>'
      +'<div class="inventory-usage-grid"><section><h3>Por profesional</h3>'+sum.professionals.map(function(p){return '<details class="inventory-usage-row"><summary><span><strong>'+esc(p.name)+'</strong><small>'+p.movements+(p.movements===1?' registro':' registros')+(p.uncosted>0?' · '+fmt(p.uncosted)+' unid. sin costo':'')+'</small></span><b>'+money(p.cost)+'</b></summary><ul>'+p.items.slice(0,8).map(function(i){return '<li><span>'+fmt(i.quantity)+' '+esc(i.unit)+' · '+esc(i.name)+'</span><b>'+(i.uncosted>=i.quantity?'Sin costo':money(i.cost))+'</b></li>';}).join('')+(p.items.length>8?'<li><span>y '+(p.items.length-8)+' insumos más</span></li>':'')+'</ul></details>';}).join('')+'</section>'
      +'<section><h3>Por tratamiento</h3>'+sum.services.map(function(v){var avg=v.movements?v.cost/v.movements:null,kit=v.id?kitCost(v.id,costs):null,note='';if(avg!=null&&kit&&kit.complete&&kit.known>0){var diff=Math.round((avg-kit.known)/kit.known*100);note=' · kit previsto '+money(kit.known)+(Math.abs(diff)>=10?' ('+(diff>0?'+':'')+diff+'%)':'');}return '<article class="inventory-usage-row"><span><strong>'+esc(v.name)+'</strong><small>'+v.movements+(v.movements===1?' registro':' registros')+(avg!=null?' · '+money(avg)+' por registro':'')+note+'</small></span><b>'+money(v.cost)+'</b></article>';}).join('')+'</section></div>';
  }
  async function loadUsage(period){
    var key=period.key;
    try{
      var out=await Promise.all([rpc('smyl_inventory_consumption_report',{p_from:period.from,p_to:period.to}),rpc('smyl_inventory_consumption_totals',{p_from:period.from,p_to:period.to})]);
      state.usage={key:key,rows:out[0]||[],totals:out[1]||[],error:''};
    }catch(err){state.usage={key:key,rows:[],totals:[],error:error(err)};}
    if(state.tab==='costs'&&usagePeriod(state.usagePeriod||'30').key===key)renderUsage();
  }
  function render(){
    renderStock(); renderMovements(); renderOrders(); renderCatalog(); renderCosts(); renderUsage();
    const secondary = ['catalog','costs'].includes(state.tab);
    document.querySelectorAll('[data-inventory-tab]').forEach(b=>{
      const active=b.dataset.inventoryTab === (secondary ? 'stock' : state.tab);
      b.setAttribute('aria-selected',String(active)); b.tabIndex=active?0:-1;
    });
    document.querySelectorAll('[data-inventory-panel]').forEach(p=>p.hidden=p.dataset.inventoryPanel!==state.tab);
    document.querySelectorAll('[data-admin-only]').forEach(b=>{b.hidden=!state.canManage;});
    ['inventory-add-item','inventory-import','inventory-add-supplier','inventory-add-location','inventory-add-kit'].forEach(id=>{
      const button=document.getElementById(id); if(button) button.hidden=!state.canManage;
    });
    document.getElementById('inventory-new-movement').hidden=!(state.canAdjust || state.canManage);
    document.getElementById('inventory-use-material').hidden=!state.canConsume;
    document.getElementById('inventory-new-order').hidden=!state.canPurchase;
    const count=document.getElementById('inventory-count'); count.hidden=!state.canAdjust; count.onclick=openCount; const quick=document.getElementById('inventory-quick-count'); if(quick){quick.hidden=!state.canAdjust||!window.SmylInventorySimple; quick.onclick=openQuickCount;}
    if(window.SmylInventoryRouting) window.SmylInventoryRouting.renderActions();
  }
  function sk(k,o){return window.SmylSkeleton?window.SmylSkeleton.html(k,o):'<p>'+((o&&o.label)||'Cargando…')+'</p>';}
  function loadingSkeleton(on){if(on&&state.loaded)return;var map={'inventory-alerts':['kpis',{count:3,label:'Cargando inventario'}],'inventory-stock':['table',{rows:6,cols:5,label:'Cargando existencias'}],'inventory-movements':['list',{rows:5,action:true,label:'Cargando movimientos'}],'inventory-orders':['list',{rows:4,action:true,label:'Cargando compras'}],'inventory-items':['list',{rows:4,label:'Cargando insumos'}],'inventory-suppliers':['list',{rows:3,label:'Cargando proveedores'}],'inventory-locations':['list',{rows:3,label:'Cargando ubicaciones'}]};Object.keys(map).forEach(function(id){var h=document.getElementById(id);if(h)h.innerHTML=on?sk(map[id][0],map[id][1]):'';});}
  async function load(force){
    if(!window.tenantId||state.loading||(state.loaded&&state.tenant===window.tenantId&&!force))return;
    state.loading=true;state.loadError='';state.tenant=window.tenantId;var page=document.getElementById('p-inventario');if(page)page.setAttribute('aria-busy','true');loadingSkeleton(true);
    try{
      var a=await window.sb.auth.getUser();state.actor=a.data&&a.data.user&&a.data.user.id;
      var access=await Promise.all([q(window.sb.from('smyl_role_permissions').select('role_id,permission_key').eq('tenant_id',state.tenant)),q(window.sb.from('smyl_member_roles').select('user_id,role_id').eq('tenant_id',state.tenant))]);
      state.rolePermissions=access[0]||[];state.memberRoles=access[1]||[];capabilities();
      if(!state.canRead){document.getElementById('p-inventario').innerHTML='<div class="inventory-restricted"><strong>Inventario restringido</strong><p>Solicita el permiso de inventario para consultar existencias y compras.</p></div>';return;}
      var rows=await Promise.all([
        q(window.sb.from('smyl_branches').select('id,name,active').eq('tenant_id',state.tenant).eq('active',true)),
        q(window.sb.from('smyl_rooms').select('id,branch_id,name,active').eq('tenant_id',state.tenant).eq('active',true)),
        readInventoryRows(()=>window.sb.from('smyl_inventory_locations').select('*').eq('tenant_id',state.tenant),['name','id']),
        readInventoryRows(()=>window.sb.from('smyl_inventory_items').select('*').eq('tenant_id',state.tenant),['name','id']),
        readInventoryRows(()=>window.sb.from('smyl_inventory_suppliers').select('*').eq('tenant_id',state.tenant),['name','id']),
        q(window.sb.from('smyl_inventory_reorder_levels').select('*').eq('tenant_id',state.tenant)),
        q(window.sb.from('smyl_purchase_orders').select('*').eq('tenant_id',state.tenant).order('ordered_at',{ascending:false}).limit(100)),
        Promise.resolve([]),
        q(window.sb.from('smyl_inventory_movements').select('*').eq('tenant_id',state.tenant).order('occurred_at',{ascending:false}).limit(100)),
        Promise.resolve([]),
        Promise.resolve([]),
        q(window.sb.from('smyl_appointments').select('id,patient_id,professional_id,service_id,starts_at,status').eq('tenant_id',state.tenant).in('status',['in_progress','completed']).order('starts_at',{ascending:false}).limit(100)),
        q(window.sb.from('smyl_professionals').select('id,display_name,user_id').eq('tenant_id',state.tenant).eq('active',true)),
        q(window.sb.from('smyl_services').select('id,name,active,reference_price').eq('tenant_id',state.tenant).order('name')),
        q(window.sb.from('smyl_service_materials').select('service_id,item_id,expected_quantity').eq('tenant_id',state.tenant)),
        readInventoryRows(()=>window.sb.rpc('smyl_inventory_snapshot',{p_location_id:null}),['location_id','item_id']),
        readInventoryRows(()=>window.sb.rpc('smyl_inventory_lot_stock',{p_location_id:null}),['location_id','item_id','lot_id'])
      ]);
      ['branches','rooms','locations','items','suppliers','reorders','orders','orderLines','movements','movementLines','patients','appointments','professionals','services','serviceMaterials','snapshot','lots'].forEach(function(k,i){state[k]=rows[i]||[];});
      var details=await Promise.all([state.orders.length?q(window.sb.from('smyl_purchase_order_lines').select('*').eq('tenant_id',state.tenant).in('purchase_order_id',state.orders.map(function(x){return x.id;}))):Promise.resolve([]),state.movements.length?q(window.sb.from('smyl_inventory_movement_lines').select('*').eq('tenant_id',state.tenant).in('movement_id',state.movements.map(function(x){return x.id;}))):Promise.resolve([])]);
      state.orderLines=details[0]||[];state.movementLines=details[1]||[];try{state.lastMoves=await rpc('smyl_inventory_last_movements',{p_location_id:null})||[];}catch(e){state.lastMoves=[];}await ensurePatients();await loadPendingMaterial();
      if(!state.locations.some(function(l){return l.id===state.location&&l.active;}))state.location='';
      if(window.SmylInventoryProcurement)await window.SmylInventoryProcurement.load();state.loaded=true;render();notify('');loadHistory(true);warmForecast();renderWeekly();
    }catch(e){loadingSkeleton(false);state.loadError=error(e);if(!state.loaded)renderLoadError(state.loadError);notify('No se pudo cargar inventario: '+error(e),'error');}finally{state.loading=false;var page=document.getElementById('p-inventario');if(page)page.setAttribute('aria-busy','false');}
  }
  async function reload(message){state.loaded=false;await load(true);if(message)notify(message,'success');}
  // Insumo (alta y edición): costo con IVA incluido, presentación de compra, proveedor habitual, mínimos y existencia inicial.
  // «Cómo se usa» (usage_mode) existe solo si se aplicó la migración 20270203120000; sin ella se conserva el formulario de siempre.
  function ensureUsageMode(){
    if(state.usageModeReady!=null)return Promise.resolve(state.usageModeReady);
    if(state.items.length){state.usageModeReady=state.items.some(function(x){return Object.prototype.hasOwnProperty.call(x,'usage_mode');});return Promise.resolve(state.usageModeReady);}
    return Promise.resolve(window.sb.from('smyl_inventory_items').select('usage_mode').limit(1)).then(function(r){state.usageModeReady=!(r&&r.error);return state.usageModeReady;},function(){state.usageModeReady=false;return false;});
  }
  function openItem(editId){
    if(typeof editId==='string'||!window.SmylInventorySimple)return openItemForm(editId,false);
    return ensureUsageMode().then(function(ready){return openItemForm(editId,ready);});
  }
  // ── Cuándo se acaba y cuánto rinde un envase (se calcula con los «Se terminó» ya registrados; no se captura nada más) ──
  async function loadFinishEvents(force){
    var S=window.SmylInventorySimple;if(!S)return [];
    var cache=state.finishEvents;if(!force&&cache&&cache.tenant===state.tenant&&Date.now()-cache.at<300000)return cache.events;
    var from=new Date(Date.now()-S.FORECAST_DAYS*86400000).toISOString(),rows=[],offset=0;
    try{
      for(var i=0;i<3;i+=1){
        var page=await rpc('smyl_inventory_movements_page',{p_search:S.FINISH_REASON,p_types:['consumption'],p_location_id:null,p_item_id:null,p_patient_id:null,p_from:from,p_to:null,p_limit:100,p_offset:offset})||[];
        rows=rows.concat(page);if(page.length<100)break;offset+=100;
      }
    }catch(e){return cache?cache.events:[];}
    state.finishEvents={tenant:state.tenant,at:Date.now(),events:S.finishEvents(rows)};
    return state.finishEvents.events;
  }
  function forecastOf(item){var S=window.SmylInventorySimple;return S.forecast({events:(state.finishEvents&&state.finishEvents.events)||[],itemId:item.id,stock:S.totalOnHand(state.snapshot,item.id),createdAt:item.created_at});}
  function paintForecast(){
    if(!window.SmylInventorySimple||!state.finishEvents)return;
    document.querySelectorAll('#p-inventario .inventory-forecast').forEach(function(n){n.remove();});
    document.querySelectorAll('#p-inventario [data-product]').forEach(function(b){
      var item=by(state.items,b.dataset.product);if(!item||item.usage_mode!=='container')return;
      var f=forecastOf(item);if(f.state!=='ok'||!f.short)return;
      var small=document.createElement('small');small.className='inventory-forecast';small.textContent=f.text;b.parentNode.append(small);
    });
  }
  async function warmForecast(){
    if(!window.SmylInventorySimple||!state.items.some(function(i){return i.usage_mode==='container';}))return;
    try{await loadFinishEvents(false);paintForecast();}catch(e){}
  }
  async function usesSince(itemId,sinceMs){
    var services=Array.from(new Set((state.serviceMaterials||[]).filter(function(x){return x.item_id===itemId;}).map(function(x){return x.service_id;})));
    if(!services.length)return null;
    try{var r=await window.sb.from('smyl_appointments').select('id',{count:'exact',head:true}).eq('tenant_id',state.tenant).eq('status','completed').gte('starts_at',new Date(sinceMs).toISOString()).in('service_id',services);return r&&!r.error?(r.count||0):null;}catch(e){return null;}
  }
  async function forecastFor(itemId){
    var S=window.SmylInventorySimple,item=by(state.items,itemId);
    if(!S||!item||item.usage_mode!=='container')return null;
    await loadFinishEvents(false);
    var f=forecastOf(item),out={forecast:f,yield:null};
    if(f.state==='ok'||f.state==='few'){
      var since=Math.max(Date.now()-S.FORECAST_DAYS*86400000,Date.parse(item.created_at||'')||0),uses=await usesSince(itemId,since);
      if(uses!=null)out.yield=S.yieldPerContainer(uses,f.containers);
    }
    return out;
  }
  // «Se terminó» / «Ya no hay más»: dos toques en lugar de capturar cantidades. Usan el mismo registro de movimientos (y sus permisos en el servidor):
  // «Se terminó» es un consumo de un envase sin paciente (permiso de consumo); «Ya no hay más» deja en cero con un ajuste de salida (permiso de ajustar).
  function remainingAfter(itemId){var rows=state.snapshot.filter(function(r){return r.item_id===itemId;});return {total:window.SmylInventorySimple.totalOnHand(state.snapshot,itemId),below:rows.some(function(r){return r.below_minimum;})};}
  async function finishOne(itemId){
    var S=window.SmylInventorySimple,item=by(state.items,itemId);
    if(!item)throw new Error('El producto ya no existe.');
    if(!state.canConsume)throw new Error('Tu rol puede consultar inventario, pero no registrar consumos.');
    var row=S.pickStockRow(state.snapshot,itemId);
    if(!row)throw new Error('No hay existencia registrada de este producto. Si ya no hay, usa «Ya no hay más».');
    var lot=item.track_lot?S.pickLot(state.lots,itemId,row.location_id,1):null;
    if(item.track_lot&&!lot)throw new Error('No hay un lote vigente con existencia. Regístralo desde Movimientos.');
    state.finishEvents=null;
    await postMovement(newScope('finish'),{p_movement_type:'consumption',p_source_location_id:row.location_id,p_destination_location_id:null,p_patient_id:null,p_appointment_id:null,p_professional_id:myProfessionalId()||null,p_reason:S.FINISH_REASON,p_lines:[{item_id:itemId,lot_id:lot?lot.lot_id:null,quantity:1,unit_cost:null}]});
    await reload();
    var after=remainingAfter(itemId),text=S.quedanText(after.total,item.usage_mode);
    var message='Listo: se descontó un envase. '+text+'.'+(after.below?' Ya está por debajo del aviso: conviene pedirlo.':'');
    notify(message,'success');
    return {message:message,remaining:after.total,below:after.below};
  }
  async function depletedItem(itemId){
    var S=window.SmylInventorySimple,item=by(state.items,itemId);
    if(!item)throw new Error('El producto ya no existe.');
    var rows=state.snapshot.filter(function(r){return r.item_id===itemId&&Number(r.on_hand)>0;}),total=S.totalOnHand(state.snapshot,itemId);
    if(total>0){
      if(!state.canAdjust)throw new Error('Hay '+fmt(total)+' registrados. Pide a quien administra el inventario que lo corrija con un conteo.');
      for(var i=0;i<rows.length;i+=1){
        var lines=S.zeroLines(item,rows[i],state.lots);if(!lines.length)continue;
        await postMovement(newScope('depleted'),{p_movement_type:'adjustment_out',p_source_location_id:rows[i].location_id,p_destination_location_id:null,p_patient_id:null,p_appointment_id:null,p_professional_id:null,p_reason:S.DEPLETED_REASON,p_lines:lines});
      }
      await reload();
    }
    var message='Anotado: '+item.name+' ya no hay. '+(reorderMode().canOrder?'Puedes pedirlo ahora.':'Avisa a quien hace los pedidos.');
    notify(message,'success');
    return {message:message,remaining:0,below:true};
  }
  function proposeOrder(itemId){
    var S=window.SmylInventorySimple,rows=state.snapshot.filter(function(r){return r.item_id===itemId;}),row=rows.filter(function(r){return r.below_minimum;})[0]||rows[0],
      loc=(row&&row.location_id)||state.location||((state.locations.filter(function(x){return x.active;})[0]||{}).id)||'';
    var qty=row?(suggestedPurchase(row)||reorderTarget(row)||1):1;
    if(typeof window.ir==='function')window.ir('inventario');
    setTimeout(function(){openOrder({supplier:usualSupplier(itemId),destination:loc,lines:[{item_id:itemId,quantity:qty}]});},0);
  }
  async function openRanOutFlow(){
    if(!window.SmylInventorySimple)return false;
    await load(false);
    var tries=0;while((state.loading||!state.loaded)&&tries++<120)await new Promise(function(r){setTimeout(r,50);});
    if(!state.loaded){notify('No fue posible preparar el inventario. Inténtalo de nuevo.','error');return false;}
    if(!state.canConsume){notify('Tu rol puede consultar inventario, pero no registrar consumos.','error');return false;}
    window.SmylInventorySimple.openRanOut({state:state,notify:notify,error:error,finish:finishOne,depleted:depletedItem,order:proposeOrder,canOrder:function(){return reorderMode().canOrder;}});
    return true;
  }
  function openStarter(){
    if(!window.SmylInventorySimple||!state.canManage)return;
    return ensureUsageMode().then(function(ready){
      if(!ready){notify('Actualiza el inventario antes de cargar los productos típicos.','error');return;}
      window.SmylInventorySimple.openStarter({state:state,dialog:dialog,close:close,rpc:rpc,reload:reload,notify:notify,error:error,location:function(){return state.location||((state.locations.filter(function(x){return x.active;})[0]||{}).id)||'';}});
    });
  }
  function openItemForm(editId,simple){
    var edit=typeof editId==='string'?by(state.items,editId):null,modeReady=!!simple||(!!edit&&Object.prototype.hasOwnProperty.call(edit,'usage_mode')),sup=state.suppliers.filter(function(x){return x.active;}),locs=state.locations.filter(function(x){return x.active;}),defLoc=state.location||(locs[0]&&locs[0].id)||'';
    var cats=['material','medicamento','implante','instrumental','esterilización','oficina'];
    var d=dialog('<form class="inventory-item-form" novalidate><h2>'+(edit?'Editar insumo':(simple?'Agregar producto':'Nuevo insumo dental'))+'</h2><p>'+(edit?'Cambia el costo, la presentación o el proveedor. Lo que ya se registró conserva el costo con el que salió.':(simple?'Dinos qué es y cómo se usa. Lo demás es opcional y está en «Más opciones».':'Define el costo y cómo se controla este material desde el inicio.'))+'</p><div class="inventory-form-grid">'
      +'<label>SKU<input name="sku" maxlength="60" required placeholder="RES-COMP-A2"'+(edit?' readonly':'')+'></label>'
      +'<label>Nombre<input name="name" maxlength="160" required placeholder="Resina compuesta A2"></label>'
      +'<label>Categoría<select name="category">'+cats.map(function(c){return '<option>'+c+'</option>';}).join('')+'</select></label>'
      +'<label>Unidad de uso<input name="unit" maxlength="30" value="pieza" required'+(edit?' readonly':'')+'></label>'
      +'<h3 class="wide inventory-form-section">Costo y presentación</h3>'
      +'<label><span class="smyl-field-label">Presentación de compra <span class="inventory-optional">(opcional)</span></span><span class="inventory-pack"><input name="packLabel" maxlength="30" placeholder="caja" aria-label="Nombre de la presentación"><span>con</span><input name="packQty" type="text" inputmode="decimal" placeholder="50" aria-label="Unidades por presentación"><span data-unit-text>pieza</span></span></label>'
      +'<label><span class="smyl-field-label">Proveedor habitual <span class="inventory-optional">(opcional)</span></span><select name="supplier"><option value="">Sin proveedor</option>'+options(sup,'name')+'</select></label>'
      +'<label data-pack-cost-wrap hidden><span class="smyl-field-label">Costo de la presentación <span class="inventory-optional">(IVA incluido)</span></span><span class="inventory-money"><span>$</span><input name="packCost" type="text" inputmode="decimal" placeholder="0.00" autocomplete="off"></span></label>'
      +'<label><span class="smyl-field-label"><span>Costo por <span data-unit-text>pieza</span></span> <span class="inventory-optional">(IVA incluido)</span></span><span class="inventory-money"><span>$</span><input name="unitCost" type="text" inputmode="decimal" placeholder="0.00" autocomplete="off"></span></label>'
      +'<p class="wide inventory-cost-hint" data-cost-hint></p>'
      +'<label class="wide"><span class="smyl-field-label">Código de barras <span class="inventory-optional">(opcional)</span></span><input name="barcode" maxlength="64"></label>'
      +(edit?'':'<h3 class="wide inventory-form-section">Cómo se controla</h3><label class="check"><input type="checkbox" name="lot"> Controlar por lote</label><label class="check"><input type="checkbox" name="expiry"> Controlar caducidad</label><label class="check"><input type="checkbox" name="serial"> Número de serie</label><label class="check"><input type="checkbox" name="patient"> Trazabilidad por paciente</label>'
      +'<h3 class="wide inventory-form-section">Existencia y mínimos</h3>'
      +'<label>Ubicación<select name="location"><option value="">Selecciona</option>'+options(locs,'name',defLoc)+'</select></label><label><span class="smyl-field-label">Mínimo <span class="inventory-optional">(opcional)</span></span><input name="min" type="text" inputmode="decimal" placeholder="0"></label><label><span class="smyl-field-label">Objetivo de reposición <span class="inventory-optional">(opcional)</span></span><input name="target" type="text" inputmode="decimal" placeholder="0"></label>'
      +'<label class="check wide"><input type="checkbox" name="hasStock"> Ya tengo existencia de este insumo</label>'
      +'<div class="wide inventory-form-grid inventory-initial-stock" data-stock-box hidden><label><span class="smyl-field-label"><span>Cantidad en <span data-unit-text>pieza</span></span></span><input name="stockQty" type="text" inputmode="decimal" placeholder="0"></label><label data-lot-wrap><span class="smyl-field-label">Lote <span class="inventory-optional">(de la etiqueta)</span></span><input name="stockLot" maxlength="100" placeholder="Si lo dejas vacío: INICIAL"></label><label data-expiry-wrap hidden>Caducidad<input name="stockExpiry" type="date"></label></div>')
      +'</div><p class="inventory-form-error" role="alert" data-form-error hidden></p><div class="inventory-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary">'+(edit?'Guardar cambios':'Guardar insumo')+'</button></div></form>'),
      f=d.querySelector('form'),last='unit',newItemId=crypto.randomUUID(),itemSaving=false;
    function unitName(){return f.elements.unit.value.trim()||'pieza';}
    function fail(text){var e=f.querySelector('[data-form-error]');e.textContent=text;e.hidden=!text;if(text&&simple){var mo=f.querySelector('details.inventory-more');if(mo&&!/nombre|cómo se usa/i.test(text))mo.open=true;}}
    function syncCost(source){
      var qty=invNum(f.elements.packQty.value),hasQty=qty!=null&&qty>0;f.querySelector('[data-pack-cost-wrap]').hidden=!hasQty;
      if(source==='pack'||(source==='qty'&&last==='pack')){var u=invUnitCost(invNum(f.elements.packCost.value),qty);if(u!=null)f.elements.unitCost.value=String(u);}
      else if(hasQty){var pc=invPackCost(invNum(f.elements.unitCost.value),qty);if(pc!=null)f.elements.packCost.value=String(pc);}
      var uc=invNum(f.elements.unitCost.value),hint=f.querySelector('[data-cost-hint]');
      hint.textContent=uc!=null&&uc>=0?'Cada '+unitName()+' cuesta '+money(uc)+' con IVA incluido.'+(hasQty&&f.elements.packLabel.value.trim()?' '+f.elements.packLabel.value.trim()+' de '+fmt(qty)+': '+money(invPackCost(uc,qty)||0)+'.':''):'Sin costo todavía: puedes agregarlo después; mientras tanto el valor del inventario no lo incluirá.';
    }
    function syncUnitText(){f.querySelectorAll('[data-unit-text]').forEach(function(x){x.textContent=unitName();});syncCost('unit');}
    function syncControls(){if(edit)return;var any=f.elements.lot.checked||f.elements.expiry.checked||f.elements.serial.checked||f.elements.patient.checked,serial=f.elements.serial.checked;f.querySelector('[data-lot-wrap]').hidden=!any||serial;f.querySelector('[data-expiry-wrap]').hidden=!f.elements.expiry.checked||serial;f.elements.hasStock.disabled=serial;if(serial){f.elements.hasStock.checked=false;}f.querySelector('[data-stock-box]').hidden=!f.elements.hasStock.checked;}
    if(edit){f.elements.sku.value=edit.sku;f.elements.name.value=edit.name;f.elements.category.value=edit.category;f.elements.unit.value=edit.unit;f.elements.barcode.value=edit.barcode||'';f.elements.supplier.value=edit.preferred_supplier_id||'';if(edit.package_quantity){f.elements.packLabel.value=edit.package_label;f.elements.packQty.value=String(Number(edit.package_quantity));}if(edit.reference_cost!=null)f.elements.unitCost.value=String(Number(edit.reference_cost));}
    if(edit&&modeReady){var modeLabel=document.createElement('label');modeLabel.innerHTML='Cómo se usa<select name="usageMode"><option value="piece">Se gasta completo</option><option value="container">Dura varios pacientes</option><option value="tool">Instrumental que no se gasta</option></select>';f.elements.category.closest('label').after(modeLabel);f.elements.usageMode.value=edit.usage_mode||'piece';}
    f.elements.unit.addEventListener('input',syncUnitText);
    f.elements.packQty.addEventListener('input',function(){syncCost('qty');});f.elements.packLabel.addEventListener('input',function(){syncCost('unit');});
    f.elements.packCost.addEventListener('input',function(){last='pack';syncCost('pack');});f.elements.unitCost.addEventListener('input',function(){last='unit';syncCost('unit');});
    if(!edit)['lot','expiry','serial','patient','hasStock'].forEach(function(k){f.elements[k].addEventListener('change',syncControls);});
    syncUnitText();syncControls();
    var simpleApi=null;
    if(simple){
      var gridEl=f.querySelector('.inventory-form-grid'),more=document.createElement('details'),sum=document.createElement('summary'),topBox=document.createElement('div');
      more.className='inventory-more';sum.textContent='Más opciones: código, proveedor, costo, caducidad…';topBox.innerHTML=window.SmylInventorySimple.topHtml();
      f.elements.sku.required=false;f.elements.sku.placeholder='Se genera si lo dejas vacío';var skuLabel=f.elements.sku.closest('label');if(skuLabel&&skuLabel.firstChild)skuLabel.firstChild.textContent='Código interno (opcional)';
      gridEl.before(topBox.firstChild);gridEl.replaceWith(more);more.append(sum,gridEl);
      simpleApi=window.SmylInventorySimple.bindSimple(f,{syncUnitText:syncUnitText,syncControls:syncControls});
      var saveBtn=f.querySelector('.inventory-actions button:not([type])');if(saveBtn)saveBtn.textContent='Guardar producto';
      setTimeout(function(){if(f.elements.simpleName)f.elements.simpleName.focus();},0);
    }else if(window.SmylInventoryProcurement)window.SmylInventoryProcurement.enhanceItem(d,!!edit);
    f.onsubmit=async function(e){
      e.preventDefault();if(itemSaving)return;fail('');if(simpleApi)simpleApi.sync();
      var sku=f.elements.sku.value.trim()||('INS-'+crypto.randomUUID().slice(0,8).toUpperCase()),name=f.elements.name.value.trim(),unit=f.elements.unit.value.trim(),qty=invNum(f.elements.packQty.value),label=f.elements.packLabel.value.trim(),cost=invNum(f.elements.unitCost.value);
      if(!sku||name.length<2||!unit)return fail(simple?'Escribe el nombre del producto.':'Completa SKU, nombre y unidad.');
      if(Number.isNaN(cost)||(cost!=null&&cost<0))return fail('El costo debe ser un número igual o mayor a cero.');
      if(Number.isNaN(qty)||(qty!=null&&qty<=0))return fail('Las unidades por presentación deben ser mayores a cero.');
      if((qty!=null&&!label)||(qty==null&&label))return fail('Para usar una presentación escribe su nombre (por ejemplo, caja) y cuántas unidades trae.');
      var payload={name:name,category:f.elements.category.value,barcode:f.elements.barcode.value.trim(),reference_cost:cost,package_label:qty!=null?label:'',package_quantity:qty,preferred_supplier_id:f.elements.supplier.value||null};
      if(modeReady&&f.elements.usageMode)payload.usage_mode=f.elements.usageMode.value;
      if(edit){
        itemSaving=true;try{await q(window.sb.from('smyl_inventory_items').update(Object.assign({},payload,{updated_at:new Date().toISOString()})).eq('tenant_id',state.tenant).eq('id',edit.id));close();await reload('Insumo actualizado. Las salidas ya registradas conservan su costo.');}catch(err){fail(error(err));}finally{itemSaving=false;}
        return;
      }
      var lot=f.elements.lot.checked||f.elements.expiry.checked||f.elements.serial.checked||f.elements.patient.checked,hasStock=f.elements.hasStock.checked&&!f.elements.serial.checked,stockQty=hasStock?invNum(f.elements.stockQty.value):null,min=invNum(f.elements.min.value),target=invNum(f.elements.target.value),loc=f.elements.location.value;
      if(hasStock&&!state.canAdjust)return fail('Necesitas permiso para ajustar inventario al registrar existencias iniciales.');
      if(hasStock&&(stockQty==null||Number.isNaN(stockQty)||stockQty<=0))return fail('Escribe la cantidad que tienes en existencia.');
      if(hasStock&&!loc)return fail('Elige la ubicación donde está la existencia.');
      if(hasStock&&f.elements.expiry.checked&&!f.elements.stockExpiry.value)return fail('Captura la fecha de caducidad de la existencia.');
      if((min!=null&&(Number.isNaN(min)||min<0))||(target!=null&&(Number.isNaN(target)||target<0)))return fail('El mínimo y el objetivo deben ser números iguales o mayores a cero.');
      if((min||target)&&!loc)return fail('Elige la ubicación para los mínimos.');
      if(min!=null&&target!=null&&target<min)return fail('El objetivo no puede ser menor al mínimo.');
      if(state.procurementReady){
        itemSaving=true;var saveButton=f.querySelector('button:not([type])');if(saveButton)saveButton.disabled=true;
        try{await rpc('smyl_create_inventory_item',{p_id:newItemId,p_item:Object.assign({sku:sku,unit:unit,track_lot:lot,track_expiry:f.elements.expiry.checked,track_serial:f.elements.serial.checked,requires_patient_trace:f.elements.patient.checked},payload),p_setup:{location_id:loc||null,quantity:hasStock?stockQty:null,minimum:min||0,target:Math.max(target||0,min||0),lot_code:f.elements.stockLot.value.trim(),expires_on:f.elements.stockExpiry.value||null}});close();await reload('Insumo guardado'+(hasStock?' con sus existencias.':'.'));}catch(err){fail(error(err));}finally{itemSaving=false;if(saveButton)saveButton.disabled=false;}
        return;
      }
      var created=null;
      try{
        created=await q(window.sb.from('smyl_inventory_items').insert(Object.assign({tenant_id:state.tenant,sku:sku,unit:unit,track_lot:lot,track_expiry:f.elements.expiry.checked,track_serial:f.elements.serial.checked,requires_patient_trace:f.elements.patient.checked,created_by:state.actor},payload)).select('id').single());
        if(hasStock)await rpc('smyl_register_initial_stock',{p_item_id:created.id,p_location_id:loc,p_quantity:stockQty,p_lot_code:f.elements.stockLot.value.trim(),p_expires_on:f.elements.stockExpiry.value||null,p_unit_cost:cost,p_idempotency_key:crypto.randomUUID()});
        if((min||target)&&loc)await q(window.sb.from('smyl_inventory_reorder_levels').upsert({tenant_id:state.tenant,location_id:loc,item_id:created.id,minimum_quantity:min||0,target_quantity:Math.max(target||0,min||0),updated_by:state.actor,updated_at:new Date().toISOString()}));
        close();await reload('Insumo agregado'+(hasStock?' con su existencia inicial.':'.'));
      }catch(err){
        if(created&&created.id){close();await reload('El insumo se guardó, pero faltó un paso: '+error(err)+' Ábrelo en el catálogo para completarlo.');notify('El insumo se guardó, pero faltó un paso: '+error(err),'error');}
        else fail(error(err));
      }
    };
  }
  function openSupplier(){if(window.SmylInventoryProcurement)return window.SmylInventoryProcurement.openSupplier(arguments[0]);var d=dialog('<form><h2>Nuevo proveedor</h2><div class="inventory-form-grid"><label>Empresa<input name="name" maxlength="140" required></label><label>Contacto<input name="contact" maxlength="140"></label><label>Correo<input name="email" type="email" maxlength="254"></label><label>Teléfono<input name="phone" maxlength="40"></label><label class="wide">Notas<textarea name="notes" maxlength="2000"></textarea></label></div><div class="inventory-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary">Guardar proveedor</button></div></form>');d.querySelector('form').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);try{await q(window.sb.from('smyl_inventory_suppliers').insert({tenant_id:state.tenant,name:f.get('name'),contact_name:f.get('contact'),email:f.get('email'),phone:f.get('phone'),notes:f.get('notes'),created_by:state.actor}));close();await reload('Proveedor agregado.');}catch(err){notify(error(err),'error');}};}
  function openLocation(){if(window.SmylInventoryProcurement)return window.SmylInventoryProcurement.openLocation(arguments[0]);var d=dialog('<form><h2>Nueva ubicación</h2><p>Usa almacenes, gabinetes o áreas clínicas para saber dónde está cada insumo.</p><div class="inventory-form-grid"><label>Sucursal<select name="branch" required>'+options(state.branches,'name')+'</select></label><label>Nombre<input name="name" maxlength="100" required placeholder="Gabinete 2"></label><label>Tipo<select name="type"><option value="central">Almacén</option><option value="cabinet">Gabinete</option><option value="operatory">Área clínica</option><option value="sterilization">Esterilización</option><option value="mobile">Carro móvil</option></select></label><label>Espacio<select name="room"><option value="">Sin vincular</option>'+options(state.rooms,'name')+'</select></label></div><div class="inventory-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary">Guardar ubicación</button></div></form>');d.querySelector('form').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget);try{await q(window.sb.from('smyl_inventory_locations').insert({tenant_id:state.tenant,branch_id:f.get('branch'),room_id:f.get('room')||null,name:f.get('name'),location_type:f.get('type'),created_by:state.actor}));close();await reload('Ubicación agregada.');}catch(err){notify(error(err),'error');}};}
  function openReorder(itemId,locationId){var item=by(state.items,itemId),row=state.reorders.find(function(x){return x.item_id===itemId&&x.location_id===locationId;});var d=dialog('<form><h2>Mínimos · '+esc(item.name)+'</h2><div class="inventory-form-grid"><label>Mínimo<input name="minimum" type="number" min="0" step="0.001" value="'+Number(row&&row.minimum_quantity||0)+'" required></label><label>Objetivo de reposición<input name="target" type="number" min="0" step="0.001" value="'+Number(row&&row.target_quantity||0)+'" required></label></div><div class="inventory-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary">Guardar niveles</button></div></form>');d.querySelector('form').onsubmit=async function(e){e.preventDefault();var f=new FormData(e.currentTarget),min=Number(f.get('minimum')),target=Number(f.get('target'));if(target<min){notify('El objetivo no puede ser menor al mínimo.','error');return;}try{await q(window.sb.from('smyl_inventory_reorder_levels').upsert({tenant_id:state.tenant,location_id:locationId,item_id:itemId,minimum_quantity:min,target_quantity:target,updated_by:state.actor,updated_at:new Date().toISOString()}));close();await reload('Niveles de reposición actualizados.');}catch(err){notify(error(err),'error');}};}
  function openKitConsumption(context){
    context=context||{};
    var appointment=by(state.appointments,context.appointmentId),serviceId=context.serviceId||(appointment&&appointment.service_id)||'',service=by(state.services,serviceId),kit=state.serviceMaterials.filter(function(x){return x.service_id===serviceId;}),draft=kit.length?kit.map(function(x){return {item_id:x.item_id,quantity:Number(x.expected_quantity),lot_id:''};}):[{item_id:context.itemId||'',quantity:1,lot_id:''}];
    var d=dialog('<form><h2>Material utilizado</h2><p>'+(kit.length?'El kit de '+esc(service?service.name:'este tratamiento')+' ya está preparado. Ajusta únicamente lo que cambió durante la atención.':'Este tratamiento todavía no tiene kit. Agrega los materiales utilizados en la atención.')+'</p><div class="inventory-form-grid inventory-consumption-context"><label>Desde<select name="source" required><option value="">Selecciona ubicación</option>'+options(state.locations,'name',state.location)+'</select></label><label><span class="smyl-field-label">Paciente <span class="inventory-optional">(opcional)</span></span><span data-patient-slot></span></label><label>Cita<select name="appointment"><option value="">Sin vincular</option>'+options(state.appointments,function(x){return date(x.starts_at)+' · '+patientName(x.patient_id);},context.appointmentId)+'</select></label><label>Profesional<select name="professional"><option value="">Sin vincular</option>'+options(state.professionals,'display_name',context.professionalId||myProfessionalId())+'</select></label><label class="wide">Motivo<input name="reason" maxlength="500" required value="'+esc(context.reason||('Material utilizado · '+(service?service.name:'atención dental')))+'"></label></div><section class="inventory-consumption-builder"><div class="inventory-consumption-head"><div><span>MATERIALES DE LA ATENCIÓN</span><strong>'+draft.length+(draft.length===1?' material':' materiales')+'</strong></div><button type="button" data-add-line>+ Agregar material</button></div><div data-consumption-lines></div></section><section class="inventory-movement-check" aria-live="polite"><span>CONTROL DE TRAZABILIDAD</span><strong>Una sola confirmación</strong><p>SMYL validará existencia, lote, caducidad y paciente antes de descontar todos los materiales.</p></section><div class="inventory-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary">Confirmar materiales</button></div></form>'),form=d.querySelector('form'),linesHost=form.querySelector('[data-consumption-lines]');mountPatientPicker(form,context.patientId||'');
    function lotOptions(line){var item=by(state.items,line.item_id),location=form.elements.source.value;return state.lots.filter(function(x){return x.item_id===(item&&item.id)&&(!location||x.location_id===location)&&Number(x.on_hand)>0&&(!x.expires_on||new Date(x.expires_on+'T23:59:59')>=new Date());}).map(function(x){return '<option value="'+x.lot_id+'"'+(x.lot_id===line.lot_id?' selected':'')+'>'+esc(x.lot_code||'Lote')+(x.serial_number?' · '+esc(x.serial_number):'')+(x.expires_on?' · cad. '+date(x.expires_on):'')+' · '+fmt(x.on_hand)+'</option>';}).join('');}
    function renderLines(){linesHost.innerHTML=draft.map(function(line,index){var item=by(state.items,line.item_id),controls=item?[item.track_lot?'Lote':'',item.track_expiry?'Caducidad':'',item.track_serial?'Serie':'',item.requires_patient_trace?'Paciente':''].filter(Boolean):[];return '<article class="inventory-consumption-line" data-line="'+index+'"><label>Insumo<select data-field="item" required><option value="">Selecciona</option>'+options(state.items.filter(function(x){return x.active;}),'name',line.item_id)+'</select></label><label>Cantidad<input data-field="quantity" type="number" min="0.001" step="0.001" required value="'+Number(line.quantity||1)+'"></label><label>Lote<select data-field="lot"><option value="">Sin lote</option>'+lotOptions(line)+'</select></label><button type="button" data-remove-line="'+index+'" aria-label="Quitar material"'+(draft.length===1?' disabled':'')+'>Quitar</button><small>'+(item?(controls.length?'Control: '+esc(controls.join(' · ')):'Movimiento auditado sin lote obligatorio'):'Selecciona el material utilizado')+'</small></article>';}).join('');form.querySelector('.inventory-consumption-head strong').textContent=draft.length+(draft.length===1?' material':' materiales');}
    function capture(){linesHost.querySelectorAll('[data-line]').forEach(function(row){var index=Number(row.dataset.line);draft[index]={item_id:row.querySelector('[data-field="item"]').value,quantity:Number(row.querySelector('[data-field="quantity"]').value||0),lot_id:row.querySelector('[data-field="lot"]').value};});}
    form.querySelector('[data-add-line]').onclick=function(){capture();draft.push({item_id:'',quantity:1,lot_id:''});renderLines();};
    linesHost.onchange=function(e){if(!e.target.matches('[data-field]'))return;capture();if(e.target.dataset.field==='item'){draft[Number(e.target.closest('[data-line]').dataset.line)].lot_id='';renderLines();}};
    linesHost.onclick=function(e){var button=e.target.closest('[data-remove-line]');if(!button||draft.length===1)return;capture();draft.splice(Number(button.dataset.removeLine),1);renderLines();};
    form.elements.source.onchange=function(){capture();draft.forEach(function(line){line.lot_id='';});renderLines();};
    renderLines();
    var scope=newScope('consume');form.onsubmit=once(form,async function(e){capture();var f=new FormData(form),patient=f.get('patient')||null,seen=new Set(),payload=[];for(var i=0;i<draft.length;i++){var line=draft[i],item=by(state.items,line.item_id);if(!item||!line.quantity||line.quantity<=0){notify('Completa material y cantidad en todas las filas.','error');return;}if(item.track_lot&&!line.lot_id){notify('Selecciona un lote vigente para '+item.name+'.','error');return;}if(item.requires_patient_trace&&!patient){notify(item.name+' requiere vincular al paciente.','error');return;}var key=line.item_id+'|'+(line.lot_id||'');if(seen.has(key)){notify('Un mismo material y lote aparece dos veces. Une la cantidad en una sola fila.','error');return;}seen.add(key);payload.push({item_id:line.item_id,lot_id:line.lot_id||null,quantity:Number(line.quantity),unit_cost:null});}try{await postMovement(scope,{p_movement_type:'consumption',p_source_location_id:f.get('source'),p_destination_location_id:null,p_patient_id:patient,p_appointment_id:f.get('appointment')||null,p_professional_id:f.get('professional')||null,p_reason:f.get('reason'),p_lines:payload});close();await reload(payload.length+(payload.length===1?' material confirmado':' materiales confirmados')+'; inventario y trazabilidad actualizados.');}catch(err){if(err&&err.code==='already_done'){close();await reload(err.message);}else notify(error(err),'error');}})
  }
  // Buscador de pacientes (servidor: smyl_search_patients; si no está disponible, entre los ya conocidos). Inventario ya no descarga
  // a todos los pacientes al entrar: sólo los nombres que necesitan las citas y movimientos visibles.
  function mountPatientPicker(form,initialId){
    var slot=form.querySelector('[data-patient-slot]');if(!slot)return null;
    var wrap=el('div','inventory-patient-picker'),input=document.createElement('input'),hidden=document.createElement('input'),list=el('ul','inventory-patient-results'),timer=null,active=-1,results=[];
    input.type='search';input.placeholder='Buscar por nombre, teléfono o correo';input.autocomplete='off';input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');input.setAttribute('aria-expanded','false');input.setAttribute('aria-label','Paciente');
    hidden.type='hidden';hidden.name='patient';hidden.value=initialId||'';list.setAttribute('role','listbox');list.hidden=true;if(initialId)input.value=patientName(initialId);
    wrap.append(input,hidden,list);slot.replaceWith(wrap);
    function label(p){return [p.nombre,p.apellido].filter(Boolean).join(' ')||'Paciente';}
    function changed(){hidden.dispatchEvent(new Event('change',{bubbles:true}));}
    function show(rows,query){results=rows;active=-1;list.innerHTML=rows.length?rows.map(function(p,i){return '<li role="option" data-i="'+i+'"><strong>'+esc(label(p))+'</strong>'+(p.telefono||p.email?'<small>'+esc([p.telefono,p.email].filter(Boolean).join(' · '))+'</small>':'')+'</li>';}).join(''):'<li class="inventory-patient-empty">'+(query.length<2?'Escribe al menos 2 letras o números.':'Sin coincidencias.')+'</li>';list.hidden=false;input.setAttribute('aria-expanded','true');list.querySelectorAll('[data-i]').forEach(function(li){li.onmousedown=function(ev){ev.preventDefault();pick(results[Number(li.dataset.i)]);};});}
    function pick(p){if(!p)return;if(!by(state.patients,p.id))state.patients.push({id:p.id,nombre:p.nombre,apellido:p.apellido});hidden.value=p.id;input.value=label(p);input.setCustomValidity('');list.hidden=true;input.setAttribute('aria-expanded','false');changed();}
    function local(query){var t=query.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'');return state.patients.filter(function(p){return [p.nombre,p.apellido].join(' ').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'').indexOf(t)!==-1;}).slice(0,8);}
    async function search(query){if(query.length<2){show([],query);return;}var rows=null;try{rows=await q(window.sb.rpc('smyl_search_patients',{p_tenant_id:state.tenant,p_query:query,p_limit:8}));}catch(e){rows=null;}if(input.value.trim()!==query)return;show(Array.isArray(rows)?rows:local(query),query);}
    input.addEventListener('input',function(){if(hidden.value){hidden.value='';changed();}clearTimeout(timer);var query=input.value.trim();timer=setTimeout(function(){search(query);},200);});
    input.addEventListener('keydown',function(ev){var items=list.querySelectorAll('[data-i]');if(ev.key==='ArrowDown'||ev.key==='ArrowUp'){if(!items.length)return;ev.preventDefault();active=(active+(ev.key==='ArrowDown'?1:-1)+items.length)%items.length;items.forEach(function(li,i){li.setAttribute('aria-selected',String(i===active));});}else if(ev.key==='Enter'&&!list.hidden&&results.length){ev.preventDefault();pick(results[active<0?0:active]);}else if(ev.key==='Escape'&&!list.hidden){ev.preventDefault();ev.stopPropagation();list.hidden=true;input.setAttribute('aria-expanded','false');}});
    input.addEventListener('blur',function(){setTimeout(function(){list.hidden=true;input.setAttribute('aria-expanded','false');},120);});
    // Texto escrito sin elegir de la lista: no se guarda sin paciente en silencio.
    form.addEventListener('submit',function(ev){if(input.value.trim()&&!hidden.value){ev.preventDefault();ev.stopImmediatePropagation();input.setCustomValidity('Elige al paciente de la lista o borra el campo.');input.reportValidity();}},true);
    return {set:function(id){hidden.value=id||'';input.value=id?patientName(id):'';changed();},get:function(){return hidden.value;}};
  }
  async function ensurePatients(){
    var have={},need={};state.patients.forEach(function(p){have[p.id]=1;});
    (state.appointments||[]).concat(state.movements||[]).forEach(function(r){if(r&&r.patient_id&&!have[r.patient_id])need[r.patient_id]=1;});
    var ids=Object.keys(need);for(var i=0;i<ids.length;i+=100){try{var rows=await q(window.sb.from('camila_pacientes').select('id,nombre,apellido').eq('tenant_id',state.tenant).in('id',ids.slice(i,i+100)));state.patients=state.patients.concat(rows||[]);}catch(e){}}
  }
  // Confirmaciones propias (antes window.confirm / window.prompt, que se ven distinto y fallan en la app móvil).
  function confirmAction(o){return new Promise(function(resolve){var d=document.getElementById('inventory-confirm'),done=false;d.innerHTML='<div class="inventory-confirm-body"><h2 id="inventory-confirm-title">'+esc(o.title)+'</h2><p>'+esc(o.text||'')+'</p>'+(o.reason?'<label>'+esc(o.reason)+'<textarea rows="3" maxlength="500" data-confirm-reason></textarea></label><small class="inventory-confirm-error" data-confirm-error hidden>Escribe un motivo de al menos 2 caracteres.</small>':'')+'<div class="inventory-actions"><button type="button" class="btn btn-secondary" data-confirm-no>'+esc(o.cancel||'Volver')+'</button><button type="button" class="btn btn-primary" data-confirm-yes'+(o.danger?' data-danger="true"':'')+'>'+esc(o.confirm||'Confirmar')+'</button></div></div>';d.setAttribute('aria-labelledby','inventory-confirm-title');function finish(v){if(done)return;done=true;if(d.open)d.close();resolve(v);}d.querySelector('[data-confirm-no]').onclick=function(){finish(null);};d.querySelector('[data-confirm-yes]').onclick=function(){var r=d.querySelector('[data-confirm-reason]');if(r&&r.value.trim().length<2){d.querySelector('[data-confirm-error]').hidden=false;r.focus();return;}finish({reason:r?r.value.trim():''});};d.oncancel=function(){finish(null);};d.onclose=function(){finish(null);};d.showModal();(d.querySelector('[data-confirm-reason]')||d.querySelector('[data-confirm-no]')).focus();});}
  var MOVEMENT_KINDS=[{key:'consumption',title:'Consumo',hint:'en una atención',button:'Confirmar consumo',done:'Consumo confirmado; inventario y trazabilidad actualizados.'},{key:'waste',title:'Merma',hint:'caducado o dañado',button:'Confirmar merma',done:'Merma registrada; las existencias se actualizaron.'},{key:'transfer',title:'Traslado',hint:'entre ubicaciones',button:'Confirmar traslado',done:'Traslado confirmado.'},{key:'adjustment',title:'Ajuste',hint:'conteo físico',button:'Confirmar ajuste',done:'Ajuste registrado; las existencias se actualizaron.'}];
  var WASTE_REASONS=['Caducado','Dañado o contaminado','Pérdida o extravío','Otro'],ADJUST_REASONS=['Conteo físico','Corrección de captura','Devolución a proveedor','Otro'];
  function openMovement(context){
    context=context||{};
    var linked=!!(context.patientId||context.appointmentId),activeItems=state.items.filter(function(x){return x.active;}),
      kinds=MOVEMENT_KINDS.filter(function(k){return k.key==='consumption'?linked&&state.canConsume:k.key==='transfer'?state.canManage:state.canAdjust;});
    if(!kinds.length){notify('Tu rol no permite registrar movimientos de inventario.','error');return;}
    if(linked&&!state.canConsume){notify('Tu rol no permite registrar consumos.','error');return;}
    var kindState={key:kinds[0].key,dir:'in'};
    var d=dialog('<form class="inventory-movement-form"><h2>'+(linked?'Material utilizado':'Registrar movimiento')+'</h2><p>'+(linked?'Registra el consumo de esta atención. Se descontará del inventario con paciente, cita, profesional y lote.':'Elige qué pasó; solo verás los campos que aplican. Al confirmar quedará inmutable; una corrección se registra como compensación.')+'</p>'
      +'<div class="inventory-kinds" role="radiogroup" aria-label="Qué pasó" '+(linked||kinds.length===1?'hidden':'')+'>'+kinds.map(function(k,i){return '<button type="button" role="radio" aria-checked="'+(i===0)+'" data-kind="'+k.key+'"><b>'+k.title+'</b><small>'+k.hint+'</small></button>';}).join('')+'</div>'
      +'<input type="hidden" name="type" value="'+(kinds[0].key==='adjustment'?'adjustment_in':kinds[0].key)+'">'
      +'<div class="inventory-segment" data-adjust-dir role="radiogroup" aria-label="Efecto del ajuste" hidden><button type="button" role="radio" aria-checked="true" data-dir="in">Suma existencias</button><button type="button" role="radio" aria-checked="false" data-dir="out">Resta existencias</button></div>'
      +'<div class="inventory-form-grid">'
      +'<label data-source><span data-source-label>Ubicación</span><select name="source"><option value="">Selecciona</option>'+options(state.locations,'name',state.location)+'</select></label>'
      +'<label data-destination hidden><span data-destination-label>Hacia</span><select name="destination"><option value="">Selecciona</option>'+options(state.locations,'name')+'</select></label>'
      +'<label>Insumo<select name="item" required><option value="">Selecciona</option>'+options(activeItems,'name')+'</select></label>'
      +'<label>Lote<select name="lot"><option value="">Sin lote</option></select></label>'
      +'<label>Cantidad<input name="quantity" type="number" min="0.001" step="0.001" required inputmode="decimal"></label>'
      +'<label data-patient class="wide"><span class="smyl-field-label">Paciente <span class="inventory-optional">(opcional)</span></span><span data-patient-slot></span></label>'
      +'<label data-appointment><span class="smyl-field-label">Cita <span class="inventory-optional">(opcional)</span></span><select name="appointment"><option value="">Sin vincular</option></select></label>'
      +'<label data-professional><span class="smyl-field-label">Profesional <span class="inventory-optional">(opcional)</span></span><select name="professional"><option value="">Sin vincular</option>'+options(state.professionals,'display_name',context.professionalId||myProfessionalId())+'</select></label>'
      +'<label data-reason-text class="wide">Motivo<input name="reason" maxlength="500" required placeholder="Material utilizado durante procedimiento"></label>'
      +'<label data-reason-list hidden>Motivo<select name="reasonKind"></select></label>'
      +'<label data-reason-note hidden><span class="smyl-field-label">Nota <span class="inventory-optional">(opcional)</span></span><input name="note" maxlength="400" placeholder="Detalles para auditoría"></label>'
      +'</div><section class="inventory-movement-check" aria-live="polite"><span>CONTROL DE TRAZABILIDAD</span><strong>Selecciona un insumo</strong><p>Se comprobarán lote, caducidad y paciente antes de confirmar.</p></section>'
      +'<div class="inventory-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary" data-confirm-label>Confirmar consumo</button></div></form>'),
      form=d.querySelector('form'),itemSel=d.querySelector('select[name="item"]'),check=form.querySelector('.inventory-movement-check'),picker=mountPatientPicker(form,context.patientId||'');
    function realType(){return kindState.key==='adjustment'?(kindState.dir==='in'?'adjustment_in':'adjustment_out'):kindState.key;}
    function fillAppointments(){var pid=picker?picker.get():'',keep=form.elements.appointment.value,list=state.appointments.filter(function(a){return !pid||a.patient_id===pid;});form.elements.appointment.innerHTML='<option value="">'+(pid&&!list.length?'Sin citas recientes del paciente':'Sin vincular')+'</option>'+list.map(function(a){return '<option value="'+a.id+'">'+esc(date(a.starts_at)+' · '+patientName(a.patient_id))+'</option>';}).join('');if(keep&&list.some(function(a){return a.id===keep;}))form.elements.appointment.value=keep;}
    function sync(){
      var type=realType(),kind=kindState.key,source=['consumption','waste','adjustment_out','transfer'].includes(type),dest=['adjustment_in','transfer'].includes(type),clinical=kind==='consumption',listReason=kind==='waste'||kind==='adjustment',meta=MOVEMENT_KINDS.find(function(k){return k.key===kind;});
      form.elements.type.value=type;
      form.querySelectorAll('[data-kind]').forEach(function(b){b.setAttribute('aria-checked',String(b.dataset.kind===kind));});
      form.querySelector('[data-adjust-dir]').hidden=kind!=='adjustment';
      form.querySelectorAll('[data-dir]').forEach(function(b){b.setAttribute('aria-checked',String(b.dataset.dir===kindState.dir));});
      form.querySelector('[data-source]').hidden=!source;form.querySelector('[data-destination]').hidden=!dest;
      form.querySelector('[data-source-label]').textContent=kind==='transfer'?'Desde':'Ubicación';form.querySelector('[data-destination-label]').textContent=kind==='transfer'?'Hacia':'Ubicación';
      form.querySelector('[data-patient]').hidden=!clinical;form.querySelector('[data-appointment]').hidden=!clinical;form.querySelector('[data-professional]').hidden=!clinical;
      var reasons=kind==='waste'?WASTE_REASONS:ADJUST_REASONS;if(listReason&&form.elements.reasonKind.dataset.kind!==kind){form.elements.reasonKind.innerHTML=reasons.map(function(r){return '<option>'+esc(r)+'</option>';}).join('');form.elements.reasonKind.dataset.kind=kind;}
      form.querySelector('[data-reason-text]').hidden=listReason;form.elements.reason.required=!listReason;form.querySelector('[data-reason-list]').hidden=!listReason;form.querySelector('[data-reason-note]').hidden=!listReason;
      form.elements.reason.placeholder=kind==='transfer'?'Reabastecer consultorio 2':'Material utilizado durante procedimiento';
      form.querySelector('[data-confirm-label]').textContent=meta.button;
      var item=by(state.items,itemSel.value),loc=source?form.elements.source.value:null,
        lots=state.lots.filter(function(x){return x.item_id===(item&&item.id)&&(!loc||x.location_id===loc)&&Number(x.on_hand)>0&&(type!=='consumption'||!x.expires_on||new Date(x.expires_on+'T23:59:59')>=new Date());});
      var keepLot=form.elements.lot.value;form.elements.lot.innerHTML='<option value="">Sin lote</option>'+lots.map(function(x){return '<option value="'+x.lot_id+'">'+esc(x.lot_code||'Lote')+(x.serial_number?' · '+esc(x.serial_number):'')+(x.expires_on?' · cad. '+date(x.expires_on):'')+' · '+fmt(x.on_hand)+'</option>';}).join('');if(keepLot&&lots.some(function(x){return x.lot_id===keepLot;}))form.elements.lot.value=keepLot;else if(item&&item.track_lot&&lots.length)form.elements.lot.value=lots[0].lot_id;
      var controls=item?[item.track_lot?'Lote':'',item.track_expiry?'Caducidad':'',item.track_serial?'Serie':'',item.requires_patient_trace&&clinical?'Paciente':''].filter(Boolean):[];
      check.innerHTML='<span>CONTROL DE TRAZABILIDAD</span><strong>'+(item?esc(item.name):'Selecciona un insumo')+'</strong><p>'+(item?(controls.length?'Control requerido: '+esc(controls.join(' · '))+'.'+(clinical?' Los lotes caducados no se ofrecen para consumo.':''):'Control simple; el movimiento seguirá quedando auditado.'):'Se comprobarán lote, caducidad y paciente antes de confirmar.')+'</p>';
    }
    form.querySelectorAll('[data-kind]').forEach(function(b){b.onclick=function(){kindState.key=b.dataset.kind;sync();};});
    form.querySelectorAll('[data-dir]').forEach(function(b){b.onclick=function(){kindState.dir=b.dataset.dir;sync();};});
    if(context.professionalId)form.elements.professional.value=context.professionalId;if(context.reason)form.elements.reason.value=context.reason;
    itemSel.onchange=sync;form.elements.source.onchange=sync;
    if(picker)form.addEventListener('change',function(e){if(e.target&&e.target.name==='patient')fillAppointments();});
    form.elements.appointment.onchange=function(){var a=by(state.appointments,form.elements.appointment.value);if(!a)return;if(picker&&!picker.get()){picker.set(a.patient_id);}if(a.professional_id&&!form.elements.professional.value)form.elements.professional.value=a.professional_id;};
    fillAppointments();if(context.appointmentId)form.elements.appointment.value=context.appointmentId;sync();
    var scope=newScope('movement');form.onsubmit=once(form,async function(e){
      var f=new FormData(form),type=f.get('type'),kind=kindState.key,source=['consumption','waste','adjustment_out','transfer'].includes(type)?f.get('source')||null:null,dest=['adjustment_in','transfer'].includes(type)?f.get('destination')||null:null,patient=kind==='consumption'?f.get('patient')||null:null,appointment=kind==='consumption'?f.get('appointment')||null:null,item=by(state.items,f.get('item'));
      var reason=kind==='waste'||kind==='adjustment'?(f.get('reasonKind')+(String(f.get('note')||'').trim()?' — '+String(f.get('note')).trim():'')):String(f.get('reason')||'').trim();
      if(reason.length<2){notify('Escribe el motivo del movimiento.','error');return;}
      if(source&&!f.get('source')){notify('Elige la ubicación.','error');return;}
      if(dest&&!f.get('destination')){notify('Elige la ubicación de destino.','error');return;}
      if(kind==='transfer'&&f.get('source')===f.get('destination')){notify('El origen y el destino del traslado deben ser distintos.','error');return;}
      if(kind==='consumption'&&item&&item.track_lot&&!f.get('lot')){notify('Selecciona un lote vigente para este consumo.','error');return;}
      if(kind==='consumption'&&item&&item.requires_patient_trace&&!patient){notify('Este insumo requiere vincular al paciente.','error');return;}
      try{await postMovement(scope,{p_movement_type:type,p_source_location_id:source,p_destination_location_id:dest,p_patient_id:patient,p_appointment_id:appointment,p_professional_id:kind==='consumption'?f.get('professional')||null:null,p_reason:reason,p_lines:[{item_id:f.get('item'),lot_id:f.get('lot')||null,quantity:Number(f.get('quantity')),unit_cost:null}]});close();await reload(MOVEMENT_KINDS.find(function(k){return k.key===kind;}).done);}catch(err){if(err&&err.code==='already_done'){close();await reload(err.message);}else notify(error(err),'error');}
    });
  }
  // Orden de compra con varias líneas (el RPC acepta hasta 100 y suma los insumos repetidos). El proveedor se puede crear sin salir del diálogo.
  function openImport(){
    var locs=state.locations.filter(function(x){return x.active;}),matrix=null,parsed=null,scope=newScope('import');
    var d=dialog('<form class="inventory-order-form"><h2>Importar insumos desde CSV</h2><p>Desde Excel usa «Guardar como → CSV». Solo <b>sku</b> y <b>nombre</b> son obligatorias; los costos van con IVA incluido. Columnas: '+IMPORT_COLUMNS.join(', ')+'.</p><div class="inventory-actions"><button type="button" data-template>Descargar plantilla</button></div><label>Archivo<input type="file" name="file" accept=".csv,text/csv"></label>'
      +'<fieldset class="inventory-import-controls"><legend>Cómo se controlan los productos importados</legend><p>Se aplica a las filas que no traen sus propias columnas <b>controla_lote</b>, <b>controla_caducidad</b>, <b>controla_serie</b> o <b>trazabilidad_paciente</b>. Más adelante puedes cambiarlo en cada producto sin duplicarlo.</p>'
      +'<label class="check"><input type="checkbox" name="dLot"> Controlar por lote</label><label class="check"><input type="checkbox" name="dExpiry"> Controlar caducidad <small>(exige lote y fecha)</small></label><label class="check"><input type="checkbox" name="dTrace"> Trazabilidad por paciente <small>(el consumo exige paciente)</small></label></fieldset>'
      +'<label>Ubicación de la existencia <span class="inventory-optional">(si el archivo trae «existencia»)</span><select name="loc"><option value="">Selecciona</option>'+options(locs,'name',state.location)+'</select></label><div data-preview></div><div class="inventory-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit" disabled>Importar</button></div></form>'),form=d.querySelector('form'),prev=d.querySelector('[data-preview]'),go=form.querySelector('button[type=submit]');
    function controlChips(x){return [x.trackLot?'Lote':'',x.trackExpiry?'Caducidad':'',x.trackSerial?'Serie':'',x.trace?'Paciente':''].filter(Boolean).join(' · ')||'Sin controles';}
    function review(){parsed=null;go.disabled=true;if(!matrix){prev.innerHTML='';return;}
      var r=validateImport(matrix,state.items.map(function(x){return x.sku;}),{lot:form.elements.dLot.checked,expiry:form.elements.dExpiry.checked,trace:form.elements.dTrace.checked});
      if(r.missing.length){prev.innerHTML='<p class="inventory-error">Faltan columnas obligatorias: '+esc(r.missing.join(', '))+'.</p>';return;}
      if(!r.rows.length){prev.innerHTML='<p class="inventory-error">El archivo no trae filas.</p>';return;}
      if(r.rows.length>500){prev.innerHTML='<p class="inventory-error">Máximo 500 filas por archivo.</p>';return;}
      var ok=r.rows.filter(function(x){return !x.errors.length;}),bad=r.rows.filter(function(x){return x.errors.length;}),warn=ok.filter(function(x){return x.warnings&&x.warnings.length;});parsed=ok;
      prev.innerHTML='<p><b>'+ok.length+'</b> listas para importar'+(bad.length?' · <b>'+bad.length+'</b> con errores (se omiten)':'')+'.</p>'
        +(ok.length?'<table class="inventory-table inventory-import-review"><thead><tr><th>SKU</th><th>Producto</th><th>Existencia</th><th>Controles</th></tr></thead><tbody>'+ok.slice(0,8).map(function(x){return '<tr><td>'+esc(x.data.sku)+'</td><td>'+esc(x.data.name)+'</td><td>'+(x.data.stock>0?fmt(x.data.stock)+(x.data.lot?' · lote '+esc(x.data.lot):''):'—')+'</td><td>'+esc(controlChips(x.data))+'</td></tr>';}).join('')+(ok.length>8?'<tr><td colspan="4">… y '+(ok.length-8)+' más</td></tr>':'')+'</tbody></table>':'')
        +(warn.length?'<ul class="inventory-warning-list">'+warn.slice(0,10).map(function(x){return '<li>Línea '+x.line+' ('+esc(x.data.sku)+'): '+esc(x.warnings.join('; '))+'</li>';}).join('')+(warn.length>10?'<li>… y '+(warn.length-10)+' avisos más</li>':'')+'</ul>':'')
        +(bad.length?'<ul class="inventory-error-list">'+bad.slice(0,20).map(function(x){return '<li>Línea '+x.line+' ('+esc(x.data.sku||'sin SKU')+'): '+esc(x.errors.join('; '))+'</li>';}).join('')+(bad.length>20?'<li>… y '+(bad.length-20)+' más</li>':'')+'</ul>':'');go.disabled=!ok.length;}
    d.querySelector('[data-template]').onclick=function(){var blob=new Blob(['﻿'+IMPORT_COLUMNS.join(',')+'\nRES-A2,Resina A2,material,jeringa,350,caja,10,7501234567890,5,20,12,sí,sí,no,no,L-2026-01,2027-06-30\nGUA-M,Guantes M,material,pieza,2,caja,100,,100,300,250,no,no,no,no,,\n'],{type:'text/csv'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='plantilla-insumos.csv';a.click();setTimeout(function(){URL.revokeObjectURL(a.href);},2000);};
    form.elements.file.onchange=async function(){var f=form.elements.file.files[0];matrix=null;review();if(!f)return;if(f.size>2000000){prev.innerHTML='<p class="inventory-error">El archivo pesa más de 2 MB.</p>';return;}matrix=parseCsv(await f.text());review();};
    ['dLot','dExpiry','dTrace'].forEach(function(n){form.elements[n].onchange=function(){if(n==='dExpiry'&&form.elements.dExpiry.checked)form.elements.dLot.checked=true;if(n==='dTrace'&&form.elements.dTrace.checked)form.elements.dLot.checked=true;if(n==='dLot'&&!form.elements.dLot.checked){form.elements.dExpiry.checked=false;form.elements.dTrace.checked=false;}review();};});
    function legacyImport(rows,loc){return (async function(){var done=0,failed=[];for(var i=0;i<rows.length;i++){var x=rows[i].data,created=null;try{created=await q(window.sb.from('smyl_inventory_items').insert({tenant_id:state.tenant,sku:x.sku,name:x.name,category:x.category,unit:x.unit,barcode:x.barcode,reference_cost:x.cost,package_label:x.packQty!=null?x.label:'',package_quantity:x.packQty,track_lot:false,track_expiry:false,track_serial:false,requires_patient_trace:false,created_by:state.actor}).select('id').single());if(x.stock>0)await rpc('smyl_register_initial_stock',{p_item_id:created.id,p_location_id:loc,p_quantity:x.stock,p_lot_code:'',p_expires_on:null,p_unit_cost:x.cost,p_idempotency_key:crypto.randomUUID()});if((x.min||x.target)&&loc)await q(window.sb.from('smyl_inventory_reorder_levels').upsert({tenant_id:state.tenant,location_id:loc,item_id:created.id,minimum_quantity:x.min||0,target_quantity:Math.max(x.target||0,x.min||0),updated_by:state.actor,updated_at:new Date().toISOString()}));done++;}catch(err){failed.push(x.sku+': '+error(err));}}return {done:done,failed:failed};})();}
    form.onsubmit=once(form,async function(){if(!parsed||!parsed.length)return;var loc=form.elements.loc.value,needsLoc=parsed.some(function(x){return x.data.stock>0||x.data.min>0||x.data.target>0;});if(needsLoc&&!loc){notify('Elige la ubicación para la existencia y los mínimos.','error');return;}
      var rows=parsed.map(function(r){var x=r.data;return {sku:x.sku,name:x.name,category:x.category,unit:x.unit,reference_cost:x.cost,package_label:x.packQty!=null?x.label:'',package_quantity:x.packQty,barcode:x.barcode,minimum:x.min,target:x.target,quantity:x.stock,lot_code:x.lot,expires_on:x.expires,track_lot:x.trackLot,track_expiry:x.trackExpiry,track_serial:x.trackSerial,requires_patient_trace:x.trace};});
      var params={p_location_id:loc||null,p_rows:rows},op;try{op=await resolveIdentity(scope,JSON.stringify(params),function(o){return o.id;});}catch(err){if(err&&err.code==='already_done'){close();await reload(err.message);return;}throw err;}
      try{var res=await rpc('smyl_import_inventory_items',{p_batch_id:op.id,p_location_id:params.p_location_id,p_rows:rows});release(scope);close();await reload('Importación terminada: '+res.items+(res.items===1?' insumo':' insumos')+(res.replayed?' (ya estaba registrada)':'')+'. Todo se guardó junto.');}
      catch(err){
        if(missingRpc(err)){var withControls=parsed.some(function(r){return r.data.trackLot||r.data.trackExpiry||r.data.trackSerial||r.data.trace;});if(withControls){notify('El servidor aún no tiene la actualización de inventario necesaria para importar con controles. Importa sin controles o actualiza primero.','error');return;}var legacy=await legacyImport(parsed,loc);close();await reload('Importación terminada: '+legacy.done+' de '+parsed.length+' insumos.'+(legacy.failed.length?' Con error: '+legacy.failed.slice(0,3).join(' | '):''));return;}
        if(ambiguous(err)){op.unresolved=true;if(await operationFound(op.id)){release(scope);close();await reload('La importación sí se registró (la respuesta se había perdido). No se repitió.');return;}notify('No pudimos confirmar si la importación se guardó. Pulsa «Importar» otra vez: se usa la misma operación y no se duplicará.','error');return;}
        notify(error(err),'error');}
    });
  }
  function openLabels(){
    var items=state.items.filter(function(x){return x.active;});
    var d=dialog('<form class="inventory-order-form"><h2>Etiquetas con código de barras</h2><p>Se imprime el código de barras del insumo (o su SKU si no tiene). Elige qué imprimir.</p><div class="inventory-actions"><button type="button" data-all>Seleccionar todo</button></div><div class="inventory-simple-list" style="max-height:40vh;overflow:auto">'+(items.length?items.map(function(x){return '<label><input type="checkbox" name="i" value="'+x.id+'"> '+esc(x.name)+' <small>'+esc(x.barcode||x.sku)+'</small></label>';}).join(''):'<p>No hay insumos.</p>')+'</div><div class="inventory-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Imprimir</button></div></form>'),form=d.querySelector('form');
    d.querySelector('[data-all]').onclick=function(){form.querySelectorAll('input[name=i]').forEach(function(c){c.checked=true;});};
    form.onsubmit=function(e){e.preventDefault();var ids=Array.prototype.map.call(form.querySelectorAll('input[name=i]:checked'),function(c){return c.value;});if(!ids.length){notify('Elige al menos un insumo.','error');return;}
      var cards=ids.map(function(id){var it=by(state.items,id),code=it.barcode||it.sku,svg=barcodeSvg(code,50);return '<div class="l"><b>'+esc(it.name)+'</b>'+(svg||'<i>Código no imprimible</i>')+'<span>'+esc(code)+'</span></div>';}).join('');
      var html='<!doctype html><meta charset="utf-8"><title>Etiquetas</title><style>body{margin:8mm;font:11px system-ui,sans-serif}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:4mm}.l{border:1px dashed #999;padding:3mm;text-align:center;break-inside:avoid}.l b{display:block;font-size:11px;margin-bottom:2mm;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}.l svg{width:100%;height:14mm}.l span{font:11px monospace}</style><div class="g">'+cards+'</div><script>onload=function(){print();}<\/script>';
      var w=window.open('','_blank');if(!w){notify('El navegador bloqueó la ventana de impresión.','error');return;}w.document.open();w.document.write(html);w.document.close();close();};
  }
  function openSendOrder(order){if(window.SmylInventoryProcurement)return window.SmylInventoryProcurement.openLegacyMessage(order);
    if(!order)return;var sup=by(state.suppliers,order.supplier_id),loc=by(state.locations,order.destination_location_id),lines=state.orderLines.filter(function(l){return l.purchase_order_id===order.id;}),text=orderMessage(order,sup,loc,lines,state.items),phone=waPhone(sup&&sup.phone),email=sup&&sup.email||'';
    var d=dialog('<form class="inventory-order-form"><h2>Enviar pedido al proveedor</h2><p>'+esc(sup?sup.name:'Proveedor')+'. Revisa el mensaje antes de enviarlo.</p><label>Mensaje<textarea name="msg" rows="9">'+esc(text)+'</textarea></label><div class="inventory-actions"><button type="button" data-close>Cerrar</button><button type="button" class="btn btn-secondary" data-copy>Copiar</button>'+(email?'<a class="btn btn-secondary" data-mail target="_blank" rel="noopener">Correo</a>':'')+(phone?'<a class="btn btn-primary" data-wa target="_blank" rel="noopener">WhatsApp</a>':'')+'</div>'+(phone||email?'':'<small>El proveedor no tiene teléfono ni correo guardado; copia el mensaje.</small>')+'</form>'),ta=d.querySelector('[name=msg]');
    var wa=d.querySelector('[data-wa]'),mail=d.querySelector('[data-mail]');
    function sync(){var t=ta.value;if(wa)wa.href='https://wa.me/'+phone+'?text='+encodeURIComponent(t);if(mail)mail.href='mailto:'+encodeURIComponent(email)+'?subject='+encodeURIComponent('Pedido '+(order.reference||''))+'&body='+encodeURIComponent(t);}
    ta.oninput=sync;sync();
    d.querySelector('[data-copy]').onclick=async function(){try{await navigator.clipboard.writeText(ta.value);notify('Mensaje copiado.','success');}catch(e){ta.select();}};
  }
  function openCount(){
    var locs=state.locations.filter(function(x){return x.active!==false;});
    var d=dialog('<form class="inventory-order-form"><h2>Conteo físico</h2><p>Una vez por semana basta: cuenta lo que hay en la ubicación y captura la cantidad real. Lo que dejes vacío no se modifica. Las diferencias se registran juntas como ajuste; si alguien mueve inventario mientras cuentas, SMYL te lo avisa antes de guardar.</p><label>Ubicación<select name="loc" required><option value="">Selecciona</option>'+options(locs,'name',state.location||(locs.length===1?locs[0].id:''))+'</select></label><div data-count-rows></div><div class="inventory-actions"><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit">Registrar ajustes</button></div></form>'),form=d.querySelector('form'),host=d.querySelector('[data-count-rows]'),counts={},rows=[],changed={},scope=newScope('count');
    function paint(){var loc=form.elements.loc.value;rows=state.lots.filter(function(r){return r.location_id===loc;});host.innerHTML=loc?(rows.length?'<table class="inventory-table"><thead><tr><th>Insumo</th><th>Lote</th><th>Sistema</th><th>Contado</th></tr></thead><tbody>'+rows.map(function(r){var it=by(state.items,r.item_id),k=r.item_id+'|'+(r.lot_id||''),ch=changed[k];return '<tr'+(ch?' class="inventory-count-changed"':'')+'><td>'+esc(it?it.name:'Insumo')+(ch?'<small role="alert"> · Cambió durante el conteo: antes '+fmt(ch.expected)+', ahora '+fmt(ch.current)+'. Vuelve a contarlo.</small>':'')+'</td><td>'+esc(r.lot_code||'—')+(r.serial_number?' · '+esc(r.serial_number):'')+'</td><td>'+fmt(r.on_hand)+'</td><td><input type="number" min="0" step="any" inputmode="decimal" data-k="'+esc(k)+'" value="'+esc(counts[k]==null?'':counts[k])+'" aria-label="Contado '+esc(it?it.name:'')+'"></td></tr>';}).join('')+'</tbody></table>':'<p>No hay existencias registradas en esta ubicación. Para dar de alta un producto nuevo usa «Registrar movimiento» o importa tu catálogo.</p>'):'';host.querySelectorAll('input[data-k]').forEach(function(i){i.oninput=function(){counts[i.dataset.k]=i.value;};});}
    // La referencia del conteo es el saldo vigente al elegir la ubicación, no el de hace horas.
    async function baseline(){var loc=form.elements.loc.value;changed={};counts={};if(!loc){paint();return;}host.innerHTML='<p role="status">Preparando el conteo con las existencias actuales…</p>';try{var fresh=await rpc('smyl_inventory_lot_stock',{p_location_id:loc})||[];state.lots=state.lots.filter(function(r){return r.location_id!==loc;}).concat(fresh);}catch(err){notify('No se pudo actualizar la existencia de la ubicación: '+error(err),'error');}paint();}
    form.elements.loc.onchange=baseline;if(form.elements.loc.value)baseline();else paint();
    form.onsubmit=once(form,async function(e){var loc=form.elements.loc.value;if(!loc){notify('Elige la ubicación.','error');return;}
      var lines=[];rows.forEach(function(r){var k=r.item_id+'|'+(r.lot_id||''),raw=counts[k];if(raw==null||String(raw).trim()==='')return;var n=Number(raw);if(!Number.isFinite(n)||n<0)return;lines.push({item_id:r.item_id,lot_id:r.lot_id||null,counted:n,expected:Number(r.on_hand||0)});});
      var diffs=countDiffs(rows,counts);
      if(!lines.length){notify('Captura al menos una cantidad contada.','error');return;}
      if(!diffs.length){notify('Las cantidades contadas coinciden con el sistema: no hay diferencias que registrar.','info');return;}
      var costs=referenceCosts(),impact=diffs.reduce(function(a,x){var c=costs[x.item_id];return a+(c==null?0:x.diff*c);},0);
      if(!await confirmAction({title:'¿Registrar '+diffs.length+(diffs.length===1?' diferencia':' diferencias')+'?',text:'Impacto estimado: '+money(impact)+'. Entradas y salidas se guardan juntas: o se aplican todas o ninguna. Los ajustes quedan en el libro de movimientos y no se pueden editar.',confirm:'Registrar ajustes',cancel:'Volver'}))return;
      var params={p_location_id:loc,p_lines:lines,p_reason:'Conteo físico '+new Date().toISOString().slice(0,10)},sig=JSON.stringify(params),op;
      try{op=await resolveIdentity(scope,sig);}catch(err){if(err&&err.code==='already_done'){close();await reload(err.message);return;}throw err;}
      try{var r=await rpc('smyl_post_inventory_count',Object.assign({p_id:op.id,p_idempotency_key:op.key},params));release(scope);close();await reload(r&&r.replayed?'Este conteo ya estaba registrado; no se repitió ningún ajuste.':'Conteo registrado: '+r.adjustments+(r.adjustments===1?' ajuste.':' ajustes.'));}
      catch(err){
        if(err&&(err.code==='40001'||err.hint==='count_conflict')){release(scope);var list=[];try{list=JSON.parse(err.details||err.detail||'[]');}catch(x){}changed={};list.forEach(function(c){var k=c.item_id+'|'+(c.lot_id||'');changed[k]=c;delete counts[k];});await baselineKeep(loc);notify('El inventario cambió mientras contabas ('+list.length+(list.length===1?' línea':' líneas')+'). Nada se guardó. Revisa las líneas marcadas, vuelve a contarlas y registra de nuevo.','error');return;}
        if(ambiguous(err)){op.unresolved=true;if(await operationFound(op.key)){release(scope);close();await reload('El conteo sí se registró (la respuesta se había perdido). No se repitió ningún ajuste.');return;}notify('No pudimos confirmar si el conteo se guardó. Pulsa «Registrar ajustes» otra vez: se usa la misma operación y no se duplicará.','error');return;}
        notify(error(err),'error');}
    });
    async function baselineKeep(loc){try{var fresh=await rpc('smyl_inventory_lot_stock',{p_location_id:loc})||[];state.lots=state.lots.filter(function(r){return r.location_id!==loc;}).concat(fresh);}catch(x){}paint();}
  }
  // Fase 5: conteo rápido semanal. Una cifra por producto; las diferencias se guardan juntas con el conteo físico de siempre.
  function countKey(){return 'smyl-inventory-quick-count-'+(window.tenantId||'');}
  function localCountAt(){try{return localStorage.getItem(countKey())||'';}catch(e){return '';}}
  function rememberCount(){try{localStorage.setItem(countKey(),new Date().toISOString());}catch(e){}}
  async function lastCountAt(){
    var best=localCountAt();
    try{var rows=await rpc('smyl_inventory_movements_page',{p_search:'Conteo',p_types:null,p_location_id:null,p_item_id:null,p_patient_id:null,p_from:null,p_to:null,p_limit:5,p_offset:0})||[];
      rows.forEach(function(m){if(!m.reversed&&/^Conteo/.test(m.reason||'')&&m.occurred_at&&(!best||Date.parse(m.occurred_at)>Date.parse(best)))best=m.occurred_at;});}catch(e){}
    return best;
  }
  async function renderWeekly(){
    var host=document.getElementById('inventory-weekly'),S=window.SmylInventorySimple;if(!host)return;
    if(!S||!state.canAdjust||!state.loaded||!state.items.some(function(i){return i.active&&i.usage_mode!=='tool';})){host.innerHTML='';return;}
    var at=await lastCountAt(),d=S.countDue(at);
    if(!d.due){host.innerHTML='';return;}
    host.innerHTML='<section class="inventory-weekly" role="status"><div><b>Toca contar tu inventario</b><span>'+esc(S.countDueText(d))+' Toma un par de minutos y mantiene los avisos al día.</span></div><button type="button" class="btn btn-primary" data-quick-count>Contar ahora</button></section>';
    host.querySelector('[data-quick-count]').onclick=openQuickCount;
  }
  function openQuickCount(){
    var S=window.SmylInventorySimple,locs=state.locations.filter(function(x){return x.active!==false;});
    if(!S||!locs.length){notify('Primero crea un almacén.','error');return;}
    var d=dialog('<form class="inventory-order-form inventory-quick"><h2>Conteo rápido</h2><p>Escribe cuántas hay ahora de cada producto. Lo que dejes vacío no se modifica.</p>'+(locs.length>1?'<label>Ubicación<select name="loc">'+options(locs,'name',state.location||locs[0].id)+'</select></label>':'<input type="hidden" name="loc" value="'+esc(locs[0].id)+'">')+'<div data-quick-rows role="status">Preparando el conteo con las existencias actuales…</div><div class="inventory-actions"><button type="button" class="btn btn-secondary" data-same hidden>Todo está igual</button><button type="button" data-close>Cancelar</button><button class="btn btn-primary" type="submit" disabled>Guardar conteo</button></div></form>'),form=d.querySelector('form'),host=d.querySelector('[data-quick-rows]'),rows=[],counts={},scope=newScope('quickcount'),submit=form.querySelector('[type=submit]'),same=form.querySelector('[data-same]');
    function paint(){
      host.removeAttribute('role');
      host.innerHTML=rows.length?rows.map(function(r){var m=S.modeInfo(r.mode);return '<label class="inventory-quick-row"><span><b>'+esc(r.name)+'</b><small>Sistema: '+fmt(r.system)+' '+esc(m.counted)+'</small></span><input type="text" inputmode="decimal" data-i="'+esc(r.item_id)+'" value="'+esc(counts[r.item_id]==null?'':counts[r.item_id])+'" aria-label="Hay ahora de '+esc(r.name)+'" placeholder="'+fmt(r.system)+'"></label>';}).join(''):'<p>No hay productos para contar aquí. Los que se cuentan por lote o caducidad usan «Conteo físico».</p>';
      submit.disabled=!rows.length;same.hidden=!rows.length;
      host.querySelectorAll('input[data-i]').forEach(function(i){i.oninput=function(){counts[i.dataset.i]=i.value;};});
    }
    async function baseline(){
      var loc=form.elements.loc.value;counts={};rows=[];submit.disabled=true;host.textContent='Preparando el conteo con las existencias actuales…';
      try{var fresh=await rpc('smyl_inventory_lot_stock',{p_location_id:loc})||[];state.lots=state.lots.filter(function(r){return r.location_id!==loc;}).concat(fresh);}catch(err){notify('No se pudo actualizar la existencia: '+error(err),'error');}
      rows=S.quickCountRows({items:state.items,lots:state.lots,locationId:loc});paint();
    }
    if(form.elements.loc.tagName==='SELECT')form.elements.loc.onchange=baseline;
    same.onclick=function(){rows.forEach(function(r){counts[r.item_id]=String(r.system);});paint();};
    baseline();
    form.onsubmit=once(form,async function(){
      var loc=form.elements.loc.value,bad=rows.filter(function(r){var n=S.parseCount(counts[r.item_id]);return n!==null&&!Number.isFinite(n);});
      if(bad.length){notify('Revisa «'+bad[0].name+'»: escribe solo un número.','error');return;}
      var typed=rows.filter(function(r){return S.parseCount(counts[r.item_id])!==null;}).length;
      if(!typed){notify('Escribe al menos una cantidad, o usa «Todo está igual».','error');return;}
      var lines=S.quickCountLines(rows,counts);
      if(!lines.length){rememberCount();close();state.weeklyDone=true;renderWeekly();notify('Todo coincide con el sistema. Conteo anotado.','info');return;}
      if(!await confirmAction({title:'¿Registrar '+lines.length+(lines.length===1?' diferencia':' diferencias')+'?',text:'Los ajustes se guardan juntos y quedan en el libro de movimientos; no se pueden editar.',confirm:'Guardar conteo',cancel:'Volver'}))return;
      var params={p_location_id:loc,p_lines:lines,p_reason:'Conteo rápido '+new Date().toISOString().slice(0,10)},sig=JSON.stringify(params),op;
      try{op=await resolveIdentity(scope,sig);}catch(err){if(err&&err.code==='already_done'){close();await reload(err.message);return;}throw err;}
      try{var r=await rpc('smyl_post_inventory_count',Object.assign({p_id:op.id,p_idempotency_key:op.key},params));release(scope);rememberCount();close();await reload(r&&r.replayed?'Este conteo ya estaba registrado.':'Conteo registrado: '+r.adjustments+(r.adjustments===1?' ajuste.':' ajustes.'));}
      catch(err){
        if(err&&(err.code==='40001'||err.hint==='count_conflict')){release(scope);await baseline();notify('El inventario cambió mientras contabas. Nada se guardó; vuelve a contar.','error');return;}
        if(ambiguous(err)){op.unresolved=true;if(await operationFound(op.key)){release(scope);rememberCount();close();await reload('El conteo sí se registró. No se repitió ningún ajuste.');return;}notify('No pudimos confirmar si se guardó. Pulsa «Guardar conteo» otra vez: no se duplicará.','error');return;}
        notify(error(err),'error');}
    });
  }
  function openOrder(opts){if(window.SmylInventoryProcurement)return window.SmylInventoryProcurement.openPurchase(opts);
    opts=opts||{};
    var suppliers=function(){return state.suppliers.filter(function(x){return x.active;});},
      draft=(opts.lines&&opts.lines.length?opts.lines:[{item_id:'',quantity:'',unit_cost:''}]).map(function(l){return {item_id:l.item_id||'',quantity:l.quantity==null?'':l.quantity,unit_cost:l.unit_cost==null?(by(state.items,l.item_id)&&by(state.items,l.item_id).reference_cost!=null?String(Number(by(state.items,l.item_id).reference_cost)):''):l.unit_cost};}),
      activeItems=state.items.filter(function(x){return x.active;}),
      d=dialog('<form class="inventory-order-form"><h2>Nueva orden de compra</h2><p>Lo solicitado. Los lotes y caducidades se capturan al recibir.</p>'
        +'<div class="inventory-form-grid">'
        +'<label><span class="smyl-field-label inventory-label-row">Proveedor <button type="button" class="inventory-link" data-new-supplier>+ Nuevo proveedor</button></span><select name="supplier" required></select></label>'
        +'<label>Destino<select name="destination" required><option value="">Selecciona</option>'+options(state.locations,'name',opts.destination||state.location)+'</select></label>'
        +'<div class="wide inventory-inline-supplier" data-supplier-box hidden><b>Nuevo proveedor</b><div class="inventory-form-grid"><label>Empresa<input name="newSupplierName" maxlength="140"></label><label><span class="smyl-field-label">Contacto <span class="inventory-optional">(opcional)</span></span><input name="newSupplierContact" maxlength="140"></label></div><div class="inventory-actions"><button type="button" class="btn btn-secondary" data-supplier-cancel>Cancelar</button><button type="button" class="btn btn-primary" data-supplier-save>Guardar proveedor</button></div></div>'
        +'<label><span class="smyl-field-label">Referencia <span class="inventory-optional">(opcional)</span></span><input name="reference" maxlength="100" placeholder="OC-2026-001"></label>'
        +'<label><span class="smyl-field-label">Entrega esperada <span class="inventory-optional">(opcional)</span></span><input name="expected" type="date"></label>'
        +'</div>'
        +'<section class="inventory-order-lines" aria-label="Insumos del pedido"><div class="inventory-order-lines-head"><b>Insumos del pedido</b><button type="button" class="inventory-link" data-add-missing hidden></button></div><div data-order-lines></div><button type="button" class="inventory-link" data-add-line>+ Agregar otro insumo</button></section>'
        +'<label class="wide inventory-order-notes"><span class="smyl-field-label">Notas <span class="inventory-optional">(opcional)</span></span><textarea name="notes" maxlength="2000" rows="2"></textarea></label>'
        +'<p class="inventory-form-error" role="alert" data-order-error hidden></p>'
        +'<div class="inventory-actions"><div class="inventory-order-total" aria-live="polite"><span data-total-lines></span><b data-total-amount></b></div><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary">Crear pedido</button></div></form>'),
      form=d.querySelector('form'),host=form.querySelector('[data-order-lines]'),supplierSel=form.querySelector('select[name="supplier"]'),destSel=form.querySelector('select[name="destination"]'),err=form.querySelector('[data-order-error]'),box=form.querySelector('[data-supplier-box]');
    function fail(text){err.textContent=text||'';err.hidden=!text;}
    function supplierOptions(selected){var list=suppliers();supplierSel.innerHTML='<option value="">'+(list.length?'Selecciona':'Aún no tienes proveedores')+'</option>'+options(list,'name',selected);if(selected)supplierSel.value=selected;}
    function capture(){host.querySelectorAll('[data-line]').forEach(function(row){var i=Number(row.dataset.line);draft[i]={item_id:row.querySelector('[data-field="item"]').value,quantity:row.querySelector('[data-field="quantity"]').value,unit_cost:row.querySelector('[data-field="cost"]').value};});}
    function totals(){var lines=0,sum=0,missing=0;draft.forEach(function(l){if(l.item_id&&Number(l.quantity)>0){lines++;if(l.unit_cost!==''&&Number(l.unit_cost)>=0)sum+=Number(l.quantity)*Number(l.unit_cost);else missing++;}});form.querySelector('[data-total-lines]').textContent=lines+(lines===1?' insumo':' insumos')+(missing&&lines?' · '+missing+' sin costo':'');form.querySelector('[data-total-amount]').textContent=(sum?money(sum)+' estimado':'Sin costo estimado');}
    function missingItems(){var chosen=new Set(draft.map(function(l){return l.item_id;})),loc=destSel.value,seen={};return state.snapshot.filter(function(x){if(!x.below_minimum||chosen.has(x.item_id)||seen[x.item_id])return false;if(loc&&x.location_id!==loc)return false;seen[x.item_id]=1;return suggestedPurchase(x)>0;});}
    function renderLines(){
      var chosenElsewhere=function(index){return new Set(draft.map(function(l,i){return i===index?'':l.item_id;}).filter(Boolean));};
      host.innerHTML='<div class="inventory-order-line inventory-order-line-head" aria-hidden="true"><span>Insumo</span><span>Cantidad</span><span>Costo unit. (IVA incl.)</span><span></span></div>'+draft.map(function(l,index){var taken=chosenElsewhere(index),item=by(state.items,l.item_id);return '<div class="inventory-order-line" data-line="'+index+'"><label><span class="inventory-sr">Insumo</span><select data-field="item" aria-label="Insumo '+(index+1)+'"><option value="">Selecciona</option>'+options(activeItems.filter(function(x){return !taken.has(x.id);}),'name',l.item_id)+'</select></label><label><span class="inventory-sr">Cantidad</span><input data-field="quantity" type="number" min="0.001" step="0.001" inputmode="decimal" aria-label="Cantidad '+(index+1)+'" placeholder="'+(item?esc(item.unit):'0')+'" value="'+esc(String(l.quantity))+'"></label><label><span class="inventory-sr">Costo unitario</span><span class="inventory-money"><i>$</i><input data-field="cost" type="number" min="0" step="0.01" inputmode="decimal" aria-label="Costo unitario con IVA incluido '+(index+1)+'" value="'+esc(String(l.unit_cost))+'"></span></label><button type="button" class="inventory-line-remove" data-remove-line="'+index+'" aria-label="Quitar insumo '+(index+1)+'"'+(draft.length===1?' disabled':'')+'>×</button></div>';}).join('');
      var missing=missingItems(),btn=form.querySelector('[data-add-missing]');btn.hidden=!missing.length;btn.textContent=missing.length?'Agregar faltantes ('+missing.length+')':'';totals();
    }
    supplierOptions(opts.supplier||(suppliers().length===1?suppliers()[0].id:''));
    if(!suppliers().length){box.hidden=false;}
    form.querySelector('[data-new-supplier]').onclick=function(){box.hidden=false;form.elements.newSupplierName.focus();};
    form.querySelector('[data-supplier-cancel]').onclick=function(){box.hidden=true;form.elements.newSupplierName.value='';form.elements.newSupplierContact.value='';};
    form.querySelector('[data-supplier-save]').onclick=async function(){var name=form.elements.newSupplierName.value.trim();if(name.length<2){fail('Escribe el nombre de la empresa.');return;}fail('');var btn=this;btn.disabled=true;try{var row=await q(window.sb.from('smyl_inventory_suppliers').insert({tenant_id:state.tenant,name:name,contact_name:form.elements.newSupplierContact.value.trim(),created_by:state.actor}).select('*').single());if(row){state.suppliers.push(row);supplierOptions(row.id);box.hidden=true;form.elements.newSupplierName.value='';form.elements.newSupplierContact.value='';}}catch(e2){fail('No se pudo guardar el proveedor: '+error(e2));}finally{btn.disabled=false;}};
    form.querySelector('[data-add-line]').onclick=function(){capture();draft.push({item_id:'',quantity:'',unit_cost:''});renderLines();var rows=host.querySelectorAll('[data-line]');rows[rows.length-1].querySelector('select').focus();};
    form.querySelector('[data-add-missing]').onclick=function(){capture();var add=missingItems();draft=draft.filter(function(l){return l.item_id||Number(l.quantity)>0||l.unit_cost!=='';});add.forEach(function(x){draft.push({item_id:x.item_id,quantity:suggestedPurchase(x),unit_cost:''});});if(!draft.length)draft.push({item_id:'',quantity:'',unit_cost:''});renderLines();};
    host.onchange=function(e){if(!e.target.matches('[data-field]'))return;capture();if(e.target.dataset.field==='item'){var lineRow=e.target.closest('[data-line]'),lineIndex=Number(lineRow.dataset.line),chosen=by(state.items,draft[lineIndex].item_id);if(chosen&&chosen.reference_cost!=null&&draft[lineIndex].unit_cost==='')draft[lineIndex].unit_cost=String(Number(chosen.reference_cost));renderLines();}else totals();};
    host.oninput=function(e){if(e.target.matches('[data-field="quantity"],[data-field="cost"]')){capture();totals();}};
    host.onclick=function(e){var b=e.target.closest('[data-remove-line]');if(!b||draft.length===1)return;capture();draft.splice(Number(b.dataset.removeLine),1);renderLines();};
    destSel.onchange=function(){renderLines();};
    renderLines();
    form.onsubmit=async function(e){
      e.preventDefault();fail('');capture();var f=new FormData(form),lines=[];
      if(!f.get('supplier')){fail('Elige el proveedor o crea uno nuevo.');return;}
      if(!f.get('destination')){fail('Elige la ubicación de destino.');return;}
      for(var i=0;i<draft.length;i++){var l=draft[i];if(!l.item_id&&!(Number(l.quantity)>0)&&l.unit_cost==='')continue;if(!l.item_id||!(Number(l.quantity)>0)){fail('Completa insumo y cantidad en la línea '+(i+1)+', o quítala.');return;}if(l.unit_cost!==''&&!(Number(l.unit_cost)>=0)){fail('El costo de la línea '+(i+1)+' no es válido.');return;}lines.push({item_id:l.item_id,quantity:Number(l.quantity),unit_cost:l.unit_cost===''?null:Number(l.unit_cost)});}
      if(!lines.length){fail('Agrega al menos un insumo al pedido.');return;}
      try{await rpc('smyl_create_purchase_order',{p_id:crypto.randomUUID(),p_supplier_id:f.get('supplier'),p_destination_location_id:f.get('destination'),p_reference:f.get('reference'),p_expected_on:f.get('expected')||null,p_notes:f.get('notes'),p_lines:lines});close();await reload('Orden de compra creada con '+lines.length+(lines.length===1?' insumo.':' insumos.'));}catch(err2){fail(error(err2));}
    };
  }
  function openReceive(order){if(window.SmylInventoryRouting&&(!state.canReceive||!state.canManage)){notify('Tu rol no puede registrar recepciones.','error');return;}var lines=state.orderLines.filter(function(x){return x.purchase_order_id===order.id&&Number(x.received_quantity)<Number(x.ordered_quantity);}),d=dialog('<form><h2>Recibir compra</h2><p>Confirma cantidades, lote y caducidad. Esta recepción generará una entrada inmutable.</p><div class="inventory-receive-lines">'+lines.map(function(l){var i=by(state.items,l.item_id),remaining=Number(l.ordered_quantity)-Number(l.received_quantity);return '<fieldset data-line="'+l.id+'"><legend>'+esc(i?i.name:'Insumo')+' · pendiente '+fmt(remaining)+'</legend><div class="inventory-form-grid">'+(i&&i.track_serial?'<p class="wide inventory-serial-note">Cada pieza lleva su propia serie. Captura la serie de cada pieza que llegó; deja en blanco las que no llegaron.</p>':'<label>Cantidad<input name="qty-'+l.id+'" type="number" min="0" max="'+remaining+'" step="0.001" value="'+remaining+'"></label>')+(i&&i.track_lot?'<label>Lote<input name="lot-'+l.id+'" maxlength="100" required></label>':'')+(i&&i.track_expiry?'<label>Caducidad<input name="expiry-'+l.id+'" type="date" required></label>':'')+(i&&i.track_serial?Array.from({length:Math.max(1,Math.floor(remaining))},function(_,n){return '<label>Serie de la pieza '+(n+1)+'<input name="serial-'+l.id+'-'+n+'" maxlength="140"'+(n===0?'':'')+'></label>';}).join(''):'')+'</div></fieldset>';}).join('')+'</div><div class="inventory-actions"><button type="button" class="btn btn-secondary" data-close>Cancelar</button><button class="btn btn-primary">Confirmar recepción</button></div></form>');var receiptId=crypto.randomUUID(),receiptKey=crypto.randomUUID(),receiving=false;d.querySelector('form').onsubmit=async function(e){e.preventDefault();if(receiving)return;var f=new FormData(e.currentTarget),payload=[],serialSeen={};lines.forEach(function(l){var it=by(state.items,l.item_id);if(it&&it.track_serial){var remaining=Math.max(1,Math.floor(Number(l.ordered_quantity)-Number(l.received_quantity)));for(var n=0;n<remaining;n++){var serial=String(f.get('serial-'+l.id+'-'+n)||'').trim();if(!serial)continue;var key=(f.get('lot-'+l.id)||'')+'|'+serial.toLowerCase();if(serialSeen[key]){payload.dup=serial;}serialSeen[key]=1;payload.push({line_id:l.id,quantity:1,lot_code:f.get('lot-'+l.id)||'',expires_on:f.get('expiry-'+l.id)||null,serial_number:serial});}}else{var qty=Number(f.get('qty-'+l.id)||0);if(qty>0)payload.push({line_id:l.id,quantity:qty,lot_code:f.get('lot-'+l.id)||'',expires_on:f.get('expiry-'+l.id)||null,serial_number:''});}});if(payload.dup){notify('La serie «'+payload.dup+'» se capturó dos veces: cada pieza tiene una serie distinta.','error');return;}if(!payload.length){notify('Captura al menos una cantidad o serie recibida.','error');return;}receiving=true;var submit=d.querySelector('button:not([type])');if(submit)submit.disabled=true;try{await rpc('smyl_receive_purchase_order',{p_order_id:order.id,p_movement_id:receiptId,p_idempotency_key:receiptKey,p_receipt_lines:payload});close();await reload('Compra recibida; existencias y lotes actualizados.');}catch(err){notify(error(err),'error');}finally{receiving=false;if(submit)submit.disabled=false;}};}
  async function cancelOrder(order){if(!await confirmAction({title:'¿Cancelar este pedido?',text:'Se cancela sin recibir nada; las existencias no cambian.',confirm:'Cancelar pedido',cancel:'Volver',danger:true}))return;try{await rpc('smyl_cancel_purchase_order',{p_order_id:order.id,p_expected_revision:order.revision});await reload('Pedido cancelado.');}catch(e){await reload();notify(error(e),'error');}}
  async function reverseMovement(id){var answer=await confirmAction({title:'Corregir este movimiento',text:'Se creará un movimiento compensatorio; el registro original no se modifica.',reason:'Motivo de la corrección',confirm:'Registrar corrección'});if(!answer)return;var reason=answer.reason,scope='reverse:'+id,op;try{op=await resolveIdentity(scope,reason);}catch(e0){if(e0&&e0.code==='already_done'){await reload(e0.message);return;}throw e0;}try{await rpc('smyl_reverse_inventory_movement',{p_movement_id:id,p_reversal_id:op.id,p_idempotency_key:op.key,p_reason:reason});release(scope);await reload('Movimiento compensado sin alterar el registro original.');}catch(e){if(ambiguous(e)){op.unresolved=true;if(await operationFound(op.key)){release(scope);await reload('La corrección sí se registró (la respuesta se había perdido).');return;}}notify(error(e),'error');}}

  function mountKits(){var grid=document.querySelector('[data-inventory-panel="catalog"] .inventory-catalog-grid');if(!grid||document.getElementById('inventory-kits'))return;var card=el('article','inventory-card inventory-catalog-wide');card.innerHTML='<div class="inventory-section-title"><div><span class="pro-eyebrow">PREPARACIÓN CLÍNICA</span><h2>Kits por tratamiento</h2><p>Define una vez los materiales habituales; al atender, sólo ajustas lo que realmente se utilizó.</p></div><button id="inventory-add-kit" hidden>Agregar o ajustar</button></div><div id="inventory-kits" class="inventory-kits"></div>';grid.prepend(card);card.querySelector('#inventory-add-kit').onclick=openServiceMaterial;}
  function selectSection(tab) {
    state.tab = tab;
    render();
    const back = document.querySelector('[data-inventory-panel="'+tab+'"] [data-back-products]');
    const target = back || document.querySelector('[data-inventory-tab="'+tab+'"]');
    if (target) target.focus();
  }
  function build() {
    const page = el('section','pantalla inventory-page');
    page.id = 'p-inventario';
    page.innerHTML = `
      <div id="inventory-feedback" aria-live="polite"></div>
      <nav class="inventory-tabs">
        <button type="button" data-inventory-tab="stock" aria-selected="true">Productos</button>
        <button type="button" data-inventory-tab="orders">Compras</button>
        <button type="button" data-inventory-tab="suppliers">Proveedores</button>
        <button type="button" data-inventory-tab="movements">Movimientos</button>
      </nav>
      <section data-inventory-panel="stock">
        <div class="inventory-section-title inventory-product-heading"><h2>Productos</h2>
          <div class="inventory-actions"><button type="button" class="inventory-link" data-section="catalog" data-focus="inventory-locations" data-admin-only hidden>Almacenes</button><button type="button" class="inventory-link" data-section="catalog" data-focus="inventory-kits" data-admin-only hidden>Kits</button><details class="inventory-product-tools"><summary>Más opciones</summary><div>
            <button data-section="catalog">Administrar catálogo</button><button data-section="costs">Costos y uso</button><button type="button" data-starter-menu data-admin-only hidden>Productos típicos</button>
          </div></details><button type="button" class="btn btn-primary" id="inventory-create-product" hidden>Agregar producto</button></div>
        </div>
        <div id="inventory-context" class="inventory-context" aria-live="polite"></div><div id="inventory-readiness"></div><div id="inventory-weekly"></div>
        <div class="inventory-toolbar"><input id="inventory-search" type="search" placeholder="Buscar producto o código" aria-label="Buscar producto o código">
          <select id="inventory-location" aria-label="Filtrar ubicación"><option value="">Todas las ubicaciones</option></select></div>
        <div class="inventory-stock-filters" role="group" aria-label="Filtrar productos">
          <button type="button" data-stock-filter="all" aria-pressed="true">Todos</button>
          <button type="button" data-stock-filter="low">Por reponer <span></span></button>
          <button type="button" data-stock-filter="expiry">Caducidad <span></span></button>
          <button type="button" data-stock-filter="stale">Sin movimiento <span></span></button></div>
        <label id="inventory-range-field" hidden>Plazo de caducidad <select id="inventory-expiry-range"></select></label>
        <div id="inventory-alerts" class="inventory-alerts"></div><div id="inventory-stock"></div>
      </section>
      <section data-inventory-panel="orders" hidden><div class="inventory-section-title"><h2>Órdenes y recepciones</h2>
        <button class="btn btn-primary" id="inventory-new-order" hidden>Preparar pedido</button></div><div id="inventory-orders" class="inventory-order-list"></div></section>
      <section data-inventory-panel="suppliers" hidden><article class="inventory-card"><div class="inventory-section-title"><h2>Proveedores</h2><button id="inventory-add-supplier" hidden>Agregar proveedor</button></div><div id="inventory-suppliers" class="inventory-simple-list"></div></article></section>
      <section data-inventory-panel="movements" hidden><div class="inventory-section-title"><h2>Libro de movimientos</h2><div class="inventory-actions">
        <button type="button" id="inventory-quick-count" hidden>Conteo rápido</button><button type="button" id="inventory-count" hidden>Conteo físico</button><button type="button" id="inventory-new-movement" hidden>Otros movimientos</button>
        <button class="btn btn-primary" id="inventory-use-material">Registrar uso de material</button></div></div><div class="inventory-history-filters" role="search" aria-label="Buscar en el historial">
          <label class="inventory-history-search"><span>Buscar</span><input id="inventory-history-q" type="search" placeholder="Producto, lote, serie o motivo" autocomplete="off"></label>
          <label><span>Tipo</span><select id="inventory-history-type"><option value="">Todos</option><option value="receipt">Recepciones</option><option value="consumption">Consumos</option><option value="transfer">Traslados</option><option value="waste">Mermas</option><option value="adjustment_in">Ajustes de entrada</option><option value="adjustment_out">Ajustes de salida</option><option value="reversal">Correcciones</option></select></label>
          <label><span>Ubicación</span><select id="inventory-history-location"><option value="">Todas</option></select></label>
          <label><span>Desde</span><input id="inventory-history-from" type="date"></label><label><span>Hasta</span><input id="inventory-history-to" type="date"></label>
          <button type="button" class="inventory-link" id="inventory-history-clear" hidden>Limpiar filtros</button></div>
        <p id="inventory-history-summary" class="inventory-history-summary" role="status" aria-live="polite"></p>
        <div id="inventory-movements" class="inventory-movement-list"></div><div id="inventory-history-more" class="inventory-history-more"></div></section>
      <section data-inventory-panel="catalog" hidden><button type="button" class="inventory-back" data-back-products>← Productos</button><div id="inventory-catalog-body"><div class="inventory-catalog-grid">
        <article class="inventory-card inventory-catalog-wide"><div class="inventory-section-title"><h2>Insumos</h2><div class="inventory-actions"><button id="inventory-import" hidden>Importar CSV</button><button id="inventory-labels">Etiquetas</button><button id="inventory-add-item" hidden>Agregar producto</button></div></div><div id="inventory-items" class="inventory-simple-list"></div></article>
        <article class="inventory-card"><div class="inventory-section-title"><h2>Ubicaciones</h2><button id="inventory-add-location" hidden>Agregar ubicación</button></div><div id="inventory-locations" class="inventory-simple-list"></div></article></div></div></section>
      <section data-inventory-panel="costs" hidden><button type="button" class="inventory-back" data-back-products>← Productos</button><div id="inventory-stock-value"></div><div id="inventory-costs"></div></section>
      <dialog id="inventory-dialog" class="inventory-dialog"></dialog><dialog id="inventory-confirm" class="inventory-dialog inventory-confirm"></dialog>`;
    document.querySelector('.contenido').append(page);
    page.querySelectorAll('[data-inventory-tab]').forEach(b=>b.onclick=()=>selectSection(b.dataset.inventoryTab));
    page.querySelectorAll('[data-back-products]').forEach(b=>b.onclick=()=>selectSection('stock'));
    page.querySelectorAll('[data-section]').forEach(b=>b.onclick=()=>{ const menu=b.closest('details'); if(menu) menu.open=false; selectSection(b.dataset.section); if(b.dataset.focus){ const target=document.getElementById(b.dataset.focus); if(target){ const card=target.closest('article')||target; card.scrollIntoView({block:'start'}); } } });
    page.querySelectorAll('[data-stock-filter]').forEach(b=>b.onclick=()=>{state.stockFilter=b.dataset.stockFilter; state.expiryRange='all'; renderStock();});
    page.querySelector('#inventory-expiry-range').onchange=e=>{state.expiryRange=e.target.value; renderStock();};
    page.querySelector('#inventory-new-movement').onclick=()=>openMovement();
    page.querySelector('#inventory-use-material').onclick=()=>openKitConsumption({});
    page.querySelector('#inventory-new-order').onclick=()=>openOrder();
    page.querySelector('#inventory-create-product').onclick=()=>openItem();
    const starterMenu=page.querySelector('[data-starter-menu]');if(starterMenu){starterMenu.hidden=!window.SmylInventorySimple;starterMenu.onclick=()=>openStarter();}
    page.querySelector('#inventory-add-item').onclick=()=>openItem();
    page.querySelector('#inventory-import').onclick=openImport;
    page.querySelector('#inventory-labels').onclick=openLabels;
    page.querySelector('#inventory-add-supplier').onclick=()=>openSupplier();
    page.querySelector('#inventory-add-location').onclick=()=>openLocation();
    bindHistoryFilters();
    page.querySelector('#inventory-search').oninput=renderStock;
    page.querySelector('#inventory-location').onchange=e=>{state.location=e.target.value;renderStock();};
    page.querySelector('#inventory-dialog').onclick=e=>{if(e.target===e.currentTarget)e.currentTarget.close();};
  }
  function navigation(){window.TITULOS.inventario='Inventario';var primary=document.querySelector('.pro-primary-nav');if(primary&&!primary.querySelector('[onclick="ir(\'inventario\')"]')){var b=el('button','nav-item','Inventario');b.type='button';b.setAttribute('onclick',"ir('inventario')");var agenda=primary.querySelector('[onclick="ir(\'agenda\')"]');if(agenda)agenda.after(b);else primary.append(b);}var mobile=document.querySelector('.pro-mobile-nav');if(mobile&&!mobile.querySelector('[onclick="ir(\'inventario\')"]')){var m=el('button','nav-item','Inventario');m.type='button';m.setAttribute('onclick',"ir('inventario')");var a=mobile.querySelector('[onclick="ir(\'agenda\')"]');if(a)a.after(m);else mobile.append(m);}}
  function reorderMode(){var canRequest=!!(state.purchasingPolicy&&state.purchasingPolicy.configured&&state.purchasingPolicy.can_request&&state.purchasingPolicy.mode==='centralized'&&!state.purchasingPolicy.can_central);var canOrder=state.purchasingPolicy?(state.purchasingPolicy.can_buy||canRequest):state.canPurchase;return {canOrder:!!canOrder,canRequest:canRequest};}
  function startReorder(row){if(!row)return;openOrder({supplier:usualSupplier(row.item_id),destination:row.location_id,lines:[{item_id:row.item_id,quantity:suggestedPurchase(row)}]});}
  function initUx(){if(!window.SmylInventoryUx)return;window.SmylInventoryUx.init({confirm:confirmAction,state:state,rpc:rpc,q:q,dialog:dialog,close:close,reload:reload,notify:notify,error:error,once:once,by:by,fmt:fmt,money:money,date:date,usableQty:usableQty,expiredQty:expiredQty,suggestedPurchase:suggestedPurchase,reorderMode:reorderMode,startReorder:startReorder,openReceive:openReceive,openUse:openKitConsumption,openReorder:openReorder,openItem:openItem,openLocation:openLocation,openImport:openImport,openSupplier:openSupplier,selectSection:selectSection,referenceCosts:referenceCosts,orderStatus:orderStatus,types:TYPES,render:render});}
  function init(){build();mountKits();initUx();if(window.SmylInventoryProcurement)window.SmylInventoryProcurement.init({state:state,q:q,rpc:rpc,dialog:dialog,close:close,reload:reload,notify:notify,error:error,openItem:openItem,openImport:openImport,openLabels:openLabels,orderStatus:orderStatus,usualSupplier:usualSupplier,suggestedPurchase:suggestedPurchase,openReceive:openReceive,cancelOrder:cancelOrder,confirmAction:confirmAction,waPhone:waPhone});navigation();window.addEventListener('smyl:appointment-completed',function(e){var app=e&&e.detail&&e.detail.appointment;if(app)suggestMaterialAfterClose(app);});var previous=window.ir;window.ir=function(route){var r=previous(route);if(route==='inventario'){state.tab='stock';state.stockFilter='all';state.expiryRange='all';var search=document.getElementById('inventory-search');if(search)search.value='';if(search&&state.loaded&&state.tenant===window.tenantId)render();var sel=document.getElementById('inventory-location');if(sel&&state.locations.length){sel.innerHTML='<option value="">Todas las ubicaciones</option>'+options(state.locations,'name',state.location);sel.value=state.location;}load(false).then(function(){var x=document.getElementById('inventory-location');if(x){x.innerHTML='<option value="">Todas las ubicaciones</option>'+options(state.locations,'name',state.location);x.value=state.location;}});}return r;};window.SmylInventory=Object.freeze({reload:function(){return reload();},openRanOut:function(){return openRanOutFlow();},forecastFor:forecastFor,finishItem:finishOne,depletedItem:depletedItem,consumptionStatus:consumptionStatus,consumptionBatch:consumptionBatch,consumptionDetail:consumptionDetail,openConsumption:function(context){window.ir('inventario');var attempts=0;function ready(){if(state.loaded&&!state.loading){if(!state.canConsume){notify('Tu rol puede consultar inventario, pero no registrar consumos.','error');return;}openKitConsumption(context||{});return;}if(attempts++<120)setTimeout(ready,50);else notify('No fue posible preparar el registro de materiales.','error');}ready();return true;}});}
  function enhanceSemantics(){var page=document.getElementById('p-inventario');if(!page)return;var tablist=page.querySelector('.inventory-tabs'),tabs=Array.from(page.querySelectorAll('[data-inventory-tab]')),panels=Array.from(page.querySelectorAll('[data-inventory-panel]'));if(tablist){tablist.setAttribute('role','tablist');tablist.setAttribute('aria-label','Secciones de inventario');}tabs.forEach(function(tab,index){var name=tab.dataset.inventoryTab,panel=panels.find(function(candidate){return candidate.dataset.inventoryPanel===name;});tab.id='inventory-tab-'+name;tab.setAttribute('role','tab');if(panel){panel.id='inventory-panel-'+name;tab.setAttribute('aria-controls',panel.id);panel.setAttribute('aria-labelledby',tab.id);}tab.onkeydown=function(event){var next=index;if(event.key==='ArrowRight'||event.key==='ArrowDown')next=(index+1)%tabs.length;else if(event.key==='ArrowLeft'||event.key==='ArrowUp')next=(index-1+tabs.length)%tabs.length;else if(event.key==='Home')next=0;else if(event.key==='End')next=tabs.length-1;else return;event.preventDefault();state.tab=tabs[next].dataset.inventoryTab;render();tabs[next].focus();};});panels.forEach(function(panel){if(panel.hasAttribute('aria-labelledby')){panel.setAttribute('role','tabpanel');panel.setAttribute('tabindex','0');}else{panel.setAttribute('aria-label',panel.dataset.inventoryPanel==='costs'?'Costos y uso':'Administrar catálogo');}});}
  if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',init);document.addEventListener('DOMContentLoaded',enhanceSemantics);}else{init();enhanceSemantics();}
})();
