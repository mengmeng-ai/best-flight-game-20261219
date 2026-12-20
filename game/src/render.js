// The renderer: a hand-rolled 3D projection onto a 2D canvas. The island is a
// heightfield mesh built in camera space each frame (dense near, sparse far),
// painted far-to-near with slope shading and distance haze; runway, roads and
// the cargo meadow are ground decals on top of it; trees, buildings, rings and
// clouds are depth-sorted billboards and boxes; the aircraft is a detailed
// chase-view drawing banked with the roll. No libraries, no images.

import {
  terrainHeight, terrainColour, RUNWAY, TOWN, CARGO_ZONE,
  TREES, BUILDINGS, CLOUDS, LIGHTHOUSE,
} from './world.js';
import { RINGS, RING_RADIUS } from './missions.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const HAZE = [183, 208, 228];
const SUN_HEADING = -0.85; // west-north-west, late afternoon

/** Camera state for a frame: chase view behind the aircraft, or cockpit. */
export function makeCamera(plane, mode, w, h) {
  const fwdX = Math.sin(plane.heading);
  const fwdZ = Math.cos(plane.heading);
  if (mode === 'cockpit') {
    return {
      x: plane.x + fwdX * 3, y: plane.y + 2.4, z: plane.z + fwdZ * 3,
      heading: plane.heading, pitch: plane.pitch, roll: plane.roll * 0.85,
      focal: h * 1.12, cx: w / 2, cy: h * 0.46, mode,
    };
  }
  return {
    x: plane.x - fwdX * 34, y: plane.y + 11 - plane.pitch * 16, z: plane.z - fwdZ * 34,
    heading: plane.heading, pitch: plane.pitch * 0.55 - 0.045, roll: plane.roll * 0.36,
    focal: h * 1.12, cx: w / 2, cy: h * 0.46, mode,
  };
}

/**
 * Project a world point. Returns { x, y, d } in screen pixels with d the
 * forward distance in metres, or null when the point is behind the camera.
 */
export function project(cam, x, y, z) {
  const dx = x - cam.x;
  const dz = z - cam.z;
  const sinH = Math.sin(cam.heading);
  const cosH = Math.cos(cam.heading);
  const forward = dx * sinH + dz * cosH;
  const right = dx * cosH - dz * sinH;
  const up = y - cam.y;
  const sinP = Math.sin(cam.pitch);
  const cosP = Math.cos(cam.pitch);
  const depth = forward * cosP + up * sinP;
  if (depth < 2.5) return null;
  const vertical = up * cosP - forward * sinP;
  let sx = cam.cx + (cam.focal * right) / depth;
  let sy = cam.cy - (cam.focal * vertical) / depth;
  if (cam.roll !== 0) {
    const ox = sx - cam.cx;
    const oy = sy - cam.cy;
    const c = Math.cos(-cam.roll);
    const s = Math.sin(-cam.roll);
    sx = cam.cx + ox * c - oy * s;
    sy = cam.cy + ox * s + oy * c;
  }
  return { x: sx, y: sy, d: forward, depth };
}

function fogged(rgb, distance) {
  const t = 1 - Math.exp(-distance / 2400);
  return `rgb(${Math.round(rgb[0] + (HAZE[0] - rgb[0]) * t)},${
    Math.round(rgb[1] + (HAZE[1] - rgb[1]) * t)},${
    Math.round(rgb[2] + (HAZE[2] - rgb[2]) * t)})`;
}

