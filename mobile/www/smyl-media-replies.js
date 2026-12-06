(function () {
    'use strict';
    const bucket = 'smyl-assistant-media';
    const types = { 'image/jpeg': 'Foto', 'image/png': 'Foto', 'audio/mpeg': 'Audio', 'audio/mp4': 'Audio', 'video/mp4': 'Video' };
    const channels = { whatsapp: 'WhatsApp', instagram: 'Instagram', messenger: 'Messenger' };
    let activeEditorClose = null;
    const list = value => [...new Set(value.split(/[,\n]/).map(x => x.trim()).filter(Boolean))];
    const filename = path => path.split('/').pop().replace(/^[^~]+~/, '');
    function option(value, title) { return new Option(title, value); }
    function template(first) {
        return { title: first ? 'Ejemplos de carillas' : '', topics: first ? ['carillas', 'carilla'] : [],
            requests: first ? ['foto', 'fotos', 'imagen', 'imágenes', 'video', 'videos', 'audio', 'audios', 'nota de voz', 'ejemplo', 'ejemplos', 'cómo se ven', 'cómo quedan', 'antes y después'] : [],
            exclude: first ? ['en mí', 'me quedarían', 'dolor', 'duele', 'no quiero', 'no me envíen'] : [],
            channels: Object.keys(channels), asset: '', text: first ? 'Te comparto un ejemplo de carillas de nuestra clínica. ¿Qué te gustaría conocer del tratamiento?' : '' };
    }
    async function result(promise) {
        const { data, error } = await promise;
        if (error) {
            const message = ['PGRST205', 'PGRST202', '42P01', '42883'].includes(error.code) || /bucket not found/i.test(error.message || '')
                ? 'Esta biblioteca todavía no está habilitada. El administrador debe completar su configuración.'
                : error.code === '42501'
                    ? 'Tu cuenta no tiene permiso para completar esta acción en la biblioteca.'
                    : error.message;
            throw new Error(message || 'No se pudo completar la acción. Intenta de nuevo.');
        }
        return data;
    }
    function normalizeUpload(file) {
        const aliases = { 'audio/x-m4a': 'audio/mp4', 'image/jpg': 'image/jpeg', 'audio/mp3': 'audio/mpeg' };
        const byExtension = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'video/mp4' };
        const type = aliases[file.type] || file.type || byExtension[file.name.split('.').pop().toLowerCase()];
        return type && type !== file.type ? new File([file], file.name, { type }) : file;
    }
    function validateUpload(file) {
        if (!types[file.type] || !file.size || file.size > (file.type.startsWith('image/') ? 5 : 16) * 1048576)
            throw new Error('Revisa el formato y el tamaño de ' + file.name + '.');
    }
    function uploadPath(clinic, file) {
        const name = file.name.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-zA-Z0-9._-]/g, '-').slice(-120) || 'archivo';
        return clinic + '/' + crypto.randomUUID() + '~' + name;
    }
    async function readLibrary(db, clinic, guard = () => {}) {
        const entries = [], store = db.storage.from(bucket);
        for (let offset = 0;; offset += 100) {
            guard();
            const page = await result(store.list(clinic, { limit: 100, offset, sortBy: { column: 'name', order: 'asc' } }));
            guard();
            entries.push(...page.filter(x => types[x.metadata?.mimetype] && x.name && !x.name.includes('/'))
                .map(x => ({ path: clinic + '/' + x.name, mime: x.metadata.mimetype, size: Number(x.metadata.size) || 0, createdAt: x.created_at || '' })));
            if (page.length < 100)
                break;
        }
        return entries.sort((a, b) => filename(a.path).localeCompare(filename(b.path), 'es'));
    }
    function previewElement(mime, url, label) {
        const tag = mime.startsWith('image/') ? 'img' : mime.startsWith('audio/') ? 'audio' : 'video';
        const el = document.createElement(tag);
        if (tag === 'img')
            el.alt = label;
        else {
            el.controls = true;
            el.preload = 'metadata';
            el.setAttribute('aria-label', label);
            if (tag === 'video')
                el.playsInline = true;
        }
        el.src = url;
        return el;
    }
    async function openEditor(options = {}) {
        if (document.querySelector('.media-rule-dialog'))
            return;
        const db = window.sb, clinic = window.tenantId, actor = String(window.miUsuario?.id || '');
        const dialog = document.createElement('dialog');
        dialog.className = 'media-rule-dialog';
        dialog.setAttribute('aria-labelledby', 'media-rule-title');
        dialog.innerHTML = '<header><div><h2 id="media-rule-title">Respuestas con archivos</h2><p>Prepara el material que tu equipo podrá compartir desde el chat.</p></div><button type="button" data-close aria-label="Cerrar">×</button></header>' +
            '<div class="media-rule-body"><div class="media-rule-select"><label>Regla<select data-rules></select></label><button type="button" data-new>Nueva regla</button></div>' +
            '<fieldset><legend>Cuándo sugerir</legend><label>Nombre de la regla<input data-title maxlength="80"></label><div class="media-rule-grid"><label>Tema del mensaje<input data-topics placeholder="carillas, carilla"></label><label>Qué pide el paciente<input data-requests placeholder="fotos, ejemplos, cómo se ven"></label></div><small>Incluye una palabra o frase de cada campo. Separa las alternativas con comas.</small>' +
            '<details><summary>Excepciones y canales</summary><label>Omitir si menciona<input data-exclude placeholder="dolor, en mí"></label><div data-channels class="media-rule-channels"></div></details></fieldset>' +
            '<fieldset><legend>Respuesta del equipo</legend><label>Mensaje<textarea data-text rows="2" maxlength="1000"></textarea></label><div class="media-rule-select"><label>Archivo de la biblioteca<select data-assets></select></label><label class="media-rule-upload">Subir archivos<input type="file" multiple data-upload accept=".jpg,.jpeg,.png,.mp3,.m4a,.mp4,image/jpeg,image/png,audio/mpeg,audio/mp4,video/mp4"></label></div><small>JPG o PNG hasta 5 MB. Audio MP3 o M4A y video MP4 hasta 16 MB. Usa material autorizado para compartir con pacientes.</small><section class="media-rule-response-preview" aria-label="Vista previa de la respuesta"><div class="media-rule-preview-heading"><strong>Vista previa</strong><button type="button" data-preview-refresh>Volver a cargar</button></div><p data-response-preview-status role="status" aria-live="polite"></p><div data-response-preview></div><small>El archivo es privado. Esta vista no envía mensajes ni activa la sugerencia.</small></section></fieldset>' +
            '<fieldset><legend>Prueba privada</legend><details class="media-rule-context"><summary>Agregar un mensaje anterior del paciente</summary><label>Mensaje anterior (opcional)<textarea data-previous rows="2" maxlength="1000" placeholder="Quiero información de carillas"></textarea></label></details><div class="media-rule-test"><label>Solicitud actual<input data-example maxlength="1000" placeholder="¿Tienen un video?"></label><label>Canal<select data-channel></select></label><button type="button" data-test>Probar respuesta</button></div><small>Comprueba cuándo aparecería la sugerencia. Si editas la regla, vuelve a probar antes de activarla.</small><div data-preview role="status" aria-live="polite" hidden></div></fieldset></div>' +
            '<footer><span data-status role="status"></span><div><button type="button" data-pause hidden>Pausar sugerencia</button><button type="button" data-save>Guardar borrador</button><button type="button" class="btn btn-primary" data-activate>Activar sugerencia</button></div></footer>';
        document.body.append(dialog);
        dialog.showModal();
        const el = name => dialog.querySelector('[data-' + name + ']');
        let rules = [], files = [], row, dirty = false, busy = false, operational = false, closed = false;
        let previewRequest = 0, responsePreview = null, testedSelection = null, editSequence = 0, ruleSelection = 0, previewLoading = false, exampleEdited = false;
        const signedFiles = new Map();
        const status = msg => { if (!closed) el('status').textContent = msg; };
        function currentClinic() { if (closed || !clinic || window.tenantId !== clinic || window.sb !== db || String(window.miUsuario?.id || '') !== actor) {
            disposeEditor();
            throw new Error('La clínica o la sesión cambió. Vuelve a abrir el editor desde la clínica actual.');
        } }
        function controls() {
            if (closed) return;
            dialog.querySelectorAll('input,textarea,select,button:not([data-close])').forEach(x => { x.disabled = busy || !operational; });
            if (!row)
                return;
            el('preview-refresh').disabled = busy || !operational || previewLoading || !files.some(file => file.path === el('assets').value);
            el('activate').disabled = busy || !operational || dirty || !row.revision || row.tested_revision !== row.revision || row.active_revision === row.revision || !currentPreview() || !currentTest();
            el('pause').hidden = !row.active_revision;
        }
        function stopMedia(host) {
            host.querySelectorAll('audio,video').forEach(media => { media.pause(); media.removeAttribute('src'); media.load(); });
            host.querySelectorAll('img').forEach(image => { image.onload = null; image.onerror = null; image.removeAttribute('src'); });
        }
        function clearPreview() { testedSelection = null; stopMedia(el('preview')); el('preview').hidden = true; el('preview').replaceChildren(); }
        function selection() { return JSON.stringify({ id: row?.id, draft: values() }); }
        function sameScope() { return !closed && clinic && window.tenantId === clinic && window.sb === db && String(window.miUsuario?.id || '') === actor; }
        function currentPreview() { return Boolean(sameScope() && responsePreview?.ready && responsePreview.selection === selection() && responsePreview.expires > Date.now()); }
        function currentTest() { return Boolean(testedSelection && testedSelection.selection === selection() && testedSelection.revision === row.revision && testedSelection.message === el('example').value.trim() && testedSelection.previous === el('previous').value.trim() && testedSelection.channel === el('channel').value); }
        function suggestExample() {
            if (exampleEdited) return;
            const file = files.find(file => file.path === el('assets').value), carillas = list(el('topics').value).some(topic => /^carillas?$/i.test(topic));
            el('example').value = !file ? '' : file.mime.startsWith('video/') ? (carillas ? '¿Me comparten un video de carillas?' : '¿Me comparten un video de ejemplo?') : file.mime.startsWith('audio/') ? (carillas ? '¿Me comparten un audio sobre carillas?' : '¿Me comparten un audio informativo?') : (carillas ? '¿Me muestran fotos de carillas?' : '¿Me muestran fotos de ejemplo?');
        }
        async function signedFile(file) {
            const cached = signedFiles.get(file.path);
            if (cached && cached.expires > Date.now() + 10000) return cached.promise;
            const expires = Date.now() + 590000;
            const promise = result(db.storage.from(bucket).createSignedUrl(file.path, 600)).then(signed => {
                currentClinic();
                if (!signed || typeof signed.signedUrl !== 'string' || !/^https:\/\//i.test(signed.signedUrl)) throw new Error('No se pudo abrir el archivo privado. Vuelve a cargar la vista previa.');
                return { url: signed.signedUrl, expires };
            });
            signedFiles.set(file.path, { promise, expires });
            try { return await promise; } catch (error) { if (signedFiles.get(file.path)?.promise === promise) signedFiles.delete(file.path); throw error; }
        }
        async function renderResponsePreview() {
            const snapshot = selection(), host = el('response-preview'), notice = el('response-preview-status');
            const file = files.find(f => f.path === el('assets').value && f.path.startsWith(clinic + '/'));
            const previous = responsePreview;
            if (sameScope() && file && previous?.path === file.path && !previous.failed && previous.expires > Date.now() && previous.media === host.querySelector('img,video,audio')) {
                previous.selection = snapshot;
                host.querySelector('.media-rule-preview-text').textContent = el('text').value.trim() || 'Escribe el mensaje que acompañará al archivo.';
                controls(); return;
            }
            const request = ++previewRequest;
            responsePreview = null; previewLoading = Boolean(file);
            stopMedia(host); host.replaceChildren(); controls();
            const text = document.createElement('p'); text.className = 'media-rule-preview-text'; text.textContent = el('text').value.trim() || 'Escribe el mensaje que acompañará al archivo.'; host.append(text);
            if (!file) { notice.textContent = 'Selecciona un archivo para revisarlo aquí.'; return; }
            notice.textContent = 'Abriendo ' + filename(file.path) + '…'; notice.dataset.kind = '';
            try {
                currentClinic();
                const signed = await signedFile(file);
                currentClinic();
                if (request !== previewRequest || snapshot !== selection()) return;
                const candidate = { path: file.path, selection: snapshot, expires: signed.expires, ready: false, failed: false };
                responsePreview = candidate;
                const media = previewElement(file.mime, signed.url, filename(file.path));
                candidate.media = media;
                const loaded = () => {
                    if (!sameScope()) { disposeEditor(); return; }
                    if (request !== previewRequest || responsePreview !== candidate || candidate.selection !== selection()) return;
                    candidate.ready = true; notice.textContent = filename(file.path) + ' · Revisa el archivo y el mensaje antes de probar.'; notice.dataset.kind = ''; controls();
                };
                media.onload = file.mime.startsWith('image/') ? loaded : null;
                media.onloadedmetadata = file.mime.startsWith('image/') ? null : loaded;
                media.onerror = () => {
                    if (!sameScope() || request !== previewRequest || responsePreview !== candidate) return;
                    candidate.ready = false; candidate.failed = true; notice.textContent = 'No se pudo cargar el archivo. Vuelve a cargar la vista previa antes de activar.'; notice.dataset.kind = 'error'; signedFiles.delete(file.path); controls();
                };
                host.append(media);
                if (file.mime.startsWith('image/') && media.complete && media.naturalWidth > 0) loaded();
                else if (!file.mime.startsWith('image/') && media.readyState >= 1) loaded();
            } catch (error) {
                if (request !== previewRequest || !sameScope()) return;
                notice.textContent = error.message || 'No se pudo abrir el archivo privado. Vuelve a cargar la vista previa.'; notice.dataset.kind = 'error'; controls();
            } finally {
                if (!closed && request === previewRequest) { previewLoading = false; controls(); }
            }
        }
        function note() { return row.active_revision ? (row.active_revision === row.revision ? 'Sugerencia activa.' : 'La versión anterior sigue activa.') : 'Modo sugerencia · pendiente de activar'; }
        async function run(fn) {
            if (busy || closed)
                return;
            busy = true;
            controls();
            try {
                currentClinic();
                await fn();
            }
            catch (err) {
                status(err.message || 'No se pudo completar la acción. Intenta de nuevo.');
            }
            finally {
                busy = false;
                controls();
            }
        }
        function updateFiles(chosen) {
            el('assets').replaceChildren(option('', 'Selecciona un archivo'), ...files.map(f => option(f.path, (types[f.mime] || 'Archivo') + ' · ' + filename(f.path))));
            el('assets').value = chosen || '';
        }
        function show(next) {
            ++ruleSelection;
            row = next;
            dirty = false;
            const d = row.draft;
            el('rules').replaceChildren(...rules.map(r => option(r.id, r.draft.title + (r.active_revision ? ' · activa' : ''))));
            if (!rules.some(r => r.id === row.id))
                el('rules').add(option(row.id, d.title || 'Nueva regla'));
            el('rules').value = row.id;
            for (const key of ['title', 'text', 'topics', 'requests', 'exclude'])
                el(key).value = Array.isArray(d[key]) ? d[key].join(', ') : d[key];
            el('channels').querySelectorAll('input').forEach(x => { x.checked = d.channels.includes(x.value); });
            updateFiles(d.asset);
            el('channel').value = d.channels[0] || 'whatsapp';
            exampleEdited = false; suggestExample();
            el('previous').value = '';
            clearPreview();
            status(note());
            controls();
            renderResponsePreview();
        }
        function newRule(first) { return { id: crypto.randomUUID(), revision: 0, draft: template(first) }; }
        function mark() { dirty = true; ++editSequence; suggestExample(); clearPreview(); status(row.active_revision ? 'Cambios pendientes. La versión activa sigue disponible. Guarda y vuelve a probar.' : 'Cambios pendientes. Guarda y prueba esta respuesta antes de activar.'); controls(); renderResponsePreview(); }
        function values() {
            return { title: el('title').value.trim(), text: el('text').value.trim(), topics: list(el('topics').value),
                requests: list(el('requests').value), exclude: list(el('exclude').value), asset: el('assets').value,
                channels: [...el('channels').querySelectorAll('input:checked')].map(x => x.value) };
        }
        async function edit(action, extra = {}) {
            currentClinic();
            const selected = ruleSelection, id = row.id;
            const data = await result(db.rpc('smyl_edit_media_rule', { p_action: action, p_id: row.id, p_revision: row.revision, ...extra }));
            currentClinic();
            if (selected !== ruleSelection || row.id !== id) throw new Error('La regla seleccionada cambió. Revisa la respuesta actual antes de continuar.');
            row = data.rule;
            const idx = rules.findIndex(r => r.id === row.id);
            if (idx < 0)
                rules.push(row);
            else
                rules[idx] = row;
            let opt = [...el('rules').options].find(o => o.value === row.id);
            if (opt)
                opt.textContent = row.draft.title + (row.active_revision ? ' · activa' : '');
            return data;
        }
        async function save() {
            if (!dirty && row.revision) return;
            const sequence = editSequence;
            await edit('save', { p_draft: values() });
            dirty = sequence !== editSequence;
            if (dirty) throw new Error('La respuesta cambió durante el guardado. Guarda y vuelve a probar esta versión.');
        }
        function discard() { return !dirty || window.confirm('¿Descartar los cambios sin guardar?'); }
        el('close').onclick = () => { if (!busy && discard())
            dialog.close(); };
        dialog.oncancel = e => { if (busy || !discard())
            e.preventDefault(); };
        const disposeEditor = () => {
            if (closed) return;
            closed = true;
            ++previewRequest; responsePreview = null; testedSelection = null; signedFiles.clear();
            stopMedia(dialog);
            dialog.close(); dialog.remove();
            if (activeEditorClose === disposeEditor) activeEditorClose = null;
            window.dispatchEvent(new Event('smyl:assistant-library-changed'));
        };
        activeEditorClose = disposeEditor;
        dialog.onclose = disposeEditor;
        for (const [id, title] of Object.entries(channels)) {
            const label = document.createElement('label'), check = document.createElement('input');
            check.type = 'checkbox';
            check.value = id;
            label.append(check, title);
            el('channels').append(label);
            el('channel').add(option(id, title));
        }
        dialog.oninput = e => {
            if (e.target.matches('[data-example],[data-previous],[data-channel]')) {
                if (e.target.matches('[data-example]')) exampleEdited = true;
                clearPreview();
                controls();
                return;
            }
            if (e.target.matches('[data-title],[data-text],[data-topics],[data-requests],[data-exclude],[data-assets],[type=checkbox]'))
                mark();
        };
        el('rules').onchange = () => { const next = rules.find(r => r.id === el('rules').value); if (next && discard())
            show(next);
        else
            el('rules').value = row.id; };
        el('new').onclick = () => { if (discard()) {
            show(newRule(false));
            el('title').focus();
        } };
        el('upload').onchange = () => run(async () => {
            const input = el('upload'), batch = Array.from(input.files, normalizeUpload);
            input.value = '';
            batch.forEach(validateUpload);
            for (const f of batch) {
                currentClinic();
                status('Subiendo ' + f.name + '…');
                const path = uploadPath(clinic, f);
                await result(db.storage.from(bucket).upload(path, f, { contentType: f.type, upsert: false }));
                files.push({ path, mime: f.type });
                updateFiles(path);
                mark();
            }
            status('Archivos guardados. Elige el que acompañará esta respuesta.');
        });
        el('save').onclick = () => run(async () => { await save(); status('Borrador guardado.'); });
        el('preview-refresh').onclick = () => { signedFiles.delete(el('assets').value); if (responsePreview) responsePreview.failed = true; return renderResponsePreview(); };
        el('test').onclick = () => run(async () => {
            clearPreview();
            const message = el('example').value.trim();
            if (!message)
                throw new Error('Escribe la solicitud actual del paciente.');
            const previous = el('previous').value.trim(), helper = window.SmylMediaContext;
            const requestText = helper?.requestText ? helper.requestText(message, previous) : message;
            if (typeof requestText !== 'string' || !requestText.trim()) throw new Error('Esta solicitud no debe generar una sugerencia. Cambia la prueba para comprobar otro caso.');
            const file = files.find(f => f.path === el('assets').value && f.path.startsWith(clinic + '/'));
            if (!file)
                throw new Error('Elige un archivo de la biblioteca.');
            if (helper?.matchesFormat && !helper.matchesFormat(message, file.path, file.mime)) throw new Error('El archivo no corresponde al formato solicitado. Elige una foto, video o audio según lo que pide el paciente.');
            if (!currentPreview()) throw new Error('Espera a que cargue la vista previa del archivo o vuelve a cargarla antes de probar.');
            const snapshot = selection(), channel = el('channel').value;
            await save();
            if (snapshot !== selection()) throw new Error('La respuesta cambió. Vuelve a revisar y probar esta versión.');
            const data = await edit('test', { p_message: requestText, p_channel: channel });
            if (snapshot !== selection() || message !== el('example').value.trim() || previous !== el('previous').value.trim() || channel !== el('channel').value) throw new Error('La prueba cambió. Vuelve a probar la solicitud actual.');
            const panel = el('preview');
            panel.hidden = false;
            if (!data.matched) {
                panel.textContent = 'Sin sugerencia para esta pregunta y canal.';
                status('Prueba terminada.');
                return;
            }
            testedSelection = { selection: snapshot, revision: row.revision, message, previous, channel };
            panel.textContent = 'Coincide con esta solicitud y este canal. La vista previa de arriba muestra el mensaje y el archivo que sugerirá al equipo.';
            status(row.active_revision === row.revision ? 'Prueba correcta. Esta sugerencia ya está activa.' : 'Prueba correcta. Puedes activar la sugerencia. El equipo decide cuándo enviarla.');
        });
        el('activate').onclick = () => run(async () => {
            if (dirty || !currentTest() || row.tested_revision !== row.revision) throw new Error('Guarda y vuelve a probar esta versión antes de activar.');
            if (!currentPreview()) throw new Error('La vista previa ya no está disponible. Vuelve a cargar y revisar el archivo antes de activar.');
            await edit('activate'); window.dispatchEvent(new Event('smyl:media-rules-changed')); status('Sugerencia activa en el chat. El equipo revisa y envía cada respuesta.');
        });
        el('pause').onclick = () => run(async () => { await edit('pause'); window.dispatchEvent(new Event('smyl:media-rules-changed')); status('Sugerencia pausada.'); });
        status('Cargando biblioteca…');
        await run(async () => {
            [rules, files] = await Promise.all([result(db.from('smyl_media_rules').select('*').eq('tenant_id', clinic).order('id')), readLibrary(db, clinic, currentClinic)]);
            currentClinic();
            operational = true;
            const requestedRule = options.ruleId && rules.find(r => r.id === options.ruleId);
            const requestedAsset = options.assetPath && files.find(f => f.path === options.assetPath);
            const matchingRule = !options.newRule && requestedAsset && rules.find(r => r.draft.asset === requestedAsset.path);
            if (requestedRule || matchingRule) show(requestedRule || matchingRule);
            else if (requestedAsset) {
                const next = newRule(false);
                next.draft.asset = requestedAsset.path;
                next.draft.title = filename(requestedAsset.path).replace(/\.[^.]+$/, '').slice(0, 80);
                show(next);
                mark();
                status('Archivo seleccionado. Define cuándo sugerirlo y el mensaje que lo acompañará; después prueba la respuesta.');
            } else show(rules[0] || newRule(true));
        });
    }
    function mountLibrary(host) {
        if (!host) return { refresh: async () => {}, dispose() {} };
        const db = window.sb, clinic = window.tenantId, actor = String(window.miUsuario?.id || '');
        let disposed = false, busy = false, refreshQueued = false, ready = false, request = 0, previewRequest = 0, selected = '', files = [], rules = [];
        host.classList.add('assistant-library');
        host.innerHTML = '<div class="assistant-library-heading"><div><h3>Material para compartir</h3><p>Fotos, videos y audios autorizados para las respuestas de tu equipo.</p></div><label class="assistant-library-upload">Agregar material<input type="file" multiple data-library-upload accept=".jpg,.jpeg,.png,.mp3,.m4a,.mp4,image/jpeg,image/png,audio/mpeg,audio/mp4,video/mp4" disabled></label></div>' +
            '<div class="assistant-library-tools"><label>Buscar material<input type="search" data-library-search placeholder="Nombre del archivo" disabled></label><button type="button" data-library-refresh>Actualizar</button></div>' +
            '<p class="assistant-library-status" data-library-status role="status" aria-live="polite">Cargando biblioteca privada…</p>' +
            '<div class="assistant-library-layout"><div><div class="assistant-library-list" data-library-list role="group" aria-label="Archivos de la clínica"></div><p class="assistant-library-note">JPG o PNG hasta 5 MB. MP4, MP3 o M4A hasta 16 MB. Subir un archivo no activa su envío.</p></div><aside class="assistant-library-detail" data-library-detail aria-label="Material seleccionado"><p>Selecciona un material para verlo y consultar sus respuestas.</p></aside></div>' +
            '<p class="assistant-library-note">Esta biblioteca es para material comercial y educativo autorizado. Las fotografías y documentos privados de pacientes permanecen en el expediente.</p>';
        const el = name => host.querySelector('[data-library-' + name + ']');
        const current = () => !disposed && window.tenantId === clinic && window.sb === db && String(window.miUsuario?.id || '') === actor;
        function guard() { if (!current()) throw new Error('La clínica cambió. Abre de nuevo Materiales para continuar.'); }
        function text(tag, className, value) {
            const item = document.createElement(tag);
            if (className) item.className = className;
            if (value !== undefined) item.textContent = value;
            return item;
        }
        function status(message, kind = '') { if (!disposed) { el('status').textContent = message; el('status').dataset.kind = kind; } }
        function controls() {
            el('upload').disabled = busy || !ready || !current();
            el('search').disabled = !ready || !current();
            el('refresh').disabled = busy || !current();
        }
        async function owner() {
            guard();
            if (!db?.auth?.getUser) throw new Error('No pudimos comprobar tu permiso para administrar materiales.');
            const auth = await db.auth.getUser();
            guard();
            if (auth.error || auth.data?.user?.id !== clinic)
                throw new Error('Solo el propietario puede administrar esta biblioteca. El equipo puede preparar las sugerencias activas desde el chat.');
        }
        function uses(path) {
            return rules.filter(rule => rule.draft?.asset === path || rule.active_version?.asset === path);
        }
        function cleanPreview() {
            ++previewRequest;
            el('detail').querySelectorAll('video,audio').forEach(media => { media.pause(); media.removeAttribute('src'); media.load(); });
            el('detail').replaceChildren();
        }
        function bytes(size) { return size ? new Intl.NumberFormat('es-MX', { maximumFractionDigits: 1 }).format(size / 1048576) + ' MB' : ''; }
        function renderList() {
            const query = el('search').value.trim().toLocaleLowerCase('es-MX');
            const shown = files.filter(file => filename(file.path).toLocaleLowerCase('es-MX').includes(query));
            const container = el('list'); container.replaceChildren();
            if (!shown.length) {
                container.append(text('p', 'assistant-library-empty', query ? 'No hay materiales con ese nombre.' : 'Todavía no hay materiales. Agrega un archivo para vincularlo a una respuesta.'));
                return;
            }
            for (const file of shown) {
                const button = text('button', 'assistant-library-item'); button.type = 'button';
                button.setAttribute('aria-pressed', String(file.path === selected));
                const kind = text('span', 'assistant-library-filetype', types[file.mime]);
                const info = text('span', 'assistant-library-fileinfo');
                info.append(text('strong', '', filename(file.path)), text('small', '', [file.mime.split('/')[1].toUpperCase(), bytes(file.size)].filter(Boolean).join(' · ')));
                const count = uses(file.path).length;
                info.append(text('small', 'assistant-library-usage', count ? count + (count === 1 ? ' respuesta vinculada' : ' respuestas vinculadas') : 'Sin respuesta vinculada'));
                button.append(kind, info);
                button.onclick = () => { if (!busy && current()) { selected = file.path; renderList(); renderDetail(); } };
                container.append(button);
            }
        }
        function openRule(options) {
            if (busy || !ready || !current()) return;
            openEditor(options).catch(error => { if (current()) status(error.message, 'error'); });
        }
        function renderDetail() {
            cleanPreview();
            const file = files.find(item => item.path === selected), panel = el('detail');
            if (!file) { panel.append(text('p', 'assistant-library-empty', 'Selecciona un material para verlo y consultar sus respuestas.')); return; }
            panel.append(text('span', 'assistant-library-eyebrow', types[file.mime]), text('h4', '', filename(file.path)));
            const preview = text('div', 'assistant-library-preview');
            const view = text('button', '', file.mime.startsWith('image/') ? 'Ver imagen' : file.mime.startsWith('video/') ? 'Reproducir video' : 'Escuchar audio'); view.type = 'button';
            preview.append(view); panel.append(preview);
            view.onclick = async () => {
                if (busy || !ready || !current()) return;
                const expected = ++previewRequest; view.disabled = true;
                try {
                    await owner();
                    const signed = await result(db.storage.from(bucket).createSignedUrl(file.path, 600));
                    if (!current() || expected !== previewRequest || selected !== file.path) return;
                    if (!signed?.signedUrl) throw new Error('No se pudo abrir este archivo.');
                    preview.replaceChildren(previewElement(file.mime, signed.signedUrl, filename(file.path)));
                } catch (error) { if (current() && expected === previewRequest) { view.disabled = false; status(error.message || 'No se pudo abrir este archivo. Intenta nuevamente.', 'error'); } }
            };
            panel.append(text('p', 'assistant-library-mode', 'Sugerencia al equipo · una persona revisa y envía desde el chat.'));
            const linked = uses(file.path);
            panel.append(text('h5', '', 'Respuestas que utilizan este material'));
            if (!linked.length) panel.append(text('p', 'assistant-library-note', 'Aún no está vinculado. Crea una respuesta y comprueba cuándo debe sugerirse.'));
            for (const rule of linked) {
                const row = text('div', 'assistant-library-rule');
                const info = text('div');
                const active = rule.active_version?.asset === file.path;
                const title = active ? rule.active_version?.title : rule.draft?.title;
                const state = active ? 'Sugerencia activa en el chat' + (rule.revision !== rule.active_revision ? ' · con cambios en borrador' : '') : 'Borrador · sin activar para este archivo';
                info.append(text('strong', '', title || 'Respuesta'), text('small', '', state));
                const edit = text('button', '', 'Revisar y probar'); edit.type = 'button'; edit.onclick = () => openRule({ ruleId: rule.id });
                row.append(info, edit); panel.append(row);
            }
            const create = text('button', 'assistant-library-create', 'Crear respuesta con este archivo'); create.type = 'button'; create.onclick = () => openRule({ assetPath: file.path, newRule: true });
            panel.append(create);
        }
        async function refresh() {
            if (disposed || busy) return;
            busy = true; controls(); const expected = ++request;
            try {
                await owner();
                const next = await Promise.all([readLibrary(db, clinic, guard), result(db.from('smyl_media_rules').select('*').eq('tenant_id', clinic).order('id'))]);
                guard(); if (expected !== request) return;
                [files, rules] = next;
                ready = true;
                if (!files.some(file => file.path === selected)) selected = files[0]?.path || '';
                renderList(); renderDetail();
                status(files.length ? files.length + (files.length === 1 ? ' material en la biblioteca.' : ' materiales en la biblioteca.') : 'Biblioteca lista para agregar material.');
            } catch (error) {
                if (!disposed && expected === request) {
                    ready = false; cleanPreview(); el('list').replaceChildren();
                    status(error.message || 'No se pudo cargar la biblioteca. Intenta actualizar.', 'error');
                }
            } finally {
                busy = false;
                if (!disposed) {
                    controls();
                    if (refreshQueued && current()) { refreshQueued = false; refresh(); }
                }
            }
        }
        el('search').oninput = renderList;
        el('refresh').onclick = refresh;
        el('upload').onchange = async () => {
            if (busy || !ready || !current()) return;
            const batch = Array.from(el('upload').files, normalizeUpload); el('upload').value = '';
            if (!batch.length) return;
            busy = true; controls(); let saved = 0, failure = '';
            try {
                await owner(); batch.forEach(validateUpload);
                for (const file of batch) {
                    guard(); status('Subiendo ' + file.name + '…');
                    const path = uploadPath(clinic, file);
                    await result(db.storage.from(bucket).upload(path, file, { contentType: file.type, upsert: false }));
                    guard(); saved++; selected = path;
                }
            } catch (error) { failure = error.message || 'No se pudo completar la carga.'; }
            finally {
                busy = false;
                if (current()) {
                    await refresh();
                    if (failure) status((saved ? saved + (saved === 1 ? ' archivo guardado. ' : ' archivos guardados. ') : '') + failure, 'error');
                    else if (ready) status('Material guardado. Crea o vincula una respuesta para probarlo antes de usarlo en el chat.');
                } else if (!disposed) { ready = false; cleanPreview(); el('list').replaceChildren(); controls(); status('La clínica cambió. Abre de nuevo Materiales para continuar.', 'error'); }
            }
        };
        const onChange = () => { if (current()) { if (busy) refreshQueued = true; else refresh(); } };
        window.addEventListener('smyl:media-rules-changed', onChange);
        window.addEventListener('smyl:assistant-library-changed', onChange);
        const api = { refresh, dispose() {
            if (disposed) return;
            cleanPreview(); disposed = true; request++;
            window.removeEventListener('smyl:media-rules-changed', onChange);
            window.removeEventListener('smyl:assistant-library-changed', onChange);
            host.replaceChildren();
        } };
        refresh();
        return api;
    }
    function closeEditor() { if (activeEditorClose) activeEditorClose(); }
    window.SmylMediaReplies = { openEditor, closeEditor, mountLibrary, bucket, filename };
})();
