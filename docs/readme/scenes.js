// The animated pictures of the README, drawn from docs/index.json. Preview: readme/scene.html?s=price&play
import { cost, format, blended } from '../ait.js';
import { drawCoin } from '../seal.js';
import { drawConverge, labName, layout } from '../converge.js';

const TAU = Math.PI * 2, WHITE = '#f1f3f7', MUTED = '#8f949e', SILVER = '#c9ced8', LINE = 'rgba(255,255,255,.14)', PANEL = '#141517';
const clamp = t => Math.min(1, Math.max(0, t)), seg = (p, a, b) => { const t = clamp((p - a) / (b - a)); return t * t * (3 - 2 * t); }, mix = (a, b, t) => a + (b - a) * t;
const text = (x, s, X, Y, font, fill = WHITE, align = 'left', alpha = 1) => { if (alpha <= 0) return; x.save(); x.globalAlpha *= alpha; x.font = font + ' Archivo'; x.textAlign = align; x.fillStyle = fill; x.fillText(s, X, Y); x.restore(); };
const wide = (x, s, X, Y, size, align = 'left', alpha = 1) => { x.save(); x.globalAlpha *= alpha; x.font = `550 ${size}px Archivo`; x.fontStretch = 'expanded'; x.letterSpacing = -size * .02 + 'px'; x.textAlign = align; x.fillStyle = WHITE; x.fillText(s, X, Y); x.restore(); };
/** Captions that cross-fade: [[start, end, text], ...] */
const captions = (x, list, p, draw) => { for (const [a, b, s] of list) if (p >= a && p < b) draw(s, Math.min(1, (p - a) / .025, (b - p) / .025)); };

export function banner(index) {
  const L = layout(index, 1280, 720, { cy: 292, size: 470, top: 26, bottom: 574, margin: 40 });
  return { size: [1280, 720], still: .3, draw(x, p) {
    drawConverge(x, index, L, p, { font: 19 });
    wide(x, 'AI Token', 640, 634, 62, 'center');
    text(x, `One currency for ${index.models.length} AI models`, 640, 678, '400 25px', '#a9aeb8', 'center');
  } };
}

