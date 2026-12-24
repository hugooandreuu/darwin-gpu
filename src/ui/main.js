// Wires everything together and runs the main loop.
import { Lab } from '../engine/lab.js';
import { toONNX } from '../engine/onnx.js';
import { environments } from '../envs/index.js';
import { Renderer, scenes } from '../render/renderer.js';
import { positions3D } from '../render/space.js';
import { BrainView } from './brain.js';
import { drawChart } from './chart.js';
import { $, choice, press } from './dom.js';
import { showExperiment } from './experiment.js';
import { FileError, download, readBrain } from './files.js';
import { Front, SECOND } from './front.js';
import { count, language, local, pick, setLanguage, t, translatePage } from './i18n.js';
import { RACE, Race } from './race.js';
import { showResult } from './result.js';
import { Stage } from './stage.js';
import { Video } from './video.js';

const LESSON = 30; // generations trained by the main button
const LESSON_PACE = 300; // ms per generation, at least: slow enough to watch the curve grow
const RATES = { slow: 12, normal: 60, fast: 480, max: Infinity }; // steps per second
const GPU_BUDGET = 12; // ms of simulation per frame
const VIDEO_LIMIT = 60; // seconds
const LAB = '#laboratory'; // the address of the laboratory; without it, the front page
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const phone = matchMedia('(pointer: coarse)').matches;

let device, stage, video, front, race;
let session; // the challenge on screen
const sessions = new Map(); // one per challenge, so changing between them loses nothing
let speed = 'normal';
let playing = !calm.matches;
let testing = false;
const brainView = new BrainView($('brain'));

// ── Sessions ────────────────────────────────────────────────────────────────

let shown; // the challenge that the laboratory had on screen
let asked = 0; // the last laboratory asked for; older requests are dropped
let fromPanel = 0; // the last one that the experiment panel asked for
let dropped = 0; // the last one that the panel gave up on
let files = 0; // the last file chosen

/** Creates the laboratory of a challenge, replacing the one it had. False if it is no longer wanted, which `stale` may also say. */
async function build(env, options = {}, weights = null, stale = () => false) {
  const mine = ++asked;
  const late = () => mine !== asked || mine === dropped || stale();
  return betweenFrames(async () => {
    if (late()) return false;
    const lab = await Lab.create(device, env, { population: phone ? 4096 : 8192, ...options });
    const birth = scenes[env.id].space && (await positions3D(lab))(0);
    if (late()) {
      lab.destroy();
      return false;
    }
    replace(env, lab, weights, birth);
    return true;
  }).catch(failed);
}

function replace(env, lab, weights, birth) {
  const old = sessions.get(env.id);
  if (weights) lab.startFrom(weights);
  const renderer = new Renderer(device, lab.sim);
  const next = { env, lab, renderer, camera: Stage.camera(env, renderer.scene, birth), loaded: weights, goal: null, scores: null, champion: null };
  sessions.set(env.id, next);
  old?.renderer.destroy();
  old?.lab.destroy();
  open(next);
}

function open(next) {
  shown = next.env.id;
  // The front page only shows the first challenge. Another one that was on its way waits in the laboratory.
  if (front.on && next.env !== environments[0]) return;
  session = next;
  $('lab').inert = false;
  brainView.build(session.lab);
  seenAt = null;
  showAll();
  if (front.on) front.enter();
}

/** What the experiment panel asks for: new brains, or null to give up on its own last request, and on nobody else's. */
function rebuild(env, options) {
  if (options) {
    build(env, options);
    fromPanel = asked;
  } else dropped = fromPanel;
}

/** Changes when the best brain may be another one. A loaded one stays the best until a generation has been trained. */
const versionOf = ({ lab }) => (lab.generation ? `${lab.generation} ${JSON.stringify(lab.rewards)}` : 'loaded');

/** The best brain of a session so far. The loaded one counts until a generation has been trained. */
async function champion(of) {
  const { lab, loaded } = of;
  if (!lab.generation) return loaded;
  const key = versionOf(of);
  if (of.champion?.key !== key) of.champion = { key, brain: await lab.champion() };
  return of.champion.brain;
}

