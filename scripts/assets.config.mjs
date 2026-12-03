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
    - `prefix`: stripped from the file's node names before they are matched below.
    - `parts`: output part name -> source nodes. `pivot` moves the part's origin to its own centre, so it can
      spin or turn in place. `material` gives the part its own copy of the source material under that name, without its
      colour texture (the game sets the look, e.g. window glass).
    - `materials`: source material name -> the name the game looks up.
    - `drop`: source nodes left out. */
export const MODELS = {
  car: {
    source: 'models/kiri_86/scene.gltf',
    front: '+x',
    prefix: 'kiri86_',
    parts: {
      body: { nodes: ['Body', 'Hood', 'Trunk_door', 'Bumper_front', 'Bumper_rear', 'Bottom', 'Bumper_Front_Inner',
        'bumper_rear_inner', 'Trunk_door_inner', 'Suspension_front', 'Headlights_Glass', 'Taillights_Glass'] },
      glass: { nodes: ['Windshield', 'Rear_window', 'Body_Glass', 'Glass_Driver', 'Glass_Passenger'], material: 'glass' },
      interior: { nodes: ['Interior'] },
      steering_wheel: { nodes: ['Steering_Wheel'], pivot: true },
      // One mesh for every lamp: each separate mesh is a draw call in every pass.
      lamps: { nodes: ['Headlights', 'Blinkers', 'Reverse', 'Brakelights001'] },
      wheel_fl: { nodes: ['Wheel_FL'], pivot: true },
      wheel_fr: { nodes: ['Wheel_FR'], pivot: true },
      // The rear wheels share an axle and never steer, so they are one mesh turning about the axle's middle.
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

/** First-load size limits from CLAUDE.md, in megabytes. The build fails if a preset goes over. */
export const BUDGET_MB = { low: 25, medium: 60, high: 60 };

/** Which texture size and sky each preset downloads (indexes match the quality config). */
export const PRESET_LOADS = {
  low: { textureSize: 512, sky: '1k' },
  medium: { textureSize: 1024, sky: '2k' },
  high: { textureSize: 2048, sky: '2k' },
};
