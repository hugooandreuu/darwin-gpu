// Uses the page like a person would, in a real Chrome with WebGPU: node test/ui.mjs [creatures|lander|drone|page]
// Without a part it runs all of them at once, each in its own Chrome.
// Leaves screenshots and downloads in test/gpu/out/<part>. CHROME=/path/to/chrome to choose the browser.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../scripts/serve.mjs';

const CHALLENGES = ['creatures', 'lander', 'drone'];
const PARTS = [...CHALLENGES, 'page'];
const part = process.argv[2];
if (!part) {
  const codes = await Promise.all(PARTS.map((name) => new Promise((ok) => {
    const run = spawn(process.execPath, [fileURLToPath(import.meta.url), name]);
    let said = '';
    for (const stream of [run.stdout, run.stderr]) stream.on('data', (d) => (said += d));
    run.on('close', (code) => { console.log(`── ${name}\n${said}`); ok(code); });
  })));
  process.exit(codes.some((code) => code !== 0) ? 1 : 0);
}
if (!PARTS.includes(part)) throw new Error(`Unknown part: ${part}. Choose one of ${PARTS.join(', ')}`);

const OUT = fileURLToPath(new URL(`./gpu/out/${part}/`, import.meta.url));
fs.mkdirSync(OUT, { recursive: true });
const chrome = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
].find((c) => c && fs.existsSync(c));
if (!chrome) throw new Error('Chrome not found: set CHROME to its path');

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const server = await serve(0);
const url = `http://127.0.0.1:${server.address().port}/`;
const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'darwin-ui-'));
const child = spawn(chrome, ['--headless=new', '--no-first-run', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--enable-unsafe-webgpu', '--force_high_performance_gpu', '--lang=es', 'about:blank'], { stdio: 'ignore' });

const portFile = path.join(profile, 'DevToolsActivePort');
while (!fs.existsSync(portFile)) await sleep(100);
await sleep(200);
const port = fs.readFileSync(portFile, 'utf8').split('\n')[0];
const [target] = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((x) => x.type === 'page');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((ok) => (socket.onopen = ok));

let id = 0;
const waiting = new Map();
const errors = [];
const dialogs = [];
socket.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.id) return waiting.get(m.id)(m);
  if (m.method === 'Page.javascriptDialogOpening') {
    dialogs.push(m.params.message);
    return send('Page.handleJavaScriptDialog', { accept: true });
  }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(m.params.type)) errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  if (m.method === 'Log.entryAdded' && ['error', 'warning'].includes(m.params.entry.level)) errors.push(m.params.entry.text);
};
const send = (method, params = {}) =>
  new Promise((ok, fail) => {
    waiting.set(++id, (m) => (m.error ? fail(new Error(`${method}: ${m.error.message}`)) : ok(m.result)));
    socket.send(JSON.stringify({ id, method, params }));
  });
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
/** Compares two pictures. `most`: the largest difference in any channel of any pixel, from 0 to 255. `share`: how much of them differs clearly, from 0 to 1. */
const compare = (...pictures) =>
  js(`(async () => {
    const [a, b] = await Promise.all(${JSON.stringify(pictures.map((p) => p.toString('base64')))}.map(async (text) => {
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(text), (c) => c.charCodeAt(0))]));
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
      context.drawImage(image, 0, 0);
      return context.getImageData(0, 0, image.width, image.height).data;
    }));
    if (a.length !== b.length) return { most: 255, share: 1 };
    const gaps = a.map((v, i) => Math.abs(v - b[i]));
    return { most: gaps.reduce((x, y) => Math.max(x, y), 0), share: gaps.filter((v) => v > 4).length / gaps.length };
  })()`);
