import * as THREE from './three.module.min.js?v=99';
import { createMatch, step, countAlive, WEAPONS, WORLD, HALF, RARITY, AREAS, areaAt, mulberry32, hasLineOfSight, PISTOL_RESERVE } from './sim.js?v=107';
import { loadProfile, saveProfile, recordMatch, signInWithGoogle, googleConfigured } from './auth.js?v=99';
import { GLTFLoader } from './GLTFLoader.js?v=99';
import { clone as cloneSkeleton } from './SkeletonUtils.js?v=99';
import { mergeGeometries } from './BufferGeometryUtils.js?v=99';
import { createNet, normaliseCode } from './net.js?v=107';

// ---------------------------------------------------------------- setup
const canvas = document.getElementById('game');
const el = (id) => document.getElementById(id);
const ui = {
  alive: el('alive'), zone: el('zonechip'), kills: el('kills'), feed: el('feed'),
  hp: el('hpfill'), ap: el('apfill'), hpnum: el('hpnum'),
  wname: el('wname'), wammo: el('wammo'), hint: el('hint'),
  vignette: el('vignette'), hitmark: el('hitmark'),
  start: el('start'), end: el('end'), endtitle: el('endtitle'), endstats: el('endstats'),
  play: el('playbtn'), again: el('againbtn'), keyhint: el('keyhint'), loading: el('loading'),
  whoami: el('whoami'), google: el('googlebtn'), note: el('authnote'), career: el('careerstats'),
  minimap: el('minimap'), areaname: el('areaname'),
};
const mapCtx = ui.minimap ? ui.minimap.getContext('2d') : null;

let profile = loadProfile();

function paintProfile() {
  if (!ui.whoami) return;
  ui.whoami.textContent = profile.kind === 'google' ? (profile.email || profile.name) : profile.name;
  ui.google.textContent = profile.kind === 'google' ? 'Signed in' : 'Sign in with Google';
  ui.google.disabled = profile.kind === 'google';
  if (profile.kind === 'google') ui.note.classList.add('hidden');
}

function paintCareer() {
  const s = profile.stats;
  ui.career.innerHTML = `<b>${s.matches}</b> matches · <b>${s.wins}</b> wins · <b>${s.kills}</b> knockouts` +
    (s.bestRank ? ` · best <b>#${s.bestRank}</b>` : '');
}

const touchParam = new URLSearchParams(location.search).get('touch');
const isTouch = touchParam === '1' ? true
  : touchParam === '0' ? false
  : (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) || 'ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight, false);
renderer.toneMapping = THREE.NoToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const SKY = 0xc9d6dc;
scene.background = new THREE.Color(SKY);
scene.fog = new THREE.Fog(SKY, 90, 230);

renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 1600);

scene.add(new THREE.HemisphereLight(0xa9c6ff, 0x8a8a72, 3.2));
const sun = new THREE.DirectionalLight(0xffe8c8, 2.0);
sun.position.set(70, 120, 40);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -26;
sun.shadow.camera.right = 26;
sun.shadow.camera.top = 26;
sun.shadow.camera.bottom = -26;
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 260;
sun.shadow.bias = -0.0012;
sun.shadow.normalBias = 0.02;
scene.add(sun);
scene.add(sun.target);

// sky dome so the horizon is not a flat band of colour
function skyTexture() {
  const c = document.createElement('canvas');
  c.width = 8; c.height = 256;
  const g = c.getContext('2d');
  const grad = g.createLinearGradient(0, 0, 0, 256);
  grad.addColorStop(0, '#356aa4');
  grad.addColorStop(0.42, '#7ba6cc');
  grad.addColorStop(0.74, '#c2d2da');
  grad.addColorStop(1, '#d6dee2');
  g.fillStyle = grad;
  g.fillRect(0, 0, 8, 256);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
const skyDome = new THREE.Mesh(
  new THREE.SphereGeometry(1100, 24, 16),
  new THREE.MeshBasicMaterial({ map: skyTexture(), side: THREE.BackSide, fog: false, depthWrite: false })
);
skyDome.renderOrder = -1;
scene.add(skyDome);

// distant treeline: a low ring of jagged silhouettes just inside the fog, so the horizon is a
// soft edge rather than a flat line where the ground meets the sky
function buildHorizon() {
  const R = 178, N = 132, rnd = mulberry32(90210);
  const H = [];
  for (let i = 0; i <= N; i++) {
    const a = (i % N) / N * Math.PI * 2;
    const h = 6 + 5 * Math.sin(a * 3.1) + 3.4 * Math.sin(a * 7.7 + 1.3) + 2.6 * Math.sin(a * 23.0 + 0.7) + rnd() * 5.5;
    H.push(Math.max(3.5, h));
  }
  const pos = [], idx = [];
  for (let i = 0; i < N; i++) {
    const a0 = i / N * Math.PI * 2, a1 = (i + 1) / N * Math.PI * 2;
    const x0 = Math.cos(a0) * R, z0 = Math.sin(a0) * R;
    const x1 = Math.cos(a1) * R, z1 = Math.sin(a1) * R;
    const b = pos.length / 3;
    pos.push(x0, -1, z0, x1, -1, z1, x1, H[i + 1], z1, x0, H[i], z0);
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const ring = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0x5d7a5f, side: THREE.DoubleSide }));
  ring.frustumCulled = false;
  ring.userData.horizon = true;
  scene.add(ring);
  horizonMesh = ring;
}
buildHorizon();

// draw a radial blob wrapped across the tile edges, so the repeated tile has no seam
function wrapBlob(g, S, x, y, r, c0, c1) {
  const xs = x < r ? [0, S] : x > S - r ? [0, -S] : [0];
  const ys = y < r ? [0, S] : y > S - r ? [0, -S] : [0];
  for (const dx of xs) for (const dy of ys) {
    const grad = g.createRadialGradient(x + dx, y + dy, 0, x + dx, y + dy, r);
    grad.addColorStop(0, c0);
    grad.addColorStop(1, c1);
    g.fillStyle = grad;
    g.beginPath(); g.arc(x + dx, y + dy, r, 0, Math.PI * 2); g.fill();
  }
}

// ---------------------------------------------------------------- ground
// fine scale: grass grain and dirt, tiled every ~34m
function groundTexture() {
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.fillStyle = '#66744a';
  g.fillRect(0, 0, S, S);
  // soft dirt patches
  for (let i = 0; i < 60; i++) {
    const x = Math.random() * S, y = Math.random() * S, r = 30 + Math.random() * 150;
    wrapBlob(g, S, x, y, r, 'rgba(112,98,70,0.30)', 'rgba(112,98,70,0)');
  }
  // patches of lusher and drier grass
  for (let i = 0; i < 40; i++) {
    const x = Math.random() * S, y = Math.random() * S, r = 24 + Math.random() * 90;
    const lush = Math.random() < 0.5;
    wrapBlob(g, S, x, y, r, lush ? 'rgba(84,110,58,0.34)' : 'rgba(132,128,84,0.26)', 'rgba(0,0,0,0)');
  }
  // grass grain
  for (let i = 0; i < 26000; i++) {
    const x = Math.random() * S, y = Math.random() * S;
    const v = Math.random();
    g.fillStyle = v < 0.40 ? 'rgba(64,78,46,0.45)' : v < 0.74 ? 'rgba(104,118,68,0.38)' : 'rgba(136,134,88,0.26)';
    g.fillRect(x, y, 1 + Math.random() * 2, 1 + Math.random() * 5);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set((WORLD * 3) / 34, (WORLD * 3) / 34);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return tex;
}

// coarse scale: broad dry/dark patches over the whole map, so the tiling does not read
function groundOverlayTexture() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  g.clearRect(0, 0, S, S);
  for (let i = 0; i < 46; i++) {
    const x = Math.random() * S, y = Math.random() * S, r = 50 + Math.random() * 130;
    const dry = Math.random() < 0.5;
    wrapBlob(g, S, x, y, r, dry ? 'rgba(150,136,96,0.16)' : 'rgba(66,84,48,0.13)', 'rgba(0,0,0,0)');
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set((WORLD * 3) / 220, (WORLD * 3) / 220);
  tex.center.set(0.5, 0.5);
  tex.rotation = Math.PI / 6;   // 30 deg, so any residual seam does not line up with the fine tile
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(WORLD * 3, WORLD * 3),
  new THREE.MeshLambertMaterial({ map: groundTexture() })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
scene.add(ground);

const groundOverlay = new THREE.Mesh(
  new THREE.PlaneGeometry(WORLD * 3, WORLD * 3),
  new THREE.MeshLambertMaterial({
    map: groundOverlayTexture(), transparent: true, depthWrite: false, opacity: 0.55,
    polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  })
);
groundOverlay.rotation.x = -Math.PI / 2;
groundOverlay.position.y = 0.012;
scene.add(groundOverlay);

// ---------------------------------------------------------------- props (instanced)
const boxGeo = new THREE.BoxGeometry(1, 1, 1);
const matWhite = () => new THREE.MeshLambertMaterial({ color: 0xffffff });
const tmpMat = new THREE.Matrix4();
const lootMat = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const col = new THREE.Color();

let rockBoxMesh = null, medCrossMesh = null, lootShadowMesh = null, barrelHoopMesh = null, crateSlatMesh = null, winFrame = null, winSill = null, floorBand = null, signMark = null;
let obstaclesMesh = null, treesTrunk = null, treesLeaf = null, lootMesh = null, bushMesh = null, rockMesh = null, plinthMesh = null;
let clutterBar = null, clutterPal = null, clutterCrate = null, tuftMesh = null, clutterShadowMesh = null;
var horizonMesh;   // the distant treeline; follows the camera so it stays distant. No initialiser:
// this statement runs after buildHorizon() has already assigned it, and `= null` would wipe it.
const lootByKind = {};   // kind -> { mesh, cap }
let shadowMesh = null, ringMesh = null, glooMesh = null;
const MAX_GLOO = 14;
let charTemplate = null;
const chars = [];
let zoneWall = null, zoneRing = null, nextRing = null, tracerLines = null;
const MAX_TRACERS = 220;

// solid palette: lightened so a face in shade still reads near sRGB 115-125
const PALETTE = {
  building: 0xe2dbcc, container: 0xe0ac7a, rock: 0x9b998f,
  temple: 0xe0d6c1, pillar: 0xd2c7b0, stall: 0xcc9a64, bund: 0x6f7554,
  tank: 0xc7ccc3, ramp: 0xaea696, fallback: 0xcfc9bc,
};


// facade detail: windows, doors and a sign strip, all instanced (one draw call each)
let facadeWin = null, facadeDoor = null, facadeSign = null, capMesh = null;
const SIGN_COLORS = [0xb4553f, 0x3f6b8a, 0x8a6b3f, 0x5a7a4a, 0x8a4a6a];

function buildFacades(m) {
  const wins = [], doors = [], signs = [], frames = [], sills = [], bands = [], marks = [];
  for (const o of m.obstacles) {
    if (o.kind !== 'building' && o.kind !== 'container' && o.kind !== 'stall' && o.kind !== 'temple') continue;
    if (o.h < 2.4 || o.w < 2.4 || o.d < 2.4) continue;
    const faces = [
      { n: [0, -1], width: o.w }, { n: [0, 1], width: o.w },
      { n: [-1, 0], width: o.d }, { n: [1, 0], width: o.d },
    ];
    for (const f of faces) {
      const alongX = f.n[0] === 0;
      const usable = f.width - 1.9;
      if (usable < 1.1) continue;
      const cols = Math.max(1, Math.round(usable / 3.2));
      const step = usable / cols;
      const ox = alongX ? 0 : f.n[0] * (o.w / 2 + 0.05);
      const oz = alongX ? f.n[1] * (o.d / 2 + 0.05) : 0;
      const hasDoor = (f.n[0] === -1 || f.n[1] === -1) && o.h >= 3.0 && f.width >= 3.0;
      const firstY = o.h < 4.4 ? Math.max(1.05, o.h * 0.42) : 2.0;
      for (let fi = 0; fi < 4; fi++) {
        const y = firstY + fi * 2.4;
        if (y + 0.6 > o.h - 0.3) break;
        for (let ci = 0; ci < cols; ci++) {
          const t = -f.width / 2 + 1.1 + step * (ci + 0.5);
          // leave the doorway clear on the ground floor: the team asked for the crowding to go
          if (hasDoor && fi === 0 && Math.abs(t) < 1.8) continue;
          wins.push({
            x: o.x + (alongX ? t : ox), y, z: o.z + (alongX ? oz : t),
            nx: f.n[0], nz: f.n[1], lit: m.rand() < 0.12,
          });
          frames.push({
            x: o.x + (alongX ? t : ox * 0.40), y, z: o.z + (alongX ? oz * 0.40 : t),
            nx: f.n[0], nz: f.n[1],
          });
          sills.push({
            x: o.x + (alongX ? t : ox * 1.012), y: y - 0.68, z: o.z + (alongX ? oz * 1.012 : t),
            nx: f.n[0], nz: f.n[1],
          });
        }
      }
      // door and sign only on the shaded faces, which is where the player usually looks
      if (hasDoor) {
        doors.push({ x: o.x + (alongX ? 0 : ox * 1.004), y: 1.15, z: o.z + (alongX ? oz * 1.004 : 0), nx: f.n[0], nz: f.n[1] });
        signs.push({
          x: o.x + (alongX ? 0 : ox * 1.01), y: 2.85, z: o.z + (alongX ? oz * 1.01 : 0),
          nx: f.n[0], nz: f.n[1],
          c: SIGN_COLORS[Math.floor(m.rand() * SIGN_COLORS.length) % SIGN_COLORS.length],
        });
        marks.push({
          x: o.x + (alongX ? 0 : ox * 1.02), y: 2.85, z: o.z + (alongX ? oz * 1.02 : 0),
          nx: f.n[0], nz: f.n[1],
        });
      }
    }
  }

  const place = (mesh, list, w, h, dy) => {
    if (!list.length) return;
    const q = new THREE.Quaternion();
    const v = new THREE.Vector3();
    const sc = new THREE.Vector3(1, 1, 1);
    const mm = new THREE.Matrix4();
    list.forEach((it, i) => {
      q.setFromAxisAngle(UP, Math.atan2(it.nx, it.nz));
      v.set(it.x, it.y, it.z);
      mm.compose(v, q, sc);
      mesh.setMatrixAt(i, mm);
      if (it.c !== undefined) mesh.setColorAt(i, col.setHex(it.c));
      else if (it.lit !== undefined) mesh.setColorAt(i, col.setHex(it.lit ? 0xffdca6 : 0x2f3944));
    });
    mesh.count = list.length;
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.frustumCulled = false;
    mesh.receiveShadow = true;
    scene.add(mesh);
  };

  // parapet: a thin darker coping on top of every boxy structure, so a bare box still has an edge
  const caps = m.obstacles.filter((o) => o.kind !== 'rock' && o.kind !== 'bund' && o.h >= 2);
  if (caps.length) {
    capMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0x8d877b }), caps.length);
    caps.forEach((o, i) => {
      tmpQ.identity();
      tmpV.set(o.x, o.h + 0.09, o.z);
      tmpS.set(o.w + 0.22, 0.18, o.d + 0.22);
      tmpMat.compose(tmpV, tmpQ, tmpS);
      capMesh.setMatrixAt(i, tmpMat);
    });
    capMesh.instanceMatrix.needsUpdate = true;
    capMesh.castShadow = true;
    capMesh.receiveShadow = true;
    scene.add(capMesh);
  }

  for (const o of m.obstacles) {
    if (o.kind !== 'building' && o.kind !== 'container' && o.kind !== 'temple') continue;
    if (o.h < 3.2) continue;
    // floor lines sit between the window rows, never across them: rows start at firstY and
    // step 2.4m, and a window frame reaches 0.69m below its centre
    // no band at the base: it ran straight across the doorway, which is the same bug as the
    // ledges across the windows. Floor lines only, and only between the window rows.
    const firstY = o.h < 4.4 ? Math.max(1.05, o.h * 0.42) : 2.0;
    for (let y = firstY - 0.86; y < o.h - 0.6; y += 2.4) {
      if (y < 0.95) continue;
      bands.push({ x: o.x, y, z: o.z, w: o.w, d: o.d });
    }
  }
  if (bands.length) {
    floorBand = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ color: 0xb3ac9d }), bands.length);
    bands.forEach((b, i) => {
      tmpQ.identity();
      tmpV.set(b.x, b.y, b.z);
      tmpS.set(b.w + 0.14, 0.11, b.d + 0.14);
      tmpMat.compose(tmpV, tmpQ, tmpS);
      floorBand.setMatrixAt(i, tmpMat);
    });
    floorBand.instanceMatrix.needsUpdate = true;
    floorBand.receiveShadow = true;
    scene.add(floorBand);
  }
  if (frames.length) {
    winFrame = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.18, 1.38), new THREE.MeshLambertMaterial({ color: 0xd9d3c4 }), frames.length);
    place(winFrame, frames);
  }
  if (sills.length) {
    winSill = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.22, 0.14), new THREE.MeshLambertMaterial({ color: 0xcfc8b8 }), sills.length);
    place(winSill, sills);
  }
  if (marks.length) {
    // the bar over the door carries a word: a blank white bar read as an unfinished asset
    const signTex = (() => {
      const c = document.createElement('canvas');
      c.width = 256; c.height = 48;
      const g = c.getContext('2d');
      g.fillStyle = '#e8e2d2'; g.fillRect(0, 0, 256, 48);
      g.fillStyle = '#161a14'; g.font = 'bold 38px Arial, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText('SUPPLY', 128, 25);
      const t = new THREE.CanvasTexture(c);
      t.anisotropy = 4;
      return t;
    })();
    signMark = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.5, 0.26), new THREE.MeshLambertMaterial({ map: signTex }), marks.length);
    place(signMark, marks);
  }
  if (wins.length) {
    facadeWin = new THREE.InstancedMesh(new THREE.PlaneGeometry(0.95, 1.15), matWhite(), wins.length);
    place(facadeWin, wins);
  }
  if (doors.length) {
    facadeDoor = new THREE.InstancedMesh(new THREE.PlaneGeometry(1.5, 2.3), new THREE.MeshLambertMaterial({ color: 0x33302c }), doors.length);
    place(facadeDoor, doors);
  }
  if (signs.length) {
    facadeSign = new THREE.InstancedMesh(new THREE.PlaneGeometry(2.8, 0.55), matWhite(), signs.length);
    place(facadeSign, signs);
  }
}

