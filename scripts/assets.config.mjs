// What `npm run assets` builds, as data. Originals live in assets-src/ (git-ignored); ASSETS.md records the
// licence of each. Everything listed under `fetch` downloads without a login, so
//   npm run assets -- --fetch
// can rebuild assets-src/ on a fresh clone.

const polyHaven = (id, map, ext = 'png') => ({
  url: `https://dl.polyhaven.org/file/ph-assets/Textures/${ext}/2k/${id}/${id}_${map}_2k.${ext}`,
  to: `textures/${id}/${id}_${map}_2k.${ext}`,
});

const ambientCg = (id) => ({
  url: `https://ambientcg.com/get?file=${id}_2K-PNG.zip`,
  to: `textures/${id}/${id}_2K-PNG.zip`,
  unzip: true,
});

/** Sizes built for the Low, Medium and High presets (pixels per side). */
export const TEXTURE_SIZES = [512, 1024, 2048];

/** PBR texture sets. Each becomes <name>_color, <name>_normal and <name>_orm (occlusion, roughness, metalness).
    `tileMetres` is how much ground one copy of the texture covers. */
export const TEXTURES = {
  asphalt: {
    tileMetres: 2.1,   // the size Poly Haven gives for the scan
    fetch: [polyHaven('clean_asphalt', 'diff'), polyHaven('clean_asphalt', 'nor_gl'), polyHaven('clean_asphalt', 'arm')],
    color: 'textures/clean_asphalt/clean_asphalt_diff_2k.png',
    normal: 'textures/clean_asphalt/clean_asphalt_nor_gl_2k.png',
    arm: 'textures/clean_asphalt/clean_asphalt_arm_2k.png',
  },
  concrete: {
    tileMetres: 2.4,   // ambientCG gives no size for this set; chosen so the trowel marks look sidewalk-sized
    fetch: [ambientCg('Concrete034')],
    color: 'textures/Concrete034/Concrete034_2K-PNG_Color.png',
    normal: 'textures/Concrete034/Concrete034_2K-PNG_NormalGL.png',
    // No packed file in ambientCG sets: roughness is a separate greyscale image (this one has no occlusion map).
    roughness: 'textures/Concrete034/Concrete034_2K-PNG_Roughness.png',
  },
  grass: {
    tileMetres: 2.5,   // ambientCG gives no size for this set; chosen so blades look lawn-sized
    fetch: [ambientCg('Grass001')],
    color: 'textures/Grass001/Grass001_2K-PNG_Color.png',
    normal: 'textures/Grass001/Grass001_2K-PNG_NormalGL.png',
    occlusion: 'textures/Grass001/Grass001_2K-PNG_AmbientOcclusion.png',
    roughness: 'textures/Grass001/Grass001_2K-PNG_Roughness.png',
  },
};

/** Wall and roof textures for the houses, built as one texture array per map (colour, normal, packed
    occlusion/roughness/metalness) with one layer each, so every house shares one material (R5 stage (b)).
    Houses are seen from 8 m and more, so the array stops at 1024 px: the High preset loads 1024 too.
    `tone`: how the colour image is prepared for tinting (the game multiplies it by each house's colour):
      'grey'  - colour removed, average brightness moved to `level` (siding, stucco, shingles take any paint colour)
      'keep'  - colour kept, average brightness moved to `level` (brick keeps its mortar lines and its red)
    `tileMetres`: wall or roof area one copy of the texture covers (measured from the image: see each note). */
export const HOUSE_LAYERS = [
  {
    name: 'siding', tone: 'grey', level: 0.78,
    tileMetres: 1.6,   // 8 lap boards per image; boards of 20 cm exposure, typical of 1970s siding
    fetch: [ambientCg('WoodSiding009')],
    color: 'textures/WoodSiding009/WoodSiding009_2K-PNG_Color.png',
    normal: 'textures/WoodSiding009/WoodSiding009_2K-PNG_NormalGL.png',
    occlusion: 'textures/WoodSiding009/WoodSiding009_2K-PNG_AmbientOcclusion.png',
    roughness: 'textures/WoodSiding009/WoodSiding009_2K-PNG_Roughness.png',
  },
  {
    name: 'stucco', tone: 'grey', level: 0.8,
    tileMetres: 2,     // no scale given; a trowelled finish at 2 m reads right at house distance
    fetch: [ambientCg('Plaster001')],
    color: 'textures/Plaster001/Plaster001_2K-PNG_Color.png',
    normal: 'textures/Plaster001/Plaster001_2K-PNG_NormalGL.png',
    roughness: 'textures/Plaster001/Plaster001_2K-PNG_Roughness.png',
  },
  {
    name: 'brick', tone: 'keep', level: 0.42,
    tileMetres: 1.15,  // 15 courses per image at 65 mm brick and 10 mm mortar
    fetch: [ambientCg('Bricks005')],
    color: 'textures/Bricks005/Bricks005_2K-PNG_Color.png',
    normal: 'textures/Bricks005/Bricks005_2K-PNG_NormalGL.png',
    roughness: 'textures/Bricks005/Bricks005_2K-PNG_Roughness.png',
  },
  {
    name: 'shingles', tone: 'grey', level: 0.5,
    tileMetres: 3,     // the scan is 3 m across (Poly Haven); flat even tabs that read as asphalt shingles
    fetch: [polyHaven('roof_slates_03', 'diff'), polyHaven('roof_slates_03', 'nor_gl'), polyHaven('roof_slates_03', 'arm')],
    color: 'textures/roof_slates_03/roof_slates_03_diff_2k.png',
    normal: 'textures/roof_slates_03/roof_slates_03_nor_gl_2k.png',
    arm: 'textures/roof_slates_03/roof_slates_03_arm_2k.png',
  },
];
/** Texture sizes built for the house array: Low gets the first, Medium and High the second. */
export const HOUSE_TEXTURE_SIZES = [512, 1024];

