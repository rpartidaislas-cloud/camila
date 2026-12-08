// Voz de MILA en la entrevista en tiempo real: frases en orden, interrupción, respaldo con la voz del navegador y tope de peticiones en paralelo.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../smyl-mila-rt-voice.js', import.meta.url), 'utf8');

function entorno() {
  const audios = [], habladas = [], logs = [];
  class Audio {
    constructor() { this.attrs = {}; this.src = ''; audios.push(this); }
    setAttribute(k, v) { this.attrs[k] = v; }
    play() { this.playing = true; return Promise.resolve().then(() => { if (this.onplay) this.onplay(); }); }
    pause() { this.playing = false; } load() {} removeAttribute(k) { if (k === 'src') this.src = ''; }
    termina() { if (this.onended) this.onended(); }
  }
  const root = {
    Audio, Blob, AbortController, console: { info: (...a) => logs.push(a), error() {} },
    URL: { createObjectURL: () => 'blob:x' + audios.length, revokeObjectURL() {} },
    SpeechSynthesisUtterance: class { constructor(t) { this.text = t; } },
    speechSynthesis: { cancel() { habladas.cancelaciones = (habladas.cancelaciones || 0) + 1; }, speak(u) { habladas.push(u.text); setTimeout(() => u.onstart && u.onstart(), 0); setTimeout(() => u.onend && u.onend(), 1); } },
    setTimeout, clearTimeout, Date, Promise, Object, String, Array, Math,
  };
  root.window = root;
  new Function('window', 'globalThis', 'Audio', 'URL', 'Blob', 'AbortController', 'URL', src.replace('typeof window !== \'undefined\' ? window : globalThis', 'window'))(root, root, Audio, root.URL, Blob, AbortController, root.URL);
  return { root, audios, habladas, logs, api: root.SmylMilaRtVoice };
}
const mp3 = () => new Blob([new Uint8Array(400)], { type: 'audio/mpeg' });
const espera = (ms = 5) => new Promise((r) => setTimeout(r, ms));

test('cortar: frases completas, une las muy cortas y parte lo larguísimo', () => {
  const { api } = entorno();
  let r = api.cortar('Hola, soy MILA. Voy a hacerte unas preguntas sobre tu salud. ¿Estás de acuerdo? Si', false);
  assert.deepEqual(r.frases, ['Hola, soy MILA. Voy a hacerte unas preguntas sobre tu salud.', '¿Estás de acuerdo?']);
  assert.equal(r.resto.trim(), 'Si');
  r = api.cortar('Sí. Claro que sí, con gusto te ayudo hoy.', false);
  assert.equal(r.frases.length, 1, '«Sí.» se une con lo que sigue');
  r = api.cortar('Dr. Pérez te atenderá mañana a las 10.', true);
  assert.equal(r.frases.length, 1, 'la abreviatura no parte la frase');
  r = api.cortar('palabra '.repeat(150), true);
  assert.ok(r.frases.length >= 3 && r.frases.every((f) => f.length <= 380));
  assert.deepEqual(api.cortar('Termina sin punto', true).frases, ['Termina sin punto']);
});

test('dice las frases en orden y avisa cuándo habla y cuándo calla', async () => {
  const { api, audios } = entorno(); const pidio = [], estados = [];
  const voz = api.create({ fetchAudio: async (t) => { pidio.push(t); return mp3(); }, onspeaking: (v) => estados.push(v) });
  voz.push('Primera frase de MILA para ti. Segunda fr'); voz.push('ase que llega después. '); voz.flush();
  await espera();
  assert.deepEqual(pidio, ['Primera frase de MILA para ti.', 'Segunda frase que llega después.']);
  const a = audios[0]; assert.ok(a.playing && estados[0] === true);
  a.termina(); await espera();
  const b = audios[1]; assert.equal(b.playing, true, 'la segunda frase suena en el otro elemento de audio');
  b.termina(); await espera();
  assert.deepEqual(estados, [true, false]); assert.equal(voz.idle(), true);
});

test('interrupción: cancel() corta lo que suena, descarta lo pendiente y no llega audio tarde', async () => {
  const { api, audios } = entorno(); let suelta; const pidio = [];
  const voz = api.create({ fetchAudio: (t) => { pidio.push(t); return new Promise((r) => { if (pidio.length === 1) r(mp3()); else suelta = () => r(mp3()); }); } });
  voz.push('Frase uno bastante larga. Frase dos bastante larga. '); voz.flush(); await espera();
  assert.equal(audios[0].playing, true); assert.equal(pidio.length, 2);
  voz.cancel(); assert.equal(audios[0].playing, false); assert.equal(voz.idle(), true);
  suelta(); await espera(); assert.equal(audios[0].playing, false, 'lo que llega después de cancelar no suena');
  voz.push('Frase nueva después de interrumpir. '); voz.flush(); await espera();
  assert.ok(pidio.includes('Frase nueva después de interrumpir.'));
});