function buildProps(m) {
  // obstacles. Rocks are boulders: a flat grey box of a "rock" was the biggest remaining toy tell,
  // so they get an irregular polyhedron instead. Collision still uses the box in sim.js.
  const boxes = m.obstacles.filter((o) => o.kind !== 'rock');
  const boulders = m.obstacles.filter((o) => o.kind === 'rock');
  obstaclesMesh = new THREE.InstancedMesh(boxGeo, matWhite(), Math.max(1, boxes.length));
  boxes.forEach((o, i) => {
    tmpV.set(o.x, o.h / 2, o.z);
    tmpS.set(o.w, o.h, o.d);
    tmpMat.compose(tmpV, tmpQ.identity(), tmpS);
    obstaclesMesh.setMatrixAt(i, tmpMat);
    obstaclesMesh.setColorAt(i, col.setHex(PALETTE[o.kind] || PALETTE.fallback));
  });
  obstaclesMesh.count = boxes.length;
  if (obstaclesMesh.instanceColor) obstaclesMesh.instanceColor.needsUpdate = true;
  const rndR = mulberry32(31415);
  const ROCK_COLS = [0x8a8375, 0x7d7768, 0x948c7c, 0x726c60];
  const rndRJ = mulberry32(2718);
  const rockGeo = (() => {
    const g = new THREE.IcosahedronGeometry(0.62, 1);
    const pos = g.attributes.position;
    // the icosahedron is non-indexed, so the same corner appears in several triangles: jitter each
    // unique corner once and reuse it, or the surface tears into spikes
    const seen = new Map();
    for (let i = 0; i < pos.count; i++) {
      const key = pos.getX(i).toFixed(3) + ',' + pos.getY(i).toFixed(3) + ',' + pos.getZ(i).toFixed(3);
      let f = seen.get(key);
      if (f === undefined) { f = [0.86 + rndRJ() * 0.28, 0.84 + rndRJ() * 0.3]; seen.set(key, f); }
      pos.setXYZ(i, pos.getX(i) * f[0], pos.getY(i) * f[0] * f[1], pos.getZ(i) * f[0]);
    }
    pos.needsUpdate = true;
    g.computeVertexNormals();
    return g;
  })();
  rockBoxMesh = new THREE.InstancedMesh(rockGeo, new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), Math.max(1, boulders.length));
  boulders.forEach((o, i) => {
    tmpQ.setFromAxisAngle(UP, rndR() * 6.28);
    // base sits below ground level so no edge shows at the grass line
    tmpV.set(o.x, o.h * 0.30, o.z);
    tmpS.set(o.w * 0.92, o.h * 1.05, o.d * 0.92);
    tmpMat.compose(tmpV, tmpQ, tmpS);
    rockBoxMesh.setMatrixAt(i, tmpMat);
    rockBoxMesh.setColorAt(i, col.setHex(ROCK_COLS[i % ROCK_COLS.length]));
  });
  rockBoxMesh.count = boulders.length;
  rockBoxMesh.instanceMatrix.needsUpdate = true;
  if (rockBoxMesh.instanceColor) rockBoxMesh.instanceColor.needsUpdate = true;
  rockBoxMesh.castShadow = true;
  rockBoxMesh.receiveShadow = true;
  scene.add(rockBoxMesh);
  obstaclesMesh.instanceMatrix.needsUpdate = true;
  if (obstaclesMesh.instanceColor) obstaclesMesh.instanceColor.needsUpdate = true;
  obstaclesMesh.castShadow = true;
  obstaclesMesh.receiveShadow = true;
  scene.add(obstaclesMesh);

  // a dark plinth at the base of every solid: cheap contact grounding
  const plinthOf = m.obstacles.filter((o) => o.kind !== 'rock');
  plinthMesh = new THREE.InstancedMesh(boxGeo, matWhite(), Math.max(1, plinthOf.length));
  plinthOf.forEach((o, i) => {
    tmpV.set(o.x, 0.1, o.z);
    tmpS.set(o.w * 1.05, 0.2, o.d * 1.05);
    tmpMat.compose(tmpV, tmpQ.identity(), tmpS);
    plinthMesh.setMatrixAt(i, tmpMat);
    plinthMesh.setColorAt(i, col.setHex(PALETTE[o.kind] || PALETTE.fallback).multiplyScalar(0.45));
  });
  plinthMesh.count = plinthOf.length;
  plinthMesh.instanceMatrix.needsUpdate = true;
  if (plinthMesh.instanceColor) plinthMesh.instanceColor.needsUpdate = true;
  plinthMesh.receiveShadow = true;
  scene.add(plinthMesh);

  buildFacades(m);

  // trees: a tapered bark trunk plus a cluster of faceted foliage blobs, so the crown
  // reads as leaves rather than as a single cone. All instanced: two draw calls.
  const BLOBS = 5;
  const LEAF_COLS = [0x4a6b3c, 0x557844, 0x426036, 0x628a4a];
  treesTrunk = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.14, 0.28, 3.3, 6),
    new THREE.MeshLambertMaterial({ color: 0x6b4f32 }), m.trees.length);
  treesLeaf = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(1, 1),
    new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }), m.trees.length * BLOBS);
  let leafN = 0;
  m.trees.forEach((t, i) => {
    const s = t.s;
    tmpQ.setFromAxisAngle(UP, i * 1.7);
    tmpV.set(t.x, 1.65 * s, t.z);
    tmpS.set(s, s, s);
    tmpMat.compose(tmpV, tmpQ, tmpS);
    treesTrunk.setMatrixAt(i, tmpMat);
    const crown = 3.45 * s;
    for (let b = 0; b < BLOBS; b++) {
      const ang = i * 1.7 + (b / BLOBS) * Math.PI * 2;
      const rad = (b === 0 ? 0 : 0.52 + 0.22 * ((i + b) % 3)) * s;
      const r = (b === 0 ? 1.38 : 0.80 + 0.34 * ((i * 3 + b) % 4)) * s;
      const y = crown + (b === 0 ? 0.5 : (b % 2 ? -0.2 : 0.3)) * s;
      tmpQ.setFromAxisAngle(UP, ang * 1.9);
      tmpV.set(t.x + Math.cos(ang) * rad, y, t.z + Math.sin(ang) * rad);
      tmpS.set(r, r * 0.84, r);
      tmpMat.compose(tmpV, tmpQ, tmpS);
      treesLeaf.setMatrixAt(leafN, tmpMat);
      treesLeaf.setColorAt(leafN, col.setHex(LEAF_COLS[(i + b) % LEAF_COLS.length]));
      leafN++;
    }
  });
  treesLeaf.count = leafN;
  treesTrunk.instanceMatrix.needsUpdate = true;
  treesLeaf.instanceMatrix.needsUpdate = true;
  if (treesLeaf.instanceColor) treesLeaf.instanceColor.needsUpdate = true;
  treesTrunk.castShadow = true; treesLeaf.castShadow = true;
  scene.add(treesTrunk, treesLeaf);

  // bushes and small rocks (decor, no collision)
  const bushes = m.scatter.filter((s) => s.kind === 'bush');
  const rocks = m.scatter.filter((s) => s.kind === 'rock');
  bushMesh = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(0.8, 0), new THREE.MeshLambertMaterial({ color: 0x53663f }), bushes.length);
  bushes.forEach((b, i) => {
    tmpQ.setFromAxisAngle(UP, b.rot);
    tmpV.set(b.x, 0.45 * b.s, b.z); tmpS.set(b.s, b.s * 0.8, b.s);
    tmpMat.compose(tmpV, tmpQ, tmpS);
    bushMesh.setMatrixAt(i, tmpMat);
  });
  bushMesh.instanceMatrix.needsUpdate = true;
  bushMesh.castShadow = true;
  scene.add(bushMesh);
  rockMesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(0.6, 0), new THREE.MeshLambertMaterial({ color: 0x84827a }), rocks.length);
  rocks.forEach((r, i) => {
    tmpQ.setFromAxisAngle(UP, r.rot);
    tmpV.set(r.x, 0.25 * r.s, r.z); tmpS.set(r.s, r.s * 0.7, r.s);
    tmpMat.compose(tmpV, tmpQ, tmpS);
    rockMesh.setMatrixAt(i, tmpMat);
  });
  rockMesh.instanceMatrix.needsUpdate = true;
  rockMesh.castShadow = true;
  scene.add(rockMesh);

  // clutter: barrels, pallets and crates against walls, plus grass tufts on the ground.
  // All instanced, none of it collides, and it uses its own PRNG so the seeded world layout
  // downstream of this point is unchanged.
  const rndC = mulberry32(7777);
  const bars = [], pals = [], cras = [];
  const CORNERS = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
  for (const o of m.obstacles) {
    if (o.kind !== 'building' && o.kind !== 'container' && o.kind !== 'stall') continue;
    // cluster the props on the corners: a corner is visible from any side, where a prop on a
    // random face is often behind the wall
    for (const [sx, sz] of CORNERS) {
      if (rndC() > 0.75) continue;
      const cx = o.x + sx * (o.w / 2 + 0.7 + rndC() * 1.0);
      const cz = o.z + sz * (o.d / 2 + 0.7 + rndC() * 1.0);
      const n = 1 + Math.floor(rndC() * 2);
      for (let i = 0; i < n; i++) {
        const x = cx + (rndC() - 0.5) * 1.5;
        const z = cz + (rndC() - 0.5) * 1.5;
        const pick = rndC();
        if (pick < 0.45) bars.push({ x, z, rot: rndC() * 6.28 });
        else if (pick < 0.75) pals.push({ x, z, rot: Math.floor(rndC() * 4) * Math.PI / 2 });
        else cras.push({ x, z, rot: Math.floor(rndC() * 4) * Math.PI / 2, s: 0.75 + rndC() * 0.5 });
      }
    }
  }
  const BARREL_COLS = [0x8a5a3c, 0x4a6b7a, 0x6b7a4a, 0x8a8a86];
  const barrelGeo = new THREE.CylinderGeometry(0.42, 0.42, 1.05, 10);
  barrelGeo.translate(0, 0.525, 0);
  clutterBar = new THREE.InstancedMesh(barrelGeo, matWhite(), Math.max(1, bars.length));
  bars.forEach((b, i) => {
    tmpQ.setFromAxisAngle(UP, b.rot);
    tmpV.set(b.x, 0, b.z); tmpS.set(1, 1, 1);
    tmpMat.compose(tmpV, tmpQ, tmpS);
    clutterBar.setMatrixAt(i, tmpMat);
    clutterBar.setColorAt(i, col.setHex(BARREL_COLS[i % BARREL_COLS.length]));
  });
  clutterBar.count = bars.length;
  clutterBar.instanceMatrix.needsUpdate = true;
  if (clutterBar.instanceColor) clutterBar.instanceColor.needsUpdate = true;
  clutterBar.castShadow = true;
  scene.add(clutterBar);

  const palGeo = mergeGeometries([
    new THREE.BoxGeometry(1.15, 0.13, 0.95).translate(0, 0.115, 0),
    new THREE.BoxGeometry(1.15, 0.05, 0.14).translate(0, 0.025, 0),
  ], false) || new THREE.BoxGeometry(1.15, 0.16, 0.95).translate(0, 0.08, 0);
  clutterPal = new THREE.InstancedMesh(palGeo, new THREE.MeshLambertMaterial({ color: 0x9a7f56 }), Math.max(1, pals.length));
  pals.forEach((b, i) => {
    tmpQ.setFromAxisAngle(UP, b.rot);
    tmpV.set(b.x, 0, b.z); tmpS.set(1, 1, 1);
    tmpMat.compose(tmpV, tmpQ, tmpS);
    clutterPal.setMatrixAt(i, tmpMat);
  });
  clutterPal.count = pals.length;
  clutterPal.instanceMatrix.needsUpdate = true;
  clutterPal.castShadow = true;
  scene.add(clutterPal);

  const crateClutterGeo = new THREE.BoxGeometry(0.72, 0.72, 0.72).translate(0, 0.36, 0);
  clutterCrate = new THREE.InstancedMesh(crateClutterGeo, new THREE.MeshLambertMaterial({ color: 0x9c7442 }), Math.max(1, cras.length));
  cras.forEach((b, i) => {
    tmpQ.setFromAxisAngle(UP, b.rot);
    tmpV.set(b.x, 0, b.z); tmpS.set(b.s, b.s, b.s);
    tmpMat.compose(tmpV, tmpQ, tmpS);
    clutterCrate.setMatrixAt(i, tmpMat);
  });
  clutterCrate.count = cras.length;
  clutterCrate.instanceMatrix.needsUpdate = true;
  clutterCrate.castShadow = true;
  scene.add(clutterCrate);

  // dark hardware, proud of the body: hoops on the barrels, a corner frame on the crates
  const HARDWARE = new THREE.MeshLambertMaterial({ color: 0x3a322a });
  const hoopGeo = mergeGeometries([
    new THREE.CylinderGeometry(0.452, 0.452, 0.10, 10, 1, true).translate(0, 0.27, 0),
    new THREE.CylinderGeometry(0.452, 0.452, 0.10, 10, 1, true).translate(0, 0.78, 0),
  ], false) || new THREE.CylinderGeometry(0.452, 0.452, 0.10, 10, 1, true).translate(0, 0.27, 0);
  barrelHoopMesh = new THREE.InstancedMesh(hoopGeo, HARDWARE, Math.max(1, bars.length));
  bars.forEach((b, i) => {
    tmpQ.setFromAxisAngle(UP, b.rot);
    tmpV.set(b.x, 0, b.z); tmpS.set(1, 1, 1);
    tmpMat.compose(tmpV, tmpQ, tmpS);
    barrelHoopMesh.setMatrixAt(i, tmpMat);
  });
  barrelHoopMesh.count = bars.length;
  barrelHoopMesh.instanceMatrix.needsUpdate = true;
  scene.add(barrelHoopMesh);

  // a crate frame, not plates: corner posts plus a thin rim along the top and bottom edges, a
  // diagonal brace on each face and two plank seams, so it reads as boards instead of a case
  const slat = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; };
  const rim = (y) => [
    slat(0.79, 0.045, 0.045, 0, y, -0.368), slat(0.79, 0.045, 0.045, 0, y, 0.368),
    slat(0.045, 0.045, 0.73, -0.368, y, 0), slat(0.045, 0.045, 0.73, 0.368, y, 0),
  ];
  const diag = (axis, sgn) => {
    const g = new THREE.BoxGeometry(0.74, 0.05, 0.02);
    g.rotateZ(Math.PI / 4);
    if (axis === 'x') g.rotateY(Math.PI / 2);
    g.translate(axis === 'x' ? sgn * 0.366 : 0, 0.36, axis === 'z' ? sgn * 0.366 : 0);
    return g;
  };
  const seamZ = (y, sgn) => slat(0.70, 0.018, 0.01, 0, y, sgn * 0.362);
  const seamX = (y, sgn) => slat(0.01, 0.018, 0.70, sgn * 0.362, y, 0);
  const slatGeo = mergeGeometries([
    ...rim(0.055), ...rim(0.665),
    slat(0.055, 0.72, 0.055, -0.368, 0.36, -0.368), slat(0.055, 0.72, 0.055, 0.368, 0.36, -0.368),
    slat(0.055, 0.72, 0.055, -0.368, 0.36, 0.368), slat(0.055, 0.72, 0.055, 0.368, 0.36, 0.368),
    diag('z', 1), diag('z', -1), diag('x', 1), diag('x', -1),
    seamZ(0.26, 1), seamZ(0.26, -1), seamZ(0.46, 1), seamZ(0.46, -1),
    seamX(0.26, 1), seamX(0.26, -1), seamX(0.46, 1), seamX(0.46, -1),
  ], false) || new THREE.BoxGeometry(0.79, 0.045, 0.045);
  const crateFrame = new THREE.MeshLambertMaterial({ color: 0x4a3626 });
  crateSlatMesh = new THREE.InstancedMesh(slatGeo, crateFrame, Math.max(1, cras.length));
  cras.forEach((b, i) => {
    tmpQ.setFromAxisAngle(UP, b.rot);
    tmpV.set(b.x, 0, b.z); tmpS.set(b.s, b.s, b.s);
    tmpMat.compose(tmpV, tmpQ, tmpS);
    crateSlatMesh.setMatrixAt(i, tmpMat);
  });
  crateSlatMesh.count = cras.length;
  crateSlatMesh.instanceMatrix.needsUpdate = true;
  scene.add(crateSlatMesh);

  // contact shadows under the clutter: without them a barrel or crate reads as hovering
  clutterShadowMesh = new THREE.InstancedMesh(
    new THREE.CircleGeometry(1, 14).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x2a2f22, transparent: true, opacity: 0.34, depthWrite: false }),
    Math.max(1, bars.length + pals.length + cras.length));
  let csN = 0;
  const putContact = (x, z, r) => {
    tmpQ.identity(); tmpV.set(x, 0.016, z); tmpS.set(r, 1, r);
    tmpMat.compose(tmpV, tmpQ, tmpS);
    clutterShadowMesh.setMatrixAt(csN++, tmpMat);
  };
  bars.forEach((b) => putContact(b.x, b.z, 0.56));
  pals.forEach((b) => putContact(b.x, b.z, 0.72));
  cras.forEach((b) => putContact(b.x, b.z, 0.60 * b.s));
  clutterShadowMesh.count = csN;
  clutterShadowMesh.instanceMatrix.needsUpdate = true;
  clutterShadowMesh.frustumCulled = false;
  scene.add(clutterShadowMesh);

  // grass tufts: two crossed blades per instance; a tuft inside a building is fully enclosed,
  // so no collision test is needed
  const rndT = mulberry32(4242);
  const TUFT_N = 3000;
  // each tuft is four tapered blades, so the silhouette is pointed like grass instead of a flat card
  const blade = (dx, dz, tilt, h) => {
    const g = new THREE.ConeGeometry(0.05, h, 3);
    g.translate(0, h / 2, 0);
    g.rotateZ(tilt);
    g.rotateY(dx * 2.1 + dz * 0.7);
    g.translate(dx * 0.11, 0, dz * 0.11);
    return g;
  };
  const tuftGeo = mergeGeometries([
    blade(0, 0, 0, 0.38), blade(1, 0, 0.30, 0.29),
    blade(-1, 0, -0.26, 0.31), blade(0, 1, 0.22, 0.27),
  ], false) || new THREE.ConeGeometry(0.05, 0.36, 3).translate(0, 0.18, 0);
  tuftMesh = new THREE.InstancedMesh(tuftGeo, new THREE.MeshLambertMaterial({ color: 0xffffff }), TUFT_N);
  const TUFT_COLS = [0x74823f, 0x7f8e48, 0x6b783a, 0x889550];
  // clumps of 3-5, not evenly scattered single spikes: grass grows in patches
  let tn = 0;
  for (let c = 0; c < 700 && tn < TUFT_N; c++) {
    const cx = -HALF + 20 + rndT() * (WORLD - 40);
    const cz = -HALF + 20 + rndT() * (WORLD - 40);
    const n = 3 + Math.floor(rndT() * 3);
    for (let k = 0; k < n && tn < TUFT_N; k++) {
      const x = cx + (rndT() - 0.5) * 1.2;
      const z = cz + (rndT() - 0.5) * 1.2;
      const sc = 0.62 + rndT() * 0.62;
      tmpQ.setFromEuler(new THREE.Euler((rndT() - 0.5) * 0.5, rndT() * 6.28, (rndT() - 0.5) * 0.5));
      tmpV.set(x, 0, z); tmpS.set(sc * (0.85 + rndT() * 0.3), sc * (0.7 + rndT() * 0.8), sc);
      tmpMat.compose(tmpV, tmpQ, tmpS);
      tuftMesh.setMatrixAt(tn, tmpMat);
      tuftMesh.setColorAt(tn, col.setHex(TUFT_COLS[tn % TUFT_COLS.length]));
      tn++;
    }
  }
  // a few blades against each boulder so it sits in the grass instead of on it: clumps of 4-6,
  // half of them close enough to the stone to overlap its contact line
  for (const o of boulders) {
    const n = 9 + Math.floor(rndT() * 5);
    const a0 = rndT() * 6.28;
    for (let k = 0; k < n && tn < TUFT_N; k++) {
      // all the way round the stone, not one arc: from any camera angle some of the clump shows
      const ang = a0 + (k / n) * 6.28 + (rndT() - 0.5) * 0.5;
      const rr = Math.max(o.w, o.d) * 0.44 + (rndT() - 0.35) * 0.24;
      const sc = 0.85 + rndT() * 0.55;
      tmpQ.setFromEuler(new THREE.Euler((rndT() - 0.5) * 0.4, rndT() * 6.28, (rndT() - 0.5) * 0.4));
      tmpV.set(o.x + Math.cos(ang) * rr, 0, o.z + Math.sin(ang) * rr);
      // taller than the open-field tufts: at play distance these have to survive the shrink
      tmpS.set(sc, sc * (1.25 + rndT() * 0.7), sc);
      tmpMat.compose(tmpV, tmpQ, tmpS);
      tuftMesh.setMatrixAt(tn, tmpMat);
      tuftMesh.setColorAt(tn, col.setHex(TUFT_COLS[tn % TUFT_COLS.length]));
      tn++;
    }
  }
  tuftMesh.count = tn;
  tuftMesh.instanceMatrix.needsUpdate = true;
  if (tuftMesh.instanceColor) tuftMesh.instanceColor.needsUpdate = true;
  scene.add(tuftMesh);

  // loot: a recognisable shape per pickup instead of one cube for everything
  const boxAt = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; };
  const gunGeo = mergeGeometries([
    boxAt(0.66, 0.13, 0.15, 0, 0, 0),
    boxAt(0.30, 0.07, 0.08, 0.44, 0.02, 0),
    boxAt(0.10, 0.19, 0.11, -0.16, -0.13, 0),
  ], false) || new THREE.BoxGeometry(0.46, 0.46, 0.46);
  const crateGeo = mergeGeometries([
    boxAt(0.52, 0.32, 0.38, 0, 0, 0),
    boxAt(0.56, 0.06, 0.42, 0, 0.19, 0),
    boxAt(0.10, 0.05, 0.10, 0, 0.23, 0),
  ], false) || new THREE.BoxGeometry(0.46, 0.46, 0.46);
  const medGeo = mergeGeometries([
    boxAt(0.46, 0.28, 0.32, 0, 0, 0),
    boxAt(0.14, 0.04, 0.06, 0, 0.15, 0.02),
  ], false) || new THREE.BoxGeometry(0.46, 0.46, 0.46);
  const glooGeo = boxAt(0.42, 0.42, 0.42, 0, 0, 0);
  const armorGeo = mergeGeometries([
    boxAt(0.40, 0.34, 0.20, 0, 0, 0),
    boxAt(0.50, 0.10, 0.22, 0, 0.20, 0),
    boxAt(0.10, 0.16, 0.10, -0.16, -0.24, 0),
    boxAt(0.10, 0.16, 0.10, 0.16, -0.24, 0),
  ], false) || new THREE.BoxGeometry(0.46, 0.46, 0.46);
  const capOf = (kind) => m.loot.filter((it) => it.kind === kind).length + 40;
  const mkLoot = (kind, geo) => {
    const cap = capOf(kind);
    const mesh = new THREE.InstancedMesh(geo, matWhite(), cap);
    mesh.count = 0;
    mesh.frustumCulled = false;
    scene.add(mesh);
    lootByKind[kind] = { mesh, cap };
    return mesh;
  };
  lootMesh = mkLoot('weapon', gunGeo);
  mkLoot('ammo', crateGeo);
  mkLoot('medkit', medGeo);
  // a bold white cross on the lid, on its own white material: the loot mesh tints every instance,
  // so a cross inside that geometry would come out teal with the box
  const crossCap = capOf('medkit');
  const cx = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; };
  medCrossMesh = new THREE.InstancedMesh(mergeGeometries([
    // lid: a big plus across the whole top face
    cx(0.38, 0.03, 0.12, 0, 0.155, 0), cx(0.12, 0.03, 0.28, 0, 0.155, 0),
    // front face (z), 0.46 x 0.28
    cx(0.34, 0.10, 0.03, 0, 0, 0.172), cx(0.10, 0.24, 0.03, 0, 0, 0.172),
  ], false) || new THREE.BoxGeometry(0.34, 0.03, 0.28), new THREE.MeshLambertMaterial({ color: 0xf6f8f6 }), crossCap);
  medCrossMesh.count = 0;
  medCrossMesh.frustumCulled = false;
  scene.add(medCrossMesh);
  // a soft contact shadow under each pickup: without it a small item reads as loose geometry
  lootShadowMesh = new THREE.InstancedMesh(
    new THREE.CircleGeometry(0.30, 12).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ color: 0x2a2f22, transparent: true, opacity: 0.38, depthWrite: false }),
    m.loot.length + 40);
  lootShadowMesh.count = 0;
  lootShadowMesh.frustumCulled = false;
  scene.add(lootShadowMesh);
  mkLoot('armor', armorGeo);
  mkLoot('gloo', glooGeo);
  mkLoot('other', new THREE.BoxGeometry(0.46, 0.46, 0.46));

  // gloo walls: deployable cover, player and bots
  glooMesh = new THREE.InstancedMesh(boxGeo, new THREE.MeshLambertMaterial({ color: 0xff8fc4, transparent: true, opacity: 0.92 }), MAX_GLOO);
  glooMesh.frustumCulled = false;
  glooMesh.castShadow = true;
  glooMesh.receiveShadow = true;
  scene.add(glooMesh);

  // ground markers: shadow blob + team ring under every player
  const n = m.entities.length;
  shadowMesh = new THREE.InstancedMesh(new THREE.CircleGeometry(0.62, 10), new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.24, depthWrite: false }), n);
  ringMesh = new THREE.InstancedMesh(new THREE.RingGeometry(0.64, 0.79, 20), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.45, depthWrite: false, side: THREE.DoubleSide }), n);
  m.entities.forEach((e, i) => ringMesh.setColorAt(i, col.setHex(e.isPlayer ? 0x3fc9ef : 0xff6f7c)));
  if (ringMesh.instanceColor) ringMesh.instanceColor.needsUpdate = true;
  for (const mesh of [shadowMesh, ringMesh]) {
    mesh.frustumCulled = false;
    scene.add(mesh);
  }
  buildChars(m);

  // zone
  const wallCanvas = document.createElement('canvas');
  wallCanvas.width = 4; wallCanvas.height = 64;
  const wg = wallCanvas.getContext('2d');
  const wgrad = wg.createLinearGradient(0, 0, 0, 64);
  wgrad.addColorStop(0, 'rgba(255,45,85,0)');
  wgrad.addColorStop(0.65, 'rgba(255,45,85,0.22)');
  wgrad.addColorStop(1, 'rgba(255,45,85,0.75)');
  wg.fillStyle = wgrad;
  wg.fillRect(0, 0, 4, 64);
  const wallTex = new THREE.CanvasTexture(wallCanvas);
  zoneWall = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 1, 72, 1, true),
    new THREE.MeshBasicMaterial({ map: wallTex, color: 0xffffff, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false, fog: false })
  );
  zoneWall.frustumCulled = false;
  scene.add(zoneWall);

  zoneRing = new THREE.Mesh(
    new THREE.RingGeometry(0.994, 1, 96),
    new THREE.MeshBasicMaterial({ color: 0xff8fa3, transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false, fog: false })
  );
  zoneRing.rotation.x = -Math.PI / 2;
  zoneRing.frustumCulled = false;
  scene.add(zoneRing);

  const ringPts = [];
  for (let i = 0; i <= 96; i++) {
    const a = (i / 96) * Math.PI * 2;
    ringPts.push(new THREE.Vector3(Math.cos(a), 0, Math.sin(a)));
  }
  nextRing = new THREE.LineLoop(
    new THREE.BufferGeometry().setFromPoints(ringPts),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, fog: false })
  );
  nextRing.frustumCulled = false;
  scene.add(nextRing);

  // tracers
  const pos = new Float32Array(MAX_TRACERS * 2 * 3);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  tracerLines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0xfff1b0, transparent: true, opacity: 0.95 }));
  tracerLines.frustumCulled = false;
  scene.add(tracerLines);
}

