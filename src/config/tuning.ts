/* Every tunable number in the game lives in this file.
   Each entry carries its starting value plus the range, step and unit the F1 debug panel uses.
   Pure data: no DOM, safe to import from the simulation.

   To keep values found in the debug panel: press "Copy values" there and paste the numbers in below. */

export interface ParamSpec {
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  label: string;
  /** If set, the value is an index into this list and the panel shows a drop-down. */
  options?: readonly string[];
}

const p = (value: number, min: number, max: number, step: number, unit: string, label: string): ParamSpec =>
  ({ value, min, max, step, unit, label });
const choice = (value: number, label: string, options: readonly string[]): ParamSpec =>
  ({ value, min: 0, max: options.length - 1, step: 1, unit: '', label, options });

export const MOUSE_MODES = ['Mouse look', 'Mouse steer'] as const;
export const MOUSE_LOOK = 0;
export const MOUSE_STEER = 1;

/* Option lists for the quality section. The index is the stored value; src/config/quality.ts names them. */
export const PRESET_NAMES = ['Low', 'Medium', 'High', 'Custom'] as const;
export const SHADOW_MODES = ['Off', 'Single map', '2 cascades', '4 cascades'] as const;
export const SHADOW_MAP_SIZES = [512, 1024, 2048] as const;
export const ANTIALIAS_MODES = ['Browser default', 'SMAA', 'MSAA 4x'] as const;
export const SKY_SIZES = ['1K', '2K'] as const;
export const TEXTURE_SIZE_NAMES = ['512', '1K', '2K'] as const;
const OFF_ON = ['Off', 'On'] as const;

