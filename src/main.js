import * as THREE from 'three';

const gsap = window.gsap;

// ── CONSTANTS ─────────────────────────────────────────────────────────────────
const MAX_SPEED   = 28;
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
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

// ── SCENE ─────────────────────────────────────────────────────────────────────
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x5588cc);
scene.fog = new THREE.FogExp2(0x8ab4e0, 0.0028);

// ── CAMERA ────────────────────────────────────────────────────────────────────
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 600);

// ── LIGHTING ──────────────────────────────────────────────────────────────────
// Hemisphere: sky blue top, warm green-brown ground
const hemi = new THREE.HemisphereLight(0x88bbff, 0x556633, 0.9);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xffd080, 2.2);
sun.position.set(100, 250, 60);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 1;
sun.shadow.camera.far  = 600;
sun.shadow.camera.left = sun.shadow.camera.bottom = -200;
sun.shadow.camera.right = sun.shadow.camera.top   =  200;
sun.shadow.bias = -0.001;
scene.add(sun);

// Soft fill from opposite side
const fill = new THREE.DirectionalLight(0xaaccff, 0.4);
fill.position.set(-80, 60, -100);
scene.add(fill);

// ── TRACK ─────────────────────────────────────────────────────────────────────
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
    const d2 = dx*dx + dz*dz;
    if (d2 < best) { best = d2; idx = i; }
  }
  return { dist: Math.sqrt(best), pt: roadPts[idx], tan: roadTans[idx] };
}

function nearRoad(x, z, margin) {
  const m2 = margin * margin;
  for (const p of roadPts) {
    const dx = x-p.x, dz = z-p.z;
    if (dx*dx+dz*dz < m2) return true;
  }
  return false;
}

// ── TERRAIN ───────────────────────────────────────────────────────────────────
// Controlled mountain placement using distance-based peaks
const PEAKS = [
  [112, -72, 58], [-112, -72, 52], [18, -185, 48],
  [65, 32, 42],   [-65, 32, 40],   [85, -138, 36],
  [-85, -138, 38],[130, -130, 45], [-130, -130, 42],
];

function terrainH(x, z) {
  // Smooth rolling base
  let h = Math.sin(x*0.018+0.7) * Math.cos(z*0.015+0.4) * 18
        + Math.cos(x*0.011+1.8) * Math.sin(z*0.010-0.8) * 24;

  // Sharp mountain peaks at defined locations
  for (const [px, pz, maxH] of PEAKS) {
    const d = Math.sqrt((x-px)**2 + (z-pz)**2);
    h += Math.max(0, maxH - d * 0.72);
  }

  // Ridge detail
  h += Math.abs(Math.sin(x*0.05 + z*0.04 + 1.2)) * 12;
  h += Math.sin(x*0.07 - z*0.06) * 5;

  return Math.max(0, h);
}

// Terrain mesh
const tGeo = new THREE.PlaneGeometry(360, 360, 100, 100);
tGeo.rotateX(-Math.PI / 2);
const tPos = tGeo.attributes.position;
for (let i = 0; i < tPos.count; i++) {
  const x = tPos.getX(i), z = tPos.getZ(i);
  tPos.setY(i, nearRoad(x, z, 16) ? 0 : terrainH(x, z));
}
tGeo.computeVertexNormals();

// Terrain vertex colors with snow transition
const vCol = new Float32Array(tPos.count * 3);
for (let i = 0; i < tPos.count; i++) {
  const h = tPos.getY(i);
  let r, g, b;
  if      (h < 1)  { r=0.30; g=0.56; b=0.20; }
  else if (h < 10) { r=0.34; g=0.52; b=0.20; }
  else if (h < 22) { r=0.40; g=0.47; b=0.22; }
  else if (h < 38) { r=0.52; g=0.46; b=0.38; }
  else if (h < 52) { r=0.68; g=0.64; b=0.58; }
  else             { r=0.93; g=0.95; b=0.98; }
  vCol[i*3]=r; vCol[i*3+1]=g; vCol[i*3+2]=b;
}
tGeo.setAttribute('color', new THREE.BufferAttribute(vCol, 3));

const terrainMesh = new THREE.Mesh(tGeo,
  new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.0 })
);
terrainMesh.receiveShadow = true;
scene.add(terrainMesh);

