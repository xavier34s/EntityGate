// Pay for one chat request with AIT.
//   npm run ask -- anthropic/claude-opus-5.6 "Explain hash chains in one sentence"
import { pathToFileURL } from 'node:url';
import { cost, createWallet, format, maxInput, sha256 } from '../docs/ait.js';

export async function connect(base, wallet) {
  const call = async (path, init) => {
    const r = await fetch(base + path, init), j = await r.json();
    if (!r.ok) throw new Error(j.error.message);
    return j;
  };
  const [gateway, { data: models }] = await Promise.all([call('/v1/gateway'), call('/v1/models')]);
  const account = () => call('/v1/accounts/' + wallet.address);
  return {
    account,
    faucet: () => call('/v1/faucet', { method: 'POST', body: JSON.stringify({ address: wallet.address }) }),
    async chat(request) {
      const m = models.find(x => x.id === request.model);
      if (!m) throw new Error('model is not in the index');
      const raw = JSON.stringify(request), { nonce } = await account();
      const hold = await wallet.sign({ type: 'hold', from: wallet.address, gateway: gateway.address, model: m.id, request: await sha256(raw),
        max: cost(maxInput(raw, request), request.max_tokens, m.in, m.out, gateway.aitUsd), nonce, expires: Date.now() + 600_000 });
      return call('/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json', 'x-ait-hold': btoa(JSON.stringify(hold)) }, body: raw });
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [model, prompt] = process.argv.slice(2);
  if (!prompt) { console.error('usage: npm run ask -- <model id> "<prompt>"'); process.exit(1); }
  const ait = await connect(process.env.AIT_GATEWAY ?? 'http://127.0.0.1:8787', await createWallet());
  await ait.faucet();
  const a = await ait.chat({ model, max_tokens: 300, messages: [{ role: 'user', content: prompt }] });
  console.log(a.choices[0].message.content);
  console.log(`\ncharged ${format(a.ait.charged)} AIT, ${format(a.ait.balance)} AIT left, receipt ${a.ait.receipt.hash.slice(0, 16)}`);
}
