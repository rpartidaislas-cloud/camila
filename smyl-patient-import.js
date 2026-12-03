/* Importar expedientes físicos (fase 1): la recepción sube las hojas de UN expediente (fotos o PDF), la IA (función patient-import-extract) lee y SUGIERE los
 * datos, una persona los revisa junto al original y, solo entonces, se da de alta al paciente y se guardan las hojas en su archivo clínico seguro.
 * Nada se escribe antes de la confirmación. Los textos que vienen del servidor o de la IA se muestran siempre con textContent. */
(function () {
  'use strict';
  var MAX_FILES = 8, MAX_ORIGINAL = 20 * 1048576, MAX_PDF_B64 = 5500000, MAX_SIDE = 1800;
  var TYPES = { 'image/jpeg': 1, 'image/png': 1, 'image/webp': 1, 'application/pdf': 1 };
  var CATS = { alergia: 'Alergia', enfermedad: 'Enfermedad', medicamento: 'Medicamento', cirugia: 'Cirugía', embarazo: 'Embarazo', otro: 'Otro' };
  var ALERTAS = { alergia: 1, enfermedad: 1, medicamento: 1 };
  // Qué categoría del importador puede proponerse a la historia clínica (smyl_propose_history_change): solo lo que el servidor acepta.
  // alergia/enfermedad/medicamento → registro (el dato principal admite 120 caracteres); cirugía/otro → línea de texto fechada en «Otros» de antecedentes.
  // Embarazo no se propone (es un estado con fecha que un papel viejo no puede afirmar): queda solo en la nota.
  var PROPUESTAS = {
    alergia: { target: 'history', op: 'add_record', field: 'allergy_records', main: 'substance', max: 120, label: 'Alergia' },
    enfermedad: { target: 'history', op: 'add_record', field: 'condition_records', main: 'name', max: 120, label: 'Enfermedad' },
    medicamento: { target: 'history', op: 'add_record', field: 'medication_records', main: 'name', max: 120, label: 'Medicamento' },
    cirugia: { target: 'background', op: 'append_text', field: 'other', prefix: 'Cirugía previa (expediente físico): ', max: 900, label: 'Cirugía' },
    otro: { target: 'background', op: 'append_text', field: 'other', prefix: 'Otro antecedente (expediente físico): ', max: 900, label: 'Otro' }
  };
  var BUCKET = 'smyl-clinical-files';
  var state = null;

  function n(tag, cls, text) { var node = document.createElement(tag); if (cls) node.className = cls; if (text != null) node.textContent = text; return node; }
  function button(text, cls, onClick) { var b = n('button', cls || 'btn btn-secondary', text); b.type = 'button'; if (onClick) b.addEventListener('click', onClick); return b; }
  function clean(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); }
  function sb() { return window.sb; }
  function tenant() { return window.tenantId; }
  function fmtSize(bytes) { return bytes >= 1048576 ? (bytes / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB'; }
  function errorText(error) { var m = String(error && (error.message || error.details) || ''); return m || 'No se pudo completar. Intenta de nuevo.'; }
  async function q(promise) { var r = await promise; if (r && r.error) throw r.error; return r ? r.data : null; }
  async function rpc(name, args) { return q(sb().rpc(name, args)); }

  function readBase64(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result || '').split(',')[1] || ''); };
      reader.onerror = function () { reject(new Error('No se pudo leer un archivo.')); };
      reader.readAsDataURL(blob);
    });
  }
  // Las fotos del celular pesan mucho: a la IA se manda una copia reducida (lado mayor 1800 px, JPEG); el original completo es lo que se guarda en el expediente.
  async function prepareForAi(file) {
    if (file.type === 'application/pdf') {
      var pdf = await readBase64(file);
      if (pdf.length > MAX_PDF_B64) throw new Error('El PDF «' + file.name + '» pesa demasiado para leerlo (máximo ~4 MB). Reduce su tamaño o sube fotos de las hojas.');
      return { media_type: file.type, file_base64: pdf };
    }
    try {
      var img = await loadBitmap(file), w = img.width, h = img.height;
      var scale = Math.min(1, MAX_SIDE / Math.max(w, h)), canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(w * scale)); canvas.height = Math.max(1, Math.round(h * scale));
      canvas.getContext('2d').drawImage(img.source, 0, 0, canvas.width, canvas.height); img.release();
      var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/jpeg', 0.82); });
      if (blob) return { media_type: 'image/jpeg', file_base64: await readBase64(blob) };
    } catch (e) { /* si el navegador no puede reducirla, se manda tal cual */ }
    return { media_type: file.type, file_base64: await readBase64(file) };
  }
  // Carga la imagen respetando la orientación de la cámara (EXIF): una foto de celular girada se endereza antes de enviarse y de analizarse.
  async function loadBitmap(file) {
    if (typeof createImageBitmap === 'function') {
      try { var bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); return { source: bmp, width: bmp.width, height: bmp.height, release: function () { if (bmp.close) bmp.close(); } }; } catch (e) { /* se prueba con <img> */ }
    }
    var url = URL.createObjectURL(file);
    var img = await new Promise(function (resolve, reject) { var i = new Image(); i.onload = function () { resolve(i); }; i.onerror = function () { reject(new Error('imagen')); }; i.src = url; });
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, release: function () { URL.revokeObjectURL(url); } };
  }
  // Avisos de calidad ANTES de gastar IA (no bloquean): resolución baja y posible desenfoque (varianza del Laplaciano en una copia pequeña en gris).
  async function inspectImage(file) {
    var out = [];
    try {
      var img = await loadBitmap(file), side = Math.max(img.width, img.height);
      if (Math.min(img.width, img.height) < 700 || side < 1000) out.push('resolución baja: la letra puede no leerse; acércate más o usa mejor cámara');
      var scale = Math.min(1, 480 / side), cw = Math.max(8, Math.round(img.width * scale)), ch = Math.max(8, Math.round(img.height * scale));
      var c = document.createElement('canvas'); c.width = cw; c.height = ch; var ctx = c.getContext('2d', { willReadFrequently: true }); ctx.drawImage(img.source, 0, 0, cw, ch); img.release();
      var px = ctx.getImageData(0, 0, cw, ch).data, gray = new Float32Array(cw * ch);
      for (var i = 0; i < gray.length; i++) gray[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
      var sum = 0, sum2 = 0, count = 0;
      for (var y = 1; y < ch - 1; y++) for (var x = 1; x < cw - 1; x++) { var k = y * cw + x, lap = 4 * gray[k] - gray[k - 1] - gray[k + 1] - gray[k - cw] - gray[k + cw]; sum += lap; sum2 += lap * lap; count++; }
      var variance = count ? sum2 / count - Math.pow(sum / count, 2) : 0;
      if (cw * ch >= 40000 && variance < 18) out.push('podría estar borrosa o sin texto: si no se lee bien, vuelve a tomarla con buena luz y sin mover el celular');
    } catch (e) { /* si el navegador no puede analizarla, simplemente no se avisa */ }
    return out;
  }
  async function fileHash(file) {
    try { var d = await crypto.subtle.digest('SHA-256', await file.arrayBuffer()); return Array.prototype.map.call(new Uint8Array(d), function (b) { return b.toString(16).padStart(2, '0'); }).join(''); } catch (e) { return ''; }
  }
  async function invokeExtract(files) {
    var res = await sb().functions.invoke('patient-import-extract', { body: { files: files, clinic_attestation: true } });
    var data = res && res.data, err = res && res.error, bodyText = '';
    if (err && err.context && typeof err.context.json === 'function') {
      var copy = null; try { copy = typeof err.context.clone === 'function' ? err.context.clone() : null; } catch (e0) { copy = null; }
      try { data = await err.context.json(); }
      catch (e) { try { bodyText = clean(await (copy || err.context).text()).slice(0, 160); } catch (e2) { /* sin cuerpo */ } }
    }
    if (!data || data.error) {
      // Mensaje genérico solo si no hay nada mejor: con el código HTTP real (503, 546, 413…) se puede diagnosticar sin abrir las herramientas del navegador.
      var code = err && err.context && typeof err.context.status === 'number' ? err.context.status : null;
      var detail = code ? ' (código ' + code + (bodyText && !/^</.test(bodyText) ? ': ' + bodyText : '') + ')' : (err && err.name === 'FunctionsFetchError' ? ' (no se pudo contactar a la función de lectura: revisa tu conexión o que esté desplegada)' : '');
      throw new Error((data && data.error) || 'No se pudo leer el expediente' + detail + '. Captura los datos a mano.');
    }
    return data;
  }

  // ───────── Diálogo y pasos ─────────
  function close(force) {
    if (!state) return;
    // Cerrar a media lectura o a media creación dejaría al paciente creado sin hojas (y un reintento lo duplicaría): se espera a que termine.
    if (state.saving || state.busy) { setStatus('Espera a que termine el proceso antes de cerrar.', 'info'); return; }
    if (!force && state.files.length && !state.saved && typeof window.confirm === 'function' && !window.confirm('Hay hojas sin importar. ¿Cerrar y descartarlas?')) return;
    state.files.forEach(function (f) { if (f.url) URL.revokeObjectURL(f.url); });
    (state.pdfUrls || []).forEach(function (u) { URL.revokeObjectURL(u); });
    var dialog = state.dialog; state = null;
    try { dialog.close(); } catch (e) { /* ya cerrado */ }
    dialog.remove();
  }
  function shell(title, subtitle) {
    state.body.replaceChildren();
    var head = n('header', 'pi-head'), copy = n('div'), h = n('h2', '', title); h.id = 'pi-title'; h.tabIndex = -1; copy.append(n('span', 'pi-eyebrow', 'IMPORTAR EXPEDIENTE FÍSICO'), h);
    if (subtitle) copy.append(n('p', '', subtitle));
    var x = button('×', 'pi-x', function () { close(false); }); x.setAttribute('aria-label', 'Cerrar');
    head.append(copy, x); state.body.append(head); state.status = n('p', 'pi-status'); state.status.setAttribute('role', 'status'); state.status.setAttribute('aria-live', 'polite'); state.body.append(state.status);
    setTimeout(function () { if (state) h.focus(); }, 0);
  }
  function setStatus(message, tone) { if (!state || !state.status) return; state.status.textContent = message || ''; state.status.dataset.tone = tone || 'info'; }

  function renderUpload() {
    shell('Sube las hojas del expediente', 'Fotos o PDF de UN solo paciente. La IA lee y propone los datos; tú los revisas antes de guardar nada.');
    var zone = n('section', 'pi-upload');
    var pick = n('input'); pick.type = 'file'; pick.multiple = true; pick.accept = 'image/jpeg,image/png,image/webp,application/pdf'; pick.hidden = true;
    var shoot = n('input'); shoot.type = 'file'; shoot.accept = 'image/*'; shoot.setAttribute('capture', 'environment'); shoot.hidden = true;
    var actions = n('div', 'pi-actions-row');
    actions.append(button('Elegir archivos', 'btn btn-secondary', function () { pick.click(); }), button('Tomar foto', 'btn btn-secondary', function () { shoot.click(); }));
    var hint = n('p', 'pi-hint', 'JPG, PNG, WebP o PDF · hasta ' + MAX_FILES + ' hojas · máximo 20 MB por archivo.');
    var tips = n('details', 'pi-tips'); tips.open = true; tips.append(n('summary', '', 'Consejos para que se lea bien'));
    var tipList = n('ul'); ['Sube solo las 2 o 3 primeras hojas: ficha de identificación y antecedentes (la primera, siempre la ficha).', 'Una hoja por imagen, derecha y completa, sin dedos ni sombras encima.', 'Buena luz y sin reflejos; sobre un fondo liso y oscuro.', 'Si usas escáner: 200 puntos por pulgada en escala de grises (300 si la letra es muy chica).', 'Un paciente por tanda: no mezcles hojas de dos expedientes.'].forEach(function (t) { tipList.append(n('li', '', t)); });
    tips.append(tipList);
    var list = n('ul', 'pi-files'); state.list = list;
    zone.append(actions, hint, tips, list, pick, shoot);
    async function add(fileList) {
      var incoming = Array.prototype.slice.call(fileList || []);
      for (var i = 0; i < incoming.length; i++) {
        var file = incoming[i], current = state;
        if (!current) return;
        if (current.files.length >= MAX_FILES) { setStatus('Máximo ' + MAX_FILES + ' hojas por expediente.', 'error'); break; }
        if (!TYPES[file.type]) { setStatus('«' + file.name + '» no es JPG, PNG, WebP ni PDF.', 'error'); continue; }
        if (!file.size || file.size > MAX_ORIGINAL) { setStatus('«' + file.name + '» pesa más de 20 MB.', 'error'); continue; }
        var hash = await fileHash(file);
        if (!state || state !== current) return;
        if (hash && current.files.some(function (f) { return f.hash === hash; })) { setStatus('«' + file.name + '» ya está entre las hojas: no se agregó dos veces.', 'error'); continue; }
        var item = { file: file, hash: hash, fileId: crypto.randomUUID(), url: file.type === 'application/pdf' ? '' : URL.createObjectURL(file), avisos: [] };
        current.files.push(item); refreshList();
        if (file.type !== 'application/pdf') inspectImage(file).then(function (avisos) { if (state === current && avisos.length) { item.avisos = avisos; refreshList(); } });
      }
      refreshList();
    }
    pick.addEventListener('change', function () { add(pick.files); pick.value = ''; });
    shoot.addEventListener('change', function () { add(shoot.files); shoot.value = ''; });
    var attest = n('label', 'pi-attest'), box = n('input'); box.type = 'checkbox';
    attest.append(box, n('span', '', 'Confirmo que la clínica puede digitalizar este expediente y procesarlo con IA para dar de alta al paciente. Entiendo que las hojas se envían a un proveedor de IA para leerlas y que debo revisar los datos antes de guardarlos.'));
    box.checked = !!state.attested; var go = button('Leer con IA', 'btn btn-primary', startReading); go.disabled = true; state.go = go; state.attest = box;
    function refreshGo() { go.disabled = !(state.files.length && box.checked); }
    box.addEventListener('change', function () { state.attested = box.checked; refreshGo(); }); state.refreshGo = refreshGo;
    var foot = n('footer', 'pi-foot'); foot.append(button('Cancelar', 'btn btn-secondary', function () { close(false); }), go);
    state.body.append(zone, attest, foot); refreshList();
  }
  function refreshList() {
    if (!state || !state.list) return;
    state.list.replaceChildren();
    state.files.forEach(function (item, i) {
      var li = n('li', 'pi-file'), thumb = item.url ? n('img') : n('span', 'pi-pdf', 'PDF');
      if (item.url) { thumb.src = item.url; thumb.alt = 'Vista previa de la hoja ' + (i + 1); }
      var meta = n('div'); meta.append(n('strong', '', 'Hoja ' + (i + 1)), n('small', '', item.file.name + ' · ' + fmtSize(item.file.size)));
      (item.avisos || []).forEach(function (a) { var w = n('small', 'pi-aviso', 'Aviso: ' + a); meta.append(w); });
      var del = button('Quitar', 'ic-link pi-remove', function () { if (item.url) URL.revokeObjectURL(item.url); state.files.splice(i, 1); refreshList(); });
      del.setAttribute('aria-label', 'Quitar la hoja ' + (i + 1)); li.append(thumb, meta, del); state.list.append(li);
    });
    if (state.files.length > 3) { var tip = n('li', 'pi-hint pi-tip-note', 'Para dar de alta bastan las 2 o 3 primeras hojas (ficha de identificación y antecedentes). Las demás se pueden subir después al archivo del paciente.'); state.list.append(tip); }
    if (state.refreshGo) state.refreshGo();
  }

  async function startReading() {
    if (state.busy) return; state.busy = true;
    shell('Leyendo el expediente…', 'Puede tardar hasta un minuto. No cierres esta ventana.');
    var wait = n('div', 'pi-wait'); wait.append(n('span', 'pi-spinner'), n('p', '', 'La IA está leyendo ' + state.files.length + (state.files.length === 1 ? ' hoja' : ' hojas') + '…')); state.body.append(wait);
    try {
      var prepared = [];
      for (var i = 0; i < state.files.length; i++) prepared.push(await prepareForAi(state.files[i].file));
      var data = await invokeExtract(prepared);
      if (!state) return;
      state.catalogs = await loadCatalogs();
      state.result = data; state.busy = false; renderReview();
    } catch (error) {
      if (!state) return; state.busy = false; renderUpload(); setStatus(errorText(error), 'error');
    }
  }

  // Sucursal y profesional, igual que el alta normal de pacientes: quien tiene alcance por sucursal no ve a un paciente sin sucursal.
  async function loadCatalogs() {
    var out = { branches: [], professionals: [] };
    try {
      var rows = await Promise.all([
        q(sb().from('smyl_branches').select('id,name,is_default').eq('tenant_id', tenant()).eq('active', true).order('name')),
        q(sb().from('smyl_professionals').select('id,display_name').eq('tenant_id', tenant()).eq('active', true).order('display_name'))
      ]);
      out.branches = rows[0] || []; out.professionals = rows[1] || [];
    } catch (e) { /* sin catálogos el alta sigue, sin sucursal ni profesional */ }
    return out;
  }
  function selectField(name, label, placeholder, options, selected) {
    var wrap = n('label', 'pi-field'), cap = n('span', '', label), input = n('select'); input.name = name;
    var first = n('option', '', placeholder); first.value = ''; input.append(first);
    options.forEach(function (o) { var op = n('option', '', o[1]); op.value = o[0]; input.append(op); });
    input.value = selected || ''; wrap.append(cap, input); return wrap;
  }

  // ───────── Resúmenes: qué se leyó y qué faltó ─────────
  var ETIQUETAS = { nombre: 'nombre', apellido: 'apellidos', fecha_nacimiento: 'fecha de nacimiento', genero: 'género', telefono: 'teléfono', email: 'correo', domicilio: 'domicilio', ocupacion: 'ocupación' };
  // De lo que leyó la IA: datos de identificación encontrados y faltantes, contacto de emergencia y cuántos antecedentes/visitas hay.
  function resumenLectura(r) {
    var p = r.paciente || {}, ce = r.contacto_emergencia || {}, found = [], missing = [];
    Object.keys(ETIQUETAS).forEach(function (k) { (p[k] ? found : missing).push(ETIQUETAS[k]); });
    (ce.nombre || ce.telefono ? found : missing).push('contacto de emergencia');
    var med = (r.antecedentes_medicos || []).length, den = (r.antecedentes_dentales || []).length, vis = (r.visitas || []).length;
    (med ? found : missing).push('antecedentes médicos'); (den ? found : missing).push('antecedentes dentales'); (vis ? found : missing).push('visitas pasadas');
    var review = (r.revision || []).map(function (k) { return ETIQUETAS[k] || k; });
    return { found: found, missing: missing, review: review, total: found.length + missing.length, counts: { med: med, den: den, vis: vis } };
  }
  function summaryBlock(title, rows) {
    var box = n('section', 'pi-summary'); box.setAttribute('aria-label', title); box.append(n('strong', '', title));
    rows.forEach(function (row) {
      if (!row.items || !row.items.length) return;
      var line = n('p', 'pi-summary-row' + (row.tone ? ' is-' + row.tone : '')); line.append(n('b', '', row.label + ': '), document.createTextNode(row.items.join(', ') + '.')); box.append(line);
    });
    return box;
  }

  // ───────── Revisión ─────────
  var CAMPOS = [['nombre', 'Nombre(s) *', 'text', 150], ['apellido', 'Apellidos', 'text', 150], ['fecha_nacimiento', 'Fecha de nacimiento', 'date', 10], ['genero', 'Género', 'select', 0],
    ['telefono', 'Teléfono', 'tel', 40], ['email', 'Correo', 'email', 254], ['domicilio', 'Domicilio', 'text', 300], ['ocupacion', 'Ocupación', 'text', 120]];
  function field(name, label, type, max, value, review) {
    var wrap = n('label', 'pi-field' + (review ? ' is-review' : '')), cap = n('span', '', label), input;
    if (type === 'select') { input = n('select'); [['', 'Sin indicar'], ['femenino', 'Femenino'], ['masculino', 'Masculino'], ['otro', 'Otro']].forEach(function (o) { var op = n('option', '', o[1]); op.value = o[0]; input.append(op); }); }
    else { input = n('input'); input.type = type; if (max) input.maxLength = max; }
    input.name = name; input.value = value || ''; if (review) cap.append(n('em', 'pi-badge', 'Revisar'));
    wrap.append(cap, input); return wrap;
  }
  function renderReview() {
    var r = state.result.extraccion, p = r.paciente, review = {}; (r.revision || []).forEach(function (k) { review[k] = true; });
    shell('Revisa los datos', 'Compara con la hoja original. Corrige lo que haga falta: nada se guarda hasta que confirmes.');
    var layout = n('div', 'pi-review');
    // Original
    var sheets = n('aside', 'pi-sheets'); sheets.setAttribute('aria-label', 'Hojas originales');
    var viewer = n('div', 'pi-viewer'); state.viewer = viewer;
    function show(i) {
      var item = state.files[i]; viewer.replaceChildren();
      if (item.url) { var img = n('img'); img.src = item.url; img.alt = 'Hoja ' + (i + 1) + ' del expediente'; viewer.append(img); }
      else { var link = n('a', 'btn btn-secondary', 'Abrir el PDF'); if (!item.pdfUrl) { item.pdfUrl = URL.createObjectURL(item.file); (state.pdfUrls = state.pdfUrls || []).push(item.pdfUrl); } link.href = item.pdfUrl; link.target = '_blank'; link.rel = 'noopener'; viewer.append(n('p', 'pi-hint', item.file.name), link); }
    }
    var tabs = n('div', 'pi-tabs');
    state.files.forEach(function (item, i) { tabs.append(button('Hoja ' + (i + 1), 'pi-tab', function () { show(i); })); });
    sheets.append(tabs, viewer); show(0);
    // Formulario
    var form = n('form', 'pi-form'); form.noValidate = true; form.addEventListener('submit', function (e) { e.preventDefault(); save(); }); state.form = form;
    if (r.advertencias && r.advertencias.length) { var warn = n('div', 'pi-warn'); warn.append(n('strong', '', 'La IA avisa:')); var ul = n('ul'); r.advertencias.forEach(function (w) { ul.append(n('li', '', w)); }); warn.append(ul); form.append(warn); }
    if (!r.legible) form.append(n('p', 'pi-warn', 'Las hojas se leen con dificultad: revisa cada dato con cuidado.'));
    var res = resumenLectura(r);
    form.append(summaryBlock('Resumen de lo que leyó la IA: ' + res.found.length + ' de ' + res.total + ' datos', [
      { label: 'Encontró', items: res.found, tone: 'ok' },
      { label: 'No encontró (queda vacío; puedes escribirlo)', items: res.missing, tone: 'warn' },
      { label: 'Revisa con cuidado', items: res.review, tone: 'warn' }]));
    if (!res.counts.med) form.append(n('p', 'pi-hint', 'No se encontraron antecedentes médicos. Si la hoja dice «niega» o «sin antecedentes», no hace falta capturar nada; si no, revísala por si la IA no alcanzó a leerlos.'));
    state.dupHost = n('div', 'pi-dups'); form.append(state.dupHost); showDuplicates(state.result.duplicados || []);
    var ident = n('fieldset', 'pi-group'); ident.append(n('legend', '', 'Identificación'));
    var grid = n('div', 'pi-grid');
    CAMPOS.forEach(function (c) { grid.append(field(c[0], c[1], c[2], c[3], p[c[0]], !!review[c[0]])); }); ident.append(grid); form.append(ident);
    var cat = state.catalogs || { branches: [], professionals: [] };
    if (cat.branches.length || cat.professionals.length) {
      var care = n('fieldset', 'pi-group'); care.append(n('legend', '', 'Atención')); var g3 = n('div', 'pi-grid');
      var pref = cat.branches.find(function (b) { return b.is_default; }) || cat.branches[0];
      if (cat.branches.length) g3.append(selectField('branch_id', 'Sucursal', 'Sin sucursal', cat.branches.map(function (b) { return [b.id, b.name]; }), pref ? pref.id : ''));
      if (cat.professionals.length) g3.append(selectField('professional_id', 'Profesional', 'Por asignar', cat.professionals.map(function (b) { return [b.id, b.display_name]; }), ''));
      care.append(g3); form.append(care);
    }
    var ce = r.contacto_emergencia || {}, emerg = n('fieldset', 'pi-group'); emerg.append(n('legend', '', 'Contacto de emergencia')); var g2 = n('div', 'pi-grid');
    g2.append(field('ce_nombre', 'Nombre', 'text', 150, ce.nombre), field('ce_telefono', 'Teléfono', 'tel', 40, ce.telefono), field('ce_parentesco', 'Parentesco', 'text', 60, ce.parentesco)); emerg.append(g2); form.append(emerg);
    form.append(listGroup('antecedentes_medicos', 'Antecedentes médicos', r.antecedentes_medicos, true), listGroup('antecedentes_dentales', 'Antecedentes dentales', r.antecedentes_dentales, false), listGroup('visitas', 'Visitas y tratamientos pasados', r.visitas, false));
    form.append(n('p', 'pi-hint', 'Lo que la IA leyó con poca confianza viene sin marcar: márcalo solo si lo verificaste en la hoja. Los antecedentes y visitas se guardan como una nota «pendiente de revisión clínica» en el expediente, las alergias, enfermedades y medicamentos marcados quedan como alertas, y lo marcado (también cirugías y otros) se envía como propuesta a la historia clínica: un profesional con permiso de aprobación la acepta o la rechaza una por una; nada entra al historial solo.'));
    layout.append(sheets, form);
    var foot = n('footer', 'pi-foot'); state.saveBtn = button('Crear paciente y guardar expediente', 'btn btn-primary', save);
    foot.append(button('Volver', 'btn btn-secondary', function () { state.result = null; renderUpload(); refreshList(); }), state.saveBtn);
    state.body.append(layout, foot);
  }
  function listGroup(key, title, items, withCategory) {
    var set = n('fieldset', 'pi-group'); set.append(n('legend', '', title)); state[key] = [];
    if (!items || !items.length) { set.append(n('p', 'pi-hint', 'No se encontró nada en las hojas.')); return set; }
    items.forEach(function (item) {
      var row = n('div', 'pi-item' + (item.confianza === 'baja' ? ' is-review' : '')), inc = n('input'); inc.type = 'checkbox'; inc.checked = item.confianza !== 'baja'; inc.setAttribute('aria-label', 'Incluir: ' + (item.texto || item.descripcion));
      var text = n('input'); text.type = 'text'; text.maxLength = 600; text.value = item.texto || item.descripcion || ''; text.setAttribute('aria-label', title);
      var extra = null;
      if (withCategory) { extra = n('select'); Object.keys(CATS).forEach(function (k) { var o = n('option', '', CATS[k]); o.value = k; if (k === item.categoria) o.selected = true; extra.append(o); }); extra.setAttribute('aria-label', 'Tipo'); }
      if (key === 'visitas') { extra = n('input'); extra.type = 'date'; extra.value = item.fecha || ''; extra.setAttribute('aria-label', 'Fecha'); }
      row.append(inc); if (extra) row.append(extra); row.append(text); if (item.confianza === 'baja') row.append(n('em', 'pi-badge', 'Revisar')); set.append(row);
      state[key].push({ inc: inc, text: text, extra: extra });
    });
    return set;
  }
  function showDuplicates(list) {
    var host = state.dupHost; host.replaceChildren(); state.dupAck = null; state.dupSeen = state.dupSeen || {};
    list.forEach(function (d) { state.dupSeen[String(d.id)] = true; });
    if (!list.length) return;
    var box = n('div', 'pi-dup'); box.setAttribute('role', 'alert'); box.append(n('strong', '', 'Posible paciente ya registrado'));
    list.forEach(function (d) {
      var row = n('div', 'pi-dup-row'); row.append(n('span', '', d.nombre + ' — ' + (d.motivos || []).join(', ')));
      if (d.id && typeof window.verPaciente === 'function') row.append(button('Abrir su expediente', 'ic-link', function () { var id = d.id; close(true); window.verPaciente(id); }));
      box.append(row);
    });
    var ack = n('label', 'pi-attest'), cb = n('input'); cb.type = 'checkbox'; ack.append(cb, n('span', '', 'Es otra persona: crear un paciente nuevo de todos modos.')); box.append(ack); state.dupAck = cb; host.append(box);
  }

  // ───────── Guardado ─────────
  function value(name) { var el = state.form.elements[name]; return el ? clean(el.value) : ''; }
  function composeNotes(f) {
    var hoy = new Date().toISOString().slice(0, 10), out = ['IMPORTADO DE EXPEDIENTE FÍSICO (' + hoy + ') — pendiente de revisión clínica. Verificar contra el original.'];
    if (f.ocupacion) out.push('Ocupación: ' + f.ocupacion);
    if (f.ce_nombre || f.ce_telefono) out.push('Contacto de emergencia: ' + [f.ce_nombre, f.ce_parentesco && '(' + f.ce_parentesco + ')', f.ce_telefono].filter(Boolean).join(' '));
    if (f.medicos.length) out.push('Antecedentes médicos:\n' + f.medicos.map(function (m) { return '- [' + CATS[m.cat] + '] ' + m.text; }).join('\n'));
    if (f.dentales.length) out.push('Antecedentes dentales:\n' + f.dentales.map(function (t) { return '- ' + t; }).join('\n'));
    if (f.visitas.length) out.push('Visitas y tratamientos pasados:\n' + f.visitas.map(function (v) { return '- ' + (v.fecha ? v.fecha + ': ' : '') + v.text; }).join('\n'));
    var text = out.join('\n\n'); return text.length > 7900 ? text.slice(0, 7880) + '\n[recortado por longitud]' : text;
  }
  function collect() {
    var f = { nombre: value('nombre'), apellido: value('apellido'), fecha_nacimiento: value('fecha_nacimiento'), genero: value('genero'), telefono: value('telefono'), email: value('email').toLowerCase(),
      domicilio: value('domicilio'), ocupacion: value('ocupacion'), ce_nombre: value('ce_nombre'), ce_telefono: value('ce_telefono'), ce_parentesco: value('ce_parentesco'), branch_id: value('branch_id'), professional_id: value('professional_id') };
    f.medicos = state.antecedentes_medicos.filter(function (x) { return x.inc.checked && clean(x.text.value); }).map(function (x) { return { cat: x.extra.value, text: clean(x.text.value) }; });
    f.dentales = state.antecedentes_dentales.filter(function (x) { return x.inc.checked && clean(x.text.value); }).map(function (x) { return clean(x.text.value); });
    f.visitas = state.visitas.filter(function (x) { return x.inc.checked && clean(x.text.value); }).map(function (x) { return { fecha: x.extra.value, text: clean(x.text.value) }; });
    f.alertas = f.medicos.filter(function (m) { return ALERTAS[m.cat]; }).map(function (m) { return (CATS[m.cat] + ': ' + m.text).slice(0, 80); }).slice(0, 20);
    return f;
  }
  // UUID determinista (paciente + posición + tipo + texto): reintentar no duplica propuestas. No es criptográfico; solo identifica el intento.
  function stableUuid(text) {
    var h = [0x9e3779b9, 0x243f6a88, 0xb7e15162, 0x85a308d3], i, c;
    for (i = 0; i < text.length; i++) { c = text.charCodeAt(i); h[0] = Math.imul(h[0] ^ c, 597399067); h[1] = Math.imul(h[1] ^ c, 2869860233); h[2] = Math.imul(h[2] ^ c, 951274213); h[3] = Math.imul(h[3] ^ c, 2716044179); }
    h[0] = Math.imul(h[2] ^ (h[0] >>> 18), 597399067); h[1] = Math.imul(h[3] ^ (h[1] >>> 22), 2869860233); h[2] = Math.imul(h[0] ^ (h[2] >>> 17), 951274213); h[3] = Math.imul(h[1] ^ (h[3] >>> 19), 2716044179);
    var hex = h.map(function (x) { return ('00000000' + (x >>> 0).toString(16)).slice(-8); }).join('');
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-5' + hex.slice(13, 16) + '-' + ((parseInt(hex.charAt(16), 16) & 3) | 8).toString(16) + hex.slice(17, 20) + '-' + hex.slice(20, 32);
  }
  function buildProposals(f) {
    var items = [], skipped = [], vistos = {};
    f.medicos.forEach(function (m, i) {
      var spec = PROPUESTAS[m.cat];
      var dup = m.cat + '|' + String(m.text).toLowerCase().replace(/\s+/g, ' ').trim();
      if (vistos[dup]) return; vistos[dup] = true; // el mismo dato marcado dos veces se propone una sola vez
      if (items.length >= 20) { skipped.push(CATS[m.cat] + ': ' + m.text); return; } // el panel de revisión muestra 20 a la vez
      if (!spec || (spec.main && m.text.length > spec.max)) { skipped.push(CATS[m.cat] + ': ' + m.text); return; }
      var payload = spec.main ? (function (o) { o[spec.main] = m.text; return o; })({}) : { text: (spec.prefix + m.text).slice(0, 1000) };
      if (!spec.main && payload.text.length < 3) { skipped.push(CATS[m.cat] + ': ' + m.text); return; }
      items.push({ key: stableUuid([state.patientId, i, m.cat, m.text].join('|')), spec: spec, payload: payload, label: spec.label + ': ' + m.text });
    });
    return { items: items, skipped: skipped };
  }
  // Un fallo aquí NUNCA tira el alta: lo no enviado queda en la nota. Las propuestas son origen «ai» y no cambian la historia hasta que un profesional las confirme.
  async function proposeHistory(f) {
    var plan = buildProposals(f), res = state.prop || { sent: 0, failed: [], skipped: plan.skipped, done: {} };
    res.skipped = plan.skipped; res.failed = [];
    for (var i = 0; i < plan.items.length; i++) {
      var it = plan.items[i]; if (res.done[it.key]) continue;
      try {
        await rpc('smyl_propose_history_change', { p_patient_id: state.patientId, p_source_note_id: null, p_target: it.spec.target, p_op: it.spec.op, p_field: it.spec.field, p_payload: it.payload, p_origin: 'ai', p_idempotency_key: it.key, p_encounter_id: null });
        res.done[it.key] = true;
      } catch (error) { res.failed.push({ label: it.label, message: errorText(error) }); }
    }
    res.sent = Object.keys(res.done).length; state.prop = res; return res;
  }
  function problem(f) {
    if (f.nombre.length < 1) return 'Escribe el nombre del paciente.';
    var digits = f.telefono.replace(/\D/g, ''); if (f.telefono && (digits.length < 8 || digits.length > 15)) return 'El teléfono debe tener entre 8 y 15 dígitos.';
    if (f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(f.email)) return 'El correo no tiene un formato válido.';
    return '';
  }
  async function recheckDuplicates(f) {
    if (state.dupChecked || (!f.email && !f.telefono)) return [];
    try { var rows = await rpc('smyl_patient_duplicates', { p_tenant_id: tenant(), p_email: f.email || null, p_telefono: f.telefono || null, p_exclude_id: state.patientId || null }); state.dupChecked = true; return Array.isArray(rows) ? rows : []; }
    catch (e) { state.dupUnchecked = true; return []; }
  }
  async function save() {
    if (!state || state.saving) return;
    var f = collect(), bad = problem(f); if (bad) { setStatus(bad, 'error'); return; }
    if (state.dupAck && !state.dupAck.checked) { setStatus('Hay un posible paciente ya registrado. Ábrelo, o confirma que es otra persona.', 'error'); state.dupAck.focus(); return; }
    state.saving = true; state.saveBtn.disabled = true; setStatus('Revisando duplicados…', 'info');
    try {
      {
        var found = (await recheckDuplicates(f)).filter(function (d) { return !state.dupSeen[String(d.id)]; });
        if (found.length) { showDuplicates((state.result.duplicados || []).concat(found.map(function (d) { return { id: d.id, nombre: d.name || d.nombre || '', motivos: [d.match === 'phone' ? 'mismo teléfono' : d.match === 'email' ? 'mismo correo' : 'datos parecidos'] }; }))); setStatus('Se encontró un posible duplicado: revísalo antes de crear el paciente.', 'error'); state.saving = false; state.saveBtn.disabled = false; return; }
      }
      state.patientId = state.patientId || crypto.randomUUID();
      setStatus('Creando al paciente…', 'info');
      await createPatient(f);
      var failed = await storeSheets();
      var prop; try { setStatus('Enviando antecedentes a revisión…', 'info'); prop = await proposeHistory(f); } catch (e) { prop = { sent: 0, failed: [{ label: 'Antecedentes', message: errorText(e) }], skipped: [], done: {} }; }
      state.saved = true; state.saving = false; renderDone(f, failed, prop);
    } catch (error) { state.saving = false; if (state.saveBtn) state.saveBtn.disabled = false; setStatus(errorText(error), 'error'); }
  }
  async function createPatient(f) {
    if (state.created) return;
    var payload = { id: state.patientId, tenant_id: tenant(), nombre: f.nombre, apellido: f.apellido, email: f.email, telefono: f.telefono, fecha_nacimiento: f.fecha_nacimiento || null, genero: f.genero || null, notas: composeNotes(f), origen: 'otro', alertas_medicas: f.alertas, branch_id: f.branch_id || null, professional_id: f.professional_id || null };
    try { await q(sb().from('camila_pacientes').insert([payload]).select('id,tenant_id').single()); }
    catch (error) {
      // Un reintento tras perder la respuesta: si ya existe con ese id en esta clínica, se continúa.
      var existing = null; if (error && (error.code === '23505' || /duplicate/i.test(String(error.message)))) { try { existing = await q(sb().from('camila_pacientes').select('id,tenant_id').eq('id', state.patientId).eq('tenant_id', tenant()).maybeSingle()); } catch (e) { existing = null; } }
      if (!existing) { if (error && (error.code === '42501' || /row-level security/i.test(String(error.message)))) throw new Error('Tu rol no puede crear al paciente así. Elige una sucursal que tengas asignada, o pide permiso a quien administra la clínica.'); if (error && (error.code === 'PGRST204' || /schema cache|column/i.test(String(error.message)))) throw new Error('Falta una actualización de la base de datos para crear el paciente. Avisa a soporte.'); throw error; }
    }
    state.created = true;
    Array.prototype.forEach.call(state.form.querySelectorAll('input,select,textarea'), function (el) { el.disabled = true; });
    if (f.domicilio) { try { await rpc('smyl_set_patient_identification', { p_patient_id: state.patientId, p_domicilio: f.domicilio, p_curp: null }); } catch (e) { state.domicilioFallo = true; } }
  }
  // Si el registro se completó pero se perdió la respuesta, el reintento recibe «duplicado»: se da por bueno solo si esa fila ya existe en este paciente.
  async function registerSheet(args) {
    try { await rpc('smyl_register_patient_file', args); }
    catch (error) {
      if (!(error && (error.code === '23505' || /duplicate/i.test(String(error.message))))) throw error;
      var row = await q(sb().from('smyl_patient_files').select('id,patient_id').eq('id', args.p_id).eq('tenant_id', tenant()).maybeSingle());
      if (!row || row.patient_id !== args.p_patient_id) throw error;
    }
  }
  async function storeSheets() {
    var failed = [], bucket = sb().storage.from(BUCKET);
    for (var i = 0; i < state.files.length; i++) {
      var item = state.files[i]; if (item.stored) continue;
      setStatus('Guardando la hoja ' + (i + 1) + ' de ' + state.files.length + '…', 'info');
      try {
        var file = item.file, safe = file.name.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(-120) || 'hoja', path = tenant() + '/' + state.patientId + '/' + item.fileId + '/' + safe;
        var sha = await window.SmylSecureFiles.sha256(file);
        var up = await bucket.upload(path, file, { contentType: file.type, upsert: false });
        if (up.error && !/duplicate|already exists|409/i.test([up.error.message, up.error.statusCode].join(' '))) throw up.error;
        await window.SmylSecureFiles.verify(sb(), BUCKET, path, file, sha);
        await registerSheet({ p_id: item.fileId, p_patient_id: state.patientId, p_appointment_id: null, p_category: 'other', p_display_name: ('Expediente físico · hoja ' + (i + 1) + ' · ' + file.name).slice(0, 180), p_storage_path: path, p_mime_type: file.type, p_size_bytes: file.size, p_sha256: sha, p_notes: 'Hoja digitalizada del expediente en papel (importación).', p_captured_at: null });
        item.stored = true;
      } catch (error) { failed.push({ index: i, message: errorText(error) }); }
    }
    return failed;
  }
  // Resumen de lo que SÍ se cargó (según lo que la persona dejó en el formulario) y de lo que faltó o quedó pendiente.
  function resumenFinal(f, failed) {
    var r = state.result && state.result.extraccion ? state.result.extraccion : {}, ok = state.files.length - failed.length;
    var datos = [], sinDato = [];
    [['nombre', f.nombre], ['apellidos', f.apellido], ['fecha de nacimiento', f.fecha_nacimiento], ['género', f.genero], ['teléfono', f.telefono], ['correo', f.email], ['domicilio', f.domicilio && !state.domicilioFallo ? f.domicilio : ''], ['ocupación', f.ocupacion]].forEach(function (x) { (x[1] ? datos : sinDato).push(x[0]); });
    var contacto = f.ce_nombre || f.ce_telefono; (contacto ? datos : sinDato).push('contacto de emergencia');
    var sucursal = f.branch_id ? 'sucursal' : null; if (sucursal) datos.push(sucursal);
    var nota = [], sinMarcar = [], pendiente = [];
    if (f.medicos.length) nota.push(f.medicos.length + (f.medicos.length === 1 ? ' antecedente médico' : ' antecedentes médicos'));
    if (f.dentales.length) nota.push(f.dentales.length + (f.dentales.length === 1 ? ' antecedente dental' : ' antecedentes dentales'));
    if (f.visitas.length) nota.push(f.visitas.length + (f.visitas.length === 1 ? ' visita pasada' : ' visitas pasadas'));
    if (!f.medicos.length) sinDato.push('antecedentes médicos');
    var leidos = { med: (r.antecedentes_medicos || []).length, den: (r.antecedentes_dentales || []).length, vis: (r.visitas || []).length };
    var dejados = (leidos.med - f.medicos.length) + (leidos.den - f.dentales.length) + (leidos.vis - f.visitas.length);
    if (dejados > 0) sinMarcar.push(dejados + (dejados === 1 ? ' elemento que la IA leyó, sin marcar (poca confianza o descartado)' : ' elementos que la IA leyó, sin marcar (poca confianza o descartados)'));
    if (failed.length) pendiente.push(failed.length + (failed.length === 1 ? ' hoja sin guardar en el archivo del paciente' : ' hojas sin guardar en el archivo del paciente'));
    if (state.domicilioFallo) pendiente.push('guardar el domicilio desde el expediente');
    if (state.dupUnchecked) pendiente.push('revisar en el directorio si el paciente ya existía (no se pudo comprobar por teléfono o correo)');
    pendiente.push('que un profesional verifique la nota importada y las alertas');
    var alertas = f.alertas.slice();
    var archivo = [ok + ' de ' + state.files.length + (state.files.length === 1 ? ' hoja original guardada' : ' hojas originales guardadas')];
    var lineas = ['Importación de expediente físico — ' + (f.nombre + (f.apellido ? ' ' + f.apellido : '')), 'SE CARGÓ', '- Datos: ' + (datos.join(', ') || 'ninguno'), alertas.length ? '- Alertas médicas: ' + alertas.join('; ') : '', nota.length ? '- En la nota: ' + nota.join(', ') : '', '- Archivo: ' + archivo[0], 'FALTÓ O QUEDÓ PENDIENTE', sinDato.length ? '- Sin dato: ' + sinDato.join(', ') : '', sinMarcar.length ? '- Sin marcar: ' + sinMarcar.join('; ') : '', '- Pendiente: ' + pendiente.join('; ')].filter(Boolean);
    return { cargado: { datos: datos, alertas: alertas, nota: nota, archivo: archivo }, falta: { sinDato: sinDato, sinMarcar: sinMarcar, pendiente: pendiente }, texto: lineas.join('\n') };
  }
  function renderDone(f, failed, prop) {
    shell(failed.length ? 'Paciente creado, faltan hojas por guardar' : 'Paciente creado', f.nombre + (f.apellido ? ' ' + f.apellido : ''));
    var box = n('section', 'pi-done'), mark = n('span', 'pi-done-mark', failed.length ? '!' : '✓'); box.append(mark);
    var sum = resumenFinal(f, failed);
    box.append(n('p', '', failed.length ? failed.length + ' de ' + state.files.length + ' hojas no se pudieron guardar en el archivo del paciente. Puedes reintentarlo o subirlas después desde su expediente.' : 'Se creó el expediente y ' + (state.files.length === 1 ? 'se guardó 1 hoja original' : 'se guardaron ' + state.files.length + ' hojas originales') + '. Un profesional debe revisar los antecedentes importados.'));
    prop = prop || { sent: 0, failed: [], skipped: [] };
    if (prop.sent) box.append(n('p', '', prop.sent + (prop.sent === 1 ? ' propuesta enviada' : ' propuestas enviadas') + ' a revisión. Un profesional con permiso de aprobación las revisa en el expediente del paciente, en Historia clínica → «Cambios propuestos a los antecedentes»: acepta o rechaza cada una, y ninguna entra al historial sin esa decisión.'));
    if (prop.failed.length) { box.append(n('p', 'pi-hint', prop.failed.length + (prop.failed.length === 1 ? ' propuesta no se pudo enviar' : ' propuestas no se pudieron enviar') + '; revisa esos datos en la nota del paciente (o en las hojas originales) para que un profesional los pase a la historia.')); var pl = n('ul', 'pi-hint'); prop.failed.forEach(function (x) { pl.append(n('li', '', x.label + ' — ' + x.message)); }); box.append(pl); }
    if (prop.skipped.length) { box.append(n('p', 'pi-hint', prop.skipped.length + (prop.skipped.length === 1 ? ' dato no se puede proponer' : ' datos no se pueden proponer') + ' a la historia (embarazo, más de 120 caracteres en un registro, o más de 20 propuestas): revísalos en la nota del paciente o en las hojas originales.')); var sl = n('ul', 'pi-hint'); prop.skipped.forEach(function (x) { sl.append(n('li', '', x)); }); box.append(sl); }
    if (failed.length) { var ul = n('ul', 'pi-hint'); failed.forEach(function (x) { ul.append(n('li', '', 'Hoja ' + (x.index + 1) + ': ' + x.message)); }); box.append(ul); }
    var report = n('div', 'pi-report'); report.append(
      summaryBlock('Se cargó', [{ label: 'Datos del paciente', items: sum.cargado.datos, tone: 'ok' }, { label: 'Alertas médicas', items: sum.cargado.alertas, tone: 'ok' }, { label: 'En la nota de revisión clínica', items: sum.cargado.nota, tone: 'ok' }, { label: 'Archivo', items: sum.cargado.archivo, tone: 'ok' }]),
      summaryBlock('Faltó o quedó pendiente', [{ label: 'Sin dato', items: sum.falta.sinDato, tone: 'warn' }, { label: 'Sin marcar (no se guardó)', items: sum.falta.sinMarcar, tone: 'warn' }, { label: 'Por hacer', items: sum.falta.pendiente, tone: 'warn' }]));
    var copyBtn = button('Copiar resumen', 'ic-link', function () { var text = sum.texto; try { navigator.clipboard.writeText(text).then(function () { copyBtn.textContent = 'Copiado'; }, function () { copyBtn.textContent = 'No se pudo copiar'; }); } catch (e) { copyBtn.textContent = 'No se pudo copiar'; } });
    report.append(copyBtn); box.append(report);
    if (state.dupUnchecked) box.append(n('p', 'pi-hint', 'No se pudo comprobar si el paciente ya existía por teléfono o correo. Revisa el directorio por si hay un duplicado.'));
    if (state.domicilioFallo) box.append(n('p', 'pi-hint', 'El domicilio no se pudo guardar; agrégalo desde el expediente.'));
    var foot = n('footer', 'pi-foot'), id = state.patientId;
    if (failed.length) { var retry = button('Reintentar hojas', 'btn btn-secondary', async function () { retry.disabled = true; state.saving = true; try { var again = await storeSheets(); state.saving = false; renderDone(f, again, state.prop); } catch (e) { state.saving = false; retry.disabled = false; setStatus(errorText(e), 'error'); } }); foot.append(retry); }
    if (prop.failed.length) { var again2 = button('Reintentar propuestas', 'btn btn-secondary', async function () { again2.disabled = true; state.saving = true; var p2; try { p2 = await proposeHistory(f); } catch (e) { p2 = prop; } state.saving = false; renderDone(f, failed, p2); }); foot.append(again2); }
    foot.append(button('Importar otro', 'btn btn-secondary', function () { close(true); open(); }), button('Abrir expediente', 'btn btn-primary', function () { close(true); if (typeof window.verPaciente === 'function') window.verPaciente(id); }));
    state.body.append(box, foot);
    if (typeof window.cargarPacientes === 'function') { try { window.cargarPacientes(); } catch (e) { /* refresco opcional */ } }
  }

  // ───────── Entrada ─────────
  async function open() {
    if (state) return;
    if (!sb() || !tenant() || typeof HTMLDialogElement === 'undefined') { window.alert('No se pudo abrir la importación en este momento.'); return; }
    var dialog = n('dialog', 'pi-dialog'), body = n('div', 'pi-box'); dialog.setAttribute('aria-labelledby', 'pi-title'); dialog.append(body);
    dialog.addEventListener('cancel', function (e) { e.preventDefault(); close(false); });
    state = { dialog: dialog, body: body, files: [], saved: false, dupSeen: {} }; document.body.append(dialog); dialog.showModal();
    shell('Importar expediente físico', 'Comprobando permisos…');
    try {
      var results = await Promise.all(['patients.manage', 'clinical.write'].map(function (p) { return rpc('smyl_has_permission', { p_tenant_id: tenant(), p_permission: p }); }));
      if (!state) return;
      if (results[0] !== true || results[1] !== true) { shell('Sin permiso', 'Tu rol no permite dar de alta pacientes e importar expedientes. Pídelo a quien administra tu clínica.'); state.body.append(button('Cerrar', 'btn btn-secondary', function () { close(true); })); return; }
    } catch (error) { if (state) { shell('No se pudo abrir', errorText(error)); state.body.append(button('Cerrar', 'btn btn-secondary', function () { close(true); })); } return; }
    renderUpload();
  }
  window.SmylPatientImport = Object.freeze({ open: open });
})();
