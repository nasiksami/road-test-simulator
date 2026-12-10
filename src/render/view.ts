import * as THREE from 'three';
import { layoutRealBuildings } from './realLayout';
import { layoutRealTrees } from './realTrees';
import { streetFurnitureOf } from '../world/streetScenery';
import type { ParkedCar } from '../world/parking';
import { SHADOW_MAP_SIZES, type CarTuning, type QualityTuning, type RenderTuning, type Tuning, type VehicleTuning } from '../config/tuning';
import type { SimState } from '../sim/types';
import type { Grid } from '../world/types';
import type { StreetWorld } from '../world/streetWorld';
import { StreetScene } from './streetScene';
import type { StreetSurface } from '../world/streetSurface';
import { makePedestrian } from './actors';
import { Assets, Progress } from './assets';
import type { Vec3 } from './bookmarks';
import { PlayerCar } from './car';
import { Environment, HDRI_SIZES } from './environment';
import { Houses } from './houses';
import { Trees } from './trees';
import { Furniture } from './furniture';
import { Roadside } from './roadside';
import { LaneOverlay } from './laneOverlay';
import { AiOverlay } from './aiOverlay';
import { Parked } from './parked';
import { Traffic, type TrafficCar } from './traffic';
import { aiInput } from './trafficPose';
import { Signs } from './signs';
import { Mirrors, type MirrorName } from './mirrors';
import { PostFx } from './postfx';
import { CameraRig, type CameraMode, type Head } from './rig';
import { buildScenery } from './scenery';
import { setDecalQuality, updateDecals } from './street';
import { townCurbClearance } from '../world/grid';
import { Shadows } from './shadows';
import { Surfaces } from './surfaces';
import { PassProbe, type ProbeFrame } from './passProbe';

/* Draws the sim state. Reads it, never changes it. */

const DEFAULT_FOV = 68;

export interface ViewOptions {
  /** Which game camera to draw from. */
  camera: CameraMode;
  /** The driver's head as the controls have it this frame; the sim's 60 Hz sample is used if absent. */
  head?: Head;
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
  private readonly houses: Houses;
  private readonly trees: Trees;
  private readonly signs: Signs;
  private readonly furniture: Furniture;
  private readonly roadside: Roadside | null;
  private readonly parked: Parked;
  private readonly lanes: LaneOverlay;
  private readonly aiPaths: AiOverlay;
  private textureSizes: readonly number[] = [];
  /** Texture size last asked for, or -1 before the first load. */
  private textureSize = -1;
  private readonly shadows: Shadows;
  private readonly post: PostFx;
  private readonly mirrors: Mirrors;
  private readonly focus = new THREE.Vector3();
  private readonly player = new PlayerCar();
  /** Texture size the car model was last asked for, or -1 before the first load. */
  private carSize = -1;
  private readonly pedestrian = makePedestrian();
  private readonly traffic: Traffic;
  private readonly trafficCars: TrafficCar[] = [];
  private readonly render: RenderTuning;
  private readonly car: CarTuning;
  private readonly vehicle: VehicleTuning;
  private readonly quality: QualityTuning;
  private readonly rig = new CameraRig();
  private playerVisible = true;
  /** The real-map road surface, when the view was made for a street world (R8): the grid town is then not drawn. */
  private readonly streetScene: StreetScene | null;
  private readonly lean = new THREE.Matrix4();
  /** Extra head turn (rad) in the driver's seat, for screenshots of the mirrors. The game leaves it at 0. */
  get peekYaw(): number { return this.rig.peekYaw; }
  set peekYaw(value: number) { this.rig.peekYaw = value; }
  private width = 1;
  /** Triangles drawn into the shadow maps this frame (counted round the shadow map's render call). */
  private shadowTriangles = 0;
  private height = 1;
  private pixelRatio = 0;
  /** Sky size last asked for, or -1 before the first load. */
  private skySize = -1;
  /** The probe's record of the frame last drawn. */
  lastProbeFrame: ProbeFrame | null = null;
  /** Per-pass timing for performance runs (`?perf=1`); null in the game. */
  private probe: PassProbe | null = null;