function polygon(ctx, points, fill) {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

// --- Sky ---------------------------------------------------------------------

function drawSky(ctx, w, h, cam, time) {
  const horizonY = cam.cy + cam.focal * Math.tan(cam.pitch);
  const sky = ctx.createLinearGradient(0, 0, 0, Math.max(horizonY, 1));
  sky.addColorStop(0, '#2e6fb8');
  sky.addColorStop(0.45, '#6fa8d8');
  sky.addColorStop(0.82, '#bcd9ec');
  sky.addColorStop(1, '#e8ecd9');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);
  // Hazy ground/sea wash below the horizon; the mesh paints over most of it.
  ctx.fillStyle = '#9db8a4';
  ctx.fillRect(0, Math.max(0, horizonY), w, h);

  // Sun with a warm glow, placed by its bearing relative to the camera.
  let rel = SUN_HEADING - cam.heading;
  while (rel > Math.PI) rel -= Math.PI * 2;
  while (rel < -Math.PI) rel += Math.PI * 2;
  if (Math.abs(rel) < 1.35) {
    const sx = cam.cx + Math.tan(rel) * cam.focal;
    const sy = horizonY - cam.focal * Math.tan(0.42 - cam.pitch);
    const glow = ctx.createRadialGradient(sx, sy, 4, sx, sy, h * 0.42);
    glow.addColorStop(0, 'rgba(255,244,196,0.95)');
    glow.addColorStop(0.12, 'rgba(255,226,150,0.55)');
    glow.addColorStop(1, 'rgba(255,226,150,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
    ctx.beginPath();
    ctx.arc(sx, sy, h * 0.032, 0, Math.PI * 2);
    ctx.fillStyle = '#fff6d8';
    ctx.fill();
  }
  void time;
}

// --- Terrain mesh --------------------------------------------------------------

// Row distances grow geometrically: fine detail under the aircraft, the whole
// island still in frame. Columns bunch toward the centre the same way.
const ROW_DISTANCES = (() => {
  const rows = [];
  let d = 9;
  while (d < 5200) { rows.push(d); d *= 1.11; }
  rows.push(5600);
  return rows;
})();
const COL_RATIOS = (() => {
  const cols = [];
  const N = 49;
  for (let i = 0; i < N; i++) {
    const t = (i / (N - 1)) * 2 - 1;
    cols.push(Math.sign(t) * Math.pow(Math.abs(t), 1.32) * 1.45);
  }
  return cols;
})();

function drawTerrain(ctx, w, h, cam) {
  const sinH = Math.sin(cam.heading);
  const cosH = Math.cos(cam.heading);
  const rows = ROW_DISTANCES.length;
  const cols = COL_RATIOS.length;
  // Sample the heightfield on the camera-space grid once per frame.
  const gridX = new Float32Array(rows * cols);
  const gridZ = new Float32Array(rows * cols);
  const gridY = new Float32Array(rows * cols);
  const screen = new Array(rows * cols);
  for (let r = 0; r < rows; r++) {
    const d = ROW_DISTANCES[r];
    for (let c = 0; c < cols; c++) {
      const lat = COL_RATIOS[c] * d;
      const x = cam.x + sinH * d + cosH * lat;
      const z = cam.z + cosH * d - sinH * lat;
      const y = terrainHeight(x, z);
      const i = r * cols + c;
      gridX[i] = x; gridZ[i] = z; gridY[i] = y;
      const p = project(cam, x, y, z);
      screen[i] = p
        ? { x: clamp(p.x, -w * 0.6, w * 1.6), y: clamp(p.y, -h * 0.8, h * 1.9) }
        : { x: cam.cx, y: h * 1.9 };
    }
  }
  // Paint far rows first so nearer ground overlaps correctly.
  for (let r = rows - 2; r >= 0; r--) {
    const dMid = (ROW_DISTANCES[r] + ROW_DISTANCES[r + 1]) / 2;
    for (let c = 0; c < cols - 1; c++) {
      const i00 = r * cols + c;
      const i01 = i00 + 1;
      const i10 = i00 + cols;
      const i11 = i10 + 1;
      const cx = (gridX[i00] + gridX[i11]) / 2;
      const cz = (gridZ[i00] + gridZ[i11]) / 2;
      const cy = (gridY[i00] + gridY[i11]) / 2;
      // Slope shading: faces tilted toward the western sun catch the light.
      const slopeEast = (gridY[i01] + gridY[i11] - gridY[i00] - gridY[i10]) / 2;
      const cellWidth = Math.max(8, (COL_RATIOS[c + 1] - COL_RATIOS[c]) * dMid);
      const shade = clamp(0.92 - (slopeEast / cellWidth) * 1.5, 0.58, 1.16);
      ctx.beginPath();
      ctx.moveTo(screen[i00].x, screen[i00].y);
      ctx.lineTo(screen[i01].x, screen[i01].y);
      ctx.lineTo(screen[i11].x, screen[i11].y);
      ctx.lineTo(screen[i10].x, screen[i10].y);
      ctx.closePath();
      ctx.fillStyle = fogged(terrainColour(cx, cz, cy, shade), dMid);
      ctx.fill();
    }
  }
}

// --- Ground decals: runway, apron, road, cargo meadow --------------------------

function groundQuad(ctx, cam, corners, fill) {
  const pts = corners.map(([x, z, lift]) => project(cam, x, terrainHeight(x, z) + (lift ?? 0.35), z));
  if (pts.some((p) => !p)) return;
  polygon(ctx, pts, fill);
}

function drawRunway(ctx, cam, time) {
  const { x, z0, z1, halfWidth } = RUNWAY;
  const segments = 22;
  for (let i = 0; i < segments; i++) {
    const za = z0 + (z1 - z0) * (i / segments);
    const zb = z0 + (z1 - z0) * ((i + 1) / segments);
    groundQuad(ctx, cam, [
      [x - halfWidth, za], [x + halfWidth, za], [x + halfWidth, zb], [x - halfWidth, zb],
    ], i % 2 ? '#3c4148' : '#42474f');
  }
  // Threshold piano keys at both ends.
  for (const zEnd of [z0 + 16, z1 - 16]) {
    for (let k = -3; k <= 3; k++) {
      if (k === 0) continue;
      groundQuad(ctx, cam, [
        [x + k * 5.4 - 1.7, zEnd - 13], [x + k * 5.4 + 1.7, zEnd - 13],
        [x + k * 5.4 + 1.7, zEnd + 13], [x + k * 5.4 - 1.7, zEnd + 13],
      ], '#e8e9e4');
    }
  }
  // Centreline dashes.
  for (let z = z0 + 60; z < z1 - 40; z += 62) {
    groundQuad(ctx, cam, [
      [x - 0.9, z], [x + 0.9, z], [x + 0.9, z + 30], [x - 0.9, z + 30],
    ], '#f2f2ea');
  }
  // Edge lights, glowing amber, plus green threshold lights.
  for (let z = z0; z <= z1; z += 72) {
    for (const side of [-1, 1]) {
      const p = project(cam, x + side * (halfWidth + 2.5), RUNWAY.elevation + 1, z);
      if (!p || p.d > 2600) continue;
      const r = clamp(340 / p.d, 1, 5);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r * 2.1, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,190,80,0.28)';
      ctx.fill();
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd98a';
      ctx.fill();
    }
  }
  // Apron and taxiway on the east side, hangars beside it (drawn as boxes later
  // would sort oddly at ground level, so the apron is a decal and hangars join
  // the building pass via HANGARS below).
  groundQuad(ctx, cam, [[30, -150], [128, -150], [128, 130], [30, 130]], '#565b61');
  groundQuad(ctx, cam, [[halfWidth, -24], [34, -24], [34, 4], [halfWidth, 4]], '#4a4f56');
  // Road from the airfield into town.
  const road = [[120, 40], [250, 110], [390, 210], [500, 300]];
  for (let i = 0; i < road.length - 1; i++) {
    const [ax, az] = road[i];
    const [bx, bz] = road[i + 1];
    const steps = 8;
    for (let s = 0; s < steps; s++) {
      const t0 = s / steps;
      const t1 = (s + 1) / steps;
      const x0 = ax + (bx - ax) * t0; const zz0 = az + (bz - az) * t0;
      const x1 = ax + (bx - ax) * t1; const zz1 = az + (bz - az) * t1;
      const dx = x1 - x0; const dz = zz1 - zz0;
      const len = Math.hypot(dx, dz) || 1;
      const px = (-dz / len) * 7; const pz = (dx / len) * 7;
      groundQuad(ctx, cam, [
        [x0 - px, zz0 - pz], [x0 + px, zz0 + pz], [x1 + px, zz1 + pz], [x1 - px, zz1 - pz],
      ], '#6d6a63');
    }
  }
  // Windsock by the apron, swinging with the gust.
  const sockBase = project(cam, 44, RUNWAY.elevation, -190);
  const sockTop = project(cam, 44, RUNWAY.elevation + 11, -190);
  if (sockBase && sockTop && sockBase.d < 1500) {
    ctx.strokeStyle = '#d8d8d2';
    ctx.lineWidth = Math.max(1, 260 / sockBase.d);
    ctx.beginPath();
    ctx.moveTo(sockBase.x, sockBase.y);
    ctx.lineTo(sockTop.x, sockTop.y);
    ctx.stroke();
    const swing = Math.sin(time * 0.7) * 0.4;
    const tip = project(cam, 44 + Math.cos(swing) * 9, RUNWAY.elevation + 10.2, -190 + Math.sin(swing) * 9);
    if (tip) {
      ctx.strokeStyle = '#e8762c';
      ctx.lineWidth = Math.max(2, 900 / sockBase.d);
      ctx.beginPath();
      ctx.moveTo(sockTop.x, sockTop.y);
      ctx.lineTo(tip.x, tip.y);
      ctx.stroke();
    }
  }
}

