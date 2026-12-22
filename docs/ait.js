// AIT core: the price index, wallets and the ledger. No dependencies.
// The same file runs in the browser (docs/) and in Node (gateway/, tools/, tests/).

export const MICRO = 1_000_000;              // 1 AIT = 1,000,000 micro-AIT
export const NETWORK = 'ait-testnet-1';
export const MIN_MODELS = 5;                 // a lab joins the basket with this many priced models
const ALIAS = { 'meta-llama': 'meta' };      // one lab, two prefixes in the catalog

// ---------------------------------------------------------------- index

/** Price of a typical job: three input tokens for every output token. USD per 1M tokens. */
export const blended = (inUsd, outUsd) => (3 * inUsd + outUsd) / 4;

const median = xs => {
  const s = [...xs].sort((a, b) => a - b), m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round = x => Number(x.toPrecision(8));

/** Turn the raw OpenRouter catalog into priced text models. Free, variable-price and alias entries are dropped. */
export function normalise(catalog) {
  const out = [];
  for (const m of catalog) {
    const i = Number(m.pricing?.prompt), o = Number(m.pricing?.completion);
    if (!(i > 0) || !(o > 0) || m.id.startsWith('~') || m.id.startsWith('openrouter/') || m.id.includes(':')) continue;
    if (!m.architecture?.output_modalities?.includes('text')) continue;
    const prefix = m.id.split('/')[0];
    out.push({ id: m.id, name: m.name.replace(/^[^:]+:\s*/, ''), lab: ALIAS[prefix] ?? prefix,
      in: round(i * 1e6), out: round(o * 1e6), created: m.created });
  }
  return out.sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** 1 AIT in USD: the geometric mean over all basket labs of each lab's median blended price. */
export function priceIndex(models) {
  const byLab = new Map();
  for (const m of models) byLab.set(m.lab, [...(byLab.get(m.lab) ?? []), blended(m.in, m.out)]);
  const labs = [...byLab].filter(([, p]) => p.length >= MIN_MODELS)
    .map(([lab, p]) => ({ lab, models: p.length, median: round(median(p)) }))
    .sort((a, b) => b.models - a.models || (a.lab < b.lab ? -1 : 1));
  if (!labs.length) throw new Error('no lab has enough priced models');
  const usd = Math.exp(labs.reduce((s, l) => s + Math.log(l.median), 0) / labs.length);
  return { usd: round(usd), labs };
}

/** What a request costs, in micro-AIT. inUsd and outUsd are USD per 1M tokens. Always rounds up. */
export const cost = (inTok, outTok, inUsd, outUsd, aitUsd) =>
  Math.ceil((inTok * inUsd + outTok * outUsd) / aitUsd - 1e-9);

/**
 * The most prompt tokens a request can be billed for. A token is at least one byte, so the size of the body is a
 * safe bound. With tools, providers add instructions of their own, hence the allowance.
 */
export const maxInput = (raw, request) => enc.encode(raw).length + (request.tools?.length ? 1024 : 0);

export const format = micro => (micro / MICRO).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 });

// ---------------------------------------------------------------- keys and hashes

const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const unhex = s => {
  if (typeof s !== 'string' || !/^([0-9a-f]{2})+$/.test(s)) throw new Error('bad hex');
  return Uint8Array.from(s.match(/../g), b => parseInt(b, 16));
};
/** JSON with sorted keys, so everyone hashes and signs the same bytes. */
export const canon = v => Array.isArray(v) ? `[${v.map(canon).join(',')}]`
  : v && typeof v === 'object' ? `{${Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + canon(v[k])).join(',')}}`
  : JSON.stringify(v);
export const sha256 = async text => hex(await crypto.subtle.digest('SHA-256', enc.encode(text)));
export const addressOf = async pub => 'ait1' + (await sha256('address:' + pub)).slice(0, 40);
const signingBytes = body => enc.encode(NETWORK + '\n' + canon(body));

export async function createWallet() {
  const k = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify']);
  return loadWallet(await crypto.subtle.exportKey('jwk', k.privateKey));
}
export async function loadWallet(jwk) {
  const key = await crypto.subtle.importKey('jwk', jwk, 'Ed25519', true, ['sign']);
  const pub = hex(Uint8Array.from(atob(jwk.x.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)));
  return { address: await addressOf(pub), pub, jwk,
    sign: async body => ({ body, pub, sig: hex(await crypto.subtle.sign('Ed25519', key, signingBytes(body))) }) };
}
export async function checkSignature({ body, pub, sig }) {
  const key = await crypto.subtle.importKey('raw', unhex(pub), 'Ed25519', false, ['verify']);
  if (!await crypto.subtle.verify('Ed25519', key, unhex(sig), signingBytes(body))) throw new Error('signature does not match');
  return addressOf(pub);
}

