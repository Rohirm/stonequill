import { stackTests } from './walk.mjs';

stackTests([
  ...['twin', 'oval', 'tri'].map(keepShape => [`fortress with a ${keepShape} keep`, [{ type: 'fortress', keepShape }]]),
  ...['twin', 'oval', 'tri'].map(towerShape => [`${towerShape} tower`, [{ type: 'tower', towerShape }]]),
  ['fortress over dungeon', [{ type: 'fortress' }, { type: 'dungeon' }]],
  ['tower over cave', [{ type: 'tower' }, { type: 'cave' }]],
  ['temple over dungeon', [{ type: 'temple' }, { type: 'dungeon' }]],
  ['camp over cave', [{ type: 'camp' }, { type: 'cave' }]],
  ['castle over dungeon', [{ type: 'castle' }, { type: 'dungeon' }]],
  ['barrow over barrow', [{ type: 'barrow' }, { type: 'barrow' }]],
]);
