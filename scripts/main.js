const ID = "aplopean-animated-maps";
const DIRECTIONS = ["Up", "Up-right", "Right", "Down-right", "Down", "Down-left", "Left", "Up-left"];
const DEFAULTS = { direction: 0, speed: 2, blend: 25 };

const active = new Map(); // Tile -> scroll state
let enabled = true;
let fps = 60;
let clock = 0; // schedules frames below 60 fps
let elapsed = 0; // time not yet applied to the scroll position

Hooks.once("init", () => {
  game.settings.register(ID, "enabled", {
    name: "Animate maps on this device", scope: "client", config: true,
    type: Boolean, default: true,
    onChange: value => {
      enabled = value;
      syncAll();
    }
  });
  game.settings.register(ID, "fps", {
    name: "Animation frame rate", hint: "60 draws on every screen frame (smoothest). Lower values are easier on weak computers.",
    scope: "client", config: true, type: Number, default: 60,
    range: { min: 10, max: 60, step: 5 },
    onChange: value => fps = value
  });
  enabled = game.settings.get(ID, "enabled");
  fps = game.settings.get(ID, "fps");
});

function syncAll() {
  for (const tile of canvas.tiles?.placeables ?? []) sync(tile);
}

function createCanvas(width, height) {
  return Object.assign(document.createElement("canvas"), { width, height });
}

// Cross-fade the far edge over the near edge so the image repeats without a cut.
// Done once per tile, so it costs nothing while animating.
function makeSeamless(source, amount, blendX, blendY) {
  const { resource, resolution } = source.baseTexture;
  if (!amount || !resource?.source) return source;
  const { x, y, width, height } = source.frame;
  try {
    let image = createCanvas(Math.round(width * resolution), Math.round(height * resolution));
    image.getContext("2d").drawImage(resource.source,
      x * resolution, y * resolution, image.width, image.height, 0, 0, image.width, image.height);
    if (blendX) image = blendAxis(image, amount, true);
    if (blendY) image = blendAxis(image, amount, false);
    return PIXI.Texture.from(image, { resolution });
  } catch (err) {
    console.warn(`${ID} | could not blend the edges of this image`, err);
    return source;
  }
}

function blendAxis(input, amount, horizontal) {
  const w = input.width, h = input.height;
  const overlap = Math.floor((horizontal ? w : h) * amount);
  if (!overlap) return input;
  const out = horizontal ? createCanvas(w - overlap, h) : createCanvas(w, h - overlap);
  const outCtx = out.getContext("2d");
  outCtx.drawImage(input, 0, 0);

  const gradient = ctx => {
    const fade = ctx.createLinearGradient(0, 0, horizontal ? overlap : 0, horizontal ? 0 : overlap);
    fade.addColorStop(0, "rgba(0,0,0,1)");
    fade.addColorStop(1, "rgba(0,0,0,0)");
    return fade;
  };

  // The strip cut off the far end, fading from solid to clear
  const strip = horizontal ? createCanvas(overlap, h) : createCanvas(w, overlap);
  const stripCtx = strip.getContext("2d");
  stripCtx.drawImage(input, horizontal ? overlap - w : 0, horizontal ? 0 : overlap - h);
  stripCtx.globalCompositeOperation = "destination-in";
  stripCtx.fillStyle = gradient(stripCtx);
  stripCtx.fillRect(0, 0, strip.width, strip.height);

  // Fade the near edge out by the same amount, then add the two, so transparent areas also join cleanly
  outCtx.globalCompositeOperation = "destination-out";
  outCtx.fillStyle = gradient(outCtx);
  outCtx.fillRect(0, 0, strip.width, strip.height);
  outCtx.globalCompositeOperation = "lighter";
  outCtx.drawImage(strip, 0, 0);
  return out;
}

function release(tile) {
  const state = active.get(tile);
  if (!state) return;
  if (tile.mesh && !tile.mesh.destroyed && tile.mesh.texture === state.target) tile.mesh.texture = state.source;
  state.sprite.destroy(); // keeps the texture it draws
  state.target.destroy(true);
  if (state.texture !== state.source) state.texture.destroy(true);
  active.delete(tile);
}

