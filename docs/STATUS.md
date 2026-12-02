# Status

Last updated: 2026-12-02 (spec v2 adopted; R1 planned, not started)

## Plan in force
Spec v2 (`docs/SPEC.md`, 2026-12-02): stay on Three.js + TypeScript and push visual quality as far as free assets allow.
The old M1 stages B to D (cockpit, mirrors, audio) are replaced by R1 to R4. Everything from M0 and M1 stage A stays.

| Milestone | Contents | State |
| --- | --- | --- |
| M0 Scaffold | Vite, TypeScript, Vitest, Playwright, rule logic, score sheet | Done. Confirmed by the user, merged. |
| M1 stage A | Dynamic vehicle model, eased keyboard / mouse / gamepad input, F1 tuning panel | Built and merged. **No playtest notes received yet.** |
| R1 Rendering foundation | PBR pipeline, HDRI sky, cascaded shadows, post-processing, quality presets, asset pipeline, five camera bookmarks | **Next.** Branch `r1-rendering`. Plan shown to the user; waiting for OK. |
| R2 The car | Real car model, wheels, interior, lights, three mirrors | Not started |
| R3 Views | Seven cameras, mouse look, shoulder and mirror checks from where the camera points | Not started |
| R4 Sound | Engine loops by rpm and load, tyres, wind, indicator, horn, ambience | Not started |
| R5 The street | Road mesh generator, houses, trees, street furniture, signs, instancing | Not started |
| R6 Life | Traffic models, animated pedestrians, traffic lights, lane-graph AI | Not started |
| R7 Atmosphere | Time of day, night, rain, snow, grip by conditions | Not started |
| Later | Rules and score sheet v2 with replay, Saskatoon slice from OpenStreetMap, parking | Not started |

Do not start R1 code until the user approves the R1 plan.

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
- **Rendering**: still the Phase 0 box scene. Flat colours, no textures, no shadows, no car model. R1 starts here.
- **e2e**: `npm run e2e` drives with real key presses and writes six screenshots to `artifacts/`.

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
- **No `docs/shots/` yet.** R1 creates the five camera bookmarks and the first "before" set.
- **No `assets-src/`, `public/assets/` or `npm run assets` yet.** R1 creates them. `ASSETS.md` lists no assets.
- **Saved tuning can mask new defaults.** Slider changes live in the browser; "Reset to defaults" picks up new ones.
- **Not pushed to GitHub.** Local branches are ahead of the remote. Pushing is rejected until the sign-in has the
  `workflow` scope: `gh auth refresh -h github.com -s workflow`.
- **Node and `gh` are not on PATH in terminals opened before they were installed.** Restart VS Code.
- Single hard-coded intersection layout (general road graph comes with R5/R6 and the Saskatoon slice).
- GitHub Pages workflow untested; Pages on a private repository needs a paid plan.

## Blockers
None open. See `docs/BLOCKERS.md`.

## What the user needs to do
1. Approve or change the R1 plan.
2. Still useful: drive M1 stage A (`npm run dev`, F1 for the panel) and send notes plus "Copy values", especially on
   keyboard steering. Report the fps shown in the panel.
3. For R1: download the HDRI when asked, if it needs anything beyond a direct download.

## Open inputs needed from the user
- R1 plan approval.
- M1 stage A playtest notes and tuning values.
- A real SGI Class 5 score sheet (error categories, point values, automatic fails).
- Which Saskatoon area to model.
- Whether to make the repository public (or use a paid plan) so the Pages deploy can be tested.
