import * as THREE from 'three';
import type { CarTuning, QualityTuning } from '../config/tuning';

/* The three mirrors: rear-view, left door, right door. Each is a live picture of the scene drawn into a texture of
   its own and shown on the mirror's glass.

   The picture is what a flat mirror really shows: the camera sits at the driver's eye reflected through the glass,
   and its view is cut to the glass's outline (an off-centre frustum whose near plane is the glass, so nothing in
   front of the mirror gets in). So it follows the driver's eye, and its field of view comes from the glass's size
   and distance, not from a setting. Each mirror can be turned a little, as a driver adjusts them, and the passenger
   mirror can be widened like a convex one.

   Every mirror is another drawing of the scene, so each is switchable, and its size and update rate follow the
   quality settings. A mirror that is off, or any mirror while the camera is outside the car, shows dark glass. */

export type MirrorName = 'rear' | 'left' | 'right';
export const MIRROR_NAMES: readonly MirrorName[] = ['rear', 'left', 'right'];

/** Picture width (px) for each "Mirror resolution" choice; the height follows the glass's shape. */
export const MIRROR_WIDTHS = [128, 256, 512] as const;
const DEG = Math.PI / 180;
/** Share of light a mirror gives back. */
const REFLECTANCE = 0.85;
/** The view starts this far (m) out from the glass. The model's door-mirror glass sits recessed in its housing, and
    seen from the driver's seat at a steep angle the reflected view ran into the housing's own rim. */
const CLEARANCE = 0.04;

/** A mirror's glass in its mesh's own frame and units, measured once from the geometry. */
interface Glass {
  mesh: THREE.Mesh;
  material: THREE.MeshStandardMaterial;
  centre: THREE.Vector3;
  normal: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  halfWidth: number;
  halfHeight: number;
}

interface Mirror {
  name: MirrorName;
  glass: Glass;
  target: THREE.WebGLRenderTarget | null;
  camera: THREE.PerspectiveCamera;
  /** Draw calls the last time it was drawn. */
  calls: number;
}

/** Measure a mirror's glass: centre, facing, right and up (right = up x normal, as the asset build lays out its
    texture), and half its width and height. */
export function measureGlass(mesh: THREE.Mesh): Glass {
  const geometry = mesh.geometry as THREE.BufferGeometry;
  const position = geometry.getAttribute('position') as THREE.BufferAttribute;
  const normals = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const centre = new THREE.Vector3(), normal = new THREE.Vector3(), p = new THREE.Vector3();
  const box = new THREE.Box3();
  for (let i = 0; i < position.count; i++) {
    box.expandByPoint(p.fromBufferAttribute(position, i));
    normal.add(p.fromBufferAttribute(normals, i));
  }
  box.getCenter(centre);
  normal.normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(normal).normalize();
  const up = normal.clone().cross(right);
  let halfWidth = 0, halfHeight = 0;
  for (let i = 0; i < position.count; i++) {
    p.fromBufferAttribute(position, i).sub(centre);
    halfWidth = Math.max(halfWidth, Math.abs(p.dot(right)));
    halfHeight = Math.max(halfHeight, Math.abs(p.dot(up)));
  }
  return { mesh, material: mesh.material as THREE.MeshStandardMaterial, centre, normal, right, up, halfWidth, halfHeight };
}

export class Mirrors {
  private mirrors = new Map<MirrorName, Mirror>();
  private frame = 0;
  // Scratch, reused every frame.
  private readonly c = new THREE.Vector3();
  private readonly n = new THREE.Vector3();
  private readonly r = new THREE.Vector3();
  private readonly u = new THREE.Vector3();
  private readonly eyeImage = new THREE.Vector3();
  private readonly basis = new THREE.Matrix4();
  private readonly turn = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3();

  constructor(private readonly renderer: THREE.WebGLRenderer, private readonly scene: THREE.Scene) {}

