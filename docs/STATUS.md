# Status

Last updated: 2026-12-02 (R1 accepted and merged; R2 started on branch `r2-car` with the car model shortlist)

## Plan in force
Spec v2 (`docs/SPEC.md`, 2026-12-02): stay on Three.js + TypeScript and push visual quality as far as free assets allow.
The old M1 stages B to D (cockpit, mirrors, audio) are replaced by R1 to R4. Everything from M0 and M1 stage A stays.

| Milestone | Contents | State |
| --- | --- | --- |
| M0 Scaffold | Vite, TypeScript, Vitest, Playwright, rule logic, score sheet | Done. Confirmed by the user, merged. |
| M1 stage A | Dynamic vehicle model, eased keyboard / mouse / gamepad input, F1 tuning panel | Built and merged. **No playtest notes received yet.** |
| R1 Rendering foundation | PBR pipeline, HDRI sky, cascaded shadows, post-processing, quality presets, asset pipeline, five camera bookmarks | Done. Accepted by the user and merged. **Frame rate on the reference machine still not reported.** |
| R2 The car | Real car model, wheels, interior, lights, three mirrors | **In progress.** Branch `r2-car`. Shortlist of free models given to the user; waiting for the choice and the download. |
| R3 Views | Seven cameras, mouse look, shoulder and mirror checks from where the camera points | Not started |
| R4 Sound | Engine loops by rpm and load, tyres, wind, indicator, horn, ambience | Not started |
| R5 The street | Road mesh generator, houses, trees, street furniture, signs, instancing | Not started |
| R6 Life | Traffic models, animated pedestrians, traffic lights, lane-graph AI | Not started |
| R7 Atmosphere | Time of day, night, rain, snow, grip by conditions | Not started |
| Later | Rules and score sheet v2 with replay, Saskatoon slice from OpenStreetMap, parking | Not started |

Do not build R2 code until the user has picked and downloaded a car model.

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

## R2: car model shortlist (2026-12-02, waiting for the user)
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

Next: the user downloads #1 as glTF into `assets-src/models/kiri86/`; then inspect it (parts, driver's side, badges,
glass) before building stage (a).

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
- **Cockpit view hides the car's cabin box, so its shadow loses the roof** in that view. Goes away with the R2 car.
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
1. Run `npm run dev`, press F1. Report the GPU line, and the fps and draw calls while driving on High.
2. Press **Benchmark** (car stopped, window at the size you play at) and paste the three lines it prints.
3. Judge R1 against the list in the session summary: brightness and contrast now that shadows and textures are in,
   shadow quality while moving, texture look and tiling, the Park start. Paste "Copy values" if you move any slider.
4. Still useful: M1 stage A driving-feel notes, especially keyboard steering.

## Open inputs needed from the user
- R1 verdict and frame rates on the reference machine; then the go-ahead for R2.
- M1 stage A playtest notes and tuning values.
- A real SGI Class 5 score sheet (error categories, point values, automatic fails).
- Which Saskatoon area to model.
- Whether to make the repository public (or use a paid plan) so the Pages deploy can be tested.
