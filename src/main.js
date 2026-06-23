import * as THREE from 'three';

const gsap = window.gsap;

// ── CONSTANTS ─────────────────────────────────────────────────────────────────
const MAX_SPEED   = 55;   // ~200 km/h
const ACCEL       = 38;
const BRAKE_FORCE = 60;
const FRICTION    = 0.984;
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
renderer.toneMappingExposure = 1.1;

// ── SCENE ─────────────────────────────────────────────────────────────────────
const scene = new THREE.Scene();
scene.fog = new THREE.FogExp2(0x87aee0, 0.0022);

// ── SKY DOME (gradient shader) ────────────────────────────────────────────────
{
  const sky = new THREE.Mesh(
    new THREE.SphereGeometry(500, 24, 12),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      uniforms: {
        topColor:    { value: new THREE.Color(0x1a5fcc) },
        bottomColor: { value: new THREE.Color(0x87c4ee) },
      },
      vertexShader: `
        varying vec3 vPos;
        void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }
      `,
      fragmentShader: `
        uniform vec3 topColor, bottomColor;
        varying vec3 vPos;
        void main() {
          float t = clamp((normalize(vPos).y + 0.12) * 2.0, 0., 1.);
          gl_FragColor = vec4(mix(bottomColor, topColor, t), 1.);
        }
      `,
    })
  );
  scene.add(sky);
}

// ── CAMERA ────────────────────────────────────────────────────────────────────
const camera = new THREE.PerspectiveCamera(65, window.innerWidth / window.innerHeight, 0.1, 800);

// ── LIGHTING ──────────────────────────────────────────────────────────────────
const hemi = new THREE.HemisphereLight(0x99ccff, 0x3d6622, 1.0);
scene.add(hemi);

const sun = new THREE.DirectionalLight(0xffe8a0, 2.4);
sun.position.set(120, 280, 80);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 1;
sun.shadow.camera.far  = 700;
sun.shadow.camera.left = sun.shadow.camera.bottom = -220;
sun.shadow.camera.right = sun.shadow.camera.top   =  220;
sun.shadow.bias = -0.0012;
scene.add(sun);

const fill = new THREE.DirectionalLight(0xaac8ff, 0.5);
fill.position.set(-100, 80, -120);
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
// Defined mountain peaks with (x, z, maxHeight)
const PEAKS = [
  [115, -68, 64], [-118, -72, 70], [20, -190, 60],
  [70, 38, 50],   [-70, 42, 55],   [90, -145, 48],
  [-92, -148, 52],[140, -125, 58], [-145, -118, 62],
  [170, -60, 45], [-170, -55, 48],
];

function terrainH(x, z) {
  // Rolling base landscape
  let h = Math.sin(x*0.017+0.7)  * Math.cos(z*0.014+0.4) * 16
        + Math.cos(x*0.010+1.8)  * Math.sin(z*0.009-0.8) * 22
        + Math.sin(x*0.030-0.5)  * Math.sin(z*0.025+1.2) * 10;

  // Sharp mountain peaks at defined positions
  for (const [px, pz, mh] of PEAKS) {
    const d = Math.sqrt((x-px)**2 + (z-pz)**2);
    const steep = Math.max(0, mh - d * 0.78);
    h += steep * (1 + d < 12 ? 0.4 : 0); // sharp tip
  }

  // Ridgelines
  h += Math.abs(Math.sin(x*0.045 + z*0.038 + 1.1)) * 14;
  // Fine micro-relief
  h += Math.sin(x*0.09  + z*0.08) * 4;
  h += Math.cos(x*0.13  - z*0.11) * 2.5;

  // River valley (natural dip running through center-left)
  const rv = Math.max(0, 8 - Math.abs(x + 30 + z*0.35) * 0.4);
  h -= rv * 1.2;

  return Math.max(-3, h);
}

// Terrain mesh (120×120)
const tGeo = new THREE.PlaneGeometry(400, 400, 120, 120);
tGeo.rotateX(-Math.PI / 2);
const tPos = tGeo.attributes.position;
for (let i = 0; i < tPos.count; i++) {
  const x = tPos.getX(i), z = tPos.getZ(i);
  tPos.setY(i, nearRoad(x, z, 16) ? 0 : terrainH(x, z));
}
tGeo.computeVertexNormals();