// ---------------------------------------------------------------- ledger

const need = (ok, why) => { if (!ok) throw new Error(why); };
const whole = n => Number.isSafeInteger(n) && n >= 0;
const isAddress = a => typeof a === 'string' && /^ait1[0-9a-f]{40}$/.test(a);

/**
 * A hash-linked list of signed entries.
 *   genesis   creates the whole supply once
 *   transfer  moves AIT between addresses
 *   hold      the payer sets aside up to `max` for one request to one model
 *   settle    the gateway books the metered cost, the rest goes back to the payer
 *   release   the payer takes back an expired hold
 */
export class Ledger {
  constructor() { this.links = []; this.balances = new Map(); this.nonces = new Map(); this.holds = new Map(); this.queue = Promise.resolve(); }

  static async create(issuer, supply = 1_000_000_000 * MICRO, ts = Date.now()) {
    const l = new Ledger();
    await l.append(await issuer.sign({ type: 'genesis', supply }), ts);
    return l;
  }
  /** Rebuild from exported links. Throws at the first entry that breaks a rule. */
  static async replay(links) {
    const l = new Ledger();
    for (const [at, link] of links.entries()) {
      let made;
      try { made = await l.append(link.entry, link.ts); }
      catch (e) { throw new Error(`entry ${at}: ${e.message}`); }
      need(made.hash === link.hash && made.prev === link.prev && made.seq === link.seq && made.id === link.id, `entry ${at}: hash does not match`);
    }
    return l;
  }

  balance(a) { return this.balances.get(a) ?? 0; }
  nonce(a) { return this.nonces.get(a) ?? 0; }
  /** Everything in balances plus everything on hold. Constant after genesis. */
  total() { return [...this.balances.values()].reduce((s, x) => s + x, 0) + [...this.holds.values()].reduce((s, h) => s + h.max, 0); }

  /** Entries are applied one at a time, also when callers do not wait for each other. */
  append(entry, ts = Date.now()) {
    const run = this.queue.then(() => this.#append(entry, ts));
    this.queue = run.catch(() => {});
    return run;
  }
  async #append(entry, ts) {
    const last = this.links.at(-1), seq = this.links.length, prev = last?.hash ?? '0'.repeat(64);
    need(whole(ts) && ts >= (last?.ts ?? 0), 'time runs backwards');
    const signer = await checkSignature(entry);
    const id = await sha256(canon(entry.body));
    const hash = await sha256(canon({ seq, prev, ts, entry }));
    this.#apply(entry.body, signer, id, seq, ts);
    const link = { seq, prev, ts, id, hash, entry };
    this.links.push(link);
    return link;
  }
  #apply(b, signer, id, seq, ts) {
    const add = (a, n) => this.balances.set(a, this.balance(a) + n);
    const spend = n => {
      need(b.from === signer, 'signed by someone else');
      need(b.nonce === this.nonce(signer), `expected nonce ${this.nonce(signer)}`);
      need(whole(n) && n > 0, 'amount must be a positive whole number of micro-AIT');
      need(this.balance(signer) >= n, 'balance too low');
      this.nonces.set(signer, b.nonce + 1);
      add(signer, -n);
    };
    need((seq === 0) === (b.type === 'genesis'), 'genesis must be the first entry, and only the first');
    if (b.type === 'genesis') {
      need(whole(b.supply) && b.supply > 0, 'bad supply');
      add(signer, b.supply);
    } else if (b.type === 'transfer') {
      need(isAddress(b.to), 'bad address');
      spend(b.amount);
      add(b.to, b.amount);
    } else if (b.type === 'hold') {
      need(isAddress(b.gateway), 'bad gateway address');
      need(typeof b.model === 'string' && typeof b.request === 'string', 'a hold names its model and request');
      need(whole(b.expires) && b.expires > ts, 'hold already expired');
      spend(b.max);
      this.holds.set(id, { ...b });
    } else if (b.type === 'settle') {
      const h = this.holds.get(b.hold);
      need(h, 'no open hold with this id');
      need(h.gateway === signer, 'only the named gateway can settle');
      need(whole(b.in) && whole(b.out) && [b.inUsd, b.outUsd, b.aitUsd].every(x => Number.isFinite(x) && x > 0), 'bad usage');
      need(b.amount === Math.min(h.max, cost(b.in, b.out, b.inUsd, b.outUsd, b.aitUsd)), 'amount does not follow from usage and price');
      this.holds.delete(b.hold);
      add(signer, b.amount);
      add(h.from, h.max - b.amount);
    } else if (b.type === 'release') {
      const h = this.holds.get(b.hold);
      need(h && h.from === signer, 'no open hold of yours with this id');
      need(ts > h.expires, 'hold has not expired yet');
      this.holds.delete(b.hold);
      add(signer, h.max);
    } else need(false, 'unknown entry type');
  }
}