const contrast = async (...pictures) => (await compare(...pictures)).most;
const size = (width, height, mobile = false) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 3 : 1, mobile });
const open = async () => {
  await send('Page.navigate', { url });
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
const loadFile = async (file) => {
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file' });
  await js(`document.querySelector('#file-message').textContent = ''`);
  await send('DOM.setFileInputFiles', { nodeId, files: [file] });
  await until(`document.querySelector('#file-message').textContent`);
};
const mouse = (type, x, y) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1 });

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
  check(dialogs.length === 1 && /Se borrarán las (30|60) generaciones/.test(dialogs.pop()), `${env}: loading asks before erasing`);
  await click('#restart');
  check(/Se quitará el cerebro/.test(dialogs.pop()), `${env}: starting over asks before removing the loaded brain`);
  fs.rmSync(await downloaded('.json'));
  fs.rmSync(await downloaded('.onnx'));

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
  await choose('creatures');
  const eat = (v) => js(`(() => { const s = document.querySelector('#rewards input[name=food]'); s.value = ${v}; s.dispatchEvent(new Event('input')); })()`);
  await eat(0.9); // so that it has to choose its best one again
  await click('#test');
  await begun();
  await eat(0);
  await until(`document.querySelector('.verdict')`);
  await eat(0.9);
  const first = () => js(`parseFloat([...document.querySelectorAll('#result .random td:last-child')].at(-1).textContent.replace(',', '.'))`);
  const moved = await first();
  await js(`document.querySelector('.verdict').remove()`);
  await click('#test');
  await until(`document.querySelector('.verdict')`);
  const calm = await first();
  // In a shared world the same brain does not score exactly the same twice.
  check(Math.abs(moved - calm) < 3, `a reward moved during the exam spoils nothing (best of the first ${moved}, and ${calm} without moving it)`);

  // A step asked for during an exam belongs to the challenge that was on screen.
  const bar = () => js(`document.querySelector('#progress i, #progress *').style.width`);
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
  await js(`(() => {
    const capture = HTMLCanvasElement.prototype.captureStream;
    const link = URL.createObjectURL;
    window.streams = [];
    window.films = []; // on disk the second one replaces the first: they have the same name
    URL.createObjectURL = (blob) => { if (blob.type.startsWith('video')) window.films.push(blob.size); return link.call(URL, blob); };
    HTMLCanvasElement.prototype.captureStream = function (...a) { const s = capture.apply(this, a); window.streams.push(s); return s; };
  })()`);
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
  await js(`(() => { const s = document.querySelector('#rewards input[name=landed]'); s.value = 0; s.dispatchEvent(new Event('input')); })()`);
  check((await text('#exam-note')).startsWith('Has cambiado los premios'), 'changing a reward marks the result as old');

  // Looking at another agent while paused moves nothing.
  const at = await bar();
  await js(`document.querySelector('#view').focus()`);
  for (let k = 0; k < 5; k++) {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 });
    await sleep(200);
  }
  check(/nº/.test(await text('#mind-title')) && (await bar()) === at, 'looking at others while paused moves nothing');
  const key = async (name) => {
    for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: name, code: name, windowsVirtualKeyCode: name === 'ArrowRight' ? 39 : 37 });
  };
  // Choosing another one while the GPU still answers about the last: with a slow answer, it always happens.
  await js(`(() => {
    const map = (window.quickMap = GPUBuffer.prototype.mapAsync);
    GPUBuffer.prototype.mapAsync = async function (...a) { await map.apply(this, a); await new Promise((ok) => setTimeout(ok, 200)); };
  })()`);
  await key('ArrowRight');
  await sleep(150);
  await key('ArrowRight');
  await sleep(1500);
  const [who, drawn] = [await text('#mind-title'), await drawing()];
  await js('GPUBuffer.prototype.mapAsync = window.quickMap');
  await key('ArrowLeft');
  await sleep(500);
  await key('ArrowRight');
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
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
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
  const land = (v) => js(`(() => { const s = document.querySelector('#rewards input[name=landed]'); s.value = ${v}; s.dispatchEvent(new Event('input')); return +s.value; })()`);
  const worth = await land(5);
  await click('#save-json');
  await begun();
  await land(0);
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
  await click('#save-json');
  await downloaded('.json');
  await click('#challenges [data-value=lander]');
  await click('#save-json');
  await until(`document.querySelector('#file-message').textContent.includes('lander')`);
  await sleep(300);
  await js(`(() => {
    window.read = Blob.prototype.text;
    Blob.prototype.text = function () { Blob.prototype.text = window.read; return new Promise((ok) => (window.release = () => ok(window.read.call(this)))); };
  })()`);
  const { root } = await send('DOM.getDocument');
  const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#file' });
  await send('DOM.setFileInputFiles', { nodeId, files: [slow] });
  await until('window.release');
  await loadFile(kept);
  await js('window.release()');
  await sleep(1500);
  check((await js(`document.querySelector('#challenges [data-value=lander]').getAttribute('aria-pressed')`)) === 'true' && (await text('#file-message')).startsWith('Cargado'), 'a file that takes long to read does not replace the one chosen after it');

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

  // Touching the panel while a file is being read does not lose the file, even if the panel made these brains.
  await js(sized(4));
  await until(`document.querySelectorAll('#brain circle').length === 5 + 4 + 2`, 5);
  await train();
  await js(`(() => {
    window.read = Blob.prototype.text;
    Blob.prototype.text = function () { Blob.prototype.text = window.read; return new Promise((ok) => (window.release = () => ok(window.read.call(this)))); };
    delete window.release;
  })()`);
  const input = await send('DOM.querySelector', { nodeId: (await send('DOM.getDocument')).root.nodeId, selector: '#file' });
  await send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [kept] });
  await until('window.release');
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
  const [x, y] = await js(`(() => { const b = document.querySelector('#view').getBoundingClientRect(); return [b.left + b.width * 0.3, b.top + b.height * 0.4] })()`);
  await mouse('mousePressed', x, y);
  for (let k = 1; k <= 10; k++) await mouse('mouseMoved', x + k * 25, y + k * 8);
  await mouse('mouseReleased', x + 250, y + 80);
  await shot('ui-paint');

  await js(`document.querySelector('#view').focus()`);
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key: ' ', code: 'Space', text: type === 'keyDown' ? ' ' : undefined, windowsVirtualKeyCode: 32 });
  check((await text('#play')) === 'Pausar', 'the space bar resumes');
  await click('#play');

  await click('#language');
  check((await text('#play')) === 'Resume' && (await js('document.documentElement.lang')) === 'en', 'English');
  await shot('ui-english');

  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await open();
  check(/^(Seguir|Resume)$/.test(await text('#play')), 'reduced motion starts paused');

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
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob('${picture}'), (c) => c.charCodeAt(0))]));
      const context = new OffscreenCanvas(image.width, image.height).getContext('2d');
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      const light = [];
      for (let i = 0; i < data.length; i += 4) if (data[i + 2] > 90 && data[i + 2] > data[i] * 0.8) light.push([(i / 4) % image.width, Math.floor(i / 4 / image.width)]);
      const [cx, cy] = [0, 1].map((k) => light.reduce((sum, p) => sum + p[k], 0) / light.length);
      return (Math.sqrt(light.reduce((sum, [x, y]) => sum + (x - cx) ** 2 + (y - cy) ** 2, 0) / light.length) * 40) / image.width;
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
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    const request = GPUAdapter.prototype.requestDevice;
    GPUAdapter.prototype.requestDevice = async function (...a) { return (window.device = await request.apply(this, a)); };` });
  await open();
  await js('void device.createBuffer({ size: 4, usage: 0 })'); // fails without throwing, like running out of memory
  await until(`!document.querySelector('#problem').hidden`, 5);
  check(errors.length > 0, `an error of the graphics card is not kept quiet: ${await text('#problem-title')}`);
  errors.length = 0;
  await open();
  await js('device.destroy()');
  await until(`!document.querySelector('#problem').hidden`, 5);
  check(true, await text('#problem-title'));
  await open();
  await choose('lander');
  await train();
  await js(`document.querySelector('#test').click(); new Promise((ok) => setTimeout(ok, 150)).then(() => device.destroy())`);
  await until(`!document.querySelector('#problem').hidden`, 5);
  await sleep(1500);
  check(!errors.length, 'losing it in the middle of an exam breaks nothing else');

  // A graphics card that refuses the laboratory: the page has to say so.
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `GPUDevice.prototype.createComputePipelineAsync = GPUDevice.prototype.createComputePipeline = () => { throw new Error('refused') }` });
  await send('Page.navigate', { url });
  await until(`!document.querySelector('#problem').hidden`, 10);
  check(errors.length === 1 && errors.pop().includes('refused'), await text('#problem-title'));

  await send('Page.addScriptToEvaluateOnNewDocument', { source: `
    Object.defineProperty(navigator, 'gpu', { value: undefined });
    for (const name of Object.getOwnPropertyNames(window)) if (name.startsWith('GPU')) delete window[name];` }); // such a browser does not have the constants either
  await send('Page.navigate', { url });
  await until(`!document.querySelector('#problem').hidden`);
  await shot('ui-no-webgpu');
  check(true, await text('#problem-title'));
}

try {
  for (const domain of ['Page', 'Runtime', 'Log', 'DOM']) await send(`${domain}.enable`);
  await send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: OUT });
  clearDownloads();
  await size(1440, 900);
  await open();
  await sleep(1500);
  await shot('ui-start');

  await (part === 'page' ? page() : challenge(part));
  check(errors.length === 0, `console: ${errors.length ? errors.join('\n') : 'clean'}`);
} catch (error) {
  console.log(error.stack, errors.join('\n'));
  process.exitCode = 1;
  await shot('ui-failure').catch(() => {});
}
child.kill();
server.close();
await sleep(1000);
try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
process.exit();
