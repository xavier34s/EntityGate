// What the gateway adds to a request, and how fast a ledger is checked.   npm run bench
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ledger } from '../docs/ait.js';
import { createGateway, demo } from '../gateway/server.mjs';

const index = JSON.parse(await readFile(new URL('../docs/index.json', import.meta.url), 'utf8')), N = 1000;
const dir = await mkdtemp(join(tmpdir(), 'ait-bench-')), g = await createGateway({ index, upstream: demo, dir });
const body = JSON.stringify({ model: index.models[0].id, max_tokens: 50, messages: [{ role: 'user', content: 'hi' }] });
const plain = createServer(async (q, r) => { let s = ''; for await (const c of q) s += c; r.end(JSON.stringify(await demo.ask(JSON.parse(s)))); });
const listen = s => new Promise(r => s.listen(0, '127.0.0.1', () => r('http://127.0.0.1:' + s.address().port)));
const [direct, base] = [await listen(plain), await listen(g.server)];
const { key } = await (await fetch(base + '/v1/budgets', { method: 'POST', headers: { authorization: 'Bearer ' + g.adminToken }, body: '{"name":"bench","ait":1000}' })).json();
const run = async (url, n) => {
  const ms = [];
  for (let i = 0; i < n; i++) { const t = performance.now(), r = await fetch(url, { method: 'POST', headers: { authorization: 'Bearer ' + key }, body }); await r.text(); if (!r.ok) throw new Error('status ' + r.status); ms.push(performance.now() - t); }
  ms.sort((a, b) => a - b);
  return q => ms[Math.floor(q * (ms.length - 1))];
};
const [a, b] = [direct + '/', base + '/v1/chat/completions'];
await run(a, 200); await run(b, 200);                        // warm up
const p = await run(a, N), w = await run(b, N);
const t = performance.now(); await Ledger.replay(g.ledger.links); const s = (performance.now() - t) / 1000;
console.log(`${cpus()[0].model.trim()}, Node ${process.version}, ${N} requests one after another`);
console.log(`added per request   median ${(w(.5) - p(.5)).toFixed(2)} ms, 99th percentile ${(w(.99) - p(.99)).toFixed(2)} ms`);
console.log(`ledger replay       ${g.ledger.links.length} entries in ${s.toFixed(2)} s, ${Math.round(g.ledger.links.length / s)} per second`);
plain.closeAllConnections(); plain.close(); g.server.closeAllConnections(); g.server.close();
await rm(dir, { recursive: true, force: true });