/** The house pack: 11 houses in one file, rebuilt as one mesh per house, in metres, front wall at z = 0 facing +z,
    ground at y = 0, centred across. Textures and the pack's own materials are dropped: each triangle keeps only
    which part of the house it is (`slots`), and the game paints and textures each part.
    - `scale`: metres per unit. Measured from Cube.004's garage door, 1.17 x 0.90 units: a standard 9 x 7 ft door
      (2.74 x 2.13 m) gives 2.35.
    - `ground`: the pack's ground plane height, in units.
    - per house: `name` the game uses; `front` the z (units) of the main front wall (or of the garage door, where
      there is one), placed on the setback line; `garage` / `carport` the x span (units) of the built-in garage door
      or carport slab, so a driveway can be lined up with it; `kinds` the lot kinds it may stand on; `lift` units
      to raise it by. */
export const HOUSE_PACK = {
  source: 'models/house_asset_pack/scene.gltf',
  scale: 2.35,
  ground: -0.04,
  simplify: 0.0005,   // greatest surface movement when merging needless triangles, as a share of each house's size
  // Lower detail levels for houses further away (R6): each part (slot) simplified on its own to about `ratio` of its
  // triangles, its surface allowed to move by `error` of the part's size. The pack's parts are open shells whose
  // borders the ordinary simplifier keeps, so it barely gets below 75 %; these use meshoptimizer's sloppy simplifier,
  // which ignores topology (as the parked cars' far level). Built as `<name>~lod1`, `<name>~lod2`.
  levels: [{ ratio: 0.35, error: 0.015 }, { ratio: 0.12, error: 0.05 }],
  slots: { bricks: 'accent', panneling: 'cladding', shingles: 'roof', material: 'trim', glass: 'glass', iron: 'metal', Plaster17_6K: 'slab' },
  dropMaterials: ['handle', 'black', 'Material'],   // door handles (463 triangles each), the ground plane, the 3D text labels
  houses: {
    'Cube': { name: 'cottage', front: 0.73, kinds: [] },   // 5.6 m wide: too small for any lot here; kept out
    'Cube.001': { name: 'carport-ranch', front: 0.74, carport: [15.99, 17.14], kinds: ['bungalow'] },
    'Cube.002': { name: 'porch-ell', front: -5.23, kinds: ['bungalow'] },
    'Cube.003': { name: 'gable-ranch', front: -3.83, kinds: ['bungalow'] },
    'Cube.004': { name: 'garage-ranch', front: -5.36, garage: [-4.35, -3.18], kinds: ['bungalow', 'bilevel'] },
    'Cube.005': { name: 'split-carport', front: 1.12, carport: [9.96, 11.02], kinds: ['bilevel', 'twoStorey'] },
    // Its garage sits 0.35 units below the ground, down a ramp: lifted so the garage floor meets a level driveway.
    // Its front stair and the stepped wall beside it are sided like the house, which reads as a slanted stack of
    // planks: anything of wall material standing more than 0.15 m in front of the front wall becomes concrete.
    'Cube.006': { name: 'raised-bilevel', front: -0.24, lift: 0.35, garage: [2.82, 3.74], kinds: ['bilevel', 'twoStorey'],
      reslot: [{ from: ['cladding', 'accent'], to: 'slab', frontOf: 0.15 }] },
    'Cube.007': { name: 'double-ranch', front: -4.97, garage: [7.46, 9.44], kinds: ['bungalow', 'twoStorey'] },
    'Cube.008': { name: 'long-ranch', front: -5.84, kinds: ['bungalow'] },
    'Cube.009': { name: 'garage-split', front: 0.77, garage: [-3.90, -2.82], kinds: ['bilevel', 'twoStorey'] },
    'Cube.010': { name: 'split-patio', front: 0.84, carport: [-9.61, -8.65], kinds: ['bilevel', 'twoStorey'] },
  },
};

/** Trees and shrubs (R5 stage (c)), from four CC BY packs (ASSETS.md). All of them become one model file, one mesh per
    species variant, detail level and part (`<variant>/<lod>/bark` and `<variant>/<lod>/leaves`), and three texture
    arrays: bark colour, leaf cards (RGBA) and far billboards (RGBA). Each vertex carries `_LAYER`, its layer in the
    bark array (bark) or in the leaf arrays (leaves: cards first, then billboards), so every tree in the street is one
    bark and one leaf draw call per pass.
    - `sources`: the pack files.
    - `bark` / `cards`: texture layers, by source and material name. A card's `level` is the average brightness
      (linear) its leaves are brought to, hue kept: the packs differ fourfold (the maple's clusters are near black next
      to the elm's), so species would not match side by side. Billboards take the level of their source's card.
    - `variants`: what is built. A pack variant takes the pack's own detail levels by node-name prefix (`levels`: the
      part of each mesh name after the prefix); its billboard is a level too. A variant with `generated` levels is
      thinned here: `bark` keeps that share of the bark triangles (meshoptimizer), `cards` keeps that share of the leaf
      cards, each grown by `grow` about its middle so the crown stays as full. `{ billboard: true }` bakes a far level
      for packs that have none: two crossed quads, each showing the full tree drawn from that side. `trunk` slims the
      lower trunk (see slimTrunk in scripts/lib/trees.mjs): the elm's is as thick as an old tree's at any size.
    - `bend`: how far leaf normals are turned outward from the crown's middle (0 = as the cards face, 1 = a ball),
      which shades a crown as one soft mass instead of a noise of card facings. */
