/* World data shared by the simulation, the rules and the renderer.
   Units: metres and radians. x = east, z = south, heading 0 = north, positive = clockwise.

   The town (`Grid`, R6 stage (a0)) is one north-south main street crossed by a list of east-west streets. Each
   crossing is an `Intersection` with its own control (stop signs now, lights in stage (e)), cross-section, signs and
   lots. Every layout module still works on one intersection at a time: `World` is one intersection's neighbourhood in
   its own frame (the intersection at the origin), exactly the shape the R5 code was written for. `src/world/grid.ts`
   builds each intersection's World, and joins the results at the seams between neighbourhoods. A general road graph
   replaces this with the Saskatoon slice. */

/** Canadian-style signs (TAC manual shapes and colours). max50: maximum speed (the town limit, `speedLimitKmh`).
    school: school zone (fluorescent yellow-green pentagon) over a white tab with the zone's limit and hours; the
    zone ends at a max50. playground: playground ahead (yellow-green diamond). noParking: no parking, with an arrow
    along the curb toward the zone; these face the road, parallel to the curb, so the arrow reads along it. */
export type SignKind = 'stop' | 'max50' | 'school' | 'playground' | 'noParking';

export interface WorldSign {
  kind: SignKind;
  x: number;
  z: number;
  /** Size of the main plate (m). */
  width: number;
  height: number;
  /** True if the sign face points south, toward a northbound driver. Signs on the cross streets give `face` instead. */
  faceSouth: boolean;
  /** Which way the face looks, for signs read by drivers on an east-west street ('east': read by westbound drivers).
      When set it wins over `faceSouth`. */
  face?: Facing;
  /** No-parking signs: which way the zone runs, as the driver facing the sign sees it. */
  arrow?: 'left' | 'right' | 'both';
  /** Street name blades on top of this sign's post, one for each road. */
  blades?: boolean;
}

export interface RouteSection {
  /** Name shown in the "Where" column of the score sheet. */
  label: string;
  /** The section applies while the car's z is greater than this. null marks the final catch-all. */
  minZ: number | null;
}

/** An axis-aligned rectangle on the ground, x0 < x1 and z0 < z1. */
export interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** Which way a lot's front faces: "west" means the lot is east of the north-south road. */
export type Facing = 'north' | 'south' | 'east' | 'west';
export type LotKind = 'bungalow' | 'bilevel' | 'twoStorey' | 'school';
/** front: attached garage facing the street. drive: a driveway to a garage or parking pad beside the house.
    lane: garage on the back lane, no front driveway. none: no garage. */
export type GarageKind = 'front' | 'drive' | 'lane' | 'none';

export interface Lot extends Rect {
  id: string;
  faces: Facing;
  kind: LotKind;
  garage: GarageKind;
  /** For the renderer's per-lot variety (colours, materials). */
  seed: number;
  /** Where the driveway meets the street: a range of z (lots facing east or west) or x (facing north or south). */
  driveway: { from: number; to: number } | null;
  /** A detached garage's footprint ('drive': at the back of the driveway, door to the street; 'lane': at the back
      of the lot, door to the lane). Null for attached garages and lots without one. */
  garageRect: Rect | null;
}

export type CentreLine = 'none' | 'dashedYellow' | 'solidYellow' | 'doubleYellow';

/** A cross street's own cross-section where it differs from the main street's (a collector): the fields given replace
    the main street's. `lanes`: driving lanes each way (lane centres at laneOffset, laneOffset + laneWidth, ...).
    `parking`: whether cars park at its curbs. */
export interface CrossRoad {
  halfWidth: number;
  laneOffset: number;
  lanes: number;
  laneWidth: number;
  centreLine: CentreLine;
  parking: boolean;
}

/** How an intersection is controlled. twoWayStop: stop signs on the `stop` road's approaches, the other road goes
    through. allWayStop: every approach stops. (Signals arrive in R6 stage (e).) */
export type IntersectionControl = { kind: 'twoWayStop'; stop: 'ns' | 'ew' } | { kind: 'allWayStop' };

/** Where one neighbourhood hands over to the next, as world z: `road` for the road surface, paint, back lanes and
    block fills; `east` and `west` for each side's lots, curb, boulevard and everything along it. The side seams fall
    on a lot line. */
export interface Seam {
  road: number;
  east: number;
  west: number;
}

/** One intersection of the main street with a cross street, in its own frame (centre at x 0, z 0; `z` places it in
    the town). Written by `npm run world`, except where noted. */
