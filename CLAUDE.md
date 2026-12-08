# Road Test Simulator

A browser driving simulator that marks the player the way a Saskatchewan (SGI) road test examiner would.
First target: one real Saskatoon neighbourhood, complete rules, an examiner score sheet at the end.
Planning lives in `docs/`. Read `docs/SPEC.md` and `docs/STATUS.md` before starting any task.

## Stack
- TypeScript (strict), Vite, Three.js. Physics: Rapier (WASM) only if the hand-written vehicle model proves insufficient.
- Tests: Vitest for the simulation and rules. Playwright for boot, screenshot and scripted-drive checks.
- No backend yet. Static build, deployable to GitHub Pages.

## Commands (create these scripts in M0 and keep them working)
- `npm run dev` - dev server
- `npm run test` - Vitest (must pass before every commit)
- `npm run e2e` - Playwright: boots the game, runs a scripted drive, saves screenshots to `artifacts/`
- `npm run check` - typecheck + lint + test
- `npm run build` - production build
- `npm run assets` - optimise `assets-src/` into `public/assets/` (added in R1)
- `npm run perf` - performance run on the real map in visible Chrome, pinned to one GPU (`-- --gpu amd|rtx --quality low|medium`). Opens a window: ask the user first.
- `npm run world:update` - download the Saskatoon box from OpenStreetMap again and rebuild `src/world/saskatoon.json` (R8). `npm run world:osm` rebuilds without downloading; `npm run world:picture` draws it. `npm run world:lanes` draws its lane graph and people network and prints the checks. `npm run world:surface` draws its road surface plan and prints the curb-clearance list.

## Architecture rules
1. `src/sim/` is pure TypeScript: no Three.js, no DOM, no `Math.random`, no wall-clock time. Fixed 60 Hz step, seeded RNG. It must run in Node so every rule is unit-testable and every drive is replayable from (seed + input log).
2. `src/rules/` holds rule packs as data: `{ id, label, points, autoFail, province }`. Detectors are functions that emit rule ids. Adding a province must be a new data file, not new control flow. Point values for Saskatchewan are PLACEHOLDERS until `docs/STATUS.md` says the SGI sheet is confirmed.
3. `src/world/` holds map data (road graph, lanes, signs, zones) as JSON. Rendering and rules both read the same data. Nothing about a specific intersection is hard-coded in code.
4. `src/render/` reads sim state and draws it. It never changes sim state.
5. `src/ui/` is the HUD, menus and score sheet (plain DOM/CSS over the canvas).
6. Units: metres, seconds, radians internally; km/h only for display. x = east, z = south, heading 0 = north, positive = clockwise.

## How to verify your own work
- Logic change: add or update a Vitest case first, including a scripted drive that should pass and one that should fail.
- Visual change: run `npm run e2e`, then OPEN AND LOOK AT the screenshots in `artifacts/` before saying it is done. Describe what you see. If it looks wrong, fix it.
- Every visual change ends with before/after screenshots in `docs/shots/` (see "Screenshots" below) that you have opened, looked at and critiqued against the quality bar in `docs/SPEC.md`. Say plainly what still falls short. "It renders" is not a critique.
- Feel change (steering, braking, camera): you cannot judge this. State what you changed and the numbers, and ask the user to drive it.
- Sound: you cannot judge this either. State what plays when, and tell the user what to listen for.
- Performance: measure, do not estimate. Headless Chromium frame rates mean nothing; the user reads the real numbers from the F1 panel on the reference machine.

