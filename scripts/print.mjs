// Kartan tulostus: arkkien jako miniatyyrimittakaavassa ja PDF-tiedosto ilman ulkoisia kirjastoja. Ei käytä Foundrya.
export const PAPERS = { a4: [210, 297], a3: [297, 420], letter: [215.9, 279.4] };
// Ruudun koko millimetreinä tai fitN = koko kartta enintään N × N arkille
export const PRINT_SCALES = ['25.4', '20', '15', '10', 'fit1', 'fit2', 'fit3'];
const MARGIN = 8, GLUE = 6, WALK = v => v === 1 || v === 2 || v === 3;

/** Ruudut, joissa on jotain tulostettavaa: lattia, maa tai vesi ja niiden naapurit. Kallio, umpimuuri ja ilma jäävät pois. */
export function usedCells(m) {
  const C = m.cols, R = m.rows, out = new Uint8Array(C * R); if (m.area) return out.fill(1);
  for (let k = 0; k < C * R; k++) if (WALK(m.grid[k])) { const x = k % C, y = (k / C) | 0; for (let b = Math.max(0, y - 1); b <= Math.min(R - 1, y + 1); b++) for (let a = Math.max(0, x - 1); a <= Math.min(C - 1, x + 1); a++) out[b * C + a] = 1; }
  return out;
}
/** Tulostettavan alueen rajat ruutuina [x0, y0, x1, y1]. */
export function usedBox(used, C, R) {
  let x0 = C, y0 = R, x1 = 0, y1 = 0; used.forEach((u, k) => { if (!u) return; const x = k % C, y = (k / C) | 0; x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1); });
  return x1 > x0 ? [x0, y0, x1, y1] : [0, 0, C, R];
}
const sheetName = (row, col) => `${row < 26 ? '' : String.fromCharCode(64 + Math.floor(row / 26))}${String.fromCharCode(65 + row % 26)}${col + 1}`;

/** Yksi suunta: montako arkkia, ja arkin oma osuus millimetreinä. Saumat ovat ruutujen rajoilla, jos ruutuun mahtuu. */
function along(len, room, cell, grid) {
  if (len <= room + 1e-6) return { n: 1, step: len };
  const free = room - GLUE, step = grid && cell <= free ? Math.floor(free / cell + 1e-9) * cell : free;
  return { n: 1 + Math.ceil((len - room) / step - 1e-9), step };
}
function arrange(used, C, R, box, cell, W, H, grid) {
  const room = [W - 2 * MARGIN, H - 2 * MARGIN], w = (box[2] - box[0]) * cell, h = (box[3] - box[1]) * cell, X = along(w, room[0], cell, grid), Y = along(h, room[1], cell, grid), pages = []; let empty = 0;
  for (let row = 0; row < Y.n; row++) for (let col = 0; col < X.n; col++) {
    const x = col * X.step, y = row * Y.step, pw = Math.min(room[0], w - x), ph = Math.min(room[1], h - y); let any = false;
    // Arkin oma osuus ilman liimausvaraa: pelkkää kalliota sisältävää arkkia ei tulosteta
    const ex = col + 1 < X.n ? X.step : pw, ey = row + 1 < Y.n ? Y.step : ph;
    for (let j = Math.floor(box[1] + y / cell + 1e-6); j < box[1] + (y + ey) / cell - 1e-6 && !any; j++) for (let i = Math.floor(box[0] + x / cell + 1e-6); i < box[0] + (x + ex) / cell - 1e-6; i++) if (used[j * C + i]) { any = true; break; }
    if (!any) { empty++; continue; }
    pages.push({ row, col, name: sheetName(row, col), x, y, w: pw, h: ph, right: col + 1 < X.n ? X.step : null, down: row + 1 < Y.n ? Y.step : null, left: col > 0, up: row > 0 });
  }
  return { W, H, cell, box, nx: X.n, ny: Y.n, stepX: X.step, stepY: Y.step, w, h, pages, empty };
}
/** Arkkien jako. scale = PRINT_SCALES-arvo; arkki käännetään sen mukaan, kumpi vie vähemmän arkkeja. */
export function sheetPlan(used, C, R, { paper = 'a4', scale = '25.4' } = {}) {
  const [a, b] = PAPERS[paper] ?? PAPERS.a4, box = usedBox(used, C, R), turns = [[a, b], [b, a]], fit = /^fit(\d)$/.exec(scale);
  if (!fit) return turns.map(([W, H]) => arrange(used, C, R, box, Number(scale) || 25.4, W, H, true)).sort((p, q) => p.pages.length - q.pages.length)[0];
  const n = Number(fit[1]), size = (room, len) => (n * (room - 2 * MARGIN) - (n - 1) * GLUE) / len;
  return turns.map(([W, H]) => arrange(used, C, R, box, Math.min(size(W, box[2] - box[0]), size(H, box[3] - box[1])) * (1 - 1e-9), W, H, false)).sort((p, q) => q.cell - p.cell)[0];
}

