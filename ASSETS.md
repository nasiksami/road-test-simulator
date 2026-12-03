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
| Generic Sedan Car | Márcio Meireles (shown on the page as "MMC Works") | The player's car | https://sketchfab.com/3d-models/generic-sedan-car-58c33766470d46e7b2aed542650494e5 | CC BY 4.0 (stated on the model's page and in the `license.txt` inside the download; checked 2026-12-02) | `models/generic_sedan_car/` (glTF download: `scene.gltf`, `scene.bin`, `textures/`, `license.txt`) | `models/car_{512,1024,2048}.glb` | Scaled to 0.9 and turned to face the game's forward axis. Removed: engine, exhaust, suspension, springs, the frame under the bonnet and boot. Front wheels set straight (the file has them turned). Geometry thinned from 113,191 triangles to 60,321 (1024 and 2048 px files) and 25,919 (512 px file), with normals recomputed on thinned parts. 124 meshes regrouped into 7 named parts. Twelve plain or flat-coloured materials, the tyres and the two see-through grille cards folded into one palette material; **the tyre textures (which carried small sidewall marks) and the grille pictures are not shipped.** Body colour texture turned into a white mask so the game can tint the paint; roughness rescaled; clear coat added. **Centre screen painted over** (it showed phone-style app icons). A rear-view mirror housing added (three boxes; the model has none). **Stage (b):** the cabin's colour and roughness textures are no longer shipped (only its normal map); each cabin piece gets a plain colour, seats and headliner a fabric material. The model's blurred instrument picture is replaced by a flat panel the game draws on; door mirror glass faces split off as dark glass; two flat number-plate panels added. **Stage (c):** all lamp pieces in one mesh whose vertex colours carry each lens colour and lamp number; the boot-lid lenses recoloured clear (reverse lamps), the outer tail lenses double as red rear indicators. **Stage (d):** the door mirrors' glass faces split off with flat texture coordinates for the live mirror picture, and their inner rims made dark plastic; the rear-view mirror's glass is a flat panel. Textures resized and compressed to KTX2; geometry Meshopt-compressed. | 2026-12-02 (R2) |

