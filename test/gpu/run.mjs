// Runs test/gpu/page.html in a real browser and prints what it reports: one browser per challenge, all at once.
//   npm run test:gpu [-- "query string"]      CHROME=/path/to/chrome to choose the browser
// They share the graphics card: to measure times, run one alone, such as "env=drone".
import { serve } from '../../scripts/serve.mjs';
import { environments } from '../../src/envs/index.js';
import { startChrome } from '../chrome.mjs';

const queries = process.argv[2] ? [process.argv[2]] : environments.map((env) => `env=${env.id}`);
const browsers = [];
let left = queries.length;
let failed = false;
const finish = async (code) => {
  await Promise.all(browsers.splice(0).map((b) => b.close()));
  process.exit(code);
};
const server = await serve(0, (url, body) => {
  const r = JSON.parse(body);
  console.log(JSON.stringify(r, null, 1));
  failed ||= r.failed.length > 0 || !!r.error;
  if (!--left) finish(failed ? 1 : 0);
});
for (const query of queries)
  browsers.push(startChrome({
    prefix: 'darwin-gpu-',
    url: `http://127.0.0.1:${server.address().port}/test/gpu/page.html?${query}`,
    onExit: (err) => { console.error(err.message); finish(1); },
  }));
setTimeout(() => { console.log('Timed out'); finish(1); }, 240_000);
