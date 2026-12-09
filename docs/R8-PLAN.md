# R8 Saskatoon slice from OpenStreetMap: plan (2026-12-07; reviewed by the user the same day, stage (a) built)

Branch `r8-osm`. Sections 1 to 9 are the plan as reviewed: their numbers come from the analysis of the whole box, made
before any code. Where the user's decisions changed something, the section says so. Numbers for the world as built
are in "Stage (a) as built" at the end and in `docs/STATUS.md`.

Pictures (drawn from the data, each carrying the OpenStreetMap credit):
- `docs/shots/r8-plan/coverage.png`: every street coloured by how much OSM knows about it.
- `docs/shots/r8-plan/controls.png`: signals, stop signs, crossings, speed zones, schools.
- `docs/shots/r8-plan/route.png`: the proposed test route.

## Decisions (user, 2026-12-07)
1. **Size:** core first, east of 1st Ave N. The strip to Idylwyld is backdrop only.
2. **ODbL:** accepted. The generated world data is offered under the ODbL, with "© OpenStreetMap contributors" linked
   to openstreetmap.org/copyright in the credits and in the map data's README (`src/world/SASKATOON-README.md`).
   `CLAUDE.md` now says: CC0 or CC BY for assets; ODbL for OpenStreetMap map data only.
3. **Controls:** the user surveys the route's untagged intersections on the ground and adds stop and yield signs to
   OpenStreetMap (StreetComplete). `npm run world:update` downloads and rebuilds in one command, so those edits flow
   in. Until then:
   - an untagged intersection between two residential streets is **uncontrolled: yield to the vehicle on the right**;
   - the rule pack will score that, and the traffic AI will obey it (stages (e) and (g));
   - `src/world/saskatoon-overrides.json` (data, not code) can set a control by hand for any intersection. Every
     override is listed below.
4. **City of Saskatoon open data:** none used.
5. **Route:** a reversing manoeuvre in the back lane off Princess St and a three-point turn are added (section 8).
6. **Rule gaps:** points proposed for every new rule by matching similar existing rules, all placeholders, in one
   table (section 6). Not blocking.
7. **Test start:** the curb of 2nd Ave N at the office. One value in the data: `start.near` in the overrides file.
8. **School zone at City Park Collegiate:** kept as data that can be switched (`zones[].enabled` in the overrides
   file), **off by default**, and on the ground-check list.

### Overrides in force
The file is `src/world/saskatoon-overrides.json`. `docs/R8-JUNCTIONS.md` (generated) lists every junction with its
id, its control and where the control came from.

| What | Value | Why |
| --- | --- | --- |
| Area | north 33rd St E, south 25th St E, east Spadina Cres (each plus 30 m), west 1st Ave N plus 40 m | Decision 1 |
| Start | `start.near` = [0, 0] on 2nd Avenue North: the office's own position, snapped to the nearest curb of that street | Decision 7 |
| Exam centre | OpenStreetMap building 544563814, labelled "Driver exam centre" | No SGI name or logo |
| Zone `city-park-collegiate` | 30 km/h, 07:00-19:00, every day; **enabled: false** | Decision 8 |
| Defaults | 50 km/h; widths 9 m residential, 12 m collector and arterial, 3.7 m a lane on one side of a divided road; parallel parking both sides on residential streets | Section 4 |
| Route | 18 points the route must pass, in order (section 8) | Decision 5 |
| Left out | `leaveOut`: OpenStreetMap ways 4414755, 4335150, 4335066, 4377217, 4335148 (Spadina Cres under the University Bridge and the ramp down to it) | User, 2026-12-07: back with elevation later |
| Corner radius | `lanePlan.cornerRadius`: 5 m residential and unclassified, 9 m tertiary, 10 m secondary, 12 m primary; a corner takes the larger street's | User, 2026-12-07 |

**Junction controls set by hand: one.**

| Junction | Override | Why |
| --- | --- | --- |
| `2nd-avenue-north-x-3rd-avenue-north` (the fork south of Duke St) | `yield` on `3rd-avenue-north-09`, the one-lane northbound piece of 3rd Ave N | The map has a yield sign there without a usable direction. Read as: the one-lane piece yields to 2nd Ave N (user, 2026-12-07). **On the ground-check list.** |

An override may name the street that faces the sign by its name or, where two arms share a name as here, by its street id.
Every other control in the world is either from the map or one of the two defaults in decision 3 and section 4.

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
9. **The fork where 2nd Ave N leaves 3rd Ave N, just south of Duke St (added 2026-12-07):** who faces the yield sign? The world now has the one-lane northbound piece of 3rd Ave N yielding (a hand override). Say if it is the other way.
10. **City Park Collegiate (added 2026-12-07):** are there 30 km/h school-zone signs? Where do they stand, and what hours do they show? If yes, its zone (already in the data, switched off) is switched on.
11. **North Park Wilson School (added 2026-12-07):** only if item 10 is a no. Its zone signs and hours, for the spur proposed under "School zones". Both are kept ready as data; nothing changes until you answer.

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

**Proposed rules and points (user decision 6: propose by matching similar existing rules; all placeholders).**
None of these is in the rule pack yet. Each is added, with `placeholder: true`, in the stage that builds its
detector: a rule with no detector would sit on the score sheet and never fire. Change any number here and that is
what gets built.

| Proposed rule | What it catches | Proposed | Matched to the existing rule | Stage |
| --- | --- | --- | --- | --- |
| `signal.ranRed` | Entered the intersection on red | automatic fail | `stop.ranSign` (automatic fail) | (f) |
| `signal.rightOnRedNoStop` | Turned right on red without a full stop | 4 | `stop.rolling` (4) | (f) |
| `signal.pastLine` | Stopped for a red past the stop line or on the crosswalk | 2 | `stop.pastLine` (2) | (f) |
| `signal.amberCouldStop` | Entered on amber when a comfortable stop was possible | 2 | `stop.pastLine` (2): a misjudged stop, not a run sign | (f) |
| `signal.blockedBox` | Entered on green with no room to clear and was caught in the intersection | 3 | `pullOver.missed` (3): the nearest "did not do the manoeuvre" rule | (f) |
| `signal.missedGap` | Waited behind the line on a permissive left and let a clear gap go (hesitation) | 1 | `pullOver.farFromCurb` (1): a minor fault. May be too strict; easy to drop | (f) |
| `yield.leftTurn` | Turned left on a plain green across an oncoming driver who had to brake | 5 | `yield.crossTraffic` (5) | (f) |
| `yield.uncontrolled` | At an uncontrolled intersection, did not yield to the vehicle on the right | 5 | `yield.crossTraffic` (5) | (g) |
| `turn.noSignal` | No signal before a turn | 1 | `pullOut.noSignal` (1) | (g) |
| `turn.wrongLane` | Turned from, or into, the wrong lane (left turn not into the nearest lane; right turn swung wide) | 2 | `stop.pastLine` (2): a position fault | (g) |
| `laneChange.noSignal` | Lane change without a signal | 1 | `pullOut.noSignal` (1) | (g) |
| `laneChange.noShoulderCheck` | Lane change without a shoulder check | 2 | `pullOut.noShoulderCheck` (2) | (g) |
| `laneChange.inIntersection` | Changed lanes inside an intersection or over a solid line | 2 | `stop.pastLine` (2) | (g) |
| `laneChange.cutOff` | Changed lanes into a gap that made another driver brake hard | 5 | `yield.crossTraffic` (5) | (g) |
| `oneWay.wrongWay` | Drove against a one-way street | automatic fail | `lane.leftRoadway` (automatic fail). `lane.wrongSide` (4) is the milder match if you prefer | (g) |
| `speed.tooSlow` | Well under the limit with a clear road, for a sustained stretch | 1 | `pullOver.farFromCurb` (1): a minor fault | (g) |
| `park.noSignal`, `park.noShoulderCheck` | Parallel parking without a signal, or pulling out again without a shoulder check | 1, 2 | `pullOver.noSignal` (1), `pullOut.noShoulderCheck` (2) | (g) |
| `park.farFromCurb`, `park.angle` | Finished too far from the curb, or at an angle | 1, 1 | `pullOver.farFromCurb` (1), `pullOver.angle` (1) | (g) |
| `park.hitCurb` | Wheels on or over the curb while parking | 3 | `lane.curb` (3) | (g) |
| `park.tooManyMoves` | More forward-and-back moves than allowed | 1 | `pullOver.angle` (1) | (g) |
| `reverse.noLookBack` | Reversed without looking back | 2 | `pullOut.noShoulderCheck` (2) | (g) |
| `reverse.offLine` | Reversing into the back lane: wheels over its edge or the curb | 3 | `lane.curb` (3) | (g) |
| `threePoint.hitCurb`, `threePoint.tooManyMoves` | Three-point turn: wheels over the curb; more than three moves | 3, 1 | `lane.curb` (3), `pullOver.angle` (1) | (g) |
| `manoeuvre.missed` | Did not do the parking, reversing or three-point turn where instructed | 3 | `pullOver.missed` (3) | (g) |

