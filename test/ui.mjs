// Uses the page like a person would, in a real Chrome with WebGPU: node test/ui.mjs [creatures|lander|drone|front|page|race|pilot|link]
// Without a part it runs all of them, three at a time starting with the longest, each in its own Chrome.
// Leaves screenshots and downloads in test/gpu/out/<part>. CHROME=/path/to/chrome to choose the browser.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../scripts/serve.mjs';
import { offsets } from '../src/engine/net.js';
import { HOUSE } from '../src/ui/house.js';
import { readLap } from '../src/ui/lap.js';
import { readLink, writeLink } from '../src/ui/link.js';
import { openDevTools } from './chrome.mjs';

const CHALLENGES = ['creatures', 'lander', 'drone'];
const PARTS = [...CHALLENGES, 'front', 'page', 'race', 'pilot', 'link'];
const part = process.argv[2];
if (!part) {
  const queue = ['page', 'front', 'pilot', ...PARTS.filter((name) => !['page', 'front', 'pilot'].includes(name))];
  const codes = [];
  const worker = async () => {
    while (queue.length) {
      const name = queue.shift();
      codes.push(await new Promise((ok) => {
        const run = spawn(process.execPath, [fileURLToPath(import.meta.url), name]);
        let said = '';
        for (const stream of [run.stdout, run.stderr]) stream.on('data', (d) => (said += d));
        run.on('close', (code) => { console.log(`── ${name}\n${said}`); ok(code); });
      }));
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, queue.length) }, worker));
  process.exit(codes.some((code) => code !== 0) ? 1 : 0);
}
if (!PARTS.includes(part)) throw new Error(`Unknown part: ${part}. Choose one of ${PARTS.join(', ')}`);

const OUT = fileURLToPath(new URL(`./gpu/out/${part}/`, import.meta.url));
fs.mkdirSync(OUT, { recursive: true });

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const server = await serve(0);
const url = `http://127.0.0.1:${server.address().port}/`;
const errors = [];
const dialogs = [];
let send, close;
try {
  ({ send, close } = await openDevTools({
    prefix: 'darwin-ui-',
    args: ['--lang=es'],
    onEvent: (m, reply) => {
      if (m.method === 'Page.javascriptDialogOpening') {
        dialogs.push(m.params.message);
        return reply('Page.handleJavaScriptDialog', { accept: true });
      }
      if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
      if (m.method === 'Log.entryAdded' && ['error', 'warning'].includes(m.params.entry.level)) errors.push(m.params.entry.text);
    },
  }));
} catch (error) {
  server.close();
  throw error;
}
const js = async (expression) => {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
  return r.result.value;
};
const until = async (expression, seconds = 60) => {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(100)) if (await js(expression)) return;
  throw new Error(`Never happened: ${expression}\n${errors.join('\n')}`);
};
const text = (s) => js(`document.querySelector(${JSON.stringify(s)}).textContent.trim()`);
const click = (s) => js(`document.querySelector(${JSON.stringify(s)}).click()`);
const shot = async (name, clip) => {
  await js('new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))');
  const { data } = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: name.endsWith('full'), clip });
  fs.writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(data, 'base64'));
};
const decodePng = `async (text) => {
  const image = await createImageBitmap(new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))]));
  const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
  context.drawImage(image, 0, 0);
  return context.getImageData(0, 0, image.width, image.height);
}`;
/** Compares two pictures. `most`: the largest difference in any channel of any pixel, from 0 to 255. `share`: how much of them differs clearly, from 0 to 1. */
const compare = (...pictures) =>
  js(`(async () => {
    const [a, b] = await Promise.all(${JSON.stringify(pictures.map((p) => p.toString('base64')))}.map(async (text) => (await (${decodePng})(text)).data));
    if (a.length !== b.length) return { most: 255, share: 1 };
    const gaps = a.map((v, i) => Math.abs(v - b[i]));
    return { most: gaps.reduce((x, y) => Math.max(x, y), 0), share: gaps.filter((v) => v > 4).length / gaps.length };
  })()`);
const contrast = async (...pictures) => (await compare(...pictures)).most;
const size = (width, height, mobile = false) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 3 : 1, mobile });
let loads = 0;
/** Loads the page again, in the laboratory unless told otherwise. */
const open = async (place = '#laboratory') => {
  await send('Page.navigate', { url: `${url}?${++loads}${place}` }); // with only another place in the address, the browser would not load the page again
  await until(`document.querySelectorAll('#sensors input').length > 0`);
};
const check = (ok, name) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}`);
  if (!ok) process.exitCode = 1;
};
const downloaded = async (ending) => {
  for (let k = 0; k < 100; k++, await sleep(100)) {
    const f = fs.readdirSync(OUT).find((x) => x.endsWith(ending) && x.startsWith('darwin-'));
    if (f) return path.join(OUT, f);
  }
  throw new Error(`No download ending in ${ending}`);
};
const clearDownloads = () => fs.readdirSync(OUT).filter((f) => f.startsWith('darwin-')).forEach((f) => fs.rmSync(path.join(OUT, f)));
const give = async (file) => {
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file' });
  await send('DOM.setFileInputFiles', { nodeId, files: [file] });
};
const loadFile = async (file) => {
  await js(`document.querySelector('#file-message').textContent = ''`);
  await give(file);
  await until(`document.querySelector('#file-message').textContent`);
};
const giveSlowly = async (file) => {
  await js(`(() => {
    delete window.release;
    window.read = Blob.prototype.text;
    Blob.prototype.text = function () { Blob.prototype.text = window.read; return new Promise((ok) => (window.release = () => ok(window.read.call(this)))); };
  })()`);
  await give(file);
  await until('window.release');
};
const focused = () => js(`document.activeElement.id`);
const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });
const press = async (key, virtual, code = key) => {
  const text = key === 'Enter' ? '\r' : key === ' ' ? ' ' : undefined;
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, text: type === 'keyDown' ? text : undefined, windowsVirtualKeyCode: virtual });
};
const bar = () => js(`document.querySelector('#progress i').style.width`);
const spyCapture = (name) => `window.${name} = []; { const capture = HTMLCanvasElement.prototype.captureStream; HTMLCanvasElement.prototype.captureStream = function (...a) { const s = capture.apply(this, a); window.${name}.push(s); return s; }; }`;
const mockCopy = (name) => js(`(() => { const e = document.querySelector('#race-name'); e.value = ${JSON.stringify(name)}; e.dispatchEvent(new Event('input')); window.copied = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.copied = text; } } }); })()`);
const noWebGpu = () => send('Page.addScriptToEvaluateOnNewDocument', {
  source: `
    Object.defineProperty(navigator, 'gpu', { value: undefined });
    for (const name of Object.getOwnPropertyNames(window)) if (name.startsWith('GPU')) delete window[name];`, // such a browser does not have the constants either
});

const choose = async (env) => {
  await click(`#challenges [data-value=${env}]`);
  await until(`document.querySelector('#challenges [data-value=${env}]').getAttribute('aria-pressed') === 'true'`);
};
const train = async () => {
  await click('#train');
  await until(`/^(Entrenar|Train)/.test(document.querySelector('#train').textContent)`);
};

/** Trains, tests, watches, records, saves and loads one challenge, and looks at it on a phone. */
async function challenge(env) {
  await choose(env);
  const t0 = Date.now();
  await train();
  console.log(`     ${env}: ${((Date.now() - t0) / 1000).toFixed(1)} s. ${await text('#status')}`);
  if (env === 'lander') {
    await train();
    console.log(`     ${await text('#status')}`);
  }

  await click('#test');
  await until(`document.querySelector('.verdict')`);
  console.log(`     ${await text('.verdict')}`);
  check(await js(`!!document.querySelector('.verdict.better')`), `${env}: beats chance`);
  // Among thousands of random creatures there are already good ones, so there the exam may say that evolving added little.
  const said = await text('.verdict');
  check(/ha aprendido/.test(said) || (env === 'creatures' && /primera generación ya sacaba/.test(said)), `${env}: the exam tells learning from choosing`);
  await sleep(2500);
  await shot(`ui-${env}`);

  for (const kind of ['json', 'onnx']) {
    await click(`#save-${kind}`);
    check(fs.statSync(await downloaded(`.${kind}`)).size > 500, `${env}: ${kind} downloaded`);
  }

  // Tap the world, off centre. In 3D a tap on nothing picks nobody, so look for a drone.
  const box = await js(`(() => { const b = document.querySelector('#view').getBoundingClientRect(); return [b.left, b.top, b.width, b.height] })()`);
  const spots = env === 'drone' ? Array.from({ length: 60 }, (_, k) => [0.15 + 0.07 * (k % 10), 0.2 + 0.12 * Math.floor(k / 10)]) : [[0.55, 0.5]];
  for (const [u, v] of spots) {
    await mouse('mousePressed', box[0] + u * box[2], box[1] + v * box[3]);
    await mouse('mouseReleased', box[0] + u * box[2], box[1] + v * box[3]);
    await sleep(150);
    if (await js(`/nº/.test(document.querySelector('#mind-title').textContent)`)) break;
  }
  await until(`/nº/.test(document.querySelector('#mind-title').textContent)`, 5);
  const before = await js(`document.querySelector('#brain').innerHTML`);
  await sleep(600);
  check(before !== (await js(`document.querySelector('#brain').innerHTML`)), `${env}: ${await text('#mind-title')}, live`);
  await shot(`ui-${env}-picked`);

  await click('#record');
  await sleep(4000);
  await click('#record');
  const video = await downloaded(`${env}.mp4`).catch(() => downloaded('.webm'));
  await sleep(500);
  const info = await js(`(async () => {
    const v = document.createElement('video');
    v.muted = true;
    v.src = 'test/gpu/out/${part}/${path.basename(video)}';
    await v.play();
    await new Promise((ok) => setTimeout(ok, 1500));
    v.style = 'position: fixed; inset: 0; height: 100vh; z-index: 9';
    document.body.append(v);
    return { width: v.videoWidth, height: v.videoHeight, played: v.currentTime };
  })()`);
  check(info.width === 1080 && info.height === 1920 && info.played > 0.5, `${env}: ${path.basename(video)} plays (${JSON.stringify(info)})`);

  await shot(`ui-video-${env}`);
  await js(`document.querySelector('video').remove()`);

  await loadFile(await downloaded('.json'));
  check((await text('#file-message')).startsWith('Cargado'), `${env}: ${await text('#file-message')}`);
  fs.writeFileSync(path.join(OUT, 'broken.json'), '{"format":"<img src=x onerror=alert(1)>"}');
  await loadFile(path.join(OUT, 'broken.json'));
  check((await text('#file-message')).startsWith('Ese archivo no'), `${env}: broken file refused`);
  await click('#test');
  await until(`document.querySelector('.verdict')`);
  check(/supera al azar/.test(await text('.verdict')) && !/ha aprendido/.test(await text('.verdict')), `${env}: the loaded brain still beats chance, and nobody says it learned here`);
  check(dialogs.length === 1 && new RegExp(`Se borrarán las ${env === 'lander' ? 60 : 30} generaciones`).test(dialogs.pop()), `${env}: loading asks before erasing`);
  await click('#restart');
  check(/Se quitará el cerebro/.test(dialogs.pop()), `${env}: starting over asks before removing the loaded brain`);

  await size(390, 844, true);
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await open();
  await choose(env);
  await train();
  if (env === 'lander') await train();
  await click('#test');
  await until(`document.querySelector('.verdict')`);
  await sleep(2000);
  await shot(`ui-mobile-${env}`);
  await shot(`ui-mobile-${env}-full`);
  // Not against innerWidth: on a phone the window itself grows with the page.
  const wide = () => js(`Math.max(document.documentElement.scrollWidth, ...[...document.querySelectorAll('.tabs')].map((e) => e.getBoundingClientRect().left + e.scrollWidth))`);
  check((await wide()) <= 390, `${env}: nothing overflows on a phone`);
  await size(320, 640, true);
  await shot(`ui-small-${env}`);
  check((await wide()) <= 320, `${env}: nor on a small one`);
}

