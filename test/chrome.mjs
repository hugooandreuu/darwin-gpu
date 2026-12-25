// Finds, launches, talks to (over DevTools) and closes a headless Chrome with WebGPU.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

export function findChrome() {
  const candidates = [
    process.env.CHROME,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
  ];
  const chrome = candidates.find((c) => c && fs.existsSync(c));
  if (!chrome) throw new Error('Chrome not found: set CHROME to its path');
  return chrome;
}

function exitError(exited, stderr) {
  const why = exited.error ? exited.error.message : `code ${exited.code}${exited.signal ? `, signal ${exited.signal}` : ''}`;
  const detail = stderr.trim() ? `\n${stderr.trim()}` : '';
  return new Error(`Chrome closed before finishing (${why})${detail}`);
}

/** Starts headless Chrome with its own temp profile. Calls onExit if it closes before close() is called. */
export function startChrome({ prefix = 'darwin-', url = 'about:blank', args = [], onExit } = {}) {
  const chrome = findChrome();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const flags = ['--headless=new', '--no-first-run', `--user-data-dir=${profile}`, '--enable-unsafe-webgpu', '--force_high_performance_gpu', ...args, url];
  const child = spawn(chrome, flags, { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  let exited = null;
  let closing = false;
  child.stderr.on('data', (d) => { stderr = (stderr + d).slice(-2000); });
  child.on('error', (error) => {
    exited = { error };
    if (!closing) onExit?.(exitError(exited, stderr));
  });
  child.on('exit', (code, signal) => {
    exited = { code, signal };
    if (!closing) onExit?.(exitError(exited, stderr));
  });
  const checkAlive = () => {
    if (exited) throw exitError(exited, stderr);
  };
  const close = async () => {
    closing = true;
    child.kill();
    await sleep(1000);
    try { fs.rmSync(profile, { recursive: true, force: true }); } catch {}
  };
  return { child, profile, checkAlive, close };
}

/** Starts Chrome with a DevTools WebSocket connection. Fails clearly if Chrome closes at startup. */
export async function openDevTools({ prefix = 'darwin-ui-', args = [], onEvent } = {}) {
  const browser = startChrome({ prefix, args: ['--remote-debugging-port=0', ...args] });
  try {
    const portFile = path.join(browser.profile, 'DevToolsActivePort');
    const deadline = Date.now() + 30_000;
    while (!fs.existsSync(portFile)) {
      browser.checkAlive();
      if (Date.now() >= deadline) throw new Error('Chrome did not write DevToolsActivePort within 30 s');
      await sleep(100);
    }
    await sleep(200);
    browser.checkAlive();
    const port = fs.readFileSync(portFile, 'utf8').split('\n')[0].trim();
    const [target] = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((x) => x.type === 'page');
    const socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((ok, fail) => {
      socket.onopen = ok;
      socket.onerror = (e) => fail(new Error(`DevTools socket error: ${e.message ?? e}`));
    });

    let id = 0;
    const waiting = new Map();
    const send = (method, params = {}) =>
      new Promise((ok, fail) => {
        waiting.set(++id, (m) => (m.error ? fail(new Error(`${method}: ${m.error.message}`)) : ok(m.result)));
        socket.send(JSON.stringify({ id, method, params }));
      });
    socket.onmessage = ({ data }) => {
      const m = JSON.parse(data);
      if (m.id) return waiting.get(m.id)(m);
      onEvent?.(m, send);
    };
    const close = async () => {
      try { socket.close(); } catch {}
      await browser.close();
    };
    return { send, close };
  } catch (err) {
    await browser.close();
    throw err;
  }
}
