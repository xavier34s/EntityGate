import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { request as httpRequest } from 'node:http';
import { appendFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Ledger, MICRO, cost, createWallet } from '../docs/ait.js';
import { createGateway, openRouter } from '../gateway/server.mjs';
import { connect } from '../gateway/client.mjs';

const index = JSON.parse(await readFile(new URL('../docs/index.json', import.meta.url), 'utf8'));
const m = index.models[0], ask = { model: m.id, max_tokens: 50, messages: [{ role: 'user', content: 'hi' }] };
const listen = async (t, server) => { await new Promise(r => server.listen(0, '127.0.0.1', r)); t.after(() => { server.closeAllConnections(); server.close(); }); return 'http://127.0.0.1:' + server.address().port; };
const sse = (...chunks) => chunks.map(c => `data: ${typeof c === 'string' ? c : JSON.stringify(c)}\n\n`).join('');
const word = content => ({ choices: [{ index: 0, delta: { content } }] }), usage = { choices: [], usage: { prompt_tokens: 7, completion_tokens: 20 } };
const PRICE = cost(7, 20, m.in, m.out, index.usd);

/** A gateway in front of a fake OpenRouter that really speaks HTTP. */
async function setup(t, answer, dir) {
  const seen = [];
  const up = await listen(t, createServer(async (q, r) => { let s = ''; for await (const c of q) s += c; seen.push({ key: q.headers.authorization, body: JSON.parse(s) }); await answer(r, seen.at(-1).body); }));
  const g = await createGateway({ index, upstream: openRouter('up-key', up), dir }), base = await listen(t, g.server);
  const admin = async (method, path, body, token = g.adminToken) => { const r = await fetch(base + path, { method, headers: { authorization: 'Bearer ' + token }, body: body && JSON.stringify(body) }); return { status: r.status, ...await r.json() }; };
  const chat = (key, body) => fetch(base + '/v1/chat/completions', { method: 'POST', headers: { authorization: 'Bearer ' + key }, body: JSON.stringify(body) });
  const only = async () => (await admin('GET', '/v1/budgets')).data[0];
  return { g, base, seen, admin, chat, only };
}
const json = (r, v, status = 200) => { r.writeHead(status, { 'content-type': 'application/json' }); r.end(JSON.stringify(v)); };
const whole = r => json(r, { choices: [{ index: 0, message: { role: 'assistant', content: 'yo' } }], usage: usage.usage });

test('signed holds: charges metered usage and nothing for failed calls', async t => {
  let fail = false;
  const { base } = await setup(t, r => fail ? json(r, {}, 500) : whole(r));
  const ait = await connect(base, await createWallet());
  await assert.rejects(ait.chat(ask), /balance too low/);
  await ait.faucet(); await assert.rejects(ait.faucet(), /already/);
  const a = await ait.chat(ask);
  assert.equal(a.ait.charged, PRICE);
  fail = true;
  await assert.rejects(ait.chat(ask), /nothing was charged/);
  assert.equal((await ait.account()).balance, 5 * MICRO - PRICE);
  fail = false;
  const many = await Promise.allSettled([1, 2, 3].map(() => ait.chat(ask)));   // same nonce: exactly one may pass
  assert.equal(many.filter(x => x.status === 'fulfilled').length, 1);
  await Ledger.replay(await (await fetch(base + '/v1/ledger')).json());
});

test('a budget key works like an API key and the upstream key stays inside', async t => {
  const { admin, chat, seen, only, g } = await setup(t, whole);
  const { key } = await admin('POST', '/v1/budgets', { name: 'app', ait: 1 });
  const r = await chat(key, { ...ask, max_tokens: undefined, max_completion_tokens: 30 });
  assert.equal(r.status, 200); assert.equal(r.headers.get('x-ait-charged'), (PRICE / MICRO).toFixed(6));
  assert.equal(seen[0].key, 'Bearer up-key'); assert.equal(seen[0].body.max_tokens, 30);
  assert.ok(!JSON.stringify([...r.headers, await r.json()]).includes('up-key'));
  const b = await only();
  assert.deepEqual([b.balance, b.spent, b.held, b.requests, b.models], [MICRO - PRICE, PRICE, 0, 1, { [m.id]: PRICE }]);
  assert.equal((await chat('ait-wrong', ask)).status, 401);
  assert.equal(g.ledger.total(), 1e9 * MICRO);
});

test('parallel requests cannot overrun a budget', async t => {
  let calls = 0;
  const { admin, chat, only } = await setup(t, async r => { calls++; await new Promise(f => setTimeout(f, 50)); whole(r); });
  const max = cost(JSON.stringify(ask).length, 50, m.in, m.out, index.usd);
  const { key } = await admin('POST', '/v1/budgets', { name: 'app', ait: 3 * max / MICRO });
  const status = (await Promise.all(Array.from({ length: 20 }, () => chat(key, ask)))).map(r => r.status);
  assert.equal(status.filter(s => s === 200).length, 3); assert.equal(status.filter(s => s === 402).length, 17); assert.equal(calls, 3);
  assert.equal((await only()).balance, 3 * max - 3 * PRICE);
});