// Vertex colors — rich multi-level gradient
const vCol = new Float32Array(tPos.count * 3);
for (let i = 0; i < tPos.count; i++) {
  const h = tPos.getY(i);
  let r, g, b;
  if      (h < -1.0) { r=0.18; g=0.38; b=0.56; } // river/water
  else if (h <  0.4) { r=0.72; g=0.65; b=0.45; } // sandy shore
  else if (h <  4.0) { r=0.28; g=0.58; b=0.22; } // bright grass
  else if (h < 10.0) { r=0.22; g=0.50; b=0.18; } // meadow green
  else if (h < 20.0) { r=0.20; g=0.44; b=0.15; } // forest
  else if (h < 32.0) { r=0.42; g=0.38; b=0.28; } // rocky earth
  else if (h < 48.0) { r=0.60; g=0.56; b=0.50; } // grey rock
  else               { r=0.94; g=0.96; b=1.00; } // snow
  vCol[i*3]=r; vCol[i*3+1]=g; vCol[i*3+2]=b;
}
tGeo.setAttribute('color', new THREE.BufferAttribute(vCol, 3));

const terrainMesh = new THREE.Mesh(tGeo,
  new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.88, metalness: 0.0 })
);
terrainMesh.receiveShadow = true;
scene.add(terrainMesh);

// ── WATER (river + lake) ───────────────────────────────────────────────────────
const waterUniforms = { time: { value: 0.0 } };
const waterMat = new THREE.ShaderMaterial({
  uniforms: waterUniforms,
  transparent: true,
  side: THREE.DoubleSide,
  vertexShader: `
    uniform float time;
    varying vec2 vUv;
    void main() {
      vUv = uv;
      vec3 p = position;
      p.y += sin(p.x * 0.6 + time) * 0.10 + cos(p.z * 0.5 + time * 0.8) * 0.08;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }
  `,
  fragmentShader: `
    uniform float time;
    varying vec2 vUv;
    void main() {
      vec3 deep   = vec3(0.05, 0.25, 0.50);
      vec3 shallow = vec3(0.20, 0.52, 0.70);
      float wave = sin(vUv.x * 18.0 + time * 1.2) * sin(vUv.y * 14.0 - time * 0.9);
      vec3 col = mix(deep, shallow, clamp(wave * 0.5 + 0.5, 0.0, 1.0));
      gl_FragColor = vec4(col, 0.82);
    }
  `,
});

// Main lake (far from track, northwest)
function addWater(cx, cz, w, d) {
  const wg = new THREE.Mesh(new THREE.PlaneGeometry(w, d, 12, 12), waterMat);
  wg.rotation.x = -Math.PI/2;
  wg.position.set(cx, 0.40, cz);
  scene.add(wg);
}
addWater(-155, -185, 110, 80);   // large lake
addWater( 140, -150,  70, 55);   // smaller lake east
addWater( -40, -220,  90, 45);   // south pond

// River strip (follows the valley cut in terrain)
{
  const rv = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    rv.push(new THREE.Vector3(-20 - t*60, 0.28, -30 - t*130));
  }
  const rvCurve = new THREE.CatmullRomCurve3(rv);
  const rvPts = rvCurve.getPoints(60);
  const rvGeo = new THREE.BufferGeometry();
  const rvVerts = [], rvIdx = [];
  rvPts.forEach((p, i) => {
    const tx = i < rvPts.length-1 ? rvPts[i+1].x-p.x : p.x-rvPts[i-1].x;
    const tz = i < rvPts.length-1 ? rvPts[i+1].z-p.z : p.z-rvPts[i-1].z;
    const len = Math.sqrt(tx*tx+tz*tz);
    const nx=-tz/len, nz=tx/len;
    rvVerts.push(p.x+nx*5, 0.30, p.z+nz*5, p.x-nx*5, 0.30, p.z-nz*5);
    if (i > 0) {
      const a=(i-1)*2, b=i*2;
      rvIdx.push(a,a+1,b, a+1,b+1,b);
    }
  });
  rvGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rvVerts), 3));
  rvGeo.setIndex(rvIdx);
  const rvMesh = new THREE.Mesh(rvGeo, waterMat);
  scene.add(rvMesh);
}

// ── DISTANT MOUNTAINS (large backdrop) ────────────────────────────────────────
function bgPeak(x, z, r, h, snowFrac) {
  const mat = new THREE.MeshStandardMaterial({ color: 0x2e4828, roughness: 0.95 });
  const cone = new THREE.Mesh(new THREE.ConeGeometry(r, h, 9), mat);
  cone.position.set(x, h/2, z);
  scene.add(cone);
  if (snowFrac > 0) {
    const snow = new THREE.Mesh(new THREE.ConeGeometry(r*snowFrac, h*snowFrac*1.2, 9),
      new THREE.MeshStandardMaterial({ color: 0xeef3ff, roughness: 0.55 }));
    snow.position.set(x, h*(1-snowFrac*0.45), z);
    scene.add(snow);
  }
}
bgPeak( 250, -100, 100, 190, 0.28);
bgPeak(-250, -100, 110, 205, 0.26);
bgPeak(   0, -290, 120, 220, 0.24);
bgPeak( 200, -250,  80, 155, 0.32);
bgPeak(-200, -260,  85, 165, 0.30);
bgPeak( 290,  10,   70, 130, 0.36);
bgPeak(-290,  10,   75, 140, 0.34);

