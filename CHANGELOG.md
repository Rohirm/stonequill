# Changelog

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
