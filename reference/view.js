/* Rendering, input and HUD. All rules live in sim.js. */
(function () {
  'use strict';
  var Sim = window.Sim, W = Sim.W, THREE = window.THREE;
  var $ = function (id) { return document.getElementById(id); };
  var stage = $('stage'), canvas = $('view');

  function showLoadError(msg) {
    $('loadError').textContent = msg;
    $('loadError').hidden = false;
    $('startBtn').disabled = true;
  }
  if (!THREE) { showLoadError('The 3D library did not load. Check your connection and reload the page.'); return; }

  var renderer;
  try {
    renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
  } catch (err) {
    showLoadError('This browser could not start WebGL, which the 3D view needs. Try another browser or turn on hardware acceleration.');
    return;
  }
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));

  var SKY = 0xa9cde6;
  var scene = new THREE.Scene();
  scene.background = new THREE.Color(SKY);
  scene.fog = new THREE.Fog(SKY, 140, 430);
  var camera = new THREE.PerspectiveCamera(68, 1, 0.2, 700);
  camera.rotation.order = 'YXZ';
  scene.add(new THREE.HemisphereLight(0xffffff, 0x6b7a5a, 0.95));
  var sun = new THREE.DirectionalLight(0xffffff, 0.55);
  sun.position.set(60, 120, 40);
  scene.add(sun);

  // ---------- helpers
  function lam(color) { return new THREE.MeshLambertMaterial({ color: color }); }
  function box(w, h, d, color) { return new THREE.Mesh(new THREE.BoxGeometry(w, h, d), lam(color)); }
  function put(mesh, x, y, z, parent) { mesh.position.set(x, y, z); (parent || scene).add(mesh); return mesh; }
  function flat(w, d, material, x, z, y) {
    var g = new THREE.PlaneGeometry(w, d);
    g.rotateX(-Math.PI / 2);
    return put(new THREE.Mesh(g, material), x, y || 0, z);
  }
  function paint(color) { return new THREE.MeshBasicMaterial({ color: color }); }

  // ---------- ground, roads, markings
  var L = W.leg, H = W.half;
  flat(700, 700, lam(0x6f9a58), 0, 0, -0.05);
  var asphalt = lam(0x3b3e43);
  flat(H * 2, L * 2, asphalt, 0, 0, 0);
  flat(L * 2, H * 2, asphalt, 0, 0, 0.004);
  var sx, sz;
  for (sx = -1; sx <= 1; sx += 2) for (sz = -1; sz <= 1; sz += 2) {
    put(box(2, 0.14, L - H, 0xb9bdc0), sx * (H + 1), 0.07, sz * (H + (L - H) / 2));
    put(box(L - H - 2, 0.14, 2, 0xb9bdc0), sx * (H + 2 + (L - H - 2) / 2), 0.07, sz * (H + 1));
  }
  var yellow = paint(0xf2c230), white = paint(0xf4f4f0);
  for (sz = -1; sz <= 1; sz += 2) flat(0.14, L - 8, yellow, 0, sz * (8 + (L - 8) / 2), 0.03);
  for (sx = -1; sx <= 1; sx += 2) flat(L - 4, 0.14, yellow, sx * (4 + (L - 4) / 2), 0, 0.03);
  flat(H, 0.45, white, W.lane, W.stopLine - 0.22, 0.03);
  flat(H, 0.45, white, -W.lane, -(W.stopLine - 0.22), 0.03);
  [6.5, 4, -6.5, -4].forEach(function (z) { flat(H * 2, 0.2, white, 0, z, 0.03); });

  // ---------- signs (drawn on canvases so they need no image files)
  function signCanvas(kind, back) {
    var cv = document.createElement('canvas'), g;
    function rr(x, y, w, h, r) {
      g.beginPath(); g.moveTo(x + r, y); g.lineTo(x + w - r, y); g.quadraticCurveTo(x + w, y, x + w, y + r);
      g.lineTo(x + w, y + h - r); g.quadraticCurveTo(x + w, y + h, x + w - r, y + h); g.lineTo(x + r, y + h);
      g.quadraticCurveTo(x, y + h, x, y + h - r); g.lineTo(x, y + r); g.quadraticCurveTo(x, y, x + r, y); g.closePath();
    }
    function text(str, size, y, color, cx) {
      g.fillStyle = color; g.font = 'bold ' + size + 'px Arial, Helvetica, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(str, cx, y);
    }
    if (kind === 'stop') {
      cv.width = cv.height = 256; g = cv.getContext('2d');
      var oct = function (r) {
        g.beginPath();
        for (var i = 0; i < 8; i++) {
          var a = (22.5 + 45 * i) * Math.PI / 180;
          g[i ? 'lineTo' : 'moveTo'](128 + r * Math.cos(a), 128 + r * Math.sin(a));
        }
        g.closePath();
      };
      oct(124); g.fillStyle = back ? '#8a9096' : '#ffffff'; g.fill();
      if (!back) { oct(110); g.fillStyle = '#c4161c'; g.fill(); text('STOP', 80, 132, '#ffffff', 128); }
    } else if (kind === 'max50') {
      cv.width = 192; cv.height = 256; g = cv.getContext('2d');
      rr(3, 3, 186, 250, 14); g.fillStyle = back ? '#8a9096' : '#ffffff'; g.fill();
      if (!back) { g.lineWidth = 6; g.strokeStyle = '#111'; g.stroke(); text('MAXIMUM', 30, 50, '#111', 96); text('50', 132, 160, '#111', 96); }
    } else {
      cv.width = 192; cv.height = 352; g = cv.getContext('2d');
      rr(3, 3, 186, 146, 14); g.fillStyle = back ? '#8a9096' : '#c8e619'; g.fill();
      if (!back) { g.lineWidth = 6; g.strokeStyle = '#111'; g.stroke(); text('SCHOOL', 36, 54, '#111', 96); text('ZONE', 36, 100, '#111', 96); }
      rr(3, 158, 186, 190, 14); g.fillStyle = back ? '#8a9096' : '#ffffff'; g.fill();
      if (!back) { g.lineWidth = 6; g.strokeStyle = '#111'; g.stroke(); text('MAXIMUM', 28, 194, '#111', 96); text('30', 112, 280, '#111', 96); }
    }
    return new THREE.CanvasTexture(cv);
  }
  function addSign(kind, w, h, x, z, faceSouth) {
    var grp = new THREE.Group();
    var pole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 2.2 + h, 8), lam(0x7d8388));
    put(pole, 0, (2.2 + h) / 2, 0, grp);
    var front = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: signCanvas(kind, false), transparent: true }));
    put(front, 0, 2.2 + h / 2, 0.06, grp);
    var rear = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: signCanvas(kind, true), transparent: true }));
    rear.rotation.y = Math.PI;
    put(rear, 0, 2.2 + h / 2, -0.06, grp);
    grp.position.set(x, 0, z);
    if (!faceSouth) grp.rotation.y = Math.PI;
    scene.add(grp);
  }
  addSign('stop', 1.1, 1.1, 5, 8.3, true);
  addSign('stop', 1.1, 1.1, -5, -8.3, false);
  addSign('max50', 0.9, 1.2, 5, 96, true);
  addSign('school', 0.9, 1.65, 5, W.schoolStart + 1.5, true);
  addSign('max50', 0.9, 1.2, 5, W.schoolEnd - 1, true);

  // ---------- pull-over marker
  var fz0 = (W.finishNear + W.finishFar) / 2;
  flat(2.6, W.finishNear - W.finishFar, new THREE.MeshBasicMaterial({ color: 0x2fbf71, transparent: true, opacity: 0.38 }), 2.2, fz0, 0.035);
  put(box(0.12, 3.2, 0.12, 0x1f8f55), 4.4, 1.6, fz0);
  put(box(0.9, 0.55, 0.06, 0x2fbf71), 4.4 + 0.5, 2.9, fz0);

  // ---------- houses, trees, school (fixed layout so every visit looks the same)
  var rnd = (function () { var a = 20261202; return function () { a = (a * 1664525 + 1013904223) >>> 0; return a / 4294967296; }; })();
  var houseColors = [0xd9cbb0, 0xc7b299, 0xb8c4c9, 0xd6d1c4, 0xa9b7a1, 0xc9a98a];
  var trunkGeo = new THREE.CylinderGeometry(0.18, 0.24, 2.4, 6), leafGeo = new THREE.SphereGeometry(1.7, 8, 6);
  var trunkMat = lam(0x6b4a2f), leafMats = [lam(0x3f7d3a), lam(0x4d8c45), lam(0x356b33)];
  function tree(x, z) {
    put(new THREE.Mesh(trunkGeo, trunkMat), x, 1.2, z);
    var s = 0.8 + rnd() * 0.6, leaf = new THREE.Mesh(leafGeo, leafMats[Math.floor(rnd() * 3)]);
    leaf.scale.set(s, s, s);
    put(leaf, x, 3.1 + s * 0.5, z);
  }
  function house(x, z, alongX) {
    var w = 8 + rnd() * 4, d = 8 + rnd() * 3, h = 3.4 + rnd() * 2.6;
    put(box(alongX ? w : d, h, alongX ? d : w, houseColors[Math.floor(rnd() * houseColors.length)]), x, h / 2, z);
    put(box((alongX ? w : d) + 0.6, 0.35, (alongX ? d : w) + 0.6, 0x5a4a42), x, h + 0.17, z);
  }
  var side, pos;
  for (side = -1; side <= 1; side += 2) {
    for (pos = 20; pos < L - 6; pos += 17) {
      [-1, 1].forEach(function (dirn) {
        var z = dirn * pos, x = dirn * pos;
        var skipSchool = side === -1 && z < -45 && z > -105;
        if (!skipSchool) house(side * (13 + rnd() * 3), z + rnd() * 3, false);
        house(x + rnd() * 3, side * (13 + rnd() * 3), true);
        tree(side * 7.2, z + 8); tree(x + 8, side * 7.2);
      });
    }
  }
  put(box(22, 7, 46, 0xa8573a), -24, 3.5, -75);
  put(box(22.6, 0.5, 46.6, 0x4a3b36), -24, 7.25, -75);
  put(box(0.1, 9, 0.1, 0xd0d4d6), -9.5, 4.5, -52);
  put(box(1.6, 0.9, 0.05, 0xc4161c), -8.7, 8.4, -52);

  // ---------- cars and pedestrian
  var aiColors = [0x2f6db5, 0xb23a3a, 0x3a8f6b, 0xd9a520, 0x6a5acd, 0x8c8f94];
  function makeCar(color) {
    var grp = new THREE.Group();
    put(box(W.carWid, 0.55, W.carLen, color), 0, 0.52, 0, grp);
    var cab = put(box(1.6, 0.52, 2.3, 0x20262e), 0, 1.04, 0.3, grp);
    [[-0.86, 1.4], [0.86, 1.4], [-0.86, -1.4], [0.86, -1.4]].forEach(function (w) { put(box(0.24, 0.62, 0.62, 0x15171a), w[0], 0.31, w[1], grp); });
    put(box(1.5, 0.14, 0.06, 0xfff6cf), 0, 0.6, -W.carLen / 2, grp);
    put(box(1.5, 0.14, 0.06, 0xb01818), 0, 0.6, W.carLen / 2, grp);
    grp.userData.cab = cab;
    scene.add(grp);
    return grp;
  }
  var playerMesh = makeCar(0xe9e4d4);
  var pedMesh = new THREE.Group();
  put(new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 1.15, 8), lam(0xe0622a)), 0, 0.78, 0, pedMesh);
  put(new THREE.Mesh(new THREE.SphereGeometry(0.17, 8, 6), lam(0xd8b08c)), 0, 1.55, 0, pedMesh);
  pedMesh.visible = false;
  scene.add(pedMesh);
  var aiMeshes = {};

  // ---------- state, input
  var sim = Sim.create(1);
  var keys = {};
  var chase = false, lookYaw = 0, seenEvents = 0;
  var touchUI = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

  function readInput() {
    var steer = (keys.KeyD || keys.ArrowRight ? 1 : 0) - (keys.KeyA || keys.ArrowLeft ? 1 : 0);
    return {
      throttle: keys.KeyW || keys.ArrowUp ? 1 : 0,
      brake: keys.KeyS || keys.ArrowDown || keys.Space ? 1 : 0,
      steer: steer,
      lookL: !!keys.KeyQ,
      lookR: !!keys.KeyE
    };
  }
  function action(code) {
    if (code === 'KeyZ') Sim.setSignal(sim, -1);
    else if (code === 'KeyC') Sim.setSignal(sim, 1);
    else if (code === 'KeyX') Sim.toggleGear(sim);
    else if (code === 'KeyV') chase = !chase;
    else if (code === 'KeyR' && sim.phase !== 'ready') begin();
  }
  var held = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'];
  window.addEventListener('keydown', function (e) {
    if (e.target && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) return;
    if (held.indexOf(e.code) >= 0) {
      if (sim.phase === 'driving') e.preventDefault();
      keys[e.code] = true;
    } else if (!e.repeat) action(e.code);
  });
  window.addEventListener('keyup', function (e) { keys[e.code] = false; });
  window.addEventListener('blur', function () { keys = {}; });

  Array.prototype.forEach.call(document.querySelectorAll('#touch button'), function (btn) {
    var code = btn.getAttribute('data-key'), isHold = held.indexOf(code) >= 0;
    btn.addEventListener('pointerdown', function (e) {
      e.preventDefault();
      if (isHold) { keys[code] = true; btn.classList.add('down'); } else action(code);
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(function (type) {
      btn.addEventListener(type, function () { if (isHold) { keys[code] = false; btn.classList.remove('down'); } });
    });
    btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  });

  // ---------- screens
  function begin() {
    Object.keys(aiMeshes).forEach(function (id) { scene.remove(aiMeshes[id]); });
    aiMeshes = {};
    keys = {};
    sim = Sim.create((Date.now() % 100000) + 1);
    Sim.start(sim);
    seenEvents = 0; lookYaw = 0;
    $('toasts').textContent = '';
    $('startCard').hidden = true;
    $('report').hidden = true;
    $('hud').hidden = false;
    $('touch').hidden = !touchUI;
    try { canvas.focus(); } catch (err) { /* focus is a convenience only */ }
  }
  $('startBtn').addEventListener('click', begin);
  $('againBtn').addEventListener('click', begin);
  $('endBtn').addEventListener('click', function () { Sim.end(sim, 'ended'); });

  function el(tag, cls, txt) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (txt != null) n.textContent = txt;
    return n;
  }
  function showReport() {
    $('hud').hidden = true;
    $('touch').hidden = true;
    var verdict = $('verdict'), sub = $('verdictSub');
    if (sim.passed) { verdict.textContent = 'Pass'; verdict.className = 'verdict pass'; sub.textContent = 'Route completed within the demerit limit.'; }
    else if (sim.autoFail) { verdict.textContent = 'Fail'; verdict.className = 'verdict fail'; sub.textContent = 'Automatic fail: ' + sim.autoFail + '.'; }
    else if (sim.outcome === 'finished') { verdict.textContent = 'Fail'; verdict.className = 'verdict fail'; sub.textContent = 'Route completed, but over the demerit limit.'; }
    else if (sim.outcome === 'offroute') { verdict.textContent = 'Incomplete'; verdict.className = 'verdict open'; sub.textContent = 'You left the route. The examiner asked you to drive straight through the intersection.'; }
    else { verdict.textContent = 'Incomplete'; verdict.className = 'verdict open'; sub.textContent = 'The test ended before the pull-over point.'; }
    $('total').textContent = sim.points;
    $('limitNote').textContent = 'of ' + Sim.PASS_MAX + ' allowed';
    var mins = Math.floor(sim.t / 60), secs = Math.floor(sim.t % 60);
    $('duration').textContent = mins + ':' + (secs < 10 ? '0' : '') + secs;
    var body = $('sheet');
    body.textContent = '';
    if (!sim.events.length) {
      var row = el('tr'); var cell = el('td', 'clean', 'No errors recorded.'); cell.colSpan = 3; row.appendChild(cell); body.appendChild(row);
    }
    sim.events.forEach(function (ev) {
      var tr = el('tr', ev.auto ? 'auto' : '');
      tr.appendChild(el('td', 'place', ev.where));
      tr.appendChild(el('td', '', ev.label));
      tr.appendChild(el('td', 'num', ev.auto ? 'Fail' : '+' + ev.pts));
      body.appendChild(tr);
    });
    $('report').hidden = false;
    try { $('againBtn').focus(); } catch (err) { /* ignore */ }
  }

  function toast(ev) {
    var t = el('div', 'toast' + (ev.auto ? ' auto' : ''));
    t.appendChild(el('span', '', ev.label));
    t.appendChild(el('strong', '', ev.auto ? 'Fail' : '+' + ev.pts));
    $('toasts').appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, 4200);
  }

  // ---------- per-frame sync
  function resize() {
    var w = stage.clientWidth || 800, h = stage.clientHeight || 500;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize);
  if (window.ResizeObserver) new ResizeObserver(resize).observe(stage);
  resize();

  function sync(dt) {
    var c = sim.car;
    playerMesh.position.set(c.x, 0, c.z);
    playerMesh.rotation.y = -c.h;
    playerMesh.userData.cab.visible = chase;

    var live = {};
    sim.ai.forEach(function (o) {
      var m = aiMeshes[o.id];
      if (!m) { m = aiMeshes[o.id] = makeCar(aiColors[o.hue % aiColors.length]); m.rotation.y = -o.dir * Math.PI / 2; }
      m.position.set(o.x, 0, o.z);
      live[o.id] = true;
    });
    Object.keys(aiMeshes).forEach(function (id) { if (!live[id]) { scene.remove(aiMeshes[id]); delete aiMeshes[id]; } });

    if (sim.ped) {
      pedMesh.visible = true;
      pedMesh.position.set(sim.ped.x, sim.ped.moving ? Math.abs(Math.sin(sim.t * 9)) * 0.05 : 0, sim.ped.z);
    } else pedMesh.visible = false;

    var fX = Math.sin(c.h), fZ = -Math.cos(c.h), rX = Math.cos(c.h), rZ = Math.sin(c.h);
    var target = sim.phase === 'driving' ? -sim.look * 1.95 : 0;
    lookYaw += (target - lookYaw) * Math.min(1, dt * 10);
    if (chase) {
      camera.position.set(c.x - fX * 8.5, 3.8, c.z - fZ * 8.5);
      camera.rotation.set(-0.2, -c.h + lookYaw * 0.5, 0);
    } else {
      camera.position.set(c.x - rX * 0.38 + fX * -0.15, 1.2, c.z - rZ * 0.38 + fZ * -0.15);
      camera.rotation.set(-0.05, -c.h + lookYaw, 0);
    }
  }

  var blink = 0;
  function hud(dt) {
    if (sim.phase !== 'driving') return;
    $('kmh').textContent = Math.round(Math.abs(sim.car.v) * 3.6);
    $('lim').textContent = sim.limit;
    $('cluster').classList.toggle('over', Math.abs(sim.car.v) * 3.6 > sim.limit + 3);
    $('gear').textContent = sim.car.gear === 1 ? 'D' : 'R';
    $('pts').textContent = sim.points;
    $('tally').classList.toggle('overLimit', sim.points > Sim.PASS_MAX);
    $('hint').textContent = Sim.hint(sim);
    blink = (blink + dt) % 0.8;
    var on = blink < 0.4;
    $('sigL').classList.toggle('on', sim.signal === -1 && on);
    $('sigR').classList.toggle('on', sim.signal === 1 && on);
    var tag = $('lookTag');
    tag.hidden = sim.look === 0;
    if (sim.look !== 0) tag.textContent = sim.look < 0 ? 'Checking left shoulder' : 'Checking right shoulder';
  }

  var STEP = 1 / 60, acc = 0, last = performance.now();
  function frame(now) {
    var dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (sim.phase === 'driving') {
      acc += dt;
      var n = 0;
      while (acc >= STEP && n < 6) { Sim.step(sim, readInput(), STEP); acc -= STEP; n++; }
      if (n === 6) acc = 0;
      while (seenEvents < sim.events.length) toast(sim.events[seenEvents++]);
      if (sim.phase === 'done') showReport();
    }
    sync(dt);
    hud(dt);
    renderer.render(scene, camera);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
