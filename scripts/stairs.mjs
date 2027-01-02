// Stonequill – itse siirretyt, poistetut ja lisätyt portaat.
// Suunnitelman stairEdits = { sign, out: [avain], put: [{ l, x, y, w, h, dir, spiral?, from? }] }. l = kerrosväli (kerrosten l ja l + 1 välissä), joten sama
// porras muuttuu aina molemmissa kerroksissa. sign = arvottujen portaiden tunniste: jos ne vaihtuvat, muutokset eivät koske niitä. dir on ylemmän kerroksen suunta.
// Ei riippuvuuksia generaattoriin.
const KEY = /^\d{1,2}:\d{1,3},\d{1,3}$/, MAX = 40, NEXT = { n: 'e', e: 's', s: 'w', w: 'n' };
export const stairKey = s => `${s.link}:${s.x},${s.y}`;
export function stairSign(links) { let h = 0x811c9dc5; for (const c of JSON.stringify(links.map(l => l.map(s => [s.x, s.y, s.w, s.h])))) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193) >>> 0; return h.toString(36); }
export const plainStair = s => ({ l: s.link ?? s.l, x: s.x, y: s.y, w: s.w, h: s.h, dir: s.dir, ...(s.spiral ? { spiral: true } : {}), ...(s.from ? { from: s.from } : {}) });
/** Portaat (finalLinks) muutoksen jälkeen: to = uusi asento tai null (poisto). s.put = paikka put-listassa. */
export function editStair(e, s, to) {
  const out = e.out.slice(), put = e.put.slice();
  if (s.put === undefined) { if (to) put.push(plainStair({ ...to, from: stairKey(s) })); else out.push(stairKey(s)); }
  else if (to) put[s.put] = plainStair({ ...to, from: s.from }); else { put.splice(s.put, 1); if (s.from) out.push(s.from); }
  return { ...e, out, put };
}
export const addStair = (e, s) => ({ ...e, out: e.out.slice(), put: [...e.put, plainStair(s)] });
export const newStair = (link, x, y) => ({ link, x: Math.floor(x), y: Math.round(y - 1), w: 1, h: 2, dir: 's' });
/** Neljänneskierros myötäpäivään; kierreportaat ovat samanlaiset joka suuntaan. */
export const turnStair = s => ({ ...s, dir: NEXT[s.dir] ?? 's', w: s.h, h: s.w });
export function cleanStairs(e) {
  if (!e || typeof e !== 'object' || !/^[0-9a-z]{1,8}$/.test(e.sign) || !Array.isArray(e.out) || !Array.isArray(e.put)) return null;
  const int = (v, a, b) => Number.isInteger(v) && v >= a && v <= b, key = k => typeof k === 'string' && KEY.test(k);
  const put = e.put.filter(s => s && typeof s === 'object' && int(s.l, 0, 20) && int(s.x, 0, 200) && int(s.y, 0, 200) && Object.hasOwn(NEXT, s.dir) && (s.spiral === true ? s.w === 2 && s.h === 2 : s.spiral === undefined && s.w + s.h === 3 && int(s.w, 1, 2)) && (s.from === undefined || key(s.from))).slice(0, MAX).map(plainStair);
  const out = e.out.filter(key).slice(0, MAX); return put.length || out.length ? { sign: e.sign, out, put } : null;
}
