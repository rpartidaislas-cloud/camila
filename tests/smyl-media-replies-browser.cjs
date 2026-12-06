const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const fixture = name => pathToFileURL(path.join(__dirname, 'fixtures', name)).href;
const image = readFileSync(path.join(root, 'icons', 'smyl_pwa.png'));
const assetOrigin = 'https://smyl-media-fixture.example.invalid';
async function editor(browser, width) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    // This synthetic HTTPS endpoint is fulfilled entirely inside this test.
    await page.route(assetOrigin + '/assets/**', async route => {
        const asset = decodeURIComponent(new URL(route.request().url()).pathname);
        const contentType = asset.endsWith('.png') ? 'image/png' : asset.endsWith('.m4a') ? 'audio/mp4' : 'video/mp4';
        await route.fulfill({ status: 200, contentType, body: contentType === 'image/png' ? image : Buffer.from('invalid-offline-media-fixture'), headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
    });
    await page.goto(fixture('smyl-connections-security-v33-preview.html'));
    await page.addStyleTag({ path: path.join(root, 'smyl-media-replies.css') });
    await page.addScriptTag({ path: path.join(root, 'smyl-media-context.js') });
    await page.addScriptTag({ path: path.join(root, 'smyl-media-replies.js') });
    await page.evaluate(() => {
        window.tenantId = '11111111-1111-4111-8111-111111111111';
        const files = new Map(), rules = new Map();
        window.mediaTestCalls = [];
        window.sb = {
            from: () => ({ select: () => ({ eq: () => ({ order: () => ({ data: [...rules.values()] }) }) }) }),
            storage: { from: () => ({
                    list: () => ({ data: [...files.keys()].map(k => ({ name: k.split('/')[1], metadata: { mimetype: files.get(k).type } })) }),
                    upload: (k, f) => { files.set(k, f); return {}; },
                    createSignedUrl: k => ({ data: { signedUrl: 'https://smyl-media-fixture.example.invalid/assets/' + encodeURIComponent(k) } })
                }) },
            rpc: (name, p) => {
                const row = rules.get(p.p_id) || { id: p.p_id, revision: 0, active_revision: null, tested_revision: null };
                const match = /fotos/i.test(p.p_message) && /carillas/i.test(p.p_message);
                if (p.p_action === 'test') window.mediaTestCalls.push(p.p_message);
                if (p.p_action === 'save') {
                    row.revision++;
                    row.draft = p.p_draft;
                    row.tested_revision = null;
                }
                if (p.p_action === 'test' && match)
                    row.tested_revision = row.revision;
                if (p.p_action === 'activate')
                    row.active_revision = row.revision;
                if (p.p_action === 'pause')
                    row.active_revision = null;
                rules.set(row.id, row);
                return { data: { rule: structuredClone(row), matched: match } };
            }
        };
    });
    await page.evaluate(async () => { await window.SmylMediaReplies.openEditor(); });
    const dialog = page.locator('.media-rule-dialog');
    await dialog.locator('[data-upload]').setInputFiles({ name: 'ejemplo.png', mimeType: 'image/png', buffer: image });
    await page.waitForFunction(() => document.querySelector('[data-assets]').value.endsWith('ejemplo.png'));
    assert(await dialog.locator('[data-activate]').isDisabled());
    await dialog.locator('[data-response-preview] img').waitFor();
    await page.waitForFunction(() => document.querySelector('[data-response-preview] img')?.naturalWidth > 0);
    await dialog.locator('.media-rule-context summary').click();
    await dialog.locator('[data-previous]').fill('Quiero información de carillas');
    await dialog.locator('[data-example]').fill('¿Me muestran fotos?');
    await dialog.locator('[data-test]').click();
    await dialog.locator('[data-preview]').filter({ hasText: 'Coincide con esta solicitud' }).waitFor();
    assert.deepEqual(await page.evaluate(() => window.mediaTestCalls), ['Quiero información de carillas\n¿Me muestran fotos?']);
    assert(await dialog.locator('[data-activate]').isEnabled());
    assert(await dialog.evaluate(d => d.scrollWidth <= d.clientWidth + 1 && d.getBoundingClientRect().right <= innerWidth));
    await dialog.locator('[data-activate]').click();
    await dialog.locator('[data-pause]').waitFor();
    await dialog.locator('[data-close]').click();
    await dialog.waitFor({ state: 'detached' });
    await page.evaluate(async () => { await window.SmylMediaReplies.openEditor(); });
    assert.equal(await page.locator('[data-title]').inputValue(), 'Ejemplos de carillas');
    await page.locator('[data-pause]').click();
    await page.waitForFunction(() => document.querySelector('[data-pause]').hidden);
    for (const [name, mime, tag] of [['voz.m4a', 'audio/mp4', 'audio'], ['carillas.mp4', 'video/mp4', 'video']]) {
        await page.locator('[data-upload]').setInputFiles({ name, mimeType: mime, buffer: Buffer.from('fixture') });
        await page.waitForFunction(n => document.querySelector('[data-assets]').value.endsWith(n), name);
        if (tag === 'audio') {
            assert.equal(await page.locator('[data-channels] input:checked').count(), 3);
        }
        await dialog.locator('[data-response-preview] ' + tag).waitFor();
        await page.waitForFunction(() => document.querySelector('[data-response-preview-status]')?.dataset.kind === 'error');
        const testedBefore = await page.evaluate(() => window.mediaTestCalls.length);
        await dialog.locator('[data-test]').click();
        assert(await dialog.locator('[data-activate]').isDisabled(), 'Undecodable ' + tag + ' cannot activate');
        assert.equal(await page.evaluate(() => window.mediaTestCalls.length), testedBefore, 'Unreadable media cannot pass the server test');
    }
    await page.close();
}
async function inbox(browser, mime, wireKind) {
    const page = await browser.newPage();
    await page.goto(fixture('smyl-inbox-stage7-preview.html') + '?focus&mobile-layout');
    await page.waitForSelector('html[data-preview-ready]');
    await page.addScriptTag({ path: path.join(root, 'smyl-media-context.js') });
    await page.addScriptTag({ path: path.join(root, 'smyl-media-replies.js') });
    await page.evaluate(mime => {
        window.sent = [];
        window.tenantId = 'demo';
        window.sb.rpc = async (name) => ({ data: name === 'smyl_suggest_media_reply' ? [{ id: 'a', title: 'Carillas', reply_text: 'Ejemplo del equipo.', asset: 'demo/item~ejemplo.mp4' }] : [] });
        window.sb.storage = { from: () => ({ download: async () => ({ data: new Blob(['test'], { type: mime }) }) }) };
        const fetchDemo = window.fetch;
        window.fetch = (input, init) => {
            const multipart = init?.body instanceof FormData;
            const body = !multipart && typeof init?.body === 'string' ? JSON.parse(init.body) : {};
            if (multipart || body.action === 'send') {
                sent.push(multipart ? [init.body.get('kind'), init.body.get('conversation_id')] : [body.content, body.conversation_id]);
                return Promise.resolve(new Response(JSON.stringify({ message: { id: 'sent' + sent.length, role: 'assistant', author_type: 'team', created_at: new Date().toISOString(), content: body.content || 'Video', status: 'sent' } }), { status: 200 }));
            }
            return fetchDemo(input, init);
        };
        window.dispatchEvent(new Event('smyl:media-rules-changed'));
    }, mime);
    await page.locator('[data-media-offer] button').click();
    assert.equal(await page.locator('#smyl-inbox-message').inputValue(), 'Ejemplo del equipo.');
    assert.equal(await page.evaluate(() => sent.length), 0);
    await page.locator('[data-compose-send]').click();
    await page.waitForFunction(() => sent.length === 2);
    assert.deepEqual(await page.evaluate(() => sent), [['Ejemplo del equipo.', 'c-preview'], [wireKind, 'c-preview']]);
    await page.close();
}
(async () => {
    const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe' });
    try {
        for (const w of [1280, 820, 390])
            await editor(browser, w);
        for (const [mime, kind] of [['image/png', 'image'], ['audio/mpeg', 'audio_clip'], ['video/mp4', 'video']])
            await inbox(browser, mime, kind);
        console.log('OK · editor 1280/820/390 y envío sugerido en chat simulado');
    }
    finally {
        await browser.close();
    }
})().catch(e => { console.error(e); process.exitCode = 1; });
