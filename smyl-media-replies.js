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
            requests: first ? ['foto', 'fotos', 'video', 'videos', 'ejemplo', 'ejemplos', 'cómo se ven', 'cómo quedan', 'antes y después'] : [],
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
            '<fieldset><legend>Respuesta del equipo</legend><label>Mensaje<textarea data-text rows="2" maxlength="1000"></textarea></label><div class="media-rule-select"><label>Archivo de la biblioteca<select data-assets></select></label><label class="media-rule-upload">Subir archivos<input type="file" multiple data-upload accept=".jpg,.jpeg,.png,.mp3,.m4a,.mp4,image/jpeg,image/png,audio/mpeg,audio/mp4,video/mp4"></label></div><small>JPG o PNG hasta 5 MB. Audio MP3 o M4A y video MP4 hasta 16 MB. Usa material autorizado para compartir con pacientes.</small></fieldset>' +
            '<fieldset><legend>Prueba privada</legend><div class="media-rule-test"><label>Pregunta de ejemplo<input data-example maxlength="1000" placeholder="¿Me muestran fotos de carillas?"></label><label>Canal<select data-channel></select></label><button type="button" data-test>Probar respuesta</button></div><div data-preview hidden></div></fieldset></div>' +
            '<footer><span data-status role="status"></span><div><button type="button" data-pause hidden>Pausar sugerencia</button><button type="button" data-save>Guardar borrador</button><button type="button" class="btn btn-primary" data-activate>Activar sugerencia</button></div></footer>';
        document.body.append(dialog);
        dialog.showModal();
        const el = name => dialog.querySelector('[data-' + name + ']');
        let rules = [], files = [], row, dirty = false, busy = false, operational = false, closed = false;
        const status = msg => { if (!closed) el('status').textContent = msg; };
        function currentClinic() { if (closed || !clinic || window.tenantId !== clinic || window.sb !== db || String(window.miUsuario?.id || '') !== actor)
            throw new Error('La clínica o la sesión cambió. Vuelve a abrir el editor desde la clínica actual.'); }
        function controls() {
            if (closed) return;
            dialog.querySelectorAll('input,textarea,select,button:not([data-close])').forEach(x => { x.disabled = busy || !operational; });
            if (!row)
                return;
            el('activate').disabled = busy || !operational || dirty || !row.revision || row.tested_revision !== row.revision || row.active_revision === row.revision;
            el('pause').hidden = !row.active_revision;
        }
        function clearPreview() { el('preview').hidden = true; el('preview').replaceChildren(); }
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
            el('example').value = d.topics.includes('carillas') ? '¿Me muestran fotos de carillas?' : '';
            clearPreview();
            status(note());
            controls();
        }
        function newRule(first) { return { id: crypto.randomUUID(), revision: 0, draft: template(first) }; }
        function mark() { dirty = true; clearPreview(); status(row.active_revision ? 'Cambios pendientes. La versión activa sigue disponible.' : 'Cambios pendientes de probar.'); controls(); }
        function values() {
            return { title: el('title').value.trim(), text: el('text').value.trim(), topics: list(el('topics').value),
                requests: list(el('requests').value), exclude: list(el('exclude').value), asset: el('assets').value,
                channels: [...el('channels').querySelectorAll('input:checked')].map(x => x.value) };
        }
        async function edit(action, extra = {}) {
            currentClinic();
            const data = await result(db.rpc('smyl_edit_media_rule', { p_action: action, p_id: row.id, p_revision: row.revision, ...extra }));
            currentClinic();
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
        async function save() { if (!dirty && row.revision)
            return; await edit('save', { p_draft: values() }); dirty = false; }
        function discard() { return !dirty || window.confirm('¿Descartar los cambios sin guardar?'); }
        el('close').onclick = () => { if (!busy && discard())
            dialog.close(); };
        dialog.oncancel = e => { if (busy || !discard())
            e.preventDefault(); };
        const disposeEditor = () => {
            if (closed) return;
            closed = true;
            dialog.querySelectorAll('audio,video').forEach(media => { media.pause(); media.removeAttribute('src'); media.load(); });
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
            if (e.target.matches('[data-example],[data-channel]')) {
                clearPreview();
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
        el('test').onclick = () => run(async () => {
            clearPreview();
            const message = el('example').value.trim();
            if (!message)
                throw new Error('Escribe una pregunta de prueba.');
            await save();
            const file = files.find(f => f.path === row.draft.asset);
            if (!file)
                throw new Error('Elige un archivo de la biblioteca.');
            const signed = await result(db.storage.from(bucket).createSignedUrl(file.path, 600));
            const data = await edit('test', { p_message: message, p_channel: el('channel').value });
            const panel = el('preview');
            panel.hidden = false;
            if (!data.matched) {
                panel.textContent = 'Sin sugerencia para esta pregunta y canal.';
                status('Prueba terminada.');
                return;
            }
            const p = document.createElement('p');
            p.textContent = row.draft.text;
            panel.append(p, previewElement(file.mime, signed.signedUrl, filename(file.path)));
            status('Coincide. El equipo revisará el mensaje y el archivo antes de enviarlos.');
        });
        el('activate').onclick = () => run(async () => { await edit('activate'); window.dispatchEvent(new Event('smyl:media-rules-changed')); status('Sugerencia activa en el chat.'); });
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