// ── BACKGROUND MOUNTAINS (decorative distant peaks) ───────────────────────────
function bgMountain(x, z, radius, height, snowLine) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x3a5030, roughness: 0.95 });
  const peak = new THREE.Mesh(new THREE.ConeGeometry(radius, height, 8), mat);
  peak.position.set(x, height / 2, z);
  peak.castShadow = true;
  scene.add(peak);
  // Snow cap
  const snowMat = new THREE.MeshStandardMaterial({ color: 0xeef2ff, roughness: 0.6 });
  const snow = new THREE.Mesh(new THREE.ConeGeometry(radius * snowLine, height * snowLine * 1.1, 8), snowMat);
  snow.position.set(x, height * (1 - snowLine * 0.5), z);
  scene.add(snow);
}

bgMountain( 220, -90,  85, 160, 0.35);
bgMountain(-220, -90,  95, 175, 0.32);
bgMountain(  0, -270, 100, 185, 0.30);
bgMountain( 160, -220, 70, 130, 0.38);
bgMountain(-160, -220, 75, 140, 0.36);
bgMountain( 260,  20,  60, 110, 0.40);
bgMountain(-260,  20,  65, 120, 0.38);

// ── ROAD SURFACE ──────────────────────────────────────────────────────────────
{
  const verts=[], uvs=[], idx=[];
  for (let i=0; i<=TRACK_SEGS; i++) {
    const p=roadPts[i], t=roadTans[i];
    const perp = new THREE.Vector3(-t.z, 0, t.x).normalize();
    const L = p.clone().addScaledVector(perp, -ROAD_WIDTH/2);
    const R = p.clone().addScaledVector(perp,  ROAD_WIDTH/2);
    L.y = R.y = 0.05;
    verts.push(L.x,L.y,L.z, R.x,R.y,R.z);
    uvs.push(0, i/TRACK_SEGS, 1, i/TRACK_SEGS);
  }
  for (let i=0; i<TRACK_SEGS; i++) {
    const a=i*2,b=i*2+1,c=i*2+2,d=i*2+3;
    idx.push(a,b,c,b,d,c);
  }
  const rGeo = new THREE.BufferGeometry();
  rGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(verts),3));
  rGeo.setAttribute('uv',       new THREE.BufferAttribute(new Float32Array(uvs),2));
  rGeo.setIndex(idx);
  rGeo.computeVertexNormals();
  const roadMesh = new THREE.Mesh(rGeo,
    new THREE.MeshStandardMaterial({ color: 0x1e1e1e, roughness: 0.92, metalness: 0.0 })
  );
  roadMesh.receiveShadow = true;
  scene.add(roadMesh);
}

// Kerbs (red/white alternating)
function addKerb(offset) {
  for (let i = 0; i < TRACK_SEGS; i++) {
    const p = roadPts[i], t = roadTans[i];
    const perp = new THREE.Vector3(-t.z, 0, t.x).normalize();
    const ep = p.clone().addScaledVector(perp, offset);
    ep.y = 0.04;
    const col = i % 4 < 2 ? 0xff2200 : 0xffffff;
    const kGeo = new THREE.BoxGeometry(0.7, 0.08, 0.8);
    const kMesh = new THREE.Mesh(kGeo,
      new THREE.MeshStandardMaterial({ color: col, roughness: 0.8 })
    );
    // Orient along road
    const angle = Math.atan2(t.x, t.z);
    kMesh.rotation.y = angle;
    kMesh.position.copy(ep);
    scene.add(kMesh);
  }
}
addKerb(-(ROAD_WIDTH/2 + 0.35));
addKerb( (ROAD_WIDTH/2 + 0.35));

