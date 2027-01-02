// Joen lautta (kohtaamispaikka Lautta joella): kyydissä olevat tokenit kulkevat lautan mukana, kun pelinjohtaja siirtää tilen,
// ja lautan vieressä on pelinjohtajan nappi, joka vie lautan toiselle rannalle.
// Tilen merkintä loose.raft = { w, h, ends: [[x, y], [x, y]] } (pikseleinä): lautan koko ja sen paikat kummankin laiturin päässä.
const ID = 'stonequill', ICON = 'icons/svg/direction.svg';
let layer = null, stamp = 0;
const raftOf = t => t?.flags?.[ID]?.loose?.raft ?? null, src = d => d._source ?? d;
const turn = (x, y, deg) => { const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a); return [x * c - y * s, x * s + y * c]; };
const onLevel = (doc, level) => { const l = [...(doc.levels ?? [])]; return !l.length || !level || l.includes(level); };
const spotOf = t => { const s = src(t); return { x: s.x, y: s.y, rotation: s.rotation ?? 0 }; };

/** Lautalla seisovat tokenit: keskipiste on lautan päällä ja taso on sama. */
export function aboard(tile, tokens, size, at = spotOf(tile)) {
  const r = raftOf(tile); if (!r) return [];
  return [...tokens].filter(tk => { const s = src(tk); if (!onLevel(tile, s.level)) return false; const [u, v] = turn(s.x + s.width * size / 2 - at.x, s.y + s.height * size / 2 - at.y, -at.rotation); return Math.abs(u) <= r.w / 2 && Math.abs(v) <= r.h / 2; });
}
/** Kyytiläisten uudet paikat, kun lautta siirtyy paikasta a paikkaan b. */
export function carried(tokens, a, b, size) {
  return tokens.map(tk => { const s = src(tk), w = s.width * size / 2, h = s.height * size / 2, [u, v] = turn(s.x + w - a.x, s.y + h - a.y, b.rotation - a.rotation); return { _id: tk.id, x: Math.round(b.x + u - w), y: Math.round(b.y + v - h), action: 'displace' }; });
}
/** Lautan toinen ranta: se laiturin pää, joka on kauempana nykyisestä paikasta. */
export function otherBank(tile) { const r = raftOf(tile), s = spotOf(tile); return r ? [...r.ends].sort((a, b) => Math.hypot(b[0] - s.x, b[1] - s.y) - Math.hypot(a[0] - s.x, a[1] - s.y))[0] : null; }
export async function crossRiver(tile) { const to = otherBank(tile); if (to && game.user.isGM) await tile.update({ x: to[0], y: to[1] }); }

export function refreshRafts() { if (layer && !layer.destroyed) layer.visible = !!canvas.ready && !!canvas.tokens?.active; }
export function clearRafts() { stamp++; if (layer && !layer.destroyed) layer.destroy({ children: true }); layer = null; }
export async function drawRafts() {
  clearRafts(); const my = stamp; if (!canvas?.ready || !canvas.scene || !game.user.isGM) return;
  const rafts = canvas.scene.tiles.filter(t => raftOf(t) && onLevel(t, canvas.level?.id)); if (!rafts.length) return;
  const texture = await foundry.canvas.loadTexture(ICON); if (my !== stamp || !canvas.ready || !texture) return;
  layer = canvas.controls.addChild(new PIXI.Container()); layer.eventMode = 'passive'; layer.interactiveChildren = true; const s = canvas.dimensions.size * 0.4;
  for (const tile of rafts) {
    // Lautan sivulle veden päälle, jottei nappi peitä kyydissä olevia tokeneita; nuoli osoittaa vastarannalle
    const at = spotOf(tile), to = otherBank(tile), [dx, dy] = turn(0, raftOf(tile).h / 2 + s, at.rotation), b = layer.addChild(new PIXI.Container());
    b.tile = tile; b.position.set(at.x + dx, at.y + dy); b.eventMode = 'static'; b.cursor = 'pointer'; b.interactiveChildren = false;
    b.bg = b.addChild(new PIXI.Graphics()); b.bg.beginFill(0x000000).drawCircle(0, 0, s * 0.75).endFill(); b.bg.alpha = 0.5;
    b.icon = b.addChild(new PIXI.Sprite(texture)); b.icon.anchor.set(0.5); b.icon.width = b.icon.height = s; b.icon.rotation = Math.atan2(to[1] - at.y, to[0] - at.x) - Math.PI / 2;   // kuvan nuoli osoittaa alas
    b.hitArea = new PIXI.Circle(0, 0, s * 0.85);
    b.on('pointerover', () => { b.bg.alpha = 0.8; }).on('pointerout', () => { b.bg.alpha = 0.5; });
    b.on('pointerdown', ev => { if (ev.button !== 0) return; ev.stopPropagation(); crossRiver(tile); });
  }
  refreshRafts();
}
export function registerRafts() {
  const trips = new Map();
  Hooks.on('preUpdateTile', (doc, change) => { trips.delete(doc.id); if (raftOf(doc) && doc.parent && ['x', 'y', 'rotation'].some(k => k in change)) { const from = spotOf(doc); trips.set(doc.id, { from, who: aboard(doc, doc.parent.tokens, doc.parent.grid.size, from) }); } });
  Hooks.on('updateTile', async (doc, change, options, user) => {
    if (!raftOf(doc)) return; drawRafts(); const trip = trips.get(doc.id); trips.delete(doc.id); if (!trip?.who.length || user !== game.user.id) return;
    const list = carried(trip.who, trip.from, spotOf(doc), doc.parent.grid.size).filter(u => doc.parent.tokens.get(u._id)); if (list.length) await doc.parent.updateEmbeddedDocuments('Token', list, { animate: false });
  });
  for (const h of ['createTile', 'deleteTile']) Hooks.on(h, doc => { if (raftOf(doc)) drawRafts(); });
  Hooks.on('canvasReady', () => drawRafts()); Hooks.on('activateCanvasLayer', refreshRafts); Hooks.on('canvasTearDown', clearRafts);
}
