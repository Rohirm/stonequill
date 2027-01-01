# Changelog

## 1.2.0

### New map types

- **Area map:** a whole region with mountains, hills, forests, marshes, rivers, lakes and coasts, settlements, roads, bridges and invented names. Every place has a journal page, and can get its own map that follows the area map: type, river, sea side and terrain.
- **Barrow**, **Sewers**, **Mine** and **Roadside inn**, each with several layouts and floors below or above.
- **Encounter sites** are no longer only forest clearings: ambush at a bridge, ford, mountain pass, stone circle, tent camp, crossroads, caravan, burial mounds and pool, with boulders and bushes for cover and up to three ruins.

### Life in the maps

- **Inhabitants** on every local map type: ordinary folk, orcs, bandits, cult, soldiers, undead, beasts, or abandoned. Set how many there are, and reroll their positions without changing the map.
- **Movable tokens** with drawn pictures, one for each inhabitant. Ordinary folk are visible to the players; others stay hidden until you reveal them.
- **Time of day** (day, evening, night) sets the scene light and where people are. It replaces the *Dark scene* option.
- **Window light, candles and lanterns** in the evening and at night, and new light ranges.
- **Traps, locked doors and treasure**, shown only to the GM.
- **Journal:** a description for every numbered room and an overview of each floor, in English and Finnish. Your own notes are kept when you update the scene.

### Look

- **Seasons and terrain** for outdoor maps: spring, summer, autumn and winter; green land, marsh, mountain and desert.
- **Condition** also works for castle, city, mansion and ship. New: *Besieged* and *Random*, and ruins are now overgrown.
- **Iron grates** you can see through: cell doors, castle and fortress gates, and a few dungeon doors.

### Editor

- **Reroll a single room:** click it in the preview. The rest of the map stays the same.
- **Player map:** a picture for the players without numbers, secret rooms or unknown places, on old parchment if you like.
- **Zoom and pan** in the preview.
- **Map codes** for sharing a map with another Stonequill user.
- Option to leave the title off the map.

### Fixes

- The editor window could not be moved or resized.
- Doors and passages line up with the grid, so tokens can walk into every room.
- Missing stairs in some fortresses and missing ruins on small encounter maps.

### When you update a scene made with an earlier version

- Cell doors and castle and fortress gates become iron grates.
- Some doors in fortresses, castles, camps and harbours may move slightly, and the walls of ruined temples now really collapse.
- Inhabitants are not added unless you choose them.

## 1.1.0

- **Density** now goes from 0 to 5 in quarter steps (21 steps instead of 6).
- **Density 0** makes only the main building: the tavern in villages, harbours and cities, the chief's hut in camps, the keep in fortresses and the main house in mansions. Dungeons get only a few rooms. Between 0 and 1 the number of buildings grows smoothly from one.
- **Mixed (cave + halls):** density now clearly changes both the number of cave chambers and the number of built halls. Saved mixed maps look different when they are regenerated.
- Whole-number densities 1–5 give the same maps as before on all other map types.

## 1.0.0

First release.

- **Map types:** dungeon, cave, mixed (cave + halls), tower, fortress, castle, temple, village, harbour, city, mansion, camp, ship and forest encounter site.
- **Multi-level scenes:** up to seven floors above and below a highlighted main floor, with matching stairs and Foundry v14 levels with Change Level regions.
- **Foundry geometry:** walls, doors, secret doors, windows, low rails, water regions with slow movement, lights, roofs that hide building interiors, and tree trunks that block movement, sight and light.
- **Styles:** stipple, hatch, solid and grey ink styles; optional simple or advanced colours with materials, water depth, shadows and warm light glows.
- **Options per map type**, each with a Random choice: tower, keep and wall shapes; rivers, streams, moats and sea caves; tavern variants; temple layouts; condition (worn or ruined) and more.
- Room numbers, letter codes with a legend, and furniture.
- **Editor:** live preview, per-floor seeds, reset to defaults, and "Open in Stonequill" for existing scenes.
- English and Finnish translations.
- Requires Foundry VTT v14.
