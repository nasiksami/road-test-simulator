# Spec: vertical slice

## Why the Phase 0 prototype was not good enough
It proved the rule logic and nothing else. Boxes for cars, flat colours, no mirrors, no sound, keyboard-only
digital steering, one hard-coded intersection, and it was built without ever seeing it render.
The next version is judged on three things, in this order.

## Quality bar
1. **It feels like driving a car.** Smooth analogue steering (mouse, gamepad, wheel, and eased keyboard), believable
   acceleration and braking, body pitch and roll, a visible steering wheel and dashboard, engine and tyre sound.
2. **You can observe like a driver.** Working rear-view and side mirrors, free look with the mouse or right stick,
   and shoulder checks detected from where the camera actually points, not from a key press.
3. **It looks like a place.** Real car and building models, textured roads with proper lane markings, shadows, sky,
   street furniture, Canadian-style signs. A screenshot should be recognisable as a prairie city street.

## Milestones
Each ends with something the user can drive and a short list of things to test.

### M0 Scaffold (1 session)
- Vite + TypeScript + Three.js project, Vitest, Playwright, lint, GitHub Pages deploy.
- Port `reference/sim.js` into typed modules under `src/sim` and `src/rules`. Port `reference/sim.test-drives.js`
  to Vitest: the careful driver scores 0 and passes; the rolling-stop driver never passes (on seeds 1 to 6 it fails on
  points on seeds 1, 2, 4 and 6, and by an automatic fail from a collision at the intersection on seeds 3 and 5);
  the flat-out driver gets an automatic fail for driving through the stop sign.
- `npm run e2e` boots the page and saves a screenshot.
- Done when: `npm run check` is green and the old scene renders from the new code.

### M1 Driving feel
- Vehicle model: longitudinal and lateral dynamics good enough for 0 to 80 km/h city driving, automatic gearbox with creep,
  brake and throttle as analogue values, steering with speed-sensitive ratio and self-centring.
- Input: keyboard with easing, mouse steering option, gamepad (analogue triggers and stick), Gamepad API wheels.
- Cockpit camera with a modelled dashboard: speedometer, signal indicators, steering wheel that turns.
- Free look. Rear-view and both side mirrors (render-to-texture, quality setting to turn off).
- Audio: engine pitch by rpm, signal click, tyre scrub, brake.
- Shoulder check and mirror check detected from camera yaw and dwell time.
- Done when: the user says pulling out, stopping smoothly at a line, and a right turn all feel natural.

### M2 World look
- CC0 asset kit for cars, houses, trees, street lights, signs (start with Kenney kits; record in ASSETS.md).
- Road mesh generator from the world JSON: lanes, curbs, sidewalks, crosswalks, stop lines, centre lines, textures.
- Lighting: sun with shadows, sky, fog, tone mapping. Quality presets (low, medium, high).
- Done when: e2e screenshots at five fixed camera points look like a street, and the frame budget holds.

### M3 Traffic and pedestrians
- Lane graph in the world JSON. AI cars follow lanes, obey signs and signals, yield correctly, keep following distance.
- Pedestrians use sidewalks and crosswalks. Traffic lights with phases.
- Difficulty setting changes density and how often others make mistakes.
- Done when: a 10-minute soak test in Node has no AI collisions or deadlocks.

### M4 Rules and score sheet v2
- Rule pack as data, per province. Detectors for every rule listed in the planning doc (speed, school and playground zones,
  stops, right of way at two-way, all-way and uncontrolled intersections, pedestrians, signalling, lane position,
  following distance, observation checks, turns into the correct lane).
- Replay from seed + input log. Score sheet shows each error on a map with a replay of the moment.
- Instructor mode (hints on) and test mode (hints off).
- Done when: each rule has a passing and a failing scripted drive in Vitest.

### M5 Saskatoon slice
- Pipeline script: OpenStreetMap export for a chosen 1 to 2 square km area to world JSON (roads, lanes, limits, signs, zones).
- Manual corrections file layered on top, so re-exports do not lose fixes.
- Several test routes through the slice, chosen at random.
- Done when: the user can drive a route they recognise.

### M6 Parking
- Parallel, angle and reverse-stall parking with reverse camera off, scoring on position, angle, corrections and curb contact.

## Out of scope until the slice is good
Accounts, payments, Class 7 quizzes, Android packaging, weather, night, multiple vehicles, other provinces, VR.

## Open inputs needed from the user
- A real SGI Class 5 score sheet (error categories, point values, automatic fails).
- Which Saskatoon area to model.
- Playtest feedback after every milestone.
