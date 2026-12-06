/* Central information architecture for the professional workspace. */
(function () {
  'use strict';

  var ICONS = {
    home: '<path d="M3 11.5 12 4l9 7.5"/><path d="M5.5 10.5V20h13v-9.5"/><path d="M9.5 20v-6h5v6"/>',
    patients: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/><path d="m9 15 2 2 4-4"/>',
    messages: '<path d="M21 15a4 4 0 0 1-4 4H8l-5 3 1.5-5A7 7 0 0 1 3 13V8a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z"/><path d="M8 9h8M8 13h5"/>',
    alerts: '<path d="M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/>',
    inventory: '<path d="m21 8-9 5-9-5 9-5 9 5Z"/><path d="m3 8 9 5 9-5v8l-9 5-9-5Z"/><path d="M12 13v8"/>',
    cash: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M7 9h10M7 15h4"/><circle cx="16" cy="14" r="2"/>',
    reports: '<path d="M4 19V9M10 19V5M16 19v-7M22 19H2"/>',
    clinic: '<path d="M3 21h18M5 21V7l7-4 7 4v14"/><path d="M9 10h2M13 10h2M9 14h2M13 14h2M11 21v-4h2v4"/>',
    directory: '<circle cx="9" cy="8" r="4"/><path d="M2.5 21a6.5 6.5 0 0 1 13 0M17 8h5M19.5 5.5v5"/><path d="M17 15h4M17 18h4"/>',
    channels: '<path d="M10 13a5 5 0 0 0 7.1.1l2-2A5 5 0 0 0 12 4l-1.1 1.1"/><path d="M14 11a5 5 0 0 0-7.1-.1l-2 2A5 5 0 0 0 12 20l1.1-1.1"/>',
    launch: '<path d="M12 2 9 9l-7 3 7 3 3 7 3-7 7-3-7-3-3-7Z"/>',
    history: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2M3 12H1"/>',
    quote: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h5"/>',
    presentation: '<path d="M5 3h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Z"/><path d="m8 21 4-4 4 4M8 8h8M8 12h5"/>',
    pricing: '<circle cx="12" cy="12" r="9"/><path d="M16 8h-6a2 2 0 1 0 0 4h4a2 2 0 1 1 0 4H8M12 6v12"/>',
    brand: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h5"/>',
    account: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
    shield: '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z"/><path d="m9 12 2 2 4-4"/>',
    templates: '<rect x="6" y="3.5" width="12" height="17" rx="2"/><path d="M9.5 3.5h5v2.5h-5zM9 11h6M9 15h4"/>',
    email: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
    broadcast: '<path d="m3 11 16-7-5 16-3.5-6.5L3 11Z"/><path d="m10.5 13.5 3.5-3.5"/>',
    campaign: '<path d="M4 13v-2l12-5v12L4 13Z"/><path d="M8 14v5a2 2 0 0 0 2 2h1v-6M18 9a3 3 0 0 1 0 6"/>',
    settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/>',
    more: '<circle cx="5" cy="12" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="19" cy="12" r="1.5"/>',
    cloud: '<path d="M18 10a6 6 0 0 0-11.7-1.8A4.5 4.5 0 0 0 7 17h11a3.5 3.5 0 0 0 0-7z"/>',
    plus: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/>'
  };

  // PRIMARY contiene únicamente módulos persistentes. La simulación se abre
  // como acción contextual y desde la ficha del paciente; no ocupa un módulo propio.
  var PRIMARY = [
    ['Inicio', 'dashboard', 'home'],
    ['Agenda', 'agenda', 'calendar'],
    ['Pacientes', 'pacientes', 'patients'],
    ['Cotizaciones', 'propuestas', 'quote']
  ];
  // Centro de comunicación: una sola jerarquía para conversar, preparar plantillas
  // y organizar envíos. Cada ruta conserva su propia autorización y fuente de datos.
  var MESSAGING = [
    ['Chat', 'inbox', 'messages'],
    ['Canales', 'conexiones', 'channels'],
    ['Correo', 'correo', 'email'],
    ['Mensajes masivos', 'mensajes-masivos', 'broadcast'],
    ['Plantillas WhatsApp', 'plantillas', 'templates'],
    ['Campañas', 'campanas', 'campaign']
  ];
  var MOBILE_PRIMARY = [PRIMARY[0], PRIMARY[1], PRIMARY[2], MESSAGING[0]];
  var BUSINESS = [
    ['Cobros y caja', 'caja', 'cash'],
    ['Inventario', 'inventario', 'inventory'],
    ['Servicios y plantillas', 'precios', 'pricing'],
    ['Reportes', 'reportes', 'reports'],
    ['Nube', 'nube', 'cloud']
  ];
  // Todos los ajustes viven ahora en la pantalla Configuración (smyl-settings-hub.js), ordenada como el panel de LANA.
  // El menú solo tiene ese acceso; se marca mientras estás en cualquiera de las pantallas a las que lleva.
  var SETTINGS_ROUTES = ['clinica', 'directorio', 'colaboraciones', 'lanzamiento', 'seguridad', 'sim-config', 'plan', 'mi-consultorio', 'mi-cuenta', 'almacenamiento', 'avisos-cita', 'cumplimiento'];
  var SETTINGS = [['Configuración', 'configuracion', 'settings']];
  // Otros módulos agregan su propio botón al menú cuando no lo encuentran. Estas rutas ya no tienen botón visible,
  // pero se dejan registradas (ocultas) para que no reaparezcan sueltas en el menú.
  var REGISTRY = [
    // Las simulaciones viven en la ficha de cada paciente (pestaña «Diseño de sonrisa»); la lista general ya no está en el menú.
    ['Simulaciones', 'historial', 'history'],
    ['Mi clínica', 'clinica', 'clinic'],
    ['Directorio profesional', 'directorio', 'directory'],
    ['Colaboraciones', 'colaboraciones', 'patients'],
    ['Preparación operativa', 'lanzamiento', 'launch'],
    ['Seguridad', 'seguridad', 'shield'],
    ['Marca y simulación', 'sim-config', 'brand'],
    ['Mi cuenta', 'mi-cuenta', 'account'],
    ['Almacenamiento', 'almacenamiento', 'account'],
    ['Guía COFEPRIS', 'cumplimiento', 'shield'],
    ['Avisos de cita', 'avisos-cita', 'templates'],
    // La ruta permanece registrada para impedir que otros módulos agreguen un acceso duplicado.
    ['Plantillas de WhatsApp', 'plantillas', 'templates']
  ];

  var CHEVRON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';

  function icon(name, size) {
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + '</svg>';
  }

  function navItem(entry, mobile) {
    var button = document.createElement('button');
    button.type = 'button';
    button.className = mobile ? 'pam-row' : 'nav-item pro-nav-item';
    button.dataset.route = entry[1];
    if (entry[1] === 'configuracion') button.dataset.also = SETTINGS_ROUTES.join(' ');
    if (entry[1] === 'pacientes') button.dataset.also = ((button.dataset.also || '') + ' paciente-detalle').trim();
    button.setAttribute('onclick', mobile ? "pamIr('" + entry[1] + "')" : "ir('" + entry[1] + "')");
    if (mobile) {
      button.innerHTML = '<span class="pam-row-icon">' + icon(entry[2], 20) + '</span><span class="pam-row-label">' + entry[0] + '</span><span class="pam-row-chevron" aria-hidden="true">›</span>';
    } else {
      button.innerHTML = '<span class="pro-nav-icon">' + icon(entry[2], 18) + '</span><span class="pro-nav-label">' + entry[0] + '</span>';
      button.title = entry[0];
      button.dataset.tooltip = entry[0];
      button.setAttribute('aria-label', entry[0]);
    }
    return button;
  }

  function sectionLabel(text) {
    var label = document.createElement('div');
    label.className = 'pro-nav-section';
    label.textContent = text;
    return label;
  }

  function detailsGroup(label, entries, open, iconName) {
    var details = document.createElement('details');
    details.className = 'pro-nav-group';
    details.dataset.routes = entries.map(function (entry) { return entry[1]; }).join(' ');
    details.open = Boolean(open);
    var summary = document.createElement('summary');
    summary.innerHTML = '<span class="pro-nav-group-icon">' + icon(iconName || 'reports', 18) + '</span><span class="pro-nav-group-label">' + label + '</span><span class="pro-nav-group-count" hidden></span><span class="pro-nav-chevron" aria-hidden="true">' + CHEVRON + '</span>';
    summary.dataset.tooltip = label;
    summary.title = label;
    summary.setAttribute('aria-label', label);
    details.append(summary);
    var flyout = document.createElement('div');
    flyout.className = 'pro-nav-flyout';
    flyout.setAttribute('aria-label', label);
    entries.forEach(function (entry) { flyout.append(navItem(entry, false)); });
    details.append(flyout);
    return details;
  }

  function activeRoute() {
    var active = document.querySelector('.pantalla.activa');
    return active && active.id ? active.id.replace(/^p-/, '') : 'dashboard';
  }

  function syncActive(route) {
    var primaryRoute = MOBILE_PRIMARY.some(function (entry) {
      return entry[1] === route || (entry[1] === 'pacientes' && route === 'paciente-detalle');
    });
    document.querySelectorAll('.pro-app-nav [data-route],.pro-mobile-nav [data-route],.pam-scroll [data-route]').forEach(function (item) {
      var isMore = item.dataset.mobileMore === 'true';
      var isActive = isMore
        ? !primaryRoute
        : item.dataset.route === route || (' ' + (item.dataset.also || '') + ' ').indexOf(' ' + route + ' ') !== -1;
      item.classList.toggle('activo', isActive);
      if (isActive) item.setAttribute('aria-current', 'page'); else item.removeAttribute('aria-current');
    });
    // Mensajería y Mi clínica se abren solos al entrar a una de sus pantallas y se cierran al salir.
    document.querySelectorAll('.pro-nav-group').forEach(function (group) {
      var contains = (' ' + group.dataset.routes + ' ').indexOf(' ' + route + ' ') !== -1;
      group.classList.toggle('has-active', contains);
      group.open = contains;
    });
    document.querySelectorAll('.pam-collapsible-group').forEach(function (group) {
      var contains = (' ' + group.dataset.routes + ' ').indexOf(' ' + route + ' ') !== -1;
      group.classList.toggle('has-active', contains);
      if (contains) group.open = true;
    });
  }

  function organizeDesktop() {
    var host = document.querySelector('.sidebar .nav-items');
    if (!host) return;
    var nav = document.createElement('nav');
    nav.className = 'pro-app-nav pro-primary-nav';
    nav.setAttribute('aria-label', 'Navegación principal');
    nav.append(sectionLabel('Trabajo diario'));
    PRIMARY.forEach(function (entry) { nav.append(navItem(entry, false)); });
    nav.append(sectionLabel('Comunicación'));
    nav.append(detailsGroup('Mensajería', MESSAGING, false, 'messages'));
    nav.append(sectionLabel('Gestión'));
    nav.append(detailsGroup('Mi clínica', BUSINESS, false, 'reports'));
    SETTINGS.forEach(function (entry) { nav.append(navItem(entry, false)); });
    var registry = document.createElement('div');
    registry.className = 'pro-nav-registry'; registry.hidden = true; registry.style.display = 'none'; registry.setAttribute('aria-hidden', 'true');
    REGISTRY.forEach(function (entry) { registry.append(navItem(entry, false)); });
    nav.append(registry);
    host.replaceChildren(nav);
  }

  function organizeMobileBar() {
    var host = document.querySelector('.pro-mobile-nav');
    if (!host) return;
    host.classList.add('pro-mobile-navigation');
    host.setAttribute('aria-label', 'Navegación móvil principal');
    host.replaceChildren();
    MOBILE_PRIMARY.forEach(function (entry) {
      var item = navItem(entry, false);
      item.dataset.mobilePrimary = 'true';
      host.append(item);
    });
    var more = navItem(['Más', '__more', 'more'], false);
    more.removeAttribute('onclick');
    more.dataset.mobilePrimary = 'true';
    more.dataset.mobileMore = 'true';
    more.setAttribute('aria-haspopup', 'dialog');
    more.setAttribute('aria-controls', 'panel-admin-mobile');
    more.setAttribute('aria-expanded', 'false');
    more.addEventListener('click', function () {
      if (typeof window.openPanelAdmin === 'function') window.openPanelAdmin();
    });
    host.append(more);
  }

  function mobileGroup(label, entries) {
    var group = document.createElement('section');
    group.className = 'pam-group';
    var heading = document.createElement('div');
    heading.className = 'pam-group-label';
    heading.textContent = label;
    group.append(heading);
    entries.forEach(function (entry) { group.append(navItem(entry, true)); });
    return group;
  }

  function mobileDetailsGroup(label, entries, open) {
    var details = document.createElement('details');
    details.className = 'pam-group pam-collapsible-group';
    details.dataset.routes = entries.map(function (entry) { return entry[1]; }).join(' ');
    details.open = Boolean(open);
    var summary = document.createElement('summary');
    summary.className = 'pam-group-label pam-group-summary';
    summary.innerHTML = '<span>' + label + '</span><span class="pam-group-toggle" aria-hidden="true">⌄</span>';
    details.append(summary);
    var body = document.createElement('div');
    body.className = 'pam-group-body';
    entries.forEach(function (entry) { body.append(navItem(entry, true)); });
    details.append(body);
    return details;
  }

  function organizeMobileSheet() {
    var host = document.querySelector('.pam-scroll');
    if (!host) return;
    var daily = PRIMARY.slice(1);
    var quick = [['Nueva simulación', '__new_simulation', 'presentation']];
    host.replaceChildren(
      mobileGroup('Trabajo diario', daily),
      mobileDetailsGroup('Mensajería', MESSAGING, true),
      mobileGroup('Mi clínica', BUSINESS),
      mobileGroup('Configuración', SETTINGS),
      mobileGroup('Acción rápida', quick)
    );
    var quickButton = host.querySelector('[data-route="__new_simulation"]');
    if (quickButton) {
      quickButton.removeAttribute('onclick');
      quickButton.addEventListener('click', function () { window.location.href = 'simulacion-rapida.html?workspace=professional'; });
    }
  }

  function setupMobileSheetModal() {
    var panel = document.getElementById('panel-admin-mobile');
    var sheet = document.getElementById('pam-sheet');
    var more = document.querySelector('.pro-mobile-nav [data-mobile-more="true"]');
    if (!panel || !sheet || panel.dataset.navigationModalReady === 'true') return;
    panel.dataset.navigationModalReady = 'true';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-label', 'Más opciones');
    panel.setAttribute('aria-hidden', 'true');
    sheet.tabIndex = -1;

    var closeButton = panel.querySelector('.pam-close');
    var backdrop = panel.querySelector('.pam-backdrop');
    if (closeButton) closeButton.setAttribute('aria-label', 'Cerrar menú');
    if (backdrop) backdrop.setAttribute('aria-hidden', 'true');

    var previousOpen = window.openPanelAdmin;
    var previousClose = window.closePanelAdmin;
    var returnFocus = null;
    var closeTimer = null;

    function focusableElements() {
      return Array.prototype.slice.call(panel.querySelectorAll('button:not([disabled]),a[href],input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])'))
        .filter(function (element) { return element.getAttribute('aria-hidden') !== 'true'; });
    }

    window.openPanelAdmin = function () {
      returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : more;
      if (closeTimer) window.clearTimeout(closeTimer);
      if (typeof previousOpen === 'function') previousOpen.apply(this, arguments);
      panel.setAttribute('aria-hidden', 'false');
      document.body.classList.add('smyl-mobile-sheet-open');
      if (more) more.setAttribute('aria-expanded', 'true');
      syncActive(activeRoute());
      var defer = window.requestAnimationFrame || function (callback) { window.setTimeout(callback, 0); };
      defer(function () {
        var target = closeButton || focusableElements()[0] || sheet;
        if (target && typeof target.focus === 'function') target.focus();
      });
    };

    window.closePanelAdmin = function () {
      if (typeof previousClose === 'function') previousClose.apply(this, arguments);
      if (more) more.setAttribute('aria-expanded', 'false');
      if (closeTimer) window.clearTimeout(closeTimer);
      closeTimer = window.setTimeout(function () {
        panel.setAttribute('aria-hidden', 'true');
        document.body.classList.remove('smyl-mobile-sheet-open');
        var target = returnFocus && returnFocus.isConnected ? returnFocus : more;
        if (target && typeof target.focus === 'function') target.focus();
        returnFocus = null;
      }, 260);
    };

    panel.addEventListener('keydown', function (event) {
      if (!panel.classList.contains('visible')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        window.closePanelAdmin();
        return;
      }
      if (event.key !== 'Tab') return;
      var focusable = focusableElements();
      if (!focusable.length) {
        event.preventDefault();
        sheet.focus();
        return;
      }
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    });
  }

  function splitConnections() {
    var shell = document.querySelector('.connections-shell');
    var flow = shell && shell.querySelector('.connections-flow');
    var grid = shell && shell.querySelector('.connections-grid');
    var training = shell && shell.querySelector('.connections-training');
    var safety = shell && shell.querySelector('.connections-safety');
    var preview = training && training.querySelector('.connections-preview');
    if (!shell || !flow || !grid || !training || !safety || !preview || shell.querySelector('.connections-tabs')) return;

    var workspace = document.createElement('div');
    workspace.className = 'connections-workspace';
    var mobilePicker = document.createElement('label');
    mobilePicker.className = 'connections-mobile-picker';
    mobilePicker.innerHTML = '<span>Sección del centro</span><select aria-label="Sección del centro de canales"></select>';
    var mobileSelect = mobilePicker.querySelector('select');
    var tabs = document.createElement('nav');
    tabs.className = 'connections-tabs';
    tabs.setAttribute('aria-label', 'Configuración de canales');
    tabs.setAttribute('role', 'tablist');
    tabs.setAttribute('aria-orientation', 'vertical');
    var paneHost = document.createElement('div');
    paneHost.className = 'connections-pane-host';
    // Iconos de línea coherentes (antes eran letras sueltas: R, A, P, T).
    function lineIcon(paths) { return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + '</svg>'; }
    var TAB_ICONS = {
      overview: lineIcon('<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>'),
      assistant: lineIcon('<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3z"/><path d="M19 15l.7 1.8L21.5 17.5l-1.8.7L19 20l-.7-1.8-1.8-.7 1.8-.7L19 15z"/>'),
      templates: lineIcon('<path d="M6 3h9l4 4v14H6z"/><path d="M15 3v4h4"/><path d="M9 12h7M9 16h7"/>'),
      automations: lineIcon('<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/>'),
      lab: lineIcon('<path d="M9 3h6"/><path d="M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3"/><path d="M8 15h8"/>')
    };
    var entries = [
      ['channels','Resumen',TAB_ICONS.overview,'overview'],
      ['whatsapp','WhatsApp Business','<img src="icons/brands/whatsapp.svg" alt="">','accounts'],
      ['messenger','Messenger','<img src="icons/brands/messenger.svg" alt="">','accounts'],
      ['instagram','Instagram','<img src="icons/brands/instagram.svg" alt="">','accounts'],
      ['assistant','SMYL Asistente',TAB_ICONS.assistant,'attention'],
      ['automations','Automatizaciones',TAB_ICONS.automations,'attention'],
      ['templates','Plantillas WhatsApp',TAB_ICONS.templates,'messages'],
      ['lab','Probar al asistente',TAB_ICONS.lab,'control']
    ];
    var groupLabels = { overview: 'Centro', accounts: 'Cuentas', attention: 'Atención automática', messages: 'Mensajes', control: 'Control' };
    var lastGroup = '';
    entries.forEach(function (entry, index) {
      if (entry[3] !== lastGroup) {
        var group = document.createElement('span');
        group.className = 'connections-tab-group-label';
        group.setAttribute('role', 'presentation');
        group.textContent = groupLabels[entry[3]];
        tabs.append(group);
        lastGroup = entry[3];
      }
      var optionGroup = mobileSelect.querySelector('optgroup[data-group="' + entry[3] + '"]');
      if (!optionGroup) {
        optionGroup = document.createElement('optgroup');
        optionGroup.dataset.group = entry[3];
        optionGroup.label = groupLabels[entry[3]];
        mobileSelect.append(optionGroup);
      }
      var option = document.createElement('option');
      option.value = entry[0];
      option.textContent = entry[1];
      optionGroup.append(option);
      var button = document.createElement('button');
      button.type = 'button';
      button.dataset.connectionTab = entry[0];
      button.dataset.connectionGroup = entry[3];
      button.id = 'connections-tab-' + entry[0];
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', 'connections-pane-' + entry[0]);
      button.setAttribute('tabindex', index === 0 ? '0' : '-1');
      button.setAttribute('aria-selected', String(index === 0));
      button.innerHTML = '<span class="connections-tab-icon' + (entry[0] === 'whatsapp' ? ' connections-tab-icon--whatsapp' : (entry[0] === 'messenger' || entry[0] === 'instagram' ? ' connections-tab-icon--brand' : '')) + '" aria-hidden="true">' + entry[2] + '</span><strong>' + entry[1] + '</strong>' + (entry[3] === 'accounts' ? '<i class="connections-tab-dot" data-tab-dot="' + entry[0] + '" data-state="pending" aria-hidden="true"></i><span class="connections-tab-sr" data-tab-state="' + entry[0] + '">Consultando estado</span>' : '');
      tabs.append(button);
    });

    var overviewPane = document.createElement('section');
    overviewPane.className = 'connections-pane connections-overview-pane';
    overviewPane.dataset.connectionPane = 'channels';
    overviewPane.innerHTML = '<header class="connections-pane-head" tabindex="-1"><span>RESUMEN</span><h2>Canales de la clínica</h2><p>Consulta tus cuentas, automatizaciones y mensajes desde un solo lugar.</p></header>';
    var infrastructure = grid.querySelector('.connections-card-main');
    var channelCard = grid.querySelector('.connections-card:not(.connections-card-main)');
    var retry = channelCard && channelCard.querySelector('[data-channel-retry]');
    var boundary = channelCard && channelCard.querySelector('.connections-boundary');
    if (infrastructure) overviewPane.append(infrastructure);

    // «Tus canales»: el estado de cada cuenta de un vistazo, con acceso directo (antes solo había puntos de color en el menú).
    var glance = document.createElement('section');
    glance.className = 'connections-glance';
    glance.setAttribute('aria-labelledby', 'connections-glance-title');
    var glanceNames = { whatsapp: 'WhatsApp', messenger: 'Messenger', instagram: 'Instagram' };
    glance.innerHTML = '<h3 id="connections-glance-title">Tus canales</h3><ul>' + Object.keys(glanceNames).map(function (name) {
      return '<li data-overview-channel="' + name + '" data-state="pending"><span class="connections-glance-brand' + (name === 'whatsapp' ? '' : ' connections-glance-brand--meta') + '" aria-hidden="true"><img src="icons/brands/' + name + '.svg" alt=""></span>' +
        '<div><strong>' + glanceNames[name] + '</strong><small data-overview-state>Consultando estado…</small></div>' +
        '<button type="button" class="btn btn-secondary btn-sm" data-overview-open="' + name + '" aria-label="Abrir ' + glanceNames[name] + '">Ver</button></li>';
    }).join('') + '</ul>';
    glance.addEventListener('click', function (event) {
      var open = event.target.closest('[data-overview-open]'); if (!open) return;
      var tab = tabs.querySelector('[data-connection-tab="' + open.dataset.overviewOpen + '"]'); if (tab) tab.click();
    });
    overviewPane.append(glance);
    if (retry) overviewPane.append(retry);

    // El detalle de cómo protege SMYL las conversaciones queda plegado: informa, pero ya no ocupa media pantalla.
    var how = document.createElement('details');
    how.className = 'connections-how';
    how.innerHTML = '<summary>Cómo protege SMYL tus conversaciones</summary>';
    how.append(flow, safety);
    if (boundary) how.append(boundary);
    overviewPane.append(how);
    paneHost.append(overviewPane);

    var channelCopy = {
      whatsapp: ['WhatsApp Business', 'Número, plantillas, recordatorios y atención de pacientes.'],
      messenger: ['Messenger', 'Mensajes de Facebook y entrega de conversaciones al equipo.'],
      instagram: ['Instagram', 'Mensajes directos y reglas de respuesta para la cuenta conectada.']
    };
    var channelReqs = {
      messenger: ['Debes ser administrador de la página de Facebook de la clínica.', 'Al conectar, Meta te pedirá elegir la página y aceptar los permisos.'],
      instagram: ['La cuenta debe ser profesional (negocio o creador).', 'Debe estar vinculada a una página de Facebook de la clínica.', 'Debes ser administrador de esa página.']
    };
    var connectTitles = { whatsapp: 'Conecta tu WhatsApp', messenger: 'Conecta tu página de Facebook', instagram: 'Conecta tu cuenta de Instagram' };
    Object.keys(channelCopy).forEach(function (name) {
      var copy = channelCopy[name];
      var pane = document.createElement('section');
      pane.className = 'connections-pane connections-channel-pane';
      pane.dataset.connectionPane = name;
      pane.hidden = true;
      var brand = '<span class="connections-channel-brand' + (name === 'whatsapp' ? '' : ' connections-channel-brand--meta') + '" aria-hidden="true"><img src="icons/brands/' + name + '.svg" alt=""></span>';
      pane.innerHTML = '<header class="connections-pane-head connections-channel-head"><div class="connections-channel-identity">' + brand + '<div><h2>' + copy[0] + '</h2><p>' + copy[1] + '</p></div></div><span class="connections-platform-label" data-channel-pane-status data-state="pending">Sin conectar</span></header>' +
        '<ol class="connections-steps" data-channel-steps aria-label="Pasos para usar el canal"><li data-step="activate" data-state="pending"><b>1</b><span>Activar mensajería</span></li><li data-step="connect" data-state="pending"><b>2</b><span>Conectar canal</span></li><li data-step="configure" data-state="pending"><b>3</b><span>Configurar</span></li></ol>' +
        '<p class="connections-channel-ready" role="status"><span aria-hidden="true">✓</span><strong>Conectado y listo</strong><small>La cuenta puede recibir y organizar mensajes.</small></p>' +
        '<section class="connections-channel-control"><div class="connections-channel-account"><header><h3>' + connectTitles[name] + '</h3><p>La conexión se autoriza en Meta. SMYL no recibe contraseñas.</p>' + (channelReqs[name] ? '<div class="connections-mode-reqs connections-channel-reqs"><strong>Antes de conectar</strong><ul>' + channelReqs[name].map(function (item) { return '<li>' + item + '</li>'; }).join('') + '</ul></div>' : '') + '</header><div class="connections-channel-list" data-channel-slot="' + name + '"></div></div>' +
        '<aside class="connections-channel-scope"><div><span>ALCANCE</span><h3 data-channel-scope-title>Se configura al conectar</h3><p data-channel-scope-copy>Primero conecta la cuenta. Después podrás revisar su alcance y herramientas.</p></div><dl><div><dt>Modo</dt><dd data-channel-mode>Pendiente</dd></div><div><dt>Historial</dt><dd data-channel-history>Pendiente</dd></div></dl></aside></section>' +
        '<section class="connections-channel-tools"><header><div><span>HERRAMIENTAS</span><h3>¿Qué quieres configurar?</h3></div><p>Cada ajuste tiene su propio espacio.</p></header><div data-channel-tools="' + name + '"></div></section>' +
        '<p class="connections-channel-next">Al conectar el canal podrás configurar plantillas, el asistente y las automatizaciones.</p>';
      var row = channelCard && channelCard.querySelector('[data-channel-row="' + name + '"]');
      var slot = pane.querySelector('[data-channel-slot="' + name + '"]');
      if (row && slot) slot.append(row);
      paneHost.append(pane);
    });

    training.classList.add('connections-pane');
    training.dataset.connectionPane = 'assistant';
    training.hidden = true;
    paneHost.append(training);
    // Interruptor de la IA (task-id smyl-ia-interruptor): vive en la pestaña del asistente, debajo de la barra de estado, plegado
    // hasta que se pulsa el chip «IA encendida · Administrar» (se abre solo si la IA está apagada o programada).
    var iaSlot = shell.querySelector('[data-ia-interruptor-slot]');
    var trainingBar = training.querySelector('.connections-training-bar');
    if (iaSlot && trainingBar) { iaSlot.hidden = true; iaSlot.classList.add('assistant-ia-slot'); trainingBar.after(iaSlot); }

    var templatesPane = document.createElement('section');
    templatesPane.className = 'connections-pane connections-tools-pane';
    templatesPane.dataset.connectionPane = 'templates';
    templatesPane.hidden = true;
    templatesPane.innerHTML = '<header class="connections-pane-head"><span>WHATSAPP</span><h2>Plantillas</h2><p>Mensajes aprobados por Meta, ordenados por el momento de atención.</p></header><div class="connections-tools-grid"><article class="connections-tool-card"><span>CITAS</span><h3>Confirmaciones y cambios</h3><p>Nueva cita, confirmación, cambio de horario, rechazo y cancelación.</p></article><article class="connections-tool-card"><span>SEGUIMIENTO</span><h3>Recordatorios</h3><p>Avisos previos y mensajes posteriores a la consulta.</p></article><article class="connections-tool-card"><span>COBROS</span><h3>Pagos y anticipos</h3><p>Solicitudes, vencimientos y confirmaciones de pago.</p></article></div><button type="button" class="btn btn-primary" data-open-templates>Abrir plantillas de WhatsApp</button>';
    paneHost.append(templatesPane);

    var automationsPane = document.createElement('section');
    automationsPane.className = 'connections-pane connections-tools-pane';
    automationsPane.dataset.connectionPane = 'automations';
    automationsPane.hidden = true;
    automationsPane.innerHTML = '<header class="connections-pane-head"><span>REGLAS COMPARTIDAS</span><h2>Automatizaciones</h2><p>Define qué hace SMYL y en qué momento debe intervenir una persona.</p></header><div class="connections-tools-grid"><button type="button" class="connections-tool-card" data-open-reminders><span>AGENDA</span><h3>Recordatorios de cita</h3><p>Plantilla, anticipación y estado de los avisos.</p><em>Abrir configuración →</em></button><button type="button" class="connections-tool-card" data-select-workspace="assistant"><span>ASISTENTE</span><h3>Reglas de atención</h3><p>Qué puede responder y cuándo debe entregar la conversación.</p><em>Configurar →</em></button><button type="button" class="connections-tool-card" data-select-workspace="lab"><span>CONTROL</span><h3>Prueba antes de activar</h3><p>Simula una conversación sin escribirle a un paciente real.</p><em>Probar →</em></button></div>';
    paneHost.append(automationsPane);

    var labPane = document.createElement('section');
    labPane.className = 'connections-context connections-pane connections-preview-panel';
    labPane.dataset.connectionPane = 'lab';
    labPane.hidden = true;
    paneHost.append(labPane);
    labPane.append(preview);
    // El laboratorio conserva sus enlaces anteriores, pero la prueba utiliza el
    // mismo formulario y el mismo historial dentro del espacio del asistente.

    paneHost.querySelectorAll('[data-connection-pane]').forEach(function (pane) {
      var name = pane.dataset.connectionPane;
      pane.id = 'connections-pane-' + name;
      pane.setAttribute('role', 'tabpanel');
      pane.setAttribute('aria-labelledby', 'connections-tab-' + name);
    });
    grid.remove();
    shell.querySelector('.connections-hero').after(workspace);
    workspace.append(mobilePicker, tabs, paneHost);
    if (window.SmylConnections && window.SmylConnections.connectAssistantPreview) {
      window.SmylConnections.connectAssistantPreview(preview);
    }

    function tool(label, copy, target, action, icon) {
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'connections-tool-card';
      button.dataset.selectWorkspace = target;
      button.dataset.requiresChannel = 'true';
      button.disabled = true;
      button.setAttribute('aria-disabled', 'true');
      button.innerHTML = '<span class="connections-tool-icon" aria-hidden="true">' + icon + '</span><span class="connections-tool-copy"><h3>' + label + '</h3><p>' + copy + '</p><small data-tool-state>Conecta el canal</small></span><em>' + action + '<span aria-hidden="true">→</span></em>';
      return button;
    }
    shell.querySelectorAll('[data-channel-tools]').forEach(function (host) {
      var name = host.dataset.channelTools;
      if (name === 'whatsapp') host.append(tool('Plantillas', 'Citas, seguimientos y cobros aprobados por Meta.', 'templates', 'Administrar', '<svg viewBox="0 0 24 24"><path d="M7 3.75h7l3 3V20.25H7zM14 3.75v4h4M9.5 11h5M9.5 14.5h5"/></svg>'));
      host.append(tool('SMYL Asistente', 'Información, tono y reglas de atención.', 'assistant', 'Configurar', '<svg viewBox="0 0 24 24"><path d="m12 3 1.35 4.15L17.5 8.5l-4.15 1.35L12 14l-1.35-4.15L6.5 8.5l4.15-1.35zM18 15l.75 2.25L21 18l-2.25.75L18 21l-.75-2.25L15 18l2.25-.75z"/></svg>'));
      host.append(tool('Automatizaciones', 'Recordatorios y entrega al equipo.', 'automations', 'Configurar', '<svg viewBox="0 0 24 24"><path d="M13.2 2.75 6.75 13h5l-.95 8.25L17.25 11h-5z"/></svg>'));
      host.append(tool('Probar canal', 'Revisa una respuesta antes de activar.', 'lab', 'Probar', '<svg viewBox="0 0 24 24"><path d="M7 5.5h10a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2h-5.5L8 18.5v-3H7a2 2 0 0 1-2-2v-6a2 2 0 0 1 2-2Z"/><path d="m10 9 4 2-4 2z"/></svg>'));
    });

    var validNames = entries.map(function (entry) { return entry[0]; });
    var previousRoute = (window.history.state && window.history.state.previousRoute) || '';
    var routingFromHistory = false;
    var pendingOpen = '';
    function storageKey() {
      var tenant = window.tenantId;
      var actor = window.miUsuario && window.miUsuario.id;
      return tenant ? 'smyl_connections_workspace:' + tenant + ':' + (actor || 'team') : '';
    }
    function readSaved() {
      var key = storageKey();
      if (!key) return '';
      try { return window.localStorage.getItem(key) || ''; } catch (_) { return ''; }
    }
    function persist(name) {
      var key = storageKey();
      if (!key) return;
      try { window.localStorage.setItem(key, name); } catch (_) {}
    }
    function queryTab() {
      try {
        var params = new URLSearchParams(window.location.search);
        return params.get('ir') === 'conexiones' ? (params.get('tab') || 'channels') : '';
      } catch (_) { return ''; }
    }
    function connectionUrl(name) {
      var url = new URL(window.location.href);
      url.searchParams.delete('bienvenida');
      url.searchParams.set('ir', 'conexiones');
      url.searchParams.set('tab', name);
      if (name === 'assistant' && window.SmylConnections && window.SmylConnections.assistantSection) url.searchParams.set('assistant', window.SmylConnections.assistantSection());
      else url.searchParams.delete('assistant');
      return url.pathname + url.search + url.hash;
    }
    function cleanUrl() {
      var url = new URL(window.location.href);
      url.searchParams.delete('ir');
      url.searchParams.delete('tab');
      url.searchParams.delete('assistant');
      return url.pathname + url.search + url.hash;
    }
    function writeConnectionUrl(name, mode) {
      var next = connectionUrl(name);
      var current = window.location.pathname + window.location.search + window.location.hash;
      if (next === current) return;
      window.history[mode === 'replace' ? 'replaceState' : 'pushState']({ smylRoute: 'conexiones', connectionTab: name, previousRoute: previousRoute || 'configuracion' }, '', next);
    }
    function activeScreenRoute() {
      var active = document.querySelector('.pantalla.activa[id^="p-"]');
      return active ? active.id.slice(2) : '';
    }
    function select(name, options) {
      options = options || {};
      var assistantTest = name === 'lab' && window.SmylConnections && window.SmylConnections.openAssistantSection;
      if (assistantTest) name = 'assistant';
      if (!paneHost.querySelector('[data-connection-pane="' + name + '"]')) name = 'channels';
      shell.dataset.connectionsActive = name;
      tabs.querySelectorAll('[data-connection-tab]').forEach(function (button) {
        var selected = button.dataset.connectionTab === name;
        button.setAttribute('aria-selected', String(selected));
        button.setAttribute('tabindex', selected ? '0' : '-1');
      });
      shell.querySelectorAll('[data-connection-pane]').forEach(function (pane) { pane.hidden = pane.dataset.connectionPane !== name; });
      mobileSelect.value = name;
      if (name === 'assistant' && window.SmylConnections && window.SmylConnections.openAssistantSection) {
        var requested = assistantTest ? 'test' : (options.history ? '' : new URLSearchParams(window.location.search).get('assistant'));
        if (requested) window.SmylConnections.openAssistantSection(requested);
      }
      persist(name);
      if (options.history === 'push' && !routingFromHistory) writeConnectionUrl(name, 'push');
      if (options.history === 'replace' && !routingFromHistory) writeConnectionUrl(name, 'replace');
      if (options.focusPanel) {
        var heading = paneHost.querySelector('[data-connection-pane="' + name + '"] .connections-pane-head');
        if (heading) { heading.setAttribute('tabindex', '-1'); heading.focus({ preventScroll: true }); }
      }
      if (options.scroll && window.matchMedia && window.matchMedia('(max-width: 760px)').matches) paneHost.scrollIntoView({ block: 'start' });
      return name;
    }
    function enter(name, options) {
      options = options || {};
      var historyOrigin = window.history.state && window.history.state.previousRoute;
      if (options.fromRoute && options.fromRoute !== 'conexiones' && !(queryTab() && historyOrigin)) previousRoute = options.fromRoute;
      var urlTab = queryTab();
      var invalidUrlTab = Boolean(urlTab && validNames.indexOf(urlTab) < 0);
      name = name || pendingOpen || urlTab || readSaved() || 'channels';
      name = select(name, { history: false });
      if (!routingFromHistory) writeConnectionUrl(name, options.replace || invalidUrlTab ? 'replace' : 'push');
      pendingOpen = '';
      return name;
    }
    function open(name) {
      var from = activeScreenRoute();
      var desired = validNames.indexOf(name) >= 0 ? name : 'channels';
      pendingOpen = desired;
      if (typeof window.ir === 'function') window.ir('conexiones');
      if (activeScreenRoute() === 'conexiones' && shell.dataset.connectionsActive !== desired) enter(desired, { fromRoute: from });
    }
    function leave(route) {
      if (routingFromHistory || !queryTab()) return;
      window.history.pushState({ smylRoute: route }, '', cleanUrl());
    }
    tabs.addEventListener('click', function (event) {
      var button = event.target.closest('[data-connection-tab]');
      if (button) select(button.dataset.connectionTab, { history: 'push' });
    });
    tabs.addEventListener('keydown', function (event) {
      if (!/^(ArrowDown|ArrowUp|ArrowLeft|ArrowRight|Home|End)$/.test(event.key)) return;
      var buttons = Array.from(tabs.querySelectorAll('[data-connection-tab]'));
      var current = buttons.indexOf(document.activeElement);
      if (current < 0) return;
      event.preventDefault();
      var next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : current + (/^(ArrowDown|ArrowRight)$/.test(event.key) ? 1 : -1);
      next = (next + buttons.length) % buttons.length;
      buttons[next].focus();
      select(buttons[next].dataset.connectionTab, { history: 'push' });
    });
    mobileSelect.addEventListener('change', function () { select(mobileSelect.value, { history: 'push', focusPanel: true, scroll: true }); });
    shell.addEventListener('click', function (event) {
      var jump = event.target.closest('[data-select-workspace]');
      if (jump) { select(jump.dataset.selectWorkspace, { history: 'push' }); return; }
      if (event.target.closest('[data-open-templates]')) { window.ir('plantillas'); return; }
      if (event.target.closest('[data-open-reminders]')) {
        window.ir('agenda');
        window.setTimeout(function () {
          var settings = document.querySelector('[data-schedule-tab="settings"]');
          if (settings) settings.click();
          var reminders = document.getElementById('schedule-reminders-card');
          if (reminders) reminders.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 80);
      }
    });
    ['whatsapp','messenger','instagram'].forEach(function (name) {
      var source = shell.querySelector('[data-channel-row="' + name + '"]');
      var button = tabs.querySelector('[data-connection-tab="' + name + '"]');
      if (!source || !button || !window.MutationObserver) return;
      function syncState() { button.dataset.state = source.dataset.state || 'pending'; }
      syncState();
      new MutationObserver(syncState).observe(source, { attributes: true, attributeFilter: ['data-state'] });
    });
    select(queryTab() || readSaved() || 'channels');
    window.addEventListener('popstate', function (event) {
      routingFromHistory = true;
      try {
        var name = queryTab();
        if (name) {
          if (activeScreenRoute() !== 'conexiones' && typeof window.ir === 'function') window.ir('conexiones');
          select(name);
        } else {
          var route = event.state && event.state.smylRoute;
          if (!route || route === 'conexiones') route = previousRoute || 'configuracion';
          if (typeof window.ir === 'function') window.ir(route);
        }
      } finally { routingFromHistory = false; }
    });
    window.SmylConnectionsWorkspace = Object.freeze({ select: select, open: open, enter: enter, leave: leave, validTabs: validNames.slice() });
  }

  // Flecha para contraer el sidebar a solo iconos; la preferencia se recuerda en este navegador.
  function setupCollapse() {
    var sidebar = document.querySelector('.sidebar');
    if (!sidebar || sidebar.querySelector('.pro-sidebar-toggle')) return;
    var compactViewport = window.matchMedia('(min-width:769px) and (max-width:1279px)');
    var reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    var preference = null;
    var motionTimer = null;
    try {
      var stored = window.localStorage.getItem('smyl_sidebar_collapsed');
      if (stored === '1' || stored === '0') preference = stored === '1';
    } catch (_) {}
    var toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'pro-sidebar-toggle';
    if (!sidebar.id) sidebar.id = 'smyl-primary-sidebar';
    toggle.setAttribute('aria-controls', sidebar.id);
    toggle.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>';
    function finishMotion() {
      window.clearTimeout(motionTimer);
      motionTimer = null;
      document.body.classList.remove('smyl-sidebar-animating');
    }
    function desiredState() {
      return preference === null ? compactViewport.matches : preference;
    }
    function apply(collapsed, animate) {
      var changed = document.body.classList.contains('smyl-sidebar-collapsed') !== collapsed;
      // Keep the current interpolated width on a rapid second click: removing the
      // motion class here would first snap to the previous target.
      window.clearTimeout(motionTimer);
      if (animate && changed && !reducedMotion.matches && sidebar.getClientRects().length) {
        document.body.classList.add('smyl-sidebar-animating');
        // A hidden tab or a cancelled CSS transition must not leave motion enabled.
        motionTimer = window.setTimeout(finishMotion, 700);
      } else {
        finishMotion();
      }
      document.body.classList.toggle('smyl-sidebar-collapsed', collapsed);
      toggle.setAttribute('aria-expanded', String(!collapsed));
      toggle.setAttribute('aria-label', collapsed ? 'Expandir menú lateral' : 'Contraer menú lateral');
      toggle.title = collapsed ? 'Expandir menú' : 'Contraer menú';
    }
    apply(desiredState(), false);
    toggle.addEventListener('click', function () {
      var collapsed = !document.body.classList.contains('smyl-sidebar-collapsed');
      preference = collapsed;
      apply(collapsed, true);
      try { window.localStorage.setItem('smyl_sidebar_collapsed', collapsed ? '1' : '0'); } catch (_) {}
    });
    sidebar.addEventListener('transitionend', function (event) {
      if (event.target === sidebar && event.propertyName === 'width') finishMotion();
    });
    function onViewportChange() { apply(desiredState(), false); }
    function listenToQuery(query, callback) {
      if (query.addEventListener) query.addEventListener('change', callback);
      else if (query.addListener) query.addListener(callback);
    }
    listenToQuery(compactViewport, onViewportChange);
    listenToQuery(reducedMotion, finishMotion);
    window.addEventListener('resize', finishMotion, { passive: true });
    window.addEventListener('storage', function (event) {
      if (event.key !== 'smyl_sidebar_collapsed' && event.key !== null) return;
      var value = event.key === null ? null : event.newValue;
      preference = value === '1' ? true : value === '0' ? false : null;
      apply(desiredState(), false);
    });
    sidebar.append(toggle);
  }

  function openNewAppointment() {
    if (typeof window.ir !== 'function') return;
    window.ir('agenda');
    window.setTimeout(function () {
      var create = document.getElementById('schedule-new');
      if (create) create.click();
    }, 0);
  }

  // «Nueva cita» va arriba, bajo la cabecera, como botón con borde y atajo N.
  function setupQuickAction() {
    var sidebar = document.querySelector('.sidebar');
    var logo = sidebar && sidebar.querySelector('.sb-logo');
    if (!sidebar || !logo) return;
    var button = sidebar.querySelector('.smyl-sidebar-quick');
    if (!button) {
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'smyl-sidebar-quick';
    }
    button.removeAttribute('onclick');
    button.dataset.tooltip = 'Nueva cita (N)';
    button.setAttribute('aria-label', 'Nueva cita');
    button.setAttribute('aria-keyshortcuts', 'N');
    button.innerHTML = '<span aria-hidden="true">' + icon('plus', 17) + '</span><span class="smyl-sidebar-quick-label">Nueva cita</span><kbd class="smyl-sidebar-quick-key" aria-hidden="true">N</kbd>';
    if (button.dataset.quickReady !== 'true') {
      button.dataset.quickReady = 'true';
      button.addEventListener('click', openNewAppointment);
    }
    var wrap = sidebar.querySelector('.sb-quick');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.className = 'sb-quick';
      var headerEnd = sidebar.querySelector('.sb-branch') || logo;
      headerEnd.after(wrap);
    }
    wrap.append(button);
  }

  function isTypingTarget(target) {
    if (!target || !(target instanceof Element)) return false;
    return Boolean(target.closest('input,textarea,select,[contenteditable=""],[contenteditable="true"]'));
  }

  // Atajo N para «Nueva cita»: solo en escritorio, sin modificadores, fuera de campos de texto y sin diálogos abiertos.
  function setupNewAppointmentShortcut() {
    if (document.documentElement.dataset.smylQuickShortcut === 'true') return;
    document.documentElement.dataset.smylQuickShortcut = 'true';
    document.addEventListener('keydown', function (event) {
      if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key !== 'n' && event.key !== 'N') return;
      if (isTypingTarget(event.target)) return;
      var button = document.querySelector('.sidebar .smyl-sidebar-quick');
      if (!button || !button.offsetParent) return;
      var dialogs = document.querySelectorAll('dialog[open],[aria-modal="true"],[role="dialog"],[role="alertdialog"]');
      for (var i = 0; i < dialogs.length; i += 1) {
        if (dialogs[i].getAttribute('aria-hidden') !== 'true' && dialogs[i].getClientRects().length) return;
      }
      var gate = document.getElementById('auth-gate-overlay');
      if (gate && gate.offsetParent) return;
      event.preventDefault();
      openNewAppointment();
    });
  }

  // Cabecera única: logo de SMYL y, debajo, el nombre de la clínica (el mismo que antes iba en la tarjeta de usuario).
  function setupShellHeader() {
    var logo = document.querySelector('.sidebar .sb-logo > div');
    var source = document.getElementById('sb-consultorio');
    if (!logo || !source || logo.querySelector('.sb-clinic-name')) return;
    var name = document.createElement('span');
    name.className = 'sb-clinic-name';
    function sync() {
      var text = source.textContent.trim();
      name.textContent = text && text !== 'Consultorio' ? text : 'Mi Consultorio';
      name.title = name.textContent;
    }
    sync();
    logo.append(name);
    if (window.MutationObserver) new MutationObserver(sync).observe(source, { childList: true, characterData: true, subtree: true });
  }

  // Usuario abajo: avatar y nombre llevan a Mi cuenta; el menú ⋯ ofrece Mi cuenta y Cerrar sesión.
  function setupUserFooter() {
    var sidebar = document.querySelector('.sidebar');
    var foot = sidebar && sidebar.querySelector('.sb-foot');
    var user = sidebar && sidebar.querySelector('.sb-user');
    if (!foot || !user || foot.querySelector('.sb-user-menu')) return;
    var info = user.querySelector('.sb-user-info');
    if (info && !info.querySelector('.sb-user-role')) {
      var role = document.createElement('div');
      role.className = 'sb-user-role';
      role.textContent = 'Mi cuenta';
      info.append(role);
    }
    var holder = document.createElement('div');
    holder.className = 'sb-account';
    var more = document.createElement('button');
    more.type = 'button';
    more.className = 'sb-user-more';
    more.setAttribute('aria-haspopup', 'menu');
    more.setAttribute('aria-expanded', 'false');
    more.setAttribute('aria-label', 'Opciones de la cuenta');
    more.innerHTML = icon('more', 16);
    var menu = document.createElement('div');
    menu.className = 'sb-user-menu';
    menu.setAttribute('role', 'menu');
    menu.hidden = true;
    var account = document.createElement('button');
    account.type = 'button';
    account.setAttribute('role', 'menuitem');
    account.className = 'sb-user-menu-item';
    account.innerHTML = icon('account', 16) + '<span>Mi cuenta</span>';
    account.addEventListener('click', function () { close(); if (typeof window.ir === 'function') window.ir('mi-cuenta'); });
    menu.append(account);
    var logout = foot.querySelector('.btn-cerrar');
    if (logout) {
      logout.setAttribute('role', 'menuitem');
      logout.classList.add('sb-user-menu-item');
      menu.append(logout);
    }
    function close() {
      menu.hidden = true;
      more.setAttribute('aria-expanded', 'false');
    }
    function open() {
      menu.hidden = false;
      more.setAttribute('aria-expanded', 'true');
      var first = menu.querySelector('[role="menuitem"]');
      if (first) first.focus();
    }
    more.addEventListener('click', function (event) {
      event.stopPropagation();
      if (menu.hidden) open(); else close();
    });
    menu.addEventListener('keydown', function (event) {
      var items = Array.prototype.slice.call(menu.querySelectorAll('[role="menuitem"]'));
      var index = items.indexOf(document.activeElement);
      if (event.key === 'Escape') { event.preventDefault(); close(); more.focus(); }
      else if (event.key === 'ArrowDown') { event.preventDefault(); items[(index + 1) % items.length].focus(); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); items[(index - 1 + items.length) % items.length].focus(); }
    });
    document.addEventListener('click', function (event) {
      if (!menu.hidden && !holder.contains(event.target)) close();
    });
    holder.append(user, more, menu);
    foot.append(holder);
  }

  // Con un grupo cerrado, su cabecera suma los pendientes de sus opciones (p. ej. chats sin leer).
  function setupGroupCounts() {
    document.querySelectorAll('.pro-app-nav .pro-nav-group').forEach(function (group) {
      var badge = group.querySelector('.pro-nav-group-count');
      var flyout = group.querySelector('.pro-nav-flyout');
      if (!badge || !flyout || group.dataset.countReady === 'true') return;
      group.dataset.countReady = 'true';
      function sync() {
        var total = 0, overflow = false;
        flyout.querySelectorAll('.pro-nav-count').forEach(function (count) {
          if (count.hidden) return;
          var text = count.textContent.trim();
          if (/\+$/.test(text)) overflow = true;
          total += parseInt(text, 10) || 0;
        });
        badge.textContent = overflow || total > 99 ? '99+' : String(total);
        badge.hidden = !total;
        if (total) badge.setAttribute('aria-label', total + ' pendientes'); else badge.removeAttribute('aria-label');
      }
      sync();
      if (window.MutationObserver) new MutationObserver(sync).observe(flyout, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    });
  }

  function init() {
    organizeDesktop();
    setupCollapse();
    setupShellHeader();
    setupQuickAction();
    setupNewAppointmentShortcut();
    setupUserFooter();
    setupGroupCounts();
    organizeMobileBar();
    organizeMobileSheet();
    setupMobileSheetModal();
    splitConnections();
    var previous = window.ir;
    window.ir = function (route) {
      var from = activeRoute();
      if (typeof previous === 'function') previous(route);
      syncActive(route);
      var workspace = window.SmylConnectionsWorkspace;
      if (workspace) {
        if (route === 'conexiones') workspace.enter('', { fromRoute: from });
        else workspace.leave(route);
      }
    };
    syncActive(activeRoute());
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
