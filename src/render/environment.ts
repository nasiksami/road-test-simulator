import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import type { RenderTuning } from '../config/tuning';

/* Sky, ambient light, reflections and the sun.
   One HDRI photograph of the sky does three jobs: it is the background, it lights every surface
   from all directions, and it is what glossy surfaces reflect. A directional light is added along
   the direction of the sun in that photograph, so direct light and shadows line up with it. */

const HDRI = 'kloofendal_48d_partly_cloudy_puresky';
const HDRI_SIZES = ['1k', '2k'] as const;   // matches SKY_SIZES in the tuning config
const SUN_DISTANCE = 300;
const HAZE_RADIUS = 2400;                   // m, inside the camera's far plane
// Height above the horizon (m at HAZE_RADIUS) and how solid the haze is there: about 7 degrees of fade.
const HAZE_RINGS: readonly (readonly [height: number, alpha: number])[] =
  [[-500, 1], [0, 1], [50, 0.8], [120, 0.45], [210, 0.15], [320, 0]];

/** Written by `npm run assets` next to each HDRI. */
interface HdriInfo {
  sun: { direction: [number, number, number]; elevationDeg: number };
  /** Linear RGB of the sky just above the horizon. */
  horizon: [number, number, number];
}

const assetUrl = (path: string): string => `${import.meta.env.BASE_URL}assets/${path}`;

/** A wide band of haze around the horizon. The ground fades into the haze colour with distance, and this
    carries the same colour up into the sky, so there is no hard edge where the ground stops. */
function makeHazeBand(material: THREE.Material): THREE.Mesh {
  const SEGMENTS = 48;
  const positions: number[] = [], colors: number[] = [], index: number[] = [];
  for (const [height, alpha] of HAZE_RINGS) {
    for (let i = 0; i <= SEGMENTS; i++) {
      const a = (i / SEGMENTS) * Math.PI * 2;
      positions.push(Math.cos(a) * HAZE_RADIUS, height, Math.sin(a) * HAZE_RADIUS);
      colors.push(1, 1, 1, alpha);
    }
  }
  const row = SEGMENTS + 1;
  for (let r = 0; r < HAZE_RINGS.length - 1; r++) {
    for (let i = 0; i < SEGMENTS; i++) {
      const a = r * row + i, b = a + 1, c = a + row, d = c + 1;
      index.push(a, b, c, b, d, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 4));
  geometry.setIndex(index);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = -1;   // before other see-through things, straight after the solid scene
  return mesh;
}

export class Environment {
  readonly sun = new THREE.DirectionalLight(0xfff4e0, 1);
  /** The sky photograph has no ground in it, so light bounced up from the ground is added separately. */
  private readonly bounce = new THREE.HemisphereLight(0xcfdcf2, 0x8d9478, 1);
  /** Even light from everywhere, so nothing in shade falls to pure black. */
  private readonly floor = new THREE.AmbientLight(0xdfe7f2, 0);
  private readonly fog = new THREE.Fog(0xa9cde6, 160, 700);
  private readonly hazeMaterial = new THREE.MeshBasicMaterial({
    color: 0xa9cde6, vertexColors: true, transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide,
  });
  private readonly haze = makeHazeBand(this.hazeMaterial);
  /** Drawn over the finished scene in its own pass, so ambient occlusion does not mistake the haze for a wall. */
  readonly overlay = new THREE.Scene();
  private readonly sunInImage = new THREE.Vector3(0.5, 0.75, 0.4).normalize();
  private readonly rotation = new THREE.Euler();
  /** Unit vector from the scene toward the sun, after the sky has been turned to the chosen bearing. */
  readonly sunDirection = new THREE.Vector3();
  private texture: THREE.DataTexture | null = null;
  private size = -1;

  constructor(private readonly scene: THREE.Scene) {
    scene.fog = this.fog;
    scene.background = new THREE.Color(0xa9cde6);
    scene.add(this.sun, this.sun.target, this.bounce, this.floor);
    this.overlay.add(this.haze);
  }

  /** Fetch the sky at the given size (index into SKY_SIZES). `onProgress` gets 0 to 1.
      Safe to call again with another size: the newest request wins. */
  async load(size: number, onProgress: (fraction: number) => void = () => {}): Promise<void> {
    if (size === this.size) return;
    this.size = size;
    const name = `${HDRI}_${HDRI_SIZES[size] ?? '2k'}`;
    const infoRequest = fetch(assetUrl(`hdri/${name}.json`)).then((r) => {
      if (!r.ok) throw new Error(`Sky data missing (${r.status}). Run "npm run assets".`);
      return r.json() as Promise<HdriInfo>;
    });
    const texture = await new HDRLoader().loadAsync(assetUrl(`hdri/${name}.hdr`), (e) => {
      if (e.total > 0) onProgress(e.loaded / e.total);
    });
    const info = await infoRequest;
    if (size !== this.size) {
      texture.dispose();   // a newer request overtook this one
      return;
    }

    texture.mapping = THREE.EquirectangularReflectionMapping;
    this.scene.background = texture;
    this.scene.environment = texture;   // Three.js prefilters this for rough and glossy reflections
    this.texture?.dispose();
    this.texture = texture;
    this.sunInImage.fromArray(info.sun.direction).normalize();
    this.fog.color.setRGB(info.horizon[0], info.horizon[1], info.horizon[2], THREE.LinearSRGBColorSpace);
    this.hazeMaterial.color.copy(this.fog.color);
    onProgress(1);
  }

  /** Apply the live tuning values and keep the sun aimed at the area around `focus`.
      `cascadesActive`: the shadow cascades are lighting the scene, so the plain sun light stays off. */
  update(t: RenderTuning, focus: THREE.Vector3, cameraPosition: THREE.Vector3, cascadesActive: boolean): void {
    const scene = this.scene;
    // Turn the sky about the vertical so its sun sits at the chosen compass bearing.
    // World axes: x = east, z = south, so bearing = atan2(x, -z). A positive turn about +y lowers the bearing.
    const bearingInImage = Math.atan2(this.sunInImage.x, -this.sunInImage.z);
    this.rotation.set(0, bearingInImage - (t.sunBearingDeg * Math.PI) / 180, 0);
    this.sunDirection.copy(this.sunInImage).applyEuler(this.rotation);
    if (this.texture) {
      scene.backgroundRotation.copy(this.rotation);
      scene.environmentRotation.copy(this.rotation);
    }
    scene.backgroundIntensity = t.skyBrightness;
    scene.environmentIntensity = t.skyLightIntensity;

    this.sun.visible = !cascadesActive;
    this.sun.intensity = t.sunIntensity;
    this.bounce.intensity = t.bounceLightIntensity;
    this.floor.intensity = t.ambientFloor;
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(this.sunDirection, SUN_DISTANCE);

    this.haze.position.set(cameraPosition.x, 0, cameraPosition.z);
    this.haze.visible = t.horizonHaze > 0;
    this.hazeMaterial.opacity = t.horizonHaze;

    this.fog.near = t.fogStart;
    this.fog.far = Math.max(t.fogEnd, t.fogStart + 1);
  }
}
