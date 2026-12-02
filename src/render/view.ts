import * as THREE from 'three';
import type { SimState } from '../sim/types';
import type { World } from '../world/types';
import { AI_COLORS, PLAYER_COLOR, makeCar, makePedestrian, type CarMesh } from './actors';
import type { Vec3 } from './bookmarks';
import { buildScenery } from './scenery';

/* Draws the sim state. Reads it, never changes it. */

const SKY = 0xa9cde6;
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
  private readonly camera = new THREE.PerspectiveCamera(DEFAULT_FOV, 1, 0.2, 700);
  private readonly player: CarMesh;
  private readonly pedestrian = makePedestrian();
  private readonly aiMeshes = new Map<number, CarMesh>();
  private lookYaw = 0;

  /** Throws if WebGL cannot be started. */
  constructor(canvas: HTMLCanvasElement, private readonly world: World) {
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

    this.scene.background = new THREE.Color(SKY);
    this.scene.fog = new THREE.Fog(SKY, 140, 430);
    this.camera.rotation.order = 'YXZ';
    // Intensities are the prototype's values times PI: current Three.js uses physical light units.
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x6b7a5a, 0.95 * Math.PI));
    const sun = new THREE.DirectionalLight(0xffffff, 0.55 * Math.PI);
    sun.position.set(60, 120, 40);
    this.scene.add(sun);

    buildScenery(this.scene, world);
    this.player = makeCar(PLAYER_COLOR, world);
    this.scene.add(this.player.group, this.pedestrian);
  }

  resize(width: number, height: number): void {
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  /** Clear per-test visuals when a new test starts: camera easing and traffic meshes. */
  reset(): void {
    this.lookYaw = 0;
    for (const mesh of this.aiMeshes.values()) this.scene.remove(mesh.group);
    this.aiMeshes.clear();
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

    this.renderer.render(this.scene, this.camera);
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
