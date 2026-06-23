import * as THREE from 'three';

const gsap = window.gsap;

// ── CONSTANTS ─────────────────────────────────────────────────────────────────
const MAX_SPEED   = 28;   // m/s  ≈ 100 km/h
const ACCEL       = 15;
const BRAKE_FORCE = 24;
const FRICTION    = 0.975;
const ROAD_WIDTH  = 11;
const TRACK_SEGS  = 200;

// ── RENDERER ──────────────────────────────────────────────────────────────────
const canvas = document.getElementById('canvas');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

// ── SCENE ─────────────────────────────────────────────────────────────────────
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x7ab8e8);
scene.fog = new THREE.Fog(0xadd0ef, 110, 250);

// ── CAMERA ────────────────────────────────────────────────────────────────────
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 300);

// ── LIGHTING ──────────────────────────────────────────────────────────────────
scene.add(new THREE.AmbientLight(0xfff0e0, 0.72));

const sun = new THREE.DirectionalLight(0xffe8b0, 1.6);
sun.position.set(80, 200, 40);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 1;
sun.shadow.camera.far  = 500;
sun.shadow.camera.left = sun.shadow.camera.bottom = -170;
sun.shadow.camera.right = sun.shadow.camera.top   =  170;
sun.shadow.bias = -0.001;
scene.add(sun);

const skyFill = new THREE.DirectionalLight(0x88aaff, 0.28);
skyFill.position.set(-60, 80, -80);
scene.add(skyFill);

// ── TRACK DEFINITION ─────────────────────────────────────────────────────────
const trackPoints = [
  [0, 5], [32, -8], [62, -38], [74, -80], [58, -122],
  [22, -148], [-18, -153], [-56, -133], [-74, -92],
  [-65, -50], [-34, -13],
].map(([x, z]) => new THREE.Vector3(x, 0, z));

const trackCurve = new THREE.CatmullRomCurve3(trackPoints, true, 'catmullrom', 0.5);

const roadPts = [], roadTans = [];
for (let i = 0; i <= TRACK_SEGS; i++) {
  const t = i / TRACK_SEGS;
  roadPts.push(trackCurve.getPoint(t));
  roadTans.push(trackCurve.getTangent(t));
}

function closestRoad(pos) {
  let best = Infinity, idx = 0;
  for (let i = 0; i < roadPts.length; i++) {
    const dx = pos.x - roadPts[i].x, dz = pos.z - roadPts[i].z;
    const d2 = dx * dx + dz * dz;
    if (d2 < best) { best = d2; idx = i; }
  }
  return { dist: Math.sqrt(best), pt: roadPts[idx], tan: roadTans[idx] };
}

function nearRoad(x, z, margin) {
  const m2 = margin * margin;
  for (const p of roadPts) {
    const dx = x - p.x, dz = z - p.z;
    if (dx * dx + dz * dz < m2) return true;
  }
  return false;
}

// ── TERRAIN ───────────────────────────────────────────────────────────────────
function terrainH(x, z) {
  return Math.max(0,
    Math.sin(x * 0.025 + 0.8) * Math.cos(z * 0.02  + 0.3) * 28 +
    Math.sin(x * 0.06  - 1.2) * Math.sin(z * 0.05  + 0.7) * 16 +
    Math.cos(x * 0.012 + 1.5) * Math.sin(z * 0.018 - 0.9) * 38 +
    Math.sin((x + z) * 0.03) * 10
  );
}

const tGeo = new THREE.PlaneGeometry(340, 340, 92, 92);
tGeo.rotateX(-Math.PI / 2);
const tPos = tGeo.attributes.position;
for (let i = 0; i < tPos.count; i++) {
  const x = tPos.getX(i), z = tPos.getZ(i);
  tPos.setY(i, nearRoad(x, z, 16) ? 0 : terrainH(x, z));
}
tGeo.computeVertexNormals();

