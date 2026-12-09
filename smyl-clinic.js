/* Stage 3: clinician-owned plan with explicit AI drafting. AI never saves, approves or sends. */
(function () {
  'use strict';
  var model = window.SmylClinicalModel;
  var current = null, sequence = 0, patientSequence = 0, savingPatient = false, patientAttempt = null, patientFormTouched = false;
  var patientMessage = '', patientFailure = false, patientDirectoryFilter = 'all', patientMenuDismissBound = false;
  function el(tag, cls, text) {
    var n = document.createElement(tag); if (cls) n.className = cls;
    if (text != null) n.textContent = text; return n;
  }
  function button(text, fn, cls) {
    var n = el('button', cls || 'btn btn-secondary', text); n.type = 'button';
    n.addEventListener('click', fn); return n;
  }
  function field(label, id, value, limit, multiline) {
    var box = el('div', 'clinic-field'), lbl = el('label', '', label);
    var input = el(multiline ? 'textarea' : 'input'); input.id = id;
    lbl.htmlFor = id; input.value = value || ''; input.maxLength = limit;
    if (multiline) input.rows = 3;
    box.append(lbl, input); return box;
  }
  function notice(text, error) {
    var n = el('p', 'clinic-notice' + (error ? ' clinic-error' : ''), text);
    n.setAttribute('role', error ? 'alert' : 'status'); return n;
  }
  function skeleton(kind, opts) {
    if (window.SmylSkeleton) return window.SmylSkeleton.node(kind, opts);
    return notice((opts && opts.label ? opts.label : 'Cargando') + '…');
  }
  function fullName(p) { return [p.nombre, p.apellido].filter(Boolean).join(' '); }
  function date(value) { return value ? new Date(value).toLocaleString('es-MX') : ''; }
  async function checked(query) {
    var response = await sbTimeout(query, 20000);
    if (response.error) throw response.error;
    return response.data;
  }
  function patientClinicName() {
    var t = window.tenantData || {};
    return (t.config && t.config.consultorio) || t.nombre || '';
  }
  function updatePatientClinicLine() {
    var line = document.getElementById('patient-clinic-line');
    if (!line) return;
    var clinic = patientClinicName(), branch = document.getElementById('mp-sucursal');
    var branchName = branch && branch.value && branch.selectedOptions.length ? branch.selectedOptions[0].textContent.trim() : '';
    line.textContent = [clinic ? 'Clínica: ' + clinic : '', branchName ? 'Sucursal: ' + branchName : ''].filter(Boolean).join(' · ');
    line.hidden = !line.textContent;
  }
  // Antes de llenar el formulario, pregunta a la base lo mismo que exigirá la
  // política de camila_pacientes: que la clínica de la sesión sea la de la
  // pantalla y que el rol tenga patients.manage. Si la base no tiene estas
  // funciones (PGRST202) no bloquea nada.
  async function patientPermissionCheck(tenant) {
    try {
      var results = await Promise.all([
        sbTimeout(sb.rpc('smyl_current_tenant'), 10000),
        sbTimeout(sb.rpc('smyl_has_permission', { p_tenant_id: tenant, p_permission: 'patients.manage' }), 10000)
      ]);
      var resolved = results[0], allowed = results[1];
      if ((resolved.error && resolved.error.code === 'PGRST202') || (allowed.error && allowed.error.code === 'PGRST202')) return null;
      if ((resolved.error && resolved.error.code === 'PGRST301') || (allowed.error && allowed.error.code === 'PGRST301')) return { ok: false, reason: 'session' };
      if (resolved.error || allowed.error) return null;
      if (resolved.data && resolved.data !== tenant) return { ok: false, reason: 'tenant' };
      return { ok: allowed.data === true, reason: allowed.data === true ? '' : 'permission' };
    } catch (_) { return null; }
  }
  function patientBlockMessage(reason) {
    if (reason === 'session') return 'Tu sesión expiró. Vuelve a iniciar sesión para dar de alta pacientes.';
    if (reason === 'tenant') return 'Tu cuenta está activa en una clínica distinta a la que muestra la pantalla. Cierra sesión y vuelve a entrar.';
    if (reason === 'scope') return 'Tu cuenta tiene permiso para dar de alta pacientes, pero el alcance de datos de tu rol no incluye la ficha nueva y la base la rechazó. Pide al propietario que revise el alcance de «Pacientes» de tu rol en Mi clínica → Equipo, roles y profesionales.';
    return 'Tu rol en esta clínica no permite dar de alta ni editar pacientes (permiso «Pacientes · gestionar»). Pide al propietario que lo active en Mi clínica → Equipo, roles y profesionales.';
  }
  var intakeCatalogs = { tenant: null, branches: [], professionals: [] };
  var duplicateTimer = null, duplicateAck = false, duplicateHits = [];
  // Misma regla que smyl_normalize_contact_phone() en la base, para que el aviso
  // de duplicado coincida con lo que luego usa la vinculación automática del chat.
  function phoneKey(value) {
    var digits = String(value || '').replace(/\D/g, '');
    if (digits.length === 10) return digits;
    if (digits.length === 12 && digits.slice(0, 2) === '52') return digits.slice(2);
    if (digits.length === 13 && digits.slice(0, 3) === '521') return digits.slice(3);
    return digits.length >= 8 && digits.length <= 15 ? digits : '';
  }
  function composePhone(cc, national) {
    var digits = String(national || '').replace(/\D/g, '');
    if (!digits) return '';
    if (!cc) return String(national || '').trim();
    return '+' + cc + ' ' + digits;
  }
  function splitPhone(value) {
    var raw = String(value || '').trim();
    var select = document.getElementById('mp-tel-cc');
    var codes = Array.prototype.map.call(select.options, function (option) { return option.value; });
    var match = raw.match(/^\+(\d{1,3})[\s-]*(.*)$/);
    if (match && codes.indexOf(match[1]) >= 0) return { cc: match[1], national: match[2].replace(/\D/g, '') };
    if (match) return { cc: '', national: raw };
    var digits = raw.replace(/\D/g, '');
    if (digits.length === 10) return { cc: '52', national: digits };
    return { cc: raw ? '' : '52', national: raw };
  }
  function readAlerts() {
    return Array.prototype.map.call(document.querySelectorAll('#mp-alertas .mp-chip'), function (chip) { return chip.dataset.value; });
  }
  function renderAlerts(values) {
    var host = document.getElementById('mp-alertas'); host.replaceChildren();
    (values || []).slice(0, 20).forEach(function (value) {
      var chip = el('span', 'mp-chip', value); chip.dataset.value = value;
      var remove = el('button', '', '×'); remove.type = 'button'; remove.setAttribute('aria-label', 'Quitar ' + value);
      remove.addEventListener('click', function () { chip.remove(); patientFormTouched = true; updatePatientExtraSummaries(); });
      chip.append(remove); host.append(chip);
    });
  }
  function addAlert(value) {
    var text = String(value || '').trim().slice(0, 60);
    if (!text) return;
    var existing = readAlerts();
    if (existing.length >= 20 || existing.some(function (item) { return item.toLowerCase() === text.toLowerCase(); })) return;
    renderAlerts(existing.concat([text])); updatePatientExtraSummaries();
  }
  async function loadIntakeCatalogs(tenant) {
    if (intakeCatalogs.tenant === tenant) return intakeCatalogs;
    var result = { tenant: tenant, branches: [], professionals: [] };
    try {
      var rows = await Promise.all([
        checked(sb.from('smyl_branches').select('id,name,is_default').eq('tenant_id', tenant).eq('active', true).order('name')),
        checked(sb.from('smyl_professionals').select('id,display_name').eq('tenant_id', tenant).eq('active', true).order('display_name'))
      ]);
      result.branches = rows[0] || []; result.professionals = rows[1] || [];
    } catch (_) { /* sin catálogos el alta sigue funcionando, solo sin sucursal ni profesional */ }
    intakeCatalogs = result; return result;
  }
  function fillIntakeSelects(catalogs, patient) {
    var branch = document.getElementById('mp-sucursal'), professional = document.getElementById('mp-profesional');
    // Quien no tiene «Todas las sucursales» solo puede registrar pacientes en las suyas; el perfil global puede dejarlo sin sucursal.
    var scope = window.SmylBranchScope, isGlobal = !scope || !scope.isGlobal || scope.isGlobal(), list = catalogs.branches;
    if (scope && !isGlobal && scope.branches) {
      var mineIds = scope.branches().map(function (row) { return row.branch_id; });
      var mine = list.filter(function (item) { return mineIds.indexOf(item.id) !== -1; });
      if (mine.length) list = mine;
    }
    branch.replaceChildren();
    if (isGlobal) branch.append(new Option('Sin sucursal', ''));
    list.forEach(function (item) { branch.append(new Option(item.name, item.id)); });
    // Un paciente compartido desde otra sucursal conserva la suya: sin esta opción el guardado intentaría quitársela.
    if (patient && patient.branch_id && !list.some(function (item) { return item.id === patient.branch_id; })) {
      var origin = catalogs.branches.find(function (item) { return item.id === patient.branch_id; });
      branch.append(new Option(origin ? origin.name : 'Sucursal de registro', patient.branch_id));
    }
    professional.replaceChildren(new Option('Por asignar', ''));
    catalogs.professionals.forEach(function (item) { professional.append(new Option(item.display_name, item.id)); });
    var preferred = list.find(function (item) { return item.is_default; }) || list[0];
    var active = scope && scope.effectiveId ? scope.effectiveId() : null;
    var activeInList = active && list.some(function (item) { return item.id === active; }) ? active : '';
    branch.value = (patient && patient.branch_id) || activeInList || (list.length === 1 && preferred ? preferred.id : (isGlobal ? '' : (preferred ? preferred.id : '')));
    if (patient && patient.branch_id && branch.value !== patient.branch_id) branch.value = '';
    document.getElementById('mp-sucursal-fg').hidden = list.length < 2 && !(patient && patient.branch_id && !list.some(function (item) { return item.id === patient.branch_id; }));
    // Paciente existente sin sucursal: aquí no se asigna (se hace desde su ficha o su chat, con registro); no se muestra una sucursal que no se guardaría.
    branch.disabled = !!(patient && patient.id && !patient.branch_id);
    if (branch.disabled) { branch.replaceChildren(new Option('Sin sucursal · se asigna desde la ficha del paciente', '')); branch.value = ''; document.getElementById('mp-sucursal-fg').hidden = false; }
    professional.value = (patient && patient.professional_id) || '';
    if (patient && patient.professional_id && professional.value !== patient.professional_id) professional.value = '';
    updatePatientClinicLine();
    updatePatientExtraSummaries();
  }
  function updatePatientExtraSummaries() {
    var care = document.querySelector('#modal-paciente .mp-care-extra'), alertBox = document.querySelector('#modal-paciente .mp-alert-extra'), additional = document.querySelector('#modal-paciente .mp-additional-extra');
    if (!care || !alertBox || !additional) return;
    var careParts = [], branchField = document.getElementById('mp-sucursal-fg'), branch = document.getElementById('mp-sucursal'), professional = document.getElementById('mp-profesional'), origin = document.getElementById('mp-origen');
    if (!branchField.hidden && branch.value) careParts.push(branch.selectedOptions[0].textContent.trim());
    if (professional.value) careParts.push(professional.selectedOptions[0].textContent.trim());
    if (origin.value) careParts.push(origin.selectedOptions[0].textContent.trim());
    var careSummary = care.querySelector('summary small');
    careSummary.textContent = careParts.length ? careParts.slice(0, 2).join(' · ') : 'Opcional'; care.dataset.filled = String(!!careParts.length);
    var alerts = readAlerts();
    alertBox.querySelector('summary small').textContent = alerts.length ? alerts.length + (alerts.length === 1 ? ' alerta' : ' alertas') : 'Sólo si aplica'; alertBox.dataset.filled = String(!!alerts.length);
    var additionalCount = ['mp-fnac','mp-genero','mp-notas'].filter(function (id) { return !!document.getElementById(id).value.trim(); }).length;
    additional.querySelector('summary small').textContent = additionalCount ? additionalCount + (additionalCount === 1 ? ' dato' : ' datos') : 'Opcional'; additional.dataset.filled = String(!!additionalCount);
  }
  function updateWhatsAppConsent() {
    var input = document.getElementById('mp-tel'), consent = document.getElementById('mp-consent-wa'), help = document.getElementById('mp-tel-help');
    var phone = composePhone(document.getElementById('mp-tel-cc').value, input.value), valid = !!phoneKey(phone);
    consent.disabled = !valid && !consent.checked;
    consent.setAttribute('aria-describedby', 'mp-tel-help');
    if (help) help.textContent = valid ? 'Número listo para identificar conversaciones y enviar recordatorios.' : 'Agrega un número válido para registrar la autorización de WhatsApp.';
    input.setAttribute('aria-invalid', String(!!input.value.trim() && !valid));
    input.setAttribute('aria-describedby', 'mp-tel-help');
  }
  function renderDuplicates(hits) {
    var host = document.getElementById('mp-duplicados'); host.replaceChildren();
    duplicateHits = hits || [];
    if (!duplicateHits.length) return;
    var first = duplicateHits[0];
    var box = el('div', 'clinic-notice clinic-error mp-dup'); box.setAttribute('role', 'alert');
    box.append(el('strong', '', duplicateHits.length === 1 ? 'Ya existe un paciente con estos datos' : 'Ya existen ' + duplicateHits.length + ' pacientes con estos datos'));
    box.append(el('p', '', [first.name, first.match === 'telefono' ? 'mismo teléfono' : 'mismo correo', first.phone, first.email].filter(Boolean).join(' · ')));
    var actions = el('div', 'mp-dup-actions');
    actions.append(button('Abrir su ficha', function () { patientFormTouched = false; window.cerrarModalPaciente(); verPaciente(first.id); }, 'btn btn-primary btn-sm'));
    actions.append(button('Es otra persona, continuar', function () { duplicateAck = true; host.replaceChildren(); }, 'btn btn-secondary btn-sm'));
    box.append(actions); host.append(box);
  }
  async function findDuplicates(tenant, email, phone, excludeId) {
    var emailKey = String(email || '').trim().toLowerCase(), key = phoneKey(phone);
    if (!emailKey && !key) return [];
    var response = await sbTimeout(sb.rpc('smyl_patient_duplicates', { p_tenant_id: tenant, p_email: emailKey, p_telefono: phone, p_exclude_id: excludeId || null }), 10000);
    if (response.error && (response.error.code === 'PGRST202' || response.error.code === '42883')) {
      // La base aún no tiene la RPC: comparar con la lista ya cargada en pantalla.
      return todosLosPacientes.filter(function (p) {
        if (p._local || p.id === excludeId) return false;
        return (emailKey && String(p.email || '').trim().toLowerCase() === emailKey) || (key && phoneKey(p.telefono) === key);
      }).slice(0, 5).map(function (p) {
        return { id: p.id, name: fullName(p), email: p.email, phone: p.telefono, match: key && phoneKey(p.telefono) === key ? 'telefono' : 'email' };
      });
    }
    if (response.error) return [];
    return response.data || [];
  }
  function scheduleDuplicateCheck() {
    clearTimeout(duplicateTimer);
    duplicateAck = false;
    duplicateTimer = setTimeout(async function () {
      var tenant = tenantId, editing = editandoPacienteId;
      var email = document.getElementById('mp-email').value.trim();
      var phone = composePhone(document.getElementById('mp-tel-cc').value, document.getElementById('mp-tel').value);
      try {
        var hits = await findDuplicates(tenant, email, phone, editing);
        if (tenant === tenantId && document.getElementById('modal-paciente').classList.contains('visible')) renderDuplicates(hits);
      } catch (_) {}
    }, 450);
  }
  async function clinicalCapabilities(tenant) {
    if (miRolEquipo === 'dueño') return { canRead: true, canWrite: true, canApprove: true };
    var auth = await sb.auth.getUser(), actor = auth.data && auth.data.user && auth.data.user.id;
    if (!actor) return { canRead: false, canWrite: false, canApprove: false };
    var assignments = await checked(sb.from('smyl_member_roles').select('role_id').eq('tenant_id', tenant).eq('user_id', actor));
    var roleIds = (assignments || []).map(function (row) { return row.role_id; });
    if (!roleIds.length) return { canRead: false, canWrite: false, canApprove: false };
    var rows = await checked(sb.from('smyl_role_permissions').select('permission_key').eq('tenant_id', tenant).in('role_id', roleIds));
    var permissions = new Set((rows || []).map(function (row) { return row.permission_key; }));
    return { canRead: permissions.has('clinical.read'), canWrite: permissions.has('clinical.write'), canApprove: permissions.has('clinical.approve') };
  }
  function localPatients() {
    return [];
  }
  function leave() {
    if (current && current.saving) { alert('Espera a que termine el guardado.'); return false; }
    if (current && current.aiBusy) { alert('Espera a que termine el borrador con IA o cancélalo.'); return false; }
    if (current && current.dirty && !confirm('Hay cambios sin guardar en la ficha. ¿Quieres salir y descartarlos?')) return false;
    sequence++; current = null; return true;
  }
  function formDocument() {
    return model.normalize({
      reason: document.getElementById('clinic-reason').value,
      background: document.getElementById('clinic-background').value,
      assessment: document.getElementById('clinic-assessment').value,
      treatments: Array.from(document.querySelectorAll('.clinic-treatment')).map(function (row) {
        var service = row.dataset.serviceSnapshot ? JSON.parse(row.dataset.serviceSnapshot) : null;
        return {
          id: row.dataset.treatmentId, name: row.querySelector('[data-field="name"]').value,
          area: row.querySelector('[data-field="area"]').value, notes: row.querySelector('[data-field="notes"]').value,
          phase: row.querySelector('[data-field="phase"]').value, service_id: row.dataset.serviceId || null,
          service_revision: row.dataset.serviceRevision ? Number(row.dataset.serviceRevision) : null,
          service_snapshot: service, teeth: JSON.parse(row.dataset.teeth || '[]'), surfaces: JSON.parse(row.dataset.surfaces || '[]')
        };
      })
    });
  }
  // Local professional-preview adapter, NOT patient authorization or publishing.
  // Never expose the full clinical document to the patient-facing renderer.
  function capturePatientReview(tenant, patient) {
    var ctx = current, row = ctx && ctx.row;
    function available() {
      return current === ctx && ctx && ctx.ready && document.getElementById('clinic-form') && !ctx.dirty && !ctx.saving &&
        ctx.tenant === tenant && ctx.patient === patient && tenantId === tenant &&
        pacienteActual && pacienteActual.id === patient && !pacienteActual._local &&
        ctx.canApprove && document.getElementById('p-paciente-detalle').classList.contains('activa') &&
        ctx.row === row && row && JSON.stringify(formDocument()) === ctx.saved && row.tenant_id === tenant && row.patient_id === patient &&
        row.status === 'reviewed' && Number.isInteger(row.revision) && row.revision > 0 &&
        row.reviewed_by && row.reviewed_at && Number.isFinite(Date.parse(row.reviewed_at));
    }
    if (!available()) return null;
    var assessment = model.normalize(row.document).assessment;
    if (!assessment.trim()) return null;
    var revision = row.revision, reviewedAt = row.reviewed_at;
    return Object.freeze({
      assessment: assessment, revision: revision, reviewedAt: reviewedAt,
      isCurrent: function () {
        return !!available() && row.revision === revision && row.reviewed_at === reviewedAt &&
          model.normalize(row.document).assessment === assessment;
      }
    });
  }
  function changed() {
    if (!current || !current.ready) return;
    current.dirty = JSON.stringify(formDocument()) !== current.saved;
    document.getElementById('clinic-review-confirm').checked = false;
    if (current.aiDraft) clearAIDraft('La información cambió. Genera otro borrador si quieres volver a usar la IA.');
    planTotals();
    paintMissingTeeth();
    renderSuggestions();
    status();
  }
  function status() {
    if (!current || !document.getElementById('clinic-form')) return;
    var savedReview = current.row && current.row.status === 'reviewed';
    var label = current.dirty ? 'Cambios sin guardar' : savedReview ? 'Revisado por el profesional' : current.row ? 'Borrador guardado' : 'Sin guardar';
    document.getElementById('clinic-state').textContent = label;
    document.getElementById('clinic-state').classList.toggle('clinic-reviewed', savedReview && !current.dirty);
    document.getElementById('clinic-save-status').textContent = current.saving ? 'Guardando…' : current.dirty && savedReview ? 'Al guardar, esta versión volverá a borrador. La revisión anterior permanece en el historial.' : current.row ? 'Versión ' + current.row.revision + ' · ' + date(current.row.updated_at) : 'No se guarda automáticamente. Tus notas no se envían al paciente ni al servicio de mensajería.';
    document.getElementById('clinic-save').disabled = !current.ready || !current.canWrite || current.saving || (!current.dirty && !!current.row);
    document.getElementById('clinic-review').disabled = !current.ready || !current.canWrite || !current.canApprove || current.saving || (savedReview && !current.dirty);
    document.getElementById('clinic-add').disabled = !current.ready || !current.canWrite || current.saving || document.querySelectorAll('.clinic-treatment').length >= 20;
    var addServiceButton = document.getElementById('clinic-add-service'); if (addServiceButton) addServiceButton.disabled = document.getElementById('clinic-add').disabled;
    var proposal = document.getElementById('clinic-proposal');
    if (proposal) proposal.disabled = !current.canApprove || !savedReview || current.dirty || current.saving;
    var resume = document.getElementById('clinic-portal-return');
    if (resume) {
      var ready = !!capturePatientReview(current.tenant, current.patient);
      resume.querySelector('p').textContent = ready ? 'Listo. Tu valoración y propuesta ya están revisadas.' : 'Falta completar la valoración y el tratamiento, y pulsar «Revisar propuesta». Después podrás continuar aquí.';
      resume.querySelector('button').disabled = !ready;
    }
    updateAIState();
  }
  var rowSequence = 0;
  // Servicios cuyo precio depende de las piezas marcadas: sin piezas, el sistema cobraría 1 pieza.
  function needsTeeth(snap) {
    var mode = snap && snap.pricing_mode, scope = snap && snap.scope_type;
    return mode === 'per_tooth' || mode === 'per_surface' || scope === 'tooth' || scope === 'teeth' || scope === 'surface';
  }
  // Aviso: servicios cuyo precio depende de las piezas y aún no tienen ninguna (p. ej. tras aplicar un plan tipo).
  function paintMissingTeeth() {
    var box = document.getElementById('clinic-missing-teeth'); if (!box) return;
    var pending = Array.prototype.filter.call(document.querySelectorAll('.clinic-treatment'), function (row) {
      var snap = row.dataset.serviceSnapshot ? JSON.parse(row.dataset.serviceSnapshot) : null;
      return needsTeeth(snap) && !JSON.parse(row.dataset.teeth || '[]').length;
    });
    box.hidden = !pending.length;
    var text = box.querySelector('[data-missing-text]'), go = box.querySelector('button');
    if (!pending.length) { text.textContent = ''; return; }
    text.textContent = pending.length === 1 ? 'Falta elegir las piezas de 1 servicio.' : 'Faltan piezas en ' + pending.length + ' servicios.';
    go.onclick = function () { var row = pending[0]; row.scrollIntoView({ block: 'center', behavior: 'smooth' }); editTreatmentTargets(row); };
  }
  function treatmentSummary(row) {
    var teeth = JSON.parse(row.dataset.teeth || '[]'), surfaces = JSON.parse(row.dataset.surfaces || '[]');
    var snap = row.dataset.serviceSnapshot ? JSON.parse(row.dataset.serviceSnapshot) : null;
    setTimeout(paintMissingTeeth, 0);
    var summary = row.querySelector('.clinic-treatment-target-summary'), chip = row.querySelector('.clinic-teeth-chip');
    summary.textContent = teeth.length
      ? 'Piezas ' + teeth.join(' · ') + (surfaces.length ? ' · ' + surfaces.join('') : '')
      : (needsTeeth(snap) ? 'Elegir piezas' : 'Sin piezas · general');
    if (chip) {
      chip.dataset.empty = String(!teeth.length);
      chip.dataset.needed = String(!teeth.length && needsTeeth(snap));
      chip.setAttribute('aria-label', teeth.length ? 'Cambiar piezas: ' + teeth.join(', ') : 'Elegir piezas dentales');
    }
    // La zona se llena sola con las piezas, salvo que el profesional ya la haya escrito a mano.
    var area = row.querySelector('[data-field="area"]');
    if (area && (!area.value || area.value === row.dataset.areaAuto)) {
      var auto = teeth.length ? teeth.join(', ') : '';
      area.value = auto; row.dataset.areaAuto = auto;
    }
  }
  function editTreatmentTargets(row) {
    var teeth = new Set(JSON.parse(row.dataset.teeth || '[]')), surfaces = new Set(JSON.parse(row.dataset.surfaces || '[]'));
    var dialog = el('dialog','clinic-dialog clinic-target-dialog'), title = el('h2','','Piezas y superficies');
    dialog.setAttribute('aria-label','Seleccionar piezas y superficies');
    dialog.append(title,el('p','clinic-privacy','Marca únicamente lo confirmado por el profesional. Sin marca significa sin pieza asociada, no “sano”.'));
    var hasPrimary = Array.from(teeth).some(function(t){return /^[5-8]/.test(t);}), hasPermanent = Array.from(teeth).some(function(t){return /^[1-4]/.test(t);});
    var snap = window.SmylDentalProgress && typeof SmylDentalProgress.map === 'function' ? SmylDentalProgress.map(current.tenant, current.patient, null) : null;
    var mode = hasPrimary ? (hasPermanent ? 'mixed' : 'primary') : ((snap && snap.dentition) || 'permanent');
    // Nunca se oculta una pieza ya elegida: si el modo la ocultaría, se pasa a «Mixta».
    function fit(next){var any=Array.from(teeth);var p=any.some(function(t){return /^[5-8]/.test(t);}),q=any.some(function(t){return /^[1-4]/.test(t);});return (p&&next==='permanent')||(q&&next==='primary')?'mixed':next;}
    var control = el('div','clinic-target-dentition'), map = el('div','dr-map clinic-target-map');dialog.append(control,map);
    function draw(){mode=fit(mode);control.replaceChildren(SmylToothMap.dentitionControl({value:mode,onChange:function(next){mode=fit(next);draw();}}));SmylToothMap.render(map,{dentition:mode,state:function(tooth){return {selected:teeth.has(tooth),className:teeth.has(tooth)?'pr-proposed':'',label:teeth.has(tooth)?'Seleccionado':'Sin seleccionar'};},onSelect:function(tooth){if(teeth.has(tooth))teeth.delete(tooth);else teeth.add(tooth);draw();}});}
    draw();
    var surfaceBox=el('fieldset','clinic-surface-picker'),legend=el('legend','','Superficies para las piezas seleccionadas');surfaceBox.append(legend);
    model.surfaces.forEach(function(entry){var label=el('label'),input=el('input');input.type='checkbox';input.value=entry[0];input.checked=surfaces.has(entry[0]);input.onchange=function(){if(input.checked)surfaces.add(input.value);else surfaces.delete(input.value);};label.append(input,document.createTextNode(entry[0]+' · '+entry[1]));surfaceBox.append(label);});
    var actions=el('div','clinic-actions');actions.append(button('Cancelar',function(){dialog.close();}),button('Aplicar selección',function(){row.dataset.teeth=JSON.stringify(Array.from(teeth));row.dataset.surfaces=JSON.stringify(teeth.size?Array.from(surfaces):[]);treatmentSummary(row);dialog.close();changed();},'btn btn-primary'));dialog.append(surfaceBox,actions);document.body.append(dialog);dialog.addEventListener('close',function(){dialog.remove();},{once:true});dialog.showModal();
  }

  // ── Plan con precios ─────────────────────────────────────────────────────────────────────────────────────────
  // El dentista ve cuánto cuesta lo que indica. El precio sale del catálogo (el de la sucursal activa si tiene uno propio); lo que no tiene
  // servicio del catálogo es una indicación sin cobro y no pasa al presupuesto.
  function planMoney(v) { return new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN', maximumFractionDigits: 0 }).format(v); }
  function unitPrice(serviceId) {
    var s = (current.services || []).find(function (x) { return x.id === serviceId; });
    if (!s) return null;
    var scope = window.SmylBranchScope && typeof SmylBranchScope.get === 'function' ? SmylBranchScope.get() : null;
    if (scope && scope !== SmylBranchScope.ALL) {
      var own = (current.branchPrices || []).find(function (x) { return x.service_id === serviceId && x.branch_id === scope; });
      if (own) return Number(own.price);
    }
    return s.reference_price == null ? null : Number(s.reference_price);
  }
  function rowLine(row) {
    var sid = row.dataset.serviceId;
    if (!sid) return { billable: false };
    var snap = row.dataset.serviceSnapshot ? JSON.parse(row.dataset.serviceSnapshot) : null;
    var qty = model.quantity({ service_snapshot: snap, teeth: JSON.parse(row.dataset.teeth || '[]'), surfaces: JSON.parse(row.dataset.surfaces || '[]') });
    var price = unitPrice(sid);
    return { billable: true, price: price, qty: qty, total: price == null ? null : price * qty };
  }
  function planTotals() {
    if (!current || !current.ready) return;
    var rows = Array.from(document.querySelectorAll('.clinic-treatment')), byPhase = {}, total = 0, free = 0, unpriced = 0;
    rows.forEach(function (row) {
      var line = rowLine(row), out = row.querySelector('.clinic-treatment-price'), phase = (row.querySelector('[data-field="phase"]') || {}).value || 'treat';
      if (!line.billable) { free++; if (out) { out.textContent = 'Sin cobro'; out.title = 'No pasa al presupuesto. Elige un servicio del catálogo si quieres cobrarla.'; out.dataset.tone = 'free'; } return; }
      if (line.price == null) { unpriced++; if (out) { out.textContent = 'Sin precio'; out.title = 'Defínelo en Servicios y plantillas para poder presupuestarlo.'; out.dataset.tone = 'warn'; } return; }
      byPhase[phase] = (byPhase[phase] || 0) + line.total; total += line.total;
      if (out) { var snap = row.dataset.serviceSnapshot ? JSON.parse(row.dataset.serviceSnapshot) : null, noTeeth = needsTeeth(snap) && !JSON.parse(row.dataset.teeth || '[]').length; out.textContent = noTeeth ? planMoney(line.price) + ' por pieza' : (line.qty > 1 ? line.qty + ' × ' + planMoney(line.price) + ' = ' : '') + planMoney(line.total); out.title = noTeeth ? 'Elige las piezas para calcular el total.' : 'Precio del catálogo'; out.dataset.tone = noTeeth ? 'warn' : 'ok'; }
    });
    var box = document.getElementById('clinic-plan-total');
    if (!box) return;
    box.replaceChildren();
    var head = el('div', 'clinic-plan-total-head');
    head.append(el('span', '', 'Total estimado del plan'), el('strong', '', planMoney(total)));
    box.append(head);
    model.phases.forEach(function (ph) { if (byPhase[ph[0]]) { var l = el('p', 'clinic-plan-total-line'); l.append(el('span', '', ph[1]), el('b', '', planMoney(byPhase[ph[0]]))); box.append(l); } });
    var notes = [];
    if (free) notes.push(free + (free === 1 ? ' indicación sin cobro' : ' indicaciones sin cobro') + ' (no pasan al presupuesto)');
    if (unpriced) notes.push(unpriced + (unpriced === 1 ? ' servicio sin precio' : ' servicios sin precio'));
    if (notes.length) box.append(el('p', 'clinic-plan-total-note', notes.join(' · ')));
    box.hidden = !rows.length;
    paintStages();
  }
  function openPlanTemplates() {
    if (!current || !current.ready || !current.canWrite || !window.SmylPlanTemplates) return;
    var dlg = el('dialog', 'proposal-service-dialog clinic-template-dialog'), form = el('form'); form.method = 'dialog';
    var head = el('header'); head.append(el('h2', '', 'Plan tipo'), el('p', '', 'Agrega una secuencia completa con un toque. Después ajusta piezas, orden o quita lo que no aplique.'));
    var list = el('div', 'proposal-service-list clinic-template-list'), status = el('p', 'proposal-service-empty'); status.setAttribute('role', 'status'); status.style.cssText = 'flex:1;margin:0;padding:0;align-self:center;text-align:left';
    var foot = el('footer'), close = button('Cerrar', function () { dlg.close(); }, 'btn btn-secondary'); foot.append(status, close);
    form.append(head, list, foot); dlg.append(form); document.body.append(dlg);
    dlg.addEventListener('close', function () { dlg.remove(); });
    function applyTemplate(res) {
      var free = 20 - document.querySelectorAll('.clinic-treatment').length;
      if (!res.items.length) { status.textContent = 'Tu catálogo no tiene estos servicios. Agrégalos en Servicios y plantillas.'; return; }
      if (res.items.length > free) { status.textContent = 'El plan admite hasta 20 tratamientos; quita alguno primero.'; return; }
      var first = null;
      res.items.forEach(function (i) {
        var row = addTreatment({ service_id: i.service.id, service_revision: i.service.catalog_revision, service_snapshot: i.service, name: i.service.patient_name || i.service.name, phase: defaultPhase(i.service), area: i.teeth.join(', '), notes: '', teeth: i.teeth, surfaces: [] });
        if (row && !first) first = row;
      });
      changed(); dlg.close(); if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    // Una tarjeta por plan tipo (del sistema o de la clínica): qué tan completo está en el catálogo y cuánto costaría.
    function renderCard(sum) {
      var tpl = sum.template, res = sum.resolution;
      var card = el('div', 'clinic-template-card');
      var copy = el('div', 'clinic-template-copy'), top = el('div', 'clinic-template-top');
      var badge = el('span', 'clinic-template-badge', sum.complete ? 'Listo ' + sum.ready + '/' + sum.count : sum.ready ? 'Faltan ' + (sum.count - sum.ready) + ' de ' + sum.count : 'Sin servicios en tu catálogo');
      badge.dataset.state = sum.complete ? 'complete' : sum.ready ? 'partial' : 'none';
      var title = el('b', '', tpl.title); if (tpl.custom) title.append(el('span', 'clinic-template-tag', 'De tu clínica'));
      top.append(title, badge);
      copy.append(top); if (tpl.blurb) copy.append(el('small', '', tpl.blurb));
      var chips = el('ul', 'clinic-template-chips');
      sum.steps.forEach(function (st) {
        var li = el('li', st.found ? '' : 'is-missing', st.label);
        if (!st.found) li.title = 'Falta en tu catálogo: agrégalo en Servicios y plantillas';
        chips.append(li);
      });
      copy.append(chips);
      if (sum.ready) {
        var total = el('p', 'clinic-template-total'); total.append('Total aprox. ', el('b', '', planMoney(sum.total)));
        var notes = [];
        if (sum.perPiece) notes.push('los servicios por pieza van con 1 pieza; se ajusta al elegir las piezas');
        if (sum.unpriced) notes.push(sum.unpriced + (sum.unpriced === 1 ? ' servicio sin precio' : ' servicios sin precio'));
        if (!sum.complete) notes.push('sin lo que falta en tu catálogo');
        if (notes.length) total.append(el('small', '', ' · ' + notes.join(' · ')));
        copy.append(total);
      }
      var add = button(sum.complete ? 'Agregar plan' : sum.ready ? 'Agregar ' + sum.ready + ' de ' + sum.count : 'Agregar', function () { applyTemplate(res); }, 'btn btn-primary clinic-template-add'); add.disabled = !res.items.length;
      add.setAttribute('aria-label', (sum.complete ? 'Agregar el plan tipo ' : 'Agregar lo disponible del plan tipo ') + tpl.title + (sum.complete ? '' : ' (' + sum.ready + ' de ' + sum.count + ' servicios)'));
      card.append(copy, add); return card;
    }
    function summaries(templates) {
      return SmylPlanTemplates.rank(templates.map(function (tpl) { return SmylPlanTemplates.summarize(tpl, current.services || [], function (service) { return unitPrice(service.id); }); }));
    }
    // Primero los de la clínica (si la actualización ya está activa), luego los del sistema; completos primero.
    var own = el('div'); list.append(own);
    summaries(SmylPlanTemplates.TEMPLATES).forEach(function (sum) { list.append(renderCard(sum)); });
    // El foco inicial cae en la acción principal, no en la lista con desplazamiento (que se dibujaba con un borde negro).
    var firstAdd = list.querySelector('.clinic-template-add:not(:disabled)'); if (firstAdd) firstAdd.autofocus = true;
    dlg.showModal();
    if (window.SmylPlanCatalog && typeof SmylPlanCatalog.list === 'function') {
      SmylPlanCatalog.list().then(function (rows) {
        if (!dlg.isConnected || !rows.length) return;
        own.append(el('div', 'proposal-service-group', 'De tu clínica'));
        summaries(rows.map(SmylPlanTemplates.fromRow)).forEach(function (sum) { own.append(renderCard(sum)); });
        own.append(el('div', 'proposal-service-group', 'Del sistema'));
      }).catch(function () { /* sin permiso o sin la actualización: quedan los del sistema */ });
    }
  }
  // «Guardar como plan tipo»: los servicios del plan actual, en su orden, para reutilizarlos con otros pacientes.
  function saveAsTemplate() {
    if (!current || !current.ready || !window.SmylPlanCatalog || !window.SmylPlanTemplates) return;
    var steps = SmylPlanTemplates.stepsFromRows(Array.from(document.querySelectorAll('.clinic-treatment')).map(function (row) { return { serviceId: row.dataset.serviceId || '', teeth: JSON.parse(row.dataset.teeth || '[]') }; }));
    var dlg = el('dialog', 'proposal-service-dialog clinic-template-dialog'), form = el('form'); form.method = 'dialog';
    var head = el('header'); head.append(el('h2', '', 'Guardar como plan tipo'), el('p', '', steps.length ? 'Se guardan los ' + steps.length + (steps.length === 1 ? ' servicio' : ' servicios') + ' de este plan, en su orden y con las piezas marcadas. No se guarda nada del paciente ni los precios.' : 'Agrega primero servicios del catálogo: las indicaciones sin cobro no se guardan en un plan tipo.'));
    var nameBox = el('label', 'clinic-field'), nameLabel = el('span', '', 'Nombre del plan'), name = el('input'); name.type = 'text'; name.maxLength = 80; name.placeholder = 'Ej. Ortodoncia completa';
    nameBox.append(nameLabel, name);
    var feedback = el('p', 'proposal-service-empty'); feedback.setAttribute('role', 'alert'); feedback.style.cssText = 'margin:0;padding:0;color:#a2402a';
    var foot = el('footer'), cancel = button('Cancelar', function () { dlg.close(); }, 'btn btn-secondary');
    var save = button('Guardar plan tipo', function () {
      feedback.textContent = '';
      if (name.value.trim().length < 2) { feedback.textContent = 'Ponle un nombre al plan.'; name.focus(); return; }
      save.disabled = true; save.textContent = 'Guardando…';
      SmylPlanCatalog.save(crypto.randomUUID(), name.value.trim(), '', steps).then(function () {
        dlg.close(); var fb = document.getElementById('clinic-feedback'); if (fb) fb.replaceChildren(notice('Plan tipo guardado. Lo encuentras en «Plan tipo» y en Servicios y plantillas.'));
      }).catch(function (e) { feedback.textContent = (e && e.message) || 'No se pudo guardar. Intenta de nuevo.'; save.disabled = false; save.textContent = 'Guardar plan tipo'; });
    }, 'btn btn-primary'); save.disabled = !steps.length;
    foot.append(feedback, cancel, save); form.append(head, nameBox, foot); dlg.append(form); document.body.append(dlg);
    dlg.addEventListener('close', function () { dlg.remove(); }); dlg.showModal(); name.focus();
  }
  function openServicePicker() {
    if (!current || !current.ready || !current.canWrite) return;
    var dlg = el('dialog', 'proposal-service-dialog'), form = el('form'); form.method = 'dialog';
    var head = el('header'); head.append(el('h2', '', 'Agregar servicio'), el('p', '', 'Toca un servicio: se agrega con su precio. Si cobra por pieza, te pedimos las piezas.'));
    var search = el('input', 'proposal-service-search'); search.type = 'search'; search.placeholder = 'Buscar: limpieza, implante, resina…'; search.setAttribute('aria-label', 'Buscar servicio');
    var list = el('div', 'proposal-service-list'), status = el('p', 'proposal-service-empty'); status.setAttribute('role', 'status'); status.style.cssText = 'flex:1;margin:0;padding:0;align-self:center;text-align:left';
    var foot = el('footer'), done = button('Listo', function () { dlg.close(); }, 'btn btn-primary'); foot.append(status, done);
    form.append(head, search, list, foot); dlg.append(form); document.body.append(dlg);
    dlg.addEventListener('close', function () { dlg.remove(); });
    var services = (current.services || []).filter(function (x) { return x.active && x.name; }), cats = window.SmylServiceCatalogModel && SmylServiceCatalogModel.CATEGORIES || [];
    function catLabel(k) { var f = cats.filter(function (c) { return c[0] === k; })[0]; return f ? f[1] : (k || 'Otros'); }
    // «Más usados»: se aprende de lo que esta clínica agrega (solo el conteo por servicio, en este navegador).
    var usageKey = 'smyl_plan_service_use_' + current.tenant;
    function usage() { try { return JSON.parse(localStorage.getItem(usageKey) || '{}') || {}; } catch (_) { return {}; } }
    function bump(id) { try { var u = usage(); u[id] = (u[id] || 0) + 1; localStorage.setItem(usageKey, JSON.stringify(u)); } catch (_) {} }
    function pick(service) {
      if (document.querySelectorAll('.clinic-treatment').length >= 20) { status.textContent = 'El plan admite hasta 20 tratamientos.'; return; }
      var label = service.patient_name || service.name;
      var row = addTreatment({ service_id: service.id, service_revision: service.catalog_revision, service_snapshot: service, name: label, phase: defaultPhase(service), area: '', notes: '', teeth: [], surfaces: [] });
      if (!row) return;
      bump(service.id); changed();
      // Si el precio depende de las piezas, se piden de inmediato; si no, se puede seguir agregando.
      if (needsTeeth(service)) { dlg.close(); row.scrollIntoView({ block: 'center', behavior: 'smooth' }); editTreatmentTargets(row); return; }
      status.textContent = '✓ Agregado: ' + label + '. Puedes agregar otro.';
    }
    function render() {
      var term = search.value.trim().toLocaleLowerCase('es-MX'), shown = services.filter(function (x) { return !term || (x.name + ' ' + (x.patient_name || '') + ' ' + (x.category || '')).toLocaleLowerCase('es-MX').includes(term); });
      list.replaceChildren();
      if (!shown.length) { list.append(el('p', 'proposal-service-empty', services.length ? 'Ningún servicio coincide con la búsqueda.' : 'Todavía no hay servicios activos. Dalos de alta en Servicios y plantillas.')); return; }
      var last = null, use = usage();
      function option(service) {
        var btn = el('button', 'proposal-service-option'); btn.type = 'button';
        var price = unitPrice(service.id), per = needsTeeth(service) && price != null ? ' / pieza' : '';
        btn.append(el('strong', '', service.patient_name || service.name), el('small', '', service.name !== service.patient_name ? service.name : ' '), el('span', 'proposal-service-price', price == null ? 'Sin precio' : planMoney(price) + per));
        btn.addEventListener('click', function () { pick(service); }); return btn;
      }
      // Sin búsqueda, arriba van los más usados de la clínica (hasta 5).
      var top = term ? [] : shown.filter(function (x) { return use[x.id] > 0; }).sort(function (a, b) { return use[b.id] - use[a.id]; }).slice(0, 5);
      if (top.length) { list.append(el('div', 'proposal-service-group', '★ Más usados')); top.forEach(function (service) { list.append(option(service)); }); }
      shown.forEach(function (service) {
        if (service.category !== last) { list.append(el('div', 'proposal-service-group', catLabel(service.category))); last = service.category; }
        list.append(option(service));
      });
    }
    search.addEventListener('input', render); render(); dlg.showModal(); search.focus();
  }
  function ctxCanWrite() { return !!(current && current.canWrite); }
  function addTreatment(item) {
    item = item || {};
    if (document.querySelectorAll('.clinic-treatment').length >= 20) return null;
    var row = el('article', 'clinic-treatment'); rowSequence++;
    row.dataset.treatmentId = item.id || crypto.randomUUID();
    row.dataset.serviceId = item.service_id || '';
    row.dataset.serviceRevision = item.service_revision || '';
    row.dataset.serviceSnapshot = item.service_snapshot ? JSON.stringify(model.snapshot(item.service_snapshot)) : '';
    row.dataset.teeth = JSON.stringify(item.teeth || []);row.dataset.surfaces = JSON.stringify(item.surfaces || []);
    // Encabezado: nombre (ya viene del servicio), total de la línea y quitar.
    var head = el('div', 'clinic-treatment-head');
    var nameField = el('div', 'clinic-field clinic-treatment-name'), nameLabel = el('label', 'clinic-sr', 'Tratamiento o indicación'), name = el('input');
    name.id = 'clinic-item-' + rowSequence + '-name'; nameLabel.htmlFor = name.id; name.value = item.name || ''; name.maxLength = 200; name.dataset.field = 'name'; name.placeholder = 'Tratamiento o indicación';
    name.title = name.value; name.addEventListener('input', function () { name.title = name.value; });
    nameField.append(nameLabel, name);
    var priceLine = el('p', 'clinic-treatment-price'); priceLine.setAttribute('aria-live', 'polite');
    var remove = button('✕', function () { row.remove(); changed(); }, 'clinic-remove');
    remove.setAttribute('aria-label', 'Quitar este tratamiento'); remove.title = 'Quitar';
    // El orden de las filas es el orden del plan (se guarda tal cual): ↑ ↓ para decidir qué va primero.
    var order = el('div', 'clinic-treatment-order');
    var up = button('↑', function () { moveTreatment(row, -1); }, 'clinic-move'); up.setAttribute('aria-label', 'Subir este tratamiento'); up.title = 'Subir';
    var down = button('↓', function () { moveTreatment(row, 1); }, 'clinic-move'); down.setAttribute('aria-label', 'Bajar este tratamiento'); down.title = 'Bajar';
    order.append(up, down);
    head.append(nameField, priceLine, order, remove); row.append(head);
    // Fila de datos: piezas (un toque) y fase.
    var meta = el('div', 'clinic-treatment-meta');
    var chip = button('', function () { editTreatmentTargets(row); }, 'clinic-teeth-chip');
    chip.title = 'Señalar en odontograma';
    var chipIcon = el('span', 'clinic-teeth-icon', '🦷'); chipIcon.setAttribute('aria-hidden', 'true');
    chip.append(chipIcon, el('span', 'clinic-treatment-target-summary'));
    var phaseField = el('div', 'clinic-field clinic-phase-field'), phaseLabel = el('label', 'clinic-sr', 'Fase'), phase = el('select');
    phase.id = 'clinic-item-' + rowSequence + '-phase'; phaseLabel.htmlFor = phase.id; phase.dataset.field = 'phase';
    model.phases.forEach(function (entry) { phase.add(new Option(entry[1], entry[0])); });
    phase.value = item.phase || 'treat'; phaseField.append(phaseLabel, phase);
    meta.append(chip, phaseField); row.append(meta);
    // El servicio ya viene elegido: el selector solo se ofrece en las indicaciones sin cobro.
    var serviceField = el('div', 'clinic-field clinic-service-field'), serviceLabel = el('label', '', 'Servicio del catálogo · opcional'), service = el('select');
    service.dataset.field = 'service'; serviceLabel.htmlFor = 'clinic-item-' + rowSequence + '-service'; service.id = serviceLabel.htmlFor;
    service.append(new Option('Indicación sin cobro (no pasa al presupuesto)', ''));
    (current.services || []).forEach(function (s) { var option = new Option(s.patient_name || s.name, s.id); option.disabled = !s.active; service.append(option); });
    if (item.service_id && !Array.from(service.options).some(function (o) { return o.value === item.service_id; })) { var historical = new Option((item.service_snapshot && item.service_snapshot.patient_name) || item.name, item.service_id); historical.disabled = true; service.append(historical); }
    service.value = item.service_id || '';
    service.onchange = function () {
      var selected = (current.services || []).find(function (s) { return s.id === service.value; });
      if (!selected) { row.dataset.serviceId = ''; row.dataset.serviceRevision = ''; row.dataset.serviceSnapshot = ''; row.dataset.linked = 'false'; treatmentSummary(row); return changed(); }
      row.dataset.serviceId = selected.id; row.dataset.serviceRevision = String(selected.catalog_revision); row.dataset.serviceSnapshot = JSON.stringify(model.snapshot(selected)); row.dataset.linked = 'true';
      name.value = selected.patient_name || selected.name; phase.value = defaultPhase(selected); treatmentSummary(row); changed();
    };
    serviceField.append(serviceLabel, service); row.dataset.linked = String(Boolean(item.service_id)); row.append(serviceField);
    // Zona escrita y detalles: ocultos hasta que se necesiten.
    var more = el('details', 'clinic-treatment-more');
    more.append(el('summary', '', 'Añadir nota o zona'));
    [['Zona · opcional', 'area', 200], ['Detalles · opcional', 'notes', 2000]].forEach(function (entry) {
      var f = field(entry[0], 'clinic-item-' + rowSequence + '-' + entry[1], item[entry[1]], entry[2], entry[1] === 'notes');
      f.lastElementChild.dataset.field = entry[1]; more.append(f);
    });
    if (item.area && /\S/.test(item.area) && !(item.teeth || []).length || item.notes) more.open = true;
    row.append(more);
    document.getElementById('clinic-treatments').append(row);
    row.dataset.areaAuto = (item.teeth || []).length && item.area === (item.teeth || []).join(', ') ? item.area : '';
    treatmentSummary(row);
    planTotals();
    return row;
  }
  function moveTreatment(row, dir) {
    var sibling = dir < 0 ? row.previousElementSibling : row.nextElementSibling;
    while (sibling && !sibling.classList.contains('clinic-treatment')) sibling = dir < 0 ? sibling.previousElementSibling : sibling.nextElementSibling;
    if (!sibling) return;
    if (dir < 0) sibling.before(row); else sibling.after(row);
    row.querySelector('.clinic-move[title="' + (dir < 0 ? 'Subir' : 'Bajar') + '"]').focus();
    changed();
  }
  // Etapas: filas seguidas del mismo tipo de servicio (ortodoncia, periodoncia, carillas…) con su subtotal.
  function stageOf(row) {
    var snap = row.dataset.serviceSnapshot ? JSON.parse(row.dataset.serviceSnapshot) : null;
    if (!snap || !snap.category) return { key: 'none', label: 'Indicaciones sin cobro' };
    var cats = (window.SmylServiceCatalogModel && SmylServiceCatalogModel.categories) || [], hit = cats.filter(function (c) { return c[0] === snap.category; })[0];
    return { key: snap.category, label: hit ? hit[1] : 'Otros' };
  }
  function paintStages() {
    var list = document.getElementById('clinic-treatments');
    if (!list) return;
    Array.from(list.querySelectorAll('.clinic-stage-head')).forEach(function (n) { n.remove(); });
    var rows = Array.from(list.querySelectorAll('.clinic-treatment')), stages = [];
    rows.forEach(function (row) {
      var st = stageOf(row), last = stages[stages.length - 1];
      if (!last || last.key !== st.key) { last = { key: st.key, label: st.label, rows: [], total: 0, priced: false }; stages.push(last); }
      last.rows.push(row);
      var line = rowLine(row); if (line.billable && line.price != null) { last.total += line.total; last.priced = true; }
    });
    // Con una sola etapa no hace falta rotularla.
    if (stages.length < 2) return;
    stages.forEach(function (stage, index) {
      var head = el('div', 'clinic-stage-head');
      head.append(el('span', 'clinic-stage-number', String(index + 1)), el('b', '', stage.label), el('small', '', stage.rows.length + (stage.rows.length === 1 ? ' servicio' : ' servicios')));
      if (stage.priced) head.append(el('span', 'clinic-stage-total', planMoney(stage.total)));
      stage.rows[0].before(head);
    });
  }
  // Fase sugerida según el tipo de servicio; el profesional puede cambiarla.
  function defaultPhase(service) {
    var cat = service && service.category;
    if (cat === 'diagnostic' || cat === 'imaging') return 'evaluate';
    if (cat === 'preventive' || cat === 'pediatric') return 'prevent';
    return 'treat';
  }
  // ── Sugerencias desde el odontograma ─────────────────────────────────────────────────────────────────────────
  // Lo que el profesional ya marcó (caries, fractura, pieza ausente) se ofrece como «Agregar» con un toque.
  function dismissKey() { return 'smyl_plan_sug_off_' + current.tenant + '_' + current.patient; }
  function dismissedSet() { try { return new Set(JSON.parse(localStorage.getItem(dismissKey()) || '[]')); } catch (_) { return new Set(); } }
  function dismissSuggestion(item) {
    var set = dismissedSet(); item.teeth.forEach(function (t) { set.add(item.code + ':' + t); });
    try { localStorage.setItem(dismissKey(), JSON.stringify(Array.from(set).slice(-200))); } catch (_) {}
    renderSuggestions();
  }
  function planRows() {
    return Array.from(document.querySelectorAll('.clinic-treatment')).map(function (row) { return { serviceId: row.dataset.serviceId || '', teeth: JSON.parse(row.dataset.teeth || '[]') }; });
  }
  function addSuggestion(item) {
    if (!current || !current.canWrite) return null;
    var row = addTreatment({ service_id: item.serviceId, service_revision: item.service.catalog_revision, service_snapshot: item.service, name: item.service.patient_name || item.service.name, phase: defaultPhase(item.service), area: item.teeth.join(', '), notes: '', teeth: item.teeth, surfaces: item.surfaces });
    return row;
  }
  function renderSuggestions() {
    var host = document.getElementById('clinic-suggestions');
    if (!host) return;
    host.hidden = true;
    if (!current || !current.ready || !current.canWrite || !window.SmylPlanSuggestions || !window.SmylDentalProgress || typeof SmylDentalProgress.findings !== 'function') return;
    var findings = SmylDentalProgress.findings(current.tenant, current.patient);
    if (!findings || !findings.length) { host.dataset.sig = ''; return; }
    var result = SmylPlanSuggestions.suggest(findings, current.services || [], planRows(), { priceOf: unitPrice, dismissed: dismissedSet() });
    // Sin cambios no se vuelve a dibujar (changed() corre con cada letra que se escribe).
    var sig = JSON.stringify([result.items.map(function (i) { return [i.key, i.teeth, i.total]; }), result.uncovered]);
    if (!result.items.length && !result.uncovered.length) { host.dataset.sig = ''; return; }
    host.hidden = false;
    if (host.dataset.sig === sig && host.childElementCount) return;
    host.dataset.sig = sig; host.replaceChildren();
    var head = el('div', 'clinic-suggest-head');
    head.append(el('strong', '', '✨ Sugerido por tus hallazgos'), el('small', '', 'Tú decides: se agrega con su precio y las piezas ya marcadas.'));
    if (result.items.length > 1) {
      var all = button('Agregar todo (' + result.items.length + ')', function () { result.items.forEach(addSuggestion); changed(); }, 'btn btn-secondary clinic-suggest-all');
      head.append(all);
    }
    host.append(head);
    result.items.forEach(function (item) {
      var card = el('div', 'clinic-suggest-item');
      var copy = el('div', 'clinic-suggest-copy');
      copy.append(el('b', '', (item.service.patient_name || item.service.name) + ' · ' + (item.teeth.length === 1 ? 'pieza ' : 'piezas ') + item.teeth.join(', ')), el('small', '', item.reason.split(' · ')[0] + ' marcada en el odontograma'));
      var money = el('span', 'clinic-suggest-price', item.total == null ? 'Sin precio' : (item.qty > 1 ? item.qty + ' × ' + planMoney(item.unit) + ' = ' : '') + planMoney(item.total));
      var add = button('Agregar', function () { addSuggestion(item); changed(); }, 'btn btn-primary clinic-suggest-add'); add.setAttribute('aria-label', 'Agregar ' + (item.service.patient_name || item.service.name) + ' a las piezas ' + item.teeth.join(', '));
      var off = button('✕', function () { dismissSuggestion(item); }, 'clinic-suggest-off'); off.setAttribute('aria-label', 'Descartar esta sugerencia'); off.title = 'No sugerir de nuevo';
      card.append(copy, money, add, off); host.append(card);
    });
    result.uncovered.forEach(function (gap) {
      host.append(el('p', 'clinic-suggest-gap', gap.label + ' en ' + (gap.teeth.length === 1 ? 'pieza ' : 'piezas ') + gap.teeth.join(', ') + ': no hay un servicio para esto en tu catálogo. Agrégalo en Servicios y plantillas para sugerirlo.'));
    });
  }
  function planContext(ctx) {
    if (!ctx || current !== ctx || !ctx.ready || ctx.saving || ctx.aiBusy) return {error:'El plan no está listo.'};
    var selected = window.SmylCaseWorkspace?.context(ctx.tenant, ctx.patient);
    if (!selected) return {error:'Selecciona primero una sesión en Evidencias.'};
    var dental = window.SmylDentalProgress?.planContext(ctx.tenant, ctx.patient, selected.caseId);
    if (!dental) return {error:'Espera a que termine de cargar la revisión clínica.'};
    if (!dental.ready) return {error:dental.pending ? 'Termina de revisar '+dental.pending+' observaciones antes de preparar el plan con IA.' : 'Guarda el mapa y comprueba la revisión clínica antes de continuar.'};
    var doc = formDocument(),raw=[];
    function add(source,tooth,text){text=String(text||'').trim();if(text&&raw.length<64)raw.push({source:source,tooth:tooth||'',text:text.slice(0,1200)});}
    add('patient_goal','',doc.reason);
    add('clinical_history','',doc.background);
    add('clinician_assessment','',doc.assessment);
    doc.treatments.forEach(function(t){add('clinician_assessment',/^([1-4][1-8]|[5-8][1-5])$/.test(t.area)?t.area:'',['Tratamiento ya registrado: '+t.name,t.area&&'Zona: '+t.area,t.notes].filter(Boolean).join('\n'));});
    dental.evidence.forEach(function(item){add(item.source,item.tooth,item.text);});
    if (!raw.length) return {error:'Registra el motivo de consulta o confirma al menos una observación antes de usar la IA.'};
    var input={schema:1,evidence:raw.map(function(item,index){return {id:'E'+(index+1),source:item.source,tooth:item.tooth,text:item.text};}),limitations:dental.limitations.slice(0,20)};
    if (!window.SmylTreatmentPlanModel?.validateInput(input)) return {error:'La información confirmada no está lista para generar un borrador.'};
    var formSnapshot=JSON.stringify(doc),fingerprint=dental.fingerprint;
    return {input:input,dental:dental,selected:selected,isCurrent:function(){return current===ctx&&ctx.ready&&!ctx.saving&&selected.isCurrent()&&dental.isCurrent()&&dental.fingerprint===fingerprint&&JSON.stringify(formDocument())===formSnapshot;}};
  }
  function clearAIDraft(message) {
    if (!current) return;
    current.aiDraft=null;
    var results=document.getElementById('clinic-ai-results');if(results)results.replaceChildren();
    var state=document.getElementById('clinic-ai-state');if(state&&message)state.textContent=message;
  }
  function updateAIState() {
    var ctx=current,generate=document.getElementById('clinic-ai-generate'),state=document.getElementById('clinic-ai-state'),consent=document.getElementById('clinic-ai-consent');
    if (!ctx||!generate||!state||!consent) return;
    if (ctx.aiBusy) { generate.disabled=false;generate.textContent='Cancelar';state.textContent='Preparando un borrador privado…';return; }
    generate.textContent='Preparar borrador con IA';
    var capture=planContext(ctx);
    generate.disabled=!!capture.error||!consent.checked||ctx.saving;
    if (!ctx.aiDraft) {
      if (capture.error) state.textContent=capture.error;
      else {
        var count=capture.input.evidence.length;
        state.textContent='Usará '+count+' '+(count===1?'dato confirmado':'datos confirmados')+'. No enviará nombres, fotos ni simulaciones.';
      }
    }
  }
  function sourceLabel(item) {
    var labels={patient_goal:'Motivo del paciente',clinical_history:'Antecedente clínico',clinician_assessment:'Criterio del dentista',manual_map:'Nota del mapa',photo_confirmed:'Fotografía confirmada',radiograph_confirmed:'Radiografía confirmada'};
    return (item.tooth?'Diente '+item.tooth+' · ':'')+(labels[item.source]||'Evidencia confirmada');
  }
  function renderAIDraft(ctx,result,capture) {
    if (current!==ctx||!capture.isCurrent()) return;
    ctx.aiDraft={result:result,capture:capture};
    var draft=result.draft,host=document.getElementById('clinic-ai-results');host.replaceChildren();
    var summary=el('section','clinic-ai-summary');summary.append(el('strong','','Valoración sugerida'),el('p','',draft.summary));
    var assessment=el('label','clinic-ai-choice'),assessmentCheck=el('input');assessmentCheck.type='checkbox';assessmentCheck.dataset.aiAssessment='true';assessmentCheck.checked=!document.getElementById('clinic-assessment').value.trim();
    assessment.append(assessmentCheck,document.createTextNode(document.getElementById('clinic-assessment').value.trim()?' Usar esta valoración y reemplazar la actual':' Usar esta valoración en el plan'));summary.append(assessment);host.append(summary);
    if(draft.goals.length){var goals=el('section','clinic-ai-list');goals.append(el('strong','','Objetivos sugeridos'));var goalList=el('ul');draft.goals.forEach(function(v){goalList.append(el('li','',v));});goals.append(goalList);host.append(goals);}
    var heading=el('div','clinic-ai-result-heading');heading.append(el('strong','','Opciones de tratamiento'),el('span','',draft.treatments.length+' sugeridas'));host.append(heading);
    if(!draft.treatments.length)host.append(notice('La información no permite sugerir tratamientos responsables. Revisa las preguntas pendientes.'));
    draft.treatments.forEach(function(item,index){
      var card=el('article','clinic-ai-treatment'),label=el('label','clinic-ai-choice'),check=el('input');check.type='checkbox';check.dataset.aiTreatment=String(index);check.checked=true;label.append(check,el('strong','',item.name));card.append(label);
      if(item.area)card.append(el('p','',item.area));card.append(el('p','',item.rationale));
      if(item.prerequisites.length)card.append(el('small','','Antes de avanzar: '+item.prerequisites.join('; ')));
      var basis=el('div','clinic-ai-basis');item.basis.forEach(function(id){var source=capture.input.evidence.find(v=>v.id===id);if(source)basis.append(el('span','',sourceLabel(source)));});card.append(basis);host.append(card);
    });
    if(draft.questions.length){var questions=el('section','clinic-ai-list');questions.append(el('strong','','Antes de decidir'));var questionList=el('ul');draft.questions.forEach(function(v){questionList.append(el('li','',v));});questions.append(questionList);host.append(questions);}
    var limits=[...capture.input.limitations,...draft.limitations].filter(function(v,i,a){return a.indexOf(v)===i;});
    if(limits.length){var limitations=el('details','clinic-ai-limitations');limitations.append(el('summary','','Limitaciones del borrador'));var limitList=el('ul');limits.forEach(function(v){limitList.append(el('li','',v));});limitations.append(limitList);host.append(limitations);}
    var apply=button('Incorporar selección a la propuesta',function(){applyAIDraft(ctx);},'btn btn-primary');host.append(apply);
    document.getElementById('clinic-ai-state').textContent='Borrador listo · nada se ha guardado ni aprobado.';
  }
  function applyAIDraft(ctx) {
    var prepared=ctx.aiDraft;if(current!==ctx||!prepared||!prepared.capture.isCurrent()){clearAIDraft('La evidencia cambió. Genera un borrador nuevo.');return;}
    var host=document.getElementById('clinic-ai-results'),draft=prepared.result.draft,used=0;
    if(host.querySelector('[data-ai-assessment]')?.checked){document.getElementById('clinic-assessment').value=draft.summary;used++;}
    var existing=new Set(Array.from(document.querySelectorAll('.clinic-treatment')).map(function(row){return (row.querySelector('[data-field=name]').value+'|'+row.querySelector('[data-field=area]').value).trim().toLowerCase();}));
    host.querySelectorAll('[data-ai-treatment]:checked').forEach(function(box){
      if(document.querySelectorAll('.clinic-treatment').length>=20)return;var item=window.SmylTreatmentPlanModel.toPlanTreatment(draft.treatments[Number(box.dataset.aiTreatment)]),key=(item.name+'|'+item.area).trim().toLowerCase();if(existing.has(key))return;existing.add(key);addTreatment(item);used++;
    });
    if(!used){document.getElementById('clinic-ai-state').textContent='Selecciona al menos una sugerencia para incorporarla.';return;}
    clearAIDraft();changed();document.getElementById('clinic-feedback').replaceChildren(notice('Borrador incorporado. Revísalo y edítalo antes de guardar.'));document.getElementById('clinic-assessment').focus({preventScroll:true});
  }
  async function generateAIDraft() {
    var ctx=current;if(!ctx||ctx.saving)return;
    if(ctx.aiBusy){ctx.aiAbort?.abort();return;}
    var consent=document.getElementById('clinic-ai-consent'),state=document.getElementById('clinic-ai-state'),capture=planContext(ctx);
    if(capture.error){state.textContent=capture.error;updateAIState();return;}
    if(!consent.checked){state.textContent='Confirma el envío privado de estos datos antes de continuar.';return;}
    ctx.aiBusy=true;ctx.aiAbort=new AbortController();clearAIDraft();updateAIState();var aiBox=document.getElementById('clinic-ai-box');if(aiBox)aiBox.open=true;
    try{
      var result=await window.SmylTreatmentPlanClient.suggest({client:window.sb,tenant:ctx.tenant,input:capture.input,current:capture.isCurrent,endpoint:window.EDGE_URL,publicKey:window.SUPA_KEY,signal:ctx.aiAbort.signal});
      if(current===ctx&&capture.isCurrent())renderAIDraft(ctx,result,capture);
    }catch(error){if(current===ctx)state.textContent=error.name==='AbortError'?'Generación cancelada. No se aplicó ningún cambio.':error.message;}
    finally{if(current===ctx){ctx.aiBusy=false;ctx.aiAbort=null;consent.checked=false;updateAIState();}}
  }
  function renderEditor() {
    var host = document.getElementById('clinic-content'); host.replaceChildren();
    var doc = model.normalize(current.row && current.row.document);
    current.saved = JSON.stringify(doc); current.dirty = false;
    var form = el('fieldset', 'clinic-form'); form.id = 'clinic-form'; form.disabled = !current.ready || !current.canWrite;
    // 1) Tratamientos primero: es lo que el dentista viene a armar.
    var plan = el('div', 'clinic-section-heading');
    plan.append(el('h3', '', 'Propuesta de tratamiento'), el('p', '', 'Agrega servicios del catálogo: traen su precio y fase. Marca las piezas con un toque.'));
    var suggestions = el('section', 'clinic-suggest'); suggestions.id = 'clinic-suggestions'; suggestions.hidden = true; suggestions.setAttribute('aria-label', 'Servicios sugeridos por los hallazgos');
    var missing = el('div', 'clinic-notice clinic-missing-teeth'); missing.id = 'clinic-missing-teeth'; missing.hidden = true; missing.setAttribute('role', 'status');
    missing.append(el('span', '', ''), button('Elegir piezas', function () {}, 'btn btn-secondary')); missing.firstChild.dataset.missingText = '';
    var list = el('div'); list.id = 'clinic-treatments';
    var add = button('+ Indicación sin cobro', function () { var row = addTreatment(); changed(); if (row) row.querySelector('[data-field="name"]').focus(); }); add.id = 'clinic-add';
    add.classList.add('clinic-add-free');
    var addService = button('+ Agregar servicio', openServicePicker, 'btn btn-primary'); addService.id = 'clinic-add-service'; addService.disabled = !ctxCanWrite();
    var addTpl = button('📋 Plan tipo', openPlanTemplates, 'btn btn-secondary'); addTpl.id = 'clinic-add-template'; addTpl.disabled = !ctxCanWrite();
    var saveTpl = button('💾 Guardar como plan tipo', saveAsTemplate, 'btn btn-secondary clinic-save-template'); saveTpl.id = 'clinic-save-template'; saveTpl.disabled = !ctxCanWrite();
    var addRow = el('div', 'clinic-add-row'); addRow.append(addService, addTpl, add, saveTpl);
    var totals = el('section', 'clinic-plan-total'); totals.id = 'clinic-plan-total'; totals.hidden = true; totals.setAttribute('aria-live', 'polite');
    form.append(plan, suggestions, missing, list, addRow, totals);
    // 2) Valoración plegada: una línea de resumen y se abre al tocarla (abierta si todavía falta la valoración).
    var assessmentBox = el('details', 'clinic-valoracion'); assessmentBox.id = 'clinic-valoracion';
    var assessmentSummary = el('summary'); assessmentSummary.append(el('b', '', 'Valoración y motivo'), el('span', 'clinic-valoracion-line', ''));
    assessmentBox.append(assessmentSummary);
    assessmentBox.append(field('¿Qué desea mejorar el paciente?', 'clinic-reason', doc.reason, 2000, true));
    assessmentBox.querySelector('#clinic-reason').placeholder = 'Escribe el motivo de la consulta.';
    assessmentBox.append(field('Valoración del profesional', 'clinic-assessment', doc.assessment, 8000, true));
    assessmentBox.querySelector('#clinic-assessment').placeholder = 'Tus hallazgos y valoración tras revisar al paciente. Puedes guardar un borrador y completarlo después.';
    var background = el('details', 'clinic-secondary');
    background.append(el('summary', '', 'Antecedentes y observaciones'), field('Información clínica relevante', 'clinic-background', doc.background, 8000, true));
    assessmentBox.append(background);
    assessmentBox.append(el('p', 'clinic-note', 'La simulación es orientativa, no evidencia clínica.'));
    assessmentBox.open = !String(doc.assessment || '').trim();
    function paintAssessmentLine() {
      var reason = document.getElementById('clinic-reason'), value = ((reason && reason.value) || '').trim().replace(/\s+/g, ' ');
      var done = !!((document.getElementById('clinic-assessment') || {}).value || '').trim();
      assessmentSummary.querySelector('.clinic-valoracion-line').textContent = (done ? '✓ ' : 'Falta · ') + (value ? value.slice(0, 80) + (value.length > 80 ? '…' : '') : 'sin motivo escrito');
      assessmentSummary.dataset.done = String(done);
    }
    assessmentBox.addEventListener('input', paintAssessmentLine);
    form.append(assessmentBox);
    // 3) IA como un botón: el consentimiento y el resultado se abren al pedirla.
    var ai = el('details', 'clinic-ai'); ai.id = 'clinic-ai-box';
    ai.append(el('summary', '', '✨ Sugerir tratamientos con IA'));
    ai.append(el('p', '', 'Usa únicamente el motivo, tus notas y observaciones ya confirmadas. No recibe nombres, fotografías ni simulaciones. Tú decides qué incorporar.'));
    var consent = el('label', 'clinic-ai-consent'), consentCheck = el('input'); consentCheck.type = 'checkbox'; consentCheck.id = 'clinic-ai-consent'; consent.append(consentCheck, document.createTextNode(' Autorizo enviar estos datos clínicos confirmados para preparar este borrador.'));
    var aiState = el('p', 'clinic-ai-state'); aiState.id = 'clinic-ai-state'; aiState.setAttribute('role', 'status');
    var generate = button('Preparar borrador con IA', generateAIDraft, 'btn btn-secondary'); generate.id = 'clinic-ai-generate';
    var aiResults = el('div', 'clinic-ai-results'); aiResults.id = 'clinic-ai-results'; ai.append(consent, aiState, generate, aiResults);
    form.append(ai);
    var foot = el('div', 'clinic-savebar');
    var saveState = el('p'); saveState.id = 'clinic-save-status'; saveState.setAttribute('role', 'status');
    var actions = el('div', 'clinic-actions');
    var save = button('Guardar borrador', function () { savePlan(false); }); save.id = 'clinic-save';
    var review = button('Revisar propuesta', function () {
      var problem = model.reviewError(formDocument());
      if (problem) { document.getElementById('clinic-feedback').replaceChildren(notice(problem, true)); return; }
      renderReview(formDocument());
      document.getElementById('clinic-review-confirm').checked = false;
      document.getElementById('clinic-review-submit').disabled = true;
      document.getElementById('clinic-review-dialog').showModal();
    }, 'btn btn-primary'); review.id = 'clinic-review';
    actions.append(save, review); foot.append(saveState, actions); form.append(foot);
    var proposal = button('Preparar presupuesto · opcional', function () { if (window.SmylCaseWorkspace && typeof SmylCaseWorkspace.openQuote === 'function' && SmylCaseWorkspace.openQuote(current.patient)) return; if (window.SmylProposals) SmylProposals.forPatient(current.patient, { page: true }); });
    proposal.id = 'clinic-proposal'; foot.append(proposal);
    host.append(form);
    doc.treatments.forEach(addTreatment);
    paintAssessmentLine();
    renderSuggestions();
    form.addEventListener('input', function(event){if(event.target.closest('.clinic-ai'))updateAIState();else changed();});
    status();
  }
  function renderReview(doc) {
    var host = document.getElementById('clinic-review-summary'); host.replaceChildren();
    var patient = todosLosPacientes.find(function (p) { return p.id === current.patient; });
    host.append(el('p','clinic-review-patient',patient ? fullName(patient) : 'Paciente seleccionado'));
    [['Motivo de consulta',doc.reason],['Antecedentes',doc.background],['Tu valoración',doc.assessment]].forEach(function (entry) {
      if (entry[1]) host.append(el('h3','',entry[0]),el('p','',entry[1]));
    });
    host.append(el('h3','','Tratamientos e indicaciones'));
    var list = el('ol');
    doc.treatments.forEach(function (t) {
      var item = el('li'); item.append(el('strong','',t.name));
      item.append(el('p','',model.phases.find(function(x){return x[0]===t.phase;})[1]));
      var target=model.areaLabel(t);if(target) item.append(el('p','',target));
      if(t.notes) item.append(el('p','',t.notes));
      list.append(item);
    }); host.append(list);
  }
  async function savePlan(review) {
    if (!current || !current.ready || !current.canWrite || (review && !current.canApprove) || current.saving) return;
    var ctx = current, doc = formDocument(), activeForm = document.getElementById('clinic-form');
    if (review && (!document.getElementById('clinic-review-confirm').checked || model.reviewError(doc))) return;
    ctx.saving = true; document.getElementById('clinic-form').disabled = true; status();
    var confirmButton = document.getElementById('clinic-review-submit'); confirmButton.disabled = true;
    document.getElementById('clinic-review-dialog').close();
    document.getElementById('clinic-feedback').replaceChildren();
    try {
      var args = { p_tenant_id: ctx.tenant, p_patient_id: ctx.patient,
        p_expected_revision: ctx.row ? ctx.row.revision : 0, p_document: doc, p_review: review };
      var activeTreatment = window.SmylTreatments && window.SmylTreatments.current ? window.SmylTreatments.current(ctx.patient) : null;
      var treatmentId = (ctx.row && ctx.row.treatment_id) || (activeTreatment && activeTreatment.id) || null;
      var row;
      if (treatmentId) {
        try { row = await checked(sb.rpc('smyl_save_clinical_plan_v3', Object.assign({}, args, { p_treatment_id: treatmentId }))); }
        catch (versionError) {
          if (!/smyl_save_clinical_plan_v3|PGRST202|42883|schema cache/i.test(String((versionError && versionError.message) || '') + ' ' + String((versionError && versionError.code) || ''))) throw versionError;
        }
      }
      if (!row) row = await checked(sb.rpc('smyl_save_clinical_plan_v2', args));
      if (Array.isArray(row)) row = row[0];
      if (!row || row.patient_id !== ctx.patient || row.tenant_id !== ctx.tenant || !row.revision) throw new Error('Unconfirmed save');
      if (current !== ctx || !activeForm.isConnected) return;
      ctx.row = row; ctx.saved = JSON.stringify(doc); ctx.dirty = false; clearAIDraft();
      document.getElementById('clinic-feedback').replaceChildren(notice(review ? 'Plan revisado y guardado. No se ha enviado a nadie.' : 'Borrador guardado en la clínica.'));
      document.getElementById('clinic-history').open = false;
      document.getElementById('clinic-history-list').replaceChildren();
    } catch (error) {
      if (current === ctx && activeForm.isConnected) {
        var feedback = document.getElementById('clinic-feedback');
        feedback.replaceChildren(notice(model.errorMessage(error), true));
        if (error.code === '40001') {
          ctx.ready = false;
          feedback.append(button('Recargar ficha', function () { verPaciente(ctx.patient); }));
        }
      }
    } finally {
      ctx.saving = false; confirmButton.disabled = false;
      if (current === ctx && activeForm.isConnected) { activeForm.disabled = !ctx.ready || !ctx.canWrite; status(); }
    }
  }
  async function history() {
    var host = document.getElementById('clinic-history-list'), ctx = current;
    if (!ctx || !ctx.ready || !document.getElementById('clinic-history').open) return;
    host.replaceChildren(skeleton('list', { rows: 3, plain: true, action: true, label: 'Cargando versiones' }));
    try {
      var rows = await checked(sb.from('smyl_clinical_versions').select('*').eq('tenant_id', ctx.tenant).eq('patient_id', ctx.patient).order('revision', { ascending: false }).limit(25));
      if (current !== ctx) return;
      host.replaceChildren();
      if (!rows.length) host.append(notice('Todavía no hay versiones guardadas.'));
      rows.forEach(function (row) {
        var item = el('details', 'clinic-version');
        item.append(el('summary', '', 'Versión ' + row.revision + ' · ' + (row.status === 'reviewed' ? 'Revisada' : 'Borrador') + ' · ' + date(row.updated_at)));
        var doc = model.normalize(row.document);
        item.append(el('p', '', 'Motivo: ' + (doc.reason || 'Sin registrar')), el('p', '', 'Antecedentes: ' + (doc.background || 'Sin registrar')), el('p', '', 'Valoración: ' + (doc.assessment || 'Sin registrar')));
        var list = el('ul'); doc.treatments.forEach(function (t) { list.append(el('li', '', [t.name, model.areaLabel(t), t.notes].filter(Boolean).join(' · '))); });
        item.append(list, el('small', '', 'Registro del profesional · ' + row.updated_by)); host.append(item);
      });
      host.append(el('small', '', 'Se muestran las 25 versiones más recientes. Consultar una versión no modifica el plan actual.'));
    } catch (error) { if (current === ctx) host.replaceChildren(notice('No se pudo cargar el historial. Puedes intentarlo de nuevo.', true)); }
  }
  async function openPatient(id) {
    var p = todosLosPacientes.find(function (row) { return row.id === id; });
    if (!p && id && tenantId) {
      try {
        p = await checked(sb.from('camila_pacientes').select('*').eq('tenant_id', tenantId).eq('id', id).maybeSingle());
        if (p && !todosLosPacientes.some(function (row) { return row.id === p.id; })) todosLosPacientes.push(p);
      } catch (_) { p = null; }
    }
    if (!p) {
      try { sessionStorage.removeItem('smyl_patient_id'); } catch (_) {}
      return false;
    }
    if (!leave()) return false;
    try { sessionStorage.setItem('smyl_patient_id', p.id); } catch (_) {}
    pacienteActual = p;
    window.ir('paciente-detalle');
    var ctx = { tenant: tenantId, patient: p.id, ready: false, canRead: false, canWrite: false, canApprove: false, row: null, services: [], dirty: false, saving: false, aiBusy: false, aiAbort: null, aiDraft: null }; current = ctx;
    var token = ++sequence;
    var screen = document.getElementById('p-paciente-detalle'); screen.replaceChildren();
    screen.append(button('← Pacientes', function () { ir('pacientes'); }, 'clinic-back'));
    var top = el('header', 'clinic-patient-heading');
    var identity = el('div'); identity.append(el('p', 'pro-eyebrow', 'FICHA DEL PACIENTE'), el('h1', '', fullName(p)));
    var edit = button('Editar datos', function () { abrirModalPaciente(p.id); }); edit.disabled = !!p._local;
    top.append(identity, edit); screen.append(top);
    var layout = el('div', 'clinic-layout'), aside = el('aside', 'clinic-patient-card');
    aside.append(el('div', 'clinic-avatar', (p.nombre || '?').slice(0, 1).toUpperCase()), el('h2', '', 'Datos de contacto'));
    [['Teléfono',p.telefono],['Correo',p.email],['Fecha de nacimiento',p.fecha_nacimiento]].forEach(function (pair) {
      aside.append(el('span', 'clinic-caption', pair[0]), el('p', '', pair[1] || 'Sin registrar'));
    });
    if (p.notas) { var previousNotes = el('details', 'clinic-secondary'); previousNotes.append(el('summary', '', 'Notas del registro anterior'), el('p', '', p.notas)); aside.append(previousNotes); }
    aside.append(el('p', 'clinic-privacy', 'Información privada de la clínica.'));
    var main = el('section', 'clinic-workspace');
    var heading = el('div', 'clinic-workspace-heading'); var title = el('div');
    title.append(el('p', 'pro-eyebrow', 'ESPACIO DEL DENTISTA'), el('h2', '', 'Valoración y tratamiento'));
    var state = el('span', 'clinic-state', 'Cargando…'); state.id = 'clinic-state'; state.setAttribute('role', 'status');
    heading.append(title, state); main.append(heading);
    var feedback = el('div'); feedback.id = 'clinic-feedback'; var content = el('div'); content.id = 'clinic-content';
    main.append(feedback, content);
    var versions = el('details', 'clinic-secondary'); versions.id = 'clinic-history';
    versions.append(el('summary', '', 'Versiones guardadas')); var versionList = el('div'); versionList.id = 'clinic-history-list'; versions.append(versionList); versions.addEventListener('toggle', history); main.append(versions);
    layout.append(aside, main); screen.append(layout);
    if (p._local) {
      state.textContent = 'Solo en este dispositivo';
      feedback.append(notice('Este registro antiguo no está sincronizado. No se creará un expediente en nube ni se asociará por nombre. Su traslado requiere revisión.'));
      versions.hidden = true; return true;
    }
    content.append(skeleton('detail', { label: 'Cargando el expediente' }));
    try {
      var access = await clinicalCapabilities(ctx.tenant);
      if (current !== ctx || sequence !== token || tenantId !== ctx.tenant || !content.isConnected) return true;
      ctx.canRead = access.canRead; ctx.canWrite = access.canWrite; ctx.canApprove = access.canApprove;
      if (!ctx.canRead) {
        state.textContent = 'Acceso limitado'; content.replaceChildren();
        feedback.append(notice('Tu rol no tiene permiso para consultar información clínica. Solicita acceso al administrador de la clínica.'));
        versions.hidden = true; return true;
      }
      var loaded = await Promise.all([
        checked(sb.from('smyl_clinical_plans').select('*').eq('tenant_id', ctx.tenant).eq('patient_id', p.id).maybeSingle()),
        checked(sb.from('smyl_services').select('*').eq('tenant_id',ctx.tenant).order('name')),
        // Precios por sucursal: si no se pueden leer, el plan usa el precio de lista.
        Promise.resolve(checked(sb.from('smyl_service_branch_prices').select('service_id,branch_id,price').eq('tenant_id',ctx.tenant))).catch(function(){return [];})
      ]), data=loaded[0];ctx.services=loaded[1]||[];ctx.branchPrices=loaded[2]||[];
      if (current !== ctx || sequence !== token || tenantId !== ctx.tenant || !content.isConnected) return true;
      ctx.row = data; ctx.ready = true; renderEditor();
      if (!ctx.canWrite) feedback.append(notice('Consulta de solo lectura. Tu rol no puede modificar este plan.'));
    } catch (error) {
      if (current !== ctx || sequence !== token || !content.isConnected) return true;
      state.textContent = 'No disponible'; content.replaceChildren();
      feedback.append(notice(model.errorMessage(error), true), button('Intentar de nuevo', function () { verPaciente(p.id); })); versions.hidden = true;
    }
    return true;
  }
  async function loadPatients() {
    var tenant = tenantId, token = ++patientSequence;
    if (!tenant) return;
    agendaInfo = { tenant: tenant, status: 'loading', next: {}, last: {}, complete: false };
    var host = document.getElementById('tabla-pacientes-wrap');
    host.replaceChildren(skeleton('list', { rows: 6, action: true, label: 'Cargando pacientes' }));
    var summary = document.getElementById('patient-directory-summary');
    if (summary) summary.textContent = 'Cargando pacientes…';
    patientMessage = ''; patientFailure = false;
    try {
      // Quien no es del perfil global ya recibe solo sus sucursales desde la base de datos. El perfil global, con una sucursal
      // elegida, ve los pacientes de esa sucursal y los que todavía no tienen sucursal.
      var scope = window.SmylBranchScope, branchFilter = null;
      if (scope && scope.whenReady) { try { await scope.whenReady(); } catch (_) { /* sin sucursal conocida se muestra todo lo permitido */ } }
      if (scope && scope.isGlobal && scope.isGlobal() && scope.effectiveId) branchFilter = scope.effectiveId();
      var all = await fetchAllPatients(tenant, branchFilter);
      if (token !== patientSequence || tenantId !== tenant) return;
      todosLosPacientes = all.rows;
      if (all.truncated) patientMessage = 'La clínica tiene más de 10,000 pacientes. Mostramos los más recientes.';
      if (branchFilter && scope.scopeLabel && scope.scopeLabel()) patientMessage = (patientMessage ? patientMessage + ' ' : '') + 'Mostrando pacientes de ' + scope.scopeLabel().replace(/^Sucursal /, 'la sucursal ') + ' y los que aún no tienen sucursal. Elige «Todos los consultorios» en el menú para ver todos.';
    } catch (error) {
      if (token !== patientSequence || tenantId !== tenant) return;
      todosLosPacientes = localPatients(); patientMessage = model.errorMessage(error); patientFailure = true;
      if (todosLosPacientes.length) patientMessage += ' Mostramos registros antiguos de este dispositivo, solo para consulta.';
    }
    renderTablaPacientes(todosLosPacientes);
    if (!patientFailure) loadAgendaInfo(tenant);
  }
  // PostgREST corta cada respuesta a 1,000 filas: se pide por páginas para no perder pacientes en silencio.
  async function fetchAllPatients(tenant, branchId) {
    var rows = [], size = 1000;
    for (var page = 0; page < 10; page += 1) {
      var query = sb.from('camila_pacientes').select('*').eq('tenant_id', tenant);
      if (branchId && /^[0-9a-f-]{36}$/i.test(branchId)) query = query.or('branch_id.eq.' + branchId + ',branch_id.is.null');
      var chunk = await checked(query.order('created_at', { ascending: false }).order('id').range(page * size, page * size + size - 1)) || [];
      rows = rows.concat(chunk);
      if (chunk.length < size) return { rows: rows, truncated: false };
    }
    return { rows: rows, truncated: true };
  }
  // Próxima cita y última visita de cada paciente, solo lectura: si la agenda no está disponible, la lista funciona igual.
  var agendaInfo = { tenant: '', status: 'idle', next: {}, last: {}, complete: false };
  // Pagina hasta 10 000 citas por consulta. Si se agota el tope, `complete` queda en false y la lista NO afirma "Sin citas todavía".
  async function pagedAgenda(build) {
    var rows = [], size = 1000;
    for (var page = 0; page < 10; page += 1) {
      var chunk = await checked(build().range(page * size, page * size + size - 1)) || [];
      rows = rows.concat(chunk);
      if (chunk.length < size) return { rows: rows, complete: true };
    }
    return { rows: rows, complete: false };
  }
  async function loadAgendaInfo(tenant) {
    agendaInfo = { tenant: tenant, status: 'loading', next: {}, last: {}, complete: false };
    syncPatientFilterControls();
    try {
      var nowIso = new Date().toISOString();
      var parts = await Promise.all([
        pagedAgenda(function () { return sb.from('smyl_appointments').select('patient_id,starts_at').eq('tenant_id', tenant).in('status', ['confirmed', 'arrived', 'in_progress']).gte('starts_at', nowIso).order('starts_at', { ascending: true }).order('id'); }),
        pagedAgenda(function () { return sb.from('smyl_appointments').select('patient_id,starts_at').eq('tenant_id', tenant).eq('status', 'completed').order('starts_at', { ascending: false }).order('id'); })
      ]);
      if (tenant !== tenantId) return;
      var next = {}, last = {};
      parts[0].rows.forEach(function (r) { if (r.patient_id && !next[r.patient_id]) next[r.patient_id] = r.starts_at; });
      parts[1].rows.forEach(function (r) { if (r.patient_id && !last[r.patient_id]) last[r.patient_id] = r.starts_at; });
      agendaInfo = { tenant: tenant, status: 'ready', next: next, last: last, complete: parts[0].complete && parts[1].complete };
      if (typeof window.filtrarPacientes === 'function') window.filtrarPacientes();
    } catch (_) {
      if (tenant !== tenantId) return;
      agendaInfo = { tenant: tenant, status: 'error', next: {}, last: {}, complete: false };
      if (patientDirectoryFilter === 'upcoming' || patientDirectoryFilter === 'without-appointment') patientDirectoryFilter = 'all';
      if (typeof window.filtrarPacientes === 'function') window.filtrarPacientes();
    }
  }
  function shortTime(value) {
    return new Intl.DateTimeFormat('es-MX', { hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(value)).replace(/\s*([ap])\.?\s?m\.?/i, function (m, x) { return ' ' + x.toLowerCase() + 'm'; });
  }
  function shortDay(value) { return new Intl.DateTimeFormat('es-MX', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(value)).replace(/\./g, '').replace(',', '').replace(/ de /g, ' '); }
  function agendaLine(p) {
    if (p._local) return null;
    if (agendaInfo.tenant !== tenantId || agendaInfo.status === 'loading' || agendaInfo.status === 'idle') return { text: 'Consultando agenda', label: 'Consultando agenda', detail: 'Actualizando continuidad', tone: 'loading' };
    if (agendaInfo.status === 'error') return { text: 'Agenda no disponible', label: 'Agenda no disponible', detail: 'Intenta actualizar más tarde', tone: 'unavailable' };
    if (agendaInfo.next[p.id]) return { text: 'Próxima cita: ' + shortDay(agendaInfo.next[p.id]) + ' · ' + shortTime(agendaInfo.next[p.id]), label: shortDay(agendaInfo.next[p.id]) + ' · ' + shortTime(agendaInfo.next[p.id]), detail: 'Próxima cita', tone: 'next' };
    if (agendaInfo.last[p.id]) return { text: 'Última visita: ' + shortDay(agendaInfo.last[p.id]), label: shortDay(agendaInfo.last[p.id]), detail: 'Última visita registrada', tone: 'last' };
    if (!agendaInfo.complete) return { text: 'Agenda parcial', label: 'Estado por confirmar', detail: 'La agenda no pudo consultarse completa', tone: 'unavailable' };
    return { text: 'Sin citas todavía', label: 'Sin próxima cita', detail: 'Seguimiento por programar', tone: 'none' };
  }
  function plain(value) { return String(value == null ? '' : value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); }
  function agendaReady() { return agendaInfo.tenant === tenantId && agendaInfo.status === 'ready' && agendaInfo.complete; }
  function patientHasUpcoming(p) { return agendaReady() && !!agendaInfo.next[p.id]; }
  function patientContactIncomplete(p) { return !(p.telefono || p.email); }
  // Prospecto: se agendó pero aún no llega a su primera cita. Se muestra solo en el filtro «Prospectos» y no cuenta como paciente.
  function isProspect(p) { return !!p && p.ciclo_vida === 'prospecto'; }
  function realPatients() { return todosLosPacientes.filter(function (p) { return !isProspect(p); }); }
  function prospects() { return todosLosPacientes.filter(isProspect); }
  function patientMatchesDirectoryFilter(p) {
    if (patientDirectoryFilter === 'prospects') return isProspect(p);
    if (isProspect(p)) return false;
    if ((patientDirectoryFilter === 'upcoming' || patientDirectoryFilter === 'without-appointment') && !agendaReady()) return true;
    if (patientDirectoryFilter === 'upcoming') return patientHasUpcoming(p);
    if (patientDirectoryFilter === 'without-appointment') return !patientHasUpcoming(p);
    if (patientDirectoryFilter === 'incomplete') return patientContactIncomplete(p);
    return true;
  }
  function syncPatientFilterControls() {
    document.querySelectorAll('#p-pacientes [data-patient-filter-value]').forEach(function (control) {
      var active = control.dataset.patientFilterValue === patientDirectoryFilter;
      var needsAgenda = control.dataset.patientFilterValue === 'upcoming' || control.dataset.patientFilterValue === 'without-appointment';
      var unavailable = needsAgenda && !agendaReady();
      if (control.dataset.patientFilterValue === 'prospects') control.hidden = !active && !prospects().length;
      control.classList.toggle('is-active', active);
      control.setAttribute('aria-pressed', String(active));
      control.disabled = unavailable;
      if (unavailable) control.setAttribute('aria-label', (control.dataset.patientFilterValue === 'upcoming' ? 'Con próxima cita' : 'Sin próxima cita') + ' · disponible al terminar de consultar la agenda');
      else control.removeAttribute('aria-label');
    });
  }
  function setPatientDirectoryFilter(value) {
    if ((value === 'upcoming' || value === 'without-appointment') && !agendaReady()) return;
    patientDirectoryFilter = ['all','upcoming','without-appointment','incomplete','prospects'].indexOf(value) >= 0 ? value : 'all';
    syncPatientFilterControls();
    filterPatients();
  }
  function updatePatientMetrics() {
    var values = {
      'patient-metric-total': realPatients().length,
      'patient-metric-upcoming': agendaReady() ? realPatients().filter(patientHasUpcoming).length : '—',
      'patient-metric-incomplete': realPatients().filter(patientContactIncomplete).length,
      'patient-metric-prospects': prospects().length
    };
    Object.keys(values).forEach(function (id) {
      var node = document.getElementById(id); if (node) node.textContent = values[id];
    });
    syncPatientFilterControls();
  }
  function displayPhone(value) {
    var raw = String(value || '').trim(), digits = raw.replace(/\D/g, '');
    if (digits.length === 12 && digits.slice(0, 2) === '52') return '+52 ' + digits.slice(2, 4) + ' ' + digits.slice(4, 8) + ' ' + digits.slice(8);
    if (digits.length === 13 && digits.slice(0, 3) === '521') return '+52 ' + digits.slice(3, 5) + ' ' + digits.slice(5, 9) + ' ' + digits.slice(9);
    if (digits.length === 10) return digits.slice(0, 2) + ' ' + digits.slice(2, 6) + ' ' + digits.slice(6);
    return raw;
  }
  function patientStatus(p, line) {
    if (isProspect(p)) return { label: 'Prospecto', detail: line && line.tone === 'next' ? 'Aún no llega a su primera cita' : 'Se vuelve paciente al llegar', tone: 'prospect' };
    if (patientContactIncomplete(p)) return { label: 'Datos por completar', detail: 'Sin teléfono ni correo', tone: 'incomplete' };
    if (line && line.tone === 'next') return { label: 'Cita programada', detail: 'Seguimiento definido', tone: 'scheduled' };
    if (!line || line.tone === 'loading' || line.tone === 'unavailable') return { label: 'Estado por confirmar', detail: 'Agenda por consultar', tone: 'neutral' };
    return { label: 'Seguimiento pendiente', detail: 'Sin próxima cita', tone: 'followup' };
  }
  // Búsqueda tolerante: sin acentos, por varias palabras y por teléfono aunque se escriba con espacios o guiones.
  function filterPatients() {
    var input = document.getElementById('buscar-pac'), q = input ? input.value : '';
    var tokens = plain(q).split(/\s+/).filter(Boolean), digits = q.replace(/\D/g, '');
    var phone = /^[0-9\s()+.-]+$/.test(q.trim()) && digits.length >= 3;
    renderTablaPacientes(todosLosPacientes.filter(function (p) {
      if (!patientMatchesDirectoryFilter(p)) return false;
      if (!tokens.length) return true;
      if (phone) return String(p.telefono || '').replace(/\D/g, '').indexOf(digits) !== -1;
      var hay = plain([p.nombre, p.apellido, p.email, p.telefono].join(' '));
      return tokens.every(function (t) { return hay.indexOf(t) !== -1; });
    }));
  }
  function updatePatientSummary(list) {
    var summary = document.getElementById('patient-directory-summary');
    if (!summary) return;
    var total = (patientDirectoryFilter === 'prospects' ? prospects() : realPatients()).length, visible = list.length;
    if (patientFailure && !total) { summary.textContent = 'Directorio no disponible'; return; }
    if (patientDirectoryFilter === 'prospects') { summary.textContent = visible + (visible === 1 ? ' prospecto' : ' prospectos') + ' · personas agendadas que aún no llegan a su primera cita'; return; }
    var filterNames = { upcoming: 'con próxima cita', 'without-appointment': 'sin próxima cita', incomplete: 'con datos por completar' };
    if (visible !== total || patientDirectoryFilter !== 'all') {
      summary.textContent = visible + ' ' + (visible === 1 ? 'paciente' : 'pacientes') + (filterNames[patientDirectoryFilter] ? ' ' + filterNames[patientDirectoryFilter] : '') + ' · ' + total + ' en total';
      return;
    }
    var upcoming = list.filter(patientHasUpcoming).length;
    var agendaNote = agendaInfo.status === 'loading' ? ' · Consultando agenda…' : (agendaInfo.status === 'error' ? ' · Agenda no disponible' : (!agendaInfo.complete ? ' · Agenda parcial' : (upcoming ? ' · ' + upcoming + ' con próxima cita' : '')));
    summary.textContent = total + (total === 1 ? ' paciente' : ' pacientes') + agendaNote;
  }
  function bindPatientMenuDismiss() {
    if (patientMenuDismissBound) return;
    patientMenuDismissBound = true;
    document.addEventListener('click', function (event) {
      document.querySelectorAll('#p-pacientes .clinic-patient-menu[open]').forEach(function (menu) {
        if (!menu.contains(event.target)) menu.open = false;
      });
    });
  }
  function patientEmptyState(title, copy, actionText, action) {
    var empty = el('section', 'clinic-patient-empty');
    var mark = el('div', 'clinic-patient-empty-mark');
    mark.innerHTML = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></svg>';
    empty.append(mark, el('h3', '', title), el('p', '', copy));
    if (actionText && action) empty.append(button(actionText, action, 'btn btn-secondary'));
    return empty;
  }
  // Sólo se pinta una porción de la lista (hasta ~100 filas por paso): con miles de pacientes el DOM completo congela el panel.
  var PATIENT_PAGE = 100, patientShown = PATIENT_PAGE, patientListKey = '';
  function renderPatients(fullList) {
    var key = String(fullList.length) + '|' + (fullList.length ? fullList[0].id + fullList[fullList.length - 1].id : '');
    if (key !== patientListKey) { patientListKey = key; patientShown = PATIENT_PAGE; }
    var list = fullList.slice(0, patientShown);
    var host = document.getElementById('tabla-pacientes-wrap'); host.replaceChildren();
    bindPatientMenuDismiss();
    updatePatientMetrics();
    updatePatientSummary(fullList);
    if (patientMessage) {
      var message = el('div', 'clinic-patient-message');
      message.append(notice(patientMessage, patientFailure), button('Volver a cargar', loadPatients, 'btn btn-secondary btn-sm'));
      host.append(message);
    }
    if (!fullList.length && !patientFailure) {
      if ((patientDirectoryFilter === 'prospects' ? prospects() : realPatients()).length) {
        var filteredCopy = patientDirectoryFilter === 'prospects' ? 'No hay prospectos. Quien se agenda por primera vez aparece aquí hasta que llega a su cita.' : patientDirectoryFilter === 'all' ? 'Prueba con otro nombre, teléfono o correo.' : 'No hay pacientes que coincidan con este filtro y la búsqueda actual.';
        host.append(patientEmptyState('Sin resultados', filteredCopy, 'Mostrar todos', function () {
          var input = document.getElementById('buscar-pac'); if (input) { input.value = ''; input.focus(); }
          setPatientDirectoryFilter('all');
        }));
      } else {
        if (patientDirectoryFilter === 'prospects') host.append(patientEmptyState('No hay prospectos', 'Quien se agenda por primera vez aparece aquí hasta que llega a su cita.', 'Ver pacientes', function () { setPatientDirectoryFilter('all'); }));
        else host.append(patientEmptyState('Aún no hay pacientes', 'Registra el nombre para abrir su expediente. Los demás datos pueden completarse después.'));
      }
    }
    if (list.length) {
      var table = el('table', 'clinic-patient-table'); table.setAttribute('aria-label', 'Directorio de pacientes');
      var thead = el('thead'), headRow = el('tr');
      ['Paciente', 'Atención', 'Estado', 'Acciones'].forEach(function (label) {
        var th = el('th', '', label); th.scope = 'col'; headRow.append(th);
      });
      thead.append(headRow); table.append(thead);
      var body = el('tbody');
    list.forEach(function (p) {
      var row = el('tr', 'clinic-patient-row');
      var patientName = fullName(p) || 'paciente';
      row.onclick = function (event) { if (!event.target.closest('button,a,input,select,textarea,summary,details')) verPaciente(p.id); };
      var patientCell = el('td', 'clinic-patient-identity'); patientCell.dataset.label = 'Paciente';
      var initials = [(p.nombre || '').slice(0, 1), (p.apellido || '').slice(0, 1)].join('').toUpperCase() || '?';
      var avatar = el('div', 'clinic-avatar', initials);
      avatar.setAttribute('aria-hidden', 'true');
      var name = el('div', 'clinic-patient-name'); var nameOpen = button(fullName(p) || 'Paciente sin nombre', function () { verPaciente(p.id); }, 'clinic-patient-name-open'); nameOpen.setAttribute('aria-label', 'Abrir expediente de ' + patientName); name.append(nameOpen);
      var contactParts = [];
      if (p.telefono) contactParts.push(displayPhone(p.telefono));
      if (p.email) contactParts.push(p.email);
      name.append(el('small', '', p._local ? 'Solo en este dispositivo' : (contactParts.join(' · ') || 'Sin datos de contacto')));
      var identityInner = el('div', 'clinic-patient-identity-inner');
      identityInner.append(avatar, name); patientCell.append(identityInner);

      var attention = el('td', 'clinic-patient-attention'); attention.dataset.label = 'Atención';
      var line = agendaLine(p);
      var attentionCopy = el('span', 'clinic-patient-agenda');
      attentionCopy.dataset.tone = line ? line.tone : 'unavailable';
      attentionCopy.append(el('strong', '', line ? line.label : 'Agenda no disponible'), el('small', '', line ? line.detail : 'No se pudo consultar en este momento'));
      attention.append(attentionCopy);

      var state = el('td', 'clinic-patient-state'); state.dataset.label = 'Estado';
      var stateInfo = patientStatus(p, line), status = el('span', 'clinic-patient-status', stateInfo.label);
      status.dataset.complete = String(!patientContactIncomplete(p)); status.dataset.tone = stateInfo.tone;
      state.append(status, el('small', 'clinic-patient-status-detail', stateInfo.detail));

      var actions = el('td', 'clinic-patient-actions'); actions.dataset.label = 'Acciones';
      // Toda la fila abre el expediente (el nombre es el control accesible por teclado); sin botones aparte.
      if (isProspect(p) && !p._local) actions.append(button('Convertir en paciente', function (event) { promoteProspect(p, event && event.currentTarget); }, 'btn btn-secondary btn-sm clinic-patient-promote'));
      var chevron = el('span', 'clinic-patient-chevron', '›'); chevron.setAttribute('aria-hidden', 'true'); actions.append(chevron);
      row.append(patientCell, attention, state, actions); body.append(row);
    });
      table.append(body); host.append(table);
      if (fullList.length > list.length) {
        var more = el('div', 'clinic-patient-more');
        more.append(el('p', '', 'Mostrando ' + list.length + ' de ' + fullList.length + ' pacientes. Usa el buscador para encontrar a alguien en particular.'),
          button('Mostrar ' + Math.min(PATIENT_PAGE, fullList.length - list.length) + ' más', function () { patientShown += PATIENT_PAGE; renderPatients(fullList); }, 'btn btn-secondary btn-sm'));
        host.append(more);
      }
    }
    var legacy = localPatients();
    if (!patientFailure && legacy.length) {
      var old = el('details', 'clinic-secondary');
      old.append(el('summary', '', legacy.length + ' registros antiguos en este dispositivo'), notice('No están vinculados automáticamente a las fichas de la clínica. Conservamos el archivo local; su traslado requiere revisión.'));
      legacy.forEach(function (p) { old.append(el('p', '', fullName(p) + ' · ' + (p.telefono || p.email || 'Sin contacto'))); }); host.append(old);
    }
  }
  async function promoteProspect(p, control) {
    if (control) control.disabled = true;
    try {
      await checked(sb.rpc('smyl_promote_prospect', { p_patient_id: p.id }));
      p.ciclo_vida = 'paciente'; p.convertido_at = new Date().toISOString();
      patientMessage = (fullName(p) || 'La persona') + ' ya es paciente.'; patientFailure = false;
      filterPatients();
    } catch (error) {
      if (control) control.disabled = false;
      patientMessage = /42501|permiso/i.test(String(error && (error.code || error.message))) ? 'Tu rol no permite convertir prospectos en pacientes.' : 'No se pudo convertir. Inténtalo de nuevo.';
      patientFailure = false;
      filterPatients();
    }
  }
  async function savePatient() {
    if (savingPatient) return;
    var feedback = document.getElementById('patient-feedback'); feedback.replaceChildren();
    var saveButton = document.getElementById('patient-save-button');
    var saveLabel = editandoPacienteId ? 'Guardar cambios' : 'Crear paciente';
    var ids = ['mp-nombre','mp-apellido','mp-email','mp-tel','mp-fnac','mp-genero','mp-notas'];
    for (var id of ids) { if (!document.getElementById(id).reportValidity()) return; }
    if (!tenantId) { feedback.append(notice('Inicia sesión para guardar en tu clínica.', true)); return; }
    if (current && current.dirty && !confirm('Editar los datos recargará la ficha y descartará las notas clínicas sin guardar. ¿Continuar?')) return;
    var tenant = tenantId, editing = editandoPacienteId;
    var original = todosLosPacientes.find(function (p) { return p.id === editing; });
    if (editing && (!original || original._local)) { feedback.append(notice('Este registro no está disponible para editar en nube.', true)); return; }
    addAlert(document.getElementById('mp-alerta-input').value); document.getElementById('mp-alerta-input').value = '';
    var phone = composePhone(document.getElementById('mp-tel-cc').value, document.getElementById('mp-tel').value);
    var data = { tenant_id: tenant, nombre: document.getElementById('mp-nombre').value.trim(), apellido: document.getElementById('mp-apellido').value.trim(), email: document.getElementById('mp-email').value.trim(), telefono: phone, fecha_nacimiento: document.getElementById('mp-fnac').value || null, genero: document.getElementById('mp-genero').value || null, notas: document.getElementById('mp-notas').value.trim() };
    if (!data.nombre) { feedback.append(notice('Escribe el nombre del paciente.', true)); return; }
    if (document.getElementById('mp-tel').value.trim() && !phoneKey(phone)) { feedback.append(notice('Revisa el teléfono: debe tener entre 8 y 15 dígitos.', true)); return; }
    if (document.getElementById('mp-consent-wa').checked && !phoneKey(phone)) { feedback.append(notice('Agrega un WhatsApp válido antes de registrar la autorización de mensajes.', true)); return; }
    var extra = {
      origen: document.getElementById('mp-origen').value || '',
      branch_id: document.getElementById('mp-sucursal').value || null,
      professional_id: document.getElementById('mp-profesional').value || null,
      alertas_medicas: readAlerts(),
      consentimiento_whatsapp: document.getElementById('mp-consent-wa').checked
    };
    // La sucursal de un paciente existente no se reescribe desde este formulario salvo que la persona la haya cambiado en una
    // sucursal ya asignada; asignar la de un paciente sin sucursal es una acción aparte (smyl_set_patient_branch, con registro).
    if (editing && original && (!original.branch_id || original.branch_id === extra.branch_id)) delete extra.branch_id;
    if (!duplicateAck) {
      var hits = [];
      try { hits = await findDuplicates(tenant, data.email, data.telefono, editing); } catch (_) { hits = []; }
      if (hits.length) { renderDuplicates(hits); feedback.append(notice('Revisa el posible duplicado antes de guardar.', true)); return; }
    }
    patientAttempt = patientAttempt || crypto.randomUUID();
    savingPatient = true;
    if (saveButton) { saveButton.textContent = 'Guardando…'; saveButton.setAttribute('aria-busy','true'); }
    document.querySelectorAll('#modal-paciente button,#modal-paciente input,#modal-paciente select,#modal-paciente textarea').forEach(function (b) { b.disabled = true; });
    try {
      var buildQuery = function (payload) {
        if (editing) {
          var q = sb.from('camila_pacientes').update(payload).eq('tenant_id', tenant).eq('id', editing);
          if (original.updated_at) q = q.eq('updated_at', original.updated_at);
          return q.select('*').single();
        }
        return sb.from('camila_pacientes').insert([Object.assign({ id: patientAttempt }, payload)]).select('*').single();
      };
      var saved;
      try { saved = await checked(buildQuery(Object.assign({}, data, extra))); }
      catch (error) {
        if (error.code === 'PGRST204') throw Object.assign(new Error('La ficha no se guardó porque la base de pacientes necesita una actualización. No se descartó ningún dato; pide al administrador activar la versión vigente antes de reintentar.'), { code: 'SMYL_PATIENT_SCHEMA_REQUIRED' });
        throw error;
      }
      if (!saved || !saved.id || saved.tenant_id !== tenant) throw new Error('Unconfirmed patient save');
      if (tenantId !== tenant) return;
      if (current) current.dirty = false;
      var index = todosLosPacientes.findIndex(function (p) { return p.id === saved.id; });
      if (index < 0) todosLosPacientes.unshift(saved); else todosLosPacientes[index] = saved;
      document.getElementById('modal-paciente').classList.remove('visible'); patientAttempt = null;
      await verPaciente(saved.id);
    } catch (error) {
      var failure;
      if (error.code === '42501') {
        // 42501 puede ser falta de permiso o de alcance de datos: la base rechaza
        // la fila si el rol no puede leerla de vuelta. Se vuelve a preguntar el
        // permiso para no culpar al permiso cuando sí existe.
        var recheck = await patientPermissionCheck(tenantId);
        failure = patientBlockMessage(recheck && recheck.ok ? 'scope' : recheck && recheck.reason ? recheck.reason : 'permission');
      }
      feedback.append(notice(error.code === '23505' || error.code === 'PGRST116' ? 'No se confirmó esta operación. Cierra el formulario y vuelve a cargar Pacientes antes de reintentar para evitar duplicados o sobrescribir cambios.'
        : error.code === 'SMYL_PATIENT_SCHEMA_REQUIRED' ? error.message
        : failure ? failure
        : error.code === 'PGRST301' ? patientBlockMessage('session')
        : model.errorMessage(error), true));
    } finally {
      savingPatient = false;
      document.querySelectorAll('#modal-paciente button,#modal-paciente input,#modal-paciente select,#modal-paciente textarea').forEach(function (b) { b.disabled = false; });
      if (saveButton) { saveButton.textContent = saveLabel; saveButton.removeAttribute('aria-busy'); }
      updateWhatsAppConsent();
    }
  }
  async function loadPatientSelect() {
    var select = document.getElementById('f-caso-paciente'), tenant = tenantId;
    select.disabled = true;
    try {
      var rows = [];
      for (var page = 0; page < 10; page += 1) {
        var chunk = await checked(sb.from('camila_pacientes').select('id,nombre,apellido').eq('tenant_id', tenant).order('nombre').order('id').range(page * 1000, page * 1000 + 999)) || [];
        rows = rows.concat(chunk);
        if (chunk.length < 1000) break;
      }
      if (tenant !== tenantId) return;
      var selected = select.value; // se lee al terminar: puede haberse preseleccionado mientras cargaba
      select.replaceChildren(new Option('Seleccionar paciente…',''));
      rows.forEach(function (p) { select.append(new Option(fullName(p), p.id)); });
      select.value = selected; select.disabled = false;
    } catch (_) { select.replaceChildren(new Option('No se pudieron cargar los pacientes','')); }
  }
  function init() {
    window.SmylClinicalPreview = Object.freeze({ capture: capturePatientReview });
    // A guided return to mySmyl. Never saves or approves on the dentist's behalf.
    window.SmylClinicalWorkflow = Object.freeze({
      status: function (tenant, patient) {
        var ctx = current;
        if (!ctx || ctx.tenant !== tenant || ctx.patient !== patient) return null;
        var review = capturePatientReview(tenant, patient);
        var mounted = !!document.getElementById('clinic-form');
        var doc = ctx.ready && mounted ? formDocument() : null;
        var planItems = (doc && doc.treatments || []).map(function (item) {
          return Object.freeze({
            id: item.id || '', name: String(item.name || '').trim(), phase: item.phase || '',
            area: String(item.area || '').trim(), teeth: Array.isArray(item.teeth) ? item.teeth.slice(0, 32) : [],
            surfaces: Array.isArray(item.surfaces) ? item.surfaces.slice(0, 32) : [],
            serviceId: item.service_id || null, serviceRevision: item.service_revision || null
          });
        });
        var orthodonticItems = (doc && doc.treatments || []).filter(function (item) {
          var snapshot = item && item.service_snapshot || {};
          return snapshot.category === 'orthodontic' || snapshot.specialty === 'orthodontic';
        }).map(function (item) {
          return Object.freeze({
            id: item.id || '', name: String(item.name || '').trim(), phase: item.phase || '',
            area: String(item.area || '').trim(), teeth: Array.isArray(item.teeth) ? item.teeth.slice(0, 32) : [],
            serviceId: item.service_id || null
          });
        });
        var treatment = window.SmylTreatments && window.SmylTreatments.current ? window.SmylTreatments.current(patient) : null;
        return { ready: !!review, revision: review ? review.revision : (ctx.row && ctx.row.revision || null), dirty: ctx.dirty || ctx.saving,
          available: ctx.ready && mounted, saving: ctx.saving, saved: !!ctx.row,
          assessment: !!doc?.assessment.trim(), treatments: !!doc?.treatments.some(function (t) { return t.name.trim(); }),
          treatmentId: (ctx.row && ctx.row.treatment_id) || (treatment && treatment.id) || null,
          treatment: treatment ? Object.freeze({ id: treatment.id, seq: treatment.seq, title: treatment.title, revision: treatment.revision || 1 }) : null,
          items: Object.freeze(planItems),
          orthodontics: Object.freeze({
            eligible: !!review && orthodonticItems.length > 0,
            items: Object.freeze(orthodonticItems),
            revision: review ? review.revision : (ctx.row && ctx.row.revision || null),
            reviewedAt: review ? review.reviewedAt : null
          }) };
      },
      // options (opcional): {title, text, action} para reutilizar la guía desde otros recorridos (p. ej. Cotizar).
      focus: function (tenant, patient, resume, options) {
        options = options || {};
        var ctx = current;
        if (!ctx || ctx.tenant !== tenant || ctx.patient !== patient || !ctx.canWrite) return false;
        var host = document.getElementById('clinic-content');
        if (!host || !document.getElementById('clinic-form')) return false;
        window.SmylCaseWorkspace?.open('plan');
        document.getElementById('clinic-portal-return')?.remove();
        var guide = el('section', 'clinic-notice'); guide.id = 'clinic-portal-return';
        guide.append(el('strong', '', options.title || '1 · Preparar la propuesta'), el('p', '', options.text || ''), button(options.action || 'Continuar con mySmyl', function () {
          if (current === ctx && capturePatientReview(tenant, patient)) { guide.remove(); resume(); return; }
          var hint = guide.querySelector('p'); if (hint) hint.textContent = 'Primero guarda la valoración y los tratamientos y pulsa «Revisar propuesta».';
        }, 'btn btn-primary'));
        host.prepend(guide); status();
        guide.scrollIntoView({ block: 'center' });
        var target = document.getElementById('clinic-assessment');
        target?.focus({ preventScroll: true });
        return true;
      }
    });
    window.cargarPacientes = loadPatients; window.renderTablaPacientes = renderPatients; window.filtrarPacientes = filterPatients; window.filtrarDirectorioPacientes = setPatientDirectoryFilter;
    var searchTimer = null; window.filtrarPacientesDiferido = function () { clearTimeout(searchTimer); if (todosLosPacientes.length <= 300) { filterPatients(); return; } searchTimer = setTimeout(filterPatients, 180); };
    window.verPaciente = openPatient; window.guardarPaciente = savePatient;
    window.cargarPacientesSelect = loadPatientSelect;
    ['smyl:dental-context-updated','smyl:case-selection'].forEach(function(name){addEventListener(name,function(event){if(current&&event.detail?.tenant===current.tenant&&event.detail?.patient===current.patient){status();if(name==='smyl:dental-context-updated')renderSuggestions();}});});
    TITULOS['paciente-detalle'] = 'Ficha del paciente';
    var priorRoute = window.ir;
    window.ir = function (route) {
      if (current && route !== 'paciente-detalle' && !leave()) return false;
      priorRoute(route);
      if (route === 'paciente-detalle') document.querySelectorAll('.pro-primary-nav .nav-item,.pro-mobile-nav .nav-item').forEach(function (n) { if (n.getAttribute('onclick') === "ir('pacientes')") n.setAttribute('aria-current','page'); });
      return true;
    };
    var oldOpen = window.abrirModalPaciente;
    window.abrirModalPaciente = function (id) {
      if (current && current.saving) return;
      if (id && todosLosPacientes.some(function (p) { return p.id === id && p._local; })) return;
      oldOpen(id); patientAttempt = null; document.getElementById('patient-feedback').replaceChildren();
      document.getElementById('mp-nombre').focus();
      updatePatientClinicLine();
      var save = document.getElementById('patient-save-button');
      if (save) { save.disabled = false; save.textContent = id ? 'Guardar cambios' : 'Crear paciente'; }
      var patient = id ? todosLosPacientes.find(function (p) { return p.id === id; }) : null;
      var parts = splitPhone(patient ? patient.telefono : '');
      document.getElementById('mp-tel-cc').value = parts.cc; document.getElementById('mp-tel').value = parts.national;
      document.getElementById('mp-origen').value = (patient && patient.origen) || '';
      document.getElementById('mp-consent-wa').checked = !!(patient && patient.consentimiento_whatsapp);
      document.getElementById('mp-alerta-input').value = '';
      renderAlerts((patient && patient.alertas_medicas) || []);
      document.getElementById('mp-duplicados').replaceChildren(); clearTimeout(duplicateTimer); duplicateAck = false; duplicateHits = [];
      modal.querySelectorAll('.clinic-patient-extra').forEach(function (details) { details.open = false; });
      fillIntakeSelects(intakeCatalogs.tenant === tenantId ? intakeCatalogs : { tenant: tenantId, branches: [], professionals: [] }, patient);
      loadIntakeCatalogs(tenantId).then(function (catalogs) {
        if (catalogs.tenant === tenantId && document.getElementById('modal-paciente').classList.contains('visible')) fillIntakeSelects(catalogs, patient);
      });
      var tenant = tenantId;
      patientPermissionCheck(tenant).then(function (result) {
        if (!result || result.ok || tenant !== tenantId || savingPatient) return;
        if (!document.getElementById('modal-paciente').classList.contains('visible')) return;
        document.getElementById('patient-feedback').replaceChildren(notice(patientBlockMessage(result.reason), true));
        if (save) save.disabled = true;
      });
      updateWhatsAppConsent();
      updatePatientExtraSummaries();
      patientFormTouched = false;
    };
    var oldClose = window.cerrarModalPaciente;
    window.cerrarModalPaciente = function () {
      if (savingPatient) return;
      if (patientFormTouched && !confirm('Hay datos sin guardar. ¿Quieres cerrar y descartarlos?')) return;
      patientFormTouched = false; oldClose();
    };
    var oldLogout = window.cerrarSesion;
    window.cerrarSesion = function () { if (leave()) oldLogout(); };
    addEventListener('beforeunload', function (event) { if ((current && (current.dirty || current.saving || current.aiBusy)) || savingPatient) { event.preventDefault(); event.returnValue = ''; } });
    var modal = document.getElementById('modal-paciente');
    modal.setAttribute('role','dialog'); modal.setAttribute('aria-modal','true'); modal.setAttribute('aria-labelledby','modal-pac-title');
    var patientViewport = window.visualViewport;
    var syncPatientDialogShell = function () {
      var open = modal.classList.contains('visible');
      document.body.classList.toggle('smyl-patient-dialog-open', open);
      if (!open) return;
      var height = Math.max(320, Math.round(patientViewport ? patientViewport.height : window.innerHeight));
      var top = Math.max(0, Math.round(patientViewport ? patientViewport.offsetTop : 0));
      modal.style.setProperty('--smyl-patient-viewport-height', height + 'px');
      modal.style.setProperty('--smyl-patient-viewport-top', top + 'px');
    };
    new MutationObserver(syncPatientDialogShell).observe(modal,{attributes:true,attributeFilter:['class']});
    window.addEventListener('resize',syncPatientDialogShell,{passive:true});
    if (patientViewport) {
      patientViewport.addEventListener('resize',syncPatientDialogShell,{passive:true});
      patientViewport.addEventListener('scroll',syncPatientDialogShell,{passive:true});
    }
    syncPatientDialogShell();
    document.getElementById('mp-nombre').required = true;
    [['mp-nombre',150],['mp-apellido',150],['mp-email',254],['mp-tel',40],['mp-notas',8000]].forEach(function (pair) { document.getElementById(pair[0]).maxLength = pair[1]; });
    modal.querySelectorAll('.fg').forEach(function (f) { var label = f.querySelector('label'), input = f.querySelector('input,textarea,select'); if (label && input && !label.htmlFor) label.htmlFor = input.id; });
    modal.querySelectorAll('input,select,textarea').forEach(function (control) {
      control.addEventListener('input', function () { patientFormTouched = true; updatePatientExtraSummaries(); });
      control.addEventListener('change', function () { patientFormTouched = true; updatePatientExtraSummaries(); });
    });
    ['mp-tel', 'mp-email'].forEach(function (id) { document.getElementById(id).addEventListener('input', scheduleDuplicateCheck); });
    document.getElementById('mp-tel').addEventListener('input', updateWhatsAppConsent);
    document.getElementById('mp-tel-cc').addEventListener('change', function () { scheduleDuplicateCheck(); updateWhatsAppConsent(); });
    document.getElementById('mp-sucursal').addEventListener('change', updatePatientClinicLine);
    var alertInput = document.getElementById('mp-alerta-input');
    alertInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter' || event.key === ',') { event.preventDefault(); addAlert(alertInput.value); alertInput.value = ''; }
    });
    alertInput.addEventListener('blur', function () { addAlert(alertInput.value); alertInput.value = ''; });
    var message = el('div'); message.id = 'patient-feedback'; modal.querySelector('.modal-footer').before(message);
    var clinicLine = document.getElementById('patient-clinic-line');
    if (!clinicLine) { clinicLine = el('p'); clinicLine.id = 'patient-clinic-line'; document.getElementById('modal-pac-title').after(clinicLine); }
    var saveButton = modal.querySelector('.modal-footer .btn-primary'); if (saveButton) saveButton.id = 'patient-save-button';
    modal.querySelectorAll('.clinic-patient-extra').forEach(function (details) {
      details.addEventListener('toggle', function () {
        if (!details.open) return;
        modal.querySelectorAll('.clinic-patient-extra').forEach(function (other) { if (other !== details) other.open = false; });
        requestAnimationFrame(function () { details.scrollIntoView({ block: 'nearest' }); });
      });
    });
    modal.addEventListener('keydown', function (event) {
      if (event.key === 'Escape') { event.preventDefault(); window.cerrarModalPaciente(); return; }
      if (event.key !== 'Tab') return;
      var focusable = Array.prototype.filter.call(modal.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[href]'), function (node) { return node.offsetParent !== null; });
      if (!focusable.length) return;
      var first = focusable[0], last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
      else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
    });
    var dialog = el('dialog', 'clinic-dialog'); dialog.id = 'clinic-review-dialog'; dialog.setAttribute('aria-labelledby','clinic-review-title');
    var reviewTitle = el('h2', '', 'Revisar este plan'); reviewTitle.id = 'clinic-review-title';
    var label = el('label', 'clinic-confirm'); var check = el('input'); check.type = 'checkbox'; check.id = 'clinic-review-confirm';
    label.append(check, document.createTextNode('Revisé la valoración y el plan. Como profesional, me hago responsable de su contenido.'));
    var actions = el('div', 'clinic-actions');
    var approve = button('Guardar como revisado', function () { savePlan(true); }, 'btn btn-primary'); approve.id = 'clinic-review-submit';
    approve.disabled = true; check.addEventListener('change', function () { approve.disabled = !check.checked; });
    actions.append(button('Volver a la propuesta', function () { dialog.close(); }), approve);
    var summary = el('section','clinic-review-summary'); summary.id = 'clinic-review-summary';
    dialog.append(reviewTitle, el('p', '', 'Comprueba el contenido antes de confirmar. Se conservarán las versiones anteriores. No se enviará nada al paciente.'), summary, label, actions); document.body.append(dialog);
    window.SmylClinicReady = true;
    window.dispatchEvent(new CustomEvent('smyl:clinic-ready'));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