export interface Intersection {
  id: string;
  /** World z of the intersection centre. */
  z: number;
  /** The cross street's name (on the corner blades). */
  street: string;
  control: IntersectionControl;
  /** The cross street's cross-section if it differs from the main street's. */
  crossRoad?: CrossRoad;
  /** Distance of the stop lines from the centre: on the main street's approaches, and on the cross street's (default:
      the same). */
  stopLineZ: number;
  stopLineX?: number;
  /** The crossings: across the main street (from farZ to nearZ m from the centre) and across the cross street
      (`crosswalkEw`, default the same distances). `marked`: the roads whose crossings are painted. */
  crosswalk: { nearZ: number; farZ: number; marked: Array<'ns' | 'ew'> };
  crosswalkEw?: { near: number; far: number };
  signs: WorldSign[];
  /** No-parking stretches and community mailboxes, along this intersection's streets (its own frame). */
  noParking: ParkingPlan['noParking'];
  mailboxes: FurniturePlan['mailboxes'];
  /** Land kept free of houses for another use (the strip mall at the collector, built in stage (e)). */
  reserved?: Array<Rect & { use: string }>;
  lots: Lot[];
  lanes: Rect[];
  fills: Rect[];
  /** Seams with the next intersection north and south (null at the ends of the town). */
  seams: { north: Seam | null; south: Seam | null };
}

export interface RoadCrossSection {
  /** Centre line to the curb face. One driving lane and a parking lane each way. */
  halfWidth: number;
  /** Lane centre offset from the centre line. */
  laneOffset: number;
  /** Length of each road leg from the intersection centre: the playable area, used by the rules. */
  legLength: number;
  /** How far each road is drawn, past the haze, so it never visibly ends. Rendering only. */
  drawnLength: number;
  /** Radius of the curb around each corner of the intersection. */
  cornerRadius: number;
  centreLine: CentreLine;
  /** height: curb top above the road. top: width of the curb top. gutter: concrete strip on the road side of the
      curb face. drop: curb height where it is lowered for a driveway, lane or crosswalk. bevel: chamfer on the
      curb's road-side top edge. */
  curb: { height: number; top: number; gutter: number; drop: number; bevel: number };
  /** Grass between the curb and the sidewalk. */
  boulevard: number;
  sidewalk: number;
  /** Height of boulevard and yard grass above the road. */
  grassHeight: number;
}

export interface LotPlan {
  seed: number;
  frontages: number[];
  /** Lots run this far along each road (past the playable area, so the street goes on into the haze). */
  extent: number;
  depth: number;
  /** Front of the house from the property line. */
  setback: number;
  backLanes: Array<'east' | 'west'>;
  backLaneWidth: number;
  schoolSide: 'east' | 'west';
  /** Detached garages: footprints (along the frontage x into the lot, m) and the gap to the back of the lot. */
  garage: { single: [number, number]; double: [number, number]; backGap: number; laneGap: number; sideGap: number };
  driveway: {
    single: number;
    double: number;
    edgeMargin: number;
    cornerClear: number;
    pullOverClear: number;
    startClear: number;
    signClear: number;
  };
}

/** How the renderer plants trees and shrubs (R5 stage (c)). Positions are worked out from this, the lots and the
    houses; nothing is placed by hand. Distances in metres. */