const vCol = new Float32Array(tPos.count * 3);
for (let i = 0; i < tPos.count; i++) {
  const h = tPos.getY(i);
  let r, g, b;
  if      (h < 1)  { r = 0.33; g = 0.60; b = 0.22; }
  else if (h < 18) { r = 0.36 + h*0.01; g = 0.55 - h*0.012; b = 0.20; }
  else if (h < 30) { r = 0.50; g = 0.44; b = 0.36; }
  else             { r = 0.92; g = 0.94; b = 0.97; }
  vCol[i*3]=r; vCol[i*3+1]=g; vCol[i*3+2]=b;
}
tGeo.setAttribute('color', new THREE.BufferAttribute(vCol, 3));
const terrainMesh = new THREE.Mesh(tGeo, new THREE.MeshLambertMaterial({ vertexColors: true }));
terrainMesh.receiveShadow = true;
scene.add(terrainMesh);

// ── ROAD SURFACE ──────────────────────────────────────────────────────────────
{
  const verts = [], uvs = [], idx = [];
  for (let i = 0; i <= TRACK_SEGS; i++) {
    const p = roadPts[i], t = roadTans[i];
    const perp = new THREE.Vector3(-t.z, 0, t.x).normalize();
    const L = p.clone().addScaledVector(perp, -ROAD_WIDTH / 2);
    const R = p.clone().addScaledVector(perp,  ROAD_WIDTH / 2);
    L.y = R.y = 0.04;
    verts.push(L.x, L.y, L.z, R.x, R.y, R.z);
    uvs.push(0, i / TRACK_SEGS, 1, i / TRACK_SEGS);
  }
  for (let i = 0; i < TRACK_SEGS; i++) {
    const a = i*2, b = i*2+1, c = i*2+2, d = i*2+3;
    idx.push(a, b, c, b, d, c);
  }
  const rGeo = new THREE.BufferGeometry();
  rGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts), 3));
  rGeo.setAttribute('uv',       new THREE.BufferAttribute(new Float32Array(uvs), 2));
  rGeo.setIndex(idx);
  rGeo.computeVertexNormals();
  const roadMesh = new THREE.Mesh(rGeo, new THREE.MeshLambertMaterial({ color: 0x282828 }));
  roadMesh.receiveShadow = true;
  scene.add(roadMesh);
}

// White edge lines
function edgeLine(offset, color) {
  const pts = [];
  for (let i = 0; i <= TRACK_SEGS; i++) {
    const perp = new THREE.Vector3(-roadTans[i].z, 0, roadTans[i].x).normalize();
    const p = roadPts[i].clone().addScaledVector(perp, offset);
    p.y = 0.07;
    pts.push(p);
  }
  scene.add(new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color })
  ));
}
edgeLine(-(ROAD_WIDTH / 2 - 0.4), 0xffffff);
edgeLine( (ROAD_WIDTH / 2 - 0.4), 0xffffff);

// Yellow center dash
{
  const pts = roadPts.map(p => { const q = p.clone(); q.y = 0.06; return q; });
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineDashedMaterial({ color: 0xffee00, dashSize: 2.2, gapSize: 2.8 })
  );
  line.computeLineDistances();
  scene.add(line);
}

// ── START / FINISH GATE ───────────────────────────────────────────────────────
{
  const sfPt  = roadPts[0].clone();
  const sfTan = roadTans[0];
  const ang   = Math.atan2(sfTan.x, sfTan.z);
  const g     = new THREE.Group();
  const wMat  = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const rMat  = new THREE.MeshLambertMaterial({ color: 0xe52200 });

  const pL = new THREE.Mesh(new THREE.BoxGeometry(0.4, 5.5, 0.4), wMat);
  pL.position.set(-7, 2.75, 0);
  g.add(pL);
  const pR = new THREE.Mesh(new THREE.BoxGeometry(0.4, 5.5, 0.4), wMat);
  pR.position.set( 7, 2.75, 0);
  g.add(pR);
  const beam = new THREE.Mesh(new THREE.BoxGeometry(14.4, 0.55, 0.4), rMat);
  beam.position.set(0, 5.5, 0);
  g.add(beam);

  // Checkered ground strip
  for (let c = 0; c < 6; c++) {
    const sq = new THREE.Mesh(
      new THREE.BoxGeometry(ROAD_WIDTH / 6, 0.06, 1.0),
      new THREE.MeshLambertMaterial({ color: c % 2 === 0 ? 0xffffff : 0x111111 })
    );
    sq.position.set((c - 2.5) * ROAD_WIDTH / 6, 0.05, 0);
    g.add(sq);
  }

  g.position.copy(sfPt);
  g.position.y = 0;
  g.rotation.y = ang;
  scene.add(g);
}

