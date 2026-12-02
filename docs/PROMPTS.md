# Claude Code prompts v2

Paste one at a time. Drive the build and look at docs/shots/ before moving on.

## 0. Adopt the new plan
```
I have replaced docs/SPEC.md and docs/PROMPTS.md with version 2. Read both, plus CLAUDE.md and docs/STATUS.md.
Decision: we stay on Three.js and push visual quality as far as it goes with free assets. The old M1 stages B to D are
replaced by milestones R1 to R4 in the new spec. Keep everything from M0 and M1 stage A.
Do this now, and nothing else:
1. Update CLAUDE.md: add the performance budget, the free asset sources and licence rules, the paid-asset rule, the
   assets-src/ to public/assets pipeline, and the rule that every visual change ends with before/after screenshots in
   docs/shots/ that you have looked at and critiqued against the quality bar.
2. Update docs/STATUS.md to reflect the new milestone list. Create docs/BLOCKERS.md (empty template) and ASSETS.md if missing.
3. Commit on the current branch, merge to master, and create branch r1-rendering.
Then show me your plan for R1 and wait for my OK.
```

## 1. R1 Rendering foundation
```
Do milestone R1 from docs/SPEC.md only.
Before coding, check the current Three.js documentation for the versions installed: tone mapping, environment maps,
cascaded shadow maps, the post-processing passes, KTX2 and Draco/Meshopt loading. Tell me which HDRI and which
post-processing passes you propose, and the expected frame cost of each on an RTX 3050 Ti at 1080p. Wait for my OK.
If an asset needs a login to download, give me the exact page, the file and resolution to pick, and the folder to put it in.
Add a quality menu (low / medium / high) and show the frame rate for each in the F1 panel.
Finish with before/after screenshots at the five camera bookmarks, your own critique of them, and what I should judge.
```

## 2. R2 The car
```
Do milestone R2 from docs/SPEC.md only.
Start by shortlisting up to five free car models with interiors (CC0 or CC BY, generic or debadged, under about 150k
triangles). For each: link, licence as shown on its page, triangle count, whether wheels, steering wheel and gauge
needles are separate parts, and what would need fixing. Evaluate "Kiri '86 - Low poly model" on Sketchfab first.
Recommend one and wait for me to download it.
Then build the car in stages, stopping after each: (a) exterior with paint, glass, wheels that spin and steer;
(b) interior with eye point, steering wheel and working gauges; (c) lights; (d) mirrors.
If no free model gives an acceptable cockpit, follow the paid-asset rule: document it in docs/BLOCKERS.md and propose
the cheapest fix. Do not buy or assume a purchase.
```

## 3. R3 Views
```
Do milestone R3 from docs/SPEC.md only. Propose the camera list with position, field of view and follow behaviour for
each, and the key mapping. Wait for my OK. Put every camera value in the tuning config so I can adjust it in the F1 panel.
Rewire the shoulder-check and mirror-check detection to use where the cockpit camera points.
```

## 4. R4 Sound
```
Do milestone R4 from docs/SPEC.md only. First find CC0 recordings for a small four-cylinder engine at several rpm,
tyre roll, indicator tick, horn and street ambience. List them with links and licences and tell me which to download.
Build the engine sound from crossfaded loops driven by rpm and throttle. Add volume controls. Tell me what to listen for.
```

## Iteration prompt (after every playtest)
```
Playtest notes:
- <what looked, sounded or felt wrong, in plain words>
For each note: restate it as a specific change, name the file or tuning value, then make it. Re-run npm run check and
npm run e2e, look at the new screenshots, compare with the previous ones, and update docs/STATUS.md.
```

## Planning hand-off (bring the answer back to the planning chat)
```
Summarise docs/STATUS.md and docs/BLOCKERS.md for a planning discussion: what works, what looks weakest in the latest
screenshots, measured frame rates per preset, any paid-asset proposals, and decisions you need from me. Under 300 words.
```
