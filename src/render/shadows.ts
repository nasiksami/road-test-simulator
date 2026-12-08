import * as THREE from 'three';
import { CSM } from 'three/addons/csm/CSM.js';
import type { RenderTuning } from '../config/tuning';

/* Sun shadows. The view distance is cut into slices ("cascades"), each with its own shadow map,
   so shadows are sharp near the camera and still reach down the street.
   One code path for every setting: a single shadow map is simply one cascade over a shorter distance. */

/** Cascades for each entry of SHADOW_MODES in the tuning config: off, single, two, four. */
const CASCADES = [0, 1, 2, 4] as const;
const LIGHT_MARGIN = 120;   // m the shadow cameras sit back toward the sun, so tall things off-screen still cast
const LIGHT_FAR = 700;

export class Shadows {
  private csm: CSM | null = null;
  private readonly materials = new Set<THREE.Material>();
  private cascades = 0;
  private mapSize = 0;
  private tuning: RenderTuning | null = null;
  private frustumKey = '';

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
  ) {
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // Shadow maps are drawn once per frame, not once per post-processing pass (see View.draw).
    renderer.shadowMap.autoUpdate = false;
  }

  /** Each cascade's shadow camera and the depth range along the view it covers (m), for objects that pick which
      cascades to draw themselves into (the trees). Empty when shadows are off. */
  cascadeInfo(): { cameras: THREE.Camera[]; ranges: Array<[number, number]> } {
    const csm = this.csm;
    if (!csm) return { cameras: [], ranges: [] };
    const breaks = csm.breaks as number[];
    return {
      cameras: csm.lights.map((l) => l.shadow.camera),
      ranges: csm.lights.map((_, i) => [(breaks[i - 1] ?? 0) * csm.maxFar, (breaks[i] ?? 1) * csm.maxFar]),
    };
  }

  /** True when the cascade lights are doing the sun's job (the plain sun light must then be off). */
  get active(): boolean {
    return this.csm !== null;
  }

  /** Make every mesh under `root` take part in shadows. Call for anything added to the scene. */
  register(root: THREE.Object3D): void {
    root.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      // A mesh with several materials (the leaves: a depth pre-pass, then the lit pass) is lit by its standard ones.
      const lit = (Array.isArray(o.material) ? o.material : [o.material]).filter((m): m is THREE.MeshStandardMaterial => m instanceof THREE.MeshStandardMaterial);
      const material = lit[0];
      if (!material) return;
      o.receiveShadow = true;
      // Flat ground (the real map's road tiles and ground sheet) only receives: it has nothing to cast onto.
      o.castShadow = material.userData.noCast !== true && o.userData.noCast !== true && !material.transparent;
      for (const m of lit) {
        if (this.materials.has(m)) continue;
        this.materials.add(m);
        this.hook(m);
      }
    });
  }

  /** Stop tracking the materials under `root`, before it is thrown away. */
  forget(root: THREE.Object3D): void {
    root.traverse((o) => {
      if (o instanceof THREE.Mesh) this.materials.delete(o.material as THREE.Material);
    });
  }

  /** `mode` indexes SHADOW_MODES. Rebuilds the shadow maps only when something changed. */
  configure(mode: number, mapSize: number): void {
    const cascades = CASCADES[mode] ?? 0;
    if (cascades === this.cascades && mapSize === this.mapSize) return;
    this.teardown();
    this.cascades = cascades;
    this.mapSize = mapSize;
    this.renderer.shadowMap.enabled = cascades > 0;
    if (cascades === 0) {
      for (const material of this.materials) this.hook(material);
      return;
    }

    this.csm = new CSM({
      camera: this.camera,
      parent: this.scene,
      cascades,
      maxFar: 100,
      mode: 'custom',
      customSplitsCallback: (count, _near, far, breaks) => this.splits(count, far, breaks),
      shadowMapSize: mapSize,
      lightIntensity: 1,
      lightMargin: LIGHT_MARGIN,
      lightFar: LIGHT_FAR,
    });
    this.csm.fade = true;
    for (const material of this.materials) this.hook(material);
    this.frustumKey = '';
  }

  /** Set the material's one shader hook: the cascade code if shadows are on, then the material's own addition
      (`userData.patch`, used by the textured ground). Both want the same hook, so it is shared here. */
  private hook(material: THREE.Material): void {
    type Hook = THREE.Material['onBeforeCompile'];
    const patch = material.userData.patch as ((shader: Parameters<Hook>[0]) => void) | undefined;
    let cascade: Hook | null = null;
    if (this.csm) {
      this.csm.setupMaterial(material);
      cascade = material.onBeforeCompile;
    }
    if (patch) {
      material.onBeforeCompile = (shader, renderer) => {
        cascade?.call(material, shader, renderer);
        patch(shader);
      };
    }
    material.needsUpdate = true;
  }

  /** Cascade ends as fractions of the shadow distance, from the tuning config. */
  private splits(count: number, far: number, breaks: number[]): void {
    const t = this.tuning;
    const ends = !t || count === 1 ? [] : count === 2 ? [t.cascadeSplitTwo] : [t.cascade1End, t.cascade2End, t.cascade3End];
    let previous = 0;
    for (let i = 0; i < count - 1; i++) {
      // Keep the list increasing even if the sliders are dragged past each other.
      const fraction = Math.min(0.98, Math.max(previous + 0.01, (ends[i] ?? far) / far));
      breaks.push(fraction);
      previous = fraction;
    }
    breaks.push(1);
  }

  /** Aim the cascades along the sun and follow the camera. Call once per frame before drawing. */
  update(t: RenderTuning, towardSun: THREE.Vector3, sunColor: THREE.Color): void {
    const csm = this.csm;
    if (!csm) return;
    this.tuning = t;
    csm.maxFar = this.cascades === 1 ? t.shadowDistanceSingle : t.shadowDistance;
    csm.lightDirection.copy(towardSun).negate();
    for (const light of csm.lights) {
      light.intensity = t.sunIntensity;
      light.color.copy(sunColor);
      light.shadow.bias = t.shadowBias * 1e-4;
      light.shadow.normalBias = t.shadowNormalBias;
      // Below 1 the sky still reaches into the shade a little: road paint and curbs stay readable under trees.
      light.shadow.intensity = t.shadowStrength;
    }
    const key = [csm.maxFar, t.cascade1End, t.cascade2End, t.cascade3End, t.cascadeSplitTwo, this.camera.fov, this.camera.aspect].join('/');
    if (key !== this.frustumKey) {
      this.frustumKey = key;
      csm.updateFrustums();
    }
    this.camera.updateMatrixWorld();
    csm.update();
  }

  private teardown(): void {
    const csm = this.csm;
    if (!csm) return;
    csm.remove();
    for (const light of csm.lights) {
      light.shadow.map?.dispose();
      light.dispose();
    }
    csm.dispose();   // also strips the cascade code from every material
    this.csm = null;
  }
}