**Credit line (CC BY 4.0), shown in the game's start menu under Credits:**
This work is based on "Generic Sedan Car" (https://sketchfab.com/3d-models/generic-sedan-car-58c33766470d46e7b2aed542650494e5) by Márcio Meireles (https://sketchfab.com/marciomeireles) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).

## Downloaded, not shipped
In `assets-src/models/` only. Nothing from these is in `public/assets/` or the game. Licences checked on each model's
page (Sketchfab's model record) and against the `license.txt` in each download, 2026-12-02. Each needs its own row
above and a credit line in the game before any part of it ships.

| Asset | Author | Source URL | Licence | Folder in `assets-src/models/` | Why it is here |
|---|---|---|---|---|---|
| Kiri '86 - Low poly model | Daniel Zhabotinsky | https://sketchfab.com/3d-models/kiri-86-low-poly-model-5c17c582ef9549798f694b660feea42a | CC BY 4.0 | `kiri_86/` | The first player car (R2, first pass). Kept for traffic in R6; its build settings stay in `scripts/assets.config.mjs` with `build: false`. Its badge sheet and number plates must stay removed. |
| Kiri '94 - Low Poly model | Daniel Zhabotinsky | https://sketchfab.com/3d-models/kiri-94-low-poly-model-b92072c8cd9d4ee6b3c0be45de48223c | CC BY 4.0 | `kiri_94_-_low_poly_model/` | Candidate traffic car (R6). Carries the same badge and plate sheets, which would be removed the same way. |
| Generic USA/EU Station wagon | Anserkon | https://sketchfab.com/3d-models/generic-usaeu-station-wagon-c14f271c9d414b8e8d25e7cec3bb44f5 | CC BY 4.0 | `generic_usaeu_station_wagon/` | Candidate traffic car (R6). Untextured. |
| Kiri '86 (second copy) | Daniel Zhabotinsky | as above | CC BY 4.0 | `kiri-86/` | Byte-for-byte the same download as `kiri_86/`. Not used; safe to delete. |
| House Asset Pack ("60s and 70s ranch houses", split levels) | lazercar | https://sketchfab.com/3d-models/house-asset-pack-0d58df9c6ba94b7b8282a7947be3f125 | CC BY 4.0 | `house_asset_pack/` | R5 stage (b): to judge whether any of its houses can be mixed in with the procedural houses. 60,831 triangles, 69 meshes, 10 materials. **Its bundled textures will not be shipped**: one set is named `Plaster17_6K`, which looks like a texture-library file the author did not make, so its licence cannot be traced from this download. Any house used gets the game's own ambientCG materials. |
| Elm tree | evolveduk | https://sketchfab.com/3d-models/elm-tree-f36443d3e59946bfa38b3f5cb90ea5fa | CC BY 4.0 | `elm_tree/` | R5 stage (c): boulevard trees. 4,512 triangles. |
| Spruce | evolveduk | https://sketchfab.com/3d-models/spruce-a50a5df3164246a5af97992cec33a143 | CC BY 4.0 | `spruce/` | R5 stage (c): front-yard spruce. 7,822 triangles. |
| Maple trees pack (lowpoly, game ready, LODs) | LOLIPOP | https://sketchfab.com/3d-models/maple-trees-pack-lowpoly-game-ready-lods-b5d2833c258f4054a01ee2b4ef85adf0 | CC BY 4.0 | `maple_trees_pack_lowpoly_game_ready_lods/` | R5 stage (c): yard and boulevard maples; ships its own LOD meshes and billboard textures. 152,260 triangles for the whole pack. |
| Lilac bush pack (12 vars, LODs, game ready) | LOLIPOP | https://sketchfab.com/3d-models/lilac-bush-pack-12-vars-lods-game-ready-10312697ec994fc99355cb94f1963a2e | CC BY 4.0 | `lilac_bush_pack_12_vars_lods_game_ready/` | R5 stage (c): shrubs and hedges; 12 variants with LOD meshes and billboard textures. 63,254 triangles for the whole pack. |
| Powe Poles | Gunnar Correa | https://sketchfab.com/3d-models/powe-poles-cbc37f2a61a9416eaa33aad157507670 | CC BY 4.0 | `powe_poles/` | R5 stage (d): wooden power poles in the back lane. 3,758 triangles; also holds concrete poles, transformers and a lamp. |

R5 downloads (the six rows above starting with House Asset Pack) checked 2026-12-03: each `license.txt` and the
model's own page (Sketchfab's public model record: licence "CC Attribution", downloadable, same title and author)
agree.

**Credit lines for R5 (CC BY 4.0).** Each goes into the game's Credits, with a list of what was changed, in the stage
where that asset first ships. The kiri cars and the station wagon become parked cars in R5 stage (d).
- This work is based on "House Asset Pack" (https://sketchfab.com/3d-models/house-asset-pack-0d58df9c6ba94b7b8282a7947be3f125) by lazercar (https://sketchfab.com/lazercar) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).
- This work is based on "Elm tree" (https://sketchfab.com/3d-models/elm-tree-f36443d3e59946bfa38b3f5cb90ea5fa) by evolveduk (https://sketchfab.com/evolveduk) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).
- This work is based on "Spruce" (https://sketchfab.com/3d-models/spruce-a50a5df3164246a5af97992cec33a143) by evolveduk (https://sketchfab.com/evolveduk) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).
- This work is based on "Maple trees pack (lowpoly, game ready, LODs)" (https://sketchfab.com/3d-models/maple-trees-pack-lowpoly-game-ready-lods-b5d2833c258f4054a01ee2b4ef85adf0) by LOLIPOP (https://sketchfab.com/lolipop_1707) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).
- This work is based on "Lilac bush pack (12 vars, LODs, game ready)" (https://sketchfab.com/3d-models/lilac-bush-pack-12-vars-lods-game-ready-10312697ec994fc99355cb94f1963a2e) by LOLIPOP (https://sketchfab.com/lolipop_1707) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).
- This work is based on "Powe Poles" (https://sketchfab.com/3d-models/powe-poles-cbc37f2a61a9416eaa33aad157507670) by Gunnar Correa (https://sketchfab.com/gunnarcorrea) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).
- This work is based on "Kiri '86 - Low poly model" (https://sketchfab.com/3d-models/kiri-86-low-poly-model-5c17c582ef9549798f694b660feea42a) by Daniel Zhabotinsky (https://sketchfab.com/DanielZhabotinsky) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).
- This work is based on "Kiri '94 - Low Poly model" (https://sketchfab.com/3d-models/kiri-94-low-poly-model-b92072c8cd9d4ee6b3c0be45de48223c) by Daniel Zhabotinsky (https://sketchfab.com/DanielZhabotinsky) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).
- This work is based on "Generic USA/EU Station wagon" (https://sketchfab.com/3d-models/generic-usaeu-station-wagon-c14f271c9d414b8e8d25e7cec3bb44f5) by Anserkon (https://sketchfab.com/anserkon) licensed under CC-BY-4.0 (http://creativecommons.org/licenses/by/4.0/).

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
- No real car brands: the Generic Sedan has no badges, plates or lettering outside; its wheel caps and steering-wheel
  hub are plain. Its tyre texture (small sidewall marks) and its centre-screen picture (imitation app icons) are not
  shipped. The instrument dials are a small blurred picture with no readable marks; R2 stage (b) replaces them.
- Code dependencies are tracked in `package.json`, not here. The only runtime dependency is Three.js (MIT).