export interface TreePlan {
  seed: number;
  /** Elms on the boulevards: gap range between trunks, how far along each road from the centre, and the clear
      distance from a driveway or lane edge to a trunk. `ages`: young, middle-aged and mature trees, each with its
      share of the row, height range (m) and crown spread range; the trunk thickens with both. `stretch`: crown wider
      one way than the other (x times, the other way divided). `lean`: tilt from upright (radians). `mirrorEvery`:
      every second or third tree (a range) is mirrored left to right, so the one model does not repeat as plainly. */
  boulevard: {
    spacing: [number, number];
    extent: number;
    ages: Array<{ share: number; height: [number, number]; spread: [number, number] }>;
    stretch: [number, number];
    lean: [number, number];
    mirrorEvery: [number, number];
    drivewayClear: number;
  };
  /** The same for every other tree and shrub; `mirrorChance` instead of a pattern. */
  variety: { stretch: [number, number]; lean: [number, number]; mirrorChance: number };
  /** Clear-vision triangle at each corner of the intersection: legs this long along both curbs from where the curb
      lines cross. No trunk and no crown lower than `sight.height` inside it. */
  cornerLeg: number;
  sight: {
    /** Anything whose crown starts lower than this blocks a line of sight (eye and target heights are about 1.2 m;
        sign faces up to 2.5 m). */
    height: number;
    /** Cross traffic from the stop line: driver eye this far behind the stop line, looking to points on the cross
        road's lanes out to `crossRange`. */
    eyeBack: number;
    crossRange: number;
    /** Each sign must be visible from its approach lane between these distances before it. */
    signRange: [number, number];
    /** Gap kept between a trunk and a sight line. */
    trunkClear: number;
  };
  pullOverClear: number;
  /** Chance of a front-yard tree on a lot, and how many back-yard trees (range). */
  frontChance: number;
  backCount: [number, number];
  /** Lilacs beside houses (range per house) and the chance of a lilac hedge along a front side line. */
  shrubCount: [number, number];
  hedgeChance: number;
  /** The block fills (back yards of the next streets, which have no houses yet): trees per hectare on a jittered
      grid, within `extent` of the centre. They fill the skyline behind the houses. */
  fill: { density: number; extent: number };
  /** Size range per species, as a multiple of the model's own size. */
  scale: { spruce: [number, number]; maple: [number, number]; mapleLarge: [number, number]; lilac: [number, number]; lilacSmall: [number, number] };
}

/** Street furniture (R5 stage (d)). Positions are worked out from this and the lots by src/world/furniture.ts;
    nothing is placed by hand. Distances in metres; "along" is measured from the intersection centre. */
export interface FurniturePlan {
  seed: number;
  /** Street lights on the boulevards, staggered: each side of each road gets one every `spacing` m, the two sides
      offset by half that. `setback`: pole centre behind the curb face. Plus one at two diagonal corners. */
  lights: { spacing: number; extent: number; setback: number; height: number; arm: number };
  /** Fire hydrants: one near two diagonal corners and then every `spacing` m along alternating sides. */
  hydrants: { spacing: number; extent: number; setback: number; cornerAlong: number };
  /** Community mailboxes: on a road ('ns' or 'ew'), side (+1 = east or south), this far along (+ = south or east). */
  mailboxes: Array<{ road: 'ns' | 'ew'; side: 1 | -1; along: number }>;
  /** Garbage and recycling carts at the curb beside this share of driveways (black garbage, blue recycling, now and
      then a green organics cart). */
  cartChance: number;
  /** Wooden fences on the side line between neighbouring back yards: the chance per pair, and where the fence starts
      (m from the front property line). */
  fences: { chance: number; from: number; height: number };
  /** Wooden power poles along each back lane, `setback` m inside its east or west edge, with three wires. */
  poles: { spacing: number; extent: number; setback: number; height: number };
  /** How close furniture may come to a driveway edge, and to a sign post. */
  drivewayClear: number;
  signClear: number;
}

/** Cars parked at the curb (R5 stage (d)): laid out by src/world/parking.ts. They are solid to the simulation. */
export interface ParkingPlan {
  seed: number;
  /** Chance each free stretch of curb holds a car, and the gap range between parked cars (m). */
  chance: number;
  gap: [number, number];
  extent: number;
  /** Models the renderer has (length and width measured by `npm run assets`; a test checks they match the file). */
  models: Array<{ id: string; length: number; width: number }>;
  /** Paint colours (sRGB hex). */
  colours: string[];
  /** Gap kept from the curb face to the car's side. */
  curbGap: number;
  /** Clearances along the curb: past a driveway or lane edge; either side of a hydrant; before and after the pull-over
      zone; ahead of and behind the start. At the intersection (Saskatoon Traffic Bylaw 7200): `crosswalkBefore` m on
      the approach to a marked crosswalk and `crosswalkAfter` m past any crossing, marked or not, both from the
      crossing's outer edge (`crosswalk.nearZ` from the intersection centre); and `corner` m from the end of the corner
      curve. A car is on the approach when traffic on its side flows toward the intersection. */
  clear: { driveway: number; hydrant: number; corner: number; crosswalkBefore: number; crosswalkAfter: number; pullOverBefore: number; pullOverAfter: number; startAhead: number; startBehind: number };
  /** Stretches of curb with no parking, signed at each end: road, side (+1 = east or south), along range. */
  noParking: Array<{ road: 'ns' | 'ew'; side: 1 | -1; from: number; to: number }>;
}

