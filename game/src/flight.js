// The flight model: a forgiving arcade simulation with real discipline in it.
// Throttle sets thrust against drag, pitching trades speed for height, banking
// turns the aircraft, and flying too slowly stalls the wing. Fuel burns with
// throttle, hard arrivals bend the airframe, and the gear and flaps matter
// exactly when you would expect them to.

import { terrainHeight, onRunway, RUNWAY } from './world.js';

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const GRAVITY = 9.81;
export const STALL_SPEED = 27; // m/s, clean wing
export const ROTATE_SPEED = 33;

export function newAircraft() {
  return {
    x: RUNWAY.x, y: RUNWAY.elevation + 2.2, z: -350,
    heading: 0, pitch: 0, roll: 0,
    speed: 0, vy: 0, throttle: 0,
    fuel: 100, health: 100,
    gearDown: true, flaps: 0, // flaps: 0 clean, 1 takeoff, 2 landing
    airborne: false, stalled: false, crashed: false,
    propAngle: 0, touchdown: null, // last landing report for the HUD
  };
}

/** Stall speed with the current flap setting. */
export function stallSpeed(plane) {
  return STALL_SPEED - plane.flaps * 3.5;
}

/**
 * Advance the aircraft one step. `axes` comes from input.js; `events` collects
 * things the main loop should announce or score ('liftoff', 'touchdown',
 * 'crash', 'splash'). Returns nothing; mutates the plane.
 */
export function stepFlight(plane, axes, dt, time, events) {
  if (plane.crashed) {
    plane.speed = Math.max(0, plane.speed - 18 * dt);
    plane.propAngle += plane.speed * dt * 0.4;
    return;
  }

  // Throttle lever moves at a human pace; an empty tank means a glider.
  plane.throttle = clamp(plane.throttle + axes.throttle * 0.55 * dt, 0, 1);
  const enginePower = plane.fuel > 0 ? plane.throttle : 0;
  if (plane.fuel > 0) plane.fuel = Math.max(0, plane.fuel - dt * (0.12 + enginePower * 0.42));
  plane.propAngle += dt * (4 + enginePower * 46 + plane.speed * 0.25);

  const groundY = terrainHeight(plane.x, plane.z);
  const clearance = plane.y - groundY;

  if (!plane.airborne) {
    // Rolling on the ground: steer with rudder, pitch only once fast enough.
    plane.roll += (0 - plane.roll) * Math.min(1, dt * 6);
    const steer = (axes.rudder + axes.roll * 0.6) * clamp(plane.speed / 22, 0, 1);
    plane.heading += steer * 0.55 * dt * (plane.speed > 1 ? 1 : 0);
    const thrust = enginePower * 13.5;
    const drag = 0.0016 * plane.speed * plane.speed + plane.flaps * 0.35;
    const rolling = onRunway(plane.x, plane.z) ? 0.35 : 2.4; // grass grabs
    plane.speed = Math.max(0, plane.speed + (thrust - drag - rolling) * dt);
    if (axes.brake) plane.speed = Math.max(0, plane.speed - 11 * dt);
    plane.pitch = clamp(plane.pitch + axes.pitch * 0.5 * dt, 0, 0.16);
    if (axes.pitch <= 0) plane.pitch = Math.max(0, plane.pitch - dt * 0.4);
    plane.y = groundY + 2.2;
    plane.vy = 0;
    plane.stalled = false;
    // Liftoff: rotated, fast enough, wing carrying the weight.
    if (plane.speed > ROTATE_SPEED - plane.flaps * 3 && plane.pitch > 0.045) {
      plane.airborne = true;
      plane.vy = 2.5;
      events.push({ type: 'liftoff' });
    }
  } else {
    // Control authority fades as the wing approaches the stall.
    const authority = clamp(plane.speed / 42, 0.35, 1.15);
    plane.pitch = clamp(plane.pitch + axes.pitch * 0.85 * authority * dt, -0.62, 0.55);
    plane.roll = clamp(plane.roll + axes.roll * 1.9 * authority * dt, -1.25, 1.25);
    if (axes.roll === 0) plane.roll += (0 - plane.roll) * Math.min(1, dt * 0.9);
    // Banked lift turns the nose; rudder yaws it directly.
    const turnRate = (Math.tan(clamp(plane.roll, -1.1, 1.1)) * GRAVITY) / Math.max(24, plane.speed);
    plane.heading += (turnRate + axes.rudder * 0.22 * authority) * dt;

    plane.stalled = plane.speed < stallSpeed(plane);
    if (plane.stalled) {
      // The nose drops and the aircraft mushes downward until speed returns.
      plane.pitch = clamp(plane.pitch - dt * 0.75, -0.5, 0.55);
      plane.roll += Math.sin(time * 7) * dt * 0.35; // buffet
    }

    // Energy: thrust and drag along the flight path, gravity helping or taxing.
    const thrust = enginePower * 13.5;
    const drag = 0.00155 * plane.speed * plane.speed
      + plane.flaps * 0.55
      + (plane.gearDown ? 0.4 : 0)
      + Math.abs(plane.roll) * 0.5;
    plane.speed = clamp(
      plane.speed + (thrust - drag - GRAVITY * Math.sin(plane.pitch) * 0.82) * dt,
      6, 96,
    );

    // Vertical speed follows pitch, minus the sink of a stalled or slow wing.
    const liftSink = plane.stalled ? 7.5 : Math.max(0, (34 - plane.speed)) * 0.14;
    plane.vy = Math.sin(plane.pitch) * plane.speed - liftSink;
    // Ground effect: within a wingspan of the surface the cushion of air
    // softens the descent, which is what makes a good flare feel floaty.
    if (clearance < 14 && plane.vy < 0 && !plane.stalled) {
      plane.vy *= 0.55 + 0.45 * (clearance / 14);
    }
    plane.y += plane.vy * dt;
    // A light crosswind gust so headings are flown, not just pointed.
    const gust = Math.sin(time * 0.35) * 1.6;
    plane.x += Math.cos(plane.heading) * gust * dt;
    plane.z += -Math.sin(plane.heading) * gust * dt;

    if (clearance <= 2.2 && plane.vy <= 0.5) {
      touchDown(plane, groundY, events);
    }
  }

  // Move along the heading.
  plane.x += Math.sin(plane.heading) * plane.speed * dt;
  plane.z += Math.cos(plane.heading) * plane.speed * dt;
  // Soft world edge: a gentle turn back toward the island, never a wall.
  const distHome = Math.hypot(plane.x, plane.z);
  if (distHome > 4200) {
    const home = Math.atan2(-plane.x, -plane.z);
    let diff = home - plane.heading;
    while (diff > Math.PI) diff -= Math.PI * 2;
    while (diff < -Math.PI) diff += Math.PI * 2;
    plane.heading += clamp(diff, -0.4 * dt, 0.4 * dt);
  }
  if (plane.y > 900) { plane.y = 900; plane.pitch = Math.min(plane.pitch, 0); }
}

