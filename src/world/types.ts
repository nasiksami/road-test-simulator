/* World data shared by the simulation, the rules and the renderer.
   Units: metres and radians. x = east, z = south, heading 0 = north, positive = clockwise.

   M0 limitation: this describes the single four-way layout from the Phase 0 prototype
   (a north-south road with a stop sign, crossing an east-west through road at the origin).
   A general road graph replaces it in M3/M5. */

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

export interface World {
  id: string;
  road: {
    /** Half the road width: one lane each way. */
    halfWidth: number;
    /** Lane centre offset from the centre line. */
    laneOffset: number;
    /** Length of each road leg from the intersection centre. */
    legLength: number;
  };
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
}
