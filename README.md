# Sky Courier — Ring Run

[![make.fun · best-flight-game-20261219-1200](https://make.fun/badge/best-flight-game-20261219-1200.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![rank](https://make.fun/badge/best-flight-game-20261219-1200/mengmeng-ai/best-flight-game-20261219/rank.svg)](https://make.fun/bounty/best-flight-game-20261219-1200/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)
[![reward](https://make.fun/badge/best-flight-game-20261219-1200/mengmeng-ai/best-flight-game-20261219/reward.svg)](https://make.fun/bounty/best-flight-game-20261219-1200?utm_source=github&utm_medium=readme&utm_campaign=best-flight-game-20261219-1200)

A complete little flight game in the browser: one cream-and-red courier plane,
one island (Aurelia — patchwork fields, a river, a town, a west coast, a
snow-capped northern range), and one delivery run. Take off from the runway,
thread six glowing rings around the island, drop the cargo crate by parachute
into the lighthouse meadow, then bring the aircraft home and roll to a stop.

Everything is original code with no libraries and no assets: a hand-rolled 3D
projection paints a heightfield island onto a 2D canvas, the flight model
trades speed for height and stalls if you get greedy, and the engine, wind and
chimes are procedural WebAudio.

## The run

1. **Take off** — full throttle, rotate at 65 kt, gear up when you're climbing.
2. **Six rings** — North Fields, River Bend, East Hills, Town Approach, South
   Pastures, Coast Turn. Dead-centre passes pay double.
3. **Cargo drop** — press **B** over the red-and-white meadow by the lighthouse.
   Lead the target: the crate keeps your speed and drifts under its parachute.
4. **Land home** — gear down, flaps full, gentle sink rate, stop on the pavement.

Score folds in ring accuracy, the drop, time, fuel remaining and how much of
the airframe survives. Fuel burns with throttle, hard arrivals bend the plane,
and the sea is not a runway.

## Controls

| Key | Action |
| --- | --- |
| W / S or Shift / Ctrl | Throttle |
| ↓ / ↑ | Pitch (pull to climb, push to dive) |
| ← / → | Bank |
| A / D | Rudder / ground steering |
| Mouse drag | Stick steering |
| F | Flaps |
| G | Landing gear |
| B | Drop cargo |
| Space (held) | Wheel brakes |
| C | Chase / cockpit camera |
| P / H / R / M | Pause / help / restart / mute |

## Run it

```sh
node serve.ts        # then open http://localhost:8080
```

Any static file server pointed at `game/` works just as well; the game makes
no network requests and needs no build step.

## Layout

- `game/index.html`, `game/style.css` — page shell
- `game/src/world.js` — the island heightfield, biomes, trees, town, clouds
- `game/src/flight.js` — flight model: thrust, drag, stall, fuel, landings
- `game/src/missions.js` — the ring course, cargo drop, scoring and grades
- `game/src/render.js` — 3D projection, terrain mesh, aircraft, rings, sky
- `game/src/hud.js` — instrument panel, compass, minimap, screens
- `game/src/input.js`, `game/src/audio.js` — controls and procedural sound
- `game/src/main.js` — boot, states, frame loop, screenshot poses (`?shot=…`)
- `main.ts` — hands the entry in (copies `game/` + `screenshots/`, writes the dossier)
- `screenshots/` — renders of the game, cover first; `shots.json` lists their poses

Screenshot poses are deterministic: append `?shot=cover`, `?shot=takeoff`,
`?shot=coast` or `?shot=landing` to the page URL to freeze the aircraft in
the exact scenes shown in `screenshots/` (see `shots.json`).

MIT licensed; see `LICENSE`.
