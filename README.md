# Stonequill

A [Foundry Virtual Tabletop](https://foundryvtt.com) module that generates maps in an old-school ink style, with optional colours, and turns them into ready-to-play scenes: walls, doors, secret doors, windows, stairs between levels, water, lights and roofs are all set up for you. It draws whole regions too, and every place on a region map can open as its own map.

![An area map with mountains, forests, a great river, towns, roads and a coast with islands](docs/area.jpg)

| | |
|---|---|
| ![A castle in winter with wall towers, a great hall and markers for the inhabitants](docs/castle-winter.jpg) | ![A walled city on a river, with a market square, a tavern and a merchant house](docs/city.jpg) |
| ![The right-click menu of a scene, with Open in Stonequill and Event](docs/scene-menu.jpg) | ![An area map of an archipelago with ports and sea routes](docs/area-islands.jpg) |
| ![An autumn forest with spider webs between the trees, a ruined tower and a campfire](docs/encounter-spiders.jpg) | ![A city river with an island, jetties and boats](docs/city-river.jpg) |
| ![A desert pass with two ruins, a campfire, palms and boulders](docs/encounter-desert.jpg) | ![A caravan on a forest road by a bridge, with two ruined towers](docs/encounter-caravan.jpg) |
| ![A harbour with moored ships, piers, warehouses and a tavern](docs/harbor.jpg) | ![A village with a tavern, a watermill, houses and fields](docs/village-mill.jpg) |
| ![A fortress with octagonal wall towers and a round keep](docs/fortress.jpg) | ![A dungeon with numbered rooms and furniture](docs/dungeon-colour.jpg) |
| ![Cave and built halls with an underground river and bridges](docs/cave-halls.jpg) | ![Halls around a pillared central chamber next to a cave lake, in black-and-white solid style](docs/halls-lake.jpg) |
| ![Caves and halls in black-and-white solid style](docs/cave-halls-ink.jpg) | ![A dungeon in black-and-white stipple style](docs/dungeon-ink.jpg) |

## Features

- **19 map types:**
  - underground: dungeon, cave, mixed (cave + halls), mine, sewers and barrow
  - buildings: tower, fortress, castle, temple, mansion, roadside inn and ship
  - settlements: village, harbour, city and camp
  - outdoors: encounter site and area map
- **Area maps:** mountains, hills, forests, marshes, rivers, coasts and islands with towns, roads, bridges and invented names you can change. Each place has a journal page that can open its own map, with the river, sea and terrain on the right side.
- **Inhabitants:** ordinary folk, orcs, bandits, a cult, soldiers, undead or beasts. They change what the rooms are used for and are placed in the scene as movable tokens with drawn pictures.
- **Time of day, seasons and terrain:** day, evening or night sets the light and where people are; outdoor maps can be green, marsh, mountain or desert, in any season, with rain, fog, snow or other weather from Foundry's own effects.
- **Difficult terrain and cover indoors:** rubble, mud, shallow water, bones, fungus, webs or litter that slow movement, and boulders, fallen pillars, crates and overturned tables you can see over. Doorways and a way through stay clear.
- **Journal for the GM:** a description for every numbered room, an overview of each floor, and optional traps, locked doors and treasure that the players do not see.
- **Printing:** a PDF on A4, A3 or Letter sheets with squares the right size for miniatures, or the whole map on one sheet.
- **Player maps:** a picture to hand to the players, without numbers, secret rooms or unknown places, on old parchment if you like.
- **Multi-level scenes:** up to seven floors in total, above and below the main floor. Stairs line up between floors and become Foundry v14 levels with *Change Level* regions.
- **Complete Foundry geometry:**
  - walls, doors, secret doors, windows and iron grates you can see through
  - low rails that block movement but not sight
  - water and difficult terrain that slow movement
  - lights from torches, lanterns, candles, windows and fires, which the GM and nearby players can light and put out with a button
  - roofs that hide building interiors until a token goes inside
  - tree trunks that block movement, sight and light, while the foliage does not
- **Events on a finished scene:** fire, smoke, flood, collapse, a wall breach, a floor that gives way or magical darkness. They grow stage by stage and can be undone.
- **Loose furniture:** tables, chests, barrels, beds and shelves as separate tiles that the GM can move during play. Cover and the ferry raft are movable too.
- **Styles:** stipple, hatch, solid and grey ink, with no colours, simple colours or advanced colours (materials, water depth, shadows and warm light glows).
- **Many options, each with a *Random* choice.** Examples:
  - tower, keep and wall shapes
  - rivers, streams, moats and sea caves
  - tavern variants and temple layouts
  - worn, besieged or ruined condition
  - encounter sites such as an ambush at a bridge, a mountain pass, a caravan, a shipwreck, a spider wood or a river ferry with a working raft, and starting situations such as an ambush or a chase
  - straight or winding city streets, houses in rows or haphazardly placed, a temple and a castle
- Room numbers, letter codes with a legend, and furniture.
- **Editor with a live preview:**
  - zoom and pan
  - a seed for the whole map and one for each floor
  - click a room to reroll only that room or pick its purpose
  - draw your own floor plan for dungeons and caves
  - move, turn, add and delete furniture and stairs, move cover and terrain patches, and edit doors
  - map codes for sharing a map with another Stonequill user
  - *Reset to defaults*
  - *Open in Stonequill* to edit and update a scene you made earlier
- English and Finnish translations.

## Installation

In Foundry, go to **Add-on Modules → Install Module** and paste this manifest URL:

```
https://github.com/Rohirm/stonequill/releases/latest/download/module.json
```

Then enable the module in your world under **Manage Modules**.

## Usage

1. As the GM, open the **Scenes** tab and click the **Stonequill** button at the top.
2. Choose the map type, size and style. Add floors above or below the main floor, and adjust each floor's options.
3. Roll new seeds until you like the map. To change a single room, click it in the preview and choose **Reroll room**.
4. Click **Create scene**.

To change a scene later, right-click it in the Scenes tab and choose **Open in Stonequill**, then **Update scene**. To start a fire, a flood or another event, right-click the scene and choose **Event…**.

Map images are saved to `worlds/<world>/stonequill` by default. You can change the folder in the module settings.

## Compatibility

Foundry VTT v14.

## Macro API

```js
game.modules.get("stonequill").api.open();       // open the Stonequill editor
game.modules.get("stonequill").api.generator;    // the map generator functions
```

Difficult terrain and cover indoors, and special terrain on encounter maps, are stored on the scene for other modules, with their type and squares (column, row) on each level:

```js
canvas.scene.getFlag("stonequill", "clutter");
// [{ level: "<level id>",
//    difficult: [{ kind: "rubble", cells: [[12, 8], [13, 8]] }],   // rubble, mud, shallows, bones, fungus, webs, litter, slush
//    cover:     [{ kind: "boulder", cells: [[15, 9]] }] }]         // boulder, pillar, crates, table
```

With loose furniture on, each piece of cover is also a tile the GM can move. Its current place is that of the tile with `flags.stonequill.loose.block`; its walls carry the same key in `flags.stonequill.cover`.

## Suomeksi

Stonequill tekee Foundryyn karttoja vanhan ajan mustetyylillä, halutessasi värillisinä, ja luo niistä valmiin scenen: seinät, ovet, salaovet, ikkunat, portaat kerrosten välillä, vesialueet, valot ja katot. Karttatyyppejä on 19, luolastosta, kaivoksesta ja tornista kylään, kaupunkiin, laivaan, kohtaamispaikkaan ja kokonaiseen aluekarttaan, jonka paikoista voi avata omat kartat. Paikoille saa asukkaat tokeneineen, huonekuvaukset journaliin ja pelaajille annettavan kartan. Valmiiseen sceneen voi kesken pelin tehdä tulipalon, tulvan, sortuman, maagisen pimeyden tai muun tapahtuman, ja pelinjohtaja voi siirtää kalusteita ja suojia. Kartan voi myös tulostaa PDF:nä miniatyyreille sopivassa koossa. Avaa editori Scenes-välilehden Stonequill-napista. Moduulissa on suomenkielinen käännös.

## License

[MIT](LICENSE)
