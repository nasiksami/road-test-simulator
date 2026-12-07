# R8 Saskatoon slice from OpenStreetMap: plan (2026-12-07, waiting for the user's review; no game code yet)

Branch `r8-osm`. This step downloaded and analysed the data and wrote this plan. Nothing in `src/`, `tests/` or
`index.html` changed. Every number below comes from the downloaded file unless it is marked as an estimate.

Pictures (drawn from the data, each carrying the OpenStreetMap credit):
- `docs/shots/r8-plan/coverage.png`: every street coloured by how much OSM knows about it.
- `docs/shots/r8-plan/controls.png`: signals, stop signs, crossings, speed zones, schools.
- `docs/shots/r8-plan/route.png`: the proposed test route.

## Decisions I need from you
1. **Size.** The edges you named give 2.07 km by 1.38 km, not 1.2 by 1 km (section 1). I recommend building the part
   east of 1st Ave first ("the core") and keeping the rail-yard strip up to Idylwyld as backdrop. Yes or no?
2. **ODbL.** The generated world file is a database derived from OpenStreetMap, so that one file has to be offered
   under the ODbL (section 2). Is that acceptable?
3. **Missing stop signs.** OSM has almost none (section 3). Three ways to fill them: you check on the ground and we
   keep a corrections file; you add them to OpenStreetMap yourself and I download again; or we accept defaults
   everywhere. I recommend the ground check for the 25 intersections on the route and defaults elsewhere.
4. **City of Saskatoon open data.** Its licence is unclear, so I plan to use none of it (section 2). Confirm.
5. **The route** (section 8): 4.6 km, about 15 to 17 minutes. Change anything?
6. **Rule gaps for signals, lane changes and parking** (section 6): a list for you to decide. I have invented no
   point values.
7. **Where a test starts.** OSM shows a pay parking lot beside the office. I assumed the test starts at the curb of
   2nd Ave N in front of the office. Where do tests really start and end?

## 1. The area