Existing rules that already cover the new map with no change: `collision.*`, `speed.*`, `stop.*`, `yield.pedestrian`,
`lane.curb`, `lane.leftRoadway`. `speed.schoolMinor` and `speed.schoolMajor` apply only while a zone is enabled.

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

See `docs/shots/r8a/route.png` (drawn from the generated world). **4.7 km, about 17 to 20 minutes** (estimate:
about 7.5 minutes of driving at 40 km/h, 5 to 6 minutes at 34 intersections, and about 5 minutes for the three
manoeuvres). The converter finds the path itself: the shortest legal way through 18 points listed in the overrides
file, obeying one-ways and the map's turn restrictions. A test checks every turn on it is legal.

**Changed after review (decision 5):** a three-point turn on Princess St east of 9th Ave N (129 m long, 10.6 m wide,
ends at King Crescent: quiet), and reversing into the back lane that opens onto the north side of Princess St between
7th and 6th Ave N. The route was 4.6 km before; the three-point spur adds about 130 m and the rest is unchanged.

| # | Instruction | What it tests |
| --- | --- | --- |
| 1 | Start at the curb outside the exam centre. Pull out onto 2nd Ave N, southbound. | Pull-out: signal, shoulder check |
| 2 | Change to the left lane (two lanes, one way). | **Lane change** on a two-lane one-way street; three signals |
| 3 | At the signal, turn left onto 25th St E. | **Signalled left turn** from one side of a divided road |
| 4 | At the signal, turn left onto 3rd Ave N, across oncoming traffic. | **Signalled left turn across oncoming traffic** |
| 5 | Turn right onto 26th St E. | Right turn into a residential street |
| 6 | Turn left onto 5th Ave N. | Uncontrolled and stop-sign intersections |
| 7 | Turn right onto Queen St. | Entering a collector from a side street |
| 8 | At the all-way stop, turn left onto 7th Ave N. | **All-way stop**, left turn |
| 9 | At the all-way stop, turn right onto 33rd St E. | Collector driving past side streets; **all-way stop**, right turn |
| 10 | Keep right at the slip lane onto Spadina Cres. | A road with parking lanes; a slip lane; **curves** beside the river |
| 11 | Turn right onto Duke St. | Residential; the zone at the collegiate (off by default) |
| 12 | Turn left onto 9th Ave N. | Residential, beside the school |
| 13 | Turn left onto Princess St. Mid-block, make a three-point turn and come back. | **Three-point turn** |
| 14 | Past 9th Ave, parallel park at the right curb. Then pull out and carry on. | **Parallel parking**; pulling out again |
| 15 | Past 7th Ave, stop beyond the back lane on your right and reverse into it. Then drive out, turning right. | **Reversing** into a back lane |
| 16 | At the stop sign, turn left onto 2nd Ave N. | Stop sign; **left onto a divided road** |
| 17 | Go through the King St signal, then pull over at the curb outside the exam centre. | A signal; pull-over and stop |

**Covered:** residential streets, all-way stops, signalled left turns, a lane change, parallel parking, reversing, a
three-point turn, a divided road, a curved road, a slip lane. **Not covered:** a hill park (the area is flat) and a
railway crossing (the rail lines are west of 1st Ave, outside the core). **The school zone is on the route but
switched off** (decision 8), so with the defaults nothing on the route is a 30 km/h zone until you switch it on.

**Intersections on the route: 34** (6 signal, 15 stop (our default), 10 uncontrolled (our default), 2 allWay, 1 stop). The 25 marked "our default" are the ground
check, in driving order:
- `26th-street-east-x-3rd-avenue-north`: stop assumed on 26th Street East
- `26th-street-east-x-4th-avenue-north`: uncontrolled assumed (yield to the right)
- `26th-street-east-x-5th-avenue-north`: uncontrolled assumed (yield to the right)
- `5th-avenue-north-x-queen-street`: stop assumed on 5th Avenue North
- `6th-avenue-north-x-queen-street`: stop assumed on 6th Avenue North
- `7th-avenue-north-x-king-street`: stop assumed on King Street
- `7th-avenue-north-x-princess-street`: stop assumed on Princess Street
- `7th-avenue-north-x-duke-street`: stop assumed on Duke Street
- `7th-avenue-north-x-duchess-street`: stop assumed on Duchess Street
- `7th-avenue-north-x-lauriston-street`: stop assumed on Lauriston Street
- `7th-avenue-north-x-warburton-street`: stop assumed on Warburton Street
- `33rd-street-east-x-8th-avenue-north`: stop assumed on 8th Avenue North
- `10th-avenue-north-x-33rd-street-east`: stop assumed on 10th Avenue North
- `33rd-street-east-x-edward-avenue`: stop assumed on Edward Avenue
- `dutchess-street-x-spadina-crescent`: stop assumed on Dutchess Street
- `duke-street-x-spadina-crescent`: stop assumed on Duke Street
- `duke-street-x-king-crescent`: uncontrolled assumed (yield to the right)
- `10th-avenue-x-duke-street`: uncontrolled assumed (yield to the right)
- `9th-avenue-north-x-duke-street`: uncontrolled assumed (yield to the right)
- `9th-avenue-north-x-princess-street`: uncontrolled assumed (yield to the right)
- `8th-avenue-north-x-princess-street`: uncontrolled assumed (yield to the right)
- `6th-avenue-north-x-princess-street`: uncontrolled assumed (yield to the right)
- `5th-avenue-north-x-princess-street`: uncontrolled assumed (yield to the right)
- `4th-avenue-north-x-princess-street`: uncontrolled assumed (yield to the right)
- `2nd-avenue-north-x-princess-street`: stop assumed on Princess Street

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
| **(a) World v2 and the converter. Built 2026-12-07.** | The street-and-junction world format. `scripts/osm-world.mjs` with the corrections file. The core converted. A top-down debug picture drawn from the world file. **Also: the start-card label fix ("R3 VIEWS · ROUTE 1") and the "© OpenStreetMap contributors" credit in the menu and credits.** | A picture of the generated world beside `coverage.png`; the converter's tests | **Fable** (the format decides everything after it) |
| **(b) Lane graph on real streets. Built 2026-12-07.** | The general lane-graph generator: curves, skewed and non-four-way junctions, one-ways, multi-lane roads with lane-change links, turn restrictions. The people network from OSM sidewalks and crossings. `laneGraphCheck` passing. | The lane and people networks drawn over the map; the checks and the count of junctions by kind | **Fable** |
| **(c) Roads you can see. Built and accepted 2026-12-07.** | The road mesh builder: swept streets, junction surfaces, curbs, sidewalks, medians, markings, tiles. Driving the player's car on it (no traffic, no rules). | Bookmark screenshots at five real places; draw calls and triangles; **you drive it** | **Fable** for junction surfaces; Opus could do markings and tiles |
| **(d) Buildings and the street scene. Built 2026-12-07.** | Houses fitted to footprints, garages, downtown blocks, the exam centre, backdrop; trees, furniture, parked cars on real curbs. | Screenshots; counts; **your benchmark on Low and Medium** | **Opus** |
| **(e) Traffic on the real map** | The (c1)/(c2) AI on the generated graph: lane changes, one-ways, yields and uncontrolled intersections, spawning near the player. Soak tests over many seeds. | Soak numbers; screenshots of traffic at a skewed junction, on a one-way, changing lanes | **Fable** |
| **(f) Traffic lights** | Signal models and pedestrian heads; the controller and timing plans; AI obeying signals; protected and permissive lefts. Player rules only as you decide from section 6. | Screenshots of each signal state, a permissive left, a protected left; tests for each rule you approve | **Fable** for the controller, the AI and the rules; **Opus** for the models |
| **(g) The route and the examiner** | Detectors re-based on the lane graph and the route (stop lines, zones, parking, lane position). The 4.6 km route with spoken-style instructions on the HUD. Scripted drives: careful scores 0, each fault has a failing drive. | Score sheets from scripted drives; **you drive the test** | **Fable** for the detectors; Opus for the HUD |
| **(h) Performance and polish** | Far-distance limits, tile tuning, shadows downtown, load time. Then the grid town retires to a test fixture. | Your benchmark, before and after; first-load size | **Opus** |