/** True if there is nothing to lose in a challenge, or the person agrees to lose it. */
function mayErase(env) {
  const known = sessions.get(env.id);
  const n = known?.lab.generation;
  if (!n && !known?.loaded) return true;
  return confirm(n ? t('erase', { n: count(n), env: pick(env.title) }) : t('eraseLoaded', { env: pick(env.title) }));
}

// Anything that replaces or tests a laboratory runs between two frames, never during a step.
const jobs = [];
const betweenFrames = (work) => new Promise((done, fail) => jobs.push(() => work().then(done, fail)));

// ── Main loop ───────────────────────────────────────────────────────────────

let pace = 16; // steps that fit in GPU_BUDGET on this GPU, learned on the way
let owed = 0; // fraction of a step still to run, at slow speeds
let drawnAt = 0;
let seenAt = null; // which brain is on screen, and from what moment
let seenTime = 0;

async function advance(elapsed) {
  const { lab, env, goal } = session;
  if (!stage.hurry) {
    owed = Math.min(owed + (elapsed / 1000) * (front.on ? SECOND : RATES[speed]), pace);
    const steps = front.limit(Math.floor(owed));
    owed -= steps;
    return steps ? lab.tick(steps) : null;
  }
  const each = front.on ? front.pace : goal === null ? 0 : LESSON_PACE; // ms per generation, at least
  const wanted = front.limit(each ? Math.min(pace, Math.ceil((env.episode * elapsed) / each)) : pace);
  const before = lab.sim.step;
  const start = performance.now();
  const entry = await lab.tick(wanted);
  await device.queue.onSubmittedWorkDone();
  const steps = lab.sim.step - before;
  if (steps === pace) {
    const fits = (steps * GPU_BUDGET) / Math.max(performance.now() - start, 0.5);
    pace = Math.round(Math.max(1, Math.min(fits, pace * 2, 4000)));
  }
  return entry;
}

async function look(now) {
  if (front.on) return; // there is no brain to see there
  const { lab, camera } = session;
  const key = () => `${camera.picked} ${lab.epoch} ${lab.sim.step} ${lab.sim.live}`;
  if (now - seenTime < 90 || seenAt === key()) return;
  seenTime = now;
  const asking = key();
  const seen = await lab.inspect(camera.picked);
  // The challenge or the agent may have changed while the GPU answered.
  if (session.lab !== lab || asking !== key()) return;
  brainView.update(seen);
  seenAt = asking;
}

async function frame(now, elapsed) {
  while (jobs.length) await jobs.shift()();
  if (race.on) return race.frame(elapsed);
  if (!session) return;
  if (front.on) await race.prepare();
  stage.hurry = playing && (front.on ? front.lapse : session.goal !== null || speed === 'max');
  if (playing) {
    const { step } = session.lab.sim;
    const entry = await advance(elapsed);
    if (entry) {
      if (session.goal !== null && session.lab.generation >= session.goal) finishLesson();
      showProgress();
    }
    if (front.on && (entry || session.lab.sim.step !== step)) await front.after(entry);
  }
  await look(now);

  // At full speed the world is a time-lapse; there is no point in drawing every blur.
  const wait = !stage.hurry ? 0 : calm.matches ? 500 : 80;
  if (front.on && stage.hurry ? front.moment : now - drawnAt >= wait) {
    stage.draw();
    drawnAt = now;
    const { progress } = session.lab;
    $('progress').firstElementChild.style.width = `${progress * 100}%`;
    $('progress').setAttribute('aria-valuenow', Math.round(progress * 100));
  }
  if (video?.recorder?.state === 'recording') filmFrame(now);
  await device.queue.onSubmittedWorkDone();
}

async function run() {
  let last = performance.now();
  for (;;) {
    const now = await new Promise(requestAnimationFrame);
    if ($('lab').hidden) return;
    try {
      await frame(now, Math.min(now - last, 100));
    } catch (error) {
      return void failed(error);
    }
    last = now;
  }
}

// ── What is on screen ───────────────────────────────────────────────────────

const metricText = (v) => local(session.env.metric.format(v));

