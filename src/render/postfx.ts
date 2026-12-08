import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { RenderTuning } from '../config/tuning';
import type { PassProbe } from './passProbe';
import type { Pass } from 'three/addons/postprocessing/Pass.js';

/* Post-processing: ambient occlusion, bloom and anti-aliasing, each switchable.
   The scene is drawn into a floating-point buffer in linear light; the last step applies the filmic
   tone curve and writes sRGB. With every effect off there is no buffer at all: the scene is drawn
   straight to the screen, which is what the Low preset does. */

const AA_SMAA = 1;
const AA_MSAA = 2;
const MSAA_SAMPLES = 4;

export interface PostSettings {
  ambientOcclusion: boolean;
  bloom: boolean;
  /** Index into ANTIALIAS_MODES. */
  antialiasing: number;
}

/** The ambient occlusion pass draws the scene's normals and depth with one plain material, so see-through leaf cards
    would count as solid boards. It already hides points and lines while it does; objects marked `userData.noAO` are
    hidden the same way (and shown again by the pass). */
function hideFromAo(pass: GTAOPass, scene: THREE.Scene): void {
  const inner = pass as unknown as { _overrideVisibility: () => void; _visibilityCache: THREE.Object3D[] };
  const own = inner._overrideVisibility.bind(pass);
  inner._overrideVisibility = () => {
    own();
    scene.traverse((o) => {
      if (o.userData.noAO === true && o.visible) {
        o.visible = false;
        inner._visibilityCache.push(o);
      }
    });
  };
}

export class PostFx {
  private composer: EffectComposer | null = null;
  private gtao: GTAOPass | null = null;
  private bloom: UnrealBloomPass | null = null;
  private key = '';
  private width = 1;
  private height = 1;
  private pixelRatio = 1;
  /** Set for performance runs: each pass is then timed under its label. */
  probe: PassProbe | null = null;

  private add(composer: EffectComposer, pass: Pass, label: string): void {
    const render = pass.render.bind(pass);
    pass.render = (...args: Parameters<Pass['render']>): void => { this.probe?.begin(label); render(...args); };
    composer.addPass(pass);
  }

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    /** See-through extras (horizon haze) drawn over the scene, sharing its depth, before any effect. */
    private readonly overlay: THREE.Scene,
  ) {}

  configure(s: PostSettings): void {
    const key = `${s.ambientOcclusion}/${s.bloom}/${s.antialiasing}`;
    if (key === this.key) return;
    this.key = key;
    this.dispose();
    if (!s.ambientOcclusion && !s.bloom && s.antialiasing !== AA_SMAA && s.antialiasing !== AA_MSAA) return;

    const w = Math.max(1, Math.round(this.width * this.pixelRatio));
    const h = Math.max(1, Math.round(this.height * this.pixelRatio));
    const target = new THREE.WebGLRenderTarget(w, h, {
      type: THREE.HalfFloatType,
      samples: s.antialiasing === AA_MSAA ? MSAA_SAMPLES : 0,
    });
    const composer = new EffectComposer(this.renderer, target);
    composer.setPixelRatio(this.pixelRatio);
    composer.setSize(this.width, this.height);
    this.add(composer, new RenderPass(this.scene, this.camera), 'main');
    const overlayPass = new RenderPass(this.overlay, this.camera);
    overlayPass.clear = false;
    this.add(composer, overlayPass, 'main');
    if (s.ambientOcclusion) {
      this.gtao = new GTAOPass(this.scene, this.camera, w, h);
      hideFromAo(this.gtao, this.scene);
      this.add(composer, this.gtao, 'ao');
    }
    if (s.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.1, 0.4, 1.5);
      this.add(composer, this.bloom, 'post');
    }
    this.add(composer, new OutputPass(), 'post');
    if (s.antialiasing === AA_SMAA) this.add(composer, new SMAAPass(), 'post');
    this.composer = composer;
  }

  setSize(width: number, height: number, pixelRatio: number): void {
    this.width = width;
    this.height = height;
    this.pixelRatio = pixelRatio;
    this.composer?.setPixelRatio(pixelRatio);
    this.composer?.setSize(width, height);
  }

  render(t: RenderTuning): void {
    if (!this.composer) {
      this.renderer.render(this.scene, this.camera);
      this.renderer.autoClear = false;
      this.renderer.render(this.overlay, this.camera);
      this.renderer.autoClear = true;
      return;
    }
    if (this.gtao) {
      this.gtao.blendIntensity = t.aoIntensity;
      this.gtao.updateGtaoMaterial({ radius: t.aoRadius });
    }
    if (this.bloom) {
      this.bloom.strength = t.bloomStrength;
      this.bloom.threshold = t.bloomThreshold;
      this.bloom.radius = t.bloomRadius;
    }
    this.composer.render();
  }

  private dispose(): void {
    if (!this.composer) return;
    for (const pass of this.composer.passes) pass.dispose();
    this.composer.renderTarget1.dispose();
    this.composer.renderTarget2.dispose();
    this.composer = null;
    this.gtao = null;
    this.bloom = null;
  }
}