// ── TREES ─────────────────────────────────────────────────────────────────────
function makeTree(x, z) {
  const h = terrainH(x, z);
  if (h < 1) return;
  const sz = 2.5 + Math.abs(Math.sin(x * 0.4 + z * 0.3)) * 2.2;
  const g = new THREE.Group();

  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.20, sz * 0.35, 6),
    new THREE.MeshLambertMaterial({ color: 0x4a2e14 })
  );
  trunk.position.y = sz * 0.175;
  trunk.castShadow = true;
  g.add(trunk);

  const greens = [0x1e5c22, 0x195220, 0x174a1c];
  [[sz*0.55, sz*0.5, 0.48], [sz*0.72, sz*0.37, 0.4], [sz*0.86, sz*0.25, 0.32]].forEach(([cy, cr, sc]) => {
    const cone = new THREE.Mesh(
      new THREE.ConeGeometry(cr, sz * sc, 7),
      new THREE.MeshLambertMaterial({ color: greens[Math.floor(Math.abs(Math.sin(x+z)*3)) % 3] })
    );
    cone.position.y = cy;
    cone.castShadow = true;
    g.add(cone);
  });

  if (h > 24) { // snow cap
    const snow = new THREE.Mesh(
      new THREE.ConeGeometry(sz * 0.14, sz * 0.18, 7),
      new THREE.MeshLambertMaterial({ color: 0xeef2ff })
    );
    snow.position.y = sz * 1.08;
    g.add(snow);
  }

  g.position.set(x, h, z);
  scene.add(g);
}

// Rocks
function makeRock(x, z, s) {
  const h = terrainH(x, z);
  if (h < 2) return;
  const rock = new THREE.Mesh(
    new THREE.DodecahedronGeometry(s, 0),
    new THREE.MeshLambertMaterial({ color: 0x666655 })
  );
  rock.rotation.set(s, s * 1.7, s * 0.9);
  rock.position.set(x, h - s * 0.3, z);
  rock.castShadow = true;
  scene.add(rock);
}

// Seeded pseudo-random so trees are deterministic
let seed = 54321;
function rnd() { seed = (seed * 1664525 + 1013904223) & 0xffffffff; return (seed >>> 0) / 0xffffffff; }

for (let i = 0; i < 130; i++) {
  const x = (rnd() - 0.5) * 300, z = (rnd() - 0.5) * 300;
  if (!nearRoad(x, z, 17)) makeTree(x, z);
}
for (let i = 0; i < 50; i++) {
  const x = (rnd() - 0.5) * 300, z = (rnd() - 0.5) * 300;
  const s = 0.6 + rnd() * 2.5;
  if (!nearRoad(x, z, 18)) makeRock(x, z, s);
}

