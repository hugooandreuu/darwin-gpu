// Static server for development, without dependencies: npm start [-- port]
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.woff2': 'font/woff2' };

export function serve(port = 0, onPost) {
  const server = http.createServer(async (req, res) => {
    if (req.method === 'POST' && onPost) {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      res.end();
      return onPost(req.url, Buffer.concat(chunks));
    }
    try {
      const name = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      const file = path.join(ROOT, name.endsWith('/') ? `${name}index.html` : name);
      if (!file.startsWith(ROOT + path.sep)) throw new Error('outside');
      const body = await readFile(file);
      res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' }).end(body);
    } catch {
      res.writeHead(404).end('Not found');
    }
  });
  return new Promise((ok) => server.listen(port, '127.0.0.1', () => ok(server)));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const server = await serve(+process.argv[2] || 5173);
  console.log(`http://localhost:${server.address().port}`);
}