export const TUNING_SPEC = {
  vehicle: {
    // --- body
    mass: p(1300, 800, 2500, 10, 'kg', 'Mass'),
    cgToFront: p(1.1, 0.8, 1.8, 0.01, 'm', 'CG to front axle'),
    cgToRear: p(1.5, 0.8, 1.8, 0.01, 'm', 'CG to rear axle'),
    yawInertia: p(2000, 800, 4000, 50, 'kg·m²', 'Yaw inertia'),
    // --- tyres
    corneringFront: p(70000, 30000, 150000, 1000, 'N/rad', 'Front cornering stiffness'),
    corneringRear: p(80000, 30000, 150000, 1000, 'N/rad', 'Rear cornering stiffness'),
    grip: p(0.9, 0.3, 1.3, 0.01, 'μ', 'Tyre grip'),
    gripUnderBraking: p(0.5, 0, 1, 0.05, '', 'Share of cornering grip kept at full brake or throttle'),
    // --- steering
    maxSteerDeg: p(35, 20, 45, 0.5, '°', 'Max road-wheel angle'),
    latAccelCmd: p(5.5, 2, 9, 0.1, 'm/s²', 'Cornering at full steering input'),
    steerRateDeg: p(40, 10, 200, 1, '°/s', 'Steer rate (road wheel)'),
    selfCentreBaseDeg: p(15, 0, 100, 1, '°/s', 'Extra return rate at standstill'),
    selfCentrePerSpeedDeg: p(2, 0, 10, 0.1, '°/s per m/s', 'Extra return rate with speed'),
    blendStart: p(3, 1, 6, 0.1, 'm/s', 'Tyre model starts blending in'),
    blendEnd: p(6, 3, 12, 0.1, 'm/s', 'Tyre model fully in'),
    // --- engine and gearbox
    peakTorque: p(150, 80, 400, 5, 'N·m', 'Peak engine torque'),
    peakTorqueRpm: p(4000, 2000, 6000, 100, 'rpm', 'Peak torque rpm'),
    torqueFalloff: p(0.35, 0, 0.8, 0.01, '', 'Torque falloff away from the peak'),
    idleRpm: p(800, 500, 1200, 10, 'rpm', 'Idle'),
    stallRpm: p(2400, 1200, 3500, 50, 'rpm', 'Converter stall rpm at full throttle'),
    redlineRpm: p(6200, 4500, 8000, 100, 'rpm', 'Redline'),
    gear1: p(3.5, 2, 5, 0.05, '', 'Gear 1 ratio'),
    gear2: p(2.0, 1.2, 3, 0.05, '', 'Gear 2 ratio'),
    gear3: p(1.4, 0.9, 2, 0.05, '', 'Gear 3 ratio'),
    gear4: p(1.0, 0.6, 1.4, 0.05, '', 'Gear 4 ratio'),
    reverseRatio: p(3.2, 2, 5, 0.05, '', 'Reverse ratio'),
    finalDrive: p(4.1, 2.5, 5.5, 0.05, '', 'Final drive'),
    efficiency: p(0.9, 0.6, 1, 0.01, '', 'Driveline efficiency'),
    wheelRadius: p(0.31, 0.25, 0.4, 0.005, 'm', 'Wheel radius'),
    upshiftRpmLight: p(2400, 1500, 4000, 50, 'rpm', 'Upshift at light throttle'),
    upshiftRpmFull: p(5600, 3500, 7500, 50, 'rpm', 'Upshift at full throttle'),
    downshiftRpmLight: p(1100, 800, 2000, 50, 'rpm', 'Downshift at light throttle'),
    downshiftRpmFull: p(2800, 1500, 4500, 50, 'rpm', 'Downshift at full throttle'),
    shiftTime: p(0.3, 0, 1, 0.01, 's', 'Torque cut during a shift'),
    throttleLag: p(0.12, 0.01, 0.6, 0.01, 's', 'Throttle response lag'),
    creepSpeedKmh: p(7, 0, 15, 0.5, 'km/h', 'Creep speed with no pedals'),
    creepForce: p(900, 200, 2500, 50, 'N', 'Creep force at standstill'),
    // --- brakes and resistance
    maxBrakeDecel: p(9.0, 4, 12, 0.1, 'm/s²', 'Brake at full pedal (capped by grip)'),
    brakeExponent: p(1.6, 1, 3, 0.05, '', 'Brake pedal curve (1 = linear)'),
    dragArea: p(0.65, 0.3, 1.2, 0.01, 'm²', 'Drag area CdA'),
    rollingResistance: p(0.013, 0.005, 0.03, 0.001, '', 'Rolling resistance'),
    // --- lamps
    indicatorHz: p(1.5, 1, 2, 0.05, 'Hz', 'Indicator flash rate (1.5 = 90 a minute)'),
  },
  input: {
    // --- keyboard easing
    kbSteerRampTime: p(0.6, 0.05, 2, 0.05, 's', 'Keys: centre to full steer'),
    kbSteerReturnTime: p(0.3, 0.05, 2, 0.05, 's', 'Keys: full steer back to centre'),
    kbSteerSlowKmh: p(40, 10, 100, 5, 'km/h', 'Keys: steering ramp slows above'),
    kbSteerSlowFactor: p(0.5, 0.1, 1, 0.05, '', 'Keys: ramp speed at twice that speed'),
    kbThrottleRampTime: p(0.8, 0.05, 2, 0.05, 's', 'Keys: gas 0 to 100%'),
    kbThrottleReleaseTime: p(0.2, 0.05, 1, 0.05, 's', 'Keys: gas release'),
    kbBrakeRampTime: p(0.6, 0.05, 2, 0.05, 's', 'Keys: brake 0 to 100% (S)'),
    kbHardBrakeRampTime: p(0.15, 0.05, 1, 0.05, 's', 'Keys: hard brake 0 to 100% (Space)'),
    kbBrakeReleaseTime: p(0.15, 0.05, 1, 0.05, 's', 'Keys: brake release'),
    // --- gamepad and wheel
    padDeadzone: p(0.08, 0, 0.3, 0.01, '', 'Gamepad: stick deadzone'),
    padSteerExponent: p(1.8, 1, 3, 0.05, '', 'Gamepad: steering curve (1 = linear)'),
    padSteerAxis: p(0, 0, 9, 1, '', 'Gamepad/wheel: steering axis number'),
    padThrottleAxis: p(-1, -1, 9, 1, '', 'Wheel: throttle axis (-1 = right trigger)'),
    padBrakeAxis: p(-1, -1, 9, 1, '', 'Wheel: brake axis (-1 = left trigger)'),
    padPedalInvert: choice(0, 'Wheel: pedal axis direction', ['Pressed = +1', 'Pressed = -1']),
    // --- mouse
    mouseMode: choice(MOUSE_LOOK, 'Mouse mode', MOUSE_MODES),
    mouseSteerRangePx: p(400, 100, 1500, 10, 'px', 'Mouse steer: travel from centre to full lock'),
    mouseSteerCentreRate: p(0, 0, 5, 0.1, '1/s', 'Mouse steer: auto-centre rate'),
    // --- head turn (R3). Head angles are measured from the driver's normal straight-ahead gaze.
    // 0.12°/px: a flick of about 580 px (about 2 cm of mouse travel at 800 dpi) reaches the 70° shoulder check.
    mouseLookDegPerPx: p(0.12, 0.02, 0.5, 0.01, '°/px', 'Mouse look: head turn per pixel'),
    mouseLookMaxYawDeg: p(150, 60, 170, 5, '°', 'Mouse look: furthest head turn to a side'),
    mouseLookDownDeg: p(40, 10, 70, 1, '°', 'Mouse look: furthest look down'),
    mouseLookUpDeg: p(30, 10, 60, 1, '°', 'Mouse look: furthest look up'),
    headRecentreDelayS: p(0.6, 0.1, 3, 0.05, 's', 'Mouse look: recentre after this long without movement'),
    headRecentreRate: p(6, 1, 20, 0.5, '1/s', 'Mouse look: how quickly it recentres'),
    headKeyDeg: p(75, 70, 120, 1, '°', 'Head-turn keys (Q, E): how far the head turns'),
    lookBackDeg: p(160, 120, 175, 1, '°', 'Look-back key (B): head turn over the right shoulder'),
    headTurnRateDeg: p(400, 100, 1000, 10, '°/s', 'Keys and gamepad: head turn speed'),
    padLookXAxis: p(2, -1, 9, 1, '', 'Gamepad: head-turn axis, sideways (-1 = off)'),
    padLookYAxis: p(3, -1, 9, 1, '', 'Gamepad: head-turn axis, up and down (-1 = off)'),
    padLookYawDeg: p(110, 70, 170, 5, '°', 'Gamepad: head turn at full stick, sideways'),
    padLookPitchDeg: p(30, 0, 60, 1, '°', 'Gamepad: head turn at full stick, up and down'),
  },
  driver: {
    // --- what counts as a check (R3). Read by the sim: these decide scoring.
    shoulderCheckDeg: p(70, 45, 120, 1, '°', 'Shoulder check: head turned at least'),
    shoulderCheckHoldS: p(0.35, 0.1, 1.5, 0.05, 's', 'Shoulder check: held for'),
    mirrorCheckConeDeg: p(10, 3, 25, 0.5, '°', 'Mirror check: gaze within this of the mirror'),
    mirrorCheckHoldS: p(0.3, 0.1, 1.5, 0.05, 's', 'Mirror check: held for'),
    // Where each mirror is, as the head turn that looks straight at it from the default eye point (positive = right,
    // up). Measured from the R2 car: the eye is tipped 4° down, so these are the mirrors' true elevations plus 4°.
    mirrorRearYawDeg: p(40, -90, 90, 0.5, '°', 'Rear-view mirror: head turn to see it'),
    mirrorRearPitchDeg: p(10, -40, 30, 0.5, '°', 'Rear-view mirror: head tip to see it'),
    mirrorLeftYawDeg: p(-38, -90, 90, 0.5, '°', 'Left door mirror: head turn to see it'),
    mirrorLeftPitchDeg: p(-8, -40, 30, 0.5, '°', 'Left door mirror: head tip to see it'),
    mirrorRightYawDeg: p(61, -90, 90, 0.5, '°', 'Right door mirror: head turn to see it'),
    mirrorRightPitchDeg: p(-4, -40, 30, 0.5, '°', 'Right door mirror: head tip to see it'),
    checkShownS: p(3, 0.5, 10, 0.5, 's', 'HUD: a check stays lit for'),
  },
  camera: {
    // --- cameras (R3). Looks only: no camera value changes the sim or the score.
    chaseBack: p(8.5, 3, 20, 0.1, 'm', 'Chase: distance behind the car'),
    chaseUp: p(3.8, 1, 10, 0.1, 'm', 'Chase: height'),
    chasePitchDeg: p(-11.5, -45, 10, 0.5, '°', 'Chase: tilt (negative = down)'),
    chaseFov: p(68, 40, 95, 1, '°', 'Chase: field of view'),
    // A head turn (Q, E, look-back) swings the chase camera round the car to that side, looking back along the flank:
    // the blind spot the check is for. 1.8 x the 75° key turn = 135°, from behind the car to its front quarter.
    chaseLookSwing: p(1.8, 0, 3, 0.05, '×', 'Chase: camera swing per degree of head turn'),
    chaseLookReach: p(8, 0, 20, 0.5, 'm', 'Chase: how far behind the car it looks when swung round'),
    chaseSwingEase: p(8, 1, 30, 0.5, '1/s', 'Chase: how quickly the swing follows the head'),
  },
  render: {
    // --- lighting (R1). The sky image lights the scene; the sun adds direct light from the same direction.
    exposure: p(0.8, 0.2, 2.5, 0.01, '', 'Exposure'),
    sunIntensity: p(1.9, 0, 10, 0.1, '', 'Sun strength'),
    skyLightIntensity: p(0.45, 0, 3, 0.05, '', 'Sky light strength'),
    bounceLightIntensity: p(1.2, 0, 4, 0.05, '', 'Ground bounce fill (lifts shaded sides)'),
    skyBrightness: p(1.0, 0.1, 3, 0.05, '', 'Sky brightness (background only)'),
    sunBearingDeg: p(140, 0, 360, 1, '°', 'Sun compass bearing (0 = north, 90 = east)'),
    fogStart: p(160, 20, 1000, 10, 'm', 'Haze starts'),
    fogEnd: p(700, 100, 3000, 10, 'm', 'Haze fully hides'),
    ambientFloor: p(0.3, 0, 1.5, 0.05, '', 'Ambient floor (lifts the darkest surfaces)'),
    horizonHaze: p(1, 0, 1, 0.05, '', 'Horizon haze band (hides the ground edge)'),
    // --- ground textures (R1). 1 = as scanned; these only scale the colour, they do not change the texture.
    asphaltBrightness: p(1, 0.4, 2, 0.05, '×', 'Asphalt brightness'),
    asphaltContrast: p(1.8, 0.5, 4, 0.05, '×', 'Asphalt colour contrast'),
    asphaltVariation: p(0.5, 0, 1, 0.05, '', 'Asphalt large-scale patchiness'),
    asphaltNormalStrength: p(2, 0, 4, 0.1, '×', 'Asphalt bump strength'),
    asphaltRoughness: p(0.85, 0.3, 1, 0.01, '×', 'Asphalt roughness (lower = shinier)'),
    asphaltRoughnessContrast: p(2.5, 0.5, 5, 0.1, '×', 'Asphalt roughness contrast (catches the sun)'),
    concreteBrightness: p(1, 0.4, 2, 0.05, '×', 'Sidewalk concrete brightness'),
    grassBrightness: p(1.45, 0.4, 2.5, 0.05, '×', 'Grass brightness'),
    grassSaturation: p(0.75, 0, 1.5, 0.05, '×', 'Grass colour saturation'),
    grassVariation: p(0.6, 0, 1, 0.05, '', 'Grass large-scale patchiness (hides the repeat)'),
    // --- shadows (R1). Distances are from the camera. Which cascades exist depends on the quality setting.
    shadowDistance: p(140, 40, 300, 5, 'm', 'Shadow distance (cascades)'),
    cascade1End: p(9, 2, 40, 0.5, 'm', 'Cascade 1 ends (sharpest, near the car)'),
    cascade2End: p(26, 5, 100, 1, 'm', 'Cascade 2 ends'),
    cascade3End: p(64, 10, 200, 1, 'm', 'Cascade 3 ends (cascade 4 runs to the shadow distance)'),
    cascadeSplitTwo: p(28, 5, 100, 1, 'm', 'With 2 cascades: the first ends'),
    shadowDistanceSingle: p(70, 20, 200, 5, 'm', 'Shadow distance (single map)'),
    shadowBias: p(-2, -30, 30, 0.5, '×0.0001', 'Shadow bias'),
    shadowNormalBias: p(0.04, 0, 0.5, 0.01, 'm', 'Shadow normal bias'),
    // --- post-processing (R1)
    aoIntensity: p(0.9, 0, 2, 0.05, '', 'Ambient occlusion strength'),
    aoRadius: p(0.8, 0.1, 4, 0.05, 'm', 'Ambient occlusion radius'),
    bloomStrength: p(0.03, 0, 1, 0.005, '', 'Bloom strength'),
    // Bloom passes on a pixel's whole brightness, not just the part above the threshold, so a lamp bright enough to
    // pass (a red one needs about 100) floods the frame at strength 0.15. 0.03 gives lamps a halo of about 2 to 3.
    bloomThreshold: p(20, 0, 40, 0.5, '', 'Bloom starts at brightness'),
    bloomRadius: p(0.4, 0, 1, 0.05, '', 'Bloom spread'),
  },
  car: {
    // --- the player's car (R2). Looks only: none of this changes how the car drives.
    paintHue: p(355, 0, 360, 1, '°', 'Paint hue (0 red, 120 green, 240 blue)'),
    paintSaturation: p(0.8, 0, 1, 0.01, '', 'Paint saturation (0 = white, grey or black)'),
    paintLightness: p(0.3, 0.02, 0.95, 0.01, '', 'Paint lightness'),
    paintRoughness: p(0.35, 0.05, 1, 0.01, '', 'Paint roughness under the clear coat'),
    paintMetalness: p(0.5, 0, 1, 0.01, '', 'Paint metallic flake (0 = solid colour, 1 = full metallic)'),
    clearcoat: p(1, 0, 1, 0.05, '', 'Clear coat strength'),
    clearcoatRoughness: p(0.04, 0, 0.5, 0.01, '', 'Clear coat roughness'),
    glassOpacity: p(0.45, 0, 1, 0.01, '', 'Window tint seen from outside'),
    glassOpacityInside: p(0.08, 0, 1, 0.01, '', "Window tint seen from the driver's seat"),
    bodyRollDeg: p(0.5, 0, 2, 0.05, '° per m/s²', 'Body roll in corners'),
    bodyPitchDeg: p(0.3, 0, 2, 0.05, '° per m/s²', 'Body pitch when braking or accelerating'),
    bodyEase: p(6, 1, 20, 0.5, '1/s', 'Body lean: how quickly it follows'),
    // --- cockpit (R2 stage (b))
    steeringTurns: p(2.7, 1.5, 4.5, 0.1, 'turns', 'Steering wheel: turns lock to lock'),
    eyeLeft: p(0.34, 0.1, 0.6, 0.01, 'm', "Driver's eye: left of the car's centre line"),
    eyeBack: p(-0.03, -0.4, 0.4, 0.01, 'm', "Driver's eye: behind the car's middle"),
    eyeUp: p(1.13, 0.9, 1.4, 0.01, 'm', "Driver's eye: height above the road"),
    eyePitchDeg: p(-4, -15, 10, 0.5, '°', "Driver's eye: look down (negative) or up"),
    cockpitFov: p(68, 45, 95, 1, '°', "Driver's view: vertical field of view"),
    cabinLight: p(0.6, 0, 4, 0.05, 'cd', 'Cabin fill light (daylight through the windscreen)'),
    cabinSky: p(1, 0, 3, 0.05, '×', 'Cabin: sky light on the interior'),
    gaugeBrightness: p(1.2, 0.2, 4, 0.05, '', 'Instrument panel brightness'),
    // --- lamps (R2 stage (c)). Brightness of a lit lens; bloom starts at 20 (by luminance, so a red lamp needs about
    // 5 times that, an amber one about 2 times). Tail and position lamps stay below it: they do not glow.
    lampTail: p(2.5, 0, 40, 0.5, '', 'Lamps: tail lamps (with the headlights)'),
    lampBrake: p(110, 0, 400, 5, '', 'Lamps: brake lamps'),
    lampReverse: p(40, 0, 200, 1, '', 'Lamps: reverse lamps'),
    lampIndicator: p(60, 0, 200, 1, '', 'Lamps: indicators'),
    lampLowBeam: p(45, 0, 200, 1, '', 'Lamps: headlight lenses on low beam'),
    lampPosition: p(3, 0, 40, 0.5, '', 'Lamps: front position lamps (with the headlights)'),
    // Real low beams are about 1% of daylight on the road, so they barely show by day. R7 (night) tunes these for dark.
    headlightIntensity: p(4, 0, 200, 0.5, 'cd', 'Headlight beams: strength on the road'),
    headlightRange: p(60, 10, 150, 1, 'm', 'Headlight beams: reach'),
    headlightAngleDeg: p(24, 5, 45, 0.5, '°', 'Headlight beams: half-width of the cone'),
    // --- mirrors (R2 stage (d)). Each shows what a flat mirror at its glass shows from the driver's eye; these turn
    // the glass as a driver adjusts it. Positive turn aims the view further right, positive tip aims it higher.
    mirrorRearYawDeg: p(0, -20, 20, 0.5, '°', 'Rear-view mirror: turn'),
    mirrorRearPitchDeg: p(0, -15, 15, 0.5, '°', 'Rear-view mirror: tip'),
    mirrorLeftYawDeg: p(0, -25, 25, 0.5, '°', 'Left door mirror: turn'),
    mirrorRightYawDeg: p(-8, -25, 25, 0.5, '°', 'Right door mirror: turn'),
    mirrorLeftPitchDeg: p(6, -15, 15, 0.1, '°', 'Left door mirror: tip'),
    mirrorRightPitchDeg: p(3.8, -15, 15, 0.1, '°', 'Right door mirror: tip'),
    // Canadian passenger-side mirrors are convex ("objects are closer than they appear"): a wider view.
    mirrorRightWiden: p(1.4, 1, 2.5, 0.05, '×', 'Right door mirror: convex widening'),
    mirrorRange: p(150, 30, 400, 10, 'm', 'Mirrors: how far they show'),
  },
  quality: {
    // Picking a preset sets the rows below it. Changing a row by hand switches the preset to Custom.
    // The values here are the High preset; src/config/quality.ts holds all three.
    preset: choice(2, 'Preset', PRESET_NAMES),
    shadows: choice(3, 'Shadows', SHADOW_MODES),
    shadowMapSize: choice(2, 'Shadow map size', SHADOW_MAP_SIZES.map(String)),
    ambientOcclusion: choice(1, 'Ambient occlusion', OFF_ON),
    bloom: choice(1, 'Bloom', OFF_ON),
    antialiasing: choice(2, 'Anti-aliasing', ANTIALIAS_MODES),
    skySize: choice(1, 'Sky image', SKY_SIZES),
    textureSize: choice(2, 'Textures', TEXTURE_SIZE_NAMES),
    headlightBeams: choice(1, 'Headlight beams light the road', OFF_ON),
    mirrorRear: choice(1, 'Rear-view mirror', OFF_ON),
    mirrorLeft: choice(1, 'Left door mirror', OFF_ON),
    mirrorRight: choice(1, 'Right door mirror', OFF_ON),
    mirrorSize: choice(2, 'Mirror resolution (width)', ['128 px', '256 px', '512 px']),
    mirrorRate: choice(0, 'Mirror update', ['Every frame', 'Every 2nd frame', 'Every 3rd frame']),
    maxPixelRatio: p(2, 0.5, 2, 0.25, '×', 'Resolution cap (device pixels per CSS pixel)'),
  },
} as const satisfies Record<string, Record<string, ParamSpec>>;