test('si ElevenLabs falla, esa frase se dice con la voz del navegador y con «sin configurar» no se insiste', async () => {
  const { api, habladas, logs } = entorno(); let llamadas = 0;
  const voz = api.create({ fetchAudio: async () => { llamadas++; const e = new Error('x'); e.code = 'tts_not_configured'; e.detalle = 'proveedor_401'; throw e; } });
  voz.push('Esta frase usa la voz del navegador. '); voz.flush(); await espera(15);
  assert.deepEqual([...habladas], ['Esta frase usa la voz del navegador.']); assert.equal(llamadas, 1);
  voz.push('Otra frase después del fallo seguro. '); voz.flush(); await espera(15);
  assert.equal(llamadas, 1, 'no vuelve a pedir audio a ElevenLabs por un rato');
  assert.equal(habladas.length, 2);
  assert.ok(logs.some((l) => /voz del navegador/.test(l[0])));
});

test('nunca pide más de 2 frases a la vez (el servidor acepta 3 simultáneas)', async () => {
  const { api } = entorno(); let enVuelo = 0, maximo = 0; const liberar = [];
  const voz = api.create({ fetchAudio: () => { enVuelo++; maximo = Math.max(maximo, enVuelo); return new Promise((r) => liberar.push(() => { enVuelo--; r(mp3()); })); } });
  voz.push('Frase número uno de la lista. Frase número dos de la lista. Frase número tres de la lista. Frase número cuatro de la lista. '); voz.flush(); await espera();
  assert.equal(maximo, 2);
  voz.destroy();
});

test('el cliente de la entrevista usa el módulo, corta la voz al interrumpir y espera la despedida', () => {
  const html = fs.readFileSync(new URL('../mila-movil.html', import.meta.url), 'utf8');
  assert.match(html, /<script src="smyl-mila-rt-voice\.js\?v=4"><\/script>/);
  assert.match(html, /out\.voice!=='elevenlabs'\)destroyVoice\(\)/);
  assert.match(html, /response\.output_text\.delta/); assert.match(html, /response\.output_text\.done/);
  assert.match(html, /action:'tts',id:st\.id,device:st\.device/);
  assert.match(html, /function finishWhenQuiet/);
  assert.doesNotMatch(html, /xi-api-key|ELEVENLABS|api\.elevenlabs\.io/, 'el celular no conoce al proveedor ni su clave');
  for (const f of ['smyl-mila-rt-voice.js', 'mila-movil.html']) assert.equal(fs.readFileSync(new URL(`../mobile/www/${f}`, import.meta.url), 'utf8'), fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), `${f} idéntico en mobile/www`);
});

test('tras interrumpir con peticiones en vuelo el tope de 2 en paralelo se conserva', async () => {
  const { api } = entorno(); let enVuelo = 0, maximo = 0; const liberar = [];
  const voz = api.create({ fetchAudio: (t, signal) => { enVuelo++; maximo = Math.max(maximo, enVuelo); return new Promise((r, rej) => { const fin = () => { enVuelo--; }; signal.addEventListener('abort', () => { fin(); rej(Object.assign(new Error('abort'), { code: 'red' })); }); liberar.push(() => { fin(); r(mp3()); }); }); } });
  voz.push('Frase número uno de la lista. Frase número dos de la lista. Frase número tres de la lista. '); voz.flush(); await espera();
  voz.cancel(); await espera();
  enVuelo = 0; maximo = 0;
  voz.push('Frase nueva uno de la lista. Frase nueva dos de la lista. Frase nueva tres de la lista. Frase nueva cuatro de la lista. '); voz.flush(); await espera();
  assert.equal(maximo, 2, 'el contador interno no queda negativo tras cancelar');
  voz.destroy();
});

test('cierre de la entrevista y respuestas interrumpidas en el cliente', () => {
  const html = fs.readFileSync(new URL('../mila-movil.html', import.meta.url), 'utf8');
  // Sin voz de ElevenLabs (modo apagado) se conserva la espera de 2,5 s de siempre antes de cerrar.
  assert.match(html, /Date\.now\(\)-t0>=2500&&\(!rt\.voice\|\|\(rt\.voice\.idle\(\)&&!rt\.respActive\)\)/);
  // Lo que llegue de una respuesta ya cortada (o con el micrófono en pausa) no se dice.
  assert.match(html, /rt\.dead\[rt\.curResp\]=1/); assert.match(html, /!deadResp\(st\.rt,e\)\)st\.rt\.voice\.push/);
});

