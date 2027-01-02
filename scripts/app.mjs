// Stonequill – generaattori-ikkuna (ApplicationV2).
// Tila on "suunnitelma" (design): koko kartan yhteiset asetukset + lista kerroksia (max MAX_FLOORS).
import { stairKey, stairSign, editStair, addStair, newStair, turnStair } from './stairs.mjs';
import { SPECIAL, shiftPiece, editPiece } from './clutter.mjs';
import { looseOf, pickLoose, liftLoose, keepLoose } from './loose.mjs';
import { finalLinks, stairFits, designLinks, renderLoose, doorAt, doorByKey, doorSpot, doorWalk, drawDoorMark, allLights, planOf, planPoint, itemAt, itemFits, drawItemMark, ROUGH, WEATHERS, underground, CITY_STREETS, HOUSE_PLANS, SMUGGLERS, CITY_MARKS, RIVER_LIFE, roomChoices, roomAtPoint, roomByKey, drawRoomMark, roomPool, drawAreaGrid, AREA_AMOUNTS, AREA_COASTS, AREA_RIVERS, AREA_DELTAS, AREA_SCALES, AREA_GRIDS, AREA_NAMES, CONDITION_LIST, BARROW_SHAPES, CONDITION_TYPES, ENC_SITES, ENC_SETUPS, encSiteChoice, SEASONS, TERRAINS, terrainChoice, seasonChoice, landOf, snowy, TIMES, timeOf, mainIndex, levelOf, topLevel, ACCESS_OK, floorAccess, setStairWords, SIZES, MAX_FLOORS, buildMap, render, renderRoof, roofRect, foundryScene, drawFoundryOverlay, exportFileName, floorOptions, INHABITANTS, FOLK_TYPES, MAP_GENERATION, drawHidden } from './generator.mjs';
import { encodeDesign, decodeDesign } from './mapcode.mjs';
import { placeTokens, ensureActors, LIBRARY } from './actors.mjs';
import { PAPERS, PRINT_SCALES, usedCells, sheetPlan, sheetAt, drawPlan, floorPages, writePdf } from './print.mjs';
import { hideSecrets, hidePlaces, secretCells, parchment, nextCorner, KNOWN_KINDS } from './player.mjs';
import { placeTraits, findPlace } from './places.mjs';
import { SK, SKETCH_TYPES, sketchUsed, packSketch, unpackSketch, fitSketch, paintRect, paintLine, sketchFromMap } from './sketch.mjs';
import { DOOR_KINDS, doorKey, doorKind, doorsFit, doorsUsed, changeDoor, dropDoor, backDoor, addDoor } from './doors.mjs';
import { ITEM_KINDS, itemId, editsFit, editsUsed, editItem, addItem, newItem, turnItem } from './items.mjs';
import { moveDark, eventDialog, endEvents, activeEvents } from './events.mjs';
import { describeFloor, pageContent, ownText, refreshContent } from './describe.mjs';

const MODULE_ID = 'stonequill';
const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

const randomSeed = () => Math.floor(Math.random() * 1e6);
// Käännökset (lang/*.json); avaimet ilman STONEQUILL-etuliitettä.
const t = (key, data) => data ? game.i18n.format(`STONEQUILL.${key}`, data) : game.i18n.localize(`STONEQUILL.${key}`);
// Kerroksen oletusnimi tyypin mukaan; tunnistetaan myös, onko nykyinen nimi jokin oletusnimi.
// Kerroksen numero tasosta: pääkerros 1, sen yläpuolella 2, 3…, alapuolella −1, −2…
const floorNo = (d, i) => { const lv = levelOf(d, i); return lv >= 0 ? lv + 1 : lv; };
const autoFloorName = (f, d, i) => { const n = floorNo(d, i); return f.type === 'ship' ? (f.deck === 'deck' ? t('FloorN', { n }) : f.deck === 'castle' ? t('PoopDeck') : t('BelowDeck')) : f.type === 'temple' && n < 0 ? t('Crypt') : f.part && TAVERN_TYPES.includes(f.type) ? t(`${partPrefix(f.type)}PartChoice.${f.part}`) : t('FloorN', { n }); }
const isAutoName = name => new RegExp('^' + t('FloorN', { n: '@@' }).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('@@', '[−-]?\\d+') + '$').test(name) || [ t('BelowDeck'), t('PoopDeck'), t('Crypt'), ...['attic', 'upper', 'ground', 'cellar'].flatMap(p => ['Tavern', 'Mansion', 'Castle'].map(q => t(`${q}PartChoice.${p}`)))].includes(name);
const newFloor = (n, from = {}) => ({
  name: from.type === 'ship' ? t('BelowDeck') : from.type === 'temple' ? t('Crypt') : from.part && TAVERN_TYPES.includes(from.type) ? t(`${partPrefix(from.type)}PartChoice.${from.part}`) : t('FloorN', { n }),
  ...(from.part && TAVERN_TYPES.includes(from.type) ? { part: from.part } : {}), type: from.type ?? 'cave', density: from.density ?? 5, loops: from.loops ?? 1, seed: randomSeed(),
  layout: from.type === 'ship' ? 'corridor' : from.layout ?? 'random',
  ...(from.type === 'ship' ? { deck: from.deck ?? 'below' } : {}),
  ...(from.part === 'upper' ? { innRooms: 'random' } : {}),
  ...(from.type === 'area' ? { areaDelta: 'random', areaIsles: true } : {}),
  ...(from.type === 'encounter' ? { encSite: 'random', encRuins: 'random', encCover: true, encMore: 2, caveStairs: true, encRough: 'random', encSpecial: 'random' } : {}),
});
// Kohtaamisen maasto arvotaan oletuksena. Itse valittu maasto säilyy, ja muihin karttatyyppeihin palatessa arvonta poistuu.
const defaultTerrain = (type, prev, now = 'green') => type === 'encounter' && now === 'green' ? { terrain: 'random' } : prev === 'encounter' && now === 'random' ? { terrain: 'green' } : {};
const DEFAULT_DESIGN = () => ({
  style: 'stipple', size: 'm', scale: '5ft', title: '', colors: 'advanced', letters: true,
  numbers: true, showTitle: true, frame: true, grid: false, showWalls: false, time: 'day', exportP: 100, lights: true, lightsOn: 'auto', tokens: true, hideFoes: false, starts: 'npc', looseItems: true,
  direction: 'down', floorHeight: 10, stairsPerLink: 1, stairSeed: randomSeed(), shipStairs: 'ends', tavernShape: 'random',
  floors: [newFloor(1)], current: 0,
});

// Luonnoksen siveltimet: [tunnus, kuvake, ruudun arvo]; värit samassa järjestyksessä kuin arvot
const PAD_TOOLS = [['hall', 'fa-vector-square', SK.hall], ['round', 'fa-circle', SK.round], ['cave', 'fa-mountain', SK.cave], ['corridor', 'fa-route', SK.corridor], ['water', 'fa-water', SK.water], ['erase', 'fa-eraser', SK.none]];
const itemName = k => { const s = t(`Desc.Furn.${k}`).split('|')[0]; return s.charAt(0).toUpperCase() + s.slice(1); };
const PAD_COLORS = [null, 'rgba(214,140,52,.55)', 'rgba(222,186,70,.55)', 'rgba(106,126,92,.55)', 'rgba(150,92,60,.6)', 'rgba(52,128,190,.55)'], PAD_SIZES = [1, 2, 3, 5, 7];
const TYPES = [['dungeon'], ['cave'], ['mixed'], ['tower'], ['fortress'], ['village'], ['camp'], ['harbor'], ['temple'], ['city'], ['mansion'], ['castle'], ['ship'], ['barrow'], ['sewer'], ['mine'], ['inn'], ['encounter'], ['area']].map(([v, dis]) => [v, `Type.${v}`, dis]);
const keyed = (prefix, vals) => vals.map(v => [v, `${prefix}.${String(v).replace('.', '_')}`]);   // piste on käännösavaimissa erotin
// Aluekartan valinnat: [kenttä, vaihtoehdot, oletus]; "random" arvotaan siemenestä
const AREA_FIELDS = [['areaCoast', 'AreaCoastChoice', ['random', ...AREA_COASTS], 'random'], ...['Mountains', 'Hills', 'Forest', 'Marsh'].map(k => [`area${k}`, 'AreaAmountChoice', ['random', ...Object.keys(AREA_AMOUNTS)], 'random']), ['areaRiver', 'AreaRiverChoice', ['random', ...AREA_RIVERS], 'random'], ['areaDelta', 'AreaDeltaChoice', ['random', ...AREA_DELTAS], 'none'],   // vanhat kartat: ei suistoa
  ['areaSettle', 'AreaAmountChoice', ['random', ...Object.keys(AREA_AMOUNTS)], 'random'], ['areaNames', 'AreaNamesChoice', AREA_NAMES, 'main'], ['areaScale', 'AreaScaleChoice', AREA_SCALES, '2mi'], ['areaGrid', 'AreaGridChoice', AREA_GRIDS, 'none']];
const STYLES = keyed('Style', ['stipple', 'hatch', 'solid', 'grey']);
const SIZE_LABELS = keyed('SizeChoice', ['s', 'm', 'l']);
const SCALE_LABELS = keyed('ScaleChoice', ['5ft', '10ft', '1.5m', '3m']);
const DOOR_STYLES = keyed('DoorStyleChoice', ['swing', 'plain']);
const CONDITIONS = keyed('ConditionChoice', ['random', ...CONDITION_LIST]);
// Vallituskerros on tarjolla vain tornin ylimmälle kerrokselle (tai yksikerroksiselle tornille).
const canBattle = (d, i) => d.floors[i].type === 'tower' && (d.floors.length === 1 || (levelOf(d, i) > 0 && levelOf(d, i) === topLevel(d)));
// Portaiden ylös/alas-sanat käyttäjän kielellä ennen piirtoa
const stairWords = () => setStairWords({ up: t('StairsUp'), down: t('StairsDown'), legend: Object.fromEntries(['T', 'I', 'MH', 'SP', 'WH', 'HM', 'N', 'BS', 'MI', 'H', 'SH'].map(c => [c, t('LegendName.' + c)])) });
const EXPORT_P = [[50, '50'], [70, '70'], [100, 'ExportDefault']];
// Esikatselun tarkkuus: enintään 16 Mpx, jotta zoomaus pysyy sujuvana
const previewP = (m, want) => Math.max(10, Math.floor(Math.min(want, 100, Math.sqrt(16e6 / (m.cols * m.rows)))));
const MAX_SIDE = 8192, MAX_AREA = 70e6;
const DIRECTIONS = keyed('DirectionChoice', ['down', 'up']);
const STAIRS = [[1, '1'], [2, '2'], [3, '3']];
// Laivan kannet ylhäältä alas; kerrokset järjestetään tähän järjestykseen automaattisesti.
const SHIP_DECKS = keyed('DeckChoice', ['castle', 'deck', 'below']);
const SHIP_STAIRS = keyed('ShipStairsChoice', ['ends', 'random']);
const DECK_RANK = { castle: 0, deck: 1, below: 2 };
const isShipDesign = d => d.floors.every(f => f.type === 'ship');
// Sataman kerrokset: kapakan yläkerta, katutaso (satama), kapakan kellari; muut kerrokset niiden alla.
const HARBOR_PARTS = keyed('TavernPartChoice', ['attic', 'upper', 'ground', 'cellar']);
const MANSION_PARTS = keyed('MansionPartChoice', ['attic', 'upper', 'ground', 'cellar']);
const CASTLE_PARTS = keyed('CastlePartChoice', ['attic', 'upper', 'ground', 'cellar']);
const TAVERN_SHAPES = keyed('TavernShapeChoice', ['random', 'wide', 'narrow']);
const INN_ROOMS = keyed('InnRoomsChoice', ['random', 'private', 'dorm']);
const STREAMS = keyed('StreamChoice', ['random', 'none', 'stream', 'mill']);
const MOATS = keyed('MoatChoice', ['random', 'none', 'moat']);
const ENC_WATERS = keyed('EncWaterChoice', ['random', 'none', 'river', 'lake']), ENC_SITE_LIST = keyed('EncSiteChoice', ['random', 'none', ...ENC_SITES]), ENC_SETUP_LIST = keyed('EncSetupChoice', ['none', 'random', ...ENC_SETUPS]), ENC_RUINS = keyed('EncRuinsChoice', ['random', '1', '2', '3']);
const INN_SHAPE_LIST = keyed('InnShapeChoice', ['random', 'roadside', 'court', 'crossroads']);
const CASTLE_KEEPS = keyed('CastleKeepChoice', ['random', 'rect', 'L']);
const RIVERS = keyed('CityRiverChoice', ['random', 'none', 'river']);
const HARBOR_SIDES = keyed('HarborSideChoice', ['random', 'bottom', 'top', 'left', 'right']);
const ALEHOUSES = keyed('AlehouseChoice', ['random', 'none', 'yes']);
const FOLKS = keyed('InhabitantsChoice', ['none', 'random', ...INHABITANTS]);
const TRAPS = keyed('TrapsChoice', ['none', 'few', 'many']), HAZARDS = keyed('HazardsChoice', ['none', 'few', 'many']), COVERS = keyed('CoverChoice', ['none', 'few', 'many']);
// Kylällä on oma kenttä: 1.6.0 tallensi housePlan-arvon myös kyliin, eivätkä ne saa muuttua
const planKey = type => type === 'village' ? 'villageHouses' : 'housePlan';
const HOUSE_LIST = keyed('HousePlanChoice', ['random', ...HOUSE_PLANS]), SMUG_LIST = keyed('SmugglersChoice', ['random', ...SMUGGLERS]);
const STREET_LIST = keyed('CityStreetsChoice', ['random', ...CITY_STREETS]);
const WEATHER_LIST = keyed('WeatherChoice', ['clear', 'random', ...Object.keys(WEATHERS).slice(1)]), ENC_ROUGH = keyed('EncRoughChoice', ['random', 'none', 'mix', ...ROUGH]), ENC_SPECIAL = keyed('EncSpecialChoice', ['random', 'none', 'mix', ...SPECIAL]);
const SEASON_LIST = keyed('SeasonChoice', ['random', ...SEASONS]), TERRAIN_LIST = keyed('TerrainChoice', ['random', ...TERRAINS]), OUTDOOR = ['tower', 'fortress', 'village', 'camp', 'harbor', 'temple', 'city', 'mansion', 'castle', 'inn', 'barrow', 'encounter'];
const TIME_LIST = keyed('TimeChoice', TIMES);
const STARTS = keyed('StartsChoice', ['none', 'npc', 'all']), startsValue = d => d.starts === true ? 'all' : d.starts || 'none';
// Kun asukkaat luodaan tokeneina, heille ei tule merkkejä: valittavana on vain pelaajien saapumispaikka
const startOptions = d => d.tokens && d.floors.some(x => FOLK_TYPES.includes(x.type)) ? [[startsValue(d) === 'none' ? 'none' : 'npc', 'StartsTokens.none'], ['all', 'StartsTokens.all']] : STARTS;
const LIGHT_MODES = keyed('LightModeChoice', ['auto', 'all', 'none']), lightsValue = d => d.lightsOn === false ? 'none' : ['all', 'none'].includes(d.lightsOn) ? d.lightsOn : 'auto';
const CITY_MARK_LIST = keyed('CityMarkChoice', ['random', ...CITY_MARKS]);
const RIVER_LIVES = keyed('RiverLifeChoice', ['random', ...RIVER_LIFE]);
const DW_RIVERS = keyed('DwRiverChoice', ['random', 'none', 'river']);
const TAVERN_TYPES = ['harbor', 'village', 'city', 'mansion', 'castle', 'inn'];
const partPrefix = type => type === 'mansion' ? 'Mansion' : type === 'castle' ? 'Castle' : 'Tavern';
const PART_RANK = { attic: 0, upper: 1, ground: 2, cellar: 3 };
const partOf = f => TAVERN_TYPES.includes(f.type) ? (f.part ?? 'ground') : null;
const isHarborDesign = d => d.floors.some(f => TAVERN_TYPES.includes(f.type));
const nextHarborPart = d => ['upper', 'cellar', 'attic'].find(p => !d.floors.some(f => partOf(f) === p));
const deckOf = (d, i) => d.floors[i].deck ?? (i === 0 ? 'deck' : 'below');
const LAYOUTS = keyed('LayoutChoice', ['random', 'rooms', 'corridor', 'hall', 'mixed', 'ring']);

const VARIANTS = keyed('VariantChoice', ['random', 'classic', 'greathall', 'halls', 'cells', 'maze', 'dwarf']);
const ENTRIES = keyed('EntryChoice', ['none', 'stairs', 'gate', 'edge']);
const MINE_ENTRIES = [['none', 'EntryChoice.none'], ['edge', 'EntryChoice.mine']];
const isEntryFloor = (d, f) => d.current === mainIndex(d) && (f.type !== 'dungeon' || d.floors.length === 1 || topLevel(d) === 0);   // kerros, jolla on oletuksena sisäänkäynti
const MINE_SHAPE_LIST = keyed('MineShapeChoice', ['random', 'drift', 'pillars', 'shaft']);
const MINE_ORE_LIST = keyed('MineOreChoice', ['random', 'iron', 'copper', 'silver', 'gold', 'gems', 'coal']);
const SEWER_SHAPE_LIST = keyed('SewerShapeChoice', ['random', 'grid', 'main', 'cistern']);
const MIX_STAIRS = keyed('MixStairsChoice', ['built', 'any']);
const CAVE_SHAPES = keyed('CaveShapeChoice', ['random', 'chambers', 'cavern', 'tunnels']);
const SHIP_LAYOUTS = keyed('LayoutChoice', ['random', 'rooms', 'corridor', 'hall', 'mixed', 'cabins']);
const MIX_LAYOUTS = keyed('MixLayoutChoice', ['scatter', 'split']);
const FORT_SHAPES = keyed('FortShapeChoice', ['random', 'classic', 'hex', 'tri', 'ring']);
const TOWER_SHAPES = keyed('TowerShapeChoice', ['random', 'round', 'oval', 'square', 'oct', 'twin', 'tri']);
const KEEP_SHAPES = keyed('TowerShapeChoice', ['random', 'round', 'oval', 'square', 'oct', 'twin', 'tri']);
const COLOR_MODES = keyed('ColorsChoice', ['off', 'simple', 'advanced']);
const colorModeOf = d => d.colors === false || d.colors === 'off' ? 'off' : d.colors === 'simple' ? 'simple' : 'advanced';
const BARROW_SHAPE_LIST = keyed('BarrowShapeChoice', ['random', ...Object.keys(BARROW_SHAPES)]);
const TEMPLE_SHAPES = keyed('TempleShapeChoice', ['random', 'rect', 'cross']);
const TEMPLE_SITES = keyed('TempleSiteChoice', ['random', 'ground', 'cave']);
const WALL_TOWERS = keyed('TowerShapeChoice', ['random', 'round', 'square', 'oct']);
const WATERS = keyed('WaterChoice', ['none', 'random', 'lake', 'river', 'both', 'sea']);
const choices = (list, value) => list.map(([v, label, disabled]) => ({ value: v, label: /^\d+$/.test(label) ? label : t(label), disabled: !!disabled, selected: String(v) === String(value) }));