/** The front page: what somebody sees without touching anything, what they can touch, and the way to the laboratory and back. */
async function front() {
  const story = () => js(`document.querySelector('#front-when').textContent + '. ' + document.querySelector('#front-what').textContent`);
  const generation = async () => +(await text('#front-when')).match(/\d+/)[0];
  const visible = (s) => js(`[...document.querySelectorAll(${JSON.stringify(s)})].filter((e) => e.checkVisibility()).map((e) => e.id || e.textContent)`);
  /** Shows the page at seconds 1, 5 and 15 from asking for it, and returns the story of each one. */
  const watch = async (name) => {
    const start = Date.now();
    await open('');
    const told = [];
    for (const second of [1, 5, 15]) {
      await sleep(Math.max(0, start + second * 1000 - Date.now()));
      told.push(await story());
      await shot(`ui-${name}-${second}s`);
    }
    return told;
  };

  /** With the camera of now, the points of the rings, as far out as a circuit can have them, that fall on a text or out of the page, and how much of its width a circuit of average size takes. */
  const covered = () => js(`(async () => {
    const [{ Stage }, { orbit, project }, { default: drone }] = await Promise.all(['ui/stage.js', 'render/space.js', 'render/drone.js'].map((f) => import('/src/' + f)));
    const draw = Stage.prototype.draw;
    const stage = await new Promise((ok) => (Stage.prototype.draw = function () { ok(this); return draw.call(this); }));
    Stage.prototype.draw = draw;
    const canvas = document.querySelector('#view').getBoundingClientRect();
    const words = document.createRange();
    words.selectNodeContents(document.querySelector('#front-title'));
    const texts = [words, ...document.querySelectorAll('#story > *, #front-actions > *, #strip-key, #to-lab')].flatMap((e) => [...e.getClientRects()]);
    const view = orbit(stage.view(canvas.width, canvas.height, 1, stage.rooms()), canvas.width, canvas.height);
    const wrong = [];
    for (let a = 0; a < 48; a++) for (const [r, y] of [[12.35, 5.4], [12.35, 1.8], [11.3, 6.5], [11.3, 0.7]]) {
      const [px, py] = project(view, drone.target, [r * Math.cos(a * Math.PI / 24), y, r * Math.sin(a * Math.PI / 24)]);
      const [x, down] = [px + canvas.left + canvas.width / 2, py + canvas.top + canvas.height / 2];
      if (x < 0 || x > innerWidth || down < 0 || down > innerHeight || texts.some((t) => x > t.left && x < t.right && down > t.top && down < t.bottom)) wrong.push([Math.round(x), Math.round(down)]);
    }
    const across = [];
    for (let k = 0; k < 8; k++) for (const side of [-1.1, 1.1]) {
      const [c, s] = [Math.cos(k * Math.PI / 4), Math.sin(k * Math.PI / 4)];
      across.push(project(view, drone.target, [9.5 * c - side * s, 3.6, 9.5 * s + side * c])[0]);
    }
    return { wrong, share: (Math.max(...across) - Math.min(...across)) / innerWidth };
  })()`);

  const told = await watch('front');
  const { wrong: under, share } = await covered();
  check(!under.length, `front: the circuit is clear of the texts (${under.length} points covered)`);
  check((await js('innerWidth')) === 1440 && share >= 0.5, `front: and it takes at least half of the width (${(share * 100).toFixed(1)} %)`);
  console.log(told.map((said) => `     ${said}`).join('\n'));
  check(/^Generación 0, .*azar/.test(told[0]) && /drone/.test(await js(`document.querySelector('#challenges [aria-pressed=true]').dataset.value`)), 'front: it opens with the drones, made at random');
  // Not at the start of a generation: there is nothing to compare yet.
  await until(`/han cruzado.*generación 0 eran/.test(document.querySelector('#front-what').textContent)`);
  const story0 = await text('#front-what');
  const [now, before] = [/^(\S+) de /, /eran ([\d.]*\d)/].map((said) => story0.match(said)?.[1]).map((v) => (v === 'Uno' ? 1 : +v?.replace('.', '')));
  check((await generation()) >= 5 && now > 0, `front: nobody pressed anything and it has advanced. ${await story()}`);
  check(now > before, `front: at the same age, more drones have crossed a ring than at the start (${now} and ${before}). ${story0}`);
  check((await js(`document.querySelectorAll('#front .main').length`)) === 1, 'front: a single main button');
  check(!/aprend|learn/i.test(await js(`document.querySelector('#front').textContent`)), 'front: without the exam, nobody says that they have learned');

  // The keyboard goes through what is on the front page and nothing else.
  await js(`document.activeElement.blur()`);
  const stops = [];
  const offer = await shown('#race-go'); // by now there is one that can race, unless the graphics card is slow
  for (let k = 0; k < (offer ? 8 : 7); k++) {
    await press('Tab', 9);
    stops.push(await focused());
  }
  check(stops.join() === `source,language,fly-it,${offer ? 'race-go,' : ''}ride,front-play,to-lab,view`, `front: the keyboard finds only what is there (${stops})`);
  check((await visible('#experiment, #mind, #tools, #challenges, #result, #play')).length === 0, 'front: the panels of the laboratory are away');
  const { nodes } = await send('Accessibility.getFullAXTree');
  const controls = nodes.filter((n) => !n.ignored && ['button', 'link', 'image', 'img', 'application', 'heading'].includes(n.role?.value));
  check(controls.length >= 6 && controls.every((n) => n.name?.value), `front: everything has a name for screen readers (${controls.length})`);
  check((await text('#front-status')).startsWith('Generación'), `front: and the story is told aloud: ${await text('#front-status')}`);

  // Aboard a drone and back, with the keyboard.
  await until(`/velocidad real/.test(document.querySelector('#front-when').textContent)`);
  await js(`document.querySelector('#ride').focus()`);
  await press('Enter', 13);
  await sleep(1500);
  check(/a bordo del dron/.test(await story()) && (await text('#ride')) === 'Bájate del dron', `front: aboard. ${await story()}`);
  await shot('ui-front-aboard');
  await press('Enter', 13);
  check(!/a bordo/.test(await story()) && (await text('#ride')) === 'Súbete a un dron', 'front: and off again');

  // Paused, the ride button is the one that sets them going.
  await click('#front-play');
  await sleep(300);
  const parked = await bar();
  await sleep(500);
  check(/en pausa/.test(await story()) && (await text('#ride')) === 'Échalos a volar' && parked === (await bar()), 'front: paused, nothing moves');
  await click('#ride');
  check(!/en pausa/.test(await story()) && (await text('#ride')) === 'Súbete a un dron', 'front: the ride button sets them going again');

  // To the laboratory and back: the same training, and each side finds what it left.
  const done = await generation();
  await js(`document.querySelector('#to-lab').focus()`);
  await press('Enter', 13);
  await until(`!document.body.classList.contains('front')`, 5);
  await sleep(300);
  const names = ['experiment', 'mind', 'challenges', 'play', 'test', 'chart', 'record', 'speed', 'save-json', 'save-onnx', 'train', 'restart'];
  const panels = await visible(names.map((name) => `#${name}`).join(', '));
  check(names.every((name) => panels.includes(name)), 'laboratory: everything is there');
  check((await focused()) === 'to-front', 'laboratory: the keyboard starts at the way back');
  const inLab = +(await text('#status')).match(/\d+/)[0];
  check(inLab >= done, `laboratory: the training is the same one (generation ${done}, and ${inLab} there)`);
  await shot('ui-front-laboratory');
  await choose('lander');
  await js(spyCapture('captured'));
  await click('#record');
  await sleep(1000);
  await click('#to-front');
  await until(`document.body.classList.contains('front')`, 5);
  await sleep(1500);
  check(await js(`window.captured.length === 1 && window.captured[0].getTracks().every((t) => t.readyState === 'ended')`), 'front: leaving the laboratory ends the recording');
  clearDownloads();
  check((await generation()) >= inLab && (await focused()) === 'to-lab', `front: back to the drones, where they were (${await story()})`);
  await js('history.back()');
  await until(`!document.body.classList.contains('front')`, 5);
  check(await js(`document.querySelector('#challenges [data-value=lander]').getAttribute('aria-pressed') === 'true'`), 'laboratory: the back button of the browser returns to the same challenge');
  await js('history.back()');
  await until(`document.body.classList.contains('front')`, 5);

  await click('#language');
  check(/^Generation \d+/.test(await story()) && (await text('#front-title')) === 'Nobody taught them to fly' && (await text('#to-lab')) === 'Open the laboratory', `front: English. ${await story()}`);
  await shot('ui-front-english');
  await click('#language');

  const wide = () => js('document.documentElement.scrollWidth');
  await size(390, 844, true);
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await watch('front-phone');
  check(!(await covered()).wrong.length, 'front: nor does a text cover the circuit on a phone');
  check((await wide()) <= 390, 'front: nothing overflows on a phone');
  check(await js(`['#front-title', '#front-what', '#fly-it', '#ride', '#front-play', '#to-lab', '#strip'].every((s) => { const b = document.querySelector(s).getBoundingClientRect(); return b.top >= 0 && b.bottom <= 844 && b.width > 0; })`), 'front: and everything fits without scrolling');
  await click('#ride');
  await sleep(1500);
  await shot('ui-front-phone-aboard');
  await click('#ride');
  await size(320, 568, true);
  await sleep(300);
  await shot('ui-front-small');
  check((await wide()) <= 320, 'front: nor on a small one');
  await size(844, 390, true);
  await sleep(300);
  await shot('ui-front-landscape');
  check((await wide()) <= 844, 'front: nor lying down');
  await click('#to-lab');
  await sleep(500);
  await size(320, 568, true);
  await sleep(300);
  check((await wide()) <= 320, 'laboratory: with the way back, the small phone does not overflow either');
  await shot('ui-front-small-laboratory');
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await size(1440, 900);

  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await open('');
  await sleep(1500);
  const still = await story();
  await shot('ui-front-calm');
  await sleep(1000);
  check(/en pausa/.test(still) && (await story()) === still && (await text('#ride')) === 'Échalos a volar', `front: with reduced motion it waits. ${still}`);
  await click('#ride');
  await until(`/velocidad real/.test(document.querySelector('#front-when').textContent)`, 5);
  check(true, `front: and moves when asked. ${await story()}`);
  await send('Emulation.setEmulatedMedia', { features: [] });

  // Every generation of the time-lapse has its own picture of the world.
  const sky = { x: 760, y: 60, width: 600, height: 700, scale: 1 };
  await open('');
  await until(`/cámara rápida/.test(document.querySelector('#front-when').textContent)`, 15);
  const seen = [];
  for (let k = 0; k < 3; k++) {
    if (k) await sleep(400);
    await shot('ui-front-lapse', sky);
    seen.push({ when: await text('#front-when'), picture: fs.readFileSync(path.join(OUT, 'ui-front-lapse.png')) });
  }
  const shares = [(await compare(seen[0].picture, seen[1].picture)).share, (await compare(seen[1].picture, seen[2].picture)).share];
  check(new Set(seen.map((s) => s.when)).size === 3 && seen.every((s) => s.when.endsWith('cámara rápida')) && shares.every((v) => v > 0.02), `front: the time-lapse moves (${shares.map((v) => Math.round(v * 100)).join(' and ')} % of the picture changes)`);
}