// ── ROAD ──────────────────────────────────────────────────────────────────────
{
  const verts=[], uvs=[], idx=[];
  for (let i=0; i<=TRACK_SEGS; i++) {
    const p=roadPts[i], t=roadTans[i];
    const perp=new THREE.Vector3(-t.z,0,t.x).normalize();
    const L=p.clone().addScaledVector(perp,-ROAD_WIDTH/2);
    const R=p.clone().addScaledVector(perp, ROAD_WIDTH/2);
    L.y=R.y=0.05;
    verts.push(L.x,L.y,L.z,R.x,R.y,R.z);
    uvs.push(0,i/TRACK_SEGS,1,i/TRACK_SEGS);
  }
  for (let i=0;i<TRACK_SEGS;i++){const a=i*2;idx.push(a,a+1,a+2,a+1,a+3,a+2);}
  const rg=new THREE.BufferGeometry();
  rg.setAttribute('position',new THREE.BufferAttribute(new Float32Array(verts),3));
  rg.setAttribute('uv',new THREE.BufferAttribute(new Float32Array(uvs),2));
  rg.setIndex(idx); rg.computeVertexNormals();
  const rm=new THREE.Mesh(rg,
    new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.94 }));
  rm.receiveShadow=true; scene.add(rm);
}

// Kerbs
for (let i=0;i<TRACK_SEGS;i++) {
  const p=roadPts[i],t=roadTans[i];
  const perp=new THREE.Vector3(-t.z,0,t.x).normalize();
  const ang=Math.atan2(t.x,t.z);
  [-1,1].forEach(side=>{
    const ep=p.clone().addScaledVector(perp,side*(ROAD_WIDTH/2+0.35));
    const km=new THREE.Mesh(new THREE.BoxGeometry(0.65,0.06,0.85),
      new THREE.MeshStandardMaterial({color:i%4<2?0xff2200:0xffffff,roughness:0.8}));
    km.rotation.y=ang; km.position.copy(ep); km.position.y=0.04;
    scene.add(km);
  });
}

// Edge lines + center dashes
function edgeLine(offset,col){
  const pts=[];
  roadPts.forEach((p,i)=>{const perp=new THREE.Vector3(-roadTans[i].z,0,roadTans[i].x).normalize();const q=p.clone().addScaledVector(perp,offset);q.y=0.07;pts.push(q);});
  scene.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),new THREE.LineBasicMaterial({color:col})));
}
edgeLine(-(ROAD_WIDTH/2-0.5),0xffffff);
edgeLine( (ROAD_WIDTH/2-0.5),0xffffff);
{
  const pts=roadPts.map(p=>{const q=p.clone();q.y=0.07;return q;});
  const l=new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineDashedMaterial({color:0xffee00,dashSize:2.5,gapSize:3}));
  l.computeLineDistances(); scene.add(l);
}

// Start/Finish gate
{
  const p0=roadPts[0], t0=roadTans[0], ang=Math.atan2(t0.x,t0.z);
  const g=new THREE.Group();
  const wm=new THREE.MeshStandardMaterial({color:0xffffff,roughness:0.5});
  const rm2=new THREE.MeshStandardMaterial({color:0xe52200,roughness:0.4,emissive:0x220000,emissiveIntensity:0.4});
  [-7,7].forEach(x=>{const pl=new THREE.Mesh(new THREE.CylinderGeometry(0.22,0.26,6.5,12),wm);pl.position.set(x,3.25,0);g.add(pl);});
  const bm=new THREE.Mesh(new THREE.BoxGeometry(15,0.5,0.4),rm2);bm.position.set(0,6.5,0);g.add(bm);
  for(let c=0;c<6;c++){const sq=new THREE.Mesh(new THREE.BoxGeometry(ROAD_WIDTH/6,0.06,1.1),
    new THREE.MeshStandardMaterial({color:c%2===0?0xffffff:0x111111,roughness:0.7}));
    sq.position.set((c-2.5)*ROAD_WIDTH/6,0.05,0);g.add(sq);}
  g.position.copy(p0); g.position.y=0; g.rotation.y=ang; scene.add(g);
}

// ── TREES ─────────────────────────────────────────────────────────────────────
const piMat = [0x1a5218,0x164a1c,0x1e6022].map(c=>new THREE.MeshStandardMaterial({color:c,roughness:0.9}));
const trMat  = new THREE.MeshStandardMaterial({color:0x3b1f0c,roughness:0.96});