// ---------------------------------------------------------------- characters
// held gun: a receiver, barrel, magazine, stock and grip instead of one black block
const gunGeo = (() => {
  const b = (w, h, d, x, y, z) => { const g = new THREE.BoxGeometry(w, h, d); g.translate(x, y, z); return g; };
  return mergeGeometries([
    b(0.10, 0.13, 0.55, 0, 0, 0.05),
    b(0.05, 0.05, 0.42, 0, 0.02, 0.50),
    b(0.07, 0.16, 0.12, 0, -0.13, -0.02),
    b(0.06, 0.10, 0.22, 0, -0.02, -0.30),
    b(0.04, 0.09, 0.06, 0, -0.10, 0.16),
  ], false) || new THREE.BoxGeometry(0.16, 0.16, 0.95);
})();
const gunMat = new THREE.MeshLambertMaterial({ color: 0x3a4048 });


// Recolour a copy of the character atlas by remapping channels, not hue: the armour and
// helmet are low-saturation blue-grey, so a hue test misses them entirely.
// mode 'warm' turns cool pixels orange-red; mode 'cool' turns warm pixels teal.
function recolourTexture(src, mode) {
  if (!src || !src.image) return null;
  const img = src.image;
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d');
  g.drawImage(img, 0, 0);
  let data;
  try { data = g.getImageData(0, 0, c.width, c.height); } catch (e) { return null; }
  const d = data.data;
  const cl = (v) => v < 0 ? 0 : v > 255 ? 255 : v;
  for (let i = 0; i < d.length; i += 4) {
    const r = d[i], gg = d[i + 1], b = d[i + 2];
    if (mode === 'warm') {
      if (b < r - 6) continue;                 // already warm, leave it
      // lighter than the first pass: at 34m the enemy was found by colour only,
      // so the texture itself has to carry brightness as well as hue
      d[i] = cl(r * 0.98 + 88);
      d[i + 1] = cl(gg * 0.94 + 38);
      d[i + 2] = cl(b * 0.50 + 6);
    } else {
      if (r < b + 6) continue;                 // already cool, leave it
      d[i] = cl(r * 0.34);
      d[i + 1] = cl(gg * 0.88 + 44);
      d[i + 2] = cl(b * 0.86 + 52);
    }
  }
  g.putImageData(data, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.flipY = src.flipY;
  tex.colorSpace = src.colorSpace;
  tex.wrapS = src.wrapS;
  tex.wrapT = src.wrapT;
  return tex;
}

function loadCharacterModel() {
  return new Promise((resolve) => {
    const loader = new GLTFLoader();
    loader.load('./knight.glb', (gltf) => {
      // size the rig from the body geometry, not from the bones: the head mesh sits
      // above the head bone, so bone span under-reports the character height
      let minY = 1e9, maxY = -1e9;
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        if (!o.isSkinnedMesh || !/Knight_|Cape|Helmet/i.test(o.name)) return;
        o.geometry.computeBoundingBox();
        const bb = o.geometry.boundingBox;
        if (!bb) return;
        minY = Math.min(minY, bb.min.y);
        maxY = Math.max(maxY, bb.max.y);
      });
      // two recoloured atlases: enemies go orange-red, the player goes teal,
      // so the two sides never share a colour family
      let baseMap = null;
      gltf.scene.traverse((o) => {
        if (!baseMap && (o.isMesh || o.isSkinnedMesh) && o.material && o.material.map) baseMap = o.material.map;
      });
      const enemyMap = baseMap ? recolourTexture(baseMap, 'warm') : null;
      const playerMap = baseMap ? recolourTexture(baseMap, 'cool') : null;
      const bodyHeight = maxY > minY ? maxY - minY : 1.85;
      charTemplate = {
        scene: gltf.scene,
        enemyMap,
        playerMap,
        animations: gltf.animations,
        scale: 1.85 / bodyHeight,
        footOffset: -minY * (1.85 / bodyHeight),
      };
      resolve(true);
    }, undefined, (err) => {
      console.warn('character model failed to load, falling back to markers only', err);
      resolve(false);
    });
  });
}

