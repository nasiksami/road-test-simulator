/* The minimap's arithmetic, apart from its drawing so it can be tested in Node: how far it sees at a speed, where
   the car is along the test route, and where the next turn of the route is. */

export type P2 = readonly [number, number];

/** Metres from the centre of the minimap to its rim: `near` standing still, `far` at `fullKmh` and above. */
export function minimapRange(kmh: number, near: number, far: number, fullKmh = 60): number {
  const t = Math.max(0, Math.min(1, Math.abs(kmh) / fullKmh));
  return near + (far - near) * t * t * (3 - 2 * t);
}

/** Distance along a line to each of its points. */
export function cumulative(line: readonly P2[]): number[] {
  const at = [0];
  for (let i = 1; i < line.length; i++) at.push(at[i - 1]! + Math.hypot(line[i]![0] - line[i - 1]![0], line[i]![1] - line[i - 1]![1]));
  return at;
}

/** Distance along the line of the point on it nearest to (x, z), looking only between `from - back` and
    `from + ahead` metres (so a route that crosses itself does not jump), or anywhere if `from` is not given. */
export function progressOn(line: readonly P2[], at: readonly number[], x: number, z: number, from?: number, back = 40, ahead = 150): number {
  let best = Infinity, s = from ?? 0;
  for (let i = 1; i < line.length; i++) {
    if (from !== undefined && (at[i]! < from - back || at[i - 1]! > from + ahead)) continue;
    const a = line[i - 1]!, b = line[i]!;
    const dx = b[0] - a[0], dz = b[1] - a[1], len2 = dx * dx + dz * dz;
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / len2)) : 0;
    const d = Math.hypot(x - (a[0] + dx * t), z - (a[1] + dz * t));
    if (d < best) { best = d; s = at[i - 1]! + Math.sqrt(len2) * t; }
  }
  return s;
}

export interface Turn { from: number; to: number; side: 'left' | 'right'; x: number; z: number }

/** Every turn of a route: a stretch where its direction swings by more than `minDeg` within `span` metres. Left and
    right as the driver sees them (x east, z south). `from`..`to` are distances along the line; `x, z` its middle. */
export function turnsOf(line: readonly P2[], minDeg = 40, span = 30): Turn[] {
  const at = cumulative(line);
  const bearing = (i: number): number => Math.atan2(line[i + 1]![0] - line[i]![0], -(line[i + 1]![1] - line[i]![1]));
  const turns: Turn[] = [];
  let i = 0;
  while (i < line.length - 2) {
    // Swing of direction from segment i over the next `span` metres.
    let j = i + 1, swing = 0, peak = 0, end = i + 1;
    while (j < line.length - 1 && at[j]! - at[i + 1]! <= span) {
      const d = bearing(j) - bearing(j - 1);
      swing += Math.atan2(Math.sin(d), Math.cos(d));
      if (Math.abs(swing) > Math.abs(peak)) { peak = swing; end = j; }
      j++;
    }
    if (Math.abs(peak) * 180 / Math.PI >= minDeg) {
      const mid = (at[i + 1]! + at[end]!) / 2;
      let k = i + 1;
      while (k < end && at[k + 1]! < mid) k++;
      turns.push({ from: at[i + 1]!, to: at[end]!, side: peak > 0 ? 'right' : 'left', x: line[k]![0], z: line[k]![1] });
      i = end;
    } else i++;
  }
  return turns;
}

/** The first turn that is not yet behind the car. */
export function nextTurn(turns: readonly Turn[], progress: number): Turn | null {
  return turns.find((t) => t.to > progress - 2) ?? null;
}

/** Cut a line into pieces no longer than `max`, each with the cell (of `cell` metres) its middle is in. */
export function piecesByCell(line: readonly P2[], max: number, cell: number): Array<{ a: P2; b: P2; i: number; j: number }> {
  const out: Array<{ a: P2; b: P2; i: number; j: number }> = [];
  for (let k = 1; k < line.length; k++) {
    const p = line[k - 1]!, q = line[k]!;
    const n = Math.max(1, Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / max));
    for (let m = 0; m < n; m++) {
      const a: P2 = [p[0] + ((q[0] - p[0]) * m) / n, p[1] + ((q[1] - p[1]) * m) / n];
      const b: P2 = [p[0] + ((q[0] - p[0]) * (m + 1)) / n, p[1] + ((q[1] - p[1]) * (m + 1)) / n];
      out.push({ a, b, i: Math.floor((a[0] + b[0]) / 2 / cell), j: Math.floor((a[1] + b[1]) / 2 / cell) });
    }
  }
  return out;
}

/** Only the turns made at a junction: those whose middle is inside one (`[x, z, radius]`, with `slack` metres to
    spare). A bend along one street is not a turn to announce. */
export function turnsAtJunctions(turns: readonly Turn[], junctions: readonly (readonly [number, number, number])[], slack = 6): Turn[] {
  return turns.filter((t) => junctions.some((j) => Math.hypot(t.x - j[0], t.z - j[1]) <= j[2] + slack));
}

function inside(x: number, z: number, poly: readonly P2[]): boolean {
  let hit = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}

/** Water as areas where its bank lines can be closed: lines are joined end to end (the nearest free end within
    `maxGap` metres, which also bridges the river's width where the map data stops), and a chain whose two ends meet
    the same way is an area. Rings inside an area are islands; other rings are ponds. Lines that close into nothing
    stay `open` and are drawn as lines. */
export function waterAreas(lines: readonly (readonly P2[])[], maxGap = 400): { areas: P2[][]; islands: P2[][]; open: P2[][] } {
  const d = (a: P2, b: P2): number => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const rings: P2[][] = [], free: P2[][] = [];
  for (const l of lines) {
    if (l.length < 2) continue;
    (l.length >= 4 && d(l[0]!, l[l.length - 1]!) < 1 ? rings : free).push([...l]);
  }
  const areas: P2[][] = [], open: P2[][] = [];
  while (free.length) {
    const chain = free.shift()!;
    let parts = 1;
    for (;;) {
      const end = chain[chain.length - 1]!;
      let best = -1, flip = false, gap = maxGap;
      free.forEach((l, i) => {
        if (d(end, l[0]!) <= gap) { best = i; flip = false; gap = d(end, l[0]!); }
        if (d(end, l[l.length - 1]!) < gap) { best = i; flip = true; gap = d(end, l[l.length - 1]!); }
      });
      // Stop when the chain's own start is the nearest end.
      if (best < 0 || (parts > 1 && d(end, chain[0]!) <= gap)) break;
      const next = free.splice(best, 1)[0]!;
      chain.push(...(flip ? next.reverse() : next));
      parts++;
    }
    if (parts > 1 && chain.length >= 4 && d(chain[0]!, chain[chain.length - 1]!) <= maxGap) areas.push(chain); else open.push(chain);
  }
  const islands: P2[][] = [];
  for (const r of rings) (areas.some((a) => inside(r[0]![0], r[0]![1], a)) ? islands : areas).push(r);
  return { areas, islands, open };
}
