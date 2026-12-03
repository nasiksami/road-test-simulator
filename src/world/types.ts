/* World data shared by the simulation, the rules and the renderer.
   Units: metres and radians. x = east, z = south, heading 0 = north, positive = clockwise.

   Limitation: this describes one four-way layout (a north-south road with a stop sign, crossing an east-west
   through road at the origin). The cross-section, the lots and everything along the streets are data; the
   four-way shape itself is assumed. A general road graph replaces it with the Saskatoon slice. */

export type SignKind = 'stop' | 'max50' | 'school';

export interface WorldSign {
  kind: SignKind;
  x: number;
  z: number;
  width: number;
  height: number;
  /** True if the sign face points south, toward a northbound driver. */
  faceSouth: boolean;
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

export type CentreLine = 'none' | 'dashedYellow' | 'solidYellow';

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

export interface World {
  id: string;
  road: RoadCrossSection;
  /** z of the northbound stop line. */
  stopLineZ: number;
  crosswalk: { nearZ: number; farZ: number };
  speedLimitKmh: number;
  schoolZone: { startZ: number; endZ: number; halfWidth: number; limitKmh: number };
  pullOver: { nearZ: number; farZ: number };
  start: { x: number; z: number; heading: number; pullOutZoneMinZ: number };
  vehicle: { length: number; width: number };
  signs: WorldSign[];
  routeSections: RouteSection[];
  /** How `npm run world` lays out the lots. The renderer reads `setback` and `depth`. */
  lotPlan: LotPlan;
  treePlan: TreePlan;
  lots: Lot[];
  /** Back lanes behind the lots. */
  lanes: Rect[];
  /** The rest of each block: back yards of the next streets. */
  fills: Rect[];
}
