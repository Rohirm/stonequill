// Stonequill – Foundry-integraatio: asetukset, sivupalkin nappi ja API.
import { StonequillApp, clearStrayRegions } from './app.mjs';
import * as generator from './generator.mjs';
import { registerFlames } from './flames.mjs';
import { registerLoose } from './loose.mjs';
import { registerDark } from './events.mjs';
import { registerRafts } from './raft.mjs';

export const MODULE_ID = 'stonequill';

Hooks.once('init', () => {
  game.settings.register(MODULE_ID, 'imageFolder', {
    name: 'STONEQUILL.SettingFolder',
    hint: 'STONEQUILL.SettingFolderHint',
    scope: 'world', config: true, type: String, default: '',
  });
  registerFlames(); registerLoose(); registerRafts(); registerDark((scene, x, y) => StonequillApp.moveDark(scene, x, y));
  // Viimeksi käytetyt asetukset, jotta ikkuna aukeaa samoilla arvoilla.
  game.settings.register(MODULE_ID, 'lastOptions', { scope: 'client', config: false, type: Object, default: {} });
  // Käyttäjän itse muuttama ikkunan paikka ja koko osuuksina selainikkunasta; tyhjä = mahdollisimman iso
  game.settings.register(MODULE_ID, 'windowSize', { scope: 'client', config: false, type: Object, default: {} });

  game.modules.get(MODULE_ID).api = { open: () => StonequillApp.open(), event: scene => StonequillApp.event(scene), generator };
});

// Stonequillin katot eivät häivy hiiren alla pelaajilla: seinät eivät katon alla estä näkyvyyttä,
// joten häivytys paljastaisi talojen sisätilat. Pelinjohtaja voi edelleen kurkistaa hiirellä.
Hooks.on('refreshTile', tile => {
  if (game.user.isGM || !tile.mesh) return;
  // Merkintä tai (vanhemmissa sceneissä) Stonequillin kattokuvan nimi
  const roof = tile.document.flags?.[MODULE_ID]?.roof || /-katto-\d+(-\w+)?\.\w+$/.test(tile.document.texture?.src ?? '');
  if (!roof) return;
  tile.mesh.hoverFade = false;
});

// Valkoiset laikut pois, jos scene päivitettiin kesken piirron (myös pelaajilta)
Hooks.on('canvasReady', () => { try { clearStrayRegions(); } catch (e) { console.warn('Stonequill: alueiden korostuksia ei voitu siivota', e); } });

// Scenes-välilehden valikko: "Avaa Stonequillissa" Stonequillin tekemille sceneille.
Hooks.on('getSceneContextOptions', (app, options) => {
  const sceneOf = li => game.scenes.get(li.closest('[data-entry-id]')?.dataset.entryId);
  options.push({
    label: 'STONEQUILL.OpenInStonequill', icon: 'fa-solid fa-feather-pointed',
    visible: li => game.user.isGM && !!sceneOf(li)?.flags?.[MODULE_ID]?.design,
    onClick: (event, li) => StonequillApp.open(sceneOf(li)),
  });
  options.push({
    label: 'STONEQUILL.Event.Menu', icon: 'fa-solid fa-fire',
    visible: li => { const d = sceneOf(li)?.flags?.[MODULE_ID]?.design; return game.user.isGM && !!d && d.floors?.[0]?.type !== 'area'; },
    onClick: (event, li) => StonequillApp.event(sceneOf(li)),
  });
});

// Aluekartan paikan journalsivu: painike, joka avaa paikan oman kartan (vain pelinjohtajalle, vain katselutilassa).
Hooks.on('renderJournalEntryPageSheet', (app, element) => {
  if (!game.user.isGM || !app.isView) return;
  const page = app.document; element.querySelector('.stonequill-place')?.remove();
  if (!StonequillApp.areaSceneOf(page)) return;
  const scene = game.scenes.get(page.flags[MODULE_ID].placeScene), box = document.createElement('div'); box.className = 'stonequill-place';
  const add = (icon, label, fn) => { const b = document.createElement('button'); b.type = 'button'; b.innerHTML = `<i class="fa-solid ${icon}" inert></i> ${game.i18n.localize(`STONEQUILL.${label}`)}`; b.addEventListener('click', ev => { ev.preventDefault(); ev.stopPropagation(); fn(); }); box.append(b); };
  if (scene) { add('fa-map', 'PlaceView', () => scene.view()); add('fa-pen-to-square', 'PlaceEdit', () => StonequillApp.open(scene)); }
  else add('fa-feather-pointed', 'PlaceCreate', () => StonequillApp.openPlace(page));
  const head = element.querySelector('.journal-page-header'); if (head) head.after(box); else element.prepend(box);
});

// Nappi Scenes-välilehden yläreunaan (vain pelinjohtajalle).
Hooks.on('renderSceneDirectory', (app, html) => {
  if (!game.user.isGM) return;
  const root = html instanceof HTMLElement ? html : html[0];
  const actions = root?.querySelector('.header-actions');
  if (!actions || actions.querySelector('.stonequill-open')) return;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'stonequill-open';
  btn.innerHTML = '<i class="fa-solid fa-feather-pointed" inert></i> Stonequill';
  btn.addEventListener('click', () => StonequillApp.open());
  actions.append(btn);
});
