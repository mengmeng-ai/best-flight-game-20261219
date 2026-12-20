// The courier run: take off, thread six rings around the island, drop the cargo
// crate into the meadow by the lighthouse, then bring the aircraft home and stop
// on the runway. Each stage scores, the clock always runs, and the final grade
// folds in time, fuel remaining and how much of the airframe is left.

import { CARGO_ZONE, onRunway, terrainHeight } from './world.js';

// Ring centres trace a lap of the island: north over the fields, east over the
// hills and the river, south past the town, west out to the coast.
export const RINGS = [
  { x: 0, y: 150, z: 820, name: 'North Fields' },
  { x: 580, y: 215, z: 1220, name: 'River Bend' },
  { x: 1180, y: 320, z: 720, name: 'East Hills' },
  { x: 1010, y: 275, z: -180, name: 'Town Approach' },
  { x: 360, y: 215, z: -760, name: 'South Pastures' },
  { x: -460, y: 185, z: -640, name: 'Coast Turn' },
];
export const RING_RADIUS = 36;

export function newMission() {
  return {
    stage: 'takeoff', // takeoff -> rings -> cargo -> landing -> done
    ringIndex: 0,
    score: 0,
    elapsed: 0,
    cargo: { state: 'aboard', x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, resetAt: 0 },
    message: '',
    messageUntil: 0,
    finished: null, // { grade, breakdown } once the run ends
  };
}

/** The current objective in one line, for the mission card. */
export function objectiveText(mission) {
  switch (mission.stage) {
    case 'takeoff': return 'Take off — full throttle (W), rotate at 65 kt';
    case 'rings': {
      const ring = RINGS[mission.ringIndex];
      return `Ring ${mission.ringIndex + 1} of ${RINGS.length}: ${ring.name}`;
    }
    case 'cargo': return 'Drop the crate (B) into the meadow by the lighthouse';
    case 'landing': return 'Land back on the runway and roll to a stop';
    case 'done': return 'Run complete — free flight, or R to fly it again';
    default: return '';
  }
}

/** Where the guidance marker points right now, or null when there is none. */
export function targetPoint(mission) {
  if (mission.stage === 'rings') return RINGS[mission.ringIndex];
  if (mission.stage === 'cargo') return { x: CARGO_ZONE.x, y: 30, z: CARGO_ZONE.z };
  if (mission.stage === 'landing') return { x: 0, y: 40, z: -430 };
  return null;
}

function announce(mission, text, time, seconds = 3.2) {
  mission.message = text;
  mission.messageUntil = time + seconds;
}

/** Release the crate from the aircraft with its current velocity. */
export function dropCargo(mission, plane, time) {
  if (mission.cargo.state !== 'aboard') return false;
  mission.cargo = {
    state: 'falling',
    x: plane.x, y: plane.y - 3, z: plane.z,
    vx: Math.sin(plane.heading) * plane.speed * 0.92,
    vy: plane.vy,
    vz: Math.cos(plane.heading) * plane.speed * 0.92,
    resetAt: 0,
  };
  announce(mission, 'Cargo away!', time, 2);
  return true;
}

/**
 * Advance the mission. `events` are flight events from flight.js plus a synthetic
 * 'liftoff' — this function appends its own scoring events for sound and banners.
 */
