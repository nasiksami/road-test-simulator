# Saskatoon street data

`saskatoon.json` in this folder describes real streets in Saskatoon: City Park and the north end of downtown, around
the driver exam office at 623 2nd Avenue North. The game's Saskatoon map is built from it.

## Where it comes from
Map data © OpenStreetMap contributors: https://www.openstreetmap.org/copyright

It is generated, not written by hand:
- `npm run world:update` downloads the area from OpenStreetMap (through the Overpass API, with the query in
  `scripts/osm/saskatoon.overpassql`) and converts it.
- `src/world/osm/convert.ts` is the converter. It keeps streets, junctions, back lanes, sidewalks, crossings,
  building outlines, parks and trees, moves them to metres around the exam office, and fills gaps in the map with
  defaults (for example a 50 km/h limit where none is tagged). Every such value is marked `default` in the file.
- `saskatoon-overrides.json` holds the hand-kept settings: the area, the defaults, any junction control set by hand,
  the speed zones, where the test starts and the test route. Values taken from it are marked `override`.
- `source.osmBase` in the file gives the date of the OpenStreetMap data it was built from.

## Licence
`saskatoon.json` is a database derived from OpenStreetMap. It is made available under the Open Database License
(ODbL) 1.0: https://opendatacommons.org/licenses/odbl/1-0/

In short, and the licence text is what counts: you may copy, share and adapt this file if you credit OpenStreetMap
and its contributors, and offer any database you make from it under the same licence.

This licence covers the street data in `saskatoon.json` and `saskatoon-overrides.json` only. The game's code, models,
textures and sounds have their own licences (see `ASSETS.md` at the top of the repository).

## Not from OpenStreetMap
- No data from Google Maps, Street View or the City of Saskatoon's open-data site is used.
- The label on the exam office building ("Driver exam centre") is generic. This project is independent and is not
  affiliated with SGI.
