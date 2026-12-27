// Static server for docs/ on http://127.0.0.1:8095
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('../docs', import.meta.url));
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.svg': 'image/svg+xml' };
createServer(async (q, r) => {
  let p = decodeURIComponent(new URL(q.url, 'http://x').pathname); if (p.endsWith('/')) p += 'index.html';
  try { const b = await readFile(join(root, normalize(p))); r.writeHead(200, { 'content-type': types[extname(p)] ?? 'application/octet-stream' }); r.end(b); }
  catch { r.writeHead(404); r.end('not found'); }
}).listen(Number(process.argv[2] ?? 8095), '127.0.0.1', function () { console.log(`http://127.0.0.1:${this.address().port}`); });
