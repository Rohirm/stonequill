// Kalligrafinen tekstaus: kirjaimet vetoina, jotka piirretään leveällä kynänterällä (unsiaalityyli). Ei ulkoisia fontteja.
// Kirjain: [leveys, veto, veto…]; veto = x,y-pareja, y ylöspäin, x-korkeus 1. Kahden pisteen veto on suora, muut pyöristetään.
const RING = [.5, 1, .15, .86, 0, .5, .15, .13, .5, 0, .85, .14, 1, .5, .85, .87, .5, 1];
const L = {
  a: [.95, [.22, 1, .55, .6, .92, 0], [.63, .5, .3, .52, .06, .22, .3, 0, .72, .26]], b: [.9, [.1, 1.5, .1, .08], [.1, .78, .5, .96, .88, .5, .5, 0, .1, .1]],
  c: [.9, [.86, .84, .5, 1, .15, .86, 0, .5, .15, .13, .5, 0, .88, .18]], d: [1.05, RING, [.04, 1.42, .45, 1.3, .8, .98, 1, .5]], e: [.9, [.05, .5, .5, .53, .86, .6, .8, .9, .5, 1, .15, .86, 0, .5, .15, .13, .5, 0, .88, .18]],
  f: [.78, [.3, 1, .3, -.38], [.3, .84, .52, 1.04, .84, .96], [.06, .48, .72, .5]], g: [1, RING, [.95, .92, .96, -.05, .55, -.46, .08, -.3]], h: [.94, [.1, 1.5, .1, 0], [.1, .7, .46, 1, .84, .72, .84, .28, .68, -.04]],
  i: [.26, [.13, 1, .13, 0]], j: [.34, [.22, 1, .24, .1, 0, -.4]], k: [.84, [.1, 1.45, .1, 0], [.76, 1, .1, .5], [.3, .62, .82, 0]], l: [.5, [.1, 1.45, .1, .22, .28, 0, .54, .1]],
  m: [1.3, [.64, .96, .24, .94, 0, .5, .12, .08, .34, 0], [.65, .98, .65, 0], [.66, .94, 1.08, .93, 1.28, .5, 1.18, .1, .98, 0]], n: [.92, [.1, 1, .1, 0], [.1, .7, .46, 1, .8, .78, .84, 0]], o: [1, RING],
  p: [.92, [.1, 1, .1, -.45], [.1, .78, .5, 1, .9, .55, .5, .02, .12, .14]], q: [1, RING, [.95, .9, .95, -.45]], r: [.84, [.1, 1, .1, 0], [.1, .94, .5, 1, .7, .75, .5, .5, .12, .48], [.36, .5, .84, 0]],
  s: [.74, [.7, .88, .4, 1, .1, .78, .38, .52, .68, .25, .4, 0, .02, .12]], t: [.82, [.02, .97, .8, .97], [.4, .97, .12, .5, .25, .08, .55, 0, .8, .15]], u: [.92, [.1, 1, .1, .32, .36, 0, .76, .2], [.82, 1, .82, 0]],
  v: [.84, [.05, 1, .42, 0], [.42, 0, .8, 1]], w: [1.2, [.05, 1, .1, .22, .34, 0, .6, .25], [.6, 1, .6, .25], [.6, .25, .86, 0, 1.1, .25, 1.14, 1]], x: [.84, [.05, 1, .78, 0], [.78, 1, .05, 0]], y: [.84, [.05, 1, .42, .3], [.8, 1, .14, -.42]], z: [.8, [.05, .97, .74, .97], [.74, .97, .05, .03], [.05, .03, .78, .03]],
  0: [.8, [.4, 1.2, 0, .6, .4, 0, .8, .6, .4, 1.2]], 1: [.4, [.05, 1, .25, 1.2], [.25, 1.2, .25, 0]], 2: [.8, [.05, .95, .4, 1.2, .72, .88, .4, .4, .05, .02], [.05, .02, .78, .02]], 3: [.75, [.05, 1.1, .45, 1.18, .62, .9, .3, .64, .7, .4, .4, 0, .02, .1]], 4: [.85, [.6, 1.2, .02, .4], [.02, .4, .84, .4], [.6, 1.2, .6, 0]],
  5: [.75, [.66, 1.18, .14, 1.18], [.14, 1.18, .1, .7], [.1, .7, .5, .74, .7, .36, .4, 0, .02, .08]], 6: [.8, [.66, 1.2, .18, .8, .02, .36, .4, 0, .76, .36, .42, .66, .08, .46]], 7: [.75, [.04, 1.18, .74, 1.18], [.74, 1.18, .24, 0]], 8: [.8, [.4, .64, .08, .92, .4, 1.2, .72, .92, .4, .64, .02, .32, .4, 0, .78, .32, .4, .64]], 9: [.8, [.14, 0, .6, .4, .76, .84, .4, 1.2, .04, .84, .38, .54, .72, .74]],
  '-': [.5, [.05, .5, .45, .52]], '–': [.7, [.05, .5, .65, .52]], "'": [.2, [.1, 1.4, .06, 1.1]], '’': [.2, [.1, 1.4, .06, 1.1]], '.': [.25, [.1, .02, .14, .04]], ',': [.25, [.14, .06, .04, -.2]], '&': [.9, RING, [.5, 1.2, .5, -.2]],
};
const MARK = { '̈': [[-.22, 1.3, -.18, 1.32], [.18, 1.3, .22, 1.32]], '̊': [[0, 1.22, -.12, 1.36, 0, 1.5, .12, 1.36, 0, 1.22]], '́': [[-.06, 1.24, .14, 1.48]], '̀': [[.06, 1.24, -.14, 1.48]], '̂': [[-.2, 1.24, 0, 1.44], [0, 1.44, .2, 1.24]], '̃': [[-.2, 1.28, -.06, 1.4, .06, 1.28, .2, 1.4]], '̧': [[0, 0, .06, -.2, -.12, -.3]], '̌': [[-.2, 1.44, 0, 1.24], [0, 1.24, .2, 1.44]] };
const curve = p => { const n = p.length / 2, P = Array.from({ length: n }, (_, i) => [p[2 * i], p[2 * i + 1]]); if (n === 2) return P; const closed = P[0][0] === P[n - 1][0] && P[0][1] === P[n - 1][1], at = i => closed ? P[(i + n - 1) % (n - 1)] : P[Math.max(0, Math.min(n - 1, i))], o = [P[0]];
  for (let i = 0; i < n - 1; i++) { const [a, b, c, d] = [at(i - 1), P[i], P[i + 1], at(i + 2)]; for (let k = 1; k <= 7; k++) { const t = k / 7, q = z => 0.5 * (2 * b[z] + (c[z] - a[z]) * t + (2 * a[z] - 5 * b[z] + 4 * c[z] - d[z]) * t * t + (3 * b[z] - a[z] - 3 * c[z] + d[z]) * t * t * t); o.push([q(0), q(1)]); } } return o; };