function chartData() {
  const { lab, env } = session;
  return {
    values: lab.history.map((h) => h.metric),
    top: env.metric.format(1).endsWith('%') ? 1 : null,
    format: metricText,
    title: pick(env.metric.label),
    first: t('first'),
    empty: t('chartEmpty'),
  };
}

function showChart() {
  const canvas = $('chart');
  if (!canvas.clientWidth) return; // on the front page
  const unit = Math.min(devicePixelRatio, 2);
  const [width, height] = [canvas.clientWidth * unit, canvas.clientHeight * unit];
  if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
  drawChart(canvas.getContext('2d'), { x: 0, y: 0, width, height, unit }, chartData());
}

/** Whatever changes when a generation ends or training starts or stops. */
function showProgress() {
  const { lab, env, goal, loaded, camera, scores } = session;
  const { history, generation } = lab;
  $('train').textContent = goal === null ? t('train', { n: LESSON }) : t('stop', { n: goal });
  $('play').textContent = t(playing ? 'pause' : 'play');
  $('step').disabled = playing;
  $('status').setAttribute('aria-live', goal === null && speed !== 'max' ? 'polite' : 'off');
  $('status').textContent = history.length
    ? t('statusLive', { g: count(generation), now: metricText(history.at(-1).metric), metric: pick(env.metric.label), first: metricText(history[0].metric) })
    : t(loaded ? 'statusLoaded' : 'statusStart');
  $('chart').setAttribute('aria-label', `${t('chart')}. ${$('status').textContent}`);
  $('mind-title').textContent = camera.picked ? t('mindOther', { i: count(camera.picked + 1) }) : t(generation ? 'mindBest' : loaded ? 'mindLoaded' : 'mindFirst');
  const ready = generation > 0 || !!loaded;
  for (const id of ['test', 'save-json', 'save-onnx']) $(id).disabled = !ready || (testing && id !== 'test');
  $('test').setAttribute('aria-disabled', testing); // not `disabled`, which would lose the keyboard focus
  $('test').textContent = t(testing ? 'testing' : 'test');
  const old = scores && scores.version !== versionOf(session);
  $('exam-note').textContent = !ready ? t('trainFirst') : !old ? t(loaded ? 'examNoteLoaded' : 'examNote') : scores.generation === generation ? t('examRewards') : t('examOld', { g: count(scores.generation) });
  if (!$('pending').hidden && !$('apply').hidden && generation) $('pending-text').textContent = t('pending', { n: count(generation) });
  showChart();
  front.show();
}

function showAll() {
  const { env, lab } = session;
  translatePage();
  $('language').lang = language === 'es' ? 'en' : 'es';
  choice($('challenges'), environments.map((e) => ({ value: e.id, label: pick(e.title) })), env.id, (id) => {
    asked++;
    if (id === session.env.id) return;
    const known = sessions.get(id);
    if (known) open(known);
    else build(environments.find((e) => e.id === id));
  });
  choice($('speed'), Object.keys(RATES).map((id) => ({ value: id, label: t(id) })), speed, setSpeed);
  $('blurb').textContent = `${t(session.loaded ? 'introLoaded' : 'intro', { n: count(lab.sim.n) })} ${pick(env.blurb)}`;
  $('mind-note').textContent = t('mindNote');
  $('file-message').textContent = '';
  if (video?.recorder?.state !== 'recording') $('record').textContent = t('record');
  stage.controls();
  showExperiment(session, (options) => rebuild(env, options && { ...options, rewards: lab.rewards }), showProgress);
  showResult($('result'), env, session.scores);
  showProgress();
}

// ── Actions ─────────────────────────────────────────────────────────────────

function setSpeed(id) {
  speed = id;
  session.goal = null;
  press($('speed'), id);
  showProgress();
}

function setPlaying(on) {
  playing = on;
  if (!on) session.goal = null;
  showProgress();
}

/** The lesson ends at a speed where the result can be watched. */
function finishLesson() {
  session.goal = null;
  if (speed === 'max') setSpeed('normal');
}