// Edge white lines
function edgeLine(offset, color) {
  const pts = [];
  for (let i=0; i<=TRACK_SEGS; i++) {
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
edgeLine(-(ROAD_WIDTH/2 - 0.5), 0xffffff);
edgeLine( (ROAD_WIDTH/2 - 0.5), 0xffffff);

// Yellow center dash
{
  const pts = roadPts.map(p => { const q=p.clone(); q.y=0.07; return q; });
  const line = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineDashedMaterial({ color: 0xffee00, dashSize: 2.5, gapSize: 3 })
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
  const wMat  = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 });
  const rMat  = new THREE.MeshStandardMaterial({ color: 0xe52200, roughness: 0.5,
    emissive: 0x220000, emissiveIntensity: 0.3 });

  const pL = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.25, 6, 12), wMat);
  pL.position.set(-7, 3, 0); g.add(pL);
  const pR = pL.clone(); pR.position.x = 7; g.add(pR);
  const beam = new THREE.Mesh(new THREE.BoxGeometry(14.5, 0.5, 0.4), rMat);
  beam.position.set(0, 6.2, 0); g.add(beam);

  for (let c=0; c<6; c++) {
    const sq = new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH/6, 0.06, 1.1),
      new THREE.MeshStandardMaterial({ color: c%2===0 ? 0xffffff : 0x111111, roughness: 0.7 }));
    sq.position.set((c-2.5)*ROAD_WIDTH/6, 0.05, 0);
    g.add(sq);
  }

  g.position.copy(sfPt); g.position.y = 0;
  g.rotation.y = ang;
  scene.add(g);
}

// ── TREES ─────────────────────────────────────────────────────────────────────
function makeTree(x, z) {
  const h = terrainH(x, z);
  if (h < 0.5) return;
  const sz = 2.8 + Math.abs(Math.sin(x*0.4+z*0.3)) * 2.5;
  const g = new THREE.Group();

  const trunk = new THREE.Mesh(
    new THREE.CylinderGeometry(0.10, 0.18, sz*0.32, 6),
    new THREE.MeshStandardMaterial({ color: 0x3e2210, roughness: 0.95 })
  );
  trunk.position.y = sz*0.16; trunk.castShadow = true; g.add(trunk);

  const greens = [0x1a5218, 0x16471a, 0x1d5c1d];
  [[sz*0.52, sz*0.52, 0.50], [sz*0.70, sz*0.40, 0.42], [sz*0.85, sz*0.27, 0.33]]
    .forEach(([cy, cr, sc]) => {
      const cone = new THREE.Mesh(
        new THREE.ConeGeometry(cr, sz*sc, 7),
        new THREE.MeshStandardMaterial({
          color: greens[Math.floor(Math.abs(Math.sin(x+z)*3))%3], roughness: 0.9
        })
      );
      cone.position.y = cy; cone.castShadow = true; g.add(cone);
    });

  if (h > 35) {
    const snow = new THREE.Mesh(
      new THREE.ConeGeometry(sz*0.15, sz*0.20, 7),
      new THREE.MeshStandardMaterial({ color: 0xeef2ff, roughness: 0.5 })
    );
    snow.position.y = sz * 1.06; g.add(snow);
  }

  g.position.set(x, h, z);
  scene.add(g);
}

function makeRock(x, z, s) {
  const h = terrainH(x, z);
  if (h < 2) return;
  const rock = new THREE.Mesh(
    new THREE.DodecahedronGeometry(s, 0),
    new THREE.MeshStandardMaterial({ color: 0x5c5548, roughness: 0.95 })
  );
  rock.rotation.set(s, s*1.7, s*0.9);
  rock.position.set(x, h - s*0.3, z);
  rock.castShadow = true;
  scene.add(rock);
}

let seed = 54321;
function rnd() { seed=(seed*1664525+1013904223)&0xffffffff; return (seed>>>0)/0xffffffff; }

for (let i=0; i<140; i++) {
  const x=(rnd()-0.5)*330, z=(rnd()-0.5)*330;
  if (!nearRoad(x, z, 18)) makeTree(x, z);
}
for (let i=0; i<60; i++) {
  const x=(rnd()-0.5)*330, z=(rnd()-0.5)*330;
  const s=0.7+rnd()*3;
  if (!nearRoad(x, z, 18)) makeRock(x, z, s);
}