test('streams chunks as they arrive and books the usage at the end', async t => {
  let finish; const gate = new Promise(r => { finish = r; });
  const { admin, chat, only, seen } = await setup(t, async r => { const a = sse(word('Grüße ')); r.writeHead(200); r.write(': wait\n\n'); const bytes = Buffer.from(a); r.write(bytes.subarray(0, a.indexOf('ü') + 1)); await new Promise(f => setTimeout(f, 20)); r.write(bytes.subarray(a.indexOf('ü') + 1)); await gate; r.end(sse(word('b'), usage, '[DONE]')); });
  const { key } = await admin('POST', '/v1/budgets', { name: 'app', ait: 1 });
  const r = await chat(key, { ...ask, stream: true }), reader = r.body.getReader(), dec = new TextDecoder();
  assert.match(dec.decode((await reader.read()).value), /Grüße/);              // arrives while the model is still writing
  assert.ok((await only()).held > 0); finish();
  let rest = ''; for (let x; !(x = await reader.read()).done;) rest += dec.decode(x.value);
  assert.match(rest, /: ait \{"charged"/); assert.match(rest, /data: \[DONE\]\n\n$/);
  assert.equal(seen[0].body.stream_options.include_usage, true);
  assert.deepEqual([(await only()).spent, (await only()).held], [PRICE, 0]);
});

test('streams that fail: refused is free, cut off books the hold, a client that leaves still pays', async t => {
  let mode = 'refused';
  const { admin, chat, only, g } = await setup(t, async r => {
    if (mode === 'refused') return json(r, {}, 429);
    r.writeHead(200); r.write(sse(word('a')));
    if (mode === 'cut') return setTimeout(() => r.destroy(), 20);
    setTimeout(() => r.end(sse(usage, '[DONE]')), 80);
  });
  const { key } = await admin('POST', '/v1/budgets', { name: 'app', ait: 1 }), req = { ...ask, stream: true };
  assert.equal((await chat(key, req)).status, 429); assert.equal((await only()).spent, 0);
  mode = 'cut'; assert.match(await (await chat(key, req)).text(), /"error"/);
  const cut = (await only()).spent; assert.equal(cut, cost(JSON.stringify(req).length, 50, m.in, m.out, index.usd));
  mode = 'leave'; await (await chat(key, req)).body.cancel();
  for (let i = 0; i < 50 && g.ledger.holds.size; i++) await new Promise(f => setTimeout(f, 20));
  assert.equal((await only()).spent, cut + PRICE);
});

test('tools pass through, options with unbounded cost do not', async t => {
  const { admin, chat, seen } = await setup(t, whole);
  const { key } = await admin('POST', '/v1/budgets', { name: 'app', ait: 5 });
  const tools = [{ type: 'function', function: { name: 'f', parameters: {} } }];
  const messages = [...ask.messages, { role: 'assistant', content: null, tool_calls: [{ id: '1', type: 'function', function: { name: 'f', arguments: '{}' } }] }, { role: 'tool', tool_call_id: '1', content: [{ type: 'text', text: 'ok' }] }];
  assert.equal((await chat(key, { ...ask, tools, messages })).status, 200); assert.deepEqual(seen[0].body.tools, tools); assert.deepEqual(seen[0].body.messages, messages);
  for (const bad of [{ n: 5 }, { models: ['x'] }, { plugins: [{ id: 'web' }] }, { service_tier: 'priority' }, { tools: [{ type: 'web_search' }] }, { max_tokens: 0 }, { messages: [] }, { messages: [null] },
    { messages: [{ role: 'user', content: [{ type: 'image_url', image_url: { url: 'x' } }] }] }]) assert.equal((await chat(key, { ...ask, ...bad })).status, 400, JSON.stringify(bad));
  assert.equal(seen.length, 1);
});

test('budgets need the admin token, and foreign hosts are turned away', async t => {
  const { admin, base } = await setup(t, whole);
  for (const [method, path] of [['GET', '/v1/budgets'], ['POST', '/v1/budgets'], ['DELETE', '/v1/budgets/app']]) assert.equal((await admin(method, path, undefined, 'x'.repeat(48))).status, 401);
  assert.equal((await admin('POST', '/v1/budgets', { name: '../x', ait: 1 })).status, 400); assert.equal((await admin('POST', '/v1/budgets', { name: 'x', ait: -1 })).status, 400);
  const status = await new Promise(f => httpRequest(base + '/v1/models', { headers: { host: 'evil.example' } }, r => { r.resume(); f(r.statusCode); }).end());
  assert.equal(status, 403);
});

test('budgets survive a restart and a crash in the middle of a write', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'ait-')); t.after(() => rm(dir, { recursive: true, force: true }));
  const a = await setup(t, whole, dir), { key } = await a.admin('POST', '/v1/budgets', { name: 'app', ait: 1 });
  await a.chat(key, ask);
  assert.ok(!(await readFile(join(dir, 'budgets.json'), 'utf8')).includes(key));
  await appendFile(join(dir, 'ledger.jsonl'), '{"seq":4,"pre');
  const b = await setup(t, whole, dir);
  assert.equal((await b.chat(key, ask)).status, 200); assert.equal((await b.only()).spent, 2 * PRICE);
  const c = await setup(t, whole, dir);                                         // the repaired file still replays
  assert.equal((await c.admin('DELETE', '/v1/budgets/app')).returned, MICRO - 2 * PRICE); assert.equal((await c.chat(key, ask)).status, 401);
});