function makePine(x,z) {
  const h=terrainH(x,z); if(h<0.5)return;
  const sz=2.5+Math.abs(Math.sin(x*0.4+z*0.3))*3.0;
  const g=new THREE.Group();
  const tk=new THREE.Mesh(new THREE.CylinderGeometry(0.09,0.18,sz*0.30,6),trMat);
  tk.position.y=sz*0.15; tk.castShadow=true; g.add(tk);
  [[sz*0.50,sz*0.52,0.55],[sz*0.68,sz*0.40,0.44],[sz*0.84,sz*0.27,0.32]].forEach(([cy,cr,sc])=>{
    const c=new THREE.Mesh(new THREE.ConeGeometry(cr,sz*sc,7),piMat[Math.floor(Math.abs(Math.sin(x+z)*3))%3]);
    c.position.y=cy; c.castShadow=true; g.add(c);
  });
  if(h>32){
    const sn=new THREE.Mesh(new THREE.ConeGeometry(sz*0.13,sz*0.20,7),
      new THREE.MeshStandardMaterial({color:0xeef2ff,roughness:0.5}));
    sn.position.y=sz*1.07; g.add(sn);
  }
  g.position.set(x,h,z); g.rotation.y=Math.random()*Math.PI*2; scene.add(g);
}

function makeDeciduous(x,z) {
  const h=terrainH(x,z); if(h<0.5||h>35)return;
  const sz=2.0+Math.abs(Math.sin(x*0.6+z*0.5))*2.0;
  const g=new THREE.Group();
  const tk=new THREE.Mesh(new THREE.CylinderGeometry(0.08,0.16,sz*0.45,7),trMat);
  tk.position.y=sz*0.22; tk.castShadow=true; g.add(tk);
  const col=[0x2d6e18,0x3a7520,0x247014][Math.floor(Math.abs(Math.sin(x*z))*3)%3];
  const cr=new THREE.Mesh(new THREE.SphereGeometry(sz*0.45,7,6),
    new THREE.MeshStandardMaterial({color:col,roughness:0.9}));
  cr.position.y=sz*0.75; cr.castShadow=true; g.add(cr);
  // Second smaller crown offset
  const cr2=new THREE.Mesh(new THREE.SphereGeometry(sz*0.30,6,5),
    new THREE.MeshStandardMaterial({color:col,roughness:0.9}));
  cr2.position.set(sz*0.25,sz*0.65,sz*0.10); g.add(cr2);
  g.position.set(x,h,z); g.rotation.y=Math.random()*Math.PI*2; scene.add(g);
}

function makeRock(x,z,s) {
  const h=terrainH(x,z); if(h<1)return;
  const rm=new THREE.Mesh(new THREE.DodecahedronGeometry(s,0),
    new THREE.MeshStandardMaterial({color:0x5c5548,roughness:0.96}));
  rm.rotation.set(s,s*1.7,s*0.9);
  rm.position.set(x,h-s*0.2,z); rm.castShadow=true; scene.add(rm);
}

let seed=54321;
function rnd(){seed=(seed*1664525+1013904223)&0xffffffff;return(seed>>>0)/0xffffffff;}

for(let i=0;i<180;i++){
  const x=(rnd()-0.5)*350, z=(rnd()-0.5)*350;
  if(!nearRoad(x,z,19)) (rnd()<0.6?makePine:makeDeciduous)(x,z);
}
for(let i=0;i<80;i++){
  const x=(rnd()-0.5)*350, z=(rnd()-0.5)*350;
  if(!nearRoad(x,z,19)) makeRock(x,z,0.6+rnd()*3.5);
}
// Dense forest patches off-road
for(let i=0;i<120;i++){
  const cx=[-100,110,-140,130][i%4], cz=[-80,-90,-160,-150][i%4];
  const x=cx+(rnd()-0.5)*40, z=cz+(rnd()-0.5)*40;
  if(!nearRoad(x,z,19)) makePine(x,z);
}