// ── MODERN RACE CAR ───────────────────────────────────────────────────────────
function buildCar() {
  const car = new THREE.Group();

  // PBR materials
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xcc1111, metalness: 0.55, roughness: 0.30 });
  const dkMat   = new THREE.MeshStandardMaterial({ color: 0x0d0d0d, metalness: 0.40, roughness: 0.60 });
  const glassMat= new THREE.MeshStandardMaterial({ color: 0x1a3355, metalness: 0.05, roughness: 0.02, transparent: true, opacity: 0.35 });
  const chrMat  = new THREE.MeshStandardMaterial({ color: 0xbbbbbb, metalness: 0.95, roughness: 0.10 });
  const tirMat  = new THREE.MeshStandardMaterial({ color: 0x0a0a0a, roughness: 0.95, metalness: 0.00 });
  const rimMat  = new THREE.MeshStandardMaterial({ color: 0x999999, metalness: 0.90, roughness: 0.15 });
  const hlMat   = new THREE.MeshStandardMaterial({ color: 0xffffc0, emissive: 0xffff44, emissiveIntensity: 1.2, roughness: 0.2 });
  const tlMat   = new THREE.MeshStandardMaterial({ color: 0xff0000, emissive: 0xff2200, emissiveIntensity: 1.5 });

  function b(w, h, d, mat, x, y, z, rx=0, ry=0, rz=0) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, rz);
    m.castShadow = true;
    car.add(m);
    return m;
  }

  // ── LOWER BODY (wide flat slab) ──
  b(2.10, 0.28, 4.10, bodyMat,  0, 0.34,  0);

  // Side skirts
  b(0.12, 0.18, 3.80, dkMat, -1.11, 0.26,  0);
  b(0.12, 0.18, 3.80, dkMat,  1.11, 0.26,  0);

  // Front undertray / splitter (angled down)
  b(1.90, 0.08, 0.60, dkMat,  0, 0.24, 2.05, -0.25, 0, 0);
  b(2.20, 0.05, 0.35, dkMat,  0, 0.20, 2.22);  // front splitter lip

  // Hood (angled, lower at front)
  b(1.80, 0.22, 1.10, bodyMat, 0, 0.46, 1.55, -0.18, 0, 0);

  // Rear haunch (wider at rear)
  b(2.20, 0.24, 1.20, bodyMat, 0, 0.40, -1.55);

  // ── CABIN ──
  b(1.52, 0.40, 1.60, bodyMat, 0, 0.72, -0.20);  // cabin walls

  // Windshield (steep rake)
  const ws = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.52, 0.07), glassMat);
  ws.position.set(0, 0.86, 0.62); ws.rotation.x = -0.58; car.add(ws);

  // Roof panel (flat and low)
  b(1.44, 0.06, 1.60, dkMat, 0, 1.14, -0.20);

  // Rear window (fastback angle)
  const rw = new THREE.Mesh(new THREE.BoxGeometry(1.44, 0.44, 0.07), glassMat);
  rw.position.set(0, 0.86, -1.02); rw.rotation.x = 0.52; car.add(rw);

  // A-pillar accents
  [-0.72, 0.72].forEach(x => {
    const ap = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.55, 0.07), dkMat);
    ap.position.set(x, 0.90, 0.62); ap.rotation.x = -0.58; car.add(ap);
  });

  // ── FRONT FASCIA ──
  b(1.90, 0.30, 0.07, dkMat,  0, 0.36, 2.10); // bumper
  b(0.90, 0.14, 0.07, dkMat,  0, 0.52, 2.10); // upper grille
  // Corner vents
  b(0.30, 0.16, 0.07, dkMat, -0.80, 0.36, 2.10);
  b(0.30, 0.16, 0.07, dkMat,  0.80, 0.36, 2.10);

  // ── HEADLIGHTS (slim LED strips) ──
  b(0.60, 0.06, 0.08, hlMat, -0.68, 0.50, 2.08);  // main
  b(0.60, 0.06, 0.08, hlMat,  0.68, 0.50, 2.08);
  b(0.85, 0.035, 0.08, hlMat, -0.45, 0.36, 2.09); // DRL
  b(0.85, 0.035, 0.08, hlMat,  0.45, 0.36, 2.09);

  // ── REAR DIFFUSER ──
  const diff = new THREE.Mesh(new THREE.BoxGeometry(1.80, 0.18, 0.70), dkMat);
  diff.position.set(0, 0.24, -1.98); diff.rotation.x = 0.38; car.add(diff);

  // Rear bumper
  b(2.10, 0.26, 0.08, dkMat, 0, 0.38, -2.06);

  // ── TAIL LIGHTS (wide LED strip) ──
  b(1.90, 0.04, 0.07, tlMat,  0, 0.48, -2.07);   // full-width strip
  b(0.50, 0.12, 0.07, tlMat, -0.78, 0.44, -2.07);
  b(0.50, 0.12, 0.07, tlMat,  0.78, 0.44, -2.07);

  // Exhaust pipes (dual)
  [-0.38, 0.38].forEach(x => {
    const ex = new THREE.Mesh(new THREE.CylinderGeometry(0.065, 0.075, 0.32, 10), chrMat);
    ex.rotation.x = Math.PI/2; ex.position.set(x, 0.26, -2.12); car.add(ex);
    // Exhaust dark inner
    const inn = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.042, 0.35, 8),
      new THREE.MeshStandardMaterial({ color: 0x050505 }));
    inn.rotation.x = Math.PI/2; inn.position.set(x, 0.26, -2.14); car.add(inn);
  });

  // ── WING / SPOILER ──
  // Main blade
  b(2.30, 0.07, 0.55, dkMat,   0, 1.36, -1.72);
  // Gurney flap
  b(2.30, 0.10, 0.04, dkMat,   0, 1.42, -1.98);
  // End plates
  b(0.07, 0.36, 0.65, dkMat, -1.15, 1.14, -1.72);
  b(0.07, 0.36, 0.65, dkMat,  1.15, 1.14, -1.72);
  // Supports (swan neck)
  [-0.50, 0.50].forEach(x => {
    b(0.05, 0.32, 0.06, chrMat, x, 0.96, -1.72);
  });

  // ── MIRRORS ──
  [-1.10, 1.10].forEach(x => {
    b(0.06, 0.11, 0.25, dkMat, x, 0.84, 0.52);
    // Mirror glass
    b(0.03, 0.09, 0.20, glassMat, x+(x>0?-0.04:0.04), 0.84, 0.52);
  });

  // ── WHEELS (5-spoke design) ──
  const wheels = [];
  [[-1.10, 1.38, true], [1.10, 1.38, true], [-1.10, -1.38, false], [1.10, -1.38, false]]
    .forEach(([wx, wz, front]) => {
      const wg = new THREE.Group();

      // Tire
      const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.38, 0.30, 20), tirMat);
      tire.rotation.z = Math.PI/2; tire.castShadow = true; wg.add(tire);

      // Rim center disc
      const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.32, 5), rimMat);
      rim.rotation.z = Math.PI/2; wg.add(rim);

      // Spokes (5)
      for (let s=0; s<5; s++) {
        const spoke = new THREE.Mesh(
          new THREE.BoxGeometry(0.05, 0.04, 0.34),
          rimMat
        );
        spoke.rotation.z = Math.PI/2;
        spoke.rotation.x = (s / 5) * Math.PI * 2;
        const ang = (s / 5) * Math.PI * 2;
        spoke.position.set(wx > 0 ? 0.14 : -0.14, Math.sin(ang)*0.14, Math.cos(ang)*0.14);
        wg.add(spoke);
      }

      // Brake disc
      const disc = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.17, 0.08, 12),
        new THREE.MeshStandardMaterial({ color: 0x222222, roughness: 0.8 }));
      disc.rotation.z = Math.PI/2; wg.add(disc);

      // Red brake caliper
      const cal = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.14, 0.18),
        new THREE.MeshStandardMaterial({ color: 0xcc0000, roughness: 0.5 }));
      cal.position.set(wx > 0 ? 0.08 : -0.08, -0.12, 0); wg.add(cal);

      wg.position.set(wx, 0.38, wz);
      wg.userData.front = front;
      car.add(wg);
      wheels.push(wg);
    });

  return { car, wheels };
}