// Aakkosjärjestykseen käyttäjän kielellä; first = ylimpinä pysyvät, järjestyksessä. Vain valikko muuttuu, ei arvonta.
const byLabel = (list, first = ['random', 'none']) => { const top = q => (first.indexOf(q.value) + 1) || 99; return [...list].sort((a, b) => top(a) - top(b) || a.label.localeCompare(b.label, game.i18n.lang)); };

// Vanhat (yksikerroksiset) tallennetut asetukset muunnetaan kerrosmuotoon.
// editor = editorin muistamat asetukset: edellisestä versiosta puuttuvat valinnat tulevat uusista oletuksista.
function loadDesign(saved, editor = false) {
  const d = DEFAULT_DESIGN();
  if (!saved || typeof saved !== 'object' || !Object.keys(saved).length) return d;   // {} = editoria ei ole vielä käytetty
  if (!editor) { d.tokens = false; d.starts = 'none'; d.hideFoes = true; d.looseItems = false; }   // ennen oletuksen vaihtoa tallennettu kartta: tokeneita tai merkkejä ei lisätä pyytämättä
  if (!Array.isArray(saved.floors)) {
    const { type, density, loops, seed, ...rest } = saved;
    return { ...d, ...rest, floors: [{ ...newFloor(1), type: type ?? 'cave', density: density ?? 3, loops: loops ?? 0.4, seed: seed ?? randomSeed() }], current: 0 };
  }
  const out = { ...d, ...saved, floors: saved.floors.slice(0, MAX_FLOORS) };
  // Versio 1.2.0 ei tuntenut hideFoes-asetusta; sen kohtaamisissa Satunnainen arpoo saman paikan kuin silloin
  if (!('hideFoes' in saved)) out.floors = out.floors.map(f => f.type === 'encounter' && !f.encMore ? { ...f, enc120: true } : f);
  if (!out.floors.length) out.floors = [newFloor(1)];
  out.current = Math.min(Math.max(0, out.current | 0), out.floors.length - 1);
  out.main = mainIndex(out);
  return out;
}

// Lisää kerros suunnitelmaan (sama logiikka +-napille ja Palauta oletukset -napille).
function addFloorTo(d, where = 'down') {
  if (d.floors.length >= MAX_FLOORS) return false;
  const from = floorTemplate(d, where); if (!from) return false;
  const main = mainIndex(d), nf = newFloor(d.floors.length + 1, from);
  // Uusi kerros ylimmäksi tai alimmaksi; taulukon järjestys riippuu suunnasta ('down' = ylhäältä alas)
  const atEnd = (where === 'up') === (d.direction === 'up');
  for (const f of d.floors) if (f.type === 'encounter') f.caveStairs = true;   // portaat luolaan tai raunioon, jos sellainen on
  if (atEnd) d.floors.push(nf); else d.floors.unshift(nf);
  d.main = atEnd ? main : main + 1;
  d.current = d.floors.indexOf(nf);
  d.floors.forEach((x, i) => { if (x === nf || isAutoName(x.name)) x.name = autoFloorName(x, d, i); });
  return true;
}
// Ylin tai alin kerros (lisäyksen pohja)
const edgeIndex = (d, where) => d.floors.reduce((a, _, i) => (where === 'up' ? levelOf(d, i) > levelOf(d, a) : levelOf(d, i) < levelOf(d, a)) ? i : a, 0);
// Lisättävän kerroksen tyyppi: kapakan yläkerta/ullakko ja kellari, laivan peräkansi ja kannen alla, linnoituksen päälinna,
// tornin yläkerrokset ja kellari, temppelin krypta; muuten luolasto. null = tähän suuntaan ei voi lisätä.
function floorTemplate(d, where) {
  if (d.floors.some(f => f.type === 'area')) return null;   // aluekartassa ei ole kerroksia
  const e = d.floors[edgeIndex(d, where)], mf = d.floors[mainIndex(d)], base = { density: e.density ?? 5, loops: e.loops ?? 1 };
  if (TAVERN_TYPES.includes(mf.type) && TAVERN_TYPES.includes(e.type)) {
    if (where === 'up') { const p = ['upper', 'attic'].find(q => !d.floors.some(f => partOf(f) === q)); return p ? { type: mf.type, part: p, density: e.density, loops: 1 } : null; }
    return d.floors.some(f => partOf(f) === 'cellar') ? { ...base, type: mf.type === 'city' ? 'sewer' : 'dungeon' } : { type: mf.type, part: 'cellar', density: e.density, loops: 1 };
  }
  if (e.type === 'ship') {
    if (where === 'up') return d.floors.some((f, i) => f.type === 'ship' && deckOf(d, i) === 'castle') ? null : { ...base, type: 'ship', deck: 'castle' };
    return { ...base, type: 'ship', deck: 'below' };
  }
  if (where === 'up') {
    if (e.type === 'tower' && mf.type === 'encounter') return null;   // rauniotornissa on yksi yläkerta
    if (e.type === 'encounter') return e.encRuin !== false ? { ...base, type: 'tower', layout: 'random', condition: 'ruin' } : null;   // rauniotornin yläkerta
    if (e.type === 'fortress' || e.type === 'tower') return { ...base, type: 'tower', layout: e.layout };
    if (e.type === 'sewer') return { ...base, type: 'dungeon' };
    return ['dungeon', 'cave', 'mixed', 'mine'].includes(e.type) ? { ...base, type: e.type, layout: e.layout } : null;
  }
  if (['temple', 'tower', 'barrow'].includes(e.type) || ['dungeon', 'cave', 'mixed', 'mine'].includes(e.type)) return { ...base, type: e.type, layout: e.layout };
  return { ...base, type: 'dungeon' };
}

// Oletuskerrokset karttatyypille (Palauta oletukset ja pääkerroksen tyypin vaihto): kapakan yläkerta ja kellari,
// laivan peräkansi ja kannen alla, temppelin krypta, tornin ja linnoituksen päälinnan yläkerros. Kaikki valinnat Satunnainen.
function defaultStack(type) {
  const tavern = TAVERN_TYPES.includes(type);
  const f = newFloor(1, tavern ? { type, part: 'ground' } : { type });
  f.density = 5; f.loops = 1; f.layout = 'random'; delete f.deck;
  Object.assign(f, { variant: 'random', caveShape: 'random', water: 'random', towerShape: 'random', fortShape: 'random', wallTowers: 'random', keepShape: 'random',
    templeShape: 'random', templeSite: 'random', barrowShape: 'random', sewerShape: 'random', mineShape: 'random', mineOre: 'random', innShape: 'random', dwRiver: 'random', stream: 'random', moat: 'random', castleKeep: 'random', river: 'random', riverLife: 'random', cityMark: 'random', cityStreets: 'random', housePlan: 'random', villageHouses: 'random', alehouse: 'random', harborSide: 'random' });
  const d = { floors: [f], current: 0, direction: 'down', main: 0 };
  if (type === 'ship') {
    f.deck = 'deck'; f.layout = 'random';
    const poop = newFloor(2, { type: 'ship', density: 5, loops: 1 }); poop.deck = 'castle'; poop.layout = 'random';
    const below = newFloor(3, { type: 'ship', density: 5, loops: 1 }); below.deck = 'below'; below.layout = 'random';
    d.floors = [poop, f, below]; d.main = 1;
  } else {
    const dirs = tavern ? ['up', 'down'] : ['temple', 'barrow'].includes(type) ? ['down'] : ['tower', 'fortress'].includes(type) ? ['up'] : [];
    for (const w of dirs) addFloorTo(d, w);
  }
  d.floors.forEach((x, i) => { x.name = autoFloorName(x, d, i); });
  d.current = Math.max(0, d.floors.indexOf(f));
  return { floors: d.floors, current: d.current, direction: d.direction, main: mainIndex(d) };
}

// Aluekartan paikan oma kartta: tyylin asetukset nykyisestä suunnitelmasta, sisältö paikasta
const PLACE_PREFS = ['looseItems', 'style', 'doorStyle', 'colors', 'scale', 'letters', 'numbers', 'showTitle', 'frame', 'grid', 'showWalls', 'exportP', 'lights', 'lightsOn', 'tokens', 'hideFoes', 'roofs', 'treeWalls', 'notes', 'descriptions', 'furniture', 'floorTex', 'starts', 'hazards', 'cover', 'traps', 'locks', 'treasure', 'time', 'season', 'floorHeight'];
function placeDesign(T, p, prefs = {}) {
  const q = placeTraits(T, p), d = { ...DEFAULT_DESIGN(), ...Object.fromEntries(PLACE_PREFS.filter(k => prefs[k] !== undefined).map(k => [k, prefs[k]])), ...defaultStack(q.type) };
  Object.assign(d, { title: p.name, size: q.size, terrain: q.terrain, condition: q.condition, stairSeed: q.seed('stairs') });
  d.floors.forEach((f, i) => { f.seed = q.seed(i); if (q.folk) f.inhabitants = q.folk; });
  Object.assign(d.floors[mainIndex(d)], q.fields);
  return d;
}

