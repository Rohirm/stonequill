// Stonequill – oma luonnos kartan pohjaksi: karkea ruudukko, jonka käyttäjä maalaa editorissa.
// Kerroksen sketch = { cols, rows, cells }: cells on rivi kerrallaan luettu ruudukko lyhennettynä, kirjain ja toistojen määrä ("h12.3").
// Tämä tiedosto ei tunne generaattoria: vain ruudukon luku, kirjoitus ja maalaus.
export const SK = { none: 0, hall: 1, round: 2, cave: 3, corridor: 4, water: 5 };
const CODE = '.hockw';
export const SKETCH_TYPES = ['dungeon', 'cave', 'mixed'];
export const SKETCH_RE = /^(?:[.hockw]\d{0,4})*$/;

export function packSketch({ cols, rows, grid }) {
  let s = ''; for (let k = 0; k < grid.length;) { let n = 1; while (k + n < grid.length && grid[k + n] === grid[k] && n < 9999) n++; s += CODE[grid[k]] + (n > 1 ? n : ''); k += n; }
  return { cols, rows, cells: s };
}
export function unpackSketch(sk) {
  const grid = new Uint8Array(sk.cols * sk.rows); let k = 0;
  for (const [, c, n] of String(sk.cells).matchAll(/([.hockw])(\d*)/g)) { const e = Math.min(grid.length, k + (n ? Number(n) : 1)); grid.fill(CODE.indexOf(c), k, e); k = e; }
  return { cols: sk.cols, rows: sk.rows, grid };
}
export const sketchOk = sk => !!sk && typeof sk === 'object' && [sk.cols, sk.rows].every(v => Number.isInteger(v) && v >= 10 && v <= 120) && typeof sk.cells === 'string' && sk.cells.length <= 15000 && SKETCH_RE.test(sk.cells);
// Onko luonnoksessa jotain, mistä kartan voi tehdä
export const sketchUsed = sk => sketchOk(sk) && /[hockw]/.test(sk.cells);
// Sama luonnos toisen kokoisella kartalla. Käytävät siirretään myös ruutu kerrallaan, jottei kapea käytävä katkea pienennettäessä.
export function fitSketch(q, cols, rows) {
  if (q.cols === cols && q.rows === rows) return { ...q, grid: q.grid.slice() };
  const grid = new Uint8Array(cols * rows), at = (v, a, b) => Math.min(b - 1, Math.floor((v + 0.5) * b / a));
  for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) grid[y * cols + x] = q.grid[at(y, rows, q.rows) * q.cols + at(x, cols, q.cols)];
  for (let y = 0; y < q.rows; y++) for (let x = 0; x < q.cols; x++) { const v = q.grid[y * q.cols + x], k = at(y, q.rows, rows) * cols + at(x, q.cols, cols); if (v === SK.corridor && !grid[k]) grid[k] = v; }
  return { cols, rows, grid };
}
// Luonnoksen sisältöä vastaava karttatyyppi: kalusteet, väki ja kuvaukset valitaan sen mukaan
export function sketchType(sk, type) {
  const built = /[hok]/.test(sk.cells), cave = /[cw]/.test(sk.cells);
  return built && cave ? 'mixed' : built && type === 'cave' ? 'mixed' : cave && type === 'dungeon' ? 'mixed' : type;
}

// ---------- Maalaus ----------
// Käytävä ei peitä muita alueita, joten sen voi vetää salista toiseen; muut siveltimet korvaavat vanhan.
export function paintCell(q, x, y, v) {
  if (x < 0 || y < 0 || x >= q.cols || y >= q.rows) return;
  const k = y * q.cols + x; if (v === SK.corridor && q.grid[k] !== SK.none) return; q.grid[k] = v;
}
// Suorakaide kulmasta kulmaan; pyöreä sali on ellipsi samassa laatikossa
export function paintRect(q, x0, y0, x1, y1, v) {
  const ax = Math.min(x0, x1), bx = Math.max(x0, x1), ay = Math.min(y0, y1), by = Math.max(y0, y1), w = bx - ax + 1, h = by - ay + 1;
  for (let y = ay; y <= by; y++) for (let x = ax; x <= bx; x++)
    if (v !== SK.round || ((x - ax + 0.5) / w * 2 - 1) ** 2 + ((y - ay + 0.5) / h * 2 - 1) ** 2 <= 1.02) paintCell(q, x, y, v);
}
// Siveltimen veto pisteestä toiseen. Yhden ruudun viiva etenee aina sivuttain tai pystyyn, joten käytävä ei katkea kulmissa.
export function paintLine(q, x0, y0, x1, y1, v, size = 1) {
  const dab = (x, y) => {
    if (size <= 1) return paintCell(q, x, y, v);
    const r = size / 2, o = size % 2 ? 0.5 : 0; for (let b = -Math.ceil(r); b <= r; b++) for (let a = -Math.ceil(r); a <= r; a++) if ((a + 0.5 - o) ** 2 + (b + 0.5 - o) ** 2 <= r * r + 0.3) paintCell(q, x + a, y + b, v);
  };
  let x = x0, y = y0; dab(x, y);
  const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0), sx = Math.sign(x1 - x0), sy = Math.sign(y1 - y0);
  for (let i = 0, j = 0; i < dx || j < dy;) { if (j >= dy || (i < dx && (i + 0.5) * dy < (j + 0.5) * dx)) { x += sx; i++; } else { y += sy; j++; } dab(x, y); }
}
// Valmiin kartan pohja luonnokseksi (kartta: generaattorin BUILT = 1, CAVE = 2)
export function sketchFromMap(m) {
  const q = { cols: m.cols, rows: m.rows, grid: new Uint8Array(m.cols * m.rows) }, bridge = new Set((m.crossings ?? []).flatMap(c => c.cells.slice(1, -1).map(([x, y]) => y * m.cols + x)));
  for (let k = 0; k < q.grid.length; k++) {
    if (m.grid[k] === 1) { const r = m.rooms.find(o => o.id === m.room[k]); q.grid[k] = !r || r.corridor ? SK.corridor : r.shape === 'rect' ? SK.hall : SK.round; }
    else if (m.grid[k] === 2) q.grid[k] = m.wet?.[k] || bridge.has(k) ? SK.water : SK.cave;
  }
  // Pylväiden ja muiden pienten tukien kohdat ovat salin lattiaa: kolo täyttyy, kun vastakkaisilla puolilla on samaa salia
  const C = m.cols, hall = k => q.grid[k] === SK.hall || q.grid[k] === SK.round, fill = [];
  for (let y = 1; y < m.rows - 1; y++) for (let x = 1; x < C - 1; x++) { const k = y * C + x; if (!q.grid[k] && hall(k - 1) && m.room[k - 1] === m.room[k + 1] && hall(k - C) && m.room[k - C] === m.room[k + C]) fill.push([k, q.grid[k - 1]]); }
  for (const [k, v] of fill) q.grid[k] = v;
  return q;
}
