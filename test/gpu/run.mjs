// Runs test/gpu/page.html in a real browser and prints what it reports.
//   npm run test:gpu [-- "query string"]      CHROME=/path/to/chrome to choose the browser
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { serve } from '../../scripts/serve.mjs';
import { removeProfile } from './profile.mjs';

const candidates = [
  process.env.CHROME,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];
const chrome = candidates.find((c) => c && fs.existsSync(c));
if (!chrome) throw new Error('Chrome not found: set CHROME to its path');

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'darwin-gpu-'));
let child;
let limit;
let finished = false;
const finish = async (code) => {
  if (finished) return; // the first result counts, even if time runs out while it cleans
  finished = true;
  clearTimeout(limit);
  await removeProfile(child, profile);
  process.exit(code);
};
const server = await serve(0, (url, body) => {
  if (url !== '/result') return;
  const r = JSON.parse(body);
  console.log(JSON.stringify(r, null, 1));
  finish(r.failed?.length || r.error ? 1 : 0);
});
const query = process.argv[2] ? `?${process.argv[2]}` : '';
child = spawn(chrome, ['--headless=new', '--no-first-run', `--user-data-dir=${profile}`, '--enable-unsafe-webgpu', '--force_high_performance_gpu', `http://127.0.0.1:${server.address().port}/test/gpu/page.html${query}`], { stdio: 'ignore' });
limit = setTimeout(() => { console.log('Timed out'); finish(1); }, 240_000);