test('dos elementos de audio: el siguiente trozo se precarga en el libre antes de que termine el actual y arranca al instante', async () => {
  const { api, audios } = entorno();
  const voz = api.create({ fetchAudio: async () => mp3() });
  assert.equal(audios.length, 2, 'crea dos elementos');
  voz.unlock(); assert.ok(audios[0].src.startsWith('data:audio') && audios[1].src.startsWith('data:audio'), 'unlock desbloquea ambos');
  audios.forEach((x) => { x.playing = false; });
  voz.push('Primera frase de la respuesta. Segunda frase de la respuesta. '); voz.flush(); await espera(10);
  const [a, b] = audios;
  assert.equal(a.playing, true); assert.ok(b.src && b.src.startsWith('blob:'), 'el siguiente ya está cargado en el otro elemento');
  assert.equal(b.playing, false, 'pero todavía no suena');
  const srcB = b.src; a.termina(); await espera();
  assert.equal(b.playing, true, 'arranca en cuanto termina el actual'); assert.equal(b.src, srcB, 'sin reasignar el src');
  b.termina(); await espera(); assert.equal(voz.idle(), true);
});

test('primera frase sola y las siguientes juntas en trozos de hasta 220 caracteres, con prev/next', async () => {
  const { api, audios } = entorno(); const pidio = [];
  const voz = api.create({ fetchAudio: async (t, s, ctx) => { pidio.push({ t, ctx }); return mp3(); } });
  const f = (n) => `Frase número ${n} que dice algo útil para el paciente hoy.`; // ~57 caracteres
  voz.push([1, 2, 3, 4, 5, 6].map(f).join(' ') + ' '); voz.flush(); await espera(15);
  assert.equal(pidio[0].t, f(1), 'la primera sale sola');
  assert.equal(pidio[0].ctx.prev, '');
  assert.ok(pidio.length >= 2 && pidio.length <= 4, 'agrupadas: ' + pidio.length);
  assert.ok(pidio.every((p) => p.t.length <= 220));
  assert.equal(pidio.map((p) => p.t).join(' '), [1, 2, 3, 4, 5, 6].map(f).join(' '), 'nada se pierde ni se repite');
  assert.equal(pidio[1].ctx.prev, pidio[0].t, 'prev = trozo anterior');
  assert.ok(pidio[1].t.includes(f(2)) && pidio[1].t.length > 100, 'las siguientes se juntan');
  const conNext = pidio.filter((p) => p.ctx.next); for (const p of conNext) assert.ok(pidio.some((q) => q.t === p.ctx.next), 'next es un trozo real');
  voz.cancel(); void audios;
});

test('tras cancel() el prev se reinicia', async () => {
  const { api } = entorno(); const pidio = [];
  const voz = api.create({ fetchAudio: async (t, s, ctx) => { pidio.push({ t, ctx }); return mp3(); } });
  voz.push('Esta es la primera respuesta de MILA. '); voz.flush(); await espera();
  voz.push('Esta es la siguiente respuesta de MILA. '); voz.flush(); await espera();
  assert.equal(pidio[1].ctx.prev, 'Esta es la primera respuesta de MILA.', 'misma sesión: conserva el prev');
  voz.cancel();
  voz.push('Esta es una respuesta tras interrumpir. '); voz.flush(); await espera();
  assert.equal(pidio[2].ctx.prev, '');
});

test('un fallo de red se reintenta una vez y luego usa la voz del navegador; tts_quota no reintenta', async () => {
  let e = entorno(), n = 0;
  let voz = e.api.create({ fetchAudio: async () => { n++; throw Object.assign(new Error('x'), { code: 'red' }); } });
  voz.push('Esta frase nunca llega por la red. '); voz.flush(); await espera(20);
  assert.equal(n, 2, 'dos intentos'); assert.deepEqual([...e.habladas], ['Esta frase nunca llega por la red.']);
  e = entorno(); n = 0;
  voz = e.api.create({ fetchAudio: async () => { n++; if (n === 1) throw Object.assign(new Error('x'), { code: 'red' }); return mp3(); } });
  voz.push('Esta frase llega en el segundo intento. '); voz.flush(); await espera(20);
  assert.equal(n, 2); assert.equal(e.habladas.length, 0); assert.equal(e.audios[0].playing, true, 'suena con ElevenLabs');
  e = entorno(); n = 0;
  voz = e.api.create({ fetchAudio: async () => { n++; throw Object.assign(new Error('x'), { code: 'tts_quota' }); } });
  voz.push('Esta frase choca con el cupo. '); voz.flush(); await espera(20);
  assert.equal(n, 1, 'sin reintento'); assert.equal(e.habladas.length, 1);
});

