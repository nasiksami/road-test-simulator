# Status

Last updated: 2026-12-02 (R1 stages 1 and 2 built; stopped for the user to judge the lighting)

## Plan in force
Spec v2 (`docs/SPEC.md`, 2026-12-02): stay on Three.js + TypeScript and push visual quality as far as free assets allow.
The old M1 stages B to D (cockpit, mirrors, audio) are replaced by R1 to R4. Everything from M0 and M1 stage A stays.

| Milestone | Contents | State |
| --- | --- | --- |
| M0 Scaffold | Vite, TypeScript, Vitest, Playwright, rule logic, score sheet | Done. Confirmed by the user, merged. |
| M1 stage A | Dynamic vehicle model, eased keyboard / mouse / gamepad input, F1 tuning panel | Built and merged. **No playtest notes received yet.** |
| R1 Rendering foundation | PBR pipeline, HDRI sky, cascaded shadows, post-processing, quality presets, asset pipeline, five camera bookmarks | **In progress.** Branch `r1-rendering`. Stages 1 (bookmarks) and 2 (lighting) built. **Stopped for the user to judge.** Stages 3 (shadows, post-processing, presets) and 4 (asset pipeline, road textures) not started. |
| R2 The car | Real car model, wheels, interior, lights, three mirrors | Not started |
| R3 Views | Seven cameras, mouse look, shoulder and mirror checks from where the camera points | Not started |
| R4 Sound | Engine loops by rpm and load, tyres, wind, indicator, horn, ambience | Not started |
| R5 The street | Road mesh generator, houses, trees, street furniture, signs, instancing | Not started |
| R6 Life | Traffic models, animated pedestrians, traffic lights, lane-graph AI | Not started |
| R7 Atmosphere | Time of day, night, rain, snow, grip by conditions | Not started |
| Later | Rules and score sheet v2 with replay, Saskatoon slice from OpenStreetMap, parking | Not started |

Do not start R1 stage 3 until the user has looked at stage 2 and said go.

## R1 so far
- **Stage 1, bookmarks.** Five fixed camera bookmarks in `src/render/bookmarks.ts` (`?shot=1` to `?shot=5` in the browser).
  `SHOT_SET=r1 SHOT_LABEL=after npm run shots` writes `docs/shots/r1/<bookmark>-after.png`. Before and after sets are saved.
- **Stage 2, lighting.** ACES tone mapping, sRGB output, every material physically based, one HDRI sky photograph used as
  background, ambient light and reflections, a sun light aimed along the sun in that photograph, a ground-bounce fill
  light, and haze coloured from the sky horizon. Eight values in a new "Lighting" section of the F1 panel:

  | Value | Default |
  | --- | --- |
  | Exposure | 0.8 |
  | Sun strength | 1.9 |
  | Sky light strength | 0.45 |
  | Ground bounce fill | 1.2 |
  | Sky brightness (background only) | 1.0 |
  | Sun compass bearing | 140° (south-east) |
  | Haze starts / fully hides | 160 m / 700 m |

- **`npm run assets`** exists for HDRIs only: copies them from `assets-src/hdri/` and measures the sun direction
  (elevation 47.9°) and horizon colour. Models and textures come in stage 4.
- The F1 panel now shows draw calls, triangles and the GPU name (158 draw calls at the stop sign, budget 300).
- First load is now about 5.5 MB of sky (the 2K file). The 1K file (1.4 MB) is shipped for the Low preset in stage 3.

### My critique of the stage 2 "after" shots
Better than before: a real sky with clouds instead of a flat blue; sunlit and shaded faces now differ, so boxes read as
solid; colours are no longer uniformly flat; the car roof and glass pick up a little sky.
Still short of the quality bar, plainly:
- **No shadows at all.** Trees and cars float on the ground. This is the biggest gap and is stage 3.
- **Every surface is a flat colour.** Road, sidewalk and grass have no texture (stage 4); houses, trees and the car are
  still boxes and blobs (R2, R5).
