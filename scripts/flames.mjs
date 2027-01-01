// Valojen napit pelinäkymässä: Stonequillin valo syttyy ja sammuu napsauttamalla, kuten ovi avautuu.
// Maailman asetus lightButtons: all = pelinjohtaja kaikkialla ja pelaajat hahmonsa vieressä, gm = vain pelinjohtaja, off = ei nappeja.
// Pelaaja ei saa muuttaa valoja Foundryssa, joten hänen pyyntönsä menee pelinjohtajan koneelle, joka tarkistaa ja toteuttaa sen.
const ID = 'stonequill', QUERY = 'stonequill.toggleLight', ICON = 'icons/svg/fire.svg', LIT = 0xffb040, OUT = 0xb0b0b0;
export const LIGHT_BUTTONS = ['all', 'gm', 'off'];
export const REACH = 2;   // ruutua hahmon reunasta valoon
let layer = null, stamp = 0;

// Valot, jotka voi sytyttää: Stonequillin tekemät, ei ikkunoista lankeava valo
export const isFlame = doc => !!doc?.flags?.[ID]?.gen && doc.config?.angle !== 110;
const mode = () => game.settings.get(ID, 'lightButtons');
const onLevel = (doc, level) => { const ids = [...(doc.levels ?? [])]; return !ids.length || !level || ids.includes(level); };
// Tallennettu sijainti: Foundry siirtää tokenin x- ja y-arvoja animaation tahdissa, ja taustalla olevassa ikkunassa animaatio seisoo
const place = tk => tk._source ?? tk;
const centre = (tk, size) => ({ x: tk.x + tk.width * size / 2, y: tk.y + tk.height * size / 2 });

