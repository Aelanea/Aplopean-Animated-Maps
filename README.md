# Aplopean Animated Maps

## Install
Unzip into `FoundryVTT/Data/modules/` so you have `modules/aplopean-animated-maps/module.json`.
Restart Foundry, then enable the module in your world.

## Use
1. Place your image as a **Tile** (not the scene background).
2. Open the tile's configuration, tick **Animate this tile**, pick direction and speed, save. The settings are on the **Appearance** tab.
The direction is relative to the image, so it turns with a rotated tile.

**Edge blending** hides the join between repeats. Raise it if you still see a line; use 0 for images that are already seamless.
Video tiles are ignored.

## Stop/start macro (all animated tiles in the scene)
```js
const id = "aplopean-animated-maps";
const tiles = canvas.scene.tiles.filter(t => t.flags[id]?.enabled);
const stopped = tiles.some(t => !t.flags[id].stopped);
await canvas.scene.updateEmbeddedDocuments("Tile",
  tiles.map(t => ({ _id: t.id, [`flags.${id}.stopped`]: stopped })));
```