// Editorin ikkuna täyttää oletuksena selainikkunan kapeaa reunusta lukuun ottamatta. Itse muutettu paikka ja koko
// muistetaan osuuksina, joten ne sopivat myös toisen kokoiseen ikkunaan tai näyttöön.
const WIN_GAP = 16, WIN_MIN = [640, 420];
export function windowBox(saved, vw, vh) {
  const W = vw - 2 * WIN_GAP, H = vh - 2 * WIN_GAP, ok = ['x', 'y', 'w', 'h'].every(k => Number.isFinite(saved?.[k])), lim = (v, a, b) => Math.round(Math.max(a, Math.min(b, v)));
  const s = ok ? saved : { x: 0, y: 0, w: 1, h: 1 }, width = lim(s.w * W, Math.min(WIN_MIN[0], W), W), height = lim(s.h * H, Math.min(WIN_MIN[1], H), H);
  return { width, height, left: lim(WIN_GAP + s.x * W, WIN_GAP, WIN_GAP + W - width), top: lim(WIN_GAP + s.y * H, WIN_GAP, WIN_GAP + H - height) };
}
export function windowShare(p, vw, vh) {
  const W = vw - 2 * WIN_GAP, H = vh - 2 * WIN_GAP; if (p.width >= W - 24 && p.height >= H - 24) return {};   // koko ikkunan täyttävä koko on sama kuin oletus
  return { x: (p.left - WIN_GAP) / W, y: (p.top - WIN_GAP) / H, w: p.width / W, h: p.height / H };
}
export class StonequillApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: 'stonequill-app',
    tag: 'form',
    classes: ['stonequill'],
    window: { title: 'Stonequill', icon: 'fa-solid fa-feather-pointed', resizable: true },
    position: { width: 1200, height: 860 },
    form: { submitOnChange: false, closeOnSubmit: false },
    actions: {
      reroll: StonequillApp.#onReroll,
      createScene: StonequillApp.#onCreateScene,
      updateScene: StonequillApp.#onUpdateScene,
      detachScene: StonequillApp.#onDetachScene,
      selectFloor: StonequillApp.#onSelectFloor,
      addFloor: StonequillApp.#onAddFloor,
      removeFloor: StonequillApp.#onRemoveFloor,
      rerollFolk: StonequillApp.#onRerollFolk, rerollClutter: StonequillApp.#onRerollClutter, rerollRoom: StonequillApp.#onRerollRoom, restoreRoom: StonequillApp.#onRestoreRoom, closeRoom: StonequillApp.#onCloseRoom,
      rerollStairs: StonequillApp.#onRerollStairs,
      resetDefaults: StonequillApp.#onResetDefaults,
      doorPad: StonequillApp.#onDoorPad, doorAdd: StonequillApp.#onDoorAdd, doorTurn: StonequillApp.#onDoorTurn, doorDrop: StonequillApp.#onDoorDrop, doorUndo: StonequillApp.#onDoorUndo, doorReset: StonequillApp.#onDoorReset,
      itemPad: StonequillApp.#onItemPad, itemTurn: StonequillApp.#onItemTurn, itemDrop: StonequillApp.#onItemDrop, itemUndo: StonequillApp.#onItemUndo, itemReset: StonequillApp.#onItemReset,
      sketchPad: StonequillApp.#onSketchPad, sketchTool: StonequillApp.#onSketchTool, sketchUndo: StonequillApp.#onSketchUndo, sketchClear: StonequillApp.#onSketchClear, sketchBase: StonequillApp.#onSketchBase, sketchRemove: StonequillApp.#onSketchRemove,
      tokenLibrary: StonequillApp.#onTokenLibrary,
      copyCode: StonequillApp.#onCopyCode,
      openCode: StonequillApp.#onOpenCode,
      renamePlaces: StonequillApp.#onRenamePlaces,
      playerMap: StonequillApp.#onPlayerMap, printMap: StonequillApp.#onPrintMap, sceneEvent: StonequillApp.#onSceneEvent,
      rerollNames: StonequillApp.#onRerollNames,
      zoomIn: StonequillApp.#onZoomIn,
      zoomOut: StonequillApp.#onZoomOut,
      zoomFit: StonequillApp.#onZoomFit,
      detachPlace: StonequillApp.#onDetachPlace,
    },
  };

  static PARTS = { main: { template: `modules/${MODULE_ID}/templates/stonequill.hbs` } };

  static #instance;
  // scene annettuna: avaa scenen asetukset muokattavaksi ("Luo uudelleen").
  static open(scene) {
    this.#instance ??= new StonequillApp();
    if (scene) this.#instance.#edit(scene);
    return this.#instance.render({ force: true });
  }

  // Aluekartan scene, johon journalsivu kuuluu, tai null
  static areaSceneOf(page) {
    const sc = game.scenes.get(page?.parent?.flags?.[MODULE_ID]?.scene), fl = page?.flags?.[MODULE_ID];
    return sc?.flags?.[MODULE_ID]?.design?.floors?.[0]?.type === 'area' && fl && !fl.overview && fl.auto !== undefined ? sc : null;
  }
  // Paikan kartta editoriin. Luotu scene linkitetään journalsivuun.
  static openPlace(page) {
    const sc = this.areaSceneOf(page); if (!sc) return;
    const ad = loadDesign(foundry.utils.deepClone(sc.flags[MODULE_ID].design)), T = buildMap(floorOptions(ad, 0)).area, p = findPlace(T, { key: page.flags[MODULE_ID].place, name: page.name });
    if (!p) return ui.notifications.warn(t('PlaceMissing'));
    this.#instance ??= new StonequillApp();
    const app = this.#instance; app.#design = placeDesign(T, p, app.#design); app.#target = null; app.#place = { page: page.uuid, name: p.name };
    app.#save(); return app.render({ force: true });
  }

  #place = null;                                        // aluekartan paikka, jolle karttaa tehdään: { page, name }
  #design;
  #target = null;                                       // muokattavan scenen tunnus

  #edit(scene) {
    const fl = scene.flags?.[MODULE_ID];
    if (!fl?.design) return ui.notifications.warn(t('NotStonequill'));
    this.#design = loadDesign(foundry.utils.deepClone(fl.design));
    if (fl.gridPx) this.#design.exportP = fl.gridPx;
    this.#target = scene.id; this.#place = null;
  }
  #timer = 0;

  constructor(options) {
    super(options);
    this.#design = loadDesign(game.settings.get(MODULE_ID, 'lastOptions'), true);
  }

  get #floor() { return this.#design.floors[this.#design.current]; }

  async _prepareContext() {
    const d = this.#design, f = this.#floor, canSketch = SKETCH_TYPES.includes(f.type), sk = canSketch && sketchUsed(f.sketch); this.#padSync(); if (this.#moves && (this.#moves.f !== f || !this.#canMove)) this.#moves = null;
    const canDoors = f.type !== 'area' && (f.type !== 'cave' || sk); if (this.#gates && (this.#gates.f !== f || !canDoors)) this.#gates = null;
    return {
      canSketch, sketch: sk, sketchFill: !!f.sketchFill, showAmounts: f.type !== 'area' && (!sk || f.sketchFill), canMove: this.#canMove, canAdd: d.furniture !== false || d.floors.length > 1, movesOn: !!this.#moves, canDoors, doorsOn: !!this.#gates, doorLooks: this.#gates ? [{ value: '', label: t('DoorLookMap') }, ...DOOR_STYLES.map(([value, k]) => ({ value, label: t(k) }))] : [], itemKinds: this.#moves ? [...this.#stairWays().map(([value]) => ({ value, label: t(value === '#down' ? 'StairsAddDown' : 'StairsAddUp') })), ...Object.keys(d.furniture === false ? {} : ITEM_KINDS).map(k => ({ value: k, label: itemName(k) })).sort((a, b) => a.label.localeCompare(b.label, game.i18n.lang))] : [], padOn: !!this.#pad, padTools: PAD_TOOLS.map(([id, icon]) => ({ id, icon, label: t(`SketchTool.${id}`), tip: t(`SketchToolTip.${id}`), on: this.#pad?.tool === id })), padSizes: PAD_SIZES.map(v => ({ value: v, label: t('SketchSize', { n: v }), selected: v === this.#pad?.size })),
      d, f, isMainFloor: d.current === mainIndex(d),
      multi: d.floors.length > 1,
      floorTabs: d.floors.map((fl, i) => ({ index: i, name: fl.name, active: i === d.current, main: i === mainIndex(d), lv: levelOf(d, i) }))
        .sort((a, b) => b.lv - a.lv).map(x => ({ ...x, lvText: x.lv > 0 ? `+${x.lv}` : x.lv < 0 ? `−${-x.lv}` : '0' })),
      canAddUp: d.floors.length < MAX_FLOORS && !!floorTemplate(d, 'up'), canAddDown: d.floors.length < MAX_FLOORS && !!floorTemplate(d, 'down'), maxFloors: MAX_FLOORS,
      isArea: f.type === 'area', showTitle: d.showTitle !== false, areaFields: f.type === 'area' ? AREA_FIELDS.map(([k, pre, vals, def]) => ({ name: `f-${k}`, label: t(k[0].toUpperCase() + k.slice(1)), tip: t(k[0].toUpperCase() + k.slice(1) + 'Tip'), list: choices(keyed(pre, vals), f[k] ?? def) })) : [],
      types: byLabel(choices(TYPES.filter(([v]) => v !== 'area' || d.current === mainIndex(d)), f.type), ['dungeon', 'cave', 'mixed']), styles: choices(STYLES, d.style), doorStyles: choices(DOOR_STYLES, d.doorStyle ?? 'swing'), sizes: choices(SIZE_LABELS, d.size),
      scales: choices(SCALE_LABELS, d.scale), exportPs: choices(EXPORT_P, d.exportP),
      directions: choices(DIRECTIONS, d.direction), stairs: choices(STAIRS, d.stairsPerLink),
      isTower: (['tower', 'fortress'].includes(f.type) || (f.type === 'ship' && deckOf(d, d.current) === 'below')) && !(canBattle(d, d.current) && f.battlements),
      showBattlements: canBattle(d, d.current), battlements: !!f.battlements,
      showCondition: d.floors.some(x => x.type !== 'encounter' && CONDITION_TYPES.includes(x.type)), conditions: choices(CONDITIONS, d.condition ?? 'intact'),
      isHarbor: TAVERN_TYPES.includes(f.type), harborParts: choices(f.type === 'mansion' ? MANSION_PARTS : f.type === 'castle' ? CASTLE_PARTS : HARBOR_PARTS, partOf(f)),
      showTavernShape: isHarborDesign(d) && !d.floors.some(x => ['mansion', 'castle'].includes(x.type)), tavernShapes: choices(TAVERN_SHAPES, d.tavernShape ?? 'wide'),
      showRiver: f.type === 'city' && partOf(f) === 'ground', riverList: choices(RIVERS, f.river ?? 'none'), cityStreetsList: choices(STREET_LIST, f.cityStreets ?? 'straight'), cityMarkList: choices(CITY_MARK_LIST, f.cityMark ?? 'none'), riverLifeList: choices(RIVER_LIVES, f.riverLife ?? 'none'), alehouseList: choices(ALEHOUSES, f.alehouse ?? 'none'),
      showHidden: d.floors.some(x => FOLK_TYPES.includes(x.type)), trapList: choices(TRAPS, d.traps ?? 'none'), showClutter: d.floors.some(x => FOLK_TYPES.includes(x.type) && x.type !== 'encounter'), hazardList: choices(HAZARDS, d.hazards ?? 'none'), coverList: choices(COVERS, d.cover ?? 'none'), locks: !!d.locks, treasure: !!d.treasure, startList: choices(startOptions(d), startsValue(d)), lightList: choices(LIGHT_MODES, lightsValue(d)), timeList: choices(TIME_LIST, timeOf(d)), showLand: d.floors.some(x => OUTDOOR.includes(x.type)), seasonList: choices(SEASON_LIST, seasonChoice(d)), showWeather: d.floors[0].type !== 'area' && !underground(d), weatherList: choices(WEATHER_LIST, d.weather ?? 'clear'), terrainList: choices(TERRAIN_LIST, terrainChoice(d)), tokens: !!d.tokens, hideFoes: d.hideFoes ?? true,
      showFolk: FOLK_TYPES.includes(f.type), folkAmount: f.folkAmount ?? 5, folkList: choices(FOLKS, f.inhabitants ?? 'none'),
      showDwRiver: !sk && f.type === 'dungeon' && ['dwarf', 'random'].includes(f.variant ?? 'random'), dwRiverList: choices(DW_RIVERS, f.dwRiver ?? 'none'),
      showInnShape: f.type === 'inn' && partOf(f) === 'ground', innShapes: choices(INN_SHAPE_LIST, f.innShape ?? 'random'),
      showStream: f.type === 'village' && partOf(f) === 'ground', streamList: choices(STREAMS, f.stream ?? 'none'),
      showMoat: f.type === 'castle' && partOf(f) === 'ground', moatList: choices(MOATS, f.moat ?? 'none'),
      isEncounter: f.type === 'encounter', encForest: f.encForest !== false, encRoad: f.encRoad !== false, encRuin: f.encRuin !== false, encCamp: f.encCamp !== false, encCover: !!f.encCover, encRoughList: choices(ENC_ROUGH, f.encRough ?? 'none'), encSpecialList: choices(ENC_SPECIAL, f.encSpecial ?? 'none'), encSetupList: choices(ENC_SETUP_LIST, f.encSetup ?? 'none'), encSiteList: byLabel(choices(ENC_SITE_LIST, encSiteChoice(f))), encRuinsList: choices(ENC_RUINS, f.encRuins ?? '1'), encWaterList: choices(ENC_WATERS, f.encWater ?? 'random'), castleKeepList: choices(CASTLE_KEEPS, f.castleKeep ?? 'rect'),
      showHarborSide: f.type === 'harbor' && partOf(f) === 'ground', harborSideList: choices(HARBOR_SIDES, f.harborSide ?? 'bottom'),
      showHousePlan: ['harbor', 'city', 'village'].includes(f.type) && partOf(f) === 'ground', housePlanList: choices(HOUSE_LIST, f[planKey(f.type)] ?? 'rows'),
      showSmugglers: f.type === 'harbor' && partOf(f) === 'cellar', smugglersList: choices(SMUG_LIST, f.smugglers ?? 'cave'),
      showInnRooms: partOf(f) === 'upper' && !['mansion', 'castle'].includes(f.type), innRoomsList: choices(INN_ROOMS, f.innRooms ?? 'private'),
      isShip: f.type === 'ship', shipDecks: choices(SHIP_DECKS, deckOf(d, d.current)), shipDesign: isShipDesign(d),
      shipStairsChoices: choices(SHIP_STAIRS, d.shipStairs ?? 'ends'), showPerLink: !isShipDesign(d) || d.shipStairs === 'random',
      layoutLabel: t(f.type === 'fortress' ? 'LayoutKeep' : f.type === 'ship' ? 'LayoutBelow' : 'Layout'),
      layouts: choices(f.type === 'ship' ? SHIP_LAYOUTS : LAYOUTS, f.layout ?? 'random'), isTowerType: f.type === 'tower' && !d.floors.some(x => x.type === 'fortress'), towerShapes: choices(TOWER_SHAPES, d.floors.find(x => x.type === 'tower')?.towerShape ?? 'random'), isMine: f.type === 'mine', mineShapes: choices(MINE_SHAPE_LIST, f.mineShape ?? 'random'), mineOres: choices(MINE_ORE_LIST, f.mineOre ?? 'random'), isSewer: f.type === 'sewer', sewerShapes: choices(SEWER_SHAPE_LIST, f.sewerShape ?? 'random'), isBarrow: f.type === 'barrow', barrowShapes: choices(BARROW_SHAPE_LIST.filter(([v]) => v !== 'field' || levelOf(d, d.current) >= 0), f.barrowShape ?? 'random'), isTemple: f.type === 'temple', templeShapes: choices(TEMPLE_SHAPES, d.floors.find(x => x.type === 'temple')?.templeShape ?? 'rect'), templeSites: choices(TEMPLE_SITES, d.floors.find(x => x.type === 'temple')?.templeSite ?? 'ground'), isFortress: f.type === 'fortress', fortShapes: choices(FORT_SHAPES, f.fortShape ?? 'random'), wallTowerShapes: choices(WALL_TOWERS, f.wallTowers ?? 'random'), keepShapes: choices(KEEP_SHAPES, f.keepShape ?? 'random'),
      isDungeon: f.type === 'dungeon', showVariant: !sk && (f.type === 'dungeon' || f.type === 'mixed'), isCave: !sk && (f.type === 'cave' || f.type === 'mixed'), isMixed: !sk && f.type === 'mixed', mixLayouts: choices(MIX_LAYOUTS, f.mixLayout ?? 'split'),
      variants: choices(VARIANTS, f.variant ?? 'random'), showEntry: !!ACCESS_OK[f.type], entries: choices((f.type === 'mine' ? MINE_ENTRIES : ENTRIES).filter(([v]) => ACCESS_OK[f.type]?.includes(v)), floorAccess(f, isEntryFloor(d, f))),
      showMixStairs: f.type === 'mixed' && (f.mixLayout ?? 'split') === 'split' && d.floors.length > 1, mixStairsList: choices(MIX_STAIRS, f.mixStairs ?? 'built'), caveShapes: choices(CAVE_SHAPES, f.caveShape ?? 'random'), waters: choices(WATERS, f.water ?? 'random'),
      loopsPct: Math.round(f.loops * 100), showRoofs: d.floors.some(x => ['inn', 'village', 'camp', 'harbor', 'city', 'mansion', 'castle'].includes(x.type)), roofs: d.roofs ?? true, treeWalls: d.treeWalls ?? true, showTrees: d.floors.some(x => ['inn', 'village', 'camp', 'harbor', 'city', 'mansion', 'castle', 'barrow', 'encounter'].includes(x.type)), notes: d.notes ?? true, descriptions: d.descriptions ?? true, furniture: d.furniture ?? true, colorModes: choices(COLOR_MODES, colorModeOf(d)), letters: d.letters ?? true, floorTex: d.floorTex ?? true,
      heightUnit: t(d.scale.endsWith('m') ? 'UnitMeters' : 'UnitFeet'),
      folderHint: t('FolderHint', { folder: foundry.utils.escapeHTML(this.#folder()) }),
      target: game.scenes.get(this.#target)?.name ?? null, place: this.#place?.name ?? null,
    };
  }

  #box = null; #fitting = false; #boxTimer = 0; #refit = null;             // ohjelman asettama ikkunan paikka, tallennuksen viive, selainikkunan koon seuraaja
  #viewport() { const e = (this.element?.ownerDocument ?? document).documentElement; return [e.clientWidth, e.clientHeight]; }
  get #popped() { return !!this.element && this.element.ownerDocument !== document; }
  #fitBox() { this.#fitting = true; return this.#box = windowBox(game.settings.get(MODULE_ID, 'windowSize'), ...this.#viewport()); }
  _configureRenderOptions(options) {
    super._configureRenderOptions(options);
    if (options.isFirstRender) options.position = { ...options.position, ...this.#fitBox() };
  }
  // Käyttäjä siirsi ikkunaa tai muutti sen kokoa → muistetaan. Pienennetty tai omaan ikkunaan irrotettu ei muuta muistettua kokoa.
  _onPosition(position) {
    super._onPosition?.(position); clearTimeout(this.#boxTimer);
    if (this.#fitting) { const { left, top, width, height } = this.position; this.#fitting = false; this.#box = { left, top, width, height }; return; }   // Foundry voi rajata kokoa: se ei ole käyttäjän valinta
    this.#boxTimer = setTimeout(() => this.#keepBox(), 300);
  }
  #keepBox() {
    clearTimeout(this.#boxTimer); const p = this.position;
    if (!this.#box || this.minimized || this.#popped || !['left', 'top', 'width', 'height'].every(k => Number.isFinite(p[k]))) return;
    if (['left', 'top', 'width', 'height'].every(k => Math.abs(p[k] - this.#box[k]) < 3)) return;
    this.#box = { left: p.left, top: p.top, width: p.width, height: p.height }; game.settings.set(MODULE_ID, 'windowSize', windowShare(p, ...this.#viewport()));
  }

  _onFirstRender(context, options) {
    super._onFirstRender?.(context, options);
    this.#refit = () => { if (!this.minimized && !this.#popped) this.setPosition(this.#fitBox()); };
    window.addEventListener('resize', this.#refit);
    // Juurielementti säilyy uudelleenpiirroissa, joten kuuntelija lisätään vain kerran.
    this.element.addEventListener('input', ev => {
      clearTimeout(this.#timer);
      // Kerroksen nimi päivittää välilehden heti; muut muutokset piirtävät esikatselun.
      this.#timer = setTimeout(() => {
        this.#readForm();
        // Karttatyypin vaihto muuttaa näkyviä kenttiä (esim. tornin pohjaratkaisu) → piirrä ikkuna uudelleen.
        // Valinnat ja valintaruudut voivat näyttää tai piilottaa muita kenttiä (esim. suunta → vallituskatto) → piirrä ikkuna uudelleen.
        if (ev.target?.tagName === 'SELECT' || ev.target?.type === 'checkbox') return this.render();
        if (ev.target?.name === 'f-name') this.#updateTabNames();
        this.#drawPreview();
      }, 150);
    });
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    this.#bindView();
    this.#drawPreview();
  }

  _preClose(options) { this.#keepBox(); return super._preClose?.(options); }
  _onClose(options) { super._onClose?.(options); clearTimeout(this.#boxTimer); window.removeEventListener('resize', this.#refit); this.#box = null; this.#resize?.disconnect(); clearTimeout(this.#sharpTimer); }

  // ---------- Esikatselun zoomaus ja panorointi ----------
  // z = suurennos (1 = koko kartta näkyvissä), x/y = näkymän keskikohta kartan osuutena. Säilyy, kun ikkuna piirretään uudelleen.
  #view = { z: 1, x: 0.5, y: 0.5 };
  #shown = null;                                        // esikatselussa oleva kartta: { m, opt, P }
  #sharpTimer = 0;
  #resize = null;

  #bindView() {
    const wrap = this.element.querySelector('.sq-canvas-wrap'), cv = wrap?.querySelector('canvas.sq-preview'); if (!cv) return;
    this.#resize?.disconnect(); this.#resize = new ResizeObserver(() => this.#layoutView()); this.#resize.observe(wrap);
    wrap.addEventListener('wheel', ev => { ev.preventDefault(); this.#zoomBy(Math.exp(-Math.max(-240, Math.min(240, ev.deltaMode ? ev.deltaY * 40 : ev.deltaY)) * 0.0018), ev.clientX, ev.clientY); }, { passive: false });
    wrap.addEventListener('dblclick', () => { if (!this.#pad && !this.#moves && !this.#gates) this.#fitView(); });
    if (this.#moves) this.#bindItems(wrap);
    if (this.#gates) this.#bindGates(wrap);
    const brush = this.element.querySelector('.sq-pad select.sq-brush'); brush?.addEventListener('input', ev => ev.stopPropagation()); brush?.addEventListener('change', ev => { ev.stopPropagation(); if (this.#pad) this.#pad.size = Number(brush.value); });
    wrap.classList.toggle('sketching', !!this.#pad);
    const pick = this.element.querySelector('.sq-room select');
    pick?.addEventListener('input', ev => ev.stopPropagation());
    pick?.addEventListener('change', ev => { ev.stopPropagation(); this.#setRoom((d, key) => { d.rooms[key] ??= Math.max(1, randomSeed()); if (pick.value) d.kinds[key] = pick.value; else delete d.kinds[key]; }); });
    wrap.addEventListener('contextmenu', ev => ev.preventDefault());
    wrap.addEventListener('pointerdown', ev => {
      if (this.#pad && ev.button === 0) return this.#padStroke(ev, wrap, cv);   // luonnostila: vasen painike maalaa, muut siirtävät karttaa
      if (this.#moves && ev.button === 0) return this.#itemDown(ev, wrap);   // kalustetila: vasen painike siirtää kalusteita
      if (this.#gates && ev.button === 0) return this.#gateDown(ev, wrap);   // ovitila: vasen painike valitsee tai lisää oven
      // Napsautus valitsee huoneen, raahaus siirtää suurennettua karttaa
      const sx = ev.clientX, sy = ev.clientY; let far = false;
      const click = e => { if (!far && ev.button === 0 && Math.hypot(e.clientX - sx, e.clientY - sy) < 5) this.#pickRoom(e.clientX, e.clientY); };
      wrap.addEventListener('pointerup', click, { once: true }); wrap.addEventListener('pointercancel', () => wrap.removeEventListener('pointerup', click), { once: true });
      if (this.#view.z <= 1) return; ev.preventDefault(); wrap.setPointerCapture(ev.pointerId); wrap.classList.add('dragging');
      let px = ev.clientX, py = ev.clientY; const r = () => cv.getBoundingClientRect();
      const move = e => { far ||= Math.hypot(e.clientX - sx, e.clientY - sy) >= 5; const q = r(); this.#view.x -= (e.clientX - px) / q.width; this.#view.y -= (e.clientY - py) / q.height; px = e.clientX; py = e.clientY; this.#layoutView(); };
      const end = () => { wrap.classList.remove('dragging'); wrap.removeEventListener('pointermove', move); };
      wrap.addEventListener('pointermove', move); wrap.addEventListener('pointerup', end, { once: true }); wrap.addEventListener('pointercancel', end, { once: true });
    });
  }

  // Montako näytön pikseliä ruutu saa, kun koko kartta näkyy (ohuet viivat piirretään suoraan oikeaan kokoon)
  #fitP(m) { const w = this.element.querySelector('.sq-canvas-wrap'); return Math.min((w.clientWidth - 24) / m.cols, (w.clientHeight - 24) / m.rows) * (window.devicePixelRatio || 1) || 24; }

  // Asettaa kuvan koon ja paikan; kartta ei karkaa näkyvistä
  #layoutView() {
    const wrap = this.element?.querySelector('.sq-canvas-wrap'), cv = wrap?.querySelector('canvas.sq-preview'); if (!cv || !wrap.clientWidth || !cv.width) return;
    const v = this.#view, W = wrap.clientWidth, H = wrap.clientHeight, s = Math.min((W - 24) / cv.width, (H - 24) / cv.height) * v.z, w = cv.width * s, h = cv.height * s;
    const keep = (c, size, room) => size <= room ? 0.5 : Math.min(1 - (room / 2 - 12) / size, Math.max((room / 2 - 12) / size, c));
    v.x = keep(v.x, w, W); v.y = keep(v.y, h, H);
    for (const c of [cv, wrap.querySelector('canvas.sq-mark'), wrap.querySelector('canvas.sq-draw')]) if (c) Object.assign(c.style, { width: `${w}px`, height: `${h}px`, left: `${W / 2 - v.x * w}px`, top: `${H / 2 - v.y * h}px` });
    wrap.classList.toggle('zoomed', v.z > 1);
    const pct = this.element.querySelector('.sq-zoom-pct'); if (pct) pct.textContent = `${Math.round(v.z * 100)} %`;
  }

  // Suurentaa niin, että osoittimen alla oleva kohta pysyy paikallaan (ilman osoitinta näkymän keskikohta)
  #zoomBy(k, cx, cy) {
    const wrap = this.element.querySelector('.sq-canvas-wrap'), cv = wrap.querySelector('canvas.sq-preview'), v = this.#view, b = wrap.getBoundingClientRect(), a = cv.getBoundingClientRect(), z = Math.min(8, Math.max(1, v.z * k));
    if (z === v.z || !a.width) return; const g = z / v.z, dx = (cx ?? b.left + b.width / 2) - b.left - b.width / 2, dy = (cy ?? b.top + b.height / 2) - b.top - b.height / 2;
    v.x += dx / a.width * (1 - 1 / g); v.y += dy / a.height * (1 - 1 / g); v.z = z;
    this.#layoutView(); this.#sharpen();
  }
  #fitView() { this.#view = { z: 1, x: 0.5, y: 0.5 }; this.#layoutView(); }
  static #onZoomIn() { this.#zoomBy(1.5); }
  static #onZoomOut() { this.#zoomBy(1 / 1.5); }
  static #onZoomFit() { this.#fitView(); }

  // Suurennettu kartta piirretään hetken päästä tarkempana, kun zoomaus on pysähtynyt
  #sharpen() {
    clearTimeout(this.#sharpTimer);
    this.#sharpTimer = setTimeout(() => {
      const q = this.#shown, cv = this.element?.querySelector('canvas.sq-preview'); if (!q || !cv) return;
      const want = previewP(q.m, cv.getBoundingClientRect().width * (window.devicePixelRatio || 1) / q.m.cols); if (want <= q.P * 1.2) return;
      try { this.#paint(q.m, q.opt, want); } catch (err) { console.warn('Stonequill: tarkempi esikatselu ei onnistunut', err); }
    }, 350);
  }

  // Piirtää kartan esikatseluun tarkkuudella P ja palauttaa seinien määrän
  #paint(m, opt, P) {
    const view = this.element.querySelector('canvas.sq-preview'); stairWords(); const cv = render(m, opt, P);
    view.width = cv.width; view.height = cv.height;
    const ctx = view.getContext('2d'); ctx.drawImage(cv, 0, 0);
    this.#shown = { m, opt, P }; this.#showRoom(); this.#padDraw(); this.#itemDraw(); this.#gateDraw(); this.#layoutView();
    if (m.area) { drawAreaGrid(ctx, cv.width, cv.height, P, opt.areaGrid); return 0; }   // esikatselussa näkyy Foundryn ruudukko
    const walls = opt.showWalls ? drawFoundryOverlay(ctx, m, opt, P).filter(w => w.type === 'wall').length : 0;
    drawHidden(ctx, m, P, t('Desc.trapCode')); return walls;
  }

  #folder() { return imageFolder(); }

  #save() { game.settings.set(MODULE_ID, 'lastOptions', this.#design); }

  // Lukee lomakkeen tilaan: f-* kentät kuuluvat valittuun kerrokseen, muut koko karttaan.
  #readForm() {
    const el = this.element, d = this.#design, f = this.#floor;
    const field = n => el.querySelector(`[name="${n}"]`);
    const str = (n, def) => field(n) ? field(n).value : def;
    const num = (n, def) => field(n) ? Number(field(n).value) : def;
    const bool = (n, def) => field(n) ? field(n).checked : def;
    f.name = str('f-name', f.name).trim() || t('FloorN', { n: d.current + 1 });
    const prevType = f.type, prevPart = f.part, prevDeck = f.type === 'ship' ? deckOf(d, d.current) : null, prevAuto = isAutoName(f.name);
    f.type = str('f-type', f.type);
    if (f.type === 'ship' && prevType !== 'ship') {
      // Laivaksi vaihdettaessa: ensimmäinen laivakerros on pääkansi, muut kannen alla; käytävä oletuksena
      f.deck ??= d.floors.some(x => x !== f && x.type === 'ship' && (x.deck ?? 'deck') === 'deck') ? 'below' : 'deck';
      if ((f.layout ?? 'random') === 'random') f.layout = 'corridor';
    }
    if (f.type === 'ship') f.deck = str('f-deck', f.deck ?? deckOf(d, d.current));
    if (FOLK_TYPES.includes(f.type)) { f.inhabitants = str('f-inhabitants', f.inhabitants ?? 'none'); f.folkAmount = num('f-folkAmount', f.folkAmount ?? 5); }
    if (f.type === 'dungeon') f.dwRiver = prevType !== 'dungeon' && f.dwRiver == null ? 'random' : str('f-dwRiver', f.dwRiver ?? 'none');
    if (TAVERN_TYPES.includes(f.type)) {
      // Satamaksi tai kyläksi vaihdettaessa: ensimmäinen on katutaso; yksikerroksiseen lisätään kapakan yläkerta ja kellari.
      if (!TAVERN_TYPES.includes(prevType)) f.part = d.floors.some(x => x !== f && partOf(x) === 'ground') ? nextHarborPart(d) ?? 'ground' : 'ground';
      else f.part = str('f-part', f.part ?? 'ground');
      if (f.part === 'upper') f.innRooms = str('f-innRooms', f.innRooms ?? 'private');
      if (f.type === 'city' && f.part === 'ground') f.river = prevType !== 'city' && f.river == null ? 'random' : str('f-river', f.river ?? 'none');
      if (f.type === 'city' && f.part === 'ground') f.riverLife = prevType !== 'city' && f.riverLife == null ? 'random' : str('f-riverlife', f.riverLife ?? 'none');
      if (f.type === 'city' && f.part === 'ground') f.cityMark = prevType !== 'city' && f.cityMark == null ? 'random' : str('f-citymark', f.cityMark ?? 'none');
      if (f.type === 'city' && f.part === 'ground') f.cityStreets = prevType !== 'city' && f.cityStreets == null ? 'random' : str('f-citystreets', f.cityStreets ?? 'straight');
      if (f.type === 'city' && f.part === 'ground') f.alehouse = prevType !== 'city' && f.alehouse == null ? 'random' : str('f-alehouse', f.alehouse ?? 'none');
      if (f.type === 'castle' && f.part === 'ground') f.castleKeep = prevType !== 'castle' && f.castleKeep == null ? 'random' : str('f-castleKeep', f.castleKeep ?? 'rect');
      if (f.type === 'castle' && f.part === 'ground') f.moat = prevType !== 'castle' && f.moat == null ? 'random' : str('f-moat', f.moat ?? 'none');
      if (f.type === 'inn' && f.part === 'ground') f.innShape = str('f-innShape', f.innShape ?? 'random');
      if (f.type === 'village' && f.part === 'ground') f.stream = prevType !== 'village' && f.stream == null ? 'random' : str('f-stream', f.stream ?? 'none');
      if (['harbor', 'city', 'village'].includes(f.type) && f.part === 'ground') { const k = planKey(f.type); f[k] = prevType !== f.type && (f[k] == null || planKey(prevType) !== k) ? f[k] ?? 'random' : str('f-houseplan', f[k] ?? 'rows'); }
      if (f.type === 'harbor' && f.part === 'cellar') f.smugglers = str('f-smugglers', f.smugglers ?? 'cave');
      if (f.type === 'harbor' && f.part === 'ground') f.harborSide = prevType !== 'harbor' && f.harborSide == null ? 'random' : str('f-harborSide', f.harborSide ?? 'bottom');
      // Katutason tyyppi vaihtui satamasta kyläksi tai päinvastoin: kapakan muut kerrokset seuraavat.
      if (TAVERN_TYPES.includes(prevType) && prevType !== f.type) for (const x of d.floors) if (x !== f && x.type === prevType && partOf(x) !== 'ground') x.type = f.type;
    }
    // Pääkerroksen (ensimmäinen kerros; kylässä, satamassa ja kaupungissa katutaso) tyypin vaihto: koko kartan kerrokset
    // palautetaan uuden tyypin oletuksiin (yleisasetukset säilyvät). Muun kerroksen tyypin vaihto ei koske muihin kerroksiin.
    const mainF = d.floors[mainIndex(d)], isMain = f === mainF;
    if (isMain && prevType !== f.type) {
      const own = SKETCH_TYPES.includes(f.type) && sketchUsed(f.sketch) ? { sketch: f.sketch, sketchFill: f.sketchFill } : null;   // oma luonnos säilyy, kun tyyppi vaihtuu luolasta luolastoksi
      Object.assign(d, defaultStack(f.type), defaultTerrain(f.type, prevType, terrainChoice(d)));
      if (own) Object.assign(d.floors[mainIndex(d)], own);
      this.#save();
      return d;
    }
    if (f.type === 'area') for (const [k, , , def] of AREA_FIELDS) f[k] = str(`f-${k}`, f[k] ?? (k === 'areaDelta' && prevType !== 'area' ? 'random' : def));
    f.layout = str('f-layout', f.layout ?? 'random');
    if (canBattle(d, d.current)) f.battlements = bool('f-battlements', f.battlements ?? false);
    if (f.type === 'encounter') { for (const k of ['encForest', 'encRoad', 'encRuin', 'encCamp']) f[k] = bool('f-' + k, f[k] !== false); f.encWater = str('f-encWater', f.encWater ?? 'random');
      const fresh = prevType !== 'encounter'; f.encCover = bool('f-encCover', f.encCover ?? fresh); f.encRough = str('f-encRough', f.encRough ?? (fresh ? 'random' : 'none')); f.encSpecial = str('f-encSpecial', f.encSpecial ?? (fresh ? 'random' : 'none')); f.encSite = str('f-encSite', f.encSite ?? (fresh ? 'random' : 'none')); f.encSetup = str('f-encSetup', f.encSetup ?? 'none'); f.encRuins = str('f-encRuins', f.encRuins ?? (fresh ? 'random' : '1')); }
    if (f.type === 'mine') { f.mineShape = str('f-mineShape', f.mineShape ?? 'random'); f.mineOre = str('f-mineOre', f.mineOre ?? 'random'); }
    if (f.type === 'sewer') f.sewerShape = str('f-sewerShape', f.sewerShape ?? 'random');
    if (f.type === 'barrow') f.barrowShape = str('f-barrowShape', f.barrowShape ?? 'random');   // jokaisella hautakerroksella oma muoto
    if (f.type === 'temple') { const ts = prevType !== 'temple' && !d.floors.some(x => x !== f && x.type === 'temple' && x.templeShape) ? 'random' : str('f-templeShape', null); if (ts) for (const x of d.floors) if (x.type === 'temple') x.templeShape = ts;
      const tsite = prevType !== 'temple' && !d.floors.some(x => x !== f && x.type === 'temple' && x.templeSite) ? 'random' : str('f-templeSite', null); if (tsite) for (const x of d.floors) if (x.type === 'temple') x.templeSite = tsite; }
    if (f.type === 'tower') { const ts = str('f-towerShape', null); if (ts) for (const x of d.floors) if (x.type === 'tower') x.towerShape = ts; }
    // Kerroksen oletusnimi seuraa tyyppiä (itse kirjoitettu nimi säilyy)
    if (prevAuto && (f.type !== prevType || field('f-part'))) f.name = autoFloorName(f, d, d.current);
    f.variant = str('f-variant', f.variant ?? 'random'); f.fortShape = str('f-fortShape', f.fortShape ?? 'random'); if (f.type === 'fortress') { f.wallTowers = str('f-wallTowers', f.wallTowers ?? 'random'); f.keepShape = str('f-keepShape', f.keepShape ?? 'random'); } { const acc = floorAccess(f, isEntryFloor(d, f)); if (acc) f.access = str('f-access', acc); } f.caveShape = str('f-caveShape', f.caveShape ?? 'random'); f.mixLayout = str('f-mixLayout', f.mixLayout ?? 'split'); f.mixStairs = str('f-mixStairs', f.mixStairs ?? 'built'); f.water = str('f-water', f.water ?? 'random');
    f.density = num('f-density', f.density); if (field('f-sketchFill')) f.sketchFill = bool('f-sketchFill', false);
    f.loops = num('f-loops', f.loops * 100) / 100;
    const wasSeed = f.seed; f.seed = Math.max(0, Math.floor(num('f-seed', f.seed) || 0)); if (f.type === 'area' && f.seed !== wasSeed) f.areaIsles = true; if (f.type === 'encounter' && f.seed !== wasSeed) { f.encMore = 2; f.caveStairs = true; }   // uusi siemen: saaret mukaan arvontaan
    Object.assign(d, {
      style: str('mapStyle', d.style), doorStyle: str('doorStyle', d.doorStyle ?? 'swing'), condition: str('condition', d.condition ?? 'intact'), size: str('size', d.size), scale: str('scale', d.scale), title: str('mapTitle', d.title).trim(),
      numbers: bool('numbers', d.numbers), showTitle: bool('showTitle', d.showTitle !== false), frame: bool('frame', d.frame), grid: bool('grid', d.grid),
      showWalls: bool('showWalls', d.showWalls), time: str('time', timeOf(d)), season: str('season', seasonChoice(d)), weather: str('weather', d.weather ?? 'clear'), terrain: str('terrain', terrainChoice(d)), exportP: num('exportP', d.exportP),
      lights: bool('lights', d.lights), lightsOn: str('lightsOn', lightsValue(d)),
      direction: str('direction', d.direction), floorHeight: Math.max(1, num('floorHeight', d.floorHeight) || 10),
      stairsPerLink: num('stairsPerLink', d.stairsPerLink), shipStairs: str('shipStairs', d.shipStairs ?? 'ends'), tavernShape: str('tavernShape', d.tavernShape ?? 'wide'),
      stairSeed: Math.max(0, Math.floor(num('stairSeed', d.stairSeed) || 0)),
      roofs: bool('roofs', d.roofs ?? true), treeWalls: bool('treeWalls', d.treeWalls ?? true), notes: bool('notes', d.notes ?? true), descriptions: bool('descriptions', d.descriptions ?? true), hazards: str('hazards', d.hazards ?? 'none'), cover: str('cover', d.cover ?? 'none'), traps: str('traps', d.traps ?? 'none'), locks: bool('locks', !!d.locks), treasure: bool('treasure', !!d.treasure), starts: str('starts', startsValue(d)), tokens: bool('tokens', !!d.tokens), hideFoes: bool('hideFoes', d.hideFoes ?? true), furniture: bool('furniture', d.furniture ?? true), looseItems: bool('looseItems', !!d.looseItems), colors: str('colors', colorModeOf(d)), letters: bool('letters', d.letters ?? true), floorTex: bool('floorTex', d.floorTex ?? true),
    });
    // Sataman kerrokset ylhäältä alas: kapakan yläkerta, katutaso, kellari, muut; suunta alaspäin.
    const keepMain = d.floors[mainIndex(d)];
    if (isHarborDesign(d)) {
      const cur = this.#floor, rank = x => partOf(x) ? PART_RANK[partOf(x)] : 4;
      d.floors = d.floors.map((x, i) => [x, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(a => a[0]);
      d.current = d.floors.indexOf(cur);
      d.direction = 'down';
    }
    // Laivan kannet aina ylhäältä alas (peräkansi, pääkansi, kannen alla); suunta on silloin alaspäin.
    if (isShipDesign(d)) {
      d.floors.forEach((x, i) => { x.deck = deckOf(d, i); });
      const cur = this.#floor;
      d.floors = d.floors.map((x, i) => [x, i]).sort((a, b) => DECK_RANK[a[0].deck] - DECK_RANK[b[0].deck] || a[1] - b[1]).map(a => a[0]);
      d.current = d.floors.indexOf(cur);
      d.direction = 'down';
    }
    d.main = isHarborDesign(d) ? d.floors.findIndex(x => partOf(x) === 'ground') : isShipDesign(d) ? d.floors.findIndex(x => x.deck === 'deck') : d.floors.indexOf(keepMain);
    if (d.main < 0) d.main = Math.max(0, d.floors.indexOf(keepMain));
    this.#save();
    return d;
  }

  // ---------- Yhden huoneen noppa ----------
  #room = null;                                         // valittu huone: { key, sign, floor }
  #pickRoom(cx, cy) {
    const q = this.#shown, b = this.element.querySelector('canvas.sq-preview')?.getBoundingClientRect(); if (!q || !b?.width) return;
    const s = roomAtPoint(q.m, (cx - b.left) / b.width * q.m.cols, (cy - b.top) / b.height * q.m.rows);
    this.#room = s ? { key: s.key, sign: q.m.planSign, floor: this.#design.current } : null; this.#showRoom();
  }
  // Korostaa valitun huoneen ja päivittää sen painikkeet. Valinta poistuu, kun kerros tai pohja vaihtuu.
  #showRoom() {
    const { m, opt, P } = this.#shown, mark = this.element.querySelector('canvas.sq-mark'), bar = this.element.querySelector('.sq-room'); if (!mark || !bar) return;
    const r = this.#room, s = r && r.sign === m.planSign && r.floor === this.#design.current ? roomByKey(m, r.key) : null; if (!s) this.#room = null;
    const src = this.element.querySelector('canvas.sq-preview'); mark.width = s ? src.width : 1; mark.height = s ? src.height : 1; if (s) drawRoomMark(mark.getContext('2d'), m, s, P);
    bar.hidden = !!this.#pad || !!this.#moves || !!this.#gates || m.area || m.encounter || !(m.roomKinds?.length || m.labels.length); bar.classList.toggle('picked', !!s);
    for (const b of bar.querySelectorAll('button, select')) b.hidden = !s;
    const kind = s && (s.kind ? t(`RoomKind.${s.kind}`) : t('RoomCave')), name = s?.label?.text ? `${s.label.text} · ${kind}` : kind;
    bar.querySelector('.sq-room-name').textContent = s ? name : t('RoomHint'); if (!s) return;
    const dice = this.#floor.roomDice; bar.querySelector('[data-action="restoreRoom"]').hidden = !(dice?.sign === m.planSign && s.key in (dice.rooms ?? {}));
    bar.querySelector('[data-action="rerollRoom"]').disabled = opt.furniture === false && roomPool(m.orientOf?.m ?? m, opt, s).length < 2;
    // Käyttötarkoitus listasta: ensin arvottu, sitten muut aakkosjärjestyksessä
    const own = dice?.sign === m.planSign ? dice.kinds?.[s.key] ?? '' : '', sel = bar.querySelector('select');
    const list = roomChoices(m.orientOf?.m ?? m, opt, s).map(k => [k, t(`RoomKind.${k}`)]).sort((a, b) => a[1].localeCompare(b[1], game.i18n.lang));
    sel.replaceChildren(...[['', t('RoomKindRolled')], ...list].map(([v, label]) => Object.assign(document.createElement('option'), { value: v, textContent: label }))); sel.value = own;
  }
  #setRoom(change) {
    this.#readForm(); const r = this.#room, f = this.#floor; if (!r) return;
    const old = f.roomDice?.sign === r.sign ? f.roomDice : {}, d = { sign: r.sign, rooms: { ...old.rooms }, kinds: { ...old.kinds } };
    change(d, r.key); if (!Object.keys(d.kinds).length) delete d.kinds;
    if (Object.keys(d.rooms).length) f.roomDice = d; else delete f.roomDice; this.#save(); this.#drawPreview();
  }
  static #onRerollRoom() {
    this.#setRoom((d, key) => { d.rooms[key] = Math.max(1, randomSeed()); });
  }
  static #onRestoreRoom() {
    this.#setRoom((d, key) => { delete d.rooms[key]; delete d.kinds[key]; });
  }
  static #onCloseRoom() { this.#room = null; this.#showRoom(); }

  // ---------- Oma luonnos ----------
  // pad = { f: kerros, q: ruudukko, cells: tallennettu muoto, tool, size, undo }. Kerroksen sketch päivittyy jokaisen vedon jälkeen.
  #pad = null;
  #padSync() {
    const p = this.#pad, f = this.#floor; if (!p) return;
    if (!SKETCH_TYPES.includes(f.type)) { this.#pad = null; return; }
    const [cols, rows] = SIZES[this.#design.size], cells = sketchUsed(f.sketch) ? f.sketch.cells : '';
    if (p.f === f && p.cells === cells && p.q.cols === cols && p.q.rows === rows) return;
    if (p.f !== f) p.undo = [];
    p.f = f; p.cells = cells; p.q = cells ? fitSketch(unpackSketch(f.sketch), cols, rows) : { cols, rows, grid: new Uint8Array(cols * rows) };
  }
  // Luonnoksen ruudut läpikuultavina valmiin kartan päällä
  #padDraw() {
    const cv = this.element.querySelector('canvas.sq-draw'), src = this.element.querySelector('canvas.sq-preview'); if (!cv) return;
    this.#padSync(); const p = this.#pad; if (!p) { if (!this.#moves && !this.#gates) cv.width = cv.height = 1; return; }
    const { cols, rows, grid } = p.q, k = Math.max(4, Math.min(24, Math.floor(src.width / cols))), ctx = cv.getContext('2d'), used = grid.some(v => v); cv.width = cols * k; cv.height = rows * k;
    ctx.fillStyle = `rgba(250,247,240,${used ? 0.35 : 0.88})`; ctx.fillRect(0, 0, cv.width, cv.height);
    for (let i = 0; i < grid.length; i++) if (grid[i]) { ctx.fillStyle = PAD_COLORS[grid[i]]; ctx.fillRect(i % cols * k, Math.floor(i / cols) * k, k, k); }
    for (const [step, a] of [[1, 0.13], [5, 0.22]]) { ctx.strokeStyle = `rgba(40,36,30,${a})`; ctx.lineWidth = 1; ctx.beginPath(); for (let x = 0; x <= cols; x += step) { ctx.moveTo(x * k + 0.5, 0); ctx.lineTo(x * k + 0.5, cv.height); } for (let y = 0; y <= rows; y += step) { ctx.moveTo(0, y * k + 0.5); ctx.lineTo(cv.width, y * k + 0.5); } ctx.stroke(); }
    const undo = this.element.querySelector('[data-action="sketchUndo"]'); if (undo) undo.disabled = !p.undo.length;
  }
  #padStroke(ev, wrap, cv) {
    ev.preventDefault(); this.#padSync(); const p = this.#pad; if (!p) return; const { cols, rows } = p.q, id = ev.pointerId; wrap.setPointerCapture(id);
    const at = e => { const b = cv.getBoundingClientRect(); return [Math.max(0, Math.min(cols - 1, Math.floor((e.clientX - b.left) / b.width * cols))), Math.max(0, Math.min(rows - 1, Math.floor((e.clientY - b.top) / b.height * rows)))]; };
    const before = p.q.grid.slice(), v = PAD_TOOLS.find(a => a[0] === p.tool)[2], box = v === SK.hall || v === SK.round, size = v === SK.corridor ? 1 : p.size, a = at(ev); let last = a;
    const paint = b => { if (box) { p.q.grid.set(before); paintRect(p.q, ...a, ...b, v); } else paintLine(p.q, ...last, ...b, v, size); last = b; this.#padDraw(); };
    paint(a);
    const move = e => { if (e.pointerId === id) paint(at(e)); };
    const end = e => { if (e.pointerId !== id) return; for (const [n, h] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) wrap.removeEventListener(n, h); if (e.type === 'pointercancel') { p.q.grid.set(before); this.#padDraw(); return; } this.#padSave(before); };
    wrap.addEventListener('pointermove', move); wrap.addEventListener('pointerup', end); wrap.addEventListener('pointercancel', end);
  }
  // Tallentaa ruudukon kerrokseen ja piirtää kartan uudelleen. before = ruudukko ennen muutosta (kumoamista varten)
  #padSave(before = null) {
    const p = this.#pad; if (!p) return; if (before && before.every((v, k) => v === p.q.grid[k])) return;
    if (before) { p.undo.push(before); if (p.undo.length > 50) p.undo.shift(); }
    this.#readForm(); const f = this.#floor, was = sketchUsed(f.sketch), sk = packSketch(p.q); if (p.f !== f) return;
    if (sketchUsed(sk)) { f.sketch = sk; p.cells = sk.cells; } else { delete f.sketch; p.cells = ''; }
    this.#save(); if (was !== sketchUsed(f.sketch)) this.render(); else this.#drawPreview();   // ensimmäinen veto piilottaa arvonnan valinnat
  }
  static #onSketchPad() {
    this.#readForm(); this.#room = null; this.#moves = this.#gates = null; this.#pad = this.#pad ? null : { f: null, q: {}, cells: null, tool: 'hall', size: 3, undo: [] }; this.render();
  }
  static #onSketchTool(ev, target) {
    if (!this.#pad) return; this.#pad.tool = target.dataset.tool;
    for (const b of this.element.querySelectorAll('[data-action="sketchTool"]')) { b.classList.toggle('active', b === target); b.setAttribute('aria-pressed', b === target); }
  }
  static #onSketchUndo() { const p = this.#pad, g = p?.undo.pop(); if (!g) return; if (g.length === p.q.grid.length) p.q.grid.set(g); else p.undo = []; this.#padSave(); }
  static #onSketchClear() { const p = this.#pad; if (!p) return; const before = p.q.grid.slice(); p.q.grid.fill(0); this.#padSave(before); }
  static #onSketchBase() {
    const p = this.#pad, m = this.#shown?.m; if (!p || !m || m.cols !== p.q.cols) return;
    const before = p.q.grid.slice(); p.q.grid.set(sketchFromMap(m).grid); this.#padSave(before);
  }
  static async #onSketchRemove() {
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: t('SketchRemove') }, content: `<p>${t('SketchRemoveAsk')}</p>` }); if (!ok) return;
    this.#readForm(); delete this.#floor.sketch; this.#pad = null; this.#save(); this.render();
  }

  // ---------- Kalusteiden siirtely ----------
  // moves = { f: kerros, sel: valitun kalusteen tunnus, add: lisättävä laji, undo: [furnEdits], drag }
  #moves = null;
  #point(e) { const q = this.#shown, b = this.element.querySelector('canvas.sq-preview').getBoundingClientRect(); return planPoint(q.m, (e.clientX - b.left) / b.width * q.m.cols, (e.clientY - b.top) / b.height * q.m.rows); }
  // Siirrettävää on kalusteissa, suojissa ja maastolaikuissa
  get #canMove() { const d = this.#design, f = this.#floor, on = v => v === 'few' || v === 'many'; return f.type !== 'area' && (d.furniture !== false || f.type === 'encounter' || d.floors.length > 1 || on(f.hazards ?? d.hazards) || on(f.cover ?? d.cover)); }
  // Kerroksen portaat: [suunta, kerrosväli] naapurikerroksiin ja lista valittavaksi
  #stairWays() { const d = this.#design, c = d.current; return [c - 1, c + 1].filter(i => d.floors[i]).map(i => [levelOf(d, i) < levelOf(d, c) ? '#down' : '#up', Math.min(i, c)]); }
  #stairs() { const d = this.#design, L = d.floors.length > 1 ? finalLinks(d) : []; return [L[d.current - 1], L[d.current]].flatMap(l => l ?? []).filter(s => !s.wallTower); }
  #stairSave(e, sel) { this.#itemSave(this.#floor.furnEdits, sel, this.#floor.clutEdits, e); }
  #stairEdits() { const d = this.#design, sign = stairSign(designLinks(d)), e = d.stairEdits; return e?.sign === sign ? e : { sign, out: [], put: [] }; }
  #pieces() { const M = planOf(this.#shown.m); return [...(M.cover ?? []), ...(M.difficult ?? [])]; }
  #itemList() { return planOf(this.#shown.m).furniture ?? []; }
  #picked() { const s = this.#moves?.sel; return s ? [...this.#itemList(), ...this.#pieces(), ...this.#stairs()].find(f => itemId(f) === s) ?? null : null; }
  #edits() { const { m, opt } = this.#shown, e = this.#floor.furnEdits, sign = m.planSign; return editsFit(e, sign, opt.seed) ? e : { sign, seed: opt.seed, out: [], put: [] }; }
  #fits(f, but = null) { if (f.link !== undefined) return stairFits(this.#design, f, finalLinks(this.#design).flat().filter(s => s !== but && !(but && stairKey(s) === stairKey(but)))); const M = planOf(this.#shown.m); if (f.ck) return M.pieceFits(f); if (f.t !== 'rug' && (M.cover ?? []).some(c => c.cells.some(([i, j]) => i < f.x + f.w && i + 1 > f.x && j < f.y + f.h && j + 1 > f.y))) return false; return itemFits(planOf(this.#shown.m), f, this.#itemList().filter(q => q !== but)); }
  // ghost = raahattava tai lisättävä kaluste hiiren kohdalla
  #itemDraw(ghost = null, ok = true) {
    const mv = this.#moves, cv = this.element.querySelector('canvas.sq-draw'), src = this.element.querySelector('canvas.sq-preview'); if (!mv || !cv || !this.#shown) return;
    const { m, opt } = this.#shown, P = src.width / m.cols, f = this.#picked(); if (!f) mv.sel = null; cv.width = src.width; cv.height = src.height;
    const ctx = cv.getContext('2d'); if (f && !ghost) drawItemMark(ctx, m, f, P); if (ghost) drawItemMark(ctx, m, ghost, P, { ghost: true, ok, color: !!opt.colors && opt.colors !== 'off' });
    const q = a => this.element.querySelector(`[data-action="${a}"]`), name = this.element.querySelector('.sq-item-name'); if (!name) return;
    for (const a of ['itemTurn', 'itemDrop']) q(a).disabled = !f; q('itemUndo').disabled = !mv.undo.length; q('itemReset').disabled = !['furnEdits', 'clutEdits'].some(k => editsFit(this.#floor[k], m.planSign, opt.seed)) && !editsUsed(this.#design.stairEdits);
    name.textContent = mv.add ? t('ItemPlace', { name: mv.add[0] === '#' ? t(mv.add === '#down' ? 'StairsAddDown' : 'StairsAddUp') : itemName(mv.add) }) : f ? (f.link !== undefined ? t('StairsPicked', { name: this.#design.floors[f.link === this.#design.current ? f.link + 1 : f.link]?.name ?? '' }) : f.ck ? t(f.ck[0] === 'c' ? `CoverName.${f.kind}` : 'PieceRough', { kind: t(`Desc.Clutter.${f.kind}`) }) : itemName(f.t)) : t('ItemHint');
  }
  #itemSave(e, sel, clut = this.#floor.clutEdits, stairs = this.#design.stairEdits) {
    const mv = this.#moves, f = this.#floor; this.#readForm(); if (this.#floor !== f) return;
    mv.undo.push([f.furnEdits, f.clutEdits, this.#design.stairEdits]); if (editsUsed(stairs)) this.#design.stairEdits = stairs; else delete this.#design.stairEdits; if (mv.undo.length > 50) mv.undo.shift();
    if (editsUsed(e)) f.furnEdits = e; else delete f.furnEdits; if (editsUsed(clut)) f.clutEdits = clut; else delete f.clutEdits; mv.sel = sel; this.#save(); this.#drawPreview();
  }
  // Vaihtaa kalusteen paikan tai asennon ja pitää sen valittuna
  #itemChange(f, to) {
    if (f.link !== undefined) { if (!to && finalLinks(this.#design)[f.link].length < 2) return void ui.notifications.warn(t('StairsLast')); return this.#stairSave(editStair(this.#stairEdits(), f, to), to ? itemId(to) : null); }
    if (f.ck) { const { m, opt } = this.#shown, c = this.#floor.clutEdits; return this.#itemSave(this.#floor.furnEdits, to ? f.ck : null, editPiece(editsFit(c, m.planSign, opt.seed) ? c : { sign: m.planSign, seed: opt.seed, out: [], put: [] }, f, to)); }
    const e = editItem(this.#edits(), f, to); this.#itemSave(e, to ? `put:${f.put ?? e.put.length - 1}` : null);
  }
  #newOne(kind, x, y) { return kind[0] === '#' ? newStair(this.#stairWays().find(w => w[0] === kind)[1], x, y) : newItem(kind, x, y); }
  #bindItems(wrap) {
    wrap.tabIndex = 0; const pick = this.element.querySelector('.sq-pad select.sq-item-add');
    pick?.addEventListener('input', ev => ev.stopPropagation());
    pick?.addEventListener('change', ev => { ev.stopPropagation(); this.#moves.add = pick.value || null; this.#moves.sel = null; this.#itemDraw(); wrap.focus(); });
    wrap.addEventListener('pointermove', ev => { const mv = this.#moves; if (!mv?.add || mv.drag) return; const g = this.#newOne(mv.add, ...this.#point(ev)); this.#itemDraw(g, this.#fits(g)); });
    wrap.addEventListener('pointerleave', () => { if (this.#moves?.add && !this.#moves.drag) this.#itemDraw(); });
    // Näppäimet eivät saa mennä Foundrylle: siellä Delete poistaisi valitun tokenin ja Esc sulkisi ikkunan
    wrap.addEventListener('keydown', ev => {
      const key = ev.key.toLowerCase(), mv = this.#moves, go = key === 'r' ? StonequillApp.#onItemTurn : key === 'delete' || key === 'backspace' ? StonequillApp.#onItemDrop : key === 'z' && (ev.ctrlKey || ev.metaKey) ? StonequillApp.#onItemUndo : null;
      if (!mv || (!go && key !== 'escape')) return; ev.preventDefault(); ev.stopPropagation(); if (mv.drag) return;
      if (go) go.call(this); else { mv.add = mv.sel = null; if (pick) pick.value = ''; this.#itemDraw(); }
    });
  }
  #itemDown(ev, wrap) {
    const mv = this.#moves, [x, y] = this.#point(ev), id = ev.pointerId; ev.preventDefault(); wrap.focus({ preventScroll: true }); if (mv.drag) return;
    if (mv.add) {
      const way = mv.add[0] === '#', g = way ? this.#newOne(mv.add, x, y) : { ...newItem(mv.add, x, y), ci: this.#itemList().length }; if (!this.#fits(g)) return void ui.notifications.warn(t(way ? 'StairsNoRoom' : 'ItemNoRoom'));
      if (way) { mv.add = null; const pick = this.element.querySelector('.sq-item-add'); if (pick) pick.value = ''; return this.#stairSave(addStair(this.#stairEdits(), g), itemId(g)); }
      const e = addItem(this.#edits(), g); mv.add = null; const pick = this.element.querySelector('.sq-item-add'); if (pick) pick.value = ''; return this.#itemSave(e, `put:${e.put.length - 1}`);
    }
    const f = this.#stairs().find(s => x >= s.x && x <= s.x + s.w && y >= s.y && y <= s.y + s.h) ?? itemAt(this.#shown.m, x, y); mv.sel = f && itemId(f); this.#itemDraw(); if (!f) return;
    wrap.setPointerCapture(id); mv.drag = true; let to = f, ok = true;
    const move = e => { if (e.pointerId !== id) return; const [u, v] = this.#point(e), g = f.ck || f.link !== undefined ? 1 : 2, dx = Math.round((u - x) * g) / g, dy = Math.round((v - y) * g) / g; to = dx || dy ? f.ck ? shiftPiece(f, dx, dy) : { ...f, x: f.x + dx, y: f.y + dy } : f; ok = to === f || this.#fits(to, f); if (to === f) this.#itemDraw(); else this.#itemDraw(to, ok); };
    const end = e => { if (e.pointerId !== id) return; for (const [n, h] of [['pointermove', move], ['pointerup', end], ['pointercancel', end]]) wrap.removeEventListener(n, h); mv.drag = false; if (e.type === 'pointercancel' || to === f || !ok) return this.#itemDraw(); this.#itemChange(f, to); };
    wrap.addEventListener('pointermove', move); wrap.addEventListener('pointerup', end); wrap.addEventListener('pointercancel', end);
  }
  static #onItemPad() { this.#readForm(); this.#room = null; this.#pad = this.#gates = null; this.#moves = this.#moves ? null : { f: this.#floor, sel: null, add: null, undo: [], drag: false }; this.render(); }
  static #onItemTurn() {
    const f = this.#picked(); if (!f) return; let to = f;
    if (f.link !== undefined) { if (f.spiral) return; for (let n = 1, q = f; n < 4; n++) { q = turnStair(q); for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]]) { const to = { ...q, x: q.x + dx, y: q.y + dy }; if (this.#fits(to, f)) return this.#itemChange(f, to); } } return void ui.notifications.warn(t('ItemNoTurn')); }
    if (f.ck) { for (let n = 1; n < 4; n++) for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [-1, 0], [0, -1]]) { const q = shiftPiece(f, dx, dy, n); if (this.#fits(q, f)) return this.#itemChange(f, q); } return void ui.notifications.warn(t('ItemNoTurn')); }
    // Seuraava asento, joka mahtuu; tarvittaessa puoli ruutua tai ruudun sivummalla
    for (let n = 0; n < 3; n++) { to = turnItem(to); for (const [dx, dy] of [[0, 0], [0.5, 0], [0, 0.5], [0.5, 0.5], [-0.5, 0], [0, -0.5], [1, 0], [0, 1], [-1, 0], [0, -1]]) { const q = { ...to, x: to.x + dx, y: to.y + dy }; if (this.#fits(q, f)) return this.#itemChange(f, q); } }
    ui.notifications.warn(t('ItemNoTurn'));
  }
  static #onItemDrop() { const f = this.#picked(); if (f) this.#itemChange(f, null); }
  static #onItemUndo() { const mv = this.#moves; if (!mv?.undo.length) return; const [e, c, s] = mv.undo.pop(); this.#readForm(); if (s) this.#design.stairEdits = s; else delete this.#design.stairEdits; if (e) this.#floor.furnEdits = e; else delete this.#floor.furnEdits; if (c) this.#floor.clutEdits = c; else delete this.#floor.clutEdits; mv.sel = null; this.#save(); this.#drawPreview(); }
  static #onItemReset() { if (this.#moves) this.#itemSave(null, null, null, null); }

  // ---------- Ovien muokkaus ----------
  // gates = { f: kerros, sel: valitun oven avain, add: lisätäänkö ovea, undo: [doorEdits] }
  #gates = null;
  #gateEdits() { const { m, opt } = this.#shown, e = this.#floor.doorEdits, sign = m.planSign; return doorsFit(e, sign, opt.seed) ? e : { sign, seed: opt.seed, set: {}, out: [], put: [] }; }
  #gatePicked() { const s = this.#gates?.sel; return s ? doorByKey(this.#shown.m, s) : null; }
  #gateDraw(ghost = null) {
    const gt = this.#gates, cv = this.element.querySelector('canvas.sq-draw'), src = this.element.querySelector('canvas.sq-preview'); if (!gt || !cv || !this.#shown) return;
    const { m, opt } = this.#shown, P = src.width / m.cols, d = this.#gatePicked(); if (!d) gt.sel = null; cv.width = src.width; cv.height = src.height;
    const ctx = cv.getContext('2d'); if (d) drawDoorMark(ctx, m, d, P); if (ghost) drawDoorMark(ctx, m, ghost, P, true);
    const q = a => this.element.querySelector(`[data-action="${a}"]`), type = this.element.querySelector('.sq-door-type'), look = this.element.querySelector('.sq-door-look'); if (!type) return;
    const kind = d && doorKind(d), wide = d?.kind === 'gate' || d?.gate, leaf = kind === 'door' || kind === 'locked';
    type.disabled = !d; type.replaceChildren(...[...DOOR_KINDS.filter(k => k !== 'secret' || !wide), ...(d && (kind === 'broken' || d.was === 'broken') ? ['broken'] : [])].map(k => new Option(t(`DoorKind.${k}`), k, false, k === kind))); if (!d) type.replaceChildren(new Option(t('DoorType'), ''));
    look.hidden = !leaf; look.value = d?.look ?? ''; q('doorTurn').hidden = !leaf || (d.look ?? opt.doorStyle) === 'plain'; q('doorDrop').disabled = !d;
    q('doorUndo').disabled = !gt.undo.length; q('doorReset').disabled = !doorsFit(this.#floor.doorEdits, m.planSign, opt.seed);
    q('doorAdd').classList.toggle('active', gt.add); q('doorAdd').setAttribute('aria-pressed', gt.add); this.element.querySelector('.sq-door-hint').textContent = t(gt.add ? 'DoorPlace' : d ? (leaf ? 'DoorHintLeaf' : 'DoorHintPicked') : 'DoorHint');
  }
  #gateSave(e, sel) {
    const gt = this.#gates, f = this.#floor; this.#readForm(); if (this.#floor !== f) return;
    gt.undo.push(f.doorEdits ?? null); if (gt.undo.length > 50) gt.undo.shift();
    if (doorsUsed(e)) f.doorEdits = e; else delete f.doorEdits; gt.sel = sel; this.#save(); this.#drawPreview();
  }
  // Kartta muutosten kanssa kokeeksi: pääseekö ovesta läpi tai pääseekö poistetun oven ohi muuta kautta
  #gateTry(e, d, near) { const opt = { ...this.#shown.opt, doorEdits: e }, m = buildMap(opt), q = near ? doorByKey(m, doorKey(d)) : d; return !!q && doorWalk(m, opt, q, near); }
  #gateSet(patch) { const d = this.#gatePicked(); if (d) this.#gateSave(changeDoor(this.#gateEdits(), d, patch), doorKey(d)); }
  #bindGates(wrap) {
    wrap.tabIndex = 0;
    for (const [sel, key] of [['.sq-door-type', 'type'], ['.sq-door-look', 'look']]) { const el = this.element.querySelector(sel); el?.addEventListener('input', ev => ev.stopPropagation()); el?.addEventListener('change', ev => { ev.stopPropagation(); this.#gateSet({ [key]: el.value || undefined }); }); }
    wrap.addEventListener('pointermove', ev => { if (this.#gates?.add) this.#gateDraw(doorSpot(this.#shown.m, ...this.#point(ev))?.d); });
    wrap.addEventListener('pointerleave', () => { if (this.#gates?.add) this.#gateDraw(); });
    wrap.addEventListener('keydown', ev => {
      const key = ev.key.toLowerCase(), gt = this.#gates, go = key === 'r' ? StonequillApp.#onDoorTurn : key === 'delete' || key === 'backspace' ? StonequillApp.#onDoorDrop : key === 'z' && (ev.ctrlKey || ev.metaKey) ? StonequillApp.#onDoorUndo : null;
      if (!gt || (!go && key !== 'escape')) return; ev.preventDefault(); ev.stopPropagation(); if (go) go.call(this); else { gt.add = false; gt.sel = null; this.#gateDraw(); }
    });
  }
  #gateDown(ev, wrap) {
    const gt = this.#gates, m = this.#shown.m, at = this.#point(ev); ev.preventDefault(); wrap.focus({ preventScroll: true });
    if (!gt.add) { const d = doorAt(m, ...at); gt.sel = d && doorKey(d); return this.#gateDraw(); }
    const s = doorSpot(m, ...at); if (!s) return void ui.notifications.warn(t('DoorNoRoom'));
    const e = s.back ? backDoor(this.#gateEdits(), s.d) : addDoor(this.#gateEdits(), s.d); if (!s.back && !this.#gateTry(e, s.d, true)) return void ui.notifications.warn(t('DoorNoRoom'));
    gt.add = false; this.#gateSave(e, doorKey(s.back ? s.d : e.put.at(-1)));
  }
  static #onDoorPad() { this.#readForm(); this.#room = null; this.#pad = null; this.#moves = null; this.#gates = this.#gates ? null : { f: this.#floor, sel: null, add: false, undo: [] }; this.render(); }
  static #onDoorAdd() { const gt = this.#gates; if (!gt) return; gt.add = !gt.add; gt.sel = null; this.#gateDraw(); this.element.querySelector('.sq-canvas-wrap')?.focus({ preventScroll: true }); }
  // Seuraava avautumistapa: sarana toiselle puolelle, sitten ovi toiseen huoneeseen; pariovissa vain suunta
  static #onDoorTurn() {
    const d = this.#gatePicked(); if (!d || !['door', 'locked'].includes(doorKind(d)) || (d.look ?? this.#shown.opt.doorStyle) === 'plain') return;
    this.#gateSet({ turn: ((d.turn ?? 0) + (d.gate || d.kind === 'gate' ? 2 : 1)) % 4 });
  }
  static #onDoorDrop() {
    const d = this.#gatePicked(); if (!d) return; const e = dropDoor(this.#gateEdits(), d);
    if (doorWalk(this.#shown.m, this.#shown.opt, d) && !this.#gateTry(e, d, false)) return void ui.notifications.warn(t('DoorCutsOff'));
    this.#gateSave(e, null);
  }
  static #onDoorUndo() { const gt = this.#gates; if (!gt?.undo.length) return; const e = gt.undo.pop(); this.#readForm(); if (e) this.#floor.doorEdits = e; else delete this.#floor.doorEdits; gt.sel = null; this.#save(); this.#drawPreview(); }
  static #onDoorReset() { if (this.#gates) this.#gateSave(null, null); }

  #updateTabNames() {
    this.element.querySelectorAll('.sq-floor-name').forEach(b => { b.textContent = this.#design.floors[Number(b.dataset.index)]?.name ?? ''; });
    const legend = this.element.querySelector('.sq-floor-legend');
    if (legend) legend.textContent = this.#floor.name;
  }

  #drawPreview() {
    const view = this.element?.querySelector('canvas.sq-preview');
    if (!view) return;
    const status = this.element.querySelector('.sq-status');
    try {
      const d = this.#design, opt = floorOptions(d, d.current), t0 = performance.now(), m = buildMap(opt);
      const walls = this.#paint(m, opt, m.area ? previewP(m, this.#fitP(m) * 1.3) : Math.max(10, Math.min(24, Math.floor(1300 / m.cols))));
      if (this.#view.z > 1) this.#sharpen();
      if (m.area) {
        status.textContent = t('StatusArea', { cols: m.cols, rows: m.rows, places: m.area.places.length, roads: m.area.roads.length, ms: Math.round(performance.now() - t0) }); return;
      }
      let extra = '';
      if (opt.showWalls) extra = t('StatusWalls', { n: walls });
      const doors = m.doors.filter(x => x.type !== 'open').length;
      const floorInfo = d.floors.length > 1 ? t('StatusFloor', { name: opt.floorName, i: d.current + 1, n: d.floors.length, stairs: planOf(m).stairs.filter(s => s.link !== undefined).length }) : '';
      const lamps = opt.lights === false ? [] : allLights(m, opt); if (lamps.length) extra += t('StatusLights', { n: lamps.length, lit: lightsValue(d) === 'none' ? 0 : lamps.filter(l => !l.off).length });
      if (m.layout) extra += t('StatusLayout', { layout: t(`LayoutChoice.${m.layout}`).toLowerCase() });
      status.textContent = t('Status', { floor: floorInfo, cols: m.cols, rows: m.rows, labels: m.labels.length, doors, extra, ms: Math.round(performance.now() - t0) });
    } catch (err) {
      console.error(err);
      status.textContent = t('Error', { msg: err.message });
    }
  }

  // Noppa: arpoo valitulle kerrokselle uuden siemenen.
  static async #onReroll() {
    this.element.querySelector('[name="f-seed"]').value = randomSeed();
    this.#readForm(); this.#drawPreview();
  }

  // Asukkaiden noppa: vain väen paikat vaihtuvat, kartta pysyy samana.
  static async #onRerollFolk() {
    this.#readForm(); const f = this.#floor, d = this.#design;
    if (['none', 'abandoned'].includes(f.inhabitants ?? 'none')) return void ui.notifications.info(t('RerollFolkNone'));
    f.folkSeed = Math.max(1, randomSeed()); this.#save(); this.#drawPreview();
    if (startsValue(d) === 'none' && !d.tokens) ui.notifications.info(t('RerollFolkHidden'));
  }

  // Maaston ja suojien nopat: muu kartta pysyy samana
  static async #onRerollClutter(event, target) {
    this.#readForm(); const f = this.#floor, d = this.#design, cover = target.dataset.what === 'cover';
    if ((d[cover ? 'cover' : 'hazards'] ?? 'none') === 'none' || !FOLK_TYPES.includes(f.type) || f.type === 'encounter') return void ui.notifications.info(t('RerollClutterNone'));
    f[cover ? 'coverSeed' : 'hazardSeed'] = Math.max(1, randomSeed()); this.#save(); this.#drawPreview();
  }

  // Portaiden noppa: arpoo portaille uudet paikat (kaikki kerrokset muuttuvat portaiden kohdalta).
  static async #onRerollStairs() {
    this.element.querySelector('[name="stairSeed"]').value = randomSeed();
    this.#readForm();
    // Koko kartta uusiksi: jokainen kerros saa myös oman uuden siemenen (luolan muoto, vesi, muunnelma, huoneet).
    for (const f of this.#design.floors) { f.seed = randomSeed(); if (f.type === 'area') f.areaIsles = true; if (f.type === 'encounter') { f.encMore = 2; f.caveStairs = true; } }
    const fs = this.element.querySelector('[name="f-seed"]'); if (fs) fs.value = this.#floor.seed;
    this.#save(); this.#drawPreview();
  }

  // Palauta oletukset: yksi kerros samaa karttatyyppiä, kaikki valinnat oletuksiin (Satunnainen) ja uudet siemenet.
  // Ei koske jo luotuihin sceneihin; muokattavana oleva scene pysyy kohteena.
  static async #onResetDefaults() {
    this.#readForm();
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: t('ResetDefaults') }, content: `<p>${t('ResetDefaultsConfirm')}</p>`,
    });
    if (!ok) return;
    const D = this.#design, main = D.floors.find(x => TAVERN_TYPES.includes(x.type) && partOf(x) === 'ground') ?? D.floors[0];
    const d = { ...DEFAULT_DESIGN(), ...defaultStack(main.type), ...defaultTerrain(main.type) };
    this.#design = d;
    this.#save(); this.render();
  }

  // Karttakoodi leikepöydälle; ikkunassa koodin voi myös kopioida käsin
  static async #onCopyCode() {
    const code = await encodeDesign(this.#readForm());
    let ok = true; try { await game.clipboard.copyPlainText(code); } catch { ok = false; }
    if (ok) ui.notifications.info(t('CodeCopied'));
    await foundry.applications.api.DialogV2.prompt({
      window: { title: t('CopyCode') }, position: { width: 520 }, rejectClose: false,
      content: `<p>${t('CopyCodeText')}</p><textarea rows="6" readonly style="width:100%;word-break:break-all">${code}</textarea>`,
    });
  }

  // Kartta koodista. Koodi tarkistetaan ja jokainen kerros rakennetaan kokeeksi ennen kuin nykyinen kartta vaihtuu.
  static async #onOpenCode() {
    const code = await foundry.applications.api.DialogV2.prompt({
      window: { title: t('OpenCode') }, position: { width: 520 }, rejectClose: false,
      content: `<p>${t('OpenCodeText')}</p><textarea name="code" rows="6" autofocus style="width:100%;word-break:break-all"></textarea>`,
      ok: { label: t('OpenCode'), callback: (event, button) => button.form.elements.code.value },
    });
    if (!code?.trim()) return;
    let d, generation;
    try {
      const r = await decodeDesign(code); generation = r.generation;
      d = loadDesign(r.design); d.current = mainIndex(d);
      d.floors.forEach((_, i) => buildMap(floorOptions(d, i)));
    } catch (err) {
      console.warn('Stonequill: karttakoodi ei kelpaa', err);
      return ui.notifications.error(t('CodeInvalid'));
    }
    const { exportP, showWalls } = this.#design;
    this.#design = { ...d, exportP, showWalls }; this.#place = null;
    if (generation !== MAP_GENERATION) ui.notifications.warn(t('CodeOtherVersion'));
    this.#save(); this.render();
  }

  static #onDetachPlace() { this.#place = null; this.render(); }

  // ---------- Tulostus ----------
  // Valinnat → arkkien jako esikatselussa → PDF selaimen lataukseksi. Ei koske sceneen eikä suunnitelmaan.
  static async #onPrintMap() {
    const d = structuredClone(this.#readForm()), esc = foundry.utils.escapeHTML, area = d.floors[d.current].type === 'area', many = !area && d.floors.length > 1, secrets = !area && d.floors.some((_, i) => secretCells(buildMap(floorOptions(d, i))));
    const check = (name, label, on, attrs = '') => `<label class="sq-check"><input type="checkbox" name="${name}" ${on ? 'checked' : ''} ${attrs}> ${esc(label)}</label>`, sel = (name, label, list, v) => `<div class="sq-player-field"><label>${esc(t(label))}</label><select name="${name}">${list.map(k => `<option value="${k}" ${k === v ? 'selected' : ''}>${esc(t(`${label}s.${k.replace('.', '')}`))}</option>`).join('')}</select></div>`;
    const content = `<div class="sq-player"><div class="sq-player-opts">
      ${sel('paper', 'PrintPaper', Object.keys(PAPERS), 'a4')}${sel('scale', 'PrintScale', area ? PRINT_SCALES.filter(k => k.startsWith('fit')) : PRINT_SCALES, area ? 'fit2' : '25.4')}
      ${check('inkOnly', t('PrintInk'), false)}${area ? '' : `${check('pmGrid', t('PrintGrid'), true)}${check('pmFurniture', t('Furniture'), true)}${check('pmNumbers', t('PlayerNumbers'), false)}${secrets ? check('secrets', t('PlayerSecrets'), false) : ''}`}
      ${many ? `<p class="hint">${esc(t('PrintFloors'))}</p>${d.floors.map((f, i) => check('floor', f.name, i === d.current, `value="${i}"`)).join('')}` : ''}
      <p class="sq-print-info"></p><p class="hint">${esc(t('PrintHint'))}</p></div><div class="sq-player-view"></div></div>`;
    const skip = new Map();   // kerros → pois napsautetut arkit
    const planOf = (i, q) => { const f = printFloor(d, i, q), no = skip.get(i); if (no) f.plan.pages = f.plan.pages.filter(p => !no.has(p.name)); return f; };
    const read = form => { const on = n => !!form.querySelector(`[name="${n}"]`)?.checked; return { paper: form.querySelector('[name="paper"]').value, scale: form.querySelector('[name="scale"]').value, ink: on('inkOnly'), grid: on('pmGrid'), numbers: on('pmNumbers'), furniture: on('pmFurniture'), secrets: on('secrets'), floors: many ? [...form.querySelectorAll('[name="floor"]:checked')].map(i => Number(i.value)) : [d.current] }; };
    const pick = await foundry.applications.api.DialogV2.wait({
      window: { title: t('PrintMap'), resizable: true }, position: { width: 900, height: 640 }, rejectClose: false, content,
      render: (event, dialog) => {
        const el = dialog.element, form = el.querySelector('form') ?? el, cv = document.createElement('canvas'), info = el.querySelector('.sq-print-info'); let timer = 0, show = d.current, seen = null; el.querySelector('.sq-player-view').replaceChildren(cv);
        const draw = () => { const q = read(form), ok = el.querySelector('button[data-action="ok"]'); if (ok) ok.disabled = !q.floors.length; if (!q.floors.length) { info.textContent = ''; return; }
          if (!q.floors.includes(show)) show = q.floors[0];
          try { const plans = q.floors.map(i => planOf(i, q)), f = plans[q.floors.indexOf(show)], total = plans.reduce((n, p) => n + p.plan.pages.length, 0), S = Math.max(8, Math.min(30, Math.floor(1000 / Math.max(f.m.cols, f.m.rows)))), c = drawPlan(f.paint(S), S, f.plan); cv.width = c.width; cv.height = c.height; cv.getContext('2d').drawImage(c, 0, 0); seen = f.plan; cv.style.cursor = f.plan.nx * f.plan.ny > 1 ? 'pointer' : ''; if (ok) ok.disabled = !total;
            info.textContent = t('PrintSheets', { n: total }) + (plans.some(p => p.plan.pages.length > 1) ? ' ' + t('PrintGuide') : ''); } catch (err) { console.error(err); } };
        form.addEventListener('input', ev => { if (['paper', 'scale'].includes(ev.target.name)) skip.clear(); if (ev.target.name === 'floor' && ev.target.checked) show = Number(ev.target.value); clearTimeout(timer); timer = setTimeout(draw, 150); });
        cv.addEventListener('click', ev => { if (!seen || seen.nx * seen.ny === 1) return; const r = cv.getBoundingClientRect(), n = sheetAt(seen, (ev.clientX - r.left) / r.width, (ev.clientY - r.top) / r.height), no = skip.get(show) ?? new Set(); if (no.has(n)) no.delete(n); else no.add(n); skip.set(show, no); draw(); });
        draw();
      },
      buttons: [{ action: 'ok', label: t('PrintMake'), icon: 'fa-solid fa-file-pdf', default: true, callback: (event, button) => read(button.form) }, { action: 'cancel', label: t('Cancel'), icon: 'fa-solid fa-xmark', callback: () => null }],
    });
    if (!pick || typeof pick !== 'object' || !pick.floors.length) return;
    try {
      ui.notifications.info(t('PrintDrawing')); const pages = [], tick = () => new Promise(r => setTimeout(r, 10)), name = d.title || t('PrintName');
      for (const i of pick.floors) {
        await tick(); const f = planOf(i, pick), { m, plan } = f; if (!plan.pages.length) continue; const S = printPixels(m, plan.cell), mm = Math.round(plan.cell * 10) / 10;
        const words = { title: many ? `${name}: ${d.floors[i].name}` : name, scale: area ? t('PrintWhole') : t('PrintSquare', { mm: String(mm).replace('.', t('Decimal')) }), steps: [1, 2, 3].map(n => t(`PrintStep${n}`)), ruler: t('PrintRuler') };
        pages.push(...await floorPages(f.paint(S), S, plan, words, tick));
      }
      const url = URL.createObjectURL(new Blob([writePdf(pages, name)], { type: 'application/pdf' })), a = document.createElement('a'); a.href = url; a.download = `${name.replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80)}-${pick.paper.toUpperCase()}.pdf`; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
      ui.notifications.info(t('PrintDone', { n: pages.length }));
    } catch (err) { console.error(err); ui.notifications.error(`Stonequill: ${err.message}`); }
  }

  // ---------- Pelaajien kartta ----------
  // Valinnat → esikatselu → kuva levylle ja journalsivu. Ei koske sceneen eikä suunnitelmaan.
  static async #onPlayerMap() {
    const d = structuredClone(this.#readForm()), esc = foundry.utils.escapeHTML, T = d.floors[d.current].type === 'area' ? buildMap(floorOptions(d, d.current)).area : null;
    const many = d.floors.length > 1, secrets = !T && d.floors.some((_, i) => secretCells(buildMap(floorOptions(d, i))));
    const check = (name, label, on, attrs = '') => `<label class="sq-check"><input type="checkbox" name="${name}" ${on ? 'checked' : ''} ${attrs}> ${esc(label)}</label>`;
    const kinds = T ? [...new Set(T.places.map(p => p.kind))].sort((a, b) => KNOWN_KINDS.includes(b) - KNOWN_KINDS.includes(a)) : [];
    const places = kinds.map(k => { const l = T.places.filter(p => p.kind === k), on = KNOWN_KINDS.includes(k); return `<details><summary><label class="sq-check"><input type="checkbox" data-kind="${k}" ${on ? 'checked' : ''}> ${esc(t(`RoomKind.area_${k}`))} (${l.length})</label></summary>${l.map(p => check('place', p.name, on, `value="${esc(p.key)}" data-of="${k}"`)).join('')}</details>`; }).join('');
    const content = `<div class="sq-player"><div class="sq-player-opts">
      <div class="sq-player-field"><label>${esc(t('PlayerName'))}</label><input type="text" name="pmName" maxlength="100" value="${esc(d.title || t('PlayerMap'))}"></div>
      <div class="sq-player-field"><label>${esc(t('PlayerLook'))}</label><select name="look"><option value="parchment">${esc(t('PlayerParchment'))}</option><option value="same">${esc(t('PlayerSame'))}</option></select></div>
      ${check('torn', t('PlayerTorn'), false, `data-tooltip="${esc(t('PlayerTornTip'))}"`)}
      ${T ? `<p class="hint">${esc(t('PlayerPlaces'))}</p>${places}` : `${check('pmNumbers', t('PlayerNumbers'), false)}${check('pmFurniture', t('Furniture'), false)}${secrets ? check('secrets', t('PlayerSecrets'), false) : ''}
      ${many ? `<p class="hint">${esc(t('PlayerFloors'))}</p>${d.floors.map((f, i) => check('floor', f.name, i === d.current, `value="${i}"`)).join('')}` : ''}`}
      </div><div class="sq-player-view"></div></div>`;
    let corner = null;   // palanut nurkka arvotaan aina, kun ruksi laitetaan
    const read = form => ({ corner, name: form.querySelector('[name="pmName"]').value.trim() || t('PlayerMap'), look: form.querySelector('[name="look"]').value, torn: form.querySelector('[name="torn"]').checked,
      numbers: !!form.querySelector('[name="pmNumbers"]')?.checked, furniture: !!form.querySelector('[name="pmFurniture"]')?.checked, secrets: !!form.querySelector('[name="secrets"]')?.checked,
      floors: T ? [d.current] : many ? [...form.querySelectorAll('[name="floor"]:checked')].map(i => Number(i.value)) : [0], known: new Set([...form.querySelectorAll('[name="place"]:checked')].map(i => i.value)) });
    const pick = await foundry.applications.api.DialogV2.wait({
      window: { title: t('PlayerMap'), resizable: true }, position: { width: 900, height: 640 }, rejectClose: false, content,
      render: (event, dialog) => {
        const el = dialog.element, form = el.querySelector('form') ?? el, cv = document.createElement('canvas'); let timer = 0; el.querySelector('.sq-player-view').replaceChildren(cv);   // Foundry poistaisi canvasin ikkunan sisällöstä
        const draw = () => { const q = read(form), ok = el.querySelector('button[data-action="ok"]'); if (ok) ok.disabled = !q.floors.length; if (!q.floors.length) return;
          try { const c = playerImage(d, q.floors[0], q, 1000); cv.width = c.width; cv.height = c.height; cv.getContext('2d').drawImage(c, 0, 0); } catch (err) { console.error(err); } };
        form.addEventListener('input', ev => { const k = ev.target.dataset?.kind; if (k) for (const i of form.querySelectorAll(`[data-of="${k}"]`)) i.checked = ev.target.checked; if (ev.target.name === 'pmName') return; if (ev.target.name === 'torn' && ev.target.checked) corner = nextCorner(corner); clearTimeout(timer); timer = setTimeout(draw, 150); });
        draw();
      },
      buttons: [{ action: 'ok', label: t('PlayerMake'), icon: 'fa-solid fa-scroll', default: true, callback: (event, button) => read(button.form) }, { action: 'cancel', label: t('Cancel'), icon: 'fa-solid fa-xmark', callback: () => null }],
    });
    if (!pick || typeof pick !== 'object') return;
    try {
      ui.notifications.info(t('PlayerDrawing'));
      const folder = `${this.#folder()}/player`, FP = foundry.applications.apps.FilePicker.implementation, pages = [], stamp = Date.now().toString(36); await ensureFolder(folder);
      for (const i of pick.floors) {
        await new Promise(r => setTimeout(r, 20));
        const cv = playerImage(d, i, pick, 3600), blob = await new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error(t('PngFailed'))), 'image/webp', 0.92)), ext = blob.type === 'image/webp' ? 'webp' : 'png', file = `pelaajat-${stamp}-${i + 1}.${ext}`;   // satunnainen nimi ei paljasta kartan siementä
        const res = await FP.upload('data', folder, new File([blob], file, { type: blob.type }), {}, { notify: false }); if (!res || res.status === 'error') throw new Error(res?.message ?? t('SaveFailed'));
        pages.push({ name: pick.floors.length > 1 ? `${pick.name} ${pages.length + 1}` : pick.name, type: 'image', src: res.path ?? `${folder}/${file}`, sort: (pages.length + 1) * 100000 });
      }
      const entry = await JournalEntry.create({ name: pick.name, pages }); ui.notifications.info(t('PlayerDone', { name: pick.name })); entry?.sheet?.render(true);
    } catch (err) { console.error(err); ui.notifications.error(`Stonequill: ${err.message}`); }
  }

  // Nimien noppa: vain nimet vaihtuvat; maasto, paikat ja itse kirjoitetut nimet säilyvät
  static async #onRerollNames() { this.#readForm(); this.#floor.nameSeed = Math.max(1, randomSeed()); this.#save(); this.#drawPreview(); }

  // Aluekartan nimet omiksi: tyhjä kenttä palauttaa arvotun nimen
  static async #onRenamePlaces() {
    const d = this.#readForm(), f = this.#floor, T = buildMap(floorOptions(d, d.current)).area; if (!T) return;
    const esc = foundry.utils.escapeHTML, shown = new Set(T.texts.map(q => q.text)), isPlace = q => !['river', 'region', 'isle'].includes(q.kind);
    const kind = q => isPlace(q) ? t(`RoomKind.area_${q.kind}`) : t({ river: 'NameRiver', isle: 'NameIsle' }[q.kind] ?? 'NameRegion');
    const rows = T.names.filter(q => isPlace(q) || shown.has(q.name)).sort((a, b) => isPlace(a) - isPlace(b)).map(q => `<div class="form-group"><label>${esc(q.base)} (${esc(kind(q).toLowerCase())})</label><input type="text" name="${q.key}" maxlength="40" placeholder="${esc(q.base)}" value="${q.name === q.base ? '' : esc(q.name)}"></div>`);
    const names = await foundry.applications.api.DialogV2.prompt({
      window: { title: t('RenamePlaces') }, position: { width: 480 }, rejectClose: false,
      content: `<p>${t('RenamePlacesText')}</p><div style="max-height:55vh;overflow-y:auto;padding-right:8px">${rows.join('')}</div>`,
      ok: { label: t('RenamePlacesOk'), callback: (event, button) => Object.fromEntries([...button.form.querySelectorAll('input[type="text"]')].map(i => [i.name, i.value.trim()]).filter(([, v]) => v)) },
    });
    if (!names) return;
    f.renames = { seed: f.seed, names }; this.#save(); this.#drawPreview();
  }

  static async #onSelectFloor(event, target) {
    this.#readForm();
    this.#design.current = Number(target.dataset.index);
    this.#save(); this.render();
  }

  static async #onAddFloor(event, target) {
    this.#readForm();
    addFloorTo(this.#design, target?.dataset?.where === 'up' ? 'up' : 'down');
    this.#save(); this.render();
  }

  static async #onRemoveFloor() {
    this.#readForm();
    const d = this.#design;
    if (d.floors.length <= 1) return;
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: t('RemoveFloor') }, content: `<p>${t('RemoveFloorConfirm', { name: foundry.utils.escapeHTML(this.#floor.name) })}</p>`,
    });
    if (!ok) return;
    const main = mainIndex(d), keep = d.floors[main];
    d.floors.splice(d.current, 1);
    // Pääkerros poistettiin: pääkerrokseksi viereinen kerros (lähempänä maata)
    d.main = keep && d.floors.includes(keep) ? d.floors.indexOf(keep) : Math.min(main, d.floors.length - 1);
    d.current = Math.min(d.current, d.floors.length - 1);
    this.#save(); this.render();
  }

  static async #onCreateScene(event, target) {
    const d = this.#readForm(), P = d.exportP, [cols, rows] = SIZES[d.size];
    // Raja: kuvan sivu enintään 8192 px (näytönohjainten tiukin tekstuuriraja) ja ala 70 Mpx (selaimen muisti).
    if (Math.max(cols, rows) * P > MAX_SIDE || cols * P * rows * P > MAX_AREA) {
      const maxP = EXPORT_P.map(([p]) => p).filter(p => Math.max(cols, rows) * p <= MAX_SIDE && cols * p * rows * p <= MAX_AREA).pop();
      return ui.notifications.warn(t('TooLarge', { w: cols * P, h: rows * P, max: MAX_SIDE, p: maxP ?? '–' }));
    }
    target.disabled = true;
    const label = target.innerHTML;
    try {
      const floors = await this.#buildFloors(d, P, target);
      target.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${t('CreatingScene')}`;
      const data = sceneData(floors, d, P), place = this.#place; if (place) data.flags[MODULE_ID].place = place.page;
      const scene = await Scene.create(data);
      if (place) { this.#place = null; await linkPlace(place.page, scene); }
      if (d.notes !== false) await syncRoomNotes(scene, data, floors, P, d);
      await this.#addTokens(scene, data, floors, d, P, target);
      try { const t = await scene.createThumbnail(); if (t?.thumb) await scene.update({ thumb: t.thumb }); } catch (e) { console.warn('Stonequill: pikkukuvaa ei voitu luoda', e); }
      const levelsInfo = d.floors.length > 1 ? t('CreatedLevels', { floors: d.floors.length, regions: scene.regions.size }) : '';
      ui.notifications.info(t('Created', { name: scene.name, levels: levelsInfo, walls: scene.walls.size }));
      this.#target = scene.id; this.render();
      await scene.view();
    } catch (err) {
      console.error(err);
      ui.notifications.error(`Stonequill: ${err.message}`);
    } finally {
      target.disabled = false; target.innerHTML = label;
    }
  }

  // Päivittää muokattavan scenen paikallaan: tasot säilyttävät tunnuksensa (tokenit pysyvät tasoillaan),
  // Stonequillin tekemät seinät, alueet, valot ja katot korvataan, muut asiat (tokenit, omat lisäykset) säilyvät.
  static async #onUpdateScene(event, target) {
    const scene = game.scenes.get(this.#target);
    if (!scene) { this.#target = null; this.render(); return ui.notifications.warn(t('TargetMissing')); }
    const d = this.#readForm(), P = d.exportP, [cols, rows] = SIZES[d.size];
    if (Math.max(cols, rows) * P > MAX_SIDE || cols * P * rows * P > MAX_AREA) return ui.notifications.warn(t('TooLarge', { w: cols * P, h: rows * P, max: MAX_SIDE, p: '–' }));
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: t('UpdateScene') }, content: `<p>${t('UpdateConfirm', { name: foundry.utils.escapeHTML(scene.name) })}</p>${activeEvents(scene).length ? `<p>${t('Event.UpdateEnds')}</p>` : ''}`,
    });
    if (!ok) return;
    target.disabled = true;
    const label = target.innerHTML;
    try {
      const floors = await this.#buildFloors(d, P, target);
      target.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${t('UpdatingScene')}`;
      const old = scene.levels.contents.sort((a, b) => a.sort - b.sort).map(l => l.id);
      const data = sceneData(floors, d, P, old.slice(0, floors.length));
      await endEvents(scene);   // tapahtuma kuului vanhaan karttaan
      await replaceSceneContent(scene, data);
      const res = d.notes !== false ? await syncRoomNotes(scene, data, floors, P, d) : { renamed: 0 };
      await this.#addTokens(scene, data, floors, d, P, target);
      try { const th = await scene.createThumbnail(); if (th?.thumb) await scene.update({ thumb: th.thumb }); } catch (e) { console.warn('Stonequill: pikkukuvaa ei voitu luoda', e); }
      ui.notifications.info(t('Updated', { name: scene.name, walls: scene.walls.size }));
      if (res.renamed) ui.notifications.warn(t('NotesKept', { n: res.renamed }), { permanent: true });
      if (canvas.scene?.id === scene.id) { await canvasSettled(scene); await canvas.draw(); clearStrayRegions(); }
    } catch (err) {
      console.error(err);
      ui.notifications.error(`Stonequill: ${err.message}`);
    } finally {
      target.disabled = false; target.innerHTML = label;
    }
  }

  // Tokenien virhe ei saa kaataa valmista sceneä
  async #addTokens(scene, data, floors, d, P, target) {
    if (!d.tokens) return;
    target.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${t('MakingTokens')}`;
    try {
      const dir = `${this.#folder()}/tokens`; await ensureFolder(dir);
      const n = await placeTokens(scene, data, floors, P, dir, d.hideFoes !== false); if (n) ui.notifications.info(t('TokensPlaced', { n }));
    } catch (err) { console.error(err); ui.notifications.error(t('TokensFailed', { error: err.message })); }
  }

  // Kaikki hahmot Actors-välilehdelle, esim. majatalon ja kaupungin väeksi
  static async #onTokenLibrary() {
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: t('TokenLibrary') }, content: `<p>${t('TokenLibraryConfirm', { n: LIBRARY.length })}</p>` });
    if (!ok) return;
    try {
      const dir = `${this.#folder()}/tokens`; await ensureFolder(dir); ui.notifications.info(t('MakingTokens'));
      const { made } = await ensureActors(LIBRARY, dir); ui.notifications.info(t('TokenLibraryDone', { n: made }));
    } catch (err) { console.error(err); ui.notifications.error(t('TokensFailed', { error: err.message })); }
  }

  static #onSceneEvent() { const scene = game.scenes.get(this.#target); return scene ? StonequillApp.event(scene) : ui.notifications.warn(t('TargetMissing')); }
  // Tapahtuma (tulipalo, tulva, sortuma) valmiiseen sceneen; ilman sceneä nyt katseltavaan
  static async event(scene = canvas.scene) {
    const saved = scene?.flags?.[MODULE_ID]?.design; if (!game.user.isGM) return;
    if (!saved || saved.floors?.[0]?.type === 'area') return ui.notifications.warn(t('Event.NotPossible'));
    const folder = `${imageFolder()}/events`, FP = foundry.applications.apps.FilePicker.implementation; stairWords();
    return eventDialog(scene, { t, design: loadDesign(structuredClone(saved)), save: async blob => {
      await ensureFolder(folder); const ext = blob.type === 'image/webp' ? 'webp' : 'png', file = `tapahtuma-${await contentMark(blob)}.${ext}`;
      const res = await FP.upload('data', folder, new File([blob], file, { type: blob.type }), {}, { notify: false }); if (!res || res.status === 'error') throw new Error(res?.message ?? t('SaveFailed'));
      return res.path ?? `${folder}/${file}`; } });
  }

  static async moveDark(scene, x, y) { const saved = scene?.flags?.[MODULE_ID]?.design; if (!saved || !game.user.isGM) return; stairWords(); try { await moveDark(scene, loadDesign(structuredClone(saved)), x, y); } catch (err) { console.error(err); ui.notifications.error(`Stonequill: ${err.message}`); } }

  static #onDetachScene() { this.#target = null; this.render(); }

  async #buildFloors(d, P, target) {
    {
      const folder = this.#folder(), FP = foundry.applications.apps.FilePicker.implementation;
      await ensureFolder(folder);
      const floors = [], ready = [], loose = d.looseItems ? (() => { stairWords(); d.floors.forEach((_, i) => { const opt = floorOptions(d, i); ready.push({ opt, m: buildMap(opt) }); });
        const all = ready.map(q => looseOf(q.m, q.opt)), got = pickLoose(all, mainIndex(d)), n = all.flat().length; if (n > got.flat().length) ui.notifications.info(t('LooseLeft', { n: got.flat().length, all: n })); return got; })() : [], pics = new Map();
      for (let i = 0; i < d.floors.length; i++) {
        target.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> ${t('Drawing', { i: i + 1, n: d.floors.length })}`;
        await new Promise(r => setTimeout(r, 20));      // anna napin päivittyä ennen raskasta piirtoa
        stairWords(); const { opt, m } = ready[i] ?? (() => { const opt = floorOptions(d, i); return { opt, m: buildMap(opt) }; })(); liftLoose(m, loose[i] ?? []); const cv = render(m, opt, P); liftLoose(m, []);
        // Häviötön WebP (laatu 1): samat pikselit kuin PNG, noin kolmannes koosta. Jos selain ei osaa WebP:tä, tulee PNG.
        const blob = await new Promise((res, rej) => cv.toBlob(b => b ? res(b) : rej(new Error(t('PngFailed'))), 'image/webp', 1));
        const ext = blob.type === 'image/webp' ? 'webp' : 'png';
        const base = `${exportFileName(opt, P)}${d.floors.length > 1 ? `-k${i + 1}` : ''}`, fileName = `${base}-${await contentMark(blob)}.${ext}`;
        const res = await FP.upload('data', folder, new File([blob], fileName, { type: blob.type }), {}, { notify: false });
        if (!res || res.status === 'error') throw new Error(res?.message ?? t('SaveFailed'));
        // Kylän talojen katot omiksi kuvikseen (Foundryn kattotiilet)
        const roofs = [];
        if (m.houses && d.roofs !== false) for (let k = 0; k < m.houses.length; k++) {
          if (m.houses[k].noRoof) continue;   // raunio: katto sortunut
          const rc = renderRoof(m.houses[k], P, opt.seed * 31 + k, m.openings, colorModeOf(d) === 'simple' ? (['harbor', 'city', 'mansion', 'castle', 'inn'].includes(opt.type) ? '#d6a184' : '#e3c78c') : null, colorModeOf(d) === 'advanced' ? (['harbor', 'city', 'mansion', 'castle', 'inn'].includes(opt.type) ? 'tile' : 'thatch') : null, snowy(m)), rb = await new Promise(r => rc.toBlob(r, 'image/webp', 1));
          const rn = `${base}-katto-${k + 1}-${await contentMark(rb)}.${rb.type === 'image/webp' ? 'webp' : 'png'}`;
          const rr = await FP.upload('data', folder, new File([rb], rn, { type: rb.type }), {}, { notify: false });
          if (!rr || rr.status === 'error') throw new Error(rr?.message ?? t('SaveFailed'));
          roofs.push({ ...roofRect(m.houses[k]), src: rr.path ?? `${folder}/${rn}` });
        }
        // Irralliset kalusteet: jokaisesta erilaisesta esineestä yksi kuva
        const items = []; for (const q of loose[i] ?? []) {
          if (!pics.has(q.img)) { if (!pics.size) await ensureFolder(`${folder}/furniture`);
            const fc = renderLoose(q, P, opt), fb = await new Promise((ok, no) => fc.toBlob(b => b ? ok(b) : no(new Error(t('PngFailed'))), 'image/webp', 1)), fn = `${q.img}-${P}-${await contentMark(fb)}.${fb.type === 'image/webp' ? 'webp' : 'png'}`;
            const fr = await FP.upload('data', `${folder}/furniture`, new File([fb], fn, { type: fb.type }), {}, { notify: false }); if (!fr || fr.status === 'error') throw new Error(fr?.message ?? t('SaveFailed'));
            pics.set(q.img, fr.path ?? `${folder}/furniture/${fn}`); }
          items.push({ ...q, src: pics.get(q.img) });
        }
        floors.push({ m, opt, src: res.path ?? `${folder}/${fileName}`, roofs, loose: items });
      }
      return floors;
    }
  }
}

// Tulostettava kerros: kartta ilman kehystä ja otsikkoa, arkkien jako ja kuvan piirto (S = pikseliä ruutua kohden)
function printFloor(d, i, q) {
  const area = d.floors[i].type === 'area', o = floorOptions({ ...d, frame: false, ...(area ? {} : { numbers: q.numbers, furniture: q.furniture, grid: q.grid }), ...(q.ink ? { colors: 'off' } : {}) }, i), m = buildMap(o);
  if (!area && !q.secrets) hideSecrets(m); stairWords();
  return { m, plan: sheetPlan(usedCells(m), m.cols, m.rows, q), paint: S => render(m, o, S) };
}
// Tarkkuus: 200 pistettä tuumalle, mutta enintään noin 45 miljoonaa pikseliä koko kartalle, jotta selaimen muisti riittää
const printPixels = (m, mm) => Math.max(10, Math.floor(Math.min(mm / 25.4 * 200, Math.sqrt(45e6 / (m.cols * m.rows)), 200)));

// Pelaajien kartan kuva kerroksesta i; side = pisimmän sivun enimmäispituus pikseleinä
function playerImage(d, i, q, side) {
  const area = d.floors[i].type === 'area', old = q.look === 'parchment', o = floorOptions({ ...d, ...(area ? {} : { numbers: q.numbers, furniture: q.furniture, colors: old ? 'off' : d.colors }) }, i);
  const m = buildMap(o); if (area) hidePlaces(m.area, q.known); else if (!q.secrets) hideSecrets(m);
  stairWords(); const cv = render(m, o, Math.max(10, Math.min(70, Math.floor(side / (Math.max(m.cols, m.rows) * (old || q.torn ? 1.07 : 1))))));
  return old || q.torn ? parchment(cv, { seed: o.seed, colour: area || !old, torn: q.torn, corner: q.corner, plain: !old }) : cv;
}

// Paikan journalsivu muistaa oman scenensä. Poistettu sivu ei saa kaataa scenen luontia.
export async function linkPlace(uuid, scene) {
  try { const page = await fromUuid(uuid); if (page) await page.setFlag(MODULE_ID, 'placeScene', scene.id); } catch (e) { console.warn('Stonequill: paikan sivua ei voitu linkittää', e); }
}

// Luo kansiopolun osa kerrallaan, jos sitä ei vielä ole.
// Huoneiden muistiinpanot: journal, jossa on sivu jokaiselle huonenumerolle, ja karttamerkinnät numeroiden viereen.
// Journalin oletusoikeus on "ei mitään", joten merkinnät ja sivut näkyvät vain pelinjohtajalle.
// Päivityksessä kerros, jonka huonenumerot ovat samoissa kohdissa samoilla nimillä, säilyttää merkintänsä ja sivunsa.
// Muuttuneen kerroksen tyhjät sivut poistetaan; sivut, joihin on kirjoitettu, jäävät journaliin "(vanha)"-nimellä.
// Sivulla on valmis kuvaus (tallessa myös sivun flagissa "auto"), viiva ja pelinjohtajan omat tekstit. Kuvaus uusitaan
// päivityksessä vain, jos sitä ei ole muokattu; viivan alla oleva teksti säilyy aina.
const autoOf = p => p.flags?.[MODULE_ID]?.auto ?? '';
const hasText = p => ownText(p.text?.content ?? '', autoOf(p)) !== '' || !!p.flags?.[MODULE_ID]?.placeScene;   // paikan oma scene on säilyttämisen arvoinen
const MARK_ICONS = { trap: 'trap', treasure: 'chest', party: 'wingfoot', leader: 'sword', guard: 'shield', folk: 'mystery-man', beasts: 'pawprint', undead: 'skull', prisoner: 'padlock' };
export async function syncRoomNotes(scene, data, floors, P, design) {
  const multi = floors.length > 1, off = 0.42 * P, specs = [], overviews = [], marks = [];
  floors.forEach((f, i) => {
    // Ansat ja aarteet tarvitsevat yleiskuvan, vaikka huonekuvaukset olisivat pois päältä
    const full = design && design.descriptions !== false;
    const desc = full || (design && (f.m.hidden || f.m.start)) ? describeFloor(f.m, f.opt, design, i, t, j => data.levels[j]?.name || t('FloorN', { n: j + 1 })) : null;
    const L = data.levels[i], floorName = L?.name || t('FloorN', { n: i + 1 });
    if (desc) for (const q of desc.marks) marks.push({ ...q, level: L._id, elevation: L.elevation?.bottom ?? 0 });
    if (desc) overviews.push({ i, level: L._id, auto: desc.overview, name: multi ? `${floorName} – ${t('Desc.overview')}` : t('Desc.overview') });
    (f.m.labels ?? []).forEach((l, k) => { if (!l.text) return;
      // Huonetyyppi sivun nimeen: "12 – Varasto"
      const nm = l.kind ? t('RoomTitle', { n: l.text, kind: t(`RoomKind.${l.kind}`) }) : l.text;
      specs.push({
      i, level: L._id, place: l.place?.key, base: multi ? `${floorName} ${l.text}` : l.text, auto: full ? desc.rooms[k] : '', elevation: L.elevation?.bottom ?? 0, name: multi ? `${floorName} ${nm}` : nm,
      x: Math.round(l.x * P + off), y: Math.round(l.y * P - off),   // kuvake numeron oikealle yläpuolelle
      });
    });
  });
  // Sama huone: sama paikka ja numero. Huonetyyppi nimen perässä saa vaihtua (asukkaat).
  const sameRoom = (n, s) => { const nm = n.flags[MODULE_ID].room; return n.x === s.x && n.y === s.y && ((s.place && (n.flags[MODULE_ID].place ?? s.place) === s.place) || nm === s.base || nm.startsWith(`${s.base} – `)); };
  let entry = game.journal.get(scene.getFlag(MODULE_ID, 'journal'));
  const oldNotes = scene.notes.filter(n => n.flags?.[MODULE_ID]?.room !== undefined);
  const keep = new Set();
  data.levels.forEach((L, i) => {
    const mine = specs.filter(s => s.i === i), old = oldNotes.filter(n => n.levels.has(L._id));
    if (entry && mine.length && old.length === mine.length && mine.every(s => old.some(n =>
      sameRoom(n, s) && n.entryId === entry.id && entry.pages.get(n.pageId)))) keep.add(L._id);
  });
  const drop = oldNotes.filter(n => !n.levels.some(id => keep.has(id)));
  let renamed = 0;
  const oldOver = new Map();
  if (entry) {
    const del = [], upd = [], moved = [];
    // Kuvaus vaihtuu sivulla, jota ei poisteta (sama huone tai kerroksen yleiskuva)
    const refresh = (p, s) => {
      const content = refreshContent(p.text?.content ?? '', autoOf(p), s.auto);
      if (content !== null && (s.auto !== autoOf(p) || s.name !== p.name)) upd.push({ _id: p.id, name: s.name, text: { content }, flags: { [MODULE_ID]: { auto: s.auto, ...(s.place ? { place: s.place } : {}) } } });
    };
    for (const n of oldNotes) {
      if (!n.levels.some(id => keep.has(id))) continue;
      const s = specs.find(q => n.levels.has(q.level) && sameRoom(n, q)), p = entry.pages.get(n.pageId); if (!s || !p) continue;
      const was = n.flags[MODULE_ID].room;
      if (was !== s.name) { moved.push({ _id: n.id, flags: { [MODULE_ID]: { room: s.name, ...(s.place ? { place: s.place } : {}) } } }); }
      const name = p.name === was ? s.name : p.name, n0 = upd.length;
      if (s.auto) refresh(p, { ...s, name });
      if (upd.length === n0 && name !== p.name) upd.push({ _id: p.id, name });
    }
    const levels = new Set(data.levels.map(L => L._id));
    for (const p of entry.pages) {
      const lv = p.flags?.[MODULE_ID]?.overview; if (!lv) continue;
      const s = overviews.find(o => o.level === lv);
      if (s) { oldOver.set(lv, p); refresh(p, s); }
      else if (!levels.has(lv)) {
        if (hasText(p)) { upd.push({ _id: p.id, name: t('OldPage', { name: p.name }), flags: { [MODULE_ID]: { overview: null } } }); renamed++; } else del.push(p.id);
      }
    }
    for (const n of drop) {
      const p = n.entryId === entry.id && entry.pages.get(n.pageId); if (!p) continue;
      if (hasText(p)) { upd.push({ _id: p.id, name: t('OldPage', { name: p.name }) }); renamed++; } else del.push(p.id);
    }
    if (moved.length) await scene.updateEmbeddedDocuments('Note', moved);
    if (del.length) await entry.deleteEmbeddedDocuments('JournalEntryPage', del);
    if (upd.length) await entry.updateEmbeddedDocuments('JournalEntryPage', upd);
  }
  if (drop.length) await scene.deleteEmbeddedDocuments('Note', drop.map(n => n.id));
  // Kerroksen yleiskuva ennen sen huoneita
  const fresh = floors.flatMap((_, i) => [...overviews.filter(o => o.i === i && !oldOver.has(o.level)).map(o => ({ ...o, overview: true })), ...specs.filter(s => s.i === i && !keep.has(s.level))]);
  // Ansojen ja aarteiden merkit tehdään joka kerta uudelleen; ne avaavat kerroksen yleiskuvan.
  // Merkillä on aina journal: ilman sitä Foundry näyttäisi sen myös pelaajille.
  const overPage = new Map([...oldOver].map(([lv, p]) => [lv, p.id]));
  const placeMarks = async () => {
    const old = scene.notes.filter(n => n.flags?.[MODULE_ID]?.hidden).map(n => n.id);
    if (old.length) await scene.deleteEmbeddedDocuments('Note', old);
    const add = marks.filter(q => entry && overPage.has(q.level));
    if (add.length) await scene.createEmbeddedDocuments('Note', add.map(q => ({
      entryId: entry.id, pageId: overPage.get(q.level), x: Math.round(q.x * P), y: Math.round(q.y * P), elevation: q.elevation, levels: [q.level],
      texture: { src: `icons/svg/${MARK_ICONS[q.kind === 'folk' && MARK_ICONS[q.who] ? q.who : q.kind]}.svg` }, iconSize: Math.max(32, Math.round(P * 0.4)),
      text: q.text, fontSize: 24, flags: { [MODULE_ID]: { hidden: q.kind } },
    })));
  };
  if (!fresh.length) { await placeMarks(); return { renamed, kept: keep.size }; }
  const sort0 = entry ? Math.max(0, ...entry.pages.map(p => p.sort)) : 0;
  const pages = fresh.map((s, k) => ({ name: s.name, type: 'text', sort: sort0 + (k + 1) * 100,
    title: { show: true, level: 2 }, text: { content: pageContent(s.auto), format: 1 },
    flags: { [MODULE_ID]: { auto: s.auto, ...(s.overview ? { overview: s.level } : {}), ...(s.place ? { place: s.place } : {}) } } }));
  let made;
  if (entry) made = await entry.createEmbeddedDocuments('JournalEntryPage', pages);
  else {
    entry = await JournalEntry.create({ name: scene.name, pages, flags: { [MODULE_ID]: { scene: scene.id } } });
    made = entry.pages.contents.sort((a, b) => a.sort - b.sort);
    await scene.setFlag(MODULE_ID, 'journal', entry.id);
  }
  fresh.forEach((s, k) => { if (s.overview) overPage.set(s.level, made[k].id); });
  await placeMarks();
  const pins = fresh.map((s, k) => ({ ...s, page: made[k].id })).filter(s => !s.overview);
  if (pins.length) await scene.createEmbeddedDocuments('Note', pins.map(s => ({
    entryId: entry.id, pageId: s.page, x: s.x, y: s.y, elevation: s.elevation, levels: [s.level],
    texture: { src: 'icons/svg/book.svg' }, iconSize: Math.max(32, Math.round(P * 0.36)),
    text: '', fontSize: 24, flags: { [MODULE_ID]: { room: s.name, ...(s.place ? { place: s.place } : {}) } },
  })));
  return { renamed, kept: keep.size };
}
export const createRoomNotes = syncRoomNotes;

function sceneData(floors, d, P, levelIds = []) {
  return foundryScene(floors, d, P, {
    sceneDefault: seed => t('SceneDefault', { seed }), stairs: t('RegionStairs'), changeLevel: t('BehaviorChangeLevel'),
    water: t('RegionWater'), waterBehavior: t('BehaviorWater'), dark: t('RegionTomb'), ice: t('RegionIce'), iceBehavior: t('BehaviorIce'), item: k => t(`Desc.Furn.${k}`).split('|')[0], cover: k => t(`CoverName.${k}`), lead: t('RegionLead'), leadBehavior: t('BehaviorLead'), rough: k => t(`RoughKind.${k}`), dry: t('RegionDry'),
  }, levelIds);
}

// Korvaa Stonequillin tekemät osat uusilla. Vanhoissa (versio < 3) sceneissä osia ei ole merkitty,
// joten niistä poistetaan kaikki seinät, portaiden ja veden alueet sekä Stonequillin väriset valot.
const OLD_LIGHT_COLORS = new Set(['#ffa04a', '#ffc46a', '#ff8a30', '#ffb060']);
export async function replaceSceneContent(scene, data) {
  const fl = scene.flags?.[MODULE_ID] ?? {}, legacy = (fl.version ?? 0) < 3, gen = doc => !!doc.flags?.[MODULE_ID]?.gen;
  const del = {
    Wall: scene.walls.filter(w => legacy || gen(w)),
    Region: scene.regions.filter(r => gen(r) || (legacy && r.behaviors.some(b => ['changeLevel', 'modifyMovementCost'].includes(b.type)))),
    AmbientLight: scene.lights.filter(l => gen(l) || (legacy && OLD_LIGHT_COLORS.has(String(l.config.color?.css ?? l.config.color ?? '')))),
    Tile: scene.tiles.filter(x => x.flags?.[MODULE_ID]?.roof || x.flags?.[MODULE_ID]?.loose),
  };
  data = keepLoose(scene, data);   // pelissä siirretyt kalusteet pysyvät paikoillaan
  for (const [type, docs] of Object.entries(del)) if (docs.length) await scene.deleteEmbeddedDocuments(type, docs.map(x => x.id));
  // Tasot: päivitä olemassa olevat, luo uudet, siirrä poistuvien tasojen tokenit aloitustasolle ja poista tasot
  const have = new Set(scene.levels.map(l => l.id)), want = new Set(data.levels.map(l => l._id));
  const add = data.levels.filter(l => !have.has(l._id)), upd = data.levels.filter(l => have.has(l._id));
  if (add.length) await scene.createEmbeddedDocuments('Level', add, { keepId: true });
  if (upd.length) await scene.updateEmbeddedDocuments('Level', upd);
  await scene.update({
    width: data.width, height: data.height, padding: data.padding, grid: data.grid, tokenVision: data.tokenVision,
    // Itse Foundryssa valittu sää säilyy, jos kartalle ei ole valittu säätä Stonequillissa
    ...(data.weather || (fl.design?.weather ?? 'clear') !== 'clear' ? { weather: data.weather ?? '' } : {}),
    environment: data.environment, initialLevel: data.initialLevel, flags: { [MODULE_ID]: { loose: [], clutter: [], ...data.flags[MODULE_ID] } },
  });
  const gone = scene.levels.filter(l => !want.has(l.id)).map(l => l.id);
  const moved = scene.tokens.filter(tk => gone.includes(tk.level)).map(tk => ({ _id: tk.id, level: data.initialLevel }));
  if (moved.length) await scene.updateEmbeddedDocuments('Token', moved);
  if (gone.length) await scene.deleteEmbeddedDocuments('Level', gone);
  await canvasSettled(scene);   // kuvan vaihto piirtää kartan uudelleen; alueet lisätään vasta sen jälkeen
  for (const [type, key] of [['Wall', 'walls'], ['Region', 'regions'], ['AmbientLight', 'lights'], ['Tile', 'tiles']])
    if (data[key]?.length) await scene.createEmbeddedDocuments(type, data[key]);
}

// Odottaa, että katseltavan scenen käynnissä olevat ja jonossa olevat piirrot ovat valmiit (enintään limit ms).
export async function canvasSettled(scene, { step = 60, calm = 4, limit = 60000 } = {}) {
  if (globalThis.canvas?.scene?.id !== scene.id) return;
  for (let t = 0, still = 0; t < limit && still < calm; t += step) { await new Promise(r => setTimeout(r, step)); still = canvas.loading ? 0 : still + 1; }
}
// Jos kartta piirretään uudelleen kesken alueen piirtymisen, Foundry jättää alueen korostuksen kartalle valkoisena laikkuna
// sivun lataukseen asti. Poistetaan korostukset, joiden aluetta ei enää ole piirrettynä.
export function clearStrayRegions(layer = globalThis.canvas?.regions) {
  let n = 0;
  for (const mesh of [...(layer?._highlights?.children ?? [])]) {
    const r = mesh.region; if (!r || r.isPreview) continue;
    if (r.destroyed || (r.document?._object && r.document._object !== r)) { mesh.destroy({ children: true }); n++; }
  }
  return n;
}

// Kuvan sisällöstä laskettu tunnus tiedostonimeen. Samalla nimellä tallennettu uusi kuva näkyisi vanhana
// (Foundry ja selain muistavat kuvat nimen mukaan) ja vaihtuisi myös muihin sceneihin, jotka käyttävät samaa tiedostoa.
export async function contentMark(blob) {
  const b = new Uint8Array(await blob.arrayBuffer()); let h = 0x811c9dc5, k = 0x9e3779b9;
  for (let i = 0; i < b.length; i++) { h = Math.imul(h ^ b[i], 0x01000193); k = Math.imul(k ^ b[i], 0x85ebca6b) ^ (k >>> 15); }
  return ((h >>> 0).toString(36) + (k >>> 0).toString(36)).slice(0, 12);
}

function imageFolder() {
  const f = (game.settings.get(MODULE_ID, 'imageFolder') || '').trim().replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  return f || `worlds/${game.world.id}/stonequill`;
}
async function ensureFolder(path) {
  const FP = foundry.applications.apps.FilePicker.implementation;
  try { await FP.browse('data', path); return; } catch { /* ei ole vielä */ }
  let cur = '';
  for (const part of path.split('/')) {
    cur = cur ? `${cur}/${part}` : part;
    try { await FP.browse('data', cur); } catch { await FP.createDirectory('data', cur); }
  }
}