// ── FERRARI-STYLE CAR ─────────────────────────────────────────────────────────
function buildCar() {
  const car = new THREE.Group();

  // Materials
  const paint  = new THREE.MeshStandardMaterial({ color: 0xcc0a10, metalness: 0.70, roughness: 0.20 });
  const carbon = new THREE.MeshStandardMaterial({ color: 0x080808, metalness: 0.45, roughness: 0.55 });
  const glass  = new THREE.MeshStandardMaterial({ color: 0x0f2235, metalness: 0.05, roughness: 0.02, transparent:true, opacity:0.28 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xc0c0c0, metalness: 1.00, roughness: 0.06 });
  const tire   = new THREE.MeshStandardMaterial({ color: 0x070707, roughness: 0.98 });
  const rim    = new THREE.MeshStandardMaterial({ color: 0xadadad, metalness: 0.92, roughness: 0.10 });
  const hl     = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 1.0 });
  const tl     = new THREE.MeshStandardMaterial({ color: 0xff0000, emissive: 0xff2200, emissiveIntensity: 2.2 });
  const gold   = new THREE.MeshStandardMaterial({ color: 0xffcc00, metalness: 0.90, roughness: 0.15 });

  function b(w,h,d,m,x,y,z,rx=0,ry=0,rz=0){
    const mesh=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),m);
    mesh.position.set(x,y,z); mesh.rotation.set(rx,ry,rz);
    mesh.castShadow=true; car.add(mesh); return mesh;
  }
  function cyl(rt,rb,h,seg,m,x,y,z,rx=0,ry=0,rz=0){
    const mesh=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg),m);
    mesh.position.set(x,y,z); mesh.rotation.set(rx,ry,rz);
    mesh.castShadow=true; car.add(mesh); return mesh;
  }

  // ── LOWER BODY – Ferrari F8/SF90 proportions ──
  b(2.06, 0.22, 4.50, paint,  0, 0.30, 0.10); // main slab (very flat)

  // Long low nose — tapered inward at tip
  b(1.60, 0.14, 0.90, paint,  0, 0.27, 2.05, -0.16, 0, 0);
  b(1.10, 0.10, 0.70, paint,  0, 0.22, 2.68, -0.26, 0, 0);
  b(0.60, 0.07, 0.50, carbon, 0, 0.17, 3.10, -0.32, 0, 0); // nose tip

  // Front bumper
  b(2.10, 0.28, 0.08, carbon, 0, 0.32, 2.38);
  // Large central intake (oval-ish using two boxes)
  b(0.85, 0.20, 0.12, carbon, 0, 0.27, 2.44);
  b(0.65, 0.12, 0.10, carbon, 0, 0.21, 2.45);
  // Side air intakes (chin ducts)
  b(0.38, 0.12, 0.10, carbon, -0.90, 0.26, 2.42);
  b(0.38, 0.12, 0.10, carbon,  0.90, 0.26, 2.42);

  // Front splitter
  b(2.20, 0.04, 0.55, carbon, 0, 0.18, 2.18);

  // Wide rear haunches (very pronounced)
  b(2.32, 0.30, 1.15, paint, 0, 0.38, -1.52);
  b(0.10, 0.28, 1.15, carbon, -1.16, 0.38, -1.52);
  b(0.10, 0.28, 1.15, carbon,  1.16, 0.38, -1.52);

  // Side skirts
  b(0.09, 0.12, 4.20, carbon, -1.07, 0.20, 0.10);
  b(0.09, 0.12, 4.20, carbon,  1.07, 0.20, 0.10);

  // Side NACA air scoops (mid-engine intakes)
  [-1,1].forEach(s=>{
    b(0.16, 0.14, 0.85, carbon, s*1.04, 0.28, 0.18);
    b(0.04, 0.10, 0.60, carbon, s*1.12, 0.24, 0.25, 0, 0, s*0.25);
  });

  // ── CABIN (tight, mid-engined) ──
  b(1.40, 0.38, 1.32, paint, 0, 0.64, -0.10);

  // Steep windshield
  const ws=new THREE.Mesh(new THREE.BoxGeometry(1.32,0.50,0.07),glass);
  ws.position.set(0,0.76,0.70); ws.rotation.x=-0.75; car.add(ws);

  // Roof (very flat carbon)
  b(1.32, 0.05, 1.32, carbon, 0, 1.02, -0.10);

  // Rear window
  const rw=new THREE.Mesh(new THREE.BoxGeometry(1.28,0.42,0.07),glass);
  rw.position.set(0,0.76,-0.80); rw.rotation.x=0.65; car.add(rw);

  // Engine cover / louvres behind cabin
  b(1.64, 0.10, 0.85, paint, 0, 0.48, -1.22);
  for(let k=0;k<5;k++) b(1.52,0.025,0.055,carbon,0,0.55,-0.84+k*0.13);

  // ── HEADLIGHTS (488-style angular LED) ──
  b(0.55, 0.07, 0.09, hl, -0.66, 0.40, 2.42);
  b(0.55, 0.07, 0.09, hl,  0.66, 0.40, 2.42);
  b(0.75, 0.025, 0.09, hl, -0.44, 0.28, 2.43); // DRL strip
  b(0.75, 0.025, 0.09, hl,  0.44, 0.28, 2.43);

  // ── TAIL LIGHTS (full-width strip — SF90 style) ──
  b(1.95, 0.04, 0.07, tl,  0, 0.30, -2.18); // red strip across full width
  b(0.55, 0.12, 0.07, tl, -0.88, 0.38, -2.18);
  b(0.55, 0.12, 0.07, tl,  0.88, 0.38, -2.18);

  // Rear bumper
  b(2.10, 0.24, 0.08, carbon, 0, 0.34, -2.20);

  // Rear diffuser
  const df=new THREE.Mesh(new THREE.BoxGeometry(1.94,0.20,0.90),carbon);
  df.position.set(0,0.22,-1.92); df.rotation.x=0.42; car.add(df);
  for(let k=-3;k<=3;k++) {
    const fn=new THREE.Mesh(new THREE.BoxGeometry(0.035,0.14,0.72),carbon);
    fn.position.set(k*0.28,0.22,-1.88); fn.rotation.x=0.40; car.add(fn);
  }

  // ── QUAD EXHAUST (central) ──
  [-0.40,-0.14,0.14,0.40].forEach(x=>{
    cyl(0.054,0.064,0.30,10,chrome,x,0.24,-2.21,Math.PI/2,0,0);
    cyl(0.036,0.036,0.32,8,new THREE.MeshStandardMaterial({color:0x050505}),x,0.24,-2.23,Math.PI/2,0,0);
  });

  // ── REAR WING (large GT-style) ──
  b(2.24, 0.065, 0.65, carbon,  0, 1.22, -1.60);     // main blade
  b(2.24, 0.10,  0.04, carbon,  0, 1.28, -1.92);     // gurney
  b(0.060, 0.38, 0.75, carbon, -1.12, 1.00, -1.60);  // endplate L
  b(0.060, 0.38, 0.75, carbon,  1.12, 1.00, -1.60);  // endplate R
  [-0.48,0.48].forEach(x=>b(0.042,0.38,0.052,chrome,x,0.88,-1.60)); // swan necks

  // ── MIRRORS ──
  [-1.06,1.06].forEach(x=>b(0.052,0.10,0.26,carbon,x,0.78,0.55));

  // ── FERRARI GOLD BADGE ──
  b(0.10,0.018,0.13,gold,0,0.36,2.00);

  // ── WHEELS (5-spoke Y rim like Ferrari) ──
  const wheels=[];
  [[-1.12,1.40,true],[1.12,1.40,true],[-1.12,-1.40,false],[1.12,-1.40,false]]
    .forEach(([wx,wz,front])=>{
      const wg=new THREE.Group();

      // Low-profile wide tire
      const tireMesh=new THREE.Mesh(new THREE.CylinderGeometry(0.38,0.38,0.29,24),tire);
      tireMesh.rotation.z=Math.PI/2; tireMesh.castShadow=true; wg.add(tireMesh);

      // 5-spoke rim
      const rimMesh=new THREE.Mesh(new THREE.CylinderGeometry(0.295,0.295,0.31,5),rim);
      rimMesh.rotation.z=Math.PI/2; wg.add(rimMesh);

      // Outer lip (chrome ring)
      const lip=new THREE.Mesh(new THREE.CylinderGeometry(0.370,0.370,0.045,24),chrome);
      lip.rotation.z=Math.PI/2; wg.add(lip);

      // Gold centre cap
      const cap=new THREE.Mesh(new THREE.CylinderGeometry(0.058,0.058,0.33,8),gold);
      cap.rotation.z=Math.PI/2; wg.add(cap);

      // Red Brembo caliper
      const calMat=new THREE.MeshStandardMaterial({color:0xcc0000,roughness:0.4});
      const cal=new THREE.Mesh(new THREE.BoxGeometry(0.065,0.13,0.22),calMat);
      cal.position.set(wx>0?0.10:-0.10,-0.10,0.06); wg.add(cal);
      // Caliper "BREMBO" accent
      const cala=new THREE.Mesh(new THREE.BoxGeometry(0.035,0.06,0.10),gold);
      cala.position.set(wx>0?0.13:-0.13,-0.10,0.06); wg.add(cala);

      wg.position.set(wx,0.38,wz);
      wg.userData.front=front;
      car.add(wg);
      wheels.push(wg);
    });

  return { car, wheels };
}