export function stepMission(mission, plane, dt, time, events) {
  if (mission.stage !== 'done') mission.elapsed += dt;

  for (const event of events) {
    if (event.type === 'liftoff' && mission.stage === 'takeoff') {
      mission.stage = 'rings';
      mission.score += 250;
      announce(mission, 'Airborne! +250 — first ring ahead', time);
      events.push({ type: 'score' });
    }
    if (event.type === 'touchdown' && mission.stage === 'landing' && event.paved) {
      announce(mission, `${event.verdict} — roll to a stop`, time);
    }
  }

  if (mission.stage === 'rings') {
    const ring = RINGS[mission.ringIndex];
    const dist = Math.hypot(plane.x - ring.x, plane.y - ring.y, plane.z - ring.z);
    if (dist < RING_RADIUS) {
      // Dead-centre passes pay double; brushing the rim still counts.
      const accuracy = 1 - dist / RING_RADIUS;
      const points = Math.round(300 + accuracy * 300);
      mission.score += points;
      mission.ringIndex += 1;
      events.push({ type: 'ring', points });
      if (mission.ringIndex >= RINGS.length) {
        mission.stage = 'cargo';
        announce(mission, `Course clear! +${points} — cargo meadow next`, time, 4);
      } else {
        announce(mission, `${ring.name} threaded! +${points}`, time);
      }
    }
  }

  // The crate falls with drag and a parachute that opens below 60 m.
  const cargo = mission.cargo;
  if (cargo.state === 'falling') {
    cargo.vy -= 9.81 * dt;
    const drag = cargo.y - terrainHeight(cargo.x, cargo.z) < 60 ? 2.6 : 0.25;
    cargo.vy = Math.max(cargo.vy, -drag * 6);
    cargo.vx *= (1 - dt * 0.35);
    cargo.vz *= (1 - dt * 0.35);
    cargo.x += cargo.vx * dt;
    cargo.y += cargo.vy * dt;
    cargo.z += cargo.vz * dt;
    const ground = terrainHeight(cargo.x, cargo.z);
    if (cargo.y <= ground + 1) {
      cargo.y = ground + 1;
      const offTarget = Math.hypot(cargo.x - CARGO_ZONE.x, cargo.z - CARGO_ZONE.z);
      if (mission.stage === 'cargo' && offTarget <= CARGO_ZONE.radius) {
        const points = Math.round(600 + (1 - offTarget / CARGO_ZONE.radius) * 400);
        mission.score += points;
        mission.stage = 'landing';
        cargo.state = 'delivered';
        announce(mission, `Cargo delivered, ${Math.round(offTarget)} m from centre! +${points}`, time, 4.5);
        events.push({ type: 'cargoDelivered', points });
      } else {
        cargo.state = 'missed';
        cargo.resetAt = time + 6;
        announce(mission, offTarget > CARGO_ZONE.radius
          ? `Missed the meadow by ${Math.round(offTarget - CARGO_ZONE.radius)} m — spare crate loading…`
          : 'Crate down — but the rings come first', time, 4);
        events.push({ type: 'cargoMissed' });
      }
    }
  } else if (cargo.state === 'missed' && time >= cargo.resetAt && mission.stage === 'cargo') {
    cargo.state = 'aboard';
    announce(mission, 'Spare crate aboard — line up again', time);
  }

  // Home and stopped on the pavement ends the run.
  if (mission.stage === 'landing' && !plane.airborne && plane.speed < 2.5
      && onRunway(plane.x, plane.z) && !plane.crashed) {
    mission.stage = 'done';
    const timeBonus = Math.max(0, Math.round(1200 - mission.elapsed * 2.2));
    const fuelBonus = Math.round(plane.fuel * 4);
    const hullBonus = Math.round(plane.health * 5);
    mission.score += 500 + timeBonus + fuelBonus + hullBonus;
    mission.finished = {
      grade: gradeFor(mission.score),
      breakdown: [
        ['Landing', 500], ['Time bonus', timeBonus],
        ['Fuel remaining', fuelBonus], ['Airframe intact', hullBonus],
      ],
    };
    events.push({ type: 'complete' });
  }
}

/**
 * Where the crate would land if dropped this instant, simulated with the same
 * drag and parachute rules as the real fall. The HUD draws it as a bombsight
 * marker during the cargo stage, so the drop is aimed, not guessed.
 */
export function predictedCargoImpact(plane) {
  let x = plane.x;
  let y = plane.y - 3;
  let z = plane.z;
  let vx = Math.sin(plane.heading) * plane.speed * 0.92;
  let vy = plane.vy;
  let vz = Math.cos(plane.heading) * plane.speed * 0.92;
  const dt = 0.12;
  for (let i = 0; i < 240; i++) {
    vy -= 9.81 * dt;
    const drag = y - terrainHeight(x, z) < 60 ? 2.6 : 0.25;
    vy = Math.max(vy, -drag * 6);
    vx *= (1 - dt * 0.35);
    vz *= (1 - dt * 0.35);
    x += vx * dt;
    y += vy * dt;
    z += vz * dt;
    if (y <= terrainHeight(x, z) + 1) break;
  }
  return { x, y: terrainHeight(x, z) + 1, z };
}

function gradeFor(score) {
  if (score >= 5200) return 'S — Sky Courier legend';
  if (score >= 4400) return 'A — First-class courier';
  if (score >= 3500) return 'B — Reliable delivery';
  if (score >= 2600) return 'C — Delivered, eventually';
  return 'D — The crate survived, mostly';
}

/** mm:ss for the mission clock. */
export function formatTime(seconds) {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}
