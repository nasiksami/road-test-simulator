# Status

Last updated: 2026-12-02 (M0 closed)

## Current milestone
**M0 Scaffold: done.** The user confirmed on 2026-12-02 that it works on their machine. `m0-scaffold` is merged into `master`.

**Next: M1 Driving feel**, on branch `m1-driving-feel`. Not started. Wait for the user's go-ahead (prompt 1 in
`docs/PROMPTS.md`) before writing M1 code.

## SGI score sheet
**NOT CONFIRMED.** Every point value and the pass threshold (9) in `src/rules/packs/saskatchewan.ts` are placeholders
carried over from the Phase 0 prototype. The pack is flagged `placeholder: true` and a test guards the flag.

## What was done in M0
- Vite + TypeScript (strict) + Three.js project. Scripts: `dev`, `build`, `test`, `e2e`, `check`, plus `typecheck`, `lint`, `preview`.
- `src/sim/`: typed port of `reference/sim.js` (seeded RNG, vehicle, cross traffic, pedestrian, step loop, examiner hint id).
  Pure TypeScript; ESLint rejects Three.js, DOM globals, `Date` and `Math.random` in `src/sim` and `src/rules`.
- `src/rules/`: Saskatchewan rule pack as data (`{ id, label, points, autoFail, province }`), eight detectors that emit
  rule ids, and scoring that looks the ids up in the pack.
- `src/world/phase0-intersection.json`: the prototype's road dimensions, stop line, crosswalk, school zone, pull-over box,
  signs and route sections as data, read by the sim, the rules and the renderer.
- `src/render/` and `src/ui/`: the old scene, HUD, menu and score sheet rendered from the new code. System fonts.
- Vitest, 54 tests: the three scripted drivers on seeds 1 to 6, exact parity with the reference output for all 18 runs
  (time, outcome, points, final position, every event), determinism and replay from seed + input log, rule pack shape,
  scoring, pull-out and off-road cases.
- Playwright: `npm run e2e` builds, serves the production build, drives with real key presses, writes five screenshots
  to `artifacts/`, and fails on any console error, uncaught exception or failed request.
- `.github/workflows/deploy.yml`: check, build, e2e, then GitHub Pages deploy.
- `docs/SPEC.md`: M0 line corrected. The rolling-stop driver "never passes"; it does not always fail on points.

## Verified
- `npm run check`: green (typecheck, lint, 54 tests).
- `npm run e2e`: green. Screenshots opened and inspected:
  - `01-menu`: start card over the 3D street; shows the placeholder and "not affiliated with SGI" notes.
  - `02-shoulder-check-left`: camera swung left, houses and trees across the road, left signal lit, "Checking left shoulder" tag.
  - `03-cockpit-driving`: 33 km/h, road with yellow centre line, sidewalks, MAXIMUM 50 sign, 0 demerits.
  - `04-chase-camera`: box car in the right lane, stop sign visible in the distance.
  - `05-score-sheet`: "Incomplete", 0 of 9, "No errors recorded."
- Golden values: `node reference/sim.test-drives.js` matched the numbers the user supplied before porting.
- Production build: about 557 KB before gzip (budget: 15 MB).

## What is broken or unfinished
- **M0 work is not on GitHub yet.** Remote: https://github.com/nasiksami/road-test-simulator (private). Only the
  starter-kit commit has been pushed. Pushing anything that contains `.github/workflows/deploy.yml` is rejected until
  the GitHub sign-in is given the `workflow` scope (`gh auth refresh -h github.com -s workflow`).
- **Node and `gh` are not on PATH in already-open terminals.** Node 26.14.0 and GitHub CLI were installed with winget
  during this session. Restart VS Code (or the terminal) before running `npm` or `gh` commands.
- **GitHub Pages workflow is untested.** It only deploys from `master`/`main`, and Pages on a private repository needs a
  paid GitHub plan. Pages source must be set to "GitHub Actions" in the repo settings.
- **Frame rate not measured.** The 60 fps budget on integrated graphics has not been checked on real hardware
  (the e2e run uses headless Chromium, which says nothing about it).
- **Single hard-coded layout.** World dimensions are data, but the sim and detectors still assume one four-way
  intersection with the player driving north. Tuning constants tied to that layout (spawn distances, off-route limits)
  are named constants in code. A general road graph is M3/M5.
- **Signal presses are not in the input log.** Replay from seed + input log is exact for steering, pedals and head
  checks; signal and gear presses are separate calls. To be folded into the input record with the M4 replay work.
- Colours are slightly brighter than the prototype in places (the cream car body and sidewalks are close to white).
  Lighting is redone in M2, so this was left alone.
- Scenery layout (houses, trees) differs in detail from the prototype: same generator idea, different random sequence.
- Vite warns that the JS chunk is over 500 kB (Three.js). Harmless for now.

## What the user needs to test
Nothing outstanding for M0. The user ran `npm run check`, `npm run dev` and `npm run e2e` and confirmed M0 works.
Still worth reporting if noticed: any stutter while driving (frame rate has not been measured).

## Open inputs needed from the user
- A real SGI Class 5 score sheet (error categories, point values, automatic fails).
- Which Saskatoon area to model.
- Whether to make the repository public (or use a paid plan) so the Pages deploy can be tested.
