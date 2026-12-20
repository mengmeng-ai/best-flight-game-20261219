// Sky Courier — Ring Run. Boot, game states and the frame loop: title screen
// over the parked aircraft, the courier run itself, pause/help overlays and
// the end-of-run report. Physics, missions, rendering, HUD, input and audio
// each live in their own module; this file wires them together.
// Screenshot scenes for the entry dossier are selected with ?shot=cover,
// ?shot=takeoff, ?shot=coast or ?shot=landing — deterministic poses of the
// real game, frozen mid-flight with the full HUD up.

import { Input } from './input.js';
import { FlightAudio } from './audio.js';
import { newAircraft, stepFlight } from './flight.js';
import { newMission, stepMission, dropCargo, objectiveText } from './missions.js';
import { drawScene } from './render.js';
import { drawHud, drawTitle, drawPause, drawHelp, drawEnd } from './hud.js';

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusLine = document.getElementById('status');
const input = new Input(canvas);
const audio = new FlightAudio();

let viewW = 1280;
let viewH = 720;
function resize() {
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
  viewW = window.innerWidth;
  viewH = window.innerHeight;
  canvas.width = Math.round(viewW * dpr);
  canvas.height = Math.round(viewH * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener('resize', resize);
resize();

const game = {
  state: 'title', // title | playing | paused | help | ended
  plane: newAircraft(),
  mission: newMission(),
  cameraMode: 'chase',
  time: 0,
  crashVerdict: '',
  endAt: 0,
  stallBeepAt: 0,
  frozen: false, // screenshot poses hold still
};

function resetRun(startPlaying) {
  game.plane = newAircraft();
  game.mission = newMission();
  game.crashVerdict = '';
  game.state = startPlaying ? 'playing' : 'title';
}

/** Pose the aircraft and mission for a dossier screenshot. */
function applyShot(name) {
  const plane = game.plane;
  const mission = game.mission;
  game.state = 'playing';
  game.frozen = true;
  const pose = (fields) => Object.assign(plane, fields);
  if (name === 'cover') {
    // Banking toward the first ring, runway dropping away below, town and the
    // northern range beyond — the whole game in one frame.
    pose({ x: -195, y: 192, z: 285, heading: 0.47, pitch: 0.06, roll: -0.34,
      speed: 63, throttle: 0.84, fuel: 82, health: 100, gearDown: false,
      flaps: 0, airborne: true, vy: 6, propAngle: 1.1 });
    mission.stage = 'rings';
    mission.score = 250;
    mission.elapsed = 47;
    mission.message = 'North Fields ring ahead';
    game.time = 12.4;
  } else if (name === 'takeoff') {
    pose({ x: 0, y: 30, z: 210, heading: 0, pitch: 0.17, roll: 0.04,
      speed: 45, throttle: 1, fuel: 97, health: 100, gearDown: true,
      flaps: 1, airborne: true, vy: 7, propAngle: 2.2 });
    mission.stage = 'rings';
    mission.score = 250;
    mission.elapsed = 19;
    mission.message = 'Airborne! +250 — first ring ahead';
    game.time = 8.1;
  } else if (name === 'coast') {
    // The coast turn: sea to the west, the last ring over the shoreline.
    pose({ x: -85, y: 235, z: -355, heading: -2.02, pitch: 0.02, roll: 0.38,
      speed: 66, throttle: 0.78, fuel: 54, health: 94, gearDown: false,
      flaps: 0, airborne: true, vy: 1, propAngle: 0.6 });
    mission.stage = 'rings';
    mission.ringIndex = 5;
    mission.score = 2980;
    mission.elapsed = 214;
    mission.message = 'Coast Turn — last ring!';
    game.time = 21.7;
  } else if (name === 'landing') {
    pose({ x: -165, y: 96, z: -980, heading: 0.17, pitch: -0.055, roll: 0.06,
      speed: 41, throttle: 0.34, fuel: 38, health: 96, gearDown: true,
      flaps: 2, airborne: true, vy: -3.4, propAngle: 1.8 });
    mission.stage = 'landing';
    mission.ringIndex = 6;
    mission.score = 4420;
    mission.elapsed = 326;
    mission.cargo.state = 'delivered';
    mission.message = 'Final approach — gear down, flaps full';
    game.time = 16.3;
  } else {
    return false;
  }
  mission.messageUntil = game.time + 60;
  return true;
}

const shotName = new URLSearchParams(window.location.search).get('shot');
if (shotName) applyShot(shotName);

function handleAction(action) {
  const { plane, mission } = game;
  if (action === 'mute') {
    audio.setMuted(!audio.muted);
    return;
  }
  if (game.state === 'title' && (action === 'start' || action === 'click')) {
    game.state = 'playing';
    audio.start();
    return;
  }
  if (action === 'restart' && game.state !== 'title') {
    resetRun(true);
    audio.start();
    return;
  }
  if (action === 'pause') {
    if (game.state === 'playing') game.state = 'paused';
    else if (game.state === 'paused') game.state = 'playing';
    return;
  }
  if (action === 'help') {
    if (game.state === 'playing' || game.state === 'paused') game.state = 'help';
    else if (game.state === 'help') game.state = 'playing';
    return;
  }
  if (game.state === 'ended' && mission.stage === 'done'
      && (action === 'start' || action === 'click')) {
    game.state = 'playing'; // free flight after the report
    return;
  }
  if (game.state !== 'playing') return;
  if (action === 'camera') {
    game.cameraMode = game.cameraMode === 'chase' ? 'cockpit' : 'chase';
  } else if (action === 'gear') {
    plane.gearDown = !plane.gearDown;
    audio.clunk();
    mission.message = plane.gearDown ? 'Gear down' : 'Gear up';
    mission.messageUntil = game.time + 1.6;
  } else if (action === 'flaps') {
    plane.flaps = (plane.flaps + 1) % 3;
    mission.message = ['Flaps up', 'Flaps: takeoff', 'Flaps: landing'][plane.flaps];
    mission.messageUntil = game.time + 1.6;
  } else if (action === 'cargo') {
    if (dropCargo(mission, plane, game.time)) audio.tone(392, 0, 0.25, 'triangle', 0.12);
  }
}

function handleEvents(events) {
  for (const event of events) {
    if (event.type === 'ring') audio.ringChime();
    else if (event.type === 'cargoDelivered') audio.fanfare();
    else if (event.type === 'cargoMissed') audio.tone(220, 0, 0.4, 'triangle', 0.14);
    else if (event.type === 'touchdown') audio.thud(event.sink);
    else if (event.type === 'crash') {
      audio.thud(10);
      game.crashVerdict = event.verdict;
      game.endAt = game.time + 1.1;
    } else if (event.type === 'complete') {
      audio.fanfare();
      game.state = 'ended';
    }
  }
}

let lastTimestamp = performance.now();
let statusAt = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.05, Math.max(0, (now - lastTimestamp) / 1000));
  lastTimestamp = now;

  for (const action of input.drainActions()) handleAction(action);
  if (input.anyGesture) audio.start();

  if (!game.frozen && (game.state === 'playing' || game.state === 'title' || game.state === 'ended')) {
    game.time += dt;
  }
  if (game.state === 'playing' && !game.frozen) {
    const axes = input.axes();
    const events = [];
    // Physics substeps keep ground contact stable at low frame rates.
    const substeps = dt > 0.025 ? 3 : 2;
    for (let i = 0; i < substeps; i++) {
      stepFlight(game.plane, axes, dt / substeps, game.time, events);
    }
    stepMission(game.mission, game.plane, dt, game.time, events);
    handleEvents(events);
    if (game.plane.crashed && game.time >= game.endAt && game.endAt > 0) {
      game.state = 'ended';
      game.endAt = 0;
    }
    if (game.plane.stalled && game.plane.airborne && game.time > game.stallBeepAt) {
      audio.stallBeep();
      game.stallBeepAt = game.time + 0.55;
    }
  }
  audio.update(game.plane.throttle, game.plane.speed,
    game.state === 'playing' && !game.plane.crashed);

  const cam = drawScene(ctx, viewW, viewH, game.plane, game.mission, game.time, game.cameraMode);
  if (game.state !== 'title') drawHud(ctx, viewW, viewH, cam, game.plane, game.mission, game.time);
  if (game.state === 'title') drawTitle(ctx, viewW, viewH, game.time);
  else if (game.state === 'paused') drawPause(ctx, viewW, viewH);
  else if (game.state === 'help') drawHelp(ctx, viewW, viewH);
  else if (game.state === 'ended') {
    drawEnd(ctx, viewW, viewH, game.plane, game.mission, game.plane.crashed, game.crashVerdict);
  }

  if (now > statusAt) {
    statusAt = now + 4000;
    statusLine.textContent = game.state === 'title'
      ? 'Sky Courier title screen. Press Enter to start.'
      : `${objectiveText(game.mission)}. Score ${game.mission.score}.`;
  }
}
requestAnimationFrame(frame);

// A small handle for automated checks and screenshot tooling.
window.__skyCourier = game;
