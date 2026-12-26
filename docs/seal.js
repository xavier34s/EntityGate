// The AIT coin, engraved from the index itself:
//   one woven band per basket lab (radius = its price rank, depth = its price, lobes = its model count)
//   one notch on the edge per priced model, the lab names as the inscription.
const TAU = Math.PI * 2;
const DARK = [120, 126, 136], LIGHT = [244, 246, 250], MID = [168, 174, 184];
const mix = (a, b, t) => a.map((x, i) => x + (b[i] - x) * t);
/** Silver that catches the light depending on the angle. */
function ink(t, alpha = 1) {
  t = (1 - Math.cos(t)) / 2;
  const c = t < .5 ? mix(DARK, LIGHT, t * 2) : mix(LIGHT, MID, t * 2 - 1);
  return `rgba(${c.map(Math.round)},${alpha})`;
}

/**
 * p runs 0..1 and loops without a seam. size is the diameter in canvas pixels.
 * only draws a single layer: base, notches, names, bands or centre. 'token' is a plain coin for small sizes.
 */
export function drawCoin(ctx, index, { x, y, size, p = 0, tilt = .5, only }) {
  const R = size / 2, yaw = Math.sin(p * TAU) * tilt, sx = Math.cos(yaw), depth = Math.sin(yaw) * R * .1;
  const shift = p * TAU + yaw * 1.5, on = layer => !only || only === layer, token = only === 'token';
  const alpha = ctx.globalAlpha;
  ctx.save(); ctx.translate(x, y);

  // edge, with one notch per model
  const n = index.models.length, side = Math.sign(depth) || 1;
  if (on('base') || token) {
    ctx.fillStyle = '#26282c';
    ctx.beginPath(); ctx.ellipse(-depth, 0, R * sx, R, 0, 0, TAU); ctx.fill();
    ctx.lineWidth = R * .006;
    for (let i = 0; i < n; i++) {
      const a = i / n * TAU, c = Math.cos(a) * R * sx, s = Math.sin(a) * R;
      if (c * -side < 0) continue;
      ctx.strokeStyle = ink(a + shift, .75);
      ctx.beginPath(); ctx.moveTo(c - depth, s); ctx.lineTo(c, s); ctx.stroke();
    }
  }

  ctx.scale(sx, 1);
  if (on('base') || token) {
    const face = ctx.createRadialGradient(-R * .3, -R * .4, 0, 0, 0, R);
    face.addColorStop(0, '#1f2125'); face.addColorStop(1, '#0f1012');
    ctx.fillStyle = face; ctx.beginPath(); ctx.arc(0, 0, R, 0, TAU); ctx.fill();
  }
  const sweep = ctx.createConicGradient(shift, 0, 0);
  for (let i = 0; i <= 12; i++) sweep.addColorStop(i / 12, ink(i / 12 * TAU));
  const ring = (r, w) => { ctx.strokeStyle = sweep; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.stroke(); };
  if (token) {
    ring(R * .95, R * .09); ring(R * .8, R * .025);
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#f1f3f7'; ctx.font = `700 ${R * .66}px Archivo, sans-serif`; ctx.fillText('AIT', 0, R * .04);
    ctx.restore(); return;
  }
  if (on('base')) ring(R * .985, R * .022);
  if (on('names')) { ring(R * .845, R * .005); ring(R * .83, R * .0025); }

  // fine notches on the face, again one per model
  if (on('notches')) {
    ctx.strokeStyle = sweep; ctx.lineWidth = R * (only ? .008 : .004); ctx.beginPath();
    for (let i = 0; i < n; i++) { const a = i / n * TAU, c = Math.cos(a), s = Math.sin(a); ctx.moveTo(c * R * .945, s * R * .945); ctx.lineTo(c * R * .968, s * R * .968); }
    ctx.stroke();
  }

  // inscription: letters spread evenly so the ring always closes
  if (on('names')) {
    const text = index.labs.map(l => l.lab).join('  •  ') + '  •  ';
    ctx.font = `600 ${R * .062}px Archivo, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const widths = [...text].map(ch => ctx.measureText(ch).width), sum = widths.reduce((a, b) => a + b, 0);
    let at = 0;
    [...text].forEach((ch, i) => {
      const a = (at + widths[i] / 2) / sum * TAU - Math.PI / 2; at += widths[i];
      ctx.save(); ctx.fillStyle = ink(a - shift); ctx.rotate(a + Math.PI / 2); ctx.fillText(ch, 0, -R * .892); ctx.restore();
    });
  }

  // woven bands, cheapest lab inside, dearest outside
  if (on('bands')) {
    const labs = [...index.labs].sort((a, b) => a.median - b.median), lo = Math.log(labs[0].median), hi = Math.log(labs.at(-1).median);
    ctx.lineWidth = Math.max(.6, R * .0028); ctx.strokeStyle = sweep;
    labs.forEach((l, k) => {
      const rank = k / (labs.length - 1 || 1), r = R * (.43 + .33 * rank);
      const amp = R * (.03 + .035 * (Math.log(l.median) - lo) / (hi - lo || 1)), lobes = 7 + l.models % 17;
      ctx.globalAlpha = alpha * .62;
      for (let j = 0; j < 4; j++) {
        const ph = j / 4 * TAU + p * TAU * (k % 2 ? 1 : -1);
        ctx.beginPath();
        for (let i = 0; i <= 420; i++) {
          const a = i / 420 * TAU, q = r + amp * Math.sin(lobes * a + ph);
          ctx.lineTo(Math.cos(a) * q, Math.sin(a) * q);
        }
        ctx.stroke();
      }
    });
  }

  // centre
  if (on('centre')) {
    ctx.fillStyle = '#111215'; ctx.beginPath(); ctx.arc(0, 0, R * .4, 0, TAU); ctx.fill();
    ring(R * .4, R * .008); ring(R * .378, R * .003);
    const shine = ctx.createLinearGradient(0, -R * .12, 0, R * .13); shine.addColorStop(0, '#ffffff'); shine.addColorStop(1, '#a9afbb');
    ctx.fillStyle = shine; ctx.font = `700 ${R * .3}px Archivo, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('AIT', 0, R * .015);
  }
  ctx.restore();
}
