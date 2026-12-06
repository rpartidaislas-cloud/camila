(function () {
    'use strict';
    const bucket = 'smyl-assistant-media';
    const types = { 'image/jpeg': 'Foto', 'image/png': 'Foto', 'audio/mpeg': 'Audio', 'audio/mp4': 'Audio', 'video/mp4': 'Video' };
    const channels = { whatsapp: 'WhatsApp', instagram: 'Instagram', messenger: 'Messenger' };
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    const galleryNames = { overview: 'Presentación general', results: 'Resultados y antes y después', procedure: 'Procedimiento', types: 'Tipos de tratamiento', care: 'Cuidados' };
    const sameGallery = (a, b) => a?.category === b?.category && a?.origin === b?.origin && a?.consent === b?.consent;
    let activeEditorClose = null;
    const list = value => [...new Set(value.split(/[,\n]/).map(x => x.trim()).filter(Boolean))];
    function filename(path) {
        const name = path.split('/').pop();
        if (name.startsWith('--', 36) && uuid.test(name.slice(0, 36))) return name.slice(38);
        return name.replace(/^[^~]+~/, '');
    }
    function option(value, title) { return new Option(title, value); }
    const automaticChannels = draft => Array.isArray(draft?.auto_channels) ? draft.auto_channels.filter(channel => Object.hasOwn(channels, channel)) : [];
    function deliveryMode(draft) {
        const automatic = automaticChannels(draft), manual = (draft?.channels || []).filter(channel => Object.hasOwn(channels, channel) && !automatic.includes(channel));
        if (!automatic.length) return 'Sugerencia al equipo · una persona revisa y envía desde el chat.';
        return 'Envío automático: ' + automatic.map(channel => channels[channel]).join(', ') + (manual.length ? '. Sugerencia al equipo: ' + manual.map(channel => channels[channel]).join(', ') + '.' : '.');
    }
    function template(first) {
        return { title: first ? 'Ejemplos de carillas' : '', topics: first ? ['carillas', 'carilla'] : [],
            requests: first ? ['foto', 'fotos', 'imagen', 'imágenes', 'video', 'videos', 'audio', 'audios', 'nota de voz', 'ejemplo', 'ejemplos', 'cómo se ven', 'cómo quedan', 'antes y después'] : [],
            exclude: first ? ['en mí', 'me quedarían', 'dolor', 'duele', 'no quiero', 'no me envíen'] : [],
            channels: Object.keys(channels), service_id: '', auto_channels: [], asset: '', text: first ? 'Te comparto un ejemplo de carillas de nuestra clínica. ¿Qué te gustaría conocer del tratamiento?' : '' };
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
        return clinic + '/' + crypto.randomUUID() + '--' + name;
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
        dialog.innerHTML = '<header><div><h2 id="media-rule-title">Respuestas con archivos</h2><p>Configura sugerencias al equipo o envíos automáticos por tratamiento y canal.</p></div><button type="button" data-close aria-label="Cerrar">×</button></header>' +
            '<div class="media-rule-body"><div class="media-rule-select"><label>Regla<select data-rules></select></label><button type="button" data-new>Nueva regla</button></div>' +
            '<fieldset><legend>Cuándo sugerir</legend><label>Nombre de la regla<input data-title maxlength="80"></label><div class="media-rule-grid"><label>Tema del mensaje<input data-topics placeholder="carillas, carilla"></label><label>Qué pide el paciente<input data-requests placeholder="fotos, ejemplos, cómo se ven"></label></div><small>Incluye una palabra o frase de cada campo. Separa las alternativas con comas.</small>' +
            '<details><summary>Excepciones y canales</summary><label>Omitir si menciona<input data-exclude placeholder="dolor, en mí"></label><div data-channels class="media-rule-channels"></div></details></fieldset>' +
            '<fieldset><legend>Respuesta y archivo</legend><label>Mensaje<textarea data-text rows="2" maxlength="1000"></textarea></label><div class="media-rule-select"><label>Archivo de la biblioteca<select data-assets></select></label><label class="media-rule-upload">Subir archivos<input type="file" multiple data-upload accept=".jpg,.jpeg,.png,.mp3,.m4a,.mp4,image/jpeg,image/png,audio/mpeg,audio/mp4,video/mp4"></label></div><small>JPG o PNG hasta 5 MB. Audio MP3 o M4A y video MP4 hasta 16 MB. Usa material autorizado para compartir con pacientes.</small><section class="media-rule-response-preview" aria-label="Vista previa de la respuesta"><div class="media-rule-preview-heading"><strong>Vista previa</strong><button type="button" data-preview-refresh>Volver a cargar</button></div><p data-response-preview-status role="status" aria-live="polite"></p><div data-response-preview></div><small>El archivo es privado. Esta vista no envía mensajes ni activa la regla.</small></section></fieldset>' +
            '<fieldset class="media-rule-automation"><legend>Cómo se comparte</legend><p data-active-mode class="media-rule-active-mode" role="status"></p><label>Tratamiento relacionado<select data-service></select></label><div class="media-rule-service-state"><small data-service-status role="status"></small><button type="button" data-services-refresh>Actualizar tratamientos</button></div><div><strong class="media-rule-auto-label" id="media-rule-auto-label">Enviar automáticamente en</strong><div data-auto-channels class="media-rule-channels" role="group" aria-labelledby="media-rule-auto-label"></div></div><small>Sin canales seleccionados, la regla funciona como sugerencia para el equipo. Cada respuesta tiene sus propios canales, incluso si comparte el archivo con otra regla.</small><p data-auto-help class="media-rule-auto-help">Solo fotos y videos de un tratamiento activo. El paciente debe pedir explícitamente una foto o un video y mencionar el tratamiento aquí o en su mensaje anterior. Si coinciden varias reglas, solo se alternan las de una misma galería y categoría. WhatsApp incluye el mensaje. Instagram y Messenger reciben solo el archivo. El mismo material se comparte automáticamente una sola vez por conversación en 24 horas.</p></fieldset>' +
            '<fieldset class="media-gallery-options"><legend>Galería por tratamiento</legend>' +
            '<label>Incluir en la galería<select data-gallery><option value="">Fuera de la galería</option></select></label>' +
            '<div data-gallery-fields hidden><label>Origen del material<select data-gallery-origin><option value="">Selecciona el origen</option><option value="educational">Contenido educativo sin pacientes identificables</option><option value="case">Caso real autorizado</option></select></label>' +
            '<label data-gallery-permission hidden><input type="checkbox" data-gallery-consent>Confirmo que la clínica conserva el consentimiento para compartir este caso en los canales seleccionados.</label>' +
            '<small>Usa una respuesta por archivo. Conserva «foto» o «video» entre las palabras que pide el paciente para que funcione el menú. Cuando pidan otro ejemplo, SMYL alternará los archivos de la misma categoría sin repetirlos en 24 horas. Si falta el formato, ofrecerá las opciones disponibles.</small></div></fieldset>' +
            '<fieldset><legend>Prueba privada</legend><details class="media-rule-context"><summary>Agregar un mensaje anterior del paciente</summary><label>Mensaje anterior (opcional)<textarea data-previous rows="2" maxlength="1000" placeholder="Quiero información de carillas"></textarea></label></details><div class="media-rule-test"><label>Solicitud actual<input data-example maxlength="1000" placeholder="¿Tienen un video?"></label><label>Canal<select data-channel></select></label><button type="button" data-test>Probar respuesta</button></div><small>Comprueba cómo respondería esta regla. Si la editas, vuelve a probar antes de activarla.</small><div data-preview role="status" aria-live="polite" hidden></div></fieldset></div>' +
            '<footer><span data-status role="status"></span><div><button type="button" data-pause hidden>Pausar regla</button><button type="button" data-save>Guardar borrador</button><button type="button" class="btn btn-primary" data-activate>Activar sugerencia</button></div></footer>';
        document.body.append(dialog);
        dialog.showModal();
        const el = name => dialog.querySelector('[data-' + name + ']');
        for (const [key, name] of Object.entries(galleryNames)) el('gallery').append(option(key, name));
        let rules = [], files = [], services = [], servicesReady = false, servicesError = '', row, dirty = false, busy = false, operational = false, closed = false;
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
            const draft = values(), automatic = draft.auto_channels.length > 0, file = files.find(file => file.path === draft.asset);
            el('auto-channels').querySelectorAll('input').forEach(check => {
                check.disabled = busy || !operational || !draft.channels.includes(check.value) || ((!servicesReady || !file || !/^(image|video)\//.test(file.mime)) && !check.checked);
            });
            el('gallery-fields').hidden = !draft.gallery;
            el('gallery-permission').hidden = draft.gallery?.origin !== 'case';
            el('preview-refresh').disabled = busy || !operational || previewLoading || !files.some(file => file.path === el('assets').value);
            el('activate').textContent = automatic ? 'Activar envío automático' : 'Activar sugerencia';
            el('activate').disabled = busy || !operational || dirty || !row.revision || row.tested_revision !== row.revision || row.active_revision === row.revision || !currentPreview() || !currentTest() || Boolean(automationError(draft));
            el('pause').hidden = !row.active_revision;
            el('active-mode').textContent = note();
        }
        function stopMedia(host) {
            host.querySelectorAll('audio,video').forEach(media => { media.pause(); media.removeAttribute('src'); media.load(); });
            host.querySelectorAll('img').forEach(image => { image.onload = null; image.onerror = null; image.removeAttribute('src'); });
        }
        function clearPreview() { testedSelection = null; stopMedia(el('preview')); el('preview').hidden = true; el('preview').replaceChildren(); }
        function selection() { return JSON.stringify({ id: row?.id, draft: values() }); }
        function sameScope() { return !closed && clinic && window.tenantId === clinic && window.sb === db && String(window.miUsuario?.id || '') === actor; }
        function currentPreview() { return Boolean(sameScope() && responsePreview?.ready && responsePreview.selection === selection() && responsePreview.expires > Date.now()); }
        function currentTest() {
            const automatic = values().auto_channels;
            return Boolean(testedSelection && testedSelection.selection === selection() && testedSelection.revision === row.revision && testedSelection.message === el('example').value.trim() && testedSelection.previous === el('previous').value.trim() && testedSelection.channel === el('channel').value && (!automatic.length || (testedSelection.autoMatched && automatic.includes(testedSelection.channel))));
        }
        function automationError(draft) {
            if (draft.gallery) {
                if (!draft.auto_channels.length) return 'Selecciona un canal automático o deja el material fuera de la galería.';
                if (!draft.gallery.origin) return 'Indica si se trata de contenido educativo o un caso real.';
                if (draft.gallery.origin === 'case' && !draft.gallery.consent) return 'Confirma que tienes la autorización para compartir este caso real.';
            }
            if (!draft.auto_channels.length) return '';
            if (!servicesReady) return 'No se pudieron comprobar los tratamientos. Actualízalos o deja la regla como sugerencia al equipo.';
            if (!uuid.test(draft.service_id) || !services.some(service => service.id === draft.service_id)) return 'Elige un tratamiento activo para habilitar el envío automático.';
            const file = files.find(file => file.path === draft.asset);
            if (!file || !/^(image|video)\//.test(file.mime)) return 'El envío automático solo admite fotos o videos. El audio puede usarse como sugerencia al equipo.';
            if (draft.gallery && !draft.requests.some(word => word.toLowerCase() === (file.mime.startsWith('image/') ? 'foto' : 'video'))) return 'Para usar el menú de galería, incluye «' + (file.mime.startsWith('image/') ? 'foto' : 'video') + '» en «Qué pide el paciente».';
            if (draft.auto_channels.some(channel => !draft.channels.includes(channel))) return 'Los canales automáticos deben estar habilitados en esta regla.';
            return '';
        }
        function updateServices(chosen) {
            el('service').replaceChildren(option('', 'Sin tratamiento'), ...services.map(service => option(service.id, service.name)));
            if (chosen && !services.some(service => service.id === chosen)) el('service').add(option(chosen, 'Tratamiento no disponible · selecciona uno activo'));
            el('service').value = chosen || '';
            el('service-status').textContent = servicesError || (services.length ? 'Se muestran los tratamientos activos de esta clínica.' : 'No hay tratamientos activos. Puedes conservar las sugerencias manuales.');
            el('service-status').dataset.kind = servicesError ? 'error' : '';
        }
        async function loadServices() {
            try {
                const loaded = await result(db.from('smyl_services').select('id,name').eq('tenant_id', clinic).eq('active', true).order('name'));
                currentClinic();
                if (!Array.isArray(loaded)) throw new Error('Catálogo no disponible.');
                services = loaded.filter(service => uuid.test(String(service.id || '')) && typeof service.name === 'string' && service.name.trim()).map(service => ({ id: service.id, name: service.name.trim() }));
                servicesReady = true; servicesError = '';
            } catch (error) {
                currentClinic(); services = []; servicesReady = false;
                servicesError = 'No se pudieron cargar los tratamientos. Las sugerencias manuales siguen disponibles.';
            }
        }
        function suggestExample() {
            if (exampleEdited) return;
            const file = files.find(file => file.path === el('assets').value), carillas = list(el('topics').value).some(topic => /^carillas?$/i.test(topic));
            const subject = services.find(service => service.id === el('service').value)?.name || (carillas ? 'carillas' : '');
            el('example').value = !file ? '' : file.mime.startsWith('video/') ? '¿Me comparten un video de ' + (subject || 'ejemplo') + '?' : file.mime.startsWith('audio/') ? (subject ? '¿Me comparten un audio sobre ' + subject + '?' : '¿Me comparten un audio informativo?') : '¿Me muestran fotos de ' + (subject || 'ejemplo') + '?';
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
        function note() {
            if (!row.active_revision) return values().auto_channels.length ? 'Borrador automático · todavía no envía archivos.' : 'Sugerencia al equipo · pendiente de activar.';
            const active = row.active_version || (row.active_revision === row.revision ? row.draft : null);
            return (active ? deliveryMode(active) : 'Hay una versión anterior activa.') + (row.active_revision !== row.revision || dirty ? ' Los cambios del borrador todavía no están activos.' : ' Regla activa.');
        }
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
            el('auto-channels').querySelectorAll('input').forEach(x => { x.checked = automaticChannels(d).includes(x.value) && d.channels.includes(x.value); });
            updateServices(typeof d.service_id === 'string' ? d.service_id : '');
            updateFiles(d.asset);
            el('gallery').value = d.gallery?.category || '';
            el('gallery-origin').value = d.gallery?.origin || '';
            el('gallery-consent').checked = d.gallery?.origin === 'case' && d.gallery.consent === true;
            el('channel').value = automaticChannels(d).find(channel => d.channels.includes(channel)) || d.channels[0] || 'whatsapp';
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
            const allowed = [...el('channels').querySelectorAll('input')].filter(input => input.checked).map(input => input.value);
            const gallery = el('gallery').value ? { category: el('gallery').value, origin: el('gallery-origin').value,
                consent: el('gallery-origin').value === 'case' && el('gallery-consent').checked === true } : null;
            return { ...(gallery ? { gallery } : {}), title: el('title').value.trim(), text: el('text').value.trim(), topics: list(el('topics').value),
                requests: list(el('requests').value), exclude: list(el('exclude').value), asset: el('assets').value,
                service_id: el('service').value, auto_channels: [...el('auto-channels').querySelectorAll('input')].filter(input => input.checked && allowed.includes(input.value)).map(input => input.value), channels: allowed };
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
            const sequence = editSequence, draft = values(), error = automationError(draft);
            if (error) throw new Error(error);
            await edit('save', { p_draft: draft });
            dirty = sequence !== editSequence;
            if (dirty) throw new Error('La respuesta cambió durante el guardado. Guarda y vuelve a probar esta versión.');
            if (!sameGallery(row.draft.gallery, draft.gallery) || (row.draft.service_id || '') !== draft.service_id || JSON.stringify(automaticChannels(row.draft).slice().sort()) !== JSON.stringify(draft.auto_channels.slice().sort())) {
                dirty = true; clearPreview();
                throw new Error('El servidor no conservó la configuración del tratamiento y los canales automáticos. No se activó el envío. Actualiza la aplicación antes de continuar.');
            }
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
            check.setAttribute('data-rule-channel', id);
            check.value = id;
            label.append(check, title);
            el('channels').append(label);
            el('channel').add(option(id, title));
            const autoLabel = document.createElement('label'), autoCheck = document.createElement('input');
            autoCheck.type = 'checkbox'; autoCheck.value = id; autoCheck.setAttribute('data-auto-channel', id);
            autoLabel.append(autoCheck, title); el('auto-channels').append(autoLabel);
        }
        dialog.oninput = e => {
            if (e.target.matches('[data-example],[data-previous],[data-channel]')) {
                if (e.target.matches('[data-example]')) exampleEdited = true;
                clearPreview();
                controls();
                return;
            }
            if (e.target.matches('[data-rule-channel]') && !e.target.checked) {
                el('auto-channels').querySelectorAll('input').forEach(check => { if (check.value === e.target.value) check.checked = false; });
            }
            if (e.target.matches('[data-service]') && !el('topics').value.trim()) {
                const service = services.find(service => service.id === el('service').value);
                if (service) el('topics').value = service.name;
            }
            if (e.target.matches('[data-gallery],[data-assets]') && el('gallery').value) {
                const file = files.find(f => f.path === el('assets').value);
                const request = file?.mime.startsWith('image/') ? 'foto' : file?.mime.startsWith('video/') ? 'video' : '';
                const words = list(el('requests').value);
                if (request && !words.some(w => w.toLowerCase() === request)) el('requests').value = [...words, request].join(', ');
            }
            if (e.target.matches('[data-assets],[data-service],[data-gallery-origin],[data-rule-channel],[data-auto-channel],[data-gallery]')) el('gallery-consent').checked = false;
            if (e.target.matches('[data-gallery],[data-gallery-origin],[data-title],[data-text],[data-topics],[data-requests],[data-exclude],[data-assets],[data-service],[type=checkbox]'))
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
                el('gallery-consent').checked = false;
                mark();
            }
            status('Archivos guardados. Elige el que acompañará esta respuesta.');
        });
        el('save').onclick = () => run(async () => { await save(); status('Borrador guardado.'); });
        el('services-refresh').onclick = () => run(async () => {
            const chosen = el('service').value;
            await loadServices(); currentClinic(); updateServices(chosen); suggestExample(); clearPreview();
            status(servicesReady ? 'Tratamientos actualizados. Vuelve a probar antes de activar.' : servicesError);
        });
        el('preview-refresh').onclick = () => { signedFiles.delete(el('assets').value); if (responsePreview) responsePreview.failed = true; return renderResponsePreview(); };
        el('test').onclick = () => run(async () => {
            clearPreview();
            const message = el('example').value.trim();
            if (!message)
                throw new Error('Escribe la solicitud actual del paciente.');
            const previous = el('previous').value.trim(), helper = window.SmylMediaContext;
            const requestText = helper?.requestText ? helper.requestText(message, previous) : (previous ? previous + '\n' + message : message);
            if (typeof requestText !== 'string' || !requestText.trim()) throw new Error('Esta solicitud no debe generar una sugerencia. Cambia la prueba para comprobar otro caso.');
            const file = files.find(f => f.path === el('assets').value && f.path.startsWith(clinic + '/'));
            if (!file)
                throw new Error('Elige un archivo de la biblioteca.');
            const draft = values(), error = automationError(draft);
            if (error) throw new Error(error);
            if (draft.auto_channels.length && !draft.auto_channels.includes(el('channel').value)) throw new Error('Prueba la solicitud en uno de los canales que elegiste para envío automático.');
            if (helper?.matchesFormat && !helper.matchesFormat(message, file.path, file.mime)) throw new Error('El archivo no corresponde al formato solicitado. Elige una foto, video o audio según lo que pide el paciente.');
            if (!currentPreview()) throw new Error('Espera a que cargue la vista previa del archivo o vuelve a cargarla antes de probar.');
            const snapshot = selection(), channel = el('channel').value;
            await save();
            if (snapshot !== selection()) throw new Error('La respuesta cambió. Vuelve a revisar y probar esta versión.');
            const data = await edit('test', { p_message: requestText, p_channel: channel });
            if (snapshot !== selection() || message !== el('example').value.trim() || previous !== el('previous').value.trim() || channel !== el('channel').value) throw new Error('La prueba cambió. Vuelve a probar la solicitud actual.');
            const panel = el('preview');
            panel.hidden = false;
            if (data.matched !== true) {
                panel.textContent = 'Sin sugerencia para esta pregunta y canal.';
                status('Prueba terminada.');
                return;
            }
            if (draft.auto_channels.length && data.auto_matched !== true) {
                panel.textContent = 'No se habilitó el envío automático en esta prueba. Pide explícitamente una foto o un video del tratamiento, en este mensaje o el anterior. Si coinciden varias reglas, no se enviará automáticamente.';
                status('El servidor no confirmó un envío automático válido. Revisa la solicitud y las reglas. Esta prueba no envió mensajes.');
                return;
            }
            testedSelection = { selection: snapshot, revision: row.revision, message, previous, channel, autoMatched: data.auto_matched === true };
            panel.textContent = draft.auto_channels.length ? 'Prueba automática correcta en ' + channels[channel] + '. No se envió ningún archivo. Revisa también los demás canales antes de usar la regla.' : 'Coincide con esta solicitud y este canal. La vista previa de arriba muestra el mensaje y el archivo que sugerirá al equipo.';
            status(row.active_revision === row.revision ? 'Prueba correcta. Esta regla ya está activa.' : draft.auto_channels.length ? 'Prueba correcta. Para activar el envío automático tendrás que confirmar el archivo, tratamiento y canales.' : 'Prueba correcta. Puedes activar la sugerencia. El equipo decide cuándo enviarla.');
        });
        el('activate').onclick = () => run(async () => {
            if (dirty || !currentTest() || row.tested_revision !== row.revision) throw new Error('Guarda y vuelve a probar esta versión antes de activar.');
            if (!currentPreview()) throw new Error('La vista previa ya no está disponible. Vuelve a cargar y revisar el archivo antes de activar.');
            const draft = values(), error = automationError(draft);
            if (error) throw new Error(error);
            let extra = {};
            if (draft.auto_channels.length) {
                const service = services.find(service => service.id === draft.service_id), snapshot = selection();
                const method = draft.gallery ? '\nGalería: ' + galleryNames[draft.gallery.category] + (draft.gallery.origin === 'case' ? ' · Caso real autorizado' : '') + '\n\nSMYL alternará este archivo con los de la misma categoría sin intervención del equipo, cuando el paciente lo solicite.'
                    : '\n\nSMYL enviará este archivo sin intervención del equipo cuando el paciente lo solicite y coincida una sola regla.';
                if (!window.confirm('¿Activar el envío automático?\n\nArchivo: ' + filename(draft.asset) + '\nTratamiento: ' + service.name + '\nCanales automáticos: ' + draft.auto_channels.map(channel => channels[channel]).join(', ') + method + ' WhatsApp incluye el mensaje. Instagram y Messenger reciben solo el archivo. Los demás canales habilitados seguirán como sugerencias. Esta confirmación no envía ningún mensaje ahora.')) return;
                currentClinic();
                if (snapshot !== selection() || !currentPreview() || !currentTest()) throw new Error('La regla o su vista previa cambió. Revisa y vuelve a probar antes de activar.');
                if (!sameGallery(row.draft.gallery, draft.gallery) || (row.draft.service_id || '') !== draft.service_id || row.draft.asset !== draft.asset || JSON.stringify(automaticChannels(row.draft).slice().sort()) !== JSON.stringify(draft.auto_channels.slice().sort())) throw new Error('La configuración guardada no coincide con la respuesta actual. Guarda y vuelve a probar antes de activar.');
                extra = { p_draft: { ...(draft.gallery ? { gallery: draft.gallery } : {}), auto_confirmed: true, service_id: row.draft.service_id, auto_channels: automaticChannels(row.draft), asset: row.draft.asset } };
            }
            await edit('activate', extra); window.dispatchEvent(new Event('smyl:media-rules-changed')); status('Regla activa. ' + deliveryMode(row.active_version || row.draft));
        });
        el('pause').onclick = () => run(async () => { await edit('pause'); window.dispatchEvent(new Event('smyl:media-rules-changed')); status('Regla pausada. No habrá sugerencias ni envíos automáticos de esta regla.'); });
        status('Cargando biblioteca…');
        await run(async () => {
            [rules, files] = await Promise.all([result(db.from('smyl_media_rules').select('*').eq('tenant_id', clinic).order('id')), readLibrary(db, clinic, currentClinic), loadServices()]);
            currentClinic();
            operational = true;
            const requestedRule = options.ruleId && rules.find(r => r.id === options.ruleId);
            const requestedAsset = options.assetPath && files.find(f => f.path === options.assetPath);
            const matchingRule = !options.newRule && requestedAsset && rules.find(r => r.draft.asset === requestedAsset.path);
            if (requestedRule || matchingRule) show(requestedRule || matchingRule);
            else if (requestedAsset) {
                const next = newRule(false);
                next.draft.asset = requestedAsset.path;
                if (requestedAsset.mime.startsWith('image/')) next.draft.requests = ['foto', 'fotos', 'imagen', 'imágenes'];
                if (requestedAsset.mime.startsWith('video/')) next.draft.requests = ['video', 'videos'];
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
        let services = [], aftercare = null, galleryFilter = '';
        host.classList.add('assistant-library');
        host.innerHTML = '<div class="assistant-library-heading"><div><h3>Material para compartir</h3><p>Configura fotos y videos para el asistente o crea sugerencias para tu equipo, también con audio.</p></div><label class="assistant-library-upload">Agregar material<input type="file" multiple data-library-upload accept=".jpg,.jpeg,.png,.mp3,.m4a,.mp4,image/jpeg,image/png,audio/mpeg,audio/mp4,video/mp4" disabled></label></div>' +
            '<div data-library-aftercare></div>' +
            '<div class="assistant-gallery-nav" data-library-galleries aria-label="Galerías por tratamiento"></div>' +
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
        function galleryRules() {
            return rules.filter(rule => rule.active_version?.gallery && !rule.active_version.private_trial && automaticChannels(rule.active_version).length && services.some(s => s.id === rule.active_version.service_id));
        }
        function renderGalleries() {
            const nav = el('galleries'), active = galleryRules(), groups = new Map();
            for (const { active_version: item } of active) {
                if (!files.some(file => file.path === item.asset)) continue;
                if (!groups.has(item.service_id)) groups.set(item.service_id, new Set());
                groups.get(item.service_id).add(item.asset);
            }
            if (!groups.has(galleryFilter)) galleryFilter = '';
            nav.replaceChildren();
            if (!groups.size) {
                nav.append(text('p', 'assistant-library-note', 'Para crear una galería, elige un archivo y configura su tratamiento y categoría en la respuesta.'));
                return;
            }
            nav.append(text('strong', '', 'Galerías por tratamiento'));
            const filters = text('div', 'assistant-gallery-filters');
            for (const service of [{ id: '', name: 'Toda la biblioteca' }, ...services.filter(s => groups.has(s.id))]) {
                const count = service.id ? groups.get(service.id).size : files.length;
                const control = text('button', '', service.name + ' · ' + count); control.type = 'button';
                control.setAttribute('aria-pressed', String(service.id === galleryFilter));
                control.onclick = () => {
                    if (busy || !ready || !current()) return;
                    galleryFilter = service.id; el('search').value = '';
                    for (const btn of filters.querySelectorAll('button')) btn.setAttribute('aria-pressed', String(btn === control));
                    renderList(); renderDetail();
                };
                filters.append(control);
            }
            nav.append(filters);
        }
        function renderList() {
            const query = el('search').value.trim().toLocaleLowerCase('es-MX');
            const active = galleryRules().map(rule => rule.active_version).filter(item => !galleryFilter || item.service_id === galleryFilter);
            const labels = path => [...new Set(active.filter(item => item.asset === path).map(item => galleryNames[item.gallery.category]))];
            const shown = files.filter(file => (!galleryFilter || labels(file.path).length) && [filename(file.path), ...labels(file.path)].join(' ').toLocaleLowerCase('es-MX').includes(query));
            if (!shown.some(file => file.path === selected)) selected = shown[0]?.path || '';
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
                const categories = labels(file.path);
                if (categories.length) info.append(text('small', 'assistant-gallery-category', categories.join(' · ')));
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
            panel.append(text('p', 'assistant-library-mode', 'Elige una respuesta para definir el tratamiento y los canales de envío automático de este archivo.'));
            const linked = uses(file.path);
            panel.append(text('h5', '', 'Respuestas que utilizan este material'));
            if (!linked.length) panel.append(text('p', 'assistant-library-note', 'Aún no está vinculado. Crea una respuesta y comprueba cuándo debe sugerirse.'));
            for (const rule of linked) {
                const row = text('div', 'assistant-library-rule');
                const info = text('div');
                const active = rule.active_version?.asset === file.path;
                const title = active ? rule.active_version?.title : rule.draft?.title;
                const state = active ? deliveryMode(rule.active_version) + (rule.revision !== rule.active_revision ? ' Con cambios en borrador.' : ' Regla activa.') : 'Borrador · sin activar para este archivo';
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
                const catalog = async () => {
                    try {
                        const data = await result(db.from('smyl_services').select('id,name,active').eq('tenant_id', clinic).eq('active', true).order('name'));
                        return data.filter(s => uuid.test(String(s.id)) && s.active !== false && typeof s.name === 'string' && s.name.trim());
                    } catch (_) { return null; }
                };
                const next = await Promise.all([readLibrary(db, clinic, guard), result(db.from('smyl_media_rules').select('*').eq('tenant_id', clinic).order('id')), catalog()]);
                guard(); if (expected !== request) return;
                [files, rules] = next; services = next[2] || [];
                const care = el('aftercare');
                if (!next[2]) {
                    aftercare?.dispose?.(); aftercare = null;
                    care.textContent = 'No se pudieron cargar los tratamientos. Actualiza la biblioteca para ver las galerías y los cuidados.';
                } else if (aftercare) aftercare.update?.({ files, rules, services });
                else {
                    care.replaceChildren();
                    aftercare = window.SmylAftercare?.mountSettings?.(care, { db, clinic, actor, current, services, files, rules, filename });
                }
                renderGalleries();
                ready = true;
                if (!files.some(file => file.path === selected)) selected = files[0]?.path || '';
                renderList(); renderDetail();
                status(files.length ? files.length + (files.length === 1 ? ' material en la biblioteca.' : ' materiales en la biblioteca.') : 'Biblioteca lista para agregar material.');
            } catch (error) {
                if (!disposed && expected === request) {
                    ready = false; cleanPreview(); el('list').replaceChildren(); el('galleries').replaceChildren();
                    aftercare?.dispose?.(); aftercare = null; el('aftercare').replaceChildren();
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
        el('search').oninput = () => { const old = selected; renderList(); if (old !== selected) renderDetail(); };
        el('refresh').onclick = refresh;
        el('upload').onchange = async () => {
            if (busy || !ready || !current()) return;
            const batch = Array.from(el('upload').files, normalizeUpload); el('upload').value = '';
            if (!batch.length) return;
            galleryFilter = ''; el('search').value = '';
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
            cleanPreview(); disposed = true; request++; aftercare?.dispose?.(); aftercare = null;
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
