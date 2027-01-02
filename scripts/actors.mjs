// Stonequill – hahmot ja tokenit Foundryyn. Jokainen hahmotyyppi luodaan Actors-välilehdelle vain kerran (flag "kind");
// sen jälkeen hahmoon ei kosketa, joten pelinjohtajan arvot, nimet ja kuvat säilyvät ja kelpaavat kaikille kartoille.
import { drawToken, TOKEN_KINDS, TOKEN_VARIANTS } from './tokens.mjs';
import { speciesOf } from './describe.mjs';
import { saveQueue, SAVES_IN_FLIGHT } from './queue.mjs';
import { encode, upload } from './pictures.mjs';

const ID = 'stonequill';
const t = (k, d) => d ? game.i18n.format(`STONEQUILL.${k}`, d) : game.i18n.localize(`STONEQUILL.${k}`);
const GROUPS = {
  townsfolk: ['townsman', 'townswoman', 'innkeeper', 'cook', 'server', 'merchant', 'noble', 'sailor', 'priest', 'prisoner'], armed: ['soldier', 'bandit', 'cultist', 'ranger'],
  peoples: ['dwarf', 'elf', 'halfling'], monsters: ['orc', 'troll', 'demon'], undead: ['skeleton', 'zombie', 'ghost'], beasts: ['wolf', 'spider', 'rat'],
};
const KIND_OF = { orcs: 'orc', bandits: 'bandit', cult: 'cultist', soldiers: 'soldier', undead0: 'skeleton', undead1: 'zombie', undead2: 'ghost', beasts0: 'wolf', beasts1: 'spider', beasts2: 'rat' };
const LEADERS = { orc: ['orcs', 2], bandit: ['bandits', 1], cultist: ['cult', 0], soldier: ['soldiers', 2], skeleton: ['undead', 2], zombie: ['undead', 1], ghost: ['undead', 2], wolf: ['beasts', 1], spider: ['beasts', 2], rat: ['beasts', 1] };
const BIG = ['troll', 'demon'];
export const LIBRARY = [...TOKEN_KINDS, ...Object.keys(LEADERS).map(k => `lead-${k}`)];
const split = key => key.startsWith('lead-') ? [key.slice(5), true] : [key, false];
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
export function actorName(key) {
  const [kind, lead] = split(key), name = t(`TokenKind.${kind}`); if (!lead) return name;
  const title = cap(t(`Desc.Folk.Leader.${LEADERS[kind][0]}`));
  return ['undead', 'beasts'].includes(LEADERS[kind][0]) ? `${title} (${name.toLowerCase()})` : title;
}
// Pelijärjestelmän olentotyyppi: Rolemaster "Creature", muissa npc, monster tai ensimmäinen muu
export function creatureType(types) {
  const list = types.filter(x => x !== 'base'), low = x => x.toLowerCase().split('.').pop();
  for (const w of ['creature', 'npc', 'monster', 'enemy', 'adversary']) { const hit = list.find(x => low(x) === w); if (hit) return hit; }
  return list.find(x => !/loot|vehicle|party|group|hazard/i.test(x)) ?? list[0];
}
const actorOf = key => game.actors.find(a => a.getFlag(ID, 'kind') === key);

async function folderFor(group) {
  const get = async (key, name, parent) => game.folders.find(f => f.type === 'Actor' && f.getFlag(ID, 'group') === key) ?? await Folder.create({ name, type: 'Actor', folder: parent?.id ?? null, flags: { [ID]: { group: key } } });
  return get(group, t(`TokenGroup.${group}`), await get('root', 'Stonequill'));
}
async function startUploads(key, dir, queue) {
  const [kind, lead] = split(key), saving = [];
  for (const v of lead ? [LEADERS[kind][1]] : [...Array(TOKEN_VARIANTS).keys()]) {
    await queue.room();
    const cv = drawToken(kind, v, 400, lead), base = `${key}${lead ? '' : `-${v + 1}`}`;
    saving.push(queue.add(encode(cv, 0.92).then(blob => upload(blob, dir, base))));
  }
  return saving;
}