// ── CAR MODEL ─────────────────────────────────────────────────────────────────
function buildCar() {
  const car = new THREE.Group();
  const bMat  = new THREE.MeshLambertMaterial({ color: 0xcc1111 });
  const dkMat = new THREE.MeshLambertMaterial({ color: 0x1a1a1a });
  const glMat = new THREE.MeshLambertMaterial({ color: 0x99bbdd, transparent: true, opacity: 0.65 });
  const tyMat = new THREE.MeshLambertMaterial({ color: 0x111111 });
  const riMat = new THREE.MeshLambertMaterial({ color: 0xaaaaaa });
  const hLMat = new THREE.MeshBasicMaterial({ color: 0xffffcc });
  const tLMat = new THREE.MeshBasicMaterial({ color: 0xff2200 });

  function box(w, h, d, mat, px, py, pz) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(px, py, pz);
    m.castShadow = true;
    car.add(m);
    return m;
  }

  // Body
  box(1.92, 0.44, 4.0,  bMat,  0, 0.44,  0);    // lower body
  box(1.58, 0.54, 2.0,  bMat,  0, 0.92, -0.18); // cabin
  // Hood bump
  box(0.58, 0.10, 0.85, bMat,  0, 0.70,  1.20);
  // Front diffuser
  box(1.82, 0.07, 0.38, dkMat, 0, 0.23,  1.95);
  // Grille
  box(1.12, 0.28, 0.06, dkMat, 0, 0.42,  2.03);
  // Spoiler blade
  box(2.12, 0.07, 0.46, dkMat, 0, 1.36, -1.86);
  const spL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.38, 0.46), dkMat);
  spL.position.set(-1.02, 1.13, -1.86); car.add(spL);
  const spR = spL.clone(); spR.position.x = 1.02; car.add(spR);

  // Windshield
  const ws = new THREE.Mesh(new THREE.BoxGeometry(1.47, 0.43, 0.08), glMat);
  ws.position.set(0, 1.06, 0.73); ws.rotation.x = -0.44; car.add(ws);
  // Rear window
  const rw = new THREE.Mesh(new THREE.BoxGeometry(1.47, 0.38, 0.08), glMat);
  rw.position.set(0, 1.06, -1.14); rw.rotation.x = 0.44; car.add(rw);

  // Mirrors
  [-1.05, 1.05].forEach(x => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.13, 0.24), dkMat);
    m.position.set(x, 0.88, 0.62); car.add(m);
  });

  // Head/tail lights
  [[-0.68, 0.56, 2.02], [0.68, 0.56, 2.02]].forEach(([x, y, z]) => {
    const hl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.18, 0.06), hLMat);
    hl.position.set(x, y, z); car.add(hl);
  });
  [[-0.68, 0.56, -2.02], [0.68, 0.56, -2.02]].forEach(([x, y, z]) => {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.18, 0.06), tLMat);
    tl.position.set(x, y, z); car.add(tl);
  });

  // Wheels
  const wheels = [];
  [[-1.06, 0, 1.36, true], [1.06, 0, 1.36, true], [-1.06, 0, -1.36, false], [1.06, 0, -1.36, false]]
    .forEach(([wx, wy, wz, front]) => {
      const wg = new THREE.Group();
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.28, 16), tyMat);
      tire.rotation.z = Math.PI / 2; tire.castShadow = true; wg.add(tire);
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.20, 0.20, 0.30, 5), riMat);
      rim.rotation.z = Math.PI / 2; wg.add(rim);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.32, 6), dkMat);
      hub.rotation.z = Math.PI / 2; wg.add(hub);
      wg.position.set(wx, 0.38, wz);
      wg.userData.front = front;
      car.add(wg);
      wheels.push(wg);
    });

  return { car, wheels };
}

const { car: carGroup, wheels } = buildCar();
scene.add(carGroup);

// ── POSITION CAR AT START ─────────────────────────────────────────────────────
const startPt  = roadPts[0].clone();
const startTan = roadTans[0];
const startHeading = Math.atan2(startTan.x, startTan.z);
carGroup.position.set(startPt.x, 0.38, startPt.z);
carGroup.rotation.y = startHeading;

// Initial camera behind car
camera.position.set(
  startPt.x - Math.sin(startHeading) * 12,
  startPt.y + 5,
  startPt.z - Math.cos(startHeading) * 12
);
camera.lookAt(startPt.x, 1, startPt.z);

// ── PHYSICS STATE ─────────────────────────────────────────────────────────────
const ph = {
  heading:     startHeading,
  speed:       0,
  wheelRot:    0,
  atStart:     false,
  lapStart:    null,
  lapTime:     0,
  bestLap:     Infinity,
  lap:         1,
  lastCollide: 0,
  offRoad:     false,
};

// ── CONTROLS ──────────────────────────────────────────────────────────────────
const keys = {};
window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', e => { keys[e.code] = false; });

// ── AUDIO ─────────────────────────────────────────────────────────────────────
let actx, engOsc1, engOsc2, engGain, audioOn = false;

function startAudio() {
  if (actx) return;
  actx = new (window.AudioContext || window.webkitAudioContext)();

  engGain = actx.createGain();
  engGain.gain.value = 0.06;

  const lpf = actx.createBiquadFilter();
  lpf.type = 'lowpass';
  lpf.frequency.value = 800;
  lpf.connect(engGain);
  engGain.connect(actx.destination);

  engOsc1 = actx.createOscillator();
  engOsc1.type = 'sawtooth';
  engOsc1.frequency.value = 65;
  engOsc1.connect(lpf);
  engOsc1.start();

  engOsc2 = actx.createOscillator();
  engOsc2.type = 'square';
  engOsc2.frequency.value = 130;
  engOsc2.connect(lpf);
  engOsc2.start();

  audioOn = true;
}

