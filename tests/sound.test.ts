import { describe, expect, it } from 'vitest';
import worldJson from '../src/world/saskatoon.json';
import { musicBar, MUSIC_BAR_SECONDS } from '../src/audio/musicScore';
import {
  ambienceAt, assignVoices, buildAmbienceMap, engineSound, impactLevel, passBy, scrapeLevel, sliderGain, tyreSound, windSound,
} from '../src/audio/soundModel';
import type { StreetWorld } from '../src/world/streetWorld';

/* What the sounds should be doing, as numbers (R4). How they sound is for the user's ears. */

describe('engine', () => {
  it('fires twice per turn of the crank: 800 rpm is a 26.7 Hz note, 3000 rpm is 100 Hz', () => {
    expect(engineSound(800, 0, false).firingHz).toBeCloseTo(26.67, 1);
    expect(engineSound(3000, 0.5, false).firingHz).toBeCloseTo(100, 6);
    expect(engineSound(3000, 0.5, false).cycleHz).toBeCloseTo(25, 6);
  });

  it('is louder and brighter with the throttle open than shut at the same revs, and with more revs', () => {
    const shut = engineSound(2500, 0, false), open = engineSound(2500, 1, false);
    expect(open.tone).toBeGreaterThan(shut.tone * 1.5);
    expect(open.cutoffHz).toBeGreaterThan(shut.cutoffHz * 2);
    expect(open.noise).toBeGreaterThan(shut.noise);
    expect(engineSound(5000, 1, false).tone).toBeGreaterThan(open.tone);
    for (let rpm = 800; rpm < 6000; rpm += 100) expect(engineSound(rpm + 100, 0.6, false).firingHz).toBeGreaterThan(engineSound(rpm, 0.6, false).firingHz);
  });

  it('idles audibly, and a gear change is heard: the load drops out for the torque cut', () => {
    expect(engineSound(800, 0, false).tone).toBeGreaterThan(0.15);
    const pulling = engineSound(3500, 0.8, false), cut = engineSound(3500, 0.8, true);
    expect(cut.tone).toBeLessThan(pulling.tone * 0.6);
    expect(cut.cutoffHz).toBeLessThan(pulling.cutoffHz * 0.5);
  });

  it('never goes past full level', () => {
    for (const rpm of [600, 3000, 6500, 9000]) for (const th of [0, 0.5, 1, 2]) {
      const e = engineSound(rpm, th, false);
      expect(e.tone).toBeLessThanOrEqual(1);
      expect(e.noise).toBeLessThanOrEqual(0.5);
    }
  });
});

describe('tyres and wind', () => {
  it('rolling noise is silent standing, grows with speed, and is louder and lower off the road', () => {
    expect(tyreSound(0, 0, 0, 0.9, 'road').roll).toBe(0);
    let last = 0;
    for (let kmh = 5; kmh <= 100; kmh += 5) { const r = tyreSound(kmh / 3.6, 0, 0, 0.9, 'road').roll; expect(r).toBeGreaterThan(last); last = r; }
    const road = tyreSound(8, 0, 0, 0.9, 'road'), grass = tyreSound(8, 0, 0, 0.9, 'offRoad');
    expect(grass.roll).toBeGreaterThan(road.roll);
    expect(grass.rollHz).toBeLessThan(road.rollHz);
  });

  it('squeal: none in ordinary cornering, there near the limit, never at a crawl or on grass', () => {
    const limit = 0.9 * 9.81;
    expect(tyreSound(12, 0, limit * 0.6, 0.9, 'road').squeal).toBe(0);
    expect(tyreSound(12, 0, limit * 0.92, 0.9, 'road').squeal).toBeGreaterThan(0.2);
    expect(tyreSound(12, 0, limit, 0.9, 'road').squeal).toBeGreaterThan(0.8);
    expect(tyreSound(12, -limit * 1.1, 0, 0.9, 'road').squeal).toBeGreaterThan(0.5);   // a locked-up stop
    expect(tyreSound(12, limit, 0, 0.9, 'road').squeal).toBe(0);                       // hard acceleration is not a slide here
    expect(tyreSound(2, 0, limit, 0.9, 'road').squeal).toBe(0);
    expect(tyreSound(12, 0, limit, 0.9, 'offRoad').squeal).toBe(0);
  });

  it('wind: nothing at 30 km/h, clear at 60, strong at 100', () => {
    expect(windSound(30 / 3.6).level).toBeLessThan(0.03);
    expect(windSound(60 / 3.6).level).toBeGreaterThan(0.2);
    expect(windSound(100 / 3.6).level).toBeGreaterThan(0.65);
    expect(windSound(200 / 3.6).level).toBeLessThanOrEqual(1);
  });

  it('hits and scrapes scale with speed', () => {
    expect(impactLevel(1)).toBeLessThan(impactLevel(8));
    expect(impactLevel(30)).toBe(1);
    expect(scrapeLevel(0)).toBe(0);
    expect(scrapeLevel(6)).toBeGreaterThan(scrapeLevel(1));
  });
});

