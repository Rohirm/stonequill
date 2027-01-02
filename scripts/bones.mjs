// Pääkallo ja luu: samat piirrokset huoneissa, taistelupaikoilla ja vaikeassa maastossa.
// fill = täyttöväri, ink = viivan väri (null = pelkkä täyttö väritystä varten), lw = viivan paksuus.
const TAU = Math.PI * 2;
/** Pääkallo edestä, r = kallon säde, a = kallistus. */
export function drawSkull(x, cx, cy, r, a, { fill, ink = null, lw = 1 }) {
  x.save(); x.translate(cx, cy); x.rotate(a); x.lineJoin = x.lineCap = 'round';
  x.beginPath(); x.moveTo(-0.5 * r, 0.62 * r); x.bezierCurveTo(-0.62 * r, 0.5 * r, -1.02 * r, 0.42 * r, -1.02 * r, -0.16 * r); x.bezierCurveTo(-1.02 * r, -0.82 * r, -0.55 * r, -1.12 * r, 0, -1.12 * r);
  x.bezierCurveTo(0.55 * r, -1.12 * r, 1.02 * r, -0.82 * r, 1.02 * r, -0.16 * r); x.bezierCurveTo(1.02 * r, 0.42 * r, 0.62 * r, 0.5 * r, 0.5 * r, 0.62 * r); x.lineTo(0.44 * r, 1.14 * r); x.quadraticCurveTo(0, 1.28 * r, -0.44 * r, 1.14 * r); x.closePath();
  x.fillStyle = fill; x.fill();
  if (ink) {
    x.strokeStyle = x.fillStyle = ink; x.lineWidth = lw; x.stroke();
    for (const e of [-1, 1]) { x.beginPath(); x.ellipse(e * 0.42 * r, -0.02 * r, 0.27 * r, 0.31 * r, e * 0.25, 0, TAU); x.fill(); }
    x.beginPath(); x.moveTo(0, 0.28 * r); x.lineTo(-0.13 * r, 0.54 * r); x.lineTo(0.13 * r, 0.54 * r); x.closePath(); x.fill();
    x.lineWidth = lw * 0.7; x.beginPath(); for (const e of [-0.2, 0, 0.2]) { x.moveTo(e * r, 0.8 * r); x.lineTo(e * r, 1.16 * r); } x.stroke();
  }
  x.restore();
}
/** Luu pisteestä toiseen: paksu varsi ja nivelpäät, w = varren paksuus. */
export function drawBone(x, x0, y0, x1, y1, w, { fill, ink = null, lw = 1 }) {
  const L = Math.hypot(x1 - x0, y1 - y0) || 1, u = (x1 - x0) / L, v = (y1 - y0) / L;
  x.save(); x.lineCap = 'butt';
  for (const [col, g] of ink ? [[ink, lw], [fill, 0]] : [[fill, 0]]) {
    x.strokeStyle = x.fillStyle = col; x.lineWidth = w + g * 2; x.beginPath(); x.moveTo(x0, y0); x.lineTo(x1, y1); x.stroke();
    for (const [a, b, e] of [[x0, y0, -1], [x1, y1, 1]]) for (const o of [-1, 1]) { x.beginPath(); x.arc(a + e * u * w * 0.25 - o * v * w * 0.55, b + e * v * w * 0.25 + o * u * w * 0.55, w * 0.68 + g, 0, TAU); x.fill(); }
  }
  x.restore();
}