// ── The race ──
const phone = () => size(390, 844, true);
const laptop = () => size(1440, 900);
const both = async (name) => {
  await phone();
  await sleep(400);
  await shot(`${name}-390x844`);
  await laptop();
  await sleep(400);
  await shot(`${name}-1440x900`);
};
const shown = (s) => js(`!!document.querySelector(${JSON.stringify(s)})?.checkVisibility()`);
const mains = () => js(`[...document.querySelectorAll('#front .main, #race .main')].filter((e) => e.checkVisibility({ visibilityProperty: true })).map((e) => e.id).join()`);
const fits = () => js(`document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#race *')].filter((e) => e.checkVisibility() && !e.closest('.tag, .unseen')).every((e) => { const b = e.getBoundingClientRect(); return b.left >= 0 && b.right <= innerWidth && b.top >= 0 && b.bottom <= innerHeight; })`);
const ended = () => until(`document.querySelector('#race').checkVisibility() && document.querySelector('#race-end').checkVisibility() && !document.querySelector('#race-top').hidden`, 90);
const halfway = () => until(`document.querySelectorAll('#race .pips .on').length >= 8`, 60);
const escape = () => js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);
const offered = () => until(`!document.querySelector('#race-go').hidden`, 90);

/** What the title has to say, from what the board shows of each one. Rows: yours and the one of the house. */
const expected = async () => {
  const [a, b] = await js(`[...document.querySelectorAll('#race-board li')].map((e) => { const said = e.querySelector('.state').textContent; return { time: / s$/.test(said) ? parseFloat(said.replace(',', '.')) : Infinity, out: e.classList.contains('out'), rings: e.querySelectorAll('.pips .on').length }; })`).then((rows) => rows.map((r) => ({ ...r, time: r.time ?? Infinity })));
  const gap = a.time !== b.time ? b.time - a.time : a.out !== b.out ? b.out - a.out : a.time < Infinity ? 0 : a.rings - b.rings;
  return gap > 0 ? 'Gana tu dron' : gap < 0 ? 'Gana la casa' : 'Empate';
};