function updateEngine(speed, acc) {
  if (!audioOn) return;
  const t   = actx.currentTime;
  const f   = 55 + Math.abs(speed) * 5.8;
  const vol = 0.04 + (Math.abs(speed) / MAX_SPEED) * 0.10 + (acc ? 0.04 : 0);
  engOsc1.frequency.setTargetAtTime(f,         t, 0.09);
  engOsc2.frequency.setTargetAtTime(f * 2.08,  t, 0.09);
  engGain.gain.setTargetAtTime(vol,             t, 0.09);
}

function playNoise(dur, gain, maxF = 500) {
  if (!actx) return;
  const len = Math.floor(actx.sampleRate * dur);
  const buf = actx.createBuffer(1, len, actx.sampleRate);
  const d   = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.3);
  const src = actx.createBufferSource();
  src.buffer = buf;
  const lpf = actx.createBiquadFilter(); lpf.type = 'lowpass'; lpf.frequency.value = maxF;
  const g = actx.createGain(); g.gain.value = gain;
  src.connect(lpf); lpf.connect(g); g.connect(actx.destination);
  src.start();
}

// ── HUD REFS ──────────────────────────────────────────────────────────────────
const speedEl   = document.getElementById('speed');
const vbarEl    = document.getElementById('vbar');
const lapTimeEl = document.getElementById('lap-time');
const bestLapEl = document.getElementById('best-lap');
const lapCountEl= document.getElementById('lap-count');
const offRoadEl = document.getElementById('offroad');

// ── GAME STATE ────────────────────────────────────────────────────────────────
let gameOn = false;

document.getElementById('start-btn').addEventListener('click', () => {
  startAudio();
  document.getElementById('overlay').style.display = 'none';
  gameOn = true;
  ph.lapStart = performance.now();
});