describe('traffic passing by', () => {
  const me = { x: 0, z: 0, h: 0, v: 0 };   // standing, facing north

  it('is placed where the car is: right is +, ahead is +', () => {
    const p = passBy(me, { x: 10, z: -20, h: Math.PI, v: 10 });
    expect(p.right).toBeCloseTo(10, 6);
    expect(p.ahead).toBeCloseTo(20, 6);
    const east = passBy({ ...me, h: Math.PI / 2 }, { x: 10, z: -20, h: 0, v: 10 });   // listener facing east
    expect(east.ahead).toBeCloseTo(10, 6);
    expect(east.right).toBeCloseTo(-20, 6);
  });

  it('is louder nearer and faster, and silent beyond 70 m', () => {
    const at = (d: number, v: number): number => passBy(me, { x: 3, z: -d, h: Math.PI, v }).level;
    expect(at(10, 14)).toBeGreaterThan(at(30, 14));
    expect(at(30, 14)).toBeGreaterThan(at(60, 14));
    expect(at(80, 14)).toBe(0);
    expect(at(10, 14)).toBeGreaterThan(at(10, 5));
    expect(at(10, 0)).toBeGreaterThan(0);           // a standing car idles
    expect(at(10, 0)).toBeLessThan(at(10, 5));
  });

  it('pitch rises coming toward the listener and falls going away (50 km/h: about 4 %)', () => {
    const toward = passBy(me, { x: 0, z: -40, h: Math.PI, v: 13.9 }), away = passBy(me, { x: 0, z: 40, h: Math.PI, v: 13.9 });
    expect(toward.doppler).toBeCloseTo(343 / (343 - 13.9), 3);
    expect(away.doppler).toBeCloseTo(343 / (343 + 13.9), 3);
    // Driving along behind a car at the same speed: no shift.
    expect(passBy({ ...me, v: 13.9 }, { x: 0, z: -20, h: 0, v: 13.9 }).doppler).toBeCloseTo(1, 6);
  });

  it('the loudest cars get the voices, and a car keeps its voice while it is heard', () => {
    let held = [-1, -1, -1];
    held = assignVoices(held, [{ id: 7, level: 0.5 }, { id: 3, level: 0.2 }]);
    expect(held).toEqual([7, 3, -1]);
    // 7 fades, two louder cars arrive: 3 keeps voice 1, 7 loses its voice to a louder car.
    held = assignVoices(held, [{ id: 7, level: 0.01 }, { id: 3, level: 0.3 }, { id: 9, level: 0.6 }, { id: 4, level: 0.4 }]);
    expect(held[1]).toBe(3);
    expect([...held].sort()).toEqual([3, 4, 9]);
    // Too quiet to hear: no voice.
    expect(assignVoices([-1], [{ id: 1, level: 0.001 }])).toEqual([-1]);
  });
});

describe('ambience from the map', () => {
  const world = worldJson as unknown as StreetWorld;
  const map = buildAmbienceMap(world.buildings.filter((b) => b.kind === 'block').map((b) => b.poly), world.areas.filter((a) => a.kind === 'park').map((a) => a.poly));
  const centre = (poly: readonly (readonly [number, number])[]): [number, number] => [poly.reduce((n, p) => n + p[0], 0) / poly.length, poly.reduce((n, p) => n + p[1], 0) / poly.length];

  it('downtown hums; City Park is quieter and greener', () => {
    // Downtown: 2nd Ave N at 25th St E (the junction's own position in the map data).
    const j = world.junctions.find((x) => /2nd Avenue North/.test(x.name) && /25th Street East/.test(x.name))!;
    const downtown = ambienceAt(map, j.x, j.z);
    // The biggest park of the map.
    const area = (p: readonly (readonly [number, number])[]): number => Math.abs(p.reduce((n, q, i) => n + q[0] * p[(i + 1) % p.length]![1] - p[(i + 1) % p.length]![0] * q[1], 0)) / 2;
    const park = [...world.areas.filter((a) => a.kind === 'park')].sort((a, b) => area(b.poly) - area(a.poly))[0]!;
    const [px, pz] = centre(park.poly);
    const inPark = ambienceAt(map, px, pz);
    console.log(`ambience: downtown city ${downtown.city.toFixed(2)} park ${downtown.park.toFixed(2)}; in the biggest park city ${inPark.city.toFixed(2)} park ${inPark.park.toFixed(2)}`);
    expect(downtown.city).toBeGreaterThan(inPark.city * 1.8);
    expect(inPark.park).toBeGreaterThan(downtown.park * 1.8);
  });

  it('changes smoothly along a street: no step of more than 0.06 in 5 m', () => {
    let last = ambienceAt(map, -400, 0);
    for (let x = -395; x <= 900; x += 5) {
      const a = ambienceAt(map, x, 0);
      expect(Math.abs(a.city - last.city)).toBeLessThan(0.06);
      expect(Math.abs(a.park - last.park)).toBeLessThan(0.06);
      last = a;
    }
  });
});

describe('volume and music', () => {
  it('a slider at 0 is silence, at 1 is full, and half is a quarter', () => {
    expect(sliderGain(0)).toBe(0);
    expect(sliderGain(1)).toBe(1);
    expect(sliderGain(0.5)).toBe(0.25);
    expect(sliderGain(3)).toBe(1);
  });

  it('the menu music is written out, the same every time, in key, and loops after 32 bars', () => {
    expect(MUSIC_BAR_SECONDS).toBe(3);
    const pentatonic = new Set([9, 0, 2, 4, 7]);    // A C D E G
    for (let n = 0; n < 64; n++) {
      const bar = musicBar(n);
      expect(bar).toEqual(musicBar(n));
      expect(bar.pad.length).toBe(4);
      for (const note of bar.notes) {
        expect(pentatonic.has(note.midi % 12)).toBe(true);
        expect(note.at).toBeLessThan(MUSIC_BAR_SECONDS);
      }
    }
    expect(musicBar(0).notes).toEqual([]);          // it opens on the chords alone
    expect(musicBar(40)).toEqual(musicBar(72));
  });
});
