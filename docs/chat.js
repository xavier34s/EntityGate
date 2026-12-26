// Chat with any model in the index on the visitor's own OpenRouter key, inside an AIT budget.
// The key lives in the input field only: it is never stored, and goes to openrouter.ai and nowhere else.
import { Ledger, MICRO, cost, createWallet, format, maxInput, sha256 } from './ait.js';
import { labName } from './converge.js';
import { askOpenRouter } from './openrouter.js';

export function mountChat(index) {
  const $ = s => document.querySelector('#chat-' + s);
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
  const usd = micro => { const v = micro / MICRO * index.usd; return v > 0 && v < .0001 ? 'under $0.0001' : '$' + v.toFixed(4); }, models = new Map(index.models.map(m => [m.id, m]));
  const labs = [...new Set([...index.labs.map(l => l.lab), ...index.models.map(m => m.lab)])];
  $('model').append(...labs.map(lab => el('optgroup', { label: labName(lab) }, ...index.models.filter(m => m.lab === lab).sort((a, b) => b.created - a.created).map(m => el('option', { value: m.id, textContent: m.name })))));
  $('model').value = index.models.filter(m => m.lab === 'deepseek').sort((a, b) => b.created - a.created)[0]?.id ?? index.models[0].id;

  let ledger, issuer, you, meter, talk = [];
  const show = () => { $('left').textContent = `${format(ledger.balance(you.address))} AIT left, ${format(ledger.balance(meter.address))} AIT spent`; };
  async function open() {                                   // the budget becomes a real ledger in this tab
    const budget = Math.round(Number($('budget').value) * MICRO);
    if (!(budget > 0)) throw new Error('Set a budget above zero.');
    const wallets = await Promise.all([createWallet(), createWallet(), createWallet()]);
    [issuer, you, meter] = wallets;
    ledger = await Ledger.create(issuer, budget);
    await ledger.append(await issuer.sign({ type: 'transfer', from: issuer.address, to: you.address, amount: budget, nonce: 0 }));
    $('budget').disabled = true;
  }
  const say = (who, text, note, bad) => {
    $('empty')?.remove();
    const box = el('div', { className: 'msg' + (bad ? ' bad' : '') }, el('b', { textContent: who }), el('p', { textContent: text }));
    if (note) box.append(el('span', { className: 'num', textContent: note }));
    $('log').append(box); $('log').scrollTop = $('log').scrollHeight;
    return box;
  };

  $('form').addEventListener('submit', async ev => {
    ev.preventDefault();
    const key = $('key').value.trim(), prompt = $('prompt').value.trim(), m = models.get($('model').value), limit = Math.floor(Number($('max').value));
    if (!key) { $('key').focus(); return say('AIT', 'Enter your OpenRouter key first.', '', true); }
    if (!prompt) return $('prompt').focus();
    $('send').disabled = true;
    let hold, wait;
    try {
      if (!(limit > 0)) throw new Error('Set the answer limit to at least 1 token.');
      if (!ledger) await open();
      const request = { model: m.id, max_tokens: limit, messages: [...talk, { role: 'user', content: prompt }] }, raw = JSON.stringify(request);
      const max = cost(maxInput(raw, request), limit, m.in, m.out, index.usd);
      if (max > ledger.balance(you.address)) throw new Error(`This could cost up to ${format(max)} AIT, more than your budget has left. Lower the answer limit, pick a cheaper model or start over with a new budget.`);
      hold = await ledger.append(await you.sign({ type: 'hold', from: you.address, gateway: meter.address, model: m.id, request: await sha256(raw), max, nonce: ledger.nonce(you.address), expires: Date.now() + 600_000 }));
      say('You', prompt); $('prompt').value = '';
      wait = say(m.name, 'Waiting for the answer', `up to ${format(max)} AIT on hold`);
      let answer, failed;
      try { answer = await askOpenRouter(key, request); } catch (e) { failed = e; }
      const used = failed ? { in: 0, out: 0 } : { in: answer.usage.prompt_tokens, out: answer.usage.completion_tokens };
      const amount = Math.min(max, cost(used.in, used.out, m.in, m.out, index.usd));
      await ledger.append(await meter.sign({ type: 'settle', hold: hold.id, amount, ...used, inUsd: m.in, outUsd: m.out, aitUsd: index.usd, index: index.date }));
      wait.remove();
      if (failed) { $('prompt').value = prompt; say('AIT', `No answer: ${failed.message}. Nothing was taken from your budget.`, '', true); }
      else {
        const text = answer.choices[0].message?.content || 'The model used up the answer limit before it wrote anything. Raise the limit and ask again.';
        talk = [...request.messages, { role: 'assistant', content: text }];
        say(m.name, text, `${format(amount)} AIT (${usd(amount)}) for ${(used.in + used.out).toLocaleString('en-US')} tokens`);
      }
    } catch (e) { say('AIT', e.name === 'NotSupportedError' ? 'This browser cannot create Ed25519 keys. Update it and try again.' : e.message, '', true); }
    finally { if (ledger) show(); $('send').disabled = false; }
  });
  $('prompt').addEventListener('keydown', e => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); $('form').requestSubmit(); } });
  $('reset').addEventListener('click', () => { if ($('send').disabled) return; ledger = null; talk = []; $('budget').disabled = false; $('log').replaceChildren(); $('left').textContent = 'New budget starts with your next message.'; });
}
