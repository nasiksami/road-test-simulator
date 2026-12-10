# Status

Last updated: 2026-12-10 (A1 follow-ups 1 and 2 done on branch `r8-osm`, 3 to 5 wait for the user; R8 stage (f) not started. A time-lapse video
was made too: `scripts/video*.mjs`, output in the git-ignored `videos/`.)

## Plan in force
Spec v2 (`docs/SPEC.md`, 2026-12-02): stay on Three.js + TypeScript and push visual quality as far as free assets allow.
The old M1 stages B to D (cockpit, mirrors, audio) are replaced by R1 to R4. Everything from M0 and M1 stage A stays.

| Milestone | Contents | State |
| --- | --- | --- |
| M0 Scaffold | Vite, TypeScript, Vitest, Playwright, rule logic, score sheet | Done. Confirmed by the user, merged. |
| M1 stage A | Dynamic vehicle model, eased keyboard / mouse / gamepad input, F1 tuning panel | Built and merged. **No playtest notes received yet.** |
| R1 Rendering foundation | PBR pipeline, HDRI sky, cascaded shadows, post-processing, quality presets, asset pipeline, five camera bookmarks | Done. Accepted by the user and merged. **Frame rate on the reference machine still not reported.** |
| R2 The car | Real car model, wheels, interior, lights, three mirrors | Done. All four stages accepted by the user, merged into master. Generic Sedan (scaled to 0.9) as the player's car; the Kiri '86 is kept for traffic in R6. **Frame rate on the reference machine still not reported.** |
| R3 Views | Seven cameras, mouse look, shoulder and mirror checks from where the camera points | Done. All three stages accepted, merged into master. Smaller HUD in the bonnet view too (the user's last fix). **Frame rate on the reference machine still not reported.** |
| R4 Sound | Synthesized engine, tyres, wind, curb and collision sounds, indicator, horn, traffic in 3D, ambience, menu music, volume sliders | **Built on `r8-osm` (2026-12-08). Waiting for the user's ears.** |
| R5 The street | Road mesh generator, houses, trees, street furniture, signs, instancing | Done. Declared complete by the user, merged into master and deployed. Stage (e) part one (Copy results, Low preset) shipped; **the benchmark was never pasted**, so detail distances and budgets were not tuned. |
| R6 Life | Traffic models, animated pedestrians, traffic lights, lane-graph AI | **Paused after (c2)** (user, 2026-12-07). (a0) to (c2) accepted (the user drove (c2), 2026-12-07). Merged into master and deployed. (c3) pedestrians and (d) animated people follow R8, on the real map. (e) traffic lights moved into R8. Plan approved: `docs/R6-PLAN.md`. |
| R7 Atmosphere | Time of day, night, rain, snow, grip by conditions | Not started |
| R8 Saskatoon slice | The real neighbourhood from OpenStreetMap (credit "Map data from OpenStreetMap") | Plan reviewed (`docs/R8-PLAN.md`). Stages (a) to (c) accepted. Stages (a) to (d) accepted. Performance pass accepted (2026-12-08). **Stage (e) built (2026-12-08), waiting for your look.** Stages (f) to (h) not started. Branch `r8-osm`. |
| Later | Rules and score sheet v2 with replay, parking | Not started |

R2 was built in four stages with a stop after each; all four were accepted.

## A1 follow-ups (2026-12-10; stopped here for the user's drive, R8 (f) not started)
From the user's list of five. Items 3 (sign colour), 4 (the user's marks) and 5 (edge warning and wall) arrived
empty and wait for the user's drive.

**1. Lanes that lead out of the map are open again.** Only the dead-end pieces between the last junction and the
wall stay closed (10 % of lane length, 15 % before). Every lane of 25th St E takes cars. In `src/sim/streetTraffic.ts`
and `traffic.ts`:
- A lane whose only way on is a barrier is marked `last`; with no room to move over (under 20 m of dashed line, or no
  lane beside it that has a way on) it is `blind`. A car in a `last` lane moves over and turns off at the last
  junction if it can; if not it is taken away once out of the player's sight, at the distance cars come in
  (0.8 x `spawnDistance`), or in the open beyond `spawnFar` (220 m).
- No car is put on, or turns into, a lane that leads only to a barrier the player is within 240 m of, when there is
  another way.
- A car that still reaches a stub in sight stops 2.5 m into it, short of the barrier, and waits until the player
  looks away. None drives through a barrier or out of the map.
- The lanes that were empty are fed only by streets outside the map (the bridge, the stubs to the south), so new
  cars favour such "starved" lanes 4 to 1 (`traffic.spawnStarved`, in F1).

25th St E, Busy, Medium, cars per lane-km (`scripts/traffic-street.mjs`: three standing places, 6 min each; pictures
`docs/shots/r8-a1/traffic-25th-st-before/after.png`):

| Lane | Before | After |
| --- | --- | --- |
| Eastbound left | 12.98 | 6.90 |
| Eastbound right | 0 | 6.95 |
| Westbound left | 0 | 2.94 |
| Westbound right | 8.32 | 4.26 |

Falls short: westbound is thinner than eastbound, and its left lane thins out toward the west end. On the long block
beside the bridge the westbound right lane had no car while the player stood next to it: its cars can only come from
the bridge, and there is nowhere out of sight there to bring one in. One run of three places is a small sample.

**2. Sound e2e spec** re-run after the mute key moved to N: passes (6.3 min).

**Performance** (`npm run perf`, Busy, visible Chrome, fresh temporary profile; `artifacts/perf/a1-followup-*.json`):

| | exam centre | city park | 33rd and Warman | route drive | draw calls |
| --- | --- | --- | --- | --- | --- |
| Medium, RTX 3050 Ti (1920x912) | 85.1 fps, p95 20.8 ms | 85.2, 20.7 | 84.8, 20.8 | spoiled, see below | 137 to 147, max 165 |
| Low, AMD Radeon (1536x730) | 92.2 fps, p95 14 ms | 92.1, 14 | 102.6, 14 | 90.9 fps, p95 14 ms, worst 48.7 ms, 103 frames over 25 ms | 53 to 57, max 76 |

The RTX route drive is not usable: for part of it frames came exactly one second apart (the browser throttling a
window that is covered or in the background), which gave 138 frames over 25 ms. The standing figures of that run are
sound. It needs one more window to redo; not done without asking. The window was 1536x730 CSS pixels, not 1080p.

**Checks.** `npm run check` passes (36 files, 584 tests). Two tests not written for this change were altered in
`tests/streetTraffic.test.ts`: the signal test stages its cars on arms that stay inside the map, and the soak's
longest standstill does not count a car waiting at a barrier. The other e2e specs were not run.

**For the user to judge.** Whether 25th St feels used in both lanes; whether a car is ever seen vanishing or sitting
at a barrier (mark it with M).

## Map polish pack A1 (2026-12-10)
From the user's drives. Six items. Pictures in `docs/shots/r8-a1/`.

**1. Mark this spot (M).** While driving, M pauses and asks for a short note; Enter saves, Esc cancels. Each mark keeps
x, z, heading, speed, camera, street, seed, time and the note. The list is in F1 ("Marked spots": Copy marks, Clear
marks), kept in the browser, and in `npm run dev` also written to `artifacts/marks.json`. Each line carries a
`?shot=101&player=x,z,h` link that puts the car back there. **Mute moved from M to N.**

**2. The edge of the map.** The world has a `boundary` (the area limits pushed out 12 m, `boundaryMargin` in the
overrides). Within 30 m of it (`driver.edgeWarnM`) the HUD says "Leaving the test area, turn back"; at it the car
stops as against a wall, silently and with no mark on the sheet. 28 barriers (orange and white boards, a ROAD CLOSED
plate) stand across the streets that lead out, 2.5 m inside the wall; they are solid and not scored either. Driving
the test route never comes within 30 m of the wall. The stub of road beyond each barrier is still drawn.

**3. Street names.** A banner at the top of the HUD for 3.5 s when the street under the car changes; the minimap
shows the current street in a blue pill and labels the larger streets; 118 name signs on posts at intersections
(white on blue, two blades, short forms like "2nd Ave N"), from the OpenStreetMap names. **The blue is my guess at
Saskatoon's signs: check it.** The signs are small from the driver's seat, as real ones are.

**4. Where the traffic is.** Three changes in `src/sim/traffic.ts` and `streetTraffic.ts`, budgets unchanged:
- New cars are shared out by direction round the player (eight sectors, the emptiest first) and by kind of street
  (`traffic.spawnArterial` 5, `spawnCollector` 2.5 times a residential lane's share), and a lane running away from
  the player counts a quarter (`spawnLeaving`).
- At a junction a driver is likelier to take the bigger road (`routeArterial` 3, `routeCollector` 1.8).
- Cars live nearer: `spawnFar` 260 to 220 m, `retireDistance` 300 to 250 m, `retireFar` 500 to 400 m.
- The stubs that lead out of the map are closed to traffic, so no car drives through a barrier. (At first every lane
  that could only go straight on and out was closed too; changed in the follow-ups above.)

Measured by `scripts/traffic-density.mjs` (three drives of the route at 40 km/h, Medium; pictures
`traffic-density-*-before/after.png`):

| | Cars within 150 m | No car within 150 m | Cars per lane-km: arterial / collector / residential |
| --- | --- | --- | --- |
| Easy before | 2.1 | 18.7 % | 1.01 / 1.31 / 1.46 |
| Easy after | 3.5 | 5.9 % | 1.54 / 2.27 / 1.54 |
| Normal before | 3.3 | 11.5 % | 1.35 / 1.32 / 2.26 |
| Normal after | 4.4 | 9.6 % | 2.44 / 3.10 / 2.04 |
| Busy before | 3.8 | 11.2 % | 1.40 / 1.63 / 2.51 |
| Busy after | 5.0 | 8.9 % | 3.46 / 3.04 / 2.28 |

What falls short: the spread by direction is hardly more even (Busy sector shares 7.6 to 20.1 %, were 9.8 to 17 %);
the south is still the busiest side. A left-turner at an uncontrolled junction can still wait about 40 s behind a
stream of cars (it was 80 s and counted as stuck before the spawn change). Cars are still put in and taken away
often (about one every 3 s on Busy with the player standing still).

**5. Curves.** `scripts/curve-audit.mjs` looks over the surface plan for folds and kinks in street edges, junction
outlines that cross, spike or have square corners, gaps at street ends, and curb kinks; `scripts/curve-picture.mjs`
draws the places. It found 44 things at ten places (`curves-plan-before.png`); 3 remain (`curves-plan-after.png`):
- Fixed: the inside edge of two tight bends folded back on itself (Warburton St at 866, -633; King Cres at 806, -19
  and its far end). The inside is now a curve of about 3 m.
- Fixed: ten points where two streets, or a street and a median's side, met at a needle or a square corner (25th at
  4th Ave, 2nd Ave at 33rd, 33rd / 3rd / Warman, 25th / Spadina / the bridge, Spadina Cres, Queen at Spadina, 3rd at
  Lauriston). Each is cut back to a blunt nose 1.2 m wide with a curb across it (`NOSE` in `streetSurface.ts`).
- Not real: five "gaps" at slip roads were already paved by a patch.
- Left: the width of Warburton St changes 1.3 m over 1.8 m at its bend; one small spike in the outline of the 25th /
  Spadina / bridge junction (578.9, 685). The noses are flat-fronted, not rounded.
I only photographed four of the ten in the game (`curve-*-after.png`), from above; none from the driver's seat.

**6. Lamp posts and poles.** Lights by rule along every street (`STREET_SCENERY.lights`): residential every 50 m on
one side (7.6 m poles), collectors 64 m both sides staggered (9 m), arterials 46 m both sides (10.8 m), downtown 34 m
both sides (9 m); one-way carriageways on the right only. The 43 mapped `street_lamp` nodes in the core are used
where they are (those not beside a curb as 4.5 m path lamps), and rule lights keep clear of them. 633 lights (602
before), 239 back-lane power poles (unchanged), all solid. Signal poles are left for (f). Lights and poles are in the
existing batched mesh; name signs and barriers are one new merged mesh (one draw call a pass). Draw calls not yet
measured on the reference machine.

**Checks.** `npm run check` passes (583 unit tests, including the new `tests/mapPolish.test.ts`). Of the e2e
specs only `polish.spec.ts` was run (17 scenes); `sound.spec.ts` was changed to the N key and not re-run.

**For the user to judge.** The warning distance and the feel of stopping at the wall; whether the barriers read as
"road closed" from the seat; the sign colour and size; whether the traffic now feels spread; the ten curve places,
and more with the M key.

## R4 Sound (2026-12-08; stopped here for the user's ears, R8 (f) not started)
Built on `r8-osm` at the user's instruction, after the fix pack's follow-ups (below). **I cannot hear any of it.**
What follows is what plays when; whether it sounds like a car is yours to judge.

**How it is made.** All of it is synthesized in Web Audio as it plays: no sound file is loaded (0 MB). The sim is
untouched: the sound reads `sim` each frame and nothing else (`src/audio/gameAudio.ts`); what each sound should be
doing is plain arithmetic in `src/audio/soundModel.ts`, tested in Node (`tests/sound.test.ts`, 16 cases). Sound
starts on the first click or key press. If the browser refuses audio the game carries on silent.