const { car: carGroup, wheels } = buildCar();
scene.add(carGroup);

// ── PLACE CAR ─────────────────────────────────────────────────────────────────
const startPt=roadPts[0].clone();
const startTan=roadTans[0];
const startHeading=Math.atan2(startTan.x,startTan.z);
carGroup.position.set(startPt.x,0.38,startPt.z);
carGroup.rotation.y=startHeading;
camera.position.set(startPt.x-Math.sin(startHeading)*14,startPt.y+5,startPt.z-Math.cos(startHeading)*14);
camera.lookAt(startPt.x,1,startPt.z);

// ── PHYSICS ───────────────────────────────────────────────────────────────────
const ph={
  heading:startHeading,speed:0,wheelRot:0,
  atStart:false,lapStart:null,lapTime:0,bestLap:Infinity,lap:1,
  lastCollide:0,offRoad:false
};

const keys={};
window.addEventListener('keydown',e=>{keys[e.code]=true;if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.code))e.preventDefault();});
window.addEventListener('keyup',e=>{keys[e.code]=false;});

// ── AUDIO ─────────────────────────────────────────────────────────────────────
let actx,engOsc1,engOsc2,engGain,audioOn=false;

function startAudio(){
  if(actx)return;
  actx=new(window.AudioContext||window.webkitAudioContext)();
  engGain=actx.createGain(); engGain.gain.value=0.06;
  const lpf=actx.createBiquadFilter(); lpf.type='lowpass'; lpf.frequency.value=900;
  lpf.connect(engGain); engGain.connect(actx.destination);
  engOsc1=actx.createOscillator(); engOsc1.type='sawtooth'; engOsc1.frequency.value=80;
  engOsc1.connect(lpf); engOsc1.start();
  engOsc2=actx.createOscillator(); engOsc2.type='square'; engOsc2.frequency.value=160;
  engOsc2.connect(lpf); engOsc2.start();
  audioOn=true;
}