// ── UPDATE ────────────────────────────────────────────────────────────────────
function update(dt) {
  if (!gameOn) return;

  const acc = keys['ArrowUp']    || keys['KeyW'];
  const brk = keys['ArrowDown']  || keys['KeyS'];
  const lft = keys['ArrowLeft']  || keys['KeyA'];
  const rgt = keys['ArrowRight'] || keys['KeyD'];

  // ── speed ──
  if (acc) ph.speed = Math.min(ph.speed + ACCEL * dt, MAX_SPEED);
  else if (brk) ph.speed = Math.max(ph.speed - BRAKE_FORCE * dt, -MAX_SPEED * 0.35);
  ph.speed *= Math.pow(FRICTION, dt * 60);
  if (Math.abs(ph.speed) < 0.04) ph.speed = 0;

  // ── steer ──
  const grip = Math.min(Math.abs(ph.speed) / 7, 1) * Math.sign(ph.speed);
  if (lft) ph.heading += 0.044 * grip * dt * 60;
  if (rgt) ph.heading -= 0.044 * grip * dt * 60;

  // ── move ──
  const sinH = Math.sin(ph.heading), cosH = Math.cos(ph.heading);
  carGroup.position.x += sinH * ph.speed * dt;
  carGroup.position.z += cosH * ph.speed * dt;
  carGroup.rotation.y = ph.heading;

  // ── road boundary ──
  const ri = closestRoad(carGroup.position);
  ph.offRoad = ri.dist > ROAD_WIDTH / 2 + 1.2;

  if (ph.offRoad) {
    // Push back
    const perp = new THREE.Vector3(-ri.tan.z, 0, ri.tan.x).normalize();
    const offset = new THREE.Vector3(
      carGroup.position.x - ri.pt.x, 0, carGroup.position.z - ri.pt.z
    );
    const perpDist = offset.dot(perp);
    const over = Math.abs(perpDist) - (ROAD_WIDTH / 2 + 0.8);
    if (over > 0) {
      carGroup.position.x -= perp.x * over * Math.sign(perpDist);
      carGroup.position.z -= perp.z * over * Math.sign(perpDist);
      ph.speed *= 0.60;
      const now = performance.now();
      if (Math.abs(ph.speed) > 6 && now - ph.lastCollide > 700) {
        playNoise(0.45, 0.55, 320);
        ph.lastCollide = now;
      }
    }
    // Off-road friction if still off road
    ph.speed *= 0.97;
  }

  // ── Y position ──
  carGroup.position.y = ri.dist < ROAD_WIDTH / 2 + 2
    ? 0.38
    : terrainH(carGroup.position.x, carGroup.position.z) + 0.38;

  // ── body tilt ──
  carGroup.rotation.x = THREE.MathUtils.lerp(carGroup.rotation.x,
    acc ? -0.032 : brk ? 0.045 : 0, 0.12);
  carGroup.rotation.z = THREE.MathUtils.lerp(carGroup.rotation.z,
    (lft ? 0.045 : rgt ? -0.045 : 0) * Math.min(Math.abs(ph.speed) / 8, 1), 0.12);

  // ── wheels ──
  ph.wheelRot += ph.speed * dt * 0.88;
  wheels.forEach(wg => {
    wg.children[0].rotation.x = ph.wheelRot;
    wg.children[1].rotation.x = ph.wheelRot;
    if (wg.userData.front) wg.rotation.y = lft ? 0.30 : rgt ? -0.30 : 0;
  });

  // ── audio ──
  updateEngine(ph.speed, acc);
  if ((lft || rgt) && Math.abs(ph.speed) > 13) {
    if (Math.random() < 0.015) playNoise(0.2, 0.12, 900);
  }

  // ── HUD ──
  const kmh = Math.round(Math.abs(ph.speed) * 3.6);
  speedEl.textContent = kmh;
  vbarEl.style.height = (Math.abs(ph.speed) / MAX_SPEED * 100) + '%';
  offRoadEl.style.opacity = ph.offRoad ? '1' : '0';

  ph.lapTime = (performance.now() - ph.lapStart) / 1000;
  lapTimeEl.textContent = fmtT(ph.lapTime);

  // ── lap detection ──
  const dx = carGroup.position.x - roadPts[0].x;
  const dz = carGroup.position.z - roadPts[0].z;
  const distSF = Math.sqrt(dx * dx + dz * dz);

  if (distSF < 5 && !ph.atStart && ph.lapTime > 8) {
    ph.atStart = true;
    ph.lap++;
    lapCountEl.textContent = ph.lap;

    const isNew = ph.lapTime < ph.bestLap;
    if (isNew) {
      ph.bestLap = ph.lapTime;
      bestLapEl.textContent = fmtT(ph.bestLap);
      gsap.fromTo(bestLapEl, { scale: 1.5, color: '#00ff88' }, { scale: 1, color: '#ffd700', duration: 0.8 });
    }

    gsap.fromTo(lapCountEl, { scale: 1.8 }, { scale: 1, duration: 0.5, ease: 'back.out(2)' });
    ph.lapStart = performance.now();
  }
  if (distSF > 9) ph.atStart = false;
}

function fmtT(s) {
  const m = Math.floor(s / 60);
  return `${m}:${(s % 60).toFixed(2).padStart(5, '0')}`;
}

// ── CAMERA ────────────────────────────────────────────────────────────────────
function updateCam() {
  const sinH = Math.sin(ph.heading), cosH = Math.cos(ph.heading);
  const dist  = 10 + Math.abs(ph.speed) * 0.14;
  const height = 3.6 + Math.abs(ph.speed) * 0.04;

  const target = new THREE.Vector3(
    carGroup.position.x - sinH * dist,
    carGroup.position.y + height,
    carGroup.position.z - cosH * dist
  );
  camera.position.lerp(target, 0.09);

  const lookAt = new THREE.Vector3(
    carGroup.position.x + sinH * 9,
    carGroup.position.y + 0.7,
    carGroup.position.z + cosH * 9
  );
  camera.lookAt(lookAt);
}

// ── RESIZE ────────────────────────────────────────────────────────────────────
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ── LOOP ──────────────────────────────────────────────────────────────────────
let prev = performance.now();
function loop() {
  requestAnimationFrame(loop);
  const now = performance.now();
  const dt  = Math.min((now - prev) / 1000, 0.05);
  prev = now;
  update(dt);
  updateCam();
  renderer.render(scene, camera);
}
loop();