async function createActor(key, files) {
  const [kind, lead] = split(key), size = BIG.includes(kind) ? 2 : 1;
  const group = Object.keys(GROUPS).find(g => GROUPS[g].includes(kind)), hostile = !['townsfolk', 'peoples'].includes(group) && kind !== 'ranger', name = actorName(key);
  const D = CONST.TOKEN_DISPOSITIONS;
  const a = await Actor.create({
    name, type: creatureType(game.documentTypes.Actor), img: files[0], folder: (await folderFor(group)).id, flags: { [ID]: { kind: key } },
    prototypeToken: { name, actorLink: false, width: size, height: size, disposition: hostile ? D.HOSTILE : D.NEUTRAL, displayName: CONST.TOKEN_DISPLAY_MODES.OWNER_HOVER,
      // Kolme muunnelmaa: Foundry arpoo kuvan, kun hahmon raahaa kartalle
      randomImg: !lead, texture: { src: lead ? files[0] : files[0].replace(/-1(\.\w+)$/, '-*$1') } },
  });
  if (!a) throw new Error(t('ActorFailed', { name }));
  return a;
}

/** Puuttuvat hahmot; palauttaa { made, byKey }. */
export async function ensureActors(keys, dir) {
  const byKey = new Map(), queue = saveQueue(SAVES_IN_FLIGHT); let made = 0, created = Promise.resolve();
  try {
    for (const key of new Set(keys)) {
      const existing = actorOf(key);
      if (existing) { byKey.set(key, existing); continue; }
      const uploads = await startUploads(key, dir, queue);
      // Actors and folders are created one at a time (parallel calls would create the same folder twice), each as soon
      // as its own pictures are stored, so a later failure keeps the actors made so far.
      created = created.then(async () => { byKey.set(key, await createActor(key, await Promise.all(uploads))); made++; });
      created.catch(() => {}); // awaited in the finally block
    }
  } finally {
    await created;
  }
  return { made, byKey };
}

/** Kerroksen asukkaat: [{ key, x, y (ruutuina, keskipiste) }]. */
export function residents(m, opt) {
  const who = m.inhabitants, sp = who && speciesOf(who, opt.seed), kind = KIND_OF[who] ?? KIND_OF[sp], locals = who === 'locals'; if (!kind && !locals) return [];
  return (m.start?.folk ?? []).flatMap(s => { const key = s.kind === 'leader' ? `lead-${kind}` : s.kind === 'prisoner' ? 'prisoner' : kind; return s.cells.map(([x, y], i) => ({ key: s.roles?.[i] ?? key, x, y, ...(locals ? { calm: true } : {}) })); });
}
/** Asukkaat tokeneina sceneen: tavallinen väki näkyvissä, muut piilotettuina, ellei hideFoes ole pois. Kerran sceneä kohti: päivitys ei palauta siirrettyjä tai kaatuneita. */
export async function placeTokens(scene, data, floors, P, dir, hideFoes = true) {
  if (scene.getFlag(ID, 'tokens')) return 0;
  const all = floors.flatMap((f, i) => residents(f.m, f.opt).map(r => ({ ...r, L: data.levels[i] }))); if (!all.length) return 0;
  const { byKey } = await ensureActors(all.map(r => r.key), dir), count = {}, out = [];
  for (const r of all) {
    const a = byKey.get(r.key), p = a.prototypeToken, n = count[r.key] = (count[r.key] ?? 0) + 1, lead = r.key.startsWith('lead-');
    const src = p.texture.src, ours = p.randomImg && src?.includes(`/${r.key}-*.`);
    const doc = await a.getTokenDocument({
      x: Math.round((r.x - p.width / 2) * P), y: Math.round((r.y - p.height / 2) * P), elevation: r.L.elevation?.bottom ?? 0, level: r.L._id, hidden: !r.calm && hideFoes, ...(r.calm ? { disposition: CONST.TOKEN_DISPOSITIONS.NEUTRAL } : {}),
      name: lead ? p.name : `${p.name} ${n}`, ...(ours ? { texture: { src: src.replace('*', String((n - 1) % TOKEN_VARIANTS + 1)) } } : {}), flags: { [ID]: { gen: true } },
    }, { parent: scene });
    const o = doc.toObject(); delete o._id; o.name = lead ? p.name : `${p.name} ${n}`; out.push(o);
  }
  await scene.createEmbeddedDocuments('Token', out);
  await scene.setFlag(ID, 'tokens', true);
  return out.length;
}
