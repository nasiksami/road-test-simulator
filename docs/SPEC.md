# Spec v2: maximum quality from the browser stack

Decision (2026-12-02): stay on Three.js + TypeScript in the browser. No engine switch for now.
Goal: get as close to the original City Car Driving (2016) as this stack allows, using free assets.
Paid assets only at a documented blocker (see "Paid-asset rule").

Reference machine: Windows laptop, 16 GB RAM, NVIDIA RTX 3050 Ti (4 GB) and a built-in AMD Radeon (Ryzen APU). Low must hold 60 fps on the AMD chip, Medium 60 fps on the RTX.

## What is already done and stays
- M0 scaffold: Vite, TypeScript, Vitest, Playwright, rule logic and score sheet. Tests: careful driver scores 0 and passes,
  rolling-stop driver never passes, flat-out driver gets an automatic fail.
- M1 stage A: dynamic vehicle model, eased keyboard / mouse / gamepad input, F1 tuning panel.
- Architecture rules in CLAUDE.md (pure sim, rules as data, world as data, render reads only).

## Why the current build looks bad
Flat colours, no textures, no shadows, no reflections, box geometry, no car model, no sound.
None of that is a Three.js limit. It is missing assets and an unconfigured renderer. The milestones below fix those in the
order that changes the screenshot most.

## Quality bar
A screenshot from the driver's seat should show: a modelled dashboard and steering wheel, mirrors that reflect the road,
a textured road with worn lane paint, curbs and sidewalks, houses and trees with shadows, a real sky, and other cars that
look like cars. With sound on, you should hear the engine respond to the throttle.

Honest ceiling: a good-looking indie browser simulator. Roads, lighting, the car and its cockpit can get close to City Car
Driving 2016. City size, animation polish and damage modelling will not.

## Performance budget
| Preset | Target hardware | Target | Features |
| --- | --- | --- | --- |
| Low (main target) | the laptop's built-in AMD Radeon (Ryzen APU) | 60 fps | single shadow map or blob shadows, no post-processing, rear-view mirror only, 512 px textures |
| Medium (main target) | RTX 3050 Ti, 1080p | 60 fps | 2 shadow cascades, 1K textures, mirrors at half rate |
| High (optional, not a target) | stronger dedicated GPU | best effort | cascaded shadows, ambient occlusion, bloom, 3 mirrors, 2K textures, full traffic |

Decision (user, 2026-12-04): Low and Medium are the main targets; High stays as an option but is not a target.
The game picks its first preset from the GPU its own WebGL context reports: integrated starts on Low, discrete on Medium.
First load under 60 MB on High, under 25 MB on Low. Draw calls under 300 on High (instancing, merged static geometry).

## Free asset sources (check each licence on the asset's own page and record it in ASSETS.md)
- Poly Haven (CC0): HDRI skies, PBR textures, some props and plants.
- ambientCG (CC0): PBR materials for asphalt, concrete, siding, roofing, grass.
- Kenney and Quaternius (CC0): low-poly props, people, traffic cars. Stylised, so use for background detail.
- Sketchfab downloadable models (CC0 or CC BY only; never NonCommercial or NoDerivatives). Candidate player car to
  evaluate first: "Kiri '86 - Low poly model" by Daniel Zhabotinsky, a generic compact sedan with a textured interior,
  about 20k triangles. Confirm its licence before use.
- Freesound (CC0 only) for engine, tyre, indicator, horn and ambience recordings.
- Avoid real car brands, badges and logos. Generic or debadged models only.
The user downloads assets that need a login. Claude Code optimises them (glTF, Draco or Meshopt, KTX2 textures) and wires
them in.

## Paid-asset rule
1. Try at least three free options and record why each failed in docs/BLOCKERS.md (with screenshots where relevant).
2. Propose the single cheapest purchase that removes the blocker, with price, licence and link.
3. Do nothing further on it until the user approves.
Most likely first blocker: a car with a good interior.

## Milestones
Each ends with before/after screenshots in docs/shots/, a frame-rate reading on High, and a list for the user to judge.