const HANGARS = [
  { x: 92, z: -96, w: 44, d: 36, h: 15, tone: 0.2, hangar: true },
  { x: 92, z: -30, w: 44, d: 36, h: 15, tone: 0.55, hangar: true },
  { x: 92, z: 44, w: 38, d: 32, h: 13, tone: 0.8, hangar: true },
  { x: 70, z: 104, w: 26, d: 20, h: 24, tone: 0.35, tower: true },
];

function drawCargoMeadow(ctx, cam, mission, time) {
  // Concentric target rings painted on the meadow, pulsing while it is live.
  const live = mission.stage === 'cargo';
  const pulse = live ? 0.75 + 0.25 * Math.sin(time * 4) : 0.45;
  const rings = [
    [CARGO_ZONE.radius, `rgba(214,48,49,${0.5 * pulse + 0.25})`],
    [CARGO_ZONE.radius * 0.68, `rgba(245,245,240,${0.55 * pulse + 0.2})`],
    [CARGO_ZONE.radius * 0.38, `rgba(214,48,49,${0.6 * pulse + 0.25})`],
  ];
  for (const [radius, fill] of rings) {
    const pts = [];
    for (let i = 0; i <= 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      const x = CARGO_ZONE.x + Math.cos(a) * radius;
      const z = CARGO_ZONE.z + Math.sin(a) * radius;
      const p = project(cam, x, terrainHeight(x, z) + 0.5, z);
      if (!p) { pts.length = 0; break; }
      pts.push(p);
    }
    if (pts.length) polygon(ctx, pts, fill);
  }
}

// --- Sorted objects: buildings, trees, lighthouse, clouds, rings, birds --------

