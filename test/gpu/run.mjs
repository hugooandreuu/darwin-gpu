// Runs test/gpu/page.html in a real browser and prints what it reports.
//   npm run test:gpu [-- "query string"]      CHROME=/path/to/chrome to choose the browser
import { serve } from '../../scripts/serve.mjs';
import { startChrome } from '../chrome.mjs';

let browser;
let done = false;
const finish = async (code) => {
  if (done) return;
  done = true;
  await browser?.close();
  process.exit(code);
};
const server = await serve(0, (url, body) => {
  if (url !== '/result') return;
  const r = JSON.parse(body);
  console.log(JSON.stringify(r, null, 1));
  finish(r.failed?.length || r.error ? 1 : 0);
});
const query = process.argv[2] ? `?${process.argv[2]}` : '';
browser = startChrome({
  prefix: 'darwin-gpu-',
  url: `http://127.0.0.1:${server.address().port}/test/gpu/page.html${query}`,
  onExit: (err) => { console.error(err.message); finish(1); },
});
setTimeout(() => { console.log('Timed out'); finish(1); }, 240_000);
