(function evidenceCenterModule(global) {
  'use strict';

  const CATEGORIES = Object.freeze([
    {
      id: 'photograph',
      label: 'Fotografías',
      short: 'Fotos',
      description: 'Rostro, sonrisa, vistas intraorales y seguimiento.',
      icon: 'camera',
      fileAccept: 'image/jpeg,image/png,image/webp',
      types: [
        ['face_rest', 'Rostro frontal en reposo'],
        ['face_smile', 'Frontal sonriendo'],
        ['face_profile_right', 'Perfil derecho'],
        ['face_profile_left', 'Perfil izquierdo'],
        ['intraoral_frontal', 'Intraoral frontal'],
        ['intraoral_right', 'Lateral intraoral derecha'],
        ['intraoral_left', 'Lateral intraoral izquierda'],
        ['occlusal_upper', 'Oclusal superior'],
        ['occlusal_lower', 'Oclusal inferior'],
        ['localized', 'Pieza o lesión localizada'],
        ['before_after', 'Seguimiento antes y después']
      ]
    },
    {
      id: 'radiograph_2d',
      label: 'Radiografías 2D',
      short: 'Rayos X',
      description: 'Periapical, aleta de mordida, panorámica y otros estudios.',
      icon: 'radiograph',
      fileAccept: 'image/jpeg,image/png',
      types: [
        ['periapical', 'Periapical'],
        ['bitewing', 'Aleta de mordida'],
        ['panoramic', 'Panorámica'],
        ['occlusal', 'Oclusal'],
        ['fmx', 'Serie completa / FMX'],
        ['cephalometric_lateral', 'Cefalométrica lateral'],
        ['cephalometric_pa', 'Cefalométrica posteroanterior'],
        ['tmj_series', 'Serie de ATM'],
        ['other', 'Otro estudio 2D']
      ]
    },
    {
      id: 'scan_model',
      label: 'Escaneos y modelos',
      short: 'Escaneos',
      description: 'Arcadas, mordida, modelos y comparación digital.',
      icon: 'scan',
      fileAccept: '.stl,.ply,.obj,model/stl',
      types: [
        ['arch_upper', 'Arcada superior'],
        ['arch_lower', 'Arcada inferior'],
        ['bite', 'Registro de mordida'],
        ['restorative_preparation', 'Preparación o restauración'],
        ['study_model', 'Modelo de estudio'],
        ['facial_scan', 'Escaneo facial'],
        ['other', 'Otro escaneo o modelo']
      ]
    },
    {
      id: 'clinical_measurement',
      label: 'Evaluaciones clínicas',
      short: 'Evaluaciones',
      description: 'Periodoncia, pruebas pulpares, oclusión y tejidos.',
      icon: 'clipboard',
      fileAccept: '',
      types: [
        ['periodontogram', 'Periodontograma'],
        ['pulp_test', 'Pruebas pulpares'],
        ['percussion_palpation', 'Percusión y palpación'],
        ['bite_test', 'Prueba de mordida'],
        ['mobility', 'Movilidad'],
        ['occlusion', 'Oclusión y contactos'],
        ['soft_tissue_exam', 'Tejidos blandos'],
        ['tmj_exam', 'Evaluación de ATM'],
        ['caries_risk', 'Riesgo de caries'],
        ['other', 'Otra evaluación clínica']
      ]
    },
    {
      id: 'document',
      label: 'Informes y documentos',
      short: 'Informes',
      description: 'Informes radiológicos, referencias e histopatología.',
      icon: 'document',
      fileAccept: 'application/pdf,image/jpeg,image/png',
      types: [
        ['radiology_report', 'Informe radiológico'],
        ['pathology_report', 'Histopatología o biopsia'],
        ['laboratory_report', 'Estudio médico o laboratorio'],
        ['referral', 'Interconsulta o referencia'],
        ['dental_lab_document', 'Documento de laboratorio dental'],
        ['medical_clearance', 'Valoración médica'],
        ['consent', 'Consentimiento o autorización'],
        ['other', 'Otro documento clínico']
      ]
    },
    {
      id: 'cbct_3d',
      label: 'CBCT y 3D',
      short: 'CBCT / 3D',
      description: 'Volúmenes DICOM, cortes, mediciones e informe.',
      icon: 'cube',
      fileAccept: '.dcm,application/dicom',
      advanced: true,
      types: [
        ['cbct_dicom', 'Volumen CBCT / DICOM'],
        ['medical_ct', 'Tomografía médica'],
        ['mri', 'Resonancia magnética'],
        ['other', 'Otro estudio 3D']
      ]
    }
  ]);

  const ICONS = Object.freeze({
    camera: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7.5h3l1.4-2h7.2l1.4 2h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>',
    radiograph: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="3" width="17" height="18" rx="3"/><path d="M8 8.2c1.5-1.4 6.5-1.4 8 0l-1.2 5.4-.8 4.2-2-3.2-2 3.2-.8-4.2L8 8.2Z"/><path d="M12 7v7M6.5 18.5h11"/></svg>',
    scan: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5"/><path d="M7 12h10M7 15h10"/></svg>',
    clipboard: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4.5v-2h6v2M8 10h8M8 14h8M8 18h5"/></svg>',
    document: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3h8l4 4v14H6zM14 3v5h4M9 12h6M9 16h6"/></svg>',
    cube: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.8l8 4.4v9.6l-8 4.4-8-4.4V7.2zM4.3 7.4L12 12l7.7-4.6M12 12v9"/></svg>'
  });

  const TYPE_VISUALS = Object.freeze({
    face_rest: 'portrait',
    face_smile: 'smile',
    face_profile_right: 'profile-right',
    face_profile_left: 'profile-left',
    intraoral_frontal: 'mouth-front',
    intraoral_right: 'mouth-right',
    intraoral_left: 'mouth-left',
    occlusal_upper: 'arch-upper',
    occlusal_lower: 'arch-lower',
    localized: 'target',
    before_after: 'followup',
    periapical: 'xray-root',
    bitewing: 'xray-bitewing',
    panoramic: 'xray-panorama',
    occlusal: 'xray-arch',
    fmx: 'xray-series',
    cephalometric_lateral: 'xray-profile',
    cephalometric_pa: 'xray-frontal',
    tmj_series: 'xray-tmj',
    radiology_report: 'report-radiology',
    pathology_report: 'report-pathology',
    laboratory_report: 'report-laboratory',
    referral: 'report-referral',
    dental_lab_document: 'report-dental-lab',
    medical_clearance: 'report-medical',
    consent: 'report-consent'
  });

  const TYPE_DESCRIPTIONS = Object.freeze({
    periapical: 'Pieza completa, raíz y tejido periapical.',
    bitewing: 'Bitewing · Coronas posteriores y cresta ósea.',
    panoramic: 'Vista general de ambas arcadas.',
    occlusal: 'Una arcada y áreas amplias del maxilar o la mandíbula.',
    fmx: 'Serie intraoral completa para revisar todas las regiones.',
    cephalometric_lateral: 'Perfil óseo y relaciones craneofaciales laterales.',
    cephalometric_pa: 'Simetría y relaciones craneofaciales de frente.',
    tmj_series: 'Articulaciones temporomandibulares en varias posiciones.',
    other: ''
  });

  const TYPE_ILLUSTRATIONS = Object.freeze({
    portrait: '<svg viewBox="0 0 88 64"><path d="M31 23c0-10 5-16 13-16s13 6 13 16-5 17-13 17-13-7-13-17Z"/><path d="M18 61c2-13 11-20 26-20s24 7 26 20"/><path class="guide" d="M44 5v52M24 25h40"/></svg>',
    smile: '<svg viewBox="0 0 88 64"><path d="M31 23c0-10 5-16 13-16s13 6 13 16-5 17-13 17-13-7-13-17Z"/><path d="M18 61c2-13 11-20 26-20s24 7 26 20"/><path class="accent" d="M36 28c5 5 11 5 16 0"/><path class="guide" d="M44 5v52M24 25h40"/></svg>',
    'profile-right': '<svg viewBox="0 0 88 64"><path d="M33 8c14 0 23 9 23 20l7 6-7 4c-2 12-10 19-23 20-7-10-9-19-9-27S27 15 33 8Z"/><path class="guide" d="M20 31h50M44 5v54"/></svg>',
    'profile-left': '<svg viewBox="0 0 88 64"><path d="M55 8c-14 0-23 9-23 20l-7 6 7 4c2 12 10 19 23 20 7-10 9-19 9-27S61 15 55 8Z"/><path class="guide" d="M18 31h50M44 5v54"/></svg>',
    'mouth-front': '<svg viewBox="0 0 88 64"><path d="M12 33c8-16 20-23 32-23s24 7 32 23c-8 16-20 21-32 21S20 49 12 33Z"/><path class="accent" d="M18 32h52M27 23v19M36 18v29M44 16v32M52 18v29M61 23v19"/></svg>',
    'mouth-right': '<svg viewBox="0 0 88 64"><path d="M12 34c14-17 30-23 61-13-7 23-29 33-61 13Z"/><path class="accent" d="M17 33c19-3 35-5 52-9M30 26v15M43 23v17M56 21v15"/></svg>',
    'mouth-left': '<svg viewBox="0 0 88 64"><path d="M76 34C62 17 46 11 15 21c7 23 29 33 61 13Z"/><path class="accent" d="M71 33c-19-3-35-5-52-9M58 26v15M45 23v17M32 21v15"/></svg>',
    'arch-upper': '<svg viewBox="0 0 88 64"><path d="M13 50C14 19 26 8 44 8s30 11 31 42"/><path class="accent" d="M21 47c2-20 10-30 23-30s21 10 23 30"/><path class="guide" d="M24 31h40"/></svg>',
    'arch-lower': '<svg viewBox="0 0 88 64"><path d="M13 14c1 31 13 42 31 42s30-11 31-42"/><path class="accent" d="M21 17c2 20 10 30 23 30s21-10 23-30"/><path class="guide" d="M24 33h40"/></svg>',
    target: '<svg viewBox="0 0 88 64"><circle cx="44" cy="32" r="20"/><circle class="accent" cx="44" cy="32" r="8"/><path class="guide" d="M44 4v15M44 45v15M16 32h15M57 32h15"/></svg>',
    followup: '<svg viewBox="0 0 88 64"><rect x="8" y="10" width="30" height="44" rx="8"/><rect x="50" y="10" width="30" height="44" rx="8"/><path class="accent" d="m39 27 8 5-8 5M17 34c5-8 9-8 13 0M59 34c5-8 9-8 13 0"/></svg>',
    'xray-root': '<svg viewBox="0 0 88 64"><rect class="film" x="8" y="5" width="72" height="54" rx="7"/><path class="anatomy" d="M25 15c3-4 10-4 13 0l-1 11-2 23-4-11-4 11-1-23-1-11Zm25 0c3-4 10-4 13 0l-1 11-2 23-4-11-4 11-1-23-1-11Z"/><path class="focus" d="M43 11v42M16 52h56"/><circle class="marker" cx="56" cy="49" r="4"/></svg>',
    'xray-bitewing': '<svg viewBox="0 0 88 64"><rect class="film" x="8" y="5" width="72" height="54" rx="7"/><path class="anatomy" d="M14 15c2-5 6-6 10-2 4-4 8-3 11 2l-2 14H16l-2-14Zm39 0c2-5 6-6 10-2 4-4 8-3 11 2l-2 14H55l-2-14ZM14 49c2 5 6 6 10 2 4 4 8 3 11-2l-2-14H16l-2 14Zm39 0c2 5 6 6 10 2 4 4 8 3 11-2l-2-14H55l-2 14Z"/><path class="focus" d="M11 32h66"/><path class="guide" d="M44 10v44"/></svg>',
    'xray-panorama': '<svg viewBox="0 0 88 64"><rect class="film" x="6" y="5" width="76" height="54" rx="7"/><path class="anatomy" d="M13 18c7 22 19 31 31 31s24-9 31-31M18 15c8 16 17 22 26 22s18-6 26-22M17 40c9 11 18 16 27 16s18-5 27-16"/><path class="teeth" d="M22 23v15M30 28v15M39 31v16M49 31v16M58 28v15M66 23v15"/><path class="focus" d="M11 18c9 27 22 38 33 38s24-11 33-38"/></svg>',
    'xray-arch': '<svg viewBox="0 0 88 64"><path d="M12 52C13 20 26 8 44 8s31 12 32 44M23 49c2-19 9-28 21-28s19 9 21 28"/><path class="accent" d="M44 8v45M20 34h48"/></svg>',
    'xray-series': '<svg viewBox="0 0 88 64"><rect x="8" y="8" width="21" height="19" rx="3"/><rect x="33" y="8" width="22" height="19" rx="3"/><rect x="59" y="8" width="21" height="19" rx="3"/><rect x="8" y="36" width="21" height="19" rx="3"/><rect x="33" y="36" width="22" height="19" rx="3"/><rect x="59" y="36" width="21" height="19" rx="3"/><path class="accent" d="M18 13v9M44 13v9M69 13v9M18 41v9M44 41v9M69 41v9"/></svg>',
    'xray-profile': '<svg viewBox="0 0 88 64"><path d="M31 7c18 0 29 11 29 24l8 6-9 5c-4 10-13 16-27 16-7-9-10-18-10-28S25 13 31 7Z"/><path class="accent" d="M17 31h56M44 4v56"/></svg>',
    'xray-frontal': '<svg viewBox="0 0 88 64"><path d="M24 24C24 11 33 5 44 5s20 6 20 19c0 19-8 34-20 34S24 43 24 24Z"/><path class="accent" d="M44 5v53M18 27h52M32 40h24"/></svg>',
    'xray-tmj': '<svg viewBox="0 0 88 64"><path d="M17 12c11 0 19 8 19 19s-8 21-19 21M71 12c-11 0-19 8-19 19s8 21 19 21"/><circle class="accent" cx="25" cy="31" r="6"/><circle class="accent" cx="63" cy="31" r="6"/></svg>',
    'report-radiology': '<svg viewBox="0 0 88 64"><rect x="20" y="5" width="48" height="54" rx="5"/><path d="M32 16h24M32 48h24"/><path class="accent" d="M32 38c2-13 22-13 24 0M38 27c0-6 12-6 12 0"/></svg>',
    'report-pathology': '<svg viewBox="0 0 88 64"><rect x="19" y="6" width="50" height="52" rx="5"/><circle cx="44" cy="30" r="15"/><circle class="accent" cx="39" cy="26" r="4"/><circle class="accent" cx="50" cy="34" r="5"/><path d="M30 50h28"/></svg>',
    'report-laboratory': '<svg viewBox="0 0 88 64"><rect x="19" y="6" width="50" height="52" rx="5"/><path d="M37 14h14M40 14v14L31 47c-2 4 2 7 6 7h14c4 0 8-3 6-7l-9-19V14"/><path class="accent" d="M35 43h18"/></svg>',
    'report-referral': '<svg viewBox="0 0 88 64"><rect x="18" y="7" width="52" height="50" rx="5"/><path d="M28 20h25M28 31h17M28 42h23"/><path class="accent" d="m52 36 9 6-9 6"/></svg>',
    'report-dental-lab': '<svg viewBox="0 0 88 64"><rect x="18" y="7" width="52" height="50" rx="5"/><path d="M33 19c6-5 16-5 22 0l-3 15-2 14-6-10-6 10-2-14-3-15Z"/><path class="accent" d="M28 51h32"/></svg>',
    'report-medical': '<svg viewBox="0 0 88 64"><rect x="18" y="7" width="52" height="50" rx="5"/><path d="M44 15c8 7 14 7 14 7 0 15-4 23-14 28-10-5-14-13-14-28 0 0 6 0 14-7Z"/><path class="accent" d="M44 25v15M37 32h14"/></svg>',
    'report-consent': '<svg viewBox="0 0 88 64"><rect x="18" y="7" width="52" height="50" rx="5"/><path d="M28 19h31M28 29h24M28 48h31"/><path class="accent" d="M30 42c9-10 11 4 18-5 3-4 7 2 11-3"/></svg>',
    document: '<svg viewBox="0 0 88 64"><rect x="20" y="5" width="48" height="54" rx="5"/><path d="M31 18h26M31 29h26M31 40h19M31 50h23"/><path class="accent" d="M55 5v13h13"/></svg>'
  });

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  // Estado de carga de las fuentes: distingue «sin evidencia» de «no se pudo cargar».
  function cleanSourceState(value) {
    const failed = Array.isArray(value?.failed) ? value.failed.filter(label => typeof label === 'string' && label).slice(0, 6) : [];
    return { loading: value?.loading === true, failed };
  }

  // Fecha civil de la clínica (no UTC): evita sugerir el día siguiente por la noche.
  function clinicToday(timeZone) {
    try { return new Date().toLocaleDateString('en-CA', { timeZone: timeZone || 'America/Mexico_City' }); }
    catch { const now = new Date(); return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-'); }
  }

  function button(label, className, action) {
    const node = element('button', className, label);
    node.type = 'button';
    if (action) node.addEventListener('click', action);
    return node;
  }

  function icon(name) {
    const node = element('span', 'sec-icon');
    node.innerHTML = ICONS[name] || ICONS.document;
    return node;
  }

  function categoryById(id) {
    return CATEGORIES.find(category => category.id === id)
      || CATEGORIES.find(category => category.id === 'document');
  }

  function typeLabel(category, id) {
    return category.types.find(type => type[0] === id)?.[1] || 'Sin tipo';
  }

  function typeDescription(subtype) {
    return TYPE_DESCRIPTIONS[subtype] || '';
  }

  function cleanItems(items) {
    return (Array.isArray(items) ? items : []).map((item, index) => ({
      id: String(item?.id || `evidence-${index + 1}`),
      source: String(item?.source || ''),
      sourceId: String(item?.sourceId || item?.id || `evidence-${index + 1}`),
      modality: categoryById(item?.modality || item?.category).id,
      subtype: String(item?.subtype || item?.type || ''),
      title: String(item?.title || ''),
      date: String(item?.date || ''),
      region: String(item?.region || ''),
      status: ({
        draft: 'draft',
        ready: 'review',
        under_review: 'review',
        review: 'review',
        signed: 'signed',
        filed: 'filed',
        superseded: 'superseded'
      })[item?.status] || 'draft',
      findings: Math.max(0, Number(item?.findings) || 0),
      pendingSuggestions: Math.max(0, Number(item?.pendingSuggestions ?? item?.pending) || 0),
      reviewedSuggestions: Math.max(0, Number(item?.reviewedSuggestions ?? item?.reviewed) || 0),
      quality: ['usable', 'limited', 'unusable'].includes(item?.quality) ? item.quality : '',
      categoryIds: [...new Set((Array.isArray(item?.categoryIds) ? item.categoryIds : []).map(String).filter(Boolean))]
    }));
  }

  function statusLabel(status) {
    return ({
      draft: 'Sin revisar',
      review: 'En revisión',
      signed: 'Revisada',
      filed: 'Archivado',
      superseded: 'Sustituido · conserva historial'
    })[status] || 'Borrador';
  }

  // «36» o «36, 37» -> piezas FDI distintas (permanentes 11-48 o temporales 51-85), máximo 8. Devuelve { teeth } o { error } en español.
  function parseTeeth(text) {
    const parts = String(text || '').split(/[\s,;]+/).filter(Boolean);
    const bad = parts.find(part => !/^([1-4][1-8]|[5-8][1-5])$/.test(part));
    if (bad) return { teeth: [], error: `«${bad.slice(0, 12)}» no es una pieza FDI válida. Escribe piezas como 36 o 36, 37; para dientes temporales, 55, 63, 74 u 85.` };
    const teeth = [...new Set(parts)].sort();
    if (teeth.length > 8) return { teeth: [], error: 'Escribe máximo 8 piezas por radiografía.' };
    return { teeth };
  }

  const REGION_OPTIONS = Object.freeze([
    ['', 'Sin región específica'],
    ['full_mouth', 'Boca completa'],
    ['upper_arch', 'Arcada superior'],
    ['lower_arch', 'Arcada inferior'],
    ['quadrant_1', 'Cuadrante 1 · superior derecho'],
    ['quadrant_2', 'Cuadrante 2 · superior izquierdo'],
    ['quadrant_3', 'Cuadrante 3 · inferior izquierdo'],
    ['quadrant_4', 'Cuadrante 4 · inferior derecho'],
    ['tooth', 'Pieza específica'],
    ['soft_tissue', 'Tejidos blandos'],
    ['face', 'Rostro y sonrisa']
  ]);

  const REGION_LABELS = Object.freeze(Object.fromEntries(REGION_OPTIONS));

  function modalityAction(category) {
    return ({
      photograph: 'Tomar fotografías',
      radiograph_2d: 'Subir radiografía',
      document: 'Agregar documento'
    })[category?.id] || `Agregar ${String(category?.short || 'archivo').toLowerCase()}`;
  }

  function typeGroup(category, subtype) {
    if (category.id === 'photograph') {
      if (subtype.startsWith('face_')) return 'Rostro';
      if (subtype.startsWith('intraoral_')) return 'Intraorales';
      if (subtype.startsWith('occlusal_')) return 'Oclusales';
      return 'Otras';
    }
    if (category.id === 'radiograph_2d') {
      if (['periapical', 'bitewing', 'panoramic'].includes(subtype)) return 'Tipo de radiografía';
      return 'Otros tipos de radiografía';
    }
    if (category.id === 'document') {
      if (['radiology_report', 'pathology_report', 'laboratory_report'].includes(subtype)) return 'Informes clínicos';
      if (['referral', 'dental_lab_document', 'medical_clearance'].includes(subtype)) return 'Coordinación y laboratorio';
      return 'Consentimientos y otros';
    }
    return 'Tipo de documento';
  }

  function typeVisual(subtype) {
    return TYPE_VISUALS[subtype] || (subtype.startsWith('occlusal_') ? 'xray-arch' : 'document');
  }

  function typeIllustration(subtype) {
    const visual = typeVisual(subtype);
    const node = element('span', 'sec-type-visual');
    node.dataset.visual = visual;
    node.setAttribute('aria-hidden', 'true');
    node.innerHTML = TYPE_ILLUSTRATIONS[visual] || TYPE_ILLUSTRATIONS.document;
    return node;
  }

  function defaultRegionFor(subtype) {
    if (subtype?.startsWith('face_')) return 'face';
    if (subtype === 'occlusal_upper') return 'upper_arch';
    if (subtype === 'occlusal_lower') return 'lower_arch';
    if (subtype === 'panoramic' || subtype === 'fmx' || subtype === 'before_after') return 'full_mouth';
    if (subtype === 'localized' || subtype === 'periapical' || subtype === 'bitewing') return 'tooth';
    return '';
  }

  function humanFileSize(size) {
    const value = Number(size) || 0;
    if (value < 1024) return `${value} B`;
    if (value < 1024 * 1024) return `${Math.max(1, Math.round(value / 1024))} KB`;
    return `${(value / (1024 * 1024)).toFixed(value < 10 * 1024 * 1024 ? 1 : 0)} MB`;
  }

  class EvidenceCenter {
    constructor(root, options) {
      if (!root) throw new Error('SmylEvidenceCenter requiere un contenedor.');
      this.root = root;
      this.options = options || {};
      this.items = cleanItems(this.options.items);
      this.sourceState = cleanSourceState(this.options.sourceState);
      this.clinicalCategories = Array.isArray(this.options.categories) ? this.options.categories : [];
      this.suggestedCategories = Array.isArray(this.options.suggestions) ? this.options.suggestions : [];
      this.filter = 'all';
      this.typeFilter = 'all';
      this.stateFilter = 'all';
      this.scopeFilter = 'all';
      this.compare = { on: false, picked: [] };
      this.draft = { files: [] };
      this.returnFocus = null;
      this.renderShell();
      this.render();
    }

    renderShell() {
      this.root.classList.add('sec-root');
      this.root.replaceChildren();

      const head = element('header', 'sec-head');
      const copy = element('div', 'sec-head-copy');
      copy.append(element('span', 'sec-kicker', 'EXPEDIENTE DEL PACIENTE'), element('h2', '', 'Archivos clínicos'), element('p', '', 'Originales ordenados por categoría, fecha y tipo de estudio.'));
      this.addButton = button('Agregar evidencia', 'sec-primary sec-add', () => this.openAdd());
      head.append(copy, this.addButton);

      this.summary = element('div', 'sec-summary');
      this.facets = element('div', 'sec-facets');
      this.filters = element('section', 'sec-clinical-categories');
      this.filters.setAttribute('aria-label', 'Categorías clínicas del archivo');
      this.list = element('div', 'sec-list');
      this.list.setAttribute('aria-live', 'polite');
      this.root.append(head, this.summary, this.facets, this.filters, this.list);

      this.dialog = element('dialog', 'sec-dialog');
      this.dialog.setAttribute('aria-labelledby', 'sec-dialog-title');
      this.dialog.addEventListener('cancel', event => {
        event.preventDefault();
        this.closeAdd();
      });
      document.body.append(this.dialog);

      this.categoryDialog = element('dialog', 'sec-category-dialog');
      this.categoryDialog.addEventListener('cancel', event => {
        event.preventDefault();
        this.closeCategoryDialog();
      });
      document.body.append(this.categoryDialog);
    }

    render() {
      this.root.dataset.empty = String(this.items.length === 0);
      this.renderSummary();
      this.renderFacets();
      this.renderFilters();
      this.renderList();
    }

    visibleItems() {
      return this.items.filter(item => {
        if (this.typeFilter !== 'all' && item.modality !== this.typeFilter) return false;
        if (this.stateFilter !== 'all' && item.status !== this.stateFilter) return false;
        if (this.scopeFilter === 'encounter' && !this.inEncounter(item)) return false;
        if (this.filter === 'all') return true;
        if (this.filter === 'uncategorized') return !item.categoryIds.length;
        return item.categoryIds.includes(this.filter);
      });
    }

    compareKey(item) { return `${item.id}\u001f${item.modality}`; }

    // Atención abierta (Revisión profesional fase 2): la integración decide qué evidencia pertenece a la evaluación de hoy.
    encounter() { try { return this.options.getEncounter?.() || null; } catch { return null; } }
    inEncounter(item) { try { return !!this.encounter() && !!this.options.isInEncounter?.(item); } catch { return false; } }

    openCompare() {
      const chosen = this.compare.picked.map(key => this.items.find(item => this.compareKey(item) === key)).filter(Boolean);
      if (chosen.length !== 2) return;
      chosen.sort((a, b) => (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0));
      const dialog = this.compareDialog || (this.compareDialog = Object.assign(element('dialog', 'sec-dialog sec-compare-dialog'), {}));
      if (!dialog.isConnected) {
        dialog.setAttribute('aria-labelledby', 'sec-compare-title');
        dialog.addEventListener('cancel', event => { event.preventDefault(); dialog.close(); });
        document.body.append(dialog);
      }
      dialog.replaceChildren();
      const head = element('header', 'sec-dialog-head');
      const title = element('div');
      title.append(element('span', 'sec-kicker', 'EVIDENCIA CLÍNICA'), element('h2', '', 'Comparar fotografías'));
      title.querySelector('h2').id = 'sec-compare-title';
      head.append(title, button('Cerrar', 'sec-close', () => dialog.close()));
      const body = element('div', 'sec-dialog-body');
      const grid = element('div', 'sec-compare-grid');
      chosen.forEach((item, index) => {
        const figure = element('figure', 'sec-compare-figure');
        const frame = element('div', 'sec-compare-frame');
        frame.append(element('span', 'sec-compare-wait', 'Cargando…'));
        Promise.resolve(this.options.getThumbnail(item)).then(url => {
          if (!url || !frame.isConnected) { frame.replaceChildren(element('span', 'sec-compare-wait', 'No se pudo cargar la imagen.')); return; }
          const image = element('img');
          image.alt = item.title || 'Fotografía clínica';
          image.addEventListener('load', () => frame.replaceChildren(image), { once: true });
          image.addEventListener('error', () => frame.replaceChildren(element('span', 'sec-compare-wait', 'No se pudo cargar la imagen.')), { once: true });
          image.src = url;
        }).catch(() => frame.replaceChildren(element('span', 'sec-compare-wait', 'No se pudo cargar la imagen.')));
        const when = item.date ? new Date(`${item.date}T12:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Sin fecha';
        const caption = element('figcaption');
        caption.append(element('span', 'sec-kicker', index === 0 ? 'ANTES' : 'DESPUÉS'), element('strong', '', item.title || 'Fotografía clínica'), element('small', '', when));
        figure.append(frame, caption);
        grid.append(figure);
      });
      body.append(grid, element('p', 'sec-file-help', 'Son los originales, sin modificar. La comparación no guarda nada ni cambia el expediente.'));
      dialog.append(head, body);
      if (!dialog.open) dialog.showModal();
    }

    renderFacets() {
      this.facets.replaceChildren();
      if (!this.items.length) { this.facets.hidden = true; return; }
      this.facets.hidden = false;
      const types = [['all', 'Todo'], ['radiograph_2d', 'Radiografías'], ['photograph', 'Fotografías'], ['document', 'Documentos']];
      const states = [['all', 'Cualquier estado'], ['draft', 'Sin revisar'], ['review', 'En revisión'], ['signed', 'Revisadas'], ['filed', 'Archivados']];
      const group = (label, options, key, countOf) => {
        const host = element('div', 'sec-facet');
        host.setAttribute('role', 'group');
        host.setAttribute('aria-label', label);
        options.forEach(([id, name]) => {
          const count = countOf(id);
          if (id !== 'all' && !count && this[key] !== id) return;
          const chip = button('', 'sec-facet-chip', () => { this[key] = id; this.renderFacets(); this.renderList(); });
          chip.setAttribute('aria-pressed', String(this[key] === id));
          chip.append(element('span', '', name), element('b', '', String(count)));
          host.append(chip);
        });
        return host;
      };
      this.facets.append(
        group('Filtrar por tipo de archivo', types, 'typeFilter', id => id === 'all' ? this.items.length : this.items.filter(item => item.modality === id).length),
        group('Filtrar por estado de revisión', states, 'stateFilter', id => id === 'all' ? this.items.length : this.items.filter(item => item.status === id).length)
      );
      const encounter = this.encounter();
      if (!encounter && this.scopeFilter !== 'all') this.scopeFilter = 'all';
      if (encounter) {
        this.facets.append(group('Filtrar por atención', [['all', 'Todo el historial'], ['encounter', encounter.label || 'Esta atención']], 'scopeFilter',
          id => id === 'all' ? this.items.length : this.items.filter(item => this.inEncounter(item)).length));
      }
      const photos = this.items.filter(item => item.modality === 'photograph');
      if (photos.length >= 2 && this.options.getThumbnail) {
        const toggle = button(this.compare.on ? 'Cancelar comparación' : 'Comparar fotos', 'sec-facet-compare', () => {
          this.compare = { on: !this.compare.on, picked: [] };
          if (this.compare.on) this.typeFilter = 'photograph';
          this.renderFacets();
          this.renderList();
        });
        toggle.setAttribute('aria-pressed', String(this.compare.on));
        this.facets.append(toggle);
        if (this.compare.on) {
          const go = button(`Ver comparación (${this.compare.picked.length} de 2)`, 'sec-primary sec-compare-go', () => this.openCompare());
          go.disabled = this.compare.picked.length !== 2;
          this.facets.append(go);
        }
      }
      if (this.typeFilter !== 'all' || this.stateFilter !== 'all') {
        this.facets.append(button('Limpiar filtros', 'sec-facet-clear', () => { this.typeFilter = 'all'; this.stateFilter = 'all'; this.renderFacets(); this.renderList(); }));
      }
    }

    renderSummary() {
      const pending = this.items.filter(item => item.status === 'draft' || item.status === 'review').length;
      const uncategorized = this.items.filter(item => !item.categoryIds.length).length;
      this.summary.replaceChildren();
      [[this.items.length, this.items.length === 1 ? 'archivo' : 'archivos'], [uncategorized, 'sin categoría'], [pending, 'por revisar']].forEach(([value, label]) => {
        const metric = element('span', 'sec-metric');
        metric.append(element('strong', '', String(value)), element('small', '', label));
        this.summary.append(metric);
      });
    }

    renderFilters() {
      this.filters.replaceChildren();
      const active = this.clinicalCategories.filter(category => !category.archived);
      const activeTemplates = new Set(active.map(category => category.templateKey).filter(Boolean));
      const suggestions = this.suggestedCategories.filter(category => !activeTemplates.has(category.key));
      const head = element('header', 'sec-category-head');
      const copy = element('div');
      copy.append(element('span', 'sec-kicker', 'MIS CATEGORÍAS'), element('h3', '', 'Organiza el archivo a tu manera'), element('p', '', 'Las categorías no cambian ni duplican el original.'));
      const create = button('Nueva categoría', 'sec-category-create', () => this.openCreateCategory());
      head.append(copy, create);
      const chips = element('div', 'sec-category-chips');
      chips.setAttribute('role', 'group');
      chips.setAttribute('aria-label', 'Filtrar archivos por categoría clínica');
      const options = [
        { id: 'all', name: 'Todo', count: this.items.length },
        { id: 'uncategorized', name: 'Sin categoría', count: this.items.filter(item => !item.categoryIds.length).length },
        ...active.map(category => ({
          id: category.id,
          name: category.name,
          count: this.items.filter(item => item.categoryIds.includes(category.id)).length
        }))
      ];
      const visibleOptions = options.filter((option, index) => index === 0 || option.count > 0 || this.filter === option.id);
      const primaryOptions = visibleOptions.slice(0, 4);
      const overflowOptions = visibleOptions.slice(4);
      const renderCategoryControl = (option, host, compact = false) => {
        const tab = button('', 'sec-category-chip', () => {
          this.filter = option.id;
          this.renderFilters();
          this.renderList();
        });
        if (compact) tab.classList.add('sec-category-chip-overflow');
        tab.setAttribute('aria-pressed', String(this.filter === option.id));
        tab.append(element('span', '', option.name), element('b', '', String(option.count)));
        host.append(tab);
      };
      primaryOptions.forEach(option => renderCategoryControl(option, chips));
      this.filters.append(head, chips);
      if (overflowOptions.length) {
        const more = element('details', 'sec-category-more');
        more.append(element('summary', '', `Más categorías (${overflowOptions.length})`));
        const moreList = element('div', 'sec-category-more-list');
        overflowOptions.forEach(option => renderCategoryControl(option, moreList, true));
        more.append(moreList);
        this.filters.append(more);
      }
      if (this.options.onArchiveCategory && active.length) {
        const manage = element('details', 'sec-manage-categories');
        manage.append(element('summary', '', 'Ocultar categorías'));
        const manageList = element('ul', 'sec-manage-list');
        active.forEach(category => {
          const row = element('li');
          const hide = button('Ocultar', 'sec-manage-hide', async () => {
            hide.disabled = true;
            hide.textContent = 'Ocultando…';
            try { await this.options.onArchiveCategory(category); } catch (error) {
              hide.disabled = false;
              hide.textContent = 'Ocultar';
              this.options.onCategoryError?.(error);
            }
          });
          hide.setAttribute('aria-label', `Ocultar la categoría ${category.name}`);
          row.append(element('span', '', category.name), hide);
          manageList.append(row);
        });
        manage.append(element('p', 'sec-file-help', 'Los archivos ya clasificados conservan su historial. Puedes volver a activarla desde «Categorías sugeridas» o creándola de nuevo.'), manageList);
        this.filters.append(manage);
      }
      if (suggestions.length) {
        const suggested = element('details', 'sec-suggested-categories');
        const suggestedCopy = element('summary');
        suggestedCopy.append(element('strong', '', 'Categorías sugeridas'), element('small', '', `${suggestions.length} disponibles`));
        const suggestedChips = element('div', 'sec-suggested-chips');
        suggestions.forEach(category => {
          const control = button(`+ ${category.name}`, 'sec-suggested-chip', () => this.activateSuggestion(category, control));
          control.setAttribute('aria-label', `Activar categoría ${category.name}`);
          suggestedChips.append(control);
        });
        suggested.append(suggestedCopy, suggestedChips);
        this.filters.append(suggested);
      }
    }

    renderList() {
      this.list.replaceChildren();
      const visible = this.visibleItems(), source = this.sourceState;
      const retry = () => this.options.onRetry?.();
      if (source.failed.length && this.items.length) {
        const notice = element('section', 'sec-source-notice');
        notice.setAttribute('role', 'status');
        notice.append(element('p', '', `No se pudo cargar: ${source.failed.join(', ')}. Lo que ves puede estar incompleto; no se borró ningún archivo.`));
        if (this.options.onRetry) notice.append(button('Reintentar', 'sec-secondary', retry));
        this.list.append(notice);
      }
      if (!this.items.length && (source.failed.length || source.loading)) {
        const empty = element('section', 'sec-empty');
        empty.dataset.state = source.failed.length ? 'error' : 'loading';
        if (source.failed.length) {
          empty.append(icon('document'), element('h3', '', 'No pudimos cargar la evidencia'), element('p', '', `Falló: ${source.failed.join(', ')}. Revisa la conexión e inténtalo de nuevo; no se borró ningún archivo.`));
          if (this.options.onRetry) empty.append(button('Reintentar', 'sec-primary sec-empty-primary', retry));
        } else {
          empty.append(icon('document'), element('h3', '', 'Cargando evidencia clínica'), element('p', '', 'Estamos consultando fotografías, radiografías y documentos del paciente.'));
        }
        this.list.append(empty);
        return;
      }
      if (!visible.length) {
        const empty = element('section', 'sec-empty');
        const selectedCategory = this.clinicalCategories.find(category => category.id === this.filter);
        const archiveEmpty = this.items.length === 0;
        const title = archiveEmpty
          ? 'Aún no hay evidencia clínica'
          : this.filter === 'all'
            ? 'Ningún archivo coincide con los filtros'
            : this.filter === 'uncategorized'
              ? 'Todo está clasificado'
              : `Sin archivos en ${selectedCategory?.name || 'esta categoría'}`;
        const description = archiveEmpty
          ? 'Agrega radiografías, fotografías o documentos. El original se conserva una sola vez.'
          : this.filter === 'all'
            ? 'Prueba con otro tipo o estado, o limpia los filtros.'
            : this.filter === 'uncategorized'
              ? 'Todos los archivos ya tienen una categoría clínica.'
              : 'Esta categoría todavía no contiene archivos.';
        empty.append(icon('document'), element('h3', '', title), element('p', '', description));
        if (archiveEmpty) empty.append(button('Agregar evidencia', 'sec-primary sec-empty-primary', () => this.openAdd()));
        else empty.append(button('Ver todo el archivo', 'sec-secondary sec-empty-primary', () => {
          this.filter = 'all';
          this.typeFilter = 'all';
          this.stateFilter = 'all';
          this.renderFacets();
          this.renderFilters();
          this.renderList();
        }));
        this.list.append(empty);
        return;
      }

      visible.forEach(item => {
        const category = categoryById(item.modality);
        const card = element('article', 'sec-study');
        card.dataset.status = item.status;
        const main = element('div', 'sec-study-main');
        const tile = icon(category.icon);
        if (item.modality !== 'document' && this.options.getThumbnail) {
          Promise.resolve(this.options.getThumbnail(item)).then(url => {
            if (!url || !tile.isConnected) return;
            const image = element('img');
            image.alt = '';
            image.addEventListener('load', () => { tile.replaceChildren(image); tile.dataset.loaded = 'true'; }, { once: true });
            image.src = url;
          }).catch(() => {});
        }
        main.append(tile);
        const copy = element('div');
        copy.append(element('span', 'sec-study-category', category.label), element('strong', '', item.title || typeLabel(category, item.subtype)));
        const metadata = [item.date ? new Date(`${item.date}T12:00:00`).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) : 'Sin fecha', item.region || 'Sin región vinculada'].join(' · ');
        copy.append(element('small', '', metadata));
        const categoryRow = element('div', 'sec-study-categories');
        const assigned = item.categoryIds.map(id => this.clinicalCategories.find(entry => entry.id === id)).filter(Boolean);
        if (assigned.length) assigned.forEach(entry => categoryRow.append(element('span', 'sec-study-category-chip', entry.name)));
        else categoryRow.append(element('span', 'sec-study-category-chip is-empty', 'Sin categoría'));
        const linked = this.inEncounter(item);
        if (linked) categoryRow.append(element('span', 'sec-study-category-chip sec-study-encounter-chip', 'En esta atención'));
        let pastEncounters = [];
        try { pastEncounters = this.options.encounterHistory?.(item) || []; } catch { pastEncounters = []; }
        pastEncounters.slice(0, 2).forEach(label => categoryRow.append(element('span', 'sec-study-category-chip sec-study-encounter-chip is-past', label)));
        if (pastEncounters.length > 2) categoryRow.append(element('span', 'sec-study-category-chip sec-study-encounter-chip is-past', `+${pastEncounters.length - 2} atenciones`));
        copy.append(categoryRow);
        const reviewable = (item.modality === 'radiograph_2d' || item.modality === 'photograph') && item.status !== 'filed';
        if (reviewable) {
          const reviewCopy = item.pendingSuggestions > 0
            ? `${item.pendingSuggestions} ${item.pendingSuggestions === 1 ? 'sugerencia pendiente' : 'sugerencias pendientes'} de revisión profesional`
            : item.status === 'signed'
              ? 'Revisada por el profesional'
              : 'Aún sin revisión profesional';
          const progress = element('span', 'sec-study-review', reviewCopy);
          if (item.quality) progress.dataset.quality = item.quality;
          copy.append(progress);
        }
        main.append(copy);
        if (this.compare.on && item.modality === 'photograph') {
          const key = this.compareKey(item);
          const pick = Object.assign(element('input', 'sec-compare-pick'), { type: 'checkbox', checked: this.compare.picked.includes(key) });
          pick.setAttribute('aria-label', `Elegir ${item.title || 'fotografía'} para comparar`);
          pick.addEventListener('change', () => {
            const rest = this.compare.picked.filter(value => value !== key);
            this.compare.picked = pick.checked ? [...rest, key].slice(-2) : rest;
            this.renderFacets();
            this.renderList();
          });
          card.dataset.picked = String(pick.checked);
          card.prepend(pick);
        }
        const state = element('span', 'sec-status', statusLabel(item.status));
        state.dataset.tone = item.status;
        const actions = element('div', 'sec-study-actions');
        // Un solo verbo para revisar. Lo que no se revisa (documentos y archivos sueltos) solo se abre.
        const primaryLabel = reviewable
          ? item.pendingSuggestions > 0
            ? `Revisar ${item.pendingSuggestions} ${item.pendingSuggestions === 1 ? 'sugerencia' : 'sugerencias'}`
            : item.status === 'signed' ? 'Ver revisión' : 'Revisar'
          : 'Abrir';
        const primary = button(primaryLabel, 'sec-link sec-study-primary', () => this.options.onOpen?.(item));
        const more = element('details', 'sec-study-more');
        const moreSummary = element('summary', '', 'Más acciones');
        moreSummary.setAttribute('aria-label', `Más acciones para ${item.title || typeLabel(category, item.subtype)}`);
        const moreMenu = element('div', 'sec-study-more-menu');
        moreMenu.append(button('Clasificar', 'sec-study-menu-action', () => {
          more.open = false;
          this.openAssignment(item);
        }));
        const encounter = this.encounter();
        if (encounter?.canChange && this.options.onEncounterToggle) {
          moreMenu.append(button(linked ? 'Quitar de esta atención' : 'Ligar a esta atención', 'sec-study-menu-action', async event => {
            const control = event?.currentTarget;
            if (control) control.disabled = true;
            more.open = false;
            try { await this.options.onEncounterToggle(item, !linked); }
            catch (error) { this.options.onEncounterError?.(error); }
            finally { if (control) control.disabled = false; }
          }));
        }
        more.append(moreSummary, moreMenu);
        actions.append(primary, more);
        card.append(main, state, actions);
        this.list.append(card);
      });
    }

    async activateSuggestion(category, control) {
      if (!this.options.onActivateCategory) return;
      control.disabled = true;
      control.textContent = 'Activando…';
      try {
        await this.options.onActivateCategory(category);
      } catch (error) {
        control.disabled = false;
        control.textContent = `+ ${category.name}`;
        this.options.onCategoryError?.(error);
      }
    }

    openCreateCategory() {
      this.categoryDialog.replaceChildren();
      const form = element('form', 'sec-category-form');
      form.method = 'dialog';
      const head = element('header');
      const copy = element('div');
      copy.append(element('span', 'sec-kicker', 'NUEVA CATEGORÍA'), element('h2', '', 'Crea una categoría clínica'), element('p', '', 'Será visible para los profesionales de esta clínica.'));
      head.append(copy, button('Cerrar', 'sec-close', () => this.closeCategoryDialog()));
      const field = element('label', 'sec-category-name');
      const input = Object.assign(element('input'), { name: 'name', type: 'text', minLength: 2, maxLength: 48, required: true, placeholder: 'Ej. Odontopediatría' });
      field.append(element('span', '', 'Nombre'), input);
      const error = element('p', 'sec-inline-error');
      error.setAttribute('role', 'alert');
      const actions = element('footer');
      actions.append(button('Cancelar', 'sec-secondary', () => this.closeCategoryDialog()), Object.assign(element('button', 'sec-primary', 'Crear categoría'), { type: 'submit' }));
      form.append(head, field, error, actions);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const submit = form.querySelector('[type="submit"]');
        submit.disabled = true;
        try {
          await this.options.onCreateCategory?.(input.value);
          this.closeCategoryDialog();
        } catch (cause) {
          error.textContent = cause?.message || 'No se pudo crear la categoría.';
          submit.disabled = false;
        }
      });
      this.categoryDialog.append(form);
      if (typeof this.categoryDialog.showModal === 'function') this.categoryDialog.showModal();
      else this.categoryDialog.setAttribute('open', '');
      queueMicrotask(() => input.focus());
    }

    openAssignment(item) {
      const active = this.clinicalCategories.filter(category => !category.archived);
      this.categoryDialog.replaceChildren();
      const form = element('form', 'sec-category-form sec-assignment-form');
      const head = element('header');
      const copy = element('div');
      copy.append(element('span', 'sec-kicker', 'CLASIFICAR'), element('h2', '', item.title || typeLabel(categoryById(item.modality), item.subtype)), element('p', '', 'Puedes elegir más de una categoría. El original no cambia.'));
      head.append(copy, button('Cerrar', 'sec-close', () => this.closeCategoryDialog()));
      const choices = element('div', 'sec-assignment-choices');
      active.forEach(category => {
        const label = element('label', 'sec-assignment-choice');
        const input = Object.assign(element('input'), { type: 'checkbox', value: category.id, checked: item.categoryIds.includes(category.id) });
        label.append(input, element('span', '', category.name));
        choices.append(label);
      });
      if (!active.length) choices.append(element('p', 'sec-category-empty', 'Activa una sugerencia o crea una categoría primero.'));
      const error = element('p', 'sec-inline-error');
      error.setAttribute('role', 'alert');
      const actions = element('footer');
      actions.append(button('Cancelar', 'sec-secondary', () => this.closeCategoryDialog()), Object.assign(element('button', 'sec-primary', 'Guardar clasificación'), { type: 'submit', disabled: !active.length }));
      form.append(head, choices, error, actions);
      form.addEventListener('submit', async event => {
        event.preventDefault();
        const selected = [...choices.querySelectorAll('input:checked')].map(input => input.value);
        const submit = form.querySelector('[type="submit"]');
        submit.disabled = true;
        try {
          await this.options.onAssignCategories?.(item, selected);
          this.closeCategoryDialog();
        } catch (cause) {
          error.textContent = cause?.message || 'No se pudo guardar la clasificación.';
          submit.disabled = false;
        }
      });
      this.categoryDialog.append(form);
      if (typeof this.categoryDialog.showModal === 'function') this.categoryDialog.showModal();
      else this.categoryDialog.setAttribute('open', '');
      queueMicrotask(() => choices.querySelector('input')?.focus());
    }

    closeCategoryDialog() {
      if (this.categoryDialog.open && typeof this.categoryDialog.close === 'function') this.categoryDialog.close();
      else this.categoryDialog.removeAttribute('open');
    }

    /* ── Agregar evidencia: una sola pantalla ─────────────────────────────────────────────────────────────
       Tipo (radiografía, fotografías o documento) + archivos (varios a la vez) + categoría y fecha, y un solo «Guardar».
       Cada archivo se guarda con el mismo contrato de siempre (options.onCreate con una carga por archivo). */
    quickModalities() {
      return ['radiograph_2d', 'photograph', 'document'].filter(id => {
        const raw = this.options.creationAvailability?.(id);
        return raw === undefined || (raw !== false && raw?.enabled !== false);
      });
    }

    quickTypes(modality) {
      const category = categoryById(modality);
      return category.types.filter(([id]) => {
        const raw = this.options.typeAvailability?.(modality, id);
        return raw === undefined || (raw !== false && raw?.enabled !== false);
      });
    }

    remembered() {
      try { return JSON.parse(global.sessionStorage?.getItem('smyl-evidence-last') || '{}') || {}; } catch (_) { return {}; }
    }

    remember(patch) {
      try { global.sessionStorage?.setItem('smyl-evidence-last', JSON.stringify({ ...this.remembered(), ...patch })); } catch (_) { /* sin almacenamiento: no se recuerda */ }
    }

    defaultSubtype(modality) {
      const types = this.quickTypes(modality).map(([id]) => id);
      const saved = this.remembered().subtypes?.[modality];
      if (saved && types.includes(saved)) return saved;
      const fallback = { photograph: 'intraoral_frontal', radiograph_2d: 'periapical', document: 'other' }[modality];
      return types.includes(fallback) ? fallback : (types[0] || 'other');
    }

    openAdd(preselectedModality, opts) {
      this.returnFocus = document.activeElement;
      const available = this.quickModalities();
      const memory = this.remembered();
      const modality = available.includes(preselectedModality) ? preselectedModality
        : available.includes(memory.modality) ? memory.modality
        : (available[0] || 'photograph');
      const active = new Set(this.clinicalCategories.filter(category => !category.archived).map(category => category.id));
      const wanted = this.clinicalCategories.some(category => !category.archived && category.id === this.filter)
        ? [this.filter]
        : (Array.isArray(memory.categoryIds) ? memory.categoryIds.filter(id => active.has(id)) : []);
      // Datos que la Consulta ya conoce: nombre del paciente (solo para mostrar) y primera pieza (solo si es FDI válida).
      const patientName = String(opts?.patientName || '').replace(/\s+/g, ' ').trim().slice(0, 120);
      const tooth = String(opts?.tooth || '').trim();
      const toothOk = /^([1-4][1-8]|[5-8][1-5])$/.test(tooth);
      this.draft = { modality, files: [], date: '', categoryIds: wanted, regionPreset: toothOk ? 'tooth' : '', tooth: toothOk ? tooth : '', teeth: toothOk ? tooth : '', title: '', patientName, toothPrefilled: toothOk };
      this.releasePreview();
      this.renderAdd();
      if (typeof this.dialog.showModal === 'function') this.dialog.showModal();
      else this.dialog.setAttribute('open', '');
      queueMicrotask(() => this.dialog.querySelector('.sec-drop-pick')?.focus?.());
    }

    closeAdd() {
      if (this.dialog.open && typeof this.dialog.close === 'function') this.dialog.close();
      else this.dialog.removeAttribute('open');
      this.releasePreview();
      this.returnFocus?.focus?.();
    }

    releasePreview() {
      // Registro de miniaturas: se revoca todo lo creado (al re-renderizar, quitar, cerrar o guardar).
      (this.previewUrls || []).forEach(url => { try { global.URL?.revokeObjectURL?.(url); } catch (_) { /* ya revocada */ } });
      this.previewUrls = [];
      (this.draft?.files || []).forEach(entry => { entry.previewUrl = ''; });
    }

    addFiles(fileList, errorNode) {
      const category = categoryById(this.draft.modality);
      const accept = String(category.fileAccept || '').split(',').map(value => value.trim()).filter(Boolean);
      const limit = (this.draft.modality === 'photograph' ? 10 : 20) * 1048576;
      const single = this.draft.modality === 'radiograph_2d';
      const rejected = [];
      [...(fileList || [])].forEach(file => {
        if (!file) return;
        if (single) { this.releasePreview(); this.draft.files = []; }
        if (this.draft.files.length >= 10) { rejected.push(`${file.name}: máximo 10 archivos a la vez`); return; }
        if (accept.length && !accept.includes(file.type)) { rejected.push(`${file.name}: formato no permitido`); return; }
        if (!file.size || file.size > limit) { rejected.push(`${file.name}: debe pesar hasta ${limit / 1048576} MB`); return; }
        if (this.draft.files.some(entry => entry.file.name === file.name && entry.file.size === file.size && entry.file.lastModified === file.lastModified)) return;
        this.draft.files.push({ id: `f${Date.now().toString(36)}${this.draft.files.length}`, file, subtype: this.defaultSubtype(this.draft.modality), auto: true, previewUrl: '' });
      });
      errorNode.textContent = rejected.length ? `No se agregó: ${rejected.join(' · ')}.` : '';
      this.renderAdd();
    }

    renderAdd() {
      const modality = this.draft.modality, category = categoryById(modality), isRadiograph = modality === 'radiograph_2d';
      const keepScroll = this.dialog.querySelector('.sec-dialog-body')?.scrollTop || 0;
      this.releasePreview();
      this.dialog.replaceChildren();
      const head = element('header', 'sec-dialog-head');
      const title = element('div');
      title.append(element('span', 'sec-kicker', 'EVIDENCIA CLÍNICA'), element('h2', '', 'Agregar evidencia'));
      title.querySelector('h2').id = 'sec-dialog-title';
      if (this.draft.patientName) { const who = element('p', 'sec-file-help sec-dialog-patient', `Paciente: ${this.draft.patientName}`); title.append(who); }
      head.append(title, button('Cerrar', 'sec-close', () => this.closeAdd()));
      const body = element('div', 'sec-dialog-body');
      const form = element('form', 'sec-form sec-quickadd');
      const error = element('p', 'sec-inline-error');
      error.setAttribute('role', 'alert');
      form.addEventListener('submit', event => { event.preventDefault(); this.submitQuick(form, error); });

      // 1 · Tipo
      const kind = element('fieldset', 'sec-seg');
      kind.append(element('legend', 'sec-panel-label', 'QUÉ VAS A AGREGAR'));
      const row = element('div', 'sec-seg-row');
      this.quickModalities().forEach(id => {
        const option = button('', 'sec-seg-option', () => {
          if (this.draft.modality === id) return;
          this.releasePreview();
          this.draft.modality = id;
          this.draft.files = [];
          this.remember({ modality: id });
          this.renderAdd();
        });
        option.setAttribute('aria-pressed', String(id === modality));
        option.dataset.modality = id;
        option.append(icon(categoryById(id).icon), element('span', '', ({ radiograph_2d: 'Radiografía', photograph: 'Fotografías', document: 'Documento' })[id]));
        row.append(option);
      });
      kind.append(row, element('p', 'sec-file-help', ({
        radiograph_2d: 'Periapical, aleta de mordida o panorámica en JPG o PNG. Si es un PDF, agrégalo como Documento.',
        photograph: 'Fotos tal como están (JPG, PNG o WebP). Puedes elegir varias a la vez.',
        document: 'Informes, referencias, laboratorio o consentimientos (PDF, JPG o PNG). Puedes elegir varios.'
      })[modality]));

      // 2 · Archivos
      const files = element('section', 'sec-quick-files');
      files.append(element('span', 'sec-panel-label', isRadiograph ? 'ARCHIVO ORIGINAL' : 'ARCHIVOS ORIGINALES'));
      const input = Object.assign(element('input', 'sec-file-input'), { type: 'file', accept: category.fileAccept || '', multiple: !isRadiograph });
      input.setAttribute('aria-label', 'Seleccionar archivos originales');
      input.addEventListener('change', () => { this.addFiles(input.files, error); });
      const picks = element('div', 'sec-drop');
      const pick = button(this.draft.files.length ? (isRadiograph ? 'Cambiar archivo' : 'Agregar más archivos') : (isRadiograph ? 'Elegir archivo' : 'Elegir archivos'), 'sec-primary sec-drop-pick', () => { input.removeAttribute('capture'); input.click(); });
      picks.append(pick);
      if (modality === 'photograph' || isRadiograph) picks.append(button('Tomar foto', 'sec-secondary sec-drop-camera', () => { input.setAttribute('capture', 'environment'); input.click(); }));
      picks.append(input);
      ['dragenter', 'dragover'].forEach(name => picks.addEventListener(name, event => { event.preventDefault(); picks.dataset.over = 'true'; }));
      ['dragleave', 'drop'].forEach(name => picks.addEventListener(name, event => { event.preventDefault(); picks.dataset.over = 'false'; }));
      picks.addEventListener('drop', event => { this.addFiles(event.dataTransfer?.files, error); });
      files.append(picks);
      const list = element('ul', 'sec-quick-list');
      this.draft.files.forEach(entry => {
        const item = element('li', 'sec-quick-file');
        const thumb = element('span', 'sec-quick-thumb');
        if (entry.file.type?.startsWith('image/') && global.URL?.createObjectURL) {
          entry.previewUrl = global.URL.createObjectURL(entry.file);
          (this.previewUrls ||= []).push(entry.previewUrl);
          const image = element('img');
          image.src = entry.previewUrl;
          image.alt = `Vista previa de ${entry.file.name || 'archivo'}`;
          image.addEventListener('load', () => {
            // Una radiografía muy ancha casi siempre es panorámica: se propone, la persona puede cambiarlo.
            if (isRadiograph && entry.auto && image.naturalHeight && image.naturalWidth / image.naturalHeight > 1.8 && this.quickTypes(modality).some(([id]) => id === 'panoramic')) {
              entry.subtype = 'panoramic';
              const select = item.querySelector('select');
              if (select) select.value = 'panoramic';
              item.querySelectorAll('.sec-quick-radio').forEach(chip => { chip.setAttribute('aria-checked', String(chip.dataset.type === 'panoramic')); chip.tabIndex = chip.dataset.type === 'panoramic' ? 0 : -1; });
            }
          }, { once: true });
          thumb.append(image);
        } else if (/pdf/i.test(entry.file.type || '') || /\.pdf$/i.test(entry.file.name || '')) {
          thumb.append(element('span', 'sec-quick-thumb-label', 'PDF'));
        } else thumb.append(icon(category.icon));
        const meta = element('span', 'sec-quick-meta');
        meta.append(element('strong', '', entry.file.name || 'Archivo'), element('small', '', humanFileSize(entry.file.size)));
        let typeControl;
        const chipTypes = isRadiograph ? this.quickTypes(modality).filter(([id]) => ['periapical', 'bitewing', 'panoramic'].includes(id)) : [];
        if (chipTypes.length) {
          typeControl = element('div', 'sec-quick-radios');
          typeControl.setAttribute('role', 'radiogroup');
          typeControl.setAttribute('aria-label', `Tipo de radiografía de ${entry.file.name || 'archivo'}`);
          const chips = [];
          const choose = (id, focus) => {
            entry.subtype = id; entry.auto = false;
            this.remember({ subtypes: { ...(this.remembered().subtypes || {}), [modality]: id } });
            chips.forEach(chip => { const on = chip.dataset.type === id; chip.setAttribute('aria-checked', String(on)); chip.tabIndex = on ? 0 : -1; if (on && focus) chip.focus(); });
          };
          chipTypes.forEach(([id, label], position) => {
            const chip = element('button', 'sec-quick-radio', label);
            chip.type = 'button';
            chip.dataset.type = id;
            chip.setAttribute('role', 'radio');
            const on = entry.subtype === id;
            chip.setAttribute('aria-checked', String(on));
            chip.tabIndex = on || (!chipTypes.some(([value]) => value === entry.subtype) && position === 0) ? 0 : -1;
            chip.addEventListener('click', () => choose(id, false));
            chip.addEventListener('keydown', event => {
              const step = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 })[event.key];
              if (!step) return;
              event.preventDefault();
              choose(chipTypes[(position + step + chipTypes.length) % chipTypes.length][0], true);
            });
            chips.push(chip);
            typeControl.append(chip);
          });
        } else {
          const select = element('select', 'sec-quick-type');
          select.setAttribute('aria-label', `${isRadiograph ? 'Tipo de radiografía' : modality === 'photograph' ? 'Vista de la fotografía' : 'Tipo de documento'} de ${entry.file.name || 'archivo'}`);
          const groups = new Map();
          this.quickTypes(modality).forEach(([id, label]) => {
            const group = modality === 'photograph' ? typeGroup(category, id) : '';
            if (!groups.has(group)) groups.set(group, []);
            groups.get(group).push(Object.assign(element('option', '', label), { value: id }));
          });
          groups.forEach((options, label) => {
            if (!label) { options.forEach(option => select.append(option)); return; }
            const optgroup = element('optgroup');
            optgroup.label = label;
            options.forEach(option => optgroup.append(option));
            select.append(optgroup);
          });
          select.value = entry.subtype;
          select.addEventListener('change', () => { entry.subtype = select.value; entry.auto = false; this.remember({ subtypes: { ...(this.remembered().subtypes || {}), [modality]: select.value } }); });
          typeControl = select;
        }
        const remove = button('Quitar', 'sec-quick-remove', () => {
          this.releasePreview();
          this.draft.files = this.draft.files.filter(value => value !== entry);
          this.renderAdd();
        });
        remove.setAttribute('aria-label', `Quitar ${entry.file.name || 'archivo'}`);
        item.append(thumb, meta, typeControl, remove);
        if (entry.error) { item.dataset.failed = 'true'; item.append(element('p', 'sec-quick-file-error', entry.error)); }
        list.append(item);
      });
      files.append(list);

      // 3 · Fecha, categoría y datos opcionales
      const details = element('section', 'sec-quick-details');
      const dateField = element('label', 'sec-field');
      const dateInput = Object.assign(element('input'), { type: 'date', name: 'date', required: !isRadiograph, value: this.draft.date || (isRadiograph ? '' : clinicToday(this.options.getTimeZone?.())) });
      dateInput.addEventListener('change', () => { this.draft.date = dateInput.value; });
      dateField.append(element('span', '', isRadiograph ? 'Fecha del estudio · opcional' : 'Fecha'), dateInput);
      details.append(dateField);
      const active = this.clinicalCategories.filter(item => !item.archived);
      const categories = element('div', 'sec-field sec-quick-categories');
      categories.append(element('span', '', 'Categoría · opcional'));
      if (active.length) {
        const chips = element('div', 'sec-quick-chips');
        chips.setAttribute('role', 'group');
        chips.setAttribute('aria-label', 'Categoría clínica del archivo');
        active.forEach(item => {
          const chip = button(item.name, 'sec-quick-chip', () => {
            const chosen = new Set(this.draft.categoryIds);
            if (chosen.has(item.id)) chosen.delete(item.id); else chosen.add(item.id);
            this.draft.categoryIds = [...chosen];
            this.remember({ categoryIds: this.draft.categoryIds });
            chip.setAttribute('aria-pressed', String(chosen.has(item.id)));
          });
          chip.setAttribute('aria-pressed', String(this.draft.categoryIds.includes(item.id)));
          chips.append(chip);
        });
        categories.append(chips);
      } else {
        categories.append(element('small', '', 'Todavía no hay categorías. Podrás clasificar después desde «Más acciones».'));
      }
      details.append(categories);
      const more = element('details', 'sec-quick-more');
      more.append(element('summary', '', 'Más datos · opcional'));
      if (this.draft.toothPrefilled) more.open = true;
      const moreFields = element('div', 'sec-field-grid');
      const titleField = element('label', 'sec-field sec-field-wide');
      const titleInput = Object.assign(element('input'), { type: 'text', name: 'title', maxLength: 120, value: this.draft.title || '', placeholder: 'Ej. Valoración inicial' });
      titleInput.addEventListener('input', () => { this.draft.title = titleInput.value; });
      titleField.append(element('span', '', this.draft.files.length > 1 ? 'Nombre descriptivo · se usa el nombre del archivo' : 'Nombre descriptivo'), titleInput);
      if (this.draft.files.length > 1) titleInput.disabled = true;
      moreFields.append(titleField);
      if (isRadiograph) {
        // Piezas a las que se liga la radiografía (se guardan aparte, con smyl_set_dental_study_teeth); opcional.
        const teethField = element('label', 'sec-field sec-field-wide sec-teeth-field');
        const teethInput = Object.assign(element('input'), { type: 'text', name: 'teeth', maxLength: 60, value: this.draft.teeth || '', placeholder: 'Ej. 36 o 36, 37' });
        teethInput.addEventListener('input', () => { this.draft.teeth = teethInput.value; });
        teethField.append(element('span', '', 'Piezas FDI (opcional)'), teethInput);
        moreFields.append(teethField);
      }
      if (!isRadiograph) {
        const regionField = element('label', 'sec-field');
        const regionSelect = element('select');
        regionSelect.name = 'regionPreset';
        REGION_OPTIONS.forEach(([value, label]) => regionSelect.append(Object.assign(element('option', '', label), { value })));
        regionSelect.value = this.draft.regionPreset || '';
        regionField.append(element('span', '', 'Región relacionada'), regionSelect);
        const toothField = element('label', 'sec-field sec-tooth-field');
        const toothInput = Object.assign(element('input'), { type: 'text', name: 'tooth', value: this.draft.tooth || '', maxLength: 2, inputMode: 'numeric', placeholder: 'Ej. 16 o 55 (temporal)' });
        toothField.append(element('span', '', 'Pieza FDI · permanente (11-48) o temporal (51-85)'), toothInput);
        const syncTooth = () => { toothField.hidden = regionSelect.value !== 'tooth'; this.draft.regionPreset = regionSelect.value; };
        regionSelect.addEventListener('change', syncTooth);
        toothInput.addEventListener('input', () => { this.draft.tooth = toothInput.value; });
        syncTooth();
        moreFields.append(regionField, toothField);
      }
      const appointments = isRadiograph ? [] : (this.options.getAppointments?.() || []);
      if (appointments.length) {
        const appointmentField = element('label', 'sec-field sec-field-wide');
        const appointmentSelect = element('select');
        appointmentSelect.name = 'appointmentId';
        appointmentSelect.append(Object.assign(element('option', '', 'Sin cita relacionada'), { value: '' }));
        appointments.forEach(item => appointmentSelect.append(Object.assign(element('option', '', item.label), { value: item.id })));
        appointmentSelect.value = appointments.some(item => item.id === this.draft.appointmentId) ? this.draft.appointmentId : '';
        appointmentSelect.addEventListener('change', () => { this.draft.appointmentId = appointmentSelect.value; });
        appointmentField.append(element('span', '', 'Cita relacionada'), appointmentSelect);
        moreFields.append(appointmentField);
      }
      more.append(moreFields);
      details.append(more);

      const status = element('p', 'sec-quick-status');
      status.setAttribute('role', 'status');
      status.setAttribute('aria-live', 'polite');
      const count = this.draft.files.length;
      const save = Object.assign(element('button', 'sec-primary sec-quick-save', isRadiograph ? 'Guardar radiografía' : count > 1 ? `Guardar ${count} archivos` : 'Guardar'), { type: 'submit' });
      save.disabled = !count;
      const footer = element('footer', 'sec-dialog-actions');
      footer.append(button('Cancelar', 'sec-secondary', () => this.closeAdd()), save);
      form.append(kind, error, files, details, status, footer);
      body.append(form);
      this.dialog.setAttribute('aria-describedby', 'sec-dialog-title');
      this.dialog.append(head, body);
      body.scrollTop = keepScroll;
    }

    async submitQuick(form, error) {
      const data = new FormData(form);
      const modality = this.draft.modality, category = categoryById(modality), isRadiograph = modality === 'radiograph_2d';
      this.draft.date = String(data.get('date') || '');
      this.draft.title = String(data.get('title') || '').trim();
      const preset = isRadiograph ? '' : String(data.get('regionPreset') || '');
      const tooth = isRadiograph ? '' : String(data.get('tooth') || '').trim();
      const entries = this.draft.files.slice();
      const teethRead = isRadiograph ? parseTeeth(String(data.get('teeth') || '')) : { teeth: [] };
      if (isRadiograph) this.draft.teeth = String(data.get('teeth') || '');
      if (!entries.length) { error.textContent = 'Elige al menos un archivo original.'; this.dialog.querySelector('.sec-drop-pick')?.focus?.(); return; }
      if (preset === 'tooth' && !/^([1-4][1-8]|[5-8][1-5])$/.test(tooth)) { error.textContent = 'Escribe una pieza FDI válida, por ejemplo 16, 21, 36 o 48; para un diente temporal, 55, 63, 74 u 85.'; form.elements.tooth?.focus(); return; }
      if (teethRead.error) { error.textContent = teethRead.error; form.elements.teeth?.focus(); return; }
      const region = isRadiograph ? '' : preset === 'tooth' ? `Pieza ${tooth}` : (REGION_LABELS[preset] || '');
      const categoryIds = [...new Set((this.draft.categoryIds || []).map(String).filter(Boolean))];
      error.textContent = '';
      this.dialog.dataset.busy = 'true';
      const controls = [...this.dialog.querySelectorAll('button, input, select')];
      controls.forEach(control => { control.disabled = true; });
      const status = this.dialog.querySelector('.sec-quick-status');
      const failed = [];
      let saved = 0;
      for (let index = 0; index < entries.length; index += 1) {
        const entry = entries[index];
        if (status) status.textContent = entries.length > 1 ? `Guardando ${index + 1} de ${entries.length}…` : 'Guardando…';
        const payload = {
          modality,
          subtype: entry.subtype,
          title: entries.length === 1 ? this.draft.title : '',
          date: this.draft.date,
          region,
          regionPreset: preset,
          tooth: preset === 'tooth' ? tooth : '',
          categoryIds,
          appointmentId: isRadiograph ? '' : String(data.get('appointmentId') || ''),
          file: entry.file,
          status: 'draft'
        };
        if (isRadiograph) payload.teeth = teethRead.teeth.slice();
        try {
          if (this.options.onCreate) await this.options.onCreate(payload);
          else this.root.dispatchEvent(new CustomEvent('smyl:evidence:create', { bubbles: true, detail: payload }));
          saved += 1;
          entry.saved = true;
        } catch (failure) {
          entry.error = failure?.message || 'No se pudo guardar este archivo. Intenta nuevamente.';
          failed.push(entry);
          if (isRadiograph) break;
        }
      }
      this.dialog.dataset.busy = 'false';
      if (!failed.length) { this.closeAdd(); return; }
      // Lo que no se pudo guardar se queda en la lista, con su motivo, para reintentar sin volver a elegirlo.
      this.releasePreview();
      this.draft.files = this.draft.files.filter(entry => !entry.saved);
      this.renderAdd();
      const target = this.dialog.querySelector('.sec-inline-error');
      if (target) {
        target.textContent = saved ? `Se guardaron ${saved} de ${entries.length}. Revisa los que faltan y vuelve a guardar.` : failed[0].error;
        target.tabIndex = -1;
        target.focus({ preventScroll: true });
      }
    }

    setItems(items, sourceState) {
      this.items = cleanItems(items);
      if (sourceState !== undefined) this.sourceState = cleanSourceState(sourceState);
      this.render();
    }

    setSourceState(sourceState) {
      this.sourceState = cleanSourceState(sourceState);
      this.renderList();
    }

    setCategories(categories, suggestions) {
      this.clinicalCategories = Array.isArray(categories) ? categories : [];
      this.suggestedCategories = Array.isArray(suggestions) ? suggestions : [];
      const activeIds = new Set(this.clinicalCategories.filter(category => !category.archived).map(category => category.id));
      if (!['all', 'uncategorized'].includes(this.filter) && !activeIds.has(this.filter)) this.filter = 'all';
      this.render();
    }

    destroy() {
      this.releasePreview();
      this.dialog.remove();
      this.categoryDialog.remove();
      this.root.replaceChildren();
      this.root.classList.remove('sec-root');
    }
  }

  global.SmylEvidenceCenter = Object.freeze({
    categories: CATEGORIES,
    mount(root, options) {
      return new EvidenceCenter(root, options);
    }
  });
})(window);
