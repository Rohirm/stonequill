// Stonequill – Foundry-integraatio: asetukset, sivupalkin nappi ja API.
import { StonequillApp } from './app.mjs';
import * as generator from './generator.mjs';

export const MODULE_ID = 'stonequill';

Hooks.once('init', () => {
  game.settings.register(MODULE_ID, 'imageFolder', {
    name: 'STONEQUILL.SettingFolder',
    hint: 'STONEQUILL.SettingFolderHint',
    scope: 'world', config: true, type: String, default: '',
  });
  // Viimeksi käytetyt asetukset, jotta ikkuna aukeaa samoilla arvoilla.
  game.settings.register(MODULE_ID, 'lastOptions', { scope: 'client', config: false, type: Object, default: {} });

  game.modules.get(MODULE_ID).api = { open: () => StonequillApp.open(), generator };
});

// Stonequillin katot eivät häivy hiiren alla pelaajilla: seinät eivät katon alla estä näkyvyyttä,
// joten häivytys paljastaisi talojen sisätilat. Pelinjohtaja voi edelleen kurkistaa hiirellä.
Hooks.on('refreshTile', tile => {
  if (game.user.isGM || !tile.mesh) return;
  // Merkintä tai (vanhemmissa sceneissä) Stonequillin kattokuvan nimi
  const roof = tile.document.flags?.[MODULE_ID]?.roof || /-katto-\d+\.\w+$/.test(tile.document.texture?.src ?? '');
  if (!roof) return;
  tile.mesh.hoverFade = false;
});

// Scenes-välilehden valikko: "Avaa Stonequillissa" Stonequillin tekemille sceneille.
Hooks.on('getSceneContextOptions', (app, options) => {
  const sceneOf = li => game.scenes.get(li.closest('[data-entry-id]')?.dataset.entryId);
  options.push({
    label: 'STONEQUILL.OpenInStonequill', icon: 'fa-solid fa-feather-pointed',
    visible: li => game.user.isGM && !!sceneOf(li)?.flags?.[MODULE_ID]?.design,
    onClick: (event, li) => StonequillApp.open(sceneOf(li)),
  });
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