/** Yltääkö token valoon: samalla tasolla ja enintään `reach` ruudun päässä tokenin reunasta. */
export function inReach(token, light, size, reach = REACH) {
  const tk = place(token);
  if (tk.level && !onLevel(light, tk.level)) return false;
  const c = centre(tk, size), dx = Math.max(0, Math.abs(light.x - c.x) - tk.width * size / 2), dy = Math.max(0, Math.abs(light.y - c.y) - tk.height * size / 2);
  return Math.hypot(dx, dy) <= reach * size;
}
/** Pelinjohtajan koneella: pelaajan pyyntö sytyttää tai sammuttaa valo. */
export async function onToggleQuery({ scene: sceneId, light: lightId } = {}, { user } = {}) {
  const scene = game.scenes.get(sceneId), light = scene?.lights.get(lightId);
  if (!game.user.isGM || !user || !isFlame(light)) return false;
  if (!user.isGM) {
    if (mode() !== 'all' || game.paused) return false;
    // Vähän väljempi kuin napin näkyminen, koska token voi olla vielä liikkeessä
    if (!scene.tokens.some(tk => tk.testUserPermission(user, 'OWNER') && inReach(tk, light, scene.grid.size, REACH + 1))) return false;
  }
  await light.update({ hidden: !light.hidden }); return true;
}
async function toggle(light) {
  if (game.user.isGM) return light.update({ hidden: !light.hidden });
  if (game.paused) return ui.notifications.warn('GAME.PausedWarning', { localize: true });
  const gm = game.users.activeGM; if (!gm) return ui.notifications.warn('STONEQUILL.LightNoGM', { localize: true });
  try { const ok = await gm.query(QUERY, { scene: light.parent.id, light: light.id }, { timeout: 5000 }); if (ok === false) ui.notifications.warn('STONEQUILL.LightFailed', { localize: true }); }
  catch (err) { console.warn('Stonequill |', err); ui.notifications.warn('STONEQUILL.LightFailed', { localize: true }); }
}
// Näkyykö valon paikka: sama sääntö kuin ovien napeissa. Pimeässä oleva sammunut nuotio ei paljastu, eikä pelinjohtajakaan näe nappeja valitun tokenin näkökentän ulkopuolella.
const seen = light => !canvas.visibility.tokenVision || canvas.visibility.testVisibility({ x: light.x, y: light.y }, { tolerance: 0 });
// Pelaajalle näkyvät vain valot, jotka hänen hahmonsa näkee ja joihin se yltää ilman seinää välissä. Valittu hahmo ratkaisee; ilman valintaa kaikki omat.
function usable(light) {
  if (!seen(light)) return false;
  if (game.user.isGM) return true;
  const own = canvas.tokens.placeables.filter(t => t.document.isOwner), picked = own.filter(t => t.controlled);
  const size = canvas.dimensions.size, wall = CONFIG.Canvas.polygonBackends.sight;
  return (picked.length ? picked : own).some(t => inReach(t.document, light, size) &&
    !wall.testCollision(centre(place(t.document), size), { x: light.x, y: light.y }, { type: 'sight', mode: 'any' }));
}
function paint(b) {
  const off = b.light.hidden; b.icon.tint = off ? OUT : LIT; b.icon.alpha = b.hover ? 1 : off ? 0.7 : 0.9; b.bg.alpha = b.hover ? 0.8 : 0.5;
}
export function refreshFlames() {
  if (!layer || layer.destroyed) return;
  layer.visible = !!canvas.ready && !!canvas.tokens?.active; if (!layer.visible) return;
  for (const b of layer.children) { b.visible = usable(b.light); if (b.visible) paint(b); }
}
export function clearFlames() { stamp++; if (layer && !layer.destroyed) layer.destroy({ children: true }); layer = null; }
export async function drawFlames() {
  clearFlames(); const my = stamp, who = mode();
  if (!canvas?.ready || !canvas.scene || who === 'off' || (who === 'gm' && !game.user.isGM)) return;
  const lights = canvas.scene.lights.filter(l => isFlame(l) && onLevel(l, canvas.level?.id)); if (!lights.length) return;
  const texture = await foundry.canvas.loadTexture(ICON); if (my !== stamp || !canvas.ready || !texture) return;
  layer = canvas.controls.addChild(new PIXI.Container()); layer.eventMode = 'passive'; layer.interactiveChildren = true;
  const s = canvas.dimensions.size * 0.3;
  for (const light of lights) {
    const b = layer.addChild(new PIXI.Container()); b.light = light; b.position.set(light.x, light.y); b.eventMode = 'static'; b.cursor = 'pointer'; b.interactiveChildren = false;
    b.bg = b.addChild(new PIXI.Graphics()); b.bg.beginFill(0x000000).drawCircle(0, 0, s * 0.7).endFill();
    b.icon = b.addChild(new PIXI.Sprite(texture)); b.icon.anchor.set(0.5); b.icon.width = b.icon.height = s;
    b.hitArea = new PIXI.Circle(0, 0, s * 0.8);
    b.on('pointerover', () => { b.hover = true; paint(b); }).on('pointerout', () => { b.hover = false; paint(b); });
    b.on('pointerdown', ev => { if (ev.button !== 0) return; ev.stopPropagation(); if (usable(light)) toggle(light); });
  }
  refreshFlames();
}
/** Asetus, kysely ja tapahtumat; kutsutaan init-vaiheessa. */
export function registerFlames() {
  game.settings.register(ID, 'lightButtons', { name: 'STONEQUILL.SettingLightButtons', hint: 'STONEQUILL.SettingLightButtonsHint', scope: 'world', config: true, type: String, default: 'all',
    choices: Object.fromEntries(LIGHT_BUTTONS.map(k => [k, `STONEQUILL.LightButtons.${k}`])), onChange: () => drawFlames() });
  CONFIG.queries[QUERY] = onToggleQuery;
  for (const h of ['canvasReady', 'createAmbientLight', 'deleteAmbientLight']) Hooks.on(h, () => drawFlames());
  Hooks.on('updateAmbientLight', (doc, change) => ['x', 'y', 'levels', 'config'].some(k => k in change) ? drawFlames() : refreshFlames());
  for (const h of ['activateCanvasLayer', 'sightRefresh', 'controlToken', 'updateToken', 'createToken', 'deleteToken']) Hooks.on(h, () => refreshFlames());
  Hooks.on('canvasTearDown', clearFlames);
}
