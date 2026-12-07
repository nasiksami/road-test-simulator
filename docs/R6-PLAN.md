# R6 Life: plan (2026-12-04, approved)

**Paused after stage (c2) (user, 2026-12-07).** Stages (a0) to (c2) are built, accepted up to (c1), and merged into
master. R8, the Saskatoon slice from OpenStreetMap, comes next. Stages (c3) pedestrians in the sim, (d) animated
people follow R8 and are built on the real map, not on the grid from (a0). **Stage (e) traffic lights moved into R8
(user, 2026-12-07): downtown needs signals. See `docs/R8-PLAN.md` section 6 and stage (f).** Where this plan
names grid streets or intersections for those stages, read it as "the matching place on the real map"; the plan for
them will be revisited when R6 resumes.

Branch `r6-life`. Each stage ends with a stop, five bookmark shots before and after in `docs/shots/r6<stage>/`,
draw calls and triangles per bookmark, and a list for the user to judge.

## Three things to settle first

1. **Budgets.** The R5 benchmark was never pasted, so there are no measured frame times to plan against. Until it
   arrives I use the CLAUDE.md budget (under 300 draw calls on High, 60 fps on the RTX 3050 Ti) and the counts
   measured at the end of R5 as the baseline: High 181 / 164 / 179 / 133 / 129 calls and 2.47 / 1.70 / 1.48 / 1.23 /
   1.47 M triangles at bookmarks 1 to 5. Running the F1 benchmark on the live site before stage (b) would give R6
   a real frame-time budget.
2. **The world has one intersection.** The world file describes a single intersection at the origin, and the road
   mesh, lots, trees, parking, furniture and rules all assume it. Stage (e) needs a signalised intersection and
   stage (c) needs an all-way stop. Neither fits without changing that, so I add a stage (a0) for it (below).
3. **Which intersection is which.** My proposal, all set in the world file:
   - **WILLOW AVE at PRAIRIE ST (existing, origin):** unchanged two-way stop. The road test route and its scoring
     stay as they are.
   - **WILLOW AVE at a new street about 220 m north:** an all-way stop. A Saskatoon block of about 200 to 250 m is
     typical. This is the first intersection past the school zone and the pull-over zone.
   - **WILLOW AVE at a second new street about 440 m north:** traffic lights, added in stage (e). Its road and lots
     are built in (a0) with a temporary all-way stop.

   The route still ends at the pull-over zone. Extending it through the new intersections belongs to "Rules and
   score sheet v2". Until then the new intersections can be driven in free drive, and the AI uses them from day one.

## Stages

### (a0) The world grows to a grid
- The world file becomes a list of streets and intersections. Each intersection has a control: `twoWayStop`,
  `allWayStop` or `signal`, with the stop and through approaches, crosswalks and which crosswalks are marked.
  `stopLineZ`, `crosswalk` and the stop signs move into the intersection record.
- The road mesh, curbs and corner ramps, lots, back lanes, trees, parking, furniture and signs are generated per
  intersection from that data. Nothing about one intersection is written in code.
- The rules read the intersection they are at, so the existing route scores exactly as before.
- Tests:
  - every existing rule test and scripted drive still passes, with unchanged results;
  - placement tests (parking setbacks, furniture clearances, sight lines) run at every intersection;
  - the bylaw setback test covers the all-way stop's four marked or unmarked crossings.
- Shots: bookmarks 1 to 5 should look the same, because the origin intersection must not change. A new extra shot
  looks down WILLOW AVE across the new cross streets.
- Risk: this is the biggest refactor since R5 (a). Lot and tree layouts north of about 200 m will be regenerated, so
  houses there move.

### (a) Lane graph
- Built in `src/world/laneGraph.ts`, pure TypeScript generated from the world file, in metres:
  - **Lanes:** a polyline per travel lane on both streets, the new streets, and the back lanes (two-way,
    unmarked: one shared centre path, AI passes only when clear).
  - **Turning paths** through every intersection: left, right and straight from every approach, as curves fitted to
    the corner radius, with the conflict points where paths cross.
  - **Driveway and parking stubs:** from each driveway and garage to the lane, and in and out of each parking space.
  - **Stop lines and holds** at each node: stop sign, signal stop line, yield, crosswalk.
  - **Speed** for each piece: the limit, the school zone (30 km/h, by hours), and a curve speed for turns.
  - **Pedestrian graph:** sidewalks, corner waiting spots, crosswalks and driveway crossings, with their conflict
    points against the lane graph.
- F1 panel, "Lane graph" toggle: coloured lines over the road (lanes white, turns yellow, stubs grey, pedestrian
  paths cyan, conflicts red dots, holds as bars). One line mesh, debug only, off by default.
