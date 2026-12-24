// Budgets for the apps that use your gateway. The gateway must be running.
//   npm run budget -- add my-agent 5      create a budget of 5 AIT, or add 5 AIT to it
//   npm run budget -- list                what is left and which models it went to
//   npm run budget -- remove my-agent     the key stops working, the rest goes back
// Add --demo for the demo gateway.
import { readFile } from 'node:fs/promises';
import { format } from '../docs/ait.js';

const args = process.argv.slice(2).filter(a => a !== '--demo'), [command, name, amount] = args;
const base = process.env.AIT_GATEWAY ?? 'http://127.0.0.1:8787', dir = process.env.AIT_DATA ?? (args.length < process.argv.length - 2 ? 'data/demo' : 'data/live');
const quit = text => { console.error(text); process.exit(1); };
const call = async (method, path, body) => {
  let token; try { token = (await readFile(`${dir}/admin.token`, 'utf8')).trim(); } catch { quit(`No gateway has run with ${dir} yet. Start it first.`); }
  let r; try { r = await fetch(base + path, { method, headers: { authorization: 'Bearer ' + token }, body: body && JSON.stringify(body) }); } catch { quit(`No gateway answers on ${base}. Start it first.`); }
  const j = await r.json();
  return r.ok ? j : quit(j.error.message);
};

if (command === 'add' && name && Number(amount) > 0) {
  const b = await call('POST', '/v1/budgets', { name, ait: Number(amount) });
  console.log(`${b.name}: ${format(b.balance)} AIT`);
  if (b.key) console.log(`\nBase URL  ${base}/v1\nAPI key   ${b.key}\n\nThe key is shown only this once.`);
} else if (command === 'list') {
  const { data } = await call('GET', '/v1/budgets');
  if (!data.length) console.log('No budgets yet. Create one with: npm run budget -- add <name> <AIT>');
  for (const b of data) {
    console.log(`${b.name}: ${format(b.balance)} AIT left, ${format(b.spent)} spent in ${b.requests} requests${b.held ? `, ${format(b.held)} on hold` : ''}`);
    for (const [model, spent] of Object.entries(b.models).sort((x, y) => y[1] - x[1])) console.log(`  ${format(spent).padStart(12)}  ${model}`);
  }
} else if (command === 'remove' && name) {
  console.log(`${name} removed, ${format((await call('DELETE', '/v1/budgets/' + encodeURIComponent(name))).returned)} AIT returned`);
} else quit('usage: npm run budget -- add <name> <AIT> | list | remove <name>');
