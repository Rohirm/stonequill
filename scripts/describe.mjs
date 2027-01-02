// Stonequill – huonekuvaukset journaliin. Ei käytä Foundrya: tekstit tulevat tr-funktiolta (lang/*.json, avain "Desc").
// Kuvaukset arvotaan kerroksen siemenestä omilla satunnaisluvuillaan, joten sama kartta saa aina saman tekstin.
import { weatherOf, underground, roughKind, SCALES, levelOf, areaScaleOf } from './generator.mjs';

const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const OUT = 3, AIR = 5;
// Pieni toistettava arpa: sama siemen ja huone antavat saman lauseen
const hash = (...a) => { let h = 2166136261; for (const c of a.join('|')) h = Math.imul(h ^ c.charCodeAt(0), 16777619); h ^= h >>> 15; h = Math.imul(h, 2246822519); return (h ^ (h >>> 13)) >>> 0; };

// Pedot ja epäkuolleet ovat yhdessä kerroksessa samaa lajia: undead0–2, beasts0–2
export const speciesOf = (who, seed) => ['undead', 'beasts'].includes(who) ? `${who}${hash(seed, 'species') % 3}` : who;

/**
 * Kerroksen kuvaukset: { overview: html, rooms: [html | '' …] } – rooms on samassa järjestyksessä kuin m.labels.
 * tr(avain, tiedot) kääntää; levelName(i) antaa kerroksen nimen.
 */
