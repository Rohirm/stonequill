# Stonequill

A [Foundry Virtual Tabletop](https://foundryvtt.com) module that generates maps in an old-school ink style, with optional colours, and turns them into ready-to-play scenes: walls, doors, secret doors, windows, stairs between levels, water, lights and roofs are all set up for you.

![A walled city on a river, with a market square, a tavern and a merchant house](docs/city.jpg)

| | |
|---|---|
| ![A harbour with moored ships, piers, warehouses and a tavern](docs/harbor.jpg) | ![A village with a tavern, a watermill, houses and fields](docs/village-mill.jpg) |
| ![A fortress with octagonal wall towers and a round keep](docs/fortress.jpg) | ![A dungeon with numbered rooms and furniture](docs/dungeon-colour.jpg) |
| ![Cave and built halls with an underground river and bridges](docs/cave-halls.jpg) | ![Halls around a pillared central chamber next to a cave lake, in black-and-white solid style](docs/halls-lake.jpg) |
| ![Caves and halls in black-and-white solid style](docs/cave-halls-ink.jpg) | ![A dungeon in black-and-white stipple style](docs/dungeon-ink.jpg) |

## Features

- **14 map types:** dungeon, cave, mixed (cave + halls), tower, fortress, castle, temple, village, harbour, city, mansion, camp, ship and forest encounter site.
- **Multi-level scenes:** up to seven floors above and below the main floor. Stairs line up between floors and become Foundry v14 levels with *Change Level* regions.
- **Complete Foundry geometry:**
  - walls, doors, secret doors and windows
  - low rails that block movement but not sight
  - water regions with slow movement
  - lights from torches, lanterns and fires
  - roofs that hide building interiors until a token goes inside
  - tree trunks that block movement, sight and light, while the foliage does not
- **Styles:** stipple, hatch, solid and grey ink, with no colours, simple colours or advanced colours (materials, water depth, shadows and warm light glows).
- **Many options, each with a *Random* choice.** Examples:
  - tower, keep and wall shapes
  - rivers, streams, moats and sea caves
  - tavern variants and temple layouts
  - worn or ruined condition
  - the contents of an encounter site: forest, road, water, ruin and campsite
- Room numbers, letter codes with a legend, and furniture.
- **Editor with a live preview:**
  - a seed for the whole map and one for each floor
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
3. Roll new seeds until you like the map, then click **Create scene**.

To change a scene later, right-click it in the Scenes tab and choose **Open in Stonequill**, then **Update scene**.

Map images are saved to `worlds/<world>/stonequill` by default. You can change the folder in the module settings.

## Compatibility

Foundry VTT v14.

## Macro API

```js
game.modules.get("stonequill").api.open();       // open the Stonequill editor
game.modules.get("stonequill").api.generator;    // the map generator functions
```

## Suomeksi

Stonequill tekee Foundryyn karttoja vanhan ajan mustetyylillä, halutessasi värillisinä, ja luo niistä valmiin scenen: seinät, ovet, salaovet, ikkunat, portaat kerrosten välillä, vesialueet, valot ja katot. Karttatyyppejä on 14, luolastosta ja tornista kylään, kaupunkiin, laivaan ja metsäiseen kohtaamispaikkaan. Avaa editori Scenes-välilehden Stonequill-napista. Moduulissa on suomenkielinen käännös.

## License

[MIT](LICENSE)