// one draw call per character: merge the body parts, throw away the sword and shields
function mergeBody(root) {
  const keep = [], drop = [];
  root.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    if (o.isSkinnedMesh && /Knight_/i.test(o.name)) keep.push(o);
    else if (!o.isSkinnedMesh && /Knight_Helmet|Knight_Cape/i.test(o.name)) keep.push(o);
    else drop.push(o);
  });
  for (const m of drop) { if (m.parent) m.parent.remove(m); }
  if (keep.length < 2) return null;
  const geos = keep.filter((m) => m.isSkinnedMesh).map((m) => {
    const g = m.geometry.clone();
    g.applyMatrix4(m.matrix);
    return g;
  });
  let merged = null;
  try { merged = mergeGeometries(geos, false); } catch (err) { merged = null; }
  if (!merged) return null;
  const first = keep.find((m) => m.isSkinnedMesh) || keep[0];
  const mesh = new THREE.SkinnedMesh(merged, first.material.clone());
  mesh.bindMode = first.bindMode;
  mesh.bind(first.skeleton, first.bindMatrix);
  mesh.frustumCulled = false;
  mesh.castShadow = true;
  first.parent.add(mesh);
  for (const p of keep) { if (p.isSkinnedMesh && p.parent) p.parent.remove(p); }
  return mesh;
}

// The gun geometry runs along its own +x with the grip at -y. Point the barrel down the body's
// forward axis, whatever pose the hand happens to be in: the hand bone's orientation comes from the
// animation clip, so a fixed euler (or a one-off aim against the rest pose) leaves the barrel hanging
// with the arm. Re-aimed after every mixer update, which costs a few vector ops per character.
const aimQ1 = new THREE.Quaternion(), aimQ2 = new THREE.Quaternion(), aimQ3 = new THREE.Quaternion();
const aimV1 = new THREE.Vector3(), aimV2 = new THREE.Vector3(), aimV3 = new THREE.Vector3();
const aimV4 = new THREE.Vector3(), aimV5 = new THREE.Vector3(), aimV6 = new THREE.Vector3();
const aimM = new THREE.Matrix4();

function aimGun(root, gun) {
  const hand = gun.parent;
  if (!hand) return;
  root.updateWorldMatrix(true, true);
  const qr = aimQ1; root.getWorldQuaternion(qr);
  const qh = aimQ2; hand.getWorldQuaternion(qh);
  const qi = aimQ3.copy(qh).invert();
  const fwd = aimV1.set(0, 0, 1).applyQuaternion(qr).normalize();
  const up = aimV2.set(0, 1, 0).applyQuaternion(qr).normalize();
  // the held gun's geometry runs along its local Z (body 0.55 long, barrel out to z=+0.71), with the
  // grip at -Y. Map +Z onto the body's forward and +Y onto up, then X = Y x Z for a right-handed basis.
  const zi = aimV3.copy(fwd).applyQuaternion(qi).normalize();
  const yi = aimV4.copy(up).applyQuaternion(qi);
  yi.sub(aimV5.copy(zi).multiplyScalar(yi.dot(zi))).normalize();
  const xi = aimV6.copy(yi).cross(zi).normalize();
  gun.quaternion.setFromRotationMatrix(aimM.makeBasis(xi, yi, zi));
}

function makeGun(root) {
  // three sanitises node names, so hand.r arrives as hand_r
  const hand = root.getObjectByName('handslotr') || root.getObjectByName('handslot_r') ||
    root.getObjectByName('handr') || root.getObjectByName('hand_r') || null;
  const gun = new THREE.Mesh(gunGeo, gunMat);
  gun.castShadow = true;
  if (hand) {
    const ws = new THREE.Vector3();
    hand.getWorldScale(ws);
    const k = ws.x > 0 ? 1 / ws.x : 1;
    gun.scale.setScalar(k);
    gun.position.set(0, 0.02 * k, 0.08 * k);
    // the gun geometry runs along its own +x. Do not hardcode an euler here: the hand bone's rest
    // orientation differs per rig, and a fixed guess puts the barrel across the body. Instead work
    // out the rotation that maps the geometry's +x onto the character's forward and its +y onto up,
    // measured in hand space.
    hand.add(gun);
    aimGun(root, gun);
  } else {
    // no hand bone found: keep the character visibly armed anyway
    gun.position.set(0.28, 1.05, 0.42);
    root.add(gun);
  }
  return gun;
}

function clearChars() {
  for (const c of chars) {
    if (c.mixer) c.mixer.stopAllAction();
    scene.remove(c.root);
  }
  chars.length = 0;
}

function buildChars(m) {
  clearChars();
  if (!charTemplate) return;
  for (const e of m.entities) {
    const root = cloneSkeleton(charTemplate.scene);
    root.scale.setScalar(charTemplate.scale);
    root.rotation.order = 'YXZ';
    root.traverse((o) => {
      if (o.isMesh || o.isSkinnedMesh) { o.castShadow = true; o.frustumCulled = false; }
    });
    const body = mergeBody(root);
    // recolour every mesh of the character, not just the merged body: the helmet and cape
    // carry their own materials and would otherwise keep the original blue/red atlas
    if (charTemplate.enemyMap || charTemplate.playerMap) {
      const map = e.isPlayer ? charTemplate.playerMap : charTemplate.enemyMap;
      if (map) {
        root.traverse((o) => {
          if (!(o.isMesh || o.isSkinnedMesh) || !o.material || !o.material.map) return;
          o.material = o.material.clone();
          o.material.map = map;
          o.material.needsUpdate = true;
        });
      }
    }
    if (body) {
      // enemies: warm tint plus a small self-lit lift, so scene lighting cannot crush them to a
      // dark smudge at range and the helmet (top of the silhouette) stays warm too.
      // the player goes cool, so warm always means enemy.
      const enemy = !e.isPlayer;
      // the helmet texture is bluish, so a warm multiply alone leaves it grey: the self-lit lift
      // is what keeps the whole silhouette warm and bright at range.
      const map = enemy ? charTemplate.enemyMap : charTemplate.playerMap;
      if (map) { body.material.map = map; body.material.needsUpdate = true; }
      const tint = enemy ? 0xfff0e4 : 0xe9f3ff;
      body.material.color.setHex(tint);
      if (body.material.emissive) {
        body.material.emissive.setHex(enemy ? 0x3a1c0a : 0x0c1420);
        body.material.emissiveIntensity = enemy ? 0.35 : 0.2;
      }
    }
    const mixer = new THREE.AnimationMixer(root);
    const actions = {};
    for (const clip of charTemplate.animations) actions[clip.name] = mixer.clipAction(clip);
    if (actions.Idle) actions.Idle.play();
    charTemplate.clips = {
      idle: actions.Idle ? 'Idle' : 'Unarmed_Idle',
      run: actions.Running_A ? 'Running_A' : 'Walking_A',
      jump: actions.Jump_Full_Short ? 'Jump_Full_Short' : 'Jump_Idle',
      fire: actions['1H_Ranged_Shoot'] ? '1H_Ranged_Shoot' : 'Unarmed_Melee_Attack_Punch_A',
      prone: actions.Lie_Idle ? 'Lie_Idle' : 'Sit_Floor_Idle',
      death: actions.Death_A ? 'Death_A' : 'Death_B',
    };
    const gun = makeGun(root);
    const canopy = new THREE.Mesh(
      new THREE.BoxGeometry(1.9, 0.12, 1.9),
      new THREE.MeshLambertMaterial({ color: e.isPlayer ? 0x2ec4f0 : 0xff8a4c })
    );
    canopy.position.set(0, 3.0, 0);
    canopy.visible = false;
    canopy.castShadow = true;
    root.add(canopy);
    if (e.revenge) {
      const marker = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.52, 4), new THREE.MeshBasicMaterial({ color: 0xff2d55 }));
      marker.position.set(0, 2.55, 0);
      marker.rotation.x = Math.PI;
      root.add(marker);
    }
    scene.add(root);
    chars.push({
      e, root, mixer, actions, gun, canopy, cur: 'Idle', punchUntil: 0, deathAt: -1,
      lastX: e.x, lastZ: e.z, speed: 0,
    });
  }
}

function setAction(c, name, once) {
  if (c.cur === name || !c.actions[name]) return;
  const prev = c.actions[c.cur];
  const next = c.actions[name];
  next.reset();
  next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, once ? 1 : Infinity);
  next.clampWhenFinished = !!once;
  next.fadeIn(0.12).play();
  if (prev && prev !== next) prev.fadeOut(0.12);
  c.cur = name;
}

function syncChars(m, alpha, dt) {
  const now = performance.now();
  for (const c of chars) {
    const e = c.e;
    const x = lerp(e.px ?? e.x, e.x, alpha);
    const z = lerp(e.pz ?? e.z, e.z, alpha);
    const hasBody = e.isPlayer && typeof e.bodyYaw === 'number';
    const yaw = hasBody ? lerpAngle(e.bodyYaw, e.bodyYaw, alpha) : lerpAngle(e.pyaw ?? e.yaw, e.yaw, alpha);
    const moved = Math.hypot(x - c.lastX, z - c.lastZ);
    c.speed = dt > 0 ? moved / dt : 0;
    c.lastX = x; c.lastZ = z;
    const stance = e.stance || 'stand';
    const air = e.y || 0;
    const drop = stance === 'crouch' ? -0.34 : 0;
    const lean = stance === 'crouch' ? 0.14 : 0;
    c.root.position.set(x, air + drop, z);
    c.root.rotation.set(lean, yaw, 0);

    if (c.canopy) c.canopy.visible = !!e.gliding && e.alive;
    if (e.gliding && e.alive) {
      setAction(c, c.actions.Jump_Idle ? 'Jump_Idle' : charTemplate.clips.jump, false);
      c.mixer.update(dt);
      return;
    }
    if (!e.alive) {
      if (c.deathAt < 0) {
        c.deathAt = now;
        setAction(c, charTemplate.clips.death, true);
        if (c.gun) c.gun.visible = false;
      }
      c.root.visible = now - c.deathAt < 3500;
      c.root.position.y = 0;
    } else {
      c.root.visible = true;
      if (c.gun) c.gun.visible = true;
      if (e.fireCd > 0.02 && c.cur !== charTemplate.clips.fire) {
        c.punchUntil = now + 220;
        setAction(c, charTemplate.clips.fire, true);
      }
      if (e.airborne && c.cur !== 'Punch') {
        setAction(c, charTemplate.clips.jump, true);
        c.punchUntil = now + 120;
      } else if (stance === 'prone') {
        setAction(c, charTemplate.clips.prone, false);
      } else if (now > c.punchUntil) {
        if (c.speed > 0.7) {
          setAction(c, charTemplate.clips.run, false);
          const a = c.actions[charTemplate.clips.run];
          if (a) a.timeScale = Math.max(0.8, Math.min(1.7, c.speed / 5.4));
        } else {
          setAction(c, charTemplate.clips.idle, false);
          const a = c.actions[charTemplate.clips.idle];
          if (a) a.timeScale = stance === 'crouch' ? 0.75 : 1;
        }
      }
    }
    c.mixer.update(dt);
    if (c.gun) aimGun(c.root, c.gun);
  }
}

function lootColor(it) {
  if (it.kind === 'weapon') return [0x3e444b, 0x2f5f8a, 0x8a6a1e][it.rarity || 0];
  if (it.kind === 'ammo') return 0x4a7fa8;
  if (it.kind === 'medkit') return 0x4a9e6b;
  if (it.kind === 'gloo') return 0xb85c8a;
  return 0x8a63c4;
}

function clearScene() {
  clearChars();
  for (const obj of [obstaclesMesh, treesTrunk, treesLeaf, lootMesh, shadowMesh, ringMesh, glooMesh, zoneWall, zoneRing, nextRing, tracerLines, bushMesh, rockMesh, plinthMesh, clutterBar, clutterPal, clutterCrate, tuftMesh, rockBoxMesh, medCrossMesh, lootShadowMesh, barrelHoopMesh, crateSlatMesh, clutterShadowMesh, winFrame, winSill, floorBand, signMark, facadeWin, facadeDoor, facadeSign, capMesh, ...Object.values(lootByKind).map((k) => k.mesh)]) {
    if (obj) { scene.remove(obj); if (obj.geometry !== boxGeo) obj.geometry.dispose(); }
  }
}

// ---------------------------------------------------------------- game state
let match = null;
let running = false;
let acc = 0;
let last = performance.now();
const TICK = 1 / 30;
const look = { yaw: 0, pitch: -0.1 };
const keys = Object.create(null);
const touch = { stickId: null, stickX: 0, stickY: 0, originX: 0, originY: 0, fire: false, lookId: null, lastX: 0, lastY: 0 };
let mouseFire = false;
let wantReload = false, wantHeal = false;