  /** Throws if WebGL cannot be started. */
  constructor(canvas: HTMLCanvasElement, private readonly world: Grid, private readonly tuning: Tuning, street?: StreetWorld, streetSurface?: StreetSurface, streetParked?: ParkedCar[]) {
    this.render = tuning.render;
    this.car = tuning.car;
    this.vehicle = tuning.vehicle;
    this.quality = tuning.quality;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });

    // Physically based pipeline: lighting is computed in linear light, then compressed to the screen
    // with a filmic curve (ACES) and written as sRGB.
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // One frame is several internal passes; count draw calls across all of them (reset in draw()).
    this.renderer.info.autoReset = false;
    this.camera.rotation.order = 'YXZ';
    const shadowMap = this.renderer.shadowMap, info = this.renderer.info;
    const renderShadows = shadowMap.render.bind(shadowMap);
    shadowMap.render = (lights, scene, camera) => {
      const before = info.render.triangles;
      // The maps are drawn inside the first scene pass: time them apart from it.
      const probe = shadowMap.enabled && shadowMap.needsUpdate ? this.probe : null;
      const resume = probe?.active ?? null;
      probe?.begin('shadows');
      renderShadows(lights, scene, camera);
      if (probe && resume) probe.begin(resume);
      this.shadowTriangles += info.render.triangles - before;
    };

    this.assets = new Assets(this.renderer);
    this.environment = new Environment(this.scene, this.assets);
    this.surfaces = new Surfaces(this.assets);
    // The real map (R8): the same renderers, fed from the real footprints, curbs and streets.
    const real = street && streetSurface ? { street, surface: streetSurface } : null;
    this.houses = new Houses(world, real ? (models) => layoutRealBuildings(real.street, real.surface, models) : undefined);
    this.trees = new Trees(world, real ? (species) => layoutRealTrees(real.street, real.surface, species) : undefined);
    this.signs = new Signs(world);
    this.furniture = new Furniture(world, real ? streetFurnitureOf(real.street, real.surface, world.furniturePlan) : undefined);
    // The real map's name signs and road-closed barriers: one mesh.
    this.roadside = real ? new Roadside(this.furniture.layout.nameSigns, this.furniture.layout.barriers, world.road.grassHeight) : null;
    this.parked = new Parked(world, streetParked);
    this.traffic = new Traffic(world);
    this.lanes = new LaneOverlay(world);
    this.aiPaths = new AiOverlay();
    this.shadows = new Shadows(this.renderer, this.scene, this.camera);
    this.post = new PostFx(this.renderer, this.scene, this.camera, this.environment.overlay);
    this.mirrors = new Mirrors(this.renderer, this.scene);

    this.streetScene = street ? new StreetScene(street, streetSurface) : null;
    if (this.roadside) this.scene.add(this.roadside.group);
    if (this.streetScene) this.scene.add(this.streetScene.group, this.houses.group, this.trees.group, this.furniture.group, this.parked.group, this.traffic.group, this.aiPaths.group);
    else this.scene.add(buildScenery(world), this.houses.group, this.trees.group, this.signs.group, this.furniture.group, this.parked.group, this.traffic.group, this.lanes.group, this.aiPaths.group);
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
    setDecalQuality(this.textureSize);
    const carSize = this.textureSizes[this.textureSize];
    const progress = new Progress(onProgress);
    if (this.streetScene) {
      // The real map: no signs or people yet.
      const realTrees = progress.item(this.assets.modelBytes('trees') + this.assets.treeTextureBytes(this.textureSize));
      await Promise.all([
        this.environment.load(this.skySize, progress.item(this.assets.skyBytes(HDRI_SIZES[this.skySize] ?? '2k'))),
        this.surfaces.load(this.textureSize, this.textureSizes, progress),
        this.loadCar(this.textureSize, progress.item(this.assets.modelBytes('car', carSize))),
        this.parked.load(this.assets, progress.item(this.assets.modelBytes('parked'))),
        this.traffic.load(this.assets, progress.item(this.assets.modelBytes('traffic'))),
        this.houses.load(this.assets, this.textureSize, progress.item(this.assets.modelBytes('houses') + this.assets.houseTextureBytes(this.textureSize))),
        this.trees.load(this.assets, this.textureSize, null, [], realTrees),
      ]);
      this.shadows.register(this.traffic.group);
      this.shadows.register(this.houses.group);
      this.shadows.register(this.trees.group);
      this.shadows.register(this.parked.group);
      onProgress(1);
      return;
    }
    const treeProgress = progress.item(this.assets.modelBytes('trees') + this.assets.treeTextureBytes(this.textureSize));
    await Promise.all([
      this.environment.load(this.skySize, progress.item(this.assets.skyBytes(HDRI_SIZES[this.skySize] ?? '2k'))),
      this.surfaces.load(this.textureSize, this.textureSizes, progress),
      this.addCones(progress.item(this.assets.modelBytes('cone'))),
      this.signs.load(this.assets, this.textureSize, progress.item(this.assets.signBytes(this.textureSize))),
      this.parked.load(this.assets, progress.item(this.assets.modelBytes('parked'))),
      this.traffic.load(this.assets, progress.item(this.assets.modelBytes('traffic'))),
      this.loadCar(this.textureSize, progress.item(this.assets.modelBytes('car', carSize))),
      this.houses.load(this.assets, this.textureSize, progress.item(this.assets.modelBytes('houses') + this.assets.houseTextureBytes(this.textureSize))).then(() =>
        // Trees are planted round the houses, so they wait for the house layout.
        this.trees.load(this.assets, this.textureSize, this.houses.town!, this.houses.models, treeProgress)),
    ]);
    this.shadows.register(this.houses.group);
    this.shadows.register(this.trees.group);
    this.shadows.register(this.signs.group);
    this.shadows.register(this.parked.group);
    this.shadows.register(this.traffic.group);
    onProgress(1);
  }

  /** Load the player's car with textures at one of the manifest's sizes. Safe to call again with another size:
      the newest request wins and the old model is freed. */
  private async loadCar(sizeIndex: number, onProgress?: (fraction: number) => void): Promise<void> {
    this.carSize = sizeIndex;
    const model = await this.assets.model('car', onProgress, this.textureSizes[sizeIndex]);
    if (sizeIndex !== this.carSize) return;   // a newer request overtook this one
    this.shadows.forget(this.player.group);
    this.player.setModel(model);
    this.shadows.register(this.player.group);
    this.mirrors.attach(this.player.mirrorGlass);
  }

  /** Two traffic cones marking the ends of the pull-over zone. They are the asset pipeline's test model:
      generated, compressed and loaded the same way real models will be, and drawn as instances. */
  private async addCones(onProgress: (fraction: number) => void): Promise<void> {
    const model = await this.assets.model('cone', onProgress);
    model.updateMatrixWorld(true);
    let source: THREE.Mesh | undefined;
    model.traverse((o) => { if (o instanceof THREE.Mesh) source ??= o; });
    if (!source) throw new Error('The cone model has no mesh');
    // On the boulevard grass, just behind the curb.
    const x = this.world.road.halfWidth + this.world.road.curb.top + 0.45;
    const spots = [this.world.pullOver.nearZ, this.world.pullOver.farZ];
    const cones = new THREE.InstancedMesh(source.geometry, source.material, spots.length);
    const place = new THREE.Matrix4();
    const y = this.world.road.grassHeight;
    spots.forEach((z, i) => cones.setMatrixAt(i, place.makeTranslation(x, y, z).multiply(source!.matrixWorld)));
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

  /** The drawing buffer in device pixels, the canvas in CSS pixels, and the pixel ratio in use (for the benchmark). */
  resolution(): { buffer: [number, number]; css: [number, number]; pixelRatio: number } {
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    return { buffer: [size.x, size.y], css: [this.width, this.height], pixelRatio: this.renderer.getPixelRatio() };
  }

  /** Draw calls and triangles in the last frame, shadow and effect passes included; `shadowTriangles` is the part
      drawn into the shadow maps. */
  stats(): { calls: number; triangles: number; shadowTriangles: number; mirrors: Record<MirrorName, number> } {
    const { calls, triangles } = this.renderer.info.render;
    return { calls, triangles, shadowTriangles: this.shadowTriangles, mirrors: this.mirrors.costs() };
  }

  /** Start measuring each part of the frame (performance runs). */
  enableProbe(): PassProbe {
    this.probe ??= new PassProbe(this.renderer);
    this.post.probe = this.probe;
    return this.probe;
  }

  /** The newest frame's record from the probe, and what is on the graphics card (performance runs). */
  counters(): { programs: number; textures: number; geometries: number } {
    const info = this.renderer.info;
    return { programs: info.programs?.length ?? 0, textures: info.memory.textures, geometries: info.memory.geometries };
  }

  /** What the real-map road surface is made of, or null in the grid town. */
  streetBuilt(): { tiles: number; meshes: number; triangles: number } | null {
    return this.streetScene?.built ?? null;
  }

  /** Show or hide the player's car. For measuring what the car costs to draw; the game never hides it. */
  showPlayer(visible: boolean): void {
    this.playerVisible = visible;
  }

  /** Mouse-wheel zoom for the top-down view. Positive steps zoom out. */
  zoom(steps: number): void {
    this.rig.zoom(steps, this.tuning.camera);
  }

  /** The pause screen's orbit camera: drag (pixels) and wheel zoom. */
  orbitDrag(dx: number, dy: number): void {
    this.rig.orbitDrag(dx, dy, this.tuning.camera);
  }
  orbitZoom(steps: number): void {
    this.rig.orbitZoom(steps, this.tuning.camera);
  }

  /** A static traffic car, for screenshots only (e.g. a car parked in the blind spot). */
  addProp(x: number, z: number, heading: number): void {
    this.traffic.addProp(x, z, heading);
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
    this.rig.reset();
    this.traffic.reset();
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
      setDecalQuality(q.textureSize);
      this.surfaces.load(q.textureSize, this.textureSizes).catch((err: unknown) => console.warn('Texture reload failed', err));
      this.loadCar(q.textureSize).catch((err: unknown) => console.warn('Car reload failed', err));
      this.houses.loadTextures(this.assets, q.textureSize).catch((err: unknown) => console.warn('House texture reload failed', err));
      this.trees.loadTextures(this.assets, q.textureSize).catch((err: unknown) => console.warn('Tree texture reload failed', err));
      if (!this.streetScene) this.signs.loadTextures(this.assets, q.textureSize).catch((err: unknown) => console.warn('Sign atlas reload failed', err));
    }
  }

  /** Move meshes and the camera to match the sim, then draw. dt is real frame time, for easing only. */
  draw(sim: SimState, options: ViewOptions, dt: number): void {
    const c = sim.car;
    this.player.group.position.set(c.x, 0, c.z);
    this.player.group.rotation.y = -c.h;
    const pose = this.rig.update(options.camera, sim, this.tuning, dt, options.head);
    this.player.group.visible = this.playerVisible && !(pose.hideCar && options.fixed === undefined);
    const inside = pose.inside && options.fixed === undefined;
    this.player.update(sim, dt, this.car, this.vehicle.redlineRpm, inside, this.quality.headlightBeams === 1);


    const ped = sim.ped;
    this.pedestrian.visible = ped !== null;
    if (ped) {
      const bob = ped.moving ? Math.abs(Math.sin(sim.t * 9)) * 0.05 : 0;
      // Standing on the corner (past the curb) the pedestrian is up at sidewalk height.
      const ground = townCurbClearance(this.world, ped.x, ped.z) < 0 ? this.world.road.curb.height : 0;
      this.pedestrian.position.set(ped.x, ground + bob, ped.z);
    }

    if (options.fixed) {
      const { position, lookAt, fov } = options.fixed;
      this.setFov(fov, 0.2);
      this.setShift(0);
      this.camera.position.set(...position);
      this.camera.lookAt(...lookAt);
    } else {
      this.setFov(pose.fov, pose.near);
      this.setShift(options.camera === 'orbit' ? this.tuning.camera.orbitShift : 0);
      this.camera.position.set(pose.x, pose.y, pose.z);
      this.camera.rotation.set(pose.pitch, pose.yaw, 0);
      if (options.camera === 'bonnet') {
        // The bonnet camera is fixed to the body: it rolls and pitches with the body lean.
        this.camera.updateMatrix();
        this.camera.matrix.premultiply(this.player.bodyLean(this.lean));
        this.camera.matrix.decompose(this.camera.position, this.camera.quaternion, this.camera.scale);
      }
    }

    this.renderer.info.reset();
    this.shadowTriangles = 0;
    const probe = this.probe;
    const probeFrame = probe?.frame() ?? null;
    this.lastProbeFrame = probeFrame;
    probe?.begin('update');
    this.applyQuality();
    this.renderer.toneMappingExposure = this.render.exposure;
    this.environment.update(this.render, this.focus.set(c.x, 0, c.z), this.camera.position, this.shadows.active);
    this.shadows.update(this.render, this.environment.sunDirection, this.environment.sun.color);
    this.surfaces.update(this.render);
    this.houses.update(this.render, this.quality, this.camera);
    this.trees.update(this.render, this.quality, this.camera, sim.t, this.environment.sunDirection, this.shadows.cascadeInfo());
    this.furniture.update(this.render, this.quality, this.camera);
    this.parked.update(this.render, this.quality, this.camera, this.streetScene ? undefined : sim.parked);
    if (!this.streetScene) this.lanes.setVisible(this.render.laneGraph === 1);
    this.syncTraffic(sim, dt);
    updateDecals(this.render);

    // Mirrors first, so their pictures are on the glass in this frame. They reuse last frame's shadow maps.
    this.scene.updateMatrixWorld();
    probe?.begin('mirrors');
    this.mirrors.render(inside ? this.camera.position : null, this.quality, this.car);
    this.renderer.shadowMap.needsUpdate = true;   // once per frame; later passes reuse the maps
    probe?.begin('main');
    this.post.render(this.render);
    probe?.end();
  }

  /** Move the picture right by a share of its width (the camera still points where it did). */
  private setShift(share: number): void {
    if (share === 0) {
      if (this.camera.view?.enabled) this.camera.clearViewOffset();
      return;
    }
    const w = this.width, h = this.height;
    const v = this.camera.view;
    if (v?.enabled && v.offsetX === -share * w && v.fullWidth === w && v.fullHeight === h) return;
    this.camera.setViewOffset(w, h, -share * w, 0, w, h);
  }

  private setFov(fov: number, near: number): void {
    if (this.camera.fov === fov && this.camera.near === near) return;
    this.camera.fov = fov;
    this.camera.near = near;
    this.camera.updateProjectionMatrix();
  }

  /** The sim's AI cars as the traffic renderer wants them, and the AI overlay when it is on. */
  private syncTraffic(sim: SimState, dt: number): void {
    const cars = this.trafficCars;
    cars.length = sim.ai.length;
    sim.ai.forEach((o, i) => { cars[i] = { id: o.id, hue: o.hue, model: o.model, paint: o.paint, input: aiInput(o) }; });
    this.traffic.update(cars, sim.t, dt, this.render, this.quality, this.camera);
    this.aiPaths.update(sim, this.render.aiPaths === 1);
  }
}
