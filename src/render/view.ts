import * as THREE from 'three';
import { SHADOW_MAP_SIZES, type QualityTuning, type RenderTuning, type Tuning } from '../config/tuning';
import type { SimState } from '../sim/types';
import type { World } from '../world/types';
import { AI_COLORS, PLAYER_COLOR, makeCar, makePedestrian, type CarMesh } from './actors';
import { Assets, Progress } from './assets';
import type { Vec3 } from './bookmarks';
import { Environment, HDRI_SIZES } from './environment';
import { PostFx } from './postfx';
import { buildScenery } from './scenery';
import { Shadows } from './shadows';
import { Surfaces } from './surfaces';

/* Draws the sim state. Reads it, never changes it. */

const SHOULDER_CHECK_YAW = 1.95;   // rad the camera swings for a shoulder check
const LOOK_EASE = 10;              // 1/s
const DEFAULT_FOV = 68;

export interface ViewOptions {
  /** Third-person camera behind the car, not the driver's seat. */
  chase: boolean;
  /** A fixed camera that overrides both game cameras (screenshot bookmarks). */
  fixed?: { position: Vec3; lookAt: Vec3; fov: number };
}

export class View {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(DEFAULT_FOV, 1, 0.2, 3000);
  private readonly assets: Assets;
  private readonly environment: Environment;
  private readonly surfaces: Surfaces;
  private textureSizes: readonly number[] = [];
  /** Texture size last asked for, or -1 before the first load. */
  private textureSize = -1;
  private readonly shadows: Shadows;
  private readonly post: PostFx;
  private readonly focus = new THREE.Vector3();
  private readonly player: CarMesh;
  private readonly pedestrian = makePedestrian();
  private readonly aiMeshes = new Map<number, CarMesh>();
  private readonly render: RenderTuning;
  private readonly quality: QualityTuning;
  private lookYaw = 0;
  private width = 1;
  private height = 1;
  private pixelRatio = 0;
  /** Sky size last asked for, or -1 before the first load. */
  private skySize = -1;