- Tests: every lane is connected (no dead ends except driveways), turning paths stay inside the curbs, every stop
  line lies on the sign's approach, and conflict points are found for every crossing pair.

### (b) Traffic cars: models and looks
- The Kiri '86 and the station wagon from `models/parked.glb`, in the eight paint colours, rebuilt with **separate
  wheels** (four wheel instances per car) and **lamp regions** marked in `_mat`: tail, brake, indicator left and
  right, reverse, head.
- **Candidates for more models** (the plan names them; exact pages, files and folders come at the stage, after I
  check each licence on its own page):
  - A pickup truck is the most useful addition for Saskatchewan.
  - Sketchfab CC0 or CC BY generic models.
  - Quaternius and Kenney car packs (CC0) are stylised, so for background only.
  - I try three free options before saying a model cannot be had for free.
- **One BatchedMesh for all traffic**, bodies and wheels together, so traffic costs one call per pass: main view,
  shadow cascades, mirrors. That comes to about 7 calls on High with all mirrors.
- Lamp states (brake, left or right indicator at 1.5 Hz, reverse) come from a small per-car texture the shader reads
  by instance id. Wheels spin and steer. The body pitches under braking and rolls in turns, read from the sim's
  acceleration. Three detail levels, as for the parked cars.
- The box cars and peg pedestrian are deleted.
- Expected cost at 20 cars: 1 BatchedMesh, about 7 to 8 calls on High; 0.1 to 0.3 M triangles plus the same again in
  shadows, depending on how many cars are close.

### (c) Traffic AI: I recommend splitting it in three
Yes, (c) should be split. It mixes a driving core, intersection etiquette, and behaviour around people. A bug in
one hides behind the others, and the soak test only helps if each layer is green before the next goes on.

**(c1) Driving core**
- Cars are spawned and despawned at the world's edges and back-lane ends from data (density by difficulty).
- They follow lane-graph paths at the limit, with a small per-driver speed offset, and slow for the school zone and
  for turns.
- Following distance: a car-following model (IDM-style) with a 2-second gap at speed and 2 m when stopped. Each
  driver's reaction time is seeded.
- Stop signs: decelerate smoothly, stop with the front bumper at or behind the line, wait at least 1 s, then creep
  and go when the gap is clear.
- Two-way stop gap acceptance: a car on a stop approach waits for a gap in through traffic, both directions for a
  left turn.
- Turn signals: on 30 m before the turn or at the stop line, off after the turn.
- Everything runs in `src/sim`, at 60 Hz, seeded, with no Three.js, so every drive replays.
- **Soak harness:** a Node test runs 10 simulated minutes (36,000 steps) with no player, at each difficulty and
  several seeds. It fails on:
  - any AI-AI overlap;
  - any car stopped for more than 30 s when it isn't held by a light or a car ahead that is moving;
  - any car leaving its path;
  - any NaN.

**(c2) Intersection etiquette and the player**
- **All-way stop:** first to stop goes first. When two cars stop together, the one on the right goes first. Two
  cars facing each other can go together unless one turns left across the other. Deadlock breaker: after a
  seeded wait the car on the right goes.
- **Yielding to the player** when the player has the right of way, using the same right-of-way judgement the rules
  use, so the AI and the examiner never disagree. The collision rules keep working unchanged (the `brakedForPlayer`
  report stays).
- **When the player takes a right of way they don't have** (decided by the user, 2026-12-07):
  1. **The AI never causes a collision.** Avoiding contact always wins over every rule below.
     A car does not brake for a player closing on it from behind: that would only bring the contact on. Keeping
     clear of the car ahead is the follower's job (found while taking the (c2) shots).
  2. **A car still on its approach** (not yet at or over its line) brakes hard, up to the grip limit. The player gets
     the yield fault.
  3. **A car already in the intersection keeps clearing it.** It does not stop politely or reverse. It brakes only at
     the last moment if the player physically blocks its path. The player still gets the yield fault.
- **Gap acceptance** (from the (c1) review): about 4 to 6 s gaps for crossing or turning, varied per driver from the
  seeded random stream. A 15 s wait at a two-way stop is too long. Still never a crash.
- **Parking moves:** sometimes a parked car signals and pulls out when there is a gap, or a car pulls into a free
  space. The parked list becomes live sim state, still solid.
- **Difficulty:** Easy, Normal and Busy set the density and the mistake rate. Mistakes are small and never cause a
  crash:
  - a late signal or none;
  - 5 to 8 km/h over the limit;
  - a slow rolling stop;
  - stopping a little past the line;
  - a hesitant start at an all-way stop.
- The soak test runs at every difficulty, with mistakes on, plus scripted player drives through every intersection.
- **Tests the user asked for:** each of the three rules above; gap acceptance never causes a crash over many seeds;
  the careful driver still scores 0 on every seed.
