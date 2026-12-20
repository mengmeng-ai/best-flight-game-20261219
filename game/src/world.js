// The island of Aurelia: one analytic heightfield plus the fixed features placed on it.
// Everything is a pure function of (x, z) in metres — x east, z north, y up — so the
// renderer, the flight model and the minimap all agree about where the ground is.
// No assets: fields, forest, the river, the coast and the snow line are all derived
// from height, slope and a deterministic hash of the map cell.

export const SEA_LEVEL = 0;
export const RUNWAY = { x: 0, z0: -430, z1: 430, halfWidth: 23, elevation: 10, heading: 0 };
export const TOWN = { x: 560, z: 330, radius: 300 };
export const CARGO_ZONE = { x: -640, z: -1080, radius: 95 };

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (a, b, v) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
// Deterministic 0..1 hash of an integer map cell, so the patchwork never flickers.
export function cellHash(ix, iz) {
  let h = (ix * 374761393 + iz * 668265263) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
// The river winds down the east side of the island; its centre line is a sine in z.
export function riverCentreX(z) {
  return 980 + 330 * Math.sin(z * 0.00085 + 0.6) + 120 * Math.sin(z * 0.0021);
}

/** Ground height in metres at a world position. */
export function terrainHeight(x, z) {
  // Rolling farmland base.
  let h = 14
    + 9 * Math.sin(x * 0.0011 + 1.7) * Math.cos(z * 0.0009 - 0.4)
    + 5 * Math.sin(x * 0.0031 - z * 0.0022)
    + 3 * Math.cos(z * 0.0042 + x * 0.0016);
  // The northern range: a ridged wall of peaks across the top of the island.
  const range = smoothstep(1250, 2400, z);
  if (range > 0) {
    const ridge = Math.abs(Math.sin(x * 0.0016 + 2.0 * Math.sin(z * 0.0011)));
    const peaks = 150 + 300 * Math.pow(1 - ridge, 1.6) + 60 * Math.sin(x * 0.004 + z * 0.003);
    h += range * peaks;
  }
  // Eastern hills the ring course climbs over.
  const hills = smoothstep(700, 1700, x) * smoothstep(-900, 300, z);
  h += hills * (55 + 40 * Math.sin(z * 0.0024 + 1.2) * Math.cos(x * 0.0018));
  // The west coast shelves away into the sea.
  const coast = smoothstep(-780, -1450, x);
  h = h * (1 - coast) + (-26 - 14 * smoothstep(-1450, -2400, x)) * coast;
  // The south shore, so the island reads as an island from the cargo run.
  const south = smoothstep(-1650, -2350, z);
  h = h * (1 - south) + (-22) * south;
  // River channel carved through the farmland.
  const riverDist = Math.abs(x - riverCentreX(z));
  const channel = smoothstep(95, 26, riverDist) * smoothstep(1500, 900, z) * smoothstep(-1900, -1300, z);
  h = h * (1 - channel) + (-3) * channel;
  // Flat aprons: the airfield and the town sit on level ground.
  const field = smoothstep(300, 130, Math.abs(x)) * smoothstep(760, 520, Math.abs(z));
  h = h * (1 - field) + RUNWAY.elevation * field;
  const townDist = Math.hypot(x - TOWN.x, z - TOWN.z);
  const townFlat = smoothstep(TOWN.radius + 130, TOWN.radius - 60, townDist);
  h = h * (1 - townFlat) + 12 * townFlat;
  // The cargo meadow on the south-west coast.
  const meadowDist = Math.hypot(x - CARGO_ZONE.x, z - CARGO_ZONE.z);
  const meadow = smoothstep(240, 120, meadowDist);
  h = h * (1 - meadow) + 9 * meadow;
  return h;
}

/** True when a position is over the paved runway strip itself. */
export function onRunway(x, z) {
  return Math.abs(x - RUNWAY.x) <= RUNWAY.halfWidth && z >= RUNWAY.z0 && z <= RUNWAY.z1;
}

const FIELD_COLOURS = [
  [106, 168, 74], [139, 191, 84], [196, 205, 105], [222, 190, 96],
  [92, 152, 70], [168, 196, 92], [206, 172, 88], [120, 178, 96],
];
const FOREST = [52, 112, 62];
const FOREST_DARK = [38, 92, 54];

/**
 * Surface colour at a point, as [r, g, b]. `shade` (0.55..1.15) folds in slope
 * lighting from the renderer; fog is applied there too.
 */
export function terrainColour(x, z, h, shade) {
  let rgb;
  if (h < 1.2) {
    // Water: deep offshore, turquoise in the shallows, pale where the river runs.
    const depth = clamp(-h / 30, 0, 1);
    rgb = [38 + 30 * (1 - depth), 118 + 44 * (1 - depth), 178 + 30 * (1 - depth)];
    const sparkle = cellHash(Math.floor(x / 46), Math.floor(z / 46));
    if (sparkle > 0.86) rgb = [rgb[0] + 46, rgb[1] + 52, rgb[2] + 46];
  } else if (h < 5.5) {
    rgb = [228, 205, 150]; // beach sand
  } else if (h > 235) {
    const snow = smoothstep(235, 300, h);
    rgb = [128 + 112 * snow, 132 + 110 * snow, 142 + 108 * snow];
  } else if (h > 120) {
    // High pasture giving way to bare rock.
    const rock = smoothstep(120, 215, h);
    rgb = [96 + 34 * rock, 140 - 8 * rock, 84 + 52 * rock];
  } else {
    // Patchwork farmland in 190 m cells, with forest blocks and the town's grey.
    const ix = Math.floor(x / 190);
    const iz = Math.floor(z / 190);
    const hash = cellHash(ix, iz);
    const townDist = Math.hypot(x - TOWN.x, z - TOWN.z);
    if (townDist < TOWN.radius) {
      rgb = hash > 0.5 ? [168, 164, 156] : [156, 152, 146];
    } else if (hash > 0.78 && h > 16) {
      rgb = hash > 0.9 ? FOREST_DARK : FOREST;
    } else {
      rgb = FIELD_COLOURS[Math.floor(hash * FIELD_COLOURS.length) % FIELD_COLOURS.length];
    }
    // Hedgerow darkening along field boundaries sells the patchwork from altitude.
    const fx = Math.abs(((x / 190) % 1 + 1) % 1 - 0.5);
    const fz = Math.abs(((z / 190) % 1 + 1) % 1 - 0.5);
    if (Math.max(fx, fz) > 0.475) rgb = [rgb[0] * 0.72, rgb[1] * 0.78, rgb[2] * 0.72];
  }
  return [
    clamp(rgb[0] * shade, 0, 255),
    clamp(rgb[1] * shade, 0, 255),
    clamp(rgb[2] * shade, 0, 255),
  ];
}

// --- Scattered features, generated once from the same hash so every run matches. ---

function scatter(count, seed, accept) {
  const out = [];
  let n = seed;
  const rand = () => {
    n = (Math.imul(n, 1103515245) + 12345) | 0;
    return ((n >>> 0) % 100000) / 100000;
  };
  let guard = count * 30;
  while (out.length < count && guard-- > 0) {
    const x = -2600 + rand() * 5600;
    const z = -2200 + rand() * 5200;
    const item = accept(x, z, rand);
    if (item) out.push(item);
  }
  return out;
}

/** Pine trees on the forest blocks and hillsides. */
export const TREES = scatter(1500, 1234567, (x, z, rand) => {
  const h = terrainHeight(x, z);
  if (h < 7 || h > 190 || onRunway(x, z)) return null;
  if (Math.hypot(x - TOWN.x, z - TOWN.z) < TOWN.radius) return null;
  const forestBlock = cellHash(Math.floor(x / 190), Math.floor(z / 190)) > 0.74;
  if (!forestBlock && rand() > 0.16) return null;
  return { x, z, y: h, size: 9 + rand() * 10, tone: rand() };
});

/** Town buildings: a loose grid of blocks with lit windows, tallest near the centre. */
export const BUILDINGS = (() => {
  const out = [];
  for (let gx = -5; gx <= 5; gx++) {
    for (let gz = -5; gz <= 5; gz++) {
      const hash = cellHash(gx * 7 + 31, gz * 13 - 17);
      if (hash < 0.24) continue;
      const x = TOWN.x + gx * 52 + (hash - 0.5) * 18;
      const z = TOWN.z + gz * 52 + (cellHash(gz, gx) - 0.5) * 18;
      const centre = 1 - Math.min(1, Math.hypot(gx, gz) / 7);
      out.push({
        x, z,
        w: 22 + hash * 16,
        d: 22 + cellHash(gx + 90, gz) * 16,
        h: 12 + centre * 30 + hash * 16,
        tone: hash,
      });
    }
  }
  return out;
})();

/** Puffy cumulus drifting over the island; y is cloud-base altitude. */
export const CLOUDS = scatter(90, 987654, (x, z, rand) => ({
  x, z, y: 340 + rand() * 260, size: 95 + rand() * 185, tone: rand(),
}));

/** A lighthouse on the south-west point, marking the cargo meadow from the air. */
export const LIGHTHOUSE = { x: -880, z: -1280 };
LIGHTHOUSE.y = Math.max(terrainHeight(LIGHTHOUSE.x, LIGHTHOUSE.z), 4);
