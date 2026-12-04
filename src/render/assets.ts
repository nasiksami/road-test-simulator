import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';

/* The one place the game fetches assets from. Everything comes from public/assets/ on our own server,
   as listed in manifest.json (written by `npm run assets`). Nothing is fetched from a third party. */

interface FileEntry { file: string; bytes: number }
interface TextureFile extends FileEntry { map: 'color' | 'normal' | 'orm'; size: number }

export interface Manifest {
  textureSizes: number[];
  hdris: (FileEntry & { info: string })[];
  textures: Record<string, { tileMetres: number; files: TextureFile[] }>;
  /** `size` is the texture size inside the file; models without textures have one file and no size. */
  models: (FileEntry & { name: string; size?: number; cars?: { id: string; length: number; width: number; height: number }[] })[];
  /** Every sign face in one atlas (R5 stage (d)): each cell as [u0, v0, u1, v1], v measured from the top. */
  signs: { cells: Record<string, [number, number, number, number]>; files: (FileEntry & { size: number })[] };
  /** The houses' wall and roof textures: one texture array per map, a layer per material (R5 stage (b)). */
  houseTextures: { layers: HouseLayer[]; files: TextureFile[] };
  /** Tree and shrub texture arrays (R5 stage (c)): bark colour, leaf cards and far billboards, each with its own
      sizes. Leaf vertices number the cards first (`cardLayers` of them), then the billboards. */
  treeTextures: { cardLayers: number; bark: TreeArray; cards: TreeArray; billboards: TreeArray };
  libs: FileEntry[];
}

/** Written by `npm run assets` next to each HDRI. */
export interface HdriInfo {
  sun: { direction: [number, number, number]; elevationDeg: number };
  /** Linear RGB of the sky just above the horizon. */
  horizon: [number, number, number];
}

interface TreeArray { layers: string[]; files: FileEntry[] & { size: number }[] }

export interface TreeTextures {
  bark: THREE.Texture;
  cards: THREE.Texture;
  billboards: THREE.Texture;
  cardLayers: number;
}

export interface HouseLayer {
  name: string;
  /** Metres of wall or roof one copy of the texture covers. */
  tileMetres: number;
  /** Average brightness of the colour image (linear), which the house colours are divided by. */
  level: number;
}

export interface HouseTextures {
  color: THREE.Texture;
  normal: THREE.Texture;
  orm: THREE.Texture;
  layers: HouseLayer[];
}

export interface TextureSet {
  color: THREE.Texture;
  normal: THREE.Texture;
  /** Red = occlusion, green = roughness, blue = metalness. */
  orm: THREE.Texture;
  /** Metres of ground one copy of the texture covers. */
  tileMetres: number;
}

const assetUrl = (path: string): string => `${import.meta.env.BASE_URL}assets/${path}`;

/** Adds up the progress of several downloads, weighted by file size, into one 0 to 1 figure. */
export class Progress {
  private readonly items: { bytes: number; fraction: number }[] = [];

  constructor(private readonly report: (fraction: number) => void) {}

  /** Register a download of about `bytes`; call the returned function with its 0 to 1 progress. */
  item(bytes: number): (fraction: number) => void {
    const item = { bytes: Math.max(bytes, 1), fraction: 0 };
    this.items.push(item);
    return (fraction) => {
      item.fraction = Math.min(1, Math.max(item.fraction, fraction));
      const total = this.items.reduce((sum, i) => sum + i.bytes, 0);
      this.report(this.items.reduce((sum, i) => sum + i.bytes * i.fraction, 0) / total);
    };
  }
}

const track = (onProgress: (fraction: number) => void) => (e: ProgressEvent): void => {
  if (e.total > 0) onProgress(e.loaded / e.total);
};

export class Assets {
  private manifest: Manifest | null = null;
  private readonly ktx2: KTX2Loader;
  private readonly gltf: GLTFLoader;
  private readonly hdr = new HDRLoader();
  readonly maxAnisotropy: number;

  constructor(renderer: THREE.WebGLRenderer) {
    this.ktx2 = new KTX2Loader().setTranscoderPath(assetUrl('libs/basis/')).detectSupport(renderer);
    this.gltf = new GLTFLoader().setKTX2Loader(this.ktx2).setMeshoptDecoder(MeshoptDecoder);
    this.maxAnisotropy = renderer.capabilities.getMaxAnisotropy();
  }

