# Assets

Every third-party asset (model, texture, HDRI, sound, font, map extract) must be listed here before it is committed.
CC0 or CC BY only; the full rules are in `CLAUDE.md` under "Assets and legal".
Check the licence on the asset's own page. CC BY assets also need a line in the in-game credits.

Originals live in `assets-src/` (git-ignored). `npm run assets -- --fetch` downloads the sky and the ground textures
again (no login needed); `scripts/assets.config.mjs` holds the exact URLs. Models from Sketchfab need a login, so they
are downloaded by hand: open the source URL, **Download 3D Model**, choose **glTF**, and unzip into the folder given.

| Asset | Author | Used for | Source URL | Licence | Original file in `assets-src/` | Output in `public/assets/` | Changes made | Added |
|---|---|---|---|---|---|---|---|---|
| Kloofendal 48d Partly Cloudy (Pure Sky) | Greg Zaal (photograph), Jarod Guest (sky edit) | Sky background, ambient light, reflections, sun direction | https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky | CC0 1.0 (stated on the asset page, checked 2026-12-02) | `hdri/kloofendal_48d_partly_cloudy_puresky_1k.hdr`, `..._2k.hdr` (HDR format, 1K and 2K downloads) | `hdri/` same file names, plus a `.json` beside each | Files copied unchanged. `npm run assets` measures the sun direction and horizon colour and writes them to the `.json`. In game the sky is rotated about the vertical to put the sun at the chosen bearing. | 2026-12-02 (R1) |
| Clean Asphalt | Dimitrios Savva | Road surface | https://polyhaven.com/a/clean_asphalt | CC0 1.0 (stated on the asset page, checked 2026-12-02) | `textures/clean_asphalt/clean_asphalt_{diff,nor_gl,arm}_2k.png` (PNG, 2K) | `textures/asphalt/asphalt_{color,normal,orm}_{512,1024,2048}.ktx2` | Resized to 512, 1024 and 2048 px; compressed to KTX2 with mipmaps (colour and packed map ETC1S, normal map UASTC). Tiled at 2.1 m, the scan's stated size. Drawn with raised contrast and bump strength (sliders in the game, not changes to the file). | 2026-12-02 (R1) |
| Concrete 034 | ambientCG | Sidewalk and curb | https://ambientcg.com/view?id=Concrete034 | CC0 1.0 (stated on the asset page, checked 2026-12-02) | `textures/Concrete034/Concrete034_2K-PNG.zip`, unpacked beside it (2K PNG download) | `textures/concrete/concrete_{color,normal,orm}_{512,1024,2048}.ktx2` | Resized and compressed as above. Roughness packed into the green channel of the `orm` image (no occlusion map in this set, so red is white; blue is 0 = not metal). Tiled at 2.4 m (my choice: the set states no size). | 2026-12-02 (R1) |
| Grass 001 | ambientCG | Ground (lawns) | https://ambientcg.com/view?id=Grass001 | CC0 1.0 (stated on the asset page, checked 2026-12-02) | `textures/Grass001/Grass001_2K-PNG.zip`, unpacked beside it (2K PNG download) | `textures/grass/grass_{color,normal,orm}_{512,1024,2048}.ktx2` | Resized and compressed as above. Occlusion and roughness packed into the red and green channels of the `orm` image. Tiled at 2.5 m (my choice: the set states no size). Drawn 1.45x brighter, at 0.75 saturation and with large-scale patchiness by default (sliders in the game, not changes to the file). | 2026-12-02 (R1) |
| Kiri '86 - Low poly model | Daniel Zhabotinsky | The player's car | https://sketchfab.com/3d-models/kiri-86-low-poly-model-5c17c582ef9549798f694b660feea42a | CC BY 4.0 (stated on the model's page and in the `license.txt` inside the download; checked 2026-12-02) | `models/kiri_86/` (glTF download: `scene.gltf`, `scene.bin`, `textures/`, `license.txt`) | `models/car_{512,1024,2048}.glb` | Badge sheet and both number plates removed (the badges imitate real makers' logos; the plates carry US state names). Turned to face the game's forward axis; 30 meshes regrouped into 8 named parts (all lamps in one, the rear wheels in one) with wheel and steering-wheel origins moved to their centres; specular-colour textures dropped; textures resized to 512, 1024 and 2048 px and compressed to KTX2; geometry Meshopt-compressed. In game: paint colour, clear coat and window glass are set by sliders, not by the file. | 2026-12-02 (R2) |

