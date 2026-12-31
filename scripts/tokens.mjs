// Stonequill – token-kuvat mustetyylillä: hahmotyypit ja kustakin kolme muunnelmaa. Piirretään 512 × 512 -koordinaatistossa.
const INK = '#17130f', TAU = Math.PI * 2;
const rngOf = seed => { let s = (seed * 2654435761 + 1013904223) >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const mix = (hex, to, k) => { const p = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)), a = p(hex), b = p(to); return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * k)).join()})`; };

// Suljettu tai avoin pehmeä käyrä pisteiden läpi; [x, y, 1] = terävä kulma
function curve(pts, closed = true) {
  const p = new Path2D(), n = pts.length, at = i => closed ? pts[(i + n) % n] : pts[Math.max(0, Math.min(n - 1, i))];
  p.moveTo(pts[0][0], pts[0][1]);
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    const a = at(i - 1), b = at(i), c = at(i + 1), d = at(i + 2), t = 1 / 6;
    const b1 = b[2] ? [b[0], b[1]] : [b[0] + (c[0] - a[0]) * t, b[1] + (c[1] - a[1]) * t], c1 = c[2] ? [c[0], c[1]] : [c[0] - (d[0] - b[0]) * t, c[1] - (d[1] - b[1]) * t];
    p.bezierCurveTo(b1[0], b1[1], c1[0], c1[1], c[0], c[1]);
  }
  if (closed) p.closePath();
  return p;
}
const flip = pts => pts.map(([x, y, c]) => [512 - x, y, c]);
// Oikea puolisko ylhäältä alas → koko symmetrinen muoto
const sym = half => curve([...half, ...flip(half).reverse().filter(([x]) => Math.abs(x - 256) > 0.5)]);

function pen(ctx, seed) {
  const rnd = rngOf(seed);
  const T = {
    rnd,
    fill(path, col) { ctx.fillStyle = col; ctx.fill(path); },
    line(path, w = 7, col = INK) { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke(path); },
    // Muoto: väri, varjo oikealla alhaalla, valo vasemmalla ylhäällä, viivoitus varjossa, ääriviiva
    form(path, col, o = {}) {
      const { w = 8, shade = 0.42, dx = -26, dy = -22, hatch = true, light = 0.18 } = o;
      T.fill(path, col);
      ctx.save(); ctx.clip(path);
      if (light) { const g = ctx.createRadialGradient(170, 120, 20, 200, 190, 260); g.addColorStop(0, `rgba(255,250,225,${light * 2})`); g.addColorStop(1, 'rgba(255,250,225,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 512); }
      if (shade) {
        // Varjo = muoto miinus siirretty muoto
        const sh = new Path2D(); sh.rect(-100, -100, 712, 712); sh.addPath(path, new DOMMatrix().translate(dx, dy));
        ctx.save(); ctx.clip(sh, 'evenodd'); ctx.fillStyle = mix(col, '#1a0f1e', shade); ctx.fillRect(0, 0, 512, 512);
        if (hatch) { ctx.strokeStyle = INK; ctx.globalAlpha = 0.6; ctx.lineWidth = 2.6; ctx.beginPath(); for (let k = -512; k < 1024; k += 11) { ctx.moveTo(k + rnd() * 3, 0); ctx.lineTo(k - 300 + rnd() * 6, 512); } ctx.stroke(); }
        ctx.restore();
      }
      o.inside?.(); ctx.restore();
      if (w) T.line(path, w);
    },
    // Suippeneva musteviiva
    stroke(pts, w = 8, col = INK) {
      const N = 26, q = []; const n = pts.length - 1;
      for (let i = 0; i <= N; i++) { const u = i / N * n, k = Math.min(n - 1, Math.floor(u)), t = u - k, P = j => pts[Math.max(0, Math.min(n, j))], [a, b, c, d] = [P(k - 1), P(k), P(k + 1), P(k + 2)];
        q.push([0, 1].map(e => 0.5 * (2 * b[e] + (c[e] - a[e]) * t + (2 * a[e] - 5 * b[e] + 4 * c[e] - d[e]) * t * t + (3 * b[e] - a[e] - 3 * c[e] + d[e]) * t ** 3))); }
      const L = [], R = []; q.forEach(([x, y], i) => { const a = q[Math.max(0, i - 1)], b = q[Math.min(N, i + 1)], h = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, r = w / 2 * Math.sin(Math.PI * (0.06 + 0.88 * i / N)); const nx = -(b[1] - a[1]) / h * r, ny = (b[0] - a[0]) / h * r; L.push([x + nx, y + ny]); R.unshift([x - nx, y - ny]); });
      ctx.fillStyle = col; ctx.fill(curve([...L, ...R]));
    },
    both(pts, w, col) { T.stroke(pts, w, col); T.stroke(flip(pts), w, col); },
    dots(path, n, r = 2.4, a = 0.55) { ctx.save(); ctx.clip(path); ctx.fillStyle = INK; ctx.globalAlpha = a; for (let i = 0; i < n; i++) { ctx.beginPath(); ctx.arc(rnd() * 512, rnd() * 512, r * (0.5 + rnd()), 0, TAU); ctx.fill(); } ctx.restore(); },
    // Turkin tai hiusten reuna: teräviä tupsuja pisteiden välillä
    fur(pts, len, n = 5) { const out = []; for (let i = 0; i < pts.length - 1; i++) { const [x0, y0] = pts[i], [x1, y1] = pts[i + 1], h = Math.hypot(x1 - x0, y1 - y0), nx = (y1 - y0) / h, ny = -(x1 - x0) / h; for (let k = 0; k < n; k++) { const t = k / n, u = (k + 0.62) / n, l = len * (0.65 + rnd() * 0.7); out.push([x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, 1], [x0 + (x1 - x0) * u + nx * l + (x1 - x0) / n * 0.5, y0 + (y1 - y0) * u + ny * l + (y1 - y0) / n * 0.5, 1]); } } return out; },
  };
  return T;
}

const LOOKS = {
  folk: { bg: '#a08a5c', ring: '#7a5a34' }, bandit: { bg: '#6f6a54', ring: '#4a3a2c' }, cult: { bg: '#6d5168', ring: '#4d2140' }, soldier: { bg: '#6c7f92', ring: '#2f4a68' }, free: { bg: '#7f9a72', ring: '#3f6242' },
  orc: { bg: '#8f7a52', ring: '#5b3a22' }, undead: { bg: '#5d6b78', ring: '#3a4048' }, beast: { bg: '#8a9078', ring: '#4a4a36' }, demon: { bg: '#5a2a1c', ring: '#7a1c10' },
};
const SIDES = [x => x, flip];
const dot = (ctx, x, y, r, col = INK) => { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill(); };

function drawOrc(ctx, T, v) {
  const skin = ['#7f9150', '#8b8a55', '#6c8468'][v % 3], dark = '#1a0f1e';
  // Hartiat: turkisviitta ja nahkapanssari
  T.form(sym([[256, 352], [330, 366], [420, 392], [486, 440], [520, 540, 1], [256, 560]]), '#6d4a2f', { w: 9 });
  T.form(sym([[256, 392], [318, 398], [352, 452], [344, 540, 1], [256, 540]]), '#8b8e93', { w: 7, shade: 0.5 });
  for (const y of [430, 466]) T.both([[258, y + 8], [300, y + 4], [338, y - 6]], 5);
  for (const s of [0, 1]) { const f = T.fur([[300, 372], [380, 376], [450, 408], [500, 470]], 30, 5), p = curve([...f, [470, 500], [410, 452], [330, 420]]), q = s ? p : curve(flip([...f, [470, 500], [410, 452], [330, 420]])); T.form(q, ['#4a3526', '#5e4b3a', '#3b3230'][v % 3], { w: 7, shade: 0.4 }); }
  // Korvat
  const ear = [[356, 236], [398, 196], [462, 158, 1], [446, 218], [412, 268], [362, 292]];
  for (const e of [ear, flip(ear)]) T.form(curve(e), skin, { w: 8 });
  T.both([[372, 254], [404, 222], [440, 184]], 9, mix(skin, dark, 0.55));
  if (v % 3 === 1) { ctx.save(); ctx.strokeStyle = INK; ctx.lineWidth = 14; ctx.beginPath(); ctx.arc(420, 262, 15, 0, TAU); ctx.stroke(); ctx.strokeStyle = '#d9a93a'; ctx.lineWidth = 7; ctx.stroke(); ctx.restore(); }
  // Hiukset taakse
  if (v % 3 === 0) { T.form(curve([[222, 118], [214, 78], [176, 66, 1], [222, 56], [240, 24, 1], [262, 50], [306, 30, 1], [298, 62], [338, 68, 1], [300, 86], [290, 118]]), '#2a211d', { w: 7, hatch: false }); }
  // Pää: leveä leuka
  const head = sym([[256, 92], [312, 100], [354, 142], [366, 200], [364, 246], [382, 290], [372, 346], [330, 392], [290, 408], [256, 410]]);
  T.form(head, skin, { w: 10, inside: () => {
    const c = mix(skin, dark, 0.42); ctx.fillStyle = c;
    for (const f of [x => x, flip]) { ctx.fill(curve(f([[268, 214], [300, 196], [350, 200], [348, 244], [310, 256], [276, 246]]))); }
  } });
  T.dots(head, 90, 2.6, 0.3);
  // Silmät: pienet ja keltaiset
  for (const f of [x => x, flip]) {
    T.form(curve(f([[280, 232, 1], [304, 214], [336, 214, 1], [324, 236], [298, 242]])), '#f3c63c', { w: 6, shade: 0, light: 0 });
    ctx.fillStyle = '#7c1d10'; ctx.beginPath(); ctx.arc(f([[307, 0]])[0][0], 227, 10, 0, TAU); ctx.fill(); ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(f([[306, 0]])[0][0], 227, 5, 0, TAU); ctx.fill();
  }
  // Raskaat kulmat
  for (const f of [x => x, flip]) T.form(curve(f([[260, 226, 1], [280, 190], [326, 176], [366, 188, 1], [350, 210], [312, 208], [282, 226]])), mix(skin, dark, 0.14), { w: 7, shade: 0.4, dx: -4, dy: -12, hatch: false });
  T.stroke([[246, 206], [250, 190], [244, 172]], 7); T.stroke([[266, 206], [264, 188], [270, 174]], 7);
  T.both([[272, 144], [300, 134], [330, 146]], 5); T.both([[268, 162], [294, 154], [322, 162]], 5);
  // Litteä nenä
  T.form(sym([[256, 226], [272, 236], [286, 268], [300, 284], [292, 302], [268, 304], [256, 310]]), mix(skin, '#a05a3a', 0.22), { w: 7, shade: 0.35, dx: -10, dy: -8, hatch: false });
  for (const x of [240, 272]) { ctx.fillStyle = INK; ctx.beginPath(); ctx.ellipse(x, 291, 9, 6, x < 256 ? 0.4 : -0.4, 0, TAU); ctx.fill(); }
  T.both([[302, 276], [326, 296], [338, 330]], 8); T.both([[322, 252], [342, 262], [352, 252]], 5);
  // Suu ja syöksyhampaat
  T.form(curve([[188, 340, 1], [220, 326], [256, 334], [292, 326], [324, 340, 1], [300, 364], [256, 370], [212, 364]]), '#3a1212', { w: 8, shade: 0, light: 0 });
  for (let x = 220; x <= 286; x += 14) T.form(curve([[x - 6, 366, 1], [x - 5, 350], [x, 344], [x + 5, 350], [x + 6, 366, 1]]), '#dccf9f', { w: 4, shade: 0, light: 0 });
  for (const f of [x => x, flip]) T.form(curve(f([[288, 366, 1], [294, 334], [308, 294, 1], [322, 332], [316, 364, 1]])), '#efe4bd', { w: 7, shade: 0.35, dx: -8, dy: 0, hatch: false });
  T.stroke([[196, 372], [256, 386], [316, 372]], 7); T.stroke([[236, 396], [256, 400], [276, 396]], 5);
  if (v % 3 === 2) {   // Rautakypärä
    T.form(sym([[256, 58, 1], [310, 74], [362, 124], [374, 190, 1], [318, 178], [272, 186], [272, 250, 1], [256, 262, 1]]), '#767b82', { w: 9, shade: 0.5 });
    T.both([[262, 84], [300, 100], [340, 148]], 5); for (const [x, y] of [[352, 168], [322, 160], [292, 164]]) for (const q of [x, 512 - x]) { ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(q, y, 5, 0, TAU); ctx.fill(); }
    for (const f of [x => x, flip]) T.form(curve(f([[352, 116, 1], [392, 104], [410, 58, 1], [424, 112], [396, 146], [366, 150, 1]])), '#cdbf95', { w: 7, shade: 0.4, dx: -8, dy: -8 });
  }
  if (v % 3 === 1) { T.stroke([[322, 156], [308, 220], [326, 304]], 11, '#c98a72'); T.stroke([[322, 156], [308, 220], [326, 304]], 4); for (const y of [180, 262, 284]) T.stroke([[304, y], [326, y + 4]], 4); }
}

function drawSkeleton(ctx, T, v) {
  const bone = ['#e4dbbd', '#d8c9a0', '#cfd2c4'][v % 3], eye = ['#e8542c', '#69d2e0', '#b9e05a'][v % 3];
  // Selkäranka, solisluut ja kylkiluut
  T.form(sym([[256, 340], [276, 344], [280, 540, 1], [256, 540]]), bone, { w: 7 });
  for (const y of [388, 410]) T.stroke([[236, y], [256, y + 5], [276, y]], 6);
  for (const y of [452, 490]) for (const f of [x => x, flip]) T.form(curve(f([[274, y], [330, y - 16], [392, y + 4], [420, y + 46], [398, y + 40], [360, y + 14], [276, y + 20]])), bone, { w: 7, dy: -8, dx: -4, shade: 0.4, hatch: false });
  for (const f of [x => x, flip]) T.form(curve(f([[268, 424], [330, 400], [400, 402], [448, 420], [444, 442], [396, 426], [334, 426], [272, 444]])), bone, { w: 8, dy: -9, dx: -4 });
  if (v % 3 === 1) for (const f of [x => x, flip]) T.form(curve(f([[330, 392], [400, 372], [470, 402], [510, 470], [500, 520], [440, 470], [366, 442]])), '#7d5a3c', { w: 9, shade: 0.5 });
  if (v % 3 === 2) { T.form(sym([[256, 520], [300, 470], [340, 408], [312, 380], [380, 366], [470, 420], [530, 540, 1], [256, 560]]), '#4a4458', { w: 9 }); }
  // Alaleuka
  T.form(sym([[256, 340], [306, 334], [336, 296], [350, 300], [342, 356], [308, 398], [256, 406]]), bone, { w: 9 });
  // Kallo
  const skull = sym([[256, 76], [318, 86], [368, 130], [382, 196], [364, 250], [350, 282], [330, 296], [314, 324], [300, 342], [256, 346]]);
  T.form(skull, bone, { w: 10, dx: -30, dy: -20 });
  T.dots(skull, 60, 2.2, 0.3);
  // Silmäkuopat ja hehku
  for (const f of [x => x, flip]) {
    const s = curve(f([[276, 214], [300, 186], [340, 190], [354, 220], [338, 250], [300, 254], [278, 240]])); T.form(s, '#120d10', { w: 8, shade: 0, light: 0 });
    const x = f([[314, 0]])[0][0], g = ctx.createRadialGradient(x, 222, 2, x, 222, 30); g.addColorStop(0, '#fff8d8'); g.addColorStop(0.25, eye); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.save(); ctx.clip(s); ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 512); ctx.restore();
  }
  T.both([[270, 190], [302, 168], [350, 176]], 8);
  // Nenäaukko
  T.form(sym([[256, 252, 1], [268, 268], [276, 292], [262, 290], [256, 282, 1]]), '#120d10', { w: 5, shade: 0, light: 0 });
  T.both([[340, 268], [322, 282], [300, 276]], 7); T.both([[346, 254], [360, 262], [362, 284]], 5);
  // Hampaat
  for (const [y0, y1, w] of [[314, 346, 46], [348, 376, 42]]) for (let x = -3; x <= 3; x++) { const cx = 256 + x * (w / 3.4), h = 6.2; if (v % 3 === 1 && y0 < 330 && x === 2) { ctx.fillStyle = INK; ctx.fillRect(cx - h, y0, h * 2, y1 - y0); continue; } T.form(curve([[cx - h, y0 + 2], [cx + h, y0 + 2], [cx + h - 1, y1], [cx - h + 1, y1]]), mix(bone, '#ffffff', 0.25), { w: 4.5, shade: 0, light: 0 }); }
  T.both([[304, 344], [318, 330], [326, 310]], 6);
  // Halkeamat
  T.stroke([[300, 88], [292, 116], [310, 132], [300, 160]], 7); T.stroke([[310, 132], [330, 140]], 5); T.stroke([[196, 104], [186, 126], [194, 142]], 5);
  if (v % 3 === 1) {   // Ruosteinen nenäsuojakypärä
    T.form(sym([[256, 22, 1], [276, 46], [340, 84], [378, 142], [386, 204, 1], [340, 178], [290, 172], [256, 172]]), '#8a6248', { w: 9, shade: 0.5 });
    T.form(sym([[256, 156], [320, 158], [388, 180], [390, 212], [326, 188], [276, 186], [272, 238], [256, 258, 1]]), '#a98058', { w: 7, shade: 0.4, dy: -8, dx: -6, hatch: false });
    T.both([[266, 52], [292, 96], [300, 154]], 5); T.stroke([[190, 104], [202, 122], [194, 142]], 6); for (const x of [292, 330, 366]) for (const q of [x, 512 - x]) dot(ctx, q, x > 350 ? 188 : 174, 4.5); for (const y of [200, 226]) dot(ctx, 256, y, 4);
  }
  if (v % 3 === 2) {   // Huppu
    const outer = [[256, 30], [340, 46], [410, 120], [430, 230], [412, 330], [446, 420], [380, 400], [350, 350], [388, 250], [378, 150], [320, 90], [256, 78]];
    T.form(curve([...outer, ...flip(outer).reverse()]), '#4a4458', { w: 9, shade: 0.5 }); T.both([[404, 150], [416, 240], [396, 330]], 7); T.both([[340, 66], [386, 120], [400, 180]], 5);
  }
}

function drawWolf(ctx, T, v) {
  const coat = ['#7d7f86', '#5a4e48', '#c9c6bc'][v % 3], pale = mix(coat, '#f4ecd8', 0.6), dark = mix(coat, '#17131a', 0.5), eye = ['#f0b429', '#d9d05a', '#7ec8e8'][v % 3];
  // Kaula ja harja
  const ruff = T.fur([[256, 150], [372, 190], [440, 290], [462, 400], [500, 530]], 34, 5), mane = curve([...ruff, [256, 560, 1], ...flip(ruff).reverse()]);
  T.form(mane, dark, { w: 9, shade: 0.35 });
  const chest = T.fur([[330, 330], [352, 420], [340, 530]], 22, 4);
  T.fill(curve([...chest, [256, 560], ...flip(chest).reverse(), [256, 330]]), pale); T.line(curve(chest, false), 5); T.line(curve(flip(chest), false), 5);
  for (const [x, y] of [[270, 440], [300, 470], [262, 490], [390, 330], [410, 400], [420, 460], [384, 440]]) T.both([[x, y], [x + 5, y + 20], [x - 2, y + 40]], 6);
  // Korvat
  const ear = [[282, 148], [304, 84], [346, 26, 1], [378, 96], [382, 176], [340, 190]], inner = [[312, 146], [322, 100], [344, 62, 1], [358, 112], [354, 160]];
  for (const f of [x => x, flip]) { T.form(curve(f(ear)), coat, { w: 9 }); T.form(curve(f(inner)), '#5a3a38', { w: 5, shade: 0, light: 0 }); T.stroke(f([[322, 160], [332, 126], [342, 96]]), 6, pale); }
  // Pää
  const cheek = T.fur([[366, 178], [398, 250], [376, 316], [330, 352]], 26, 4), half = [[256, 122], [300, 126], [344, 146], ...cheek, [316, 380], [288, 412], [256, 420]];
  const face = curve([...half, ...flip(half).reverse().filter(([x]) => Math.abs(x - 256) > 0.5)]);
  T.form(face, coat, { w: 9 });
  // Vaaleat posket ja kulmat, tumma otsajuova
  ctx.save(); ctx.clip(face);
  for (const f of [x => x, flip]) { ctx.fillStyle = pale; ctx.fill(curve(f([[262, 330], [300, 276], [350, 262], [404, 268], [372, 332], [330, 372], [290, 420], [256, 430]]))); ctx.fill(curve(f([[280, 212], [300, 190], [336, 188], [330, 204], [300, 212]]))); }
  ctx.fillStyle = dark; ctx.fill(sym([[256, 110], [276, 124], [280, 170], [266, 230], [268, 300], [256, 320]]));
  ctx.restore();
  // Kuono
  const muzzle = sym([[256, 262], [284, 272], [300, 316], [322, 352], [314, 388], [284, 404], [256, 408]]);
  T.form(muzzle, pale, { w: 0, shade: 0.3, dx: -12, dy: -8 });
  T.both([[282, 262], [296, 300], [318, 342]], 7);
  // Silmät: vinot, tummat reunat
  for (const f of [x => x, flip]) {
    ctx.fillStyle = INK; ctx.fill(curve(f([[272, 262, 1], [288, 230], [326, 214], [356, 216, 1], [336, 244], [304, 256]])));
    ctx.fillStyle = eye; ctx.fill(curve(f([[288, 247, 1], [300, 232], [324, 224], [340, 223, 1], [326, 240], [306, 247]])));
    ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(f([[313, 0]])[0][0], 235, 6.5, 0, TAU); ctx.fill(); ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(f([[313, 0]])[0][0] - 3, 231, 2.4, 0, TAU); ctx.fill();
  }
  T.both([[266, 222], [292, 204], [340, 194]], 9);
  // Kita: hampaat näkyvissä
  T.form(curve([[196, 372, 1], [226, 358], [256, 352], [286, 358], [316, 372, 1], [298, 408], [256, 424], [214, 408]]), '#4a1416', { w: 8, shade: 0, light: 0 });
  T.form(curve([[230, 408], [256, 394], [282, 408], [268, 420], [244, 420]]), '#c4615c', { w: 4, shade: 0, light: 0 });
  const tooth = (x, y, w, h) => T.form(curve([[x - w, y, 1], [x, y + h, 1], [x + w, y, 1]]), '#f6efd6', { w: 4.5, shade: 0, light: 0 });
  for (const x of [290, 222]) tooth(x, 360, 9, 36); for (const x of [240, 256, 272]) tooth(x, 354, 7, 15); for (const x of [306, 206]) tooth(x, 368, 6, 15);
  for (const x of [276, 236]) tooth(x, 416, 7, -22);
  T.stroke([[256, 330], [256, 344], [256, 354]], 7); T.stroke([[190, 368], [222, 350], [256, 350], [290, 350], [322, 368]], 9);
  // Kuononpää
  T.form(sym([[256, 292], [282, 294], [292, 308], [276, 328], [256, 336]]), '#1d181b', { w: 6, shade: 0, light: 0 }); T.stroke([[238, 301], [254, 298], [268, 301]], 5, '#8d8a90');
  T.both([[276, 280], [262, 274], [258, 266]], 5); for (const [x, y] of [[304, 338], [310, 350], [298, 350]]) for (const q of [x, 512 - x]) { ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(q, y, 3, 0, TAU); ctx.fill(); }
  for (const [x, y, d] of [[284, 144, 8], [306, 152, 12], [330, 166, 14], [366, 250, 22], [352, 290, 20]]) T.both([[x, y], [x + d * 0.6, y + 14], [x + d, y + 30]], 6);
  if (v % 3 === 1) { T.stroke([[182, 176], [204, 226], [196, 290]], 10, '#d8a08c'); T.stroke([[182, 176], [204, 226], [196, 290]], 4); }
}

// ---------- Ihmiset ja muut puhuvat kansat ----------
// o: iho, hiukset, silmät, race (human/dwarf/elf/halfling/zombie/wraith), fem, hair, beard, hat, body, …
const SKIN = ['#e3b58c', '#c98f63', '#9a6440', '#efcaa6'], HAIR = ['#4a3020', '#1f1a18', '#a8672c', '#8d8a86', '#c9a25a', '#6b2f1a'];
function drawPerson(ctx, T, o) {
  const { skin, hairCol = HAIR[0], race = 'human', fem = false } = o, dark = '#2a1218', sh = k => mix(skin, dark, k), dw = race === 'dwarf', elf = race === 'elf', half = race === 'halfling';
  const cloth = o.cloth ?? '#6b5a3e', trim = o.trim ?? '#3f3324', wide = dw ? 24 : fem || elf ? -22 : 0;
  // Hiukset selän puolella
  if (['long', 'wild'].includes(o.hair)) { const q = o.hair === 'wild' ? T.fur([[300, 84], [386, 130], [404, 250], [392, 350], [340, 420]], 20, 4) : [[320, 84], [376, 140], [388, 240], [398, 340], [380, 424], [330, 440]]; T.form(curve([...q, [256, 430], ...flip(q).reverse()]), hairCol, { w: 8 }); }
  if (o.hair === 'bun') T.form(curve([[256, 20], [292, 32], [300, 66], [280, 96], [232, 96], [212, 66], [220, 32]]), hairCol, { w: 8 });
  // Vartalo
  const body = sym([[256, 380], [312, 388], [378 + wide, 412], [440 + wide, 452], [476 + wide, 560, 1], [256, 570]]);
  T.form(body, cloth, { w: 9 });
  const neck = sym([[256, 330], [304 + wide * 0.4, 336], [308 + wide * 0.4, 392], [286, 424], [256, 436]]);
  T.form(neck, sh(0.12), { w: 7, shade: 0.4, dx: 0, dy: 26 });
  const b = o.body;
  if (b === 'mail' || b === 'plate') { T.form(sym([[256, 408], [300, 398], [352, 408], [366, 560, 1], [256, 560]]), '#8d939b', { w: 7 }); ctx.save(); ctx.clip(body); ctx.strokeStyle = INK; ctx.globalAlpha = 0.6; ctx.lineWidth = 2.4; for (let y = 424; y < 540; y += 13) for (let x = 156 + (y % 2) * 8; x < 360; x += 16) { ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI); ctx.stroke(); } ctx.restore(); }
  if (b === 'plate') for (const f of SIDES) T.form(curve(f([[322, 402], [390, 398], [452, 440], [478, 510], [420, 500], [346, 470]])), '#9aa3ad', { w: 8, shade: 0.5 });
  if (b === 'tabard') { T.form(sym([[256, 440], [300, 400], [350, 404], [360, 560, 1], [256, 560]]), trim, { w: 8 }); T.form(sym([[256, 456, 1], [278, 482, 1], [256, 512, 1]]), '#e4c65a', { w: 5, shade: 0, light: 0 }); }
  if (b === 'tunic') { T.stroke([[222, 420], [256, 470], [290, 420]], 9); T.stroke([[256, 468], [256, 520]], 6); for (const y of [482, 502]) T.stroke([[242, y], [270, y + 6]], 5); }
  if (b === 'apron') { T.form(sym([[256, 446], [318, 440], [330, 560, 1], [256, 560]]), '#e8dfc6', { w: 7, shade: 0.25 }); T.both([[308, 446], [318, 416], [330, 396]], 8); }
  if (b === 'shawl') for (const f of SIDES) T.form(curve(f([[250, 470, 1], [286, 410], [330, 392], [420, 430], [452, 520], [340, 520]])), trim, { w: 8 });
  if (b === 'fur') for (const f of SIDES) { const q = T.fur([[270, 440], [316, 392], [400, 400], [468, 450]], 24, 5); T.form(curve(f([...q, [470, 500], [390, 470], [320, 450], [282, 500]])), trim, { w: 7 }); }
  if (b === 'robe') { for (const f of SIDES) T.form(curve(f([[256, 520, 1], [276, 440], [304, 394], [340, 398], [320, 460], [290, 560, 1], [256, 560, 1]])), trim, { w: 7 }); }
  if (b === 'noble') { for (const f of SIDES) T.form(curve(f([[262, 446], [300, 392], [360, 392], [400, 420], [350, 470], [300, 560, 1], [264, 560, 1]])), '#ece4d2', { w: 7, shade: 0.3 }); for (const [x, y] of [[318, 412], [352, 420], [330, 448], [308, 470], [296, 506]]) for (const q of [x, 512 - x]) dot(ctx, q, y, 5); T.both([[262, 446], [300, 420], [330, 396]], 6, '#d3a02f'); T.form(curve([[256, 462], [272, 478], [256, 496], [240, 478]]), '#b3261e', { w: 5, shade: 0.2, hatch: false }); }
  if (b === 'stripes') { ctx.save(); ctx.clip(body); ctx.fillStyle = trim; for (let y = 420; y < 540; y += 30) ctx.fill(curve([[60, y + 30], [256, y], [452, y + 30], [452, y + 44], [256, y + 14], [60, y + 44]])); ctx.restore(); T.line(body, 9); T.fill(neck, sh(0.12)); T.line(neck, 7); T.stroke([[206, 416], [256, 448], [306, 416]], 9); }
  if (b === 'rags') { for (const [x, y] of [[330, 440], [190, 470], [370, 480]]) { T.stroke([[x, y], [x + 14, y + 20], [x + 4, y + 44]], 8); } T.form(sym([[256, 392], [310, 384], [322, 404], [300, 424], [256, 430]]), '#6b6f75', { w: 8, shade: 0.5 }); T.stroke([[256, 430], [262, 470], [252, 520]], 12); }
  if (b === 'cloak') { for (const f of SIDES) T.form(curve(f([[262, 450], [300, 392], [370, 396], [460, 452], [500, 560, 1], [330, 560, 1]])), trim, { w: 8 }); T.form(curve([[256, 432], [276, 446], [270, 470], [256, 482], [242, 470], [236, 446]]), '#b9c1c4', { w: 6, shade: 0.3, hatch: false }); T.stroke([[256, 438], [250, 458], [258, 476]], 4); }
  // Korvat
  const ear = elf ? [[340, 232], [366, 190], [412, 128, 1], [394, 208], [368, 262], [344, 270]] : half ? [[342, 228], [366, 204], [392, 178, 1], [388, 226], [366, 262], [344, 268]] : [[340, 226], [364, 212], [378, 228], [370, 258], [354, 276], [340, 268]];
  if (!['hood', 'coif'].includes(o.hat)) for (const f of SIDES) { T.form(curve(f(ear)), skin, { w: 7 }); T.stroke(f(elf ? [[352, 252], [370, 214], [394, 166]] : [[350, 250], [360, 230], [368, 232]]), 5); }
  // Kasvot
  const faces = { dwarf: [[256, 100], [322, 108], [362, 152], [366, 220], [362, 280], [336, 340], [296, 376], [256, 384]], elf: [[256, 92], [308, 102], [342, 146], [346, 214], [334, 272], [308, 330], [276, 372], [256, 380]], halfling: [[256, 108], [318, 116], [354, 160], [362, 226], [354, 288], [320, 340], [286, 364], [256, 368]] };
  const half2 = faces[race] ?? (fem ? [[256, 98], [312, 106], [346, 150], [350, 216], [340, 276], [312, 330], [278, 368], [256, 374]] : o.jaw === 'wide' ? [[256, 98], [316, 106], [352, 150], [356, 220], [354, 290], [332, 344], [292, 380], [256, 384]] : [[256, 98], [314, 106], [348, 150], [352, 220], [344, 284], [320, 340], [286, 378], [256, 386]]), face = sym(half2);
  T.form(face, skin, { w: 9, inside: () => { ctx.fillStyle = sh(o.gaunt ? 0.42 : 0.18); for (const f of SIDES) { ctx.fill(curve(f([[276, 216], [306, 200], [336, 208], [334, 240], [306, 250], [280, 242]]))); if (o.gaunt || race === 'zombie') ctx.fill(curve(f([[340, 272], [318, 290], [310, 320], [324, 344], [360, 300]]))); } if (fem || half) { ctx.fillStyle = 'rgba(205,80,60,.28)'; for (const x of [312, 200]) { ctx.beginPath(); ctx.ellipse(x, 284, 24, 15, 0, 0, TAU); ctx.fill(); } } } });
  // Silmät
  for (const f of SIDES) {
    const y = 226, big = fem || elf || half ? 2 : 0, X = x => f([[x, 0]])[0][0];
    if (race === 'wraith' || o.glow) { const s = curve(f([[276, y + 4, 1], [300, y - 12], [332, y - 10, 1], [320, y + 10], [296, y + 12]])); T.fill(s, INK); const g = ctx.createRadialGradient(X(306), y, 1, X(306), y, 26); g.addColorStop(0, '#fff'); g.addColorStop(0.35, o.glow ?? '#a8e8f0'); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.save(); ctx.clip(s); ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 512); ctx.restore(); }
    else {
      const s = curve(f(elf ? [[278, y + 6, 1], [300, y - 11], [336, y - 14, 1], [322, y + 8], [298, y + 12]] : [[276, y + 4, 1], [292, y - 10 - big], [314, y - 11 - big], [332, y + 1, 1], [316, y + 11 + big], [292, y + 11 + big]]));
      T.fill(s, race === 'zombie' ? '#d9d8b0' : '#f7f1e2'); ctx.save(); ctx.clip(s); dot(ctx, X(305), y, 11.5 + big, o.eye ?? '#6b4a2a'); if (race !== 'zombie') dot(ctx, X(305), y, 5.5); dot(ctx, X(305) - 4, y - 5, 2.6, '#fff'); ctx.restore();
      T.line(s, 4); T.stroke(f([[272, y + 5], [294, y - 13 - big], [318, y - 13 - big], [338, y + 1]]), fem ? 10 : 8);
      if (fem) T.stroke(f([[330, y - 4], [340, y - 10], [348, y - 14]]), 6);
    }
    const bc = o.hair === 'bald' && !o.beard ? sh(0.7) : mix(hairCol, INK, 0.35), an = o.mood === 'stern' ? 12 : o.mood === 'sad' ? -12 : 2;
    T.stroke(f([[272, 194 + an], [300, 182], [344, 194 - an / 3]]), fem || elf ? 10 : dw ? 20 : 15, bc);
    T.stroke(f([[282, 248], [304, 254], [326, 246]]), o.old || o.gaunt || dw ? 6 : 3.5);
    if (o.old) { T.stroke(f([[338, 214], [350, 208]]), 5); T.stroke(f([[338, 226], [352, 228]]), 5); }
  }
  if (o.mood === 'stern') { T.stroke([[246, 200], [250, 186], [246, 172]], 6); T.stroke([[266, 200], [262, 186], [266, 172]], 6); }
  if (o.old || o.gaunt) { T.stroke([[210, 146], [256, 140], [302, 146]], 5); T.stroke([[218, 162], [256, 157], [294, 162]], 5); }
  // Nenä
  const nw = dw ? 30 : half ? 22 : fem || elf ? 15 : 21;
  T.stroke([[264, 214], [268, 246], [256 + nw, 276]], 6); T.stroke([[256 - nw, 276], [246, 288], [256, 292], [266, 288], [256 + nw, 276]], dw ? 11 : 8);
  if (dw) T.form(curve([[256, 236], [276, 254], [286, 278], [270, 294], [242, 294], [226, 278], [236, 254]]), mix(skin, '#c0452f', 0.25), { w: 7, shade: 0.3, dx: -8, dy: -8, hatch: false });
  T.both([[290, 288], [308, 308], [312, 330]], o.old || o.gaunt ? 6 : 3.5);
  // Suu
  if (race === 'zombie') { T.form(curve([[210, 328, 1], [256, 316], [304, 324, 1], [292, 350], [256, 358], [220, 350]]), '#2a0f12', { w: 7, shade: 0, light: 0 }); for (const x of [226, 242, 270, 288]) T.form(curve([[x - 6, 322], [x + 6, 322], [x + 4, 337], [x - 4, 337]]), '#cdbf8a', { w: 3.5, shade: 0, light: 0 }); }
  else if (fem || elf) { T.fill(curve([[226, 326, 1], [246, 318], [256, 322], [266, 318], [286, 326, 1], [256, 340]]), fem ? '#b04a44' : sh(0.35)); T.stroke([[222, 325], [256, 329], [290, 325]], 6); }
  else if (o.mood === 'happy') { T.form(curve([[212, 316, 1], [256, 326], [300, 316, 1], [284, 340], [256, 348], [228, 340]]), '#5a1a18', { w: 6, shade: 0, light: 0 }); T.fill(curve([[224, 322], [256, 330], [288, 322], [280, 333], [256, 338], [232, 333]]), '#f4ecd8'); }
  else T.stroke(o.mood === 'stern' ? [[216, 330], [256, 322], [296, 330]] : [[216, 324], [256, 329], [296, 322]], 8);
  if (!o.beard && race !== 'zombie') T.stroke([[240, 350], [256, 354], [272, 350]], 5);
  // Parta
  const bd = o.beard, bcol = o.beardCol ?? hairCol;
  if (bd === 'stubble') { ctx.save(); ctx.clip(face); for (let i = 0; i < 230; i++) { const a = T.rnd() * Math.PI, r = 74 + T.rnd() * 60; const x = 256 + Math.cos(a) * r * 0.85, y = 266 + Math.sin(a) * r; if (y > 296 && !(Math.abs(x - 256) < 44 && y < 340)) dot(ctx, x, y, 2.2); } ctx.restore(); }
  if (['full', 'long', 'dwarf'].includes(bd)) {
    const low = { full: 420, long: 490, dwarf: 520 }[bd], sd = dw ? 372 : 354;
    const out = [[sd - 6, 236, 1], [sd, 290], [sd - 14, 352], ...T.fur([[sd - 30, 380], [300, low - 14], [262, low]], 14, 3)], inn = [[sd - 26, 268], [312, 304], [256, 300]];
    T.form(curve([...out, [256, low + 6], ...flip(out).reverse(), ...flip(inn).slice(0, 2), ...inn.slice().reverse().slice(0, 1), inn[1], inn[0]]), bcol, { w: 8 });
    T.fill(curve([[224, 330, 1], [256, 322], [288, 330, 1], [256, 344]]), '#5a1f1a'); T.line(curve([[224, 330, 1], [256, 322], [288, 330, 1], [256, 344]]), 5);
    for (const [x, y] of [[276, 366], [300, 350], [326, 316], [262, 392], [290, 396]]) T.both([[x, y], [x + 4, y + 20], [x - 4, y + 42]], 6);
    if (bd === 'dwarf') for (const f of SIDES) { T.form(curve(f([[288, 420], [312, 414], [320, 450], [308, 520], [288, 520], [282, 460]])), mix(bcol, '#fff0c0', 0.12), { w: 7 }); for (const y of [440, 462, 484]) T.stroke(f([[286, y], [302, y + 8], [318, y]]), 5); T.form(curve(f([[282, 492], [318, 490], [320, 508], [284, 510]])), '#d3a02f', { w: 5, shade: 0.3, hatch: false }); }
  }
  if (['full', 'long', 'dwarf', 'moustache', 'goatee'].includes(bd)) for (const f of SIDES) T.form(curve(f([[256, 298, 1], [282, 296], [314, 314], [bd === 'dwarf' ? 344 : 326, bd === 'moustache' ? 322 : 346, 1], [294, 330], [256, 318, 1]])), mix(bcol, '#fff0c0', 0.1), { w: 6, shade: 0.3, hatch: false });
  if (bd === 'goatee') T.form(sym([[256, 344], [276, 344], [280, 372], [264, 404], [256, 414, 1]]), bcol, { w: 6 });
  // Hiukset edessä
  const h = o.hair, top = [[256, 66], [322, 74], [370, 126], [374, 200]];
  if (['short', 'long', 'bun', 'side'].includes(h)) {
    const line = h === 'short' ? [[350, 236, 1], [342, 176], [308, 142], [256, 136]] : h === 'side' ? [[352, 232, 1], [346, 180], [330, 150], [256, 128]] : [[352, 262, 1], [338, 190], [300, 142], [256, 112, 1]];
    if (h === 'side') T.form(curve([...top, ...line.slice(0, 3), [250, 156], [196, 130], [170, 180], [160, 232, 1], ...flip(top).reverse().slice(0, 3)]), hairCol, { w: 8 });
    else T.form(curve([...top, ...line, ...flip(line).reverse().slice(1), ...flip(top).reverse().slice(0, 3)]), hairCol, { w: 8 });
    for (const [x, y, d] of [[276, 84, 10], [306, 96, 18], [334, 118, 20]]) T.both([[x, y], [x + d * 0.7, y + 18], [x + d, y + 40]], 5);
    if (elf) for (const f of SIDES) { T.form(curve(f([[344, 250], [362, 262], [368, 340], [360, 420], [344, 420], [346, 330]])), hairCol, { w: 6 }); }
  }
  if (h === 'curls' || h === 'wild') { const pts = [[366, 232], [382, 186], [366, 138], [332, 100], [290, 78], [246, 74], [200, 86], [160, 118], [136, 166], [138, 214], [150, 236]]; for (const [i, [x, y]] of pts.entries()) { const r = 30 - (i % 2) * 4; const p = new Path2D(); p.arc(x, y, r, 0, TAU); T.form(p, hairCol, { w: 7, hatch: false }); } for (const [x, y] of [[326, 134], [284, 116], [240, 112], [196, 124]]) { const p = new Path2D(); p.arc(x, y, 26, 0, TAU); T.form(p, mix(hairCol, '#fff0c0', 0.08), { w: 6, hatch: false }); T.stroke([[x - 10, y + 6], [x, y - 10], [x + 12, y]], 5); } }
  if (h === 'fringe') { T.form(curve([[362, 262, 1], [376, 200], [366, 136], [340, 112], [352, 180], [344, 236]]), hairCol, { w: 7 }); T.form(curve(flip([[362, 262, 1], [376, 200], [366, 136], [340, 112], [352, 180], [344, 236]])), hairCol, { w: 7 }); }
  if (h === 'strands') for (const [x, d] of [[196, -14], [226, -6], [262, 4], [296, 10], [324, 16]]) T.stroke([[x, 96], [x + d, 130], [x + d * 2, 176]], 11, hairCol);
  // Päähine
  const H = o.hat, hc = o.hatCol ?? cloth;
  if (H === 'hood') { const q = [[256, 22, 1], [330, 48], [398, 120], [414, 230], [404, 340], [430, 432], [372, 430], [336, 386], [366, 300], [372, 210], [346, 134], [302, 104], [256, 96]]; T.form(curve([...q, ...flip(q).reverse()]), hc, { w: 9 }); T.both([[390, 140], [402, 230], [388, 330]], 7); T.both([[316, 58], [368, 110], [388, 176]], 5); if (o.shadow) { ctx.save(); ctx.clip(face); const g = ctx.createLinearGradient(0, 96, 0, 270); g.addColorStop(0, `rgba(12,6,14,${o.shadow})`); g.addColorStop(1, 'rgba(12,6,14,0)'); ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 512); ctx.restore(); } if (o.sigil) { T.stroke([[256, 38], [256, 64], [256, 88]], 8, o.sigil); T.stroke([[238, 56], [256, 70], [274, 56]], 7, o.sigil); } }
  if (H === 'kettle') { T.form(sym([[256, 52], [312, 60], [350, 104], [356, 160], [256, 170]]), '#8b929b', { w: 9, shade: 0.5 }); T.form(sym([[256, 146], [340, 150], [414, 176], [420, 190], [340, 184], [256, 182]]), '#a3abb4', { w: 8, shade: 0.4, dy: -8, dx: -4, hatch: false }); T.stroke([[256, 54], [256, 100], [256, 146]], 6); for (const x of [290, 330]) for (const q of [x, 512 - x]) dot(ctx, q, 164, 4); T.both([[348, 186], [340, 290], [292, 384]], 9); }
  if (H === 'nasal') { T.form(sym([[256, 26, 1], [272, 44], [336, 86], [368, 142], [372, 200, 1], [320, 184], [256, 180]]), '#8b929b', { w: 9, shade: 0.5 }); T.form(sym([[256, 160], [318, 164], [374, 184], [376, 208], [316, 190], [274, 188], [270, 258], [256, 272]]), '#b0863c', { w: 7, shade: 0.4, dx: -6, dy: -8, hatch: false }); for (const x of [292, 334]) for (const q of [x, 512 - x]) dot(ctx, q, 177, 4); }
  if (H === 'coif') { const q = [[256, 70], [322, 82], [368, 140], [376, 230], [368, 320], [400, 420], [330, 430], [300, 400], [340, 330], [346, 220], [320, 150], [256, 130]], p = curve([...q, ...flip(q).reverse()]); T.form(p, '#858c95', { w: 9 }); ctx.save(); ctx.clip(p); ctx.strokeStyle = INK; ctx.globalAlpha = 0.55; ctx.lineWidth = 2.4; for (let y = 76; y < 440; y += 13) for (let x = 100 + (y % 2) * 8; x < 412; x += 16) { ctx.beginPath(); ctx.arc(x, y, 7, 0, Math.PI); ctx.stroke(); } ctx.restore(); }
  if (H === 'widehat') { T.form(sym([[256, 34], [304, 40], [330, 90], [338, 146], [256, 156]]), hc, { w: 9 }); T.form(sym([[256, 138], [350, 134], [446, 116], [462, 136], [380, 176], [256, 186]]), mix(hc, '#fff0c0', 0.1), { w: 9 }); T.form(sym([[256, 122], [334, 118], [338, 144], [256, 150]]), trim, { w: 6, shade: 0.2, hatch: false }); if (o.feather) { T.form(curve([[330, 134], [360, 80], [414, 44, 1], [404, 96], [350, 142]]), o.feather, { w: 6 }); T.stroke([[338, 132], [368, 92], [404, 54]], 5); } }
  if (H === 'cap') { T.form(curve([[140, 160], [164, 96], [230, 66], [320, 60], [392, 86], [410, 126], [374, 150], [360, 178], [256, 158], [150, 184]]), hc, { w: 9 }); T.stroke([[180, 128], [240, 98], [330, 96]], 6); T.stroke([[340, 150], [366, 124], [384, 98]], 6); if (o.feather) { T.form(curve([[164, 130], [120, 90], [96, 40, 1], [150, 66], [186, 116]]), o.feather, { w: 6 }); } }
  if (H === 'scarf') { T.form(sym([[256, 62], [326, 74], [370, 130], [372, 210], [356, 250, 1], [344, 180], [300, 138], [256, 128]]), hc, { w: 9 }); T.both([[288, 78], [330, 110], [352, 164]], 6); T.form(curve([[236, 370], [276, 370], [300, 420], [262, 404], [216, 424]]), hc, { w: 7 }); T.both([[354, 246], [330, 320], [274, 374]], 13, mix(hc, INK, 0.25)); }
  if (H === 'bandana') { T.form(sym([[256, 62], [324, 74], [366, 124], [368, 184], [256, 164]]), hc, { w: 9 }); T.stroke([[158, 142], [250, 118], [348, 138]], 6); T.form(curve([[364, 170], [404, 160], [440, 200, 1], [400, 196], [414, 236, 1], [366, 190]]), hc, { w: 7 }); for (const [x, y] of [[210, 100], [270, 92], [318, 116], [180, 140], [246, 142]]) dot(ctx, x, y, 5, '#efe4cc'); }
  if (H === 'circlet') { T.both([[256, 158], [310, 154], [348, 168]], 13); T.both([[256, 158], [310, 154], [348, 168]], 7, '#d9dfe2'); T.form(curve([[256, 144], [268, 160], [256, 180], [244, 160]]), o.gem ?? '#4aa3b5', { w: 5, shade: 0.2, hatch: false }); }
  if (H === 'dwarfhelm') { T.form(sym([[256, 46], [322, 58], [370, 110], [380, 190], [256, 168]]), '#8b929b', { w: 9, shade: 0.5 }); T.form(sym([[256, 146], [330, 152], [386, 176], [388, 206], [326, 186], [276, 182], [274, 230], [256, 244]]), '#c08a34', { w: 7, shade: 0.4, dx: -6, dy: -8, hatch: false }); T.form(sym([[256, 34], [278, 44], [280, 152], [256, 156]]), '#c08a34', { w: 7, shade: 0.4, hatch: false }); for (const x of [306, 350]) for (const q of [x, 512 - x]) dot(ctx, q, 172, 4.5); }
  if (H === 'crown') { T.form(curve([[156, 156, 1], [146, 72, 1], [190, 116, 1], [214, 56, 1], [240, 108, 1], [256, 40, 1], [272, 108, 1], [298, 56, 1], [322, 116, 1], [366, 72, 1], [356, 156, 1], [256, 170]]), '#d3a02f', { w: 8, shade: 0.4 }); for (const x of [200, 256, 312]) T.form(curve([[x, 128], [x + 9, 140], [x, 152], [x - 9, 140]]), '#b3261e', { w: 4, shade: 0, light: 0 }); }
  if (o.patch) { T.stroke([[150, 160], [230, 196], [352, 262]], 9); T.form(curve([[276, 204], [308, 198], [340, 208], [336, 246], [308, 260], [280, 244]]), '#221c1a', { w: 6, shade: 0 }); }
  if (o.mask) { const p = curve([[150, 262], [200, 268], [256, 256], [312, 268], [362, 262], [350, 330], [300, 392], [256, 430, 1], [212, 392], [162, 330]]); T.form(p, o.mask, { w: 9 }); T.stroke([[190, 288], [220, 310], [210, 350]], 7); T.stroke([[300, 284], [290, 330], [310, 350]], 7); }
  if (o.scar) { T.stroke([[196, 184], [208, 250], [188, 306]], 10, mix(skin, '#d8705a', 0.4)); T.stroke([[196, 184], [208, 250], [188, 306]], 4); }
  if (o.stitches) { T.stroke([[300, 108], [288, 140], [302, 172]], 7); for (const y of [118, 136, 154]) T.stroke([[282, y], [308, y + 4]], 5); T.dots(face, 80, 4, 0.4); }
  if (o.tattoo) for (const y of [266, 284]) T.both([[300, y], [322, y + 8], [344, y - 4]], 7, o.tattoo);
}

const PEOPLE = {
  townsman: ['folk', v => [{ hair: 'short', beard: 'stubble', body: 'tunic', cloth: '#7d6a45', hairCol: HAIR[0] }, { hair: 'bald', beard: 'full', body: 'tunic', cloth: '#5d6e52', hairCol: HAIR[3], old: true }, { hair: 'side', body: 'tunic', cloth: '#8a5140', hairCol: HAIR[2], hat: 'cap', hatCol: '#4f5a3a', beard: 'goatee' }][v]],
  townswoman: ['folk', v => [{ fem: true, hair: 'long', body: 'shawl', cloth: '#7f9099', trim: '#8f4a3c', hairCol: HAIR[2] }, { fem: true, hair: 'bun', body: 'apron', cloth: '#5f6f87', hairCol: HAIR[0] }, { fem: true, hat: 'scarf', hatCol: '#a5553f', body: 'shawl', cloth: '#6a5a44', trim: '#b89a5c', old: true, hairCol: HAIR[3] }][v]],
  innkeeper: ['folk', v => [{ hair: 'bald', beard: 'moustache', body: 'apron', cloth: '#8a4a34', mood: 'happy', jaw: 'wide', hairCol: HAIR[2] }, { fem: true, hair: 'bun', body: 'apron', cloth: '#7a3d4a', hairCol: HAIR[5] }, { hair: 'short', beard: 'full', body: 'apron', cloth: '#4f6a5a', mood: 'happy', jaw: 'wide', hairCol: HAIR[1] }][v]],
  merchant: ['folk', v => [{ hair: 'short', beard: 'goatee', hat: 'cap', hatCol: '#7a2636', body: 'fur', cloth: '#6a2f4a', trim: '#6b4a2f', feather: '#e6ddc4', hairCol: HAIR[1] }, { fem: true, hair: 'bun', hat: 'circlet', gem: '#b3261e', body: 'fur', cloth: '#2f5a5f', trim: '#7d6246', hairCol: HAIR[0] }, { hair: 'side', beard: 'full', hat: 'widehat', hatCol: '#3c4a6a', trim: '#b08a3c', body: 'fur', cloth: '#4a4a72', hairCol: HAIR[3], old: true }][v]],
  noble: ['folk', v => [{ hair: 'long', beard: 'goatee', hat: 'crown', body: 'noble', cloth: '#7a1f2c', hairCol: HAIR[0], mood: 'stern' }, { fem: true, hair: 'long', hat: 'circlet', gem: '#3f7fc0', body: 'noble', cloth: '#2f4a7a', hairCol: HAIR[4] }, { hair: 'side', beard: 'moustache', body: 'noble', cloth: '#3f5a3c', hairCol: HAIR[1] }][v]],
  sailor: ['folk', v => [{ hat: 'bandana', hatCol: '#a5342c', beard: 'stubble', body: 'stripes', cloth: '#e2d9c2', trim: '#37506e', hairCol: HAIR[1] }, { hat: 'cap', hatCol: '#2f4660', beard: 'full', body: 'stripes', cloth: '#e2d9c2', trim: '#7a3230', hairCol: HAIR[3], old: true }, { hat: 'bandana', hatCol: '#3a5a72', patch: true, beard: 'goatee', body: 'stripes', cloth: '#d8cba8', trim: '#4a4038', hairCol: HAIR[2] }][v]],
  priest: ['folk', v => [{ hair: 'bald', beard: 'long', body: 'robe', cloth: '#ddd3b8', trim: '#b08a3c', hairCol: '#d8d4c8', old: true }, { fem: true, hat: 'hood', hatCol: '#e4dcc6', body: 'robe', cloth: '#d8cfb4', trim: '#54779a', hairCol: HAIR[0] }, { hair: 'fringe', body: 'robe', cloth: '#6b4a32', trim: '#4a3222', hairCol: HAIR[0] }][v]],
  ranger: ['free', v => [{ hat: 'hood', hatCol: '#3f5a3a', beard: 'stubble', body: 'cloak', cloth: '#5a4a32', trim: '#3f5a3a', shadow: 0.45, hairCol: HAIR[1], mood: 'stern', eye: '#6a8290' }, { fem: true, hat: 'hood', hatCol: '#4a5a4a', body: 'cloak', cloth: '#4a3a2a', trim: '#4a5a4a', shadow: 0.3, hairCol: HAIR[0], eye: '#5d7a4a' }, { hair: 'long', beard: 'full', body: 'cloak', cloth: '#4a4438', trim: '#56604a', hairCol: HAIR[0], mood: 'stern', scar: true, eye: '#6a8290' }][v]],
  soldier: ['soldier', v => [{ hat: 'kettle', beard: 'stubble', body: 'tabard', cloth: '#7d838b', trim: '#2f4a78', mood: 'stern', hairCol: HAIR[0] }, { hat: 'nasal', beard: 'full', body: 'mail', cloth: '#3a5a86', mood: 'stern', hairCol: HAIR[2] }, { hat: 'coif', body: 'plate', cloth: '#4a5058', beard: 'moustache', mood: 'stern', hairCol: HAIR[1], scar: true }][v]],
  bandit: ['bandit', v => [{ hair: 'wild', mask: '#7a2b26', body: 'tunic', cloth: '#4f4436', mood: 'stern', hairCol: HAIR[1] }, { hat: 'hood', hatCol: '#4a4a38', beard: 'stubble', body: 'cloak', cloth: '#3f3a30', trim: '#4a4a38', shadow: 0.55, mood: 'stern', scar: true, hairCol: HAIR[0] }, { hat: 'bandana', hatCol: '#3f5148', patch: true, beard: 'full', body: 'fur', cloth: '#5a4030', trim: '#6a5038', mood: 'stern', hairCol: HAIR[5] }][v]],
  cultist: ['cult', v => [{ hat: 'hood', hatCol: '#5a1a2c', body: 'robe', cloth: '#4a1626', trim: '#2a0e18', shadow: 0.8, sigil: '#d8b04a', glow: '#e8402c', gaunt: true }, { hair: 'bald', tattoo: '#7a1420', body: 'robe', cloth: '#33213a', trim: '#5a1a2c', mood: 'stern', gaunt: true, eye: '#8a1a1a' }, { fem: true, hat: 'hood', hatCol: '#33213a', body: 'robe', cloth: '#2c1c34', trim: '#5a1a2c', shadow: 0.6, sigil: '#c9c4d8', tattoo: '#7a1420', hairCol: HAIR[1] }][v]],
  prisoner: ['folk', v => [{ hair: 'wild', beard: 'long', body: 'rags', cloth: '#8a8268', mood: 'sad', gaunt: true, hairCol: HAIR[3] }, { hair: 'short', beard: 'stubble', body: 'rags', cloth: '#7a705a', mood: 'sad', gaunt: true, hairCol: HAIR[0] }, { fem: true, hair: 'long', body: 'rags', cloth: '#837a68', mood: 'sad', hairCol: HAIR[0] }][v]],
  dwarf: ['free', v => [{ race: 'dwarf', hat: 'dwarfhelm', beard: 'dwarf', body: 'mail', cloth: '#6a4030', hairCol: HAIR[2], mood: 'stern' }, { race: 'dwarf', hair: 'bald', beard: 'dwarf', body: 'fur', cloth: '#4a5a6a', trim: '#5a4430', hairCol: HAIR[1], tattoo: '#35506a', mood: 'stern' }, { race: 'dwarf', hat: 'hood', hatCol: '#3f5a78', beard: 'dwarf', body: 'fur', cloth: '#5a4a3a', trim: '#7a6a58', hairCol: '#d4d0c6', old: true }][v]],
  elf: ['free', v => [{ race: 'elf', hair: 'long', hat: 'circlet', body: 'cloak', cloth: '#7d8f86', trim: '#4a6a5a', hairCol: '#d8bf7a', eye: '#3f7fa0' }, { race: 'elf', fem: true, hair: 'long', hat: 'circlet', gem: '#d8dfe8', body: 'robe', cloth: '#b9c6cc', trim: '#6a86a0', hairCol: '#2a2326', eye: '#6a8aa8' }, { race: 'elf', hair: 'long', body: 'cloak', cloth: '#5a5238', trim: '#5f6f3a', hairCol: '#7a4a2a', eye: '#5d8a4a', mood: 'stern' }][v]],
  halfling: ['free', v => [{ race: 'halfling', hair: 'curls', body: 'tunic', cloth: '#8a7a3a', mood: 'happy', hairCol: HAIR[0], eye: '#5a6a3a' }, { race: 'halfling', fem: true, hair: 'curls', body: 'apron', cloth: '#6a8a6a', hairCol: HAIR[2] }, { race: 'halfling', hair: 'curls', body: 'cloak', cloth: '#7a5a3a', trim: '#55663f', hairCol: HAIR[4], eye: '#4a6a8a' }][v]],
  zombie: ['undead', v => [{ race: 'zombie', hair: 'strands', body: 'rags', cloth: '#5a5a48', gaunt: true, stitches: true, hairCol: HAIR[1], skin: '#8fa07a' }, { race: 'zombie', hat: 'nasal', body: 'mail', cloth: '#4a4a40', gaunt: true, stitches: true, hairCol: HAIR[0], skin: '#9a9a80' }, { race: 'zombie', hair: 'strands', beard: 'long', body: 'rags', cloth: '#4f463c', gaunt: true, stitches: true, hairCol: HAIR[3], skin: '#7f8f8c' }][v]],
  cook: ['folk', v => [{ hat: 'cap', hatCol: '#e6dfcc', beard: 'moustache', body: 'apron', cloth: '#9a9484', jaw: 'wide', mood: 'happy', hairCol: HAIR[1] }, { fem: true, hat: 'scarf', hatCol: '#e2d8c0', body: 'apron', cloth: '#8f6a3c', jaw: 'wide', hairCol: HAIR[2] }, { hat: 'bandana', hatCol: '#dcd2b8', beard: 'full', body: 'apron', cloth: '#6d5a4a', mood: 'stern', hairCol: HAIR[0] }][v]],
  server: ['folk', v => [{ fem: true, hair: 'long', body: 'apron', cloth: '#4f7a5c', mood: 'happy', hairCol: HAIR[4] }, { hair: 'side', body: 'apron', cloth: '#4a6484', mood: 'happy', hairCol: HAIR[1] }, { fem: true, hat: 'scarf', hatCol: '#5a7f9a', body: 'apron', cloth: '#a0583f', mood: 'happy', hairCol: HAIR[0] }][v]],
};

function drawGhost(ctx, T, v) {
  const col = ['#a9c8cf', '#b9c4a8', '#8f9ac0'][v], glow = ['#e8ffff', '#f2ffd0', '#dfe4ff'][v];
  ctx.save(); ctx.globalAlpha = 0.93;
  const g = ctx.createRadialGradient(256, 230, 60, 256, 256, 250); g.addColorStop(0, glow); g.addColorStop(1, 'rgba(0,0,0,0)'); ctx.save(); ctx.globalAlpha = 0.55; ctx.fillStyle = g; ctx.fillRect(-50, -50, 612, 612); ctx.restore();
  for (const f of SIDES) T.form(curve(f([[330, 90, 1], [420, 150], [430, 240], [470, 300, 1], [420, 320], [450, 400], [496, 470, 1], [420, 460], [400, 560, 1], [300, 560], [300, 200]])), mix(col, '#10202a', 0.45), { w: 7, shade: 0.35 });
  const q = [[256, 50], [320, 62], [366, 120], [372, 210], [352, 290], [372, 380], [430, 450], [440, 560, 1]]; T.form(curve([...q, ...flip(q).reverse()]), col, { w: 8, shade: 0.35 });
  T.form(sym([[256, 100], [310, 114], [336, 170], [330, 250], [306, 330], [276, 384], [256, 390]]), mix(col, '#ffffff', 0.4), { w: 7, shade: 0.35 });
  for (const f of SIDES) { T.form(curve(f([[272, 230], [290, 196], [320, 192], [330, 224], [312, 256], [284, 258]])), '#0e1820', { w: 6, shade: 0, light: 0 }); const x = f([[302, 0]])[0][0], r = ctx.createRadialGradient(x, 226, 1, x, 226, 18); r.addColorStop(0, '#fff'); r.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = r; ctx.fillRect(x - 20, 206, 40, 40); T.stroke(f([[300, 264], [306, 300], [298, 336]]), 6); T.stroke(f([[270, 196], [300, 172], [330, 172]]), 7); T.stroke(f([[350, 330], [362, 400], [400, 470]]), 7); T.stroke(f([[300, 410], [310, 460], [330, 510]]), 7); }
  T.form(sym([[256, 288], [276, 300], [282, 336], [268, 366], [256, 370]]), '#0e1820', { w: 6, shade: 0, light: 0 }); T.both([[262, 254], [266, 268], [260, 276]], 5);
  if (v === 1) { ctx.fillStyle = INK; T.stroke([[120, 470], [200, 440], [256, 470], [320, 440], [400, 476]], 20); T.stroke([[120, 470], [200, 440], [256, 470], [320, 440], [400, 476]], 11, '#7d8378'); }
  if (v === 2) T.form(curve([[176, 116, 1], [168, 48, 1], [206, 82, 1], [230, 30, 1], [256, 76, 1], [282, 30, 1], [306, 82, 1], [344, 48, 1], [336, 116, 1], [256, 128]]), '#7f86a8', { w: 7, shade: 0.4 });
  ctx.restore();
}
function drawTroll(ctx, T, v) {
  const skin = ['#8b8f86', '#7a8a6a', '#8a7a6a'][v], dark = '#1a1218';
  T.form(sym([[256, 300], [360, 306], [470, 360], [560, 470], [560, 580, 1], [256, 580]]), skin, { w: 10 });
  for (const f of SIDES) { T.stroke(f([[330, 400], [390, 400], [440, 440]]), 8); T.form(curve(f([[352, 210], [400, 190], [428, 214], [414, 262], [366, 270]])), skin, { w: 8 }); T.stroke(f([[372, 246], [394, 220], [408, 222]]), 7); }
  const head = sym([[256, 96], [308, 92], [352, 118], [368, 176], [378, 250], [404, 320], [392, 390], [340, 436], [256, 446]]);
  T.form(head, skin, { w: 11 }); T.dots(head, 130, 4, 0.35);
  for (const [x, y, r] of [[330, 130, 11], [186, 150, 14], [170, 340, 12], [356, 372, 14], [300, 414, 9]]) { const p = new Path2D(); p.arc(x, y, r, 0, TAU); T.form(p, mix(skin, dark, 0.15), { w: 5, shade: 0.3, dx: -4, dy: -4, hatch: false }); }
  for (const f of SIDES) { const s = curve(f([[284, 212], [304, 202], [324, 210], [316, 224], [292, 226]])); T.form(s, ['#e8b83a', '#e06a2c', '#d8d060'][v], { w: 7, shade: 0, light: 0 }); dot(ctx, f([[304, 0]])[0][0], 214, 5); T.form(curve(f([[256, 206, 1], [268, 176], [320, 162], [372, 182, 1], [356, 204], [310, 194], [276, 212]])), mix(skin, dark, 0.18), { w: 8, shade: 0.4, dx: -4, dy: -12, hatch: false }); T.stroke(f([[300, 246], [330, 256], [350, 246]]), 7); }
  T.form(sym([[256, 196], [280, 214], [300, 264], [318, 300], [296, 326], [256, 330]]), mix(skin, '#a05a4a', 0.2), { w: 9, shade: 0.4, dx: -16, dy: -10 }); for (const x of [234, 278]) { ctx.fillStyle = INK; ctx.beginPath(); ctx.ellipse(x, 312, 11, 8, 0, 0, TAU); ctx.fill(); }
  T.form(curve([[156, 372, 1], [200, 350], [256, 356], [312, 350], [356, 372, 1], [320, 398], [256, 406], [192, 398]]), '#3a1514', { w: 9, shade: 0, light: 0 });
  for (const [x, h, w] of [[196, -34, 11], [222, -18, 9], [290, -20, 9], [318, -40, 12]]) T.form(curve([[x - w, 396, 1], [x, 396 + h * 1.3, 1], [x + w, 396, 1]]), '#d9cc9a', { w: 5, shade: 0.3, dx: -5, dy: 0, hatch: false }); for (const x of [242, 266]) T.form(curve([[x - 9, 356], [x + 9, 356], [x + 7, 374], [x - 7, 374]]), '#c9ba84', { w: 5, shade: 0, light: 0 });
  if (v === 0) for (const [x, y] of [[210, 96], [240, 84], [274, 82], [306, 92]]) T.stroke([[x, y + 14], [x - 6, y - 16], [x + 8, y - 40]], 9);
  if (v === 1) { for (const [x, y] of [[180, 120], [220, 92], [270, 86], [320, 104], [350, 146]]) { const p = curve(T.fur([[x - 30, y + 20], [x + 30, y + 14], [x - 30, y + 24]], 14, 3)); T.form(p, '#56703a', { w: 5, shade: 0.3 }); } }
  if (v === 2) for (const f of SIDES) T.form(curve(f([[318, 116, 1], [356, 88], [376, 38, 1], [396, 92], [360, 148, 1]])), '#cdbf95', { w: 8, shade: 0.4 });
}
function drawDemon(ctx, T, v) {
  const skin = ['#9a2a1c', '#3a2c30', '#7a3f1a'][v], dark = '#120508', fire = ['#ffc23a', '#ff7a22', '#ffe066'][v];
  // Liekit takana
  for (const [r, c] of [[1, '#c8401a'], [0.8, '#f08a24'], [0.58, '#ffd45a']]) { const p = T.fur([[40, 500], [70, 250], [160, 90], [256, 40], [352, 90], [442, 250], [472, 500]].map(([x, y]) => [256 + (x - 256) * (0.4 + r * 0.6), 300 + (y - 300) * (0.4 + r * 0.6)]), 60 * r, 3); T.fill(curve([...p, [256, 560]]), c); if (r === 1) T.line(curve([...p, [256, 560]]), 6); }
  T.form(sym([[256, 380], [340, 380], [440, 420], [520, 560, 1], [256, 560]]), skin, { w: 9, shade: 0.55 });
  for (const f of SIDES) T.form(curve(f([[300, 128, 1], [360, 130], [420, 104], [438, 50], [412, 4, 1], [476, 40], [486, 112], [440, 176], [352, 194, 1]])), '#2f2624', { w: 9, shade: 0.4 });
  for (const f of SIDES) for (const [a, b] of [[[380, 128], [396, 168]], [[414, 110], [446, 142]], [[434, 78], [474, 90]]]) T.stroke(f([a, [(a[0] + b[0]) / 2 + 4, (a[1] + b[1]) / 2], b]), 6, '#7a6a5a');
  for (const f of SIDES) T.form(curve(f([[344, 228], [380, 206], [420, 196, 1], [396, 246], [352, 270]])), skin, { w: 8 });
  const head = sym([[256, 118], [312, 122], [352, 162], [360, 224], [346, 290], [316, 350], [276, 404], [256, 412, 1]]); T.form(head, skin, { w: 10, shade: 0.55, inside: () => { ctx.fillStyle = mix(skin, dark, 0.5); for (const f of SIDES) ctx.fill(curve(f([[354, 262], [318, 288], [306, 340], [330, 350], [370, 290]]))); } });
  for (const f of SIDES) { const s = curve(f([[270, 246, 1], [296, 216], [340, 204, 1], [326, 238], [298, 250]])); T.fill(s, fire); T.line(s, 7); const x = f([[306, 0]])[0][0]; dot(ctx, x, 230, 5, '#7a1200'); T.form(curve(f([[260, 236, 1], [282, 200], [350, 170, 1], [346, 198], [300, 212]])), mix(skin, dark, 0.35), { w: 7, shade: 0, light: 0 }); T.stroke(f([[290, 280], [320, 300], [326, 330]]), 7); }
  for (const pts of [[[256, 130], [250, 160], [258, 190]], [[290, 134], [298, 158], [290, 176]], [[222, 134], [214, 158], [222, 176]], [[330, 300], [336, 270], [350, 254]]]) { T.stroke(pts, 9); T.stroke(pts, 5, fire); }
  T.form(sym([[256, 240], [270, 262], [280, 288], [256, 296]]), mix(skin, dark, 0.2), { w: 6, shade: 0.3, hatch: false }); for (const x of [246, 266]) dot(ctx, x, 286, 5);
  T.form(curve([[190, 314, 1], [224, 318], [256, 312], [288, 318], [322, 314, 1], [300, 356], [256, 376], [212, 356]]), fire, { w: 8, shade: 0, light: 0 });
  for (let x = 210; x <= 302; x += 18) { T.form(curve([[x - 8, 316, 1], [x, 338, 1], [x + 8, 316, 1]]), '#f3e8c8', { w: 4, shade: 0, light: 0 }); if (x > 215 && x < 300) T.form(curve([[x - 8, 366 - Math.abs(x - 256) * 0.25, 1], [x, 344, 1], [x + 8, 366 - Math.abs(x - 256) * 0.25, 1]]), '#f3e8c8', { w: 4, shade: 0, light: 0 }); }
}
function drawSpider(ctx, T, v) {
  const col = ['#3f3630', '#5a4a3a', '#2a2a36'][v], eye = ['#d8321f', '#e8b02c', '#8fd44a'][v], mark = ['#8a6a4a', '#c8a468', '#a5342c'][v];
  // Jalat
  for (const f of SIDES) for (const [a, b, c, w] of [[[330, 240], [430, 90], [500, 170], 30], [[346, 280], [470, 200], [520, 300], 30], [[340, 320], [470, 330], [500, 440], 30], [[320, 350], [410, 420], [410, 540], 28]]) { const seg = [a, [(a[0] + b[0]) / 2 + 6, (a[1] + b[1]) / 2 - 12], b, [(b[0] + c[0]) / 2 + 12, (b[1] + c[1]) / 2 - 8], c]; T.stroke(f(seg), w + 14); T.stroke(f(seg), w, col); T.stroke(f(seg.map(([x, y]) => [x - 4, y - 5])), w * 0.3, mix(col, '#fff0d0', 0.35)); for (const [x, y] of seg.slice(1, 4)) T.stroke(f([[x, y], [x + 12, y - 12], [x + 20, y - 26]]), 6); }
  const ab = T.fur([[256, 40], [340, 66], [372, 140], [344, 220], [256, 250], [168, 220], [140, 140], [172, 66], [256, 40]], 10, 5); T.form(curve(ab), col, { w: 9 });
  T.form(sym([[256, 74], [276, 100], [266, 124], [288, 152], [264, 176], [256, 204, 1]]), mark, { w: 5, shade: 0.2, hatch: false }); T.both([[310, 90], [330, 130], [322, 180]], 8, mark);
  const hd = T.fur([[256, 196], [330, 212], [362, 280], [340, 350], [256, 380], [172, 350], [150, 280], [182, 212], [256, 196]], 12, 5); T.form(curve(hd), mix(col, '#fff0d0', 0.12), { w: 9 });
  for (const [x, y, r] of [[284, 284, 22], [324, 268, 14], [292, 242, 12], [330, 300, 9]]) for (const q of [x, 512 - x]) { dot(ctx, q, y, r + 5); dot(ctx, q, y, r, eye); dot(ctx, q + r * 0.15, y + r * 0.15, r * 0.55, mix(eye, '#200808', 0.65)); dot(ctx, q - r * 0.35, y - r * 0.4, r * 0.26, '#fff'); }
  for (const f of SIDES) { T.form(curve(f([[262, 336], [296, 330], [310, 366], [298, 402], [268, 400]])), mix(col, '#fff0d0', 0.2), { w: 8 }); T.form(curve(f([[274, 398, 1], [300, 396, 1], [294, 440], [262, 470, 1], [272, 432]])), '#e6dcc0', { w: 7, shade: 0.4, dx: -6, dy: 0, hatch: false }); }
  T.stroke([[256, 474], [257, 490], [256, 504]], 9, '#a8d060');
}
function drawRat(ctx, T, v) {
  const coat = ['#6f665c', '#4a4440', '#9a8f84'][v], pink = '#c98f86', dark = mix(coat, '#17131a', 0.45), eye = ['#d8321f', '#e8b02c', '#d8321f'][v];
  const ruff = T.fur([[256, 180], [380, 230], [440, 330], [476, 540]], 24, 5); T.form(curve([...ruff, [256, 570, 1], ...flip(ruff).reverse()]), dark, { w: 9 });
  for (const f of SIDES) { T.form(curve(f([[306, 170], [330, 90], [396, 60], [440, 100], [428, 170], [364, 218]])), coat, { w: 9 }); T.form(curve(f([[334, 170], [350, 112], [394, 88], [418, 114], [406, 162], [362, 196]])), pink, { w: 5, shade: 0.35 }); if (v === 1) T.form(curve(f([[432, 120, 1], [404, 126], [436, 144, 1]])), dark, { w: 4, shade: 0, light: 0 }); }
  const ck = T.fur([[372, 200], [392, 270], [350, 340]], 16, 4), half = [[256, 134], [316, 144], [356, 172], ...ck, [316, 372], [284, 410], [256, 416]], face = curve([...half, ...flip(half).reverse().filter(([x]) => Math.abs(x - 256) > 0.5)]); T.form(face, coat, { w: 9 });
  T.form(sym([[256, 236], [286, 256], [312, 310], [322, 348], [296, 372], [256, 374]]), mix(coat, '#f4ecd8', 0.35), { w: 0, shade: 0.3, dx: -12, dy: -8 });
  for (const f of SIDES) { const x = f([[318, 0]])[0][0]; dot(ctx, x, 236, 24); dot(ctx, x, 236, 17, eye); dot(ctx, x, 236, 8); dot(ctx, x - 6, 229, 4.5, '#fff'); T.stroke(f([[276, 226], [304, 204], [346, 206]]), 10); T.stroke(f([[288, 264], [306, 300], [318, 338]]), 7); for (const [y, e] of [[318, 290], [332, 330], [346, 374]]) T.stroke(f([[304, y], [380, (y + e) / 2 - 6], [452, e]]), 5); for (const [a, b] of [[284, 156], [306, 170], [370, 290], [352, 316]]) T.stroke(f([[a, b], [a + 8, b + 14], [a + 6, b + 30]]), 6); }
  T.form(sym([[256, 288], [278, 292], [286, 306], [270, 322], [256, 326]]), pink, { w: 7, shade: 0.35, hatch: false }); T.stroke([[256, 326], [256, 340], [256, 350]], 7);
  T.form(curve([[206, 356, 1], [232, 350], [256, 354], [280, 350], [306, 356, 1], [286, 398], [256, 408], [226, 398]]), '#4a1416', { w: 7, shade: 0, light: 0 }); for (const x of [245, 267]) T.form(curve([[x - 10, 352], [x + 10, 352], [x + 8, 398], [x - 8, 398]]), '#e8cf7a', { w: 6, shade: 0.3, dx: -6, dy: 0, hatch: false });
  if (v === 1) { T.stroke([[178, 190], [196, 240], [186, 292]], 9, '#d8a08c'); T.stroke([[178, 190], [196, 240], [186, 292]], 4); }
}

const DRAW = {
  ...Object.fromEntries(Object.entries(PEOPLE).map(([k, [look, f]], n) => [k, [look, (ctx, T, v) => drawPerson(ctx, T, { skin: SKIN[(n + v * 3) % 4], ...f(v) })]])),
  orc: ['orc', drawOrc], troll: ['orc', drawTroll], skeleton: ['undead', drawSkeleton], ghost: ['undead', drawGhost], demon: ['demon', drawDemon], wolf: ['beast', drawWolf], spider: ['beast', drawSpider], rat: ['beast', drawRat],
};
export const TOKEN_KINDS = Object.keys(DRAW), TOKEN_VARIANTS = 3;
export function drawToken(kind, variant = 0, size = 512, leader = false) {
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const ctx = cv.getContext('2d'), [look, draw] = DRAW[kind], L = LOOKS[look], T = pen(ctx, variant * 97 + kind.length * 13 + 5); ctx.scale(size / 512, size / 512);
  const disc = new Path2D(); disc.arc(256, 256, 236, 0, TAU);
  ctx.save(); ctx.clip(disc);
  const g = ctx.createRadialGradient(220, 190, 30, 256, 256, 260); g.addColorStop(0, mix(L.bg, '#fff3d2', 0.6)); g.addColorStop(1, mix(L.bg, '#1a1210', 0.25)); ctx.fillStyle = g; ctx.fillRect(0, 0, 512, 512);
  T.dots(disc, 260, 3, 0.32);
  ctx.save(); ctx.translate(256, 292); ctx.scale(0.9, 0.9); ctx.translate(-256, -286);
  draw(ctx, T, variant); ctx.restore();
  const e = ctx.createRadialGradient(256, 256, 180, 256, 256, 240); e.addColorStop(0, 'rgba(15,8,5,0)'); e.addColorStop(1, 'rgba(15,8,5,.5)'); ctx.fillStyle = e; ctx.fillRect(0, 0, 512, 512);
  ctx.restore();
  // Kehys
  const ring = (r, w, c) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.beginPath(); ctx.arc(256, 256, r, 0, TAU); ctx.stroke(); };
  ring(238, 32, INK); ring(238, 20, leader ? '#d3a02f' : L.ring); ring(242, 4, leader ? '#fbe39a' : mix(L.ring, '#ffe9c0', 0.45));
  if (leader) for (let k = 0; k < 8; k++) { const a = k * TAU / 8 + TAU / 16; ctx.fillStyle = INK; ctx.beginPath(); ctx.arc(256 + Math.cos(a) * 238, 256 + Math.sin(a) * 238, 9, 0, TAU); ctx.fill(); ctx.fillStyle = '#b3261e'; ctx.beginPath(); ctx.arc(256 + Math.cos(a) * 238, 256 + Math.sin(a) * 238, 5.5, 0, TAU); ctx.fill(); }
  return cv;
}