- **Follow-ups from the (c1) review, done in this stage:**
  - traffic indicators clearly visible at 30 m in daylight, front ones included (a brighter flash or a larger lit
    area);
  - more turning, and queues of 2 to 4 at a stop line common, within the Low and Medium counts (or by spawning more
    around the player's route);
  - bookmark 3 moved to a moment with cross traffic in view;
  - the AI overlay's planned paths drawn as ribbons, like the people's paths.
- **Stop with screenshots:** a hard stop when the player pulls out, a car clearing the box, a queue, indicators at
  30 m.

**(c3) Pedestrians in the sim and yielding to them** (after R8, on the real map)
- Pedestrians move into the sim before they get bodies:
  - they walk the pedestrian graph from (a), wait at corners, and cross at crosswalks, marked or unmarked;
  - they don't step out in front of a car that can't stop.
- AI cars yield to anyone in or entering their crosswalk, and wait for them to clear the car's half of the road.
- Player hit-testing stays as it is now.
- Rendered as simple pegs in this stage. Stage (d) gives them models and animation, so the AI behaviour can be judged
  without waiting for art.
- The soak test gains: no pedestrian struck by the AI, and no pedestrian waiting more than 60 s.

### (d) Pedestrians: models and animation (after R8, on the real map)
- **Candidates:** Quaternius animated character packs (CC0), Kenney animated characters (CC0, stylised); for
  dogs, a CC0 animated dog.
  - Mixamo is **not** allowed: its licence is neither CC0 nor CC BY.
  - Exact pages, files and folders come at the stage.
- **Instanced animation:** walk, idle, jog and wait animations are baked at build time into a vertex-animation
  texture, so all pedestrians draw as one InstancedMesh. That's one call per pass instead of one per person (skinned
  meshes cannot be batched).
- Joggers and dog walkers are pedestrian types with their own speeds. The dog follows on a leash line.
- Expected cost: about 5 to 7 calls on High; 30 people at about 3,000 triangles near and 500 far.

### (e) Traffic lights (moved into R8, 2026-12-07)
**This stage is now part of R8** (`docs/R8-PLAN.md`, section 6, R8 stage (f)). The design below stands and R8 adds
to it: timing per intersection, AI obeying signals, protected and permissive left turns, and player scoring.
- A procedurally built Canadian vertical signal head (red over amber over green) with a backboard, on a pole with a
  mast arm, plus pedestrian heads with walk, don't walk and a countdown. No download needed. Saskatoon's details
  (backboard border, pole style) are checked from public city documents, not from Street View.
- **Phases from the world file:**
  - fixed time, with green, amber and all-red per approach;
  - a pedestrian walk and countdown per crosswalk;
  - left turns permissive, yielding on green.
- The sim runs the controller (pure, seeded start phase). The AI stops for red, decides at amber by its stopping
  distance, and yields on a permissive left.
- **New rules** in the Saskatchewan pack as data, with points as placeholders:
  - ran a red light (auto fail);
  - entered on amber when it could have stopped;
  - turned without yielding on a permissive left;
  - didn't yield to a pedestrian on walk.
  - Tests include a pass and a fail drive for each.
- Expected cost: signal heads and poles go into the furniture BatchedMesh, so no new calls. Lit lenses are an
  instance flag.
- **Was also in (e): the strip mall on HARVEST DR's north-east corner** (held empty since (a0)). It does not move to
  R8, because that corner is on the grid town, which R8 keeps only for tests. The corner stays empty and the lane
  keeps its one dead end, unless you ask for the grid town to be finished.
  - The back lane east of WILLOW AVE north of HARVEST DR stops dead in the grass at the held corner (lane graph node `deadEnd` at z −496.45).
  - When the strip mall is built, the lane must meet the mall's back (service and loading area) or be given a proper end.
  - The lane graph's single allowed dead end then goes away. Its test expects exactly one dead end until then.
  - (User decision, 2026-12-04: leave it until the strip mall.)

## Budgets for the whole of R6 (to be replaced by the benchmark)
| | Calls added on High | Triangles added (incl. shadows) |
| --- | --- | --- |
| Traffic, 20 cars | about 8 | 0.2 to 0.6 M |
| Pedestrians, 30 | about 6 | 0.1 to 0.2 M |
| Lights | 0 | under 0.05 M |
| Lane-graph overlay (debug only) | 1 when on | negligible |

- High stays near 200 calls at bookmark 1, well under 300.
- If the benchmark shows High short of 60 fps, I'll propose cuts before adding R6 load:
  - traffic and pedestrian shadows only in the near cascade;
  - fewer cars on Low.

## What I cannot judge
- How the AI feels to drive among, the timing at all-way stops, and whether drivers seem human. You judge those.
- Frame rates. The F1 benchmark from the live site or the dev server gives them.