export const TREE_PACK = {
  sources: {
    elm: 'models/elm_tree/scene.gltf',
    spruce: 'models/spruce/scene.gltf',
    maple: 'models/maple_trees_pack_lowpoly_game_ready_lods/scene.gltf',
    lilac: 'models/lilac_bush_pack_12_vars_lods_game_ready/scene.gltf',
  },
  bark: [
    { name: 'elm', source: 'elm', material: 'bark07_0Mat' },
    { name: 'spruce', source: 'spruce', material: 'bark08_0Mat' },
    { name: 'maple', source: 'maple', material: 'Bark_Mat' },
    { name: 'lilac', source: 'lilac', material: 'Bark_mat' },
  ],
  cards: [
    { name: 'elm', source: 'elm', material: 'elm_leaf_1Mat', level: 0.15 },
    { name: 'spruce', source: 'spruce', material: 'spruce_branch_1Mat', level: 0.1 },
    { name: 'spruce-twig', source: 'spruce', material: 'branch06_2Mat' },
    { name: 'maple', source: 'maple', material: 'Cluster_Mat', level: 0.13 },
    { name: 'lilac', source: 'lilac', material: 'Brunches_mat', level: 0.15 },
  ],
  bend: 0.7,
  // Baked billboards: bark colour multiplier, as the bark shader applies it (tint 0.8, 0.72, 0.64 x brightness 0.75).
  billboardBark: [0.6, 0.54, 0.48],
  variants: {
    elm: { source: 'elm', kind: 'elm', trunk: { slim: 0.7, from: 1.2, to: 3.2, radius: 0.7 }, generated: [{ bark: 1, cards: 1, grow: 1 }, { bark: 0.35, cards: 0.6, grow: 1.22 }, { billboard: true }] },
    spruce: { source: 'spruce', kind: 'spruce', generated: [{ bark: 1, cards: 1, grow: 1 }, { bark: 0.25, cards: 0.6, grow: 1.2 }, { billboard: true }] },
    'maple-l1': { source: 'maple', kind: 'maple', size: 'large', prefix: 'Acer_large_1_', levels: ['LOD1', 'LOD2', 'Billboard_LOD3'] },
    'maple-l3': { source: 'maple', kind: 'maple', size: 'large', prefix: 'Acer_large_3_', levels: ['LOD1', 'LOD2', 'Billboard_LOD3'] },
    'maple-m1': { source: 'maple', kind: 'maple', size: 'medium', prefix: 'Acer_medium_1_', levels: ['LOD1', 'LOD2', 'Billboard_LOD3'] },
    'maple-m2': { source: 'maple', kind: 'maple', size: 'medium', prefix: 'Acer_medium_2_', levels: ['LOD1', 'LOD2', 'Billboard_LOD3'] },
    'maple-m3': { source: 'maple', kind: 'maple', size: 'medium', prefix: 'Acer_medium_3_', levels: ['LOD1', 'LOD2', 'Billboard_LOD3'] },
    'maple-s1': { source: 'maple', kind: 'maple', size: 'small', prefix: 'Acer_small_1_', levels: ['LOD0', 'LOD2', 'Billboard_LOD3'] },
    'maple-s2': { source: 'maple', kind: 'maple', size: 'small', prefix: 'Acer_small_2_', levels: ['LOD0', 'LOD2', 'Billboard_LOD3'] },
    'maple-s3': { source: 'maple', kind: 'maple', size: 'small', prefix: 'Acer_small_3_', levels: ['LOD0', 'LOD2', 'Billboard_LOD3'] },
    'lilac-b1': { source: 'lilac', kind: 'lilac', size: 'large', prefix: 'Lilac_bush_1_', levels: ['LOD1', 'LOD2', 'LOD3'] },
    'lilac-b2': { source: 'lilac', kind: 'lilac', size: 'large', prefix: 'Lilac_bush_2_', levels: ['LOD1', 'LOD2', 'LOD3'] },
    'lilac-b3': { source: 'lilac', kind: 'lilac', size: 'large', prefix: 'Lilac_bush_3_', levels: ['LOD1', 'LOD2', 'LOD3'] },
    'lilac-s1': { source: 'lilac', kind: 'lilac', size: 'small', prefix: 'Lilac_small_bush_1_', levels: ['LOD1', 'LOD2', 'LOD3'] },
    'lilac-s2': { source: 'lilac', kind: 'lilac', size: 'small', prefix: 'Lilac_small_bush_2_', levels: ['LOD1', 'LOD2', 'LOD3'] },
    'lilac-s3': { source: 'lilac', kind: 'lilac', size: 'small', prefix: 'Lilac_small_bush_3_', levels: ['LOD1', 'LOD2', 'LOD3'] },
  },
};
/** Texture sizes per tree array: Low gets the first, Medium and High the last. Billboards are only seen far away. */
export const TREE_TEXTURE_SIZES = { bark: [256, 512], cards: [512, 1024], billboards: [256, 512] };