export function price(index) {
  const W = 1280, X0 = 210, X1 = 1210, Y0 = 118, row = 27, lo = Math.log10(.01), hi = Math.log10(200), at = v => X0 + (X1 - X0) * (Math.log10(v) - lo) / (hi - lo);
  const labs = index.labs, bottom = Y0 + row * labs.length, axis = bottom + 74, ait = at(index.usd);
  const ys = new Map(labs.map((l, i) => [l.lab, Y0 + row * (i + .5)]));
  const dots = index.models.filter(m => ys.has(m.lab)).map(m => ({ x: at(blended(m.in, m.out)), y: ys.get(m.lab) }));
  return { size: [W, 724], still: .82, draw(x, p) {
    const out = 1 - seg(p, .955, 1), show = seg(p, 0, .13), med = seg(p, .24, .34), fall = seg(p, .46, .60), join = seg(p, .68, .78);
    x.globalAlpha = out;
    captions(x, [[0, .22, 'Every model has its own price.'], [.22, .44, 'Each lab counts once, with its median.'], [.44, .66, 'All medians drop onto one scale.'], [.66, 1.03, 'Their geometric mean is 1 AIT.']], p, (s, a) => wide(x, s, 40, 62, 34, 'left', a));
    text(x, 'US dollars per million tokens', X1, 62, '400 17px', MUTED, 'right');
    for (const v of [.01, .1, 1, 10, 100]) { x.strokeStyle = 'rgba(255,255,255,.07)'; x.lineWidth = 1; x.beginPath(); x.moveTo(at(v), Y0 - 12); x.lineTo(at(v), axis); x.stroke(); text(x, '$' + (v === .1 ? '0.10' : v), at(v), axis + 34, '400 16px', MUTED, 'center'); }
    x.strokeStyle = 'rgba(255,255,255,.35)'; x.lineWidth = 1.5; x.beginPath(); x.moveTo(X0, axis); x.lineTo(X1, axis); x.stroke();
    labs.forEach((l, i) => text(x, labName(l.lab), X0 - 26, ys.get(l.lab) + 6, '550 17px', WHITE, 'right', clamp(show * 2 - i / labs.length) * mix(1, .45, fall)));
    dots.forEach((d, i) => {
      const a = clamp(show * 2.2 - (d.x - X0) / (X1 - X0) * 1.1); if (!a) return;
      x.fillStyle = `rgba(201,206,216,${a * mix(.62, .15, med)})`; x.beginPath(); x.arc(d.x, d.y + (1 - a) * -14, 4.6, 0, TAU); x.fill();
    });
    if (med > 0) labs.forEach((l, i) => {
      const f = clamp(fall * 1.6 - i / labs.length * .6), e = f * f * (3 - 2 * f), X = at(l.median), Y = mix(ys.get(l.lab), axis, e), jx = mix(X, ait, join);
      if (fall > 0 && fall < 1) { x.strokeStyle = 'rgba(241,243,247,.25)'; x.lineWidth = 1; x.beginPath(); x.moveTo(X, ys.get(l.lab)); x.lineTo(X, Y); x.stroke(); }
      x.fillStyle = WHITE; x.globalAlpha = out * med * (1 - join * .75); x.beginPath(); x.arc(jx, Y, mix(8.5, 7, e), 0, TAU); x.fill(); x.globalAlpha = out;
    });
    if (join > 0) {
      const g = x.createLinearGradient(0, Y0, 0, axis); g.addColorStop(0, 'rgba(241,243,247,0)'); g.addColorStop(1, 'rgba(241,243,247,.9)');
      x.strokeStyle = g; x.lineWidth = 2; x.beginPath(); x.moveTo(ait, axis); x.lineTo(ait, mix(axis, 330, join)); x.stroke();
      x.globalAlpha = out * join; x.fillStyle = '#0b0b0c'; x.beginPath(); x.arc(ait, 250, 116, 0, TAU); x.fill();
      drawCoin(x, index, { x: ait, y: 250, size: mix(150, 220, join), p: p * 2 % 1, tilt: .2 });
      x.fillStyle = 'rgba(11,11,12,.86)'; x.fillRect(ait - 150, 374, 300, 62); wide(x, `1 AIT = $${index.usd.toFixed(4)}`, ait, 416, 32, 'center'); x.globalAlpha = out;
      x.fillStyle = WHITE; x.beginPath(); x.arc(ait, axis, 9 * join, 0, TAU); x.fill();
    }
    text(x, `${dots.length} models from the ${labs.length} labs in the index, ${index.date}`, 40, 700, '400 16px', MUTED);
  } };
}

export function anatomy(index) {
  const n = index.models.length, k = index.labs.length;
  const parts = [['centre', 'The unit', 'One AIT, one million average tokens'], ['bands', `${k} woven bands`, 'One per lab. Cheap labs inside, expensive outside'], ['names', `${k} names`, 'The labs that set the price today'], ['notches', `${n} notches`, 'One for every priced model'], ['base', 'The blank', 'Holds it all together']];
  return { size: [1280, 760], still: .5, draw(x, p) {
    const open = seg(p, .06, .28) - seg(p, .82, .98), cx = 400, spin = p * TAU / 4 * 0;
    for (let i = parts.length - 1; i >= 0; i--) {
      const [id, title, note] = parts[i], flat = mix(1, .40, open), y = mix(380, 130 + i * 125, open), S = mix(620, 560, open);
      x.save(); x.translate(cx, y); x.scale(1, flat); x.rotate(-.35 * open + spin);
      if (open > .02 && id !== 'base') { x.fillStyle = `rgba(150,165,200,${.045 * open})`; x.strokeStyle = `rgba(220,226,240,${.16 * open})`; x.lineWidth = 1.2; x.beginPath(); x.arc(0, 0, S / 2, 0, TAU); x.fill(); x.stroke(); }
      drawCoin(x, index, { x: 0, y: 0, size: S, p, tilt: 0, only: id }); x.restore();
      const a = seg(open, .55 + (i * .06), .75 + i * .06);
      if (a > 0) {
        x.globalAlpha = a; x.strokeStyle = 'rgba(241,243,247,.45)'; x.lineWidth = 1.2; x.beginPath(); x.moveTo(cx + S / 2 + 10, y); x.lineTo(cx + S / 2 + 10 + 60 * a, y); x.stroke(); x.globalAlpha = 1;
        wide(x, title, 770, y + 2, 29, 'left', a); text(x, note, 770, y + 32, '400 19px', '#a9aeb8', 'left', a);
      }
    }
    const shut = 1 - clamp(open * 4); wide(x, 'Read the coin', 770, 372, 44, 'left', shut); text(x, 'Every line on it is data.', 772, 412, '400 23px', '#a9aeb8', 'left', shut);
  } };
}