// aim toggle - tap to aim, no scope overlay. Field of view and look speed both
// drop to 70% of normal, eased in quickly so the zoom reads as a snap not a drift.
let aiming = false, aimMix = 0, baseFov = 62, lastShotAt = -1e9;
const AIM_FOV_RATIO = 0.70;
const AIM_LOOK_RATIO = 0.70;
const AIM_EASE = 14;
function lookScale() { return 1 - (1 - AIM_LOOK_RATIO) * aimMix; }
function paintAim() {
  if (!touchUI) return;
  touchUI.aim.style.background = aiming ? 'rgba(255,209,102,.85)' : 'rgba(20,30,40,.62)';
  touchUI.aim.style.color = aiming ? '#20242c' : '#ffe9a8';
}
let wantJump = false, wantCrouch = false, wantProne = false, wantStand = false, wantGloo = false;
let prevBullets = 0, lastHitMarker = 0, zoneWarned = false;
let frameAvg = 16, pixelRatioStep = 0;
let ended = false;
let camPos = new THREE.Vector3(0, 8, 12);
let startTime = 0;

// ---------------------------------------------------------------- touch ui
function buildTouchUI() {
  const wrap = document.createElement('div');
  wrap.id = 'touchui';
  wrap.style.cssText = 'position:fixed;inset:0;z-index:6;pointer-events:none;touch-action:none;';
  wrap.innerHTML = `
    <div id="stickbase" style="position:absolute;width:132px;height:132px;border-radius:50%;border:2px solid rgba(255,255,255,.22);background:rgba(10,16,24,.28);left:24px;bottom:calc(28px + var(--pad));display:none;">
      <div id="stickknob" style="position:absolute;left:50%;top:50%;width:56px;height:56px;margin:-28px 0 0 -28px;border-radius:50%;background:rgba(255,255,255,.42);"></div>
    </div>
    <button id="firebtn" style="position:absolute;right:16px;bottom:calc(26px + var(--pad));width:92px;height:92px;border-radius:50%;border:2px solid rgba(255,255,255,.3);background:rgba(255,107,61,.55);color:#fff;font:800 15px/1 system-ui;letter-spacing:.1em;pointer-events:auto;touch-action:none;">FIRE</button>
    <button id="aimbtn" style="position:absolute;right:16px;bottom:calc(196px + var(--pad));width:56px;height:56px;border-radius:50%;border:2px solid rgba(255,255,255,.25);background:rgba(20,30,40,.62);color:#ffe9a8;font:800 11px/1.2 system-ui;letter-spacing:.06em;pointer-events:auto;touch-action:none;">AIM</button>
    <button id="firebtn2" style="position:absolute;left:16px;bottom:calc(26px + var(--pad));width:92px;height:92px;border-radius:50%;border:2px solid rgba(255,255,255,.3);background:rgba(255,107,61,.55);color:#fff;font:800 15px/1 system-ui;letter-spacing:.1em;pointer-events:auto;touch-action:none;">FIRE</button>
    <button id="medbtn" style="position:absolute;right:110px;bottom:calc(186px + var(--pad));width:56px;height:56px;border-radius:50%;border:2px solid rgba(255,255,255,.25);background:rgba(20,30,40,.62);color:#c9f7d8;font:800 11px/1.2 system-ui;letter-spacing:.06em;pointer-events:auto;touch-action:none;">MED<br><span id="medcount">0</span></button>
    <button id="reloadbtn" style="position:absolute;right:16px;bottom:calc(128px + var(--pad));width:64px;height:64px;border-radius:50%;border:2px solid rgba(255,255,255,.5);background:rgba(30,44,58,.85);color:#eaf2ff;font:800 11px/1.2 system-ui;letter-spacing:.06em;pointer-events:auto;touch-action:none;">RELOAD<br><span id="reloadcount">0</span></button>
    <button id="jumpbtn" style="position:absolute;right:110px;bottom:calc(124px + var(--pad));width:56px;height:56px;border-radius:50%;border:2px solid rgba(255,255,255,.25);background:rgba(20,30,40,.62);color:#ffe6c9;font:800 11px/1.2 system-ui;letter-spacing:.06em;pointer-events:auto;touch-action:none;">JUMP</button>
    <button id="gloobtn" style="position:absolute;right:110px;bottom:calc(248px + var(--pad));width:56px;height:56px;border-radius:50%;border:2px solid rgba(255,255,255,.25);background:rgba(20,30,40,.62);color:#ffc7e3;font:800 11px/1.2 system-ui;letter-spacing:.06em;pointer-events:auto;touch-action:none;">GLOO<br><span id="gloocount">0</span></button>
    <button id="stancebtn" style="position:absolute;left:16px;bottom:calc(128px + var(--pad));width:56px;height:56px;border-radius:50%;border:2px solid rgba(255,255,255,.25);background:rgba(20,30,40,.62);color:#d8ffd8;font:800 10px/1.2 system-ui;letter-spacing:.04em;pointer-events:auto;touch-action:none;">STAND</button>
  `;
  document.body.appendChild(wrap);
  return {
    base: wrap.querySelector('#stickbase'),
    knob: wrap.querySelector('#stickknob'),
    fire: wrap.querySelector('#firebtn'),
    fire2: wrap.querySelector('#firebtn2'),
    aim: wrap.querySelector('#aimbtn'),
    med: wrap.querySelector('#medbtn'),
    reload: wrap.querySelector('#reloadbtn'),
    jump: wrap.querySelector('#jumpbtn'),
    stance: wrap.querySelector('#stancebtn'),
    gloo: wrap.querySelector('#gloobtn'),
    glooCount: wrap.querySelector('#gloocount'),
    medCount: wrap.querySelector('#medcount'),
  };
}

const touchUI = isTouch ? buildTouchUI() : null;

// ---------------------------------------------------------------- aim scope + debug readout
// A visible scope treatment so the aim state is unmistakable, not just a field-of-view change.
const scopeEl = (() => {
  const d = document.createElement('div');
  d.id = 'scopeui';
  d.style.cssText = 'position:fixed;inset:0;z-index:3;pointer-events:none;opacity:0;transition:opacity .10s linear;';
  d.innerHTML =
    '<div style="position:absolute;inset:0;background:radial-gradient(circle at 50% 50%, rgba(0,0,0,0) 24vmin, rgba(0,0,0,.33) 29vmin)"></div>' +
    '<div style="position:absolute;left:50%;top:50%;width:52vmin;height:52vmin;margin:-26vmin 0 0 -26vmin;border-radius:50%;border:1px solid rgba(255,255,255,.40);box-shadow:inset 0 0 0 1px rgba(0,0,0,.45)"></div>' +
    '<div style="position:absolute;left:50%;top:50%;width:1px;height:52vmin;margin:-26vmin 0 0 0;background:linear-gradient(to bottom, rgba(255,255,255,0) 0%, rgba(255,255,255,.60) 22%, rgba(255,255,255,.60) 78%, rgba(255,255,255,0) 100%)"></div>' +
    '<div style="position:absolute;left:50%;top:50%;height:1px;width:52vmin;margin:0 0 0 -26vmin;background:linear-gradient(to right, rgba(255,255,255,0) 0%, rgba(255,255,255,.60) 22%, rgba(255,255,255,.60) 78%, rgba(255,255,255,0) 100%)"></div>' +
    '<div style="position:absolute;left:50%;top:50%;width:6px;height:6px;margin:-3px 0 0 -3px;border-radius:50%;background:rgba(255,120,80,.95);box-shadow:0 0 0 1px rgba(0,0,0,.6)"></div>';
  document.body.appendChild(d);
  return d;
})();
let scopeShown = 0;

// ?debug=1: shows what the stick asked for and where the player actually went, in world space.
const debugOn = new URLSearchParams(location.search).get('debug') === '1';
const debugEl = (() => {
  if (!debugOn) return null;
  const d = document.createElement('div');
  d.id = 'debugui';
  d.style.cssText = 'position:fixed;left:50%;transform:translateX(-50%);top:44px;z-index:60;font:11px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;color:#eaf2ff;background:rgba(0,0,0,.74);padding:7px 10px;border-radius:8px;pointer-events:none;white-space:pre;text-align:left;';
  d.textContent = 'debug';
  document.body.appendChild(d);
  return d;
})();
let lastMv = { x: 0, z: 0 }, lastStick = { x: 0, y: 0 }, dbgT = 0, dbgFrom = null, dbgMoved = null;

// ---------------------------------------------------------------- shot feedback
const _aimDir = new THREE.Vector3();
// impact puffs: a small pool of flat rings so a shot that hits nothing still lands somewhere visible
const puffPool = [];
{
  const geo = new THREE.RingGeometry(0.10, 0.26, 12);
  const mat = new THREE.MeshBasicMaterial({ color: 0xffe6b0, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false });
  for (let i = 0; i < 12; i++) {
    const m2 = new THREE.Mesh(geo, mat.clone());
    m2.rotation.x = -Math.PI / 2;
    m2.visible = false;
    m2.frustumCulled = false;
    scene.add(m2);
    puffPool.push({ mesh: m2, life: 0 });
  }
}
let puffIdx = 0, seenShotN = -1;
const rangeEl = (() => {
  const d = document.createElement('div');
  d.id = 'rangemsg';
  d.style.cssText = 'position:fixed;left:50%;top:calc(50% + 34px);transform:translateX(-50%);z-index:7;font:700 11px/1 system-ui;letter-spacing:.12em;color:#ffd9a8;background:rgba(0,0,0,.55);padding:5px 9px;border-radius:6px;opacity:0;transition:opacity .18s linear;pointer-events:none;';
  d.textContent = 'OUT OF RANGE';
  document.body.appendChild(d);
  return d;
})();
let rangeShownAt = 0;
// ?debug=1 shot rays, two seconds each
let debugRayLines = null;
if (debugOn) {
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(24 * 6), 3));
  debugRayLines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x66ffcc, transparent: true, opacity: 0.95 }));
  debugRayLines.frustumCulled = false;
  scene.add(debugRayLines);
}

function updateShotFx(m) {
  if (!m || !m.shotLog || !m.shotLog.length) return;
  const nowT = m.t;
  // new shots since the last frame: puff + out-of-range label
  for (const sh of m.shotLog) {
    if (seenShotN >= 0 && sh.n <= seenShotN) continue;
    if (seenShotN < 0) continue;
    const endX = sh.x + sh.dx * sh.len, endZ = sh.z + sh.dz * sh.len;
    const puff = puffPool[puffIdx % puffPool.length]; puffIdx++;
    puff.mesh.position.set(endX, 0.12, endZ);
    puff.mesh.visible = true;
    puff.mesh.material.opacity = 0.95;
    puff.mesh.scale.setScalar(1);
    puff.life = 0.45;
    if (sh.reachEnd) rangeShownAt = performance.now();
  }
  seenShotN = m.shotLog[m.shotLog.length - 1].n;
  const nowMs = performance.now();
  rangeEl.style.opacity = nowMs - rangeShownAt < 700 ? '1' : '0';
  if (debugRayLines) {
    const pos = debugRayLines.geometry.attributes.position;
    let i = 0;
    for (const sh of m.shotLog) {
      if (nowT - sh.t > 2) continue;
      if (i >= 24) break;
      const endX = sh.x + sh.dx * sh.len, endZ = sh.z + sh.dz * sh.len;
      pos.array[i * 6 + 0] = sh.x; pos.array[i * 6 + 1] = 1.15; pos.array[i * 6 + 2] = sh.z;
      pos.array[i * 6 + 3] = endX; pos.array[i * 6 + 4] = 1.15; pos.array[i * 6 + 5] = endZ;
      i++;
    }
    for (let j = i; j < 24; j++) { pos.array[j * 6 + 0] = 0; pos.array[j * 6 + 1] = -50; pos.array[j * 6 + 2] = 0; pos.array[j * 6 + 3] = 0; pos.array[j * 6 + 4] = -50; pos.array[j * 6 + 5] = 0; }
    pos.needsUpdate = true;
    debugRayLines.visible = i > 0;
  }
}
function fadePuffs(dt) {
  for (const p2 of puffPool) {
    if (p2.life <= 0) continue;
    p2.life -= dt;
    if (p2.life <= 0) { p2.mesh.visible = false; continue; }
    p2.mesh.material.opacity = Math.max(0, p2.life / 0.45) * 0.95;
    p2.mesh.scale.setScalar(1 + (1 - p2.life / 0.45) * 1.8);
  }
}
if (isTouch) document.body.classList.add('touch');
if (touchUI) {
  // Two fire buttons, one fire state. A release only clears firing when the last finger
  // on either button is gone, so pressing both never cancels the other's hold.
  const firePointers = new Set();
  const firePaint = (btn, on) => { btn.style.background = on ? 'rgba(255,107,61,.85)' : 'rgba(255,107,61,.55)'; };
  const fireDown = (btn) => (e) => {
    e.preventDefault();
    firePointers.add(e.pointerId);
    touch.fire = true;
    firePaint(btn, true);
  };
  const fireUp = (btn) => (e) => {
    e.preventDefault();
    firePointers.delete(e.pointerId);
    firePaint(btn, false);
    if (firePointers.size === 0) touch.fire = false;
  };
  for (const btn of [touchUI.fire, touchUI.fire2]) {
    if (!btn) continue;
    btn.addEventListener('pointerdown', fireDown(btn));
    btn.addEventListener('pointerup', fireUp(btn));
    btn.addEventListener('pointercancel', fireUp(btn));
    btn.addEventListener('pointerleave', fireUp(btn));
  }
  touchUI.med.addEventListener('pointerdown', (e) => { e.preventDefault(); wantHeal = true; });
  touchUI.reload.addEventListener('pointerdown', (e) => { e.preventDefault(); wantReload = true; });
  touchUI.aim.addEventListener('pointerdown', (e) => { e.preventDefault(); aiming = !aiming; paintAim(); });
  touchUI.jump.addEventListener('pointerdown', (e) => { e.preventDefault(); wantJump = true; });
  touchUI.gloo.addEventListener('pointerdown', (e) => { e.preventDefault(); wantGloo = true; });
  touchUI.stance.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const st = match && match.player ? match.player.stance : 'stand';
    if (st === 'stand') wantCrouch = true;
    else if (st === 'crouch') wantProne = true;
    else wantStand = true;
  });
}

// ---------------------------------------------------------------- input
function moveFromLook(f, r) {
  return {
    x: Math.sin(look.yaw) * f + Math.cos(look.yaw) * r,
    z: Math.cos(look.yaw) * f - Math.sin(look.yaw) * r,
  };
}

// Scope assist: while the scope is open, the aim eases onto the enemy nearest the crosshair
// inside a narrow cone, at a limited range, and only when nothing is in the way. It pulls,
// it never teleports, and it lets go the moment the target leaves that cone.
const SCOPE_CONE = 0.13;   // radians off centre, about 7.5 degrees either side
const SCOPE_RANGE = 34;    // metres
const SCOPE_EASE = 9;      // per second: roughly an eighth of a second to settle
function scopeAssist(dt) {
  if (!match || !match.player || !match.player.alive) return;
  const p = match.player;
  let best = null, bestDiff = SCOPE_CONE;
  for (const e of match.entities) {
    if (e === p || !e.alive) continue;
    const dx = e.x - p.x, dz = e.z - p.z;
    const d = Math.hypot(dx, dz);
    if (d < 1.2 || d > SCOPE_RANGE) continue;
    let diff = Math.atan2(dx, dz) - look.yaw;
    diff = ((diff + Math.PI * 3) % (Math.PI * 2)) - Math.PI;
    const a = Math.abs(diff);
    if (a >= bestDiff) continue;
    if (!hasLineOfSight(match, p.x, p.z, e.x, e.z)) continue;
    bestDiff = a; best = { diff: diff, d: d };
  }
  if (!best) return;
  look.yaw += best.diff * Math.min(1, dt * SCOPE_EASE);
}

