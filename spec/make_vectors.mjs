// Writes spec/vectors.json: valid ledgers, and ledgers that are correctly signed and hashed but break one rule each.
// The keys are fixed test keys, so the output never changes unless the rules do.
import { writeFile } from 'node:fs/promises';
import { createPrivateKey } from 'node:crypto';
import { canon, loadWallet, sha256 } from '../docs/ait.js';

const wallet = n => loadWallet(createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), Buffer.alloc(32, n)]), format: 'der', type: 'pkcs8' }).export({ format: 'jwk' }));
const [issuer, alice, bob, gate] = await Promise.all([1, 2, 3, 4].map(wallet));

/** Links that are well-formed whatever they say: nothing here checks the rules. */
async function chain(steps) {
  const links = [];
  for (const [who, body, ts, edit] of steps) {
    const seq = links.length, prev = links.at(-1)?.hash ?? '0'.repeat(64), entry = await who.sign(body);
    edit?.(entry);
    links.push({ seq, prev, ts, id: await sha256(canon(entry.body)), hash: await sha256(canon({ seq, prev, ts, entry })), entry });
  }
  return links;
}
const genesis = [issuer, { type: 'genesis', supply: 1_000_000 }, 1];
const fund = [issuer, { type: 'transfer', from: issuer.address, to: alice.address, amount: 5000, nonce: 0 }, 2];
const holdBody = { type: 'hold', from: alice.address, gateway: gate.address, model: 'lab/größe', request: 'ab'.repeat(32), max: 900, nonce: 0, expires: 100 };
const hold = [alice, holdBody, 3], id = await sha256(canon(holdBody));
const settle = { type: 'settle', hold: id, in: 700, out: 90, inUsd: 0.15, outUsd: 2.5, aitUsd: 0.90140374, amount: 367, index: '2026-12-26' };
const pay = { type: 'transfer', from: alice.address, to: bob.address, amount: 10, nonce: 0 };
const base = [genesis, fund, hold], ledgers = [];
const add = async (name, fails, steps, edit) => { const links = await chain(steps); edit?.(links); ledgers.push({ name, fails, links }); };

await add('hold and settle', null, [...base, [gate, settle, 4]]);
await add('settle for zero after a failed call', null, [...base, [gate, { ...settle, in: 0, out: 0, amount: 0 }, 4]]);
await add('settle capped at the hold', null, [...base, [gate, { ...settle, in: 9_000_000, amount: 900 }, 4]]);
await add('very small price', null, [...base, [gate, { ...settle, inUsd: 1.5e-7, outUsd: 1e-7, amount: 1 }, 4]]);
await add('release after expiry', null, [...base, [alice, { type: 'release', hold: id }, 101]]);
await add('no genesis', 0, [fund]);
await add('second genesis', 1, [genesis, [issuer, { type: 'genesis', supply: 5 }, 2]]);
await add('time runs backwards', 2, [genesis, fund, [alice, pay, 1]]);
await add('amount changed after signing', 2, [genesis, fund, [alice, pay, 3, e => { e.body.amount = 11; }]]);
await add('spending from a foreign address', 2, [genesis, fund, [bob, pay, 3]]);
await add('more than the balance', 2, [genesis, fund, [alice, { ...pay, amount: 5001 }, 3]]);
await add('negative amount', 2, [genesis, fund, [alice, { ...pay, amount: -10 }, 3]]);
await add('fraction of a micro-AIT', 2, [genesis, fund, [alice, { ...pay, amount: 1.5 }, 3]]);
await add('skipped nonce', 2, [genesis, fund, [alice, { ...pay, nonce: 1 }, 3]]);
await add('same transfer twice', 3, [genesis, fund, [alice, pay, 3], [alice, pay, 4]]);
await add('bad address', 2, [genesis, fund, [alice, { ...pay, to: 'ait1xyz' }, 3]]);
await add('hold already expired', 2, [genesis, fund, [alice, { ...holdBody, expires: 3 }, 3]]);
await add('settle by someone else', 3, [...base, [bob, settle, 4]]);
await add('settle one unit too high', 3, [...base, [gate, { ...settle, amount: 368 }, 4]]);
await add('settle above the hold', 3, [...base, [gate, { ...settle, in: 9_000_000, amount: 901 }, 4]]);
await add('settle twice', 4, [...base, [gate, settle, 4], [gate, settle, 5]]);
await add('settle without a price', 3, [...base, [gate, { ...settle, inUsd: 0 }, 4]]);
await add('release before expiry', 3, [...base, [alice, { type: 'release', hold: id }, 100]]);
await add('release by someone else', 3, [...base, [bob, { type: 'release', hold: id }, 101]]);
await add('unknown entry type', 2, [genesis, fund, [alice, { type: 'mint', amount: 1 }, 3]]);
await add('hash changed', 1, [genesis, fund], l => { l[1].hash = l[1].hash.replace(/^./, c => c === '0' ? '1' : '0'); });
await add('link left out', 1, [genesis, fund, hold], l => { l.splice(1, 1); });

const numbers = [0, 1, 0.1, 2.5, 100, 0.90140374, 1e-6, 1.5e-7, 1e-7, 123456789.125, 1e21, 1.25e22, 9007199254740991, 0.000012].map(x => JSON.stringify(x));
await writeFile(new URL('vectors.json', import.meta.url), JSON.stringify({ numbers, ledgers }, null, 1) + '\n');
