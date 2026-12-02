import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import type { RenderTuning } from '../config/tuning';

/* Sky, ambient light, reflections and the sun.
   One HDRI photograph of the sky does three jobs: it is the background, it lights every surface
   from all directions, and it is what glossy surfaces reflect. A directional light is added along
   the direction of the sun in that photograph, so direct light (and later shadows) line up with it. */

const HDRI = 'kloofendal_48d_partly_cloudy_puresky_2k';
const SUN_DISTANCE = 300;

/** Written by `npm run assets` next to each HDRI. */
interface HdriInfo {
  sun: { direction: [number, number, number]; elevationDeg: number };
  /** Linear RGB of the sky just above the horizon. */
  horizon: [number, number, number];
}

const assetUrl = (path: string): string => `${import.meta.env.BASE_URL}assets/${path}`;

export class Environment {
  readonly sun = new THREE.DirectionalLight(0xfff4e0, 1);
  /** The sky photograph has no ground in it, so light bounced up from the ground is added separately. */
  private readonly bounce = new THREE.HemisphereLight(0xcfdcf2, 0x8d9478, 1);
  private readonly fog = new THREE.Fog(0xa9cde6, 160, 700);
  private readonly sunInImage = new THREE.Vector3(0.5, 0.75, 0.4).normalize();
  private readonly rotation = new THREE.Euler();
  /** Unit vector from the scene toward the sun, after the sky has been turned to the chosen bearing. */
  readonly sunDirection = new THREE.Vector3();
  private loaded = false;

  constructor(private readonly scene: THREE.Scene) {
    scene.fog = this.fog;
    scene.background = new THREE.Color(0xa9cde6);
    scene.add(this.sun, this.sun.target, this.bounce);
  }

  /** Fetch the sky. `onProgress` gets 0 to 1. */
  async load(onProgress: (fraction: number) => void = () => {}): Promise<void> {
    const infoRequest = fetch(assetUrl(`hdri/${HDRI}.json`)).then((r) => {
      if (!r.ok) throw new Error(`Sky data missing (${r.status}). Run "npm run assets".`);
      return r.json() as Promise<HdriInfo>;
    });
    const texture = await new HDRLoader().loadAsync(assetUrl(`hdri/${HDRI}.hdr`), (e) => {
      if (e.total > 0) onProgress(e.loaded / e.total);
    });
    const info = await infoRequest;

    texture.mapping = THREE.EquirectangularReflectionMapping;
    this.scene.background = texture;
    this.scene.environment = texture;   // Three.js prefilters this for rough and glossy reflections
    this.sunInImage.fromArray(info.sun.direction).normalize();
    this.fog.color.setRGB(info.horizon[0], info.horizon[1], info.horizon[2], THREE.LinearSRGBColorSpace);
    this.loaded = true;
    onProgress(1);
  }

  /** Apply the live tuning values and keep the sun aimed at the area around `focus`. */
  update(t: RenderTuning, focus: THREE.Vector3): void {
    const scene = this.scene;
    // Turn the sky about the vertical so its sun sits at the chosen compass bearing.
    // World axes: x = east, z = south, so bearing = atan2(x, -z). A positive turn about +y lowers the bearing.
    const bearingInImage = Math.atan2(this.sunInImage.x, -this.sunInImage.z);
    this.rotation.set(0, bearingInImage - (t.sunBearingDeg * Math.PI) / 180, 0);
    this.sunDirection.copy(this.sunInImage).applyEuler(this.rotation);
    if (this.loaded) {
      scene.backgroundRotation.copy(this.rotation);
      scene.environmentRotation.copy(this.rotation);
    }
    scene.backgroundIntensity = t.skyBrightness;
    scene.environmentIntensity = t.skyLightIntensity;

    this.sun.intensity = t.sunIntensity;
    this.bounce.intensity = t.bounceLightIntensity;
    this.sun.target.position.copy(focus);
    this.sun.position.copy(focus).addScaledVector(this.sunDirection, SUN_DISTANCE);

    this.fog.near = t.fogStart;
    this.fog.far = Math.max(t.fogEnd, t.fogStart + 1);
  }
}