function drawBuilding(ctx, cam, b) {
  const baseY = terrainHeight(b.x, b.z);
  const hw = b.w / 2;
  const hd = b.d / 2;
  const corners = [
    [b.x - hw, b.z - hd], [b.x + hw, b.z - hd], [b.x + hw, b.z + hd], [b.x - hw, b.z + hd],
  ];
  const top = corners.map(([x, z]) => project(cam, x, baseY + b.h, z));
  const bottom = corners.map(([x, z]) => project(cam, x, baseY, z));
  if (top.some((p) => !p) || bottom.some((p) => !p)) return;
  const dist = top[0].d;
  const palette = b.hangar
    ? ['#8a4f3a', '#a05f45', '#6e3f2f']
    : b.tower
      ? ['#cfd6da', '#e6ebee', '#aeb8be']
      : [['#c8b8a2', '#dccbb2', '#a89478'], ['#b6c2cc', '#cfdae2', '#93a5b2'],
         ['#d3a58e', '#e4bda4', '#b0826a'], ['#a8bfa5', '#c2d6bf', '#87a184']][Math.floor(b.tone * 4) % 4];
  // Two visible walls (south and east/west by camera side) plus the roof.
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    polygon(ctx, [bottom[i], bottom[j], top[j], top[i]], fogged(hex(palette[i % 2 === 0 ? 0 : 2]), dist));
  }
  polygon(ctx, top, fogged(hex(b.hangar ? '#7d7468' : palette[1]), dist));
  // Lit windows on the nearest wall when close enough to read.
  if (dist < 900 && !b.hangar) {
    ctx.fillStyle = 'rgba(255,224,150,0.9)';
    const rows = Math.max(2, Math.floor(b.h / 11));
    const cols = Math.max(2, Math.floor(b.w / 9));
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        if ((r * 7 + c * 3 + Math.floor(b.tone * 20)) % 3 === 0) continue;
        const t = (c + 0.5) / cols;
        const wx = bottom[0].x + (bottom[1].x - bottom[0].x) * t;
        const wy = bottom[0].y + (top[0].y - bottom[0].y) * ((r + 0.5) / rows);
        const s = clamp(520 / dist, 1, 5);
        ctx.fillRect(wx - s / 2, wy - s / 2, s, s * 1.3);
      }
    }
  }
  if (b.tower) {
    // Control tower cab: a glass band under a cap.
    const cabTop = corners.map(([x, z]) => project(cam, x * 1.0, baseY + b.h + 5, z));
    if (cabTop.every((p) => p)) polygon(ctx, cabTop, '#33414e');
  }
}

function hex(colour) {
  return [parseInt(colour.slice(1, 3), 16), parseInt(colour.slice(3, 5), 16), parseInt(colour.slice(5, 7), 16)];
}

function drawTree(ctx, cam, tree) {
  const p = project(cam, tree.x, tree.y, tree.z);
  if (!p) return;
  const size = (cam.focal * tree.size) / p.depth;
  if (size < 2) return;
  const greens = ['#2e6b3e', '#35784a', '#285c36', '#3f8552'];
  ctx.fillStyle = fogged(hex(greens[Math.floor(tree.tone * 4) % 4]), p.d);
  ctx.beginPath();
  ctx.moveTo(p.x, p.y - size);
  ctx.lineTo(p.x - size * 0.34, p.y);
  ctx.lineTo(p.x + size * 0.34, p.y);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(p.x, p.y - size * 1.25);
  ctx.lineTo(p.x - size * 0.24, p.y - size * 0.45);
  ctx.lineTo(p.x + size * 0.24, p.y - size * 0.45);
  ctx.closePath();
  ctx.fill();
}