**The office.** 623 2nd Avenue North is OpenStreetMap building way 544563814, at 52.13769° N, 106.66014° W, in City
Park (geocoded with Nominatim, OpenStreetMap's own geocoder). It is the origin of the R8 world: x east, z south, in
metres. The office is on the west side of 2nd Ave N, between King St and Queen St.

**What I changed from the proposed box:**
- **It is bigger than estimated: 2.07 km east to west, 1.38 km north to south.** Spadina Crescent follows the river
  north-east, so the east edge is 660 m east of the office at 25th St but 1,170 m east of it at 33rd St. Idylwyld is
  700 m west of the office.
- **The south edge is not a straight line.** 25th St E runs at an angle (the downtown grid is turned about 16°), so
  the edge follows the street. Both of its carriageways are inside, with the building fronts on its south side as
  backdrop.
- **The north edge is 33rd St E**, whole, with its intersections. A backdrop row of buildings north of it.
- **The west edge is Idylwyld Dr N**, drawn but never on the test route. See the recommendation below.
- **The east edge is Spadina Crescent**, whole, then the river bank and the water as backdrop. No road crosses the
  river inside the area (University Bridge starts at the south-east corner and is cut off there).
- **There is no 27th to 32nd St east of Idylwyld.** Between 25th and 33rd the east-west streets are 26th St E, Queen,
  King, Princess, Duke, Duchess, Lauriston and Warburton.
- **The download box** is about 100 m larger on every side (south 52.1300, west −106.6715, north 52.1450,
  east −106.6395), so edge streets and the backdrop row are whole.

**What is inside** (the named box):

| | Whole box | Core (east of 1st Ave N) |
| --- | --- | --- |
| Streets, centre-line length (each side of a divided road counted) | 30.2 km | 23.5 km |
| Back lanes | 9.5 km | 8.5 km |
| Intersections | 103 | 85 |
| Buildings | 1,481 | 1,416 |
| of which houses / garages and sheds / other up to 1,000 m² / large (over 1,000 m²) | 730 / 457 / 217 / 77 | 730 / 454 / 189 / 43 |

For scale: today's hand-made town has 3 intersections, 366 lots and 6.5 km of lane edges.

**Recommendation: build the core first.** The strip between 1st Ave N and Idylwyld is rail yard, warehouses and the
Saskatchewan Polytechnic campus: 6.7 km of street, 65 buildings, and the three most complicated intersections in the
box (the Idylwyld ramps at 25th, 29th and 33rd, with up to 9 arms). The route does not need it. It would be drawn as
backdrop (ground, building blocks, Idylwyld as a far road with no traffic logic) and could become driveable later.

## 2. Data and licences

**OpenStreetMap.**
- File: `assets-src/osm/saskatoon-exam-box-2026-12-07.osm.json` (5.1 MB, git-ignored like all of `assets-src/`),
  with the query (`…​.overpassql`) and a README beside it. OSM state: 2026-12-07 20:41:50 UTC. Source: the Overpass
  API. `ASSETS.md` has the row.
- Contents, counted inside the named box: 30.2 km of streets, 1,481 buildings (1,768 with the backdrop row), 74
  traffic-signal nodes, 216 crossing nodes, 31 km of sidewalk lines, 59 turn restrictions (71 in the whole download).
- **Licence: Open Database License (ODbL) 1.0.** `CLAUDE.md` names OpenStreetMap as the map source, but its asset
  rule says "CC0 or CC BY only". ODbL is neither, so here is what it asks, as I read it (I am not a lawyer):
  - **Credit:** "© OpenStreetMap contributors", linked to openstreetmap.org/copyright, wherever the map is used. It
    goes in the menu and the credits in the first building stage. The pictures already carry it.
  - **Share-alike on the database, not on the game.** The generated world file is a "derivative database". Because
    the game ships that file to every browser, the file itself must be offered under the ODbL. Our code, models,
    textures and the rest of the game are not affected.
  - **Our corrections join it.** Anything merged into that world file (your ground checks, for example) is then ODbL
    too. I would keep corrections in a separate small file that the converter reads, so it stays clear what came from
    where.
  - **Practical step:** a licence note beside the generated file, and the credit in the game. Decision 2 above.
- **Not used:** Google Maps, Street View, or any other map.

**City of Saskatoon open data: checked, not used.**
- Its site (opendata.saskatoon.ca, read 2026-12-07) says the City "is currently investigating options for formal open
  data licensing". Until then it grants "a broad license to use the currently published data … for your own analysis
  and applications". All rights stay with the City; credit is appreciated but not required. The site's own record
  also carries the label "CC-BY-SA", which does not match that text.
- That is an unclear licence under our rules. I downloaded nothing from it and plan to ship nothing from it.
- It would help with exactly our gaps (signal locations, stop signs, school and playground zones, speed limits). If
  you want it, the clean way is to ask the City for written permission, or to wait for their formal licence.

**Public city documents** (bylaws, council policies, news releases) are used only as rules to follow, never copied:
Traffic Bylaw 7200 (already used for parking setbacks) and Council Policy C07-015 on school and playground zones.

## 3. Coverage report

See `coverage.png` and `controls.png`. Green means OSM knows three or four of: lanes, speed limit, sidewalks,
parking. Amber means two. Red means one or none.

**By length of street (30.2 km):**

| Item | In OSM | Missing |
| --- | --- | --- |
| Geometry and name | All streets drawn; 96 % of length named | The unnamed 4 % are ramps and slip lanes |
| One-way | 11.6 km tagged one-way (39 %). I take "no tag" as two-way, which is OSM's rule | Nothing known to be missing |
| Lanes | 59 % | 41 %, nearly all residential |
| Speed limit | 43 % | 57 %, nearly all residential |
| Sidewalks | 67 % known: 29 % by tag, the rest because a sidewalk line is mapped beside the street (31 km of sidewalk lines in the area) | 33 %: mostly Spadina, the industrial west, Lauriston, Warburton |
| Parking lanes | 19 %, and most of that says "no parking" (arterials). Only 33rd St E has real parking lanes tagged | 81 %: every residential street |
| Road width | 33 % (8.0 to 15.1 m, median 9 m), mostly City Park's residential streets | 67 % |
| Turn lanes | 1 %: a few approaches at 25th St and Idylwyld | Every other signalised approach |
| Back lanes (`service=alley`) | 9.5 km mapped; they look complete in City Park | Not checked on the ground |
| Buildings | 1,481 footprints | Height on 3, storeys on 70 (tallest tagged: 15 storeys). 165 are plain `building=yes` |
| Trees | 82 single trees | Street trees are not mapped: we plant by rule, as now |

**Intersections (103; `controls.png`):**

| Control in OSM | Count | Note |
| --- | --- | --- |
| Traffic signal | 32 junction clusters, which are 23 real intersections (divided roads make several clusters each) | Along 25th St E, Idylwyld, 2nd Ave N (King, Queen, 26th, 25th) and at Spadina and 33rd. 19 of the clusters are in the core |
| All-way stop (`stop=all`) | 2 | Queen St at 7th Ave N; 33rd St E at 7th Ave N. A third `stop=all` node at Spadina and 33rd sits beside signals: contradictory, needs a check |
| Stop sign tagged | 5 | 7 stop nodes in all; only 4 say which approach they face |
| Yield | 1 | 2nd Ave N where it joins 3rd Ave N |
| **Nothing tagged** | **63** | 31 where a smaller street meets a bigger one, 32 where both are the same class |

- **Shape:** 45 three-way, 50 four-way, 6 five-way, and two ramp clusters with 7 and 9 arms. 45 intersections are
  skewed by more than 10° from a right angle and 26 by more than 25°: the downtown grid meets City Park's grid along
  3rd Ave N, and Spadina Crescent cuts across everything.
- **Crossings:** 216 crossing nodes: 111 signalled, 40 marked, 65 unmarked. 4.9 km of crossing lines are mapped.
- **Turn restrictions:** 59 in the box, 71 in the download (no left turn, no right turn where a slip lane exists, no U-turn).
- **Divided roads:** 2nd Ave N (25th to Princess), 25th St E, Idylwyld and parts of 33rd St and Spadina are mapped as
  two one-way lines with a median between.

**School and playground zones:**
- OSM tags 30 km/h on Duke St (east of 8th Ave), 9th Ave N (Duke to Princess), King Crescent, 10th Ave and the east
  end of Duchess St, all around City Park Collegiate and the park north of it.
- OSM tags "50, but 30 from 07:00 to 19:00" on short pieces of 33rd St E, Alberta Ave and Ontario Ave near St. Michael
  Community School, just north of the box.
- **A conflict to check.** The City's releases say the zones are 30 km/h, 7 a.m. to 7 p.m., every day, all year
  (since 1 September 2022), and that the reduced limit was removed from high-school zones. City Park Collegiate is a
  high school. So the 30 km/h around it is either a playground zone for the park, or out of date in OSM.
- Other schools: Saskatchewan Polytechnic (a college, inside, west strip), Caswell and St. Michael (both just outside).

**Construction:**
- **Nothing on any road in the box is tagged as under construction.** The only construction tags are three pieces of
  walking and cycling path (73 m) under the University Bridge at the south-east corner.
- **No Link rapid-transit work appears near 1st Ave** in the data: no construction tag, no bus lanes, no stations.
  Either it has not started there, or OSM does not show it yet. That is on your ground-check list.
- 1st Ave N itself is poorly covered: lanes are tagged (2, 4 and 6), but almost no speed limit, no parking, and one stop sign (at Queen St).

**Every street** (those over 100 m; shorter stubs at the edges are left out):

| Street | Class | Length in area (m) | Lanes | One-way | Speed limit | Sidewalk known | Parking | Turn lanes | Width | Coverage |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 25th Street East | primary | 2704 | 2 | yes | 50 | 92% | none (8%) | none | none | good |
| Idylwyld Drive North | primary | 2488 | 2, 3 | yes | 50 | 92% | none | 7% | none | good |
| Spadina Crescent | tertiary | 2352 | 1, 2, 3 | part (47%) | 50 (53%) | 34% | missing | none | none | poor |
| 33rd Street East | tertiary/secondary | 2328 | 1, 2, 4 | part (40%) | 50 + 30 by time (92%) | 61% | both sides; none (91%) | none | none | good |
| 2nd Avenue North | secondary/residential/tertiary | 1598 | 2, 4 | part (88%) | 50 (88%) | 83% | missing | none | none | partial |
| 3rd Avenue North | secondary/residential/tertiary | 1419 | 1, 2, 4 (72% of length) | part (37%) | missing | 78% | missing | none | 28% | poor |
| 5th Avenue North | tertiary/residential | 1169 | 2 (21% of length) | part (17%) | missing | all | missing | none | 74% | poor |
| 4th Avenue North | secondary/residential | 1111 | missing | part (38%) | missing | all | missing | none | all | poor |
| King Street | residential | 1033 | 2 (8% of length) | no | missing | 54% | missing | none | 92% | poor |
| Duke Street | unclassified/residential | 1006 | 2 (8% of length) | no | 30 (28%) | 86% | missing | none | 92% | poor |
| Princess Street | unclassified/residential | 991 | missing | no | missing | 80% | missing | none | 80% | poor |
| Queen Street | tertiary | 983 | 2 | no | missing | 75% | missing | none | none | poor |
| 1st Avenue North | unclassified/secondary/tertiary | 898 | 2, 4, 6 | no | missing | 68% | missing | none | none | poor |
| 7th Avenue North | tertiary | 835 | 2 (42% of length) | no | missing | 89% | missing | none | 58% | poor |
| 6th Avenue North | tertiary/residential | 758 | missing | part (9%) | 50 (8%) | 94% | missing | none | 87% | poor |
| Duchess Street | residential | 736 | missing | no | 30 (7%) | 58% | missing | none | all | poor |
| King Crescent | residential | 726 | missing | no | 30 (79%) | 57% | missing | none | all | poor |
| 8th Avenue North | residential | 684 | 2 | no | missing | 91% | missing | none | none | poor |
| 9th Avenue North | residential | 658 | missing | no | 30 (36%) | all | missing | none | all | poor |
| Lauriston Street | unclassified | 574 | missing | no | missing | 20% | missing | none | all | poor |
| Manitoba Avenue | residential | 519 | 2 (9% of length) | no | 50 (9%) | none | missing | none | none | poor |
| 26th Street East | residential | 495 | missing | no | missing | 63% | missing | none | all | poor |
| 29th Street East | unclassified | 452 | missing | no | missing | 19% | none (7%) | none | none | poor |
| Kinsmen Avenue | residential | 329 | missing | part (40%) | missing | 23% | missing | none | 27% | poor |
| Warburton Street | residential | 322 | missing | no | missing | none | missing | none | none | poor |
| 31st Street West | residential | 281 | 1, 3 (47% of length) | part (36%) | 20, 50 | 24% | left=no right=yes; none (47%) | none | 53% | partial |
| 10th Avenue | residential/unclassified | 270 | missing | no | 30 | 32% | missing | none | all | poor |
| Ontario Avenue | residential/unclassified | 208 | 2 (93% of length) | no | 50 + 30 by time (78%) | 51% | missing | none | 7% | partial |
| Dutchess Street | residential | 118 | missing | no | 30, 50 | 39% | missing | none | all | poor |
SMALL (unnamed primary_link) 551; (unnamed secondary_link) 306; (unnamed tertiary_link) 255; (unnamed unclassified) 233; Warman Road 98; University Bridge 93; 29th Street West 93; Willingdon Place 79; 32nd Street West 68; 27th Street West 46; 1 Avenue North 43; 33rd Street West 41; 30th Street West 37; 28th Street West 36; 25th Street West 36; Quebec Avenue 32; Alberta Avenue 30; Pacific Avenue 27; 10th Avenue North 26; Edward Avenue 25

"Sidewalk known" counts a sidewalk tag or a sidewalk line mapped beside the street. Lanes on a divided road are per
side.

## 4. Gaps, defaults and what you need to check

Each default comes from a rule we already use. "Check" means I cannot know it from the data.

| Missing item | Default I propose | From | You check on the ground? |
| --- | --- | --- | --- |
| Speed limit (57 % of length) | 50 km/h | The city default we already use | No, except zones (below) |
| School and playground zones | 30 km/h, 07:00 to 19:00, every day, where OSM tags it or signs stand | Council Policy C07-015; our school-zone rule already handles a zone with a limit | **Yes: where the zone signs stand around City Park Collegiate and the park, and whether it is a playground zone** |
| Lanes on residential streets | Two-way, one lane each way, no centre line | Today's residential cross-section | No |
| Lanes on arterials with no tag (parts of 3rd, 4th, 1st Ave) | From the tagged pieces of the same street; otherwise from width | — | Yes for 1st Ave N and 3rd Ave N if on the route (3rd Ave is: 25th to 26th) |
| Road width | The tagged width where present (33 %); else 9 m residential (the median of the tagged ones), 12 m collector | OSM median; our current widths | No |
| Stop signs: small street meets big street (31) | Stop on the smaller street | Standard practice; our two-way stop | **Yes for those on the route (14)** |
| Stop signs: same class, nothing tagged (32) | Uncontrolled: yield to the vehicle on the right; no stop line | Our right-of-way judgement already has "the car on the right goes" | **Yes for those on the route (11): Saskatoon uses yield signs and stops at many of these** |
| Which approach a tagged stop faces | The smaller street; all approaches if `stop=all` | — | Yes for the 2 on the route (Princess at 2nd, Princess at 3rd) |
| Spadina at 33rd: signals and `stop=all` both tagged | Treat as signals | — | **Yes** |
| Signal timing, left-turn arrows | Section 6 defaults | — | **Yes at the two signalled lefts on the route: is there a left arrow?** |
| Turn lanes | A left-turn lane where the road is wide enough at a signal; else shared | — | Yes at 2nd/25th and 25th/3rd |
| Parking | Parallel parking both sides on residential streets, none on arterials; kept back from corners, crossings, hydrants and driveways | Bylaw 7200 setbacks, already in the world file and tested | Yes on the route's parking street (Princess St, 9th to 8th Ave): one side or both, any limits |
| Sidewalks (33 % unknown) | Both sides on residential streets; none along rail yards and the river side of Spadina | Today's cross-section | No |
| Crossings with no marking tag | Unmarked crossing at every corner (the legal crossing), marked where OSM says | As now | No |
| Building heights | Houses: our house models. Others: storeys if tagged, else by footprint (under 300 m² one storey, to 1,000 m² two, larger three), 3.5 m a storey | — | No. Downtown will look generic |
| Back-lane surface and speed | Gravel or worn asphalt, the back-lane speed we already use | Today's back lanes | No |
| Street trees | One per lot frontage on the boulevard, as now; OSM's 82 trees and its parks kept | Our tree plan | No |
| Construction near 1st Ave (Link) | None: build the street as OSM has it | — | **Yes: is anything dug up or coned off between 25th and Queen?** |
| Where a test starts and ends | The curb of 2nd Ave N in front of the office | — | **Yes** |

**Your ground-check list, shortest first** (a walk or a slow drive around the route covers all of it):
1. The office: where test cars start and return.
2. 2nd Ave N at 25th St E and 25th St E at 3rd Ave N: left-turn lane? left arrow?
3. 1st Ave N, 25th to Queen: construction?
4. The 25 untagged intersections on the route (listed in section 8): stop, yield or nothing, and on which street.
5. Princess St at 2nd Ave and at 3rd Ave: which street has the stop.
6. Spadina at 33rd St: signals or all-way stop.
7. The 30 km/h zone around City Park Collegiate: where the signs stand, school or playground.
8. Princess St between 9th and 8th Ave: parking on which sides.

A phone photo of each sign is enough for you; I only need the answers as text. Do not send me Street View.

## 5. Pipeline: OpenStreetMap to our world

### What can stay unchanged, and what cannot
You asked that the lane graph, the traffic AI, rule checks, parking, houses and trees work unchanged on the generated
world. Here is where that holds:

| Part | Unchanged? | Why |
| --- | --- | --- |
| Traffic AI (`src/sim/traffic.ts`, `trafficMap.ts`, `rightOfWay.ts`) | **Yes, plus additions** | It reads only the lane graph: polyline edges, nodes with holds, conflicts. Nothing in it knows about a grid. It gains lane changes and signals (new behaviour, section 6) |
| Lane graph format (`LaneGraph` in `src/world/laneGraph.ts`) | **Yes, plus two fields** | Edges are already polylines with a speed, a kind and a turn. A hold kind `signal` already exists. It needs a street id in place of `'ns' / 'ew'`, and lane-change links |
| Lane graph *generator* | **No** | It builds from the grid (straight north-south and east-west roads). A second generator builds the same format from general roads |
| Lane graph checks (`laneGraphCheck.ts`), traffic soak tests | **Yes** | They test the graph, not the grid. They run on the new world as they are |
| Rule packs (`src/rules/packs/`) | **Yes** | Data only |
| Rule detectors (`src/rules/detectors/`) | **No: their inputs change, not their logic** | They read one intersection's numbers: `stopLineZ`, `schoolZone.startZ`, `pullOver`, `road` half-width. On a real map they must read "the stop line ahead on my lane" from the lane graph and the route |
| Parking (`src/world/parking.ts`) | **Mostly** | Setback rules and space maths stay. Finding the curb to park along moves from "x = ±half-width" to "offset from the street's centre line" |
| Houses, trees, furniture placement | **Mostly** | Models, LOD, batching and the planting rules stay. Placement moves from grid lots to real footprints and real curbs |
| Road mesh (`src/render/`) | **No** | It draws straight roads and square intersections. Curves and odd angles need a new builder |

So the honest answer: the **AI and the data formats** carry over; the **generators and the detectors' geometry
lookups** need a general version. The grid town stays as a second world, so every existing test and the world guard
keep passing while the new path is built.

### Design
1. **Converter, run by hand:** `scripts/osm-world.mjs` (`npm run world:osm`). It reads the raw OSM file and a small
   corrections file (`src/world/saskatoon-fixes.json`: your ground checks, by OSM node or way id), and writes
   `src/world/saskatoon.json`. The output is committed; the raw download is not. The game never reads OSM itself.
2. **World format v2: streets and junctions**, in place of "one cross-section and a grid":
   - **Street:** an id, a name, a centre line (polyline in metres), and a cross-section per piece: lanes each way,
     lane width, parking each side, boulevard and sidewalk each side, median, speed limit, zone, one-way.
   - **Junction:** an id, the streets that meet with the bearing of each arm, the control (signal with its plan, all-way
     stop, stops on named arms, yield, none), the turns allowed (from OSM's restrictions), crossings and whether each is
     marked.
   - **The rest as now:** lots and buildings, back lanes, parking plan, tree plan, furniture plan, the route.
   - Nothing about a specific intersection is in code (architecture rule 3).
3. **Cleaning OSM into that:**
   - **Divided roads** stay two one-way streets with a median between them; their two junction nodes merge into one
     junction, so the AI sees one box.
   - **Curves** are resampled so no step turns more than about 5°, then fitted with arcs for the mesh.
   - **Junction clusters** within 32 m merge (the same rule the report used). The 7-arm and 9-arm ramp clusters are in
     the west strip or at the edge. In the core they become "pass-through" junctions with fixed paths, built last.
   - **Units** as in `CLAUDE.md`: metres, x east, z south, origin at the office.
4. **Road mesh for real geometry** (`src/render/`, new builder, same materials):
   - Streets are swept along their centre lines: asphalt, curb, boulevard, sidewalk as offset polylines, so a curve
     costs only more segments.
   - A junction's surface is the polygon where the arms' curb lines meet, with a corner radius per corner (tighter on
     residential corners, wider on arterials). This handles three-way, five-way and skewed junctions the same way.
   - Markings follow the lane lines: stop lines square to the lane, crosswalks across each arm, lane lines and turn
     arrows on multi-lane approaches.
   - Built in tiles (section 9), merged per material.
5. **Junctions that are not four-way:** the lane graph already describes a junction as a set of turn edges and
   conflicts. For each allowed (arm in, arm out) pair the generator draws one turn path per lane, as an arc fitted
   between the lane ends, and finds conflicts by crossing the paths, as it does now. A T-junction or a five-way is
   then nothing special for the AI.
6. **One-way streets and multi-lane roads:**
   - One-way: lanes in one direction only; turns onto it only with the flow; "wrong way" is a new rule gap (section 6).
   - Multi-lane: one lane edge per lane, plus **lane-change links** between neighbours along the block (not inside
     the box, not across a solid line). The AI changes lanes to reach the lane its next turn needs, with a signal and
     a gap check that reuses gap acceptance. Turn lanes come from `turn:lanes` where tagged, else the default.
   - A left turn onto a multi-lane road ends in the nearest lane, for the AI and (as a rule gap) for the player.
7. **Buildings:**
   - **Houses (730) and garages (457):** each footprint gets the house model whose footprint ratio fits best, turned
     to face its street and scaled to fit (within about ±15 %, so doors and windows stay believable). Outside that, a
     plain gabled block in the same materials. Garages are a small plain block at the back lane.
   - **Mid and large buildings (294):** simple downtown blocks: the footprint pushed up to its height, a flat roof with
     a parapet, and a facade material by type (brick, concrete panel, glass strip) from the CC0 textures we have.
     No signs, no brand names.
   - **The exam office:** a generic two-storey office block on the real footprint with a sign reading "Driver exam
     centre". No SGI name, colours or logo.
   - **Backdrop row** outside the edges: the same blocks at the lowest detail, never reachable.
8. **Trees, furniture, parked cars:** the existing rules, fed with real curbs: one boulevard tree per frontage, lights,
   hydrants, signs at their junction arms, parked cars in the parking lanes with the Bylaw 7200 setbacks. OSM's own
   trees and park outlines are kept.
9. **Traffic density:** the preset counts stay (Low 11, Medium 15, High 25 on Normal). Spread over 23 km of street that
   is nearly empty, so cars are spawned and retired within a few blocks of the player (you suggested this in (c1)).
10. **Tests:**
    - the converter is deterministic (same input, same output, byte for byte);
    - `laneGraphCheck` and the traffic soak pass on the generated world over many seeds;
    - every street in the world file can be reached and left;
    - the grid town and all 397 current tests still pass.

## 6. Traffic lights (R6 stage (e), moved into R8)

The design in `docs/R6-PLAN.md` (e) stands: procedural Canadian signal heads (red over amber over green, with a
backboard) on poles with mast arms, and pedestrian heads with walk, don't walk and a countdown. Saskatoon's details
come from public city documents, not Street View. `R6-PLAN.md` now says (e) moved here. Added for R8:

- **Timing per intersection, in the world file.** Each signalised junction has a plan: phases in order, each with the
  arms that get green, then amber and all-red times, and the walk and countdown times for each crossing.
  - Default when nothing is known: two phases, fixed time. Green 25 s on the bigger street and 18 s on the smaller;
    amber 3.5 s at 50 km/h; all-red 1.5 s; walk 7 s, then a countdown sized to the crossing at 1.2 m/s.
  - These defaults are engineering rules of thumb, not Saskatoon's real timings. Real timings are not in OSM.
  - Neighbouring signals on 25th St and 2nd Ave get an offset so a platoon is not stopped at every block.
  - The start phase is seeded, so a replay is identical.
- **The controller is pure sim** (`src/sim/`, fixed step, no wall clock). The lane graph's existing `signal` hold reads
  it.
- **AI obeying signals:**
  - stops for red;
  - at amber, stops if it can within comfortable braking, otherwise clears (the same stopping-distance test as now);
  - never enters a box it cannot leave (the gridlock rule from (c2));
  - right turn on red after a full stop, where no sign forbids it.
- **Left turns:**
  - **Permissive** (plain green): the AI waits in the box for a gap in oncoming traffic, using gap acceptance from
    (c2), and clears on amber.
  - **Protected** (green arrow): its own phase; oncoming traffic is held.
  - **Protected then permissive:** arrow first, then a plain green.
  - Which one each approach has comes from the world file. Default: permissive; protected-then-permissive where a
    left-turn lane exists on an arterial. Your ground check sets the two on the route.
- **Pedestrians:** walk comes up with the parallel green. Turning cars (AI and player) yield to anyone on the
  crossing. That uses the people network (section 7) when (c3) is built.
- **Player scoring** goes through the existing pack (`src/rules/packs/saskatchewan.ts`) as data. What already covers
  signals: `yield.crossTraffic`, `yield.pedestrian`, `stop.pastLine`, the speed rules, the collision rules.

**Rule gaps for you to decide** (I propose the rule ids; you give points or automatic fail, or drop them):

| Proposed rule | What it would catch |
| --- | --- |
| `signal.ranRed` | Entered the intersection on red |
| `signal.amberCouldStop` | Entered on amber when a comfortable stop was possible |
| `signal.rightOnRedNoStop` | Turned right on red without a full stop |
| `signal.blockedBox` | Entered on green with no room to clear, and was caught in the intersection |
| `signal.stalePermissiveLeft` | Sat behind the line on a permissive left and missed a clear gap (hesitation). May be too strict |
| `turn.wrongLane` | Turned from, or into, the wrong lane (left turn not into the nearest lane; right turn swung wide) |
| `turn.noSignal` | No signal before a turn (today only pull-out and pull-over signals are marked) |
| `laneChange.noSignal`, `laneChange.noShoulderCheck` | Lane change without a signal, or without a shoulder check |
| `laneChange.inIntersection` | Changed lanes inside an intersection or over a solid line |
| `laneChange.cutOff` | Changed lanes into a gap that made another driver brake hard (could reuse `yield.crossTraffic`) |
| `oneWay.wrongWay` | Drove against a one-way street |
| `yield.uncontrolled` | At an uncontrolled intersection, did not yield to the vehicle on the right (could reuse `yield.crossTraffic`) |
| `speed.tooSlow` | Well under the limit with a clear road |
| `park.*` | Parallel parking: touched the curb, too many moves, too far from the curb (today's `pullOver.*` covers distance and angle only) |

All Saskatchewan point values stay placeholders until the SGI sheet is confirmed (`CLAUDE.md`).

## 7. Pedestrians ((c3) later, on this map)

(c3) is not built in R8, but the generated world keeps what it needs:
- **Sidewalks:** OSM's 31 km of sidewalk lines become `sidewalk` edges of the people network (`PedNode` / `PedEdge`
  in `laneGraph.ts`), snapped to the sidewalk strip the road mesh draws, so people walk on what you see. Where OSM has
  no line but the cross-section has a sidewalk, the edge is generated from the curb offset, as now.
- **Crossings:** each of the 216 crossing nodes and the 4.9 km of crossing lines becomes a `crosswalk` edge with
  `marked` from the tags, a `wait` node at each end, and a link to its signal's pedestrian phase where it has one.
  Unmarked corner crossings are generated at every junction arm, as now.
- **Conflicts:** `pedConflicts` (where a crossing meets a lane or a turn path) are computed by the same code as now.
- **Paths:** park and river paths (9.7 km) are kept as a `path` kind, so people can be
  seen walking there. No rule depends on them.
- **Test in R8:** the people network of the generated world is connected, and every signalised crossing has a phase.

## 8. The test route

See `route.png`. **4.6 km, about 15 to 17 minutes** (estimate: 7 minutes of driving at 40 km/h, about 5 minutes at
36 intersections, 1 minute at 30 km/h in the zone, 2 minutes parking). The path was found by a shortest-path search
that obeys OSM's one-ways, and I checked it against the turn restrictions.

| # | Where | What it tests |
| --- | --- | --- |
| 1 | Leave the exam centre, right onto 2nd Ave N southbound | Pull-out: signal, shoulder check |
| 2 | 2nd Ave N, King to 25th (two lanes one way, 3 signals) | **Lane change** to the left lane; signals |
| 3 | 2nd Ave N at 25th St E | **Signalled left turn** from a one-way side of a divided road |
| 4 | 25th St E at 3rd Ave N, 115 m on | **Signalled left turn across oncoming traffic** |
| 5 | 3rd Ave N to 26th St E, right | Right turn into a residential street |
| 6 | 26th St E to 5th Ave N, left | Uncontrolled or yield intersections (to be checked) |
| 7 | 5th Ave N to Queen St, right | Entering a collector from a side street |
| 8 | Queen St at 7th Ave N | **All-way stop**, left turn |
| 9 | 7th Ave N, 800 m north to 33rd St E | Collector driving, side streets; **all-way stop**, right turn |
| 10 | 33rd St E to Spadina Crescent, right by the slip lane | A road with parking lanes; a yield or signal at the slip lane |
| 11 | Spadina Crescent south, right onto Duke St | **Curves**; the river side; entering the 30 km/h zone |
| 12 | Duke St to 9th Ave N, left, beside City Park Collegiate | **School or playground zone**, 30 km/h |
| 13 | 9th Ave N to Princess St, right; park at the curb | **Residential; parallel parking**; pulling out again |
| 14 | Princess St west, 660 m, 7 intersections, to 2nd Ave N | Residential intersections; stop sign; **left onto a divided road** |
| 15 | 2nd Ave N south through the King St signal, right into the exam centre | Pull-over and stop |

**What a Class 5 test checks, and where the route covers it:** residential streets (5, 6, 13, 14), school zone (12),
all-way stops (8, 9), signalled left turn (3, 4), lane change (2), parking (13), plus signals, a divided road, a
curved road and a slip lane. **Not covered:** reversing, a three-point turn, a hill park (the area is flat), a
railway crossing (the rail lines are west of 1st Ave, outside the core). Say if you want any added: a back lane
off Princess St would do for reversing.

**Intersections on the route: 36.** 7 signals, 2 all-way stops, 2 with a stop tagged, and **25 with nothing tagged**:
- on 26th St E: at 3rd Ave N, 4th Ave N, 5th Ave N;
- 5th Ave N at Queen St; Queen St at 6th Ave N;
- on 7th Ave N: at King St, Princess St, Duke St, Duchess St, Lauriston St, Warburton St;
- on 33rd St E: at 8th Ave N, 10th Ave N, Edward Ave, and the slip lane to Spadina;
- on Spadina Crescent: at Dutchess St and at Duke St;
- on Duke St: at King Crescent, 10th Ave, 9th Ave N;
- on Princess St: at 9th, 8th, 6th, 5th and 4th Ave N (7th is counted above).

Those 25 are the heart of the ground check.

## 9. Performance

Targets: Low at 60 fps on the AMD chip, Medium at 60 fps on the RTX 3050 Ti. Measured on today's town: Low 79 to 84
fps on the AMD chip, Medium about 115 fps on the RTX. On High today a view costs 130 to
190 draw calls and 1.3 to 2.5 M triangles.

**Everything below is an estimate** from counts in the data and the per-object costs measured in R5 and R6. Real
numbers come from your F1 benchmark after each building stage.

| What | Count in the core | If drawn naively | With the plan |
| --- | --- | --- | --- |
| Road, curb, sidewalk mesh | 23.5 km of street, 8.5 km of lane | about 0.7 M triangles, all of it every frame | Tiles of 200 m: 10 to 16 tiles in view, about 0.15 to 0.25 M |
| Houses | 730 | 730 at full detail is far beyond budget | The existing three detail levels by distance (90 m, 200 m): the same cost per view as now, about 0.5 M on High. Beyond about 400 m: not drawn |
| Garages and sheds | 454 | — | Plain blocks, about 60 triangles each: under 0.03 M |
| Downtown and mid-size blocks | 232 | — | 100 to 400 triangles each, 3 or 4 materials: under 0.08 M, 4 draw calls |
| Trees | about 4,000 (estimate: one per frontage, plus parks) | Today's town has far fewer | Already billboards beyond 90 m with no shadow. Needs culling by tile so far ones are skipped |
| Parked cars | about 500 (estimate, at today's occupancy) | — | Existing detail levels; not drawn beyond about 250 m |
| Signals | 19 signal clusters in the core (fewer real intersections, since divided roads make several each), about 10 heads each (estimate) | — | In the furniture batch: no new draw calls. Lit lenses are an instance flag |
| Traffic | Preset counts, unchanged | — | Unchanged: one merged mesh |

- **Draw calls:** the scene is already "one batch per kind of thing", so more of each kind adds few calls. New kinds
  add about 4 (blocks), and road tiles add about 10 to 16 unless merged per view. Estimate: 150 to 220 on High, under
  the 300 budget. Low and Medium draw fewer kinds, as now.
- **Triangles in view:** about the same as today in City Park (the detail distances cap it), less downtown (blocks are
  cheap). The risk is long sight lines: 7th Ave N and 2nd Ave N run straight for 800 m and more. The far-distance
  limits for houses, trees and parked cars are what keep that in budget.
- **Shadows** are the larger cost on Low. Blocks downtown are tall and cast long shadows. Low keeps its single shadow
  map or blob shadows; block shadows may need to stop at a shorter range than house shadows.
- **Streaming:** none needed over the network. The core's world file is an estimated 4 to 8 MB before compression
  (about 1 to 2 MB compressed), inside the 25 MB first-load budget for Low; all of it loads at the start.
  "Streaming" here means building meshes by tile and drawing only tiles near the camera or in view.
- **Simplification needed:**
  - road and building meshes in 200 m tiles;
  - a far-distance limit for trees, parked cars and blocks, tied to the preset's detail range;
  - backdrop outside the edges at the lowest detail only;
  - the west strip as flat backdrop.
- **Sim cost:** depends on the number of cars, not the size of the map (207 µs per tick at Medium's 15 cars now).
  The lane graph grows about ten times; building the AI's map at load is the only part that grows, measured in the
  first sim stage.
- **Load time and memory** are unknown until the first building stage. They are measured there, not estimated.

## 10. Stages

One at a time, each ending with a stop, pictures or screenshots in `docs/shots/r8<stage>/`, `npm run check`, the
draw-call and triangle counts, and a list for you to judge. The grid town keeps working until the last stage.

"Fable" means the stage needs the stronger model: new geometry or behaviour where a subtle mistake is expensive.
"Opus" means the stage follows patterns the code already has.

| Stage | What | Ends with | Model |
| --- | --- | --- | --- |
| **(a) World v2 and the converter** | The street-and-junction world format. `scripts/osm-world.mjs` with the corrections file. The core converted. A top-down debug picture drawn from the world file. **Also: the start-card label fix ("R3 VIEWS · ROUTE 1") and the "© OpenStreetMap contributors" credit in the menu and credits.** | A picture of the generated world beside `coverage.png`; the converter's tests | **Fable** (the format decides everything after it) |
| **(b) Lane graph on real streets** | The general lane-graph generator: curves, skewed and non-four-way junctions, one-ways, multi-lane roads with lane-change links, turn restrictions. The people network from OSM sidewalks and crossings. `laneGraphCheck` passing. | The lane and people networks drawn over the map; the checks and the count of junctions by kind | **Fable** |
| **(c) Roads you can see** | The road mesh builder: swept streets, junction surfaces, curbs, sidewalks, medians, markings, tiles. Driving the player's car on it (no traffic, no rules). | Bookmark screenshots at five real places; draw calls and triangles; **you drive it** | **Fable** for junction surfaces; Opus could do markings and tiles |
| **(d) Buildings and the street scene** | Houses fitted to footprints, garages, downtown blocks, the exam centre, backdrop; trees, furniture, parked cars on real curbs. | Screenshots; counts; **your benchmark on Low and Medium** | **Opus** |
| **(e) Traffic on the real map** | The (c1)/(c2) AI on the generated graph: lane changes, one-ways, yields and uncontrolled intersections, spawning near the player. Soak tests over many seeds. | Soak numbers; screenshots of traffic at a skewed junction, on a one-way, changing lanes | **Fable** |
| **(f) Traffic lights** | Signal models and pedestrian heads; the controller and timing plans; AI obeying signals; protected and permissive lefts. Player rules only as you decide from section 6. | Screenshots of each signal state, a permissive left, a protected left; tests for each rule you approve | **Fable** for the controller, the AI and the rules; **Opus** for the models |
| **(g) The route and the examiner** | Detectors re-based on the lane graph and the route (stop lines, zones, parking, lane position). The 4.6 km route with spoken-style instructions on the HUD. Scripted drives: careful scores 0, each fault has a failing drive. | Score sheets from scripted drives; **you drive the test** | **Fable** for the detectors; Opus for the HUD |
| **(h) Performance and polish** | Far-distance limits, tile tuning, shadows downtown, load time. Then the grid town retires to a test fixture. | Your benchmark, before and after; first-load size | **Opus** |

After R8: R6 (c3) pedestrians and (d) animated people, on this map.

## What I cannot judge
- Whether the streets look like Saskatoon. I have only the map data, by rule. You will see it at stage (c).
- Real signal timings, real stop signs, the zone signs: your ground check.
- Feel, sound and frame rate, as always.
