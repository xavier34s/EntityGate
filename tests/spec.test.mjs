import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Ledger, canon } from '../docs/ait.js';

const { numbers, ledgers } = JSON.parse(await readFile(new URL('../spec/vectors.json', import.meta.url), 'utf8'));
test('canonical numbers', () => { for (const n of numbers) assert.equal(canon(JSON.parse(n)), n); });
for (const { name, fails, links } of ledgers) test(`vector: ${name}`, async () => {
  if (fails === null) await Ledger.replay(links);
  else await assert.rejects(Ledger.replay(links), new RegExp(`^Error: entry ${fails}: `));
});
