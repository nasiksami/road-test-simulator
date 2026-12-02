/* Road test simulation core. No rendering code here, so it can run in Node for tests.
   Coordinates: x = east, z = south (north is -z). Heading h = 0 faces north, positive turns right (east).
   All point values in PTS are PLACEHOLDERS until checked against a real SGI score sheet. */
(function (root) {
  'use strict';

  var W = {
    half: 3.5,          // half road width (two 3.5 m lanes)
    lane: 1.75,         // lane centre offset from the centre line
    leg: 160,           // length of each road leg from the centre
    stopLine: 7.5,      // z of the northbound stop line
    cwNear: 7,          // crosswalk edge nearest the stop line
    cwFar: 4,           // crosswalk edge nearest the intersection
    schoolStart: -40,   // school zone begins (north leg)
    schoolEnd: -110,    // school zone ends
    finishNear: -125,   // pull-over box
    finishFar: -145,
    startX: 2.4,
    startZ: 120,
    carLen: 4.4,
    carWid: 1.8
  };

  var PASS_MAX = 9;     // reported SGI threshold: 9 points or fewer passes (to be confirmed)

  var PTS = {
    noSignalPullOut: 1,
    noShoulderPullOut: 2,
    rollingStop: 4,
    stoppedPastLine: 2,
    pedYield: 5,
    trafficYield: 5,
    speedMinor: 2,
    speedMajor: 4,
    schoolSpeedMinor: 3,
    schoolSpeedMajor: 5,
    wrongSide: 4,
    curb: 3,
    noSignalPullOver: 1,
    noShoulderPullOver: 1,
    farFromCurb: 1,
    parkedAngle: 1,
    missedPullOver: 3
  };

  function makeRng(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function wrap(a) {
    while (a > Math.PI) a -= 2 * Math.PI;
    while (a < -Math.PI) a += 2 * Math.PI;
    return a;
  }

  function create(seed) {
    var rng = makeRng(seed == null ? 1 : seed);
    return {
      rng: rng,
      t: 0,
      phase: 'ready',            // ready | driving | done
      outcome: null,             // finished | failed | offroute | ended
      passed: false,
      autoFail: null,
      points: 0,
      events: [],
      limit: 50,
      car: { x: W.startX, z: W.startZ, h: 0, v: 0, steer: 0, gear: 1 },
      signal: 0,                 // -1 left, 0 off, 1 right
      sigHeading: 0,
      sigOdo: 0,
      odo: 0,
      look: 0,                   // -1 looking left, 1 looking right
      holdL: 0, holdR: 0,
      lastLookL: -99, lastLookR: -99,
      moved: false,
      prevFz: W.startZ - 2.2,
      stop: { state: 'approach', stopped: false, minV: Infinity },
      sp: { active: false, limit: 50, peak: 0, time: 0, where: '' },
      wrongT: 0, wrongDone: false,
      curbT: 0, curbDone: false,
      ai: [],
      aiId: 0,
      spawnE: 1 + rng() * 4,
      spawnW: 3 + rng() * 5,
      ped: null,
      pedPlanned: false,
      pedDelay: 0
    };
  }

  function where(s) {
    var z = s.car.z;
    if (z > 60) return 'Start';
    if (z > W.stopLine) return 'Stop sign approach';
    if (z > -W.stopLine) return 'Intersection';
    if (z > W.schoolStart) return 'After the intersection';
    if (z > W.schoolEnd) return 'School zone';
    return 'Final stretch';
  }

  function add(s, label, pts, place) {
    s.events.push({ label: label, pts: pts, where: place || where(s), t: s.t, auto: false });
    s.points += pts;
  }

  function closeSpeed(s) {
    var sp = s.sp;
    if (!sp.active) return;
    sp.active = false;
    if (sp.time > 0.8) {
      var school = sp.limit === 30, big = sp.peak > 10;
      var pts = school ? (big ? PTS.schoolSpeedMajor : PTS.schoolSpeedMinor) : (big ? PTS.speedMajor : PTS.speedMinor);
      add(s, 'Speeding: reached ' + Math.round(sp.limit + sp.peak) + ' km/h in a ' + sp.limit + ' km/h zone', pts, sp.where);
    }
  }

  function end(s, outcome) {
    if (s.phase === 'done') return;
    closeSpeed(s);
    s.phase = 'done';
    s.outcome = outcome;
    s.passed = outcome === 'finished' && !s.autoFail && s.points <= PASS_MAX;
  }

  function fail(s, reason) {
    if (s.autoFail) return;
    s.autoFail = reason;
    s.events.push({ label: reason, pts: null, where: where(s), t: s.t, auto: true });
    end(s, 'failed');
  }

  function start(s) { if (s.phase === 'ready') s.phase = 'driving'; }

  function setSignal(s, dir) {
    if (s.phase !== 'driving') return;
    s.signal = s.signal === dir ? 0 : dir;
    s.sigHeading = s.car.h;
    s.sigOdo = s.odo;
  }

  function toggleGear(s) {
    if (s.phase !== 'driving') return;
    if (Math.abs(s.car.v) < 0.3) s.car.gear = -s.car.gear;
  }

  function pedRelevant(p) {
    if (!p) return false;
    if (Math.abs(p.x) > 4.6) return false;
    if (p.dir > 0) return p.x < W.half;        // walking east: still has the player's lane to cross
    return p.x > -0.5;                          // walking west: relevant until clear of the player's half
  }

  function step(s, inp, dt) {
    if (s.phase !== 'driving') return;
    s.t += dt;
    var c = s.car, rng = s.rng;

    // ---- head checks
    s.look = inp.lookL ? -1 : (inp.lookR ? 1 : 0);
    if (inp.lookL) { s.holdL += dt; if (s.holdL >= 0.35) s.lastLookL = s.t; } else s.holdL = 0;
    if (inp.lookR) { s.holdR += dt; if (s.holdR >= 0.35) s.lastLookR = s.t; } else s.holdR = 0;

    // ---- vehicle (kinematic bicycle model)
    var th = Math.max(0, Math.min(1, inp.throttle || 0));
    var br = Math.max(0, Math.min(1, inp.brake || 0));
    var st = Math.max(-1, Math.min(1, inp.steer || 0));
    c.steer += (st - c.steer) * Math.min(1, dt * 5);
    var ang = c.steer * 0.62 / (1 + Math.abs(c.v) / 7);
    if (br > 0.5 && Math.abs(c.v) < 0.3) {
      c.v = 0;
    } else {
      var a = c.gear === 1 ? th * 3.4 * Math.max(0, 1 - c.v / 42) : -th * 2.2 * Math.max(0, 1 + c.v / 4);
      var resist = br * 8.5 + 0.35 + 0.0006 * c.v * c.v;
      var before = c.v;
      c.v += a * dt;
      var sgn = c.v > 0 ? 1 : (c.v < 0 ? -1 : 0);
      c.v -= sgn * resist * dt;
      if (sgn !== 0 && c.v * sgn < 0) c.v = 0;
      if (th === 0 && Math.abs(before) < 0.05 && Math.abs(c.v) < 0.05) c.v = 0;
    }
    c.h = wrap(c.h + (c.v / 2.7) * Math.tan(ang) * dt);
    var fX = Math.sin(c.h), fZ = -Math.cos(c.h);
    c.x += fX * c.v * dt;
    c.z += fZ * c.v * dt;
    s.odo += Math.abs(c.v) * dt;
    var speed = Math.abs(c.v);
    var fz = c.z + 2.2 * fZ;
    var prevFz = s.prevFz;
    s.prevFz = fz;
    var northbound = Math.cos(c.h) > 0.5 && Math.abs(c.x) < W.half;

    // ---- signal self-cancel (after a turn, or after pulling out)
    if (s.signal !== 0) {
      var turned = Math.abs(wrap(c.h - s.sigHeading)) > 0.9 && Math.abs(c.steer) < 0.15;
      var pulledOut = s.signal === -1 && c.z > 60 && s.odo - s.sigOdo > 22;
      if (turned || pulledOut) s.signal = 0;
    }

    // ---- pulling out from the curb
    if (!s.moved && speed > 0.5) {
      s.moved = true;
      if (s.signal !== -1) add(s, 'No left signal before pulling out', PTS.noSignalPullOut, 'Start');
      if (s.t - s.lastLookL > 4) add(s, 'No left shoulder check before pulling out', PTS.noShoulderPullOut, 'Start');
    }

    // ---- speed limits
    var limit = (Math.abs(c.x) < 5 && c.z < W.schoolStart && c.z > W.schoolEnd) ? 30 : 50;
    s.limit = limit;
    var kmh = speed * 3.6, over = kmh - limit, sp = s.sp;
    if (sp.active && sp.limit !== limit) closeSpeed(s);
    if (over > 3) {
      if (!sp.active) { sp.active = true; sp.limit = limit; sp.peak = 0; sp.time = 0; sp.where = where(s); }
      sp.peak = Math.max(sp.peak, over);
      sp.time += dt;
      if (over >= 30) return fail(s, 'Excessive speed: ' + Math.round(kmh) + ' km/h in a ' + limit + ' km/h zone');
    } else if (sp.active && over <= 1) {
      closeSpeed(s);
    }

    // ---- stop sign
    var ss = s.stop;
    if (ss.state === 'approach' && northbound) {
      if (fz > W.stopLine && fz <= W.stopLine + 6) {
        ss.minV = Math.min(ss.minV, speed);
        if (speed < 0.1) ss.stopped = true;
      }
      if (fz <= W.stopLine) ss.state = ss.stopped ? 'done' : 'past';
    }
    if (ss.state === 'past') {
      ss.minV = Math.min(ss.minV, speed);
      if (speed < 0.1 && fz > W.half) {
        add(s, 'Stopped past the stop line', PTS.stoppedPastLine, 'Stop sign');
        ss.state = 'done';
      } else if (fz <= W.half) {
        if (ss.minV <= 2.5) { add(s, 'Rolling stop at the stop sign', PTS.rollingStop, 'Stop sign'); ss.state = 'done'; }
        else return fail(s, 'Drove through the stop sign without stopping');
      }
    }

    // ---- pedestrian at the crosswalk
    if (!s.pedPlanned && northbound && fz < W.stopLine + 50) {
      s.pedPlanned = true;
      if (rng() < 0.8) {
        var dir = rng() < 0.6 ? 1 : -1;
        s.ped = { x: -6.5 * dir, z: (W.cwNear + W.cwFar) / 2, dir: dir, v: 1.35, wait: rng() * 2.2, moving: false };
      }
    }
    var p = s.ped;
    if (p) {
      var rX = Math.cos(c.h), rZ = Math.sin(c.h);
      var inCar = function (px, pz, mf, ms) {
        var dx = px - c.x, dz = pz - c.z;
        return Math.abs(dx * fX + dz * fZ) < mf && Math.abs(dx * rX + dz * rZ) < ms;
      };
      p.moving = false;
      if (p.wait > 0) p.wait -= dt;
      else if (!inCar(p.x + p.dir * 0.9, p.z, 2.6, 1.3)) { p.x += p.dir * p.v * dt; p.moving = true; }
      if (inCar(p.x, p.z, 2.35, 1.05) && speed > 0.3) return fail(s, 'Struck a pedestrian in the crosswalk');
      if (Math.abs(p.x) > 7 && p.x * p.dir > 0) s.ped = p = null;
    }
    if (northbound && prevFz > W.cwNear && fz <= W.cwNear && pedRelevant(p)) {
      add(s, 'Did not yield to a pedestrian in the crosswalk', PTS.pedYield, 'Crosswalk');
    }

    // ---- cross traffic (through road, no stop sign)
    s.spawnE -= dt; s.spawnW -= dt;
    var spawn = function (dir) {
      var x0 = -165 * dir;
      for (var i = 0; i < s.ai.length; i++) if (s.ai[i].dir === dir && Math.abs(s.ai[i].x - x0) < 35) return;
      s.ai.push({ id: ++s.aiId, x: x0, z: W.lane * dir, dir: dir, v: 13.2, cruise: 12.6 + rng() * 1.8, hue: Math.floor(rng() * 6), braking: false, penalized: false });
    };
    if (s.spawnE <= 0) { spawn(1); s.spawnE = 6 + rng() * 7; }
    if (s.spawnW <= 0) { spawn(-1); s.spawnW = 6 + rng() * 7; }
    var extZ = 2.3 * Math.abs(Math.cos(c.h)) + 0.95 * Math.abs(Math.sin(c.h));
    var extX = 2.3 * Math.abs(Math.sin(c.h)) + 0.95 * Math.abs(Math.cos(c.h));
    for (var k = s.ai.length - 1; k >= 0; k--) {
      var o = s.ai[k];
      var gap = Infinity, byPlayer = false;
      for (var j = 0; j < s.ai.length; j++) {
        var q = s.ai[j];
        if (q === o || q.dir !== o.dir) continue;
        var g = (q.x - o.x) * o.dir - 4.8;
        if (g > -2 && g < gap) gap = g;
      }
      if (c.z - extZ < o.z + 1.5 && c.z + extZ > o.z - 1.5) {
        var gp = (c.x - o.x) * o.dir - extX - 2.3;
        if (gp > -3 && gp < 90 && gp < gap) { gap = Math.max(gp, 0); byPlayer = true; }
      }
      o.braking = false;
      if (gap < o.v * 1.2 + (o.v * o.v) / 7 + 3) {
        var need = Math.max(1, Math.min(9.5, (o.v * o.v) / (2 * Math.max(gap - 2, 0.3))));
        o.v = Math.max(0, o.v - need * dt);
        o.braking = true;
        if (byPlayer && need > 3.2 && !o.penalized && o.v > 1 && Math.abs(c.x) < 6 && Math.abs(c.z) < 8) {
          o.penalized = true;
          add(s, 'Did not yield to cross traffic: another driver had to brake hard', PTS.trafficYield, 'Intersection');
        }
      } else if (o.v < o.cruise) {
        o.v = Math.min(o.cruise, o.v + 2 * dt);
      }
      o.x += o.dir * o.v * dt;
      for (var m = -1; m <= 1; m += 2) for (var n = -1; n <= 1; n += 2) {
        var ddx = (c.x + m * 1.2 * fX) - (o.x + n * 1.2 * o.dir), ddz = (c.z + m * 1.2 * fZ) - o.z;
        if (ddx * ddx + ddz * ddz < 1.9 * 1.9) return fail(s, 'Collision with another vehicle');
      }
      if (o.x * o.dir > 172) s.ai.splice(k, 1);
    }

    // ---- lane position and curbs
    var mNS = W.half - Math.abs(c.x), mEW = W.half - Math.abs(c.z);
    var margin = Math.max(mNS, mEW);
    if (margin < -3) return fail(s, 'Left the roadway');
    if (margin < 0.65) {
      s.curbT += dt;
      if (s.curbT > 0.25 && !s.curbDone) { s.curbDone = true; add(s, 'Wheels over the curb', PTS.curb); }
    } else { s.curbT = 0; s.curbDone = false; }
    var inBox = Math.abs(c.x) < 5.5 && Math.abs(c.z) < 5.5;
    var wrongNow = false;
    if (!inBox) {
      if (mNS >= mEW) { if (Math.abs(Math.cos(c.h)) > 0.7) wrongNow = c.x * (Math.cos(c.h) > 0 ? 1 : -1) < -0.35; }
      else { if (Math.abs(Math.sin(c.h)) > 0.7) wrongNow = c.z * (Math.sin(c.h) > 0 ? 1 : -1) < -0.35; }
    }
    if (wrongNow) {
      s.wrongT += dt;
      if (s.wrongT > 0.8 && !s.wrongDone) { s.wrongDone = true; add(s, 'Drove on the wrong side of the road', PTS.wrongSide); }
    } else { s.wrongT = 0; s.wrongDone = false; }

    // ---- route ends
    if (Math.abs(c.x) > 45 || c.z > W.leg - 3) return end(s, 'offroute');
    if (c.z < -W.leg + 4) {
      add(s, 'Did not pull over where instructed', PTS.missedPullOver, 'Final stretch');
      return end(s, 'finished');
    }
    if (ss.state === 'done' && s.moved && speed < 0.05 && c.z < W.finishNear && c.z > W.finishFar && Math.abs(c.x) < W.half) {
      if (s.signal !== 1) add(s, 'No right signal before pulling over', PTS.noSignalPullOver, 'Pull-over');
      if (s.t - s.lastLookR > 8) add(s, 'No right shoulder check before pulling over', PTS.noShoulderPullOver, 'Pull-over');
      if (W.half - (c.x + W.carWid / 2) > 0.8) add(s, 'Parked too far from the curb', PTS.farFromCurb, 'Pull-over');
      if (Math.abs(c.h) > 0.17) add(s, 'Parked at an angle to the curb', PTS.parkedAngle, 'Pull-over');
      return end(s, 'finished');
    }
    if (s.t > 420) return end(s, 'ended');
  }

  function hint(s) {
    var c = s.car, fz = c.z - 2.2;
    if (!s.moved) return 'Signal left, check over your left shoulder, then pull out from the curb.';
    if (s.stop.state !== 'done' && fz > W.stopLine && fz < 70) return 'Stop sign ahead. Stop before the white line. Yield to pedestrians and cross traffic.';
    if (s.stop.state !== 'done') return 'Drive north at up to 50 km/h and keep to the right lane.';
    if (c.z > W.schoolStart + 8) return 'Continue straight. School zone ahead: slow to 30 km/h before the sign.';
    if (c.z > W.schoolEnd) return 'School zone. Maximum 30 km/h.';
    return 'Signal right, check your right shoulder, and pull over to the curb at the green marker.';
  }

  var api = { W: W, PTS: PTS, PASS_MAX: PASS_MAX, create: create, start: start, step: step, end: end,
    setSignal: setSignal, toggleGear: toggleGear, hint: hint, pedRelevant: pedRelevant };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Sim = api;
})(typeof window !== 'undefined' ? window : this);
