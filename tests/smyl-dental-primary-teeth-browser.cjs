// Dentición temporal (Fases 3a y 3b) con el espacio de trabajo y el registro dental reales; solo se simula la frontera de datos.
// Runs the patient workspace, dental record, map and periodontal dialog together.
// Only the authenticated data boundary is simulated. Browser requests stay offline.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const output = path.join(root, 'artifacts');
const tenant = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const patient = '11111111-1111-4111-8111-111111111111';
const scripts = [
  'smyl-case-model.js', 'smyl-dental-model.js', 'smyl-dental-dictation.js', 'smyl-tooth-map.js', 'smyl-periodontal-context.js',
  'smyl-periodontal-mila.js', 'smyl-periodontal-graph.js', 'smyl-periodontal-guided-model.js',
  'smyl-periodontal-guided.js', 'smyl-periodontal-review.js', 'smyl-dental-record.js',
  'smyl-dental-finding-editor.js', 'smyl-case-workspace.js'
];
const styles = [
  'smyl-design-system-v2.css', 'smyl-patient-cases.css', 'smyl-dental-record.css',
  'smyl-dental-finding-editor.css', 'smyl-case-workspace.css', 'smyl-ui-template-v3.css',
  'smyl-ui-datta-v4.css', 'smyl-periodontal-graph.css', 'smyl-periodontal-review.css', 'smyl-periodontal-guided.css'
];

function installClient({ tenant, patient, actor }) {
  window.tenantId = tenant;
  window.pacienteActual = { id:patient, nombre:'Paciente de prueba' };
  window.miRolEquipo = actor===tenant?'dueño':'staff';
  window.miUsuario = {id:actor};
  let user={id:actor,is_anonymous:false};
  const listeners=[];
  window.testSession = active => {
    if (!active) user=null;
    for (const listener of listeners) listener(user?'TOKEN_REFRESHED':'SIGNED_OUT',user?{user}:null);
  };
  window.sbTimeout = request => Promise.resolve(request);
  window.SmylPatient360 = {
    open:key=>key==='treatment',
    context: () => ({ ready:true, state:'ready', historyRevision:1, coverage:{pending:[]} }),
    files: () => ({total:0})
  };
  window.SmylPatientFiles = {access:(t,p)=>t===tenant && p===patient ? {state:'ready',canRead:true,canWrite:true} : null};
  window.sb = {
    auth: {
      getUser: async () => ({data:{user},error:null}),
      onAuthStateChange: listener => listeners.push(listener)
    },
    from(table) {
      const filters = {};
      const query = {
        select: () => query,
        eq(key,value) { filters[key]=value; return query; },
        in(key,values) { filters[key]=values; return query; },
        maybeSingle: () => window.testRead({table, filters}),
        then(resolve,reject) { return window.testRead({table,filters}).then(resolve,reject); }
      };
      return query;
    },
    rpc: (name,args) => window.testRpc({name,args})
  };
}


const uid = n => `aaaaaaaa-aaaa-4aaa-8aaa-${String(n).padStart(12,'0')}`;
const ev = (n,tooth,surface,extra={}) => ({id:uid(n),tooth,surface,conditionCode:'caries',condition:'Caries',state:'active',capture:'touch',supersedes:null,sourceRef:null,...extra});
const documento = (events,dentition) => ({schema:1,teeth:{},studies:[],findings:{schema:2,events},...(dentition?{dentition}:{})});

