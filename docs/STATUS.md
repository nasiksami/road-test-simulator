# Status

Last updated: 2026-12-02 (M1 stage A built, waiting for the user's drive)

## Current milestone
**M1 Driving feel**, branch `m1-driving-feel`, built in four stages with a stop after each for the user to drive.

| Stage | Contents | State |
|---|---|---|
| A | Vehicle model, input, tuning config, debug panel, Vitest cases | **Built. Waiting for the user to drive it.** |
| B | Cockpit, free look, observation checks wired into pull-out and pull-over rules | Not started |
| C | Mirrors (default low; report fps with mirrors off, low, high) | Not started |
| D | Audio | Not started |

Do not start stage B until the user has driven stage A and said so.

M0 Scaffold is done, confirmed by the user on 2026-12-02 and merged into `master`.

## SGI score sheet
**NOT CONFIRMED.** Every point value and the pass threshold (9) in `src/rules/packs/saskatchewan.ts` are placeholders
carried over from the Phase 0 prototype. The pack is flagged `placeholder: true` and a test guards the flag.

## M1 stage A: what was done
- `src/config/tuning.ts`: every tunable in one file (41 vehicle values, 18 input values), each with range, step and unit.
- `src/sim/vehicle.ts`: dynamic bicycle model with a tyre model at speed and pure rolling below 3 to 6 m/s and in
  reverse; four-speed automatic with converter stall, creep, shift torque cut; brake and drive force both capped by
  grip; speed-sensitive steering limit; rate-limited road wheels with self-centring assist. Four sub-steps per 60 Hz tick.
- `src/ui/inputMapping.ts` (pure, tested) and `src/ui/input.ts`: eased keyboard, gamepad (stick curve, analogue
  triggers, buttons), wheel axes via the Gamepad API, mouse steer with pointer lock. The device pushed furthest steers.
- `src/ui/debugPanel.ts` (F1): fps and frame time, live telemetry, a slider for every tunable, the combined keyboard
  steering times, Copy values (JSON), Reset. Values persist in the browser's local storage.
- Mouse mode switch (look / steer) in the start menu and in the debug panel, kept in step.
- HUD shows the gear (D1 to D4, R).
- Tests: 79 passing. New: `tests/vehicle.test.ts` (16), `tests/input.test.ts` (10). `tests/drives.test.ts` re-recorded.
- `.gitattributes` added to keep LF line endings.

### Measured with default tuning (direct pedal and steering input, no keyboard easing)
| Measure | Result | Target |
|---|---|---|
| 0 to 50 km/h | 3.75 s | 3.5 to 5.0 s |
| 0 to 100 km/h | 10.95 s | 9 to 13 s |
| 50 to 0 km/h, full brake | 10.7 m | 10 to 13 m |
| 50 to 0 km/h, half pedal | 30.9 m | 2 to 3.5 times the full-brake distance |
| Turning radius, 10 km/h, full lock | 4.0 m | 3.8 to 4.6 m |
| Turning radius, 30 km/h, full input | 12.6 m at 5.5 m/s² | 10 to 14 m, no spin |
| Creep | 7.0 km/h | 5 to 9 km/h |

### Keyboard steering, both smoothers combined (standstill, default tuning)
| | Time | Which smoother limits it |
|---|---|---|
| Centre to full lock | 0.88 s | road-wheel rate (35° at 40°/s); the key ramp alone is 0.60 s |
| Full lock to full lock | 1.52 s | road-wheel rate; the key input alone takes 0.90 s |
| Full lock back to centre (key released) | 0.63 s | road-wheel return (40 + 15 °/s) |

At driving speed the wheel only needs a few degrees, so the rate limit stops mattering and the 0.6 s key ramp is what
is felt. Both are sliders: "Steer rate (road wheel)" under Vehicle, "Keys: centre to full steer" under Input. The panel
shows these three times live as the sliders move.

### Changes from the approved proposal
- **Shift points** are 2400 rpm (light throttle) to 5600 rpm (full throttle) up, and 1100 to 2800 rpm down, not the
  single 3800 / 1600 pair in the proposal. A single pair either screams at light throttle or shifts early at full.
- **Added values**: converter stall rpm (2400), throttle lag (0.12 s), shift torque cut (0.30 s), reverse ratio (3.2),
  creep force (900 N), torque falloff (0.35), grip kept while braking (0.5), tyre-model blend speeds (3 and 6 m/s).
- **Steering limit includes understeer**, so "cornering at full input" (5.5 m/s²) is what the car really reaches.
- **Self-centring** adds to the return rate when the wheels unwind; it is not a separate slower rate.
- **Brake**: max decel stays 9.0 in the config but force is capped at mu × m × g (8.83 m/s² at mu = 0.9), as asked.
- **Track width** is not a parameter: a bicycle model does not use it.
- **Pitch and roll** move to stage B with the cockpit camera.

### Scripted drivers
- Careful: 0 points and a pass on all six seeds, with no retuning.
- Rolling-stop: never passes (10, 15, 10, 10, 15, 10 points). No collisions on these seeds any more. The driver now
  holds the brake to stop, because an automatic creeps.
- Flat-out: automatic fail on all six, now for **excessive speed (80 in a 50 zone)**. The new car reaches 80 km/h
  before the stop sign; the prototype's car only reached 72 and failed at the sign instead.
- The M0 exact-parity table against `reference/sim.js` is retired, as agreed. Determinism tests are kept.

## Verified
- `npm run check`: green (typecheck, lint, 79 tests).
- `npm run e2e`: green. Six screenshots opened and inspected:
  - `01-menu`: new mouse-mode drop-down, gamepad line, F1 key listed.
  - `03-cockpit-driving`: 47 km/h in D2 after 3.5 s of the gas key, 0 demerits.
  - `05-debug-panel`: panel on the right with fps, telemetry (wheels at -26.7°, keys -1.00), the steering-time line,
    Copy and Reset buttons, sliders; car stopped on the brake with the stop sign ahead.
  - `06-score-sheet`: "Incomplete", 0 of 9, no errors.

## What is broken, unverified or unfinished
- **Feel is unjudged.** Numbers hit their targets; whether it feels like a car is for the user to say.
- **Gamepad, wheel and mouse steer are untested on real hardware.** The shaping maths is unit-tested; no device was
  connected. Wheel axis numbers are guesses to be set in the panel.
- **Mouse look does nothing yet.** It is the default mode, but free look arrives in stage B. Q/E still do shoulder checks.
- **Frame rate on the user's machine is unknown.** The panel now shows it. The e2e screenshot shows 33 fps, which is
  headless software rendering and means nothing.
- **Still the Phase 0 visuals**: no cockpit, no mirrors, no sound, no pitch or roll (stages B to D).
- **Saved tuning can mask new defaults.** Slider changes are stored in the browser. If defaults in `tuning.ts` change
  later, press "Reset to defaults" to pick them up.
- **Signal and gear presses are not in the input log** (unchanged from M0; planned with the stage B input changes).
- **Not pushed to GitHub.** `master` and `m1-driving-feel` are ahead of the remote. Pushing is rejected until the
  sign-in has the `workflow` scope: `gh auth refresh -h github.com -s workflow`.
- **Node and `gh` are not on PATH in terminals opened before they were installed.** Restart VS Code.
- Carried over from M0: single hard-coded intersection layout; Pages workflow untested (and Pages on a private repo
  needs a paid plan); colours slightly brighter than the prototype; Vite's 500 kB chunk warning.

## What the user needs to drive and judge (stage A)
Run `npm run dev`, press F1 for the panel. Use the chase camera (V) for steering feel until the cockpit exists.
1. **Pulling out**: release the brake and let it creep, then feed in gas. Is creep too strong or too weak? Does the
   car leave the curb smoothly or lurch?
2. **Steering with keys** (the likeliest problem): a lane-width move at 30 to 50 km/h, then full lock at walking pace.
   Sluggish, twitchy or about right? If sluggish at parking speed, raise "Steer rate (road wheel)". If it is slow to
   respond at speed, lower "Keys: centre to full steer".
3. **Stopping at the line**: brake from 50 km/h with S to stop at the stop line. Can you stop smoothly where you
   mean to, or does it grab or run long? Compare with Space (hard brake).
4. **Right turn at the intersection** at about 15 to 20 km/h: does it go where you point it, and does the wheel
   unwind naturally on exit?
5. **Acceleration and gears**: does 0 to 50 feel like a normal compact car? Are the gear changes (HUD shows D1 to D4)
   noticeable in a bad way?
6. **Holding 30 km/h** through the school zone on the keyboard: easy or fiddly?
7. **Gamepad or wheel**, if you have one: stick sensitivity around centre, trigger feel. For a wheel, find the axis
   numbers in the panel.
8. **Mouse steer** mode: usable or not?
9. **Frame rate**: read the fps and "worst" frame time in the panel while driving and tell me the numbers.

When something feels off, change it in the panel, then press "Copy values" and paste the result to me.

## Open inputs needed from the user
- Stage A playtest feedback and any copied tuning values.
- A real SGI Class 5 score sheet (error categories, point values, automatic fails).
- Which Saskatoon area to model.
- Whether to make the repository public (or use a paid plan) so the Pages deploy can be tested.
