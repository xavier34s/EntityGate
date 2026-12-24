// AIT gateway: an OpenAI-compatible endpoint on your own machine that keeps every app inside a budget in AIT.
//
//   npm run gateway         forwards to OpenRouter with your own key from .env
//   npm run gateway:demo    canned answers, no key, no network
//
// Two ways to pay for a request:
//   Authorization: Bearer ait-...   a budget key. The gateway holds the wallet and signs. Works with any OpenAI client.
//   x-ait-hold: <signed hold>       the caller keeps the wallet and signs each request itself.
//
// Test units only. State lives in data/ (gitignored): keys, budgets and the ledger.
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { appendFile, mkdir, readFile, rename, truncate, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { Ledger, MICRO, cost, createWallet, loadWallet, maxInput, sha256 } from '../docs/ait.js';
import { OPENROUTER, askOpenRouter, streamOpenRouter } from '../docs/openrouter.js';

const FAUCET = 5 * MICRO, MAX_BODY = 4_000_000, DEFAULT_LIMIT = 4096, HOLD_MS = 3_600_000;
const LOCAL = new Set(['127.0.0.1', 'localhost', '[::1]']);
// Options that change what a request costs beyond tokens times list price.
const UNMETERED = ['models', 'plugins', 'web_search_options', 'service_tier', 'modalities', 'audio', 'preset'];
class Refuse extends Error { constructor(status, message, code) { super(message); this.status = status; this.code = code; } }

/** Checks that tokens are the only thing this request can cost. */
function metered(req, prices) {
  const m = prices.get(req?.model);
  if (!m) throw new Refuse(404, 'model is not in the index', 'model_not_found');
  const odd = UNMETERED.find(k => req[k] != null && req[k] !== 'auto');
  if (odd || (req.n ?? 1) !== 1) throw new Refuse(400, `"${odd ?? 'n'}" is not supported, its cost cannot be bounded`);
  if (req.tools && !(Array.isArray(req.tools) && req.tools.every(t => t?.type === 'function'))) throw new Refuse(400, 'only function tools are supported');
  const plain = c => c == null || typeof c === 'string' || (Array.isArray(c) && c.every(p => p?.type === 'text'));
  if (!Array.isArray(req.messages) || !req.messages.length || !req.messages.every(x => x && plain(x.content))) throw new Refuse(400, 'messages must be text, images and files are not metered yet');
  if (!Number.isSafeInteger(req.max_tokens) || req.max_tokens < 1) throw new Refuse(400, 'set max_tokens to a whole number, it limits what the request can cost');
  return m;
}

const demoCall = req => req.tools?.length && req.messages.at(-1).role === 'user' ? [{ index: 0, id: 'call_demo', type: 'function', function: { name: req.tools[0].function.name, arguments: '{}' } }] : null;
const demoText = 'Demo answer from the AIT gateway. No model was called.';
const demoUsage = req => ({ prompt_tokens: Math.ceil(JSON.stringify(req.messages).length / 4), completion_tokens: 12, total_tokens: Math.ceil(JSON.stringify(req.messages).length / 4) + 12 });
export const demo = {
  async ask(req) {
    const tool_calls = demoCall(req)?.map(({ index, ...c }) => c);
    return { id: 'demo', object: 'chat.completion', created: 0, model: req.model, usage: demoUsage(req),
      choices: [{ index: 0, finish_reason: tool_calls ? 'tool_calls' : 'stop', message: { role: 'assistant', content: tool_calls ? null : demoText, ...(tool_calls && { tool_calls }) } }] };
  },
  async *stream(req) {
    const chunk = (delta, finish_reason = null) => ({ id: 'demo', object: 'chat.completion.chunk', created: 0, model: req.model, choices: [{ index: 0, delta, finish_reason }] });
    const tool_calls = demoCall(req);
    if (tool_calls) yield chunk({ role: 'assistant', tool_calls });
    else for (const w of demoText.split(/(?<= )/)) yield chunk({ role: 'assistant', content: w });
    yield chunk({}, tool_calls ? 'tool_calls' : 'stop');
    yield { ...chunk({}), choices: [], usage: demoUsage(req) };
  },
};
export const openRouter = (key, base = OPENROUTER) => ({ ask: r => askOpenRouter(key, r, base), stream: r => streamOpenRouter(key, r, base) });

/** `upstream` has ask(request) for a whole answer and stream(request) for chunks. Without `dir` nothing is written to disk. */
export async function createGateway({ index, upstream, dir }) {
  const key = async name => {
    if (!dir) return createWallet();
    try { return await loadWallet(JSON.parse(await readFile(`${dir}/${name}.key`, 'utf8'))); }
    catch (e) { if (e.code !== 'ENOENT') throw e; }
    const w = await createWallet();
    await writeFile(`${dir}/${name}.key`, JSON.stringify(w.jwk), { mode: 0o600 });
    return w;
  };
  if (dir) await mkdir(dir, { recursive: true });
  const issuer = await key('issuer'), operator = await key('operator');
  let saved = [];
  if (dir) try {
    const file = await readFile(`${dir}/ledger.jsonl`), end = file.lastIndexOf(10) + 1;
    if (end < file.length) await truncate(`${dir}/ledger.jsonl`, end);          // a crash cut the last line short
    saved = file.subarray(0, end).toString('utf8').split('\n').filter(Boolean).map(l => JSON.parse(l));
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const ledger = saved.length ? await Ledger.replay(saved) : await Ledger.create(issuer);
  const save = link => dir && appendFile(`${dir}/ledger.jsonl`, JSON.stringify(link) + '\n');
  if (!saved.length) await save(ledger.links[0]);

  // One writer at a time, so the file has the same order as the ledger.
  let chain = Promise.resolve(), broken = false;
  const book = make => {
    const run = chain.then(async () => {
      if (broken) throw new Refuse(503, 'the ledger file could not be written, restart the gateway');
      let link;
      try { link = await ledger.append(typeof make === 'function' ? await make() : make); }
      catch (e) { throw e instanceof Refuse ? e : new Refuse(402, e.message); }
      try { await save(link); } catch (e) { broken = true; throw e; }
      return link;
    });
    chain = run.catch(() => {});
    return run;
  };
  const prices = new Map(index.models.map(m => [m.id, m]));

  const micro = x => (x / MICRO).toFixed(6);

  // ---------------------------------------------------------------- one paid request

  /** Calls the model for an open hold, answers the client and books what was used. */
  async function serve(req, m, held, r) {
    const { from, max } = held.entry.body;
    const settle = usage => book(() => operator.sign({ type: 'settle', hold: held.id, amount: Math.min(max, cost(usage.in, usage.out, m.in, m.out, index.usd)),
      ...usage, inUsd: m.in, outUsd: m.out, aitUsd: index.usd, index: index.date }));
    const used = u => {
      const usage = { in: u?.prompt_tokens, out: u?.completion_tokens };
      if (!Number.isSafeInteger(usage.in) || !Number.isSafeInteger(usage.out)) throw new Error('the provider did not report the tokens used');
      return usage;
    };
    const note = receipt => ({ charged: receipt.entry.body.amount, balance: ledger.balance(from), receipt });
    const refund = async e => { await settle({ in: 0, out: 0 }); throw new Refuse(e.status === 429 || e.status === 400 ? e.status : 502, e.message + ', nothing was charged'); };

    if (!req.stream) {
      let answer, usage;
      try { answer = await upstream.ask(req); usage = used(answer.usage); } catch (e) { return refund(e); }
      const ait = note(await settle(usage));
      r.writeHead(200, { 'content-type': 'application/json', 'x-ait-charged': micro(ait.charged), 'x-ait-balance': micro(ait.balance) });
      return r.end(JSON.stringify({ ...answer, ait }));
    }

    // Wait for the first chunk, so a refused request still gets a proper error status.
    const chunks = upstream.stream(req)[Symbol.asyncIterator]();
    let next, last, error;
    try { next = await chunks.next(); if (next.done) throw new Error('the model returned no answer'); } catch (e) { return refund(e); }
    const write = text => { if (!r.destroyed) r.write(text); };
    r.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
    // If the client leaves, the model keeps writing and billing. Read to the end to book the real usage.
    try {
      for (; !next.done; next = await chunks.next()) { if (next.value.usage) last = next.value.usage; write(`data: ${JSON.stringify(next.value)}\n\n`); }
    } catch (e) { error = e; }
    // Text arrived but no usage: nobody knows the cost, so book the whole hold rather than too little.
    let usage; try { usage = used(last); } catch { usage = { in: maxInput(JSON.stringify(req), req), out: req.max_tokens }; }
    const ait = note(await settle(usage));
    if (error) write(`data: ${JSON.stringify({ error: { message: error.message, type: 'upstream_error' } })}\n\n`);
    write(`: ait ${JSON.stringify({ charged: ait.charged, balance: ait.balance, receipt: ait.receipt.hash })}\n\ndata: [DONE]\n\n`);
    r.end();
  }

  async function payWithHold(raw, header, r) {
    const req = JSON.parse(raw);
    let hold; try { hold = JSON.parse(Buffer.from(header, 'base64').toString('utf8')); } catch { throw new Refuse(402, 'the x-ait-hold header is not a signed hold'); }
    const m = metered(req, prices), b = hold?.body;
    if (b?.type !== 'hold' || b.gateway !== operator.address) throw new Refuse(402, 'the hold is not for this gateway');
    if (b.model !== req.model || b.request !== await sha256(raw)) throw new Refuse(402, 'the hold is for a different request');
    const worst = cost(maxInput(raw, req), req.max_tokens, m.in, m.out, index.usd);
    if (b.max < worst) throw new Refuse(402, `hold at least ${worst} micro-AIT for this request`);
    if (b.expires < Date.now() + 200_000) throw new Refuse(402, 'the hold must stay valid for at least 200 seconds');
    return serve(req, m, await book(hold), r);
  }

  // ---------------------------------------------------------------- budgets

  const adminToken = await (async () => {
    if (dir) try { return (await readFile(`${dir}/admin.token`, 'utf8')).trim(); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    const t = randomBytes(24).toString('hex');
    if (dir) await writeFile(`${dir}/admin.token`, t, { mode: 0o600 });
    return t;
  })();
  const budgets = new Map();                                 // name -> { name, keyHash, wallet }
  if (dir) try { for (const b of JSON.parse(await readFile(`${dir}/budgets.json`, 'utf8'))) budgets.set(b.name, { ...b, wallet: await loadWallet(b.jwk) }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  const saveBudgets = async () => {
    if (!dir) return;
    await writeFile(`${dir}/budgets.new`, JSON.stringify([...budgets.values()].map(({ name, keyHash, wallet }) => ({ name, keyHash, jwk: wallet.jwk }))), { mode: 0o600 });
    await rename(`${dir}/budgets.new`, `${dir}/budgets.json`);
  };
  const openHolds = address => [...ledger.holds].filter(([, h]) => h.from === address);
  const admin = q => {
    const a = Buffer.from(q.headers.authorization ?? ''), b = Buffer.from('Bearer ' + adminToken);
    if (a.length !== b.length || !timingSafeEqual(a, b)) throw new Refuse(401, 'this needs the admin token of the gateway');
  };

  async function addBudget(raw) {
    const { name, ait } = JSON.parse(raw), amount = Math.round(ait * MICRO);
    if (typeof name !== 'string' || !/^[\w.-]{1,40}$/.test(name)) throw new Refuse(400, 'a name has 1 to 40 letters, digits, dots, dashes or underscores');
    if (!Number.isSafeInteger(amount) || amount < 1) throw new Refuse(400, 'the amount must be above zero');
    let key, b = budgets.get(name);
    if (!b) {
      key = 'ait-' + randomBytes(24).toString('hex');
      b = { name, keyHash: await sha256(key), wallet: await createWallet() };
      if (budgets.has(name)) throw new Refuse(409, 'this budget is being created right now');
      budgets.set(name, b);
      await saveBudgets();
    }
    await book(() => issuer.sign({ type: 'transfer', from: issuer.address, to: b.wallet.address, amount, nonce: ledger.nonce(issuer.address) }));
    return { name, balance: ledger.balance(b.wallet.address), ...(key && { key }) };
  }
  function listBudgets() {
    const rows = new Map([...budgets.values()].map(b => [b.wallet.address, { name: b.name, address: b.wallet.address, balance: ledger.balance(b.wallet.address), held: 0, spent: 0, requests: 0, models: {} }]));
    const holds = new Map();
    for (const { id, entry: { body } } of ledger.links) {
      if (body.type === 'hold') { holds.set(id, body); continue; }
      const h = body.type === 'settle' && holds.get(body.hold), row = h && rows.get(h.from);
      if (!row) continue;
      row.spent += body.amount; row.requests++; row.models[h.model] = (row.models[h.model] ?? 0) + body.amount;
    }
    for (const h of ledger.holds.values()) if (rows.has(h.from)) rows.get(h.from).held += h.max;
    return { data: [...rows.values()] };
  }
  async function removeBudget(name) {
    const b = budgets.get(name);
    if (!b) throw new Refuse(404, 'no budget with this name');
    if (openHolds(b.wallet.address).some(([, h]) => h.expires >= Date.now())) throw new Refuse(409, 'a request of this budget is still running');
    await releaseExpired(b.wallet);
    const rest = ledger.balance(b.wallet.address);
    budgets.delete(name);                                    // the key stops working before the money moves
    await saveBudgets();
    if (rest) await book(() => b.wallet.sign({ type: 'transfer', from: b.wallet.address, to: issuer.address, amount: rest, nonce: ledger.nonce(b.wallet.address) }));
    return { name, returned: rest };
  }
  /** Holds whose request died with an earlier gateway process. */
  async function releaseExpired(wallet) {
    for (const [id, h] of openHolds(wallet.address)) if (h.expires < Date.now()) await book(() => wallet.sign({ type: 'release', hold: id }));
  }

  async function payWithBudget(raw, key, r) {
    const hash = await sha256(key), b = [...budgets.values()].find(x => x.keyHash === hash);
    if (!b) throw new Refuse(401, 'unknown budget key, create one with: npm run budget -- add <name> <AIT>', 'invalid_api_key');
    const { max_completion_tokens, ...req } = JSON.parse(raw);
    req.max_tokens ??= max_completion_tokens ?? DEFAULT_LIMIT;
    const m = metered(req, prices), sent = JSON.stringify(req), max = cost(maxInput(sent, req), req.max_tokens, m.in, m.out, index.usd);
    await releaseExpired(b.wallet);
    const request = await sha256(sent);
    const held = await book(() => {
      const left = ledger.balance(b.wallet.address);
      if (left < max) throw new Refuse(402, `budget "${b.name}" has ${micro(left)} AIT left, this request could cost up to ${micro(max)}`, 'insufficient_quota');
      return b.wallet.sign({ type: 'hold', from: b.wallet.address, gateway: operator.address, model: m.id, request, max, nonce: ledger.nonce(b.wallet.address), expires: Date.now() + HOLD_MS });
    });
    return serve(req, m, held, r);
  }

  const fed = new Set(ledger.links.filter(l => l.entry.body.type === 'transfer').map(l => l.entry.body.to));
  async function faucet(raw) {
    let to; try { to = JSON.parse(raw).address; } catch { throw new Refuse(400, 'body is not JSON'); }
    if (fed.has(to)) throw new Refuse(429, 'this address already has its test AIT');
    fed.add(to);
    try { return await book(() => issuer.sign({ type: 'transfer', from: issuer.address, to, amount: FAUCET, nonce: ledger.nonce(issuer.address) })); }
    catch (e) { fed.delete(to); throw e; }
  }

  const server = createServer(async (q, r) => {
    const send = (s, v) => { r.writeHead(s, { 'content-type': 'application/json' }); r.end(JSON.stringify(v)); };
    try {
      // A web page can point its own domain at 127.0.0.1. Such requests carry that domain here.
      if (!LOCAL.has((q.headers.host ?? '').replace(/:\d+$/, ''))) throw new Refuse(403, 'this gateway only answers on localhost');
      const path = new URL(q.url, 'http://x').pathname;
      const parts = []; let size = 0;
      for await (const c of q) { if ((size += c.length) > MAX_BODY) throw new Refuse(413, 'request is too large'); parts.push(c); }
      const raw = Buffer.concat(parts).toString('utf8'), route = q.method + ' ' + path;
      if (route === 'GET /v1/gateway') return send(200, { address: operator.address, date: index.date, aitUsd: index.usd });
      if (route === 'GET /v1/models') return send(200, { object: 'list', data: index.models.map(m => ({ object: 'model', owned_by: m.lab, ...m })) });
      if (route === 'GET /v1/ledger') return send(200, ledger.links);
      if (route === 'POST /v1/faucet' && !q.headers.origin) return send(200, await faucet(raw));
      if (route === 'POST /v1/entries') return send(200, await book(JSON.parse(raw)));
      if (route === 'POST /v1/chat/completions') {
        const key = q.headers.authorization?.match(/^Bearer (ait-\w+)$/)?.[1];
        if (key) return await payWithBudget(raw, key, r);
        if (q.headers['x-ait-hold']) return await payWithHold(raw, q.headers['x-ait-hold'], r);
        throw new Refuse(401, 'send a budget key as the API key, or a signed hold in the x-ait-hold header', 'invalid_api_key');
      }
      const name = path.match(/^\/v1\/budgets(?:\/([\w.-]+))?$/);
      if (name) {
        admin(q);
        if (route === 'GET /v1/budgets') return send(200, listBudgets());
        if (route === 'POST /v1/budgets') return send(200, await addBudget(raw));
        if (q.method === 'DELETE' && name[1]) return send(200, await removeBudget(name[1]));
      }
      const a = path.match(/^\/v1\/accounts\/(ait1[0-9a-f]{40})$/);
      if (a && q.method === 'GET') return send(200, { balance: ledger.balance(a[1]), nonce: ledger.nonce(a[1]) });
      throw new Refuse(404, 'no such route');
    } catch (e) {
      const known = e instanceof Refuse || e instanceof SyntaxError;
      if (!known) console.error(e);
      if (r.headersSent) return r.end();
      send(known ? e.status ?? 400 : 500, { error: { message: known ? e.message : 'internal error', type: 'ait_error', code: e.code ?? null } });
    }
  });
  return { server, ledger, operator, adminToken };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const isDemo = process.argv.includes('--demo'), key = process.env.AIT_UPSTREAM_KEY, port = Number(process.env.PORT ?? 8787);
  if (!isDemo && !key) { console.error('No key found. Copy .env.example to .env and put in your key from https://openrouter.ai/keys, or try npm run gateway:demo.'); process.exit(1); }
  const index = JSON.parse(await readFile(new URL('../docs/index.json', import.meta.url), 'utf8'));
  const { server, operator } = await createGateway({ index, upstream: isDemo ? demo : openRouter(key, process.env.AIT_UPSTREAM), dir: process.env.AIT_DATA ?? (isDemo ? 'data/demo' : 'data/live') });
  server.listen(port, '127.0.0.1', () => console.log(`AIT gateway ${operator.address}${isDemo ? ' (demo answers)' : ''}\nOpenAI-compatible base URL: http://127.0.0.1:${port}/v1`));
}
