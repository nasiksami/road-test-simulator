# Assets

Every third-party asset (model, texture, HDRI, sound, font, map extract) must be listed here before it is committed.
CC0 or CC BY only; the full rules are in `CLAUDE.md` under "Assets and legal".
Check the licence on the asset's own page. CC BY assets also need a line in the in-game credits.

| Asset | Author | Used for | Source URL | Licence | Original file in `assets-src/` | Output in `public/assets/` | Changes made | Added |
|---|---|---|---|---|---|---|---|---|
| Kloofendal 48d Partly Cloudy (Pure Sky) | Greg Zaal (photograph), Jarod Guest (sky edit) | Sky background, ambient light, reflections, sun direction | https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky | CC0 1.0 (stated on the asset page, checked 2026-12-02) | `hdri/kloofendal_48d_partly_cloudy_puresky_1k.hdr`, `hdri/kloofendal_48d_partly_cloudy_puresky_2k.hdr` (HDR format, 1K and 2K downloads) | `hdri/` same file names, plus a `.json` beside each | Files copied unchanged. `npm run assets` measures the sun direction and horizon colour and writes them to the `.json`. In game the sky is rotated about the vertical to put the sun at the chosen bearing. | 2026-12-02 (R1) |

## Notes
- Up to M1 no asset files shipped; the sky HDRI (R1) is the first. Cars, houses and trees are boxes and spheres built in code; sign faces are drawn on a canvas at
  run time; the UI uses system fonts.
- The M0 map is the hand-made Phase 0 test layout, not OpenStreetMap data. The "Map data from OpenStreetMap" credit is
  required in the menu and credits from the first milestone that ships OSM-derived data (M5).
- Code dependencies are tracked in `package.json`, not here. The only runtime dependency is Three.js (MIT).