function toggleLesson() {
  if (session.goal !== null) finishLesson();
  else {
    session.goal = session.lab.generation + LESSON;
    playing = true;
  }
  showProgress();
}

async function test() {
  if (testing) return;
  testing = true;
  showProgress();
  const { env } = session;
  try {
    await betweenFrames(async () => {
      const tested = sessions.get(env.id); // by now it may be a new one
      const { lab } = tested;
      const about = { generation: lab.generation, version: versionOf(tested) }; // the rewards may move meanwhile
      const brain = await champion(tested);
      if (brain) tested.scores = { ...(await lab.evaluate(brain, { without: lab.options.sensors })), ...about };
    });
  } finally {
    testing = false;
    showProgress();
  }
  showResult($('result'), session.env, session.scores);
  $('result').scrollIntoView({ block: 'nearest' });
}

async function save(kind) {
  const { env } = session;
  const brain = await betweenFrames(async () => {
    const saved = sessions.get(env.id);
    const rewards = { ...saved.lab.rewards }; // the ones that choose it: they may move meanwhile
    const best = await champion(saved);
    return best && saved.lab.export(best, { rewards });
  });
  if (!brain) return;
  const name = `darwin-${env.id}-g${brain.meta.generations}.${kind}`;
  if (kind === 'json') download(JSON.stringify(brain), name, 'application/json');
  else download(toONNX(brain), name, 'application/octet-stream');
  $('file-message').textContent = t('saved', { f: name });
}

async function load(file) {
  if (!file) return;
  const [mine, before] = [++files, asked];
  const stale = () => mine !== files; // another file was chosen
  const late = () => stale() || before !== asked; // or something else was asked while it was being read
  let message;
  try {
    const text = await file.text().catch(() => { throw new FileError('fileUnread'); });
    if (late()) return;
    const { env, options, weights } = readBrain(text);
    if (!mayErase(env) || !(await build(env, options, weights, stale))) return;
    message = t('loaded');
  } catch (error) {
    if (!(error instanceof FileError)) throw error;
    if (late()) return;
    message = t(error.message, { env: error.env && pick(error.env.title) });
  }
  $('file-message').textContent = message;
}

async function toggleVideo() {
  if (video?.recorder?.state === 'recording') {
    const { env } = video;
    const blob = await video.stop();
    if (video.recorder.state !== 'recording') $('record').textContent = t('record'); // or there is already another one
    download(blob, `darwin-${env}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`, blob.type);
    return;
  }
  if (!Video.supported()) return void ($('status').textContent = t('noVideo'));
  video ??= new Video(device, navigator.gpu.getPreferredCanvasFormat());
  video.env = session.env.id; // the challenge on screen may be another one by the end
  video.start();
}

function filmFrame(now) {
  const { env, lab, renderer } = session;
  const { width, height } = video.world;
  video.frame(now, renderer, stage.view(width, height, 2.5), {
    title: pick(env.title),
    generation: t('generation', { g: count(lab.generation) }),
    chart: chartData(),
  });
  $('record').textContent = t('recording', { s: video.seconds });
  if (video.seconds >= VIDEO_LIMIT) toggleVideo();
}

// ── Front page and laboratory ───────────────────────────────────────────────

/** Goes where the address says. The training is the same on both sides, and so is each challenge's. */
function place() {
  if (!$('problem').hidden) return;
  const home = location.hash !== LAB;
  document.body.classList.toggle('front', home);
  if (home === front.on) return;
  if (home) {
    if (video?.recorder?.state === 'recording') toggleVideo(); // its button stays behind
    front.on = true;
    if (session) {
      const known = sessions.get(environments[0].id);
      const last = shown;
      known === session ? front.enter() : open(known);
      shown = last;
    }
  } else {
    race.close();
    front.leave();
    if (session) open(sessions.get(shown));
  }
}
/** Shows the challenge that the address brings, if there is one. */
function receive() {
  if (!location.hash.startsWith(RACE) || !$('problem').hidden) return false;
  race.open(location.hash.slice(RACE.length));
  return race.on;
}
addEventListener('hashchange', ({ oldURL }) => {
  place();
  scrollTo(0, 0);
  if (receive()) return;
  if (new URL(oldURL).hash.startsWith(RACE) && ![RACE, LAB].some((place) => location.hash.startsWith(place))) race.forget();
  // Whoever uses the keyboard goes on from the way back.
  $(front.on ? 'to-lab' : 'to-front').focus({ preventScroll: true });
});