function sync(tile) {
  const config = tile.document.flags[ID];
  const source = tile.texture;
  if (!enabled || !config?.enabled || tile.isPreview || tile.isVideo || !tile.mesh || !source?.valid) {
    return release(tile);
  }

  const amount = Math.clamp(Number(config.blend ?? DEFAULTS.blend) || 0, 0, 50) / 100;
  const angle = Math.toRadians(Number(config.direction ?? DEFAULTS.direction));
  const blendX = Math.abs(Math.sin(angle)) > 0.1;
  const blendY = Math.abs(Math.cos(angle)) > 0.1;
  const key = amount ? `${amount},${blendX},${blendY}` : "none";

  let state = active.get(tile);
  if (state && (state.source !== source || state.key !== key)) {
    release(tile);
    state = null;
  }
  if (!state) {
    const { width, height } = source;
    const texture = makeSeamless(source, amount, blendX, blendY);
    state = {
      source, key, texture,
      sprite: new PIXI.TilingSprite(texture, width, height),
      target: PIXI.RenderTexture.create({ width, height, resolution: source.baseTexture.resolution })
    };
    active.set(tile, state);
    draw(state);
  }
  if (tile.mesh.texture !== state.target) tile.mesh.texture = state.target;
}

function draw(state) {
  canvas.app.renderer.render(state.sprite, { renderTexture: state.target, clear: true });
}

function tick() {
  if (!active.size) return;
  const delta = canvas.app.ticker.elapsedMS;
  elapsed += delta;
  if (fps < 60) {
    const interval = 1000 / fps;
    clock += delta;
    if (clock < interval - 1) return;
    // Carry the remainder so the average rate matches the setting on any refresh rate
    clock = Math.min(clock - interval, interval);
  }
  const seconds = Math.min(elapsed, 250) / 1000;
  elapsed = 0;

  for (const [tile, state] of active) {
    const config = tile.document.flags[ID];
    if (!config || config.stopped || (config.followPause && game.paused) || !tile.visible || !tile.mesh) continue;
    // Speed is in grid squares per second; the mesh scale converts canvas pixels to image pixels per axis.
    const distance = (Number(config.speed ?? DEFAULTS.speed) || 0) * canvas.grid.size * seconds;
    if (!distance) continue;
    const angle = Math.toRadians(Number(config.direction ?? DEFAULTS.direction));
    const { scale } = tile.mesh;
    const position = state.sprite.tilePosition;
    position.x = (position.x - Math.sin(angle) * distance / Math.abs(scale.x)) % state.texture.width;
    position.y = (position.y + Math.cos(angle) * distance / Math.abs(scale.y)) % state.texture.height;
    draw(state);
  }
}

Hooks.on("canvasReady", () => {
  canvas.app.ticker.remove(tick);
  canvas.app.ticker.add(tick);
  syncAll();
});
Hooks.on("canvasTearDown", () => {
  canvas.app.ticker.remove(tick);
  for (const tile of [...active.keys()]) release(tile);
});
Hooks.on("drawTile", sync);
Hooks.on("refreshTile", sync);
Hooks.on("destroyTile", release);
Hooks.on("updateTile", doc => {
  if (doc.object) sync(doc.object);
});

Hooks.on("renderTileConfig", (app, element) => {
  if (element.querySelector(".aam-fields")) return;
  const { createFormGroup, createCheckboxInput, createNumberInput, createSelectInput } = foundry.applications.fields;
  const config = app.document.flags[ID] ?? {};
  const name = key => `flags.${ID}.${key}`;

  const checkbox = (key, label) => createFormGroup({
    label,
    input: createCheckboxInput({ name: name(key), value: !!config[key] })
  });
  const number = (key, label, options, hint) => createFormGroup({
    label, hint,
    input: createNumberInput({ name: name(key), value: config[key] ?? DEFAULTS[key], ...options })
  });

  const fieldset = document.createElement("fieldset");
  fieldset.className = "aam-fields";
  const legend = document.createElement("legend");
  legend.textContent = "Aplopean Animated Maps";
  fieldset.append(
    legend,
    checkbox("enabled", "Animate this tile"),
    createFormGroup({
      label: "Travel direction",
      input: createSelectInput({
        name: name("direction"),
        value: String(config.direction ?? DEFAULTS.direction),
        options: DIRECTIONS.map((label, i) => ({ value: String(i * 45), label }))
      })
    }),
    number("speed", "Speed (squares per second)", { min: 0, step: 0.1 }),
    number("blend", "Edge blending (%)", { min: 0, max: 50, step: 5 },
      "Hides the join between repeats. Use 0 for images that are already seamless."),
    checkbox("stopped", "Stop the party (freeze)"),
    checkbox("followPause", "Freeze while game is paused")
  );

  const tab = element.querySelector('.tab[data-tab="appearance"]');
  const footer = element.querySelector("footer");
  if (tab) tab.append(fieldset);
  else if (footer) footer.before(fieldset);
  else (element.querySelector("form") ?? element).append(fieldset);
  app.setPosition({ height: "auto" });
});
