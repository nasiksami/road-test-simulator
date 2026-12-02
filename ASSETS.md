# Assets

Every third-party asset (model, texture, HDRI, sound, font, map extract) must be listed here before it is committed.
CC0 or CC BY only; the full rules are in `CLAUDE.md` under "Assets and legal".
Check the licence on the asset's own page. CC BY assets also need a line in the in-game credits.

| Asset | Author | Used for | Source URL | Licence | Original file in `assets-src/` | Output in `public/assets/` | Changes made | Added |
|---|---|---|---|---|---|---|---|---|
| (none yet) | | | | | | | | |

## Notes
- M0 ships no asset files. Cars, houses and trees are boxes and spheres built in code; sign faces are drawn on a canvas at
  run time; the UI uses system fonts.
- The M0 map is the hand-made Phase 0 test layout, not OpenStreetMap data. The "Map data from OpenStreetMap" credit is
  required in the menu and credits from the first milestone that ships OSM-derived data (M5).
- Code dependencies are tracked in `package.json`, not here. The only runtime dependency is Three.js (MIT).
