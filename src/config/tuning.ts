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
    scrapeMaxDeg: p(30, 0, 60, 1, '°', 'Hitting something: slides along it if the angle to it is under this, else stops dead'),
    scrapeDecel: p(3, 0, 12, 0.5, 'm/s²', 'Speed lost while scraping along something'),
    steerRateDeg: p(70, 10, 200, 1, '°/s', 'Steer rate (road wheel)'),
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
    // --- curbs (the real map)
    curbHitLoss: p(0.1, 0, 0.5, 0.01, '', 'Curb: speed lost per wheel strike (share)'),
    curbDrag: p(3, 0, 10, 0.1, 'm/s²', 'Curb: drag with all four wheels off the road'),
    curbJoltDeg: p(1.6, 0, 6, 0.1, '°', 'Curb: body jolt per wheel strike'),
    curbJoltDecay: p(7, 1, 20, 0.5, '1/s', 'Curb: how fast the jolt dies away'),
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
    kbSteerRampTime: p(0.35, 0.05, 2, 0.05, 's', 'Keys: centre to full steer'),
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
    // 105°: far enough, with the driver's lean, to see out of the rear quarter window into the blind spot.
    headKeyDeg: p(105, 70, 150, 1, '°', 'Head-turn keys (Q, E): how far the head turns'),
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
    edgeWarnM: p(30, 10, 90, 5, 'm', 'Real map: "turn back" warning this far from the edge of the test area'),
  },
  camera: {
    // --- cameras (R3). Looks only: no camera value changes the sim or the score.
    // Driver's seat: leaning to look round the pillar. From a head turn of leanStartDeg the eye moves forward and toward
    // the side being checked, eased, reaching the full lean at leanFullDeg.
    leanStartDeg: p(45, 0, 120, 1, '°', "Driver's seat: lean starts at this head turn"),
    leanFullDeg: p(105, 30, 170, 1, '°', "Driver's seat: full lean at this head turn"),
    leanForward: p(0.12, 0, 0.4, 0.01, 'm', "Driver's seat: lean forward at full turn"),
    leanSide: p(0.1, 0, 0.3, 0.01, 'm', "Driver's seat: lean toward the checked side at full turn"),
    // The door trim is a hand's width from a leaning head: a near clip of 0.2 m (the outside views) would cut it away.
    cockpitNear: p(0.05, 0.01, 0.2, 0.01, 'm', "Driver's seat: nearest distance drawn"),
    // Bonnet and bumper views: a head turn turns the camera by the same angle. Past 90° the player's car is hidden,
    // so a look back from the bonnet sees the road, not the windscreen from outside.
    bonnetForward: p(1.3, -1, 2.2, 0.05, 'm', 'Bonnet: ahead of the car middle'),
    bonnetUp: p(1.05, 0.7, 1.6, 0.01, 'm', 'Bonnet: height'),
    bonnetPitchDeg: p(-3, -20, 10, 0.5, '°', 'Bonnet: tilt'),
    bonnetFov: p(65, 40, 95, 1, '°', 'Bonnet: field of view'),
    bumperForward: p(2.3, 1.5, 3, 0.05, 'm', 'Bumper: ahead of the car middle'),
    bumperUp: p(0.55, 0.2, 1, 0.01, 'm', 'Bumper: height'),
    bumperPitchDeg: p(-1, -20, 10, 0.5, '°', 'Bumper: tilt'),
    bumperFov: p(70, 40, 95, 1, '°', 'Bumper: field of view'),
    // Chase views follow the car's heading on a critically damped spring (higher = stiffer) and pull back with speed.
    nearBack: p(5.5, 3, 15, 0.1, 'm', 'Near chase: distance behind'),
    nearUp: p(2, 0.8, 6, 0.1, 'm', 'Near chase: height'),
    nearFov: p(60, 40, 95, 1, '°', 'Near chase: field of view'),
    nearSpring: p(6, 1, 20, 0.5, 'rad/s', 'Near chase: spring stiffness'),
    farBack: p(9, 4, 25, 0.1, 'm', 'Far chase: distance behind'),
    farUp: p(3.6, 1, 10, 0.1, 'm', 'Far chase: height'),
    farFov: p(55, 40, 95, 1, '°', 'Far chase: field of view'),
    farSpring: p(4, 1, 20, 0.5, 'rad/s', 'Far chase: spring stiffness'),
    chasePullPerKmh: p(0.02, 0, 0.1, 0.005, 'm per km/h', 'Chase: pull back with speed'),
    chasePullMax: p(1.5, 0, 5, 0.1, 'm', 'Chase: most pull-back'),
    chaseFovGain: p(6, 0, 20, 0.5, '°', 'Chase: extra field of view at full pull-back'),
    // The point on the ground under the car's middle sits this far up the picture (0 = bottom edge, 0.5 = middle),
    // so the car stays clear of the speed cluster.
    chaseCarFromBottom: p(0.33, 0.1, 0.5, 0.01, '× height', 'Chase: car sits this far up the picture'),
    // A head turn (Q, E, look-back) swings the chase camera round the car the other way, so it looks across the car
    // toward the side being checked, with the car still in the lower middle of the picture: 1.3 x 105° = about 137°.
    chaseLookSwing: p(1.3, 0, 2, 0.05, '×', 'Chase: camera swing per degree of head turn'),
    chaseSwingEase: p(8, 1, 30, 0.5, '1/s', 'Chase: how quickly the swing follows the head'),
    // Top-down: straight down, the car pointing up the picture. The mouse wheel zooms between the limits.
    topHeight: p(30, 10, 80, 1, 'm', 'Top-down: starting height'),
    topMinHeight: p(15, 5, 40, 1, 'm', 'Top-down: lowest zoom'),
    topMaxHeight: p(60, 30, 150, 1, 'm', 'Top-down: highest zoom'),
    topFov: p(50, 30, 90, 1, '°', 'Top-down: field of view'),
    topLookShift: p(0.35, 0, 0.8, 0.05, '× height', 'Top-down: a head turn shifts the view that way by'),
    // Pause screen: a free camera that orbits the car. Drag to turn it, mouse wheel to zoom; it turns slowly on its
    // own when left alone.
    orbitStartDist: p(8, 3, 25, 0.5, 'm', 'Orbit (pause): starting distance'),
    orbitMinDist: p(3, 1.5, 10, 0.5, 'm', 'Orbit (pause): closest zoom'),
    orbitMaxDist: p(25, 10, 60, 1, 'm', 'Orbit (pause): furthest zoom'),
    orbitStartPitchDeg: p(18, 2, 80, 1, '°', 'Orbit (pause): starting height angle'),
    orbitDegPerPx: p(0.3, 0.05, 1, 0.05, '°/px', 'Orbit (pause): turn per pixel dragged'),
    orbitIdleS: p(3, 0.5, 20, 0.5, 's', 'Orbit (pause): start turning on its own after'),
    orbitIdleSpinDeg: p(6, 0, 45, 1, '°/s', 'Orbit (pause): turning speed when left alone'),
    orbitFov: p(55, 30, 90, 1, '°', 'Orbit (pause): field of view'),
    // The pause card covers the left of the screen: the picture moves right so the car sits in the clear part.
    orbitShift: p(0.18, 0, 0.4, 0.01, '× width', 'Orbit (pause): car this far right of the middle'),
  },
  render: {
    // --- lighting (R1). The sky image lights the scene; the sun adds direct light from the same direction.
    exposure: p(0.8, 0.2, 2.5, 0.01, '', 'Exposure'),
    sunIntensity: p(1.9, 0, 10, 0.1, '', 'Sun strength'),
    skyLightIntensity: p(0.45, 0, 3, 0.05, '', 'Sky light strength'),
    bounceLightIntensity: p(1.2, 0, 4, 0.05, '', 'Ground bounce fill (lifts shaded sides)'),
    skyBrightness: p(1.0, 0.1, 3, 0.05, '', 'Sky brightness (background only)'),
    sunBearingDeg: p(140, 0, 360, 1, '°', 'Sun compass bearing (0 = north, 90 = east)'),
    houseDrawRange: p(450, 100, 2000, 10, 'm', 'Buildings (real map): drawn within (blocks 1.6 times as far)'),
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
    // --- road wear and markings (R5). Wear is worked out across each lane from the road mesh, not painted on.
    wearTrack: p(0.28, -0.4, 0.5, 0.01, '×', 'Wheel tracks lighter (+) or darker (-)'),
    wearTrackPolish: p(0.15, 0, 0.5, 0.01, '', 'Wheel tracks polished (less rough)'),
    wearOil: p(0.45, 0, 0.7, 0.01, '', 'Oil stripe down the middle of each lane'),
    wearEdge: p(0.15, -0.2, 0.4, 0.01, '×', 'Parking lane and gutter edge dustier (+)'),
    markingBrightness: p(0.9, 0.3, 1.5, 0.05, '×', 'Road paint and decal brightness'),
    markingOpacity: p(1, 0.2, 1, 0.05, '', 'Road paint and decal opacity'),
    // Debug view of the lane graph (R6 stage (a)): lanes, turns, stubs, pedestrian paths, holds and conflicts.
    minimap: choice(1, 'Minimap (round, bottom corner)', OFF_ON),
    minimapNear: p(90, 40, 300, 5, 'm', 'Minimap: metres from centre to rim, standing still'),
    minimapFar: p(150, 60, 500, 5, 'm', 'Minimap: metres from centre to rim at 60 km/h'),
    laneGraph: choice(0, 'Lane graph overlay (debug)', OFF_ON),
    aiPaths: choice(0, 'Traffic AI: planned paths and states (debug)', OFF_ON),
    markingFarBoost: p(1.5, 0, 4, 0.1, '×', 'Road paint opacity boost far away (offsets mipmap thinning)'),
    markingFarStart: p(25, 5, 100, 1, 'm', 'Paint boost starts'),
    markingFarFull: p(150, 30, 400, 5, 'm', 'Paint boost full'),
    // --- houses (R5 stage (b)). One material for every house, garage and the school; colours come per house.
    houseBrightness: p(1, 0.4, 2, 0.05, '×', 'House colours brightness'),
    houseSaturation: p(1, 0, 1.6, 0.05, '×', 'House colours saturation'),
    houseTexture: p(1, 0, 1.5, 0.05, '×', 'Wall and roof texture strength (0 = flat paint)'),
    houseNormalStrength: p(1, 0, 3, 0.1, '×', 'Siding, brick and shingle bump strength'),
    houseRoughness: p(1, 0.3, 1.5, 0.05, '×', 'House surfaces roughness'),
    houseGlassRoughness: p(0.08, 0.02, 0.5, 0.01, '', 'Window glass roughness (lower = sharper reflections)'),
    houseGlassReflection: p(0.6, 0, 1, 0.05, '', 'Window glass reflection of the sky (0 = dark, 1 = mirror)'),
    // Detail by distance from the camera (R6), scaled by the quality setting's detail distance.
    houseLodNear: p(90, 20, 400, 5, 'm', 'Houses: full detail out to'),
    houseLodFar: p(200, 40, 800, 10, 'm', 'Houses: middle detail out to, then the far version'),
    houseShadowRange: p(160, 40, 600, 10, 'm', 'Houses: cast shadows out to'),
    // --- trees and shrubs (R5 stage (c)). One bark and one leaf material for all of them. Detail level by distance
    // from the camera, scaled by each tree's size (a 20 m elm switches later than a 3 m lilac).
    treeLodNear: p(32, 10, 120, 1, 'm', 'Trees: full detail out to (for a 10 m tree)'),
    treeLodFar: p(90, 30, 300, 5, 'm', 'Trees: middle detail out to, then the far version'),
    treeLodFade: p(8, 0, 30, 1, 'm', 'Trees: cross-fade between detail levels over (for a 10 m tree; 0 = snap)'),
    treeRange: p(600, 100, 1200, 10, 'm', 'Trees drawn out to (beyond this, none at all)'),
    treeShrubRange: p(160, 40, 600, 10, 'm', 'Shrubs and hedges drawn out to'),
    treeWind: p(1, 0, 3, 0.05, '×', 'Trees: wind sway strength (needs "Tree sway" on in Quality)'),
    treeFlutter: p(1, 0, 3, 0.05, '×', 'Trees: leaf flutter'),
    treeWindDirDeg: p(250, 0, 360, 5, '°', 'Trees: wind from (compass bearing)'),
    treeLeafBrightness: p(1, 0.3, 2, 0.05, '×', 'Leaves brightness'),
    treeLeafSaturation: p(1, 0, 1.6, 0.05, '×', 'Leaves saturation'),
    treeLeafDeepen: p(0.5, 0, 1, 0.05, '', 'Leaves: toward a deeper summer green (0 = as the textures are)'),
    treeBarkBrightness: p(0.75, 0.3, 2, 0.05, '×', 'Bark brightness'),
    leafPrepass: choice(1, 'Leaves: depth pre-pass, each pixel lit once (off under MSAA)', OFF_ON),
    treeAlphaCut: p(0.42, 0.1, 0.9, 0.01, '', 'Leaves: alpha cut-off (higher = thinner leaves)'),
    treeMipAlpha: p(0.3, 0, 1, 0.05, '', 'Leaves: thicken alpha with distance (keeps far crowns full)'),
    // --- parked cars and street furniture (R5 stage (d))
    parkedLodNear: p(22, 5, 80, 1, 'm', 'Parked cars: full detail out to'),
    parkedLodFar: p(60, 20, 200, 5, 'm', 'Parked cars: middle detail out to, then the far version'),
    parkedPaintRoughness: p(0.32, 0.05, 1, 0.01, '', 'Parked cars: paint roughness'),
    parkedGlassReflection: p(0.55, 0, 1, 0.05, '', 'Parked cars: how much sky the glass reflects'),
    // --- moving traffic (R6 stage (b)); paint and glass share the parked cars' settings
    trafficLodNear: p(25, 5, 80, 1, 'm', 'Traffic: full detail (separate wheels) out to'),
    trafficLodFar: p(70, 20, 200, 5, 'm', 'Traffic: middle detail out to, then the far version (wheels baked in)'),
    trafficHeadGlow: p(0.6, 0, 4, 0.05, '', 'Traffic: daytime running lamp glow'),
    trafficLampGlow: p(1.4, 0, 8, 0.1, '', 'Traffic: brake, indicator and reverse lamp glow'),
    trafficTailGlow: p(0.5, 0, 4, 0.05, '', 'Traffic: tail lamp glow with the lights on'),
    trafficIndicatorGlow: p(4, 0, 12, 0.1, '', 'Traffic: indicator lens glow while lit (brighter than the other lamps, to read in daylight)'),
    trafficFlareSize: p(0.5, 0, 1.5, 0.05, 'm', 'Traffic: size of the glow drawn over a lit indicator (0: none)'),
    trafficFlare: p(1.6, 0, 4, 0.1, '', 'Traffic: brightness of the glow drawn over a lit indicator'),
    trafficPitch: p(0.006, 0, 0.03, 0.001, 'rad per m/s²', 'Traffic: body pitch under braking and acceleration'),
    trafficRoll: p(0.008, 0, 0.03, 0.001, 'rad per m/s²', 'Traffic: body roll in turns'),
    trafficTiltEase: p(6, 1, 20, 0.5, '1/s', 'Traffic: how fast the body settles into its lean'),
    trafficMaxTilt: p(0.05, 0, 0.12, 0.005, 'rad', 'Traffic: most the body leans'),
    furnitureRange: p(170, 60, 400, 10, 'm', 'Street furniture drawn out to (lights, poles, fences, carts...)'),
    // --- shadows (R1). Distances are from the camera. Which cascades exist depends on the quality setting.
    shadowDistance: p(140, 40, 300, 5, 'm', 'Shadow distance (cascades)'),
    cascade1End: p(9, 2, 40, 0.5, 'm', 'Cascade 1 ends (sharpest, near the car)'),
    cascade2End: p(26, 5, 100, 1, 'm', 'Cascade 2 ends'),
    cascade3End: p(64, 10, 200, 1, 'm', 'Cascade 3 ends (cascade 4 runs to the shadow distance)'),
    cascadeSplitTwo: p(28, 5, 100, 1, 'm', 'With 2 cascades: the first ends'),
    shadowDistanceSingle: p(70, 20, 200, 5, 'm', 'Shadow distance (single map)'),
    shadowBias: p(-2, -30, 30, 0.5, '×0.0001', 'Shadow bias'),
    shadowNormalBias: p(0.04, 0, 0.5, 0.01, 'm', 'Shadow normal bias'),
    shadowStrength: p(0.82, 0.3, 1, 0.01, '', 'Shadow darkness (1 = all sunlight blocked; lower lets sky light into the shade)'),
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
    lampTailIdle: p(0.08, 0, 1, 0.01, '', 'Lamps: tail lenses when off (daylight through the red lens)'),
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
    treeSway: choice(1, 'Tree sway in the wind', OFF_ON),
    mirrorRear: choice(1, 'Rear-view mirror', OFF_ON),
    mirrorLeft: choice(1, 'Left door mirror', OFF_ON),
    mirrorRight: choice(1, 'Right door mirror', OFF_ON),
    mirrorSize: choice(2, 'Mirror resolution (width)', ['128 px', '256 px', '512 px']),
    mirrorRate: choice(0, 'Mirror update', ['Every frame', 'Every 2nd frame', 'Every 3rd frame']),
    maxPixelRatio: p(2, 0.5, 2, 0.25, '×', 'Resolution cap (device pixels per CSS pixel)'),
    detailRange: p(1, 0.4, 1, 0.05, '×', 'Detail distance: scales how far trees, shrubs, houses, furniture and parked-car detail reach'),
  },
  audio: {
    // R4: the volume sliders of the menu. 0 to 1; the gain is the square, so the lower half is useful.
    master: p(0.8, 0, 1, 0.05, '', 'Master volume'),
    engine: p(0.7, 0, 1, 0.05, '', 'Engine volume'),
    effects: p(0.8, 0, 1, 0.05, '', 'Effects volume (tyres, wind, traffic, horn, ambience)'),
    music: p(0.5, 0, 1, 0.05, '', 'Music volume (menus and score screen only)'),
    mute: choice(0, 'Mute everything (M)', OFF_ON),
  },
  traffic: {
    // R6 stage (c1): the traffic AI. Read by the simulation, so every number here is part of what a replay needs.
    // The car count is taken at the start of each test from the preset then in force.
    carsLow: p(10, 0, 32, 1, '', 'Cars in town on the Low preset (next test)'),
    carsMedium: p(16, 0, 32, 1, '', 'Cars in town on the Medium preset (next test)'),
    carsHigh: p(24, 0, 32, 1, '', 'Cars in town on High and Custom (next test)'),
    // R6 stage (c2): how busy and how careless the town is. The share of the preset's count, how often cars come in as
    // a bunch of 2 to 4 (so queues form at stop lines), and the share of drivers with one small habit (a late or missing
    // signal, 5 to 8 km/h over, a slow rolling stop, stopping a little past the line, a hesitant start).
    difficulty: choice(1, 'Traffic difficulty (next test)', ['Easy', 'Normal', 'Busy']),
    densityEasy: p(0.6, 0, 1, 0.05, '×', 'Easy: share of the preset\'s car count'),
    densityNormal: p(0.85, 0, 1, 0.05, '×', 'Normal: share of the preset\'s car count'),
    densityBusy: p(1, 0, 1, 0.05, '×', 'Busy: share of the preset\'s car count'),
    bunchEasy: p(0.25, 0, 1, 0.05, '', 'Easy: chance a new car brings 1 to 3 more behind it'),
    bunchNormal: p(0.55, 0, 1, 0.05, '', 'Normal: chance a new car brings 1 to 3 more behind it'),
    bunchBusy: p(0.75, 0, 1, 0.05, '', 'Busy: chance a new car brings 1 to 3 more behind it'),
    mistakesEasy: p(0, 0, 1, 0.05, '', 'Easy: share of drivers with a small habit'),
    mistakesNormal: p(0.12, 0, 1, 0.05, '', 'Normal: share of drivers with a small habit'),
    mistakesBusy: p(0.25, 0, 1, 0.05, '', 'Busy: share of drivers with a small habit'),
    accel: p(1.5, 0.5, 3, 0.05, 'm/s²', 'Following: easy acceleration'),
    startAccel: p(2.0, 0.5, 3.5, 0.05, 'm/s²', 'Acceleration away from a stop line'),
    comfortBrake: p(2.2, 1, 4, 0.05, 'm/s²', 'Following: comfortable braking'),
    maxBrake: p(7.5, 4, 9.5, 0.1, 'm/s²', 'Hardest braking (emergencies only)'),
    headway: p(2.0, 1, 3, 0.05, 's', 'Following gap at speed (each driver ±0.25 s)'),
    minGap: p(2.0, 1, 4, 0.1, 'm', 'Gap to the car ahead when stopped'),
    jerk: p(3.0, 1, 10, 0.1, 'm/s³', 'Most the acceleration changes per second (smooth starts and stops)'),
    speedSpread: p(0.07, 0, 0.15, 0.01, '', 'Drivers keep this share under the limit, at most (seeded per driver)'),
    reactionMin: p(0.4, 0, 2, 0.05, 's', 'Reaction before moving off: quickest driver'),
    reactionMax: p(1.0, 0, 3, 0.05, 's', 'Reaction before moving off: slowest driver'),
    stopWait: p(1.0, 0.5, 4, 0.1, 's', 'Shortest full stop at a stop sign'),
    gapMin: p(4.0, 2.5, 10, 0.1, 's', 'Gap accepted to cross or turn: boldest driver'),
    gapMax: p(6.0, 2.5, 12, 0.1, 's', 'Gap accepted to cross or turn: most careful driver'),
    gapLeftExtra: p(0.5, 0, 3, 0.1, 's', 'Extra gap for a left turn across oncoming traffic'),
    gapPatience: p(5, 0, 30, 0.5, 's', 'Waiting this long at a stop, a driver starts to accept shorter gaps'),
    gapShrink: p(0.1, 0, 0.5, 0.01, 's per s', 'How fast the gap a waiting driver needs shrinks (never below gapMin)'),
    deadlockWait: p(3.0, 1, 10, 0.1, 's', 'All-way stop: ready this long (plus up to 2 s), a car breaks a stand-off'),
    pullOutEvery: p(40, 10, 300, 5, 's', 'Parking: a parked car pulls out about this often'),
    parkChance: p(0.08, 0, 0.5, 0.01, '', 'Parking: chance a new car parks at a free space on its way'),
    signalLead: p(30, 10, 60, 1, 'm', 'Turn signal on this far before the turn'),
    spawnDistance: p(120, 40, 300, 5, 'm', 'New cars appear at least this far from the player'),
    stuckDespawn: p(90, 30, 600, 5, 's', 'A car stopped this long, out of sight, is taken away'),
    // R8 stage (e): the real map. Cars live around the player, and change lanes.
    spawnFar: p(220, 120, 600, 10, 'm', 'Real map: new cars appear no further than this from the player (and only out of sight)'),
    sightTrust: p(250, 100, 600, 10, 'm', 'Real map: only a building this near the player counts as hiding a car'),
    retireDistance: p(250, 150, 800, 10, 'm', 'Real map: a car this far off is taken away once out of sight'),
    retireFar: p(400, 200, 1500, 10, 'm', 'Real map: a car this far off is taken away, seen or not'),
    // Map polish pack A1: where the cars are. New cars are shared out round the player by direction, and by kind of
    // street; at a junction a driver is likelier to take the bigger road.
    spawnArterial: p(5, 1, 8, 0.25, '×', 'Real map: an arterial lane takes this many times a residential lane\'s share of new cars'),
    spawnCollector: p(2.5, 1, 8, 0.25, '×', 'Real map: a collector lane takes this many times a residential lane\'s share of new cars'),
    spawnStarved: p(4, 1, 10, 0.5, '×', 'Real map: a lane that no street inside the map leads into (its traffic would come from outside) takes this many times the new cars'),
    spawnLeaving: p(0.25, 0, 1, 0.05, '×', 'Real map: a lane running away from the player takes this share of the new cars a lane toward them does'),
    routeArterial: p(3, 1, 6, 0.1, '×', 'Real map: at a junction, how much likelier a driver is to take an arterial than a residential street'),
    routeCollector: p(1.8, 1, 6, 0.1, '×', 'Real map: at a junction, how much likelier a driver is to take a collector than a residential street'),
    laneChangeSignal: p(2.0, 0.5, 6, 0.1, 's', 'Lane change: signal on this long before moving over'),
    laneChangeTime: p(3.5, 2, 8, 0.1, 's', 'Lane change: time to move across'),
    laneChangeMin: p(14, 8, 40, 1, 'm', 'Lane change: shortest distance to move across (slow traffic)'),
    laneChangeMax: p(45, 20, 90, 1, 'm', 'Lane change: longest distance to move across'),
    laneChangeGap: p(1.2, 0.5, 4, 0.1, 's', 'Lane change: gap left to the car behind in the new lane'),
    laneChangeBrake: p(1.5, 0.5, 4, 0.1, 'm/s²', 'Lane change: the car behind must not need to brake harder than this'),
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
export type TrafficTuning = Values<typeof TUNING_SPEC.traffic>;
export type AudioTuning = Values<typeof TUNING_SPEC.audio>;
export interface Tuning {
  vehicle: VehicleTuning;
  input: InputTuning;
  render: RenderTuning;
  car: CarTuning;
  driver: DriverTuning;
  camera: CameraTuning;
  quality: QualityTuning;
  traffic: TrafficTuning;
  audio: AudioTuning;
}

export const TUNING_SECTIONS: { key: TuningSection; title: string }[] = [
  { key: 'vehicle', title: 'Vehicle' },
  { key: 'input', title: 'Input and head turn' },
  { key: 'driver', title: 'Driver checks (shoulder, mirrors)' },
  { key: 'camera', title: 'Cameras' },
  { key: 'quality', title: 'Quality' },
  { key: 'render', title: 'Lighting, shadows and effects' },
  { key: 'car', title: 'Car look, cockpit and body lean' },
  { key: 'traffic', title: 'Traffic AI' },
  { key: 'audio', title: 'Sound' },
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