  /** Read the list of what exists. Must finish before anything else is asked for. */
  async init(): Promise<Manifest> {
    if (this.manifest) return this.manifest;
    const response = await fetch(assetUrl('manifest.json'));
    if (!response.ok) throw new Error(`Asset list missing (${response.status}). Run "npm run assets".`);
    this.manifest = (await response.json()) as Manifest;
    return this.manifest;
  }

  private get list(): Manifest {
    if (!this.manifest) throw new Error('Assets.init() has not finished');
    return this.manifest;
  }

  /** Size in bytes of the sky at `size` ("1k" or "2k"), for progress weighting. */
  skyBytes(size: string): number {
    return this.skyEntry(size).bytes;
  }

  private skyEntry(size: string): Manifest['hdris'][number] {
    const entry = this.list.hdris.find((h) => h.file.endsWith(`_${size}.hdr`));
    if (!entry) throw new Error(`No ${size} sky in the asset list`);
    return entry;
  }

  async sky(size: string, onProgress: (fraction: number) => void = () => {}): Promise<{ texture: THREE.DataTexture; info: HdriInfo }> {
    const entry = this.skyEntry(size);
    const info = fetch(assetUrl(entry.info)).then((r) => {
      if (!r.ok) throw new Error(`Sky data missing (${r.status})`);
      return r.json() as Promise<HdriInfo>;
    });
    const texture = await this.hdr.loadAsync(assetUrl(entry.file), track(onProgress));
    onProgress(1);
    return { texture, info: await info };
  }

  private textureFiles(name: string, size: number): TextureFile[] {
    const set = this.list.textures[name];
    if (!set) throw new Error(`No texture set "${name}" in the asset list`);
    return set.files.filter((f) => f.size === size);
  }

  textureSetBytes(name: string, size: number): number {
    return this.textureFiles(name, size).reduce((sum, f) => sum + f.bytes, 0);
  }

  /** Colour, normal and packed occlusion/roughness/metalness maps for one material, at `size` pixels. */
  async textureSet(name: string, size: number, anisotropy: number, onProgress: (fraction: number) => void = () => {}): Promise<TextureSet> {
    const files = this.textureFiles(name, size);
    const progress = new Progress(onProgress);
    const load = async (map: TextureFile['map']): Promise<THREE.Texture> => {
      const entry = files.find((f) => f.map === map);
      if (!entry) throw new Error(`Texture set "${name}" has no ${map} map at ${size} px`);
      const report = progress.item(entry.bytes);
      const texture = await this.ktx2.loadAsync(assetUrl(entry.file), track(report));
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = Math.min(anisotropy, this.maxAnisotropy);
      report(1);
      return texture;
    };
    const [color, normal, orm] = await Promise.all([load('color'), load('normal'), load('orm')]);
    return { color, normal, orm, tileMetres: this.list.textures[name]?.tileMetres ?? 2 };
  }

  /** The house texture arrays for a texture size index (0 = Low): the largest size built that is not over the
      preset's own texture size. */
  async houseTextures(sizeIndex: number, onProgress: (fraction: number) => void = () => {}): Promise<HouseTextures> {
    const set = this.list.houseTextures;
    const sizes = [...new Set(set.files.map((f) => f.size))].sort((a, b) => a - b);
    const wanted = this.list.textureSizes[sizeIndex] ?? sizes[sizes.length - 1]!;
    const size = [...sizes].reverse().find((s) => s <= wanted) ?? sizes[0]!;
    const progress = new Progress(onProgress);
    const load = async (map: TextureFile['map']): Promise<THREE.Texture> => {
      const entry = set.files.find((f) => f.map === map && f.size === size);
      if (!entry) throw new Error(`House textures have no ${map} map at ${size} px`);
      const report = progress.item(entry.bytes);
      const texture = await this.ktx2.loadAsync(assetUrl(entry.file), track(report));
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = Math.min(sizeIndex === 0 ? 2 : 8, this.maxAnisotropy);
      report(1);
      return texture;
    };
    const [color, normal, orm] = await Promise.all([load('color'), load('normal'), load('orm')]);
    return { color, normal, orm, layers: set.layers };
  }