function updateEngine(speed,acc){
  if(!audioOn)return;
  const t=actx.currentTime, f=60+Math.abs(speed)*4.8;
  const vol=0.03+(Math.abs(speed)/MAX_SPEED)*0.11+(acc?0.05:0);
  engOsc1.frequency.setTargetAtTime(f,t,0.08);
  engOsc2.frequency.setTargetAtTime(f*2.05,t,0.08);
  engGain.gain.setTargetAtTime(vol,t,0.08);
}

function playNoise(dur,gain,maxF=500){
  if(!actx)return;
  const len=Math.floor(actx.sampleRate*dur);
  const buf=actx.createBuffer(1,len,actx.sampleRate);
  const d=buf.getChannelData(0);
  for(let i=0;i<len;i++) d[i]=(Math.random()*2-1)*Math.pow(1-i/len,1.3);
  const src=actx.createBufferSource(); src.buffer=buf;
  const lpf=actx.createBiquadFilter(); lpf.type='lowpass'; lpf.frequency.value=maxF;
  const g=actx.createGain(); g.gain.value=gain;
  src.connect(lpf); lpf.connect(g); g.connect(actx.destination); src.start();
}

// ── HUD ───────────────────────────────────────────────────────────────────────
const speedEl=document.getElementById('speed');
const vbarEl=document.getElementById('vbar');
const lapTimeEl=document.getElementById('lap-time');
const bestLapEl=document.getElementById('best-lap');
const lapCountEl=document.getElementById('lap-count');
const offRoadEl=document.getElementById('offroad');
let gameOn=false;

document.getElementById('start-btn').addEventListener('click',()=>{
  startAudio();
  document.getElementById('overlay').style.display='none';
  gameOn=true;
  ph.lapStart=performance.now();
});