## Browsers (user, 2026-12-04)
- Never launch the user's installed Chrome or Brave with the user's own profile (logins, cookies, history). Only fresh temporary profiles (Playwright's default `launch()`, never `launchPersistentContext` or `--user-data-dir` pointing at a real profile), deleted afterwards.
- Ask before launching visible (headed) browser windows: say how many runs and roughly how long. Headless runs (`npm run e2e`, screenshots) need no ask.
- Frame-rate numbers on the user's hardware come from the user: they run the F1 benchmark and paste it, unless they ask Claude to measure.

## Screenshots
- Five fixed camera bookmarks, defined in one place in code and used by `npm run e2e`.
- Before starting a visual change, save the current state as `docs/shots/<milestone>/<bookmark>-before.png`. When done, save `<bookmark>-after.png` from the same bookmark, seed and preset.
- `docs/shots/` is committed. `artifacts/` is scratch output and stays git-ignored.

## Performance budget
Reference machine: Windows laptop, 16 GB RAM, NVIDIA RTX 3050 Ti (4 GB) and a built-in AMD Radeon (Ryzen APU). Low must hold 60 fps on the AMD chip, Medium 60 fps on the RTX.

| Preset | Target hardware | Target | Features |
| --- | --- | --- | --- |
| Low (main target) | the laptop's built-in AMD Radeon (Ryzen APU) | 60 fps | single shadow map or blob shadows, no post-processing, rear-view mirror only, 512 px textures |
| Medium (main target) | RTX 3050 Ti, 1080p | 60 fps | 2 shadow cascades, 1K textures, mirrors at half rate |
| High (optional, not a target) | stronger dedicated GPU | best effort | cascaded shadows, ambient occlusion, bloom, 3 mirrors, 2K textures, full traffic |

Decision (user, 2026-12-04): Low and Medium are the main targets; High stays as an option but is not a target.
The game picks its first preset from the GPU its own WebGL context reports: integrated starts on Low, discrete on Medium.

- First load under 60 MB on High, under 25 MB on Low.
- Draw calls under 300 on High: instance repeated objects and merge static geometry.
- Every expensive feature (shadows, each post-processing pass, mirrors) must be switchable and tied to the preset.
- All renderer code stays behind `src/render/`, so a later move to WebGPURenderer is contained.
- Every tunable number goes in `src/config/tuning.ts` so it appears in the F1 panel.

## Assets and legal
- CC0 or CC BY assets only. Never NonCommercial, NoDerivatives, "editorial use" or unclear licences. Check the licence on the asset's own page, not the site's general terms.
- One exception (user, 2026-12-07): OpenStreetMap map data, which is under the Open Database License (ODbL). ODbL is allowed for OpenStreetMap map data only, never for models, textures, sounds or anything else.
  - The world data generated from it (`src/world/saskatoon.json`) is offered under the ODbL; `src/world/SASKATOON-README.md` says so.
  - Credit "© OpenStreetMap contributors", linked to openstreetmap.org/copyright, in the menu, the credits and that README.
  - Hand corrections go in `src/world/saskatoon-overrides.json`, never into the generated file.
- Record every asset in `ASSETS.md` before it is committed: name, author, source URL, licence, what it is used for, and what was changed. CC BY assets also need a credit line in the in-game credits.
- Free sources, in order of preference:
  - Poly Haven (CC0): HDRI skies, PBR textures, some props and plants.
  - ambientCG (CC0): PBR materials for asphalt, concrete, siding, roofing, grass.
  - Kenney and Quaternius (CC0): low-poly props, people, traffic cars. Stylised, so background detail only.
  - Sketchfab downloadable models: CC0 or CC BY only.
  - Freesound: CC0 only.
- No real car brands, badges or logos. Generic or debadged models only.
- The user downloads anything that needs a login. Give them the exact page, the file and resolution to pick, and the folder to put it in.

### Asset pipeline
- `assets-src/` holds original downloads exactly as they came. It is git-ignored and never shipped; `ASSETS.md` records where each file came from so it can be fetched again.
- `npm run assets` optimises everything in `assets-src/` into `public/assets/`: models to glTF binary with Draco or Meshopt compression, textures to KTX2 at the sizes each quality preset needs, HDRIs to a compact HDR format.
- `public/assets/` is committed and is the only place the game loads assets from. Never hand-edit files there; change the source or the script and re-run.
- Loading goes through one loader module in `src/render/` with a progress screen. No asset is fetched from a third-party server at run time.

### Paid-asset rule
1. Try at least three free options and record why each failed in `docs/BLOCKERS.md`, with screenshots where relevant.
2. Propose the single cheapest purchase that removes the blocker, with price, licence and link.
3. Do nothing further on it until the user approves. Never buy, and never build on the assumption of a purchase.
- Map data comes from OpenStreetMap (credit "Map data © OpenStreetMap contributors" in the menu and credits). Never trace or copy from Google Maps or Street View.
- Do not copy text, diagrams or questions from the SGI handbook or other prep sites. Do not use SGI logos. The app must state it is independent and not affiliated with SGI.

## Working agreement
- One milestone at a time (see `docs/SPEC.md`). Do not build ahead.
- Branch per milestone, small commits, update `docs/STATUS.md` at the end of each session: what was done, what is broken, what the user needs to test.
- Each milestone ends with before/after screenshots in `docs/shots/`, the frame rate the user measured on High, and a list for the user to judge.
- Anything that stops progress and needs a decision or a purchase goes in `docs/BLOCKERS.md`.
- When the user gives playtest feedback, restate it as a concrete change with numbers before editing.
- `reference/` is the throwaway Phase 0 prototype. Port its rule logic and test drives; do not reuse its rendering.