/** HDRI skies, fetched as they are. */
export const HDRIS = {
  fetch: ['1k', '2k'].map((size) => ({
    url: `https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/${size}/kloofendal_48d_partly_cloudy_puresky_${size}.hdr`,
    to: `hdri/kloofendal_48d_partly_cloudy_puresky_${size}.hdr`,
  })),
};

/** Downloaded models (the user fetches these: Sketchfab needs a login; ASSETS.md says where and what).
    Each is rebuilt into named parts so the game can move them, and written once per texture size.
    - `front`: which way the model's nose points in its own file. The game wants the nose along -z.
    - `scale`: applied to the whole model.
    - `prefix`: if the file's part nodes share a prefix, it is stripped before names are matched below. Without it a
      mesh is matched by its nearest named parent, with the exporter's trailing "_12" removed.
    - `pose`: node name -> rotation (quaternion), to undo a pose the file was saved in.
    - `parts`: output part name -> source nodes (names or patterns). `pivot` moves the part's origin to its own
      centre, so it can spin or turn in place. `material` gives the part its own copy of the source material under
      that name, without its colour texture (the game sets the look, e.g. window glass).
    - `materials`: source material name -> the name the game looks up, or an object to fold it into the one shared
      "trim" material (a palette of plain looks: `color` in linear RGB, `rough`, `metal`; the source material's own
      values where not given). Every mesh is a draw call in every pass, so plain materials are folded together.
    - `clearcoat`: output materials given a clear coat (the game's paint sliders expect one).
    - `textures`: file -> function that edits the picture before it is compressed.
    - `add`: boxes made here for something the model lacks, in the game's axes and metres, after scaling.
    - `detail`: texture size -> how far to thin the geometry: the first rule whose pattern matches a source node gives
      the share of its triangles to keep (and, as a third value, its own error limit); `error` is how far the
      surface may move, as a share of the part's size.
    - `drop`: source nodes left out.
    - `build: false`: kept for a later milestone, not built or shipped now. */
const PAINTED = /^(bumper-(front|rear)|door-(front|rear)-[lr]|fender-front-[lr]|hood|sedan-unibody|trunk|side-mirror-[lr])$/;
// Doors and front wings have thin folded edges that thinning damages first, so on Medium and High they keep every
// triangle.
const THIN_PANELS = /^(door-(front|rear)-[lr]|fender-front-[lr])$/;
const WIPERS = /^Windshield Wiper/;
const STRAIGHT = [-0.012, 0, 0, 0.99993];   // the rear wheels' own rotation in the file
const plain = {};

/** The rear-view mirror the sedan lacks: a housing on a short stalk at the top of the windscreen, turned toward
    the driver. */
const MIRROR = { yaw: -0.3, pitch: 0.08 };
/** Lamp numbers, stored in the lamps' vertex colours. Must match LAMP in src/render/car.ts. */
const LAMP = { none: 0, tailLeft: 1, reverse: 2, left: 3, right: 4, lowBeam: 5, position: 6, tailRight: 7 };
const DARK_PLASTIC = { color: [0.012, 0.012, 0.014], rough: 0.5, metal: 0 };