/** The race against the house drone, from the front page to the link that it gives. */
async function race() {
  /** What the training is at: its generation, its step and every weight of its brains. */
  const training = () => js(`(async () => {
    const lab = window.lab;
    const sim = lab.sim;
    const bytes = new Uint8Array(await sim.read(sim.weights, 0, sim.weights.size));
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].join();
    return [lab.generation, sim.step, lab.epoch, hash].join(' ');
  })()`);
  const catchLab = () => js(`(async () => {
    const [{ Lab }, { Race }] = await Promise.all([import('/src/engine/lab.js'), import('/src/ui/race.js')]);
    const start = Race.prototype.start;
    Race.prototype.start = function (...a) { window.race = this; return start.apply(this, a); };
    const tick = Lab.prototype.tick;
    window.lab = await new Promise((ok) => (Lab.prototype.tick = function (...a) { ok(this); return tick.apply(this, a); }));
    Lab.prototype.tick = tick;
  })()`);
  /** The longest frame and the median one in some seconds, in ms. */
  const pace = (seconds) => js(`new Promise((ok) => { const gaps = []; let last = performance.now(); const end = last + ${seconds * 1000}; requestAnimationFrame(function next(now) { gaps.push(now - last); last = now; if (now < end) return requestAnimationFrame(next); gaps.sort((a, b) => a - b); ok([gaps[gaps.length >> 1], gaps[Math.floor(gaps.length * .99)], gaps.at(-1)].map(Math.round).join(' / ')); }); })`);
  await open('');
  await sleep(1500);
  check(!(await shown('#race-go')) && /48 de 64/.test(await text('#race-note')) && (await mains()) === 'fly-it', `race: at first it says what is missing. ${await text('#race-note')}`);
  await catchLab();
  const t0 = Date.now();
  await offered();
  console.log(`     offered after ${((Date.now() - t0) / 1000).toFixed(0)} s, at ${await text('#front-when')}`);
  console.log(`     ${await text('#race-note')}`);
  check((await mains()) === 'fly-it' && (await shown('#ride')), 'race: when it is offered, flying is still the main thing and riding a drone is still there');
  console.log(`     frames while training, ms (median / 99 % / longest): ${await pace(10)}`);
  await both('ready');
  await size(844, 390, true);
  await sleep(600);
  await shot('ready-844x390');
  const inside = (w) => js(`document.documentElement.scrollWidth <= ${w} && ['#front-title', '#front-what', '#race-note', '#fly-it', '#race-go', '#ride', '#front-play', '#to-lab', '#strip'].every((s) => { const b = document.querySelector(s).getBoundingClientRect(); return b.left >= 0 && b.top >= 0 && b.bottom <= innerHeight && b.right <= ${w}; })`);
  check(await inside(844), 'race: the front page that offers it fits in a phone lying down');
  await phone();
  await sleep(300);
  check(await inside(390), 'race: and standing');
  await size(320, 640, true);
  await sleep(600);
  await shot('ready-320x640');
  const apart = () => js(`(() => { const [a, b] = ['#front-play', '#to-lab'].map((s) => document.querySelector(s).getBoundingClientRect()); return a.right < b.left || a.bottom <= b.top; })()`);
  check((await inside(320)) && (await apart()), 'race: and in a small one');
  await laptop();

  // The training waits.
  await click('#race-go');
  await until(`!document.querySelector('#race-count').hidden`, 30);
  const before = await training();
  await shot('countdown');
  check(await js(`document.activeElement.id === 'race-leave' && document.querySelector('#stage').inert`), 'race: the keyboard goes to the race');
  await halfway();
  await shot('race-1440x900');
  await phone();
  await sleep(1200);
  check(await fits(), 'race: it fits in a phone');
  await shot('race-390x844');
  await laptop();
  await ended();
  await sleep(600);
  check((await training()) === before, `race: the training is the same after it (${before.split(' ').slice(0, 3)})`);
  check(/^[\w-]+$/.test(await mains()), `race: a single main button at the end (${await mains()})`);
  const result = `${await text('#race-title')}. ${await text('#race-why')} | ${(await js(`[...document.querySelectorAll('#race-board li')].map((e) => e.textContent).join(' | ')`))}`;
  console.log(`     ${result}`);
  check(result.startsWith(await expected()), `race: whoever wins is who the board says (${await expected()})`);
  check(!/aprend|learn/i.test(await js(`document.querySelector('#race').textContent + document.querySelector('#front').textContent`)), 'race: winning is never called learning');
  await both('end');
  check(await fits(), 'race: the end fits');
  await phone();
  check(await fits(), 'race: the end fits in a phone');
  await laptop();

  // The same race again gives the same result.
  await click('#race-again');
  await until(`document.querySelector('#race-end').hidden`, 10);
  await ended();
  check(result.startsWith(`${await text('#race-title')}. ${await text('#race-why')}`), 'race: again, the same race');
  const firstSeed = await js('window.race.seed');
  await click('#race-other');
  await until(`document.querySelector('#race-end').hidden`, 10);
  await ended();
  const otherSeed = await js('window.race.seed');
  check(otherSeed !== firstSeed && (await text('#race-title')) === (await expected()), `race: and on another circuit (${await expected()})`);
  console.log(`     other circuit: ${await text('#race-title')}. ${await text('#race-why')}`);

  // The link, with a name that would be HTML if anybody let it.
  await click('#race-invite');
  const name = '<img src=x onerror=x()>';
  await mockCopy(name);
  await both('share');
  await phone();
  check(await fits(), 'race: the form of the link fits in a phone');
  await laptop();
  await js(`document.querySelector('#race-form').requestSubmit()`);
  await until('window.copied', 5);
  const link = await js('window.copied');
  const { name: read, seed } = readLink(link.slice(link.indexOf('=') + 1));
  check(read === name && seed === otherSeed && link.includes('/#race=') && (await text('#race-copy')) === 'Enlace copiado' && (await mains()) === 'race-copy', `race: a link of ${link.length} characters`);
  await escape();
  check(!(await shown('#race')) && (await focused()) === 'race-go', 'race: Escape leaves it');
  await until(`window.lab.sim.step !== ${before.split(' ')[1]}`, 10);
  check(true, 'race: and the training goes on');

  // Whoever leaves before it starts does not leave it flying, and nothing of it stays in the graphics card.
  await sleep(1000);
  await js(`(() => {
    const kept = (window.kept = { textures: new Set(), tracks: new Set(), steps: 0 });
    const follow = (name, set, wanted) => {
      const create = GPUDevice.prototype[name];
      GPUDevice.prototype[name] = function (what) {
        const made = create.call(this, what);
        if (!wanted(what)) return made;
        set.add(made);
        const destroy = made.destroy;
        made.destroy = () => (set.delete(made), destroy.call(made));
        return made;
      };
    };
    follow('createTexture', kept.textures, () => true);
    follow('createBuffer', kept.tracks, ({ size }) => size % 1621 === 0);
    const copy = GPUCommandEncoder.prototype.copyBufferToBuffer;
    GPUCommandEncoder.prototype.copyBufferToBuffer = function (...a) {
      // The flight takes less than a key pressed from here: Escape comes from inside, as soon as the first step is kept.
      if (kept.tracks.has(a[2]) && !kept.steps++) queueMicrotask(() => dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
      return copy.apply(this, a);
    };
  })()`);
  await click('#race-go');
  await until('window.kept.steps > 0', 10);
  await sleep(2500);
  const left = await js('[window.kept.steps, window.kept.tracks.size, window.kept.textures.size]');
  check(!(await shown('#race')) && left[0] < 1621 && !left[1] && !left[2], `race: leaving stops the flight (${left[0]} of 1621 steps)`);
  await click('#race-go');
  await until(`window.kept.textures.size > 0`, 30);
  await escape();
  await sleep(500);
  const after = await js('[window.kept.tracks.size, window.kept.textures.size]');
  check(!after[0] && !after[1], `race: and frees what it had drawn (${after})`);
}