- **Tree undersides and the car glass and wheels go very dark**, almost black. Ambient occlusion and real models will
  change this, so I did not tune further around it.
- **The horizon is a hard line** where the flat ground meets the sky, with a pale haze band in the raised view (bookmark 3).
- **The bonnet in the driver seat view is a large pale slab** that fills the lower third of the screen (R2).
- The menu still says "M1 driving feel".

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
- **Simulation and rules** (`src/sim`, `src/rules`, `src/world`): pure TypeScript, deterministic, 79 Vitest cases.
  Careful driver scores 0 and passes; rolling-stop driver never passes; flat-out driver gets an automatic fail.
- **Vehicle model** (`src/sim/vehicle.ts`): dynamic bicycle model, four-speed automatic with creep, grip-capped drive
  and brake force, speed-sensitive rate-limited steering.
- **Tuning** (`src/config/tuning.ts`): 41 vehicle and 18 input values, all in the F1 panel with Copy values and Reset.
- **Input**: eased keyboard, gamepad, wheel axes, mouse steer. Mouse mode switch in the menu and the panel.
- **Rendering**: the Phase 0 box scene under the R1 stage 2 lighting. No textures, no shadows, no car model yet.
- **e2e**: `npm run e2e` drives with real key presses and writes six screenshots to `artifacts/`. It now
  waits on sim time, not wall-clock time, because headless software rendering runs slower with the new lighting.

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
Not measured on the reference machine (RTX 3050 Ti laptop). The F1 panel shows fps and frame time; the user has not
reported numbers yet. Headless e2e readings are software rendering and mean nothing.

## What is broken, unverified or unfinished
- **M1 stage A feel is unjudged.** The user has not sent playtest notes or tuning values. Defaults are my starting values.
- **Gamepad, wheel and mouse steer are untested on real hardware.**
- **Mouse look does nothing yet.** It is the default mouse mode, but free look arrives in R3. Q/E still do shoulder checks.
- **Stage 2 lighting is unjudged and its frame rate unmeasured** on the reference machine.
- **The car creeps away about 0.7 s after "Start the test"** unless the brake is held, so a player who does not signal
  and shoulder-check at once gets a pull-out error. Found while fixing the e2e. Not changed: it is a feel and rules
  decision for the user (options: start with the brake held, or start in Park).
- **`assets-src/` is git-ignored**, so a fresh clone must fetch the HDRI again from the URL in `ASSETS.md` before
  `npm run assets` can be re-run. The game itself only needs the committed `public/assets/`.
- **Saved tuning can mask new defaults.** Slider changes live in the browser; "Reset to defaults" picks up new ones.
- **Not pushed to GitHub.** Local branches are ahead of the remote. Pushing is rejected until the sign-in has the
  `workflow` scope: `gh auth refresh -h github.com -s workflow`.
- **Node and `gh` are not on PATH in terminals opened before they were installed.** Restart VS Code.
- Single hard-coded intersection layout (general road graph comes with R5/R6 and the Saskatoon slice).
- GitHub Pages workflow untested; Pages on a private repository needs a paid plan.

## Blockers
None open. See `docs/BLOCKERS.md`.

## What the user needs to do
1. Judge R1 stage 2: run `npm run dev`, press F1, open "Lighting". Compare `docs/shots/r1/*-before.png` with
   `*-after.png`. Say whether brightness, contrast and sun direction look right, paste "Copy values" if you change any,
   and report the fps, draw calls and GPU name from the panel. Then say go for stage 3.
2. Still useful: drive M1 stage A (`npm run dev`, F1 for the panel) and send notes plus "Copy values", especially on
   keyboard steering. Report the fps shown in the panel.
3. Decide what to do about the car creeping away at the start (see above).

## Open inputs needed from the user
- R1 stage 2 verdict, fps on the reference machine, and the go-ahead for stage 3.
- M1 stage A playtest notes and tuning values.
- A real SGI Class 5 score sheet (error categories, point values, automatic fails).
- Which Saskatoon area to model.
- Whether to make the repository public (or use a paid plan) so the Pages deploy can be tested.
