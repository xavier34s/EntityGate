import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Ledger, MICRO, cost, createWallet, normalise, priceIndex } from '../docs/ait.js';

const index = JSON.parse(await readFile(new URL('../docs/index.json', import.meta.url), 'utf8'));
const lab = (name, price, n = 5) => Array.from({ length: n }, (_, i) => ({ id: `${name}/m${i}`, lab: name, in: price, out: price }));

test('index is the geometric mean of lab medians and ignores small labs', () => {
  const r = priceIndex([...lab('a', 1), ...lab('b', 4, 9), ...lab('tiny', 1000, 4)]);
  assert.equal(r.usd, 2);
  assert.deepEqual(r.labs.map(l => l.lab), ['b', 'a']);
});
test('catalog clean-up drops free, variable, alias and image entries', () => {
  const m = (id, p = '0.000001', out = ['text']) => ({ id, name: 'Lab: X', created: 1, pricing: { prompt: p, completion: p }, architecture: { output_modalities: out } });
  const r = normalise([m('a/x'), m('a/free', '0'), m('a/auto', '-1'), m('~a/latest'), m('a/x:free'), m('a/img', '1', ['image']), m('meta-llama/y')]);
  assert.deepEqual(r.map(x => [x.id, x.lab, x.in, x.name]), [['a/x', 'a', 1, 'X'], ['meta-llama/y', 'meta', 1, 'X']]);
});
test('published index follows from the published prices', () => {
  const r = priceIndex(index.models);
  assert.equal(r.usd, index.usd); assert.deepEqual(r.labs, index.labs);
});
test('one million average tokens cost one AIT', () => assert.equal(cost(750_000, 250_000, 2, 2, 2), MICRO));

async function setup() {
  const [issuer, alice, bob, gate] = await Promise.all([1, 2, 3, 4].map(createWallet));
  const l = await Ledger.create(issuer, 1000, 1);
  await l.append(await issuer.sign({ type: 'transfer', from: issuer.address, to: alice.address, amount: 500, nonce: 0 }), 2);
  const hold = (o = {}) => alice.sign({ type: 'hold', from: alice.address, gateway: gate.address, model: 'a/x', request: 'r', max: 100, nonce: 0, expires: 50, ...o });
  const settle = (id, o = {}) => ({ type: 'settle', hold: id, in: 30, out: 10, inUsd: 1, outUsd: 1, aitUsd: 1, amount: 40, index: 'x', ...o });
  return { l, issuer, alice, bob, gate, hold, settle };
}
test('hold, settle, change back, supply constant', async () => {
  const { l, alice, gate, bob, hold, settle } = await setup();
  const h = await l.append(await hold(), 3);
  assert.equal(l.balance(alice.address), 400); assert.equal(l.total(), 1000);
  await assert.rejects(async () => l.append(await bob.sign(settle(h.id)), 4), /named gateway/);
  await assert.rejects(async () => l.append(await gate.sign(settle(h.id, { amount: 41 })), 4), /does not follow/);
  await l.append(await gate.sign(settle(h.id)), 4);
  assert.equal(l.balance(alice.address), 460); assert.equal(l.balance(gate.address), 40); assert.equal(l.total(), 1000);
  await assert.rejects(async () => l.append(await gate.sign(settle(h.id)), 5), /no open hold/);
});
test('overspending, replays, foreign signatures and negative amounts are refused', async () => {
  const { l, alice, bob } = await setup();
  const t = o => ({ type: 'transfer', from: alice.address, to: bob.address, amount: 10, nonce: 0, ...o });
  await assert.rejects(async () => l.append(await alice.sign(t({ amount: 501 })), 3), /too low/);
  await assert.rejects(async () => l.append(await alice.sign(t({ amount: -5 })), 3), /positive/);
  await assert.rejects(async () => l.append(await bob.sign(t()), 3), /someone else/);
  const ok = await alice.sign(t());
  await assert.rejects(l.append({ ...ok, body: t({ amount: 11 }) }, 3), /signature/);
  await l.append(ok, 3);
  await assert.rejects(l.append(ok, 4), /nonce/);
});
test('expired holds can be released, open ones cannot', async () => {
  const { l, alice, hold } = await setup();
  const h = await l.append(await hold(), 3), r = await alice.sign({ type: 'release', hold: h.id });
  await assert.rejects(l.append(r, 50), /not expired/);
  await l.append(r, 51);
  assert.equal(l.balance(alice.address), 500);
});
test('replay accepts the export and finds a changed entry', async () => {
  const { l, hold } = await setup();
  await l.append(await hold(), 3);
  assert.equal((await Ledger.replay(l.links)).total(), 1000);
  const bad = structuredClone(l.links); bad[1].entry.body.amount = 499;
  await assert.rejects(Ledger.replay(bad), /entry 1: signature/);
  const moved = structuredClone(l.links); moved[1].ts = 3;
  await assert.rejects(Ledger.replay(moved), /entry 1: hash/);
});

test('random traffic never creates, loses or overdraws AIT', async () => {
  let seed = 20261226; const rnd = n => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor(seed / 2 ** 32 * n); };
  const w = await Promise.all([1, 2, 3, 4].map(createWallet)), SUPPLY = 100_000, l = await Ledger.create(w[0], SUPPLY, 0);
  let ts = 1, ok = 0, refused = 0; const ids = [];
  for (let i = 0; i < 600; i++) {
    ts += rnd(5);
    const a = w[rnd(4)], b = w[rnd(4)], amount = rnd(30_000) - 50, nonce = l.nonce(a.address) + (rnd(15) ? 0 : 1), hold = ids[ids.length - 1 - rnd(Math.min(4, ids.length || 1))] ?? 'none';
    const h = l.holds.get(hold), i1 = rnd(20_000), o1 = rnd(9_000), k = rnd(4);
    const body = k === 0 ? { type: 'transfer', from: a.address, to: b.address, amount, nonce }
      : k === 1 ? { type: 'hold', from: a.address, gateway: b.address, model: 'm', request: 'r', max: amount, nonce, expires: ts + rnd(40) }
      : k === 2 ? { type: 'settle', hold, in: i1, out: o1, inUsd: .3, outUsd: 1.7, aitUsd: .9, amount: Math.min(h?.max ?? 0, cost(i1, o1, .3, 1.7, .9)) + (rnd(12) ? 0 : 1) }
      : { type: 'release', hold };
    const signer = k === 2 && h && rnd(5) ? w.find(x => x.address === h.gateway) : k === 3 && h && rnd(5) ? w.find(x => x.address === h.from) : a;
    const before = JSON.stringify([[...l.balances], [...l.nonces], [...l.holds], l.links.length]);
    try { const link = await l.append(await signer.sign(body), ts); ok++; if (k === 1) ids.push(link.id); }
    catch { refused++; assert.equal(JSON.stringify([[...l.balances], [...l.nonces], [...l.holds], l.links.length]), before, 'a refused entry must change nothing'); }
    assert.equal(l.total(), SUPPLY); assert.ok([...l.balances.values()].every(x => x >= 0));
  }
  assert.ok(ok > 150 && refused > 50, `${ok} booked, ${refused} refused`);
  assert.deepEqual([...(await Ledger.replay(l.links)).balances], [...l.balances]);
});