function drawLighthouse(ctx, cam, time) {
  const { x, z, y } = LIGHTHOUSE;
  const base = project(cam, x, y, z);
  const top = project(cam, x, y + 34, z);
  if (!base || !top || base.d > 3200) return;
  const wBase = (cam.focal * 7) / base.depth;
  const wTop = (cam.focal * 4.6) / top.depth;
  // Red and white bands.
  const bands = 5;
  for (let i = 0; i < bands; i++) {
    const t0 = i / bands;
    const t1 = (i + 1) / bands;
    const y0 = base.y + (top.y - base.y) * t0;
    const y1 = base.y + (top.y - base.y) * t1;
    const w0 = wBase + (wTop - wBase) * t0;
    const w1 = wBase + (wTop - wBase) * t1;
    polygon(ctx, [
      { x: base.x - w0, y: y0 }, { x: base.x + w0, y: y0 },
      { x: top.x + w1, y: y1 }, { x: top.x - w1, y: y1 },
    ], i % 2 ? '#c93b32' : '#f2efe6');
  }
  // Rotating beam.
  const beamAngle = time * 0.7;
  const beamEnd = project(cam, x + Math.sin(beamAngle) * 420, y + 30, z + Math.cos(beamAngle) * 420);
  if (beamEnd) {
    const grad = ctx.createLinearGradient(top.x, top.y, beamEnd.x, beamEnd.y);
    grad.addColorStop(0, 'rgba(255,240,170,0.5)');
    grad.addColorStop(1, 'rgba(255,240,170,0)');
    ctx.strokeStyle = grad;
    ctx.lineWidth = Math.max(2, (cam.focal * 9) / base.depth);
    ctx.beginPath();
    ctx.moveTo(top.x, top.y);
    ctx.lineTo(beamEnd.x, beamEnd.y);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(top.x, top.y, Math.max(2, wTop * 0.8), 0, Math.PI * 2);
  ctx.fillStyle = '#ffe9a3';
  ctx.fill();
}

function drawCloud(ctx, cam, cloud) {
  const p = project(cam, cloud.x, cloud.y, cloud.z);
  if (!p || p.d < 60) return;
  const size = (cam.focal * cloud.size) / p.depth;
  if (size < 14) return;
  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  const puffs = [[0, 0, 0.5], [-0.42, 0.1, 0.36], [0.42, 0.08, 0.4], [-0.18, -0.16, 0.38], [0.2, -0.14, 0.34]];
  for (const [ox, oy, r] of puffs) {
    ctx.beginPath();
    ctx.ellipse(p.x + ox * size, p.y + oy * size * 0.5, r * size, r * size * 0.52, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = 'rgba(190,205,222,0.55)';
  ctx.beginPath();
  ctx.ellipse(p.x, p.y + size * 0.16, size * 0.52, size * 0.16, 0, 0, Math.PI * 2);
  ctx.fill();
}

// Ring orientation: each ring faces along the course, from the previous point
// to the next, so threading it means flying the lap in order.
function ringBasis(index) {
  const prev = index === 0 ? { x: 0, y: 60, z: 430 } : RINGS[index - 1];
  const next = index === RINGS.length - 1
    ? { x: CARGO_ZONE.x, y: 60, z: CARGO_ZONE.z } : RINGS[index + 1];
  let nx = next.x - prev.x;
  let ny = next.y - prev.y;
  let nz = next.z - prev.z;
  const len = Math.hypot(nx, ny, nz) || 1;
  nx /= len; ny /= len; nz /= len;
  // Two vectors spanning the ring's plane.
  let ux = -nz; let uz = nx;
  const ulen = Math.hypot(ux, uz) || 1;
  ux /= ulen; uz /= ulen;
  const vx = ny * uz;
  const vy = nz * ux - nx * uz;
  const vz = -ny * ux;
  return { u: [ux, 0, uz], v: [vx, vy, vz] };
}

function drawRing(ctx, cam, ring, index, mission, time) {
  const state = mission.stage === 'rings'
    ? (index < mission.ringIndex ? 'done' : index === mission.ringIndex ? 'next' : 'later')
    : (mission.ringIndex > index || mission.stage !== 'takeoff' ? 'done' : 'later');
  const { u, v } = ringBasis(index);
  const pts = [];
  for (let i = 0; i <= 44; i++) {
    const a = (i / 44) * Math.PI * 2;
    const ca = Math.cos(a) * RING_RADIUS;
    const sa = Math.sin(a) * RING_RADIUS;
    const p = project(cam,
      ring.x + u[0] * ca + v[0] * sa,
      ring.y + u[1] * ca + v[1] * sa,
      ring.z + u[2] * ca + v[2] * sa);
    if (!p) return;
    pts.push(p);
  }
  const dist = pts[0].d;
  const colours = {
    next: '#ffc233', done: 'rgba(90,220,140,0.55)', later: 'rgba(70,200,235,0.75)',
  };
  // Beacon column to the ground for the live ring, so it can be found from afar.
  if (state === 'next') {
    const ground = project(cam, ring.x, terrainHeight(ring.x, ring.z), ring.z);
    const centre = project(cam, ring.x, ring.y, ring.z);
    if (ground && centre) {
      ctx.strokeStyle = `rgba(255,194,51,${0.35 + 0.2 * Math.sin(time * 4)})`;
      ctx.lineWidth = clamp(1600 / dist, 1.5, 7);
      ctx.setLineDash([10, 12]);
      ctx.beginPath();
      ctx.moveTo(centre.x, centre.y);
      ctx.lineTo(ground.x, ground.y);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Translucent membrane so the target reads as a gate, not just a hoop.
    polygon(ctx, pts, 'rgba(255,194,51,0.13)');
  }
  ctx.beginPath();
  ctx.moveTo(pts[0].x, pts[0].y);
  for (const p of pts) ctx.lineTo(p.x, p.y);
  ctx.closePath();
  ctx.strokeStyle = colours[state];
  ctx.lineWidth = clamp(1500 / dist, 2, 13) * (state === 'next' ? 1.25 : 1);
  ctx.shadowColor = colours[state];
  ctx.shadowBlur = state === 'next' ? 18 : 8;
  ctx.stroke();
  ctx.shadowBlur = 0;
  // Bright rim lights around the hoop.
  ctx.fillStyle = state === 'next' ? '#fff3c4' : 'rgba(220,245,255,0.9)';
  for (let i = 0; i < pts.length; i += 4) {
    ctx.beginPath();
    ctx.arc(pts[i].x, pts[i].y, clamp(420 / dist, 1, 4), 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawCargo(ctx, cam, mission) {
  const cargo = mission.cargo;
  if (cargo.state === 'aboard') return;
  const p = project(cam, cargo.x, cargo.y, cargo.z);
  if (!p) return;
  const size = clamp((cam.focal * 4.5) / p.depth, 3, 42);
  if (cargo.state === 'falling') {
    // Parachute canopy and lines.
    ctx.fillStyle = '#e8762c';
    ctx.beginPath();
    ctx.ellipse(p.x, p.y - size * 1.7, size * 1.5, size * 0.62, 0, Math.PI, 0);
    ctx.fill();
    ctx.strokeStyle = 'rgba(240,240,235,0.9)';
    ctx.lineWidth = 1.2;
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(p.x + side * size * 1.45, p.y - size * 1.7);
      ctx.lineTo(p.x + side * size * 0.4, p.y - size * 0.4);
      ctx.stroke();
    }
  }
  ctx.fillStyle = '#9a6b3f';
  ctx.fillRect(p.x - size / 2, p.y - size / 2, size, size);
  ctx.strokeStyle = '#6e4a28';
  ctx.lineWidth = Math.max(1, size / 9);
  ctx.strokeRect(p.x - size / 2, p.y - size / 2, size, size);
  ctx.beginPath();
  ctx.moveTo(p.x - size / 2, p.y - size / 2);
  ctx.lineTo(p.x + size / 2, p.y + size / 2);
  ctx.moveTo(p.x + size / 2, p.y - size / 2);
  ctx.lineTo(p.x - size / 2, p.y + size / 2);
  ctx.stroke();
}

function drawBirds(ctx, cam, time) {
  // A loose flock circling the south pastures, wings flapping.
  const cx = 320 + Math.cos(time * 0.05) * 420;
  const cz = -380 + Math.sin(time * 0.05) * 420;
  ctx.strokeStyle = 'rgba(40,52,66,0.85)';
  for (let i = 0; i < 9; i++) {
    const a = time * 0.05 + i * 0.16;
    const x = cx + Math.cos(a + i) * (26 + i * 9);
    const z = cz + Math.sin(a + i) * (26 + i * 9);
    const y = 165 + Math.sin(time * 0.9 + i * 1.7) * 7;
    const p = project(cam, x, y, z);
    if (!p || p.d > 1800) continue;
    const size = clamp((cam.focal * 3.4) / p.depth, 2, 17);
    const flap = Math.sin(time * 9 + i * 2.1) * size * 0.45;
    ctx.lineWidth = Math.max(1, size / 6);
    ctx.beginPath();
    ctx.moveTo(p.x - size, p.y - flap);
    ctx.quadraticCurveTo(p.x - size * 0.3, p.y + size * 0.25, p.x, p.y);
    ctx.quadraticCurveTo(p.x + size * 0.3, p.y + size * 0.25, p.x + size, p.y - flap);
    ctx.stroke();
  }
}

// --- The aircraft ---------------------------------------------------------------

function drawAircraftShadow(ctx, cam, plane) {
  const groundY = Math.max(terrainHeight(plane.x, plane.z), 0.4);
  const p = project(cam, plane.x + 14, groundY + 0.6, plane.z - 8);
  if (!p) return;
  const altitude = plane.y - groundY;
  const size = clamp((cam.focal * 15) / p.depth, 4, 190) * (1 + altitude / 700);
  ctx.fillStyle = `rgba(20,34,28,${clamp(0.42 - altitude / 900, 0.05, 0.42)})`;
  ctx.beginPath();
  ctx.ellipse(p.x, p.y, size, size * 0.3, 0, 0, Math.PI * 2);
  ctx.fill();
}

/** The chase-view aircraft: cream and red, banked with the roll, prop blurred. */
function drawAircraft(ctx, w, h, plane, time) {
  const s = Math.min(w, h) / 720;
  const cx = w / 2 + plane.roll * 26 * s;
  const cy = h * 0.60 - plane.pitch * 90 * s;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(plane.roll * 0.72);
  ctx.scale(s, s);

  // Wingtip vapour when pulling hard.
  if (plane.airborne && (Math.abs(plane.roll) > 0.45 || plane.pitch > 0.3) && plane.speed > 42) {
    ctx.strokeStyle = 'rgba(255,255,255,0.5)';
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(side * 228, 30);
      ctx.quadraticCurveTo(side * 258, 96, side * 238, 178);
      ctx.stroke();
    }
  }

  // Propeller disc, far side of the nose, blurred by speed.
  const propAlpha = 0.09 + plane.throttle * 0.13;
  ctx.beginPath();
  ctx.ellipse(0, -66, 90, 23, 0, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(52,58,66,${propAlpha})`;
  ctx.fill();
  ctx.strokeStyle = `rgba(40,44,52,${0.16 + plane.throttle * 0.2})`;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.strokeStyle = `rgba(40,44,52,${0.25 + plane.throttle * 0.3})`;
  ctx.lineWidth = 5;
  for (let i = 0; i < 3; i++) {
    const a = plane.propAngle + (i * Math.PI * 2) / 3;
    ctx.beginPath();
    ctx.moveTo(0, -66);
    ctx.lineTo(Math.cos(a) * 88, -66 + Math.sin(a) * 25);
    ctx.stroke();
  }

  // Main wings with red tips and aileron lines.
  for (const side of [-1, 1]) {
    const wing = ctx.createLinearGradient(0, -14, 0, 48);
    wing.addColorStop(0, '#f6f1e3');
    wing.addColorStop(1, '#cfc4ab');
    polygon(ctx, [
      { x: side * 34, y: -12 }, { x: side * 232, y: 16 },
      { x: side * 236, y: 34 }, { x: side * 40, y: 40 },
    ], wing);
    polygon(ctx, [
      { x: side * 196, y: 10 }, { x: side * 232, y: 16 },
      { x: side * 236, y: 34 }, { x: side * 198, y: 31 },
    ], '#c93b32');
    ctx.strokeStyle = 'rgba(90,80,60,0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(side * 120, 2);
    ctx.lineTo(side * 128, 36);
    ctx.moveTo(side * 44, 26);
    ctx.lineTo(side * 228, 28);
    ctx.stroke();
    // Roundel on each wing.
    ctx.beginPath();
    ctx.arc(side * 158, 16, 15, 0, Math.PI * 2);
    ctx.fillStyle = '#274b73';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(side * 158, 16, 8.5, 0, Math.PI * 2);
    ctx.fillStyle = '#f2efe6';
    ctx.fill();
    ctx.beginPath();
    ctx.arc(side * 158, 16, 4, 0, Math.PI * 2);
    ctx.fillStyle = '#c93b32';
    ctx.fill();
  }

  // Tailplane.
  for (const side of [-1, 1]) {
    polygon(ctx, [
      { x: side * 14, y: 66 }, { x: side * 96, y: 82 },
      { x: side * 96, y: 96 }, { x: side * 16, y: 88 },
    ], '#e9e1cd');
    polygon(ctx, [
      { x: side * 76, y: 78 }, { x: side * 96, y: 82 },
      { x: side * 96, y: 96 }, { x: side * 76, y: 93 },
    ], '#c93b32');
  }

  // Fuselage: nose away at the top, tail toward the viewer at the bottom.
  const body = ctx.createLinearGradient(-34, 0, 34, 0);
  body.addColorStop(0, '#b9ac8f');
  body.addColorStop(0.32, '#f8f3e4');
  body.addColorStop(0.62, '#efe6d0');
  body.addColorStop(1, '#a99a7c');
  ctx.beginPath();
  ctx.moveTo(0, -84);
  ctx.bezierCurveTo(27, -80, 34, -44, 33, -6);
  ctx.bezierCurveTo(32, 40, 26, 78, 15, 98);
  ctx.lineTo(-15, 98);
  ctx.bezierCurveTo(-26, 78, -32, 40, -33, -6);
  ctx.bezierCurveTo(-34, -44, -27, -80, 0, -84);
  ctx.closePath();
  ctx.fillStyle = body;
  ctx.fill();
  // Red cheatline sweeping along the flank.
  ctx.strokeStyle = '#c93b32';
  ctx.lineWidth = 6;
  for (const side of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(side * 29, -34);
    ctx.quadraticCurveTo(side * 33, 22, side * 18, 88);
    ctx.stroke();
  }
  // Spinner.
  ctx.beginPath();
  ctx.ellipse(0, -80, 11, 8, 0, 0, Math.PI * 2);
  ctx.fillStyle = '#c93b32';
  ctx.fill();

  // Canopy with the pilot inside and a sun glint.
  const glass = ctx.createLinearGradient(-20, -56, 20, 6);
  glass.addColorStop(0, '#9fd0e8');
  glass.addColorStop(0.45, '#2c5878');
  glass.addColorStop(1, '#16324a');
  ctx.beginPath();
  ctx.moveTo(0, -60);
  ctx.bezierCurveTo(21, -56, 24, -24, 20, 4);
  ctx.bezierCurveTo(16, 20, -16, 20, -20, 4);
  ctx.bezierCurveTo(-24, -24, -21, -56, 0, -60);
  ctx.closePath();
  ctx.fillStyle = glass;
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, -22, 10.5, 0, Math.PI * 2);
  ctx.fillStyle = '#5b3a2a'; // pilot's helmet
  ctx.fill();
  ctx.beginPath();
  ctx.arc(0, -25, 10.5, Math.PI * 1.05, Math.PI * 1.95);
  ctx.strokeStyle = '#e8e2d2';
  ctx.lineWidth = 4;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)';
  ctx.lineWidth = 4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-13, -48);
  ctx.quadraticCurveTo(-17, -26, -12, -8);
  ctx.stroke();

  // Vertical fin in front of the rear fuselage, with registration.
  polygon(ctx, [
    { x: -6, y: 98 }, { x: -4, y: 26 }, { x: 3, y: 14 },
    { x: 8, y: 30 }, { x: 9, y: 98 },
  ], '#c93b32');
  ctx.fillStyle = '#f6f1e3';
  ctx.font = 'bold 13px "Segoe UI", sans-serif';
  ctx.textAlign = 'center';
  ctx.save();
  ctx.translate(1.5, 66);
  ctx.rotate(Math.PI / 2);
  ctx.fillText('SKY-1', 0, 4);
  ctx.restore();

  // Landing gear: legs, spats and wheels when down.
  if (plane.gearDown) {
    for (const side of [-1, 1]) {
      ctx.strokeStyle = '#4a4f56';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(side * 52, 34);
      ctx.lineTo(side * 66, 84);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(side * 68, 94, 10, 15, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#22262c';
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(side * 68, 94, 4.5, 7, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#c8ccd2';
      ctx.fill();
    }
    ctx.beginPath();
    ctx.ellipse(0, 104, 6, 9, 0, 0, Math.PI * 2);
    ctx.fillStyle = '#22262c';
    ctx.fill();
  }

  // Navigation lights: red port, green starboard, white tail strobe.
  const blink = (time % 1.1) < 0.14;
  const light = (x, y, colour, on) => {
    if (!on) return;
    ctx.beginPath();
    ctx.arc(x, y, 11, 0, Math.PI * 2);
    ctx.fillStyle = colour.replace('1)', '0.3)');
    ctx.fill();
    ctx.beginPath();
    ctx.arc(x, y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = colour;
    ctx.fill();
  };
  light(-234, 26, 'rgba(255,60,50,1)', true);
  light(234, 26, 'rgba(60,255,120,1)', true);
  light(0, 100, 'rgba(255,255,255,1)', blink);

  // Exhaust puffs at high throttle.
  if (plane.throttle > 0.55 && !plane.crashed) {
    ctx.fillStyle = 'rgba(210,214,218,0.4)';
    for (let i = 0; i < 3; i++) {
      const t = (time * 2.4 + i / 3) % 1;
      ctx.beginPath();
      ctx.arc(16 + t * 26, 84 + t * 44, 4 + t * 11, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

/** Cockpit framing: cowling, prop arc and canopy pillars around the HUD. */
function drawCockpit(ctx, w, h, plane) {
  const s = Math.min(w, h) / 720;
  ctx.save();
  ctx.translate(w / 2, h);
  ctx.scale(s, s);
  // Engine cowling.
  const cowl = ctx.createLinearGradient(-190, 0, 190, 0);
  cowl.addColorStop(0, '#8e2f28');
  cowl.addColorStop(0.5, '#d84a3e');
  cowl.addColorStop(1, '#8e2f28');
  ctx.beginPath();
  ctx.moveTo(-200, 0);
  ctx.quadraticCurveTo(-150, -168, -52, -196);
  ctx.lineTo(52, -196);
  ctx.quadraticCurveTo(150, -168, 200, 0);
  ctx.closePath();
  ctx.fillStyle = cowl;
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-52, -196);
  ctx.lineTo(52, -196);
  ctx.stroke();
  // Prop arc over the cowling.
  ctx.beginPath();
  ctx.ellipse(0, -196, 240, 62, 0, Math.PI, Math.PI * 2);
  ctx.strokeStyle = `rgba(52,58,66,${0.12 + plane.throttle * 0.2})`;
  ctx.lineWidth = 26;
  ctx.stroke();
  ctx.restore();
  // Canopy pillars and top frame.
  ctx.fillStyle = 'rgba(24,32,42,0.92)';
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(w * 0.055, 0);
  ctx.lineTo(w * 0.16, h);
  ctx.lineTo(0, h);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(w, 0);
  ctx.lineTo(w * 0.945, 0);
  ctx.lineTo(w * 0.84, h);
  ctx.lineTo(w, h);
  ctx.closePath();
  ctx.fill();
  ctx.fillRect(0, 0, w, h * 0.045);
}

// --- Frame assembly ---------------------------------------------------------------

/** Draw the whole 3D scene (the HUD is hud.js, drawn afterwards). */
export function drawScene(ctx, w, h, plane, mission, time, cameraMode) {
  const cam = makeCamera(plane, cameraMode, w, h);
  drawSky(ctx, w, h, cam, time);
  drawTerrain(ctx, w, h, cam);
  drawRunway(ctx, cam, time);
  drawCargoMeadow(ctx, cam, mission, time);

  // Depth-sort everything that stands up from the ground or floats.
  const items = [];
  const consider = (x, y, z, maxDist, draw) => {
    const p = project(cam, x, y, z);
    if (p && p.d > 4 && p.d < maxDist && Math.abs(p.x - cam.cx) < w * 0.95) {
      items.push({ d: p.d, draw });
    }
  };
  for (const tree of TREES) consider(tree.x, tree.y, tree.z, 1700, () => drawTree(ctx, cam, tree));
  for (const b of BUILDINGS) consider(b.x, 12, b.z, 3000, () => drawBuilding(ctx, cam, b));
  for (const b of HANGARS) consider(b.x, 10, b.z, 2600, () => drawBuilding(ctx, cam, b));
  consider(LIGHTHOUSE.x, LIGHTHOUSE.y, LIGHTHOUSE.z, 3400, () => drawLighthouse(ctx, cam, time));
  for (const cloud of CLOUDS) {
    const driftX = cloud.x + ((time * 7) % 900);
    consider(driftX, cloud.y, cloud.z, 5200, () => drawCloud(ctx, cam, { ...cloud, x: driftX }));
  }
  RINGS.forEach((ring, i) => consider(ring.x, ring.y, ring.z, 5200,
    () => drawRing(ctx, cam, ring, i, mission, time)));
  items.sort((a, b) => b.d - a.d);
  for (const item of items) item.draw();

  drawCargo(ctx, cam, mission);
  drawBirds(ctx, cam, time);
  if (cameraMode === 'cockpit') {
    drawCockpit(ctx, w, h, plane);
  } else {
    drawAircraftShadow(ctx, cam, plane);
    drawAircraft(ctx, w, h, plane, time);
  }
  // Gentle vignette to seat the scene.
  const vignette = ctx.createRadialGradient(w / 2, h / 2, h * 0.55, w / 2, h / 2, h * 1.05);
  vignette.addColorStop(0, 'rgba(10,20,34,0)');
  vignette.addColorStop(1, 'rgba(10,20,34,0.24)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
  return cam;
}