const { car: carGroup, wheels } = buildCar();
scene.add(carGroup);

// ── PLACE CAR AT START ────────────────────────────────────────────────────────
const startPt  = roadPts[0].clone();
const startTan = roadTans[0];
const startHeading = Math.atan2(startTan.x, startTan.z);
carGroup.position.set(startPt.x, 0.38, startPt.z);
carGroup.rotation.y = startHeading;

camera.position.set(
  startPt.x - Math.sin(startHeading)*13,
  startPt.y + 5,
  startPt.z - Math.cos(startHeading)*13
);
camera.lookAt(startPt.x, 1, startPt.z);

// ── PHYSICS ───────────────────────────────────────────────────────────────────
const ph = {
  heading: startHeading, speed: 0, wheelRot: 0,
  atStart: false, lapStart: null, lapTime: 0, bestLap: Infinity, lap: 1,
  lastCollide: 0, offRoad: false,
};

const keys = {};
window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code)) e.preventDefault();
});
window.addEventListener('keyup', e => { keys[e.code] = false; });

// ── AUDIO ─────────────────────────────────────────────────────────────────────
let actx, engOsc1, engOsc2, engGain, audioOn=false;

function startAudio() {
  if (actx) return;
  actx = new (window.AudioContext || window.webkitAudioContext)();
  engGain = actx.createGain(); engGain.gain.value = 0.06;
  const lpf = actx.createBiquadFilter(); lpf.type='lowpass'; lpf.frequency.value=800;
  lpf.connect(engGain); engGain.connect(actx.destination);
  engOsc1 = actx.createOscillator(); engOsc1.type='sawtooth'; engOsc1.frequency.value=65;
  engOsc1.connect(lpf); engOsc1.start();
  engOsc2 = actx.createOscillator(); engOsc2.type='square'; engOsc2.frequency.value=130;
  engOsc2.connect(lpf); engOsc2.start();
  audioOn = true;
}

