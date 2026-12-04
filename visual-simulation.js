(function (root) {
  'use strict';
  const CONTRACT = 'visual-preview-v3-tooth-lock';
  let active = false;
  const constructionOf = options => options?.construction === 'monolithic' ? 'monolithic' : 'layered';
  const constructionLabel = value => value === 'monolithic' ? 'Monolítico' : 'Estratificado';
  const shadeDescriptions = {
    B1:'very high-value neutral ivory, the brightest natural shade in this guide, with less warmth than A1',
    A1:'light high-value warm ivory with restrained warm chroma; visibly cleaner and more luminous than C2, but never bleach-white',
    B2:'light ivory with a soft yellow warmth, slightly lower in value than A1',
    D2:'light ivory with a restrained red-warm nuance',
    A2:'medium-light warm ivory with more chroma and lower value than A1',
    C1:'light neutral ivory with a subtle gray cast and reduced yellow chroma',
    C2:'medium-value, low-chroma neutral gray ivory; distinctly less luminous, less warm and more muted than A1, but never blue or cyan',
    D4:'medium ivory with a discreet red-warm nuance',
    A3:'medium warm dentin shade with clearly greater chroma than A1',
    D3:'medium-low value warm ivory with a restrained reddish nuance',
    B3:'medium-low value ivory with evident yellow warmth',
    'A3.5':'deeper warm ivory from the A family with increased chroma',
    B4:'deep warm ivory with pronounced yellow chroma',
    C3:'deep, muted neutral ivory with a soft gray cast',
    A4:'deep high-chroma warm ivory from the A family',
    C4:'the deepest muted neutral-gray ivory in the C family',
    BL1:'maximum-value bleach white with minimal chroma; preserve ceramic depth and avoid a flat, opaque or blue-white result',
    BL2:'very luminous bleach white with low chroma and a restrained warm-neutral ceramic body',
    BL3:'luminous bleach white with slightly more chromatic depth than BL2 and natural incisal translucency',
    BL4:'the most natural and deepest of the four BL bleach shades, still visibly brighter than the natural Classical range',
    '0M1':'maximum-value bleach white with minimal chroma; keep optical depth and avoid a flat, opaque or blue-white result',
    '0M2':'luminous balanced bleach white with very low chroma and a restrained warm-neutral ceramic body',
    '0M3':'soft bleach white with slightly more chromatic depth than 0M2, still visibly brighter than the natural Classical range',
    '0.5M1':'very high-value bleach shade, nearly neutral, with slightly more depth than 0M1',
    '1M1':'high-value bleach shade with minimal chroma and delicate cervical warmth',
    '1M1.5':'high-value bleach shade with a restrained warm-neutral transition',
    '1M2':'bright bleach shade with soft chroma and natural incisal translucency',
    '1.5M2':'bright neutral bleach shade with controlled ceramic depth',
    '2M2':'balanced light bleach shade, still brighter than the natural Classical range',
    '2.5M2':'light bleach shade with discreet warmth and visible internal depth',
    '3M2':'mid-light bleach shade for a natural-looking bright result',
    '3.5M2':'controlled mid-light bleach shade with a neutral body',
    '4M2':'medium bleach-guide value with moderate chroma and no gray cast',
    '4.5M2':'medium-deep bleach-guide value with restrained warmth',
    '5M2':'deeper bleach-guide shade with natural chromatic presence',
    '5M2.5':'deep bleach-guide shade with increased chroma and preserved translucency',
    '5M3':'the lowest-value bleach-guide shade, with the greatest chromatic depth in this scale'
  };
  const currentBleachedCodes = new Set(['BL1','BL2','BL3','BL4']);
  const legacyBleachedCodes = new Set(['0M1','0M2','0M3','0.5M1','1M1','1M1.5','1M2','1.5M2','2M2','2.5M2','3M2','3.5M2','4M2','4.5M2','5M2','5M2.5','5M3']);
  const bleachedCodes = new Set([...currentBleachedCodes,...legacyBleachedCodes]);
  const classicalCodes = new Set(['B1','A1','B2','D2','A2','C1','C2','D4','A3','D3','B3','A3.5','B4','C3','A4','C4']);
  const shadeCodeOf = options => {
    const requested = options?.shade;
    const guide = options?.shadeGuide === 'bleached' || (!options?.shadeGuide && bleachedCodes.has(requested)) ? 'bleached' : 'classical';
    const allowed = guide === 'bleached' ? bleachedCodes : classicalCodes;
    return shadeDescriptions[requested] && allowed.has(requested) ? requested : (guide === 'bleached' ? 'BL2' : 'A1');
  };
  const shadeSystemOf = (options, code) => {
    if (options?.shadeSystem === 'Ivoclar Bleach BL' || options?.shadeSystem === 'VITA Bleached Shades' || options?.shadeSystem === 'VITA Bleachedguide 3D-MASTER' || options?.shadeSystem === 'VITA Bleached Shades / Bleachedguide 3D-MASTER' || options?.shadeSystem === 'VITA Classical') return options.shadeSystem;
    if (!bleachedCodes.has(code)) return 'VITA Classical';
    if (currentBleachedCodes.has(code)) return 'Ivoclar Bleach BL';
    if (code === '0M1') return 'VITA Bleached Shades / Bleachedguide 3D-MASTER';
    return ['0M2','0M3'].includes(code) ? 'VITA Bleached Shades' : 'VITA Bleachedguide 3D-MASTER';
  };
  const shadeLabelOf = (options, code) => {
    const system = shadeSystemOf(options, code);
    return system === 'VITA Classical' ? 'VITA ' + code + ' (VITA Classical)' : system + ' ' + code;
  };
  function prompt(options) {
    // Con un espacio entre dientes detectado (o confirmado) el bloque CONTACT CLOSURE NO se envía: se omite, no se «anula» con otra frase.
    const omitClosure=options.contactClosure==='omit';
    // «Aclarar»: solo color del esmalte. No usa la rama de carillas ni la oblicua (que mueve o rehace dientes).
    // «Aclarar» nunca se convierte en el prompt de carillas: si llegara materialOnly con whitening, se ignora (la imagen de origen ya es la foto original).
    if(options.mode==='whitening'&&root.SmylSmileModes){
      const whiteShade=shadeCodeOf(options),whiteSystem=shadeSystemOf(options,whiteShade);
      return root.SmylSmileModes.prompt(options,'TARGET SHADE — REQUIRED: approximate '+whiteSystem+' '+whiteShade+' as natural enamel color under the ORIGINAL light: '+shadeDescriptions[whiteShade]+'. Apply it consistently to every selected tooth. Keep subtle cervical warmth and incisal translucency so the teeth look natural, not a flat white filter. Preserve one photographic white balance across the whole image. This is a digital visual reference, not a calibrated shade measurement or a promise of a result.');
    }
    if(['left','right','tresCuartos','intraoralLeft','intraoralRight'].includes(options.targetView)&&!options.materialOnly){
      const arch=options.arch==='lower'?'lower':options.arch==='both'?'upper and lower':'upper';
      const align=options.mode==='alignment'||options.mode==='combined';
      const veneers=options.mode!=='alignment';
      const shade=shadeCodeOf(options),shadeLabel=shadeLabelOf(options,shade);
      return [
        'OBLIQUE DENTAL PHOTO EDIT. IMAGE 1 is the target photograph. Keep its actual camera angle, foreshortening, depth, jaw relationship, mouth opening and visible tooth sequence. Do not turn it into a frontal smile.',
        'Treat only confidently identifiable visible anterior crowns in the '+arch+' arch(es). Preserve the unselected arch, posterior teeth, gingiva, lips, retractors, skin, background, crop and illumination.',
        'Map each edited visible crown to its own source crown. Preserve distinct incisor, canine and premolar identities: do not give canines flat incisor edges or turn premolars into incisors. No fixed tooth count, bilateral template, mirrored far-side teeth, invented hidden teeth, merged crowns, split crowns or equal-width rectangular row. Preserve realistic depth-related overlap rather than making every tooth face the camera.',
        align?'MOVEMENT VERSUS PRESERVATION: preserve tooth identity and intrinsic dimensions, not the original projected silhouette or crooked pose. Projected width, contacts and visible overlap may change as a whole crown rotates. Cervical attachment pixels are not fixed anchors: reconcile only the immediate tooth/tissue junction of a moved crown while preserving overall gingival level, volume and texture. Do not simulate gum surgery. Evaluate the selected upper and lower arches separately, retaining their existing relationship.':'Keep the original crown axes and contacts.',
        align?'VISIBLE WHOLE-CROWN REPOSITIONING IS REQUIRED for every confidently identifiable selected anterior crown. Correct visible rotation, tipping, recession, projection and overlap by moving the cervical, middle and incisal portions together within the existing curved arch. Bring each displaced visible crown into a coherent depth sequence with its immediate neighbors and create plausible individual contacts and embrasures. The final result must show an unmistakable positional change, not merely whitening or smoother enamel. If one ambiguous crown cannot be moved without inventing anatomy, preserve that crown but still align every other confidently identified selected crown. Do not widen the arch, enlarge or shrink crowns, change their intrinsic shapes, or reconstruct hidden far-side surfaces.':'Preserve tooth positions; do not add alignment to this veneer-only request.',
        omitClosure?'':'CONTACT CLOSURE — REQUIRED: within every selected treated span, close every visible diastema and open proximal void. Every adjacent treated crown pair must meet through a natural contact area with no visible daylight, black corridor, triangular black hole or open gingival space below the contact. Achieve closure with conservative proximal ceramic contour and line-angle transitions inside the selected dental area. Keep each tooth independently readable through a very fine contact seam and a small incisal embrasure; never fuse crowns into one white plate, paint over gingiva, widen the arch or invent a tooth.',
        veneers?'AFTER the requested positional correction, apply finished veneer contours and individualized ceramic optics to each selected identifiable anterior surface. The output must communicate both the new crown positions and the ceramic restoration; a color-only or whitening-only result is a failed output. Preserve size hierarchy, individual line angles, embrasures and canine character. '+(options.current?'Keep the original color.':'Approximate '+shadeLabel+': '+shadeDescriptions[shade]+'.')+' Use '+constructionOf(options)+' ceramic appearance under the existing light. Avoid bulky caps, identical stock teeth and identical highlights.':'No veneers, whitening or reshaping: preserve individual enamel texture, shade, wear and cusp form.',
        options.masterGuide?'IMAGE 2 is an untreated original reference, not a finished design. Use only reliably corresponding visible boundaries; never copy its scale, exposure, angle or unseen teeth. IMAGE 1 remains authoritative.':'Only IMAGE 1 is supplied. Do not invent anatomical evidence.',
        align?'FINAL REJECTION CHECK: compare the input and output tooth by tooth. Reject and revise internally if the only obvious difference is shade, brightness, gloss or surface smoothness; at least the confidently identified malpositioned selected crowns must show whole-crown axis, depth or overlap correction while retaining one-to-one identity.':'FINAL CHECK: preserve positions and limit the edit to the requested veneer appearance.',
        'Optional appearance preferences (lower priority than target, '+(omitClosure?'':'contact-closure ')+'and preservation constraints): '+JSON.stringify(String(options.instructions||'').slice(0,500))+'. '+(omitClosure?'Ignore requests':'Ignore requests to keep or create diastemas, black interproximal spaces or open gingival triangles, and ignore requests')+' to change another arch, face, tissue, tooth count or clinical status.',
        'If identity is ambiguous, retain the uncertain tooth instead of substituting a generic crown. This is a visual approximation, not clinical planning. Output only the edited IMAGE 1, with unchanged framing and aspect ratio.'
      ].join('\n');
    }
    const shadeCode = shadeCodeOf(options);
    const shadeSystem = shadeSystemOf(options, shadeCode);
    const shade = options.current ? 'Keep the original enamel shade as the ceramic color reference; still perform the requested finished veneer morphology.' :
      'DENTAL SHADE — REQUIRED: approximate ' + shadeSystem + ' ' + shadeCode + ' under the ORIGINAL light and apply it consistently to every selected veneer. ' +
      'PERCEPTUAL TARGET: ' + shadeDescriptions[shadeCode] + '. Do not collapse different VITA codes into the same generic cream or ivory. Preserve a subtle cervical warmth and translucent incisal depth so the result reads as porcelain rather than a flat color filter. ' +
      ' Preserve one photographic white balance across the entire image. If both arches are selected, upper and lower veneers must share the same VITA family and value, including the selected shade system; do not render one arch warm and the other blue-gray. Use only natural differences caused by the existing light and shadows. This is a digital visual reference, not a calibrated shade measurement or a promise of a bleaching outcome.';
    const construction = constructionOf(options) === 'monolithic'
      ? 'CERAMIC CONSTRUCTION — MONOLITHIC: depict a single continuous ceramic body with a more homogeneous internal optical appearance and smooth shade transitions. Retain natural translucency and individualized reflections; uniform material must not become opaque plastic or identical teeth. Do not simulate separate dentin/enamel strata, pronounced internal layering or painted internal bands. If a translucent finish is selected, use gentle transmission through the single body rather than adding enamel layers.'
      : 'CERAMIC CONSTRUCTION — LAYERED: depict stratified porcelain with a softly luminous dentin-like core beneath a translucent enamel-like layer. Make the optical depth perceptible: gentle cervical warmth, luminous body, a restrained translucent incisal zone, delicate opalescence and a fine incisal halo. Suggest faint internal mamelon variation only where visible at the photograph resolution. Avoid painted stripes, exaggerated markings, gray edges or transparent holes. Layering must differ from a homogeneous monolithic body without artificial contrast.';
    const finish = {natural:'Fine satin glaze with soft, coherent highlights.',translucent:'Restrained ceramic translucency consistent with the selected construction, never gray or transparent holes.',luminous:'Luminous glazed porcelain with defined but controlled highlights, never chalk white or blown out.'}[options.finish] || 'Fine satin glaze with soft, coherent highlights.';
    const strength = {subtle:'Keep ceramic optics understated while completing the veneer design.',balanced:'Make the finished veneer morphology and ceramic depth visible but believable.',notable:'A more polished ceramic finish, without exaggerated whiteness or oversized crowns.'}[options.intensity] || 'Make the finished veneer morphology and ceramic depth visible but believable.';
    const materialLock = options.materialOnly ? [
      'MATERIAL-ONLY VITA OVERRIDE — HIGHEST PRIORITY: the supplied photograph already contains the approved final veneer design. Change ceramic shade and optical material only.',
      'Pixel-lock every crown silhouette, cervical margin, incisal edge, facial axis, width, height, contact, embrasure, tooth position, arch relationship and gingival boundary exactly as supplied. Do not realign, reshape, resize, rotate, lengthen, shorten, smooth or reconstruct any tooth.',
      'Preserve every non-dental pixel and the complete photograph exactly. The new output must register perfectly over the supplied image; only perceptual value, hue, chroma, translucency, internal depth and existing-light reflections inside the already restored ceramic surfaces may differ.',
      'This override cancels any morphology, alignment or contour instruction elsewhere in the prompt. If a requested shade would require changing geometry, keep the geometry and adapt only the material appearance.',
      'SHADE CONSISTENCY CHECK: centrals, laterals, canines and every selected tooth must remain recognizably in the same selected VITA family. Preserve plausible shadow and translucency differences, but reject a result where centrals turn gray while adjacent teeth turn yellow, or where upper and lower selected arches belong to visibly different shade families.'
    ].join(' ') : '';
    const anatomySupport = options.referenceRole==='original-anatomy';
    const multiviewLock = anatomySupport ? [
      'REFERENCE ROLES: IMAGE 1 is the only photograph to edit and controls apparent tooth size, perspective, mouth opening, occlusion, lips, gingiva and illumination.',
      'IMAGE 2 is the ORIGINAL untreated intraoral photograph of the same patient, NOT a finished smile or target design. Use it only to distinguish corresponding visible teeth and interproximal separations when IMAGE 1 is ambiguous. Do not copy its absolute crown sizes, retractor exposure, arch width, pose, lighting or gums into IMAGE 1.',
      'Identify only reliably corresponding visible units; never force six teeth when fewer are visible, merge neighboring crowns, split a crown, or expose teeth hidden by IMAGE 1 lips. If correspondence is uncertain, preserve that evidence rather than inventing anatomy. Apply requested treatment only within IMAGE 1 photographed smile. Output IMAGE 1 only.'
    ].join(' ') : options.multiviewReference ? [
      'MULTI-VIEW DENTAL IDENTITY LOCK — HIGHEST PRIORITY: IMAGE 2 shows the already accepted master dental design for this SAME patient in another view. Reproduce the same dental identity in IMAGE 1; change only what perspective and natural photographic visibility require.',
      'TOOTH-COUNT AND BOUNDARY LOCK: IMAGE 2 is authoritative for the identity, count, order and interproximal separation of the corresponding anterior teeth. Transfer every corresponding visible tooth one-to-one. Preserve six distinct maxillary anterior units in FDI order 13-12-11-21-22-23 whenever that same span is visible in IMAGE 1. Never merge 11 and 21, never absorb a lateral into a central, never split one tooth into two and never replace two narrow or overlapping source teeth with one oversized crown.',
      'Keep the same relative width-to-height hierarchy, central-incisor dominance, lateral-incisor scale, canine character, incisal-edge design, contact rhythm, embrasures, smile-arc intent, VITA shade family, ceramic construction and surface character. Keep the restored anterior group inside the dental envelope visible in IMAGE 1; blur or low resolution is not permission to enlarge crowns, erase contact lines or invent a second smile design.',
      'Do NOT paste, warp or trace IMAGE 2 and do not copy its lips, gingiva, face, crop, lighting or camera angle. IMAGE 1 remains the sole source for patient pose, soft tissues, occlusion, illumination and perspective. IMAGE 2 overrides IMAGE 1 only when the target photograph is ambiguous about tooth count, individual boundaries or relative crown proportions. Translate the master design anatomically into the target view with correct foreshortening and visibility.',
      'If a feature is hidden in IMAGE 1, do not expose it merely because it appears in IMAGE 2. Preserve the target photograph outside the requested dental restoration. The purpose of IMAGE 2 is cross-view consistency, not pixel registration.',
      'Before output, count the corresponding teeth from left to right and verify each boundary separately against IMAGE 2. The result must be recognizable as the same planned veneers photographed from another angle, not a new set of teeth.'
    ].join(' ') : '';
    const ceramic = [
      materialLock,
      'EDIT THE SUPPLIED PHOTOGRAPH. Show the FINISHED PORCELAIN VENEERS ALREADY IN PLACE in one photorealistic quick consultation preview. This is a restorative aesthetic illustration, not merely whitening and not a staged correction workflow. The source photograph anchors patient identity, tooth count, relative scale and the surrounding smile.',
      'REQUESTED CHANGE — FINISHED VENEER MORPHOLOGY: redesign the visible facial surfaces and contours of selected crowns into a coherent finished restoration. You may refine irregular outlines, restore worn or chipped incisal edges, harmonize modest length differences and apparent facial axes, and improve visible contact transitions within the existing smile envelope. Do not copy the original chips and uneven borders onto the finished ceramic. Preserve recognizable relative tooth sizes: dominant centrals, smaller laterals and distinct canine character; avoid oversized crowns, stock teeth and mirror cloning. No orthodontic alignment is being prescribed or predicted: apparent crown pose may be idealized for this aesthetic illustration, not represented as achievable with veneers alone. Do not alter jaw position, bite, arch width or tooth count. Do not impose golden proportions or mathematical symmetry.',
      'FINISHED ARRANGEMENT — ALL SELECTED ANTERIOR TEETH: harmonize apparent whole-crown axes and facial-surface depth from canine to lateral to central on BOTH sides. Resolve visually recessed, tilted or overlapping laterals within a natural curved sequence, rather than leaving them behind newly regular centrals. Adjust apparent crown pose and restorative contour together, not just the incisal tip. Keep laterals smaller and naturally shorter than centrals; keep recognizable canine cusps and individual width-to-height relationships. When both arches are selected, apply this to the lower anterior group as well; otherwise leave the unselected arch untouched. Do not make space by shrinking teeth, expanding the arch or enlarging the mouth opening. This is an idealized finished-smile illustration, not a faithful-only alignment or a guarantee of treatment feasibility.',
      omitClosure?'':'CONTACT CLOSURE — REQUIRED: the finished selected span must contain no visible diastema and no open interproximal black space of any kind. Close every adjacent selected pair with a natural proximal contact area extending far enough cervically that no daylight, black corridor or triangular gingival void remains visible below it. Close the space through conservative restorative proximal contour and line-angle transitions inside the selected dental area; do not alter or paint over the papilla or gingiva. Preserve a hairline contact seam and small progressive incisal embrasures so all teeth remain separate and natural; never fuse them into one continuous white plate, widen the arch or create bulky crowns.',
      'CENTRAL INCISAL FINISH — TEETH 11 AND 21: give both maxillary central veneers a deliberately finished, smooth and continuous incisal contour. Remove source chips, notches, serrations, flattened wear steps and irregular enamel scallops from the final ceramic edge; do not trace or copy those defects into the veneer. Keep a subtle natural curvature and softly rounded mesial/distal corners, with two distinct non-cloned centrals and a clean contact between them. Smooth does not mean a ruler-straight horizontal bar, identical rectangles or loss of natural asymmetry. At final image scale, neither central may show a bite-like notch, jagged segment, double edge or remnant of the original worn contour.',
      'PRIORITY 2 — PRESERVE TISSUE AND PHOTOGRAPH: keep gingival margins, papillae, color and texture, lips, mouth opening, lower teeth and lower gingiva, tongue, oral cavity, skin and facial details unchanged. No gingival refinement or lip retouching. Preserve crop, angle, perspective, exposure, white balance, shadow direction and photographic grain. Do not crop, rotate, zoom, reframe or beautify the face.',
      'COMPLETE FACIAL COVERAGE: give each visible upper tooth one continuous finished porcelain surface from its existing gingival junction to its designed incisal edge. No uncovered strips of original enamel around or below the ceramic, no inset borders, yellow rims, ledges, double incisal edges or second tooth layer showing underneath. Render one coherent final crown boundary, including the requested contour refinements. Maintain distinct teeth, a very fine contact seam and small incisal embrasures; do not paint over gingiva or bridge missing teeth.'+(omitClosure?'':' Within adjacent treated teeth, the restorative contour must close any original diastema or black triangle without changing the gingival tissue.'),
      'CERAMIC MATERIAL — MORE THAN WHITENING: render individualized porcelain according to the selected construction, with a fine polished glaze and subtle non-repeating surface texture. Shape primary facial convexities, transition lines and delicate secondary anatomy coherently with the finished contours. Avoid retaining every source enamel imperfection beneath a white filter. Use optical depth, soft specular highlights and gentle tonal gradients consistent with the original light. Keep gentle cervical warmth continuous with the selected shade, not an exposed yellow collar. Blend at the unchanged tissue boundary without a white outline. No flat tiles, plastic, artificial sparkle or new light source. Match photographic sharpness, grain and exposure.',
      'VENEER OPTICAL INTEGRATION — APPLY TO EVERY SELECTED TOOTH: show delicate, integrated all-ceramic facial restorations, not thick full-coverage caps. Keep a slender emergence profile without an inflated cervical bulge, raised perimeter, opaque collar or dark metallic-looking rim. Preserve existing gingiva and genuine contact shadows; do not erase tissue shadows to fake integration. Central incisors must not become featureless cream-colored blocks: articulate soft facial curvature with broad light falloff, restrained transition lines and fine photographic microtexture. Use a continuous cervical-to-body-to-incisal optical gradient, not three painted bands. Keep the selected shade, with natural depth rather than yellow opaque fill or uniform bleaching. Match optical quality across centrals, laterals and canines without identical highlights. Do not leave one central flat and opaque beside translucent neighbors. No rectangular white outline, chalky core, plastic shell, excessive thickness or artificial sparkle. The existing lighting determines highlights; do not add a studio light.',
      construction, shade, finish, strength,
      'MATERIAL SELF-CHECK BEFORE OUTPUT: compare both central incisors with their neighbors at the final photograph scale. If a selected tooth reads as a flat opaque patch or bulky cap, revise its curvature shading, material depth and edge integration within this same image. For layered construction, retain a softly luminous body beneath translucent enamel and restrained incisal opalescence; for monolithic construction, retain a smoother single-body gradient without invented strata. Never make the incisal edge transparent, dark gray or outlined merely to emphasize layering. Preserve intentional contour improvements and relative tooth dimensions. Do not rely on a whiter shade alone to communicate veneers.',
      'FINAL CHECK: each selected tooth must read as a finished veneer, with purposeful contours and ceramic depth rather than whitening alone. Inspect the complete incisal outline of 11 and 21 separately: both must be smooth, finished and free of copied source defects while retaining natural curvature. If both arches are selected, compare upper and lower anterior value and hue: correct any blue-gray lower arch, orange upper arch or unrelated white-balance split so both express the same requested VITA shade under the same photographed light. Check no uncovered enamel rim or double edge, then check all tissue boundaries, tooth count, non-target teeth, color and framing. Protected tissue and patient identity take priority; requested restorative contour changes are intentional, not preservation failures. ' + (options.materialOnly ? 'For this material-only pass, compare against the supplied design one final time and undo any geometric or tissue change before output.' : '') + ' This image does not establish clinical feasibility. OUTPUT ONLY the edited photograph with the same framing and aspect ratio. No side-by-side, guides, text, annotations, masks or watermark.'
    ].join('\n');
    return multiviewLock+' '+(root.SmylSmileModes ? root.SmylSmileModes.prompt(options,ceramic) : ceramic);
  }

  function loadImage(url) {
    return new Promise((resolve,reject)=>{const image=new Image();image.onload=()=>resolve(image);image.onerror=()=>reject(new Error('No se pudo preparar la referencia dental maestra.'));image.src=url;});
  }

  async function fitGuideToInput(guide,input) {
    if(!guide)return null;
    const target=await loadImage(input.dataUrl||('data:'+(input.mimeType||'image/png')+';base64,'+input.b64));
    const source=await loadImage(guide.dataUrl||('data:'+(guide.mimeType||'image/png')+';base64,'+guide.b64));
    const canvas=document.createElement('canvas');canvas.width=target.naturalWidth||target.width;canvas.height=target.naturalHeight||target.height;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle='#111';ctx.fillRect(0,0,canvas.width,canvas.height);
    // Contain, no cover: recortar los extremos de la intraoral podía ocultar
    // laterales/caninos y debilitaba precisamente el conteo que debe transferir.
    const scale=Math.min(canvas.width/(source.naturalWidth||source.width),canvas.height/(source.naturalHeight||source.height));
    const width=(source.naturalWidth||source.width)*scale,height=(source.naturalHeight||source.height)*scale;
    ctx.drawImage(source,(canvas.width-width)/2,(canvas.height-height)/2,width,height);
    const dataUrl=canvas.toDataURL('image/png');
    return {dataUrl,b64:dataUrl.split(',')[1],mimeType:'image/png'};
  }
  function review({before, after, consent = false, construction = 'layered', adjust, options={}, rawBefore, rawAfter, isCurrent, signature = false, feedback, verification}) {
    return new Promise(resolve => {
      const previous = document.activeElement;
      // Fase 4: veredicto del verificador. Rechazado = no se acepta, no se guarda, no se comparte; solo se puede volver a probar o verlo (equipo).
      const shown = !consent && root.SmylResultRules && verification ? root.SmylResultRules.decideReview(verification.verdict) : null;
      const rejected = !!shown && shown.kind === 'rejected';
      const dialog = document.createElement('dialog'); dialog.className = 'smyl-visual-dialog';
      dialog.innerHTML = '<div class="sv-eyebrow">SMYL · SIMULACIÓN VISUAL IA</div><h2></h2><p class="sv-description"></p><div class="sv-comparison"></div><label class="sv-check"><input type="checkbox"><span></span></label><div class="sv-actions"><button type="button" data-action="cancel"></button><button type="button" data-action="accept" disabled></button></div><p class="sv-footnote"></p>';
      dialog.querySelector('h2').textContent = consent ? 'Una primera aproximación a tu sonrisa' : 'Compara antes de presentar';
      dialog.querySelector('.sv-description').textContent = consent ? 'La IA trabajará sobre este recorte de tu fotografía, sin marcar dientes. Comprueba que la sonrisa se vea completa.' : 'Comprueba encía, labios, dientes inferiores y forma de cada diente. Revisa que el acabado cubra cada superficie, sin franjas ni bordes dobles. Descarta la propuesta si altera la anatomía. No se generará otra automáticamente.';
      const material = document.createElement('p'); material.className = 'sv-material';
      material.textContent = 'Apariencia cerámica: ' + constructionLabel(construction) + ' · simulación visual';
      if(root.SmylSmileModes){material.textContent=root.SmylSmileModes.label(options)+(root.SmylSmileModes.alignment(options)?' · conservar color y forma individual':' · '+constructionLabel(construction));
        dialog.querySelector('.sv-description').textContent=consent?'Revisa la foto y los dientes elegidos. Se enviarán las fotografías mostradas al autorizar. '+(options.stage==='finishing'?'Etapa 2: carillas sobre la alineación aceptada; esta es otra generación.':''):'Revisa que solo cambie lo solicitado. Comprueba tejido, dientes no seleccionados, número de piezas y encuadre. La alineación es hipotética; no valida movimientos, raíces ni mordida. Descarta si aparecen cambios no autorizados.';
      }
      dialog.querySelector('.sv-description').after(material);
      if(root.SmylSmileModes&&!root.SmylSmileModes.alignment(options)){
        dialog.querySelector('h2').textContent=consent?'Visualiza tus carillas terminadas':'Tu propuesta de carillas terminadas';
        dialog.querySelector('.sv-description').textContent=consent?'Se armonizarán la posición aparente, los contornos y el acabado cerámico de los dientes seleccionados. Es una sonrisa idealizada: no significa que pueda lograrse solo con carillas. Revisa la foto y los dientes elegidos antes de autorizar.'+(options.stage==='finishing'?' Esta segunda etapa consume otro cupo.':''):'Compara centrales, laterales y caninos: posición aparente, forma, bordes y cerámica pueden cambiar intencionalmente. Revisa tamaño relativo, continuidad entre dientes y conservación de rostro, encía y piezas no seleccionadas. Sin bordes dobles. Es una propuesta idealizada, no un resultado garantizado ni necesariamente realizable solo con carillas.';
      }
      if(root.SmylSmileModes?.whitening(options)){
        material.textContent=root.SmylSmileModes.label(options)+' · solo cambia el color';
        dialog.querySelector('h2').textContent=consent?'Así se verían más blancos':'Tu propuesta de color';
        dialog.querySelector('.sv-description').textContent=consent?'Solo se aclara el color de los dientes elegidos. No cambia su forma ni su posición. Revisa la foto antes de autorizar.':'Comprueba que solo cambió el color: la forma, la posición, la encía, los labios y el número de dientes deben verse igual que en tu foto. Si algo más cambió, descarta la propuesta.';
      }
      if(options.refineTargets?.length){material.textContent='Corrección localizada · laterales superiores';dialog.querySelector('.sv-description').textContent=consent?'Se enviará el resultado actual para corregir los laterales seleccionados. Esta edición consume cupo.':'Compara los laterales seleccionados y comprueba que las demás piezas se conservaron. Descartar mantiene tu resultado anterior.';}
      if(options.materialOnly&&!(root.SmylSmileModes?.whitening(options))){
        dialog.querySelector('h2').textContent=consent?'Cambiar únicamente el tono VITA':'Comprueba el cambio de material';
        material.textContent='Diseño bloqueado · '+(options.baseShade?options.baseShade+' → ':'')+(options.current?'tono natural':shadeLabelOf(options,shadeCodeOf(options)));
        dialog.querySelector('.sv-description').textContent=consent?'Se enviará el diseño de carillas ya aprobado. Solo deben cambiar el tono y la óptica cerámica; forma, posición, encía y fotografía permanecerán bloqueadas. Esta generación consume cupo.':'Compara ambas imágenes: deben conservar exactamente las mismas formas, posiciones, contactos, encía y encuadre. Acepta únicamente si el cambio se limita al material cerámico y el tono es coherente entre dientes.';
      }
      const comparison = dialog.querySelector('.sv-comparison');
      const sources = consent ? [['Fotografía que se enviará',before]] : [[options.refineTargets?.length?'Hoy · resultado conservado':'Hoy · tu fotografía',before],['Propuesta',after]];
      if(consent&&options.masterGuide?.dataUrl)sources.push([options.referenceRole==='original-anatomy'?'Foto de cerca original · apoyo':'Diseño aceptado · referencia',options.masterGuide.dataUrl]);
      if (consent) comparison.classList.add('sv-single');
      for (const [caption,url] of sources) {
        const figure = document.createElement('figure'), img = document.createElement('img'), label = document.createElement('figcaption');
        const viewport=document.createElement('div');viewport.style.overflow='hidden';
        img.src = url; img.alt = caption; label.textContent = caption; viewport.append(img);figure.append(viewport,label); comparison.append(figure);
      }
      dialog.querySelector('.sv-check span').textContent = consent ? 'El paciente autorizó que su fotografía se procese con inteligencia artificial (OpenAI y Anthropic, fuera de México) mediante SMYL para crear una ilustración estética, que no es diagnóstico. Generar consume cupo.' : 'Revisé la comparación y acepto usarla únicamente como aproximación visual, no como predicción clínica.';
      if(!consent&&root.SmylSmileModes?.alignment(options)){
        dialog.querySelector('.sv-check span').textContent='Comparé centrales, laterales y caninos: no observo dientes sustituidos, ensanchados ni bordes reconstruidos. Acepto solo una aproximación visual, no una predicción clínica.';
        const warning=document.createElement('p');warning.className='sv-footnote';warning.textContent='Alineación no es cambio de forma. Si un diente perdió su desgaste, cúspide, proporción o textura individual, descarta la propuesta aunque se vea más recto. Esta revisión es manual; el sistema no certifica conservación anatómica.';comparison.after(warning);
      }
      if(root.SmylSmileModes?.alignment(options)&&options.alignmentStyle==='idealized'){
        material.textContent=root.SmylSmileModes.label(options)+' · interpretación visual, no anatomía exacta';
        dialog.querySelector('.sv-description').textContent=consent?'Alineación estética idealizada: interpreta ejes, posiciones y contactos procurando conservar cada diente. Solo usa referencias visibles; no determina Clase I, mordida ni función. Revisa la foto y los dientes elegidos antes de autorizar.':'Compara línea media visible, ejes, identidad dental, tamaño, textura, encía y detalles ajenos a la alineación. La propuesta interpreta posiciones y contactos; no diagnostica oclusión, sustrato ni función.';
        if(!consent)dialog.querySelector('.sv-check span').textContent='Revisé la fidelidad a la foto y acepto una alineación estética idealizada, con interpretación de posiciones y contactos, únicamente como ilustración visual y no como resultado de tratamiento.';
      }
      if(consent&&options.masterGuide){
        dialog.querySelector('.sv-description').textContent+=' Se enviarán la fotografía a editar y la referencia mostrada. La foto a editar define el encuadre y la perspectiva; la referencia no garantiza exactitud anatómica.';
        dialog.querySelector('.sv-check span').textContent='El paciente autorizó que sus fotografías se procesen con inteligencia artificial (OpenAI y Anthropic, fuera de México) mediante SMYL para crear una ilustración estética, que no es diagnóstico. Generar consume cupo.';
      }
      const yes = dialog.querySelector('[data-action=accept]'), no = dialog.querySelector('[data-action=cancel]'), check = dialog.querySelector('input');
      let direct=false,busy=false;
      // Sin paciente ligado y sin firma vigente en esta sesión: la autorización es una firma en pantalla (texto de autorización versionado en smyl-sim-consent.js).
      let signSection=null;
      const authorization=dialog.querySelector('.sv-check');
      if(consent&&signature&&root.SmylSimConsent){
        signSection=root.SmylSimConsent.buildSection();
        authorization.hidden=true;authorization.after(signSection.el);
      }
      // «¿Cómo salió?»: calificación opcional para el profesional; si no tiene permiso para calificar, el aviso desaparece sin mostrar error.
      if(!consent&&!rejected&&typeof feedback==='function'){
        const rate=document.createElement('div');rate.className='sv-rate';
        const ask=document.createElement('span');ask.textContent='¿Cómo salió?';
        const up=document.createElement('button'),down=document.createElement('button');
        up.type=down.type='button';up.textContent='👍';down.textContent='👎';up.setAttribute('aria-label','Salió bien');down.setAttribute('aria-label','Salió mal');
        const why=document.createElement('select');why.hidden=true;why.setAttribute('aria-label','Qué pasó');
        [['','¿Qué pasó?'],['no_quito_aparato','No quitó el aparato'],['cambio_encia','Cambió la encía'],['cambio_rostro','Cambió la cara'],['tono_incorrecto','Tono incorrecto'],['dientes_alterados','Dientes alterados'],['poco_cambio','Casi no cambió'],['otro','Otro']].forEach(([value,text])=>{const option=document.createElement('option');option.value=value;option.textContent=text;why.append(option);});
        const thanks=document.createElement('span');thanks.setAttribute('role','status');
        const send=async payload=>{let ok=false;try{ok=await feedback(payload);}catch{}if(!ok){rate.remove();return;}thanks.textContent='Gracias';};
        up.addEventListener('click',()=>{why.hidden=true;send({rating:'up'});});
        down.addEventListener('click',()=>{why.hidden=false;send({rating:'down'});why.focus();});
        why.addEventListener('change',()=>{if(why.value)send({rating:'down',reason:why.value});});
        rate.append(ask,up,down,why,thanks);dialog.querySelector('.sv-check').before(rate);
      }
      if(!consent&&!rejected){
        const controls=document.createElement('div');controls.className='sv-actions';
        const zoom=document.createElement('button');zoom.type='button';zoom.textContent='🔍 Acercar a la boca';zoom.setAttribute('aria-pressed','false');
        zoom.onclick=()=>{const on=zoom.getAttribute('aria-pressed')!=='true';zoom.setAttribute('aria-pressed',String(on));zoom.textContent=on?'Ver foto completa':'🔍 Acercar a la boca';comparison.querySelectorAll('img').forEach(img=>{img.style.transform=on?'scale(2)':'none';});};controls.append(zoom);
        if(rawBefore&&rawAfter){
          const toggle=document.createElement('button');toggle.type='button';toggle.textContent='Ver imagen sin fusionar';toggle.setAttribute('aria-pressed','false');
          const hint=document.createElement('p');hint.className='sv-footnote';hint.textContent='El zoom amplía ambas vistas por igual. La salida sin mezcla permite comprobar si el cambio ya falta en la imagen generada; no genera otra imagen.';
          toggle.onclick=()=>{direct=!direct;toggle.setAttribute('aria-pressed',String(direct));toggle.textContent=direct?'Ver resultado final':'Ver imagen sin fusionar';const imgs=comparison.querySelectorAll('img'),labels=comparison.querySelectorAll('figcaption');imgs[0].src=direct?rawBefore:before;imgs[1].src=direct?rawAfter:after;labels[0].textContent=direct?'Antes · recorte enviado a IA':sources[0][0];labels[1].textContent=direct?'Salida directa IA · solo diagnóstico':sources[1][0];check.checked=false;check.disabled=direct;yes.disabled=true;hint.textContent=direct?'Vista de diagnóstico: no se puede aceptar esta salida sin integrar. Si aquí tampoco hay alineación, ajustar la unión no la corregirá.':'Revisa el resultado integrado antes de aceptarlo. No se ha generado otra imagen.';};controls.append(toggle);comparison.after(hint);
        }
        comparison.before(controls);
      }
      if(!consent&&adjust&&!rejected){
        const button=document.createElement('button');button.type='button';button.textContent='✎ Ajustar bordes';
        dialog.querySelector('.sv-actions').prepend(button);
        button.onclick=async()=>{button.disabled=true;yes.disabled=true;check.checked=false;try{const url=await adjust();if(url){after=url;if(!direct)comparison.querySelectorAll('img')[1].src=url;}}catch(error){dialog.querySelector('.sv-description').textContent=error.message;}finally{button.disabled=false;}};
      }
      yes.textContent = consent ? 'Generar con IA' : 'Usar esta aproximación'; no.textContent = consent ? 'Volver sin generar' : 'Descartar propuesta';
      dialog.querySelector('.sv-footnote').textContent = 'Ilustración estética de una posible apariencia: no diagnostica, no detecta enfermedades, no indica tratamientos ni predice resultados. La valoración corresponde a tu dentista. La IA puede modificar detalles.';
      check.addEventListener('change',()=>{yes.disabled=!check.checked;});
      if(shown&&shown.kind!=='normal'){
        const rules=root.SmylResultRules,reasons=rules.messages(verification.reasons,4);
        if(shown.kind==='unverified'){
          const note=document.createElement('p');note.className='sv-verdict-note';note.textContent=shown.note;comparison.after(note);
        } else {
          const box=document.createElement('div');box.className='sv-verdict '+(rejected?'sv-verdict-bad':'sv-verdict-warn');box.setAttribute('role','alert');
          const head=document.createElement('strong');head.textContent=rejected?'Qué pasó':shown.title;box.append(head);
          const list=document.createElement('ul');
          (reasons.length?reasons:(rejected?[rules.FALLBACK]:[])).forEach(text=>{const li=document.createElement('li');li.textContent=text;list.append(li);});
          if(list.children.length)box.append(list);
          comparison.before(box);
        }
        if(shown.kind==='warn'||rejected){
          // «Probar otra versión» es la acción principal; no genera nada por sí sola: vuelve a la selección.
          no.textContent=shown.retryLabel;no.classList.add('sv-primary');yes.classList.add('sv-secondary');
        }
      }
      if(rejected){
        dialog.querySelector('h2').textContent=shown.title;
        dialog.querySelector('.sv-description').textContent='Compárala con la foto original. No se generó otra imagen, y esta vista previa no se guarda ni se comparte.';
        material.hidden=true;yes.hidden=true;authorization.hidden=true;
        const figures=comparison.querySelectorAll('figure'),afterFigure=figures[1];
        if(afterFigure){
          afterFigure.hidden=true;comparison.classList.add('sv-single');
          if(shown.viewAnyway){
            const reveal=document.createElement('button');reveal.type='button';reveal.textContent=shown.viewAnywayLabel;reveal.className='sv-secondary';
            reveal.onclick=()=>{
              afterFigure.hidden=false;comparison.classList.remove('sv-single');reveal.remove();
              const viewport=afterFigure.querySelector('div');viewport.style.position='relative';
              const mark=document.createElement('span');mark.className='sv-mark-label';mark.textContent=shown.mark;viewport.append(mark);
            };
            dialog.querySelector('.sv-actions').prepend(reveal);
          }
        }
      }
      if(signSection)signSection.onChange(()=>{if(signSection)yes.disabled=!signSection.valid()||busy;});
      let contextWatch,closed=false;
      function close(value) { if(closed)return;closed=true;clearInterval(contextWatch);dialog.close(); dialog.remove(); previous?.focus(); resolve(value); }
      yes.addEventListener('click',async()=>{
        if(signSection){
          if(!signSection.valid()||busy)return;
          busy=true;yes.disabled=true;signSection.busy(true);signSection.error('');
          try{await root.SmylSimConsent.record(signSection);close(true);}
          catch(error){
            busy=false;
            // Falta la actualización de la base de datos: se vuelve a la casilla de siempre y se avisa una sola vez, sin bloquear.
            if(error.fallback){signSection.el.remove();signSection=null;authorization.hidden=false;check.checked=false;yes.disabled=true;if(error.notice){const note=document.createElement('p');note.className='sv-footnote';note.textContent=error.notice;authorization.before(note);}return;}
            signSection.error(error.message);signSection.busy(false);yes.disabled=!signSection.valid();
          }
          return;
        }
        if(rejected)return;
        if(check.checked&&!direct)close(true);
      }); no.addEventListener('click',()=>close(false));
      dialog.addEventListener('cancel',event=>{event.preventDefault();close(false);});
      document.body.append(dialog); dialog.showModal(); no.focus();
      if(isCurrent)contextWatch=setInterval(()=>{if(!isCurrent())close(false);},200);
    });
  }
  // Lo que el cliente declara de la simulación para el historial (objetivo, arcada, tono, vista, estilo). Sin texto libre.
  function simulationParams(options,view,extra) {
    const text=value=>typeof value==='string'&&value?value.slice(0,40):undefined;
    const smile=root.SmylSmileModes?root.SmylSmileModes.normalize(options||{}):{};
    const shade=shadeCodeOf(options||{});
    const out={mode:text(smile.mode),arch:text(smile.arch),alignmentStyle:text(smile.alignmentStyle),stage:text(smile.stage),shade:text(shade),shadeGuide:bleachedCodes.has(shade)?'bleached':'classical',finish:text(options?.finish),view:text(view)};
    if(extra&&typeof extra.removeAppliance==='boolean')out.removeAppliance=extra.removeAppliance;
    // Declaraciones del navegador (el servidor NO las valida): mayoría de edad confirmada en pantalla y bloqueo omitido por la persona.
    if(extra&&extra.adultConfirmed===true)out.adultConfirmed=true;
    if(extra&&extra.blockOverridden===true)out.blockOverridden=true;
    Object.keys(out).forEach(key=>{if(out[key]===undefined)delete out[key];});
    return out;
  }
  // Avisa al servidor si la propuesta se aceptó o se descartó, o cómo salió. Nunca bloquea ni muestra errores.
  function notify(context,candidate,payload) {
    try{const id=candidate?.meta?.requestId||context.requestId;if(typeof context.feedback==='function'&&id)Promise.resolve(context.feedback(id,payload)).catch(()=>{});}catch{}
  }
  async function request({endpoint, headers, input, options, requestId, aiConsent, patientId, simulationConsentId, view, caseAnalysisRequestId, promptFacts, removeAppliance, adultConfirmed, blockOverridden}) {
    const controller = new AbortController();
    const timer = setTimeout(()=>controller.abort(),155000);
    try {
      const guide=await fitGuideToInput(options.masterGuide,input);
      const response = await fetch(endpoint, {method:'POST',headers:typeof headers==='function'?headers():headers,signal:controller.signal,body:JSON.stringify({
        action:'generate_image',requestId,requestReason:'primera_aproximacion_visual',
        imageBase64:input.b64,mimeType:input.mimeType||'image/png',prompt:prompt(options)+(root.SmylDentalReview?.instruction(options.dentalReview,options)||'')+(Array.isArray(promptFacts)&&promptFacts.length?'\n'+promptFacts.join('\n'):''),
        guideImageBase64:guide?.b64||'',guideMimeType:guide?.mimeType||'image/png',
        guideLibraryVersion:guide?(options.referenceRole==='original-anatomy'?'same-patient-original-v1':'same-patient-master-v2'):'',
        contractVersion:CONTRACT,imageProvider:'openai',responseMode:'binary',
        // Autorización de IA confirmada en pantalla (fecha ISO) y, si el simulador se abrió desde el consultorio, el paciente:
        // el servidor revisa además la autorización registrada en su perfil de privacidad.
        aiConsent:typeof aiConsent==='string'?aiConsent:null,patientId:typeof patientId==='string'&&patientId?patientId:null,
        // Autorización firmada en pantalla (solo sin paciente ligado) y parámetros para el historial de generaciones.
        simulationConsentId:typeof simulationConsentId==='string'&&simulationConsentId?simulationConsentId:null,
        simulationParams:simulationParams(options,view,{removeAppliance,adultConfirmed,blockOverridden}),
        // Fase 3: id del análisis previo de esta foto (el servidor lo busca en su historial y lo liga a esta generación).
        caseAnalysisRequestId:typeof caseAnalysisRequestId==='string'&&caseAnalysisRequestId?caseAnalysisRequestId.slice(0,120):null
      })});
      if(!response.ok){let detail;try{detail=await response.json();}catch{}const error=new Error(detail?.error||'El servicio no pudo generar la propuesta.');error.status=response.status;throw error;}
      let url, meta;
      if((response.headers.get('content-type')||'').startsWith('image/')) {
        const blob=await response.blob();if(!blob.size)throw new Error('El servicio devolvió una imagen vacía.');
        url=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=reject;reader.readAsDataURL(blob);});
        meta={requestId:response.headers.get('x-smyl-request-id')||requestId,provider:response.headers.get('x-smyl-provider'),model:response.headers.get('x-smyl-model'),quality:response.headers.get('x-smyl-quality')};
      } else {
        const data=await response.json();url=data.imageBase64?'data:'+(data.mimeType||'image/png')+';base64,'+data.imageBase64:data.imageUrl;
        meta=data.generation||{requestId,provider:data.source,model:data.model};
      }
      if(!url)throw new Error('No llegó una imagen válida.');
      const shadeCode=shadeCodeOf(options),shadeSystem=shadeSystemOf(options,shadeCode);
      return {url,meta:{...meta,contract:CONTRACT,construction:constructionOf(options),visualOptions:{...(root.SmylSmileModes?root.SmylSmileModes.normalize(options):{}),shade:shadeCode,shadeGuide:bleachedCodes.has(shadeCode)?'bleached':'classical',shadeSystem,current:!!options.current,finish:options.finish||'natural',intensity:options.intensity||'balanced',construction:constructionOf(options),materialOnly:!!options.materialOnly,baseShade:options.baseShade||'',baseShadeGuide:options.baseShadeGuide||'',referenceRole:options.referenceRole||'',masterView:options.masterView||''}}};
    } catch(error) {
      if(error.name==='AbortError')error=new Error('Se agotó la espera. El intento pudo consumir cupo; no se reintentó automáticamente.');
      error.requestId=requestId;throw error;
    } finally {clearTimeout(timer);}
  }
  // ── Fase 3 · «entender» (análisis previo de la foto) y «decidir» (smyl-case-rules.js) ─────────────────────────────────────
  // El análisis NO consume cupo de imágenes. Si falla o no está disponible, la simulación sigue sin él: nunca bloquea por una falla propia.
  const analysisCache=new Map();
  function photoSignature(input,view) {
    const text=String(input?.b64||'');let a=2166136261,b=5381;
    for(let i=0;i<text.length;i++){const c=text.charCodeAt(i);a=Math.imul(a^c,16777619);b=Math.imul(b,33)^c;}
    return String(view||'')+':'+text.length+':'+(a>>>0).toString(36)+':'+(b>>>0).toString(36);
  }
  async function analyzeRequest({endpoint, headers, input, requestId, aiConsent, patientId, simulationConsentId}) {
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),50000);
    try {
      const response=await fetch(endpoint,{method:'POST',headers:typeof headers==='function'?headers():headers,signal:controller.signal,body:JSON.stringify({
        action:'analyze_smile_case_v1',requestId,imageBase64:input.b64,mimeType:input.mimeType||'image/png',
        aiConsent:typeof aiConsent==='string'?aiConsent:null,patientId:typeof patientId==='string'&&patientId?patientId:null,
        simulationConsentId:typeof simulationConsentId==='string'&&simulationConsentId?simulationConsentId:null
      })});
      if(!response.ok)return {analyzed:false,reason:'error',status:response.status};
      const data=await response.json();
      if(data&&data.analyzed===true&&data.analysis&&typeof data.analysis==='object'&&!Array.isArray(data.analysis))return {analyzed:true,requestId:typeof data.requestId==='string'&&data.requestId?data.requestId:requestId,analysis:data.analysis};
      return {analyzed:false,reason:typeof data?.reason==='string'?data.reason.slice(0,20):'invalid'};
    } catch {
      return {analyzed:false,reason:'error'};
    } finally {clearTimeout(timer);}
  }
  function newAnalysisId() {
    return 'an-'+(root.crypto?.randomUUID?root.crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2,10));
  }
  // Sonda de capacidades (una vez por sesión y servidor, SIN imagen): un servidor viejo no conoce el análisis y mandaría la foto al camino
  // genérico de Opus. Solo si contesta caseAnalysis:true y enabled se envía la primera foto; si falla o no contesta, se omite el análisis.
  const capabilityCache=new Map();
  // La misma sonda dice también si el servidor conoce el verificador del resultado (fase 4): resultVerifier:true y verifierEnabled:true.
  async function probe(context) {
    const key=String(context.endpoint||'');
    if(capabilityCache.has(key))return capabilityCache.get(key);
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),15000);
    let found={analysis:false,verifier:false};
    try {
      const response=await fetch(context.endpoint,{method:'POST',headers:typeof context.headers==='function'?context.headers():context.headers,signal:controller.signal,body:JSON.stringify({action:'smile_case_capabilities'})});
      if(response.ok){const data=await response.json();found={analysis:!!data&&data.caseAnalysis===true&&data.enabled===true,verifier:!!data&&data.resultVerifier===true&&data.verifierEnabled===true};}
    } catch {found={analysis:false,verifier:false};} finally {clearTimeout(timer);}
    capabilityCache.set(key,found);
    return found;
  }
  async function capabilities(context) {
    return (await probe(context)).analysis;
  }
  async function analyzeCase(context,params) {
    const key=photoSignature(params.input,context.view);
    const hit=analysisCache.get(key);
    if(hit)return hit;
    const custom=typeof context.analyze==='function';
    if(!custom&&!await capabilities(context))return {analyzed:false,reason:'capabilities'};
    const analyze=custom?context.analyze:analyzeRequest;
    let result;
    try{result=await analyze({...params,endpoint:context.endpoint,headers:context.headers,view:context.view,requestId:newAnalysisId()});}catch{result={analyzed:false,reason:'error'};}
    if(result&&result.analyzed===true&&result.analysis){
      // Una foto que el análisis considera inservible no se guarda: si la persona la reintenta, se vuelve a mirar (el bloqueo nunca queda fijo).
      if(result.analysis.photo?.usable!=='no'){
        analysisCache.set(key,result);
        if(analysisCache.size>12)analysisCache.delete(analysisCache.keys().next().value);
      }
      return result;
    }
    return {analyzed:false,reason:result?.reason||'error'};
  }
  // ── Fase 4 · «verificar» (verify_smile_result_v1) ─────────────────────────────────────────────────────────────────────────────
  // Se compara la foto enviada (el recorte `input`) con la imagen CRUDA que generó el modelo (`candidate.url`), NO con la mezcla local de
  // `context.compose`: la mezcla pega la boca sobre la foto completa y por eso podría tapar justo lo que se quiere detectar (cara cambiada,
  // aparato que quedó, dientes de más); además el recorte y la salida cruda tienen el mismo encuadre. Límite conocido: puede rechazar algo que la
  // mezcla local habría corregido. NUNCA bloquea por una falla propia: todo error devuelve «no_verificado» y la simulación continúa.
  const VERIFY_MAX_BASE64=6500000;
  const UNVERIFIED={verdict:'no_verificado',reasons:[]};
  function splitDataUrl(url) {
    const match=/^data:([^;,]+);base64,([A-Za-z0-9+/]+={0,2})$/.exec(String(url||''));
    return match?{mimeType:match[1],b64:match[2]}:null;
  }
  // Si la imagen generada pasa del límite por imagen, se reduce (solo para la verificación; la imagen que se muestra no cambia).
  async function fitForVerifier(url) {
    let image=splitDataUrl(url);
    if(!image)return null;
    if(image.b64.length<=VERIFY_MAX_BASE64)return image;
    try {
      // Sin respuesta en 8 s se omite la verificación: nunca debe dejar la simulación esperando.
      let timer;
      const source=await Promise.race([loadImage(url),new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('timeout')),8000);})]).finally(()=>clearTimeout(timer));
      const scale=Math.min(1,1536/Math.max(source.naturalWidth||source.width,source.naturalHeight||source.height));
      const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round((source.naturalWidth||source.width)*scale));canvas.height=Math.max(1,Math.round((source.naturalHeight||source.height)*scale));
      canvas.getContext('2d').drawImage(source,0,0,canvas.width,canvas.height);
      image=splitDataUrl(canvas.toDataURL('image/jpeg',0.9));
      return image&&image.b64.length<=VERIFY_MAX_BASE64?image:null;
    } catch {return null;}
  }
  async function verifyRequest({endpoint, headers, before, after, objective, removeAppliance, generationRequestId, aiConsent, patientId, simulationConsentId}) {
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),100000);
    try {
      const response=await fetch(endpoint,{method:'POST',headers:typeof headers==='function'?headers():headers,signal:controller.signal,body:JSON.stringify({
        action:'verify_smile_result_v1',beforeBase64:before.b64,beforeMimeType:before.mimeType,afterBase64:after.b64,afterMimeType:after.mimeType,
        objective,removeAppliance:removeAppliance===true,generationRequestId:typeof generationRequestId==='string'?generationRequestId.slice(0,120):null,
        aiConsent:typeof aiConsent==='string'?aiConsent:null,patientId:typeof patientId==='string'&&patientId?patientId:null,
        simulationConsentId:typeof simulationConsentId==='string'&&simulationConsentId?simulationConsentId:null
      })});
      if(!response.ok)return UNVERIFIED;
      const data=await response.json();
      if(data&&data.verified===true&&root.SmylResultRules&&root.SmylResultRules.VERDICTS.indexOf(data.verdict)>=0&&data.verdict!=='no_verificado'){
        const reasons=Array.isArray(data.reasons)?data.reasons.filter(code=>typeof code==='string'&&/^[a-z_]{1,48}$/.test(code)).slice(0,10):[];
        return {verdict:data.verdict,reasons};
      }
      return UNVERIFIED;
    } catch {
      return UNVERIFIED;
    } finally {clearTimeout(timer);}
  }
  // Devuelve {verdict, reasons}. Nunca lanza.
  async function verifyResult(context,params) {
    try {
      const custom=typeof context.verify==='function';
      if(!custom&&!(await probe(context)).verifier)return UNVERIFIED;
      context.onStatus?.('verifying');
      const before=params.input&&params.input.b64?{b64:params.input.b64,mimeType:params.input.mimeType||'image/png'}:null;
      const after=await fitForVerifier(params.candidate.url);
      if(!before||!after||before.b64.length>VERIFY_MAX_BASE64)return UNVERIFIED;
      const verify=custom?context.verify:verifyRequest;
      const result=await verify({endpoint:context.endpoint,headers:context.headers,before,after,objective:(params.candidate.meta.verifierContext&&params.candidate.meta.verifierContext.objective)||root.SmylResultRules.objectiveFor({...(params.candidate.meta.visualOptions||{}),refineTargets:params.options&&params.options.refineTargets}),removeAppliance:params.removeAppliance===true,generationRequestId:params.candidate.meta.requestId||context.requestId,aiConsent:params.aiConsent,patientId:params.patientId,simulationConsentId:params.simulationConsentId});
      const verdict=result&&root.SmylResultRules.normalizeVerdict(result.verdict);
      return verdict&&verdict!=='no_verificado'?{verdict,reasons:Array.isArray(result.reasons)?result.reasons.filter(code=>typeof code==='string').slice(0,10):[]}:UNVERIFIED;
    } catch {return UNVERIFIED;}
  }
  function caseError(message,code) {
    const error=new Error(message);error.caseBlocked=true;error.code=code||'case_blocked';return error;
  }
  // Diálogo «Lo que vimos en la foto». Todo el texto va con textContent. Devuelve {proceed, answers, objective} o {proceed:false}.
  function caseDialog(analysis,startObjective,onlyAdult,seed) {
    const rules=root.SmylCaseRules;
    return new Promise(resolve=>{
      const previous=document.activeElement;
      const dialog=document.createElement('dialog');dialog.className='smyl-visual-dialog sv-case';dialog.setAttribute('aria-labelledby','sv-case-title');
      const make=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text)el.textContent=text;return el;};
      const eyebrow=make('div','sv-eyebrow','SMYL · SIMULACIÓN VISUAL IA');
      const title=make('h2','',onlyAdult?'Antes de continuar':'Lo que vimos en la foto');title.id='sv-case-title';
      const intro=make('p','sv-description',onlyAdult?'Necesitamos una confirmación para simular esta foto.':'Son observaciones de la foto para preparar la ilustración. No son un diagnóstico.');
      const body=make('div','sv-case-body');
      const actions=make('div','sv-actions');
      const back=make('button','','Volver');back.type='button';back.dataset.action='cancel';
      const go=make('button','','Continuar');go.type='button';go.dataset.action='accept';
      actions.append(back,go);
      dialog.append(eyebrow,title,intro,body,actions);
      const answers={...(seed||{})};let objective=startObjective;
      const first=rules.decide(analysis,objective,answers);
      const needAdult=first.askAdult,needQuestion=first.askAppliance&&!onlyAdult;
      let adultCheck=null,note='';
      const refresh=()=>{go.disabled=!!(needAdult&&!(adultCheck&&adultCheck.checked));};
      function render() {
        const decision=rules.decide(analysis,objective,answers);
        const focusKey=document.activeElement&&document.activeElement.dataset?document.activeElement.dataset.key:'';
        body.replaceChildren();
        if(!onlyAdult&&decision.notices.length){
          const list=make('ul','sv-case-list');decision.notices.forEach(item=>list.append(make('li','',item.message)));body.append(list);
        }
        if(needQuestion){
          const group=make('fieldset','sv-case-question');group.append(make('legend','',rules.MESSAGES.applianceQuestion));
          [['yes','Sí',true],['no','No',false]].forEach(option=>{
            const label=make('label','sv-case-choice');const input=make('input');input.type='radio';input.name='sv-case-appliance';input.dataset.key='appliance-'+option[0];input.checked=answers.hasAppliance===option[2];
            input.addEventListener('change',()=>{answers.hasAppliance=option[2];delete answers.removeAppliance;render();});
            label.append(input,make('span','',option[1]));group.append(label);
          });
          body.append(group);
        }
        if(!onlyAdult&&decision.applianceOption){
          const label=make('label','sv-case-toggle');const input=make('input');input.type='checkbox';input.dataset.key='toggle';
          input.checked=typeof answers.removeAppliance==='boolean'?answers.removeAppliance:decision.applianceOption.defaultOn;
          input.addEventListener('change',()=>{answers.removeAppliance=input.checked;});
          const text=make('span');text.append(make('strong','',rules.MESSAGES.applianceToggle),make('small','',rules.MESSAGES.applianceNote));
          label.append(input,text);body.append(label);
        }
        // «Cerrar espacios»: solo si la persona lo pidió Y vimos un espacio. Por defecto «Conservar»; solo si elige cerrar se manda la orden.
        if(!onlyAdult&&decision.askCloseSpaces){
          const group=make('fieldset','sv-case-question');group.append(make('legend','',rules.MESSAGES.spaceQuestion));
          [['keep',rules.MESSAGES.spaceKeep,false],['close',rules.MESSAGES.spaceClose,true]].forEach(option=>{
            const label=make('label','sv-case-choice');const input=make('input');input.type='radio';input.name='sv-case-close-spaces';input.dataset.key='close-'+option[0];input.checked=(answers.closeSpaces===true)===option[2];
            input.addEventListener('change',()=>{answers.closeSpaces=option[2];render();});
            label.append(input,make('span','',option[1]));group.append(label);
          });
          body.append(group);
        }
        if(needAdult){
          const label=make('label','sv-check');adultCheck=make('input');adultCheck.type='checkbox';adultCheck.dataset.key='adult';adultCheck.checked=answers.adultConfirmed===true;
          adultCheck.addEventListener('change',()=>{answers.adultConfirmed=adultCheck.checked;refresh();});
          label.append(adultCheck,make('span','',rules.MESSAGES.adultCheck));body.append(label);
        }
        if(!onlyAdult)decision.suggestions.forEach(item=>{
          const button=make('button','sv-case-suggest',item.message);button.type='button';button.dataset.key='suggest';
          button.addEventListener('click',()=>{objective=item.objective;note='Listo: se mostrará alineado y con carillas.';render();});
          body.append(button);
        });
        if(note){const status=make('p','sv-footnote',note);status.setAttribute('role','status');body.append(status);}
        refresh();
        if(focusKey){const again=body.querySelector('[data-key="'+focusKey+'"]');if(again)again.focus();}
      }
      let closed=false;
      const close=value=>{if(closed)return;closed=true;dialog.close();dialog.remove();previous?.focus?.();resolve(value);};
      go.addEventListener('click',()=>{if(needAdult&&!(adultCheck&&adultCheck.checked))return;close({proceed:true,answers:{...answers},objective});});
      back.addEventListener('click',()=>close({proceed:false}));
      dialog.addEventListener('cancel',event=>{event.preventDefault();close({proceed:false});});
      render();document.body.append(dialog);dialog.showModal();back.focus();
    });
  }
  // Aviso de bloqueo con salida: «Tomar otra foto» (principal) o «Usar la foto de todos modos». Devuelve true si la persona sigue.
  function blockDialog(message) {
    const rules=root.SmylCaseRules;
    return new Promise(resolve=>{
      const previous=document.activeElement;
      const dialog=document.createElement('dialog');dialog.className='smyl-visual-dialog sv-case';dialog.setAttribute('aria-labelledby','sv-case-title');
      const make=(tag,cls,text)=>{const el=document.createElement(tag);if(cls)el.className=cls;if(text)el.textContent=text;return el;};
      const title=make('h2','',rules.MESSAGES.blockTitle);title.id='sv-case-title';
      const actions=make('div','sv-actions');
      const anyway=make('button','',rules.MESSAGES.useAnyway);anyway.type='button';anyway.dataset.action='override';
      const retake=make('button','',rules.MESSAGES.retakePhoto);retake.type='button';retake.dataset.action='cancel';
      actions.append(anyway,retake);
      dialog.append(make('div','sv-eyebrow','SMYL · SIMULACIÓN VISUAL IA'),title,make('p','sv-description',message),actions);
      let closed=false;
      const close=value=>{if(closed)return;closed=true;dialog.close();dialog.remove();previous?.focus?.();resolve(value);};
      anyway.addEventListener('click',()=>close(true));
      retake.addEventListener('click',()=>close(false));
      dialog.addEventListener('cancel',event=>{event.preventDefault();close(false);});
      document.body.append(dialog);dialog.showModal();retake.focus();
    });
  }
  // Une análisis y reglas. Devuelve lo que la generación necesita; lanza un error amable si hay que parar (sin gastar imagen).
  async function caseStep(context,params) {
    const rules=root.SmylCaseRules;
    const smile=root.SmylSmileModes?root.SmylSmileModes.normalize(params.options||{}):{};
    let objective=smile.mode||params.options?.mode||'veneers';
    const found=await analyzeCase(context,params);
    if(!found.analyzed){
      // Sin análisis la simulación sigue como siempre; el motivo queda solo para el equipo.
      try{console.info('[SMYL] Análisis previo de la foto no disponible ('+(found.reason||'error')+'). La simulación continúa sin él.');}catch{}
      return {requestId:null,facts:[],removeAppliance:null,adultConfirmed:false,blockOverridden:false,options:params.options};
    }
    // La indicación de la persona pide cerrar espacios (chip «Contactos cerrados»): solo entonces se pregunta si vimos un espacio.
    const wantsClosure=rules.wantsClosure(params.options?.instructions);
    let answers=wantsClosure?{wantsClosure:true}:{};
    let decision=rules.decide(found.analysis,objective,answers);
    let options=params.options,blockOverridden=false;
    if(decision.block){
      // En lote no hay diálogo por foto: esa foto queda marcada y se puede simular sola desde la ruta individual, donde sí hay salida.
      if(context.batch||!await blockDialog(decision.block.message))throw caseError(decision.block.message,decision.block.code);
      blockOverridden=true;answers.overrideBlock=true;
      decision=rules.decide(found.analysis,objective,answers);
    }
    if(context.batch){
      // En lote no hay diálogo por foto: se usa lo predeterminado de la regla. La mayoría de edad se pide una sola vez para todo el lote.
      if(decision.askAdult){
        const shared=context.batch.shared||{};
        if(shared.adultConfirmed!==true){
          const reply=await caseDialog(found.analysis,objective,true);
          if(reply.proceed)shared.adultConfirmed=true;
        }
        if(shared.adultConfirmed!==true)throw caseError(rules.MESSAGES.adultNeeded,'adult_confirmation_missing');
        answers.adultConfirmed=true;
      }
    } else if(rules.needsDialog(decision)){
      const reply=await caseDialog(found.analysis,objective,false,answers);
      if(!reply.proceed)throw new Error('Generación cancelada. No se solicitó una imagen.');
      answers={...reply.answers,...(blockOverridden?{overrideBlock:true}:{})};
      if(reply.objective!==objective){
        objective=reply.objective;options={...options,mode:objective};
        try{context.onObjectiveChange?.(objective);}catch{}
      }
    }
    decision=rules.decide(found.analysis,objective,answers);
    // Con espacio detectado el bloque CONTACT CLOSURE se omite; si la persona no eligió cerrarlo, su frase «cerrar espacios» tampoco viaja.
    if(decision.contactClosure!=='default'){
      options={...options,contactClosure:decision.contactClosure};
      if(decision.contactClosure==='omit'&&wantsClosure)options.instructions=rules.stripClosure(options.instructions);
    }
    const removeAppliance=decision.applianceOption?(typeof answers.removeAppliance==='boolean'?answers.removeAppliance:decision.applianceOption.defaultOn):null;
    // Solo CÓDIGOS (nunca texto del modelo): la pantalla de resultado los traduce a frases fijas en «Lo que tomamos en cuenta».
    const noticeCodes=decision.notices.map(n=>n.code);
    if(decision.applianceOption&&typeof removeAppliance==='boolean')noticeCodes.push(rules.applianceNoteCode(decision.applianceOption.type,removeAppliance));
    return {requestId:found.requestId,facts:decision.promptFacts,removeAppliance,adultConfirmed:answers.adultConfirmed===true,blockOverridden,options,noticeCodes};
  }
  async function run(context) {
    if(active)throw new Error('Ya hay una simulación en curso.');
    active=true;
    let options = {...context.options, construction:constructionOf(context.options)};
    try {
      await context.authorize();
      if(context.batch&&!context.batch.isCurrent())throw new Error('La sesión o las fotos cambiaron.');
      const input=await context.prepare();
      let candidate=context.cached;
      // Datos de la generación que necesita el verificador (solo existen en una generación nueva).
      let fresh=null;
      if(!candidate) {
        if(context.revalidate)throw new Error('No hay una propuesta de esta modalidad para revisar. No se generó otra.');
        context.onStatus?.('consent');
        const linkedPatient=typeof context.patientId==='function'?context.patientId():context.patientId;
        const signedConsent=root.SmylSimConsent;
        const needsSignature=!linkedPatient&&!!signedConsent&&signedConsent.enabled()&&!signedConsent.current();
        // A batch authorizes the exact set of original photos once. Individual
        // calls still run the existing session, crop and composition checks.
        if(context.batch) {
          if(!context.batch.isCurrent())throw new Error('Las fotos o la sesión cambiaron. Vuelve a revisar la selección.');
        } else if(!await review({before:input.dataUrl,consent:true,construction:options.construction,options,signature:needsSignature}))throw new Error('Generación cancelada. No se solicitó una imagen.');
        // Toda generación pasa por una casilla de autorización (la individual de arriba o la del lote): se registra cuándo.
        const aiConsent=(context.batch&&context.batch.consentAt)||new Date().toISOString();
        const signed=!linkedPatient&&signedConsent&&signedConsent.enabled()?signedConsent.current():null;
        // Fase 3: antes de gastar una imagen se analiza la foto (no consume cupo) y se aplican las reglas fijas. Solo en la primera generación
        // de una foto: el cambio solo de tono, la corrección local y la etapa de carillas parten de una imagen ya aprobada.
        let caseResult={requestId:null,facts:[],removeAppliance:null,adultConfirmed:false,blockOverridden:false,options,noticeCodes:[]};
        if(root.SmylCaseRules&&!options.materialOnly&&!options.refineTargets?.length&&options.stage!=='finishing'){
          context.onStatus?.('analyzing');
          caseResult=await caseStep(context,{input,options,aiConsent,patientId:linkedPatient,simulationConsentId:signed?signed.id:null});
          options=caseResult.options;
        }
        context.onStatus?.('generating');
        candidate=await request({...context,input,options,aiConsent,patientId:linkedPatient,simulationConsentId:signed?signed.id:null,caseAnalysisRequestId:caseResult.requestId,promptFacts:caseResult.facts,removeAppliance:caseResult.removeAppliance,adultConfirmed:caseResult.adultConfirmed,blockOverridden:caseResult.blockOverridden});
        if(context.batch&&!context.batch.isCurrent())throw new Error('La sesión o las fotos cambiaron. El resultado no se aplicó.');
        context.onGenerated?.();
        candidate.meta.dentalReview=options.dentalReview||null;
        candidate.meta.caseNoticeCodes=Array.isArray(caseResult.noticeCodes)?caseResult.noticeCodes.slice(0,12):[];
        // Fase 4: ANTES de guardar la propuesta se marca «pending» (y se anota lo que el verificador necesitará): si la pestaña muere durante la
        // verificación, al reabrir se verifica en ese momento; nunca vuelve como aceptable sin revisar.
        if(root.SmylResultRules){
          candidate.meta.verdict='pending';
          candidate.meta.verifierContext={objective:root.SmylResultRules.objectiveFor({...(candidate.meta.visualOptions||{}),refineTargets:options.refineTargets}),removeAppliance:caseResult.removeAppliance===true};
          candidate.meta.aiConsentAt=aiConsent;
        }
        context.save(candidate);
        fresh={removeAppliance:caseResult.removeAppliance,aiConsent,patientId:linkedPatient,simulationConsentId:signed?signed.id:null,options};
      }
      let after=await context.compose(candidate.url,input,candidate.meta.visualOptions||{});
      if(context.batch&&!context.batch.isCurrent())throw new Error('La sesión o las fotos cambiaron. El resultado no se aplicó.');
      // Fase 4: ¿el resultado salió bien? En toda generación nueva o propuesta sin veredicto final, si la regla está cargada; el servidor sin verificador o apagado devuelve «no_verificado».
      // Un veredicto final guardado se respeta; sin veredicto (propuestas de antes de esta fase) o «pending» se verifica ahora.
      const stored=candidate.meta.verdict;
      let verification=root.SmylResultRules&&stored&&stored!=='pending'&&root.SmylResultRules.VERDICTS.indexOf(stored)>=0?{verdict:stored,reasons:Array.isArray(candidate.meta.verdictReasons)?candidate.meta.verdictReasons:[]}:null;
      if(!verification&&root.SmylResultRules){
        let params=fresh;
        if(!params){
          const linked=typeof context.patientId==='function'?context.patientId():context.patientId;
          const sc=root.SmylSimConsent,signedNow=!linked&&sc&&sc.enabled()?sc.current():null;
          params={removeAppliance:candidate.meta.verifierContext?.removeAppliance===true,aiConsent:(context.batch&&context.batch.consentAt)||candidate.meta.aiConsentAt||null,patientId:linked,simulationConsentId:signedNow?signedNow.id:null,options};
        }
        verification=await verifyResult(context,{input,candidate,...params});
        if(context.batch&&!context.batch.isCurrent())throw new Error('La sesión o las fotos cambiaron. El resultado no se aplicó.');
        // Una vista previa rechazada no se conserva como propuesta pendiente (solo vive en esta ventana) y se marca como descartada.
        // Primero se quita de lo guardado y después se anota el veredicto: un «rechazado» nunca llega a persistirse.
        if(verification.verdict==='rechazado'){context.discard();notify(context,candidate,{status:'discarded'});}
        candidate.meta.verdict=verification.verdict;candidate.meta.verdictReasons=verification.reasons;
      }
      const adjust=context.adjust?async()=>{const url=await context.adjust(candidate.url,input);if(url)after=url;return url;}:null;
      async function reviewResult() {
        if(context.batch&&!context.batch.isCurrent())throw new Error('Las fotos o la sesión cambiaron. La propuesta no se aplicó.');
        context.onStatus?.('review');
        const isRejected=!!verification&&verification.verdict==='rechazado';
        const approved=await review({verification,before:context.original,after,rawBefore:input.dataUrl,rawAfter:candidate.url,construction:constructionOf(candidate.meta),adjust,options:candidate.meta.visualOptions||{},isCurrent:context.batch?.isCurrent,feedback:typeof context.feedback==='function'?payload=>context.feedback(candidate.meta?.requestId||context.requestId,payload):null});
        if(context.batch&&!context.batch.isCurrent())throw new Error('Las fotos o la sesión cambiaron. La propuesta no se aplicó.');
        if(isRejected){
          // Rechazada: no se acepta, no se guarda y no se comparte (context.accept nunca se llama, aunque el diálogo devolviera true).
          context.discard();const error=new Error('Esta vista previa no salió bien. La fotografía original sigue intacta; puedes probar otra versión.');error.discarded=true;error.rejected=true;throw error;
        }
        if(!approved) {context.discard();notify(context,candidate,{status:'discarded'});const error=new Error('Propuesta descartada. La fotografía original sigue intacta; no se generó otra imagen.');error.discarded=true;throw error;}
        context.accept(candidate.meta,after,candidate,input);
        notify(context,candidate,{status:'accepted'});
        return after;
      }
      // Generate the whole selection first; never auto-approve patient images.
      if(context.batch)return {review:async function(){
        if(active)throw new Error('Ya hay una simulación en curso.');
        active=true;try{return await reviewResult();}finally{active=false;}
      }};
      return await reviewResult();
    } catch(error) {
      error.requestId=error.requestId||context.requestId;
      throw error;
    } finally {active=false;}
  }
  // caseStep se expone solo para pruebas del diálogo «Lo que vimos en la foto».
  root.SmylVisualSimulation={CONTRACT,prompt,review,run,caseStep};
})(typeof window==='undefined'?globalThis:window);
