import { Ledger, MICRO, cost, createWallet, format, sha256 } from './ait.js';
import { labName, mountConverge } from './converge.js';
import { mountChat } from './chat.js';

const $ = s => document.querySelector(s);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const usd = n => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });

let index;
try {
  const r = await fetch('index.json');
  if (!r.ok) throw new Error();
  index = await r.json();
} catch { $('#rate').textContent = "Today's index did not load. Reload the page to try again."; throw new Error('index.json did not load'); }

$('#rate').replaceChildren(el('b', { textContent: `1 AIT = ${usd(index.usd)}` }), ` on ${index.date}, from ${index.models.length} models`);
mountConverge($('#coin'), index);
mountChat(index);
$('#labs').append(...index.labs.map(l => el('tr', {}, el('td', { textContent: labName(l.lab) }), el('td', { textContent: l.models }), el('td', { textContent: usd(l.median) }), el('td', { textContent: (l.median / index.usd).toFixed(2) }))));

// ---- prices
const newest = index.labs.map(l => index.models.filter(m => m.lab === l.lab).sort((a, b) => b.created - a.created)[0]);
function showModels() {
  const tokens = id => Math.max(0, Math.floor(Number($(id).value) || 0)), i = tokens('#in'), o = tokens('#out');
  const words = $('#find').value.toLowerCase().split(/\s+/).filter(Boolean);
  const hits = words.length ? index.models.filter(m => words.every(w => (m.id + ' ' + m.name).toLowerCase().includes(w))) : newest;
  const rows = hits.map(m => ({ m, c: cost(i, o, m.in, m.out, index.usd) })).sort((a, b) => a.c - b.c), shown = rows.slice(0, 40);
  const log = c => Math.log10(Math.max(c, 1) / MICRO);
  const lo = Math.floor(log(shown[0]?.c ?? 1)), hi = Math.max(lo + 1, Math.ceil(log(shown.at(-1)?.c ?? 1))), at = v => (v - lo) / (hi - lo) * 100;
  const track = (...kids) => { const t = el('div', { className: 'track' }, ...kids); t.style.setProperty('--decade', 100 / (hi - lo) + '%'); return t; };
  const place = (e, v) => { e.style.left = at(v) + '%'; return e; };
  const ticks = Array.from({ length: hi - lo + 1 }, (_, k) => place(el('span', { textContent: Number((10 ** (lo + k)).toPrecision(1)).toLocaleString('en-US', { maximumFractionDigits: 6 }) }), lo + k));
  const row = (cls, ...kids) => el('div', { className: 'model ' + cls }, ...kids);
  $('#models').replaceChildren(...(shown.length ? [row('axis', el('div'), track(...ticks), el('div'))] : []), ...shown.map(({ m, c }) => {
    const dot = place(el('div', { className: 'dot' }), log(c)), t = at(log(c));
    dot.style.background = `color-mix(in oklab, #ffffff ${t}%, #59606c)`;
    return row('', el('div', {}, el('b', { textContent: m.name }), el('span', { textContent: labName(m.lab) })), track(dot),
      el('div', { className: 'num', textContent: (c / MICRO).toLocaleString('en-US', { minimumFractionDigits: 4, maximumFractionDigits: 4 }) + ' AIT' }));
  }));
  $('#count').textContent = !rows.length ? 'No model matches. Try a lab name such as mistral.' : `${shown.length} of ${words.length ? rows.length + ' matches' : index.models.length + ' models'}`;
}
for (const id of ['#in', '#out', '#find']) $(id).addEventListener('input', showModels);
showModels();

// ---- payment
const model = newest.find(m => m.lab === 'anthropic') ?? newest[0];
const LIMIT = { in: 6000, out: 4000 }, USED = { in: 5210, out: 1384 };
$('#holdtext').textContent = `You sign how much one request to ${model.name} may cost.`;
let ledger, issuer, you, gate, hold;
const says = { genesis: () => 'Supply created', transfer: b => `Transfer, ${format(b.amount)} AIT`, hold: b => `Hold, up to ${format(b.max)} AIT`, settle: b => `Settled, ${format(b.amount)} AIT for ${(b.in + b.out).toLocaleString('en-US')} tokens` };
function showBook(links = ledger.links, bad = -1) {
  $('#b-you').textContent = format(ledger.balance(you.address));
  $('#b-gate').textContent = format(ledger.balance(gate.address));
  $('#b-hold').textContent = format([...ledger.holds.values()].reduce((s, h) => s + h.max, 0));
  $('#entries').replaceChildren(...links.map(l => el('div', { className: 'entry' + (l.seq === bad ? ' bad' : '') }, el('div', {}, says[l.entry.body.type](l.entry.body)), el('code', { textContent: l.hash.slice(0, 40) }))));
}
const verdict = (ok, text) => { $('#verdict').className = ok ? 'ok' : 'no'; $('#verdict').textContent = text; };
const steps = [
  async () => {
    [issuer, you, gate] = await Promise.all([createWallet(), createWallet(), createWallet()]);
    ledger = await Ledger.create(issuer);
    await ledger.append(await issuer.sign({ type: 'transfer', from: issuer.address, to: you.address, amount: 5 * MICRO, nonce: 0 }));
  },
  async () => {
    hold = await ledger.append(await you.sign({ type: 'hold', from: you.address, gateway: gate.address, model: model.id, request: await sha256('demo request'),
      max: cost(LIMIT.in, LIMIT.out, model.in, model.out, index.usd), nonce: ledger.nonce(you.address), expires: Date.now() + 600_000 }));
  },
  async () => {
    await ledger.append(await gate.sign({ type: 'settle', hold: hold.id, ...USED, inUsd: model.in, outUsd: model.out, aitUsd: index.usd, index: index.date,
      amount: cost(USED.in, USED.out, model.in, model.out, index.usd) }));
  },
  async () => { await Ledger.replay(ledger.links); verdict(true, `All ${ledger.links.length} entries check out.`); },
  async () => {
    const copy = structuredClone(ledger.links), last = copy.at(-1);
    last.entry.body.amount = 1;
    try { await Ledger.replay(copy); } catch (e) { showBook(copy, last.seq); verdict(false, `Caught at ${e.message}.`); }
  },
];
const buttons = [...document.querySelectorAll('[data-step]')];
buttons.forEach((b, i) => b.addEventListener('click', async () => {
  b.disabled = true;
  try {
    await steps[i]();
    if (i < 4) showBook();
    if (i < 3) $('#verdict').textContent = '';
    if (i >= 3) b.disabled = false;
    if (i < 3) b.classList.remove('main');
    if (buttons[i + 1]) { buttons[i + 1].disabled = false; if (i < 3) buttons[i + 1].classList.add('main'); }
  } catch (e) {
    b.disabled = false;
    verdict(false, e.name === 'NotSupportedError' ? 'This browser cannot create Ed25519 keys. Update it and try again.' : e.message);
  }
}));