test('browserVoice: el respaldo usa SOLO esa voz; sin voz termina en silencio; sin la opción todo sigue igual', async () => {
  const falla = async () => { throw Object.assign(new Error('x'), { code: 'tts_not_active' }); };
  // con voz local: se asigna voice y lang
  let e = entorno(); const usadas = [];
  e.root.speechSynthesis.speak = (u) => { usadas.push(u); setTimeout(() => u.onstart && u.onstart(), 0); setTimeout(() => u.onend && u.onend(), 1); };
  const local = { name: 'Local', lang: 'es-US', localService: true };
  let voz = e.api.create({ fetchAudio: falla, browserVoice: () => local });
  voz.push('Esta frase cae a la voz local. '); voz.flush(); await espera(20);
  assert.equal(usadas.length, 1); assert.equal(usadas[0].voice, local); assert.equal(usadas[0].lang, 'es-US');
  assert.equal(voz.idle(), true);
  // sin voz local (null): no habla, termina cada frase y queda ociosa
  e = entorno(); const dichas = []; e.root.speechSynthesis.speak = (u) => dichas.push(u);
  voz = e.api.create({ fetchAudio: falla, browserVoice: () => null });
  voz.push('Primera frase que nadie dira en voz alta. Segunda frase tampoco se dira en voz alta.'); voz.flush(); await espera(20);
  assert.equal(dichas.length, 0); assert.equal(voz.idle(), true); assert.equal(voz.speaking(), false);
  // sin la opción: voz por defecto del navegador (comportamiento de la conversación)
  e = entorno(); const def = []; e.root.speechSynthesis.speak = (u) => { def.push(u); setTimeout(() => u.onend && u.onend(), 1); };
  voz = e.api.create({ fetchAudio: falla });
  voz.push('Esta frase usa la voz por defecto. '); voz.flush(); await espera(20);
  assert.equal(def.length, 1); assert.equal(def[0].voice, undefined); assert.equal(def[0].lang, 'es-MX');
});

test('idle() cuenta lo acumulado sin enviar', async () => {
  const { api, audios } = entorno(); const pidio = [];
  const voz = api.create({ fetchAudio: async (t) => { pidio.push(t); return mp3(); } });
  assert.equal(voz.idle(), true);
  voz.push('Frase uno de la respuesta larga. Frase dos de la respuesta larga. Frase tres de la respuesta. ');
  assert.equal(voz.idle(), false); await espera(); assert.equal(voz.idle(), false);
  voz.flush(); await espera(10);
  for (let i = 0; i < 4; i++) { audios.forEach((a) => a.playing && a.termina()); await espera(); }
  assert.equal(voz.idle(), true);
});

test('interrupción: heard() dice lo que ya sonó y el trozo que sonaba; cancel() lo conserva; resetHeard() lo limpia; duck() baja el volumen', async () => {
  const { api, audios } = entorno();
  const v = api.create({ fetchAudio: async () => mp3() });
  v.push('Gracias por esperar un momento. Ahora le pregunto si toma algún medicamento todos los días. ');
  v.flush();
  await espera(10);
  const sonando = () => audios.find((a) => a.playing && a.src);
  assert.deepEqual(v.heard(), { said: '', current: 'Gracias por esperar un momento.' });
  sonando().termina(); await espera(10);
  assert.equal(v.heard().said, 'Gracias por esperar un momento.');
  assert.match(v.heard().current, /medicamento/);
  v.duck(true);
  assert.ok(audios.every((a) => a.volume === 0.25), 'volumen bajo en ambos elementos');
  v.duck(false);
  assert.ok(audios.every((a) => a.volume === 1));
  v.duck(true);
  v.cancel();
  assert.ok(audios.every((a) => a.volume === 1), 'cancel() regresa el volumen');
  assert.equal(v.heard().said, 'Gracias por esperar un momento.', 'cancel() conserva lo escuchado para retomar');
  assert.match(v.heard().current, /medicamento/);
  v.resetHeard();
  assert.deepEqual(v.heard(), { said: '', current: '' });
});