function updateEngine(speed, acc) {
  if (!audioOn) return;
  const t=actx.currentTime, f=55+Math.abs(speed)*5.8;
  const vol=0.04+(Math.abs(speed)/MAX_SPEED)*0.10+(acc?0.04:0);
  engOsc1.frequency.setTargetAtTime(f,         t, 0.09);
  engOsc2.frequency.setTargetAtTime(f*2.08,    t, 0.09);
  engGain.gain.setTargetAtTime(vol,            t, 0.09);
}

function playNoise(dur, gain, maxF=500) {
  if (!actx) return;
  const len=Math.floor(actx.sampleRate*dur);
  const buf=actx.createBuffer(1,len,actx.sampleRate);
  const d=buf.getChannelData(0);
  for (let i=0;i<len;i++) d[i]=(Math.random()*2-1)*Math.pow(1-i/len,1.3);
  const src=actx.createBufferSource(); src.buffer=buf;
  const lpf=actx.createBiquadFilter(); lpf.type='lowpass'; lpf.frequency.value=maxF;
  const g=actx.createGain(); g.gain.value=gain;
  src.connect(lpf); lpf.connect(g); g.connect(actx.destination); src.start();
}

// ── HUD ───────────────────────────────────────────────────────────────────────
const speedEl    = document.getElementById('speed');
const vbarEl     = document.getElementById('vbar');
const lapTimeEl  = document.getElementById('lap-time');
const bestLapEl  = document.getElementById('best-lap');
const lapCountEl = document.getElementById('lap-count');
const offRoadEl  = document.getElementById('offroad');
let gameOn = false;

document.getElementById('start-btn').addEventListener('click', () => {
  startAudio();
  document.getElementById('overlay').style.display='none';
  gameOn = true;
  ph.lapStart = performance.now();
});