  /** Use these glass meshes (from a newly loaded car). Frees the pictures of any earlier ones. */
  attach(glass: Partial<Record<MirrorName, THREE.Mesh>>): void {
    this.dispose();
    for (const name of MIRROR_NAMES) {
      const mesh = glass[name];
      if (!mesh) continue;
      const measured = measureGlass(mesh);
      const material = measured.material;
      material.map = null;
      material.color.set(0x050607);   // the dark glass shown when the mirror is off
      material.roughness = 0.05;
      material.metalness = 0;
      material.emissive.set(0x000000);   // lit only once it has a picture
      material.emissiveIntensity = REFLECTANCE;
      material.emissiveMap = null;
      const camera = new THREE.PerspectiveCamera();
      camera.matrixAutoUpdate = false;
      camera.matrixWorldAutoUpdate = false;
      this.mirrors.set(name, { name, glass: measured, target: null, camera, calls: 0 });
    }
  }

  /** Draw calls each mirror took the last time it was drawn (0 if off). */
  costs(): Record<MirrorName, number> {
    return { rear: this.mirrors.get('rear')?.calls ?? 0, left: this.mirrors.get('left')?.calls ?? 0, right: this.mirrors.get('right')?.calls ?? 0 };
  }

  /** Draw the mirrors due this frame. `eye` is the driver's eye in world space, or null when the camera is outside
      the car (the mirrors then show dark glass and cost nothing). Call before the main picture is drawn: the
      pictures are shown on the glass in the same frame. */
  /** Set by the view: hides what a mirror need not draw (far road tiles) and returns the undo. */
  reduce: ((eye: THREE.Vector3) => () => void) | null = null;

  render(eye: THREE.Vector3 | null, q: QualityTuning, t: CarTuning): void {
    this.frame++;
    const enabled: Record<MirrorName, boolean> = { rear: q.mirrorRear === 1, left: q.mirrorLeft === 1, right: q.mirrorRight === 1 };
    const width = MIRROR_WIDTHS[q.mirrorSize] ?? 256;
    const samples = width >= 512 ? 4 : 0;
    const rate = q.mirrorRate + 1;
    const due: Mirror[] = [];
    let index = 0;
    for (const name of MIRROR_NAMES) {
      const mirror = this.mirrors.get(name);
      index++;
      if (!mirror) continue;
      const on = enabled[name] && eye !== null;
      if (!on) {
        this.free(mirror);
        continue;
      }
      this.ensureTarget(mirror, width, samples);
      // Stagger the mirrors over the frames, so a reduced rate spreads the cost instead of bunching it.
      if ((this.frame + index) % rate === 0 || mirror.calls === 0) due.push(mirror);
    }
    if (due.length === 0 || !eye) return;

    // The mirrors' own glass must not be drawn into a picture (a texture cannot be read while it is drawn to).
    const hidden = [...this.mirrors.values()].map((m) => m.glass.mesh);
    for (const mesh of hidden) mesh.visible = false;
    const before = this.renderer.getRenderTarget();
    const shadowUpdate = this.renderer.shadowMap.needsUpdate;
    this.renderer.shadowMap.needsUpdate = false;   // reuse the shadow maps; never redraw them per mirror
    const restore = this.reduce?.(eye);
    for (const mirror of due) {
      this.place(mirror, eye, t);
      const calls = this.renderer.info.render.calls;
      this.renderer.setRenderTarget(mirror.target);
      this.renderer.render(this.scene, mirror.camera);
      mirror.calls = this.renderer.info.render.calls - calls;
    }
    restore?.();
    this.renderer.setRenderTarget(before);
    this.renderer.shadowMap.needsUpdate = shadowUpdate;
    for (const mesh of hidden) mesh.visible = true;
  }

  dispose(): void {
    for (const mirror of this.mirrors.values()) this.free(mirror);
    this.mirrors.clear();
  }