/** One intersection's neighbourhood in its own frame: the intersection at the origin, the main street along z and the
    cross street along x. Every layout module takes this. For the road test's intersection it is the town's own frame
    (that intersection sits at z 0), so the simulation and the rules read it directly. */
export interface World {
  id: string;
  road: RoadCrossSection;
  /** The cross street's cross-section where it differs from `road` (see `crossRoadOf`). */
  crossRoad?: CrossRoad;
  /** Stop control here. Absent: a two-way stop on the main street (the R5 layout). */
  control?: IntersectionControl;
  /** z of the northbound stop line (distance of the main street's stop lines from the centre). `stopLineX`: the
      cross street's, if it has any (default the same). */
  stopLineZ: number;
  stopLineX?: number;
  crosswalkEw?: { near: number; far: number };
  reserved?: Array<Rect & { use: string }>;
  /** The crossings on every leg, from farZ to nearZ m from the intersection centre. `marked`: the roads whose
      crossings are painted (the others are unmarked crossings at the corner). */
  crosswalk: { nearZ: number; farZ: number; marked: Array<'ns' | 'ew'> };
  speedLimitKmh: number;
  /** How the lane graph is built (R6 stage (a)). */
  trafficPlan: TrafficPlan;
  schoolZone: { startZ: number; endZ: number; halfWidth: number; limitKmh: number };
  pullOver: { nearZ: number; farZ: number };
  start: { x: number; z: number; heading: number; pullOutZoneMinZ: number };
  vehicle: { length: number; width: number };
  signs: WorldSign[];
  routeSections: RouteSection[];
  /** How `npm run world` lays out the lots. The renderer reads `setback` and `depth`. */
  lotPlan: LotPlan;
  treePlan: TreePlan;
  furniturePlan: FurniturePlan;
  parkingPlan: ParkingPlan;
  /** Street names on the corner blades, and the blades' colours (sRGB hex). */
  streets: { ns: string; ew: string; blade: string; bladeText: string };
  lots: Lot[];
  /** Back lanes behind the lots. */
  lanes: Rect[];
  /** The rest of each block: back yards of the next streets. */
  fills: Rect[];
}

/** An intersection of the town with its own World and where it sits. */
export interface GridIntersection {
  id: string;
  z: number;
  street: string;
  /** This intersection's neighbourhood in its own frame (add `z` for world coordinates). */
  local: World;
  /** The signs standing at this intersection, in its own frame (`local.signs` also lists the neighbours', so trees and
      posts keep clear of them). */
  signs: WorldSign[];
  seams: { north: Seam | null; south: Seam | null };
}

/** The whole town. It is also the road test intersection's World (the simulation and the rules read the test route
    there); everything that covers the whole town (drawing, parked cars, curbs) goes through `intersections`. */
export interface Grid extends World {
  route: string;
  intersections: GridIntersection[];
}

/** The world file: the town-wide plans and the main street, then the intersections. */
/** The lane graph's numbers (src/world/laneGraph.ts). `curveLateralAccel`: sideways acceleration a turn's curve speed
    allows (m/s²). `backLaneSpeedKmh`, `stubSpeedKmh`: speeds in the back lanes, and in and out of driveways, lane
    mouths and parking spaces. `join`: how far along the street a turn out of a driveway or lane meets its lane (m).
    `driveDepth`: where a driveway's path starts, from the property line (m). `parkingJoin`: the same as `join` for a
    parking space. `cars`: the moving-car models the renderer has (sizes measured by `npm run assets`; a test checks
    they match models/traffic.glb). `colours`: their paint (sRGB hex). A car's model and colour follow from its id. */
export interface TrafficPlan {
  curveLateralAccel: number;
  backLaneSpeedKmh: number;
  stubSpeedKmh: number;
  join: number;
  driveDepth: number;
  parkingJoin: number;
  cars: Array<{ id: string; length: number; width: number }>;
  colours: string[];
}

export interface TownFile extends Omit<World, 'stopLineZ' | 'crosswalk' | 'signs' | 'lots' | 'lanes' | 'fills' | 'streets' | 'parkingPlan' | 'furniturePlan'> {
  route: string;
  streets: { ns: string; blade: string; bladeText: string };
  parkingPlan: Omit<ParkingPlan, 'noParking'>;
  furniturePlan: Omit<FurniturePlan, 'mailboxes'>;
  intersections: Intersection[];
}