After R8: R6 (c3) pedestrians and (d) animated people, on this map.

## Stage (a) as built (2026-12-07)
- **Format:** `src/world/streetWorld.ts`. Streets run junction to junction, with a cross-section for each piece and a
  note of where each value came from (map, default, override). Junctions carry their arms, each arm's control and the
  map's turn restrictions.
- **Converter:** `src/world/osm/convert.ts`, a pure function. `npm run world:update` downloads and rebuilds;
  `npm run world:osm` rebuilds; `npm run world:picture` draws it.
- **The core, from map state 2026-12-07T21:20:36Z:** 193 streets (24.0 km), 81 intersections, 45 back lanes
  (10.5 km), 779 houses, 459 garages and sheds, 229 blocks, the exam centre, 409 backdrop buildings,
  182 sidewalk lines, 146 crossing lines, 137 crossing points, 82 trees.
- **Controls:** 17 signalised, 2 all-way stops, 30 with stop signs, 3 yields, 29 uncontrolled.
  **22 are from the map; 59 are our defaults** and are flagged `needsCheck`.
- **From the map, by street length:** lanes 54 %, speed limit 36 %, width 40 %, parking 9 %, sidewalks 85 %.
  The rest are defaults.
- **Differences from the plan above:**
  - The plan counted 85 junction clusters in the core. The world has 81 intersections: the west edge now follows 1st Ave N
    instead of a straight line, and forks that are not intersections (a divided road starting, a slip lane leaving)
    are no longer counted.
  - Each traffic signal and stop sign in the map is given to its nearest junction only. The plan's count let one
    sign mark two neighbouring junctions.
  - Turn restrictions: 8 are kept. The others in the core sit on nodes inside a merged junction or name a median
    link that was folded into it; stage (b) must look at those again when it draws turn paths.
- **Not in the world yet:** parking aisles and driveways (the pay lot beside the office among them), building parts
  mapped as relations (3), street lamps and bus stops. Stage (d) decides which it needs.

## Stage (b) as built (2026-12-07)
- **Generator:** `src/world/streetLaneGraph.ts`, pure. It makes the same `LaneGraph` the grid town has, from world
  format v2. `npm run world:lanes` draws it and prints the checks. Nothing in the game loads it yet.
- **Movements come from the map.** The converter now lists, for every junction, each movement the map allows
  (`junction.moves`), by walking through the junction's inner links and obeying one-way flow and every turn
  restriction, including those on nodes inside a merged junction (the ones stage (a) had to skip). U-turns round a
  median and hairpins back down a road that forks at under 25 degrees are left out. 712 movements.
- **Lanes:** each street's centre line with sharp bends rounded (12 m), moved sideways per lane. Lane width from the
  street's width less its parking, kept between 2.8 and 3.7 m. One-way streets carry lanes one way only.
- **Junctions of any shape:** each lane stops at a setback found from where the curbs of neighbouring legs meet, plus
  room for the crosswalk and stop line. A path joins lanes for each movement: left turns from the left lane, right
  turns from the right lane, straight on from every lane. Speeds come from the curve (2.5 m/s² sideways).
- **Holds:** stop, signal, yield, and a new one, `uncontrolled` (yield to the right), plus the crosswalk.
- **Lane changes:** 48 stretches between neighbouring lanes, none in the last 25 m before a junction.
- **Numbers:** 81 intersections (17 signal, 2 all-way, 30 stop, 3 yield, 29 uncontrolled) and 6 joins with no cross
  street. By legs: 1 with two, 31 with three, 47 with four, 1 with five (25th and Spadina), 1 with seven (33rd and
  Warman). 39.2 km of lanes in 390 pieces; 766 paths through junctions (310 straight, 224 left, 232 right); 1,436
  conflict points (868 crossing, 568 merging); lane ends holding: 91 signal, 49 stop, 5 yield, 106 uncontrolled;
  32 entries, 32 exits, 3 dead ends.
- **People:** the map's 398 sidewalk pieces, 259 crossings and 328 paths, split where they meet; 59 sidewalks generated
  where the street has one and the map drew none; 68 crossings generated across legs the map gave none; 219 short
  links. 41.8 km, 90.7 % of it in one connected piece (23 pieces in all).
- **Checks** (`streetLaneGraphProblems`, 0 problems): every node has a way in and out and is reachable; every lane of
  every street exists and runs the legal way; every allowed movement has a path and no other has one; every arriving
  lane leads somewhere; holds match the arm's control; paths meet their lanes without a kink and stay in the junction;
  every crossing pair of paths has a conflict point; lane changes join neighbours; generated crossings meet traffic.
- **Tunables** are data in `saskatoon-overrides.json` under `lanePlan` (14 numbers), copied into the world file.
- **Left for later stages, on purpose:** back lanes, driveways and parking spaces are not in this graph (stage (d),
  with the lots). Whether a turning path clears the curb is not checked: there is no curb until stage (c) builds
  the junction surfaces. Signal phases are stage (f). The game's AI does not use lane changes or `uncontrolled` yet.
- **Known rough spots:** see docs/STATUS.md.

## Stage (c) as built (2026-12-07)
- **To see it:** open the game with `?world=saskatoon` (there is a link on the start card). The real streets load in
  place of the practice town, with the player's car at the curb outside the exam centre. It is a **free drive**: no
  traffic, no people, no rules, no score, no end. The practice town and its route are unchanged.
- **Surface plan:** `src/world/streetSurface.ts`, pure, built from the world file and the stage (b) lane graph. Each
  street is a strip of cross-sections from one junction's edge to the next. Each junction is one outline: every
  arm's mouth joined to the next by a rounded corner (5 m). Two carriageways of one road that run together are merged,
  a median end is a straight edge, and a narrow street that joins inside the width of a wider one (the one-lane piece
  at the 2nd Ave / 3rd Ave fork) does not notch the outline. 193 strips, 87 junction outlines, 724 curb lines, 994
  sidewalk and path pieces, no problems reported.
- **Painted lines** come from the lane graph's own lane lines, so paint and paths cannot disagree: 49 yellow centre
  lines (double solid with four lanes or more, dashed otherwise; residential streets have none), 102 white lane
  lines (dashed 3 m on, 6 m off; solid for the last 25 m before a junction), 109 stop lines, 187 crosswalk lines at
  marked and signalled crossings.
