/* SMYL · Material autorizado por tratamiento y acompañamiento después de una consulta firmada. */
(function (w) {
  'use strict';
  const followup = '¿Cómo te sientes después de tu consulta? Responde con una opción.\n1. Me siento bien\n2. Tengo molestias\n3. Quiero hablar con el doctor';
  const status = {queued:'Programado', processing:'En proceso', sent:'Enviado a WhatsApp', cancelled:'Cancelado', blocked:'No enviado', unknown:'Entrega por confirmar'};
  const answers = {well:'Me siento bien', discomfort:'Tengo molestias', contact:'Quiero hablar con el doctor', review:'Respuesta para revisar'};
  const labels = {instructions:'Indicaciones', followup:'Seguimiento'};
  const retryable = new Set(['cancelled','blocked']);
  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  function button(text, handler, variant = '') {
    const b = el('button','ac-btn '+variant,text);
    b.type = 'button'; b.onclick = handler;
    return b;
  }
  const hint = text => el('p','ac-hint',text);
  const line = (title, copy) => {
    const header = el('div','ac-copy'); header.append(el('strong','',title));
    if (copy) header.append(hint(copy));
    return header;
  };
  function field(title, input) {
    const label = el('label','ac-field'); label.append(el('span','',title),input); return label;
  }
  function select(title, options, value, placeholder) {
    const input = el('select');
    if (placeholder) input.append(new Option(placeholder,''));
    options.forEach(o => input.append(new Option(o.label,o.id)));
    input.value = value || '';
    return {root:field(title,input),input};
  }
  function check(title, copy, name) {
    const root = el('label','ac-choice'), input = el('input');
    input.type = 'checkbox'; input.name = name; root.append(input,line(title,copy));
    return {root,input};
  }
  function disclosure(title) {
    const root = el('details','ac-details'); root.append(el('summary','',title)); return root;
  }
  function date(value) {
    if (!value || !Number.isFinite(Date.parse(value))) return '';
    return new Date(value).toLocaleString('es-MX',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit'});
  }
  function fileName(path) { return String(path || '').split('/').pop().replace(/^[\da-f-]{36}(?:--|~)/i,''); }
  function message(err) {
    if (err?.code === '42501') return 'Tu cuenta no tiene permiso para realizar esta acción.';
    if (err?.code === 'PGRST202') return 'La función todavía no está disponible en esta clínica.';
    if (err?.code === 'P0001' && typeof err.message === 'string' && err.message.length < 250) return err.message;
    return 'No pudimos confirmar el cambio. Actualiza para revisar el estado antes de volver a intentarlo.';
  }
  function panel(env, title, subtitle) {
    if (document.querySelector('.ac-dialog') || !env.current()) return null;
    const dialog = el('dialog','ac-dialog'), header = el('header','ac-head'), body = el('div','ac-body');
    const footer = el('footer','ac-actions'), notice = el('p','ac-notice'), actions = el('div','ac-row');
    const heading = el('h2','',title), context = hint(subtitle), headingCopy = el('div','ac-copy');
    heading.id = 'smyl-ac-heading'; dialog.setAttribute('aria-labelledby',heading.id);
    const close = button('×',()=>api.close(),'ac-close'); close.setAttribute('aria-label','Cerrar');
    headingCopy.append(heading,context); header.append(headingCopy,close);
    notice.hidden = true; notice.setAttribute('role','status'); notice.setAttribute('aria-live','polite');
    footer.append(notice,actions); dialog.append(header,body,footer); document.body.append(dialog);
    let busy = false, timer;
    const current = () => dialog.isConnected && env.current() && (!w.tenantId || w.tenantId === env.clinic);
    const api = {dialog, body, actions, current,
      close() { clearInterval(timer); if (dialog.open && dialog.close) dialog.close(); dialog.remove(); },
      status(text, warn = false) { notice.hidden = !text; notice.textContent = text; notice.dataset.warn = String(warn); },
      screen(...items) { body.replaceChildren(...items); body.scrollTop = 0; actions.replaceChildren(); api.status(''); },
      async rpc(action, data = {}) {
        if (!current()) throw Error('changed');
        const r = await env.db.rpc('smyl_aftercare',{p_action:action,p_data:{tenant_id:env.clinic,...data}});
        if (!current() || r.error || !r.data) throw r.error || Error('empty');
        return r.data;
      },
      async run(fn, errorText) {
        if (busy || !current()) return;
        busy = true; body.inert = actions.inert = true; dialog.setAttribute('aria-busy','true');
        try { await fn(); }
        catch (err) { if (current()) api.status(errorText || message(err),true); }
        finally { busy = false; body.inert = actions.inert = false; dialog.removeAttribute('aria-busy'); if (!current()) api.close(); }
      }
    };
    dialog.addEventListener('close',()=>{clearInterval(timer); dialog.remove();},{once:true});
    dialog.addEventListener('cancel',()=>api.close());
    timer = setInterval(()=>{ if (!current()) api.close(); },800);
    if (dialog.showModal) dialog.showModal(); else dialog.setAttribute('open','');
    return api;
  }

  // The library has already resolved the current owner and the authorized files.
  function mountSettings(host, options) {
    const env = {...options};
    let disposed = false, ui;
    const current = () => !disposed && host.isConnected && options.current() && (!w.tenantId || w.tenantId === env.clinic);
    env.current = current;
    const bar = el('div','ac-settings');
    const launch = button('Configurar',()=>{ if (current()) ui = openSettings(env); });
    bar.append(line('Después de la consulta','Indicaciones y seguimiento por WhatsApp para cada tratamiento.'),launch);
    host.replaceChildren(bar);
    return {
      dispose() { disposed = true; ui?.close(); bar.remove(); },
      update(data) { if (!disposed) for (const key of ['services','files','rules']) if (Array.isArray(data[key])) env[key] = data[key]; }
    };
  }
  function openSettings(env) {
    const ui = panel(env,'Después de la consulta','Configura lo que el profesional podrá autorizar desde una nota firmada.');
    if (!ui) return;
    let protocols = [], branches = [], professionals = [];
    const services = () => (env.services || []).filter(s=>s.active !== false);
    const available = () => services().filter(s=>!protocols.some(p=>p.service_id === s.id));
    const title = p => services().find(x=>x.id === p.service_id)?.name || p.service_name || 'Tratamiento sin nombre';
    function list() {
      const head = el('div','ac-row ac-spread');
      const add = button('Nuevo protocolo',()=>edit(null),'ac-primary');
      add.disabled = !available().length;
      head.append(el('h3','', 'Protocolos por tratamiento'),add);
      ui.screen(head);
      if (!protocols.length) {
        ui.body.append(line('Aún no hay protocolos',services().length
          ? 'Elige un tratamiento, escribe las indicaciones y define cuándo preguntar al paciente cómo se siente.'
          : 'Primero registra un tratamiento activo en Servicios.'));
      } else {
        const rows = el('div','ac-list');
        for (const p of protocols.slice().sort((a,b)=>title(a).localeCompare(title(b),'es'))) {
          const row = el('div','ac-entry');
          const info = line(title(p),[p.enabled ? 'Disponible' : 'Inactivo',p.asset ? fileName(p.asset) : 'Solo texto','Seguimiento en '+p.followup_hours+' h'].join(' · '));
          const action = button('Editar',()=>edit(p)); action.setAttribute('aria-label','Editar '+title(p));
          const probe = button('Probar por WhatsApp',()=>trial(p)); probe.setAttribute('aria-label','Probar por WhatsApp '+title(p));
          const tools = el('div','ac-row'); tools.append(probe,action);
          row.append(info,tools); rows.append(row);
        }
        ui.body.append(rows);
      }
      ui.body.append(hint('Activar un protocolo permite usarlo en Consulta. El profesional revisa y autoriza cada envío.'));
      ui.actions.append(button('Cerrar',ui.close));
    }
    // Ensayo: un código de un solo uso que se manda al WhatsApp de la clínica. No hay paciente ni expediente.
    function trial(p) {
      return ui.run(async()=>{
        if (!ui.current()) throw Error('changed');
        const r = await env.db.rpc('smyl_aftercare_trial',{p_data:{tenant_id:env.clinic,service_id:p.service_id}});
        if (!ui.current() || r.error || !r.data || !/^[0-9A-F]{6}$/.test(r.data.code || '')) throw r.error || Error('empty');
        const phrase = 'PRUEBA '+r.data.code;
        const code = el('p','ac-code',phrase);
        ui.screen(el('h3','','Probar «'+title(p)+'» por WhatsApp'),
          line('1. Desde tu teléfono, envía este mensaje al WhatsApp de la clínica:'),code,
          line('2. Recibirás las indicaciones de este protocolo y la pregunta de seguimiento.','Responde 1, 2 o 3 para ver qué pasaría con un paciente.'),
          hint('El código sirve una sola vez y vence '+date(r.data.expires_at)+'. Es una demostración: no se envía nada a pacientes ni se registra en ningún expediente.'));
        const copy = button('Copiar mensaje',async()=>{
          try { await navigator.clipboard.writeText(phrase); ui.status('Mensaje copiado.'); } catch (e) { ui.status('Copia el mensaje a mano.',true); }
        });
        ui.actions.append(button('Volver',list),copy);
      });
    }
    function reload() {
      ui.screen(hint('Cargando protocolos…'));
      ui.actions.append(button('Actualizar',reload));
      return ui.run(async()=>{
        const data = await ui.rpc('list'); protocols = data.protocols; branches = data.branches || []; professionals = data.professionals || []; list();
      },'No se pudieron cargar los protocolos. Intenta actualizar.');
    }
    function edit(p) {
      const row = p || {revision:0, followup_hours:24};
      const service = select('Tratamiento',p ? [{id:p.service_id,label:title(p)}] : available().map(x=>({id:x.id,label:x.name})),row.service_id,'Selecciona un tratamiento');
      service.input.disabled = !!p;
      const instructions = el('textarea'); instructions.rows = 4; instructions.maxLength = 1000;
      instructions.value = row.instructions || ''; instructions.placeholder = 'Escribe las indicaciones que el equipo clínico ha revisado.';
      const count = hint(''); const instructionsField = field('Indicaciones para el paciente',instructions); instructionsField.append(count);
      const assets = (env.files || []).filter(f=>['image/jpeg','image/png','video/mp4'].includes(f.mime)).map(f=>({id:f.path,label:fileName(f.path)}));
      const missing = !!row.asset && !assets.some(a=>a.id === row.asset);
      if (missing) assets.push({id:row.asset,label:'Archivo no disponible · '+fileName(row.asset)});
      const media = select('Foto o video de la biblioteca',assets,row.asset,'Sin archivo');
      const hours = el('input'); hours.type = 'number'; hours.min = 1; hours.max = 168; hours.step = 1; hours.value = row.followup_hours;
      const time = field('Seguimiento en horas',hours);
      const grid = el('div','ac-grid'); grid.append(media.root,time);
      const prompt = disclosure('Ver pregunta de seguimiento');
      prompt.append(el('p','ac-sample',followup));
      const fallback = disclosure('Plantillas de WhatsApp para después de 24 h');
      const timing = el('p','ac-warn','Para seguimientos a partir de 24 h, elige una plantilla aprobada. Sin ella, el paciente tendría que volver a escribir para poder recibir el mensaje.');
      const scope = disclosure('Sucursal y profesional');
      const sites = branches.map(b=>({id:b.id,label:b.name}));
      const staff = professionals.map(p=>({id:p.id,label:p.name}));
      if (row.branch_id && !sites.some(s=>s.id === row.branch_id)) sites.push({id:row.branch_id,label:'Sucursal no disponible'});
      if (row.professional_id && !staff.some(s=>s.id === row.professional_id)) staff.push({id:row.professional_id,label:'Profesional no disponible'});
      const branch = select('Sucursal',sites,row.branch_id,'Todas las sucursales');
      const doctor = select('Profesional',staff,row.professional_id,'Todos los profesionales');
      scope.open = !!(row.branch_id || row.professional_id);
      scope.append(branch.root,doctor.root,hint('El protocolo solo se ofrecerá en las consultas que coincidan con esta selección.'));
      const enabled = check('Disponible en Consulta','El profesional podrá elegir este protocolo al firmar la nota.','enabled');
      enabled.input.checked = !!row.enabled;
      const verified = check('Revisé el contenido y autorizo su uso con pacientes.',null,'approved');
      const save = button('Guardar protocolo',submit,'ac-primary');
      ui.screen(service.root,instructionsField,grid,prompt,scope,fallback,timing,enabled.root,verified.root);
      if (p) ui.body.prepend(el('p','ac-warn','Guardar cambios cancela los envíos pendientes de este protocolo. El historial se conserva y podrás programarlos de nuevo.'));
      ui.actions.append(button('Volver',list),save);
      let templates = [], controls = {}, loading = false, loaded = false, templateError = false;
      const kinds = ['instructions','followup'];
      for (const kind of kinds) if (row[kind+'_template_id']) templates.push({id:row[kind+'_template_id'],name:row[kind+'_template_name'],body:row[kind+'_template_body']});
      function fillTemplates() {
        const ids = Object.fromEntries(kinds.map(k=>[k,controls[k]?.value ?? row[k+'_template_id']]));
        while (fallback.children.length>1) fallback.lastChild.remove();
        fallback.append(hint('Pasadas 24 h desde el último mensaje del paciente, WhatsApp exige una plantilla aprobada. Se envía en lugar del texto y el archivo. Sin plantilla, el envío se detiene. Si el profesional personaliza las indicaciones, la plantilla de indicaciones no se usa.'));
        const hintFollow = hint('Para el seguimiento, usa una plantilla de utilidad que termine con «1. Me siento bien 2. Tengo molestias 3. Quiero hablar con el doctor». Sin botones ni variables.');
        const choices = new Map(templates.map(t=>[t.id,t]));
        for (const kind of kinds) {
          const choicesForKind = Array.from(choices.values()).filter(t=>kind !== 'followup' || t.id === ids[kind] || validFollowup(t.body));
          if (kind === 'followup') fallback.append(hintFollow);
          const opt = select(labels[kind],choicesForKind.map(t=>({id:t.id,label:t.name+(t.language ? ' · '+t.language : '')})),ids[kind],'Sin plantilla');
          const sample = el('p','ac-sample');
          function preview() { sample.hidden = !opt.input.value; sample.textContent = choices.get(opt.input.value)?.body || ''; }
          opt.input.onchange = () => { preview(); verifyChange(); }; preview();
          controls[kind] = opt.input; fallback.append(opt.root,sample);
        }
        const update = button(loading ? 'Cargando plantillas…' : 'Actualizar plantillas',loadTemplates);
        update.disabled = loading; fallback.append(update);
        if (templateError) fallback.append(hint('No se pudieron actualizar las plantillas. Conservamos las anteriores.'));
        if (loaded && !templates.length) fallback.append(hint('No encontramos plantillas disponibles. Puedes guardar sin plantilla.'));
      }
      function validFollowup(text) {
        const normalized = String(text || '').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
        return /(?:^| )1 me siento bien 2 tengo molestias 3 quiero hablar con el (?:doctor|equipo)$/.test(normalized);
      }
      async function loadTemplates() {
        if (loading || !ui.current()) return;
        loading = true; templateError = false; fillTemplates(); validate();
        try {
          const r = await env.db.functions.invoke('lana-aftercare',{body:{action:'templates',tenant_id:env.clinic}});
          if (!ui.current() || !fallback.isConnected) return;
          if (r.error || !Array.isArray(r.data?.templates)) throw Error();
          const saved = templates.filter(t=>kinds.some(k=>controls[k].value===t.id));
          templates = Array.from(new Map([...saved,...r.data.templates].map(t=>[t.id,t])).values()); loaded = true; verifyChange();
        } catch (_) {
          if (fallback.isConnected && ui.current()) templateError = true;
        } finally { loading = false; if (fallback.isConnected && ui.current()) { fillTemplates(); validate(); } }
      }
      fallback.ontoggle = ()=>{ if (fallback.open && !loaded) loadTemplates(); };
      function validate() {
        count.textContent = instructions.value.length+' de 1000 caracteres';
        const active = enabled.input.checked;
        verified.root.hidden = !active;
        timing.hidden = !(Number(hours.value) >= 24 && !controls.followup.value);
        const isMissing = missing && media.input.value === row.asset;
        save.disabled = loading || !service.input.value || !hours.validity.valid || !hours.value || !instructions.value.trim() ||
          (active && (!verified.input.checked || isMissing || (controls.followup.value && !validFollowup(templates.find(t=>t.id===controls.followup.value)?.body))));
        if (isMissing && active) ui.status('Selecciona otro archivo o elige «Sin archivo» antes de activar el protocolo.',true);
        else ui.status('');
      }
      function verifyChange() { verified.input.checked = false; validate(); }
      [service.input,instructions,hours,branch.input,doctor.input,media.input,enabled.input].forEach(input=>input.oninput=verifyChange);
      verified.input.onchange = validate;
      function submit() {
        validate(); if (save.disabled) return;
        const data = {service_id:service.input.value, branch_id:branch.input.value || null, professional_id:doctor.input.value || null, revision:row.revision, enabled:enabled.input.checked, instructions:instructions.value.trim(),
          asset:media.input.value, followup_hours:Number(hours.value)};
        for (const k of kinds) {
          const v = templates.find(t=>t.id===controls[k].value);
          data[k+'_template_id'] = v?.id || null;
          data[k+'_template_name'] = v?.name || '';
          data[k+'_template_body'] = v?.body || '';
        }
        ui.run(async()=>{
          ui.status('Guardando…'); const result = await ui.rpc('save',data);
          protocols = [result.protocol,...protocols.filter(p=>p.service_id !== data.service_id)]; list();
          ui.status(data.enabled ? 'Protocolo disponible en Consulta.' : 'Protocolo guardado como inactivo.');
        });
      }
      fillTemplates(); validate();
    }
    reload();
    return ui;
  }
  function openNote(env) {
    const {note, name, serviceId} = env;
    if (!note?.id || note.status !== 'signed' || note.tenant_id !== env.clinic || note.patient_id !== env.patient) return;
    const ui = panel(env,'Indicaciones y seguimiento',[name,'Nota firmada',date(note.signed_at)].filter(Boolean).join(' · '));
    if (!ui) return;
    function load() {
      ui.screen(hint('Consultando los envíos de esta nota…'));
      ui.actions.append(button('Cerrar',ui.close),button('Actualizar',load));
      return ui.run(async()=>render(await ui.rpc('note',{note_id:note.id})),
        'No pudimos consultar los envíos de esta nota. Intenta actualizar.');
    }
    async function refresh(success) {
      ui.screen(hint('Actualizando los envíos…'));
      ui.actions.append(button('Cerrar',ui.close),button('Actualizar',load));
      try {
        const data = await ui.rpc('note',{note_id:note.id}); render(data); ui.status(success);
      } catch (_) {
        if (ui.current()) {
          ui.body.replaceChildren(hint('Actualiza para comprobar el estado antes de intentar otra acción.'));
          ui.status('No pudimos actualizar el historial.',true);
        }
      }
    }
    function entry(j, canSend) {
      const block = el('section','ac-job');
      const head = el('div','ac-row ac-spread');
      const chip = el('span','ac-status',status[j.status] || 'Por revisar');
      chip.dataset.state = j.status;
      head.append(el('strong','',labels[j.kind]+' · '+j.service_name),chip); block.append(head);
      const time = date(j.sent_at || j.scheduled_for);
      const mode = j.mode === 'template' ? 'Plantilla de WhatsApp' : j.media_sent ? 'Con archivo' : '';
      if (time || mode) block.append(hint([time,mode].filter(Boolean).join(' · ')));
      if (j.reason) block.append(el('p','ac-warn',j.reason));
      if (j.status === 'unknown') block.append(hint('Verifica el chat. No se repetirá el envío automáticamente.'));
      if (j.text || j.asset || j.template_body) {
        const detail = disclosure(j.status === 'sent' ? 'Ver contenido enviado' : 'Ver contenido programado');
        if (j.mode === 'template') detail.append(el('p','ac-sample',j.template_body || 'Plantilla de WhatsApp'));
        else {
          if (j.text) detail.append(el('p','ac-sample',j.text));
          if (j.asset && (j.media_sent || j.status !== 'sent')) detail.append(hint(fileName(j.asset)));
        }
        block.append(detail);
      }
      if (canSend && j.status === 'queued') {
        block.append(button('Cancelar envío',()=>{
          if (!w.confirm('¿Cancelar este envío programado? La nota clínica seguirá intacta.')) return;
          ui.run(async()=>{ await ui.rpc('cancel',{job_id:j.id}); await refresh('Envío cancelado.'); });
        },'ac-cancel'));
      }
      if (j.answer || j.status === 'blocked' || j.status === 'unknown') {
        const reply = el('div','ac-answer');
        const review = j.answer !== 'well';
        reply.dataset.review = String(review && !j.resolved_at);
        reply.append(line(j.answer ? answers[j.answer] || 'Respuesta para revisar' : 'Revisar envío',[date(j.answered_at),
          j.resolved_at ? 'Atendido el '+date(j.resolved_at) : review ? 'Revisa la conversación en Mensajes.' : 'Respuesta del paciente'].filter(Boolean).join(' · ')));
        if (canSend && review && !j.resolved_at) reply.append(button('Marcar como atendido',()=>{
          if (!w.confirm('¿Confirmas que revisaste y atendiste este caso?')) return;
          ui.run(async()=>{ await ui.rpc('resolve',{job_id:j.id}); await refresh('Respuesta marcada como atendida.'); });
        }));
        block.append(reply);
      }
      return block;
    }
    function render(data) {
      const {jobs = [], protocols = [], can_send:canSend} = data;
      const valid = protocols.filter(p=>p.enabled !== false);
      const active = jobs.filter(j=>!retryable.has(j.status));
      const pending = kind => active.some(j=>j.kind === kind);
      ui.screen();
      const update = button('Actualizar',load);
      ui.actions.append(update,button('Cerrar',ui.close));
      if (jobs.length) {
        ui.body.append(el('h3','', 'Envíos de esta nota'));
        jobs.forEach(j=>ui.body.append(entry(j,canSend || env.isOwner)));
        if (pending('instructions') && pending('followup')) return;
      }
      if (!canSend) {
        ui.body.append(hint('Para programar se necesita un perfil profesional activo con cédula y permiso de firma. Solo puede hacerlo quien firmó la nota o el propietario autorizado.')); return;
      }
      if (!data.consent || !data.linked) {
        ui.body.append(line('WhatsApp pendiente de verificar',!data.consent
          ? 'Revisa el número y el consentimiento de WhatsApp en los datos del paciente.'
          : 'Verifica el número del paciente y vincula su conversación de WhatsApp desde Mensajes para continuar.')); return;
      }
      if (!valid.length) {
        ui.body.append(line('Sin protocolo disponible','El propietario puede habilitarlo en SMYL Asistente → Materiales → Después de la consulta. Revisa también la sucursal y el profesional.')); return;
      }
      const selected = active[0]?.service_id || data.suggested_service_id || serviceId;
      const options = valid.filter(p=>!active.length || active[0].service_id === p.service_id);
      if (!options.length) { ui.body.append(hint('El protocolo usado para esta nota ya no está disponible.')); return; }
      const service = select('Tratamiento',options.map(p=>({id:p.service_id,label:p.service_name})),
        options.some(p=>p.service_id === selected) ? selected : '','Selecciona un tratamiento');
      service.input.disabled = !!active.length;
      const choices = el('div','ac-stack'), confirm = button('Programar en WhatsApp',null,'ac-primary');
      ui.body.append(service.root,choices); ui.actions.replaceChildren(update,confirm);
      function draw() {
        choices.replaceChildren(); confirm.disabled = true; ui.status('');
        const protocol = options.find(p=>p.service_id===service.input.value);
        if (!protocol) return;
        const instructions = check('Enviar indicaciones por WhatsApp','Al programar, SMYL intentará enviarlas en los próximos minutos.','instructions');
        const text = el('textarea'); text.rows = 4; text.maxLength = 1000; text.value = protocol.instructions;
        const file = check('Incluir '+(/\.mp4$/i.test(protocol.asset) ? 'video' : 'foto'),fileName(protocol.asset),'include_media');
        file.root.hidden = !protocol.asset;
        const contents = el('div','ac-nested'); contents.append(field('Mensaje para este paciente',text),file.root);
        const follow = check('Preguntar cómo se siente en '+protocol.followup_hours+' h','El plazo empieza cuando programas el envío.','followup');
        const preview = el('div','ac-nested'); preview.append(el('p','ac-sample',followup));
        const instructionWrap = el('section','ac-job'); instructionWrap.append(instructions.root,contents);
        const followWrap = el('section','ac-job'); followWrap.append(follow.root,preview);
        if (!pending('instructions')) choices.append(instructionWrap);
        if (!pending('followup')) choices.append(followWrap);
        const fallback = el('div','ac-fallback');
        const reviewed = check('Revisé el contenido y autorizo los envíos seleccionados.',null,'confirmed');
        choices.append(fallback,reviewed.root);
        let dirty = false;
        function validate(reset) {
          if (reset) { dirty = true; reviewed.input.checked = false; }
          const guide = instructions.input.checked, ask = follow.input.checked;
          contents.hidden = !guide; preview.hidden = !ask;
          if (!guide) file.input.checked = false;
          const custom = text.value.trim() !== protocol.instructions.trim();
          fallback.hidden = reviewed.root.hidden = !(guide || ask);
          fallback.replaceChildren(hint('Si pasaron más de 24 h desde el último mensaje del paciente, solo se pueden enviar plantillas aprobadas. Las plantillas sustituyen al mensaje y al archivo.'));
          let missingBody = false;
          for (const kind of [guide && 'instructions',ask && 'followup'].filter(Boolean)) {
            const personalized = kind === 'instructions' && custom;
            if (personalized || !protocol[kind+'_template_id']) {
              fallback.append(el('p','ac-warn',labels[kind]+(personalized
                ? ' personalizadas. Fuera de las 24 h se bloqueará el envío sin sustituir tu texto.'
                : ' sin plantilla. Fuera de las 24 h se bloqueará el envío.')));
            } else {
              const body = protocol[kind+'_template_body'];
              if (!body) missingBody = true;
              fallback.append(line(labels[kind]+' · '+protocol[kind+'_template_name']));
              fallback.append(el('p','ac-sample',body || 'El propietario debe volver a confirmar esta plantilla en Materiales.'));
            }
          }
          confirm.disabled = !(guide || ask) || (guide && (!text.value.trim() || text.value.length > 1000)) || !reviewed.input.checked || missingBody;
        }
        [instructions.input,file.input,follow.input,text].forEach(control=>control.oninput=()=>validate(true));
        reviewed.input.onchange = ()=>validate(false);
        confirm.onclick = ()=>{
          validate(false);
          if (confirm.disabled) return;
          const guide = instructions.input.checked;
          const payload = {note_id:note.id,service_id:protocol.service_id,revision:protocol.revision,confirmed:true,
            instructions:guide,include_media:!!(guide && protocol.asset && file.input.checked),followup:follow.input.checked,
            text:guide ? text.value.trim() : ''};
          ui.run(async()=>{
            ui.status('Programando envíos…');
            try { await ui.rpc('enqueue',payload); }
            catch (err) { reviewed.input.checked = false; validate(false); throw err; }
            await refresh('Programación registrada. Actualiza para comprobar el envío.');
          });
        };
        update.onclick = ()=>{ if (!dirty || w.confirm('¿Actualizar y descartar esta selección sin programar?')) load(); };
        validate(false);
      }
      service.input.onchange = draw; draw();
    }
    load();
    return ui;
  }
  async function pendingReview(id) {
    if (!id || !w.sb?.rpc) return false;
    try {
      const r = await w.sb.rpc('smyl_aftercare',{p_action:'inbox',p_data:{conversation_id:id}});
      return Boolean(!r.error && r.data?.pending);
    } catch { return false; }
  }
  w.SmylAftercare = Object.freeze({mountSettings,openNote,pendingReview});
})(window);