export const MODELS = {
  car: {
    source: 'models/generic_sedan_car/scene.gltf',
    front: '+z',
    scale: 0.9,   // 4.98 x 1.94 m in the file; the sim's car is 4.4 x 1.8 m
    // Saved with the front wheels turned about 26 degrees.
    pose: { 'DEF-Wheel.Ft.L_124': STRAIGHT, 'DEF-Wheel.Ft.R_128': STRAIGHT },
    parts: {
      body: { nodes: [PAINTED, WIPERS, /^brake-(caliper|disc)-/, 'bumper-front-grill-frame', 'front-grill', /^honeycomb-grill-pattern/,
        'frame-middle', 'center-console', 'column-wheel', 'dashboard', /^door-(front|rear)-interior-panel-[lr]$/, /^(front|rear)-seat/,
        'roof-pillars-interior', /^headlights-(cover|frame|led-trim)-[lr]$/, /^headlight-projector-trim-[lr]$/,
        /^taillight-(back|trim-(01-)?[lr]$)/, /^side-mirror-trim-[lr]$/, /^wheel-fender-[lr]$/, 'windshield-grill'] },
      glass: { nodes: [/^door-(front|rear)-(window|trim)-glass-[lr]$/, 'glass-rear', 'windshield'], material: 'glass' },
      // `axis`: turned so the game can spin it about its own column.
      steering_wheel: { nodes: ['steering-wheel'], pivot: true, axis: true },
      // Panels the game paints: the instrument face in the binnacle, and the number plates.
      gauges: { nodes: [] },
      plates: { nodes: [] },
      // Everything that lights up, in one mesh with one material: each separate mesh is a draw call in every pass.
      // `lamp`: each piece's lens colour (linear RGB) and which lamp it is. The game lights each lamp number on its
      // own (src/render/car.ts, LAMP). The model has only red rear lenses, so the jobs are shared out:
      lamps: {
        nodes: [/^headlight-projector-[lr]$/, /^headlights-drl/, /^headlights-led-[lr]$/, /^taillight-(led|lens)/, /^taillight-trim-top-[lr]$/],
        lamp: [
          // Outer red lenses: tail, brake, and the rear indicators (red, as on many North American cars: the amber
          // strips below sit inside the housing, hidden behind these lenses).
          ['taillight-lens-l', [0.42, 0.012, 0.01], LAMP.tailLeft],    // a clear red when off (it read dark grey at 0.16)
          ['taillight-lens-r', [0.42, 0.012, 0.01], LAMP.tailRight],
          [/^taillight-led-02-[lr]$/, [0.1, 0.1, 0.1], LAMP.none],                  // reflectors behind the boot-lid lenses
          [/^taillight-(lens-trunk|led)-[lr]$/, [0.42, 0.012, 0.01], LAMP.reverse],  // boot-lid lenses: red when off, white light when reversing
          [/^taillight-trim-top-[lr]$/, [0.2, 0.06, 0.004], LAMP.none],              // amber strips, hidden inside the housing
          ['headlights-led-l', [0.05, 0.05, 0.055], LAMP.left],                      // headlamp LED strips: front indicators
          ['headlights-led-r', [0.05, 0.05, 0.055], LAMP.right],
          [/^headlight-projector-[lr]$/, [0.06, 0.06, 0.065], LAMP.lowBeam],
          [/^headlights-drl/, [0.035, 0.035, 0.04], LAMP.position],                  // headlamp bezels
        ],
      },
      wheel_fl: { nodes: ['generic-tire-low', 'generic-wheel'], pivot: true },
      wheel_fr: { nodes: ['generic-tire-low.001', 'generic-wheel.001'], pivot: true },
      // The rear wheels share an axle and never steer, so they are one mesh turning about the axle's middle.
      wheel_rear: { nodes: ['generic-tire-low.002', 'generic-wheel.002', 'generic-tire-low.003', 'generic-wheel.003'], pivot: true },
    },
    materials: {
      'Car_Paint_-_All_Colors': 'paint',
      // The cabin keeps only its normal map; each piece gets its own colour from `tints`.
      interior: { name: 'interior', rough: 0.72 },
      'Glass_-_Clear': 'lamp_glass',
      Plastic_ext_matt: plain,
      Plastic_ext_gloss: plain,
      'Metal-dark': plain,
      Headlight_Metal: plain,
      'Glass_-_Clear_-_Bumps': plain,
      'Glass_-_Red_-_Rough': plain,
      'Glass_-_Red': plain,
      'Metal_-_Black_-_Rough_0.2': plain,
      'Rubber_-_Black': plain,
      // These had textures that were one flat colour, or detail too small to see from any game camera.
      'Metal_-_Chrome_-_Rough': { color: [0.55, 0.58, 0.58] },
      MetalStainlessSteelBrushedElongated005_2K: { color: [0.55, 0.58, 0.58], rough: 0.25, metal: 1 },   // wheel rims
      'suspension-pipe-brakes': { color: [0.3, 0.31, 0.33], rough: 0.4, metal: 1 },                      // discs and calipers
      'car-bottom': { color: [0.03, 0.03, 0.03], rough: 0.9, metal: 0 },                                 // floor pan
      // Tyres: plain rubber. The tyre texture carried small sidewall marks; none of it is shipped.
      'tire-low': { color: [0.02, 0.02, 0.022], rough: 0.85, metal: 0 },
      // The grille meshes were see-through pictures on two flat cards: now plain dark panels.
      'honeycomb-grill-pattern': { color: [0.01, 0.01, 0.01], rough: 0.6, metal: 0 },
      'honeycomb-grill-pattern-small': { color: [0.01, 0.01, 0.01], rough: 0.6, metal: 0 },
    },
    clearcoat: ['paint'],
    // Cabin colours (linear RGB) by source node. A third value moves the piece to another material.
    tints: {
      interior: [
        [/(front|rear)-seat/, [0.035, 0.035, 0.038], 'fabric'],
        ['roof-pillars-interior', [0.13, 0.125, 0.115], 'fabric'],          // headliner and pillar trims
        ['dashboard', [0.022, 0.022, 0.024]],                            // dark soft-touch
        [/^door-(front|rear)-interior-panel-[lr]$/, [0.11, 0.10, 0.09]],  // lighter lower trim
        ['center-console', [0.05, 0.048, 0.046]],
        ['column-wheel', [0.02, 0.02, 0.021]],
        ['steering-wheel', [0.018, 0.018, 0.018]],
      ],
    },
    looks: {
      fabric: { rough: 1, sheen: [0.35, 0.35, 0.35], sheenRough: 0.6 },
      lamps: { rough: 0.12 },
    },
    // Faces given a look of their own inside a bigger mesh.
    faces: [
      // The door mirrors' glass is part of the painted shell in the model: the rear-facing faces become a panel of
      // their own that the game shows the mirror image on.
      { nodes: 'side-mirror-l', facing: [0, 0, 1], minDot: 0.6, material: 'mirror_left' },
      { nodes: 'side-mirror-r', facing: [0, 0, 1], minDot: 0.6, material: 'mirror_right' },
      // What is left facing the driver around the glass is the housing's inner rim: dark plastic, not paint.
      { nodes: /^side-mirror-[lr]$/, facing: [0, 0, 1], minDot: 0.1, name: 'mirror bezel', look: DARK_PLASTIC },
      // The centre screen, found by where it sat in the old cabin texture: a dark glossy panel.
      { nodes: 'dashboard', uv: [0.232, 0.806, 0.281, 0.835], name: 'screen', look: { color: [0.004, 0.004, 0.005], rough: 0.15, metal: 0 } },
    ],
    textures: {
      // The body colour is one flat grey-blue with black trim painted in. Divided by that colour it becomes white
      // with black trim, so the game's paint colour tints the body and leaves the trim black.
      'textures/Car_Paint_-_All_Colors_baseColor.png': async (image, sharp) => {
        const { data } = await sharp(image).removeAlpha().extract({ left: 8, top: 8, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
        return sharp(image).removeAlpha().linear([255 / data[0], 255 / data[1], 255 / data[2]], [0, 0, 0]).png().toBuffer();
      },
      // Roughness in that file is 0.1 on the paint, a mirror. Scaled so paint is 1.0: the game's roughness slider
      // then sets the real value, and the clear coat on top supplies the gloss.
      'textures/Car_Paint_-_All_Colors_metallicRoughness.png': async (image, sharp) => {
        const { data } = await sharp(image).removeAlpha().extract({ left: 8, top: 8, width: 1, height: 1 }).raw().toBuffer({ resolveWithObject: true });
        return sharp(image).removeAlpha().linear([1, 255 / data[1], 1], [0, 0, 0]).png().toBuffer();
      },
    },
    add: [
      // Instrument face: a panel across the binnacle opening, tipped back 20 degrees toward the driver's eyes.
      { part: 'gauges', material: 'gauges', quad: { size: [0.2, 0.072], at: [-0.342, 0.907, -0.707], pitch: -0.357 } },
      // Number plates, 300 x 150 mm (the North American size): rear in the bumper's recess, front on the bumper.
      { part: 'plates', material: 'plate', quad: { size: [0.3, 0.15], at: [0, 0.46, 2.248] } },
      { part: 'plates', material: 'plate', quad: { size: [0.3, 0.15], at: [0, 0.423, -2.244], yaw: Math.PI } },
      { part: 'body', name: 'mirror housing', look: DARK_PLASTIC, box: { size: [0.2, 0.06, 0.03], at: [0, 1.19, -0.45], ...MIRROR } },
      { part: 'body', name: 'mirror housing', look: DARK_PLASTIC, box: { size: [0.025, 0.07, 0.025], at: [0, 1.245, -0.47] } },
      // Its glass: a panel just proud of the housing's back face, which the game shows the mirror image on.
      { part: 'body', material: 'mirror_rear', quad: { size: [0.185, 0.047], at: [-0.005, 1.189, -0.4335], ...MIRROR } },
    ],
    detail: {
      512: { error: 0.05, rules: [[WIPERS, 0.04], [PAINTED, 0.22], [/^generic-wheel/, 0.2], [/^generic-tire/, 0.6], [/(seat|interior|dashboard|console|steering|column)/, 0.5], [/./, 0.3]] },
      1024: { error: 0.01, rules: [[WIPERS, 0.08], [THIN_PANELS, 1], [PAINTED, 0.4, 0.004], [/^generic-wheel/, 0.5], [/(seat|interior|dashboard|console|steering|column|generic-tire)/, 1], [/./, 0.65]] },
      2048: { error: 0.01, rules: [[WIPERS, 0.08], [THIN_PANELS, 1], [PAINTED, 0.4, 0.004], [/^generic-wheel/, 0.5], [/(seat|interior|dashboard|console|steering|column|generic-tire)/, 1], [/./, 0.65]] },
    },
    // What the player never sees: engine, exhaust, suspension and the frame under the bonnet and boot.
    drop: [/^engine-/, 'escape-pipes', 'frame-front', 'frame-rear', 'radiator', /^shock-absorber/, /^spring/, /^suspension-/],
  },

  // The first player car (R2 stage (a), first pass). Kept for traffic in R6; not built or shipped until then.
  kiri86: {
    build: false,
    source: 'models/kiri_86/scene.gltf',
    front: '+x',
    prefix: 'kiri86_',
    parts: {
      body: { nodes: ['Body', 'Hood', 'Trunk_door', 'Bumper_front', 'Bumper_rear', 'Bottom', 'Bumper_Front_Inner',
        'bumper_rear_inner', 'Trunk_door_inner', 'Suspension_front', 'Headlights_Glass', 'Taillights_Glass'] },
      glass: { nodes: ['Windshield', 'Rear_window', 'Body_Glass', 'Glass_Driver', 'Glass_Passenger'], material: 'glass' },
      interior: { nodes: ['Interior'] },
      steering_wheel: { nodes: ['Steering_Wheel'], pivot: true },
      lamps: { nodes: ['Headlights', 'Blinkers', 'Reverse', 'Brakelights001'] },
      wheel_fl: { nodes: ['Wheel_FL'], pivot: true },
      wheel_fr: { nodes: ['Wheel_FR'], pivot: true },
      wheel_rear: { nodes: ['Wheel_RL', 'Wheel_RR'], pivot: true },
    },
    materials: {
      kiri86_Bodymat: 'paint',
      UCB_BOTTOM_GT: 'underbody',
      UCB_Lights_and_Glass_Transperent: 'lamp_glass',
      UCB_Interior_Trim: 'interior',
      UCB_Lights_and_Glass: 'lamps',
      RB1c_Tire_1k: 'tyre',
    },
    // The badge sheet imitates real makers' logos and the plates carry US state names: neither is shipped.
    drop: ['Body_Badges', 'Numberplates_Rear', 'Numberplates_Front'],
  },
};

/** Sign faces (R5 stage (d)): scripts/lib/signs.mjs draws them into one atlas per size. What they say comes from the
    world file; the school zone's hours are not part of the rules yet, so they are set here. */
export const SIGN_PACK = {
  world: 'src/world/phase0-intersection.json',
  schoolHours: '7:00 - 19:00',
  sizes: [512, 1024],
  pxPerMm: 0.42,
  pad: 4,
  preview: process.env.SIGN_PREVIEW ?? null,
};

/** Parked cars (R5 stage (d)): scripts/lib/parked.mjs flattens each into models/parked.glb at three detail levels.
    rules: [pattern on "node name|material name", surface class or 'drop', optional fixed colour (sRGB hex)]; the first
    match wins and every part must match one. Classes: paint (the parked car's own colour), glass, trim, metal, lens. */
export const PARKED_PACK = {
  output: 'models/parked.glb',
  // Each level's share of the source triangles and the most the surface may move (fraction of the car's size).
  levels: [{ ratio: 0.6, error: 0.002 }, { ratio: 0.16, error: 0.01 }, { ratio: 0.03, error: 0.1, sloppy: true }],
  cars: {
    kiri86: {
      source: 'models/kiri_86/scene.gltf',
      front: '+x',
      // With the front plate dropped, the dark inner bumper showed through the plate's cut-out: paint it the body colour.
      repaint: [{ match: /Bumper_Front_Inner/, box: [[2.0, 0.35, -0.53], [2.2, 0.54, -0.17]], cls: 'paint' }],
      rules: [
        // The badge sheet imitates real makers' logos and the plates carry US state names: neither is shipped.
        [/Body_Badges|Numberplates/, 'drop'],
        [/_Interior_|Steering_Wheel/, 'drop'],
        [/(Windshield|Rear_window|Body_Glass|Glass_Driver|Glass_Passenger)/, 'glass', '#1a1f25'],
        [/Lights_and_Glass/, 'lens'],
        [/Bodymat/, 'paint'],
        [/RB1c_Tire|UCB_BOTTOM_GT/, 'trim'],
      ],
    },
    wagon: {
      source: 'models/generic_usaeu_station_wagon/scene.gltf',
      front: '-z',
      // The grille shares a near-black material with the lower bumper: its bars become grey trim, near-white in source because it sits in the car's own shade (lens is
      // glossier but its back faces are not drawn, so the inside showed between the bars; metal mirrored the road, black).
      repaint: [{ match: /\|\.001$/, box: [[-0.47, 0.47, -2.40], [0.47, 0.80, -2.05]], cls: 'trim', colour: '#d0d4da' }],
      // The node names are not readable text, so the parts go by material. Its rims share the body's material:
      // paint inside each wheel disc (measured from the tyres) is made silver.
      wheels: [{ to: 'metal', colour: '#b7b8b5', y: 0.33, z: [-1.40, 1.28], r: 0.26, outside: 0.6 }],
      rules: [
        [/\|\.002$/, 'paint'],
        [/\|\.003$/, 'lens', '#8e0f0b'],
        [/\|\.00[47]$/, 'glass', '#1a1f25'],
        // Bumpers, grille and window trim: plain dark-grey plastic, not chrome.
        [/\|material$/, 'trim'],
        [/\|Material$/, 'lens', '#d9d8d0'],
        [/\|material_0$/, 'drop'],
        [/\|\.00[16]$/, 'trim'],
      ],
    },
  },
};

/** Traffic cars (R6 stage (b)): scripts/lib/traffic.mjs builds models/traffic.glb with the wheels cut out (two
    detail levels per side; the body's far level keeps them baked in) and each lamp as its own surface class.
    rules: [pattern on "node name|material name", class or 'drop', optional fixed colour (sRGB hex)]; first match wins.
    Classes: paint, glass, trim, metal, lens; lamps head, blinker, brake (tail and brake), brakeInd (tail, brake and
    the indicator, for red rear signals), reverse; lampGlass (a cover: takes the nearest lamp's class); and
    'wheel:<class>' for wheel parts. headOuterIndicator: cut front indicators from a head lamp's outer ends (|x| m). */
export const TRAFFIC_PACK = {
  output: 'models/traffic.glb',
  levels: [{ ratio: 0.6, error: 0.002 }, { ratio: 0.16, error: 0.01 }, { ratio: 0.03, error: 0.1, sloppy: true }],
  wheelLevels: [{ ratio: 0.4, error: 0.01 }, { ratio: 0.15, error: 0.3, sloppy: true }],
  cars: {
    kiri86: {
      source: 'models/kiri_86/scene.gltf',
      front: '+x',
      // With the front plate dropped, the dark inner bumper showed through the plate's cut-out: paint it the body colour.
      repaint: [{ match: /Bumper_Front_Inner/, box: [[2.0, 0.35, -0.53], [2.2, 0.54, -0.17]], cls: 'paint' }],
      rules: [
        // The badge sheet imitates real makers' logos and the plates carry US state names: neither is shipped.
        [/Body_Badges|Numberplates/, 'drop'],
        [/_Interior_|Steering_Wheel/, 'drop'],
        [/_Wheel_(FL|FR|RL|RR)_/, 'wheel:trim'],
        [/Headlights_Glass|Taillights_Glass/, 'lampGlass'],
        [/(Windshield|Rear_window|Body_Glass|Glass_Driver|Glass_Passenger)/, 'glass', '#1a1f25'],
        [/_Headlights_UCB/, 'head'],
        [/_Blinkers_/, 'blinker'],
        [/_Reverse_/, 'reverse'],
        [/_Brakelights/, 'brake'],
        [/Bodymat/, 'paint'],
        [/UCB_BOTTOM_GT/, 'trim'],
      ],
    },
    kiri94: {
      source: 'models/kiri_94_-_low_poly_model/scene.gltf',
      front: '+x',
      rules: [
        [/Body_Badges|Numberplates/, 'drop'],
        [/_INTERIOR_|Steering_Wheel/, 'drop'],
        [/_WheelStock_/, 'wheel:trim'],
        [/Headlights_Glass|Taillights_Glass/, 'lampGlass'],
        [/(_GLASS_|Glass_Rear|Windshield|Glass_Driver|Glass_Passenger)/, 'glass', '#1a1f25'],
        [/_Headlights_UCB/, 'head'],
        [/_Blinkers_/, 'blinker'],
        [/_Reverse_/, 'reverse'],
        [/_Brakelights_/, 'brake'],
        [/bodymat/, 'paint'],
        [/UCB_BOTTOM/, 'trim'],
      ],
    },
    wagon: {
      source: 'models/generic_usaeu_station_wagon/scene.gltf',
      front: '-z',
      // The grille shares a near-black material with the lower bumper: its bars become grey trim, near-white in source because it sits in the car's own shade (lens is
      // glossier but its back faces are not drawn, so the inside showed between the bars; metal mirrored the road, black).
      repaint: [{ match: /\|\.001$/, box: [[-0.47, 0.47, -2.40], [0.47, 0.80, -2.05]], cls: 'trim', colour: '#d0d4da' }],
      headOuterIndicator: 0.6,
      // The node names are not readable text, so the parts go by material. All four wheels are one node, the only
      // one named with 14 unreadable characters and ".001"; its rims share the body's material and are made silver.
      rules: [
        [/^�{14}\.001_[^|]*\|\.002$/, 'wheel:metal', '#b7b8b5'],
        [/^�{14}\.001_/, 'wheel:trim'],
        [/\|\.002$/, 'paint'],
        // Red rear lenses: tail, brake and (as on many North American cars) the rear indicators.
        [/\|\.003$/, 'brakeInd', '#8e0f0b'],
        [/\|\.00[47]$/, 'glass', '#1a1f25'],
        [/\|material$/, 'trim'],
        [/\|Material$/, 'head', '#d9d8d0'],
        [/\|material_0$/, 'drop'],
        [/\|\.00[16]$/, 'trim'],
      ],
    },
    doutrive78: {
      source: 'models/doutrive_78_-_low_poly_model/scene.gltf',
      front: '+x',
      // With the rear plate dropped, the dark tailgate lining showed through the plate's recess: paint its outer face the
      // body colour (the box stops short of the lining's inside face, which faces the bed).
      repaint: [{ match: /Door_trunk_inner/, box: [[-2.23, 0.5, -0.21], [-2.195, 0.78, 0.21]], cls: 'paint' }],
      // The model has no front indicators, and its round head lamps (0.55 to 0.69 m out) cannot spare an outer end
      // the way the wagon's can, so it signals at the back only.
      rules: [
        // The badge sheet imitates real makers' logos and the plate carries a US state name: neither is shipped.
        // (Front_Plate is the front panel, in body paint, not a number plate: it stays.)
        [/Badges|Numberplates/, 'drop'],
        [/_Interior_|Steering_Wheel/, 'drop'],
        [/_WheelStock_/, 'wheel:trim'],
        // Its head lamps are the glass only, with nothing behind: the glass is the lamp.
        [/Headlights_Glass/, 'head', '#d9d8d0'],
        [/Taillights_Glass/, 'lampGlass'],
        [/(Windshield|GLASS_REAR|Glass_Driver|Glass_Passenger)/, 'glass', '#1a1f25'],
        [/_Blinkers_/, 'blinker'],
        [/_Reverse_/, 'reverse'],
        [/_Brakelights_/, 'brake'],
        [/bodymat/, 'paint'],
        [/UCB_BOTTOM/, 'trim'],
      ],
    },
  },
};

/** First-load size limits from CLAUDE.md, in megabytes. The build fails if a preset goes over. */
export const BUDGET_MB = { low: 25, medium: 60, high: 60 };

/** Which texture size and sky each preset downloads (indexes match the quality config). */
export const PRESET_LOADS = {
  low: { textureSize: 512, sky: '1k' },
  medium: { textureSize: 1024, sky: '2k' },
  high: { textureSize: 2048, sky: '2k' },
};
