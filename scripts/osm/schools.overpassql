// R8: schools in and around the Saskatoon core (about 600 m beyond the stage (a) box), with every speed or
// school-zone tag near them. Used once for the school-zone survey in docs/R8-PLAN.md; not part of the world build.
// Endpoint: https://overpass-api.de/api/interpreter   Licence of the result: ODbL 1.0, (c) OpenStreetMap contributors.
[out:json][timeout:90][bbox:52.1245,-106.6800,52.1505,-106.6300];
(
  nwr["amenity"~"^(school|kindergarten)$"];
  nwr["leisure"="playground"];
  way["highway"]["maxspeed"];
  way["highway"]["maxspeed:conditional"];
  way["highway"]["hazard"];
  way["highway"]["zone:maxspeed"];
  node["traffic_sign"];
  node["hazard"];
  way["highway"~"^(primary|secondary|tertiary|unclassified|residential)$"];
);
out body;
>;
out skel qt;