export function describeFloor(m, opt, design, index, tr, levelName) {
  if (m.area) return describeArea(m.area, opt, tr);
  const D = (k, d) => tr(`Desc.${k}`, d), C0 = m.orientOf?.m ?? m, X = m.orientOf?.X, C = C0.cols, R = C0.rows;
  const has = k => D(k) !== `STONEQUILL.Desc.${k}` && D(k) !== `Desc.${k}`;
  // Vaihtoehdot vuorotellen siemenen mukaisesta kohdasta alkaen: sama lause toistuu vasta, kun muut on käytetty
  const used = {}, pick = key => { const v = D(key).split('|'); used[key] ??= hash(opt.seed, key); return v[used[key]++ % v.length]; };
  // "sänky|{n} sänkyä": yksikkö ja monikko
  const count = (key, n) => { const [one, many] = D(key).split('|'); return n === 1 || !many ? one : many.replace('{n}', n); };
  const list = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} ${D('and')} ${a[a.length - 1]}`;
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const row = (key, html) => `<li><p><strong>${D(key)}:</strong> ${html}</p></li>`;
  const [unit, sys] = SCALES[opt.scale] ?? SCALES['5ft'];
  const size = n => { const v = n * unit; return sys === 'm' ? String(Math.round(v * 2) / 2).replace('.', D('decimal')) : String(Math.round(v / 5) * 5); }, U = D(sys === 'm' ? 'metres' : 'feet');
  const dir = (dx, dy) => { const [x, y] = X ? X.n(dx, dy) : [dx, dy]; const k = Math.round(Math.atan2(y, x) / (Math.PI / 4)); return D('Dir.' + ['e', 'se', 's', 'sw', 'w', 'nw', 'n', 'ne'][(k + 8) % 8]); };

  // Mikä huone on missäkin ruudussa, ja huoneen nimi numeron tai tyypin mukaan
  const roomAt = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i < 0 || j < 0 || i >= C || j >= R ? -1 : C0.room[j * C + i]; };
  const gridAt = (x, y) => { const i = Math.floor(x), j = Math.floor(y); return i < 0 || j < 0 || i >= C || j >= R ? OUT : C0.grid[j * C + i]; };
  const cellsOf = new Map();
  for (let k = 0; k < C0.room.length; k++) { const id = C0.room[k]; if (id < 0) continue; if (!cellsOf.has(id)) cellsOf.set(id, []); cellsOf.get(id).push([k % C, (k / C) | 0]); }
  const labelOf = new Map(), kindOf = new Map();
  for (const l of C0.labels) if (l.anchor) { const id = C0.room[l.anchor[1] * C + l.anchor[0]]; if (id >= 0 && !labelOf.has(id)) labelOf.set(id, l); }
  for (const it of C0.roomKinds ?? []) if (it.r) kindOf.set(it.r.id, it.kind);
  const kindName = id => kindOf.has(id) ? tr(`RoomKind.${kindOf.get(id)}`) : '';
  const placeName = (x, y) => {
    const id = roomAt(x, y);
    if (labelOf.has(id)) return D('room', { n: esc(labelOf.get(id).text) });
    if (id >= 0 && C0.rooms[id]?.corridor) return D('corridor');
    if (id >= 0 && kindOf.has(id)) return kindName(id).toLowerCase();
    const g = gridAt(x, y);
    return g === OUT || g === AIR ? D('outside') : g === 2 ? D('cave') : D('corridor');
  };

  // Kaikki kulkuaukot kahden paikan välillä: { a, b (ruudut), dx, dy, kind }
  const links = [];
  for (const d of C0.doors) links.push({ a: [d.rx + 0.5, d.ry + 0.5], b: [d.rx + d.dx + 0.5, d.ry + d.dy + 0.5], dx: d.dx, dy: d.dy, kind: d.grate && d.type === 'door' ? 'grate' : d.type, locked: d.locked });
  for (const o of C0.openings ?? []) { const q = o.hd + 0.55; links.push({ a: [o.x - o.nx * q, o.y - o.ny * q], b: [o.x + o.nx * q, o.y + o.ny * q], dx: o.nx, dy: o.ny, kind: o.kind === 'door' && o.broken ? 'broken' : o.gone ? 'open' : o.secret ? 'secret' : o.grate ? (o.kind === 'gate' ? 'portcullis' : 'grate') : o.kind, locked: o.locked }); }
  const stairName = s => { const lv = levelOf(design, index) + (s.goes === 'up' ? 1 : -1), to = s.goes ? design.floors.findIndex((_, j) => levelOf(design, j) === lv) : -1;
    return to >= 0 ? D(s.goes === 'up' ? 'stairsUp' : 'stairsDown', { floor: esc(levelName(to)) }) : D(!s.goes ? 'stairs' : s.goes === 'down' ? 'stairsNoDown' : ['dungeon', 'cave', 'mixed', 'sewer', 'mine'].includes(opt.type) ? 'stairsOut' : 'stairsNoUp'); };
  const stairRooms = s => { const ids = new Set(); for (let j = Math.floor(s.y); j < s.y + s.h; j++) for (let i = Math.floor(s.x); i < s.x + s.w; i++) { const id = roomAt(i, j); if (id >= 0) ids.add(id); } return ids; };
  const furnName = t => has(`Furn.${t}`) ? `Furn.${t}` : null;
  const tally = (arr, key) => { const n = new Map(); for (const a of arr) { const k = key(a); if (k) n.set(k, (n.get(k) ?? 0) + 1); } return [...n].map(([k, c]) => count(k, c)); };

  const inFurn = inside => (C0.furniture ?? []).filter(f => inside(f.x + f.w / 2, f.y + f.h / 2) || inside(f.x + 0.5, f.y + 0.5));
  const furnitureOf = (inside, kind) => tally(inFurn(inside), f => furnName(kind === 'netshed' && f.t === 'rack' ? 'netrack' : f.t));
  const featuresOf = inside => tally((C0.features ?? []).filter(f => inside(f.x, f.y)), f => has(`Feature.${f.kind}`) ? `Feature.${f.kind}` : null);

  // Huoneen aukot huoneesta ulospäin katsottuna
  const linksOf = id => links.map(q => { const ia = roomAt(...q.a) === id, ib = roomAt(...q.b) === id; return ia === ib ? null : ia ? { ...q, to: q.b } : { ...q, to: q.a, dx: -q.dx, dy: -q.dy }; }).filter(Boolean);
  const exitText = q => `${dir(q.dx, q.dy)}: ${D('Exit.' + q.kind)}${q.locked ? ` (${D('locked')})` : ''} → ${placeName(...q.to)}`;

  // Asukkaat: "3 örkkiä, nukkumassa", johtaja ja vangit
  const who = C0.inhabitants, folkKey = who && (has(`Folk.Name.${who}`) ? `Folk.Name.${who}` : `Folk.Name.${speciesOf(who, opt.seed)}`);
  // Tavallinen väki luetellaan ammateittain, muut ryhmät lukumääränä
  const crowd = (roles, n) => roles ? list(tally(roles, r => `Folk.Role.${r}`)) : count(folkKey, n);
  function folkText(f) {
    const some = [f.leader && D(`Folk.Leader.${who}`), f.n > 0 && crowd(f.roles, f.n)].filter(Boolean), parts = [];
    if (some.length) parts.push(list(some) + (f.n > 0 ? `, ${D(`Folk.State.${f.state}`)}` : ''));
    if (f.prisoners) parts.push(count('prisoner', f.prisoners));
    return parts.length ? cap(parts.join('; ')) : D('nobody');
  }
  const folkRow = l => l.folk ? [row('inhabitants', folkText(l.folk))] : [];
  const everyone = [...C0.labels, ...(C0.bands ?? [])];

  // Ansat ja aarteet (vain pelinjohtajalle). Ansalla on tunnus (A1, A2…), sama kuin kartan merkissä.
  const hid = C0.hidden, labelNo = k => D('room', { n: esc(C0.labels[k].text || '?') });
  // Maastossa ei ole numeroita: ilmansuunta kartan keskeltä
  const inWild = t => D('wildSpot', { dir: dir((t.x - C / 2) / C, (t.y - R / 2) / R) });
  const trapName = (t, k) => `${D('trapCode')}${k + 1} ${D(`Trap.${t.kind}.name`)}`;
  const loot = (hid?.treasure ?? []).map(t => { const inner = [t.locked && D('locked'), t.trap && D('trapped', { trap: D(`ChestTrap.${t.trap}`) })].filter(Boolean);
    return `${cap(D(`Cache.${t.where}`))}${inner.length ? ` (${inner.join(', ')})` : ''}: ${pick(`Loot.${t.loot}`)}`; });
  // Vaikea maasto ja suojat huoneessa
  function clutterRows(l) {
    const k = C0.labels.indexOf(l), of = (key, list) => { const names = [...new Set((list ?? []).filter(q => q.label === k).map(q => D(`Clutter.${q.kind}`)))]; return names.length ? [row(key, cap(names.join(', ')))] : []; };
    return [...of('hazards', C0.difficult), ...of('cover', C0.cover)];
  }
  function hiddenRows(l) {
    if (!hid) return [];
    const k = C0.labels.indexOf(l), tr2 = hid.traps.map((t, n) => t.label === k ? trapName(t, n) : null).filter(Boolean), gold = loot.filter((_, n) => hid.treasure[n].label === k);
    return [tr2.length && row('traps', tr2.join(', ')), gold.length && row('treasure', gold.join('; ')), hid.keys === k && row('keys', D('locks').toLowerCase())].filter(Boolean);
  }

  function describeRoom(l, id) {
    const cells = cellsOf.get(id) ?? [], set = new Set(cells.map(c => c.join())), inside = (x, y) => set.has(`${Math.floor(x)},${Math.floor(y)}`);
    const xs = cells.map(c => c[0]), ys = cells.map(c => c[1]), w = Math.max(...xs) - Math.min(...xs) + 1, h = Math.max(...ys) - Math.min(...ys) + 1;
    const r = C0.rooms[id], round = ['round', 'oct', 'hut'].includes(r?.shape), rows = [];
    const [a, b] = X && (X.side === 'left' || X.side === 'right') ? [h, w] : [w, h];
    rows.push(row('size', round ? D('across', { d: size(Math.max(w, h)), unit: U }) : D(cells.length < w * h * 0.8 ? 'irregular' : 'rect', { w: size(a), h: size(b), unit: U })));
    rows.push(...folkRow(l));
    const things = [...furnitureOf(inside, l.kind), ...featuresOf(inside)];
    rows.push(row('contents', things.length ? esc(cap(list(things))) : D('empty')));
    const lights = tally([...(C0.lights ?? []), ...(C0.glow ?? []).filter(q => q.kind === 'candle')].filter(q => inside(q.x, q.y)), q => has(`Light.${q.kind}`) ? `Light.${q.kind}` : null);
    // Seinäsoihdut, pöytävalot ja kartan tulisijat; kalusteina olevat tulet näkyvät jo sisällössä
    const fires = (C0.fires ?? []).filter(q => inside(q.x, q.y) && !(C0.furniture ?? []).some(f => !q.table && !q.wall && Math.hypot(f.x + f.w / 2 - q.x, f.y + f.h / 2 - q.y) < 0.3)), key = q => `Light.${q.wall ? 'wall' : q.table && q.kind === 'lantern' ? 'table' : q.kind}`;
    lights.push(...tally(fires.filter(q => !q.off), key)); const cold = tally(fires.filter(q => q.off), key);
    const mine = linksOf(id);
    const win = mine.filter(q => q.kind === 'window').length, slit = mine.filter(q => q.kind === 'slit').length;
    if (win) lights.push(count('window', win)); if (slit) lights.push(count('slit', slit));
    // Hiilipannu, ahjo ja pata ovat jo sisällössä; vallitus ja laivan kansi ovat taivasalla
    const lit = ['roof', 'moored'].includes(l.kind) || inFurn(inside).some(f => ['brazier', 'forge', 'cauldron', 'campsite'].includes(f.t));
    if (lights.length || cold.length || !lit) rows.push(row('light', [lights.length ? esc(cap(list(lights))) : lit || cold.length ? '' : D('dark'), cold.length ? D('unlit', { list: esc(lights.length ? list(cold) : cap(list(cold))) }) : ''].filter(Boolean).join('; ')));
    const exits = mine.filter(q => q.kind !== 'window' && q.kind !== 'slit').map(q => ({ secret: q.kind === 'secret', text: exitText(q) }));
    const uniq = arr => { const c = new Map(); for (const e of arr) c.set(e, (c.get(e) ?? 0) + 1); return [...c].map(([e, k]) => k > 1 ? `${e} (×${k})` : e); };
    const normal = uniq(exits.filter(e => !e.secret).map(e => e.text)), secret = uniq(exits.filter(e => e.secret).map(e => e.text));
    if (normal.length) rows.push(row('exits', normal.join('; ')));
    if (secret.length) rows.push(row('secret', secret.join('; ')));
    const st = C0.stairs.filter(s => stairRooms(s).has(id)).map(stairName);
    if (st.length) rows.push(row('stairsHead', [...new Set(st)].join('; ')));
    rows.push(...clutterRows(l), ...hiddenRows(l));
    // Saman rakennuksen huoneet, joilla ei ole omaa numeroa
    const hs = (C0.houses ?? []).find(q => { const c = cells[0]; return c && c[0] >= q.x - 1 && c[0] < q.x + q.w + 1 && c[1] >= q.y - 1 && c[1] < q.y + q.h + 1 && cells.every(([x, y]) => x >= q.x - 1 && x < q.x + q.w + 1 && y >= q.y - 1 && y < q.y + q.h + 1); });
    if (hs) for (const [oid, oc] of cellsOf) {
      if (labelOf.has(oid) || C0.rooms[oid]?.corridor || !kindOf.has(oid)) continue;
      const cx = oc.reduce((s, c) => s + c[0] + 0.5, 0) / oc.length, cy = oc.reduce((s, c) => s + c[1] + 0.5, 0) / oc.length;
      if (cx < hs.x || cx > hs.x + hs.w || cy < hs.y || cy > hs.y + hs.h) continue;
      const os = new Set(oc.map(c => c.join())), oi = (x, y) => os.has(`${Math.floor(x)},${Math.floor(y)}`), f = [...furnitureOf(oi, kindOf.get(oid)), ...featuresOf(oi)];
      const out = linksOf(oid).filter(q => !['window', 'slit'].includes(q.kind) && roomAt(...q.to) < 0).map(exitText);
      rows.push(`<li><p><strong>${D('alsoHere')}: ${kindName(oid).toLowerCase()}.</strong> ${f.length ? esc(cap(list(f))) : cap(D('empty'))}.${out.length ? ` ${D('exits')}: ${out.join('; ')}.` : ''}</p></li>`);
    }
    return `<p><em>${mood(l.kind, l.folk)}</em></p><ul>${rows.join('')}</ul>`;
  }

  // Tunnelma: ehjässä huoneessa huonetyypin mukaan, rauniossa oma sarja
  const cond = opt.type === 'cave' ? 'intact' : opt.condition;   // kunto ei koske luolia
  function mood(kind, f) {
    // Asutussa huoneessa puhuvat asukkaat, tyhjässä huone itse
    if (who === 'abandoned' || (who !== 'locals' && (f?.n || f?.leader))) return pick(`Folk.Mood.${who}`);
    if (cond === 'ruin') return pick('Mood.ruin');
    const s = kind && has(`Mood.${kind}`) ? pick(`Mood.${kind}`) : pick('Mood.cave');
    return cond === 'worn' || cond === 'siege' ? `${s} ${pick(`Mood.${cond}`)}` : s;
  }

  // Luolan kohta: lähin kammio, veden läheisyys ja lähellä olevat esineet
  function describeSpot(l) {
    const [ax, ay] = l.anchor ?? [l.x, l.y], rows = [], x = ax + 0.5, y = ay + 0.5;
    const near = (px, py) => { const d = Math.hypot(px - x, py - y); return d < 9 && !C0.labels.some(o => o !== l && o.anchor && Math.hypot(px - o.anchor[0] - 0.5, py - o.anchor[1] - 0.5) < d); };
    let ch = null; for (const c of C0.chambers ?? []) { const d = Math.hypot(c.x - x, c.y - y); if (d < c.r + 1.5 && (!ch || d < ch.d)) ch = { d, r: c.r }; }
    if (ch) rows.push(row('size', D('across', { d: size(ch.r * 2), unit: U })));
    rows.push(...folkRow(l));
    const things = [...furnitureOf(near), ...featuresOf(near)];
    if ((C0.rubble ?? []).some(q => near(q.x, q.y))) things.push(D('rubble'));
    rows.push(row('contents', things.length ? esc(cap(list(things))) : D('empty')));
    if (C0.wet) { let wd = Infinity; for (let j = Math.max(0, ay - 7); j <= Math.min(R - 1, ay + 7); j++) for (let i = Math.max(0, ax - 7); i <= Math.min(C - 1, ax + 7); i++) if (C0.wet[j * C + i]) wd = Math.min(wd, Math.hypot(i - ax, j - ay)); if (wd < 7) rows.push(row('water', D('waterNear'))); }
    const st = C0.stairs.filter(s => near(s.x + s.w / 2, s.y + s.h / 2)).map(stairName);
    if (st.length) rows.push(row('stairsHead', [...new Set(st)].join('; ')));
    rows.push(...clutterRows(l), ...hiddenRows(l));
    return `<p><em>${mood(l.kind, l.folk)}</em></p><ul>${rows.join('')}</ul>`;
  }

  const rooms = C0.labels.map(l => {
    if (!l.text) return '';
    const id = l.anchor ? C0.room[l.anchor[1] * C + l.anchor[0]] : -1;
    return id >= 0 && cellsOf.has(id) ? describeRoom(l, id) : describeSpot(l);
  });
  // Karttamerkit: ansat ja aarteet
  const marks = hid ? [...m.hidden.traps.map((t, n) => ({ x: t.x, y: t.y, kind: 'trap', text: trapName(t, n) })), ...m.hidden.treasure.map((t, n) => ({ x: t.x, y: t.y, kind: 'treasure', text: cap(D(`Cache.${t.where}`)) }))] : [];
  // Aloituspaikat: pelaajat, johtaja, vartijat, muut asukkaat ja vangit
  if (m.start?.party) marks.push({ x: m.start.party.x, y: m.start.party.y, kind: 'party', text: D('arrival') });
  // Jos asukkaat tehdään tokeneina, ne kertovat paikan itse
  if (!opt.tokens) for (const s of m.start?.folk ?? []) marks.push({ x: s.x, y: s.y, kind: s.kind, who, text: cap(s.kind === 'leader' ? D(`Folk.Leader.${who}`) : s.kind === 'prisoner' ? count('prisoner', s.n) : `${crowd(s.roles, s.n)}, ${D(`Folk.State.${s.state}`)}`) });
  return { overview: overview(), rooms, marks };

  function overview() {
    const rows = [], f = design.floors[index];
    const part = f.part && f.part !== 'ground' ? f.part : null, under = part ? part === 'cellar' : levelOf(design, index) < 0;
    const natural = ['dungeon', 'cave', 'mixed', 'ship', 'sewer', 'mine'].includes(opt.type), scene = cond === 'ruin' || (cond === 'siege' && !natural && !under) ? cond : natural ? opt.type : under ? 'below' : part ? 'above' : opt.type;
    rows.push(row('type', (part ? tr(`${{ mansion: 'Mansion', castle: 'Castle' }[opt.type] ?? 'Tavern'}PartChoice.${part}`) : tr(`Type.${opt.type}`)) + (cond && cond !== 'intact' ? ` (${tr(`ConditionChoice.${cond}`).toLowerCase()})` : '')));
    const W = m.cols, H = m.rows; rows.push(row('area', D('rect', { w: size(W), h: size(H), unit: U })));
    if (C0.condition && opt.type !== 'encounter') {
      const n = { breach: C0.tunnel ? 0 : (C0.falls ?? 0) - (C0.caveins ?? 0), cavein: C0.caveins ?? 0, tunnel: C0.tunnel ? 1 : 0, brokenDoor: C0.doors.filter(q => q.broken).length + C0.openings.filter(q => q.kind === 'door' && q.broken).length, noRoof: (C0.houses ?? []).filter(q => q.noRoof).length, barricade: C0.features.filter(q => q.kind === 'barricade').length };
      const bits = Object.entries(n).filter(([, v]) => v).map(([k, v]) => count(`Damage.${k}`, v)); if (C0.growth?.length && cond === 'ruin') bits.push(D('Damage.growth')); if (bits.length) rows.push(row('damage', cap(list(bits))));
      if (C0.siegeCamp) rows.push(row('siegeCamp', D('siegeCampAt', { dir: dir((C0.siegeCamp.x - C / 2) / C, (C0.siegeCamp.y - R / 2) / R) })));
    }
    const nr = C0.labels.filter(l => l.text).length; if (nr) rows.push(row('numbered', nr));
    const pt = C0.start?.party;
    if (pt) {
      const g = gridAt(pt.x, pt.y), near = C0.labels.filter(l => l.text).reduce((a, l) => { const d = Math.hypot(l.x - pt.x, l.y - pt.y); return d < a.d ? { d, l } : a; }, { d: 12, l: null }).l, place = placeName(pt.x, pt.y);
      rows.push(row('arrival', g === OUT ? D('fromOutside', { dir: dir((pt.x - C / 2) / C, (pt.y - R / 2) / R) }) : labelOf.has(roomAt(pt.x, pt.y)) || !near ? place : D('nearRoom', { place, n: esc(near.text) })));
    }
    if (C0.setup) rows.push(row('setup', D(`Setup.${C0.setup.kind}`)));
    if (who) {
      const at = f => C0.labels.filter(l => l.text && l.folk && f(l.folk)).map(l => D('room', { n: esc(l.text) })).join(', '), sum = f => everyone.reduce((n, l) => n + (l.folk ? f(l.folk) : 0), 0);
      const name = tr(`InhabitantsChoice.${who}`), n = sum(f => f.n + (f.leader ? 1 : 0));
      rows.push(row('inhabitants', who === 'abandoned' ? name : D('total', { who: name, n })));
      const boss = at(f => f.leader), guard = at(f => f.state === 'watch'), jail = at(f => f.prisoners);
      if (boss) rows.push(row('leaderAt', `${D(`Folk.Leader.${who}`)} (${boss})`));
      // Saman paikan ryhmät samalle riville (esim. kadut)
      const spots = new Map(); for (const b of C0.bands ?? []) if (b.folk && (b.folk.n || b.folk.leader || b.folk.prisoners)) spots.set(b.band, [...(spots.get(b.band) ?? []), folkText(b.folk)]);
      if (opt.time) rows.push(row('time', tr(`TimeChoice.${opt.time}`)));
      for (const [b, texts] of spots) rows.push(row(`Band.${b}`, texts.join('; ')));
      if (guard) rows.push(row('guarded', guard));
      if (jail) rows.push(row('prisoners', `${sum(f => f.prisoners ?? 0)} (${jail})`));
    }
    const env = [];
    if (C0.land) { if (C0.land.terrain !== 'green') env.push(D(`Env.${C0.land.terrain}`)); if (C0.land.terrain !== 'desert') env.push(D(`Env.${C0.land.season}`)); }
    if (C0.moat) env.push(D(C0.ice ? 'Env.moatIce' : 'Env.moat')); else if (C0.stream) env.push(D(`Env.${C0.stream.lake ? 'pond' : 'river'}${C0.ice ? 'Ice' : ''}`));
    if (C0.sewer) env.push(D('Env.sewer')); if (C0.mine) env.push(D(`Env.mine_${C0.mine.ore}`)); if (C0.river) env.push(D(C0.ice ? 'Env.riverIce' : 'Env.river')); if (C0.winding) env.push(D('Env.winding')); if (C0.messy) env.push(D('Env.messy')); if (C0.cityTemple) env.push(D('Env.cityTemple')); if (C0.cityCastle) env.push(D('Env.cityCastle')); if (C0.isle) env.push(D('Env.riverIsle')); if (C0.boats?.length) env.push(D('Env.riverBoats')); if (C0.lake) env.push(D('Env.lake')); if (C0.seaPool) env.push(D('Env.sea'));
    if (opt.type === 'harbor' && (f.part ?? 'ground') === 'ground') env.push(D('Env.harbor'));
    if (C0.inn === 'court') env.push(D('Env.courtyard')); if (C0.inn === 'crossroads') env.push(D('Env.crossroads')); if (C0.paddock) env.push(D('Env.paddock'));
    if (C0.trees?.length) env.push(D(C0.trees.length > 60 ? 'Env.forest' : 'Env.trees'));
    if (C0.roads?.length) env.push(D('Env.road')); if (C0.encRuins?.length > 1) env.push(D('Env.ruins')); else if (C0.encRuin) env.push(D('Env.ruin'));
    if (C0.encSite) env.unshift(D(`Env.${C0.encSite === 'oasis' && C0.land?.terrain !== 'desert' ? 'pool' : C0.encSite}`)); if (C0.bushes?.length) env.push(D('Env.bushes'));
    if (C0.features?.some(q => q.kind === 'campfire')) env.push(D('Env.campfire')); if (C0.well) env.push(D('Env.well'));
    for (const v of new Set(C0.rough ?? [])) if (v) env.push(D(`Env.rough_${roughKind(C0, v)}`));
    for (const k of new Set((C0.difficult ?? []).map(q => q.kind))) env.push(`${D(`Clutter.${k}`)} (${D('slow')})`); if (C0.cover?.length) env.push(D('coverEnv'));
    if (env.length) rows.push(row('surroundings', cap(list(env))));
    { const w = design.floors[0].type === 'area' || underground(design) || (opt.floorLevel ?? 0) < 0 ? 'clear' : weatherOf(opt); if (w !== 'clear') rows.push(row('weather', cap(D(`Weather.${w}`)))); }
    const at = s => { const [i, j] = [s.x + s.w / 2, s.y + s.h / 2]; const ids = [...stairRooms(s)].find(id => labelOf.has(id)); return ids !== undefined ? D('room', { n: esc(labelOf.get(ids).text) }) : placeName(i, j); };
    if (C0.stairs.length) rows.push(row('stairsHead', [...new Set(C0.stairs.map(stairName))].map(n => `${n} (${[...new Set(C0.stairs.filter(s => stairName(s) === n).map(at))].join(', ')})`).join('; ')));
    const sec = links.filter(q => q.kind === 'secret').map(q => `${placeName(...q.a)} ↔ ${placeName(...q.b)}`);
    if (sec.length) rows.push(row('secret', [...new Set(sec)].map(e => { const k = sec.filter(q => q === e).length; return k > 1 ? `${e} (×${k})` : e; }).join('; ')));
    // Numeroitu huone riittää; huoneen omalla sivulla näkyy, mikä ovista on lukossa
    const shut = [...new Set(links.filter(q => q.locked).map(q => { const nr = [q.a, q.b].filter(p => labelOf.has(roomAt(...p))); return nr.length === 1 ? placeName(...nr[0]) : `${placeName(...q.a)} ↔ ${placeName(...q.b)}`; }))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    if (shut.length) rows.push(row('locks', shut.join(', ')));
    if (hid) {
      if (shut.length && hid.keys >= 0) rows.push(row('keys', labelNo(hid.keys)));
      if (hid.treasure.length) rows.push(row('treasure', hid.treasure.map((t, n) => [t.near, `${t.near < 0 ? cap(inWild(t)) : labelNo(t.near)}: ${loot[n].charAt(0).toLowerCase() + loot[n].slice(1)}`]).sort((a, b) => a[0] - b[0]).map(a => a[1]).join('; ')));
      hid.traps.forEach((t, n) => {
        const place = t.near < 0 ? inWild(t) : t.label >= 0 ? labelNo(t.label) : D('nearRoom', { place: placeName(t.x, t.y), n: esc(C0.labels[t.near]?.text || '?') });
        rows.push(`<li><p><strong>${trapName(t, n)}</strong> (${place}). ${['sign', 'effect', 'disarm'].map(s => `${D(s)}: ${D(`Trap.${t.kind}.${s}`)}`).join(' ')}</p></li>`);
      });
    }
    return `<p><em>${pick(who && who !== 'locals' ? `Folk.Scene.${who}` : opt.time === 'night' && ['village', 'city', 'harbor', 'inn'].includes(opt.type) && opt.outside === 'ground' ? 'Scene.night' : `Scene.${scene}`)}</em></p><ul>${rows.join('')}</ul>`;
  }
}

// Aluekartta: yleiskuva ja jokaisen paikan sivu (tunnelma, maasto, tiet, lähimmät paikat ja matkat)
function describeArea(T, opt, tr) {
  const D = (k, d) => tr(`Desc.${k}`, d), A = (k, d) => tr(`Desc.Area.${k}`, d), [cell, unit] = areaScaleOf(opt), K = T.W / opt.dims[0];
  const row = (k, html) => `<li><p><strong>${A(k)}:</strong> ${html}</p></li>`, list = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} ${D('and')} ${a[a.length - 1]}`, cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const count = (k, n) => { const [one, many] = A(k).split('|'); return n === 1 ? one : many.replace('{n}', n); }, used = {}, pick = k => { const v = A(k).split('|'); used[k] ??= hash(opt.seed, k); return v[used[k]++ % v.length]; };
  const dist = d => { const v = d / K * cell; return `${String(v < 10 ? Math.round(v * 2) / 2 : Math.round(v)).replace('.', D('decimal'))} ${unit}`; }, dir = (dx, dy) => D('Dir.' + ['e', 'se', 's', 'sw', 'w', 'nw', 'n', 'ne'][(Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) + 8) % 8]);
  const at = (f, p) => f[Math.min(T.R - 1, Math.round(p.y * (T.R - 1) / T.H)) * T.C + Math.min(T.C - 1, Math.round(p.x * (T.C - 1) / T.W))], kind = p => tr(`RoomKind.area_${p.kind}`), MAJOR = ['city', 'town', 'harbor', 'castle'];
  // Saaret ja laivareitit: matka meritse reittiä pitkin
  const isleOf = p => T.land ? esc((T.isles.find(z => z.id === at(T.land, p)) ?? {}).name ?? '') : '';
  const ships = p => { const l = (T.lanes ?? []).filter(q => q.a === p || q.b === p).map(q => { const to = q.a === p ? q.b : q.a; return to ? `${esc(to.name)}${isleOf(to) ? ` (${isleOf(to)})` : ''}, ${dist(q.len)}` : A('laneOut'); }); return l.length ? row('lanes', cap(l.join('; '))) : ''; };
  const rooms = T.places.map(p => {
    const near = T.places.filter(q => q !== p).map(q => ({ q, d: Math.hypot(q.x - p.x, q.y - p.y) })).sort((a, b) => a.d - b.d), big = near.find(n => MAJOR.includes(n.q.kind)), show = near.slice(0, 3); if (big && !show.includes(big)) show.push(big);
    const land = [at(T.sea, p) < 40 ? 'coast' : null, at(T.riverDist, p) - at(T.riverW, p) / 2 < 30 ? 'river' : null, at(T.mt, p) > 0.14 ? 'mountains' : at(T.hill, p) > 0.35 ? 'hills' : null, at(T.forest, p) > -0.35 ? 'forest' : null, at(T.marsh, p) > 0.1 ? 'marsh' : null].filter(Boolean);
    return `<p><em>${pick(`Mood.${p.kind}`)}</em></p><ul>${row('land', cap(list(land.length ? land.map(k => A(`Land.${k}`)) : [A('Land.plain')])))}${isleOf(p) ? row('isle', isleOf(p)) : ''}${row('road', A(p.road ? 'onRoad' : 'offRoad'))}${ships(p)}${show.length ? row('near', show.map(({ q, d }) => `${esc(q.name)} (${kind(q).toLowerCase()}), ${dist(d)}, ${dir(q.x - p.x, q.y - p.y)}`).join('; ')) : ''}</ul>`;
  });
  const n = new Map(); for (const p of T.places) n.set(p.kind, (n.get(p.kind) ?? 0) + 1);
  const o = T.o, land = [T.land ? A(`Isle.${o.coast}`) : o.coast !== 'none' ? A('sea', { dir: dir(...{ n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0] }[o.coast]) }) : null, ...['mountains', 'hills', 'forest', 'marsh'].filter(k => o[k] > 0).map(k => A(`Has.${k}`)), T.rivers.length ? A('Has.rivers') : null].filter(Boolean), cross = k => T.crossings.filter(c => c.kind === k).length;
  const named = (T.isles ?? []).filter(z => z.name); const over = [row('size', `${opt.dims[0] * cell} × ${opt.dims[1] * cell} ${unit}`), land.length ? row('land', cap(list(land))) : '', named.length ? row('isles', named.map(z => esc(z.name)).join(', ')) : '', (T.lanes ?? []).some(q => q.b) ? row('lanes', T.lanes.filter(q => q.b).map(q => `${esc(q.a.name)} – ${esc(q.b.name)}, ${dist(q.len)}`).join('; ')) : '', row('places', cap(list([...n].map(([k, c]) => count(`Count.${k}`, c))))), T.places.some(p => MAJOR.includes(p.kind)) ? row('major', T.places.filter(p => MAJOR.includes(p.kind)).map(p => `${esc(p.name)} (${kind(p).toLowerCase()})`).join(', ')) : '', T.crossings.length ? row('crossings', list([['bridge', cross('bridge')], ['ford', cross('ford')]].filter(q => q[1]).map(([k, c]) => count(`Count.${k}`, c)))) : ''];
  return { overview: `<p><em>${pick('Scene')}</em></p><ul>${over.join('')}</ul>`, rooms, marks: [] };
}

// ---------- Omien tekstien säilyttäminen ----------
// Sivu: kuvaus + viiva + pelinjohtajan omat tekstit. Editori voi muotoilla HTML:n uudelleen, joten verrataan pelkkää tekstiä.
const plain = h => (h ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, '');
export const pageContent = auto => auto ? `${auto}<hr><p></p>` : '';
// Pelinjohtajan osuus sivusta: '' = ei mitään omaa, null = kuvausta itseään on muokattu (sivuun ei saa koskea).
export function ownText(content, auto) {
  if (!plain(content)) return '';
  if (!auto) return null;
  const at = content.search(/<hr\b[^>]*>/i), head = at < 0 ? content : content.slice(0, at), rest = at < 0 ? '' : content.slice(at).replace(/^<hr\b[^>]*>/i, '');
  if (plain(head) !== plain(auto)) return null;
  return plain(rest) ? rest : '';
}
// Uusi sisältö, kun kuvaus vaihtuu; null = jätä sivu ennalleen.
export function refreshContent(content, oldAuto, newAuto) {
  const own = ownText(content, oldAuto);
  return own === null ? null : own ? `${newAuto}<hr>${own}` : pageContent(newAuto);
}