  houseTextureBytes(sizeIndex: number): number {
    const set = this.list.houseTextures;
    const sizes = [...new Set(set.files.map((f) => f.size))].sort((a, b) => a - b);
    const wanted = this.list.textureSizes[sizeIndex] ?? sizes[sizes.length - 1]!;
    const size = [...sizes].reverse().find((s) => s <= wanted) ?? sizes[0]!;
    return set.files.filter((f) => f.size === size).reduce((sum, f) => sum + f.bytes, 0);
  }

  /** Each tree array at a texture size index (0 = Low): Low takes an array's smallest size, the others its largest. */
  private treeFiles(sizeIndex: number): Record<'bark' | 'cards' | 'billboards', FileEntry> {
    const t = this.list.treeTextures;
    const pick = (a: TreeArray): FileEntry => {
      const sorted = [...a.files].sort((x, y) => x.size - y.size);
      return (sizeIndex === 0 ? sorted[0] : sorted[sorted.length - 1])!;
    };
    return { bark: pick(t.bark), cards: pick(t.cards), billboards: pick(t.billboards) };
  }

  treeTextureBytes(sizeIndex: number): number {
    return Object.values(this.treeFiles(sizeIndex)).reduce((sum, f) => sum + f.bytes, 0);
  }

  async treeTextures(sizeIndex: number, onProgress: (fraction: number) => void = () => {}): Promise<TreeTextures> {
    const files = this.treeFiles(sizeIndex);
    const progress = new Progress(onProgress);
    const load = async (entry: FileEntry, repeat: boolean): Promise<THREE.Texture> => {
      const report = progress.item(entry.bytes);
      const texture = await this.ktx2.loadAsync(assetUrl(entry.file), track(report));
      // Bark wraps round trunks; leaf cards and billboards are single pictures, clamped so edges do not bleed.
      texture.wrapS = texture.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
      texture.anisotropy = Math.min(sizeIndex === 0 ? 1 : 4, this.maxAnisotropy);
      report(1);
      return texture;
    };
    const [bark, cards, billboards] = await Promise.all([load(files.bark, true), load(files.cards, false), load(files.billboards, false)]);
    return { bark, cards, billboards, cardLayers: this.list.treeTextures.cardLayers };
  }

  /** Low (0) takes the smallest sign atlas, the other presets the largest. */
  private signFile(sizeIndex: number): FileEntry {
    const sorted = [...this.list.signs.files].sort((a, b) => a.size - b.size);
    return (sizeIndex === 0 ? sorted[0] : sorted[sorted.length - 1])!;
  }

  signBytes(sizeIndex: number): number {
    return this.signFile(sizeIndex).bytes;
  }

  get signCells(): Manifest['signs']['cells'] {
    return this.list.signs.cells;
  }

  async signAtlas(sizeIndex: number, onProgress: (fraction: number) => void = () => {}): Promise<THREE.Texture> {
    const texture = await this.ktx2.loadAsync(assetUrl(this.signFile(sizeIndex).file), track(onProgress));
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.anisotropy = Math.min(sizeIndex === 0 ? 2 : 8, this.maxAnisotropy);
    onProgress(1);
    return texture;
  }

  private modelEntry(name: string, textureSize?: number): Manifest['models'][number] | undefined {
    return this.list.models.find((m) => m.name === name && (m.size === undefined || m.size === textureSize));
  }

  modelBytes(name: string, textureSize?: number): number {
    return this.modelEntry(name, textureSize)?.bytes ?? 0;
  }

  /** A model from public/assets/models, as its scene graph. Models with textures exist once per texture size. */
  async model(name: string, onProgress: (fraction: number) => void = () => {}, textureSize?: number): Promise<THREE.Group> {
    const entry = this.modelEntry(name, textureSize);
    if (!entry) throw new Error(`No model "${name}" in the asset list${textureSize ? ` at ${textureSize} px` : ''}`);
    const gltf = await this.gltf.loadAsync(assetUrl(entry.file), track(onProgress));
    const anisotropy = Math.min(4, this.maxAnisotropy);
    gltf.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      const material = o.material as THREE.MeshStandardMaterial;
      for (const map of [material.map, material.roughnessMap, material.aoMap]) if (map) map.anisotropy = anisotropy;
    });
    onProgress(1);
    return gltf.scene;
  }
}