// ── UPDATE ────────────────────────────────────────────────────────────────────
function update(dt){
  if(!gameOn)return;
  const acc=keys['ArrowUp']||keys['KeyW'],brk=keys['ArrowDown']||keys['KeyS'];
  const lft=keys['ArrowLeft']||keys['KeyA'],rgt=keys['ArrowRight']||keys['KeyD'];

  if(acc) ph.speed=Math.min(ph.speed+ACCEL*dt,MAX_SPEED);
  else if(brk) ph.speed=Math.max(ph.speed-BRAKE_FORCE*dt,-MAX_SPEED*0.30);
  ph.speed*=Math.pow(FRICTION,dt*60);
  if(Math.abs(ph.speed)<0.05) ph.speed=0;

  // Speed-sensitive steering (less bite at very high speed)
  const grip=Math.min(Math.abs(ph.speed)/8,1)*Math.sign(ph.speed);
  const steerFactor=0.038*(1-Math.abs(ph.speed)/MAX_SPEED*0.35);
  if(lft) ph.heading+=steerFactor*grip*dt*60;
  if(rgt) ph.heading-=steerFactor*grip*dt*60;

  carGroup.position.x+=Math.sin(ph.heading)*ph.speed*dt;
  carGroup.position.z+=Math.cos(ph.heading)*ph.speed*dt;
  carGroup.rotation.y=ph.heading;

  // Road boundary
  const ri=closestRoad(carGroup.position);
  ph.offRoad=ri.dist>ROAD_WIDTH/2+1.2;
  if(ph.offRoad){
    const perp=new THREE.Vector3(-ri.tan.z,0,ri.tan.x).normalize();
    const off=new THREE.Vector3(carGroup.position.x-ri.pt.x,0,carGroup.position.z-ri.pt.z);
    const pd=off.dot(perp);
    const over=Math.abs(pd)-(ROAD_WIDTH/2+0.8);
    if(over>0){
      carGroup.position.x-=perp.x*over*Math.sign(pd);
      carGroup.position.z-=perp.z*over*Math.sign(pd);
      ph.speed*=0.55;
      const now=performance.now();
      if(Math.abs(ph.speed)>8&&now-ph.lastCollide>600){playNoise(0.45,0.6,340);ph.lastCollide=now;}
    }
    ph.speed*=0.96;
  }

  carGroup.position.y=ri.dist<ROAD_WIDTH/2+2?0.38:terrainH(carGroup.position.x,carGroup.position.z)+0.38;

  // Body tilt (Ferrari-style aggressive under-braking nose dive)
  carGroup.rotation.x=THREE.MathUtils.lerp(carGroup.rotation.x,acc?-0.025:brk?0.055:0,0.10);
  carGroup.rotation.z=THREE.MathUtils.lerp(carGroup.rotation.z,
    (lft?0.038:rgt?-0.038:0)*Math.min(Math.abs(ph.speed)/10,1),0.12);

  // Wheels
  ph.wheelRot+=ph.speed*dt*0.90;
  wheels.forEach(wg=>{
    wg.children[0].rotation.x=ph.wheelRot;
    wg.children[1].rotation.x=ph.wheelRot;
    if(wg.userData.front) wg.rotation.y=lft?0.26:rgt?-0.26:0;
  });

  updateEngine(ph.speed,acc);
  if((lft||rgt)&&Math.abs(ph.speed)>20&&Math.random()<0.016) playNoise(0.18,0.10,1100);

  // HUD
  speedEl.textContent=Math.round(Math.abs(ph.speed)*3.6);
  vbarEl.style.height=(Math.abs(ph.speed)/MAX_SPEED*100)+'%';
  offRoadEl.style.opacity=ph.offRoad?'1':'0';
  ph.lapTime=(performance.now()-ph.lapStart)/1000;
  lapTimeEl.textContent=fmtT(ph.lapTime);

  // Lap detection
  const dx=carGroup.position.x-roadPts[0].x,dz=carGroup.position.z-roadPts[0].z;
  if(Math.sqrt(dx*dx+dz*dz)<5&&!ph.atStart&&ph.lapTime>8){
    ph.atStart=true; ph.lap++; lapCountEl.textContent=ph.lap;
    const isNew=ph.lapTime<ph.bestLap;
    if(isNew){ph.bestLap=ph.lapTime;bestLapEl.textContent=fmtT(ph.bestLap);
      gsap.fromTo(bestLapEl,{scale:1.5,color:'#00ff88'},{scale:1,color:'#ffd700',duration:0.8});}
    gsap.fromTo(lapCountEl,{scale:1.8},{scale:1,duration:0.5,ease:'back.out(2)'});
    ph.lapStart=performance.now();
  }
  if(Math.sqrt(dx*dx+dz*dz)>9) ph.atStart=false;
}

function fmtT(s){const m=Math.floor(s/60);return`${m}:${(s%60).toFixed(2).padStart(5,'0')}`;}

// ── CAMERA ────────────────────────────────────────────────────────────────────
function updateCam(){
  const sinH=Math.sin(ph.heading),cosH=Math.cos(ph.heading);
  const dist=11+Math.abs(ph.speed)*0.12, height=3.8+Math.abs(ph.speed)*0.035;
  camera.position.lerp(
    new THREE.Vector3(carGroup.position.x-sinH*dist,carGroup.position.y+height,carGroup.position.z-cosH*dist),
    0.08
  );
  camera.lookAt(carGroup.position.x+sinH*9,carGroup.position.y+0.8,carGroup.position.z+cosH*9);
}

window.addEventListener('resize',()=>{
  camera.aspect=window.innerWidth/window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth,window.innerHeight);
});

// ── RENDER LOOP ───────────────────────────────────────────────────────────────
let prev=performance.now();
function loop(){
  requestAnimationFrame(loop);
  const now=performance.now(), dt=Math.min((now-prev)/1000,0.05); prev=now;
  waterUniforms.time.value=now*0.001;  // animate water
  update(dt); updateCam();
  renderer.render(scene,camera);
}
loop();
