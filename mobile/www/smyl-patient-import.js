/* Importar expedientes físicos (fase 1): la recepción sube las hojas de UN expediente (fotos o PDF), la IA (función patient-import-extract) lee y SUGIERE los
 * datos, una persona los revisa junto al original y, solo entonces, se da de alta al paciente y se guardan las hojas en su archivo clínico seguro.
 * Nada se escribe antes de la confirmación. Los textos que vienen del servidor o de la IA se muestran siempre con textContent. */
(function () {
  'use strict';
  var MAX_FILES = 8, MAX_ORIGINAL = 20 * 1048576, MAX_PDF_B64 = 5500000, MAX_SIDE = 1800;
  var TYPES = { 'image/jpeg': 1, 'image/png': 1, 'image/webp': 1, 'application/pdf': 1 };
  var CATS = { alergia: 'Alergia', enfermedad: 'Enfermedad', medicamento: 'Medicamento', cirugia: 'Cirugía', embarazo: 'Embarazo', otro: 'Otro' };
  var ALERTAS = { alergia: 1, enfermedad: 1, medicamento: 1 };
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
      var url = URL.createObjectURL(file);
      var img = await new Promise(function (resolve, reject) { var i = new Image(); i.onload = function () { resolve(i); }; i.onerror = function () { reject(new Error('imagen')); }; i.src = url; });
      var scale = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight)), canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale)); canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height); URL.revokeObjectURL(url);
      var blob = await new Promise(function (resolve) { canvas.toBlob(resolve, 'image/jpeg', 0.82); });
      if (blob) return { media_type: 'image/jpeg', file_base64: await readBase64(blob) };
    } catch (e) { /* si el navegador no puede reducirla, se manda tal cual */ }
    return { media_type: file.type, file_base64: await readBase64(file) };
  }
  async function invokeExtract(files) {
    var res = await sb().functions.invoke('patient-import-extract', { body: { files: files, clinic_attestation: true } });
    var data = res && res.data, err = res && res.error;
    if (err && err.context && typeof err.context.json === 'function') { try { data = await err.context.json(); } catch (e) { /* sin cuerpo */ } }
    if (!data || data.error) throw new Error((data && data.error) || 'No se pudo leer el expediente. Captura los datos a mano.');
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
    var hint = n('p', 'pi-hint', 'JPG, PNG, WebP o PDF · hasta ' + MAX_FILES + ' hojas · máximo 20 MB por archivo. Endereza la hoja y procura buena luz.');
    var list = n('ul', 'pi-files'); state.list = list;
    zone.append(actions, hint, list, pick, shoot);
    function add(fileList) {
      Array.prototype.forEach.call(fileList || [], function (file) {
        if (state.files.length >= MAX_FILES) { setStatus('Máximo ' + MAX_FILES + ' hojas por expediente.', 'error'); return; }
        if (!TYPES[file.type]) { setStatus('«' + file.name + '» no es JPG, PNG, WebP ni PDF.', 'error'); return; }
        if (!file.size || file.size > MAX_ORIGINAL) { setStatus('«' + file.name + '» pesa más de 20 MB.', 'error'); return; }
        state.files.push({ file: file, fileId: crypto.randomUUID(), url: file.type === 'application/pdf' ? '' : URL.createObjectURL(file) });
      });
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
      var del = button('Quitar', 'ic-link pi-remove', function () { if (item.url) URL.revokeObjectURL(item.url); state.files.splice(i, 1); refreshList(); });
      del.setAttribute('aria-label', 'Quitar la hoja ' + (i + 1)); li.append(thumb, meta, del); state.list.append(li);
    });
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
    form.append(n('p', 'pi-hint', 'Lo que la IA leyó con poca confianza viene sin marcar: márcalo solo si lo verificaste en la hoja. Los antecedentes y visitas se guardan como una nota «pendiente de revisión clínica» en el expediente, y las alergias, enfermedades y medicamentos marcados quedan como alertas. Un profesional debe verificarlos.'));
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
      state.saved = true; state.saving = false; renderDone(f, failed);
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
  function renderDone(f, failed) {
    shell(failed.length ? 'Paciente creado, faltan hojas por guardar' : 'Paciente creado', f.nombre + (f.apellido ? ' ' + f.apellido : ''));
    var box = n('section', 'pi-done'), mark = n('span', 'pi-done-mark', failed.length ? '!' : '✓'); box.append(mark);
    box.append(n('p', '', failed.length ? failed.length + ' de ' + state.files.length + ' hojas no se pudieron guardar en el archivo del paciente. Puedes reintentarlo o subirlas después desde su expediente.' : 'Se creó el expediente y se guardaron ' + state.files.length + (state.files.length === 1 ? ' hoja' : ' hojas') + ' originales. Un profesional debe revisar los antecedentes importados.'));
    if (failed.length) { var ul = n('ul', 'pi-hint'); failed.forEach(function (x) { ul.append(n('li', '', 'Hoja ' + (x.index + 1) + ': ' + x.message)); }); box.append(ul); }
    if (state.dupUnchecked) box.append(n('p', 'pi-hint', 'No se pudo comprobar si el paciente ya existía por teléfono o correo. Revisa el directorio por si hay un duplicado.'));
    if (state.domicilioFallo) box.append(n('p', 'pi-hint', 'El domicilio no se pudo guardar; agrégalo desde el expediente.'));
    var foot = n('footer', 'pi-foot'), id = state.patientId;
    if (failed.length) { var retry = button('Reintentar hojas', 'btn btn-secondary', async function () { retry.disabled = true; state.saving = true; try { var again = await storeSheets(); state.saving = false; renderDone(f, again); } catch (e) { state.saving = false; retry.disabled = false; setStatus(errorText(e), 'error'); } }); foot.append(retry); }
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