### R1 Rendering foundation
- Renderer: stay on WebGLRenderer for now (most stable shadows and post-processing). Keep all renderer code behind
  src/render so a later move to WebGPURenderer is contained. Re-evaluate after R5.
- Physically based pipeline: sRGB output, ACES filmic tone mapping, exposure control.
- HDRI sky from Poly Haven for background, ambient light and reflections (prefiltered environment map).
- Sun as a directional light matched to the HDRI, with cascaded shadow maps.
- Post-processing: ambient occlusion, subtle bloom, anti-aliasing. Each can be switched off.
- Quality presets (low / medium / high) in the menu, with auto-detect on first run.
- Asset pipeline: glTF loader with Draco/Meshopt and KTX2, a loading screen with progress, and a script that optimises
  any model dropped into assets-src/.
- Five fixed camera bookmarks for e2e screenshots.
Done when: the existing box scene, relit, already looks clearly better, and High holds 60 fps.

### R2 The car
- Player car from a real model: body with clear-coat paint, glass, lights, separate wheels.
- Wheels spin with speed, front wheels steer, body pitches and rolls on visual suspension.
- Interior: dashboard, steering wheel that turns with input, working speedometer and tachometer needles,
  indicator lamps, gear display. Driver's eye point at the correct seat position.
- Exterior lights: brake lights, reverse lights, blinking indicators, headlights.
- Three mirrors rendered to texture, with resolution and update rate tied to the quality preset.
Done when: sitting in the cockpit looks like sitting in a car, and the chase view shows a car that reads as real.

### R3 Views
- Cockpit (default), hood, bumper, near chase, far chase, top-down, and a free orbit camera for the pause screen.
- One key cycles views; number keys jump straight to one. Look-back key in every view.
- Chase cameras follow on a damped spring with slight speed-based pull-back, like racing games.
- Mouse look in the cockpit, with shoulder and mirror checks detected from where the camera points.
Done when: every view is usable for driving and the shoulder check works from head movement alone.

### R4 Sound
Decision (user, 2026-12-08): the engine is synthesized in Web Audio from the sim's rpm, throttle and load, not played
from recorded loops; recordings only where they sound better and are CC0 or CC BY. Music in menus and on the score
screen only. Volume sliders for master, engine, effects and music. The three lines below are the original plan.
- Engine: recorded loops crossfaded by rpm and load. Fall back to synthesis only if no usable CC0 recordings exist.
- Tyre roll and scrub, wind by speed, brake squeal, indicator tick, horn, gear clunk.
- Positional audio for other cars. Quiet street ambience. Master volume and mute.
Done when: the user can judge speed by ear.

### R5 The street
- Road mesh generator from world JSON: PBR asphalt with wear, painted centre lines, stop lines and crosswalks as decals,
  curbs, sidewalks, driveways, boulevards with grass.
- Houses: free models where good ones exist; otherwise procedural houses with real siding, roof, window and door
  textures, varied per lot. Garages, fences, mailboxes.
- Trees and shrubs, street lights, power poles, hydrants, parked cars, garbage bins.
- Canadian-style regulatory and warning signs as accurate textures on proper posts.
- Instancing and level-of-detail so the whole neighbourhood stays inside the draw-call budget.
Done when: the five bookmark screenshots read as a Canadian prairie residential street.

### R6 Life
- Traffic cars from several free models, with working lights and indicators.
- Animated pedestrians (walk, wait, cross).
- Traffic lights with phases.
- Lane-graph AI as in the earlier plan (follow lanes, obey signs, yield, keep distance).

### R7 Atmosphere
- Time of day (HDRI swap plus sun angle), night with headlights and street lights, rain with wet-road reflections and
  wipers, snow cover. Grip changes with conditions.

### Then, as previously planned
Rules and score sheet v2 with replay, the Saskatoon slice from OpenStreetMap, and parking.

## The user's part (a few hours a week)
- Download assets that need an account, from shortlists Claude Code prepares.
- Judge looks and feel after each milestone; Claude Code cannot judge feel.
- Occasional guided clean-up in Blender (free) when a model needs parts separated.