// Which way the body should face. Shooting or aiming pins it to the camera so the
// gun and the crosshair agree; otherwise it turns toward where the stick is pushing.
// Returns null when there is no movement, so a standing character keeps its last facing.
function shotHoldMs() {
  const w = match && match.player ? WEAPONS[match.player.weapon] : null;
  return w ? Math.max(500, w.rate * 1000 + 250) : 500;
}
function bodyTargetYaw() {
  const shooting = mouseFire || touch.fire || (match && match.player && match.player.fireCd > 0.02);
  if (shooting) lastShotAt = performance.now();
  // keep the camera facing after the last shot, so tapping fire while running toward the
  // camera cannot flip the body back and forth between shots. A slow weapon needs a longer
  // hold than its own shot interval or the body turns back between shots.
  if (aiming || shooting || performance.now() - lastShotAt < shotHoldMs()) return look.yaw;
  let f = 0, r = 0;
  if (keys['w'] || keys['arrowup']) f += 1;
  if (keys['s'] || keys['arrowdown']) f -= 1;
  if (keys['d'] || keys['arrowright']) r += 1;
  if (keys['a'] || keys['arrowleft']) r -= 1;
  if (touch.stickId !== null) { f += -touch.stickY; r += touch.stickX; }
  if (Math.hypot(f, r) < 0.15) return null;
  const mv = moveFromLook(f, r);
  return Math.atan2(mv.x, mv.z);
}
function turnToward(cur, tgt, rate, dt) {
  const TAU = Math.PI * 2;
  let d = ((tgt - cur + Math.PI) % TAU + TAU) % TAU - Math.PI;
  return cur + d * (1 - Math.exp(-rate * dt));
}

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  keys[k] = true;
  if (k === 'r') wantReload = true;
  if (k === 'e') wantHeal = true;
  if (k === 'c') wantCrouch = true;
  if (k === 'z') wantProne = true;
  if (k === 'x') wantStand = true;
  if (k === 'g') wantGloo = true;
  if (k === ' ') { wantJump = true; e.preventDefault(); }
  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
});
window.addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });

canvas.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse') {
    if (!document.pointerLockElement) {
      canvas.requestPointerLock && canvas.requestPointerLock();
    }
    mouseFire = true;
    return;
  }
  if (!running) return;
  const half = window.innerWidth * 0.46;
  if (e.clientX < half && touch.stickId === null) {
    touch.stickId = e.pointerId;
    touch.originX = e.clientX; touch.originY = e.clientY;
    if (touchUI) {
      touchUI.base.style.display = 'block';
      touchUI.base.style.left = (e.clientX - 66) + 'px';
      touchUI.base.style.top = (e.clientY - 66) + 'px';
      touchUI.base.style.bottom = 'auto';
    }
  } else if (touch.lookId === null) {
    touch.lookId = e.pointerId;
    touch.lastX = e.clientX; touch.lastY = e.clientY;
  }
  canvas.setPointerCapture && canvas.setPointerCapture(e.pointerId);
});

canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse' && document.pointerLockElement) {
    look.yaw -= e.movementX * 0.0022 * lookScale();
    look.pitch = Math.max(-0.95, Math.min(0.55, look.pitch - e.movementY * 0.0018 * lookScale()));
    return;
  }
  if (e.pointerId === touch.stickId) {
    const dx = e.clientX - touch.originX, dy = e.clientY - touch.originY;
    const max = 58;
    const len = Math.hypot(dx, dy) || 1;
    const cl = Math.min(len, max);
    touch.stickX = (dx / len) * (cl / max);
    touch.stickY = (dy / len) * (cl / max);
    if (touchUI) {
      touchUI.knob.style.transform = `translate(${touch.stickX * 38}px, ${touch.stickY * 38}px)`;
    }
  } else if (e.pointerId === touch.lookId) {
    const dx = e.clientX - touch.lastX, dy = e.clientY - touch.lastY;
    touch.lastX = e.clientX; touch.lastY = e.clientY;
    look.yaw -= dx * 0.005 * lookScale();
    look.pitch = Math.max(-0.95, Math.min(0.55, look.pitch - dy * 0.0035 * lookScale()));
  }
});

function endPointer(e) {
  if (e.pointerId === touch.stickId) {
    touch.stickId = null; touch.stickX = 0; touch.stickY = 0;
    if (touchUI) { touchUI.base.style.display = 'none'; touchUI.knob.style.transform = 'translate(0,0)'; }
  }
  if (e.pointerId === touch.lookId) touch.lookId = null;
}
canvas.addEventListener('pointerup', (e) => { if (e.pointerType === 'mouse') mouseFire = false; endPointer(e); });
canvas.addEventListener('pointercancel', (e) => { if (e.pointerType === 'mouse') mouseFire = false; endPointer(e); });
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement) mouseFire = false;
});

// ---------------------------------------------------------------- audio
let actx = null, noiseBuf = null;
function initAudio() {
  if (actx) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  actx = new Ctx();
  const len = Math.floor(actx.sampleRate * 0.18);
  noiseBuf = actx.createBuffer(1, len, actx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 2;
}
function sfxWeapon(id) {
  const tone = { pistol: 1200, smg: 1500, shotgun: 700, rifle: 1000 }[id] || 1200;
  const dur = { pistol: 0.12, smg: 0.07, shotgun: 0.2, rifle: 0.1 }[id] || 0.12;
  if (!actx || actx.state !== 'running') return;
  const now = performance.now();
  if (now - lastShot < 45) return;
  lastShot = now;
  const src = actx.createBufferSource();
  src.buffer = noiseBuf;
  src.playbackRate.value = 1200 / tone;
  const g = actx.createGain();
  g.gain.value = id === 'shotgun' ? 0.14 : 0.09;
  const f = actx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = tone;
  src.connect(f).connect(g).connect(actx.destination);
  src.start();
  g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur);
}
let lastShot = 0;
function sfxShot() {
  if (!actx || actx.state !== 'running') return;
  const now = performance.now();
  if (now - lastShot < 55) return;
  lastShot = now;
  const src = actx.createBufferSource();
  src.buffer = noiseBuf;
  const g = actx.createGain();
  g.gain.value = 0.09;
  const f = actx.createBiquadFilter();
  f.type = 'lowpass';
  f.frequency.value = 1400;
  src.connect(f).connect(g).connect(actx.destination);
  src.start();
}
function sfxTone(freq, dur, gain = 0.06, type = 'square') {
  if (!actx || actx.state !== 'running') return;
  const o = actx.createOscillator();
  const g = actx.createGain();
  o.type = type; o.frequency.value = freq;
  g.gain.setValueAtTime(gain, actx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, actx.currentTime + dur);
  o.connect(g).connect(actx.destination);
  o.start(); o.stop(actx.currentTime + dur);
}

// ---------------------------------------------------------------- match lifecycle
function newMatch(seedOverride) {
  clearScene();
  match = createMatch({
    seed: seedOverride !== undefined ? (seedOverride >>> 0)
      : (() => { const s = new URLSearchParams(location.search).get('seed'); return s ? (parseInt(s, 10) >>> 0) : ((Date.now() ^ (Math.random() * 1e6)) >>> 0); })(),
    bots: 14,
    revengeName: profile.lastKiller || null,
  });
  buildProps(match);
  look.yaw = match.player.yaw;
  match.player.bodyYaw = look.yaw;
  look.pitch = -0.08;
  camPos.set(match.player.x, 4, match.player.z + 8);
  acc = 0; prevBullets = 0; ended = false;
  startTime = performance.now();
  ui.feed.innerHTML = '';
  feedSig = '';
  ui.end.classList.add('hidden');
  ui.start.classList.add('hidden');
  ui.loading.style.display = 'none';
  running = true;
  last = performance.now();
  ui.hint.style.opacity = '0.9';
  setTimeout(() => { if (ui.hint) ui.hint.style.transition = 'opacity .6s'; ui.hint.style.opacity = '0'; }, 7000);
}

function showEnd() {
  ended = true;
  running = false;
  const r = match.result || { win: match.player.alive, rank: match.playerRank || 1, kills: match.player.kills, time: match.t };
  const total = match.entities.length;
  recordMatch(profile, r, total);
  if (r.win || match.revengeDone) profile.lastKiller = null;
  else if (match.playerKiller) profile.lastKiller = match.playerKiller;
  saveProfile(profile);
  paintCareer();
  ui.endtitle.textContent = r.win ? 'BOOYAH!' : 'KNOCKED OUT';
  ui.endtitle.className = r.win ? 'win' : 'lose';
  ui.endstats.innerHTML = `#<b>${r.rank}</b> of <b>${total}</b> &nbsp;·&nbsp; <b>${r.kills}</b> knockouts &nbsp;·&nbsp; <b>${Math.round(r.time)}s</b> survived`;
  ui.end.classList.remove('hidden');
  if (r.win) { sfxTone(660, 0.18, 0.08); setTimeout(() => sfxTone(880, 0.3, 0.08), 160); }
  else sfxTone(140, 0.4, 0.07, 'sawtooth');
}

if (ui.google) {
  ui.google.addEventListener('click', async () => {
    if (!googleConfigured()) {
      ui.note.textContent = 'Google sign-in is not switched on yet. You can play as a guest now, and your progress stays on this device.';
      ui.note.classList.remove('hidden');
      return;
    }
    ui.google.disabled = true;
    const res = await signInWithGoogle(profile);
    ui.google.disabled = false;
    if (res.ok) { profile = res.profile; paintProfile(); paintCareer(); ui.note.classList.add('hidden'); }
    else { ui.note.textContent = res.message; ui.note.classList.remove('hidden'); }
  });
}

ui.play.addEventListener('click', () => { if (isTouch) requestLandscape(); initAudio(); if (actx && actx.state === 'suspended') actx.resume(); newMatch(); });
ui.again.addEventListener('click', () => { if (isTouch) requestLandscape(); if (actx && actx.state === 'suspended') actx.resume(); newMatch(); });

// ---------------------------------------------------------------- multiplayer
// Host-authoritative star: the host runs the sim and is the only authority, guests send input
// and render snapshots. Signaling is PeerJS Cloud, so there is still no server of ours.
let net = null;
let netMode = 'solo';        // 'solo' | 'host' | 'guest'
let myNetId = null;          // guest: the connection id back to the host
const remoteSeats = new Map(); // host: connection id -> entity index
let mySeat = -1;             // guest: which entity is mine
let snapSeq = 0, inSeq = 0, lastSnapAt = 0, netInputTimer = 0, hostSnapTimer = 0;
let netMsg = '';
let joinTimer = 0;

// The room row lives at the bottom of the screen, so lift the control hint clear of it
// whenever the lobby is on screen instead of letting the two overlap.
function layoutKeyhint() {
  if (!ui.keyhint) return;
  const on = lobby.style.display !== 'none';
  const h = on ? lobby.offsetHeight : 0;
  ui.keyhint.style.transform = on && h ? 'translateY(-' + (h + 10) + 'px)' : '';
}

const lobby = document.createElement('div');
lobby.id = 'lobbyui';
lobby.style.cssText = 'position:fixed;left:50%;bottom:8px;transform:translateX(-50%);z-index:25;display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:center;pointer-events:auto;font:600 12px system-ui;color:#cfe6ff;max-width:92vw;';
lobby.innerHTML = '<button id="hostbtn" class="ghost" style="pointer-events:auto">HOST ROOM</button>'
  + '<input id="roomcode" placeholder="CODE" maxlength="4" style="width:78px;text-transform:uppercase;text-align:center;background:rgba(10,16,24,.82);border:1px solid rgba(255,255,255,.25);border-radius:9px;color:#eaf2ff;padding:9px 6px;font:700 13px ui-monospace,monospace;letter-spacing:.18em;pointer-events:auto">'
  + '<button id="joinbtn" class="ghost" style="pointer-events:auto">JOIN</button>'
  + '<span id="netmsg" style="opacity:.9;pointer-events:none"></span>';
document.body.appendChild(lobby);
const lobbyMsg = lobby.querySelector('#netmsg');
const codeInput = lobby.querySelector('#roomcode');
function setNetMsg(t) { netMsg = t; lobbyMsg.textContent = t; layoutKeyhint(); }
lobby.querySelector('#hostbtn').addEventListener('click', () => {
  if (net) { net.destroy(); net = null; }
  netMode = 'host';
  setNetMsg('Starting room...');
  net = createNet(onNetEvent);
  window.__flnet = net;
  net.host();
});
lobby.querySelector('#joinbtn').addEventListener('click', () => {
  const c = normaliseCode(codeInput.value);
  if (c.length !== 4) { setNetMsg('Enter the 4-character code.'); return; }
  if (net) { net.destroy(); net = null; }
  netMode = 'guest';
  setNetMsg('Joining ' + c + '...');
  net = createNet(onNetEvent);
  window.__flnet = net;
  clearTimeout(joinTimer);
  joinTimer = setTimeout(() => {
    if (netMode === 'guest' && myNetId === null) {
      setNetMsg('Could not reach room ' + c + '. Same wifi on both phones is the most reliable; try again or pick another code.');
    }
  }, 18000);
  net.join(c);
});

function onNetEvent(kind, p2) {
  if (kind === 'host-ready') { setNetMsg('Room ' + p2.code + ' - waiting for players'); }
  else if (kind === 'guest-joined') {
    setNetMsg('Player joined - starting');
    if (!match || match.state === 'over') { startHostMatch(); }
    seatGuest(p2.id);
  }
  else if (kind === 'connected') {
    myNetId = p2.id;
    clearTimeout(joinTimer);
    setNetMsg('Connected - waiting for the host');
  }
  else if (kind === 'data') { onNetData(p2.id, p2.msg); }
  else if (kind === 'guest-left') {
    const idx = remoteSeats.get(p2.id);
    if (idx !== undefined && match && match.entities[idx]) {
      const e = match.entities[idx];
      e.remote = false; e.netInput = null; e.human = false;
      remoteSeats.delete(p2.id);
    }
    setNetMsg('A player left');
  }
  else if (kind === 'error') {
    clearTimeout(joinTimer);
    setNetMsg(p2.message || 'Connection problem');
  }
}

function onNetData(id, msg) {
  if (!msg || !msg.t) return;
  if (msg.t === 'hello' && netMode === 'guest') {
    mySeat = msg.you | 0;
    newMatch(msg.seed);
    if (match.entities[mySeat]) match.player = match.entities[mySeat];
    setNetMsg('Playing in room ' + (net ? net.code : ''));
    return;
  }
  if (msg.t === 'in' && netMode === 'host' && match) {
    if (!remoteSeats.has(id)) seatGuest(id);
    const idx = remoteSeats.get(id);
    const e = idx === undefined ? null : match.entities[idx];
    if (!e) return;
    e.netInput = {
      moveX: msg.mx || 0, moveZ: msg.mz || 0, yaw: msg.yaw || 0, pitch: msg.pitch || 0,
      fire: !!msg.fire, reload: !!msg.rl, heal: !!msg.hl, jump: !!msg.jp,
      crouch: !!msg.cr, prone: !!msg.pr, stand: !!msg.st, gloo: !!msg.gl, aimAssist: true,
    };
    return;
  }
  if (msg.t === 'snap' && netMode === 'guest') { applySnapshot(msg); return; }
}

function startHostMatch() {
  initAudio();
  newMatch();
  netMode = 'host';
}

function seatGuest(connId) {
  if (!match) return -1;
  if (remoteSeats.has(connId)) return remoteSeats.get(connId);
  const idx = match.entities.findIndex((e) => !e.isPlayer && !e.remote);
  if (idx < 0) { setNetMsg('Room is full'); return -1; }
  const e = match.entities[idx];
  e.remote = true; e.human = true; e.netInput = { moveX: 0, moveZ: 0, yaw: e.yaw };
  remoteSeats.set(connId, idx);
  if (net) net.send(connId, { t: 'hello', you: idx, seed: match.seed });
  return idx;
}

