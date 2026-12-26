// Chat requests to OpenRouter with the caller's own key. Used by the site and by the gateway.
export const OPENROUTER = 'https://openrouter.ai/api/v1';
const WHY = { 401: 'OpenRouter did not accept this key', 402: 'the OpenRouter account has no credit left', 403: 'OpenRouter refused this request', 404: 'no provider offers this model right now', 429: 'too many requests, wait a moment' };
const fail = (message, status) => Object.assign(new Error(message), { status });

async function open(key, request, base, signal) {
  let r;
  try {
    r = await fetch(base + '/chat/completions', { method: 'POST', signal,
      headers: { authorization: 'Bearer ' + key, 'content-type': 'application/json' }, body: JSON.stringify(request) });
  } catch { throw fail(signal.aborted ? 'the model did not answer in time' : 'could not reach the model provider'); }
  if (r.ok) return r;
  const detail = r.status === 400 ? (await r.json().catch(() => ({}))).error?.message : '';
  throw fail(WHY[r.status] ?? `the model provider answered with error ${r.status}${detail ? ': ' + detail : ''}`, r.status);
}

/** One complete answer. */
export async function askOpenRouter(key, request, base = OPENROUTER) {
  const signal = AbortSignal.timeout(180_000), r = await open(key, request, base, signal);
  let answer;
  try { answer = await r.json(); } catch { throw fail(signal.aborted ? 'the model did not answer in time' : 'the answer was cut off'); }
  if (answer.error || !answer.choices?.length) throw fail('the model returned no answer');
  const { prompt_tokens: i, completion_tokens: o } = answer.usage ?? {};
  if (!Number.isSafeInteger(i) || !Number.isSafeInteger(o)) throw fail('the provider did not report the tokens used');
  return answer;
}

/** The answer as chunks while it is written. The last ones carry `usage`. Gives up after `idle` ms of silence. */
export async function* streamOpenRouter(key, request, base = OPENROUTER, idle = 120_000) {
  const stop = new AbortController(); let timer;
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), idle); };
  try {
    alive();
    const r = await open(key, { ...request, stream: true, stream_options: { ...request.stream_options, include_usage: true } }, base, stop.signal);
    const text = new TextDecoder(); let rest = '';
    for await (const bytes of r.body) {
      alive();
      const lines = (rest + text.decode(bytes, { stream: true })).split(/\r?\n/);
      rest = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;            // comments keep the connection open
        const data = line.slice(5).trim();
        if (data === '[DONE]') return;
        const chunk = JSON.parse(data);
        if (chunk.error) throw fail(chunk.error.message ?? 'the model stopped with an error');
        yield chunk;
      }
    }
    throw fail('the answer was cut off');
  } catch (e) { throw stop.signal.aborted ? fail('the model did not answer in time') : e; }
  finally { clearTimeout(timer); stop.abort(); }
}