// ── Start ───────────────────────────────────────────────────────────────────

function showProblem(kind) {
  race.close();
  $('lab').hidden = true;
  $('challenges').hidden = true;
  $('problem').hidden = false;
  document.body.classList.remove('front');
  $('to-front').hidden = true;
  // Whoever cannot run it here at least sees what it is and takes the link to another device.
  $('about').hidden = $('copy').hidden = kind !== 'noGpu';
  $('reload').classList.toggle('main', kind !== 'noGpu');
  const show = () => {
    translatePage();
    $('problem-title').textContent = t(`${kind}Title`);
    $('problem-text').textContent = t(kind);
  };
  show();
  redraw = show;
}
/** Something broke for good: says so, unless it was the loss of the device, which has its own message. */
async function failed(error) {
  // Losing the device breaks whatever is in progress, sometimes before the page hears about the loss.
  const lost = await Promise.race([device?.lost, new Promise((ok) => setTimeout(ok, 1000))]);
  if (!lost) {
    console.error(error);
    showProblem('failed');
  }
  return false;
}
function showLoading() {
  translatePage();
  $('status').textContent = t('loading');
  front.show();
}
let redraw = () => {
  race.show();
  if (!session) return showLoading();
  brainView.build(session.lab);
  seenAt = null;
  showAll();
};

$('language').onclick = () => {
  setLanguage(language === 'es' ? 'en' : 'es');
  redraw();
};
$('reload').onclick = () => location.reload();
$('copy').onclick = () =>
  navigator.clipboard.writeText(location.href).then(
    () => ($('copy').textContent = t('copied')),
    () => prompt(t('copy'), location.href), // some browsers inside other apps do not allow it
  );
$('train').onclick = toggleLesson;
$('play').onclick = $('front-play').onclick = () => setPlaying(!playing);
$('step').onclick = () => {
  const { env } = session; // by the time it runs, another one may be on screen
  betweenFrames(() => sessions.get(env.id).lab.tick(1)).then((entry) => entry && showProgress());
};
$('restart').onclick = () => {
  const { env } = session;
  if (!mayErase(env)) return;
  betweenFrames(async () => {
    const wiped = sessions.get(env.id);
    wiped.lab.restart();
    Object.assign(wiped, { goal: null, scores: null, champion: null, loaded: null });
    showAll();
  });
};
$('record').onclick = toggleVideo;
$('test').onclick = test;
$('save-json').onclick = () => save('json');
$('save-onnx').onclick = () => save('onnx');
$('load').onclick = () => $('file').click();
$('file').onchange = (e) => {
  load(e.target.files[0]);
  e.target.value = '';
};

async function start() {
  const adapter = await navigator.gpu?.requestAdapter().catch(() => null);
  device = await adapter?.requestDevice().catch(() => null);
  if (!device) return showProblem('noGpu');
  device.lost.then(() => showProblem('lost'));
  device.onuncapturederror = ({ error }) => failed(error); // running out of memory, for one, does not throw

  stage = new Stage({ current: () => session, onPick: () => (showProgress(), front.chosen()), onPause: () => setPlaying(!playing), rooms: () => front.rooms });
  stage.context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat() });
  race.begin(device, stage);
  new ResizeObserver(() => session && showChart()).observe($('chart'));
  build(environments[0]);
  await run();
}
addEventListener('unhandledrejection', (e) => {
  e.preventDefault(); // `failed` tells it, and to the person too
  failed(e.reason);
});
race = new Race({ current: () => session, play: () => setPlaying(true), changed: () => front.show() });
front = new Front({
  race,
  current: () => session,
  playing: () => playing,
  play: () => setPlaying(true),
  run: (steps) => betweenFrames(() => session.lab.tick(steps)).then(showProgress),
});
place();
receive();
showLoading();
start().catch(failed);