function hostBroadcast(dt) {
  if (netMode !== 'host' || !net || !match || net.peerCount === 0) return;
  hostSnapTimer += dt;
  if (hostSnapTimer < 1 / 15) return;
  hostSnapTimer = 0;
  const ents = match.entities.map((e) => ({
    x: +e.x.toFixed(2), z: +e.z.toFixed(2), y: +(e.y || 0).toFixed(2), yaw: +e.yaw.toFixed(3),
    hp: Math.round(e.hp), a: e.alive ? 1 : 0, st: e.stance === 'prone' ? 2 : e.stance === 'crouch' ? 1 : 0,
    w: e.weapon, mag: e.mag, res: e.reserve, k: e.kills || 0, g: e.gliding ? 1 : 0,
  }));
  const bul = match.bullets.slice(-8).map((b) => [+b.x1.toFixed(1), +b.z1.toFixed(1), +b.x2.toFixed(1), +b.z2.toFixed(1)]);
  net.broadcast({
    t: 'snap', s: ++snapSeq, ts: +match.t.toFixed(2), phase: match.phase, state: match.state,
    ents: ents, bul: bul,
    zone: { cx: +match.zone.cx.toFixed(1), cz: +match.zone.cz.toFixed(1), r: +match.zone.r.toFixed(1) },
    res: match.result || null,
  });
}

function applySnapshot(s) {
  if (!match) return;
  if (Array.isArray(s.ents)) {
    for (let i = 0; i < s.ents.length && i < match.entities.length; i++) {
      const e = match.entities[i], v = s.ents[i];
      e.px = e.x; e.pz = e.z; e.pyaw = e.yaw;
      e.x = v.x; e.z = v.z; e.y = v.y; e.yaw = v.yaw;
      e.hp = v.hp; e.alive = !!v.a;
      e.stance = v.st === 2 ? 'prone' : v.st === 1 ? 'crouch' : 'stand';
      e.weapon = v.w; e.mag = v.mag; e.reserve = v.res; e.kills = v.k; e.gliding = !!v.g;
    }
  }
  match.bullets = (s.bul || []).map((b) => ({ x1: b[0], z1: b[1], x2: b[2], z2: b[3], t: 0, life: 0.07 }));
  if (s.zone) { match.zone.cx = s.zone.cx; match.zone.cz = s.zone.cz; match.zone.r = s.zone.r; }
  match.t = s.ts; match.phase = s.phase; match.state = s.state;
  if (s.res) match.result = s.res;
  if (mySeat >= 0 && match.entities[mySeat]) match.player = match.entities[mySeat];
  lastSnapAt = performance.now();
}

function guestTick(dt) {
  if (!match || !net || myNetId === null) return;
  let f = 0, r = 0;
  if (keys['w'] || keys['arrowup']) f += 1;
  if (keys['s'] || keys['arrowdown']) f -= 1;
  if (keys['d'] || keys['arrowright']) r += 1;
  if (keys['a'] || keys['arrowleft']) r -= 1;
  if (touch.stickId !== null) { f += -touch.stickY; r += touch.stickX; }
  const mv = moveFromLook(f, r);
  netInputTimer += dt;
  if (netInputTimer < 1 / 20) return;
  netInputTimer = 0;
  net.send(myNetId, {
    t: 'in', s: ++inSeq, mx: +mv.x.toFixed(3), mz: +mv.z.toFixed(3),
    yaw: +look.yaw.toFixed(4), pitch: +look.pitch.toFixed(4),
    fire: !!(mouseFire || touch.fire), rl: wantReload, hl: wantHeal, jp: wantJump,
    cr: wantCrouch, pr: wantProne, st: wantStand, gl: wantGloo,
  });
  wantReload = false; wantHeal = false; wantJump = false;
  wantCrouch = false; wantProne = false; wantStand = false; wantGloo = false;
}

// ---------------------------------------------------------------- orientation
// Phones play in landscape. Ask for fullscreen and a landscape lock on the first tap; if the
// browser refuses either, show a rotate prompt instead of rendering a portrait layout.
let rotateEl = null;
function portraitNow() { return window.innerHeight > window.innerWidth * 1.05; }
function buildRotateOverlay() {
  const d = document.createElement('div');
  d.id = 'rotateui';
  d.style.cssText = 'position:fixed;inset:0;z-index:40;display:none;flex-direction:column;align-items:center;justify-content:center;gap:16px;background:rgba(6,10,16,.95);color:#e8f1ff;font:600 15px/1.5 system-ui;text-align:center;padding:24px;pointer-events:auto;';
  d.innerHTML = '<div style="font-size:44px;line-height:1">&#8635;</div><div style="font-size:17px">Rotate your phone to landscape</div><div style="opacity:.72;font-weight:400">FIRELINE plays sideways. Turn the phone so its long edge is flat.</div><button id="rotateanyway" style="margin-top:8px;padding:10px 16px;border-radius:999px;border:1px solid rgba(255,255,255,.28);background:rgba(255,255,255,.08);color:#cfe6ff;font:600 12px system-ui;letter-spacing:.04em;pointer-events:auto;">PLAY IN PORTRAIT ANYWAY</button>';
  document.body.appendChild(d);
  d.querySelector('#rotateanyway').addEventListener('click', () => { d.dataset.dismissed = '1'; paintRotate(); });
  return d;
}
function paintRotate() {
  if (!rotateEl) return;
  const show = isTouch && portraitNow() && rotateEl.dataset.dismissed !== '1';
  rotateEl.style.display = show ? 'flex' : 'none';
}
const orient = { attempts: 0, fullscreen: false, lock: 'none', error: null, gesture: false };
async function requestLandscape() {
  if (!isTouch) return;
  orient.attempts++;
  try {
    if (!document.fullscreenElement && document.documentElement.requestFullscreen) {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    }
    orient.fullscreen = !!document.fullscreenElement;
  } catch (e) {
    orient.fullscreen = !!document.fullscreenElement;
    orient.error = (e && e.name) || 'fullscreen-error';
  }
  try {
    if (screen.orientation && screen.orientation.lock) {
      await screen.orientation.lock('landscape');
      orient.lock = screen.orientation.type || 'locked';
    } else {
      orient.lock = 'unsupported';
    }
  } catch (e) {
    orient.lock = 'refused:' + ((e && e.name) || 'error');
  }
  paintRotate();
}
if (isTouch) {
  rotateEl = buildRotateOverlay();
  paintRotate();
  // come up in landscape without him doing anything: try straight away, then again on the
  // first real touch, which is the earliest moment a browser will honour fullscreen and lock
  requestLandscape();
  const askOnce = () => {
    if (orient.gesture) return;
    orient.gesture = true;
    requestLandscape();
  };
  ['pointerdown', 'touchend', 'click', 'keydown'].forEach((ev) =>
    window.addEventListener(ev, askOnce, { once: true, passive: true }));
}
window.addEventListener('orientationchange', () => setTimeout(paintRotate, 250));

if (isTouch) {
  ui.keyhint.textContent = 'Left thumb: move · right thumb: look · FIRE to shoot';
  ui.hint.textContent = 'Left thumb moves · drag right side to look · hold FIRE';
} else {
  ui.keyhint.innerHTML = '<b>WASD</b> move &nbsp;·&nbsp; <b>mouse</b> look &nbsp;·&nbsp; <b>click</b> shoot &nbsp;·&nbsp; <b>R</b> reload &nbsp;·&nbsp; <b>E</b> medkit';
  ui.hint.textContent = 'WASD move · mouse look · click to shoot · R reload · E med';
}

// ---------------------------------------------------------------- render helpers
function rayBoxT(ox, oy, oz, dx, dy, dz, o) {
  let tmin = 0, tmax = 1e9;
  const minX = o.x - o.w / 2, maxX = o.x + o.w / 2;
  const minY = 0, maxY = o.h;
  const minZ = o.z - o.d / 2, maxZ = o.z + o.d / 2;
  const axes = [[ox, dx, minX, maxX], [oy, dy, minY, maxY], [oz, dz, minZ, maxZ]];
  for (const [o0, d0, lo, hi] of axes) {
    if (Math.abs(d0) < 1e-8) { if (o0 < lo || o0 > hi) return Infinity; continue; }
    let t1 = (lo - o0) / d0, t2 = (hi - o0) / d0;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    if (tmin > tmax) return Infinity;
  }
  return tmin;
}

const lerp = (a, b, t) => a + (b - a) * t;
function lerpAngle(a, b, t) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
}

function syncWorld(m, alpha, dt = 0.016) {
  // ground markers under each player
  const flat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), -Math.PI / 2);
  m.entities.forEach((e, i) => {
    const vis = e.alive ? 1 : 0;
    const x = lerp(e.px ?? e.x, e.x, alpha);
    const z = lerp(e.pz ?? e.z, e.z, alpha);
    tmpV.set(x, 0.05, z); tmpS.set(vis, vis, vis);
    tmpMat.compose(tmpV, flat, tmpS);
    shadowMesh.setMatrixAt(i, tmpMat);
    tmpV.set(x, 0.08, z);
    tmpMat.compose(tmpV, flat, tmpS);
    ringMesh.setMatrixAt(i, tmpMat);
  });
  shadowMesh.instanceMatrix.needsUpdate = true;
  ringMesh.instanceMatrix.needsUpdate = true;
  const walls = m.glooWalls || [];
  if (glooMesh) {
    for (let i = 0; i < MAX_GLOO; i++) {
      const w = walls[i];
      if (w) {
        tmpV.set(w.x, w.h / 2, w.z);
        tmpS.set(w.w, w.h, w.d);
      } else {
        tmpV.set(0, -50, 0);
        tmpS.set(0.001, 0.001, 0.001);
      }
      tmpMat.compose(tmpV, tmpQ.identity(), tmpS);
      glooMesh.setMatrixAt(i, tmpMat);
    }
    glooMesh.instanceMatrix.needsUpdate = true;
  }
  syncChars(m, alpha, dt);

  // loot: one slot per kind, so each pickup draws its own shape
  const slot = {};
  let lootIdx = 0;
  for (const k in lootByKind) slot[k] = 0;
  for (const it of m.loot) {
    const kind = lootByKind[it.kind] ? it.kind : 'other';
    const bucket = lootByKind[kind];
    if (!bucket || slot[kind] >= bucket.cap) continue;
    const s = it.taken ? 0 : 1;
    const bob = it.taken ? 0 : Math.sin(performance.now() * 0.003 + it.bob) * 0.03;
    tmpQ.setFromAxisAngle(UP, performance.now() * 0.0012 + it.bob);
    tmpV.set(it.x, 0.17 + bob, it.z);
    tmpS.set(s, s, s);
    tmpMat.compose(tmpV, tmpQ, tmpS);
    bucket.mesh.setMatrixAt(slot[kind], tmpMat);
    lootMat.copy(tmpMat);
    bucket.mesh.setColorAt(slot[kind], col.setHex(lootColor(it)));
    if (lootShadowMesh && lootIdx < lootShadowMesh.instanceMatrix.count) {
      tmpQ.identity();
      tmpV.set(it.x, 0.02, it.z);
      tmpS.set(s, s, s);
      tmpMat.compose(tmpV, tmpQ, tmpS);
      lootShadowMesh.setMatrixAt(lootIdx, tmpMat);
      lootIdx++;
    }
    if (kind === 'medkit' && medCrossMesh && slot[kind] < medCrossMesh.instanceMatrix.count) {
      tmpMat.compose(tmpV, tmpQ, tmpS);
      medCrossMesh.setMatrixAt(slot[kind], lootMat);
    }
    slot[kind]++;
  }
  if (medCrossMesh) {
    medCrossMesh.count = slot.medkit || 0;
    medCrossMesh.instanceMatrix.needsUpdate = true;
  }
  if (lootShadowMesh) {
    lootShadowMesh.count = lootIdx;
    lootShadowMesh.instanceMatrix.needsUpdate = true;
  }
  for (const kind in lootByKind) {
    const bucket = lootByKind[kind];
    bucket.mesh.count = slot[kind] || 0;
    bucket.mesh.instanceMatrix.needsUpdate = true;
    if (bucket.mesh.instanceColor) bucket.mesh.instanceColor.needsUpdate = true;
  }

  // zone
  const z = m.zone;
  zoneWall.position.set(z.cx, 7, z.cz);
  zoneWall.scale.set(z.r, 14, z.r);
  zoneRing.position.set(z.cx, 0.08, z.cz);
  zoneRing.scale.set(z.r, z.r, 1);
  if (z.mode === 'shrink') {
    nextRing.visible = false;
  } else {
    nextRing.visible = true;
    nextRing.position.set(z.tx, 0.12, z.tz);
    nextRing.scale.set(z.tr, 1, z.tr);
  }

  // tracers
  const pos = tracerLines.geometry.attributes.position;
  const n = Math.min(m.bullets.length, MAX_TRACERS);
  for (let i = 0; i < MAX_TRACERS; i++) {
    const b = m.bullets[i];
    const j = i * 6;
    if (i < n && b) {
      pos.array[j] = b.x1; pos.array[j + 1] = 1.15; pos.array[j + 2] = b.z1;
      pos.array[j + 3] = b.x2; pos.array[j + 4] = 1.15; pos.array[j + 5] = b.z2;
    } else {
      pos.array[j] = 0; pos.array[j + 1] = -50; pos.array[j + 2] = 0;
      pos.array[j + 3] = 0; pos.array[j + 4] = -50; pos.array[j + 5] = 0;
    }
  }
  pos.needsUpdate = true;
}

