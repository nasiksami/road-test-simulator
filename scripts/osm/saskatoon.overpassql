// R8 Saskatoon slice: everything the world generator and the coverage report read.
// Box (south, west, north, east): the R8 area plus about 100 m, so the edge streets and a backdrop row are whole.
// Endpoint: https://overpass-api.de/api/interpreter   Licence of the result: ODbL 1.0, (c) OpenStreetMap contributors.
[out:json][timeout:120][bbox:52.1300,-106.6715,52.1450,-106.6395];
(
  way["highway"];
  node["highway"];
  node["traffic_calming"];
  node["crossing"];
  way["building"];
  relation["building"];
  way["amenity"~"^(school|parking|kindergarten|college|university)$"];
  node["amenity"~"^(school|kindergarten)$"];
  way["landuse"];
  way["leisure"];
  way["natural"];
  node["natural"="tree"];
  way["waterway"];
  way["railway"];
  way["construction"];
  way["barrier"];
  relation["type"="restriction"];
)->.main;
// The river is one huge multipolygon: take only its bank and island lines that lie in the box, not the relation.
relation["type"="multipolygon"]["natural"="water"]->.river;
way(r.river)->.banks;
(.main; .banks;);
out body;
>;
out skel qt;