- **Mesh:** `src/render/realStreetGeometry.ts` (pure) and `src/render/streetScene.ts`. Asphalt with wheel-track wear
  per lane, junction slabs, curb face and top, a level grass verge 6 m wide that falls to open ground, sidewalks and
  paths (1.5 m and 2 m), back lanes (5 m), paint. Cut into 400 m ground tiles: 41 tiles, 99 meshes, 149,788
  triangles for the whole core. One sheet of open ground under everything.
- **Paths tidied (your request):**
  - Where a road forks, its lanes are shared out left to right in the order the ways on lie across the road. At 25th
    and Spadina the left lane of 25th St carries on along 25th St and the ramp to the bridge leaves from the right
    lane; before, both lanes went both ways and crossed.
  - A one-lane ramp joining a wider road takes the lane straight ahead of it (Spadina Cres joining 25th St westbound
    now enters the near lane and no longer cuts across the other).
  - Turning cars first cross the stop line and crosswalk, then turn, and are straight again before the crosswalk on
    the way out.
  - **Paths from one arm that cross each other inside a junction: 0** (it was 2: 25th and Spadina, and 3rd Ave N at
    Lauriston St). Paths from different arms still cross: that is what a junction is, and each such pair has a
    conflict point.
  - 33rd and Warman: nothing from one arm crosses, every path is on the asphalt, the median ends no longer poke
    into the junction. It is still one very large signalled junction with long paths (up to about 97 m).
- **Curb check (your request):** `curbClearance` walks every lane and turning path at 1 m steps and measures the gap
  to the nearest curb. A car is 1.8 m wide, so a path centre needs 0.9 m. **No path leaves the asphalt** (the first
  run had 154 cases; fixes: corner radius 5 m, the straight lead-in on turns, a setback at dead ends, the outline
  fixes above). **10 of 1,153 paths pass within 0.9 m of a curb. None is on the test route.**

  | Path | Where | Gap from path centre to curb |
  | --- | --- | --- |
  | turn, straight on | Spadina Cres at the bridge ramp link (683, 680) | 0.19 m |
  | lane | Spadina Cres piece 07, under the bridge (648, 734) | 0.26 m |
  | 2 lanes | Spadina Cres piece 05 (676, 694 and 667, 699) | 0.45 m |
  | 2 turns, straight on | the same ramp link (680, 685) | 0.45 m |
  | turn, straight on | 25th St E at 4th Ave N (133, 527) | 0.71 m |
  | turn, straight on | 33rd St E at 2nd Ave N (55, -666) | 0.73 m |
  | lane | University Bridge piece 02 (653, 731) | 0.85 m |
  | turn, left | 33rd St E at 2nd Ave N (59, -674) | 0.86 m |

  Six of the ten are in the knot of ramps where Spadina Cres passes the University Bridge: the map draws those
  one-lane ramps close together and their default widths (5 m) overlap. They need widths set by hand in the
  overrides file, or your say that the ramps can be left out. The check covers the path of the car's centre; it does
  not model the rear wheels cutting inside on a tight turn.
