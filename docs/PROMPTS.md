# Claude Code prompts

Paste one at a time. Review the result and drive the build before moving on.

## 0. First session: scaffold
```
Read CLAUDE.md and docs/SPEC.md. Do milestone M0 only.
Before writing code, show me the folder structure and the list of npm packages you plan to add, and wait for my OK.
Port the rule logic from reference/sim.js into typed modules under src/sim and src/rules, and port the three scripted
drivers from reference/sim.test-drives.js into Vitest with the expected results listed in the spec.
Set up Playwright so `npm run e2e` boots the game, takes a screenshot into artifacts/, and fails on any console error.
Look at the screenshot yourself and tell me what it shows. Create docs/STATUS.md and finish by updating it.
```

## 1. Driving feel
```
Read CLAUDE.md, docs/SPEC.md and docs/STATUS.md. Do milestone M1 only.
Start by proposing the vehicle model (equations and the tunable parameters with starting values) and the input mapping
for keyboard, mouse and gamepad. Wait for my OK. Put every tunable in one config file and add a debug panel (toggle with F1)
that lets me change them live and copy the values out. Add Vitest cases for 0 to 50 km/h time, 50 to 0 braking distance and
turning radius at 10 and 30 km/h, with targets for a typical compact car. Then build the cockpit, mirrors, free look and audio.
List what I need to drive and judge.
```

## 2. World look
```
Read CLAUDE.md, docs/SPEC.md and docs/STATUS.md. Do milestone M2 only.
First find CC0 asset kits that fit a Canadian prairie residential street and show me the options with licences before
downloading anything. Build the road mesh generator from world JSON. Add five fixed camera bookmarks and make `npm run e2e`
screenshot each one. After every visual change, look at the screenshots and critique them against the quality bar in the spec
before telling me it is done.
```

## Iteration prompt (use after every playtest)
```
Playtest notes from me:
- <what felt or looked wrong, in plain words>
For each note: restate it as a specific change with numbers, say which file or config value it touches, then make the change.
Re-run npm run check and npm run e2e, look at the screenshots, and update docs/STATUS.md.
```

## Planning hand-off (bring this back to the planning chat)
```
Summarise docs/STATUS.md for a planning discussion: what works, what is weak, the three biggest risks, and any decision
you need from me. Keep it under 300 words.
```