async function scenario(browser, spec) {
  const ctx = await browser.newContext({viewport:{width:spec.width,height:spec.height},hasTouch:spec.width<=768,isMobile:spec.width<=768,locale:'es-MX',reducedMotion:'reduce',serviceWorkers:'block'});
  const page = await ctx.newPage();
  page.setDefaultTimeout(6500);
  const errors = [], saved = [];
  page.on('pageerror', err => errors.push(err.message));
  page.on('dialog', dialog => dialog.accept());
  let row = {tenant_id:tenant,patient_id:patient,revision:1,updated_by:tenant,updated_at:'2026-12-01T10:00:00Z',document:spec.doc};
  await page.exposeFunction('testRead', ({table,filters}) => {
    if (table==='smyl_dental_records') return {data:row,error:null};
    return {data:[],error:null};
  });
  await page.exposeFunction('testRpc', ({name,args}) => {
    assert.equal(name,'smyl_save_dental_record');
    saved.push(args.p_document);
    row = {tenant_id:tenant,patient_id:patient,revision:row.revision+1,document:args.p_document,updated_by:tenant,updated_at:new Date().toISOString()};
    return {data:row,error:null};
  });
  await page.addInitScript(installClient,{tenant,patient,actor:tenant});
  const allowed = new Set([...scripts,...styles]);
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <style>*{box-sizing:border-box}body{margin:0;font:16px system-ui;background:#f4f7fa}button,input,select,textarea{font:inherit}[hidden]{display:none!important}</style>
    ${styles.map(name=>'<link rel="stylesheet" href="/'+name+'">').join('')}
    ${scripts.map(name=>'<script defer src="/'+name+'"></script>').join('')}
    </head><body><main id="p-paciente-detalle" class="activa"><div class="clinic-layout"></div></main></body></html>`;
  await ctx.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin!=='https://smyl.test') return route.abort();
    const name = url.pathname.slice(1);
    if (!name) return route.fulfill({contentType:'text/html',body:html});
    if (!allowed.has(name)) return route.fulfill({status:404,body:''});
    return route.fulfill({contentType:name.endsWith('.js')?'text/javascript':'text/css',body:await fs.readFile(path.join(root,name))});
  });
  const teeth = () => page.locator('.cw-clinical-odontogram .dr-tooth').count();
  const control = name => page.locator('.cw-map-dentition').getByRole('button',{name,exact:true});
  try {
    await page.goto('https://smyl.test/');
    await page.waitForFunction(()=>!!window.SmylCaseWorkspace);
    const tab = page.locator('#cw-evaluation-task-findings');
    await tab.waitFor({state:'attached'});
    if (await tab.isVisible()) await tab.click();
    else if(await tab.getAttribute('aria-selected')!=='true')await page.getByRole('button',{name:'Continuar a revisión',exact:true}).click();
    await page.locator('.cw-clinical-odontogram .dr-tooth').first().waitFor();
    await page.waitForFunction(()=>!document.querySelector('.cw-clinical-odontogram .dr-tooth[disabled]'));
    assert.equal(await teeth(), spec.expected, 'piezas dibujadas');
    assert.equal(await control(spec.pressed).getAttribute('aria-pressed'),'true');
    await fs.mkdir(output,{recursive:true});
    if (spec.name==='mixta') {
      // Con hallazgos vigentes en permanentes y temporales no se puede ocultar ninguna: se avisa y se conserva el modo.
      await control('Temporal').click();
      assert.match(await page.locator('.cw-map-dentition-note').innerText(),/No se cambió a Dentición temporal: hay registros vigentes en la pieza 16\..*Nada se borra\./);
      assert.equal(await teeth(), 52);
      await control('Permanente').click();
      assert.match(await page.locator('.cw-map-dentition-note').innerText(),/piezas 55, 75/);
      assert.equal(await teeth(), 52);
      // Pieza temporal: nombre anatómico y editor de hallazgos con cara oclusal.
      await page.locator('.cw-clinical-odontogram [data-tooth="55"]').click();
      assert.match(await page.locator('.cw-map-inspector-title').innerText(),/Pieza 55 · Segundo molar temporal superior derecho/);
      await page.locator('.cw-map-finding-editor').getByText('Diente temporal posterior · cara oclusal').waitFor();
      // La capa de periodoncia solo dibuja permanentes y esconde el selector.
      await page.locator('.cw-map-filter[data-label="Periodoncia"]').click();
      assert.equal(await teeth(), 32);
      assert.equal(await page.locator('.cw-map-dentition').isVisible(), false);
      await page.locator('.cw-map-filter[data-label="Vista clínica"]').click();
      assert.equal(await teeth(), 52);
      // Fase 3b: ya no hay aviso de «aún no se pueden presupuestar»; los hallazgos temporales entran al plan.
      await page.evaluate(()=>SmylCaseWorkspace.open('plan'));
      assert.equal(await page.getByText('aún no se pueden presupuestar').count(),0);
      assert.deepEqual(await page.evaluate(()=>Array.from(SmylDentalProgress.findings(tenantId,pacienteActual.id),f=>f.tooth).sort()),['16','55','75']);
      await page.evaluate(()=>SmylCaseWorkspace.open('review'));
      await page.screenshot({path:path.join(output,`dentition-workspace-mixta-${spec.width}.png`),animations:'disabled',fullPage:true});
    } else {
      // Paciente solo con temporales: sin aviso de plan vacío; cambiar a Mixta es un borrador que se guarda con el documento.
      await page.screenshot({path:path.join(output,`dentition-workspace-temporal-${spec.width}.png`),animations:'disabled',fullPage:true});
      await control('Mixta').click();
      assert.equal(await teeth(), 52);
      assert.equal(await control('Mixta').getAttribute('aria-pressed'),'true');
      assert.equal(saved.length,0,'cambiar la dentición no guarda sola');
      await page.evaluate(()=>document.querySelector('.dr-form > .dr-primary').click());
      await page.waitForFunction(()=>SmylDentalProgress.status(tenantId,pacienteActual.id,null)?.dirty===false);
      assert.equal(saved.length,1);
      assert.equal(saved[0].dentition,'mixed');
      assert.equal(saved[0].findings.events.length,1,'no se perdió ningún hallazgo');
      await control('Permanente').click();
      assert.match(await page.locator('.cw-map-dentition-note').innerText(),/la pieza 55/);
      assert.equal(await teeth(), 52);
    }
    assert.deepEqual(errors,[]);
    console.log(`${spec.width} px ${spec.name}: ${spec.expected} piezas, selector, aviso y guardado correctos.`);
  } catch (err) {
    console.error({spec:spec.name,width:spec.width,pageErrors:errors,visible:await page.locator('body').innerText().then(v=>v.slice(-600)).catch(()=>null)});
    throw err;
  } finally {await ctx.close();}
}

(async () => {
  const browser = await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH||undefined});
  try {
    const failures = [];
    const mixed = documento([ev(1,'16','O'),ev(2,'55','O'),ev(3,'75','O')],'mixed');
    const childOnly = documento([ev(4,'55','O')],'primary');
    for (const width of [1280,390]) {
      for (const spec of [{name:'mixta',doc:mixed,expected:52,pressed:'Mixta'},{name:'temporal',doc:childOnly,expected:20,pressed:'Temporal'}]) {
        try { await scenario(browser,{...spec,width,height:width>600?900:844}); }
        catch (err) { failures.push(err); }
      }
    }
    if (failures.length) throw new AggregateError(failures,'Falló la dentición temporal en navegador.');
  } finally {await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
