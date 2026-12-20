// The instrument panel and overlays: a lit bottom panel with artificial
// horizon, airspeed and altimeter dials, fuel and throttle bars and gear/flap
// lamps; a compass tape across the top; the mission card, minimap and target
// marker; and the title, pause, help and end-of-run screens. All canvas-drawn,
// all readable at screenshot size.

import { RUNWAY, TOWN, CARGO_ZONE, terrainHeight } from './world.js';
import { RINGS, objectiveText, targetPoint, formatTime, predictedCargoImpact } from './missions.js';
import { knots, altitudeFeet, headingDegrees, stallSpeed } from './flight.js';
import { project } from './render.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const PANEL = 'rgba(13,22,34,0.88)';
const LIT = '#ffd98a';
const INK = '#eef3f7';
const DIM = '#9fb4c4';

function roundRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function label(ctx, text, x, y, size, colour = DIM, align = 'center', weight = '600') {
  ctx.fillStyle = colour;
  ctx.font = `${weight} ${size}px "Segoe UI", system-ui, sans-serif`;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  ctx.fillText(text, x, y);
}

/** A round dial with ticks, numbers and a needle. value/max in dial units. */
function dial(ctx, cx, cy, r, value, max, title, unit, redFrom = null) {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = '#101c28';
  ctx.fill();
  ctx.strokeStyle = '#3d5468';
  ctx.lineWidth = 2;
  ctx.stroke();
  const start = Math.PI * 0.75;
  const sweep = Math.PI * 1.5;
  if (redFrom !== null) {
    ctx.beginPath();
    ctx.arc(cx, cy, r - 4, start + sweep * (redFrom / max), start + sweep);
    ctx.strokeStyle = '#e04a3e';
    ctx.lineWidth = 4;
    ctx.stroke();
  }
  ctx.fillStyle = INK;
  ctx.font = `600 ${Math.max(9, r * 0.3)}px "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i <= 6; i++) {
    const a = start + sweep * (i / 6);
    const tx = cx + Math.cos(a) * (r - 13);
    const ty = cy + Math.sin(a) * (r - 13);
    if (i > 0 && i < 6) ctx.fillText(String(Math.round((max * i) / 6)), tx, ty);
    ctx.strokeStyle = DIM;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (r - 5), cy + Math.sin(a) * (r - 5));
    ctx.lineTo(cx + Math.cos(a) * (r - 8), cy + Math.sin(a) * (r - 8));
    ctx.stroke();
  }
  const a = start + sweep * clamp(value / max, 0, 1);
  ctx.strokeStyle = LIT;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - Math.cos(a) * r * 0.18, cy - Math.sin(a) * r * 0.18);
  ctx.lineTo(cx + Math.cos(a) * (r - 17), cy + Math.sin(a) * (r - 17));
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 4, 0, Math.PI * 2);
  ctx.fillStyle = LIT;
  ctx.fill();
  label(ctx, title, cx, cy + r * 0.36, Math.max(8, r * 0.22), DIM);
  label(ctx, unit, cx, cy + r * 0.64, Math.max(9, r * 0.3), LIT, 'center', '800');
}

/** Artificial horizon: sky/ground ball that pitches and banks with the plane. */
function horizon(ctx, cx, cy, r, plane) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  ctx.translate(cx, cy);
  ctx.rotate(-plane.roll);
  const pitchPx = plane.pitch * r * 1.5;
  ctx.fillStyle = '#3f83c4';
  ctx.fillRect(-r * 1.6, -r * 1.6 + pitchPx, r * 3.2, r * 1.6);
  ctx.fillStyle = '#7a5a36';
  ctx.fillRect(-r * 1.6, pitchPx, r * 3.2, r * 1.6);
  ctx.strokeStyle = '#f2f2ea';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(-r * 1.6, pitchPx);
  ctx.lineTo(r * 1.6, pitchPx);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(242,242,234,0.7)';
  ctx.lineWidth = 1.5;
  for (const deg of [-20, -10, 10, 20]) {
    const y = pitchPx - deg * r * 0.026;
    const half = deg % 20 === 0 ? r * 0.42 : r * 0.26;
    ctx.beginPath();
    ctx.moveTo(-half, y);
    ctx.lineTo(half, y);
    ctx.stroke();
  }
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.strokeStyle = '#3d5468';
  ctx.lineWidth = 2;
  ctx.stroke();
  // Fixed aircraft symbol.
  ctx.strokeStyle = LIT;
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(cx - r * 0.62, cy);
  ctx.lineTo(cx - r * 0.2, cy);
  ctx.lineTo(cx - r * 0.2, cy + r * 0.16);
  ctx.moveTo(cx + r * 0.62, cy);
  ctx.lineTo(cx + r * 0.2, cy);
  ctx.lineTo(cx + r * 0.2, cy + r * 0.16);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(cx, cy, 3, 0, Math.PI * 2);
  ctx.fillStyle = LIT;
  ctx.fill();
  label(ctx, 'ATTITUDE', cx, cy + r + 11, 9, DIM);
}

/** A labelled horizontal bar (fuel, throttle, hull). */
function bar(ctx, x, y, w, frac, colour, title, valueText) {
  label(ctx, title, x, y - 1, 10, DIM, 'left');
  label(ctx, valueText, x + w, y - 1, 10, LIT, 'right');
  roundRect(ctx, x, y + 7, w, 9, 4);
  ctx.fillStyle = '#1c2c3c';
  ctx.fill();
  if (frac > 0.005) {
    roundRect(ctx, x, y + 7, Math.max(9, w * clamp(frac, 0, 1)), 9, 4);
    ctx.fillStyle = colour;
    ctx.fill();
  }
}

function drawPanel(ctx, w, h, plane, mission) {
  const panelH = Math.max(104, h * 0.165);
  const y0 = h - panelH;
  const grad = ctx.createLinearGradient(0, y0, 0, h);
  grad.addColorStop(0, 'rgba(16,28,42,0.92)');
  grad.addColorStop(1, 'rgba(8,15,24,0.96)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, y0, w, panelH);
  ctx.fillStyle = '#c93b32';
  ctx.fillRect(0, y0, w, 3);

  const cy = y0 + panelH / 2 - 4;
  const r = panelH * 0.36;
  const cx = w / 2;
  horizon(ctx, cx, cy, r, plane);
  dial(ctx, cx - r * 2.55, cy, r, knots(plane), 180, 'AIRSPEED', `${Math.round(knots(plane))} kt`,
    stallSpeed(plane) * 1.944);
  dial(ctx, cx + r * 2.55, cy, r, altitudeFeet(plane) % 1000, 1000, 'ALTITUDE',
    `${Math.round(altitudeFeet(plane))} ft`);

  // Left block: throttle and fuel. Right block: hull and vertical speed.
  const barW = Math.min(190, w * 0.17);
  bar(ctx, 26, y0 + 26, barW, plane.throttle, '#e8a33d', 'THROTTLE',
    `${Math.round(plane.throttle * 100)}%`);
  bar(ctx, 26, y0 + 62, barW, plane.fuel / 100,
    plane.fuel < 18 ? '#e04a3e' : '#57b06a', 'FUEL', `${Math.round(plane.fuel)}%`);
  bar(ctx, w - 26 - barW, y0 + 26, barW, plane.health / 100,
    plane.health < 40 ? '#e04a3e' : '#4a90c4', 'AIRFRAME', `${Math.round(plane.health)}%`);
  const vsFpm = Math.round(plane.vy * 196.85 / 50) * 50;
  label(ctx, 'VERT SPEED', w - 26 - barW, y0 + 61, 10, DIM, 'left');
  label(ctx, `${vsFpm >= 0 ? '+' : ''}${vsFpm} fpm`, w - 26, y0 + 61, 13,
    Math.abs(vsFpm) > 900 ? '#ff9a8a' : LIT, 'right', '700');

  // Gear and flap lamps between the dials and the bars.
  const lamp = (x, text, on, colour) => {
    roundRect(ctx, x - 30, y0 + panelH - 30, 60, 19, 5);
    ctx.fillStyle = on ? colour : '#1c2c3c';
    ctx.fill();
    label(ctx, text, x, y0 + panelH - 20, 10.5, on ? '#101c28' : DIM, 'center', '800');
  };
  lamp(cx - r * 4.35, plane.gearDown ? 'GEAR ▼' : 'GEAR ▲', plane.gearDown, '#57d977');
  lamp(cx + r * 4.35, `FLAP ${plane.flaps}`, plane.flaps > 0, '#ffd98a');
  void mission;
}

function drawCompass(ctx, w, plane) {
  const tapeW = Math.min(430, w * 0.42);
  const x0 = w / 2 - tapeW / 2;
  const y0 = 14;
  roundRect(ctx, x0, y0, tapeW, 40, 9);
  ctx.fillStyle = PANEL;
  ctx.fill();
  ctx.strokeStyle = 'rgba(120,160,190,0.5)';
  ctx.lineWidth = 1;
  ctx.stroke();
  const heading = headingDegrees(plane);
  const pxPerDeg = tapeW / 110;
  ctx.save();
  roundRect(ctx, x0, y0, tapeW, 40, 9);
  ctx.clip();
  const names = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
  for (let deg = -60; deg <= 60; deg += 5) {
    const bearing = ((Math.round((heading + deg) / 5) * 5) % 360 + 360) % 360;
    const offset = ((bearing - heading + 540) % 360) - 180;
    const x = w / 2 + offset * pxPerDeg;
    if (x < x0 + 6 || x > x0 + tapeW - 6) continue;
    const major = bearing % 45 === 0;
    ctx.strokeStyle = major ? LIT : DIM;
    ctx.lineWidth = major ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(x, y0 + 26);
    ctx.lineTo(x, y0 + (major ? 32 : 30));
    ctx.stroke();
    if (major) label(ctx, names[bearing], x, y0 + 14, 14, bearing === 0 ? '#ff8a7a' : INK, 'center', '800');
    else if (bearing % 30 === 0) label(ctx, String(bearing / 10).padStart(2, '0'), x, y0 + 14, 10, DIM);
  }
  ctx.restore();
  // Centre caret and digital heading.
  ctx.beginPath();
  ctx.moveTo(w / 2 - 7, y0 + 40);
  ctx.lineTo(w / 2 + 7, y0 + 40);
  ctx.lineTo(w / 2, y0 + 49);
  ctx.closePath();
  ctx.fillStyle = LIT;
  ctx.fill();
  roundRect(ctx, w / 2 - 34, y0 + 50, 68, 22, 6);
  ctx.fillStyle = PANEL;
  ctx.fill();
  label(ctx, `${String(Math.round(heading)).padStart(3, '0')}°`, w / 2, y0 + 61, 14, LIT, 'center', '800');
}

function drawMissionCard(ctx, mission, plane) {
  const x = 16;
  const y = 14;
  const w = 322;
  roundRect(ctx, x, y, w, 96, 11);
  ctx.fillStyle = PANEL;
  ctx.fill();
  ctx.strokeStyle = 'rgba(120,160,190,0.5)';
  ctx.stroke();
  label(ctx, '✈ SKY COURIER — RING RUN', x + 14, y + 19, 13, LIT, 'left', '800');
  // Objective, wrapped by hand into two lines at most.
  const text = objectiveText(mission);
  ctx.font = '600 13.5px "Segoe UI", sans-serif';
  const words = text.split(' ');
  const lines = [''];
  for (const word of words) {
    if (ctx.measureText(`${lines[lines.length - 1]} ${word}`).width > w - 28 && lines.length < 2) {
      lines.push(word);
    } else {
      lines[lines.length - 1] = `${lines[lines.length - 1]} ${word}`.trim();
    }
  }
  lines.forEach((line, i) => label(ctx, line, x + 14, y + 42 + i * 17, 13.5, INK, 'left'));
  // Ring pips.
  RINGS.forEach((ring, i) => {
    const px = x + 20 + i * 24;
    ctx.beginPath();
    ctx.arc(px, y + 82, 7, 0, Math.PI * 2);
    ctx.fillStyle = i < mission.ringIndex ? '#57d977'
      : (mission.stage === 'rings' && i === mission.ringIndex ? '#ffc233' : '#33506a');
    ctx.fill();
    label(ctx, String(i + 1), px, y + 82, 9, '#0d1622', 'center', '800');
    void ring;
  });
  label(ctx, `SCORE ${mission.score}`, x + w - 14, y + 74, 15, LIT, 'right', '800');
  label(ctx, `⏱ ${formatTime(mission.elapsed)}`, x + w - 14, y + 92, 12, DIM, 'right');
  void plane;
}

// The island landmass is rendered once to an offscreen canvas; per frame the
// minimap only blits it and draws the moving markers.
let minimapBase = null;
function buildMinimapBase(size) {
  const base = document.createElement('canvas');
  base.width = size;
  base.height = size;
  const bctx = base.getContext('2d');
  bctx.fillStyle = '#18344a'; // sea
  bctx.fillRect(0, 0, size, size);
  const cells = 42;
  for (let i = 0; i < cells; i++) {
    for (let j = 0; j < cells; j++) {
      const wx = -2400 + (i + 0.5) * (4800 / cells);
      const wz = -2400 + (j + 0.5) * (4800 / cells);
      const hgt = terrainHeight(wx, wz);
      if (hgt < 1.2) continue;
      bctx.fillStyle = hgt > 200 ? '#c9ccd2' : hgt > 90 ? '#7d9a6d' : '#8fbc72';
      bctx.fillRect((i * size) / cells, size - ((j + 1) * size) / cells,
        size / cells + 1, size / cells + 1);
    }
  }
  return base;
}

function drawMinimap(ctx, w, plane, mission) {
  const size = 168;
  const x0 = w - size - 16;
  const y0 = 14;
  if (!minimapBase) minimapBase = buildMinimapBase(size);
  ctx.save();
  roundRect(ctx, x0, y0, size, size, 12);
  ctx.clip();
  ctx.globalAlpha = 0.94;
  ctx.drawImage(minimapBase, x0, y0);
  ctx.globalAlpha = 1;
  // World -2400..2400 in both axes maps onto the square, north up.
  const mapX = (x) => x0 + ((x + 2400) / 4800) * size;
  const mapY = (z) => y0 + size - ((z + 2400) / 4800) * size;
  // Town, runway, cargo meadow.
  ctx.fillStyle = '#c8b8a2';
  ctx.beginPath();
  ctx.arc(mapX(TOWN.x), mapY(TOWN.z), 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#2c3138';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(mapX(RUNWAY.x), mapY(RUNWAY.z0));
  ctx.lineTo(mapX(RUNWAY.x), mapY(RUNWAY.z1));
  ctx.stroke();
  ctx.strokeStyle = '#e04a3e';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(mapX(CARGO_ZONE.x), mapY(CARGO_ZONE.z), 7, 0, Math.PI * 2);
  ctx.stroke();
  // Rings.
  RINGS.forEach((ring, i) => {
    ctx.beginPath();
    ctx.arc(mapX(ring.x), mapY(ring.z), i === mission.ringIndex && mission.stage === 'rings' ? 6 : 4, 0, Math.PI * 2);
    ctx.fillStyle = i < mission.ringIndex ? '#57d977'
      : (mission.stage === 'rings' && i === mission.ringIndex ? '#ffc233' : '#46c8eb');
    ctx.fill();
  });
  // Aircraft arrow.
  ctx.save();
  ctx.translate(mapX(clamp(plane.x, -2400, 2400)), mapY(clamp(plane.z, -2400, 2400)));
  ctx.rotate(plane.heading);
  ctx.beginPath();
  ctx.moveTo(0, -9);
  ctx.lineTo(6, 7);
  ctx.lineTo(0, 3.5);
  ctx.lineTo(-6, 7);
  ctx.closePath();
  ctx.fillStyle = '#ffffff';
  ctx.strokeStyle = '#c93b32';
  ctx.lineWidth = 1.6;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
  ctx.restore();
  roundRect(ctx, x0, y0, size, size, 12);
  ctx.strokeStyle = 'rgba(120,160,190,0.6)';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  label(ctx, 'N', x0 + size - 13, y0 + 13, 12, INK, 'center', '800');
}

/** Diamond marker over the current target, clamped to the screen edge. */
function drawTargetMarker(ctx, w, h, cam, plane, mission, time) {
  const target = targetPoint(mission);
  if (!target) return;
  const dist = Math.hypot(plane.x - target.x, plane.y - target.y, plane.z - target.z);
  const p = project(cam, target.x, target.y, target.z);
  let mx;
  let my;
  let offScreen = false;
  if (p && p.x > 50 && p.x < w - 50 && p.y > 90 && p.y < h - 150) {
    mx = p.x; my = p.y;
  } else {
    // Bearing arrow around the centre when the target is out of frame.
    const bearing = Math.atan2(target.x - plane.x, target.z - plane.z);
    let rel = bearing - plane.heading;
    while (rel > Math.PI) rel -= Math.PI * 2;
    while (rel < -Math.PI) rel += Math.PI * 2;
    mx = clamp(w / 2 + Math.sin(rel) * w * 0.4, 56, w - 56);
    my = clamp(h * 0.42 - Math.cos(rel) * h * 0.2 + (p ? clamp(p.y - h * 0.42, -h * 0.24, h * 0.24) : h * 0.2), 100, h - 170);
    offScreen = true;
  }
  const pulse = 1 + 0.14 * Math.sin(time * 5);
  ctx.save();
  ctx.translate(mx, my);
  ctx.rotate(Math.PI / 4);
  ctx.strokeStyle = '#ffc233';
  ctx.lineWidth = 3;
  ctx.shadowColor = '#ffc233';
  ctx.shadowBlur = 10;
  const r = 13 * pulse;
  ctx.strokeRect(-r / 1.4, -r / 1.4, r * 1.42, r * 1.42);
  ctx.restore();
  const distText = dist > 1000 ? `${(dist / 1000).toFixed(1)} km` : `${Math.round(dist)} m`;
  label(ctx, offScreen ? `➤ ${distText}` : distText, mx, my + 26, 13, '#ffe1a0', 'center', '800');
}

function drawWarnings(ctx, w, h, plane, time) {
  const warnings = [];
  if (plane.stalled && plane.airborne) warnings.push(['⚠ STALL — nose down, add power', '#ff5a4a']);
  if (plane.fuel <= 0) warnings.push(['⛽ FUEL EXHAUSTED — glide home', '#ff5a4a']);
  else if (plane.fuel < 15) warnings.push(['⛽ LOW FUEL', '#ffb04a']);
  const ground = terrainHeight(plane.x, plane.z);
  if (plane.airborne && plane.y - ground < 55 && plane.vy < -6) {
    warnings.push(['⚠ PULL UP', '#ff5a4a']);
  }
  if (plane.airborne && !plane.gearDown && plane.y - ground < 120 && plane.vy < 0) {
    warnings.push(['⚠ GEAR UP', '#ffb04a']);
  }
  warnings.forEach(([text, colour], i) => {
    if ((time * 2 + i) % 1 > 0.78 && text.includes('STALL')) return; // flash
    const y = h * 0.24 + i * 34;
    ctx.font = '800 21px "Segoe UI", sans-serif';
    const tw = ctx.measureText(text).width + 34;
    roundRect(ctx, w / 2 - tw / 2, y - 16, tw, 32, 8);
    ctx.fillStyle = 'rgba(40,10,8,0.72)';
    ctx.fill();
    label(ctx, text, w / 2, y, 21, colour, 'center', '800');
  });
}

/** Centre reticle plus the transient mission banner. */
function drawCentre(ctx, w, h, mission, time) {
  ctx.strokeStyle = 'rgba(238,243,247,0.75)';
  ctx.lineWidth = 2;
  const cx = w / 2;
  const cy = h * 0.46;
  ctx.beginPath();
  ctx.arc(cx, cy, 17, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  for (const [dx, dy] of [[-30, 0], [30, 0], [0, -30], [0, 30]]) {
    ctx.moveTo(cx + dx * 0.72, cy + dy * 0.72);
    ctx.lineTo(cx + dx, cy + dy);
  }
  ctx.stroke();
  if (mission.message && time < mission.messageUntil) {
    const fade = clamp((mission.messageUntil - time) / 0.5, 0, 1);
    ctx.globalAlpha = fade;
    ctx.font = '800 27px "Segoe UI", sans-serif';
    const tw = ctx.measureText(mission.message).width + 48;
    roundRect(ctx, w / 2 - tw / 2, h * 0.155, tw, 46, 12);
    ctx.fillStyle = 'rgba(13,26,40,0.85)';
    ctx.fill();
    ctx.strokeStyle = '#ffc233';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    label(ctx, mission.message, w / 2, h * 0.155 + 23, 27, '#ffe9b0', 'center', '800');
    ctx.globalAlpha = 1;
  }
}

/** Bombsight: predicted crate impact point while the cargo stage is live. */
function drawCargoSight(ctx, cam, plane, mission, time) {
  if (mission.stage !== 'cargo' || mission.cargo.state !== 'aboard' || !plane.airborne) return;
  const impact = predictedCargoImpact(plane);
  const p = project(cam, impact.x, impact.y, impact.z);
  if (!p) return;
  const onTarget = Math.hypot(impact.x - CARGO_ZONE.x, impact.z - CARGO_ZONE.z) <= CARGO_ZONE.radius;
  const colour = onTarget ? '#57d977' : '#ffb04a';
  const r = 16 + 3 * Math.sin(time * 6);
  ctx.strokeStyle = colour;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(p.x - r - 8, p.y);
  ctx.lineTo(p.x - 5, p.y);
  ctx.moveTo(p.x + 5, p.y);
  ctx.lineTo(p.x + r + 8, p.y);
  ctx.moveTo(p.x, p.y - r - 8);
  ctx.lineTo(p.x, p.y - 5);
  ctx.moveTo(p.x, p.y + 5);
  ctx.lineTo(p.x, p.y + r + 8);
  ctx.stroke();
  label(ctx, onTarget ? 'DROP! (B)' : 'crate lands here', p.x, p.y + r + 16, 12, colour, 'center', '800');
}

/** Everything drawn over the 3D scene during play. */
export function drawHud(ctx, w, h, cam, plane, mission, time) {
  drawCompass(ctx, w, plane);
  drawMissionCard(ctx, mission, plane);
  drawMinimap(ctx, w, plane, mission);
  drawTargetMarker(ctx, w, h, cam, plane, mission, time);
  drawCargoSight(ctx, cam, plane, mission, time);
  drawCentre(ctx, w, h, mission, time);
  drawWarnings(ctx, w, h, plane, time);
  drawPanel(ctx, w, h, plane, mission);
}

// --- Screens -------------------------------------------------------------------

const CONTROLS = [
  ['W / S or Shift / Ctrl', 'Throttle'],
  ['↓ / ↑  (pull / push)', 'Pitch: climb / dive'],
  ['← / →', 'Bank left / right'],
  ['A / D', 'Rudder, steering'],
  ['Drag mouse', 'Stick steering'],
  ['F', 'Flaps'],
  ['G', 'Landing gear'],
  ['B', 'Drop the cargo'],
  ['Space (held)', 'Wheel brakes'],
  ['C', 'Camera view'],
  ['P', 'Pause'], ['R', 'Restart'], ['M', 'Mute'],
];

function screenPanel(ctx, w, h, title, subtitle) {
  ctx.fillStyle = 'rgba(8,18,30,0.45)';
  ctx.fillRect(0, 0, w, h);
  const pw = Math.min(640, w * 0.86);
  const ph = Math.min(560, h * 0.88);
  const x = (w - pw) / 2;
  const y = (h - ph) / 2;
  roundRect(ctx, x, y, pw, ph, 18);
  const grad = ctx.createLinearGradient(0, y, 0, y + ph);
  grad.addColorStop(0, 'rgba(17,34,52,0.96)');
  grad.addColorStop(1, 'rgba(10,20,34,0.96)');
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = '#c93b32';
  ctx.lineWidth = 3;
  ctx.stroke();
  label(ctx, title, w / 2, y + 52, 40, '#ffffff', 'center', '900');
  label(ctx, subtitle, w / 2, y + 90, 16.5, LIT, 'center', '600');
  return { x, y, pw, ph };
}

export function drawTitle(ctx, w, h, time) {
  const { x, y, pw, ph } = screenPanel(ctx, w, h, '✈ SKY COURIER',
    'Ring Run — one aircraft, one island, one delivery');
  label(ctx, 'Take off, thread the six golden rings around Aurelia, drop the crate',
    w / 2, y + 124, 15, INK);
  label(ctx, 'into the lighthouse meadow, then land home. Mind your fuel and airspeed.',
    w / 2, y + 146, 15, INK);
  const colX = [x + 56, x + pw / 2 + 26];
  CONTROLS.forEach(([key, what], i) => {
    const col = i < 7 ? 0 : 1;
    const row = i < 7 ? i : i - 7;
    const ly = y + 186 + row * 30;
    roundRect(ctx, colX[col] - 8, ly - 12, 168, 24, 6);
    ctx.fillStyle = '#1e3448';
    ctx.fill();
    label(ctx, key, colX[col] + 76, ly, 12.5, LIT, 'center', '700');
    label(ctx, what, colX[col] + 168, ly, 12.5, INK, 'left');
  });
  if ((time % 1.6) < 1.15) {
    label(ctx, '▶  Press ENTER or click to start the engine', w / 2, y + ph - 40, 19, '#57d977', 'center', '800');
  }
}

export function drawPause(ctx, w, h) {
  const { y } = screenPanel(ctx, w, h, '⏸ PAUSED', 'The island waits');
  label(ctx, 'P or Esc to resume · R to restart · H for controls', w / 2, y + 170, 17, INK);
}

export function drawHelp(ctx, w, h) {
  const { x, y, pw } = screenPanel(ctx, w, h, 'CONTROLS', 'Fly the aircraft, not the keyboard');
  CONTROLS.forEach(([key, what], i) => {
    const ly = y + 140 + i * 30;
    label(ctx, key, x + pw * 0.42, ly, 14, LIT, 'right', '700');
    label(ctx, what, x + pw * 0.46, ly, 14, INK, 'left');
  });
  label(ctx, 'H to close', w / 2, y + 140 + CONTROLS.length * 30 + 14, 14, DIM);
}

export function drawEnd(ctx, w, h, plane, mission, crashed, verdict) {
  const done = mission.stage === 'done';
  const { y, ph } = screenPanel(ctx, w, h,
    done ? '🏆 DELIVERY COMPLETE' : '💥 AIRCRAFT DOWN',
    done ? mission.finished.grade : (verdict || 'The run ends here'));
  const lines = done
    ? [...mission.finished.breakdown.map(([k, v]) => [k, `+${v}`]),
       ['Final score', String(mission.score)],
       ['Time', formatTime(mission.elapsed)],
       ['Fuel left', `${Math.round(plane.fuel)}%`]]
    : [['Score banked', String(mission.score)],
       ['Rings threaded', `${mission.ringIndex} of ${RINGS.length}`],
       ['Time flown', formatTime(mission.elapsed)]];
  lines.forEach(([k, v], i) => {
    const ly = y + 150 + i * 34;
    label(ctx, k, w / 2 - 24, ly, 17, DIM, 'right');
    label(ctx, v, w / 2 + 24, ly, 17, i === lines.length - (done ? 3 : 0) ? LIT : INK, 'left', '800');
  });
  label(ctx, done ? 'Keep flying free, or press R for another run'
    : 'Press R to roll a fresh aircraft out of the hangar',
  w / 2, y + ph - 44, 16, '#57d977', 'center', '700');
  void crashed;
}
