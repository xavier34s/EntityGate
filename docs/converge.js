// Every model of the labs in the index as one thread, running from its lab into the coin.
import { drawCoin } from './seal.js';
const TAU = Math.PI * 2;
export const NAMES = { openai: 'OpenAI', qwen: 'Qwen', google: 'Google', anthropic: 'Anthropic', meta: 'Meta', mistralai: 'Mistral AI', deepseek: 'DeepSeek', 'z-ai': 'Z.ai',
  'aion-labs': 'AionLabs', moonshotai: 'Moonshot AI', tencent: 'Tencent', 'x-ai': 'xAI', amazon: 'Amazon', cohere: 'Cohere', minimax: 'MiniMax', perplexity: 'Perplexity', nvidia: 'NVIDIA' };
export const labName = id => NAMES[id] ?? id;
const noise = i => { const s = Math.sin(i * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };

/** Geometry for one canvas size. Labs alternate left and right so both sides carry similar weight. */
export function layout(index, w, h, { cx = w / 2, cy = h / 2, size = Math.min(h * .72, w * .36), top = 34, bottom = h - 34, margin = 26 } = {}) {
  const R = size / 2, sides = [[], []];
  index.labs.forEach((l, i) => sides[(i + (i >> 1)) % 2].push(l));
  const threads = [], labels = [], gutter = w < 640 ? 76 : Math.min(150, w * .13);
  sides.forEach((labs, s) => {
    const dir = s ? 1 : -1, total = labs.reduce((n, l) => n + l.models, 0);
    let k = 0;
    labs.forEach((l, i) => {
      const y = top + (bottom - top) * (i + .5) / labs.length, x = s ? w - margin - gutter : margin + gutter;
      labels.push({ l, x: s ? w - margin : margin, y, align: s ? 'right' : 'left' });
      for (let j = 0; j < l.models; j++, k++) {
        const a = Math.PI / 2 * -1 + dir * (.10 + (Math.PI - .20) * (k + .5) / total);
        const ex = cx + Math.cos(a) * R, ey = cy + Math.sin(a) * R, off = (j - (l.models - 1) / 2) * Math.min(.9, 30 / l.models), d = Math.abs(cx - x) - R;
        threads.push({ p: [x, y + off, x - dir * d * .55, y + off * .4, cx + Math.cos(a) * (R + d * .42), cy + Math.sin(a) * (R + d * .30), ex, ey], id: threads.length, s });
      }
    });
  });
  return { w, h, cx, cy, size, threads, labels };
}
const at = ([a, b, c, d, e, f, g, i], t) => { const u = 1 - t, q = u * u * u, r = 3 * u * u * t, s = 3 * u * t * t, v = t * t * t; return [q * a + r * c + s * e + v * g, q * b + r * d + s * f + v * i]; };

/** p runs 0..1 and loops without a seam. */
export function drawConverge(ctx, index, L, p, { font = Math.max(13, Math.min(19, L.w / 66)) } = {}) {
  const { w, h, cx, cy, size, threads, labels } = L, R = size / 2;
  const glow = ctx.createRadialGradient(cx, cy, R * .8, cx, cy, Math.max(R * 1.1, Math.min(cy, h - cy)));
  glow.addColorStop(0, 'rgba(190,205,235,.20)'); glow.addColorStop(.45, 'rgba(150,165,200,.06)'); glow.addColorStop(1, 'rgba(150,165,200,0)');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, w, h);

  for (const s of [0, 1]) {
    const x0 = s ? w * .88 : w * .12, g = ctx.createLinearGradient(x0, 0, cx + (s ? R : -R), 0);
    g.addColorStop(0, 'rgba(200,208,222,.10)'); g.addColorStop(.6, 'rgba(200,208,222,.20)'); g.addColorStop(1, 'rgba(236,240,250,.55)');
    ctx.strokeStyle = g; ctx.lineWidth = .8; ctx.beginPath();
    for (const { p: q, s: side } of threads) if (side === s) { ctx.moveTo(q[0], q[1]); ctx.bezierCurveTo(q[2], q[3], q[4], q[5], q[6], q[7]); }
    ctx.stroke();
  }
  // light travelling along the threads
  ctx.lineCap = 'round';
  for (const { p: q, id } of threads) {
    const speed = 1 + (id * 7 % 2), t = (p * speed + noise(id)) % 1;
    const head = t * 1.25, n = 7, len = .085;
    for (let i = 0; i < n; i++) {
      const a = head - len * i / n, b = head - len * (i + 1) / n;
      if (a <= 0 || b >= 1) continue;
      const [x1, y1] = at(q, Math.min(1, a)), [x2, y2] = at(q, Math.max(0, b));
      ctx.strokeStyle = `rgba(244,247,255,${(1 - i / n) * .85})`; ctx.lineWidth = 1.9 - i * .18;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    if (head > 1) { ctx.fillStyle = `rgba(255,255,255,${(1.25 - head) * 3.2})`; ctx.beginPath(); ctx.arc(q[6], q[7], 2.1, 0, TAU); ctx.fill(); }
  }
  ctx.textBaseline = 'alphabetic';
  for (const { l, x, y, align } of labels) {
    ctx.textAlign = align;
    ctx.font = `600 ${font}px Archivo, sans-serif`; ctx.fillStyle = '#f1f3f7'; ctx.fillText(labName(l.lab), x, y + 1);
    ctx.font = `400 ${font * .74}px Archivo, sans-serif`; ctx.fillStyle = '#8f949e'; ctx.fillText(`${l.models} models`, x, y + font * .95 + 1);
  }
  drawCoin(ctx, index, { x: cx, y: cy, size, p, tilt: .16 });
}

export function mountConverge(canvas, index) {
  const ctx = canvas.getContext('2d'), still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let L, visible = true, last = 0, scale = 1;
  const fit = () => {
    scale = Math.min(devicePixelRatio || 1, 2);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    L = layout(index, w, h, w < 640 ? { size: w * .34, margin: 0 } : { size: Math.min(h * .84, w * .38), margin: 4 });
  };
  const draw = p => { ctx.setTransform(scale, 0, 0, scale, 0, 0); ctx.clearRect(0, 0, L.w, L.h); drawConverge(ctx, index, L, p, L.w < 640 ? { font: 11 } : {}); };
  const frame = t => { if (visible && t - last > 30) { last = t; draw(t / 14000 % 1); } requestAnimationFrame(frame); };
  new ResizeObserver(() => { fit(); draw(still ? .3 : performance.now() / 14000 % 1); }).observe(canvas);
  new IntersectionObserver(e => { visible = e[0].isIntersecting; }).observe(canvas);
  document.fonts.load('600 20px Archivo').finally(() => { fit(); still ? draw(.3) : requestAnimationFrame(frame); });
}