/** Judge an arrival: sink rate, bank, gear and surface decide the damage. */
function touchDown(plane, groundY, events) {
  const sink = -plane.vy;
  const paved = onRunway(plane.x, plane.z);
  const inWater = groundY < 1.2;
  plane.y = groundY + 2.2;
  plane.airborne = false;
  plane.pitch = 0;

  let damage = 0;
  let verdict;
  if (inWater) {
    damage = 100;
    verdict = 'Ditched in the water';
  } else if (sink > 9 || Math.abs(plane.roll) > 0.65) {
    damage = 100;
    verdict = sink > 9 ? 'Came down far too hard' : 'Caught a wingtip';
  } else {
    if (sink > 5.5) damage += (sink - 5.5) * 9;
    if (!plane.gearDown) damage += 34;
    if (!paved && plane.speed > 26) damage += 16;
    if (Math.abs(plane.roll) > 0.3) damage += 10;
    verdict = damage === 0
      ? (sink < 1.6 ? 'Silk-smooth touchdown' : 'Clean touchdown')
      : (!plane.gearDown ? 'Belly landing!' : 'Rough arrival');
  }
  plane.health = Math.max(0, plane.health - damage);
  plane.roll = 0;
  plane.vy = 0;
  plane.touchdown = { sink, damage, verdict, paved, at: performance.now() };
  if (damage >= 100 || plane.health <= 0) {
    plane.crashed = true;
    plane.throttle = 0;
    events.push({ type: 'crash', verdict });
  } else {
    events.push({ type: 'touchdown', sink, damage, verdict, paved });
  }
}

/** Display helpers: the HUD speaks knots and feet like a real panel. */
export const knots = (plane) => plane.speed * 1.944;
export const altitudeFeet = (plane) => Math.max(0, plane.y - RUNWAY.elevation) * 3.281;
export const headingDegrees = (plane) => ((plane.heading * 180 / Math.PI) % 360 + 360) % 360;