  /** Put the mirror's camera at the eye's image behind the glass, with its view cut to the glass. */
  private place(mirror: Mirror, eye: THREE.Vector3, t: CarTuning): void {
    const g = mirror.glass, name = mirror.name;
    const world = g.mesh.matrixWorld;
    const c = this.c.copy(g.centre).applyMatrix4(world);
    const n = this.n.copy(g.normal).transformDirection(world);
    // The driver's adjustment: turn the glass about the vertical (yaw) and about its own horizontal (pitch).
    const yaw = (name === 'rear' ? t.mirrorRearYawDeg : name === 'left' ? t.mirrorLeftYawDeg : t.mirrorRightYawDeg) * DEG;
    const pitch = (name === 'rear' ? t.mirrorRearPitchDeg : name === 'left' ? t.mirrorLeftPitchDeg : t.mirrorRightPitchDeg) * DEG;
    n.applyQuaternion(this.turn.setFromAxisAngle(this.axis.set(0, 1, 0), yaw));
    const right = this.r.set(0, 1, 0).cross(n).normalize();
    n.applyQuaternion(this.turn.setFromAxisAngle(right, -pitch));   // a positive turn about `right` would tip it down
    const up = this.u.copy(n).cross(right);

    // The eye's mirror image, and its distance from the glass's plane.
    const along = this.eyeImage.copy(eye).sub(c).dot(n);
    const image = this.eyeImage.copy(eye).addScaledVector(n, -2 * along);
    const glassDistance = Math.max(0.01, along);
    const near = glassDistance + CLEARANCE;

    // Camera axes: looking along +n (out of the glass, toward what it shows), with the glass's up as up.
    // Its right is then the glass's left: the picture is shown flipped left to right (see ensureTarget).
    const camRight = right.clone().negate();
    this.basis.makeBasis(camRight, up, n.clone().negate()).setPosition(image);
    const camera = mirror.camera;
    camera.matrixWorld.copy(this.basis);
    camera.matrixWorldInverse.copy(this.basis).invert();

    // Where the glass sits in the camera's view, at the glass's distance.
    const toCentre = c.clone().sub(image);
    const x = toCentre.dot(camRight), y = toCentre.dot(up);
    const widen = name === 'right' ? t.mirrorRightWiden : 1;
    // The glass was measured in the mesh's own units; compressed models carry their scale in the mesh's transform.
    const scale = world.getMaxScaleOnAxis();
    const w = g.halfWidth * scale * widen, h = g.halfHeight * scale * widen;
    // The glass's outline is measured at the glass; the frustum's sides are given at the near plane, a little further.
    const k = near / glassDistance;
    camera.projectionMatrix.makePerspective((x - w) * k, (x + w) * k, (y + h) * k, (y - h) * k, near, near + t.mirrorRange);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }

  private ensureTarget(mirror: Mirror, width: number, samples: number): void {
    const g = mirror.glass;
    const height = Math.max(16, Math.round((width * g.halfHeight) / g.halfWidth));
    const current = mirror.target;
    if (current && current.width === width && current.height === height && current.samples === samples) return;
    current?.dispose();
    const target = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,   // light, not colour: the main picture tone-maps it with everything else
      samples,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    // A mirror shows its picture flipped left to right; the picture's rows also run up, the glass's texture down.
    target.texture.repeat.set(-1, -1);
    target.texture.offset.set(1, 1);
    mirror.target = target;
    mirror.calls = 0;
    g.material.emissiveMap = target.texture;
    g.material.emissive.set(0xffffff);
    g.material.needsUpdate = true;
  }

  private free(mirror: Mirror): void {
    if (!mirror.target) return;
    mirror.target.dispose();
    mirror.target = null;
    mirror.calls = 0;
    mirror.glass.material.emissiveMap = null;
    mirror.glass.material.emissive.set(0x000000);
    mirror.glass.material.needsUpdate = true;
  }
}
