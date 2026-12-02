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
- Feel change (steering, braking, camera): you cannot judge this. State what you changed and the numbers, and ask the user to drive it.
- Performance budget: 60 fps on a mid-range laptop integrated GPU, first load under 15 MB.

## Assets and legal
- CC0 or permissively licensed assets only. Record every asset in `ASSETS.md` with source URL and licence.
- Map data comes from OpenStreetMap (credit "Map data from OpenStreetMap" in the menu and credits). Never trace or copy from Google Maps or Street View.
- Do not copy text, diagrams or questions from the SGI handbook or other prep sites. Do not use SGI logos. The app must state it is independent and not affiliated with SGI.

## Working agreement
- One milestone at a time (see `docs/SPEC.md`). Do not build ahead.
- Branch per milestone, small commits, update `docs/STATUS.md` at the end of each session: what was done, what is broken, what the user needs to test.
- When the user gives playtest feedback, restate it as a concrete change with numbers before editing.
- `reference/` is the throwaway Phase 0 prototype. Port its rule logic and test drives; do not reuse its rendering.