/** Arkin nimi kohdassa (u, v), joka on 0–1 koko alueen leveydestä ja korkeudesta. */
export const sheetAt = (p, u, v) => sheetName(Math.min(p.ny - 1, Math.max(0, Math.floor(v * p.h / p.stepY))), Math.min(p.nx - 1, Math.max(0, Math.floor(u * p.w / p.stepX))));

// ---------- PDF ----------
const PT = 72 / 25.4, num = v => String(Math.round(v * 1000) / 1000);
// WinAnsi: Latin-1 ja muutama tavallinen merkki; muut kysymysmerkiksi
const WIN = { '€': 128, '‚': 130, '„': 132, '…': 133, 'Š': 138, 'Œ': 140, 'Ž': 142, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, 'š': 154, 'œ': 156, 'ž': 158, 'Ÿ': 159, '−': 45, '×': 215 };
export const pdfText = s => '<' + [...String(s).normalize('NFC')].map(c => { const k = WIN[c] ?? c.codePointAt(0); return (k < 32 || k > 255 ? 63 : k).toString(16).padStart(2, '0'); }).join('') + '>';
/** Sivun piirtokäskyt; mitat millimetreinä vasemmasta yläkulmasta. */
export function pageInk(H) {
  const ops = [], X = v => num(v * PT), Y = v => num((H - v) * PT);
  return { ops, image: (i, x, y, w, h) => ops.push(`q ${X(w)} 0 0 ${X(h)} ${X(x)} ${Y(y + h)} cm /I${i} Do Q`), line: (x0, y0, x1, y1, width = 0.2, dash = '') => ops.push(`q ${X(width)} w [${dash}] 0 d ${X(x0)} ${Y(y0)} m ${X(x1)} ${Y(y1)} l S Q`),
    text: (s, x, y, size = 8, bold = false) => ops.push(`BT /F${bold ? 2 : 1} ${num(size)} Tf ${X(x)} ${Y(y)} Td ${pdfText(s)} Tj ET`) };
}
/** pages = [{ W, H (mm), ops, images: [{ data: Uint8Array (JPEG), w, h }] }] → Uint8Array */
export function writePdf(pages, title = '') {
  const parts = [], at = [], enc = new TextEncoder(); let size = 0;
  const put = v => { const b = typeof v === 'string' ? enc.encode(v) : v; parts.push(b); size += b.length; };
  const obj = (id, head, data) => { at[id] = size; put(`${id} 0 obj\n${head}`); if (data) { put('\nstream\n'); put(data); put('\nendstream'); } put('\nendobj\n'); };
  put('%PDF-1.4\n'); put(new Uint8Array([37, 226, 227, 207, 211, 10]));
  let next = 6; const kids = [];
  for (const p of pages) {
    const ids = p.images.map(() => next++), body = next++, page = next++; kids.push(page);
    p.images.forEach((im, i) => obj(ids[i], `<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.data.length} >>`, im.data));
    const s = enc.encode(p.ops.join('\n')); obj(body, `<< /Length ${s.length} >>`, s);
    obj(page, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${num(p.W * PT)} ${num(p.H * PT)}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ${ids.map((id, i) => `/I${i} ${id} 0 R`).join(' ')} >> >> /Contents ${body} 0 R >>`);
  }
  obj(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>'); obj(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  obj(5, `<< /Title ${pdfText(title)} /Producer ${pdfText('Stonequill')} >>`);
  // PrintScaling None: tulostusikkuna ehdottaa todellista kokoa
  obj(2, `<< /Type /Pages /Count ${kids.length} /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] >>`); obj(1, '<< /Type /Catalog /Pages 2 0 R /ViewerPreferences << /PrintScaling /None >> >>');
  const start = size; put(`xref\n0 ${next}\n0000000000 65535 f \n`); for (let i = 1; i < next; i++) put(`${String(at[i]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${next} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  const out = new Uint8Array(size); let o = 0; for (const b of parts) { out.set(b, o); o += b.length; } return out;
}

// ---------- Arkit ----------
const jpeg = async cv => { const b = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.9)); if (!b) throw new Error('JPEG'); return { data: new Uint8Array(await b.arrayBuffer()), w: cv.width, h: cv.height }; };
const blank = (w, h) => { const cv = document.createElement('canvas'); cv.width = Math.max(1, Math.round(w)); cv.height = Math.max(1, Math.round(h)); const x = cv.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, cv.width, cv.height); x.imageSmoothingQuality = 'high'; return [cv, x]; };
/** Kartan yleiskuva ja arkkien rajat; sama kuva ikkunan esikatseluun ja koontiohjeeseen. */
export function drawPlan(pic, S, plan, long = 1000) {
  const { box, cell } = plan, w = (box[2] - box[0]) * S, h = (box[3] - box[1]) * S, k = long / Math.max(w, h), [cv, x] = blank(w * k, h * k), q = cv.width / plan.w, have = new Set(plan.pages.map(p => p.name));
  x.drawImage(pic, box[0] * S, box[1] * S, w, h, 0, 0, cv.width, cv.height); if (plan.nx * plan.ny === 1) return cv;
  const u = Math.max(1.5, long / 500); x.textAlign = 'center'; x.textBaseline = 'middle';
  for (let row = 0; row < plan.ny; row++) for (let col = 0; col < plan.nx; col++) { const X = col * plan.stepX * q, Y = row * plan.stepY * q, x1 = col + 1 < plan.nx ? X + plan.stepX * q : cv.width, y1 = row + 1 < plan.ny ? Y + plan.stepY * q : cv.height, name = sheetName(row, col);
    if (!have.has(name)) { x.fillStyle = 'rgba(90,90,90,.55)'; x.fillRect(X, Y, x1 - X, y1 - Y); } x.lineWidth = u * 2; x.strokeStyle = '#fff'; x.strokeRect(X, Y, x1 - X, y1 - Y); x.lineWidth = u; x.strokeStyle = '#c22'; x.strokeRect(X, Y, x1 - X, y1 - Y);
    if (!have.has(name)) continue; const f = Math.min((x1 - X) * 0.32, (y1 - Y) * 0.4, long / 22); x.font = `bold ${f}px sans-serif`; x.lineWidth = f / 5; x.strokeStyle = '#fff'; x.lineJoin = 'round'; x.strokeText(name, (X + x1) / 2, (Y + y1) / 2); x.fillStyle = '#c22'; x.fillText(name, (X + x1) / 2, (Y + y1) / 2); }
  return cv;
}
/** Kerroksen sivut PDF:ään. pic = koko kerroksen kuva, S = pikseliä ruutua kohden, words = { title, scale, steps: [...], ruler, sheet }. */
export async function floorPages(pic, S, plan, words, tick = async () => {}) {
  const { W, H, box, cell } = plan, out = [], k = S / cell;   // pikseliä millimetriä kohden
  if (plan.pages.length > 1) {
    const ink = pageInk(H), top = 30 + words.steps.length * 5, rw = W - 2 * MARGIN, rh = H - top - 22, f = Math.min(rw / plan.w, rh / plan.h), cv = drawPlan(pic, S, plan, 1600);
    ink.text(words.title, MARGIN, 15, 15, true); ink.text(words.scale, MARGIN, 21.5, 9); words.steps.forEach((s, i) => ink.text(`${i + 1}. ${s}`, MARGIN, 28.5 + i * 5, 9));
    ink.image(0, MARGIN, top, plan.w * f, plan.h * f); const y = H - 12; ink.line(MARGIN, y, MARGIN + 50, y, 0.4); for (let i = 0; i <= 5; i++) ink.line(MARGIN + i * 10, y - (i % 5 ? 1.5 : 3), MARGIN + i * 10, y, 0.3); ink.text(words.ruler, MARGIN + 53, y, 8);
    out.push({ W, H, ops: ink.ops, images: [await jpeg(cv)] });
  }
  for (const p of plan.pages) {
    await tick(); const [cv, x] = blank(p.w * k, p.h * k); x.drawImage(pic, box[0] * S + p.x * k, box[1] * S + p.y * k, p.w * k, p.h * k, 0, 0, cv.width, cv.height);
    const ink = pageInk(H), M = MARGIN, b = M + p.h, r = M + p.w; ink.image(0, M, M, p.w, p.h);
    // Leikkuumerkit vasempaan ja yläreunaan, kohdistusmerkit sinne, mihin seuraavan arkin reuna tulee
    if (p.left) for (const y of [M, b]) ink.line(M, y === M ? M - 5 : b + 1, M, y === M ? M - 1 : b + 5); if (p.up) for (const xx of [M, r]) ink.line(xx === M ? M - 5 : r + 1, M, xx === M ? M - 1 : r + 5, M);
    if (p.right) { ink.line(M + p.right, M - 5, M + p.right, M - 0.5, 0.5); ink.line(M + p.right, b + 0.5, M + p.right, b + 5, 0.5); } if (p.down) { ink.line(M - 5, M + p.down, M - 0.5, M + p.down, 0.5); ink.line(r + 0.5, M + p.down, r + 5, M + p.down, 0.5); }
    if (plan.pages.length > 1) ink.text(p.name, M + 2, H - 2.6, 9, true); ink.text(`${words.title} · ${words.scale}`, M + (plan.pages.length > 1 ? 12 : 2), H - 2.6, 7);
    out.push({ W, H, ops: ink.ops, images: [await jpeg(cv)] });
  }
  return out;
}