const SHAPE = new Map(), glyph = ch => { if (!SHAPE.has(ch)) { const g = L[ch]; SHAPE.set(ch, g ? { w: g[0], s: g.slice(1).map(curve) } : null); } return SHAPE.get(ch); };
// Merkkijono kirjaimiksi: { g, k (koko), w, marks }; iso alkukirjain on sama muoto suurempana
function glyphs(text) {
  const out = []; for (const c of String(text).normalize('NFD')) { if (MARK[c]) { out[out.length - 1]?.marks.push(...MARK[c].map(curve)); continue; } const low = c.toLowerCase(), k = c !== low ? ('bdhklt'.includes(low) ? 1.22 : 1.42) : 1, g = glyph(low) ?? (c.trim() ? { w: .8, s: [], raw: c } : null); out.push({ g, k, w: g ? g.w * k : .5, marks: [] }); } return out;
}
const GAP = .26;
export const textWidth = (text, size) => glyphs(text).reduce((a, q) => a + q.w + GAP, -GAP) * size;
// Piirtää tekstin; at(s) palauttaa [x, y, kulma] perusviivalla etäisyydellä s tekstin alusta. size = x-korkeus.
export function drawLetters(x, text, size, at, { color = '#2a1c22', weight = .17, nib = .55, halo = null } = {}) {
  const G = glyphs(text), pass = (col, grow) => { x.fillStyle = x.strokeStyle = col; x.lineJoin = 'round'; x.lineWidth = Math.max(.35, size * .045) + grow; let s = 0;
    for (const q of G) { if (q.g) { const [X, Y, a] = at(s + q.w * size / 2), k = q.k * size, ca = Math.cos(a), sa = Math.sin(a), w = weight * size * (q.k > 1 ? 1.15 : 1) / 2, nx = Math.cos(nib) * w, ny = Math.sin(nib) * w;
      const pt = (u, v) => [X + u * ca + v * sa, Y + u * sa - v * ca], pen = S => { x.beginPath(); for (let i = 1; i < S.length; i++) { const A = S[i - 1], B = S[i], c = [pt(A[0] - nx, A[1] - ny), pt(A[0] + nx, A[1] + ny), pt(B[0] + nx, B[1] + ny), pt(B[0] - nx, B[1] - ny)]; c.forEach((p, j) => j ? x.lineTo(...p) : x.moveTo(...p)); x.closePath(); } x.fill(); x.stroke(); };
      for (const S of q.g.s) pen(S.map(([u, v]) => [(u - q.g.w / 2) * k, v * k])); for (const S of q.marks) pen(S.map(([u, v]) => [u * k, v * k]));
      if (q.g.raw) { x.save(); x.translate(X, Y); x.rotate(a); x.font = `${size * 1.5}px Georgia, serif`; x.textAlign = 'center'; x.textBaseline = 'alphabetic'; x.fillText(q.g.raw, 0, 0); x.restore(); } }
      s += (q.w + GAP) * size; } };
  if (halo) pass(halo, size * .5); pass(color, 0);
}