  /** Throws if WebGL cannot be started. */
  constructor(canvas: HTMLCanvasElement, private readonly world: World, tuning: Tuning) {
    this.render = tuning.render;
    this.quality = tuning.quality;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });

    // Physically based pipeline: lighting is computed in linear light, then compressed to the screen
    // with a filmic curve (ACES) and written as sRGB.
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // One frame is several internal passes; count draw calls across all of them (reset in draw()).
    this.renderer.info.autoReset = false;
    this.camera.rotation.order = 'YXZ';

    this.assets = new Assets(this.renderer);
    this.environment = new Environment(this.scene, this.assets);
    this.surfaces = new Surfaces(this.assets);
    this.shadows = new Shadows(this.renderer, this.scene, this.camera);
    this.post = new PostFx(this.renderer, this.scene, this.camera, this.environment.overlay);

    this.scene.add(buildScenery(world));
    this.player = makeCar(PLAYER_COLOR, world);
    this.scene.add(this.player.group, this.pedestrian);
    this.shadows.register(this.scene);
    this.applyQuality();
  }

  /** Fetch the sky, the ground textures and the models, at the sizes the quality settings ask for.
      `onProgress` gets 0 to 1 across all of them. Rejects if an asset is missing. */
  async load(onProgress: (fraction: number) => void = () => {}): Promise<void> {
    const manifest = await this.assets.init();
    this.textureSizes = manifest.textureSizes;
    this.skySize = this.quality.skySize;
    this.textureSize = this.quality.textureSize;
    const progress = new Progress(onProgress);
    await Promise.all([
      this.environment.load(this.skySize, progress.item(this.assets.skyBytes(HDRI_SIZES[this.skySize] ?? '2k'))),
      this.surfaces.load(this.textureSize, this.textureSizes, progress),
      this.addCones(progress.item(this.assets.modelBytes('cone'))),
    ]);
    onProgress(1);
  }

  /** Two traffic cones marking the ends of the pull-over zone. They are the asset pipeline's test model:
      generated, compressed and loaded the same way real models will be, and drawn as instances. */
  private async addCones(onProgress: (fraction: number) => void): Promise<void> {
    const model = await this.assets.model('cone', onProgress);
    model.updateMatrixWorld(true);
    let source: THREE.Mesh | undefined;
    model.traverse((o) => { if (o instanceof THREE.Mesh) source ??= o; });
    if (!source) throw new Error('The cone model has no mesh');
    const x = this.world.road.halfWidth + 0.35;
    const spots = [this.world.pullOver.nearZ, this.world.pullOver.farZ];
    const cones = new THREE.InstancedMesh(source.geometry, source.material, spots.length);
    const place = new THREE.Matrix4();
    spots.forEach((z, i) => cones.setMatrixAt(i, place.makeTranslation(x, 0.14, z).multiply(source!.matrixWorld)));
    this.shadows.register(cones);
    this.scene.add(cones);
  }

  /** Name of the graphics adapter the browser is drawing with, if it will say. */
  gpuName(): string {
    const gl = this.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const name: unknown = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    return typeof name === 'string' ? name : 'unknown';
  }

  /** Draw calls and triangles in the last frame, shadow and effect passes included. */
  stats(): { calls: number; triangles: number } {
    const { calls, triangles } = this.renderer.info.render;
    return { calls, triangles };
  }

  resize(width: number, height: number): void {
    this.width = width;
    this.height = height;
    this.pixelRatio = 0;   // forces applyQuality() to set the sizes again
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.applyQuality();
  }

  /** Clear per-test visuals when a new test starts: camera easing and traffic meshes. */
  reset(): void {
    this.lookYaw = 0;
    for (const mesh of this.aiMeshes.values()) this.scene.remove(mesh.group);
    this.aiMeshes.clear();
  }

  /** Bring shadows, effects, resolution and sky size in line with the quality settings.
      Cheap when nothing changed, so it runs every frame and the F1 panel needs no wiring. */
  private applyQuality(): void {
    const q = this.quality;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, q.maxPixelRatio);
    if (pixelRatio !== this.pixelRatio) {
      this.pixelRatio = pixelRatio;
      this.renderer.setPixelRatio(pixelRatio);
      this.renderer.setSize(this.width, this.height, false);
      this.post.setSize(this.width, this.height, pixelRatio);
    }
    this.shadows.configure(q.shadows, SHADOW_MAP_SIZES[q.shadowMapSize] ?? 1024);
    this.post.configure({ ambientOcclusion: q.ambientOcclusion === 1, bloom: q.bloom === 1, antialiasing: q.antialiasing });
    // A different sky size loads in the background and swaps in when ready.
    if (this.skySize !== -1 && q.skySize !== this.skySize) {
      this.skySize = q.skySize;
      this.environment.load(q.skySize).catch((err: unknown) => console.warn('Sky reload failed', err));
    }
    if (this.textureSize !== -1 && q.textureSize !== this.textureSize) {
      this.textureSize = q.textureSize;
      this.surfaces.load(q.textureSize, this.textureSizes).catch((err: unknown) => console.warn('Texture reload failed', err));
    }
  }

  /** Move meshes and the camera to match the sim, then draw. dt is real frame time, for easing only. */
  draw(sim: SimState, options: ViewOptions, dt: number): void {
    const c = sim.car;
    this.player.group.position.set(c.x, 0, c.z);
    this.player.group.rotation.y = -c.h;
    this.player.cabin.visible = options.chase || options.fixed !== undefined;

    this.syncTraffic(sim);

    const ped = sim.ped;
    this.pedestrian.visible = ped !== null;
    if (ped) {
      const bob = ped.moving ? Math.abs(Math.sin(sim.t * 9)) * 0.05 : 0;
      this.pedestrian.position.set(ped.x, bob, ped.z);
    }

    const fX = Math.sin(c.h), fZ = -Math.cos(c.h), rX = Math.cos(c.h), rZ = Math.sin(c.h);
    const target = sim.phase === 'driving' ? -sim.look * SHOULDER_CHECK_YAW : 0;
    this.lookYaw += (target - this.lookYaw) * Math.min(1, dt * LOOK_EASE);
    if (options.fixed) {
      const { position, lookAt, fov } = options.fixed;
      this.setFov(fov);
      this.camera.position.set(...position);
      this.camera.lookAt(...lookAt);
    } else if (options.chase) {
      this.setFov(DEFAULT_FOV);
      this.camera.position.set(c.x - fX * 8.5, 3.8, c.z - fZ * 8.5);
      this.camera.rotation.set(-0.2, -c.h + this.lookYaw * 0.5, 0);
    } else {
      this.setFov(DEFAULT_FOV);
      // Driver's seat: left of centre, just behind the middle of the car.
      this.camera.position.set(c.x - rX * 0.38 - fX * 0.15, 1.2, c.z - rZ * 0.38 - fZ * 0.15);
      this.camera.rotation.set(-0.05, -c.h + this.lookYaw, 0);
    }

    this.applyQuality();
    this.renderer.toneMappingExposure = this.render.exposure;
    this.environment.update(this.render, this.focus.set(c.x, 0, c.z), this.camera.position, this.shadows.active);
    this.shadows.update(this.render, this.environment.sunDirection, this.environment.sun.color);
    this.surfaces.update(this.render);

    this.renderer.info.reset();
    this.renderer.shadowMap.needsUpdate = true;   // once per frame; later passes reuse the maps
    this.post.render(this.render);
  }

  private setFov(fov: number): void {
    if (this.camera.fov === fov) return;
    this.camera.fov = fov;
    this.camera.updateProjectionMatrix();
  }

  private syncTraffic(sim: SimState): void {
    const live = new Set<number>();
    for (const o of sim.ai) {
      let mesh = this.aiMeshes.get(o.id);
      if (!mesh) {
        mesh = makeCar(AI_COLORS[o.hue % AI_COLORS.length] ?? AI_COLORS[0]!, this.world);
        mesh.group.rotation.y = (-o.dir * Math.PI) / 2;
        this.shadows.register(mesh.group);
        this.scene.add(mesh.group);
        this.aiMeshes.set(o.id, mesh);
      }
      mesh.group.position.set(o.x, 0, o.z);
      live.add(o.id);
    }
    for (const [id, mesh] of this.aiMeshes) {
      if (!live.has(id)) {
        this.scene.remove(mesh.group);
        this.aiMeshes.delete(id);
      }
    }
  }
}
