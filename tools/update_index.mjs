// Fetch the public model catalog and publish today's index: docs/index.json and docs/history.json.
import { readFile, writeFile } from 'node:fs/promises';
import { normalise, priceIndex } from '../docs/ait.js';

const SOURCE = 'https://openrouter.ai/api/v1/models';
const file = n => new URL('../docs/' + n, import.meta.url);
const read = async (n, d) => { try { return JSON.parse(await readFile(file(n), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return d; throw e; } };

const res = await fetch(SOURCE);
if (!res.ok) throw new Error(`catalog answered ${res.status}`);
const models = normalise((await res.json()).data);
const { usd, labs } = priceIndex(models);
const history = await read('history.json', []);
const date = new Date().toISOString().slice(0, 10);
const last = history.filter(h => h.date !== date).at(-1);

// A broken catalog must not become a price. Rerun with --force after checking the source by hand.
if (!process.argv.includes('--force')) {
  if (labs.length < 10) throw new Error(`only ${labs.length} labs in the basket`);
  if (last && Math.abs(usd / last.usd - 1) > 0.3) throw new Error(`index moved from ${last.usd} to ${usd}, not publishing`);
}
await writeFile(file('index.json'), JSON.stringify({ date, source: SOURCE, usd, labs, models }, null, 1) + '\n');
await writeFile(file('history.json'), JSON.stringify([...history.filter(h => h.date !== date), { date, usd, labs: labs.length, models: models.length }], null, 1) + '\n');
console.log(`${date}: 1 AIT = ${usd} USD, ${labs.length} labs, ${models.length} models`);