/** Flying by hand: every way of doing it, what happens after a crash, and the lap that is sent to somebody else. */
async function pilot() {
  const flying = (seconds = 30) => until(`window.flier && !window.flier.ended && window.flier.step > 0`, seconds);
  /** Keeps at hand whoever flies, and somebody who can take the mouse and point at the next ring. */
  const watch = () => js(`(async () => {
    const { Pilot } = await import('/src/ui/pilot.js');
    const advance = Pilot.prototype.advance;
    Pilot.prototype.advance = function (...a) { window.flier = this; window.wish = a[1]; return advance.apply(this, a); };
    const { Race } = await import('/src/ui/race.js');
    const frame = Race.prototype.frame;
    Race.prototype.frame = function (...a) { window.race = this; return frame.apply(this, a); };
    const clamp = (v) => Math.max(-1, Math.min(1, v));
    const hand = (v) => Math.sign(v) * (0.06 + 0.94 * Math.abs(v) ** (2 / 3)); // what the mouse has to say for a turn of v
    window.point = (event = 'pointermove') => {
      const { state, rings, run, heading } = window.flier;
      const ring = rings[run.rings];
      if (!ring) return;
      const to = ring.at.map((v, k) => v - state.pos[k]);
      const off = Math.atan2(to[0], to[2]) - heading;
      const reach = 0.35 * Math.min(innerWidth, innerHeight);
      const [x, y] = [clamp(-2 * Math.atan2(Math.sin(off), Math.cos(off))), clamp(to[1] * 0.6)];
      dispatchEvent(new PointerEvent(event, { pointerType: 'mouse', bubbles: true, buttons: 0, clientX: innerWidth / 2 + hand(x) * reach, clientY: innerHeight / 2 - hand(y) * reach }));
    };
  })()`);
  const hands = (on) => js(on ? `window.pointing ??= setInterval(() => window.flier && !window.flier.over && window.point(), 15); void 0` : `clearInterval(window.pointing), (window.pointing = null)`);
  const state = () => js('(({ step, run, state }) => ({ step, run, vel: state.vel }))(window.flier)');

  // Keeps at hand the last step of the sound, the one that goes to the speakers: its gain is the volume that is really heard.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `const connect = AudioNode.prototype.connect; AudioNode.prototype.connect = function (to, ...a) { if (to instanceof AudioDestinationNode) window.master = this; return connect.call(this, to, ...a); };` });
  await open('');
  await sleep(1500);
  check((await mains()) === 'fly-it' && (await text('#fly-it')) === 'Pilota tú un dron', 'pilot: from the first second, it is the main thing to do');
  const big = await js(`Object.fromEntries(['fly-it', 'to-lab'].map((id) => { const b = document.getElementById(id).getBoundingClientRect(); return [id, [Math.round(b.width), Math.round(b.height)]]; }))`);
  check(big['fly-it'][1] >= 60 && big['to-lab'][1] >= 52 && big['to-lab'][0] >= 200, `pilot: the buttons are big (${JSON.stringify(big)})`);
  await both('front');
  await size(2000, 1080);
  await sleep(500);
  await shot('front-2000x1080');
  await size(844, 390, true);
  await sleep(500);
  await shot('front-844x390');
  // Nothing on top of anything, in any size.
  for (const [width, height] of [[1440, 900], [1024, 768], [844, 390], [390, 844], [320, 640]]) {
    await size(width, height, width < 1000);
    await sleep(300);
    const over = await js(`(() => {
      const all = ['#front-title', '#story', '#fly-it', '#race-go', '#ride', '#front-play', '#strip-key', '#to-lab'].map((s) => document.querySelector(s)).filter((e) => e.checkVisibility() && e.getBoundingClientRect().width > 1).map((e) => {
        const words = document.createRange();
        words.selectNodeContents(e);
        return [e.id, (e.matches('button, a') ? e : words).getBoundingClientRect()];
      });
      return all.flatMap(([x, a], k) => all.slice(k + 1).filter(([, b]) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).map(([y]) => x + ' and ' + y)).join();
    })()`);
    check(!over, `pilot: at ${width}x${height} nothing covers anything. ${over}`);
  }
  await laptop();
  await watch();

  // With the keys.
  await click('#fly-it');
  await until(`!document.querySelector('#race-count').hidden`, 30);
  await shot('countdown');
  check(/Flechas o WASD/.test(await text('#race-hint')) && (await focused()) === 'race' && (await js(`document.querySelector('#stage').inert`)), `pilot: before it starts, it says how. ${await text('#race-hint')}`);
  await flying();
  const held = (type, code) => send('Input.dispatchKeyEvent', { type, key: code, code, windowsVirtualKeyCode: { ArrowRight: 39, ArrowUp: 38 }[code] });
  await held('rawKeyDown', 'ArrowRight');
  await held('rawKeyDown', 'ArrowUp');
  await sleep(300);
  const wish = await js('window.wish');
  await held('keyUp', 'ArrowRight');
  await held('keyUp', 'ArrowUp');
  check(wish.turn === 1 && wish.climb === 1, `pilot: the arrows steer (${JSON.stringify(wish)})`);
  const before = await state();
  await sleep(1000);
  const after = await state();
  check(Math.abs(after.step - before.step - 50) < 20, `pilot: it flies at real speed (${after.step - before.step} steps in one second)`);

  // Nobody holds it: sooner or later it leaves the circuit, and goes on from the last ring.
  await until('window.flier.run.crashes > 0', 30);
  await sleep(100);
  check(/Choque o aro perdido/.test(await text('#race-hint')) && (await shown('#race-hint')) && !(await js('window.flier.over')), `pilot: a crash is not the end. ${await text('#race-hint')}`);
  await shot('crash');
  const crashed = await state();
  await until(`window.flier.waits === 0 && window.flier.step > ${crashed.step} + 40`, 10);
  check(Math.hypot(...(await state()).vel) > 0.5, 'pilot: and it flies again');

  // The mouse, only after a click, because the keys were in use. R sets off again.
  await hands(true);
  await sleep(300);
  const idle = await js('window.wish');
  check(idle.turn === 0 && idle.climb === 0, `pilot: moving the mouse away does not take the drone from the keys (${JSON.stringify(idle)})`);
  const course = await js('window.flier.course');
  await js(`dispatchEvent(new KeyboardEvent('keydown', { key: 'r', code: 'KeyR', bubbles: true })), dispatchEvent(new KeyboardEvent('keyup', { key: 'r', code: 'KeyR', bubbles: true }))`);
  await js('window.flier = null');
  await flying(5);
  const again = await state();
  check(again.run.crashes === 0 && again.run.rings === 0 && again.step < 60 && (await js('window.flier.course')) === course, 'pilot: R sets off again at once, on the same circuit');
  await js(`window.point('pointerdown')`);
  await until('window.flier.run.rings >= 1', 20);
  check(!(await shown('#race-hint')) || /Choque/.test(await text('#race-hint')), 'pilot: after the first ring, nothing covers the race');
  check((await text('#race-about')) === 'Circuito del día.', `pilot: the first circuit is the one of the day. ${await text('#race-about')}`);
  await until('window.flier.run.rings >= 2', 30);
  await until(`!document.querySelector('#race-split').hidden`, 5);
  await shot('split');
  check(/^[+−]?\d+,\d\d La casa$/.test(await text('#race-split p')) && /^\d+ km\/h$/.test(await text('#race-speed')), `pilot: at each ring, the time against the other one (${await text('#race-split p')}, ${await text('#race-speed')})`);
  await press('m', 77, 'KeyM');
  const kept = () => js(`JSON.parse(localStorage.getItem('darwin-gpu'))`);
  const muted = () => js(`localStorage.getItem('darwin-gpu-muted')`);
  check((await muted()) === 'true' && (await text('#race-sound')) === 'Activar sonido', 'pilot: M turns the sound off, and it stays so');
  const inAnotherTab = (value) => js(`localStorage.setItem('darwin-gpu-muted', '${value}'); dispatchEvent(new StorageEvent('storage', { key: 'darwin-gpu-muted' })); [window.race.sound.muted, document.querySelector('#race-sound').textContent].join()`);
  /** The volume once it is the wanted one, or what it is after 2 s: it moves there in a short ramp, not at once. */
  const volume = (wanted) => js(`new Promise((ok) => { const end = performance.now() + 2000; const look = () => { const v = window.master.gain.value; Math.abs(v - ${wanted}) < 0.005 || performance.now() > end ? ok(Math.round(v * 100) / 100) : setTimeout(look, 20); }; look(); })`);
  const there = [await inAnotherTab(false), await volume(0.35), await inAnotherTab(true), await volume(0)].join();
  check(there === 'false,Silenciar,0.35,true,Activar sonido,0', `pilot: and also when another tab does it, down to the volume (${there})`);
  for (const width of [390, 320]) {
    await size(width, 640, true);
    await sleep(300);
    const [end, start] = await js(`[document.querySelector('#race-speed').getBoundingClientRect().right, document.querySelector('#race-leave').getBoundingClientRect().left]`);
    check(end > 100 && end < start && (await fits()), `pilot: at ${width} the buttons leave room for the speed (${Math.round(end)} < ${Math.round(start)})`);
    if (width === 320) await shot('muted-320x640');
  }
  await laptop();
  await click('#language');
  check((await focused()) === 'race' && (await text('#race-title')) === 'Fly one yourself', `pilot: after changing the language, Space is still to fly (${await focused()}, ${await text('#race-title')})`);
  await click('#language');
  await press('m', 77, 'KeyM');
  check((await muted()) === 'false' && (await text('#race-sound')) === 'Silenciar', 'pilot: and on again');
  await until('window.flier.run.rings >= 3', 30);
  await shot('mouse-1440x900');
  await phone();
  await sleep(700);
  check(await fits(), 'pilot: it fits in a phone');
  await shot('mouse-390x844');
  await size(844, 390, true);
  await sleep(700);
  check(await fits(), 'pilot: and lying down');
  await shot('mouse-844x390');
  await laptop();
  await ended();
  await sleep(500);
  const first = (await state()).run;
  console.log(`     ${await text('#race-title')}. ${await text('#race-why')}`);
  check(first.done > 0, `pilot: whoever points at the rings completes the lap (${JSON.stringify(first)})`);
  check(/^[\w-]+$/.test(await mains()), `pilot: a single main button at the end (${await mains()})`);
  const [won, record] = [(await text('#race-title')) === 'Has ganado', await kept()];
  check(record.laps[0][1].at(-1) === first.done && record.won.length === +won, `pilot: the lap and the streak stay in the browser (${JSON.stringify(record)})`);
  check((await mains()) === (won ? 'race-other' : 'race-again') && (await text('#race-other')) === (won ? 'Siguiente circuito' : 'Otro circuito'), `pilot: after ${won ? 'winning, the next circuit' : 'losing, the same one again'}`);
  check(!/aprend|learn/i.test(await text('#race')), 'pilot: nobody says that anybody learned');
  await both('end');
  check(await fits(), 'pilot: the end fits');
  await phone();
  check(await fits(), 'pilot: the end fits in a phone');
  await size(844, 390, true);
  await sleep(400);
  await shot('end-844x390');
  check(await fits(), 'pilot: and lying down');
  await laptop();

  // The lap, sent to somebody else.
  await click('#race-invite');
  await mockCopy('Leo');
  await js(`document.querySelector('#race-form').requestSubmit()`);
  await until('window.copied', 5);
  const sent = await js('window.copied');
  const place = sent.slice(sent.indexOf('#'));
  const lap = readLap(place.slice(6));
  check(lap.name === 'Leo' && lap.crossed.at(-1) === first.done, `pilot: a link of ${sent.length} characters with the lap`);
  await hands(false);
  await escape();
  check(!(await shown('#race')) && (await focused()) === 'fly-it' && !(await js(`document.body.matches('.flying, .racing')`)), 'pilot: Escape leaves it');

  // Whoever opens it sees that lap, and flies against it.
  await open(place);
  await until(`/ s\\.$/.test(document.querySelector('#race-why').textContent)`, 30);
  await sleep(2500);
  const why = await text('#race-why');
  check((await text('#race-title')) === 'Leo te reta' && /pilotada a mano/.test(why) && why.includes((first.done / 50).toFixed(2).replace('.', ',')) && (await mains()) === 'race-fly', `pilot: the lap arrives. ${why}`);
  await both('challenge');
  await phone();
  check(await fits(), 'pilot: the challenge fits in a phone');
  await laptop();
  await watch();
  await click('#race-fly');
  await flying();
  check((await js(`[...document.querySelectorAll('#race-board .name')].map((e) => e.textContent).join()`)) === 'Tú,Leo', 'pilot: and the race is against that lap');

  // With a finger.
  await escape();
  await phone();
  await send('Emulation.setTouchEmulationEnabled', { enabled: true });
  await js('window.flier = null');
  await click('#fly-it');
  await flying();
  const finger = (type, ...points) => send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  await finger('touchStart', [200, 600]);
  await finger('touchMove', [240, 570]);
  await sleep(250);
  const touch = await js('window.wish');
  check(touch.turn > 0.2 && touch.climb > 0.1 && (await shown('#race-stick')) && /dedo/.test(await text('#race-hint')), `pilot: a finger steers (${JSON.stringify(touch)})`);
  await finger('touchStart', [240, 570], [320, 500]);
  await sleep(150);
  check((await js('window.wish.push')) === 1, 'pilot: and a second one speeds up');
  await shot('touch-390x844');
  await finger('touchEnd');
  await sleep(150);
  check(!(await shown('#race-stick')) && (await js('window.wish.turn')) === 0, 'pilot: without fingers, straight ahead');
  await send('Emulation.setTouchEmulationEnabled', { enabled: false });

  // Leaving in the middle of a step, many times, and in a hurry.
  await laptop();
  for (let k = 0; k < 4; k++) {
    await escape();
    await js('window.flier = null');
    await click('#fly-it');
    if (k % 2) await flying();
    else await sleep(k * 60);
  }
  await escape();
  await sleep(1500);
  check(!(await shown('#race')) && !errors.length, `pilot: leaving at any moment breaks nothing. ${errors.join(' ')}`);

  // With reduced motion it can be flown all the same: it is the person who moves it.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await open('');
  await watch();
  await click('#fly-it');
  await flying();
  const calm = (await state()).step;
  await sleep(600);
  check((await state()).step > calm + 10, 'pilot: also with reduced motion');
  await shot('calm');
  await escape();
  await send('Emulation.setEmulatedMedia', { features: [] });
}