- **Override added:** the yield at the 2nd Ave N / 3rd Ave N fork now faces the one-lane northbound piece ("Overrides
  in force", above). School zone and route: unchanged, as you decided.
- **Tunables** are data in `saskatoon-overrides.json`: `surfacePlan` (15 numbers and the list of street classes that get a centre line) and five more in `lanePlan`
  (`cornerMargin` 5, `joinSetback` 7, `goreSetback` 10, `deadEndSetback` 6, `turningCircleMax` 120).
- **Commands:** `npm run world:surface` draws the plan pictures and prints the surface problems, the curb list and
  the same-arm crossings (about 2 minutes). `e2e/saskatoon.spec.ts` renders the eleven bookmarks on all three
  presets and fails if any passes 300 draw calls.
- **Numbers changed from stage (b)** by the tidying: 763 paths through junctions (308 straight, 224 left, 231 right),
  1,429 conflict points (865 crossing, 564 merging), 47 lane-change stretches, 36.9 km of lanes.

### Draw calls and triangles at the five places (headless; counts only, not frame rate)
Whole frame, mirrors and shadow passes included. Roads only: there are no buildings, trees, signs or traffic yet.

| Bookmark | Low calls / triangles | Medium calls / triangles | High calls / triangles |
| --- | --- | --- | --- |
| 1 Exam centre, seat | 53 / 134,816 | 175 / 591,209 | 210 / 803,113 |
| 2 Downtown signal, seat | 39 / 84,079 | 144 / 452,395 | 175 / 635,074 |
| 3 City Park, seat | 55 / 113,330 | 174 / 546,567 | 200 / 740,152 |
| 4 33rd and Warman, seat | 46 / 105,120 | 146 / 494,919 | 173 / 690,607 |
| 5 Spadina by the river, seat | 59 / 100,482 | 177 / 488,091 | 198 / 653,752 |
| 1 Exam centre, chase | 56 / 136,780 | 131 / 394,469 | 138 / 498,816 |
| 2 Downtown signal, chase | 41 / 85,809 | 99 / 281,941 | 104 / 371,348 |
| 3 City Park, chase | 48 / 113,112 | 112 / 335,463 | 117 / 434,174 |
| 4 33rd and Warman, chase | 43 / 89,283 | 102 / 288,463 | 109 / 389,746 |
| 5 Spadina by the river, chase | 60 / 102,048 | 138 / 321,239 | 141 / 409,810 |
| 6 Whole core from above | 106 / 186,031 | 229 / 439,967 | 226 / 439,964 |

- With 200 m tiles (the plan's first figure) High in the seat was 275 calls at City Park: too close to the 300 limit
  with nothing but roads. 400 m tiles brought it to 200. **Roads alone already use two thirds of the High call
  budget in the seat**, because each mirror and each shadow cascade draws the tiles again. Stage (d) must add
  buildings and trees as instanced or merged meshes per tile, and will likely need the mirrors and far cascades to
  skip distant tiles.
- Triangles in the seat on Medium (450,000 to 590,000) are high for roads only. The same cause: the tiles are drawn
  once per mirror and per shadow cascade. To be cut in stage (d) once your frame rates say how much room there is.

## Stage (d) as built (2026-12-07)

### Before (d): your three answers, and the cost of the roads
- **Under-bridge Spadina left out.** `leaveOut` in `saskatoon-overrides.json` lists five OpenStreetMap ways: Spadina
  Cres where it passes under the University Bridge, and the ramp down to it. They are not built at all (no stubs
  were needed: the streets that remain all still connect). The link from 25th St onto Spadina Cres northbound stays;
  it is at street level. To be added back when the world has elevation.
- **Corner radius by class.** `lanePlan.cornerRadius` in the overrides: 5 m residential and unclassified, 9 m
  tertiary (Spadina, Queen, 7th Ave, the collector parts of 2nd and 3rd Ave), 10 m secondary (2nd Ave N, 33rd St,
  Warman, the arterial parts of 1st, 3rd and 4th Ave), 12 m primary (25th St). A corner takes the larger of its two
  streets. Idylwyld is outside the driveable core. One more street is squeezed by the larger corners
  (`princess-street-03`); eight in all.
- **Curbs you feel** (`src/sim/curb.ts`, pure). Each tick the four wheels are tested against the same surface plan
  that is drawn. A wheel crossing a curb, up or down, jolts the body (1.6° per wheel, dying away) and takes up to
  10 % of the speed; wheels off the road drag (3 m/s² with all four off); the body rides higher by the wheels' share
  of the curb height. Mounting the curb is marked once under the existing rule `lane.curb` ("Wheels over the curb",
  3 points, in a pack already marked `placeholder: true`), and again only after all four wheels have been back on
  the road for a second. Hooks for R4: `sim.curb.hits` (wheel strikes) and `sim.curb.scrape` (a wheel up, car
  moving). Four numbers in `tuning.ts` (vehicle group): `curbHitLoss`, `curbDrag`, `curbJoltDeg`, `curbJoltDecay`.
  **You have to drive it: I cannot judge the feel.**
- **Curb cuts.** Where a back lane crosses a curb the curb is left out for the lane's width and the asphalt ramps
  from road level to the curb top over 1.2 m: 92 cuts for 45 back lanes, one of them at the reversing spot on
  Princess St. A back lane is drivable ground, so entering one is not a curb strike. Driveways use the same code
  (`world.driveways`), but **the map has no driveways in the core and I have generated none**: City Park's houses
  are served from the back lanes.
- **Roads cost less.** Road tiles and the ground sheet no longer cast shadows (they only receive). Each mirror
  draws only the road tiles within `mirrorRange` (150 m, in the F1 panel).

  Draw calls, roads only, before and after (headless counts):

  | Bookmark | Low before / after | Medium before / after | High before / after |
  | --- | --- | --- | --- |
  | 1 Exam centre, seat | 53 / 49 | 175 / 164 | 210 / 191 |
  | 2 Downtown signal, seat | 39 / 36 | 144 / 138 | 175 / 163 |
  | 3 City Park, seat | 55 / 52 | 174 / 158 | 200 / 176 |
  | 4 33rd and Warman, seat | 46 / 41 | 146 / 132 | 173 / 147 |
  | 5 Spadina by the river, seat | 59 / 57 | 177 / 167 | 198 / 184 |
  | 1 Exam centre, chase | 56 / 52 | 131 / 121 | 138 / 120 |
  | 2 Downtown signal, chase | 41 / 38 | 99 / 93 | 104 / 92 |
  | 3 City Park, chase | 48 / 44 | 112 / 105 | 117 / 104 |
  | 4 33rd and Warman, chase | 43 / 38 | 102 / 93 | 109 / 92 |
  | 5 Spadina by the river, chase | 60 / 58 | 138 / 133 | 141 / 132 |
  | 6 Whole core from above | 106 / 105 | 229 / 227 | 226 / 224 |

  Triangles in the shadow maps fell from 23,000 to 34,000 (Low) to 11,824, which is the player's car alone; on
  Medium from about 105,000 to 66,066. **The saving in calls is modest (5 to 15 %)**: what is left in the seat views
  is mostly the player's own car and cabin, drawn again for each mirror and shadow cascade, not the road.

### The street scene
- **Buildings on the real footprints** (`src/render/realLayout.ts`, pure; drawn by the existing `Houses` batch):
  - 918 houses (139 of them backdrop): the house model whose shape is nearest the footprint, turned to face the
    nearest street, scaled 0.7 to 1.3 to fit inside the footprint. Colours and cladding from the practice town's
    own schemes, seeded by the building's map id.
  - 534 garages (81 backdrop): a garage of the footprint's own width and depth (to the half metre), its door toward
    the back lane where one is within 14 m, else the street.
  - 417 blocks (189 backdrop): the footprint pushed up to its height, brick or stucco, a band of windows per storey,
    a flat roof with a cap. Backdrop blocks have no windows.
  - **The exam centre:** the office's own footprint, pale stucco with dark blue trim, glazed doors under a flat
    canopy on the wall that faces 2nd Ave N, and a board reading "DRIVER EXAM CENTRE". No agency name, no logo.
  - 8 footprints under 8 m² (sheds) are not built.
  - Nothing is drawn beyond `houseDrawRange` (450 m; blocks 1.6 times as far), times the preset's detail range.
- **Backdrop:** the 103 streets outside the driveable core are flat asphalt with no curbs or paint; backdrop houses
  stay at their lowest detail.
- **Trees** (`src/render/realTrees.ts`, pure; drawn by the existing `Trees`): 2,485. Boulevard elms in rows along
  both sides of residential, collector and secondary streets, 1.7 m behind the curb, 11 to 17 m apart (1,732); the
  76 trees the map marks; 677 scattered through the parks. None on a road, in a curb cut or against a building.
- **Street furniture** (`src/world/streetScenery.ts`, pure; drawn by the existing `Furniture`): 601 street lights
  staggered side to side, 145 hydrants, 239 poles with wires down the back lanes.
- **Parked cars** (same module; drawn by the existing `Parked`): 471 at the curbs of the residential streets, with
  the practice town's models, colours, gaps and share of curb, facing the way their side of the street flows; none
  within 9 m of a junction, in a curb cut or within 14 m of the start.
- **Not in this stage:** signs, signals, traffic, people (stages (e) to (g)).

### Counts at the bookmarks with the scene (headless; not frame rate)
Calls / triangles (triangles in the shadow maps). The stage (c) columns are the roads alone, after the cost cut.

| Bookmark | Low: roads, then with the scene | Medium: roads, then with the scene | High with the scene |
| --- | --- | --- | --- |
| 1 Exam centre, seat | 49 → **69** / 252,855 (80,006) | 164 → **209** / 1,013,448 (291,694) | 246 / 1,157,049 |
| 2 Downtown signal, seat | 36 → **48** / 135,015 (56,952) | 138 → **173** / 651,913 (129,406) | 206 / 831,152 |
| 3 City Park, seat | 52 → **65** / 332,444 (151,132) | 158 → **195** / 1,322,765 (509,139) | 224 / 1,643,266 |
| 4 33rd and Warman, seat | 41 → **68** / 152,871 (50,379) | 132 → **196** / 712,248 (186,213) | 218 / 844,426 |
| 5 Spadina by the river, seat | 57 → **72** / 255,411 (88,097) | 167 → **204** / 955,404 (269,725) | 228 / 1,084,666 |
| 1 Exam centre, chase | 52 → **71** / 211,304 (59,066) | 121 → **155** / 664,266 (217,673) | 161 / 701,169 |
| 2 Downtown signal, chase | 38 → **50** / 164,960 (72,431) | 93 → **114** / 410,729 (151,992) | 116 / 441,975 |
| 3 City Park, chase | 44 → **57** / 318,923 (140,350) | 105 → **128** / 986,667 (451,362) | 134 / 1,172,996 |
| 4 33rd and Warman, chase | 38 → **64** / 165,625 (63,677) | 93 → **141** / 430,846 (170,171) | 145 / 475,523 |
| 5 Spadina by the river, chase | 58 → **71** / 252,580 (96,342) | 133 → **155** / 686,603 (245,518) | 159 / 724,578 |
| 6 Whole core from above | 105 → **123** / 646,374 | 227 → **260** / 1,888,771 | 256 / 1,822,692 |

Read against the budget:
- **Draw calls are fine**: the whole scene adds 12 to 27 calls on Low and 21 to 64 on Medium, because every kind
  of object is one batch. Everything is under the 300 limit (the worst driving view is 246, on High).
- **Triangles are the risk, and I cannot tell you whether it is a real one.** A City Park street from the seat on
  Medium is 1.32 million triangles a frame, 509,000 of them in the shadow maps and the rest partly drawn again in
  the mirrors. Low at the same place is 332,000. I have no frame rate for either, and none for the practice town
  to compare with. Only your benchmark says whether these hold 60.
- If they do not, in the order I would try: houses and trees out of the far shadow cascade on Medium; a shorter
  `houseDrawRange`; a lower-detail tree sooner. The last two are numbers in the F1 panel; the first is a small
  change in `src/render/shadows.ts`.
- The road surface grew from 41 tiles and 149,788 triangles to 56 tiles and 157,734 (the tile is 400 m now, and
  the curb cuts and backdrop roads were added).

### What falls short
- **The world stops at the edge of the box.** Looking south across 25th St from the downtown bookmark there is
  grass to the horizon where downtown should be; the same to the west past Idylwyld. There is no skyline.
- **No river.** East of Spadina Cres is flat grass with scattered trees. No water, no bank, no bridge. The
  river's outline is in the world file; nothing draws it yet.
- **Blocks are boxes.** Extruded outlines with one flat dark rectangle per storey and bay: no glass reflection, no
  shopfronts, no doors except on the exam centre, no roof plant, one height per building. They read as
  placeholders, and downtown is made of them.
- **The exam centre** is a large pale block with a canopy and a board too small to read from the car. It is
  identifiable only if you know where to look.
- **Houses are the practice town's nine models** scaled to each footprint, so City Park's real variety (old
  two-storey houses, apartment blocks between them) is missing, and a stretched model shows it. Lots have no
  fences, hedges, paths to the door, driveways or garden trees: houses sit on open grass.
- **No driveways at all.** The map has none in the core and I generated none.
- **Furniture is thin:** lights, hydrants and back-lane poles only. No mailboxes, bins, benches, bus stops,
  parking meters or bike racks. Street lights stand in the verge at a fixed spacing, not where the real ones are.
- **Boulevard trees are one species at an even spacing** on every residential street; the real canopy is not
  mapped. Park trees are a seeded scatter.
- **Parked cars and buildings do not stop the car** in the free drive: you pass through them. Only curbs are felt.
- **Parked cars are on residential streets only**; downtown curbs are empty, and nothing is parked in the car parks.
- **Sidewalks** are still flat ribbons that overlap at corners and do not ramp at crossings.
- **The view from above** draws only what is within range of the camera, so most houses and trees are missing in
  it. It is a diagnostic.
- **The mount is scored but you cannot see the score** in the free drive: there is no examiner sheet on this map
  until stage (g). The mark is in the event log (and in the tests).
- Two turning paths pass within 0.9 m of a curb (33rd St E at 2nd Ave N, 0.60 m; the one-lane piece of 3rd Ave N
  at the fork, 0.67 m). Eight short streets are squeezed between close junctions.
- Still flat, still no signs, signals, traffic or people.

## Performance pass before stage (e) (2026-12-08; measured on the reference machine)
Asked by the user after accepting stage (d): measure, find the 34.7 ms frames, cut the cost. Stage (e) not started.

**Method.** `npm run perf` (`scripts/perf-run.mjs`): the installed Chrome, visible, a fresh temporary profile each
run, pinned to one adapter with `--use-adapter-luid`. Screen 1920×1080 at 125 %, 144 Hz, vsync on, plugged in. The
page is opened with `?perf=1`, which switches on a probe (`src/render/passProbe.ts`): GPU time per pass from
`EXT_disjoint_timer_query_webgl2`, the page's own time per pass, draw calls and triangles per pass, and per frame the
counts of compiled shaders, textures and geometries and the script heap. Driver's seat throughout (the heavier view:
mirrors). Standing: 10 s at each place after 4 s to settle. Driving: a route follower carries the car round the whole
4.7 km route at 50 km/h, 20 km/h through corners (about 6 minutes). Frame times come in steps of 6.9 ms (144 Hz),
so "13.9" is two refreshes and "27.8" is four. Raw logs: `artifacts/perf/` (not committed).

### What caused the long frames
In every long frame of both "before" runs the counters were flat: **no shader compiled, no texture or geometry
created, no jump in the script heap (no garbage collection). Nothing loads while driving** (all of it loads before
Start). The two causes:
1. **Three.js walked every building, tree, car and pole in every pass.** A `BatchedMesh` culls for itself by reading
   each instance's matrix, moving its bounding sphere, testing it and sorting the survivors, for each of the seven or
   eight passes of a frame (three mirrors, two shadow maps, the main view, ambient occlusion). With about 9,000
   instances that was most of the page's 6.7 ms a frame, and where many trees are in view (Spadina Cres by the parks)
   single frames took 13 to 27 ms of script: 21 frames over 25 ms on the AMD chip's drive, all of them there.
2. **The temperature gauge.** It lights one more segment every 11.25 s for the first 90 s of a drive, and each one
   redrew and re-uploaded the whole instrument picture with its mipmaps: 20 to 26 ms in Chrome's graphics process on
   the AMD chip (seen in a browser trace), a 27.8 or 34.7 ms frame each time, on any preset. A benchmark run soon
   after Start meets two or three of them. This is the 34.7 ms you read.

Why you read 72 fps: Medium on the RTX costs about 7 ms of GPU and cost about 7 ms of script, each just over one
6.9 ms refresh, so with the F1 panel open (more script) every frame took two refreshes: 144 / 2 = 72.

### What changed
- **`src/render/batchCull.ts`:** each instance's bounding sphere is worked out once and the instances are sorted into
  96 m ground cells; a pass tests cells, then the instances in the cells it sees. Houses, trees, furniture and parked
  cars all use it. What is drawn is the same set as before (a test compares it with Three.js's own answer from 40
  cameras). Near things are still drawn first in the main view; without that the AMD chip's main pass cost 0.3 ms more.
- **The road is one mesh per material** (4 draw calls a pass, was 30 to 40). All 158,000 road triangles now go
  through every pass, so the triangle count is **higher** than before; the time is lower.
- **The temperature bar's lit segments are drawn by the gauge shader**, like the needles. The picture is uploaded
  only when the gear, the low-beam lamp or the bulb check changes.
- `mirrorRange` for road tiles (stage (d)) is gone with the tiles; the mirrors' own reach (150 m) is unchanged.
- Pictures: `docs/shots/r8-perf/`, each bookmark `-before.png` (stage (d)) and `-after.png`.

### Before and after
Calls are the mean per frame with the most in any frame in brackets. GPU columns are milliseconds per frame.

**Medium on the RTX 3050 Ti** (drawing buffer 1920×912)

| Place | | fps | 95th pct ms | worst ms | frames over 25 ms | draw calls | triangles | script ms | GPU ms | main | shadows | mirrors | amb. occlusion | other effects |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Exam centre, standing | before | 131.5 | 13.9 | 14.1 | 0 | 206 (219) | 1.01 M | 6.68 | 7.19 | 1.95 | 0.52 | 0.40 | 3.61 | 0.71 |
| | after | 135.1 | 13.8 | 14.1 | 0 | **133 (143)** | 1.38 M | 4.70 | 7.00 | 1.81 | 0.42 | 0.50 | 3.57 | 0.71 |
| City Park (Princess St), standing | before | 129.3 | 13.9 | 27.8 | 1 | 195 (207) | 1.33 M | 6.85 | 7.32 | 1.96 | 0.60 | 0.48 | 3.56 | 0.72 |
| | after | 133.4 | 13.9 | 14.0 | 0 | 132 (143) | 1.78 M | 4.79 | 7.09 | 1.77 | 0.50 | 0.59 | 3.51 | 0.71 |
| 33rd and Warman, standing | before | 131.9 | 13.9 | 20.8 | 0 | 191 (204) | 0.67 M | 6.63 | 7.09 | 1.89 | 0.49 | 0.46 | 3.51 | 0.73 |
| | after | 141.8 | 7.1 | 14.0 | 0 | 129 (142) | 1.11 M | 4.59 | 6.64 | 1.61 | 0.37 | 0.56 | 3.39 | 0.72 |
| Driving the route | before | 123.3 | 13.9 | 27.9 | 2 | 222 (325) | 1.24 M | 7.20 | 7.67 | 2.14 | 0.56 | 0.50 | 3.73 | 0.74 |
| | after | 132.9 | 13.8 | **21.0** | **0** | 131 (150) | 1.62 M | 5.39 | 7.13 | 1.83 | 0.44 | 0.58 | 3.55 | 0.72 |

**Low on the built-in AMD Radeon** (drawing buffer 1536×730; no ambient occlusion or effects on Low)

| Place | | fps | 95th pct ms | worst ms | frames over 25 ms | draw calls | triangles | script ms | GPU ms | main | shadows | mirror |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Exam centre, standing | before | 106.1 | 14.0 | 20.8 | 0 | 84 (104) | 0.29 M | 5.02 | 7.60 | 7.34 | 0.16 | 0.09 |
| | after | 102.6 | 14.0 | 27.7 | 1 | 51 (67) | 0.42 M | 4.12 | 7.93 | 7.55 | 0.16 | 0.22 |
| City Park (Princess St), standing | before | 101.7 | 14.0 | 35.2 | 1 | 80 (97) | 0.38 M | 5.19 | 8.04 | 7.71 | 0.22 | 0.11 |
| | after | 98.0 | 14.0 | 20.7 | 0 | 49 (65) | 0.54 M | 4.33 | 8.40 | 7.93 | 0.23 | 0.24 |
| 33rd and Warman, standing | before | 111.1 | 14.0 | 27.7 | 1 | 80 (96) | 0.19 M | 4.93 | 7.17 | 6.96 | 0.12 | 0.09 |
| | after | 109.8 | 13.9 | 14.3 | 0 | 49 (65) | 0.35 M | 3.90 | 7.29 | 6.93 | 0.14 | 0.23 |
| Driving the route | before | 108.5 | 14.0 | 41.9 | 21 | 93 (153) | 0.39 M | 5.34 | 7.34 | 7.06 | 0.18 | 0.10 |
| | after | 104.3 | 14.0 | **21.0** | **0** | 49 (68) | 0.51 M | 4.26 | 7.79 | 7.39 | 0.18 | 0.22 |

The practice town, same build, standing at its start: Medium on the RTX 117.1 fps (GPU 8.13 ms, 148 calls, 2.35 M
triangles); Low on the AMD chip 78.7 fps (95th percentile 20.8 ms, GPU 10.5 ms). The real map is now the lighter of
the two.

Against the targets:
- **Medium at the exam centre under 180 draw calls: met**, 133 (143 at most).
- **Worst frame under 25 ms while driving: met** on both, 21.0 ms, with no frame over 25 ms in either six-minute drive.
- **Low on the AMD chip at 60 fps with the 95th percentile under 16.7 ms: met**, 98 to 110 fps and 14.0 ms. It was met
  before as well; what changed is the worst frames.

What did not get better, or got worse:
- **Average frame rate on the AMD chip fell 1 to 4 fps** (GPU 0.1 to 0.45 ms more a frame). The road as one mesh costs
  that chip about 0.1 ms in the mirror and 0.2 to 0.3 ms in the main view. Low is limited by the GPU's main pass
  (7 to 8 ms), which this pass did not reduce. See trade-off 3.
- **Triangles rose by about 0.4 M on Medium** and 0.13 M on Low, all of it the road in passes that used to cull its
  tiles. Mirror passes now draw more triangles, not fewer; they cost 0.1 ms more GPU on each chip.
- **Medium still sits on the edge of 144 Hz:** 7.0 ms of GPU against a 6.9 ms refresh, so most frames take one refresh
  and some take two (95th percentile 13.8 ms). Ambient occlusion is half of that GPU time.
- One 27.7 ms frame standing at the exam centre on the AMD chip in the final run, with normal script and GPU time.
  A run an hour earlier of nearly the same build had none. Not explained.
- Shadows were left alone: they cost 0.4 ms on the RTX and 0.16 ms on the AMD chip, so there was nothing to win.
- One final RTX run was thrown away and repeated: Chrome dropped to 1 frame a second for a minute with normal script
  and GPU times (window hidden or screen locked).

### Visible trade-offs: declined (user, 2026-12-08), held in reserve
1. **Ambient occlusion on Medium.** It is 3.5 of Medium's 7.0 ms on the RTX (measured). Off, or drawn at half
   resolution (softer contact shadows; saving not measured), Medium would hold 144 Hz. At a 60 fps target it is not needed.
2. **Mirrors on Medium taking turns**, one a frame (each refreshed every third frame, now every second). Evens out the
   frames (they alternate between one mirror and two) and takes about 15 calls off the worst frame. Mirror pictures
   update a third less often. Not measured.
3. **The road in 800 m blocks instead of one mesh.** Measured: the AMD chip gets about 2 fps back (104.8 / 100.9 /
   112.0 standing, 106.7 driving), but Medium at the exam centre goes to 177 calls (191 at most), over your 180.
4. **Shorter draw distances** (`houseDrawRange` 450 m, trees 600 m, a limit for parked cars, which have none). Things
   would appear later on the long straight streets. Not needed for any target now.
5. The four Low savings measured in R6 (shadows off, render scale 0.85, detail distance 0.45, clear coat off) still
   stand, still not applied.

Noticed, not changed: the temperature gauge ends full and red ("H") after 90 s, because "warm" is drawn as 8 of 8
segments and anything over 0.9 is drawn as a warning. It was so before this pass.

## Stage (e) as built (2026-12-08)

The (c1)/(c2) traffic AI of the practice town, driving the stage (b) lane graph of the real streets. Nothing about
the practice town changed: its recorded drives and bookmark pictures are identical.

### How it fits together
- `src/sim/streetTraffic.ts` (new) builds, once, the traffic's view of a street world: the `TrafficMap` of the lane
  graph (340 junction entries, 88 junction boxes, each box the junction's own outline, since a skewed junction is not
  a rectangle), 1121 places a car may come in, and the buildings as sight blockers in 40 m cells. About 0.35 s.
- `src/sim/traffic.ts` is the same AI. What is new in it is used only when the map says it is a street world.
- `src/main.ts` hands that map to the free drive; `step.ts` runs traffic and the traffic detectors there.

### Controls, as data
| In the world data | The AI | The player |
| --- | --- | --- |
| stop sign, all-way stop | full stop, first stopped goes first, ties to the right | marked |
| yield sign | goes without stopping, after everyone who has neither a yield nor a stop | marked |
| uncontrolled | yields to the vehicle on its right; a four-way stand-off is broken after the patience of the lowest-numbered car | marked |
| signal, while `lanePlan.signalStandIn` is `"allWayStop"` | as an all-way stop | **not marked** for stopping or right of way; collisions still are |

The stand-in is one line in `src/world/saskatoon-overrides.json`. The converter copies it to the world, the lane
graph puts `standIn` on each signal hold, and the traffic map turns that into `stops: true, scored: false` on the
entry. **Stage (f) removes the line.** Junction controls come from the world data and its overrides only: change a
junction in the overrides, run `npm run world:osm`, and both the AI and the marking follow.

### Coming and going
- In: on a plain stretch of lane 120 to 260 m from the player (`spawnDistance`, `spawnFar`), with room in the lane,
  and only where a building blocks the line from the player's eye to the car's middle and both its ends
  (`sightTrust` 250 m: beyond that, distance and haze are trusted instead).
- Out: more than 300 m away and hidden, or more than 500 m away (`retireDistance`, `retireFar`); never from inside a
  junction. Also where a lane runs off the edge of the data.
- Routes are made six junctions ahead at a time, at random among the movements the lane graph allows, and never end.
- Count: the preset's car count times the difficulty's share, as in the practice town.

### Lane changes
A route that needs the lane beside it plans the change on a lane stretch before the junction. The car signals for
`laneChangeSignal` (2 s), then waits for a gap: `laneChangeGap` (1.2 s) to the car behind in the new lane, which must
not need more than `laneChangeBrake` (1.5 m/s²), and room to the one ahead. It moves over along 14 to 45 m (3.5 s at
its speed) on a smooth curve, counts as being in both lanes while it does, and gives up at the solid line if no gap
came (the route is then re-made from the lane it is in). Two lanes that merge: whoever reaches the meeting point
first goes first.

### Lane-graph fixes this stage needed
- **Divided roads parted at junctions** (`info.parted`): where the map draws the two sides of a divided road into one
  point, each side is moved to its own right until the lanes are a lane apart.
- **Shallow merges held back** (`info.heldBack`): of two arms arriving within 40 degrees of each other, the lesser one
  ends where its lanes are clear of the other's.
- After both: no two lanes lie within 2.2 m of each other (tested over the whole graph); lane-graph checks clean;
  curb-clearance list 2 of 1140 paths (0.45 m at the 2nd Ave / 3rd Ave fork, 0.60 m at 33rd St / 2nd Ave).

### Tests
`tests/streetTraffic.test.ts` (34 cases): the map facts above; the soak (10 seeds x 6 minutes, Busy, five places:
no contact, nothing stuck, one-ways, full stops, signalled lane changes with their gap, hidden arrivals); determinism;
density for each difficulty and preset; the scripted right-of-way cases; what the player is and is not marked for;
R6 rules 1 to 3 against a parked, a stalled and a careless player; the gauge.

### Pictures
`docs/shots/r8e/`: the eleven bookmarks before (no traffic) and after (20 s after the car is put down, Normal), and
five moments of the seeded sim on Busy, found by searching it (`e2e/traffic.spec.ts` holds the place, tick and camera
of each): a skewed junction, a one-way, a lane change, a downtown queue, a yield to the right in City Park.

### Performance
| | fps | 95th percentile | worst frame | frames over 25 ms | draw calls | script ms |
| --- | --- | --- | --- | --- | --- | --- |
| Medium, RTX, standing (three places) | 130.9 to 140.5 | 7.1 to 13.9 ms | 14.1 ms | 0 | 131 to 140 (151 at most) | 4.9 to 5.5 |
| Medium, RTX, driving the route | 131.1 | 13.9 ms | **69.6 ms** | **2** (69.6 and 27.7 ms) | 138 (159 at most) | 5.7 |
| Low, AMD, standing (three places) | 94.3 to 105 | 14.0 ms | 21.1 ms | 0 | 50 to 55 (72 at most) | 4.2 to 4.6 |
| Low, AMD, driving the route | 97.2 | 14.0 ms | **48.6 ms** | **1** | 52 (73 at most) | 4.4 |

- **60 fps: met on both.** Traffic costs about 1 ms of script a frame on Medium (5.7 against 4.7 before) and a few
  draw calls; Low on the AMD chip is 97 fps driving (104 before traffic).
- **Worst frame under 25 ms: not met.** Three single frames in two drives. Looked at afterwards in the recordings
  (`artifacts/perf/r8e-*.raw.json`), no new run:

  | Frame | Where | Our script in that frame | Heap |
  | --- | --- | --- | --- |
  | 69.6 ms (RTX, 228 s in) | x 1144, z -658: the north-east corner, Spadina Cres at the link road | 7.7 ms | the usual 25 MB young-generation sweep |
  | 27.7 ms (RTX, 322 s in) | x 551, z -193: City Park, Princess St at 7th Ave N | 6.8 ms | no change |
  | 48.6 ms (AMD, 258 s in) | x 1028, z -321: Spadina Cres at Duke St | 5.9 ms | no change |

  - **Not spawning and not culling.** The sim step (spawning, routes, sight checks) and all culling and drawing run
    inside the timed frame callback, and it took its ordinary 6 to 8 ms in all three. The lost time is 3, 6 and 9
    whole screen refreshes (6.9 ms each) spent outside the page's script.
  - **Not new with traffic.** The runs of the performance pass, without traffic, have the same kind of frame at about
    the same rate: one in 13.5 minutes on the AMD chip (27.7 ms), several in 20.7 minutes on the RTX (27.7 to 83 ms),
    each with a normal script time, most of them standing still.
  - **My first reading was wrong**: I put the 69.6 ms frame down to a garbage collection fed by the traffic step.
    The same 25 MB drop happens every 37 frames (1452 times in that drive) with normal frames, and the page made
    about 90 MB of garbage a second before traffic too; traffic adds about 8 %.
  - **No cheap fix**, since nothing of ours is slow in those frames. Kept in mind for stage (f):
    1. One `--trace` run (a visible window, your OK needed) would show what the browser or the system was doing.
    2. The 90 MB/s of short-lived garbage (mostly the renderer, every frame) is worth cutting whether or not it is
       the cause; it is not a small job.
    3. Longest script frame of the Busy drives: 22.3 ms on the RTX, 16.1 ms on the AMD chip (99 % of frames under
       9 and 7 ms). Under the target, but the nearest thing of ours to it; not yet attributed.

### What falls short
See `docs/STATUS.md`, "R8 stage (e)": the start pose in a traffic lane, one-ways being sides of divided roads, cars
leaving at the map edge, slow all-way stops downtown until (f), no parking and no pedestrians on the real map.

## School zones: survey and a proposal (2026-12-07; the route is unchanged until you answer)
Asked by the user: the route needs a real school zone. Source: a second OpenStreetMap download
(`scripts/osm/schools.overpassql`, map state 2026-12-07T21:34:50Z) of every `amenity=school`, every speed-tagged
street and every traffic sign node within about 1.5 km of the core.

**What the map cannot tell us:** none of these schools has a grade or level tag (`isced:level`, `grades`), so the
map does not say which is an elementary school. No school-zone sign nodes are mapped anywhere in the box; the zones
show only as 30 km/h pieces of street. Which school is elementary below is my own general knowledge, marked as such.

| School | Where (x east, z south of the office) | Distance from the core | Speed tags near it in the map |
| --- | --- | --- | --- |
| City Park Collegiate (way 23454630) | 815, -263: inside the core, on the route | 0 m | `maxspeed=30` on Duke St, 9th Ave N, 10th Ave, King Cres and Duchess St beside it. A high school. |
| North Park Wilson School (way 23464358) | 652, -1139 | 421 m north of 33rd St | `maxspeed=30` on 8th Ave N (two pieces, 310 m and 520 m north of 33rd St), Balmoral St (7th to 9th Ave), 9th Ave N (the same blocks), Windsor St. I believe it is an elementary school; the map does not say. |
| St. Paul School (way 23464426) | 985, -1194 | 476 m north | `maxspeed=30` on Windsor St, Alexandra Ave, Edward Ave. I believe elementary; the map does not say. |
| St. Michael Community School (way 291836850) | -450, -761 | 465 m west | `maxspeed:conditional = 30 @ (07:00-19:00)` on 33rd St E, Alberta Ave, Ontario Ave. Beyond the 33rd and Warman junction and the rail yard: not on any sensible route. |

Nothing else is within 500 m (Caswell School is over 650 m away, across Idylwyld Dr).

**Proposal: a spur north past North Park Wilson School.** The smallest change that passes an elementary school's zone:
- Where the route now runs along 33rd St E, turn north on 8th Ave N, drive 350 m to Balmoral St, turn right, one
  block east on Balmoral St (the school's frontage, 30 km/h), turn right on 9th Ave N, back south to 33rd St E and
  carry on as before.
- It adds about 0.9 km (route 4.7 km to about 5.6 km) and three turns. Still inside 15 to 20 minutes.
- **Cost:** the built area must grow about 450 m north of 33rd St between 7th Ave and 10th Ave: roughly 12 more
  streets pieces, 8 more intersections (all of them untagged in the map, so 8 more for your ground check) and about
  150 more houses. That is a larger download box, a rebuild, and more for stage (c) and (d) to draw.
- **What I do not know:** the zone's hours and whether the 30 km/h pieces in the map match the signs. The first
  300 m of 8th Ave N north of 33rd St carries no speed tag.

**Otherwise:** keep the City Park Collegiate zone as it is (data, switched off) and decide after your ground check
whether it is signed. If it is, switching it on costs nothing and the route already passes it on Duke St and 9th Ave N.

**Added to your ground-check list:** (1) is there a school zone at City Park Collegiate, and its hours;
(2) if you want the spur: the zone signs and hours on 8th Ave N, Balmoral St and 9th Ave N, and the controls at the
8 new intersections.

## What I cannot judge
- Whether the streets look like Saskatoon. I have only the map data, by rule. You will see it at stage (c).
- Real signal timings, real stop signs, the zone signs: your ground check.
- Feel, sound and frame rate, as always.
