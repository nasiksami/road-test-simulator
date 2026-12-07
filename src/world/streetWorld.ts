/* World format v2: streets and junctions (R8).
   The grid town (types.ts) describes one cross-section and a row of square intersections. A real neighbourhood needs
   streets that curve, meet at any angle, run one way, and change width along their length. This file is that
   description. It is data only: `scripts/osm-world.mjs` writes it from OpenStreetMap plus a hand-kept overrides
   file, and the lane graph, the road mesh and the rules will read it (R8 stages (b) onwards).

   Units as everywhere: metres, x east, z south, origin at the driver exam office. Bearings are degrees, 0 = north,
   clockwise. Speeds are km/h because they are sign values, not sim quantities. */

export type Pt = [x: number, z: number];

/** Where a value came from: the map, our default for a gap in the map, or the overrides file. */
export type Source = 'osm' | 'default' | 'override';

export type StreetClass =
  | 'primary' | 'secondary' | 'tertiary' | 'unclassified' | 'residential'
  | 'primary_link' | 'secondary_link' | 'tertiary_link';

export type ParkingSide = 'parallel' | 'none';

/** One stretch of a street with the same cross-section. `left` and `right` are as seen travelling a to b. */
export interface StreetPiece {
  /** Metres along the street's line where this piece starts and ends. */
  from: number;
  to: number;
  /** The OpenStreetMap way this piece came from. */
  osmWay: number;
  name: string;
  cls: StreetClass;
  /** Lanes travelling a to b, and b to a (0 on a one-way street). */
  lanesFwd: number;
  lanesBack: number;
  /** Curb to curb. */
  width: number;
  /** The posted limit outside any zone. */
  speedKmh: number;
  /** A reduced-speed zone this piece lies in (see `StreetWorld.zones`); it applies only while that zone is enabled. */
  zone?: string;
  parkingLeft: ParkingSide;
  parkingRight: ParkingSide;
  sidewalkLeft: boolean;
  sidewalkRight: boolean;
  /** `turn:lanes` as tagged, for the a-to-b direction, where the map has it. */
  turnLanes?: string;
  src: { lanes: Source; width: Source; speed: Source; parking: Source; sidewalk: Source };
}

export type StreetEnd =
  | { junction: string }
  /** The street carries on beyond the built area. */
  | { end: 'edge' }
  | { end: 'deadEnd' };

/** A street from one junction to the next. A divided road is two one-way streets. */
export interface Street {
  id: string;
  name: string;
  cls: StreetClass;
  /** Centre line from end a to end b. One-way streets always run a to b. */
  line: Pt[];
  length: number;
  oneway: boolean;
  a: StreetEnd;
  b: StreetEnd;
  pieces: StreetPiece[];
}

export type JunctionControl = 'signal' | 'allWay' | 'stop' | 'yield' | 'uncontrolled' | 'none';
/** What a driver arriving on one arm faces. `free` is the through road at a stop- or yield-controlled junction. */
export type ArmControl = 'signal' | 'stop' | 'yield' | 'uncontrolled' | 'free';

export interface JunctionArm {
  street: string;
  /** Which end of that street is at this junction. */
  end: 'a' | 'b';
  name: string;
  cls: StreetClass;
  /** Direction the arm leaves the junction. */
  bearing: number;
  /** Traffic can arrive at the junction on this arm, and leave by it. */
  in: boolean;
  out: boolean;
  control: ArmControl;
}

export interface TurnRule {
  from: string;
  to: string;
  /** `no`: this turn is banned. `only`: from this arm, this is the only turn allowed. */
  rule: 'no' | 'only';
  /** The map's own tag value, such as `no_left_turn`. */
  osm: string;
}

export interface Junction {
  id: string;
  /** The streets that meet, for people to read. */
  name: string;
  x: number;
  z: number;
  /** Distance from the centre to the farthest map node merged into this junction (0 for a simple one). */
  radius: number;
  /** Roads meeting here, with both sides of a divided road counted once. */
  legs: number;
  control: JunctionControl;
  controlSrc: Source;
  /** True while the control is our default: it needs a look on the ground. */
  needsCheck: boolean;
  note?: string;
  arms: JunctionArm[];
  turns: TurnRule[];
  osmNodes: number[];
}

export interface BackLane {
  id: string;
  line: Pt[];
  length: number;
  osmWay: number;
  /** Where the lane's own points touch a street: index into `line`, the street, and metres along it. */
  joins: { at: number; street: string; m: number }[];
}

export type BuildingKind = 'house' | 'garage' | 'block' | 'examCentre';

export interface Building {
  osmWay: number;
  kind: BuildingKind;
  /** The map's own `building=` value. */
  osmKind: string;
  /** Footprint corners, not closed. */
  poly: Pt[];
  area: number;
  /** Storeys and height for blocks; houses and garages take theirs from the model. */
  levels?: number;
  height?: number;
  heightSrc?: Source;
  /** Outside the driveable area: drawn at the lowest detail only. */
  backdrop: boolean;
  /** Nearest street, for facing the building (not set for backdrop). */
  street?: string;
  label?: string;
}

export interface Walk {
  kind: 'sidewalk' | 'crossing' | 'path';
  line: Pt[];
  osmWay: number;
  /** Crossings only: painted, and signal-controlled. */
  marked?: boolean;
  signals?: boolean;
}

export interface CrossingPoint {
  x: number;
  z: number;
  kind: 'signal' | 'marked' | 'unmarked';
  /** The street it crosses and where, when its node lies on one. */
  street?: string;
  m?: number;
  junction?: string;
}

export interface SpeedZone {
  id: string;
  label: string;
  kind: 'school' | 'playground';
  limitKmh: number;
  hours: string;
  /** Switched in the overrides file. Off means the pieces keep their ordinary limit. */
  enabled: boolean;
  note?: string;
}

export interface Area {
  kind: 'park' | 'parking' | 'school';
  name?: string;
  poly: Pt[];
}

export interface RouteLeg {
  street: string;
  /** 1: travelling a to b. -1: b to a. */
  dir: 1 | -1;
  /** A manoeuvre that begins this leg. */
  after?: 'threePointTurn';
}

export interface RouteStep {
  n: number;
  text: string;
  at: Pt;
  /** Index into `legs` of the street the step is on. */
  leg: number;
  kind?: 'start' | 'laneChange' | 'park' | 'reverse' | 'threePointTurn' | 'end';
}

export interface Route {
  lengthM: number;
  legs: RouteLeg[];
  steps: RouteStep[];
  /** The driven line, start to end, for drawing. */
  line: Pt[];
}

export interface StartPoint {
  street: string;
  /** Metres along that street, and the pose at the curb. */
  m: number;
  x: number;
  z: number;
  /** Radians, 0 = north, clockwise: the sim's convention. */
  heading: number;
}

export interface StreetWorld {
  version: 2;
  name: string;
  source: {
    /** The map data's own timestamp, not the time the file was written. */
    osmBase: string;
    file: string;
    licence: string;
    attribution: string;
    attributionUrl: string;
  };
  origin: { lat: number; lon: number };
  /** Outline of the driveable area, clockwise. */
  outline: Pt[];
  start: StartPoint;
  zones: SpeedZone[];
  streets: Street[];
  junctions: Junction[];
  backLanes: BackLane[];
  walks: Walk[];
  crossings: CrossingPoint[];
  buildings: Building[];
  areas: Area[];
  trees: Pt[];
  /** Bank lines of the river and roads outside the driveable area: scenery only. */
  water: Pt[][];
  backdropRoads: { name: string; cls: string; line: Pt[] }[];
  route?: Route;
}