export type TuningSection = keyof typeof TUNING_SPEC;
type Values<S> = { -readonly [K in keyof S]: number };

export type VehicleTuning = Values<typeof TUNING_SPEC.vehicle>;
export type InputTuning = Values<typeof TUNING_SPEC.input>;
export type RenderTuning = Values<typeof TUNING_SPEC.render>;
export type CarTuning = Values<typeof TUNING_SPEC.car>;
export type DriverTuning = Values<typeof TUNING_SPEC.driver>;
export type CameraTuning = Values<typeof TUNING_SPEC.camera>;
export type QualityTuning = Values<typeof TUNING_SPEC.quality>;
export interface Tuning {
  vehicle: VehicleTuning;
  input: InputTuning;
  render: RenderTuning;
  car: CarTuning;
  driver: DriverTuning;
  camera: CameraTuning;
  quality: QualityTuning;
}

export const TUNING_SECTIONS: { key: TuningSection; title: string }[] = [
  { key: 'vehicle', title: 'Vehicle' },
  { key: 'input', title: 'Input and head turn' },
  { key: 'driver', title: 'Driver checks (shoulder, mirrors)' },
  { key: 'camera', title: 'Cameras' },
  { key: 'quality', title: 'Quality' },
  { key: 'render', title: 'Lighting, shadows and effects' },
  { key: 'car', title: 'Car look, cockpit and body lean' },
];

/** A fresh, independent copy of the starting values. */
export function defaultTuning(): Tuning {
  const out: Record<string, Record<string, number>> = {};
  for (const [section, params] of Object.entries(TUNING_SPEC)) {
    const values: Record<string, number> = {};
    for (const [key, spec] of Object.entries(params)) values[key] = spec.value;
    out[section] = values;
  }
  return out as unknown as Tuning;
}

/** Copy known numeric values from `saved` over `target`, ignoring anything unknown or out of range. */
export function applyTuning(target: Tuning, saved: unknown): void {
  if (typeof saved !== 'object' || saved === null) return;
  const specs = TUNING_SPEC as Record<string, Record<string, ParamSpec>>;
  const dest = target as unknown as Record<string, Record<string, number>>;
  for (const [section, params] of Object.entries(specs)) {
    const from = (saved as Record<string, unknown>)[section];
    if (typeof from !== 'object' || from === null) continue;
    for (const [key, spec] of Object.entries(params)) {
      const value = (from as Record<string, unknown>)[key];
      if (typeof value === 'number' && Number.isFinite(value) && value >= spec.min && value <= spec.max) {
        (dest[section] as Record<string, number>)[key] = value;
      }
    }
  }
}
