# Changelog

## Unreleased

### Faster

- Creating and updating a scene, and making the token library, now save several pictures while the next one is drawn. Very large floors are saved at most two at a time.
- Updating a scene no longer saves the pictures that have not changed. The first update of a scene made earlier saves them all once more.

### Fixed

- The same seed now draws the same village, harbor, city, mansion, inn and ship whatever the browser version. Newer versions drew some of them differently; they look as before again.
- A picture that Foundry failed to store, for example after a lost connection, no longer counts as saved. You get an error instead of a scene or an actor with a missing picture.

## 1.6.1

### New

- **House placement** in villages too: *In rows* along the roads as before, *Haphazard* with houses of many sizes scattered around the village, many of them at an angle, or *Random*. Fields and fenced yards keep their room, and the fences turn with the house.

## 1.6.0

### New

- **House placement** in harbours and cities: *In rows* as before, *Haphazard* with houses of many sizes, many of them at an angle and some built onto each other, like a medieval town, or *Random*. There is always a way to walk to every house. Roofs, doors, windows and furniture follow the slanted walls.
- **Smugglers' route** in the harbour inn's cellar: *Sea cave and pier* as before, *Tunnel only*, *No route* or *Random*.

## 1.5.1

### Fixes

- **Secret doors in rock walls** could be spotted in the map picture: the shadow along the wall stopped at the door, and the wall was not quite even there. From the room, the wall now looks the same as anywhere else in every style, and light no longer passes through a secret door. This covers dungeon, mixed, mine, barrow and sewer maps, and player maps. In towers and other buildings, the wall could be a pixel thicker or thinner at a secret door. That is fixed too. Reported by [ditzer252](https://github.com/ditzer252). Choose **Update scene** once on scenes made earlier.

## 1.5.0

### Difficult terrain and cover indoors

Suggested by [ditzer252](https://github.com/ditzer252) on GitHub. Thank you!

- **Difficult terrain** in dungeons, caves, mines, sewers, ruins and buildings: rubble, mud, shallow water, bones, fungus, webs and litter. Movement there costs double.
- **Cover:** boulders, fallen pillars, crates and overturned tables that block movement but can be seen over.
- Choose none, a few or many, and roll either one again without changing the rest of the map. Doorways and at least one way through stay clear.
- With **Loose furniture** on, the GM can move cover during play, and its walls move with it.
- **For other modules:** the scene stores the type and squares of every area. See *Macro API* in the README.

### Encounters

- **Three new sites:** bog with boardwalks, waterfall with stepping stones and a hidden cave, and a river ferry.
- **Working ferry:** the GM clicks the button beside the raft to cross the river, or drags it to stop anywhere along the rope. Tokens on the raft go along. Needs **Loose furniture**.
- **Special terrain:** patches of rubble, bones, fungus, webs and more, chosen separately from mud and undergrowth.
- **Stairs in the right place:** stairs down start in the cave or the ruin when there is one, and a ruined tower can have an upper floor.

### Magical darkness

- A new choice under **Event…**, built on Foundry's own darkness. Torches and darkvision do not help inside it, and nobody can see in. Closed doors stop it, and the GM can drag it with the lighting tools.

### Print maps

- **Print map (PDF):** A4, A3 or Letter sheets with squares the right size for miniatures, or the whole map fitted to one or a few sheets. Comes with an assembly guide and an ink-saving option.

### Editor

- **Move items and stairs:** besides furniture, you can now move, turn and remove cover and terrain patches, and move, turn, add and remove stairs. Stairs change on both floors at once.
- Map types and special places are in alphabetical order, with the dungeon and cave types first.
- Better drawings for skulls and bones.

### When you update a scene made with an earlier version

- Nothing changes by itself: indoor terrain, cover and special terrain stay off on maps made earlier until you turn them on.
- On an encounter map, the stairs move into the cave or ruin only when you add a floor or roll a new seed.

## 1.4.0

### Events on a finished scene

Right-click a scene and choose **Event…** to change a map in the middle of the game. Every event has three stages and can be undone, which puts the map back as it was. Updating the scene also ends its events.

- **Fire** spreads through doors, lights its surroundings and burns roofs away. It can also be shown as already out.
- **Smoke or gas** fills rooms and blocks the view, then clears to a thin haze.
- **Flood** rises stage by stage, slows movement and puts out fires.
- **Collapse** closes a passage. You are told which rooms are cut off, and tokens are never buried.
- **Wall breach:** a crack you can see through, then a gap to walk through.
- **Floor gives way:** first cracks, then a hole. A token that steps in falls to the floor below.

### Draw your own floor plan

- **Sketch** for dungeons, caves and mixed maps: paint halls, round halls, caves, corridors and water, and Stonequill turns them into a finished map. You can also start from a rolled map and edit it.

### Furniture and doors

- **Move furniture in the editor:** move, turn, delete and add pieces before you create the scene.
- **Loose furniture:** tables, chests, barrels, crates, sacks, beds and shelves are now separate tiles that the GM can move during play. A candle on a table moves with it. At most 150 items per scene are loose; the rest stay in the picture. On by default for new maps.
- **Edit doors in the editor:** change a door to an open doorway, door, locked door, iron grate or secret door, choose how it is drawn, turn it, add new doors or wall them up.

### Fixes

- **Secret doors inside buildings**, for example in towers, showed as gaps in the map picture, so players could see them.
- The line under the preview showed the error "allLights is not defined" on almost every map type. Maps were drawn correctly.

### When you update a scene made with an earlier version

- Choose **Update scene** once for maps with secret doors inside buildings, so that the picture no longer shows them.
- Furniture stays in the picture on scenes made earlier, unless you turn on **Loose furniture**. Moved and deleted furniture is kept when you update the same map.

## 1.3.0

### Lights

- **Every fire has its own light:** campfires, hearths, braziers, torches, lanterns and candles, placed exactly where they are drawn. Torches and candles were added where they were missing.
- **Light buttons in play:** light a fire or put it out by clicking a small button at it. Players can do it when their character sees the light and is within two squares. A module setting limits the buttons to the GM or turns them off.
- **Lights at the start:** by people and time of day, all lit, or all out.

### Encounters

- **Nine new sites:** chasm with a rope bridge, cliff, cave mouth, battlefield, sacred grove, shipwreck, gallows, farm fields and spider wood.
- **Starting situation:** ambush, surprised camp, chase or a meeting on the road. Places the enemies and marks where the players arrive.
- **Difficult terrain:** undergrowth, mud and scree where movement costs double. Mud becomes soft sand in the desert and deep snow in winter.

### City

- **Winding streets**, with the houses following the bends.
- **Temple and castle** inside the city walls.
- **River:** an island with houses, jetties, rowboats and barges.

### Area map

- **Islands:** one large island, a main island with small ones, or an archipelago, with sea routes between the ports.
- **River deltas** with several mouths and wetland.

### Weather and winter

- **Weather** for outdoor maps with Foundry's own effects: rain, rainstorm, fog, blowing leaves, snow or blizzard. It stays out of rooms and cellars.
- **Ice:** rivers, ponds and moats freeze in winter, and snow lies on piers and ships.

### Editor

- **Pick a room's purpose** from a list: click the room in the preview.
- The editor window opens as large as the browser allows.
- Inhabitants are now created as tokens by default, and the new option **Hide enemies from players** is off by default. Turn it on to reveal enemies yourself.

### Fixes

- Updating a scene shows the new picture and thumbnail at once. Before, the old picture could stay until the page was reloaded.
- Two scenes made from the same map in different seasons no longer share one picture.
- Darkness in caves reaches past the cave walls.
- Wooden bridges follow bends in the road.
- Campfires in caves, bedding, sacks, casks, rugs and some other objects were missing their colours.

### When you update a scene made with an earlier version

- Lights are replaced, so every fire gets a light of its own. Lights you added yourself stay.
- The updated map is saved as a new image file. The old file stays in the image folder, and you can delete it if no scene uses it.
- Maps keep their streets, sites and coasts until you change those options or roll a new seed.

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