export function flow(index) {
  const m = index.models.filter(m => m.lab === 'anthropic').sort((a, b) => b.created - a.created)[0] ?? index.models[0], use = [5210, 1384];
  const max = cost(6000, 4000, m.in, m.out, index.usd), used = cost(...use, m.in, m.out, index.usd), P = [190, 640, 1090], Y = 190, wCard = 250, hCard = 176;
  return { size: [1280, 610], still: .72, draw(x, p) {
    const a = seg(p, .05, .20), call = seg(p, .27, .40), back = seg(p, .44, .57), split = seg(p, .63, .79), reset = p > .965;
    x.globalAlpha = 1 - seg(p, .955, .975) + seg(p, .975, 1);
    const L = P[0] + wCard / 2, R1 = P[1] - wCard / 2, L2 = P[1] + wCard / 2, R2 = P[2] - wCard / 2, mid = (L + R1) / 2;
    // threads between the cards
    for (const [s, e] of [[L, R1], [L2, R2]]) for (let i = -4; i <= 4; i++) { x.strokeStyle = `rgba(201,206,216,${.26 - Math.abs(i) * .045})`; x.lineWidth = 1; x.beginPath(); x.moveTo(s, Y + i * 3); x.bezierCurveTo(mix(s, e, .35), Y + i * 11, mix(s, e, .65), Y + i * 11, e, Y + i * 3); x.stroke(); }
    const rush = (from, to, t) => { if (t <= 0 || t >= 1) return; for (let i = -4; i <= 4; i++) for (let j = 0; j < 10; j++) { const u = t * 1.5 - .12 * Math.abs(i) - j * .022; if (u < 0 || u > 1) continue; const b = 4 * u * (1 - u) * .75; x.fillStyle = `rgba(244,247,255,${1 - j / 10})`; x.beginPath(); x.arc(mix(from, to, u), Y + i * 3 + i * 8 * b, 2.6 - j * .18, 0, TAU); x.fill(); } };
    rush(L2, R2, call); rush(R2, L2, back);
    const bal = reset ? 5e6 : 5e6 - (a > 0 ? max : 0) + (split >= 1 ? max - used : 0), busy = [a > 0 && a < 1 || split > 0 && split < 1, a >= 1 && split < 1, call > .85 && back < .25];
    const cards = [['You', format(bal), 'AIT'], ['Gateway', format(split >= 1 && !reset ? used : 0), 'AIT earned'], [m.name, back > 0 && !reset ? (use[0] + use[1]).toLocaleString('en-US') : '0', 'tokens used']];
    cards.forEach(([t, v, u], i) => {
      const X = P[i] - wCard / 2, T = Y - hCard / 2;
      if (busy[i]) { x.save(); x.shadowColor = 'rgba(200,214,245,.5)'; x.shadowBlur = 34; x.fillStyle = PANEL; x.beginPath(); x.roundRect(X, T, wCard, hCard, 10); x.fill(); x.restore(); }
      const g = x.createLinearGradient(0, T, 0, T + hCard); g.addColorStop(0, '#1d1f22'); g.addColorStop(1, '#121315'); x.fillStyle = g; x.strokeStyle = busy[i] ? '#dfe4ee' : LINE; x.lineWidth = 1.5; x.beginPath(); x.roundRect(X, T, wCard, hCard, 10); x.fill(); x.stroke();
      text(x, t, P[i], T + 42, '600 22px', WHITE, 'center'); wide(x, v, P[i], T + 104, 34, 'center'); text(x, u, P[i], T + 138, '400 18px', MUTED, 'center');
    });
    const coin = (X, s) => { x.fillStyle = '#0b0b0c'; x.beginPath(); x.arc(X, Y, s / 2 + 3, 0, TAU); x.fill(); drawCoin(x, index, { x: X, y: Y, size: s, p: p * 3 % 1, tilt: .5, only: 'token' }); };
    if (a > 0 && split < 1) {
      if (!split) { coin(mix(L, mid, a), 76); text(x, `${format(max)} AIT on hold`, mid, Y - 58, '550 18px', WHITE, 'center', seg(a, .7, 1)); }
      else { coin(mix(mid, L, split), 60); coin(mix(mid, R1, split), 44); const f = Math.min(1, split * 5, (1 - split) * 5); text(x, `${format(max - used)} back`, mid, Y - 58, '550 18px', WHITE, 'center', f); text(x, `${format(used)} paid`, mid, Y + 72, '550 18px', WHITE, 'center', f); }
    }
    captions(x, [[-.1, .24, 'You sign a hold: the most this request may cost.'], [.24, .60, 'The gateway calls the model and meters the tokens.'], [.60, .96, 'It settles the exact cost. The rest goes straight back.'], [.975, 1.1, 'You sign a hold: the most this request may cost.']], p, (s, q) => text(x, s, 640, 352, '400 26px', WHITE, 'center', q));
    // the ledger
    const E = [['Supply created', 'genesis', 1], ['Transfer', '5.00 AIT', 1], ['Hold', format(max) + ' AIT', reset ? 0 : seg(p, .19, .24)], ['Settled', format(used) + ' AIT', reset ? 0 : seg(p, .78, .83)]];
    text(x, 'Ledger', 65, 424, '550 18px', MUTED);
    E.forEach(([t, v, s], i) => {
      const X = 65 + i * 292, w = 274, T = 444; x.strokeStyle = LINE; x.lineWidth = 1.2; x.setLineDash([4, 5]); x.beginPath(); x.roundRect(X, T, w, 112, 8); x.stroke(); x.setLineDash([]);
      if (!s) return; x.save(); x.globalAlpha *= s; x.translate(0, (1 - s) * -16);
      x.fillStyle = '#17181b'; x.strokeStyle = i > 1 && s < 1 ? WHITE : 'rgba(255,255,255,.26)'; x.beginPath(); x.roundRect(X, T, w, 112, 8); x.fill(); x.stroke();
      text(x, t, X + 18, T + 34, '600 19px'); text(x, v, X + 18, T + 60, '400 17px', '#a9aeb8');
      for (let j = 0; j < 30; j++) { const v = Math.abs(Math.sin((i * 31 + j) * 12.9898) * 43758.5453) % 1; x.fillStyle = `rgba(201,206,216,${.15 + v * .75})`; x.fillRect(X + 18 + j * 8, T + 78, 6, 16); }
      if (i) { x.strokeStyle = WHITE; x.lineWidth = 2; x.beginPath(); x.moveTo(X - 18, T + 56); x.lineTo(X, T + 56); x.stroke(); x.fillStyle = WHITE; for (const q of [X - 18, X]) { x.beginPath(); x.arc(q, T + 56, 4, 0, TAU); x.fill(); } }
      x.restore();
    });
  } };
}
