import { stackTests } from './walk.mjs';

stackTests([
  ...['twin', 'oval', 'tri'].map(keepShape => [`fortress with a ${keepShape} keep`, [{ type: 'fortress', keepShape }]]),
  ...['twin', 'oval', 'tri'].map(towerShape => [`${towerShape} tower`, [{ type: 'tower', towerShape }]]),
  ['fortress over dungeon', [{ type: 'fortress' }, { type: 'dungeon' }]],
  ['tower over cave', [{ type: 'tower' }, { type: 'cave' }]],
  ['temple over dungeon', [{ type: 'temple' }, { type: 'dungeon' }]],
  ['camp over cave', [{ type: 'camp' }, { type: 'cave' }]],
  ['castle over dungeon', [{ type: 'castle' }, { type: 'dungeon' }]],
  ['city over cellar over sewer', [{ type: 'city' }, { type: 'city', part: 'cellar' }, { type: 'sewer' }]],
  ['city over sewer', [{ type: 'city' }, { type: 'sewer' }]],
  ...['grid', 'main', 'cistern'].map(sewerShape => [`${sewerShape} sewer over dungeon`, [{ type: 'sewer', sewerShape }, { type: 'dungeon' }], { stairsPerLink: 3 }]),
  ...['drift', 'pillars', 'shaft'].map(mineShape => [`${mineShape} mine over mine and cave`, [{ type: 'mine', mineShape }, { type: 'mine' }, { type: 'cave' }], { stairsPerLink: 2 }]),
  ['barrow over barrow', [{ type: 'barrow' }, { type: 'barrow' }]],
]);