function portrait2() { return camera.aspect < 0.95; }
function updateCamera(m, dt, alpha) {
  const aimTarget = aiming ? 1 : 0;
  aimMix += (aimTarget - aimMix) * (1 - Math.exp(-AIM_EASE * dt));
  if (Math.abs(aimTarget - aimMix) < 0.002) aimMix = aimTarget;
  const fov = baseFov * (1 - (1 - AIM_FOV_RATIO) * aimMix);
  if (Math.abs(camera.fov - fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  const p = m.player;
  const dropping = m.phase === 'drop';
  const px = lerp(p.px ?? p.x, p.x, alpha);
  const pz = lerp(p.pz ?? p.z, p.z, alpha);
  const targetY = dropping ? (p.y || 0) + 1.2 : portrait2() ? 1.95 : 1.7;
  const portrait = camera.aspect < 0.95;
  const dist = dropping ? (portrait ? 11 : 13) : portrait ? 6.4 : 5.2;
  const pitchUse = dropping ? Math.min(look.pitch, -0.25) : look.pitch;
  const cy = Math.cos(pitchUse), sy = Math.sin(pitchUse);
  const fx = Math.sin(look.yaw) * cy, fz = Math.cos(look.yaw) * cy, fy = sy;
  const tx = px, ty = targetY, tz = pz;
  const rx = Math.cos(look.yaw), rz = -Math.sin(look.yaw);
  let desired = new THREE.Vector3(tx - fx * dist + rx * 0.85, ty - fy * dist + 1.35, tz - fz * dist + rz * 0.85);
  // pull the camera in if a wall is in the way
  const dx = desired.x - tx, dy = desired.y - ty, dz = desired.z - tz;
  const len = Math.hypot(dx, dy, dz) || 1;
  let tHit = len;
  for (const o of m.obstacles) {
    const t = rayBoxT(tx, ty, tz, dx / len, dy / len, dz / len, o);
    if (t > 0.1 && t < tHit) tHit = t;
  }
  if (tHit < len) desired.set(tx + (dx / len) * (tHit * 0.85), ty + (dy / len) * (tHit * 0.85), tz + (dz / len) * (tHit * 0.85));
  const k = 1 - Math.exp(-14 * dt);
  camPos.lerp(desired, k);
  camera.position.copy(camPos);
  const shake = m.shake || 0;
  if (shake > 0.001) {
    camera.position.x += (Math.random() - 0.5) * shake;
    camera.position.y += (Math.random() - 0.5) * shake;
  }
  camera.lookAt(tx + fx * 14, ty + fy * 14 + 0.35, tz + fz * 14);
  if (typeof p.bodyYaw !== 'number') p.bodyYaw = look.yaw;
  const bodyTgt = bodyTargetYaw();
  if (bodyTgt !== null) {
    const snap = aiming || mouseFire || touch.fire || (performance.now() - lastShotAt < shotHoldMs());
    p.bodyYaw = turnToward(p.bodyYaw, bodyTgt, snap ? 22 : 9, dt);
  }
  p.yaw = look.yaw;
  p.pitch = look.pitch;
  if (Math.abs(aimMix - scopeShown) > 0.01) { scopeShown = aimMix; scopeEl.style.opacity = String((aimMix * 0.96).toFixed(3)); }
  if (debugEl) {
    const nowMs = performance.now();
    if (!dbgFrom) { dbgFrom = { x: p.x, z: p.z, t: nowMs }; }
    if (nowMs - dbgT > 120) {
      dbgT = nowMs;
      if (nowMs - dbgFrom.t > 500) { dbgMoved = { x: p.x - dbgFrom.x, z: p.z - dbgFrom.z }; dbgFrom = { x: p.x, z: p.z, t: nowMs }; }
      const camDeg = ((Math.atan2(Math.sin(look.yaw), Math.cos(look.yaw)) * 180 / Math.PI) + 360) % 360;
      const mvDeg = ((Math.atan2(lastMv.x, lastMv.z) * 180 / Math.PI) + 360) % 360;
      const mvLen = Math.hypot(lastMv.x, lastMv.z);
      const actDeg = dbgMoved ? ((Math.atan2(dbgMoved.x, dbgMoved.z) * 180 / Math.PI) + 360) % 360 : null;
      const actLen = dbgMoved ? Math.hypot(dbgMoved.x, dbgMoved.z) : 0;
      debugEl.textContent =
        'cam yaw   ' + camDeg.toFixed(1) + '\n' +
        'stick     x ' + lastStick.x.toFixed(2) + '  y ' + lastStick.y.toFixed(2) + '\n' +
        'ask world ' + (mvLen > 0.05 ? mvDeg.toFixed(1) + ' deg  len ' + mvLen.toFixed(2) : 'none') + '\n' +
        'went      ' + (actLen > 0.3 ? actDeg.toFixed(1) + ' deg  ' + actLen.toFixed(2) + ' m/0.5s' : 'still') + '\n' +
        'body yaw  ' + ((((p.bodyYaw || 0) * 180 / Math.PI) % 360 + 360) % 360).toFixed(1) + '\n' +
        'aim ' + (aiming ? 'ON' : 'off') + '  fov ' + camera.fov.toFixed(1);
    }
  }
}

// ---------------------------------------------------------------- hud
let feedSig = '';
function updateHud(m) {
  const alive = countAlive(m);
  ui.alive.textContent = alive;
  ui.kills.textContent = m.player.kills;
  const z = m.zone;
  if (m.phase === 'drop') {
    ui.zone.textContent = `Gliding - landing in ${Math.max(0, Math.ceil(m.dropTimer))}s`;
    ui.zone.classList.add('closing');
  } else if (z.mode === 'wait') {
    ui.zone.textContent = `Zone closes in ${Math.max(0, Math.ceil(z.timer))}s`;
    ui.zone.classList.remove('closing');
  } else {
    ui.zone.textContent = 'Zone closing';
    ui.zone.classList.add('closing');
  }
  const hp = Math.max(0, Math.round(m.player.hp));
  ui.hp.style.width = hp + '%';
  ui.ap.style.width = Math.max(0, Math.round(m.player.armor)) + '%';
  ui.hpnum.textContent = `${hp} HP · ${Math.round(m.player.armor)} armour · ${m.player.meds} med · ${m.player.gloo || 0} gloo`;
  const w = WEAPONS[m.player.weapon];
  const rar = RARITY[m.player.weaponRarity || 0];
  ui.wname.textContent = rar === 'white' ? w.name : `${rar} ${w.name}`;
  ui.wname.style.color = m.player.weaponRarity === 2 ? '#ffcf4d' : m.player.weaponRarity === 1 ? '#8ecae6' : '';
  const reloading = m.player.reloadT > 0;
  if (reloading) {
    ui.wammo.innerHTML = `RELOADING <small>/ ${m.player.reserve >= PISTOL_RESERVE ? '\u221E' : m.player.reserve}</small>`;
    ui.wammo.style.color = '#ffb45e';
  } else {
    const resTxt = m.player.reserve >= PISTOL_RESERVE ? '\u221E' : m.player.reserve;
    ui.wammo.innerHTML = `${m.player.mag} <small>/ ${resTxt}</small>`;
    ui.wammo.style.color = m.player.mag === 0 ? '#ff7a5c' : '';
  }
  if (touchUI) {
    touchUI.medCount.textContent = m.player.meds;
    const st = m.player.stance || 'stand';
    touchUI.stance.textContent = st === 'prone' ? 'PRONE' : st === 'crouch' ? 'CROUCH' : 'STAND';
    if (touchUI.glooCount) touchUI.glooCount.textContent = m.player.gloo || 0;
    if (touchUI.reload) {
      const rc = touchUI.reload.querySelector('#reloadcount');
      if (rc) rc.textContent = m.player.reserve;
      touchUI.reload.style.opacity = reloading ? '0.55' : '1';
      touchUI.reload.style.borderColor = reloading ? 'rgba(255,180,94,.9)' : 'rgba(255,255,255,.5)';
      touchUI.reload.style.background = m.player.mag === 0 && !reloading ? 'rgba(255,107,61,.55)' : 'rgba(30,44,58,.85)';
    }
  }

  const lastEvents = m.events.slice(-4);
  const sig = lastEvents.map((ev) => ev.text).join('|');
  if (sig !== feedSig) {
    feedSig = sig;
    ui.feed.innerHTML = lastEvents.map((ev) => `<div class="feedline ${ev.kind || ''}">${ev.text.replace(/</g, '&lt;')}</div>`).join('');
  }

  if (mapCtx) drawMinimap(m);
  if (ui.areaname) {
    const area = areaAt(m.player.x, m.player.z);
    if (ui.areaname.textContent !== area) ui.areaname.textContent = area;
  }
  const sinceHit = m.t - m.player.lastHitT;
  ui.vignette.style.opacity = sinceHit < 0.6 ? String(Math.max(0, 0.85 - sinceHit)) : '0';
  ui.hitmark.className = m.hitMarker > 0 ? 'on' : '';
}

// ---------------------------------------------------------------- minimap
function drawMinimap(m) {
  const size = ui.minimap.width;
  const pad = 4;
  const scale = (size - pad * 2) / WORLD;
  const px = (x) => size / 2 + x * scale;
  const g = mapCtx;
  g.clearRect(0, 0, size, size);
  g.fillStyle = 'rgba(30,44,34,0.85)';
  g.fillRect(0, 0, size, size);
  // areas
  for (const a of AREAS) {
    g.beginPath();
    g.arc(px(a.x), px(a.z), Math.max(4, a.r * scale), 0, Math.PI * 2);
    g.fillStyle = 'rgba(150,170,190,0.28)';
    g.fill();
  }
  // zone
  const z = m.zone;
  g.beginPath();
  g.arc(px(z.cx), px(z.cz), Math.max(1, z.r * scale), 0, Math.PI * 2);
  g.strokeStyle = '#ff5577';
  g.lineWidth = 1.5;
  g.stroke();
  if (z.mode === 'wait') {
    g.beginPath();
    g.arc(px(z.tx), px(z.tz), Math.max(1, z.tr * scale), 0, Math.PI * 2);
    g.strokeStyle = 'rgba(255,255,255,0.6)';
    g.setLineDash([2, 3]);
    g.stroke();
    g.setLineDash([]);
  }
  // revenge target
  if (m.revengeId) {
    const rev = m.entities.find((e) => e.id === m.revengeId && e.alive);
    if (rev) {
      g.beginPath();
      g.arc(px(rev.x), px(rev.z), 3, 0, Math.PI * 2);
      g.fillStyle = '#ff2d55';
      g.fill();
    }
  }
  // player
  const p = m.player;
  const ang = Math.atan2(Math.sin(look.yaw), Math.cos(look.yaw));
  g.save();
  g.translate(px(p.x), px(p.z));
  g.rotate(-ang + Math.PI);
  g.beginPath();
  g.moveTo(0, -5);
  g.lineTo(3.5, 4);
  g.lineTo(-3.5, 4);
  g.closePath();
  g.fillStyle = '#2ec4f0';
  g.fill();
  g.restore();
}

// ---------------------------------------------------------------- loop
function tickOnce() {
  const m = match;
  const p = m.player;
  for (const e of m.entities) { e.px = e.x; e.pz = e.z; e.pyaw = e.yaw; }

  let f = 0, r = 0;
  if (keys['w'] || keys['arrowup']) f += 1;
  if (keys['s'] || keys['arrowdown']) f -= 1;
  if (keys['d'] || keys['arrowright']) r += 1;
  if (keys['a'] || keys['arrowleft']) r -= 1;
  if (touch.stickId !== null) { f += -touch.stickY; r += touch.stickX; }
  const mv = moveFromLook(f, r);
  lastMv = { x: mv.x, z: mv.z };
  lastStick = { x: touch.stickId !== null ? touch.stickX : 0, y: touch.stickId !== null ? touch.stickY : 0 };

  if (wantReload && aiming) { aiming = false; paintAim(); }
  if (aiming) scopeAssist(TICK);
  camera.getWorldDirection(_aimDir);
  p.aimPoint = { x: camera.position.x + _aimDir.x * 60, z: camera.position.z + _aimDir.z * 60 };
  const input = {
    moveX: mv.x, moveZ: mv.z, yaw: look.yaw, pitch: look.pitch,
    fire: mouseFire || touch.fire,
    reload: wantReload, heal: wantHeal, aimAssist: true,
    jump: wantJump, crouch: wantCrouch, prone: wantProne, stand: wantStand, gloo: wantGloo,
  };
  wantReload = false; wantHeal = false;
  wantJump = false; wantCrouch = false; wantProne = false; wantStand = false; wantGloo = false;

  const before = m.bullets.length;
  const hitsBefore = m.player.kills;
  const hurtBefore = m.player.lastHitT;
  step(m, TICK, p.alive ? input : null);
  if (p.reloadT > 0 && aiming) { aiming = false; paintAim(); }
  if (m.bullets.length > before) sfxWeapon(p.weapon);
  if (m.hitMarker > 0.1 && lastHitMarker <= 0.1) sfxTone(1800, 0.05, 0.05, 'square');
  lastHitMarker = m.hitMarker;
  if (m.player.kills > hitsBefore) { sfxTone(520, 0.16, 0.07, 'triangle'); setTimeout(() => sfxTone(780, 0.22, 0.06, 'triangle'), 90); }
  if (m.player.lastHitT > hurtBefore) sfxTone(120, 0.09, 0.05, 'sawtooth');
  if (p.alive && Math.hypot(p.x - m.zone.cx, p.z - m.zone.cz) > m.zone.r && !zoneWarned) {
    zoneWarned = true;
    sfxTone(300, 0.3, 0.06, 'sine');
    setTimeout(() => sfxTone(240, 0.4, 0.06, 'sine'), 320);
  }
  if (p.alive && Math.hypot(p.x - m.zone.cx, p.z - m.zone.cz) <= m.zone.r) zoneWarned = false;
  prevBullets = m.bullets.length;

  if (m.playerDead || m.state === 'over') {
    if (!ended) showEnd();
  }
}

function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (running && match) {
    let alpha;
    if (netMode === 'guest') {
      guestTick(dt);
      alpha = Math.min(1, (performance.now() - lastSnapAt) / 66);
    } else {
      acc += dt;
      let guard = 0;
      while (acc >= TICK && guard < 5) { tickOnce(); acc -= TICK; guard++; }
      if (guard >= 5) acc = 0;
      alpha = Math.min(1, acc / TICK);
      hostBroadcast(dt);
    }
    syncWorld(match, alpha, dt);
    updateCamera(match, dt, alpha);
    updateShotFx(match);
    fadePuffs(dt);
    updateHud(match);
    const wantLobby = (match.state === 'playing' && !ended) ? 'none' : 'flex';
    if (lobby.style.display !== wantLobby) { lobby.style.display = wantLobby; layoutKeyhint(); }
    skyDome.position.copy(camera.position);
    if (horizonMesh) horizonMesh.position.set(camera.position.x, 0, camera.position.z);
    sun.position.set(match.player.x + 46, 78, match.player.z + 30);
    sun.target.position.set(match.player.x, 0, match.player.z);
    sun.target.updateMatrixWorld();
    renderer.render(scene, camera);
    // adaptive resolution if the phone is struggling
    frameAvg = frameAvg * 0.95 + dt * 1000 * 0.05;
    if (frameAvg > 26 && pixelRatioStep < 2) {
      pixelRatioStep++;
      renderer.setPixelRatio(1);
    }
  } else if (match) {
    syncWorld(match, 1, 0);
    updateCamera(match, dt, 1);
    renderer.render(scene, camera);
  }
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------- resize / lifecycle
function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  paintRotate();
  baseFov = w / h < 0.95 ? 72 : 62;
  camera.fov = baseFov * (1 - (1 - AIM_FOV_RATIO) * aimMix);
  camera.updateProjectionMatrix();
  renderer.setSize(w, h, false);
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', () => setTimeout(resize, 250));
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { running = false; }
  else if (match && !ended && !match.playerDead) { running = true; last = performance.now(); acc = 0; }
});
canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); running = false; });
canvas.addEventListener('webglcontextrestored', () => { if (match && !ended) { running = true; last = performance.now(); } });

// ---------------------------------------------------------------- boot
// debug hook: lets a test harness run a whole match headlessly in the page
window.__fireline = {
  get match() { return match; },
  get scene() { return scene; },
  get renderer() { return renderer; },
  get sun() { return sun; },
  get fps() { return Math.round(1000 / Math.max(1, frameAvg)); },
  get info() { return { calls: renderer.info.render.calls, tris: renderer.info.render.triangles, shadows: renderer.shadowMap.enabled }; },
  get aiming() { return aiming; },
  get bodyYaw() { return match && match.player ? +(match.player.bodyYaw || 0).toFixed(1) : null; },
  get orient() { return { attempts: orient.attempts, fullscreen: orient.fullscreen, lock: orient.lock, error: orient.error, portrait: portraitNow(), overlay: !!(rotateEl && rotateEl.style.display !== 'none') }; },
  get aimMix() { return +aimMix.toFixed(3); },
  get fov() { return +camera.fov.toFixed(2); },
  setAim(v) { aiming = !!v; paintAim(); return aiming; },
  startMatch: () => { initAudio(); newMatch(); },
  fastForward(seconds = 200) {
    if (!match) return null;
    const p = match.player;
    const input = { moveX: 0, moveZ: 0, yaw: 0, fire: true, aimAssist: true };
    let n = 0;
    while (match.state === 'playing' && match.t < seconds) {
      // simple scripted player: walk to the zone centre, shoot at anything in front
      const z = match.zone;
      const a = Math.atan2(z.cx - p.x, z.cz - p.z);
      input.yaw = p.alive ? a : 0;
      input.moveX = p.alive ? Math.sin(a) : 0;
      input.moveZ = p.alive ? Math.cos(a) : 0;
      step(match, TICK, p.alive ? input : null);
      n++;
    }
    return { steps: n, t: match.t, state: match.state, alive: countAlive(match), result: match.result, playerAlive: p.alive };
  },
  renderNow() { if (match) { syncWorld(match, 1); updateCamera(match, 0.016, 1); updateShotFx(match); fadePuffs(0.016); updateHud(match); renderer.render(scene, camera); } },
  get shots() { return match && match.shotLog ? match.shotLog.slice(-8) : []; },
};

resize();
paintProfile();
paintCareer();
loadCharacterModel().then((ok) => {
  if (!ok) console.warn('running without character models');
  ui.loading.style.display = 'none';
  ui.play.disabled = false;
});
requestAnimationFrame((t) => { last = t; frame(t); });