/** What sees whoever opens a challenge, with a good link and with others that are not. */
async function link() {
  const { brain } = readLink(HOUSE);
  const [name, tags] = ['Marta', '<img src=x onerror=x()>'];
  const challenge = `#race=${writeLink(brain, { seed: 7, name })}`;
  const flown = () => until(`/ s\\.$|\\d\\.$/.test(document.querySelector('#race-why').textContent)`, 30);
  await open(`#race=${writeLink(brain, { seed: 7, name: tags })}`);
  await flown();
  await shot('challenge-tags');
  check((await text('#race-title')) === `${tags} te reta` && (await js(`[...document.images].every((e) => e.closest('#problem'))`)), 'challenge: a name with HTML is only text');
  await open(challenge);
  await flown();
  await sleep(3000);
  console.log(`     ${await text('#race-title')}. ${await text('#race-why')}`);
  check((await text('#race-title')) === `${name} te reta`, 'challenge: first, who it is from');
  check((await mains()) === 'race-fly', 'challenge: a single main button');
  check(await fits(), 'challenge: it fits');
  await both('challenge');
  await phone();
  check(await fits(), 'challenge: it fits in a phone');
  await size(844, 390, true);
  await sleep(600);
  await shot('challenge-844x390');
  check(await fits(), 'challenge: and lying down');
  await laptop();
  await click('#race-train');
  await sleep(500);
  check(!(await shown('#race')) && (await text('#race-note')).startsWith(`${name} te espera.`), `challenge: then one trains, and the rival waits. ${await text('#race-note')}`);
  await offered();
  await click('#race-go');
  await halfway();
  check(await js(`[...document.querySelectorAll('#race-board .name')].at(-1).textContent === ${JSON.stringify(name)}`), 'challenge: the race is against that drone');
  await ended();
  console.log(`     ${await text('#race-title')}. ${await text('#race-why')}`);
  await escape();

  // The longest name, on the smallest screens and with the form open: the end stays clear of the scoreboard.
  await open(`#race=${writeLink(brain, { seed: 7, name: 'W'.repeat(24) })}`);
  await flown();
  await click('#race-train');
  await offered();
  await click('#race-go');
  await ended();
  for (const form of [false, true]) {
    if (form) await click('#race-invite');
    for (const [width, height] of [[320, 480], [320, 568], [360, 640], [568, 320], [667, 375], [390, 844], [844, 390], [760, 530], [960, 540]]) {
      await size(width, height, true);
      await sleep(300);
      await shot(`longest-${form ? 'form' : 'end'}-${width}x${height}`);
      const over = await js(`(() => {
        const box = (e) => { const words = document.createRange(); words.selectNodeContents(e); return words.getBoundingClientRect(); };
        const seen = (s) => [...document.querySelectorAll(s)].filter((e) => e.checkVisibility());
        const top = seen('#race-clock, #race-speed, #race-board .name, #race-board .pips, #race-board li > :last-child, #race-tools button').map((e) => [e.id || e.className, box(e)]);
        const end = seen('#race-title, #race-why, #race-actions button, #race-form > *').map((e) => [e.id || e.tagName, box(e)]);
        return top.flatMap(([x, a]) => end.filter(([, b]) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom).map(([y]) => x + ' and ' + y)).join();
      })()`);
      // On the smallest one the form does not fit whole: then it scrolls, and everything can be reached.
      const scrolls = await js(`(() => {
        const end = document.querySelector('#race-end');
        const [box, rows] = [end.getBoundingClientRect(), [...end.querySelectorAll('*')].filter((e) => e.checkVisibility())];
        if (end.scrollHeight <= end.clientHeight || end.scrollWidth > end.clientWidth || box.top < 0 || box.bottom > innerHeight) return false;
        return rows.every((e) => { e.scrollIntoView({ block: 'nearest' }); const b = e.getBoundingClientRect(); return b.top >= box.top - 1 && b.bottom <= box.bottom + 1; });
      })()`);
      check(!over && ((await fits()) || (form && height === 480 && scrolls)), `challenge: at ${width}x${height} the longest name fits${form ? ' with the form open' : ''}. ${over}`);
    }
  }
  await laptop();
  await escape();
  await open(challenge);
  await flown();
  await click('#race-train');
  await offered();

  // With the training paused nothing else changes, and even so what is said out loud lets go of the rival.
  await click('#front-play');
  const said = await text('#front-status');
  await js(`location.hash = ''`);
  await sleep(300);
  check(said.includes(name) && !(await text('#front-status')).includes(name), `challenge: without it, the rival is not said out loud either. ${await text('#front-status')}`);

  // Links that cannot be opened.
  const bad = { broken: [challenge.slice(0, -40), /roto/], version: [challenge.replace(/=dg1\./, '=dg9.'), /otra versión/], nothing: ['#race=', /roto/], html: ['#race=%3Cimg%20src=x%20onerror=x()%3E', /roto/] };
  for (const [kind, [place, expected]] of Object.entries(bad)) {
    await open(place);
    await sleep(1200);
    check((await shown('#front-notice')) && expected.test(await text('#front-notice')) && !(await shown('#race')) && (await mains()) === 'fly-it', `link (${kind}): ${await text('#front-notice')}`);
    if (kind !== 'broken') continue;
    await both('broken');
    await until(`/cámara rápida|generación [1-9]/i.test(document.querySelector('#front').textContent)`, 60);
    check(true, 'link (broken): the page goes on');
  }

  // With reduced motion the drone of the challenge waits at one moment of the lap.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await open(challenge);
  await flown();
  await sleep(500);
  await shot('challenge-calm');
  const sky = { x: 620, y: 80, width: 780, height: 700, scale: 1 };
  const picture = async () => Buffer.from((await send('Page.captureScreenshot', { format: 'png', clip: sky })).data, 'base64');
  const one = await picture();
  await sleep(700);
  check((await contrast(one, await picture())) === 0, 'challenge: with reduced motion nothing moves');
  // One that falls at once waits just before it crashes, still in sight.
  const falls = { ...brain, weights: brain.weights.map((_, k) => (k === offsets(brain.shape).outBias ? -3 : 0)) };
  await open(`#race=${writeLink(falls, { seed: 7, name })}`);
  await flown();
  await sleep(500);
  check(/estrella/.test(await text('#race-why')) && (await shown('#race .tag.rival')), `challenge: with reduced motion, whoever crashes soon is seen too. ${await text('#race-why')}`);
  await shot('challenge-calm-falls');
  await send('Emulation.setEmulatedMedia', { features: [] });

  // A challenge ends when the address changes to one that cannot be read, or to none.
  for (const [place, why] of [['#race=roto', 'a broken link'], ['', 'an address without it'], ['#laboratoryx', 'an address that is not the laboratory']]) {
    await open(challenge);
    await flown();
    await js(`location.hash = ${JSON.stringify(place)}`);
    await sleep(300);
    check(!(await shown('#race')) && !(await text('#race-note')).includes(name) && (await shown('#front-notice')) === place.startsWith('#race='), `challenge: ${why} takes the rival away. ${await text('#race-note')}`);
  }

  // Pasted in the page that is already open, in another language, and in a browser that cannot fly it.
  await open('');
  await js(`location.hash = ${JSON.stringify(challenge)}`);
  await flown();
  await click('#language');
  check((await text('#race-title')) === `${name} challenges you` && (await text('#race-train')) === 'Train yours', 'challenge: also with the page open, and in English');
  await click('#language');
  await noWebGpu();
  await send('Page.navigate', { url: `${url}?none${challenge}` });
  await until(`document.querySelector('#problem')?.hidden === false`);
  await sleep(300);
  check(!(await shown('#race')) && (await js('location.hash')) === challenge, `challenge: without WebGPU, the page says so and keeps the link. ${await text('#problem-title')}`);
}