| Sound | What drives it | What to listen for |
| --- | --- | --- |
| Engine | `rpm`, `throttle` (after the engine's lag), the gear change's torque cut. A four-cylinder note: 26.7 Hz at 800 rpm, 100 Hz at 3000 | In Park: a steady idle that is not perfectly even. Pressing the gas: louder **and** brighter, not just higher. Lifting off at the same speed: quieter and duller at the same pitch |
| Creep | the same, from the sim's creep | Release the brake in Drive: the note barely changes but the tyres start to whisper |
| Gear changes | `gearNum` and the torque cut | Accelerate firmly from rest: at each change the engine drops out for a moment, a soft thud, and the note comes back lower |
| Tyre roll | speed; off the road when two or more wheels are up over the curb | A hiss that rises with speed; on the grass it turns lower, rougher and louder |
| Tyre squeal | sideways and braking force against the grip (from 80 % of it), above 12 km/h | Hard cornering at 40 to 50 km/h, or Space (hard brake) from speed. None in normal driving |
| Curb | `curb.hits` (a thump per wheel strike) and `curb.scrape` | Mount a curb: one thump per wheel. Drive along with one side up: a gritty drag |
| Collision | `hitN`, `hitV` (new this session) | A thud and crunch, bigger with speed, with a short rattle after a hard one |
| Scrape along a wall | `scrapeV` | A harsh, ringing scrape for as long as the car slides along it |
| Indicator | the lamp's own on/off (`IndicatorRelay`) | Tick as the lamp lights, lower tock as it goes out: watch the dash arrow against the sound |
| Horn | **G** held (new key) | Two notes together. Sound only: no rule hears it |
| Wind | speed squared | Nothing in town; clear from about 60 km/h; quieter inside than on the chase cameras |
| Traffic | the six loudest AI cars within 70 m, each placed left/right and front/back, with pitch shift as they pass | Stand at a corner on Busy: cars come from one side, pass, and fade to the other, falling in pitch. Use headphones |
| Ambience | the map: floor area of big buildings per 80 m cell, and the parks | Downtown (2nd Ave N at 25th): a low city hum (0.71 against 0.13 in the park). City Park: quieter, leaves, now and then a bird |
| Music | menu and score screen only | A slow four-chord piece. It must stop the moment you press Start and never play while driving or paused |

- **Inside and outside:** in the driver's seat everything outside is dulled (a 3.2 kHz filter); on the other cameras
  it is open.
- **Volume:** sliders for Master, Engine, Effects and Music in the menu, the same four plus Mute in F1 (Sound). **N**
  mutes (it was M until map polish pack A1 gave M to "mark this spot"). Saved with the other settings.
- **Cost:** `frame()` took 0.13 ms on average in the headless test (software rendering on the same CPU, so if
  anything pessimistic). Not measured on the reference GPUs: no perf window was opened for this.
- **Browser test** (`e2e/sound.spec.ts`): locked before the first click; music in the menu; silent with the music
  slider at 0; idle note 26.9 Hz; 114.8 Hz after 4 s of acceleration; the tick count equals the lamp's switch count;
  N silences the output and brings it back; pause is silent; the score screen has music.

**Decisions I made that you may want otherwise**
- **Music is synthesized too**, written for this game (`src/audio/musicScore.ts`), instead of a CC0 or CC BY
  recording: no licence to track and no download. If you would rather have a recorded track, say so and I will
  propose specific CC0 ones.
- **No recordings at all.** Your brief allowed them "where they sound better". I cannot hear which do. The likeliest
  to be worth replacing with CC0 recordings: the horn, the collision, and the ambience (synthetic birds especially).
- **Horn on G**, mute on **N**. No horn on the gamepad or the touch pad yet.
- Ambience sits on the Effects slider.

**Known shortfalls**
- The engine is one four-cylinder voice with no separate exhaust, no induction roar at full throttle and no
  overrun burble. Traffic cars are a hum and tyre noise, all the same character.
- No reversing sound, no door, starter or handbrake, no rain. No brake squeal (the spec's original list had it).
- Squeal is one pitch family; it does not tell front from rear.
- The practice town has no map of parks or big buildings, so its ambience is one fixed light mix.
- The sound follows the car, not the camera: on the top-down view traffic is still heard from the driver's seat.

### Follow-ups to the fix pack (2026-12-08, commit `a2a5325`)
- **Glancing hits scrape.** From the last clear place the tick's move is tried turned 5°, 10° ... up to 30°
  (`scrapeMaxDeg`) to either side; the smallest turn that is clear is taken, so the car slides along the thing. It
  keeps the along part of its speed (cos of the turn), loses 3 m/s² (`scrapeDecel`) while scraping, and yaws up to
  40°/s toward the line. Steeper hits stop dead as before. Marked once per contact; a contact now lasts while the
  car is within 0.3 m of anything, so a long scrape is one collision, not several. Tests: 10° and 20° to a wall at
  40 km/h slide, stay on their side and are marked once; 45° and 90° stop dead; 0° in tuning restores the old stop.
  No recorded practice-town drive changed.
- **Minimap.** The arrow is drawn last, edged white, and the next-turn ring is left off within 20 px of it. Traffic
  dots are 4 px, dark with a white edge. The river is filled: its four bank lines close into one area (two gaps
  bridged across the river's width where the map data stops) with one island. The next turn is only one made inside
  a junction: 27 of the route's 50 direction changes. A bend that happens to lie inside a junction would still
  count. Pictures: `docs/shots/r8-fix2/`.

### For the user to judge (this session)
1. Sound, each row of the table above, with headphones for the traffic.
2. The balance: is the engine too loud or too quiet against tyres and wind at 50 km/h? Is the music level right?
3. Does anything click, crackle or drone? Say where.
4. Scraping: brush a wall or a parked car at a shallow angle. Does 30° feel like the right line between a scrape
   and a stop?
5. Minimap: dots and river as you wanted?

## Fix pack after stage (e) (2026-12-08; accepted by the user)
From the user's drive of stage (e). Branch `r8-osm`, pushed. Stage (e) itself is accepted.

### 1. Steering
**Changed:** `steerRateDeg` 40 → 70 °/s (road wheels), `kbSteerRampTime` 0.6 → 0.35 s (keys, centre to full): the
values you liked in F1. Nothing else: the lock (35°), the speed-sensitive limit (`latAccelCmd` 5.5 m/s²) and the key
ramp slowing above 40 km/h were already there and are unchanged.

| | Before | After |
| --- | --- | --- |
| Keys, lock to lock, standing | 1.52 s | **0.92 s** |
| Keys, centre to full lock | 0.88 s | **0.50 s** |
| Keys, full lock back to centre (key released) | 0.65 s | 0.42 s |
| Keys, centre to full at 55 km/h (full is less lock there) | 0.75 s | 0.43 s |
| Turning circle, curb to curb | 10.4 m | 10.4 m (unchanged; a mid-size sedan is about 10.5 to 11) |
| Right turn from the curb lane, 15 km/h, 3.3 m lanes, 5 m curb radius, keys only | fits, 0.44 m to spare, key down 3.0 m before the corner | fits, **0.52 m**, key down 2.0 m before |
| The same at 20 km/h | fits, 0.21 m | fits, 0.29 m |
| The same, 3.5 m lanes and 6 m radius (the practice town) | fits, 0.72 m | fits, 0.74 m |
| The same, 3.0 m lanes (the narrowest on the map) | fits, 0.26 m | fits, 0.13 m |
| Residential left, two 3.3 m lanes each street, 15 km/h | fits, 0.18 m | fits, 0.14 m |
| Full key for 1 s at 50 km/h: peak cornering / sideslip | 5.4 m/s² / 0.5° | 5.5 m/s² / 0.7°, settles |
| The same at 60 km/h | 5.2 m/s² / 0.8° | 5.5 m/s² / 0.8°, settles |

- The turn tests are a key-only driver (`tests/steeringBench.ts`): one key from a chosen point to a chosen heading,
  tapping to hold part lock; every combination is tried and the best kept. "Room" is the least distance from any
  corner of the car to the curb or the lane's edge.
- **Read this honestly:** both turns fitted before too. What the change buys is time: the wheels are at full lock
  0.38 s sooner, so the turn can start a metre later and needs less planning. The differences in room (a few cm
  either way) are within the search's step. Whether it feels smoother and sharper is yours to judge.
- No snapping: a 0.1 s tap is 29 % of the key's travel and 7° at the wheels.

**Recorded practice-town drives** (every trace moves, since the car steers differently; results compared one by one):
43 of 46 guard drives have the same outcome, points, time and events. The three that differ:
- rolling driver, seed 2: ends 0.017 s later (35.217 s). Steering only.
- rolling driver, seed 5: ends 0.1 s earlier (53.867 s). Steering only.
- flat-out driver, seed 5: failed at the same instant (7.48 s), now for "Collision with another vehicle" instead of
  excessive speed. It runs into the back of a traffic car on the very tick it reaches the speed fail; cars are solid
  now and the contact is found as the car moves, before the speed check. (Checked: the car is 4.6 m ahead, centre to
  centre, bumper to bumper.) This one is from item 2, not from steering.

### 2. Solid things
- **Solid now, on both maps:** buildings (houses, garages, the school, the blocks), tree trunks, street lights,
  power poles, hydrants, mailboxes, sign posts, fences, parked cars and traffic. Practice town: 500 buildings,
  2438 trees, 116 poles, 134 fence runs, 19 signs. Real map: 1869 buildings, 2488 trees, 986 poles, 471 parked cars.
- **Curbs are as they were:** mountable, felt and marked.
- **Hitting one:** the car is put back to the last clear place on its way (within 3 % of that tick's move: under
  1 cm at 50 km/h) and stops dead. No bounce, no slide along the wall. It can back away or steer off: a move is
  refused only if it makes a contact that was not there before.
- **Marked** under the rule pack: `collision.object` "Struck a fixed object" (new, automatic fail, placeholder like
  every value in the pack), `collision.parked`, `collision.vehicle`. In the road test it ends the test. On the free
  drive the drive goes on and every new contact is marked (before, only the first automatic fail of a free drive was
  recorded; that is fixed).
- **In the sim, pure and deterministic:** `src/sim/solids.ts` (circles and polygons in 16 m cells). The lists come
  from the same layouts the renderer draws (`src/world/solids.ts`). Model footprints are in
  `src/world/sceneryModels.json` (`npm run world:models` rewrites it from the model files; a test checks it), so the
  sim does not depend on models being loaded.
- **The AI still never causes a collision:** its rules are untouched, and the stage (e) soak and R6 tests pass
  unchanged. A traffic car that stops against the player does not push through; the player can still drive away.
- **Tests** (`tests/solids.test.ts`): a drive into a building, a pole, a tree and a parked car on the real map, each
  stopped within 5 cm, facing as it came, marked once, pushed against for 2 s without moving or a second mark,
  backed away, hit again for a second mark; a traffic car; a curb still mounts; the road test ends on a boulevard
  tree; same drive twice is identical; the careful driver still scores 0 on six seeds.

**Short of what you may expect**
- A glancing touch stops the car as dead as a square hit. Real cars scrape along; this one does not.
- Not solid: garbage carts, tree crowns (only trunks), people, the school-zone and signal furniture that does not
  exist yet. Blocks are solid to their drawn outline; houses to their model's rectangle (a carport is solid too).
- The speed at impact does not change anything (no damage, no bigger penalty).
- `src/sim` now imports the layout arithmetic that lives under `src/render/` (houseLayout, treeLayout, realLayout,
  realTrees) through `src/world/solids.ts`. Those files have no Three.js in them, so rule 1 holds in fact, but they
  sit in the wrong folder. Moving them to `src/world/` is a rename I did not do in a fix pack.
- The real map's scenery is now laid out twice at start-up (once for the sim, once for the renderer).

### 3. Minimap
- Round, bottom left, 176 px (150 px with the small HUD, 112 px top left on a phone). Ahead is up; a red N rides the
  rim. Streets (from the lane graph, so both maps draw the same way), buildings faintly, the river in blue, traffic
  as light dots, the player as a red arrow, the test route in yellow with the next turn in white and ringed.
- Sees 90 m standing still, widening smoothly to 150 m at 60 km/h (`minimapNear`, `minimapFar` in F1).
- Cheap: a 2D canvas of its own, paths built once in 128 m cells, a dozen cells stroked per redraw, redrawn every
  other frame. No extra 3D pass.
- Toggle: "Minimap" in the menu, and `Minimap` in the F1 panel (Render). On both maps.
- `docs/shots/r8-fix1/`: `minimap-downtown`, `minimap-city-park`, `minimap-turning`, `minimap-at-speed`,
  `minimap-practice-town`, each with a `-close` crop of the map alone and a `-before` (the same frame, minimap off).

**Short of the brief**
- The river is its bank lines drawn 9 m wide, not a filled area: the world data has lines, not a polygon.
- Roads are lane-wide strokes; a wide junction shows as its turning paths, with small gaps between them.
- The practice town's "route" is a straight line up the test road to the pull-over, drawn by hand in `main.ts`.
- The route finder calls 50 turns on the 4.7 km real route; some are bends in one street. The highlight is the next
  of those, which is sometimes a bend rather than a junction.
- No street names, no destination marker.
- Looked at in the pictures: when the car is at the next turn, the white ring sits on the player's arrow and half
  hides it (`minimap-turning`). Traffic dots are small (2.6 px) and light on a grey road: readable in the close
  crops, easy to miss at a glance. Parked cars are not drawn, only moving traffic. At City Park the bookmark's car
  faces against the route, so the ringed turn is behind it: correct by the route, odd to look at.

### 4. The three frames over 25 ms
Explained in the stage (e) section below ("where the three long frames were"): in each of them the page's own script
took its normal 6 to 8 ms, nothing was compiled or uploaded, and the frame's length was a whole multiple of the
screen's 6.9 ms; frames of the same kind come at the same rate with no traffic. So it is not spawning and not
culling. **No cheap fix was found, and none was made.** This pack's two runs show the same picture: 2 frames over
25 ms on each chip (27.7 and 48.5 ms), script 4.0 to 6.2 ms in all four, GPU time normal.
- A traced run (what the browser's own processes were doing in those frames) was opened with your OK and **failed in
  my script**: the trace of the whole route is over 512 MB, more than Node holds in one string, and it was lost.
  `scripts/perf-run.mjs --trace` now reads the trace object by object (tested headless). It has not been run again:
  that is a fourth window and needs your OK.
- Still open for (f): that trace, the page's roughly 90 MB/s of short-lived garbage, and the longest script frame.

### Performance (measured once at the end, Busy)
`npm run perf`, real map, Busy, the test route at 50 km/h, visible Chrome pinned to one chip, one run each.

| | Stage (e) | Fix pack | Target |
| --- | --- | --- | --- |
| Medium, RTX 3050 Ti, driving | 131.1 fps, worst 69.6 ms, 2 over 25 ms | **130.2 fps**, p95 13.9 ms, worst 48.6 ms, **2 over 25 ms** | 60 fps: met. No frame over 25 ms: **not met** |
| Medium, RTX, standing (three places) | | 131.6 / 130.5 / 139.6 fps, worst 21 ms, 0 over | met |
| Low, AMD Radeon, driving | 97.2 fps, worst 48.6 ms, 1 over | **96.8 fps**, p95 14 ms, worst 48.5 ms, **2 over 25 ms** | 60 fps: met. No frame over 25 ms: **not met** |
| Low, AMD, standing | | 94.9 / 93.5 / 104.5 fps, worst 20.8 ms, 0 over | met |

- Solids and the minimap cost under 1 fps in either run (script per frame: 5.66 ms Medium, 4.4 ms Low). That
  difference is inside what one run against another varies by; it is not a measured cost of either feature.
- The perf run's route follower places the car itself, so it does not exercise the solid stop.
- Draw calls: 137 average, 160 at most (Medium); 52 and 73 (Low).

### Browser tests
All 50 pass (45 existing, 5 minimap). One needed a change: `e2e/boot.spec.ts` let go of the wheel for 5.5 s after
pulling out, pointing 2.4° right, and now ran into a parked car (solid, and an automatic fail). Its driver now keeps
the lane through the coast and the stop, as `e2e/pause.spec.ts` already did. That is the test's driver, not the game.

### For the user to judge
1. Steering: keys in town at 15 to 30 km/h, a right turn from the curb lane, a residential left. Smoother and
   sharper, or now too quick? Then 50 to 60 km/h on 2nd Ave N or Spadina: stable?
2. Drive into a building, a pole, a parked car and the back of a traffic car. Does the stop read as a crash? Is the
   dead stop on a glancing touch acceptable, or do you want the car to slide along walls?
3. Back out after a crash and carry on: any place the car gets stuck for good?
4. Minimap: size, corner, colours; does the rotation read; is the route line and the next-turn ring clear; is the
   zoom with speed right (90 m to 150 m)?
5. Minimap off in the menu and in F1: gone on both?

## R8 stage (e): traffic on the real map (2026-12-08; accepted by the user)
Full account: `docs/R8-PLAN.md`, "Stage (e) as built". Branch `r8-osm`, pushed.

**Your decisions, recorded**
- The performance pass is accepted. All five visible trade-offs are **declined and held in reserve**: ambient occlusion
  stays on Medium, all mirrors stay, the draw distances stay.

**Small fix first: the temperature gauge.** It warmed from cold to full red over 90 s. It now warms from 0.15 to the
middle (0.5) over the same 90 s and stays there (`engineTemp` in `src/render/instruments.ts`). Still drawn in the
gauge shader: no canvas upload.

**What was built**
- The (c1)/(c2) traffic AI drives the real streets: `?world=saskatoon` now has traffic (`&traffic=0` removes it,
  `&difficulty=easy|normal|busy` sets it for a visit).
- **Around the player only.** Cars come in 120 to 260 m away, and only where buildings hide the whole car from you;
  they go once more than 300 m away and hidden (or 500 m away). How many: Easy / Normal / Busy share of the preset's
  count, as in the practice town (Busy: 10 on Low, 16 on Medium, 24 on High).
- **Lane changes** on roads with several lanes: a car that needs the lane beside it for its next turn signals for
  2 s, checks the gap ahead and behind in that lane (1.2 s behind, and nobody there may need to brake harder than
  1.5 m/s²), moves over along 14 to 45 m, and gives the change up at the solid line if no gap came. It never cuts in.
- **One-ways, turn restrictions and the junction movements** are the stage (b) lane graph: the AI can only drive
  what is in it.
- **Uncontrolled junctions: yield to the vehicle on the right.** Stop and yield signs as the data has them. Controls
  are read from the world data, so your survey edits in `saskatoon-overrides.json` flow in with `npm run world:osm`.
- **Signals do not exist until stage (f).** Until then the AI treats every signalised junction as an all-way stop,
  and **the player is not marked for stopping or right of way there**. This is one line of data:
  `"signalStandIn": "allWayStop"` in the `lanePlan` of `src/world/saskatoon-overrides.json`.
  **Stage (f) must remove that line** (and the `standIn` / `scored` plumbing it feeds can go with it); a test already
  shows that without it a signal is not a stop and is marked.
- **The AI never causes a collision** (R6 rules 1 to 3 apply unchanged). Cars also pull round the player's car when
  it stands in a lane for 10 s and there is a lane beside it.
- **The player is marked** on the free drive for collisions and for right of way at signed and uncontrolled
  junctions (placeholder points), as well as for curbs. There is still no examiner, route or end.

**Found and fixed on the way (stage (b) geometry)**
- Where OpenStreetMap runs the two sides of a divided road into one point, their lanes lay on top of each other
  head-on (2nd Ave N at Princess St, 3rd Ave N, Spadina Cres). The sides are now parted at such junctions. Lanes that
  merge at a shallow angle are held back until they are clear of each other. No two lanes overlap any more (tested).
  The road surface follows the lanes, so it moved slightly at those places; curb-clearance list: 2 of 1140 paths.
- **The AI's hard "never touch" limit did not work for anything found by its path sweep** (the player's car, a
  parked car, a car crossing its path). An AI car has two guards: the smooth following model, and a hard limit on how
  far its front may move in a tick ("never within 0.3 m of what is ahead"). The sweep's first sample is 0.5 m ahead of
  the bumper, so for a swept obstacle the limit could never fall below 0.2 m, however near the obstacle was. A car
  that has all but stopped is allowed to settle at up to 5 cm/s until the hard limit stops it; with no limit it crept
  on. On the real map a car queued behind the player's car, parked in a one-lane City Park street, crept 2.4 m in a
  minute and touched it. This is a fault of the AI on both maps (R6 rule 1), not of the map. **Fixed on both**: a thing
  found by the first sample allows no forward movement at all. All practice-town recordings (the 12 seeds of each
  driver, the world guard, the R6 soaks) are unchanged, to the last digit: no recorded drive ever had a car settle that
  close to a swept obstacle, so nothing needed re-recording. A first attempt (stop the settling creep outright) was
  wrong and is not in: it changed 36 recordings and pushed hard braking past the limit of the R6 smoothness test.

**Tests** (`npm run check`: 510 pass)
- Soak: 10 seeds, 6 minutes each, Busy, at five places: no two cars touch, nothing stuck, nothing wrong-way on a
  one-way, every stop sign and stand-in signal gets a full stop, every lane change is signalled and leaves its gap,
  every car comes in out of sight. Longest standstill 36 s (a queue). 23 lane changes made, 1 given up.
- The same seed gives the same traffic; another seed, different traffic.
- Scripted: yield to the right; four cars arriving at once (the stand-off resolves); the stand-in signal; what the
  player is and is not marked for; a player parked in the only lane; a careless player crossing 69 junctions without
  looking (4 yield faults marked, no collision).
- Sim cost on the real map, Busy: 0.08 to 0.14 / 0.18 to 0.32 / 0.31 to 0.54 ms per tick for 10 / 16 / 24 cars (Node, this laptop; the higher figures with other work running).

**Performance** (`npm run perf`, Busy, the route drive; targets 60 fps and worst frame under 25 ms)
| | fps | 95th percentile | worst frame | frames over 25 ms | draw calls | script ms |
| --- | --- | --- | --- | --- | --- | --- |
| Medium, RTX, standing (three places) | 130.9 to 140.5 | 7.1 to 13.9 ms | 14.1 ms | 0 | 131 to 140 (151 at most) | 4.9 to 5.5 |
| Medium, RTX, driving the route | 131.1 | 13.9 ms | **69.6 ms** | **2** (69.6 and 27.7 ms) | 138 (159 at most) | 5.7 |
| Low, AMD, standing (three places) | 94.3 to 105 | 14.0 ms | 21.1 ms | 0 | 50 to 55 (72 at most) | 4.2 to 4.6 |
| Low, AMD, driving the route | 97.2 | 14.0 ms | **48.6 ms** | **1** | 52 (73 at most) | 4.4 |

- **60 fps: met on both.** Traffic costs about 1 ms of script a frame on Medium (5.7 against 4.7 before) and a few
  draw calls; Low on the AMD chip is 97 fps driving (104 before traffic).
- **Worst frame under 25 ms: not met.** Three single frames in two drives. Looked at afterwards in the recordings
  (`artifacts/perf/r8e-*.raw.json`), no new run:

  | Frame | Where | Our script in that frame | Heap |
  | --- | --- | --- | --- |
  | 69.6 ms (RTX, 228 s in) | x 1144, z -658: the north-east corner, Spadina Cres at the link road | 7.7 ms | the usual 25 MB young-generation sweep |
  | 27.7 ms (RTX, 322 s in) | x 551, z -193: City Park, Princess St at 7th Ave N | 6.8 ms | no change |
  | 48.6 ms (AMD, 258 s in) | x 1028, z -321: Spadina Cres at Duke St | 5.9 ms | no change |

  - **Not spawning and not culling.** The sim step (spawning, routes, sight checks) and all culling and drawing run
    inside the timed frame callback, and it took its ordinary 6 to 8 ms in all three. The lost time is 3, 6 and 9
    whole screen refreshes (6.9 ms each) spent outside the page's script.
  - **Not new with traffic.** The runs of the performance pass, without traffic, have the same kind of frame at about
    the same rate: one in 13.5 minutes on the AMD chip (27.7 ms), several in 20.7 minutes on the RTX (27.7 to 83 ms),
    each with a normal script time, most of them standing still.
  - **My first reading was wrong**: I put the 69.6 ms frame down to a garbage collection fed by the traffic step.
    The same 25 MB drop happens every 37 frames (1452 times in that drive) with normal frames, and the page made
    about 90 MB of garbage a second before traffic too; traffic adds about 8 %.
  - **No cheap fix**, since nothing of ours is slow in those frames. Kept in mind for stage (f):
    1. One `--trace` run (a visible window, your OK needed) would show what the browser or the system was doing.
    2. The 90 MB/s of short-lived garbage (mostly the renderer, every frame) is worth cutting whether or not it is
       the cause; it is not a small job.
    3. Longest script frame of the Busy drives: 22.3 ms on the RTX, 16.1 ms on the AMD chip (99 % of frames under
       9 and 7 ms). Under the target, but the nearest thing of ours to it; not yet attributed.

**Broken, or short of what you asked**
- **The start pose stands in a traffic lane** (the right lane of 2nd Ave N, which has no parking lane in the data).
  Cars pull round after 10 s. A proper start (pulling out from the exam centre) belongs with the route.
- **"One-way" here means one side of a divided road.** The box has no plain one-way street with traffic on it that I
  could photograph; the one-way picture is 2nd Ave N by the exam centre.
- **Cars vanish and appear**, never in view, but a street you just looked down can be empty or full when you look
  again. At the edge of the map cars drive off the end of the data and are taken away.
- **Turning cars follow the stage (b) paths exactly**: at the two tight paths on the curb-clearance list a car's
  corner passes within 0.45 to 0.6 m of the curb.
- **All-way-stop downtown is slow**: queues of five to seven form at 25th St on Busy. That is the stand-in, not the AI.
- AI cars do not use parking spaces on the real map, and do not react to the parked cars of the street scene other
  than by staying in their lanes. No pedestrians yet ((c3) follows R8).
- The lane-change signal is a 2 s minimum; whether that reads as "signalled first" from the driver's seat is yours
  to judge.
- The route follower used by `npm run perf` does not look at traffic: it drives through the junctions regardless,
  and the AI brakes for it. The numbers measure drawing and sim cost, not a legal drive.

**For the user to judge**
1. Drive `?world=saskatoon` on Normal and on Busy. Does the traffic feel like a city, too thin, too thick?
2. Sit at a downtown junction (25th St at 1st or 2nd Ave): do the cars take turns in a way you can read?
3. City Park, any junction without signs: do cars give way to the one on their right, and to you when you are on
   their right? Does anyone bully you or freeze?
4. 2nd Ave N or 25th St: watch for a lane change. Signal first, then a smooth move? Any cut-in?
5. Stop in a lane for 15 s: do cars pull round you sensibly (two lanes) or wait (one lane)?
6. Can you catch a car appearing or vanishing in view? Where?
7. Look at the two parted junctions (2nd Ave N at Princess St; Spadina Cres at the 25th St bridge): do the road
   edges look right after the lanes moved?
8. The temperature gauge: needle of segments to the middle by 90 s, then still.
9. `docs/shots/r8e/`: the eleven bookmarks before and after (after has traffic, 20 s after the car is put down),
   and five scenes: `traffic-skewed-junction`, `traffic-one-way`, `traffic-lane-change`, `traffic-downtown-queue`,
   `traffic-yield-to-right`.

## R8 performance pass (2026-12-08; accepted, the five trade-offs declined and held in reserve)
Everything, with the method and the full before/after table: `docs/R8-PLAN.md`, "Performance pass before stage (e)".

**Measured** (driver's seat, installed Chrome with a throwaway profile, pinned to each GPU; `npm run perf`):

| | Before | After |
| --- | --- | --- |
| Medium, RTX, exam centre: fps / draw calls / script ms / GPU ms | 131.5 / 206 (219 at most) / 6.7 / 7.2 | 135.1 / **133 (143 at most)** / 4.7 / 7.0 |
| Medium, RTX, driving the route: fps / worst frame / frames over 25 ms | 123.3 / 27.9 ms / 2 | 132.9 / **21.0 ms / 0** |
| Low, AMD, exam centre: fps / 95th percentile / draw calls | 106.1 / 14.0 ms / 84 | 102.6 / 14.0 ms / 51 |
| Low, AMD, driving the route: fps / 95th percentile / worst frame / frames over 25 ms | 108.5 / 14.0 ms / 41.9 ms / 21 | 104.3 / 14.0 ms / **21.0 ms / 0** |

**The long frames were two things**, neither of them shaders, textures, loading or garbage collection:
- Three.js walking and sorting every building, tree, car and pole in every pass (script frames of 13 to 27 ms where
  many trees are in view). Replaced by `src/render/batchCull.ts`.
- The temperature gauge re-uploading the whole instrument picture every 11 s for the first 90 s of a drive (20 to
  26 ms each on the AMD chip). Now drawn in the gauge shader. This is the 34.7 ms you read.

**Also changed:** the road is one mesh per material (4 calls a pass, was 30 to 40).

**Broken or worse**
- Low on the AMD chip averages 1 to 4 fps less (still 98 to 110): the one-mesh road costs that chip 0.1 to 0.45 ms.
- Triangle counts are higher (the whole road goes through every pass): 1.38 M at the exam centre on Medium, was 1.01 M.
- Medium on the RTX still sits on the edge of 144 Hz: 7.0 ms of GPU, half of it ambient occlusion.
- One unexplained 27.7 ms frame, standing, on the AMD chip in the final run.

**For the user**
1. Run the F1 benchmark on `?world=saskatoon` again (Medium on the RTX) and compare with your 72 fps / 34.7 ms /
   257 calls. With the F1 panel open your numbers will sit below mine.
2. Drive Spadina Cres past the parks (where the stutter was) on Low on the AMD chip: is it smooth now?
3. Look at the temperature gauge in the first 90 s: segments should light as before.
4. Decide the five visible trade-offs listed in the plan (ambient occlusion on Medium, mirrors taking turns, the road
   in blocks, draw distances, the R6 Low savings). None is applied.
5. `docs/shots/r8-perf/`: before and after at the eleven bookmarks. They should look the same.

**Checks:** `npm run check` passes (476 tests, 4 new in `tests/batchCull.test.ts`); the real-map and practice-town
screenshot runs pass.

## R8 stage (d): buildings and the street scene (2026-12-07; stopped here, (e) not started)
Open the game with `?world=saskatoon` (or the link at the bottom of the start card). The practice town is untouched
and still the default. Details and every number: `docs/R8-PLAN.md`, "Stage (d) as built".

**Your benchmark did not arrive.** The message ended at "My benchmark (stage (c), and the practice town for
comparison):" with nothing after it. I have no baseline and no frame rate, so nothing here has been tuned against a
measured number. Please paste it again, and run the new one below.

**Done before (d)**
- Spadina Cres under the University Bridge and the ramp down to it are left out (`leaveOut` in the overrides, five
  ways). The streets that remain still connect; the route is unchanged (4,685 m).
- Corner radius by class: 5 m residential, 9 m tertiary, 10 m secondary, 12 m primary; a corner takes the larger
  street's.
- Curbs are felt and scored: a jolt and up to 10 % of the speed per wheel that crosses, a drag of 3 m/s² with all
  four wheels up, and `lane.curb` ("Wheels over the curb", 3 placeholder points; the rule already existed in the
  pack, which is `placeholder: true`) once per mount. Sound hooks for R4: `sim.curb.hits`, `sim.curb.scrape`.
- Curb cuts where the 45 back lanes meet a street (92 of them, one at the reversing spot), with a ramp.
- Road tiles and the ground cast no shadows. Mirrors draw only the road tiles within 150 m (`mirrorRange`).
  Draw calls before and after are in the plan; in short, seat views fell by 2 to 5 calls on Low and 6 to 16 on
  Medium, and the shadow maps now hold the car alone.

**Done in (d)**
- 918 houses and 534 garages fitted to their real footprints; 417 larger buildings pushed up from their outlines
  with window bands; the "DRIVER EXAM CENTRE" on the office's own footprint, with doors, a canopy and a board, and
  no agency name or logo.
- Backdrop: streets outside the core as plain asphalt, their buildings at lowest detail.
- 2,485 trees (boulevard elm rows, the mapped trees, the parks), 601 street lights, 145 hydrants, 239 poles with
  wires down the back lanes, 471 parked cars at residential curbs.
- All of it drawn by the practice town's existing batches (houses, trees, furniture, parked cars); no new assets.
- `npm run check`: typecheck, lint, 472 tests, all pass (20 new: `tests/streetCurb.test.ts`,
  `tests/streetScenery.test.ts`).

**Pictures (opened and looked at)**: `docs/shots/r8d/`, the same eleven bookmarks, each `-before.png` (stage (c))
and `-after.png`; and the plan drawings again (`plan*.png`) with the new corners and curb cuts.

**What falls short**
- **The world stops at the edge of the box.** Looking south across 25th St from the downtown bookmark there is
  grass to the horizon where downtown should be; the same to the west past Idylwyld. There is no skyline.
- **No river.** East of Spadina Cres is flat grass with scattered trees. No water, no bank, no bridge. The
  river's outline is in the world file; nothing draws it yet.
- **Blocks are boxes.** Extruded outlines with one flat dark rectangle per storey and bay: no glass reflection, no
  shopfronts, no doors except on the exam centre, no roof plant, one height per building. They read as
  placeholders, and downtown is made of them.
- **The exam centre** is a large pale block with a canopy and a board too small to read from the car. It is
  identifiable only if you know where to look.
- **Houses are the practice town's nine models** scaled to each footprint, so City Park's real variety (old
  two-storey houses, apartment blocks between them) is missing, and a stretched model shows it. Lots have no
  fences, hedges, paths to the door, driveways or garden trees: houses sit on open grass.
- **No driveways at all.** The map has none in the core and I generated none.
- **Furniture is thin:** lights, hydrants and back-lane poles only. No mailboxes, bins, benches, bus stops,
  parking meters or bike racks. Street lights stand in the verge at a fixed spacing, not where the real ones are.
- **Boulevard trees are one species at an even spacing** on every residential street; the real canopy is not
  mapped. Park trees are a seeded scatter.
- **Parked cars and buildings do not stop the car** in the free drive: you pass through them. Only curbs are felt.
- **Parked cars are on residential streets only**; downtown curbs are empty, and nothing is parked in the car parks.
- **Sidewalks** are still flat ribbons that overlap at corners and do not ramp at crossings.
- **The view from above** draws only what is within range of the camera, so most houses and trees are missing in
  it. It is a diagnostic.
- **The mount is scored but you cannot see the score** in the free drive: there is no examiner sheet on this map
  until stage (g). The mark is in the event log (and in the tests).
- Two turning paths pass within 0.9 m of a curb (33rd St E at 2nd Ave N, 0.60 m; the one-lane piece of 3rd Ave N
  at the fork, 0.67 m). Eight short streets are squeezed between close junctions.
- Still flat, still no signs, signals, traffic or people.
- Headless counts only (table in the plan). I have no frame rate for this map.

**For the user to judge**
1. **Curbs (feel; I cannot judge it).** Drive at a curb slowly, then at 30 km/h, then along one with two wheels up.
   Is the jolt too much or too little, and does the car slow about right? Numbers: 10 % of speed per wheel
   (`curbHitLoss`), 3 m/s² drag (`curbDrag`), 1.6° jolt (`curbJoltDeg`), all in F1 under the vehicle group.
2. **Curb cuts.** Turn into a back lane in City Park and reverse into the one at the reversing spot on Princess St.
   No bump, no mark? Wide enough?
3. **Corners.** With 9 to 12 m on the bigger streets, can you now make every turn on the loop without a wheel on
   the curb? Any corner that now looks too sweeping?
4. **The exam centre.** Does it read as a public office you would start a test from? The board is small.
5. **City Park streets.** Houses, garages on the back lanes, elm rows, parked cars: does it feel like the place?
   What is most wrong?
6. **Downtown blocks.** Plain boxes with window bands. Good enough as background, or the first thing to improve?
7. The eleven screenshots: anything in the wrong place.

**Benchmark for you to run (I have not measured frame rate)**
1. `npm run build`, then `npm run preview`, and open the address it prints with `?world=saskatoon` on the end.
2. Browser on the **AMD chip** (the menu shows the GPU and says integrated): press Start, stay at the curb outside
   the exam centre, press F1, press Benchmark, wait about 12 seconds, press Copy results, paste it to me.
3. Then drive to a **City Park residential street** (north on 2nd Ave, right on Princess or Duke, stop mid-block
   between houses) and run it again. This is the heaviest place now: houses, trees and parked cars on both sides.
4. Browser on the **RTX** (the menu says discrete): the same two runs.
5. One run per GPU on the practice town (the address without `?world=saskatoon`), at its start, for comparison.
6. The stage (c) benchmark you meant to paste, if you still have it.
What I will read: frame rate and worst frame for **Low on the AMD chip** and **Medium on the RTX**, with the draw
calls and triangles beside them. Target: 60 on both. If either misses, the first things I would turn down are
`houseDrawRange` (450 m), the tree detail distances and which objects go into the shadow maps on that preset; you
can try `houseDrawRange` yourself in F1 (render group).

**Not done, on purpose**: stage (e). Nothing of it is started.

## R8 stage (c): roads you can see and drive (2026-12-07; accepted by the user)
Open the game with `?world=saskatoon` (or the link at the bottom of the start card). The practice town is untouched
and still the default.

**Done**
- Decisions recorded: the yield at the 2nd Ave N / 3rd Ave N fork is a hand override (the one-lane northbound piece
  yields); City Park Collegiate's zone and the North Park Wilson spur are both kept as data, nothing changed. All
  three are on the ground-check list (`docs/R8-PLAN.md` section 4, items 9 to 11).
- The road surface of the whole core: swept streets, junction slabs, curbs, verges, sidewalks, paths, back lanes,
  centre lines, lane lines, stop lines, crosswalks. 41 tiles, 149,788 triangles. Details and numbers:
  `docs/R8-PLAN.md`, "Stage (c) as built".
- A free drive on it: the player's car only. No traffic, people, rules, score or end (`SimOptions.free`).
- Paths tidied: lanes at a fork are shared out in order; a ramp joins the lane ahead of it. Paths from one arm that
  cross inside a junction: 0 (was 2).
- Curb check on every path: none leaves the asphalt; 10 of 1,153 pass within half a car of a curb, none on the
  route (listed in the plan).
- Eleven new bookmarks (ids 101 to 111): five places from the seat, the same five from behind, one from above.
- `npm run world:surface`; `e2e/saskatoon.spec.ts`; 17 new tests in `tests/streetSurface.test.ts`.
- `npm run check`: typecheck, lint, 452 tests, all pass.

**Pictures (opened and looked at)**: `docs/shots/r8c/`: `1-exam-centre`, `2-downtown-signal`, `3-city-park`,
`4-33rd-warman`, `5-spadina-river`, each `-seat-after.png` and `-chase-after.png`; `6-core-from-above-after.png`;
and the plan drawings `plan.png`, `plan-33rd-warman.png`, `plan-25th-spadina.png`, `plan-divided-signal.png`,
`plan-skew-fork.png`, `plan-residential.png`, `plan-start.png`. No "before": nothing was drawn on this map before.

**What falls short**
- It is roads on an empty plain. No buildings, trees, signs, signals, poles, parked cars or river: stage (d) and
  later. Without them there is no sense of place and it is hard to tell which street you are on.
- The open ground is one flat grass texture to the horizon; it tiles visibly from above.
- Sidewalks and paths are flat ribbons laid on the people network: they overlap at corners, do not ramp down to the
  road at crossings, and generated ones sit a fixed 3.4 m outside the curb.
- Back lanes are a strip of asphalt laid across the verge: no curb cut where they meet the street, so the curb
  runs across their mouths. The reversing exercise spot has the same fault.
- No driveways. No parking lane markings. No arrows, no bike lanes, no painted medians.
- Curbs do not stop the car: you can drive over them and across the grass. There is no bump either.
- Roads are flat. The river bank, the underpass and the bridge are all at one level, so Spadina Cres runs *through*
  the University Bridge ramps rather than under the bridge. That whole corner (six of the ten tight paths) is wrong
  until levels exist or the ramps are left out.
- 33rd and Warman is one very large slab of asphalt with crosswalk lines far apart. It reads as a car park more
  than a junction. Real islands and channelising lines there are not in the map.
- Seven short streets between close junctions are squeezed almost to nothing (listed by `npm run world:surface`).
- Lane widths, lane counts and which lane turns are defaults wherever the map is silent (most of the core).
- The view from above is a diagnostic, not a pretty picture.
- Headless counts only. I have no frame rate for this map.

**For the user to judge**
1. Drive it (`?world=saskatoon`): the loop from the exam centre if you can follow it without signs, or anywhere.
   Do the streets, corners and widths feel like the real ones? Any corner you cannot make without mounting the curb?
2. The eleven screenshots and `plan.png`: anything in the wrong place.
3. `plan-33rd-warman.png` and `plan-25th-spadina.png`: are the paths now what traffic does?
4. The Spadina / University Bridge corner: leave the ramps out of the core, or keep them and set widths by hand?
5. Corner radius 5 m everywhere: too tight, too generous, or right for City Park?

**Benchmark for you to run (I have not measured frame rate)**
The F1 benchmark measures Low, Medium and High in one go (about 12 seconds) from where the car stands.
1. `npm run build`, then `npm run preview`, and open the address it prints with `?world=saskatoon` on the end.
2. With the browser on the **AMD chip** (the menu shows the GPU and says integrated): press Start, stay at the curb
   outside the exam centre, press F1, press Benchmark, wait, press Copy results, paste it to me.
3. With the browser on the **RTX** (the menu says discrete): the same again.
4. If you have time: drive to 33rd and Warman and to Spadina by the river and run it once more at each, on either GPU.
5. For comparison, one run per GPU on the practice town (the address without `?world=saskatoon`), at its start.
6. What I will read: the frame rate and worst frame for **Low on the AMD chip** and **Medium on the RTX**, with the
   draw calls and triangles beside them. Target: 60 on both. The exam centre is the heaviest of the five places in
   my table (53 calls on Low, 175 on Medium, headless).
The benchmark was written for the practice town and I have only run the real map headless: if it fails or shows
nothing on the real map, tell me what you see.

**Not done, on purpose**: stage (d). Nothing of it is started.

## R8 stage (b): the lane graph and people network on real streets (2026-12-07; accepted by the user)
The game plays exactly as before: nothing loads the new world or this graph yet. This stage is a generator, a checker,
tests and pictures.

**Done**
- `src/world/streetLaneGraph.ts`: lanes, turning paths, holds, conflicts, lane changes and the people network for
  world format v2. Details and numbers: `docs/R8-PLAN.md`, "Stage (b) as built".
- The converter lists each junction's allowed movements (`junction.moves`), so the big merged junctions and the
  map's turn restrictions are handled as data. World rebuilt; route unchanged (4,685 m); no control changed.
- `laneGraph.ts` gained optional fields only (street, direction and lane on an edge; `uncontrolled` hold; `path`
  for people; lane changes). The grid town's graph and its tests are untouched.
- `npm run world:lanes` draws the pictures in `docs/shots/r8b/` and prints the checks and counts (about 2 minutes).
- School survey and a route proposal: `docs/R8-PLAN.md`, "School zones". **Route not changed.**
- `npm run check`: typecheck, lint, 435 tests, all pass (19 new in `tests/streetLaneGraph.test.ts`).

**Pictures (opened and looked at)**: `docs/shots/r8b/` lanes.png, people.png, junction-33rd-warman.png,
junction-25th-spadina.png, junction-divided-signal.png, junction-skew-fork.png, junction-residential.png,
people-downtown.png, people-citypark.png, people-33rd-warman.png. No "before": this is new data, not a changed view.

**What falls short**
- 33rd and Warman: every allowed movement has a path and the banned turns have none, but the paths are long (up to
  about 130 m), cross one another freely and are not what a driver would call lanes through the junction. Good
  enough for traffic to get through; it will need guide paths by hand or by rule once stage (c) shows the surface.
- 25th and Spadina: the 42 m link between the two junctions is squeezed to almost nothing, so the paths bunch into a
  knot there. Five streets are squeezed this way (listed by `npm run world:lanes`).
- A two-way road that becomes a divided pair shifts its lanes sideways over 14 m: a visible S.
- Where a road has more lanes after a junction than before, or fewer, lanes spread or merge inside the junction.
  No map data says which lane does what (no `turn:lanes` in the core), so left-from-left, right-from-right is assumed.
- Lane counts are taken from the approach end of each street and held along it. Only one street varies
  (Spadina Cres at the bridge ramp).
- Some one-way pieces can only be reached from outside the area (the lanes off the University Bridge, 33rd St
  eastbound west of Warman Rd): traffic can use them, the test route cannot. U-turns round a median are not offered.
- People: generated sidewalks are a fixed 3.4 m outside the road edge, not placed against real lots; a few stubs
  remain beside Warman Rd; generated crossings at the west side of 33rd and 2nd Ave N run at odd angles; 9 % of the
  network (22 small pieces, mostly park and campus paths) is not joined to the main piece.
- **A likely map-reading error, for your ground check:** at the fork where 2nd Ave N leaves 3rd Ave N (just south of
  Duke St) the map has a yield sign tagged `direction=south`. Stage (a) reads that as "southbound traffic yields",
  which puts the yield on the four-lane road. The one-lane northbound piece of 3rd Ave N joining there is the
  likelier one. One line in `saskatoon-overrides.json` fixes it once you say which.
- Curb clearance of turning paths is unchecked until stage (c).

**For the user to judge**
1. `docs/shots/r8b/lanes.png` and the five junction close-ups: do the paths go where traffic really goes?
2. `people.png` and its close-ups: are generated sidewalks (orange) and crossings (dashed) where you would expect?
3. The school-zone proposal (spur past North Park Wilson School, about 0.9 km more and a bigger area) or keep
   City Park Collegiate switchable.
4. The yield at the 2nd Ave N / 3rd Ave N fork.
5. Stage (a) answer 1 to 3 arrived with its "[or: change ...]" placeholder unedited; read as "OK as drawn".

## R8 stage (a): world format v2 and the OpenStreetMap converter (2026-12-07; accepted by the user)
The game itself plays exactly as before: nothing loads the new world yet. This stage is data, a converter and tests.

**Done**
- **World format v2** (`src/world/streetWorld.ts`): streets from junction to junction with a cross-section per piece;
  junctions with their arms, each arm's control and the map's turn restrictions. Every value records whether it came
  from the map, from a default, or from the overrides file.
- **Converter** (`src/world/osm/convert.ts`, pure and deterministic) and three commands:
  - `npm run world:update`: downloads the box from OpenStreetMap and rebuilds the world. One command. It prints which
    junction controls changed, so your map edits are visible when they arrive.
  - `npm run world:osm`: rebuilds without downloading (after editing the overrides file).
  - `npm run world:picture`: draws the world into `docs/shots/r8a/`.
- **The core converted** (`src/world/saskatoon.json`, 0.8 MB): 193 streets (24.0 km), 81 intersections, 45 back lanes,
  1468 buildings (and 409 backdrop ones), sidewalks, crossings, parks, trees, the river bank.
  - Controls: 17 signals, 2 all-way stops, 30 stop-sign junctions, 3 yields, 29 uncontrolled.
  - **22 controls are from the map; 59 are our defaults** (stop on the smaller street, or uncontrolled
    between equal streets). `docs/R8-JUNCTIONS.md` lists every junction with its id.
- **Overrides file** (`src/world/saskatoon-overrides.json`): area, defaults, the start (one value), the exam centre's
  label, the City Park Collegiate zone (**off**), junction controls set by hand (**none yet**) and the route's points.
  `docs/R8-PLAN.md` lists them. An override naming a junction that does not exist stops the build with a message.
- **The route** is found by the converter: 4.7 km, 17 steps, with the three-point turn and the back-lane reversing
  added on Princess St.
- **Start card:** "R3 VIEWS · ROUTE 1" is now "ROAD TEST PRACTICE · ROUTE 1". "Map data © OpenStreetMap contributors"
  (linked) is on the start card and in the credits.
- **Licence:** `CLAUDE.md` allows ODbL for OpenStreetMap map data only. `src/world/SASKATOON-README.md` offers the
  world data under the ODbL. `ASSETS.md` updated.
- **Plan updated** with your eight decisions, the overrides in force, the rule table with proposed placeholder points,
  the route as built, and "Stage (a) as built".

**Checked**
- `npm run check` passes: 416 tests, 19 of them new (`tests/osmWorld.test.ts`): each converter rule on a small
  hand-made map; the committed world's references, controls, reachability and route; and that converting the download
  again gives the committed file byte for byte.
- `npm run world:update` was run for real once: Overpass refused the first try (HTTP 502), answered the second, and the
  rebuilt world was identical apart from the map timestamp.
- Pictures opened and looked at: `docs/shots/r8a/world.png`, `route.png`, `detail-downtown.png`, `detail-citypark.png`,
  `start-card-before.png`, `start-card-after.png`, `start-card-credits-after.png`.
- `npm run e2e` was **not** run: the only change the game shows is two lines of text on the start card, which the
  screenshots cover.

**What falls short**
- The pictures are a flat drawing of the data, not the game. Nothing here shows how the streets will look.
- Street widths are the map's where tagged (40 % of length) and class defaults elsewhere, so some streets are
  drawn wider or narrower than they are.
- Streets that leave the area end as stubs at the first map point outside it; some stubs south of 25th St are over
  100 m long. Stage (c) has to end them properly.
- Each junction is a point with a radius, not a shape. The big ones (33rd/Warman with 7 legs, 25th/Spadina at the
  bridge) are only merged, not understood; stage (b) has to draw their turn paths.
- Only 8 of the map's turn restrictions are attached to junctions. The rest name median links that were folded
  into a junction; stage (b) must handle them.
- Parking aisles, driveways and the pay lot beside the office are not in the world.
- With the zone off, nothing on the route is a school zone.
- The start card's headline still describes the grid town ("One stop sign, one school zone, one examiner"). It
  changes when the Saskatoon route becomes playable.

**For you to judge**
1. `docs/shots/r8a/world.png`: is this the right area? Is the west edge (just beyond 1st Ave N) where you want it?
2. `route.png`: the route with the two new manoeuvres. Is the three-point turn spot (Princess St east of 9th Ave)
   quiet enough? Is the reversing lane (north side of Princess, between 7th and 6th) a good one?
3. `detail-downtown.png`: the start arrow at the curb outside the exam centre, facing south. Right place?
4. The rule table in `docs/R8-PLAN.md` section 6: change any proposed points.
5. `docs/R8-JUNCTIONS.md`: the ids you need for overrides. The ones on the route marked "our default" are listed in
   driving order in the plan, section 8.
6. Try it: add a junction to `"junctions"` in the overrides file, run `npm run world:osm`, then `npm run world:picture`.

**Benchmark:** nothing to compare for this stage, because the game draws nothing new. What would help now is a
baseline of today's town, taken once, to compare against at stages (c) and (d): F1 benchmark, Copy results, on **Low
with the AMD chip** and on **Medium with the RTX**. The figures to compare later are frames per second at each of the
five bookmarks, draw calls, triangles, and the sim's microseconds per tick. Targets stay 60 fps on both, and under
300 draw calls.

## R8 planning (2026-12-07; reviewed by the user the same day)
- **Done:** OpenStreetMap data for the area around the exam office downloaded (`assets-src/osm/`, git-ignored;
  `ASSETS.md` has the row and the query). Analysed. `docs/R8-PLAN.md` written, with three pictures in
  `docs/shots/r8-plan/` (coverage, controls, route). `docs/R6-PLAN.md` says (e) moved to R8.
- **No game code changed:** nothing in `src/`, `tests/` or `index.html`. `npm run check` was not re-run, because
  only documents changed.
- **Main findings:**
  - The named edges give 2.07 km by 1.38 km, not 1.2 by 1 km. The plan recommends building east of 1st Ave N first.
  - 103 intersections; 63 have no control tagged in OSM. 25 of those are on the proposed route.
  - Speed limits are missing on 57 % of street length, lanes on 41 %, parking on 81 %.
  - No construction is tagged near 1st Ave: the Link work is not in the data.
  - OpenStreetMap's licence (ODbL) is not CC0 or CC BY. The generated world file would have to be offered under it.
  - City of Saskatoon open data has no clear licence. None of it was used.
- **Not verified:** every performance figure in the plan is an estimate. The route's time (15 to 17 minutes) is an
  estimate. The per-street numbers come straight from the analysis script; I did not check them by hand against the map.
- **The user answered the decisions** (recorded at the top of the plan) and will do the ground check with
  StreetComplete, adding signs to OpenStreetMap.
- **(c2)** was accepted by the user (driven, "feels good"). The F1 benchmark is still not pasted.

## R6 paused; merged and deployed (2026-12-07)
- Change of plan (user): R6 stops after stage (c2). R8, the Saskatoon slice from OpenStreetMap, starts next. R6 stages
  (c3), (d) and (e) follow R8 and are built on the real map. `docs/R6-PLAN.md` says so.
- `npm run check` passed on `r6-life` (397 tests). `r6-life` is merged into master (`db55b64`) and pushed.
- The Pages deploy (run 47908092995) passed. The live site, https://nasiksami.github.io/road-test-simulator/, loads in
  headless Chromium: start card over the cockpit, traffic in the mirror, the Traffic difficulty menu present, no page
  errors and no failed requests.
- Noticed on the live site: the start card still says "R3 VIEWS · ROUTE 1". Left as it is.
- Still waiting from you: your look at (c2) (list below), and the F1 benchmark on the reference machine.
- Branch `r8-osm` created from master. Nothing built on it yet.

## R6 stage (c2): intersection etiquette, the player, gap acceptance, parking moves, difficulty (2026-12-07; stopped here, (c3) not started)
Built on `r6-life` on top of the accepted (c1). The (c1) follow-ups are done as part of it.

**Your note "Also from my drive: [delete this line, or add what you noticed]" came through unfilled.** I took it as
nothing more to add. If you did notice something, send it with your look at this stage.

### What was built
- **One right-of-way judgement for the AI and the examiner** (`src/sim/rightOfWay.ts`).
  - Who goes first at a stop, whether a car is ahead of the player, and whether the player may go are all decided in
    one place.
  - The AI yields by it and the `yield.crossTraffic` detector faults by it, so they can't disagree.
  - The fault's label is now "Did not yield the right of way to another driver". The points are unchanged and still
    placeholders.
- **Your three rules for a player who takes a right of way they don't have:**
  1. **The AI never causes a collision.** The swept-path check now predicts where the player will be (their velocity,
     up to 2 s on), so a player moving into the path counts before they are in it.
     - A car does **not** brake for a player closing on it from behind. That would only bring the contact on, and
       keeping clear is the follower's job. I found this while taking the shots (details under "Found and fixed").
  2. **A car still on its approach** brakes hard, up to the grip limit (7.5 m/s²). A car that had taken its turn but
     is still behind its line gives the turn up if it can still stop. The player gets the yield fault.
  3. **A car past its line keeps clearing the box.** It does not slow politely or reverse, and brakes only at the last
     moment (its stopping distance plus 1 m) if the player physically blocks it. The player still gets the fault.
- **All-way stop:**
  - first to stop goes first;
  - when two stop together, the car on the right goes;
  - a stand-off is broken after `deadlockWait` (3 s, plus up to 2 s from the seed).
  - A car standing at its line with no room past the box doesn't hold priority. That fixed a gridlock on HARVEST.
- **Gap acceptance** (follow-up 2):
  - each driver needs a gap between 4.0 and 6.0 s, set per driver from the seeded random stream;
  - left turns add 0.5 s;
  - after 5 s of waiting, the needed gap shrinks by 0.1 s per second, never below 4.0 s.
  - Never a crash: see the tests.
- **Density and queues** (follow-up 3):
  - Difficulty (Easy / Normal / Busy) sets the share of the preset's car count (0.6 / 0.85 / 1.0);
  - it also sets the chance that a new car brings 1 to 3 more behind it (0.25 / 0.55 / 0.75). That's what makes
    queues.
  - It stays within the Low and Medium counts. It's on the start menu (Traffic) and in F1.
- **Small driver habits** on Normal (12 % of drivers) and Busy (25 %): a late or missing signal, 5 to 8 km/h over, a
  slow rolling stop, stopping a little past the line, a hesitant start. None of them ever causes a crash.
- **Parking moves:**
  - a parked car sometimes signals and pulls out into a gap (about every 40 s);
  - a new car sometimes parks in a free space (8 %).
  - The parked list is live sim state and stays solid. A space's way in and out must be clear of taken spaces, and no
    taken space's way in or out may pass over it.
- **Indicators** (follow-up 1):
  - the lit lens glow is raised to 4 (`trafficIndicatorGlow`);
  - a soft amber glow, 0.5 m across, is drawn over each lit lens, front and rear (`trafficFlareSize`, `trafficFlare`).
    It always faces the camera and is one extra draw call for all cars together.
- **Bookmark 3** (follow-up 4): its moment moves from 28 s to 18.5 s (1110 pre-roll ticks), so cross traffic is in
  view again.
- **AI overlay** (follow-up 5): planned paths are now ribbons like the people's paths:
  - a dashed route ribbon 0.4 m wide;
  - a car outline 0.15 m wide;
  - a bar at the front.
  - Green means going, red means holding, grey means parked.
- **Screenshot URL:** a new `go=N` puts the player in Drive and gives full throttle for N ticks, for staged
  pull-outs.

### Found and fixed while taking the shots
- **Indicator glows were in the wrong place.** The glow was positioned with the last wheel's (spinning) matrix instead
  of the body's, so it showed up in the middle of the bonnet or the tailgate. It now sits on the lens.
  - I also made the lens finder sturdier: it splits clusters by side of the car and takes the median.
- **A car braked in front of a player closing on it from behind.**
  - The case: seed 1, at 13 s. A player floors it out of WILLOW, behind a car turning right off PRAIRIE into the same
    lane.
  - The player's predicted path ran through that car into its own path, so it braked at the grip limit.
  - It now doesn't. The player still runs into it, because they never brake; that's their collision.
  - This also changes one recording: the flat-out driver on seed 5 now gets the same speed fail as every other seed,
    instead of running into a car. Both are automatic fails.

### Tests (`npm run check`: typecheck, lint, 397 tests, all pass)
- **Rule 1:**
  - a player who rolls through every stop and right of way in the town at 15 km/h, in Busy traffic with habits on, is
    never hit (seeds 1 and 2, all 28 ways in crossed);
  - a car does not brake for a player closing from behind. Without the fix this fails at −7.5 m/s².
- **Rule 2:**
  - a through car 50 m off brakes hard (between −4 and −7.5 m/s²) when the player pulls out, and the player is
    faulted;
  - the same pull-out with the car 110 m off is not a fault and the car barely brakes (the case that must not fault);
  - a car that took the box but is still behind its line holds back, and the player is faulted.
- **Rule 3:**
  - a car past its line clears the box, and the player driving in on it is faulted;
  - at the all-way stop, a left-turner with the player stopped in its path brakes only at the last moment, never
    reverses, stops within 3 m without contact, then clears once the player has gone. The player is faulted.
- **Gap acceptance never causes a crash:** soaks on Easy and Busy over several seeds show no overlaps and no stuck
  cars.
- **The careful driver scores 0 on every seed:**
  - 6 seeds in `drives.test.ts` (new times 50, 43, 42, 53, 80, 44 s, since it now waits behind queues);
  - 12 cases in the world guard.
- **Queues and waits** (400 s soaks, Normal):

| Seed | Queues of 2+ | Longest | Stop wait p90 | Longest wait |
| --- | --- | --- | --- | --- |
| 1 | 28 | 5 | 5.2 s | 15.0 s |
| 2 | 26 | 3 | 5.6 s | 31.5 s |
| 3 | 23 | 5 | 3.0 s | 26.3 s |
| 4 | 32 | 4 | 2.9 s | 12.8 s |

  The longest waits, 26 and 31 s, are left turns across busy PRAIRIE ST. The 90th-percentile wait (p90) is under
  6 s, so the 15 s two-way-stop waits of (c1) are gone for most drivers.
- **Recordings re-made deliberately** (`drives.test.ts`, `tests/fixtures/world-guard.json`, each with a dated note):
  - the careful driver: clean everywhere, with new times;
  - the rolling driver now also cuts off cross traffic on several seeds;
  - the flat-out driver: the same speed fail on every seed.

### Sim cost per tick (whole sim, Node, this machine)
| Cars | Preset | µs per tick | Share of a 16.7 ms frame |
| --- | --- | --- | --- |
| 11 | Low | 84 | 0.5 % |
| 15 | Medium | 207 | 1.2 % |
| 25 | High | 319 | 1.9 % |
| 30 | the pool | 438 | 2.6 % |

Medium went from 157 to 207 µs per tick. The gap and right-of-way checks run each tick for every car waiting at a line.

### What to compare in the F1 benchmark (you run it)
- Low on the AMD chip and Medium on the RTX, as before: fps and the frame-time line.
- There is one new draw call: the indicator glows, all cars together. The AI overlay (off unless you turn it on) is one
  mesh.
- Then try Busy on Low. It's the full preset count with more bunching. If Low drops below 60, tell me the number.

### Shots (`docs/shots/r6c2/`, headless, seed 1)
- `hard-stop-pull-out.png`: taken from behind car 23, a pickup westbound on PRAIRIE.
  - The player (red) is pulling out of WILLOW across its lane, 21 m ahead.
  - The pickup is at 4.4 m/s, braking at 6 m/s², down from 8.6 m/s. Both brake lamps are lit and its left indicator
    glows.
  - It stops short; the player is faulted a moment later.
- `car-clearing-box.png`: the player has driven into the box while car 8, a beige sedan turning left, is clearing it.
  Car 8 keeps going at 4.5 m/s and passes in front; the player gets `yield.crossTraffic`.
- `queue-stop-line.png`: about 226 s in, northbound PRAIRIE at WILLOW, looking south from above the corner. The head car
  is at the line with its indicator lit and three or four behind it.
  - It's hard to read: the cars parked along the east curb sit right next to the queue, and only the lit indicators and
    headlights show which cars are queued.
- `indicators-30m-front.png` and `indicators-30m-rear.png`: car 8 at the southbound line, signalling left, seen from
  30 m in front and 30 m behind (40° view, 720 px high). Both lit lenses read as clear amber dots.
  - The front one is small: about 6 px across at this distance.
  - Behind it, the pickup shows its rear left indicator clearly.
- `3-intersection-corner-before.png` / `-after.png`: bookmark 3. Before, the box was empty. After, a pickup turns
  through the box with its right indicator glowing, a sedan crosses westbound, and four cars wait or come on the far
  approaches.
- `ai-overlay-before.png` / `-after.png`: before, 1-pixel lines. After, ribbons that read at this height: green dashes
  for the cars going, red for the one holding, and the player's route in cyan.

### Falls short
- **The indicator glow is tied to sim time and to each car's phase.** A frozen screenshot catches it lit only about
  half the time; I picked lit moments.
- **At 30 m the front glow is small** (6 px at 720p, 40° view). It's brighter than before but not large. If it still
  doesn't read when you drive, raise `trafficFlareSize` (0.5 m now) or `trafficFlare` (1.6) in F1 and tell me the
  value.
- **The queue shot is busy.** Parked cars next to the queue make it hard to see which cars are queued.
- **Two waits of 26 to 31 s** for a left turn across PRAIRIE on seeds 2 and 3. That's realistic in a busy stretch, but
  longer than the rest.
- **The "player behind" exemption** applies whenever the player is behind the car and heading within 60° of it. If
  you drive up beside a car and cut in sharply, it is judged by the normal swept path, not this exemption.

### What to watch while driving
- **Indicators** (feel, I can't judge it): can you see the front indicators of cars waiting across the intersection,
  about 30 m away, in daylight? And the rear ones of the car ahead in a queue?
- **AI braking** (feel): pull out in front of a car on PRAIRIE.
  - It should brake hard but stay smooth: no reversing, no stopping dead from 50 km/h in a car length.
  - Then drive into the box while a car is already crossing. It should carry on and clear, not stop politely.
- **Waiting at a two-way stop:** cars should go after a 4 to 6 s gap, sooner when they've waited a while. Tell me if
  any still sit there too long, or if any pull out too boldly.
- **Queues:** 2 to 4 cars at a stop line should be common. Try Busy from the start menu.
- **Parking:** now and then a parked car signals and pulls out, and a car pulls into a free space.

## R6 stage (c1): traffic AI on the lane graph (2026-12-07; accepted by the user the same day)
Step 1 (the e2e waits) is committed on its own (`3476788`). boot, head and pause now step the sim through a test
hook (`__rts.advance`) instead of waiting on frames. Run alone, all three pass: boot 3.8 min, head 6.8 min, pause
16 min on the software renderer. They check the same things as before.

### What was built
- **Where it lives:** `src/sim/traffic.ts` and `src/sim/trafficMap.ts`. Pure sim: fixed 60 Hz, its own seeded
  random stream (`aiRng`), no Three.js; the ESLint purity rule passes. Replays from seed plus input log still match
  (worldGuard checks all 46 scripted drives tick by tick).
- **Routes:** each car drives lane edges and turning paths from a town edge to a town edge. At each intersection it
  goes straight (55 %), right (22.5 %) or left (22.5 %).
- **Speed:** each driver's speed is the limit less up to 7 %. Cars slow ahead of turns to the lane graph's turn
  speeds, and in the school zone.
- **Following:** IDM.
  - Gap: 2 s at speed, 2 m standing.
  - Acceleration: 1.5 m/s² (2.0 from a stop). Comfortable braking 2.2 m/s², at most 7.5.
  - Jerk is limited to 3 m/s³, so stops and starts are smooth. In the soak, less than 0.2 % of ticks brake harder
    than comfortable.
  - It also sweeps the path ahead for other cars, the player and the pedestrian.
- **Stop signs:** a full stop with the front bumper behind the line, for 1 s plus up to 0.8 s by driver. Then the
  car goes when the way is clear. **Crosswalk holds:** it waits for the pedestrian.
- **Who goes (a cautious stand-in until (c2)):**
  - Through traffic before cars from a stop.
  - First stopped, first to go.
  - Gaps: 7 s straight, 6.5 s right, 7.5 s left.
  - It never enters a conflicting path that another car has taken, nor a box with no room on the far side.
- **The player at the same intersection** (your rules from this session):
  - A player who stopped first goes first. If they then sit still for 4 s, the AI takes it as being waved on.
  - A car that has taken the intersection but is still behind its line holds back when the player moves off.
  - A car over its line clears the intersection. It does not slow or yield for the player there; it stops only short
    of actually driving into the player's car.
  - A player who enters while such a car is in the box gets `yield.crossTraffic`, scored under the existing rule.
- **Indicators:** on 30 m before a turn (or while waiting at its line), off once round it.
- **The car models:** pitch, roll, brake lamps and indicators come from the sim's real acceleration, lateral
  acceleration and signal (`aiInput`), not from guesses.
- **Spawning:**
  - Cars spawn at town edges more than 120 m from the player.
  - At the start they fill the roads at least 50 m from the player.
  - They despawn when they reach their edge.
  - A watchdog removes a car stood still 90 s out of sight; it never fired in any test.
- **Count by preset:** Low 10, Medium 16, High 24 (F1 panel, Traffic AI). The count is read at the start of each
  test.
- **F1 panel, "Traffic AI: planned paths and states":** each car's next 60 m as a dashed line, and its outline,
  coloured by state:
  - green: cruising;
  - cyan: following;
  - orange: slowing for a line or a gap;
  - red: holding;
  - violet: turning.

  `&ai=1` in the URL turns it on.

### Not as planned / left for (c2)
- **Not covered:**
  - Back lanes, driveways and parking.
  - Proper all-way-stop etiquette: only first-come-first-go and through-before-stop are done, with no "car on the
    right" rule.
  - Yielding to the player by the rules' own right-of-way judgement.
- **Your rule clashes with the plan for (c2):** the plan says the AI brakes hard when the player takes a right of
  way they don't have. Your rule from this session says a car past its line clears and does not dodge. I followed
  your rule. (c2) needs to settle which applies where.
- **Soak length:** 400 s per seed, not the plan's 10 minutes, because a test ends at 420 s.
  - High count: 8 seeds.
  - Low and Medium counts: 2 seeds each.
  - The standstill limit is 45 s, not 30 s. At a busy two-way stop, a car waiting for a 7.5 s gap can wait longer
    than 30 s.

### Tests (`npm run check`: typecheck, lint, 375 tests, all pass; the five bookmark shots pass)
- **Overlap and stuck checks:** over 8 seeds × 400 s at 24 cars, plus 4 runs at 10 and 16 cars:
  - no two cars ever overlap, and nothing goes NaN;
  - no car is stuck;
  - every car leaves at an edge;
  - the count holds.
- **Stop lines:** obeyed every time (full stop behind the line).
- **Smoothness:** braking never beyond 7.5 m/s², hard braking rare, signals on at least 2 s before every turn.
- **Determinism:** the same seed gives the same traffic; another seed gives different traffic.
- **Each checker fails on a broken case:** overlapping cars, and a car rolling through a stop line.
- **Queue behind the player:** cars queue behind the player parked in their lane and stop 0.8 to 6 m short.
- **The two cases you asked for:**
  - a car behind its line holds back when the player moves off (with the rule switched off, this test fails);
  - a car past its line clears without slowing, and the player who drives in on it gets `yield.crossTraffic`.
- **Recorded results, re-recorded deliberately** (`drives.test.ts` and the worldGuard fixture; reasons in each
  file's header). The two scripted cross-traffic cars are gone, and the traffic draws on its own random stream:
  - the careful driver is still clean on every seed; only its wait at the stop sign changed;
  - the flat-out driver fails the same way;
  - the rolling driver's pedestrian and cross-traffic marks moved between seeds;
  - rolling seed 8 used to end in a collision with the old scripted car (which could not brake) and no longer does.

### Sim cost per tick (whole sim, Node, this machine)
| Cars | Preset | µs per tick | Share of a 16.7 ms frame |
| --- | --- | --- | --- |
| 10 | Low | 78 | 0.5 % |
| 16 | Medium | 157 | 0.9 % |
| 24 | High | 267 | 1.6 % |
| 32 | most the panel allows | 406 | 2.4 % |

### What to compare in the F1 benchmark (you run it)
- **What to run:**
  - Low on the AMD chip and Medium on the RTX, as last time: fps, and the frame-time line, sim ms in particular.
  - Then the same with the traffic count set to 0 in the F1 panel. That is the cost of the traffic.
- **What to expect:**
  - The sim should add well under 1 ms a frame.
  - Drawing costs more than the sim. Before (c1) there were only the two scripted cars; now there are 10 on Low and
    16 on Medium, each a full car model with lamps (see the draw-call counts in the bookmark log).
  - If Low drops below 60, try 6 cars and tell me.

### Shots (`docs/shots/r6c1/`)
- `traffic-prairie.png`: PRAIRIE from a raised corner. One car is mid left turn and another mid right turn, while
  parked cars line the cross street.
- `traffic-aspen.png`: ASPEN, an all-way stop. A car crosses the box while two wait at the far stop line and one
  comes from the east.
- `traffic-signal-turn.png`: from behind the left-turning car. Its rear left indicator is lit amber.
- `traffic-queue-stop-line.png`: three cars nose to tail at the southbound WILLOW stop line on PRAIRIE, waiting for
  through traffic on PRAIRIE.
- `traffic-ai-overlay.png`: the F1 overlay over the lane graph. The two turning cars are outlined in violet, with
  their dashed paths.
- Bookmarks `1` to `5`, `-before` and `-after`. The before set is stage (b)'s after set: nothing drawn changed
  between them.
- The traffic shots use bookmark 3 with `&pre=<ticks>`, a new screenshot-only URL option that runs to another moment
  of seed 1. The player's car stays at the start curb.
- **Found and fixed:** the first bookmark 3 after shot had a traffic car inside the player's car. A bookmark puts the
  player's car down by hand after the pre-roll, and an AI car was standing on that spot. Bookmarks now take away any
  traffic car where the player's car lands; this is screenshot code only, not the sim.
- **Bookmark 3 has lost its cross traffic.** Its timing was set for the two old scripted cars, and at that tick the AI
  cars are elsewhere. I left the bookmark as it is (bookmarks are not moved casually); `traffic-prairie.png` is the
  view with traffic. Say if you want its moment moved.

| Bookmark (High, software renderer, counts only) | Draw calls (b) → (c1) | Triangles (b) → (c1) |
| --- | --- | --- |
| 1 Driver's seat | 182 → 188 | 2.47 M → 2.51 M |
| 2 Chase at the stop sign | 143 → 144 | 1.83 M → 1.92 M |
| 3 Raised corner | 132 → 131 | 1.65 M → 1.62 M |
| 4 School zone | 133 → 137 | 1.39 M → 1.42 M |
| 5 Pull-over | 129 → 135 | 1.26 M → 1.30 M |

All traffic is still one merged mesh, so the 24 cars add almost no draw calls.

### Falls short
- In daylight the indicator is visible but not bright at 20 m. In the queue shot the front indicators can't be seen
  at all from that angle.
- The overlay's dashed paths are thin, one pixel wide, and fade at a distance. They read best close up.
- Traffic is still light for a town this size: with 24 cars, queues of three are rare (one in 400 s on seed 1).
- The AI waits a long time at a two-way stop for a 7 s gap (up to about 15 s in the queue shot). It is
  cautious by design ("if in doubt, wait") and will feel timid.

### What to watch while driving
1. **Smoothness:** cars ahead of you should brake early and smoothly, and pull away gently. Brake lamps should come
   on as they slow, not only when stopped.
2. **Indicators:** they should come on about 30 m before a turn and go off after it.
3. **Stop signs:** cars should stop fully behind the line, pause about 1 to 2 s, then go.
4. **The PRAIRIE face-off:**
   - Stop at your line, then go. A car waiting opposite should let you through.
   - Wait 4 s or more without moving and it should go. If you move off just as it starts, it should stop again if
     it has not yet crossed its line.
   - Once it is over its line, driving in front of it costs you `yield.crossTraffic`.
5. **Lean:** cars leaning in turns and nosing down when braking should look natural, not exaggerated.
6. **Spawning:** no car should pop in or out where you can see it.
7. **Frame rate:** see the benchmark section above.

## R6 stage (b) fixes (2026-12-04, after the user's look)
The user accepted stage (b) with fixes. Done in this order:

### Browsers: audit of today's launches
- Every launch went through Playwright's `chromium.launch()`, which makes a fresh temporary profile and deletes it on close.
  - Headless: the bundled Chromium (e2e and every screenshot).
  - Headed, for the GPU benchmarks (bench, gputime, gpuwarn, menu, gauges, trace, prof, carmats, dbgdrive): `channel: 'chrome'`. That is your installed Chrome program, but with a throwaway profile, never yours.
- Never used: `launchPersistentContext`, `--user-data-dir`, Brave, or your own Chrome profile (logins, cookies, history).
- No leftover temporary profiles were found afterwards.
- The three rules are now in CLAUDE.md under "Browsers":
  - your own profiles are never used;
  - I ask before opening a visible window;
  - you run the frame-rate benchmarks yourself.

### Fixes
1. **Kiri '86 front plate:** the dark inner bumper behind the dropped plate is now painted the body colour (parked and traffic). It reads as a slightly lighter patch of bumper, because it faces a little more upward than the rest.
2. **Wagon grille:** the bars are recoloured grey trim (parked and traffic). Slats show, and the grille stands apart from the black lower bumper.
   - **No sheen.** The glossy surface (the lens class) is not drawn from behind, so the inside showed between the bars. Metal reflected the road and went black.
   - The grille sits in the car's own shade: a pure magenta test colour came out about a third as bright. So the source colour is near-white (#d0d4da) to read as dark grey. Facing the sun it will look lighter.
3. **Low savings:** none applied. The four "further savings" in the performance section stay as they are.
4. **Pickup: Doutrive '78** (CC BY 4.0: its `license.txt` plus Sketchfab's public record; the same author as the Kiri cars).
   - Dropped, as with the Kiri cars: badges, plates and interior.
   - It has no front indicators, so it signals with its rear blinkers only.
   - The tailgate's plate recess is painted the body colour, the same fix as the Kiri '86.
   - The ASSETS.md row and the credit line, in ASSETS.md and in the in-game Credits, are added.
   - The model rotation is now 4 (`trafficPlan.cars`).
   - Size 4.70 × 1.75 m. Body 12,078 / 4,300 / 688 triangles.
   - traffic.glb 0.42 → 0.68 MB.
   - First load: Low 8.6 MB, Medium 22.3 MB, High 37.5 MB.
5. **The boot, head and pause e2e tests, rerun alone** (the dev, preview and old comparison servers were all stopped first; one worker): **all three still fail, as before R6.**
   - boot: the start button is not enabled within its 5 s wait (loading in software takes longer).
   - head and pause: the 60 s waits for sim time run out, because the sim runs far below real time on the software renderer.
   - It is the test machine. The specs need longer waits or direct sim stepping, which is a separate job, not done.

### Build tool
`repaint` in the car specs: `{ match, box (source frame), cls, colour? }`. It moves the triangles inside a box to another surface class and colour. The build fails if a repaint catches nothing.

### Shots (`docs/shots/r6b/`)
- `traffic-four-models.png`: the wagon (nearest), the pickup beside it, then the Kiri '94 (red) and the Kiri '86 (dark) farther up the lane.
- `traffic-pickup-rear.png`: the tailgate with the plate recess filled.
- `traffic-kiri86-bumper-fixed.png`: the silver Kiri '86 from the front.
- `traffic-wagon-grille-fixed.png` and `-crop.png`: the white wagon's grille.

### Falls short
- The grille has no sheen, and the slat edges are faint in deep shade.
- The Kiri '86 plate patch is a shade lighter than the bumper round it.
- The pickup:
  - a faint outline of the plate recess is still visible;
  - a small light mark sits on its front fender (a side marker or a moulding, not a badge);
  - a few dark marks on the tailgate.
- The pickup and the Kiri cars are all older designs. The street is still a bit retro.

### What to judge
1. The four shots above.
2. Drive and look for the pickup in cross traffic: its rear blinkers and brake lights.

## R6 stage (b): traffic car models (2026-12-04, accepted with the fixes above)
The box cars are gone. Moving traffic is drawn with real models: the Kiri '86, the Kiri '94 and the station wagon.

### What was built
- **`models/traffic.glb`** (0.42 MB), built by `scripts/lib/traffic.mjs` (`npm run assets`):
  - the three cars, same parts dropped as the parked cars (badges, plates, interiors, textures);
  - the four wheels cut out and stored once per side, centred on the axle, at two detail levels;
  - three body levels; the far one keeps the wheels baked in;
  - every lamp its own surface class: head, indicators left and right, tail and brake left and right, reverse. The wagon's red rear lenses are brake light and indicator in one (North American style). The wagon's clear front lenses have their outer ends made indicators.
  - each car's size and four wheel centres go into the manifest; `tests/trafficModels.test.ts` checks them against the world file.
- **`src/render/traffic.ts`**: one BatchedMesh for all traffic, a pool of 32 cars, each car 5 instances (body and four wheels). One draw call per pass however many cars there are.
  - Detail by distance: full detail with separate wheels to `trafficLodNear` (25 m), middle detail to `trafficLodFar` (70 m), then the far body with its wheels baked in. Both are scaled by the preset's detail distance.
  - Wheels spin by distance travelled over their radius, and the front pair steers.
  - The body pitches under braking and acceleration, and rolls in turns. It eases in and is capped at 0.05 rad.
  - Lamps: the brake, indicator, reverse and lights bits ride in the instance colour's alpha. Indicators blink at 1.5 Hz, each car at its own phase. Daytime running lamps glow faintly all the time.
  - Paint from `trafficPlan.colours` (8 colours) by the sim's hue. Model by id, in turn, so any three cars in a row are all different.
- **`src/render/trafficPose.ts`** (pure, `tests/trafficPose.test.ts`, 7 tests): wheel spin, pitch and roll, lamp bits, blink timing. Tests that should fail are there too: wrong roll sign, a heading wrapping through ±π, a jolt on the first frame.
- **Tunables (F1, Lighting...):** `trafficLodNear`, `trafficLodFar`, `trafficHeadGlow` 0.6, `trafficLampGlow` 1.4, `trafficTailGlow` 0.5, `trafficPitch` 0.006 and `trafficRoll` 0.008 rad per m/s², `trafficTiltEase` 6 /s, `trafficMaxTilt` 0.05 rad.
- **World file:** `trafficPlan.cars` (the three models and sizes) and `trafficPlan.colours`.
- **Screenshot props** (`&prop=`) are now traffic models.

### Found and fixed on the way (parked cars too)
- **See-through cars.** The wagon's source body has open gaps:
  - round the grille;
  - at the lower corners of both bumpers;
  - above a rear wheel arch.
  - Through them you saw the far wheel (it looked like a stray fifth wheel behind the bumper) or the house behind. The parked wagons have had this since R5.
  - Fix: both car materials are drawn two-sided, with the inside dark and dull, so a gap reads as the inside of a car. Glass and lamp lenses seen from behind are still not drawn, because some lamp covers face inward and would black out the lamp. See `docs/shots/r6b/traffic-wagon-rear-see-through-before/after.png`.
- **Inside-out triangles.** Some source parts (lamp lenses, a rear bumper) were wound against their own normals. The build now turns each such triangle round, for parked and traffic cars alike. The parked wagon's middle level went from 3,022 to 3,527 triangles.

### Not as planned
- **The peg pedestrian stays.** The plan says to delete it with the box cars. But the scored pedestrian at the PRAIRIE crosswalk needs something to see until real people arrive in (c3) and (d). Deleting it now would leave an invisible pedestrian you can be marked for.
- **No new per-car lamp texture.** Lamp bits ride in the alpha of the instance colour texture the BatchedMesh already has. Same result, one texture fewer.
- **Pitch and roll come from the renderer**, from frame-to-frame speed and heading. The Phase 0 cross traffic has no acceleration in the sim. Stage (c) can feed the sim's own numbers through the same `PoseInput`.
- **No pickup yet.** It needs a download with a login (below).

### Pickup truck: please download
- **Doutrive '78 – Low poly model** by Daniel Zhabotinsky (the Kiri cars' author, so it goes through the same pipeline):
  - https://sketchfab.com/3d-models/doutrive-78-low-poly-model-30700a84311c4bea9ef722f0773ce92a
  - CC Attribution (CC BY 4.0), downloadable, about 24.6k triangles, a light pickup with no maker named.
- **Steps:**
  1. Click "Download 3D Model" and pick **glTF** (the converted zip, original textures).
  2. Unzip it so the file sits at `assets-src/models/doutrive_78/scene.gltf`.
  3. I check the `license.txt` inside the download, add the rules, rebuild and add the credit line.
- **Other options looked at:**
  - Kenney Car Kit (CC0): stylised, background only.
  - A "Blue pickup": NonCommercial, so excluded.
  - A Chevrolet C10: branded, so excluded.

### Numbers (High, headless software renderer, so counts only)
| Bookmark | Draw calls before → after | Triangles before → after | Changed pixels (>24 levels) |
| --- | --- | --- | --- |
| 1 Driver's seat | 182 → 182 | 2.467 M → 2.472 M | 0.04% (noise) |
| 2 Chase at the stop sign | 164 → **143** | 1.804 M → 1.829 M | 0.21% (parked wagon's underside) |
| 3 Raised corner | 179 → **132** | 1.533 M → 1.654 M | 2.2% (the two crossing cars) |
| 4 School zone | 133 → 133 | 1.387 M → 1.391 M | 0.04% (noise) |
| 5 Pull-over | 129 → 129 | 1.255 M → 1.255 M | 0.03% (noise) |

**AMD Low, real GPU, vsync, same scripted drive as the performance section:** 82–84 fps while driving, 95th-percentile frame 13.5 ms, under 1% of frames over 16.7 ms. That is the same as after the performance work (79–81 fps): the traffic and the two-sided car materials cost nothing measurable there.

Each box car was several meshes, each drawn again in every shadow cascade. Now all traffic is one mesh. A near car is about 10k triangles per pass (body plus four wheels), and a far one about 0.6k.

### Tests
- `npm run check`: 330 tests pass.
- e2e: the five bookmark shots pass. views and street pass.
- **boot, head and pause fail, and failed before R6 too.** I ran boot at the stage (a) commit and at the end of R5: same failure.
  - Headless Chromium here draws in software. Loading takes about 8.5 s against the test's 5 s wait, and the sim then runs far below real time, so the 60 s waits for sim time run out.
  - It is the test machine, not the game: the same build loads in 2.7 s in a plain headless script, and the real GPU runs at 80+ fps.
  - Fixing the specs (longer waits, or stepping the sim directly) is a separate job. I have not changed them.

### My critique (`docs/shots/r6b/`)
- **Bookmark 3:** the two box cars are a silver Kiri '94 (westbound, north lane) and a green Kiri '86 (eastbound, south lane). They sit right in their lanes, with shadows. They read as cars, not placeholders. Other bookmarks: unchanged, except the parked wagon's underside in bookmark 2.
- **`traffic-three-models.png`:** all three models side by side, with DRLs on.
- **`traffic-lamps-brake-right-reverse.png`:** taken with a temporary hack that lit every prop's lamps (since removed). The Kiri '86 shows red brake lights both sides, amber right indicator and white reverse. At the first strength (2.5) the tone mapping turned the red orange, so the default is now pure red at 1.4.
- **Falls short:**
  - The Kiri '86 has a black rectangle on its front bumper where the plate was removed.
  - The wagon's grille is now a flat black hole: better than see-through, still not a grille.
  - From very low behind a wagon, the underside is a flat black slab.
  - Only 3 models. Two of them are 1980s Japanese sedans, so the street looks a bit retro until the pickup and something newer come in.
  - Lamps are flat emissive, with no lens flare. Bloom (High only) gives a little glow.
  - I could not watch wheels spin or bodies lean in a still. The pose maths is tested; please watch it while driving.

### What to judge
1. `docs/shots/r6b/3-intersection-corner-before/after.png` and the `traffic-*.png` close-ups. Do the cars look right? Are the lamp colours right?
2. Drive to PRAIRIE and watch the cross traffic. Do the wheels turn the right way? Are the brake lights clearly visible when a car slows? Is the body dip too much, too little or right? (`trafficPitch` / `trafficRoll` in F1.)
3. Download the pickup (above) if you want it in the mix.

## Performance: Low smooth on the AMD chip (2026-12-04, before stage (b); measured on the reference machine)
The user asked for Low and Medium to be benchmarked on this laptop and Low made smooth on the AMD chip, with fps before and after.

**Method:**
- Chrome (headed, real GPU) driven by Playwright, pinned to one GPU with `--use-adapter-luid`.
- Screen: 1920×1080 at 125%, 144 Hz, plugged in, vsync on.
- A scripted drive away from the start curb, with GPU time per frame from `EXT_disjoint_timer_query_webgl2`.

| While driving | Before | After |
| --- | --- | --- |
| **AMD Radeon (built-in), Low: fps** | 60–62 | **79–81** |
| AMD Low: frames over 16.7 ms | 28% | about 1% |
| AMD Low: 95th-percentile frame | 28 ms | 13.9 ms |
| AMD Low: GPU per frame, mean / 90th / 99th percentile | 14.8 / 19.8 / 22.3 ms | 10.8 / 11.6 / 16.9 ms |
| **RTX 3050 Ti, Medium: fps** | 97–98 | **about 115** |
| RTX Medium: frames over 16.7 ms | 10–12% | under 1% |
| RTX Medium: GPU per frame, mean / 90th percentile | 10.0 / 16.4 ms | 8.8 / 9.7 ms |

**What caused the lag:**
- The gauge cluster re-uploaded its whole canvas texture, with mipmaps, every time a needle moved. That was nearly every frame while driving, and once a second as the temperature warmed: about 6.5 ms of GPU on the AMD chip each time.
- Now the needles, hubs and indicator arrows are drawn in the shader. The canvas is redrawn only when the gear, lamps, temperature segment or redline change.
- A depth pre-pass for leaves (each pixel lit once) saved about 1.9 ms more.
- Stage (a0) itself did not change Low's frame time; a build from before (a0) measured the same.
- Medium or High on the AMD chip cost 53–58 ms and 81–86 ms of GPU per frame. That is the lag you feel if one of those presets was saved while Chrome was on the AMD chip.

**Further savings on Low, not applied (each is a visible trade, your call):**
- shadows off: −2.2 ms;
- render scale 0.85: about −2.1 ms;
- detail distance 0.45: −0.7 ms;
- clear coat off: −0.25 ms.

**Also done:**
- The menu, the pause menu, F1 and the benchmark report show the GPU Chrome is drawing on, labelled integrated or discrete. Integrated starts on Low and discrete on Medium.
- The chrome://gpu warning about dynamic indexing came from the house shader. Fixed: 6 warnings → 0.
- CLAUDE.md and the spec now say Low (AMD) and Medium (RTX) are the 60 fps targets; High is optional.
- The bookmark shots before and after this work differ by under 0.04% of pixels (noise): the changes are invisible.

**To make Chrome use the RTX:** Windows Settings › System › Display › Graphics › Google Chrome › Options › High performance. Then restart Chrome. The menu line should say "(discrete)".

**Please check on the reference machine:**
- Run the F1 benchmark on Low (AMD) and Medium (RTX), and paste the report.
- Drive a minute and watch the needles: do they look and move right?
- Is there a one-off hitch at the first drive start? I measured one ~100 ms frame there, the same before and after.

## R6 stage (a): lane graph, with the pre-(a) fixes (2026-12-04, accepted by the user)
Follow-ups from the user's acceptance:
- People's paths in the overlay are now 0.35 m ribbons (`docs/shots/r6a/lanes-*-ribbons.png`). Done.
- Move the corner waiting spots to the curb ramps: to do in stage (c3).

Stage (a0) was accepted by the user. Before stage (a) the user asked for distance limits, mailboxes and three notes; all are done, and the lane graph is built.

### Before stage (a)
- **Distance limits for houses (High back at the R5 triangle count):**
  - `npm run assets` now builds two lower detail levels of each house (`<name>~lod1`, `~lod2`) at about 40% and 15% of its triangles.
    - Each part (wall, roof, trim...) is simplified on its own, so colours never bleed between parts.
    - It uses meshoptimizer's sloppy simplifier. The pack's parts are open shells, and the ordinary one only got to 75%.
  - Each house picks its level by distance from the camera:
    - full detail to `houseLodNear` (90 m);
    - middle detail to `houseLodFar` (200 m);
    - beyond that, the far version.
  - Houses beyond `houseShadowRange` (160 m) leave the shadow maps.
  - All three distances are in the F1 panel and are scaled by the preset's detail distance. On Low (×0.6) that is 54 / 120 / 96 m.
  - The rule applies by distance to every house, PRAIRIE's included, not only the new neighbourhoods. Whichever way you drive, a far house is cheap. Near PRAIRIE's houses keep full detail in every bookmark.
  - Trees needed nothing. Beyond about 90 m (scaled by size) they are already billboards that cast no shadow, so the new neighbourhoods' trees cost little.
  - The house model file went from 0.62 MB to 0.34 MB, because the R6 levels compress well.
- **Community mailboxes:** ASPEN and HARVEST have two each, like PRAIRIE: one on the cross street and one on WILLOW, on their own blocks.
- **Notes recorded for later:**
  - The back lane north of HARVEST that stops in the grass is noted in `docs/R6-PLAN.md` stage (e), with the strip mall.
  - **HARVEST DR's frontage:** a collector should later get different frontage from the residential streets: houses backing onto it with rear fences, a few larger houses, or a church. Not now (user, 2026-12-04).
  - **All-way stop tab:** left out until the user gives the wording.

### The lane graph (`src/world/laneGraph.ts`, pure, built from the town data in about 70 ms)
| Part | What and how many |
| --- | --- |
| Street lanes | Every lane both ways on WILLOW and the cross streets, out to 300 m beyond the outer intersections. They are cut wherever something joins: 1,409 pieces. |
| Turning paths | 38: straight, right and left from every approach lane. A right turn ends in the outer lane and a left turn in the inner one. Curves are tangent to both lanes, a quarter circle where the legs are equal. |
| Back lanes | Two-way, one shared centre path: 4 lanes. Where seams split a back lane, the pieces are rejoined. |
| Lane mouths | 20 stubs, into each cross street and back, both ways. |
| Driveways | 290 driveways, 4 stubs each (out right, out left, in from either side). The 8 within 6 m of a street's end, 300 m out, have 2. |
| Parking | 119 spaces (the parked cars' places), each with a way out into the lane ahead and in from behind. |
| Holds | Stop lines where the control says: WILLOW only at PRAIRIE, all four approaches at ASPEN and HARVEST (each lane of the collector). A crosswalk hold on every approach, marked or not. Signal holds come with stage (e). |
| Speeds | The limit on the streets. Curve speed for turns at 2.5 m/s² sideways: about 13 km/h right, 17 km/h left. 20 km/h in back lanes, 10 km/h for stubs. School-zone lanes are flagged; the 30 km/h by hours is for the AI to apply. |
| Conflicts | 90 between turning paths: crossings in the box, and merges where two paths end in one lane. 1,240 pedestrian conflicts: crosswalks and driveway or lane-mouth crossings against vehicle paths. |
| People | Sidewalks along every street, each corner's curve with a waiting spot at both crosswalks (24), 12 crosswalks, 295 driveway and lane-mouth crossings. One connected network. |

All the numbers (curve acceleration, stub speeds, join distances) are in the world file's `trafficPlan`.

**`src/world/laneGraphCheck.ts`** lists what must hold:
- every node can be reached from the town's entries and leads to its exits;
- no dead end except the strip-mall back lane;
- turning paths keep half a car's width inside the curbs;
- every stop line has its stop sign on the right of its approach, and every stop sign has a stop line;
- every crossing pair of turns has a conflict point, found independently by distance;
- every crosswalk meets the paths it crosses.

`tests/laneGraph.test.ts` (12 tests): the real town has no problems. Four broken versions are each caught:
- a stop sign moved across the road;
- a turn cut across a corner;
- a missing piece of lane;
- deleted conflict points.

**F1 overlay:** "Lane graph overlay (debug)" in "Lighting, shadows and effects", off by default (`&lanes=1` in the URL for screenshots). Colours:
- white: lanes (pink in the school zone);
- yellow: turns;
- grey: stubs;
- cyan: people;
- red crosses: conflicts;
- pink crosses: pedestrian conflicts;
- bars: holds (red stop, orange crosswalk);
- an arrowhead at the middle of each path.

It is one line mesh, so it costs 1 draw call while on. While testing, a single 290 m back-lane line did not draw at all, so lines are drawn in pieces of 4 m or less.

### Numbers (High, headless software renderer, so counts only)
| Bookmark | Draw calls | Triangles: R5 → (a0) → now | Of which in shadows: (a0) → now |
| --- | --- | --- | --- |
| 1 Driver's seat | 182 | 2.47 M → 3.67 M → **2.47 M** | 1.29 M → 1.02 M |
| 2 Chase at the stop sign | 164 | 1.70 M → 2.76 M → **1.80 M** | 1.21 M → 1.03 M |
| 3 Raised corner | 179 | 1.48 M → 2.25 M → **1.53 M** | 1.02 M → 0.88 M |
| 4 School zone | 133 | 1.23 M → 2.33 M → **1.39 M** | 1.00 M → 0.75 M |
| 5 Pull-over, looking south | 129 | 1.47 M → 1.62 M → **1.25 M** | 0.79 M → 0.67 M |

At bookmark 1, houses fell from 1.69 M to 0.49 M triangles. The rest is trees (0.78 M), parked cars (0.27 M) and the player's car (0.41 M).

### My critique
- **Bookmark shots (before = the (a0) after-shots):**
  - The changes are in far houses only: the horizon up WILLOW, and the houses in the left mirror at bookmark 1.
  - 0.03–0.11% of pixels changed by more than 40 levels, against 0.005% run-to-run noise.
  - Zoomed in 3×, far houses lose some window and porch detail, and a few roofs shade slightly differently. At normal size I can barely see it.
  - Nothing within 90 m changed.
- **Lane graph overlay** (`docs/shots/r6a/lanes-*.png`): the turning fans look like what a driver steers. Right turns hug the corner and lefts sweep through the middle. Stop and crosswalk bars sit at the painted stop lines. HARVEST's collector turns end in the right lanes.
- **Falls short:**
  - Pedestrian lines are thin and hard to see from high up.
  - Driveway stubs on the far side make the overlay busy mid-block.
  - A left turn out of a driveway across the collector is allowed in the graph. Whether the AI should do that at a busy collector is for stage (c).
  - The corner waiting spots sit on the sidewalk's middle line, not at the curb ramp. Good enough for routing, but people will stand there in (c3) and (d), and may need moving to the ramp.
  - There are no U-turns and no lane changes on the collector. Cars keep the lane they start in, and each turn has a fixed lane. Lane changes would be a (c2) addition if needed.

### What to judge
1. Look at `docs/shots/r6a/lanes-*.png`, or open F1 → "Lane graph overlay" in the dev build and fly over the town. Do the turns, stop lines and pedestrian paths sit where you'd expect?
2. Compare `docs/shots/r6a/<bookmark>-before/after.png`. Is the distant house simplification acceptable to you?
3. On the reference machine: does High still hold its frame rate with the new town? The triangle counts are back at R5's.

## R6 stage (a0): three intersections along WILLOW AVE (2026-12-04, accepted by the user)
The town now has three intersections:

- **PRAIRIE ST (z 0):** the road test, unchanged.
- **ASPEN ST (z −220):** an all-way stop.
- **HARVEST DR (z −440):** a collector, 14.6 m between curbs, two lanes each way, double yellow centre line, no parking, marked crosswalks on all four legs.
  - It is an all-way stop until stage (e) brings the lights.
  - Its north-east corner is held empty (grass and fill trees) for the stage (e) strip mall.

### How it was built
- Each intersection is laid out on its own, in its own frame, by the R5 code (`src/world/grid.ts`).
- The results are joined at seams written by `npm run world` (`scripts/world-lots.mjs`):
  - the road seam for road surface, paint, back lanes and fills;
  - a side seam on each side of WILLOW for lots, curbs, boulevards, parked cars and posts, falling on a lot line.
- The road test intersection is laid out from exactly the same inputs as before, and only things north of its seams (z −168 to −174) are dropped.
- Where two neighbourhoods meet, a later piece that crowds an earlier one, or stands in another intersection's view of its signs, is dropped.
- Cross streets can now have their own width (`crossRoad`), control (`control`), sign facing (`face`) and stop line on the cross street (`stopLineX`). Every generator reads each road's own width.
- The sign atlas gained blades for ASPEN ST and HARVEST DR (+14 KB at 1024 px).
- Kept lots:
  - PRAIRIE: 122 of its 140;
  - ASPEN: 97 of 116;
  - HARVEST: 110 of 110.
- Town totals: 119 parked cars, 61 street lights, 24 hydrants, 25 power poles.

### The guard (the user's condition for this stage)
- **Scripted drives:**
  - `tests/worldGuard.test.ts` was recorded before any change. It covers 46 drives: careful, rolling and flat-out on seeds 1–12, plus careful with no head checks and four option variants.
  - For each drive it records the outcome, points, every event and a hash of the car and traffic position on every tick.
  - It passes unchanged: **every drive gives exactly the same events and points.**
- **Layout south of the seams:** a one-off check compared the R5 generators (from git HEAD) with the new town everywhere south of z −160. Every triangle of asphalt, concrete and grass, every decal, light, hydrant, mailbox, cart, pole, fence, parked car, house, garage and tree was identical. With no clip, the road test intersection's own street, furniture, parking, houses and trees are byte for byte R5.
- **Bookmark shots:** before/after pixel diffs.
  - Run-to-run noise (the same build shot twice) is 0.3–0.6% of pixels differing by more than 8 levels, and 0.005% by more than 40.
  - Bookmark 5 (looking south) is within the noise: unchanged.
  - Bookmarks 1 to 4 differ only on the far horizon up WILLOW. Where the street used to end in sky, ASPEN's and HARVEST's trees and houses now show. One far house at the right edge of bookmark 3 is a different house.
  - Nothing in the foreground moved.
- `npm run check`: 299 tests pass. New: `tests/grid.test.ts`, 10 tests:
  - lots never overlap across intersections;
  - seams meet end to end;
  - the curb is continuous at every seam;
  - all-way stops have four stop signs and four stop lines;
  - the collector has its width, lanes and no parking, and keeps the strip-mall corner empty;
  - no parked cars overlap;
  - every post is clear of every sign and sign line;
  - trees are out of every intersection's corner triangles and sight lines.

### Numbers (High, headless software renderer, so counts only)
| Bookmark | Draw calls before → after | Triangles before → after |
| --- | --- | --- |
| 1 Driver's seat | 181 → 182 | 2.47 M → 3.67 M |
| 2 Chase at the stop sign | 164 → 164 | 1.70 M → 2.76 M |
| 3 Raised corner | 179 → 179 | 1.48 M → 2.25 M |
| 4 School zone | 133 → 133 | 1.23 M → 2.33 M |
| 5 Pull-over, looking south | 129 → 129 | 1.47 M → 1.62 M |

- Draw calls do not grow: each kind of object is still one batch.
- Triangles grow by between 10% and 89%, because two more neighbourhoods of houses and trees are drawn and cast shadows.
- **This is the biggest risk from this stage.** The user's benchmark of the live site measures R5, without these triangles. Before stage (b) I should measure this build too, or cap house and tree detail by distance.

### My critique (extra views in `docs/shots/r6a0/extra-*.png`)
- ASPEN looks like a quiet residential all-way stop: four stop signs, four short stop bars, no painted crosswalks (as on PRAIRIE's main street).
- HARVEST reads as a wider street: double yellow, dashed lane lines, zebra crosswalks on all four legs.
  - It is still lined by the same bungalows as the residential streets.
  - A real collector would have more setback, fewer driveways and the commercial corner. Only the corner is planned (stage (e)).
- **The seam between PRAIRIE and ASPEN is invisible from above.** Curbs, sidewalks and boulevard trees run straight through.
- **Falls short:**
  - The back lane east of WILLOW north of HARVEST stops dead in the grass at the held corner. It will meet the back of the strip mall in stage (e); until then it looks unfinished.
  - The ASPEN and HARVEST blocks have no community mailboxes (only PRAIRIE's two exist).
  - Lane dashes and grime can be out of phase by up to a few metres at a road seam (not visible in any shot I took).
  - Carts were never held to sign lines in R5. A PRAIRIE cart at (−6.4, −128.2) touches the school sign's 70 m sight line. This is old, not from this stage.
- Not done: the "ALL WAY" tab under all-way stop signs. Its exact wording and look in Saskatoon is unverified, so no tab rather than a wrong one.
- The rules still know only PRAIRIE. The lane-position detector's wrong-side check uses PRAIRIE's cross-street box. Nothing on the test route reaches the new intersections, so no score can change, but driving north freely is not marked there yet (rules v2).

### What to judge
1. Open `docs/shots/r6a0/`. Do the five after-shots look unchanged to you? (By pixel diff, only the far horizon changed in 1 to 4.)
2. Do the extra shots of ASPEN and HARVEST look like the streets you asked for?
3. Optional: on the dev server, drive north past PRAIRIE to the new intersections. They have no traffic or rules yet.

## R5 stage (e): performance pass (2026-12-03, part one built; waiting for the user's benchmark)
Nothing about detail distances or budgets has changed. Those wait for the user's pasted benchmark from the reference
machine.

### Copy results (F1 panel)
- **Benchmark** now runs six measurements: Low, Medium and High, each from the driver's seat (mirrors on, as the
  preset has them) and from the near chase view. Each one settles for 1.5 s, then times 2.5 s of real frames.
  Draw calls and triangles are averaged over the measured frames and cover every pass: the main view, the shadow
  maps and the mirrors.
- When the run finishes, the camera and quality settings go back to how they were.
- **Copy results** sits next to Benchmark and stays greyed out until a run has finished. It copies one block of
  text: the GPU name; the resolution (drawn pixels, the canvas size and the pixel ratio); then one row per preset and
  view with the average fps, worst frame time, draw calls and triangles, and whether the preset meets its target.
  If the browser blocks the clipboard, the text opens in a box to copy by hand.
- Tests: `tests/benchmark.test.ts` checks the queue order, the per-view averages, that settings are restored, and
  the report format.
- **I have not clicked it in a real browser.** Headless runs prove only that the page builds and the unit tests
  pass. The fps figures are only meaningful on the reference machine.

### Low preset on this scene
- New tunable: **`quality.detailRange`**, 1 on High and Medium and 0.6 on Low. It scales every detail distance in the
  street:
  - trees are drawn to 360 m instead of 600 m (`treeRange`, new) and shrubs to 0.6 of their range;
  - tree detail levels switch sooner;
  - street furniture is drawn to 102 m instead of 170 m;
  - parked cars drop to their middle and far detail levels at 13 m and 36 m instead of 22 m and 60 m.
- Unchanged from R1:
  - one shadow map, with no cascades;
  - no post-processing;
  - rear-view mirror only (the door mirrors draw 0 calls);
  - 512 px textures, including the 512 px sign atlas.
- Shots: `docs/shots/r5e/low-1.png` to `low-5.png`, the five bookmarks at `?quality=low`.

| Bookmark | Low draw calls | Low triangles | of which shadow map | High draw calls | High triangles |
| --- | --- | --- | --- | --- | --- |
| 1 driver's seat | 46 | 619,803 | 292,220 | 181 | 2,465,630 |
| 2 chase, stop sign | 66 | 490,061 | 259,198 | 164 | 1,700,306 |
| 3 corner | 64 | 471,222 | 259,470 | 179 | 1,478,575 |
| 4 school zone | 51 | 372,382 | 191,472 | 133 | 1,234,253 |
| 5 car three-quarter | 49 | 479,868 | 177,817 | 129 | 1,471,794 |

- **Download on Low: 7.8 MB first load** (Medium 21.5 MB, High 36.7 MB; the budget is 25 MB and 60 MB).
- High measured again after the change: draw calls are identical to before (181 / 164 / 179 / 133 / 129). Triangles
  are slightly lower at bookmarks 3 to 5 because the new parking setbacks removed some cars.
- **What the Low shots show:**
  - The street reads the same. Trees thin out only past about 360 m, which is hidden behind nearer trees in every
    bookmark.
  - Shadows are softer and blurrier (one map), and there is no bloom.
  - From the driver's seat only the interior mirror shows a picture. The left door mirror is a dark empty glass,
    as intended on Low, but it looks broken rather than switched off. I can make it a matte grey surface if you
    prefer.
- **Still short on Low:**
  - About 620,000 triangles at the start curb is heavy for integrated graphics, and about 290,000 of them are in
    the single shadow map: trees and parked cars cast shadows at full range.
  - Candidate cuts, to be chosen only after the benchmark:
    - no tree shadows past a distance on Low;
    - the far billboard level for trees sooner;
    - blob shadows for the parked cars.

### What to do
1. On the reference machine, at 1080p: F1 → Benchmark. Wait for all six rows (about 30 s), press Copy results, and
   paste the text here.
2. If you can, run it once more on integrated graphics (or with the browser set to the integrated GPU).

## R5 stage (d) fixes (2026-12-03, after the user's drive)
- **Parked cars kept back from crossings and corners.** These follow Saskatoon's Traffic Bylaw 7200 and its 2024
  stopping amendment:
  - No stopping within 15 m before a marked crosswalk. That is the side traffic reaches first, so it hides people
    stepping out.
  - No stopping within 10 m after a crosswalk.
  - No parking within 10 m of an intersection. I measure that from where the corner curve ends, which is stricter
    than from the crosswalk line.
  - No parking within 1 m of a hydrant. Ours keeps 5 m, which is stricter.

  Sources: the bylaw PDF (saskatoon.ca/sites/default/files/7200_1.pdf), the city's 2024 news release on the
  crosswalk stopping prohibition, and its "Understanding parking in Saskatoon" page.

  In this scene only the main street's crossings are painted, so the cross street uses 10 m after its unmarked
  crossings and 10 m from the corner. All the distances are data in the world file: `parkingPlan.clear` holds
  `crosswalkBefore` 15, `crosswalkAfter` 10 and `corner` 10, and `crosswalk.marked` lists which roads are marked.
- Parked cars went from 77 to 65. The nearest car on the cross street is now about 23 to 26 m from the centre of the
  intersection.
- New placement test, which keeps the bylaw numbers in the test itself (not read from the world file):
  - no car is within 15 m before a marked crossing, within 10 m after any crossing, or within 10 m of a corner;
  - the nearest car on each side is no more than 8 m beyond that limit, so the rule cannot be met just by emptying the
    street.

  I checked that the test fails if the world file's setbacks are lowered.
- **Crosswalks look the same on both sides.** The two crosswalks were always the same shape. Each bar, though,
  stretched the whole 12 m strip of worn-paint texture, so seen from about 30 m the far one's worn patches looked
  like short dashes. Each bar now takes its own short piece of the wear, so both crossings read as solid zebra bars
  from any distance.
  - Shots: `docs/shots/r5d/extra-crosswalks-overhead-after.png`, `extra-crosswalks-approach-after.png`,
    `extra-parking-setbacks-after.png`. The five bookmark after-shots were retaken with these fixes in.

## R5 stage (d): street furniture, parked cars and signs (2026-12-03, accepted from the user's drive; fixes above)
Shots: `docs/shots/r5d/`. "Before" is stage (c) with the fixes below; "after" adds stage (d). Same bookmarks, seed and
preset (High).

### Stage (c) fixes (done first, in commit 9c7fcca)
- **No popping between tree detail levels.** Each tree crossfades over 8 m (for a 10 m tree; `treeLodFade`) with a
  screen-door dither: both levels are drawn during the fade, each keeping a complementary half of the pixels, so the
  level change never snaps. The shadow pass dithers the same way.
- **Shadow cost.** Far billboards cast no shadow. A tree is drawn into a shadow cascade only if its shadow can land
  in that cascade's range. Taken literally ("only the far cascade beyond the mid distance"), trees between about 42 and
  64 m would have left a gap in the shade, because their shadows fall back toward the camera into the third cascade.
  So the test is the shadow's reach (trunk distance, minus the sun's ground shift for the tree's height, minus its
  crown). In practice trees past the mid distance land only in the far cascade.
- **Elm repetition (cheap fix).** Every second or third boulevard elm is mirrored left to right. The sideways
  stretch is now 0.8 to 1.25 and the lean up to 0.07 rad (yard trees: 0.88 to 1.14 and 0.045, half of them mirrored).
  **From the driver's seat** (bookmark 1 before-shot): the row no longer reads as copies at a glance; sizes, leans and
  turns differ tree to tree. The repeat is still visible if you look for it: the first two elms on the right show
  the same Y-fork about 4 m up. A second elm model is the real fix (see "Later improvements").
- **Elm size.** Three age classes: 22% young (9.5 to 12.5 m, slimmer), 63% medium (12.5 to 16 m), 15% mature (16.5
  to 19.5 m, widest). The trunk base is slimmed at build time (the model's flare reached 0.24 m radius; now 0.17 m
  for the model at full size), and trunk thickness follows each tree's height.
- **Crown colour.** The pale yellow-green tops are pulled toward a deeper summer green (`treeLeafDeepen` 0.5, and new
  leaf tints).
- **Shade on the road.** Shadows let 18% of the sunlight through (`shadowStrength` 0.82), so lane paint and the curb
  stay readable under the canopy and the dapple stays.
- **Tail lamps when off** are red, not dark grey: unlit lenses glow at 0.08 (`lampTailIdle`), lit at full strength;
  the boot-lid lenses (reverse) are red when off and white when reversing.
- **Triangles after the fixes** (High, all passes): 2,174,757 / 1,354,988 / 1,227,119 / 1,071,623 / 1,351,257 at
  bookmarks 1 to 5, down from 2,563,669 / 1,645,690 / 1,669,575 / 1,473,940 / 1,729,565. Shadow maps are
  984,820 / 817,984 / 706,547 / 631,673 / 639,612 of those. Draw calls unchanged (202 / 189 / 205 / 150 / 151).

### What was built
- **Street lights** (26): galvanised davit poles 9 m tall, an arm of 2.2 m over the road and a cobra-head luminaire,
  staggered every 90 m along each side of both streets, plus one at each of two corners.
- **Power poles with wires** (16) along both back lanes every 38 m: wood pole 11 m, crossarm, three insulators and
  a lower cable; the wires sag between poles (one line mesh, no shadow).
- **Fire hydrants** (10): at the two corners without a stop sign, then every 120 m alternating sides.
- **Community mailboxes** (2), generic grey boxes with door seams and no markings, on the boulevard facing the walk.
- **Carts** (52) at about a fifth of driveways: black garbage and blue recycling, sometimes green organics.
- **Fences** (60 runs) on the side line between neighbouring back yards, from 15 m behind the front property line to
  the back lane, cut round detached garages; board panels in two tones.
- **Parked cars** (77 as first built, 65 after the setback fix above): the Kiri '86 and the station wagon in eight colours, in the parking lane facing the way
  traffic flows on their side. **Never** on a driveway or lane mouth (plus 1 m), within 5 m of a hydrant, within
  10 m of a corner, in the pull-over zone (18 m before to 8 m after), in front of the start, or in the no-parking
  stretch by the school. **Solid:** the simulation holds the same list; driving into one is an automatic fail,
  "Struck a parked vehicle" (new rule `collision.parked`). Three detail levels per car (about 10,000 / 3,000 / 500
  triangles), switched at 22 and 60 m (`parkedLodNear`, `parkedLodFar`).
- **Signs** redrawn and remounted. One atlas drawn at build time (no canvas at run time), with a stroke font made for
  the project: red octagon STOP; white MAXIMUM 50 km/h; fluorescent yellow-green school pentagon (two children)
  over a white tab "30 km/h, 7:00 - 19:00"; playground diamond (a child with a ball); no-parking plates with left,
  right and double arrows; green street name blades (WILLOW AVE, PRAIRIE ST) crossed on top of both stop sign posts.
  Square galvanised posts; sign bottoms 2.1 m above the boulevard; stop, speed and school posts 1.4 m behind the curb and no-parking posts 0.7 m, as the world file says. No-parking plates face the road, parallel to the curb, so the arrows point along it.
- **Everything is instanced or merged:** one BatchedMesh for all furniture, one for all parked cars, one merged mesh
  for every sign, one line mesh for the wires. Furniture beyond 170 m is hidden (`furnitureRange`).
- **Layout is data:** `furniturePlan`, `parkingPlan` and `streets` in the world JSON; `src/world/furniture.ts` and
  `src/world/parking.ts` place everything, and both the sim and the renderer read them. Tree trunks now keep clear of
  posts and fences.
- **Tests** (Vitest, 238 pass): parked cars stay in the parking lane, never overlap, never sit in any excluded
  stretch, and match the built models' sizes; the careful drive passes; a drive down the middle of the parking lane
  fails with "Struck a parked vehicle". Furniture keeps off driveways and lane mouths, away from signs and out of every
  driver's view of a sign; posts never overlap; carts stand beside a driveway, never on one; fences stay in back yards
  and out of garages; poles stand in the lanes. The flat-out test driver now steers into the lane (it never steered,
  so it ran into the first parked car); its recorded result is unchanged.
- **Download:** parked.glb 0.31 MB, sign atlas 0.05 MB (Low) or 0.11 MB. First load: Low 7.8 MB, Medium 21.5 MB,
  High 36.7 MB.

### Numbers (High, bookmarks 1 to 5; headless software renderer, so counts only, no frame rates)
| Bookmark | Draw calls before | after | Triangles before | after | of which shadow maps, before | after |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 202 | 181 | 2,174,757 | 2,465,630 | 984,820 | 1,160,091 |
| 2 | 189 | 164 | 1,354,988 | 1,700,306 | 817,984 | 1,075,634 |
| 3 | 205 | 179 | 1,227,119 | 1,478,575 | 706,547 | 903,279 |
| 4 | 150 | 133 | 1,071,623 | 1,234,253 | 631,673 | 759,581 |
| 5 | 151 | 129 | 1,351,257 | 1,471,794 | 639,612 | 702,733 |

Draw calls fell at every bookmark: the old canvas signs had a material per sign face, and now every sign is one mesh.
Triangles rose by 120,000 to 345,000 per bookmark (9% to 25%), measured after the fixes below. Of the new triangles, about half are in the shadow maps. At bookmark 1, furniture is
76,000 triangles and the parked cars about 200,000 (it was 176,000 for furniture before the fence boards were
merged into strips and the range cut to 170 m; the far car level went from 1,100 to 500 triangles).

### My critique
- **Bookmark 1 (driver's seat):** the parked cars, street light, speed sign and carts all sit where they would on a
  real Saskatoon street, and the door mirrors now show the parked cars behind. The parked cars look right from 20 m
  and closer. Past about 60 m they become the 500-triangle level, and from the seat that level reads as soft lumps,
  though they are small on screen by then.
- **Bookmark 2 (chase, stop sign):** the stop sign with its two crossed blades reads at once, and the STOP lettering
  is crisp. The parked wagon on the right is the right size against the player's car. Its paint looks plastic next
  to the player's car, because it has no clear-coat or reflections.
- **Bookmark 3 (corner):** after the fixes, both zebras read the same and the cross street is clear near the
  corners. The two hydrants and the street lights are in sensible places. The cross traffic is still placeholder
  boxes; that is R6.
- **Bookmark 4 (school zone):** the school sign and its tab are legible from street level. The no-parking plates
  are small at this distance, which is true to life.
- **Bookmark 5:** nothing new close to the camera. The fences behind the houses read as fences, not as boards.
- **Still short:**
  - The parked cars have no interiors; the glass is opaque.
  - Every street light is the same pole.
  - The power-line wires are 1 px lines that shimmer at a distance.
  - The sign posts have no base plate or foundation where they meet the grass.

### What to judge
- Drive past the parked cars and into one: it should end the test with "Struck a parked vehicle". Feel is yours to
  judge: the car's outline is a rectangle, so a glancing touch on a mirror counts.
- Whether the parked cars are too many or too few (45% of the free curb is taken), and the colours.
- Whether the no-parking plates should face the road (as built) or face traffic.
- The street blade colour: green with white letters is my guess for Saskatoon and is stored as data
  (`streets.blade`); I could not confirm it. The school tab wording and the 7:00 to 19:00 hours follow the city's
  published zone times, written in my own words.
- Hydrants are red with silver caps; I have not confirmed Saskatoon's colours.
- Frame rate on High from the F1 panel at the five bookmarks.

### Later improvements (noted, not started)
- A second elm model, so boulevard trees stop sharing one branch pattern.
- A denser blue-green spruce for front yards (the pack's spruce is thin and pine-like).
- Parked-car interiors behind see-through glass (the glass is opaque and dark for now).
- Street lights lit at night (R7).

## R5 stage (c): trees and shrubs (2026-12-03, accepted; fixes in stage (d) below)
Shots: `docs/shots/r5c/`. "Before" is stage (b) with the stair fix; "after" has the trees. Same bookmarks, seed and
preset (High).

### Stage (b) check: the "planks" on the front steps (commit f647d7e)
The steps that read as a slanted stack of planks were on the raised bilevel (house model Cube.006, lot S-E-04), the
first brick house on the right past the start. The geometry was right (a stepped stoop); the house pack paints the
step faces with its cladding material, so each riser showed siding boards at an angle. The build now repaints every
cladding or accent face in front of that model's front wall as concrete (`reslot` in `scripts/assets.config.mjs`).
Still odd on that house: one porch column stays sided, and the entry is dark.

### What was built
- **Species and roles.** Elm on every boulevard (315 trees in 8 rows, one each side of each road leg). Maple (eight
  pack variants, small to large) and spruce in front yards (66), back yards (201) and the block fills behind the next
  streets (456). Lilac as shrubs beside houses (101) and hedges along side lines (92). 1,231 plants, laid out from
  `treePlan` in the world JSON and the lots and houses; nothing is placed by hand. The layout takes 0.1 s at load.
- **Variety.** Every plant gets its own height, crown spread (stretched across, not up), turn about the vertical and
  leaf tint. Along a boulevard row, each tree is at least 6% taller or shorter than the one before **and** turned at
  least 50 degrees from it; gaps between trunks are 9.5 to 12.5 m. Yards avoid repeating the neighbour's variant.
- **Kept clear** (Vitest checks all of it on the real layout):
  - clear-vision triangles of 18 m legs at all four corners;
  - every sign, seen from its approach lane between 10 and 70 m;
  - cross traffic from the stop line out to 80 m both ways (only crowns lower than 2.6 m block it, so elm trunks
    are allowed);
  - boulevard trunks at least 1.8 m plus the trunk's radius from every driveway and back lane;
  - yard trunks off driveways, parking pads and buildings;
  - nothing within 4 m of the pull-over zone.
- **Leaves.** Each leaf picture's brightness is brought to a common level (the maple's was near black beside the elm's).
  Colour is spread into the see-through parts so mipmaps never fade an edge toward white or black. Alpha is thickened
  per mip level so far crowns keep their fill. Alpha-to-coverage softens edges where MSAA is on (High).
  Leaf normals are turned outward from the crown, so a crown shades as one mass.
- **Shadows.** Trees cast leaf-shaped shadows on the road and sidewalks: the shadow pass alpha-tests the leaf
  texture. Foliage is left out of the AO normal pass, so the AO does not outline every card.
- **Wind.** A sway of the whole tree, growing with height, plus a leaf flutter (F1: `treeWind`, `treeFlutter`,
  `treeWindDirDeg`). It runs on High and Medium; Low has still trees (`treeSway` in the quality preset).
- **Instancing and detail levels.** Two batched meshes (bark, leaves) hold every tree. Each tree switches level by its
  own distance, scaled by its height. Near: the full model. Middle (beyond 32 m x height factor): the packs' LOD2, or
  for elm and spruce a level made here with 60% of the cards. Far (beyond 90 m x height factor): the packs' billboards
  for maple and lilac. **Elm and spruce had no far version, so one is baked at build time**: the full tree is drawn
  from two sides into the billboard texture array and shown on two crossed quads. That is 8 triangles instead of the
  770 of the earlier thinned crown. Shrubs are hidden beyond 160 m. All three distances are in the F1 panel.
- **Download:** trees.glb 1.6 MB, tree textures 0.4 MB (Low) to 1.9 MB (High). First load: Low 7.4 MB, Medium
  21.1 MB, High 36.3 MB.

### Numbers (High, bookmarks 1 to 5; headless software renderer, so counts only, no frame rates)
| Bookmark | Draw calls before | after | Triangles before | after |
| --- | --- | --- | --- | --- |
| 1 Driver's seat | 221 | 202 | 1,667,114 | 2,563,669 |
| 2 Chase, stop sign | 202 | 189 | 989,103 | 1,645,690 |
| 3 Raised corner | 218 | 205 | 1,012,748 | 1,669,575 |
| 4 School zone | 163 | 150 | 898,853 | 1,473,940 |
| 5 Pull-over | 164 | 151 | 1,105,619 | 1,729,565 |

Triangles count every pass: the main view, each shadow cascade, and on bookmark 1 the three mirrors. Draw calls fell by
13 everywhere, because the placeholder balls were separate meshes. Before the far billboards were baked, bookmark 2 was
at 3.22 million triangles; the elm and spruce far levels were most of that.

### My critique
- **Good:** the elms line both roads and close into a canopy over the street, like an older prairie neighbourhood.
  Corners and signs are open. Leaf shadows dapple the road in bookmarks 2 and 4. I see no card edges or white fringes
  in any shot, and the far rows join the near trees without a visible seam.
- **One elm model.** Height, spread, turn and tint vary, but every boulevard tree has the same branch pattern. At
  street level the repetition shows from about the fourth tree on. A second elm model would fix it; I have not looked
  for one.
- **The spruce is thin.** The pack's spruce is sparse and pine-like, not the dense blue-green spruce of Saskatoon front
  yards. It is 12% of the fill and 40% of front-yard trees. Replacing it is the next asset to look for.
- **Leaf edges are pixel-hard** in the shots. Alpha-to-coverage needs MSAA, and the headless renderer may not apply it,
  so I cannot tell whether it works. Please look at a near crown against the sky on High.
- **Detail levels pop.** There is no cross-fade between levels, and switching happens at 32 m and 90 m (x the height
  factor), inside a 6% band. Watch for crowns changing while you drive.
- **Billboards from above:** the far crossed quads look narrow and X-shaped from high up (the 60 m overhead). That is
  not a driving view, but it shows in the orbit camera.
- Crown tops facing the sky are a little pale and yellow next to their shaded undersides.
- The block fills are a loose scatter of single trees on open lawn. They fill the skyline, but from the orbit camera
  they read as a park, not back yards. They become real yards with the Saskatoon slice.
- Not judged: wind (stills show nothing), frame rate.

### What to judge
1. **Frame rate on High** (F1 panel), driving the length of both streets. This stage added about 0.6 million
   triangles per view, most of it in shadow cascades. If it falls short, `treeLodNear` and `treeLodFar` in F1 are
   the first things to lower.
2. **Wind:** sway and flutter on High and Medium; still on Low. Is it gentle enough? (`treeWind` 1, `treeFlutter` 1.)
3. **Density:** too many trees, too few, or right? Leaf colour?
4. **Popping** of detail levels while driving.
5. **Leaf edges** on High, close up.
6. Whether a second elm model and a denser spruce are worth looking for now or later.

## R5 stage (b): houses (2026-12-03, accepted; stair fix done above)
Shots: `docs/shots/r5b/`. "Before" is stage (a) with the fixes below; "after" has the houses. Same bookmarks, seed and
preset (High).

### Stage (a) fixes (commit f888bc6, done first, as asked)
- **Distant paint:** anisotropic filtering at the GPU's maximum (asked for 16) on Medium and High for the road and
  decal textures; 2 on Low. Decal atlas premultiplied with 2 px padding so mipmaps don't bleed, and a far-opacity
  boost (sliders). The centre dashes now read from the driver's seat to about 150 m (bookmark 1).
- **Wear:** wheel tracks 0.28, oil stripe 0.45, parking-lane edge 0.15, broken up at two scales. Visible from
  the driver's seat in bookmarks 1 and 4. Sliders kept.
- **Road ends:** roads run on to 900 m in 40 m tiles, lots and houses to 300 m, and the haze hides the far end. The
  ground is tiled to 2000 m, which fixes a grass sheet that showed through the far road.
- **Curb:** a 2 cm 45° bevel on the top edge, at no extra draw calls.
- Corner pads and tar snakes are left as they were, as asked.

### What was built
- **Ten house shapes** from the House Asset Pack (lazercar, CC BY 4.0), **geometry only**. Its textures do not ship.
  - Every part is repainted by one shader from a per-house palette:
    - Walls: siding, stucco or brick.
    - Accent band: brick or stone.
    - Roof: shingles in 6 colours.
    - Trim, door, glass and metal.
  - The textures are four CC0 sets in one texture array: ambientCG WoodSiding009, Plaster001 and Bricks005, and Poly
    Haven roof_slates_03. They are toned grey so each house can be tinted. 512 px on Low, 1024 px on Medium and High.
  - Material, colour and roof are chosen from weighted Saskatoon-style schemes, seeded per lot.
  - Shapes are mirrored left/right at random, so there are 20 footprints.
  - Simplified to 23,309 triangles in total (the 0.23 MB `houses.glb`).
- **Garages:**
  - Lots whose driveway ends at the house get a pack model with a built-in garage lined up on the driveway, or a
    plain model with a built garage attached.
  - Lots whose driveway runs past the house get a detached garage at the back, single or double to match the
    driveway, and either a carport house over the drive or a house beside it.
  - Lane lots get a detached garage facing the lane, with a concrete apron.
  - `npm run world` writes each lot's garage rectangle into the world JSON; the driveway runs on to the garage door.
- **School:** a single-storey brick classroom wing with bands of windows, a taller gym, parapet caps, and a canopy
  over the entrance on two posts. The flagpole is kept.
- **Draw calls:** every house, garage and the school is one `BatchedMesh`, so one draw call per pass. Each camera,
  shadow cascades included, culls the instances it cannot see.
- **Sliders** (F1, render): house brightness, saturation, texture strength, normal strength, roughness, glass
  roughness, glass reflection.
- **Tests:** 196 in all. `tests/houseLayout.test.ts` has 8, read from the real model file:
  - Every lot 12 m or wider gets a house.
  - At least 6 models, with under 10% repeats next door.
  - Side yards and the setback are kept.
  - Houses stay clear of garages.
  - Garage doors line up with driveways.
  - Houses stay off through-driveways.
  - Detached garages face the right way.
  - A 6 m lot is left empty, as the failing case.

  `tests/streetGeometry.test.ts` has 2 new ones: a driveway runs on to a detached garage, and a lane garage gets an
  apron.

### Numbers (High, bookmarks 1 to 5)
| Bookmark | Draw calls before | after | Triangles before | after |
| --- | --- | --- | --- | --- |
| 1 driver's seat | 283 | 221 | 925,321 | 1,667,114 |
| 2 chase | 246 | 202 | 570,428 | 989,103 |
| 3 corner | 262 | 218 | 570,000 | 1,012,748 |
| 4 school zone | 210 | 163 | 569,384 | 898,853 |
| 5 pull-over | 204 | 164 | 570,208 | 1,105,619 |

- **Draw calls fell by 40 to 60:** the batched houses replace the per-colour placeholder boxes.
- **Triangles roughly doubled.** The counts include all four shadow cascades and, in bookmark 1, three mirrors, so
  each house is counted several times. Simplifying the houses took bookmark 1 down from 2.13M.
- **Download** on High is 32.9 MB (house textures 5.45 MB), Medium 17.7 MB, Low 5.2 MB.
- **Frame rate:** not measured. It needs the F1 panel on the reference machine.

### My critique
- **The street reads as a 60s and 70s Saskatoon street.** Bungalows, split levels and ranches are mixed, with
  siding, stucco and brick, garages on driveways and gable roofs in several colours.
  - In bookmark 1 the houses run down both sides into the haze.
  - The school reads as a school.
- **The pack models are boxy and plain up close.**
  - Flat walls, with no window trim depth on most of them.
  - Eaves are thin.
  - The windows are flat blue-grey panels: they show no sky reflection or curtains, so they read as painted on.
  - The raised bilevel looks odd from the side: its lift shows as a tall bare wall.
- **The siding texture is fine**, but its scale reads slightly large on the smaller houses.
- **The school is a plain box.** It has no signage, no doors with frames, and no playground yet.
- **The yards are bare grass:** no shrubs, fences, walks to the door or steps on most houses. Trees, shrubs and
  furniture come in stages (c) and (d).
- **The far lot S-E-20** (8.8 m wide, at 291 to 300 m) has no house because no model fits. It sits in the haze.
- The trees are still placeholder balls (stage (c)).

### What to judge
1. **Frame rate on High** from the F1 panel in bookmarks 1 and 3, and on Low if you can. I need these numbers before
   we revisit the draw-call limit.
2. Whether the house mix, colours and roofs look like the area you have in mind. The F1 house sliders change
   brightness and saturation live.
3. Garages, carports and driveways: do they make sense as you drive past?
4. The school building.

## R5 stage (a): road mesh generator (2026-12-03, accepted with fixes, done above)
Shots: `docs/shots/r5a/`, the five bookmarks before and after, and `extra-*.png` (`e2e/street.spec.ts`): kerb at a
driveway, the corner ramps, the back lane entry, overhead, the driver's seat at the stop line.

### What was built
- **World data.** The road is 11 m between curbs (5.5 m each side: 3.5 m driving lane plus a parking lane), 6 m
  corner radius, 15 cm curb with a 30 cm concrete gutter, 2.5 m grass boulevard, 1.5 m sidewalk. Stop line moved to
  11.8 m from the centre, crosswalk 7.6 to 10.6 m, start at x 4.3 (0.3 m from the curb), signs on the boulevard.
  66 lots (57 with driveways), 2 back lanes east of the north-south road, one school lot, block fill: written into the
  world JSON by `npm run world` (`scripts/world-lots.mjs`) from the `lotPlan` section and committed. Driveways
  are kept clear of corners, the start, the pull-over zone and signs; lane garages only where a lane exists.
- **One curb line for rules and road.** `src/world/curbs.ts`: curb strikes, leaving the road and the pull-over gap
  are measured against the same rounded curb the mesh is built along (corners included, which the old rule did not
  do). The pedestrian waits 1.2 m past the curb, at the corner.
- **Road mesh** (`src/render/streetGeometry.ts`, pure, tested in Node): asphalt strips and corner fillets, gutters,
  curb faces and tops, boulevards, sidewalks with joints every 1.5 m, curbs lowered with concrete aprons at every
  driveway, the lane entries and all eight crosswalk ramps, driveways into each lot to the setback, yards and back
  lanes. No two surfaces overlap anywhere (a test checks a 0.7 m grid over 140 x 140 m).
- **Wear and decals.** The asphalt shader lightens and polishes the wheel tracks, darkens an oil stripe down each
  lane and dusts the parking lane, worked out from each vertex's place across its lane (sliders in F1). Decals, all in
  one mesh and one canvas atlas: worn yellow dashed centre lines (3 m dash, 6 m gap), stop lines, ladder crosswalks,
  tar-sealed transverse and lengthwise cracks, utility-cut patches, oil at the stop lines, grime in the gutters.
  Drawn without depth writes and offset in depth, so they cannot flicker against the road.
- Placeholder boxes and ball trees now stand on the lots (houses at the 7 m setback, a boulevard tree per lot clear
  of driveways and posts). They are replaced in stages (b) and (c).
- Bookmarks: 1's car moved to the new start curb, 3's car back behind the new stop line, 5's car and camera 1.85 m east
  together. Cameras otherwise unchanged.
- Tests: 186 (13 new in `tests/streetGeometry.test.ts`, 13 in `tests/world.test.ts`, 5 in
  `tests/streetRules.test.ts`: pull over at the curb passes; stopping in the driving lane gets "too far from the
  curb"; hugging the curb gets a curb strike; the parking lane does not). Recorded drive numbers moved slightly
  (careful seed 2 waits longer at the stop sign; rolling seed 3 now also cuts off the pedestrian).

### Numbers (High, bookmarks 1 to 5)
| Bookmark | Draw calls before | after | Triangles before | after |
| --- | --- | --- | --- | --- |
| 1 driver's seat | 281 | 282 | 496,211 | 617,369 |
| 2 chase | 248 | 246 | 310,992 | 387,132 |
| 3 corner | 266 | 262 | 310,568 | 386,704 |
| 4 school zone | 211 | 210 | 309,936 | 385,464 |
| 5 pull-over | 213 | 205 | 310,604 | 386,300 |
The street adds about 76,000 triangles and one draw call (the decals); everything else merges into the three
existing surface materials. Bookmark 1 is still 18 under the budget of 300; houses, trees and furniture must be
instanced from the start.

### My critique
- **Reads as a wide prairie residential street** in the overhead and chase shots: curbs, gutters, boulevards,
  sidewalks round the corners, driveways across the sidewalk, a back lane.
- **Wear is subtle to invisible at a distance.** Tracks and oil stripe show only up close; the asphalt still looks
  newer than most Saskatoon streets. The sliders are there; the texture itself is the clean scan.
- **Paint is legible but thin far away**; the dashes nearly vanish past about 60 m from the driver's seat.
- **Corners are fully paved** where the two crosswalk ramps meet on each arc, a bigger concrete pad than most real
  corners.
- **Tar snakes are single dark lines**; up close they look drawn, not poured.
- **The curb is a sharp box** (no rounded top edge); at grazing light it looks clean-cut.
- **Ground beyond 160 m** is still the flat grass sheet, and the roads stop at the edge.
- Houses and trees are still boxes and balls: stages (b) and (c).

### What to judge
1. Road width and parking lanes when driving; the curb as you pull out and pull over.
2. Distant road markings from the driver's seat: legible? Any flicker?
3. Whether you want the wear stronger (F1, "Lighting, shadows and effects", the wear and marking sliders).
4. Corner pads and ramps.

## R5 The street: decisions (2026-12-03)
Plan approved by the user with my proposed defaults:
- **Road width 11 m curb to curb**: a 3.5 m driving lane and about 2 m of parking on each side. Lane centres stay at
  ±1.75 m, so the scripted drives keep their paths; the pull-over zone and road-edge rules read the new curb line,
  with their tests updated first.
- **Centre line**: a per-road setting (none, dashed yellow, solid yellow), dashed yellow on this layout. Most real
  Saskatoon residential streets have none.
- **Power poles in a back lane** behind one row of lots, visible between houses; street lights on the front street.
- **Hydrants yellow.**
- **Houses procedural** (1950s-60s bungalow, 1970s bi-level or split level, 1980s-2000s two-storey with front garage),
  ambientCG materials, seeded per lot. The lazercar House Asset Pack only if it holds up close, and never with its own
  textures. Paid-asset rule if both fail.
- **Trees**: evolveduk elm and spruce, LOLIPOP maple and lilac packs, with flat-picture impostors for distance.
- **Street lights, mailboxes (on the wall by the door, plus one community mailbox), garbage carts (black, blue, green)
  and signs are made here.** Hydrant from Poly Haven (CC0), thinned; parked cars from the kiri '86, '94 and the
  station wagon.
- All six Sketchfab downloads are in `assets-src/models/`, including the power poles. Licences checked against
  each model's page and `license.txt`; rows and credit lines are in `ASSETS.md`. Each credit goes into the game's
  Credits in the stage its asset first ships.

## R1: what was built
- **Stage 1, bookmarks.** Five fixed camera bookmarks in `src/render/bookmarks.ts` (`?shot=1` to `?shot=5`).
  `SHOT_SET=r1 SHOT_LABEL=after npm run shots` writes `docs/shots/r1/<bookmark>-after.png`. Bookmarks are always
  photographed on the High preset, and the test fails if a bookmark needs 300 draw calls or more.
- **Stage 2, lighting.** ACES tone mapping, sRGB output, physically based materials, one HDRI sky as background,
  ambient light and reflections, sun along the sun in the photograph, ground-bounce fill, haze from the horizon colour.
- **Stage 3, shadows, effects, presets.**
  - Cascaded sun shadows. Shadow distance 140 m; cascades end at 9, 26 and 64 m (then 140). All in the F1 panel.
  - Ambient occlusion (GTAO), bloom, anti-aliasing. Each has its own switch in the F1 panel's Quality section.
  - Presets as data (`src/config/quality.ts`), chosen in the start menu or the F1 panel. Changing one feature by hand
    turns the preset to Custom.
  - First run: the preset is guessed from the graphics card's name, then stepped down if the measured frame rate is
    more than 15% under the preset's target. A manual choice is kept. `?quality=low|medium|high` forces one.
  - F1 panel: GPU name, draw calls and triangles per frame (all passes counted), and a **Benchmark** button that
    measures Low, Medium and High in turn (about 12 s) and puts the settings back.
  - Static scenery and car parts are merged by material, so the count stays inside the budget.
  - Horizon haze band (the ground now fades into the sky), ambient floor light, lighter glass and tyres.
- **Stage 4, asset pipeline.** `npm run assets` (`scripts/assets.mjs`, config in `scripts/assets.config.mjs`):
  - textures: resized with sharp, compressed to KTX2 with the Khronos `ktx` tool at 512, 1024 and 2048 px;
  - models: cleaned and Meshopt-compressed with gltf-transform (proven with a generated traffic cone);
  - writes `public/assets/manifest.json` and fails if a preset's first load goes over the budget;
  - `npm run assets -- --fetch` downloads the originals again; `-- --force` rebuilds everything.
  - Game side: one loader module (`src/render/assets.ts`) with a progress bar on the start screen. Nothing is
    fetched from a third-party server at run time (the KTX2 decoder is served from `public/assets/libs/`).
  - Real CC0 textures on the road (asphalt), sidewalk and curb (concrete) and ground (grass), tiled by world
    position at 2.1, 2.4 and 2.5 m. Lane paint, wear and decals are untouched (R5).
- **Closing fixes (user feedback).** Asphalt: bump strength 2.0, roughness x0.85 with contrast 2.5, colour contrast
  1.8, large-scale patchiness 0.5; tiling kept at the scan's real 2.1 m. Grass: saturation 0.75, brightness 1.45,
  large-scale patchiness 0.6 to hide the repeat. Done in a small shader addition on the three ground materials; every
  number is a slider in the F1 panel. Concrete unchanged.

| Preset | Shadows | Ambient occlusion | Bloom | Anti-aliasing | Sky | Textures | Resolution cap |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Low | single 1024 map, 70 m | off | off | browser default | 1K | 512 px | 1.0x |
| Medium | 2 cascades x 1024 | on | on | SMAA | 2K | 1K | 1.5x |
| High | 4 cascades x 2048 | on | on | MSAA 4x | 2K | 2K | 2.0x |

### Measured
| What | Low | Medium | High | Budget |
| --- | --- | --- | --- | --- |
| Assets downloaded on first load | 3.1 MB | 10.4 MB | 23.0 MB | 25 / 60 / 60 MB |
| Draw calls, five bookmarks | not measured | not measured | 191 to 259 | under 300 on High |
| Draw calls, chase view at the stop sign (e2e) | 97 | not measured | (bookmark 2: 259) | |
| Frame rate | **not measured: the user must read it from the F1 panel** | | | 30+ / 60 / 60 fps |

Code bundle: 0.9 MB of JavaScript before gzip. The High draw-call count is close to the limit when four cars are in
view; every extra car costs about 22 calls (it is drawn once per shadow cascade and effect pass).

### My critique of the final "after" shots (`docs/shots/r1/`)
Better than "before": real sky; sun and shade; shadows now tie trees, houses and cars to the ground; the road, sidewalk
and lawns have real surface texture; the horizon fades into haze; draw calls are measured and inside the budget.
Still short of the quality bar in `docs/SPEC.md`, plainly:
- **Everything standing on the ground is still a box or a ball.** Houses, trees, the car, the pedestrian. The textured
  ground makes the flat-coloured boxes look more like toys, not less. This is R2 and R5.
- **The ground is one flat sheet.** No curb profile beyond a 14 cm step, no driveways, no boulevard strip, no gutters,
  no cracks or patches. The asphalt and grass repeat visibly from the raised view (bookmark 3).
- **Lane paint is flat bright colour** laid over textured asphalt, with no wear (R5).
- **Shadows are soft-edged but uniform**; tree shadows are blobs because trees are balls. No contact darkening under
  the car beyond what ambient occlusion gives, which is subtle.
- **Far side of the street reads dark** when looking toward the sun (bookmark 5): shaded tree faces are still heavy.
- **Bloom is barely visible** at its default (0.12). Deliberate, but it means bloom is unproven until there are
  bright things for it to act on (lights, chrome, wet road).
- **The driver's seat view** (bookmark 1) is still a pale slab of bonnet filling the lower third (R2).
- I cannot see temporal problems in still pictures: shadow shimmer while driving, cascade seams, texture crawl.
  The user has to look for those.

## R3 stage (b) fixes and stage (c): pause and orbit camera (2026-12-03, accepted; R3 done)
After acceptance: the smaller HUD is used in the bonnet view too (bonnet, chase and top-down; driver's seat and bumper keep the full size).
Shots: `docs/shots/r3c/`: five bookmarks (before = stage (b); bookmark 2 changes with the new chase framing);
`extra-*.png` from the real game on High (`e2e/pause.spec.ts`): the compact HUD in the near chase (ahead and during
E) and top-down, the bonnet view cruising and braking, the pause screen, the orbit camera dragged and zoomed.

### Stage (b) fixes
- **Chase framing**: the near and far chase cameras tip so the ground under the car's middle sits one third up the
  picture (F1 "Cameras", 0.33), worked out from the field of view so it holds through the pull-back.
- **Compact HUD** in the chase and top-down views: the cluster at 78%, the check pills smaller and lower. The driver's
  seat, bonnet and bumper views keep the full-size HUD in the same place.
- **Bonnet camera fixed to the body**: it rolls and pitches with the body lean. Checked: braking hard from 38 km/h, the
  horizon rises about 25 px (about 2.3°) while the bonnet stays put in the picture. The bumper camera is unchanged.
- Chase swing direction kept as built, as decided.

### Stage (c): pause and the orbit camera
- **P or gamepad Start** pauses and resumes; **Resume** button on the card. Restart moved to gamepad **Back** (R on the
  keyboard as before). The sim does not step while paused (checked: sim time unchanged across 1.5 s), the HUD
  hides, the mouse is released, held keys are cleared so none sticks across the pause.
- **Pause card** (left side): the key list (the start card's, copied at load so there is one source), the graphics
  preset (the same setting as the start card and F1), Resume.
- **Orbit camera**: starts 8 m behind the car, 18° up; drag to turn it round the car and up or down (0.3° per pixel,
  3° to 80° up); mouse wheel zooms 3 to 25 m; after 3 s untouched it turns on its own at 6°/s. The picture is shifted
  so the car sits right of the pause card. All values in F1 "Cameras". View independence and orbit limits are tested.

### My critique
- **The car is clear of the HUD in the chase views** in the live pictures, ahead and during E.
- **The pause card is tall**: 14 key rows. On a short window (under about 650 px) it scrolls. A two-column key list
  would be shorter but covers more of the car.
- **Paused, the touch controls hide** but there is no touch way to pause yet (no P button on screen).
- **The orbit camera can pass through houses** when zoomed out next to them; it does not avoid walls.
- The full-size HUD sits over the bonnet in the bonnet view; it does not hide anything you need, but say if you
  want the compact HUD there too.
- I cannot judge drag speed, zoom steps or the idle turn in still pictures.
- Draw calls unchanged: 211 to 281 on the bookmarks.

### What to judge
1. Pause and resume with P, the button and a gamepad's Start; does anything carry over that should not?
2. The orbit camera: drag speed, zoom range, the slow turn.
3. The chase framing (car a third up) and the compact HUD while driving.
4. The bonnet camera's lean when braking and cornering.

## R3 stage (a) fixes and stage (b): cameras (2026-12-03, accepted with small fixes, done above)
Shots: `docs/shots/r3b/`: five bookmarks (before = stage (a)); `extra-view-<camera>.png`, every camera from
bookmark 2's spot; `extra-view-<camera>-head<deg>.png`, the head turns in the outside views with a car in the blind
spot; `extra-blindspot-<side>-before/after.png`, the shoulder checks with a car parked in each blind spot (before =
75° and no lean, as stage (a)); `extra-cockpit-*` and `extra-chase-*`, from the real game with the HUD.

### Fix 1: the shoulder check shows the blind spot
- The driver leans from a 45° head turn: 0.12 m forward and 0.10 m toward the checked side at 105°, eased (smoothstep).
  F1, "Cameras": lean start, full-lean angle, forward, sideways.
- Q and E turn the head 105° (was 75°). The check threshold is unchanged: 70° held 0.35 s.
- **Checked with a car parked in each blind spot: it is visible in both** (`extra-blindspot-*-after.png`). Left: through
  the driver's window, behind the B-pillar. Right: through the rear door window, partly behind the passenger headrest.
  At 75° without the lean (before), neither car is visible.
- **Found while checking:** the camera's near clip (0.2 m) cut away the door and window frame as the head leaned
  toward them: the stage (a) shoulder picture had no door in it either. The driver's seat now clips at 0.05 m (tunable).

### Fix 2: smooth head movement on any monitor
- The head control now moves every rendered frame (`InputReader.updateHead`), and the camera draws from it directly.
  Each 60 Hz sim tick samples the head as it stands: those samples are the input log and the only values the
  checks and scoring see. A test asserts the camera follows the live head while the sim keeps its sample.

### Stage (b): cameras and keys
| Key | Camera | Values (all in F1, "Cameras") |
| --- | --- | --- |
| 1 | Driver's seat | as before, plus the lean |
| 2 | Bonnet | 1.3 m ahead of the car's middle, 1.05 m up, FOV 65 |
| 3 | Bumper | 2.3 m ahead, 0.55 m up, FOV 70, car not drawn |
| 4 | Near chase | 5.5 m back, 2.0 m up, FOV 60, spring 6 rad/s |
| 5 | Far chase | 9 m back, 3.6 m up, FOV 55, spring 4 rad/s |
| 6 | Top-down | 30 m up, car pointing up the picture, FOV 50, mouse wheel 15 to 60 m |
- V (gamepad Y) cycles in that order; the camera's name shows at the top for 1.5 s.
- Chase views follow the car's heading and distance on critically damped springs, pull back 0.02 m per km/h up to
  1.5 m, and widen up to 6°. The car is kept 9° below the middle of the picture.
- **Head turns in every view** (Q, E, B, mouse, right stick): bonnet and bumper turn by the head angle (the car is
  hidden past 90° in the bonnet view, so a look back sees the road); the chase views swing round the car (1.3 x the
  head turn), on the opposite side from the check so they look across the car toward the checked side and behind
  it, **the car staying in the lower middle**; top-down slides the view toward the head turn (behind the car for a
  look back).
- Bookmark 2 now uses the far chase (9 m, 3.6 m, FOV 55), so its after picture differs from before.
- Screenshot extras on the bookmark page: `&view=`, `&head=`, `&player=`, `&prop=` (`src/main.ts`).
- Tests: view independence now runs all six cameras; new tests for the chase framing and swing, spring and
  pull-back, top-down orientation and zoom limits, the bumper and bonnet hiding the car, the lean, and the live head.

### My critique
- **The blind-spot views work.** The right-hand one is the weaker: the passenger headrest covers part of the rear door
  window, as it would in a real car.
- **In the live near chase, the HUD check pills and speed panel sit over the car** during an E swing (the car is
  in the lower middle, where the HUD is). Options: move the pills up to the top, or keep the car 5° below the middle
  instead of 9°. Your call.
- **The chase swing goes round the opposite side from the check** (E moves the camera to the car's left), so it looks
  across the car into the right blind spot. That is what keeps the car in the middle; if you expected the camera
  to move to the checked side, say so.
- **Bonnet view**: at 0.9 m forward (the first try) the windscreen cowl filled the bottom of the picture; at 1.3 m only
  the bonnet's front shows. Body lean does not move the bonnet and bumper cameras.
- **The driver's seat now clips at 5 cm**: no flicker is visible in the still pictures; watch the distant road
  markings while driving.
- I cannot judge the spring and pull-back feel, or how the swing reads in motion.
- Draw calls: 211 to 281 on the bookmarks, unchanged; top-down and bumper are cheaper than the chase views.

### What to judge
1. Drive in every view (1 to 6, V): usable for driving? Spring stiffness (6 and 4 rad/s) and pull-back.
2. Q, E and B in each view, with traffic: does each show what the check is for?
3. The lean in the driver's seat: too much, too little?
4. Mouse look on your high-refresh monitor: smooth now?
5. The HUD over the car in the near chase: which fix?

## R3 stage (a): head and checks (2026-12-03, accepted with two fixes, done above)
Shots: `docs/shots/r3a/`: five bookmarks (before = R2, after = this stage; they should look the same, as the head
is straight ahead in all of them); `extra-*.png` from the real game (`e2e/head.spec.ts`, High preset): Q in the
driver's seat, a look at each mirror, look-back, and the chase view before and during E.

### The user's decisions, as built
| Decision | Built as |
| --- | --- |
| Shoulder check | Head turned 70° or more, held 0.35 s. Tuning, "Driver checks". |
| Mirror checks | Head pointed within 10° of a mirror for 0.3 s. Recorded (`sim.checks`, `sim.lastMirror`) and shown on the HUD; no rule ids, no points. |
| Recentre | Mouse look eases back to straight ahead after 0.6 s without movement (6/s); **the right mouse button straightens it at once**; releasing the mouse (Esc) straightens it too. |
| Sensitivity | 0.12° per pixel: about 580 px (2 cm at 800 dpi) reaches 70°. |
| Q and E in every view | They turn the driver's head 75°, so they count whatever the camera. In the chase view the camera swings round the car to that side and looks back along the flank (the bonnet and bumper views arrive in stage (b)). |
| Never turns head | Test: the careful driver without head turns gets exactly `pullOut.noShoulderCheck` and `pullOver.noShoulderCheck` and finishes (seeds 1 to 3). |
| View independence | Test: the careful driver's input log replayed with the camera rig running in each view (and switching every second) gives an identical sim, events and points. |

### What was done
- **Input carries the head, not a look button**: `headYaw` and `headPitch` in radians. The sim records them, and the
  cockpit camera points exactly where the sim's head points, so what counts as a check is what the player sees.
- **Detection** (`src/sim/checks.ts`): shoulder checks by yaw and hold; mirror checks by the angle between the gaze
  and each mirror's direction (measured from the R2 car; tunable). A head turned far enough for a shoulder check is
  looking past the right door mirror (61°), so it does not also count as a mirror check.
- **Head control** (`HeadControl`, `src/ui/inputMapping.ts`, pure): Q and E turn 75° at 400°/s; **B looks back 160°
  over the right shoulder**; mouse look (click the view to capture, both mouse modes) with limits of 150° to a side,
  40° down, 30° up; gamepad right stick sets the head angle (110° at full stick) and letting go recentres; right-stick
  click looks back. Every number is in the tuning config (F1, "Input and head turn").
- **Camera rig** (`src/render/rig.ts`): the cameras' placement as plain numbers, so it runs in Node beside the
  tests. Chase camera values moved into a new "Cameras" tuning section.
- **HUD**: five pills (left shoulder, left mirror, rear-view, right mirror, right shoulder) light green for 3 s after
  each check, yellow while being looked at; the tag above the speed shows what is being checked. F1 shows the head
  angle and what the driver is looking at.

### My critique
- **The mirror pictures are now big enough to read** when the head turns to a mirror. They still show what stage (d) found:
  no shadows behind, and a silver lip on the door mirrors.
- **The 75° shoulder view shows the side window, not the blind spot.** From the driver's seat a 75° turn looks
  out of the driver's window; a real shoulder check also leans the head forward and round, showing the rear side
  window. A head offset (lean) when turned far would show more of what is behind. Not done; say if you want it.
- **The chase swing works but is abrupt to look at in a still**: at 135° the camera hangs over the sidewalk and the
  car sits in the lower right. You need to drive it to judge; the swing (1.8×), reach (8 m) and ease (8/s) are in F1.
- **The cockpit camera moves at the sim's 60 Hz.** On a faster monitor, mouse look may look slightly stepped. If you see it,
  I will draw the head from the input directly (the sim would still score the same values).
- **The mirror directions are measured for this car.** A different car would need new values (R6 traffic is not
  affected).
- Bookmark shots: byte sizes differ slightly before and after, including the fixed-camera bookmarks this stage does
  not touch (render noise); they look the same.

### What to judge
1. **Feel**: mouse-look sensitivity (0.12°/px), the 0.6 s recentre and its speed, the right button, Q/E speed
   (400°/s), look-back (B). I cannot judge any of these.
2. **Checks**: do shoulder and mirror checks register when you mean them to, and not otherwise? The pills show it.
3. **Chase view with Q and E**: does the swing show what the check is for?
4. Gamepad, if you have one: right stick and right-stick click.

## R2 stage (d): mirrors (2026-12-02, accepted)
Shots: `docs/shots/r2d/`: five bookmarks (before = stage (c)); `extra-*-mirror.png`, close-ups from the driver's
seat; `extra-picture-*.png`, each mirror's own picture read back from its texture (not flipped).

### Measured (driver's seat, bookmark 1; Low and Medium averaged over 60 frames)
| Preset | Mirrors | Draw calls, mirrors off | Mirrors on |
| --- | --- | --- | --- |
| High | all three, 512 px, every frame | 211 | **281** (rear 23, left 24, right 23) |
| Medium | all three, 256 px, every 2nd frame | 172 | 207 average, 218 at most |
| Low | rear-view only, 256 px, every 3rd frame | 80 | 88 average, 103 at most |

- Each mirror costs 22 to 24 draw calls when it is drawn: its narrow view culls most of the street.
- The car alone (seen from outside) is now **38** draw calls on High, against a limit of 40 (was 32): the three
  glasses are new materials. Bookmarks: 211 to 281.
- **High leaves 19 calls of headroom in the driver's seat**, with the mirrors drawing a quiet street. With more traffic
  or R5's street furniture it will pass 300. Options then: door mirrors every other frame on High, or a mirror pass
  that skips small far objects.
- Frame-rate cost: not measured. Each mirror can be switched off in F1 (Quality) to read its cost from the F1 panel.

### What was done
- **A true flat-mirror picture.** Each mirror's camera sits at the driver's eye reflected through the glass, with an
  off-centre view cut to the glass's outline (`src/render/mirrors.ts`). The view follows the driver's eye and its
  field comes from the glass's size and distance. The passenger mirror is widened 1.4 times, as Canadian passenger
  mirrors are convex.
- **Adjustable**, as a driver adjusts mirrors (F1, "Car look"): turn and tip for each mirror, the passenger mirror's
  widening, and how far the mirrors show (150 m). Defaults: left mirror tipped up 6°, right 3.8° up and 8° in,
  rear-view level. Each centres the horizon from the default eye point.
- **Quality rows** (F1, Quality): each mirror on or off, resolution (128 / 256 / 512 px wide) and update rate (every
  frame, 2nd, 3rd), set by the presets as in the table. A mirror that is off, or every mirror while the camera is
  outside the car, shows dark glass and costs nothing. 512 px pictures are multisampled.
- **Cheap passes:** the mirror passes reuse the frame's shadow maps (never redrawn per mirror), skip post-processing,
  and are tone-mapped with the main picture (drawn in floating point).
- **Model fixes:** the door mirrors' glass faces became panels with flat texture coordinates; the rear-view glass is
  a flat panel. The model's door glass sits recessed in its housing, and seen from 61° to the side the passenger
  mirror's picture showed only the housing's own rim: the mirror view now starts 4 cm out from the glass.
- **Bugs found while checking the pictures:** the glass was measured in the file's compressed units (pictures zoomed
  in 2 to 3 times); a sign error tipped the mirrors down when told up. Both fixed.

### My critique
- **The pictures are right but small.** The rear-view housing is 20 x 6 cm, and the left door mirror is 38° and the
  right one 61° from straight ahead: from the driver's seat, at 1080p, each mirror is a few dozen pixels tall. R3's
  mirror-check views (look toward a mirror) are where they will be useful.
- **A silver lip shows around the door-mirror glass**: the housing faces nearest the glass that face sideways still
  carry the paint. A darker rim would read more like a real mirror.
- **No shadows in the mirrors behind the car**: the shadow cascades cover what is in front of the driver.
- **No haze band in the mirrors** (it is a post-processing pass).
- **The rear-view shows no cabin**: from this eye point and glass, its narrow view goes straight out through the rear
  window. Real interior mirrors show headrests and pillars at the edges; this one would need a larger glass.
- I cannot judge the update rate's smoothness (Medium and Low) in still pictures: watch for mirror judder.

### What to judge
1. Drive with each preset and look at the mirrors: picture, aim, judder on Medium and Low.
2. Mirror aim and passenger widening (F1, "Car look"): adjust to taste; I will make your values the defaults.
3. Frame rate on High with all three mirrors, and with each one switched off (F1 Quality rows).

## R2 stage (c): lamps (2026-12-02, accepted)
Shots: `docs/shots/r2c/` (five bookmarks, lamps off, before = stage (b)) and `extra-*.png` with lamps lit.
The user accepted the stage before I had checked the pictures; checking them afterwards found two faults, fixed
before the commit: brake and reverse lamps flooded the frame through bloom, and the rear indicators could not be seen.

- **Lamps:** brake lamps light above 5% brake pedal. Reverse lamps light in R, not in P or D. Tail lamps and front
  position lamps come on with the low beams. Indicators front and rear flash in step with the dashboard arrows and
  the HUD: all three read one pure function, `indicatorLit` in `src/sim/lamps.ts`. The first flash starts the moment
  the stalk moves, at 1.5 Hz (F1 "Indicator flash rate").
- **Headlights:** H (gamepad D-pad up) switches low beam on and off. This is sim state (`lowBeam`), so it replays.
  Green low-beam tell-tale on the dash. Two spot lights throw the beams on the road on Medium and High (quality row
  "Headlight beams light the road"; off on Low). At the default strength (4) they hardly show by day, as real low
  beams do; R7 (night) sets them for dark. The dusk test shot uses 150.
- **Sound hook:** `src/audio/indicatorRelay.ts` calls back at every switch on and off of the indicator, where a
  real relay clicks. R4 attaches the sound. Nothing plays yet.
- **What the model forced:** it has red rear lenses only. The boot-lid lenses are recoloured clear and are the
  reverse lamps. The outer red lenses are tail, brake and **red rear indicators** (the signalling side flashes
  between off and full), as on many North American cars: the model's amber strips sit inside the housing where they
  cannot be seen. At the front, the LED strip in each headlamp is the amber indicator.
- **Bloom:** strength 0.15 to 0.03. Bloom passes on a pixel's whole brightness, so a red lamp bright enough to pass
  the threshold (about 100) flooded the frame. The sun glint on the windscreen in bookmark 5 is now gone.
- **Cost:** every lamp is one mesh with one material (lamp numbers in the vertex colours, one shader uniform per
  lamp): no extra draw calls. Scene: 205 to 269, unchanged. The beams add per-pixel light cost only while lit.
- **Tests:** `tests/lamps.test.ts` (brake, reverse only in R, low-beam switch, 15 flashes in 10 s, relay clicks).
- **Still short:** a lit lens is a flat bright shape, with no reflector or bulb detail behind it. No hazard lights
  or high beam (not asked for). The cabin fill light stays on at night (R7).

## R2 stage (b): interior, bloom, number plates (2026-12-02, accepted)
Before/after shots: `docs/shots/r2b/` (the five bookmarks; "before" is stage (a) as accepted) and `extra-*.png`
close-ups: instruments during the bulb check, wheel turned right, a 30° glance each way, both plates.

### Measured
| What | Asked for | Measured |
| --- | --- | --- |
| Draw calls for the car alone, High | at most 40 | **30 to 32** (was 26: instruments, plates, fabric, mirror glass, screen) |
| Scene draw calls, five bookmarks, High | under 300 | **205 to 269** |
| Triangles, High / Low files | about 60k / 25k | 60,327 / 25,925 |
| Car file | | 0.57 / 1.51 / 4.13 MB (was 0.61 / 1.64 / 4.58: cabin colour texture dropped) |
| Frame rate | | **not measured: the user reads it from the F1 panel** |

### What was done
- **Bloom**: threshold raised from 1.6 to 20 (strength 0.15), so sun glints on paint and glass no longer bloom.
  Lamps in stage (c) will be made brighter than the threshold. **If you saved F1 values earlier, press Reset** in the
  Render section, or the old threshold stays in your browser.
- **Number plates** front and rear: plain white, dark border, two bolt holes, "LRN 274" (invented). No province name
  or design. Note: Saskatchewan only issues a rear plate; the front one is there because it was asked for.
- **Cabin materials**: dark soft-touch dash, lighter door trims, darker console, fabric seats and headliner (with a
  sheen), dark wheel and column. Where the model has no lining (windscreen header, door frames) the inside of the
  painted shell is now shaded as grey lining, so the red no longer shows inside.
- **Cabin light**: a fill light beside the driver's head (F1 "Cabin fill light", 0.6) plus sky light on the interior
  (F1 "Cabin: sky light", 1.0). First placed under the roof, it burnt the headliner white; moved down.
- **Instruments** drawn by the game, back-lit: speedometer 0 to 200 km/h, tachometer 0 to 8,000 with the red zone from
  the sim's redline, fuel and temperature bars, P R N D (P from the park state, R/D from the gear), green indicator
  arrows flashing with the indicator, battery / oil / engine / brake / ABS lamps lit for the first 2.5 s of a drive.
  Fuel (fixed at 68%) and temperature (warms up over 90 s) are display only; the sim models neither. Only redraws when
  a value changes.
- **Steering wheel** turns with the steering: F1 "Steering wheel: turns lock to lock", 2.7. Checked: 5% right
  steer turns it 24° clockwise.
- **Door mirror faces** are dark glass. **Centre screen** a dark glossy panel.
- **Eye point** in the tuning config: 0.34 m left, 0.03 m ahead of the car's middle, 1.13 m up, looking 4° down, 68°
  vertical field of view. Higher than 1.15 m the headliner fills the top quarter of the screen.

### My critique of the shots
- **Instruments read well** in the close-up and are legible enough from the seat at 1080p; the dial numbers are small at
  720p. They are flat (no needle depth, no glass reflection).
- **The headliner is a flat light grey slab** with no texture, and it takes the top fifth of the driver's view. Real
  cars are like this, but here it is the least convincing part of the picture.
- **The bonnet edge is only a thin red line** at the base of the windscreen: the sedan's dash is high relative to its
  roof, so the eye cannot rise far enough to see more without hitting the headliner. Say if you would rather have a
  higher eye and a lower field of view.
- **The right door mirror needs about a 30° glance**, not a small one, at this field of view. The left mirror and the
  rear-view mirror housing are in the straight-ahead view.
- **The cabin trim is plain colours**: no grain on the dash, no stitching, no fabric weave you can see. The model's
  geometry is chunky (12-sided wheel rim edges show) and the dash vents are simple.
- **The rear-view mirror housing** is a plain box with a grey face; it reads as a mirror only by position.
- **Bookmark 5**: a small sun glint remains on the windscreen, no longer a blob.

### What to judge
1. Drive it: does the steering wheel's turn match your hands (2.7 turns lock to lock)?
2. Eye point and field of view (F1, "Car look, cockpit and body lean"): bonnet, mirrors, headliner.
3. Cabin brightness in daylight, F1 "Cabin fill light" and "Cabin: sky light".
4. Instruments: readable at your screen size? Indicator flash rate 1.5 Hz.
5. Frame rate on High from the F1 panel.

## R2 stage (a) on the Generic Sedan (2026-12-02, accepted)
Before/after shots: `docs/shots/r2a-sedan/` ("before" is the Kiri '86 as accepted).

### Measured
| What | Asked for | Measured |
| --- | --- | --- |
| Draw calls for the car alone, High | at most 40 | **26** (24 from the driver's seat) |
| Triangles, High and Medium files | about 60k | **60,321** |
| Triangles, Low file | about 25k | **25,919** |
| Meshes | | 10 (was 124 in the download, 85 draw calls) |
| Scene draw calls, five bookmarks, High | under 300 | 199 to 263 (unchanged from the Kiri) |
| First load | 25 / 60 / 60 MB | 3.7 / 12.0 / 27.6 MB (Low / Medium / High) |
| Car file | | 0.61 / 1.64 / 4.58 MB |
| Frame rate | | **not measured: the user reads it from the F1 panel** |

The triangle counts are the model's own. A frame draws the car about four times over (colour, ambient occlusion,
shadow cascades), so the F1 panel shows the car adding about 250k triangles to the frame on High.

### What was done
- **Scale 0.9**: 4.48 x 1.75 m. The sim's car size and tuning are untouched.
- **Removed**: engine, exhaust, suspension, springs, shock absorbers, the frame under the bonnet and boot. Brake discs
  and calipers stay (visible through the spokes, and they do not turn). Wipers thinned from 13,248 triangles to about 1,000.
- **Thinning**: doors and front wings keep every triangle on High and Medium (thinning them damaged their folded
  edges); the big shells are thinned to 40%. On Low everything is thinned, and normals are recomputed afterwards.
- **Draw calls**: twelve plain materials, the wheel rims, tyres, brakes, floor pan and grille cards share one palette
  material, so the car is 10 meshes: body paint, body trim, cabin, lamp lenses, window glass, steering wheel, lamps,
  two front wheels, the rear wheel pair.
- **Brand check**: centre screen painted over dark. Tyre textures not shipped at all (plain rubber now), which removes
  the sidewall marks. No badges, plates or lettering found outside; wheel caps and steering hub are plain. The
  instrument dials are still the model's small blurred picture until stage (b).
- **Front wheels** set straight in the build, and they steer and spin as on the Kiri. The rear pair is one mesh.
- **Paint is tintable**: the body colour texture was one flat colour with black trim painted in, so it became a white
  mask and the F1 colour sliders work as before. New slider: paint metallic flake, 0.5. Paint roughness default 0.35.
- **Rear-view mirror housing** added at the top of the windscreen, turned toward the driver. Its glass is a dark panel
  until stage (d).
- **Driver's eye** moved for this car: 0.34 m left, 0.03 m ahead of the car's middle, 1.11 m up. Provisional.
- **Tools kept**: `scripts/look.mjs` (close-up pictures from any camera, with `?cam=` on a bookmark URL) and
  `scripts/inspect-model.mjs`.

### My critique of the shots
Clearly better than the Kiri outside: modern proportions, real wheel arches, alloy wheels with discs behind them, lamps
with depth, a proper cabin seen through the glass. Short of the quality bar:
- **The sun's reflection on the windscreen and bonnet blooms into a white blob** in bookmark 5. It hides part of the
  car. Glass roughness is already raised to 0.2 to soften it; the real fix is probably less bloom or a bloom threshold.
- **From the driver's seat the door mirror's face is body-coloured**, not glass, and **body colour shows inside** along
  the top of the windscreen and the pillar edge, where the model has no lining. Stage (b) and (d) work.
- **Tyres are plain smooth rubber** with no tread or sidewall detail. Fine at driving distance, plain up close.
- **No number plates**; the rear has an empty recess.
- **Cabin trim still reads as grey clay.** Left for stage (b), as agreed.
- **The Low model** is slightly uneven on the front wings up close.
- I cannot judge from stills: wheel spin, steering angle against the road, body lean on this taller car, glass flicker.

## R2: interior comparison, Kiri '86 against Generic Sedan (2026-12-02, decided: Generic Sedan)
Shots in `docs/shots/r2-interior-compare/`: each car straight from its download, same lights (sun, sky, and two fill
lamps inside the cabin), same rule for the driver's eye (0.55 m behind and 0.29 m above the middle of the steering
wheel). Views: `driver`, `passenger` (across the dashboard), `right` (glance at the right pillar and mirror),
`binnacle`, `wheel`, `front`, `rear`. The Kiri is shown twice because its trim texture is close to black:
as downloaded, and with the trim made four times lighter (`kiri-trim-lightened-*`), which is what stage (b) would do.
The tool is `scripts/interior-compare/` (a page on the dev server plus `shoot.mjs`); it is not part of the game.

| | Kiri '86 (in the game now) | Generic Sedan |
| --- | --- | --- |
| Dashboard | Flat slab, three vents, plain glovebox panel. Reads as a 1980s car, low detail. | Moulded modern dashboard with a centre stack, knobs, console and door cards. More shape everywhere. |
| Steering wheel | 12-sided rim, plain hub, 220 triangles. | Rounder rim, spokes with buttons, plain hub (no logo), 662 triangles. |
| Place for dials | One wide flat panel behind the wheel, about 0.42 m across, blank. Easy to put two generated dials in, and the rim does not hide it. | A proper hooded binnacle, but small. Its dials are a 95 x 30 pixel smear in the texture, so they would be replaced by generated dials either way. |
| Pillars | Thin. The most glass of the two. | Thick, raked windscreen pillar that hides a wide diagonal to the front left. True to a modern car. |
| Mirrors | Rear-view mirror and both door mirrors modelled, where a driver expects them. | Both door mirrors. **No rear-view mirror**: one would be made here. |
| Trim | Texture near black; needs lightening in the material. | Mid grey with a blotchy normal map; reads as clay in these shots and needs its own material work. |
| Gearbox | **Manual: gear stick and three pedals.** The sim is an automatic. | Console shifter; pedals not visible from the seat. |
| Things that cannot ship | Badge sheet and plates (already removed). | Centre screen shows a grid of phone-style app icons that imitate real apps: must be blanked or redrawn. Tyre sidewall has small marks to check. Outside: no badges. |
| Triangles | 20,314 (cabin 3,400) | 113,191 (cabin 7,000; wipers alone 14,000; engine, springs and suspension could be dropped) |
| Meshes and draw calls | 10 meshes, 26 draw calls on High, measured | 23 materials, 85 draw calls as downloaded. **Estimate, not measured:** 14 to 20 meshes and 35 to 50 draw calls after merging. |
| Size | 4.32 x 1.76 m; the sim's car is 4.4 x 1.8 m | 4.98 x 1.94 m: scale it to 0.9 or change the sim's car size |
| Other work | None: stage (a) is done on it. | Front wheels are posed steered in the file; paint is a texture, not a colour; about one more session to redo stage (a). |

**Recommendation: Generic Sedan** for the player's car, with the Kiri '86 kept for traffic (R6). Reasons: the driver's
view is what the player looks at most, and the sedan's cabin and exterior are a clear step up; it is a modern automatic,
which is what the sim models and what a learner drives. What it costs: roughly a session redoing stage (a), a tighter
draw budget, a rear-view mirror and a blank screen to make, and a decision on size. The Kiri is the safe choice:
cheaper, better visibility, all three mirrors, already in. **Nothing is built on either choice until the user picks.**

## R2 stage (a): exterior (2026-12-02, accepted by the user; follow-up fixes below)
### Follow-up fixes after acceptance
- **Brake calipers: nothing to fix, my earlier note was wrong.** The Kiri's wheel mesh is rim, tyre, hub and four nuts,
  all of which should turn. A caliper exists only as an unused picture in the wheel texture
  (`docs/shots/r2-interior-compare/kiri-wheel.png`). The Generic Sedan does have separate calipers and discs.
- **Draw calls for the car alone on High: 38 before, 26 after** (30 to 24 from the driver's seat). Measured by drawing
  the same frame with and without the car; `npm run shots` now prints it for every bookmark.
  - The four lamp meshes are one mesh, and the two rear wheels are one mesh turning about the middle of the axle:
    14 meshes down to 10, which is 38 to 30 because each mesh is drawn in more than one pass.
  - The painted panels no longer cast a shadow of their own; the underbody shell under them already casts the whole
    silhouette. 30 to 26. No visible change to the shadow in the shots.
  - Stage (c) will light lamps one by one inside the single lamp mesh, not by splitting it again.
- **Bug found and fixed: from the driver's seat the road was drawn as grass.** The ground sheet was two triangles
  4 km across, and from the new, lower eye point its depth was not exact enough to stay under the asphalt. The
  stage (a) "after" shot for bookmark 1 showed it and I reported the road view as fine: that was wrong. The ground
  near the roads is now cut into 20 m tiles and pushed back in depth. Seen in headless software rendering; whether it
  ever showed on the user's GPU is unknown. `docs/shots/r2a/*-after.png` were retaken.

Scene totals on High after the fixes: 199 to 263 draw calls across the five bookmarks (was 207 to 275).

### As first built
**Model: Kiri '86 by Daniel Zhabotinsky, CC BY 4.0.** The user downloaded four candidates; all four licences were
checked against Sketchfab's record and the `license.txt` in each download and are recorded in `ASSETS.md`.
`kiri_86/` and `kiri-86/` are the same download twice; `kiri_86/` is used.

What the download turned out to be:
- **Left-hand drive.** No mirroring needed.
- 20,314 triangles, 4.32 m long, 1.76 m wide, 1.32 m tall: within 10 cm of the sim's car (4.4 x 1.8 m), so the
  collision size is unchanged.
- Separate in the file: four wheels, steering wheel, interior, five glass panes, headlights, brake lights, reverse
  lights, indicators (all four in one mesh; stage (c) splits them left and right).
- **No instrument faces.** The interior texture is plain dark trim. Speedometer and tachometer dials and needles will
  be made here in stage (b).
- **Removed:** the badge sheet (invented makers, but several imitate real logos) and both number plates (US state
  names). The car has no plate at the moment.

What was built:
- **Pipeline** (`scripts/lib/models.mjs`, `MODELS` in `scripts/assets.config.mjs`): a downloaded model is rebuilt
  into named parts as data (which source nodes make which part, which get their own pivot, what to drop), turned to
  face the game's forward, textures compressed to KTX2 inside the file, one file per texture size
  (`car_512.glb` 0.6 MB, `car_1024.glb` 1.2 MB, `car_2048.glb` 2.7 MB).
- **Game** (`src/render/car.ts`): front wheels steer with the sim's road-wheel angle, all four spin with distance
  travelled (sim time, so they stop when the sim is paused), the body pitches and rolls with the sim's acceleration
  about axle height while the wheels stay on the road. Changing the texture quality reloads the car at that size.
- **Paint:** the model's clear-coat material, colour set from sliders. **Glass:** dark tint from outside (0.45),
  nearly clear from the driver's seat (0.08).
- **F1 panel, new section "Car paint, glass and body lean":** paint hue 355, saturation 0.8, lightness 0.3,
  roughness 0.3, clear coat 1.0 with roughness 0.04; window tint outside 0.45 and inside 0.08; body roll 0.5 and pitch
  0.3 degrees per m/s² (about 2.7 degrees in a hard corner, 2.4 under full braking), follow rate 6 per second.
- **Credits** in the start menu (required by CC BY).
- Traffic cars are still boxes (R6). The driver's eye point moved to sit behind the model's steering wheel
  (0.33 m left, 0.2 m back, 1.08 m up); that is provisional until stage (b).

### Measured after stage (a)
| What | Low | Medium | High | Budget |
| --- | --- | --- | --- | --- |
| Assets downloaded on first load | 3.7 MB | 11.6 MB | 25.7 MB | 25 / 60 / 60 MB |
| Draw calls, five bookmarks | not measured | not measured | 207 to 275 (was 191 to 259) | under 300 on High |
| Frame rate | **not measured: the user must read it from the F1 panel** | | | |

The car is 14 meshes. Only the painted body and underbody cast shadows; wheels, lamps, glass and interior do not,
which is what keeps it inside the draw budget. **The margin is thin (275 of 300 with three traffic cars in view)** and
stages (c) and (d) add lamps and mirrors, so something will have to give then: fewer cascades for small objects, or
merging the lamp parts.

### My critique of the stage (a) shots (`docs/shots/r2a/`)
Better than "before": the player's car is a recognisable sedan with real proportions, wheels with rims and tyres,
window glass you can see seats through, and a shadow that matches its shape. Bookmark 5 no longer looks like a toy.
Short of the quality bar, plainly:
- **The paint does not look like clear coat yet.** It reads as satin red with one hot spot on the bonnet. There is
  little for it to reflect (a sky and flat boxes), and the body has no normal map, so panels are flat-shaded facets
  in places. It may improve with R5 scenery; it may also need a reflection boost. Your call on colour.
- **The driver's seat (bookmark 1) is a black silhouette.** The dashboard, pillars and wheel are there but almost
  unlit, and the interior texture is very dark. The pillars are thick and the roof line is low. This is stage (b)'s
  job (lighting the cabin, eye point, gauges), but it is the weakest picture of the five right now.
- **Tail lamps look washed out, pale pink, in the chase view** (bookmark 2): the clear lens over them catches the sky.
  Stage (c).
- **No number plate**, front or rear, and a blank recess where the rear one was.
- **The wheels do not cast their own shadow**, so from low angles the gap under the sills is lit a little too evenly.
- ~~Brake calipers spin with the wheels.~~ Wrong: the model has no calipers (see the follow-up fixes above).
- **It is a 1986 car at 20k triangles.** Wheel arches and the grille are angular up close.
- I cannot judge motion from stills: wheel spin direction and speed, steering angle against the road, how the body
  lean feels, or whether glass sorting flickers when the camera moves. The user has to look.

## R2: car model shortlist (2026-12-02, superseded by the section above)
Searched Sketchfab for downloadable CC0 / CC BY cars with interiors under 150k triangles. No CC0 car with an interior
turned up; all five are CC BY 4.0 (credit line needed in ASSETS.md and the in-game credits). Facts are from each model's
page; **part separation and the driver's side cannot be confirmed until a file is downloaded** (login needed).

| # | Model | Author | Triangles | Verdict |
| --- | --- | --- | --- | --- |
| 1 | Kiri '86 - Low poly model | Daniel Zhabotinsky | 20,319 | **Recommended first.** Generic 1980s sedan, textured interior, 8 materials. Same author has six more cars in the same style for traffic (R6). |
| 2 | Generic Sedan Car | MMC Works | 113,191 | Fallback. Modern shape, separated and rigged parts, but 23 materials and a "rough" interior. |
| 3 | Kiri '94 - Low Poly model | Daniel Zhabotinsky | 14,646 | Same family, newer shape; author says the geometry is weak. Better as traffic. |
| 4 | Low-Poly Sedan car | scailman | 6,348 | Separate wheels, steering wheel and lights confirmed, but untextured and toy-like. |
| 5 | Generic USA/EU Station wagon | Anserkon | 18,481 | Untextured, basic interior, and openly a debadged real design. Last resort. |

Outcome: the user downloaded #1, #2, #3 and #5. #1 is in use.

## Start in Park (done this session, by the user's decision)
The car begins in P with the engine running and does not move or creep. Hold the brake and press the gear key (X) to
select Drive; after that X switches Drive and Reverse. The HUD shows P / R / D1 to D4. The pull-out checks (left signal,
left shoulder check within the last 4 s) apply at the first movement, as before. New examiner hint, scripted drivers
and the e2e drive updated; five Vitest cases added. There is no way back to Park yet (not needed until parking, later).

## SGI score sheet
**NOT CONFIRMED.** Every point value and the pass threshold (9) in `src/rules/packs/saskatchewan.ts` are placeholders
carried over from the Phase 0 prototype. The pack is flagged `placeholder: true` and a test guards the flag.

## Where old M1 work went
| Old M1 item | Now in |
| --- | --- |
| Cockpit, steering wheel, gauges, body pitch and roll | R2 |
| Mirrors | R2 (render to texture, tied to the quality preset) |
| Free look, shoulder and mirror checks from camera direction | R3 |
| Audio | R4 |
| Head yaw, signal and gear presses folded into the input record | R3, with the camera work |

## What exists today
- **Simulation and rules** (`src/sim`, `src/rules`, `src/world`): pure TypeScript, deterministic. 102 Vitest cases.
  Careful driver scores 0 and passes; rolling-stop driver never passes; flat-out driver gets an automatic fail.
- **Vehicle model** (`src/sim/vehicle.ts`): dynamic bicycle model, four-speed automatic with Park and creep,
  grip-capped drive and brake force, speed-sensitive rate-limited steering.
- **Tuning** (`src/config/tuning.ts`): vehicle, input, quality and lighting/shadow/effect values, all in the F1 panel
  with Copy values and Reset.
- **Input**: eased keyboard, gamepad, wheel axes, mouse steer. Mouse mode switch in the menu and the panel.
- **Rendering**: see R1 above.
- **e2e**: `npm run e2e` drives with real key presses (Park, brake, Drive, signal, shoulder check, pull out, stop,
  F1 panel, score sheet) and photographs the five bookmarks on High. It waits on sim time, not wall-clock time.

### Vehicle numbers (default tuning, direct input)
| Measure | Result | Target |
| --- | --- | --- |
| 0 to 50 km/h | 3.75 s | 3.5 to 5.0 s |
| 0 to 100 km/h | 10.95 s | 9 to 13 s |
| 50 to 0 km/h, full brake | 10.7 m | 10 to 13 m |
| Turning radius, 10 km/h, full lock | 4.0 m | 3.8 to 4.6 m |
| Turning radius, 30 km/h, full input | 12.6 m | 10 to 14 m, no spin |
| Creep | 7.0 km/h | 5 to 9 km/h |

Keyboard steering at standstill, key ramp and wheel rate limit combined: centre to lock 0.88 s, lock to lock 1.52 s,
back to centre 0.63 s. The panel shows these live.

## Frame rate
**Not measured on the reference machine (RTX 3050 Ti laptop).** The user's last message left the GPU name, fps and draw
calls blank. Headless e2e readings are software rendering and mean nothing (5 to 10 fps on Low there).

## What is broken, unverified or unfinished
- **R1 is unjudged and its frame rate unmeasured.** Medium's settings in particular are my guess at what an older
  dedicated card can hold at 60 fps; the Benchmark button is how to find out.
- **Laptops with two graphics chips may run the browser on the integrated one.** The page asks for the fast one, but
  the browser decides. If the F1 panel's GPU line says Intel, set the browser to "High performance" in Windows
  Settings > Display > Graphics. The first-run choice would otherwise pick Low.
- **KTX-Software is not in winget.** It was installed from Khronos's own signed installer (v4.4.2, signature checked)
  into `tools/ktx/` inside the project, which is git-ignored. `npm run assets` looks there first, then on PATH.
  A fresh clone needs it installed again before `npm run assets` can rebuild textures; the game itself does not.
- **A `?quality=` address-bar override is saved** like any other settings change, so it stays after the visit.
- **The car model must be downloaded by hand on a fresh clone** (Sketchfab login) before `npm run assets` can rebuild
  it. The built files in `public/assets/models/` are committed, so the game itself does not need it.
- **Windscreen and bonnet glare blooms white** from some angles (bookmark 5).
- **Body colour shows inside the cabin** at the windscreen header and on the door mirror's face, until stages (b) and (d).
- **The scripted drive takes about 1.6 minutes in headless software rendering** with the real car (its time limit
  was raised from 60 s to 240 s). That says the car costs more to draw than the box did; what it costs on Low on real
  integrated graphics is unmeasured.
- **Texture tile sizes for concrete and grass are my choice** (their sources state no real-world size).
- **High's textures are 17 MB for three materials.** Fine against the 60 MB budget now, but R5 adds many more
  materials; normal maps (UASTC) are the bulk and are the first thing to squeeze.
- **M1 stage A feel is unjudged.** No playtest notes or tuning values received. Defaults are my starting values.
- **Gamepad, wheel and mouse steer are untested on real hardware.**
- **Mouse look does nothing yet.** It is the default mouse mode, but free look arrives in R3. Q/E still do shoulder checks.
- **Saved tuning can mask new defaults.** Slider changes live in the browser; "Reset to defaults" picks up new ones.
- **Not pushed to GitHub.** Local branches are ahead of the remote. Pushing is rejected until the sign-in has the
  `workflow` scope: `gh auth refresh -h github.com -s workflow`.
- **Node and `gh` are not on PATH in terminals opened before they were installed.** Restart VS Code.
- Single hard-coded intersection layout (general road graph comes with R5/R6 and the Saskatoon slice).
- GitHub Pages workflow untested; Pages on a private repository needs a paid plan.

## Blockers
None open. See `docs/BLOCKERS.md`.

## What the user needs to do
0. **Judge R5 stage (a)** ("What to judge" in its section): drive it, pull out and pull over at the new curb, watch
   distant markings for flicker. Then the go-ahead for stage (b), houses.
1. Drive R2's car on each preset: steering wheel ratio, cabin brightness, lamps (H for headlights), mirror aim and any
   mirror judder on Medium and Low. Paste "Copy values" if you change any slider.
2. Run `npm run dev`, press F1. Report the GPU line, and the fps and draw calls while driving on High.
3. Press **Benchmark** (car stopped, window at the size you play at) and paste the three lines it prints.
4. Judge R1 against the list in the session summary: brightness and contrast now that shadows and textures are in,
   shadow quality while moving, texture look and tiling, the Park start. Paste "Copy values" if you move any slider.
5. Still useful: M1 stage A driving-feel notes, especially keyboard steering.

## Open inputs needed from the user
- Any flicker on distant road markings from the driver's seat.
- Frame rates on the reference machine (F1 panel and Benchmark), now with the real car, lamps and mirrors; and
  with each mirror switched off.
- M1 stage A playtest notes and tuning values.
- A real SGI Class 5 score sheet (error categories, point values, automatic fails).
- Which Saskatoon area to model.
- Whether to make the repository public (or use a paid plan) so the Pages deploy can be tested.