// ── UPDATE ────────────────────────────────────────────────────────────────────
function update(dt) {
  if (!gameOn) return;
  const acc=keys['ArrowUp']||keys['KeyW'], brk=keys['ArrowDown']||keys['KeyS'];
  const lft=keys['ArrowLeft']||keys['KeyA'], rgt=keys['ArrowRight']||keys['KeyD'];

  if (acc) ph.speed=Math.min(ph.speed+ACCEL*dt, MAX_SPEED);
  else if (brk) ph.speed=Math.max(ph.speed-BRAKE_FORCE*dt, -MAX_SPEED*0.35);
  ph.speed *= Math.pow(FRICTION, dt*60);
  if (Math.abs(ph.speed)<0.04) ph.speed=0;

  const grip=Math.min(Math.abs(ph.speed)/7,1)*Math.sign(ph.speed);
  if (lft) ph.heading+=0.044*grip*dt*60;
  if (rgt) ph.heading-=0.044*grip*dt*60;

  carGroup.position.x+=Math.sin(ph.heading)*ph.speed*dt;
  carGroup.position.z+=Math.cos(ph.heading)*ph.speed*dt;
  carGroup.rotation.y=ph.heading;

  // Road boundary
  const ri=closestRoad(carGroup.position);
  ph.offRoad=ri.dist>ROAD_WIDTH/2+1.2;
  if (ph.offRoad) {
    const perp=new THREE.Vector3(-ri.tan.z,0,ri.tan.x).normalize();
    const off=new THREE.Vector3(carGroup.position.x-ri.pt.x,0,carGroup.position.z-ri.pt.z);
    const pd=off.dot(perp);
    const over=Math.abs(pd)-(ROAD_WIDTH/2+0.8);
    if (over>0) {
      carGroup.position.x-=perp.x*over*Math.sign(pd);
      carGroup.position.z-=perp.z*over*Math.sign(pd);
      ph.speed*=0.60;
      const now=performance.now();
      if (Math.abs(ph.speed)>6&&now-ph.lastCollide>700){playNoise(0.45,0.55,320);ph.lastCollide=now;}
    }
    ph.speed*=0.97;
  }

  carGroup.position.y=ri.dist<ROAD_WIDTH/2+2 ? 0.38 : terrainH(carGroup.position.x,carGroup.position.z)+0.38;

  // Body tilt
  carGroup.rotation.x=THREE.MathUtils.lerp(carGroup.rotation.x, acc?-0.03:brk?0.044:0, 0.12);
  carGroup.rotation.z=THREE.MathUtils.lerp(carGroup.rotation.z,
    (lft?0.044:rgt?-0.044:0)*Math.min(Math.abs(ph.speed)/8,1), 0.12);

  // Wheels
  ph.wheelRot+=ph.speed*dt*0.88;
  wheels.forEach(wg=>{
    wg.children[0].rotation.x=ph.wheelRot;
    wg.children[1].rotation.x=ph.wheelRot;
    if (wg.userData.front) wg.rotation.y=lft?0.28:rgt?-0.28:0;
  });

  updateEngine(ph.speed, acc);
  if ((lft||rgt)&&Math.abs(ph.speed)>13&&Math.random()<0.014) playNoise(0.2,0.11,900);

  // HUD
  speedEl.textContent=Math.round(Math.abs(ph.speed)*3.6);
  vbarEl.style.height=(Math.abs(ph.speed)/MAX_SPEED*100)+'%';
  offRoadEl.style.opacity=ph.offRoad?'1':'0';
  ph.lapTime=(performance.now()-ph.lapStart)/1000;
  lapTimeEl.textContent=fmtT(ph.lapTime);

  // Lap
  const dx=carGroup.position.x-roadPts[0].x, dz=carGroup.position.z-roadPts[0].z;
  if (Math.sqrt(dx*dx+dz*dz)<5&&!ph.atStart&&ph.lapTime>8) {
    ph.atStart=true; ph.lap++;
    lapCountEl.textContent=ph.lap;
    const isNew=ph.lapTime<ph.bestLap;
    if (isNew){ph.bestLap=ph.lapTime;bestLapEl.textContent=fmtT(ph.bestLap);
      gsap.fromTo(bestLapEl,{scale:1.5,color:'#00ff88'},{scale:1,color:'#ffd700',duration:0.8});}
    gsap.fromTo(lapCountEl,{scale:1.8},{scale:1,duration:0.5,ease:'back.out(2)'});
    ph.lapStart=performance.now();
  }
  if (Math.sqrt(dx*dx+dz*dz)>9) ph.atStart=false;
}

function fmtT(s){
  const m=Math.floor(s/60);
  return `${m}:${(s%60).toFixed(2).padStart(5,'0')}`;
}

// ── CAMERA ────────────────────────────────────────────────────────────────────
function updateCam() {
  const sinH=Math.sin(ph.heading), cosH=Math.cos(ph.heading);
  const dist=10+Math.abs(ph.speed)*0.14, height=3.5+Math.abs(ph.speed)*0.04;
  camera.position.lerp(
    new THREE.Vector3(carGroup.position.x-sinH*dist, carGroup.position.y+height, carGroup.position.z-cosH*dist),
    0.09
  );
  camera.lookAt(carGroup.position.x+sinH*9, carGroup.position.y+0.7, carGroup.position.z+cosH*9);
}

window.addEventListener('resize',()=>{
  camera.aspect=window.innerWidth/window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth,window.innerHeight);
});

// ── LOOP ──────────────────────────────────────────────────────────────────────
let prev=performance.now();
function loop(){
  requestAnimationFrame(loop);
  const now=performance.now(), dt=Math.min((now-prev)/1000,0.05); prev=now;
  update(dt); updateCam();
  renderer.render(scene,camera);
}
loop();