/** What does not belong to a challenge: switching, starting over, painting, keyboard, languages and failures. */
async function page() {
  for (const env of CHALLENGES) {
    await choose(env);
    await train();
  }

  // Changing challenge in the middle of an export must not mix their brains.
  for (const env of CHALLENGES) {
    const other = CHALLENGES[(CHALLENGES.indexOf(env) + 1) % CHALLENGES.length];
    await click(`#challenges [data-value=${env}]`);
    await js(`document.querySelector('#save-json').click(); document.querySelector('#challenges [data-value=${other}]').click()`);
    const file = await downloaded('.json');
    await sleep(200);
    const brain = JSON.parse(fs.readFileSync(file, 'utf8'));
    check(brain.env === env && brain.weights.length === (brain.shape.inputs + 1) * brain.shape.hidden + (brain.shape.hidden + 1) * brain.shape.outputs, `${env}: exported whole while switching`);
    fs.rmSync(file);
  }

  // Nor may the brain of one end up in the drawing of another: that would be an error in the console.
  for (let k = 0; k < 24; k++) {
    await choose(CHALLENGES[k % CHALLENGES.length]);
    await sleep(60);
  }
  check(!errors.length, 'switching while it runs draws the right brain');

  const drawing = () => js(`document.querySelector('#brain').innerHTML`);
  const begun = () => js('new Promise((ok) => { let k = 5; const next = () => (k-- ? requestAnimationFrame(next) : ok()); next(); })');

  // Moving a reward during the exam must not spoil the comparison with the first generation.
  const reward = (name, v) => js(`(() => { const s = document.querySelector('#rewards input[name=${name}]'); s.value = ${v}; s.dispatchEvent(new Event('input')); return +s.value; })()`);
  await choose('creatures');
  await reward('food', 0.9); // so that it has to choose its best one again
  await click('#test');
  await begun();
  await reward('food', 0);
  await until(`document.querySelector('.verdict')`);
  await reward('food', 0.9);
  const first = () => js(`parseFloat([...document.querySelectorAll('#result .random td:last-child')].at(-1).textContent.replace(',', '.'))`);
  const moved = await first();
  await js(`document.querySelector('.verdict').remove()`);
  await click('#test');
  await until(`document.querySelector('.verdict')`);
  const calm = await first();
  // In a shared world the same brain does not score exactly the same twice.
  check(Math.abs(moved - calm) < 3, `a reward moved during the exam spoils nothing (best of the first ${moved}, and ${calm} without moving it)`);

  // A step asked for during an exam belongs to the challenge that was on screen.
  await click('#play');
  await choose('drone');
  await begun();
  const parked = await bar();
  await choose('creatures');
  await begun();
  const waiting = await bar();
  await js(`document.querySelector('.verdict')?.remove()`);
  await js(`(() => { for (const s of ['#test', '#step', '#challenges [data-value=drone]']) document.querySelector(s).click(); })()`);
  await until(`document.querySelector('#test').getAttribute('aria-disabled') === 'false'`);
  await begun();
  check((await bar()) === parked, 'a step asked for during an exam leaves the next challenge alone');
  await choose('creatures');
  await begun();
  check((await bar()) !== waiting, 'and moves the one it was asked for');
  await click('#play');

  // A recording that starts before the last one closes: each one ends its own.
  await js(`${spyCapture('streams')} {
    const link = URL.createObjectURL;
    window.films = []; // on disk the second one replaces the first: they have the same name
    URL.createObjectURL = (blob) => { if (blob.type.startsWith('video')) window.films.push(blob.size); return link.call(URL, blob); };
  }`);
  const live = () => js(`window.streams.map((s) => s.getTracks().some((t) => t.readyState === 'live')).join()`);
  await click('#record');
  await sleep(1500);
  await js(`(() => { const b = document.querySelector('#record'); b.click(); b.click(); })()`);
  await sleep(1500);
  check((await live()) === 'false,true' && (await text('#record')) !== 'Grabar vídeo', `a new recording survives the end of the last one (${await live()}, ${await text('#record')})`);
  await click('#record');
  await sleep(1000);
  check((await live()) === 'false,false', 'and closes when asked');
  const films = await js('window.films');
  check(films.length === 2 && films.every((bytes) => bytes > 1000), `each one gives its video: ${films} bytes`);
  clearDownloads();

  // An exam belongs to the rewards it was made with.
  await choose('lander');
  await click('#play');
  await click('#test');
  await until(`document.querySelector('.verdict')`);
  check((await text('#exam-note')).startsWith('La mejor IA'), 'a fresh result is shown as current');
  await reward('landed', 0);
  check((await text('#exam-note')).startsWith('Has cambiado los premios'), 'changing a reward marks the result as old');

  // Looking at another agent while paused moves nothing.
  const at = await bar();
  await js(`document.querySelector('#view').focus()`);
  for (let k = 0; k < 5; k++) {
    await press('ArrowRight', 39);
    await sleep(200);
  }
  check(/nº/.test(await text('#mind-title')) && (await bar()) === at, 'looking at others while paused moves nothing');
  // Choosing another one while the GPU still answers about the last: with a slow answer, it always happens.
  await js(`(() => {
    const map = (window.quickMap = GPUBuffer.prototype.mapAsync);
    GPUBuffer.prototype.mapAsync = async function (...a) { await map.apply(this, a); await new Promise((ok) => setTimeout(ok, 200)); };
  })()`);
  await press('ArrowRight', 39);
  await sleep(150);
  await press('ArrowRight', 39);
  await sleep(1500);
  const [who, drawn] = [await text('#mind-title'), await drawing()];
  await js('GPUBuffer.prototype.mapAsync = window.quickMap');
  await press('ArrowLeft', 37);
  await sleep(500);
  await press('ArrowRight', 39);
  await sleep(500);
  check((await text('#mind-title')) === who && (await drawing()) === drawn, 'paused, the brain drawn is the one named');
  await click('#play');

  const { nodes } = await send('Accessibility.getFullAXTree');
  const sliders = nodes.filter((n) => n.role?.value === 'slider');
  check(sliders.length > 0 && sliders.every((n) => n.name?.value), 'every slider has a name for screen readers');

  // Dragging turns the camera of a 3D challenge, and the wheel moves it closer.
  await click('#challenges [data-value=drone]');
  await click('#play');
  const world = await js(`(() => { const b = document.querySelector('#view').getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height, scale: 1 } })()`);
  const [cx, cy] = [world.x + world.width / 2, world.y + world.height / 2];
  // Only the world: the brain next to it may refresh once more after pausing.
  const still = async (name) => (await shot(name, world), fs.readFileSync(path.join(OUT, `${name}.png`)));
  const views = [await still('ui-drone-front'), await still('ui-drone-front')];
  // The GPU may round a few pixels of the same picture one level (of 255) up or down.
  check((await contrast(views[0], views[1])) <= 1, 'drone: paused, the picture stays still');
  const shown = await text('#mind-title');
  await mouse('mousePressed', cx, cy);
  for (let k = 1; k <= 10; k++) await mouse('mouseMoved', cx + k * 15, cy + k * 4);
  await mouse('mouseReleased', cx + 150, cy + 40);
  views.push(await still('ui-drone-turned'));
  check((await contrast(views[1], views[2])) > 60 && (await text('#mind-title')) === shown, 'drone: dragging turns the camera and picks nobody');
  await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: cx, y: cy, deltaX: 0, deltaY: -400 });
  await sleep(300);
  views.push(await still('ui-drone-close'));
  check((await contrast(views[2], views[3])) > 60, 'drone: the wheel moves it closer');

  // Paused at full speed, choosing somebody follows it just the same.
  await click('#play');
  await click('#speed [data-value=max]');
  await begun();
  await click('#play');
  await click('#speed [data-value=normal]');
  await begun();
  const whole = await still('ui-drone-whole');
  await js(`document.querySelector('#view').focus()`);
  await press('Enter', 13);
  await sleep(500); // the title does not tell: the nearest may be the first one, the best of the last generation
  const moves = (await compare(whole, await still('ui-drone-followed'))).share;
  check(moves > 0.2, `drone: paused at full speed, the camera follows the chosen one (${Math.round(moves * 100)} % of the picture changes)`);

  await click('#play');
  await click('#challenges [data-value=lander]');

  // Changing the brain asks first once there is something to lose.
  await click('#size [data-value="24"]');
  await click('#sensors input[name=spin]');
  check(await js(`!document.querySelector('#pending').hidden`), 'changing a sense warns before starting over');
  await click('#apply');
  await until(`document.querySelector('#status').textContent.startsWith('Generación 0: act')`);
  check(await js(`document.querySelectorAll('#brain circle').length === 5 + 24 + 2`), 'the new brain has one input less and 24 neurons');
  await js(`(() => { const s = (n) => document.querySelector(\`#size [data-value="\${n}"]\`); s(8).focus(); s(8).click(); s(24).click(); s(8).click(); })()`);
  await until(`document.querySelectorAll('#brain circle').length === 5 + 8 + 2`, 5);
  await sleep(500);
  check(await js(`document.querySelectorAll('#brain circle').length === 5 + 8 + 2 && document.activeElement.dataset.value === '8'`), 'the last choice wins and keeps the focus');
  await shot('ui-lander-new');

  // The file says which rewards chose the brain, even if they move while it is being chosen.
  await train();
  await click('#play');
  const worth = await reward('landed', 5);
  await click('#save-json');
  await begun();
  await reward('landed', 0);
  const kept = await downloaded('.json');
  await sleep(200);
  check(JSON.parse(fs.readFileSync(kept, 'utf8')).meta.rewards.landed === worth, 'the file keeps the rewards that chose its brain');

  // A change taken back while an exam delays it must not arrive afterwards: with the button, or by choosing again what there was.
  const sized = (n) => `document.querySelector('#size [data-value="${n}"]').click();`;
  const trainedSo = await text('#status');
  for (const [how, back] of [['the button', `document.querySelector('#undo').click();`], ['hand', sized(8)]]) {
    await js(`(() => { document.querySelector('#test').click(); ${sized(4)} document.querySelector('#apply').click(); ${back} })()`);
    await until(`document.querySelector('#test').getAttribute('aria-disabled') === 'false'`);
    await sleep(1000);
    check((await text('#status')) === trainedSo && (await js(`document.querySelectorAll('#brain circle').length === 5 + 8 + 2`)), `a change taken back by ${how} during an exam erases nothing`);
  }

  // Of two files, the last one chosen stays, even if the first one takes longer to read.
  await click('#challenges [data-value=drone]');
  clearDownloads();
  await click('#save-json');
  const slow = path.join(OUT, 'slow.json');
  fs.renameSync(await downloaded('.json'), slow);
  await click('#challenges [data-value=lander]');
  await click('#save-json');
  await until(`document.querySelector('#file-message').textContent.includes('lander')`);
  await downloaded(path.basename(kept)); // its name again: the one before was cleared
  await giveSlowly(slow);
  await loadFile(kept);
  await js('window.release()');
  await sleep(1500);
  check((await js(`document.querySelector('#challenges [data-value=lander]').getAttribute('aria-pressed')`)) === 'true' && (await text('#file-message')).startsWith('Cargado'), 'a file that takes long to read does not replace the one chosen after it: ' + (await text('#file-message')));

  // Nor when it was read in time but an exam delays its laboratory: the last file is broken, and that is what stays.
  const inQueue = await js(`(async () => {
    const pick = (text) => {
      const files = new DataTransfer();
      files.items.add(new File([text], 'brain.json'));
      const input = document.querySelector('#file');
      input.files = files.files;
      input.dispatchEvent(new Event('change'));
    };
    document.querySelector('#file-message').textContent = '';
    document.querySelector('#test').click();
    pick(${JSON.stringify(fs.readFileSync(slow, 'utf8'))});
    await new Promise((ok) => setTimeout(ok, 50));
    pick('{');
    return document.querySelector('#test').getAttribute('aria-disabled') === 'true' && document.querySelector('#file-message').textContent === '';
  })()`);
  check(inQueue, 'the first of two files waits for the exam');
  await until(`document.querySelector('#test').getAttribute('aria-disabled') === 'false'`);
  await sleep(1000);
  check((await js(`document.querySelector('#challenges [data-value=lander]').getAttribute('aria-pressed')`)) === 'true' && (await text('#file-message')).startsWith('Ese archivo no es'), 'a file that waits for an exam does not replace the one chosen after it');
  fs.rmSync(slow);

  // A file that can no longer be read says so, and the laboratory goes on.
  await js(`window.read = Blob.prototype.text; Blob.prototype.text = () => Promise.reject(new DOMException('gone', 'NotFoundError'))`);
  await loadFile(kept);
  await js(`Blob.prototype.text = window.read`);
  check((await text('#file-message')).startsWith('No se ha podido leer') && !(await js(`document.querySelector('#lab').hidden`)), 'a file that cannot be read only gets a message');

  // Starting over while paused also changes the brain drawn.
  await loadFile(kept);
  await sleep(500);
  const loaded = await drawing();
  await click('#restart');
  await sleep(500);
  check((await drawing()) !== loaded, 'starting over while paused removes the loaded brain from the drawing');
  await click('#play');

  // What was chosen and not applied goes away too: the panel says what is training.
  await loadFile(kept);
  const chosen = () => js(`[...document.querySelectorAll('#experiment button[aria-pressed=true]')].map((e) => e.textContent).join()`);
  const before = await chosen();
  await js(sized(4));
  check((await chosen()) !== before && (await js(`document.querySelector('#pending').checkVisibility()`)), 'a change that costs the training waits');
  await click('#restart');
  await sleep(500);
  check((await chosen()) === before && (await js(`document.querySelectorAll('#brain circle').length === 5 + 8 + 2`)), `starting over also undoes what was not applied. ${await chosen()}`);

  // Touching the panel while a file is being read does not lose the file, even if the panel made these brains.
  await js(sized(4));
  await until(`document.querySelectorAll('#brain circle').length === 5 + 4 + 2`, 5);
  await train();
  await giveSlowly(kept);
  await js(`${sized(12)} window.release()`);
  await sleep(1500);
  check((await text('#file-message')).startsWith('Cargado') && (await js(`document.querySelectorAll('#brain circle').length === 5 + 8 + 2`)), 'touching the panel while a file is being read does not lose the file');
  fs.rmSync(kept);

  await click('#challenges [data-value=creatures]');
  await size(1165, 720);
  check(await js(`(() => { const [a, b] = ['#tools', '#zoom'].map((s) => document.querySelector(s).getBoundingClientRect()); return b.bottom <= a.top || b.top >= a.bottom || b.left >= a.right; })()`), 'the zoom buttons leave the brushes alone');
  await shot('ui-narrow');
  await size(1440, 900);
  await click('#tools [data-value=wall]');
  await click('#play');
  const paintClip = await js(`(() => { const b = document.querySelector('#view').getBoundingClientRect(); return { x: b.left, y: b.top, width: b.width, height: b.height, scale: 1 }; })()`);
  const paintSnap = async () => {
    await js('new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok)))');
    return Buffer.from((await send('Page.captureScreenshot', { format: 'png', clip: paintClip })).data, 'base64');
  };
  const bare = await paintSnap();
  const [x, y] = [paintClip.x + paintClip.width * 0.3, paintClip.y + paintClip.height * 0.4];
  await mouse('mousePressed', x, y);
  for (let k = 1; k <= 10; k++) await mouse('mouseMoved', x + k * 25, y + k * 8);
  await mouse('mouseReleased', x + 250, y + 80);
  await shot('ui-paint');
  const painted = await compare(bare, await paintSnap());
  check(painted.share > 0.005, `wall brush paints the world (${Math.round(painted.share * 1000) / 10} % of the view changes)`);

  await js(`document.querySelector('#view').focus()`);
  await press(' ', 32, 'Space');
  check((await text('#play')) === 'Pausar', 'the space bar resumes');
  await click('#play');

  await click('#language');
  check((await text('#play')) === 'Resume' && (await js('document.documentElement.lang')) === 'en', 'English');
  await shot('ui-english');

  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await open();
  check((await text('#play')) === 'Seguir', 'reduced motion starts paused');

  // On a dense screen the chosen drone looks as large as on any other, and the same taps reach the same drones.
  // A few steps from the seed, everybody has left the start and the scene is always the same one.
  await choose('drone');
  await js(`(() => { for (let k = 0; k < 40; k++) document.querySelector('#step').click(); })()`);
  await begun();
  const dense = async (density) => {
    for (const width of [380, 390]) { // the page only looks at the density when the size changes
      await send('Emulation.setDeviceMetricsOverride', { width, height: 844, deviceScaleFactor: density, mobile: false });
      await sleep(300);
    }
    await js(`document.querySelector('#view').scrollIntoView({ block: 'center' })`);
    await sleep(200);
    return js(`(() => { const b = document.querySelector('#view').getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2] })()`);
  };
  /** How far the white pixels of the middle, the chosen one and not the orange crowd, spread from their centre, in CSS pixels: smooth edges hardly move it. */
  const spread = async (density) => {
    const [x, y] = await dense(density);
    const [left, top] = await js('[scrollX, scrollY]');
    await shot(`ui-drone-density-${density}`, { x: x - 20 + left, y: y - 20 + top, width: 40, height: 40, scale: 1 });
    const picture = fs.readFileSync(path.join(OUT, `ui-drone-density-${density}.png`)).toString('base64');
    return js(`(async () => {
      const { data, width } = await (${decodePng})('${picture}');
      const light = [];
      for (let i = 0; i < data.length; i += 4) if (data[i + 2] > 90 && data[i + 2] > data[i] * 0.8) light.push([(i / 4) % width, Math.floor(i / 4 / width)]);
      const [cx, cy] = [0, 1].map((k) => light.reduce((sum, p) => sum + p[k], 0) / light.length);
      return (Math.sqrt(light.reduce((sum, [x, y]) => sum + (x - cx) ** 2 + (y - cy) ** 2, 0) / light.length) * 40) / width;
    })()`);
  };
  const tap = async (x, y) => {
    await mouse('mousePressed', x, y);
    await mouse('mouseReleased', x, y);
    await sleep(200);
  };
  const reached = async (density) => {
    const [x, y] = await dense(density);
    const names = [];
    for (const [dx, dy] of [[156, 15], [140, 15], [165, 5], [150, 40], [125, 0]]) { // on the crowd and around it
      await tap(x - 150, y - 150); // on nobody: back to the whole scene
      await tap(x + dx, y + dy);
      names.push(await text('#mind-title'));
    }
    return names.join();
  };
  const picks = [await reached(1), await reached(2)];
  check(picks[0] === picks[1] && new Set(picks[0].split(',')).size > 2 && /nº/.test(picks[0]), `drone: on a dense screen, the same taps reach the same ones (${picks[1]})`);
  await js(`document.querySelector('#view').dispatchEvent(new WheelEvent('wheel', { deltaY: 4000 }))`);
  const spreads = [await spread(1), await spread(2)];
  check(spreads[0] > 2 && Math.abs(spreads[1] / spreads[0] - 1) < 0.15, `drone: as large on a dense screen as on any other (${spreads.map((v) => v.toFixed(1)).join(' and ')} pixels from its centre)`);
  await size(1440, 900);
  await js('scrollTo(0, 0)');
  await choose('creatures');

  // A brain with no actions waits for one: nothing that was being built may take its place.
  const acts = `[...document.querySelectorAll('#actions input')]`;
  await js(`${acts}.forEach((box) => box.click())`);
  await sleep(1500);
  check(await js(`${acts}.every((box) => !box.checked) && !document.querySelector('#pending').hidden && document.querySelector('#apply').hidden`), 'with no actions, the page keeps asking for one');

  // Lose the graphics card, and then never have one.
  check(errors.length === 0, `console before graphics card errors: ${errors.length ? errors.join('\n') : 'clean'}`);
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const request = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (...a) { return (window.device = await request.apply(this, a)); };` });
  await open();
  await js('void device.createBuffer({ size: 4, usage: 0 })'); // fails without throwing, like running out of memory
  await until(`document.querySelector('#problem')?.hidden === false`, 5);
  check(errors.length > 0, `an error of the graphics card is not kept quiet: ${await text('#problem-title')}`);
  errors.length = 0;
  await open();
  await js('device.destroy()');
  await until(`document.querySelector('#problem')?.hidden === false`, 5);
  const lostTitle = await text('#problem-title');
  check(lostTitle === 'Se ha perdido la conexión con la gráfica', lostTitle);
  await open();
  await choose('lander');
  await train();
  await js(`document.querySelector('#test').click(); new Promise((ok) => setTimeout(ok, 150)).then(() => device.destroy())`);
  await until(`document.querySelector('#problem')?.hidden === false`, 5);
  await sleep(1500);
  check(!errors.length, 'losing it in the middle of an exam breaks nothing else');

  // A graphics card that refuses the laboratory: the page has to say so.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `GPUDevice.prototype.createComputePipelineAsync = GPUDevice.prototype.createComputePipeline = () => { throw new Error('refused') }` });
  await send('Page.navigate', { url });
  await until(`document.querySelector('#problem')?.hidden === false`, 10);
  check(errors.length === 1 && errors.pop().includes('refused'), await text('#problem-title'));

  await noWebGpu();
  await send('Page.navigate', { url });
  await until(`document.querySelector('#problem')?.hidden === false`);
  await shot('ui-no-webgpu');
  const noGpuTitle = await text('#problem-title');
  check(noGpuTitle === 'Tu navegador no puede usar la gráfica', noGpuTitle);
}

try {
  for (const domain of ['Page', 'Runtime', 'Log', 'DOM']) await send(`${domain}.enable`);
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: OUT });
  clearDownloads();
  await size(1440, 900);
  await open();
  await sleep(1500);
  await shot('ui-start');

  await (part === 'front' ? front() : part === 'page' ? page() : part === 'race' ? race() : part === 'pilot' ? pilot() : part === 'link' ? link() : challenge(part));
  check(errors.length === 0, `console: ${errors.length ? errors.join('\n') : 'clean'}`);
} catch (error) {
  console.log(error.stack, errors.join('\n'));
  process.exitCode = 1;
  await shot('ui-failure').catch(() => {});
}
await close();
server.close();
process.exit();