**Credit line (CC BY 4.0), shown in the game's start menu under Credits:**
This work is based on "Kiri '86 - Low poly model" (https://sketchfab.com/3d-models/kiri-86-low-poly-model-5c17c582ef9549798f694b660feea42a) by Daniel Zhabotinsky (https://sketchfab.com/DanielZhabotinsky) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).

## Downloaded, not shipped
In `assets-src/models/` only. Nothing from these is in `public/assets/` or the game. Licences checked on each model's
page (Sketchfab's model record) and against the `license.txt` in each download, 2026-12-02. Each needs its own row
above and a credit line in the game before any part of it ships.

| Asset | Author | Source URL | Licence | Folder in `assets-src/models/` | Why it is here |
|---|---|---|---|---|---|
| Generic Sedan Car | Márcio Meireles (shown on the page as "MMC Works") | https://sketchfab.com/3d-models/generic-sedan-car-58c33766470d46e7b2aed542650494e5 | CC BY 4.0 | `generic_sedan_car/` | Fallback player car if the Kiri '86 cockpit is not good enough. |
| Kiri '94 - Low Poly model | Daniel Zhabotinsky | https://sketchfab.com/3d-models/kiri-94-low-poly-model-b92072c8cd9d4ee6b3c0be45de48223c | CC BY 4.0 | `kiri_94_-_low_poly_model/` | Candidate traffic car (R6). Carries the same badge and plate sheets, which would be removed the same way. |
| Generic USA/EU Station wagon | Anserkon | https://sketchfab.com/3d-models/generic-usaeu-station-wagon-c14f271c9d414b8e8d25e7cec3bb44f5 | CC BY 4.0 | `generic_usaeu_station_wagon/` | Candidate traffic car (R6). Untextured. |
| Kiri '86 (second copy) | Daniel Zhabotinsky | as above | CC BY 4.0 | `kiri-86/` | Byte-for-byte the same download as `kiri_86/`. Not used; safe to delete. |

## Made here (no third-party content)
| Item | Output | How |
|---|---|---|
| Traffic cone (the asset pipeline's test model) | `models/cone.glb` | Generated by `scripts/lib/models.mjs`, then run through the same clean-up and Meshopt compression as any model. |
| `manifest.json` | `manifest.json` | Written by `npm run assets`: the list of files and sizes the game's loader reads first. |

## Notes
- Up to M1 no asset files shipped; the sky HDRI (R1) was the first. Traffic cars, houses and trees are still boxes and
  spheres built in code; sign faces are drawn on a canvas at run time; the UI uses system fonts.
- `public/assets/libs/basis/` is the Basis Universal texture transcoder copied from the Three.js package
  (`three/examples/jsm/libs/basis/`, by Binomial LLC, Apache 2.0) so the game can decode KTX2 without fetching
  anything from another server. It is code, tracked like the other dependencies in `package.json`.
- Tried and not used (all CC0, Poly Haven): Gravel Concrete (read as brown dirt on a sidewalk), Asphalt 06 (too pale),
  Leafy Grass, Sparse Grass and Grass Ground (brown, not lawn).
- The M0 map is the hand-made Phase 0 test layout, not OpenStreetMap data. The "Map data from OpenStreetMap" credit is
  required in the menu and credits from the first milestone that ships OSM-derived data.
- No real car brands: the Kiri '86 is the author's generic 1980s sedan. Its tyre texture carries invented sidewall
  lettering ("Kamastone Special"), which is not a real brand; the wheel hubs have no logo.
- Code dependencies are tracked in `package.json`, not here. The only runtime dependency is Three.js (MIT).
