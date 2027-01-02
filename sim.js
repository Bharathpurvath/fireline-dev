// FIRELINE - pure simulation core. No rendering, no DOM. Runs in node for tests.

export const WORLD = 320;
export const HALF = WORLD / 2;
export const TAU = Math.PI * 2;

export const PISTOL_RESERVE = 999; // "unlimited": the pistol is always a way back to ammo
export const BOT_REACH = 18; // bots keep the old pistol reach even though the player's pistol now goes further
export const WEAPONS = {
  pistol: { id: 'pistol', name: 'Pistol', dmg: 22, rate: 0.28, mag: 12, reserve: 36, range: 30, spread: 0.012, pellets: 1, auto: false, reload: 1.1, color: 0xffd166 },
  smg: { id: 'smg', name: 'SMG', dmg: 13, rate: 0.075, mag: 30, reserve: 120, range: 16, spread: 0.035, pellets: 1, auto: true, reload: 1.5, color: 0x8ecae6 },
  shotgun: { id: 'shotgun', name: 'Shotgun', dmg: 12, rate: 0.85, mag: 6, reserve: 30, range: 9, spread: 0.09, pellets: 6, auto: false, reload: 1.8, color: 0xffb703 },
  rifle: { id: 'rifle', name: 'Rifle', dmg: 28, rate: 0.12, mag: 30, reserve: 120, range: 36, spread: 0.014, pellets: 1, auto: true, reload: 1.9, color: 0xef476f },
};
export const WEAPON_IDS = ['pistol', 'smg', 'shotgun', 'rifle'];
export const RARITY = ['white', 'blue', 'gold'];
export const RARITY_DMG = [1, 1.1, 1.21];
export const RARITY_MAG = [1, 1.25, 1.5];

export function weaponMag(id, rarity) {
  return Math.round(WEAPONS[id].mag * RARITY_MAG[rarity || 0]);
}
export function weaponDmg(id, rarity) {
  return WEAPONS[id].dmg * RARITY_DMG[rarity || 0];
}

const ZONE_PHASES = [
  { wait: 60, shrink: 30, r: 120, dmg: 1 },
  { wait: 40, shrink: 30, r: 65, dmg: 2 },
  { wait: 30, shrink: 25, r: 30, dmg: 5 },
  { wait: 20, shrink: 40, r: 6, dmg: 10 },
];
const ZONE_START_R = 175;

const BOT_NAMES = ['Ravi', 'Meena', 'Arjun', 'Kavya', 'Suresh', 'Divya', 'Naveen', 'Priya', 'Vijay', 'Anitha', 'Karthik', 'Deepa', 'Manoj', 'Swetha', 'Hari', 'Lakshmi'];

export function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const dist2 = (ax, az, bx, bz) => (ax - bx) * (ax - bx) + (az - bz) * (az - bz);

function angleDiff(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= TAU;
  while (d < -Math.PI) d += TAU;
  return d;
}

// ---------------- world ----------------

function boxAt(obs, x, z, pad = 0) {
  return x > obs.x - obs.w / 2 - pad && x < obs.x + obs.w / 2 + pad &&
    z > obs.z - obs.d / 2 - pad && z < obs.z + obs.d / 2 + pad;
}

export function blocked(m, x, z, pad = 0) {
  for (const o of m.obstacles) if (boxAt(o, x, z, pad)) return o;
  return null;
}

export const AREAS = [
  { name: 'Market', x: -95, z: -95, r: 46, kind: 'market' },
  { name: 'Container Yard', x: 95, z: -85, r: 48, kind: 'yard' },
  { name: 'Temple Hill', x: -80, z: 90, r: 44, kind: 'temple' },
  { name: 'Paddy Fields', x: 95, z: 95, r: 46, kind: 'paddy' },
  { name: 'Water Tank', x: 0, z: 0, r: 30, kind: 'tank' },
];

export function areaAt(x, z) {
  let best = null, bestD = 1e9;
  for (const a of AREAS) {
    const d = Math.hypot(x - a.x, z - a.z);
    if (d < a.r * 1.15 && d < bestD) { bestD = d; best = a; }
  }
  return best ? best.name : 'Open ground';
}

function genWorld(m) {
  const r = m.rand;
  m.obstacles = [];
  for (const a of AREAS) {
    if (a.kind === 'market') {
      for (let i = 0; i < 12; i++) {
        const gx = a.x + (i % 4 - 1.5) * 13, gz = a.z + (Math.floor(i / 4) - 1) * 13;
        m.obstacles.push({ x: gx, z: gz, w: 7 + r() * 2, d: 5 + r() * 2, h: 3 + r() * 1.5, kind: 'stall' });
      }
    } else if (a.kind === 'yard') {
      for (let i = 0; i < 14; i++) {
        const row = i % 7, col = Math.floor(i / 7);
        m.obstacles.push({ x: a.x - 18 + row * 6, z: a.z - 10 + col * 22, w: 5, d: 11, h: 2.9, kind: 'container' });
      }
    } else if (a.kind === 'temple') {
      m.obstacles.push({ x: a.x, z: a.z, w: 22, d: 22, h: 7.5, kind: 'temple' });
      for (let i = 0; i < 6; i++) {
        const ang = (i / 6) * Math.PI * 2;
        m.obstacles.push({ x: a.x + Math.cos(ang) * 17, z: a.z + Math.sin(ang) * 17, w: 3.5, d: 3.5, h: 2.4, kind: 'pillar' });
      }
    } else if (a.kind === 'paddy') {
      for (let i = 0; i < 10; i++) {
        m.obstacles.push({ x: a.x - 30 + (i % 5) * 15, z: a.z - 12 + Math.floor(i / 5) * 24, w: 11, d: 1.6, h: 1.1, kind: 'bund' });
      }
    } else if (a.kind === 'tank') {
      m.obstacles.push({ x: a.x, z: a.z, w: 13, d: 13, h: 9, kind: 'tank' });
      m.obstacles.push({ x: a.x, z: a.z + 9, w: 4, d: 7, h: 1.2, kind: 'ramp' });
    }
  }
  // scattered cover between the areas
  const kinds = ['building', 'rock', 'rock', 'building'];
  for (let i = 0; i < 26; i++) {
    let placed = false;
    for (let tries = 0; tries < 60 && !placed; tries++) {
      const kind = kinds[Math.floor(r() * kinds.length)];
      let w, d, h;
      if (kind === 'building') { w = 14 + r() * 16; d = 12 + r() * 14; h = 6 + r() * 6; }
      else if (kind === 'container') { w = 9 + r() * 5; d = 5 + r() * 3; h = 3.2; }
      else { w = 5 + r() * 7; d = 5 + r() * 7; h = 2.5 + r() * 2.5; }
      const x = -HALF + 60 + r() * (WORLD - 120 - w);
      const z = -HALF + 60 + r() * (WORLD - 120 - d);
      let nearArea = false;
      for (const a of AREAS) if (Math.hypot(x - a.x, z - a.z) < a.r * 0.9) { nearArea = true; break; }
      if (nearArea) continue;
      let ok = true;
      for (const o of m.obstacles) {
        if (Math.abs(x - o.x) < (w + o.w) / 2 + 9 && Math.abs(z - o.z) < (d + o.d) / 2 + 9) { ok = false; break; }
      }
      if (!ok) continue;
      m.obstacles.push({ x, z, w, d, h, kind });
      placed = true;
    }
  }
  m.scatter = [];
  for (let i = 0; i < 150; i++) {
    const x = -HALF + 10 + m.rand() * (WORLD - 20);
    const z = -HALF + 10 + m.rand() * (WORLD - 20);
    if (blocked(m, x, z, 1.5)) continue;
    m.scatter.push({ x, z, s: 0.5 + m.rand() * 0.9, kind: m.rand() < 0.6 ? 'bush' : 'rock', rot: m.rand() * 6.28 });
  }
  m.trees = [];
  for (let i = 0; i < 90; i++) {
    for (let tries = 0; tries < 20; tries++) {
      const x = -HALF + 8 + r() * (WORLD - 16);
      const z = -HALF + 20 + r() * (WORLD - 40);
      if (blocked(m, x, z, 4)) continue;
      m.trees.push({ x, z, s: 0.8 + r() * 0.7 });
      break;
    }
  }
}

function freeSpot(m, minFromOthers, pad = 3) {
  for (let i = 0; i < 400; i++) {
    const a = m.rand() * TAU, rad = Math.sqrt(m.rand()) * 140;
    const x = Math.cos(a) * rad, z = Math.sin(a) * rad;
    if (blocked(m, x, z, pad)) continue;
    let ok = true;
    for (const e of m.entities) if (dist2(e.x, e.z, x, z) < minFromOthers * minFromOthers) { ok = false; break; }
    if (ok) return { x, z };
  }
  return { x: (m.rand() - 0.5) * 200, z: (m.rand() - 0.5) * 200 };
}

function makeEntity(m, opts) {
  return {
    id: m.nextId++, isPlayer: !!opts.isPlayer, name: opts.name,
    x: opts.x, z: opts.z, y: 0, vy: 0, airborne: false, stance: 'stand', yaw: m.rand() * TAU, pitch: 0,
    hp: 100, maxHp: 100, armor: 0, alive: true, kills: 0,
    weapon: 'pistol', weaponRarity: 0, mag: WEAPONS.pistol.mag, reserve: 30, meds: 0, gloo: 0,
    fireCd: 0, reloadT: 0, healCd: 0, lastHitT: -99, hitBy: 0,
    ai: { think: 0, target: null, goal: null, skill: 0.45 + m.rand() * 0.5, strafe: m.rand() < 0.5 ? 1 : -1, probeT: 0 },
  };
}

function spawnAll(m, botCount) {
  m.entities = [];
  let p = freeSpot(m, 40);
  if (m.obstacles.length) {
    for (let i = 0; i < 24; i++) {
      const o = m.obstacles[Math.floor(m.rand() * m.obstacles.length)];
      const a = m.rand() * TAU;
      const x = o.x + Math.cos(a) * (Math.max(o.w, o.d) / 2 + 6 + m.rand() * 10);
      const z = o.z + Math.sin(a) * (Math.max(o.w, o.d) / 2 + 6 + m.rand() * 10);
      if (blocked(m, x, z, 2.2)) continue;
      if (Math.hypot(x, z) > 900) continue;
      p = { x, z };
      break;
    }
  }
  const player = makeEntity(m, { isPlayer: true, name: 'You', x: p.x, z: p.z });
  // The pistol is the fallback that can never leave you holding a dead gun, so its reserve
  // is effectively unlimited (shown as an infinity sign on the HUD).
  player.reserve = PISTOL_RESERVE;
  m.player = player;
  m.entities.push(player);
  for (let i = 0; i < botCount; i++) {
    const s = freeSpot(m, 40);
    m.entities.push(makeEntity(m, { name: BOT_NAMES[i % BOT_NAMES.length], x: s.x, z: s.z }));
  }
  m.loot = [];
  for (let i = 0; i < 42; i++) {
    const s = freeSpot(m, 12, 2);
    const roll = m.rand();
    let kind, weapon;
    let rarity = 0;
    if (roll < 0.34) {
      kind = 'weapon';
      weapon = WEAPON_IDS[Math.floor(m.rand() * WEAPON_IDS.length)];
      const r2 = m.rand();
      rarity = r2 < 0.55 ? 0 : r2 < 0.85 ? 1 : 2;
    }
    else if (roll < 0.58) kind = 'ammo';
    else if (roll < 0.8) kind = 'medkit';
    else kind = 'armor';
    m.loot.push({ id: m.nextId++, x: s.x, z: s.z, kind, weapon, rarity, taken: false, bob: m.rand() * TAU });
  }
}

function initZone(m) {
  m.zone = {
    cx: 0, cz: 0, r: ZONE_START_R, tx: 0, tz: 0, tr: ZONE_START_R,
    phase: 0, mode: 'wait', timer: ZONE_PHASES[0].wait, r0: ZONE_START_R, cx0: 0, cz0: 0, closing: false,
  };
}

export function createMatch(opts = {}) {
  const seed = (opts.seed === undefined ? Math.floor(Math.random() * 1e9) : opts.seed) >>> 0;
  const m = {
    seed, rand: mulberry32(seed), t: 0, state: 'playing', entities: [], bullets: [], loot: [],
    obstacles: [], trees: [], events: [], result: null, player: null, zone: null, nextId: 1,
    playerDead: false, playerRank: 0, hitMarker: 0, shake: 0, playerAuto: !!opts.playerAuto,
  };
  genWorld(m);
  spawnAll(m, opts.bots === undefined ? 14 : opts.bots);
  m.phase = 'drop';
  m.dropTimer = 9;
  m.entities.forEach((e, i) => {
    e.y = e.isPlayer ? 62 : 55 + m.rand() * 14;
    e.airborne = true;
    e.gliding = true;
    const a = AREAS[i % AREAS.length];
    const ang = m.rand() * TAU, rad = m.rand() * a.r * 0.8;
    e.dropTarget = e.isPlayer ? { x: e.x, z: e.z } : { x: a.x + Math.cos(ang) * rad, z: a.z + Math.sin(ang) * rad };
  });
  if (opts.revengeName) {
    const target = m.entities.find((e) => !e.isPlayer);
    if (target) {
      target.name = opts.revengeName;
      target.revenge = true;
      target.weapon = 'rifle';
      target.weaponRarity = 2;
      target.mag = weaponMag('rifle', 2);
      target.reserve = 120;
      m.revengeId = target.id;
      m.revengeName = opts.revengeName;
    }
  }
  initZone(m);
  return m;
}

// ---------------- zone ----------------

function updateZone(m, dt) {
  const z = m.zone;
  z.timer -= dt;
  if (z.mode === 'wait') {
    if (z.timer <= 0) {
      const ph = ZONE_PHASES[z.phase];
      if (!ph) { z.mode = 'done'; return; }
      z.mode = 'shrink';
      z.timer = ph.shrink;
      z.r0 = z.r; z.cx0 = z.cx; z.cz0 = z.cz;
      z.tr = ph.r;
      const room = Math.max(0, z.r - z.tr) * 0.55;
      const a = m.rand() * TAU, rad = m.rand() * room;
      z.tx = clamp(z.cx + Math.cos(a) * rad, -HALF + z.tr, HALF - z.tr);
      z.tz = clamp(z.cz + Math.sin(a) * rad, -HALF + z.tr, HALF - z.tr);
      z.closing = true;
    }
  } else if (z.mode === 'shrink') {
    const ph = ZONE_PHASES[z.phase];
    const p = ph ? clamp(1 - z.timer / ph.shrink, 0, 1) : 1;
    z.r = z.r0 + (z.tr - z.r0) * p;
    z.cx = z.cx0 + (z.tx - z.cx0) * p;
    z.cz = z.cz0 + (z.tz - z.cz0) * p;
    if (z.timer <= 0) {
      z.phase++;
      z.mode = ZONE_PHASES[z.phase] ? 'wait' : 'done';
      z.timer = ZONE_PHASES[z.phase] ? ZONE_PHASES[z.phase].wait : 9999;
      z.closing = false;
    }
  }
}

export function zoneDamageRate(m) {
  const ph = ZONE_PHASES[m.zone.phase];
  return ph ? ph.dmg : 10;
}

// ---------------- combat ----------------

function rayHitsBox(ox, oz, dx, dz, box) {
  // 2D slab test, returns entry distance or Infinity
  const minX = box.x - box.w / 2, maxX = box.x + box.w / 2;
  const minZ = box.z - box.d / 2, maxZ = box.z + box.d / 2;
  let tmin = 0, tmax = 1e9;
  if (Math.abs(dx) < 1e-8) {
    if (ox < minX || ox > maxX) return Infinity;
  } else {
    let t1 = (minX - ox) / dx, t2 = (maxX - ox) / dx;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    if (tmin > tmax) return Infinity;
  }
  if (Math.abs(dz) < 1e-8) {
    if (oz < minZ || oz > maxZ) return Infinity;
  } else {
    let t1 = (minZ - oz) / dz, t2 = (maxZ - oz) / dz;
    if (t1 > t2) { const t = t1; t1 = t2; t2 = t; }
    tmin = Math.max(tmin, t1); tmax = Math.min(tmax, t2);
    if (tmin > tmax) return Infinity;
  }
  return tmin;
}

export function hasLineOfSight(m, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az;
  const len = Math.hypot(dx, dz);
  if (len < 1e-6) return true;
  const ux = dx / len, uz = dz / len;
  for (const o of m.obstacles) {
    if (o.h < 2.2) continue;
    const t = rayHitsBox(ax, az, ux, uz, o);
    if (t > 0.2 && t < len) return false;
  }
  return true;
}

function nearestEnemy(m, e, range) {
  let best = null, bestD = range * range;
  for (const o of m.entities) {
    if (o === e || !o.alive) continue;
    const d = dist2(e.x, e.z, o.x, o.z);
    if (d < bestD) { bestD = d; best = o; }
  }
  return best;
}

function pickAimTarget(m, e, cone, baseYaw) {
  const ref = baseYaw === undefined ? e.yaw : baseYaw;
  // mild aim assist: nearest enemy inside a cone around current yaw
  let best = null, bestScore = 1e9;
  for (const o of m.entities) {
    if (o === e || !o.alive) continue;
    const dx = o.x - e.x, dz = o.z - e.z;
    const d = Math.hypot(dx, dz);
    if (d > 70) continue;
    const a = Math.atan2(dx, dz);
    const diff = Math.abs(angleDiff(a, ref));
    if (diff > cone) continue;
    if (!hasLineOfSight(m, e.x, e.z, o.x, o.z)) continue;
    const score = diff * 12 + d * 0.05;
    if (score < bestScore) { bestScore = score; best = o; }
  }
  return best;
}

function applyDamage(m, target, amount, shooter) {
  if (!target.alive) return;
  let left = amount;
  if (target.armor > 0) {
    const absorbed = Math.min(target.armor, left * 0.5);
    target.armor -= absorbed;
    left -= absorbed;
  }
  target.hp -= left;
  target.lastHitT = m.t;
  target.hitBy = shooter ? shooter.id : 0;
  if (target.isPlayer) { m.shake = Math.min(0.6, m.shake + amount * 0.012); }
  if (target.hp <= 0) {
    target.hp = 0;
    target.alive = false;
    if (shooter && shooter !== target) { shooter.kills++; shooter.ai.restUntil = m.t + 3 + m.rand() * 4; }
    // drop the good stuff
    if (target.weapon !== 'pistol' && m.rand() < 0.9) {
      m.loot.push({ id: m.nextId++, x: target.x, z: target.z, kind: 'weapon', weapon: target.weapon, rarity: target.weaponRarity || 0, taken: false, bob: 0 });
    }
    if (m.rand() < 0.45) m.loot.push({ id: m.nextId++, x: target.x + 1.5, z: target.z + 1.5, kind: 'ammo', taken: false, bob: 0 });
    if (shooter && shooter.revenge && target.isPlayer) {
      m.events.push({ t: m.t, text: 'Your killer got you again', kind: 'bad' });
    }
    if (target.revenge && shooter && shooter.isPlayer) {
      shooter.hp = shooter.maxHp;
      m.events.push({ t: m.t, text: `Revenge on ${target.name} - healed to full`, kind: 'good' });
      m.revengeDone = true;
    }
    if (target.isPlayer) {
      m.playerDead = true;
      m.playerKiller = shooter && !shooter.isPlayer ? shooter.name : null;
      m.playerRank = countAlive(m) + 1;
      m.events.push({ t: m.t, text: shooter ? `${shooter.name} knocked you out` : 'The zone took you', kind: 'bad' });
    } else {
      m.events.push({ t: m.t, text: shooter && shooter.isPlayer ? `You knocked out ${target.name}` : `${shooter ? shooter.name : 'Zone'} knocked out ${target.name}`, kind: shooter && shooter.isPlayer ? 'good' : 'neutral' });
    }
  }
}

function startReload(e) {
  const w = WEAPONS[e.weapon];
  if (e.reloadT > 0 || e.mag >= weaponMag(e.weapon, e.weaponRarity) || e.reserve <= 0) return;
  e.reloadT = w.reload;
}

function useMed(m, e) {
  if (e.meds <= 0 || e.healCd > 0 || e.hp >= e.maxHp) return;
  e.meds--; e.hp = Math.min(e.maxHp, e.hp + 45); e.healCd = 1.2;
  if (e.isPlayer) m.events.push({ t: m.t, text: 'Used a medkit', kind: 'neutral' });
}

function shoot(m, e, aimAssist) {
  const w = WEAPONS[e.weapon];
  if (e.fireCd > 0 || e.reloadT > 0) return false;
  if (e.mag <= 0) { startReload(e); return false; }
  e.fireCd = w.rate;
  e.mag--;
  m.noise = { x: e.x, z: e.z, t: m.t, by: e.id };
  let yaw = e.yaw;
  // the third-person camera sits behind and to the right of the body, so a shot along the body
  // yaw runs parallel to the crosshair and lands beside it. Converge on the crosshair instead.
  if (e.aimPoint) yaw = Math.atan2(e.aimPoint.x - e.x, e.aimPoint.z - e.z);
  if (aimAssist) {
    const t = pickAimTarget(m, e, 0.20, yaw);
    if (t) yaw = Math.atan2(t.x - e.x, t.z - e.z);
  }
  for (let p = 0; p < w.pellets; p++) {
    const spread = (m.rand() - 0.5) * 2 * w.spread * (aimAssist ? 0.7 : 1);
    const a = yaw + spread;
    const dx = Math.sin(a), dz = Math.cos(a);
    const reach = e.isPlayer ? w.range : Math.min(w.range, BOT_REACH);
    let hitT = reach, hitE = null;
    for (const o of m.obstacles) {
      const t = rayHitsBox(e.x, e.z, dx, dz, o);
      if (t > 0.3 && t < hitT) hitT = t;
    }
    for (const o of m.entities) {
      if (o === e || !o.alive) continue;
      const rx = o.x - e.x, rz = o.z - e.z;
      const along = rx * dx + rz * dz;
      if (along < 0.3 || along > hitT) continue;
      const perp = Math.abs(rx * dz - rz * dx);
      const profile = o.stance === 'prone' ? 0.34 : o.stance === 'crouch' ? 0.5 : 0.62;
      if (perp < profile && along < hitT) { hitT = along; hitE = o; }
    }
    const ex = e.x + dx * hitT, ez = e.z + dz * hitT;
    m.bullets.push({ x1: e.x + dx * 0.8, z1: e.z + dz * 0.8, x2: ex, z2: ez, t: 0, life: 0.07, color: w.color, mine: e.isPlayer });
    if (hitE) {
      const falloff = w.id === 'shotgun' ? clamp(1.15 - hitT / reach, 0.35, 1) : 1;
      applyDamage(m, hitE, weaponDmg(e.weapon, e.weaponRarity) * falloff, e);
      if (e.isPlayer) m.hitMarker = 0.14;
    }
    if (e.isPlayer) {
      m.shotLog = m.shotLog || [];
      m.shotCount = (m.shotCount || 0) + 1;
      m.shotLog.push({ x: e.x, z: e.z, dx: dx, dz: dz, len: hitT, maxLen: w.range,
        hit: hitE ? 'enemy' : null, reachEnd: !hitE && hitT >= reach - 0.01, t: m.t, n: m.shotCount });
      if (m.shotLog.length > 24) m.shotLog.shift();
      m.lastShotT = m.t;
    }
  }
  return true;
}

// ---------------- movement ----------------

function moveEntity(m, e, dx, dz) {
  let nx = e.x + dx, nz = e.z + dz;
  const r = 0.5;
  for (const o of m.obstacles) {
    const minX = o.x - o.w / 2 - r, maxX = o.x + o.w / 2 + r;
    const minZ = o.z - o.d / 2 - r, maxZ = o.z + o.d / 2 + r;
    if (nx > minX && nx < maxX && nz > minZ && nz < maxZ) {
      const penX = Math.min(nx - minX, maxX - nx);
      const penZ = Math.min(nz - minZ, maxZ - nz);
      if (penX < penZ) nx += (nx - o.x > 0 ? penX : -penX);
      else nz += (nz - o.z > 0 ? penZ : -penZ);
    }
  }
  e.x = clamp(nx, -HALF + 1, HALF - 1);
  e.z = clamp(nz, -HALF + 1, HALF - 1);
}

export function deployGloo(m, e) {
  if (!e || !e.alive || e.gloo <= 0) return false;
  const fx = Math.sin(e.yaw), fz = Math.cos(e.yaw);
  const cx = e.x + fx * 3.2, cz = e.z + fz * 3.2;
  if (Math.abs(cx) > HALF - 2 || Math.abs(cz) > HALF - 2) return false;
  if (blocked(m, cx, cz, 0.4)) return false;
  const ang = e.yaw;
  const w = 3.2, d = 0.7;
  const box = {
    x: cx, z: cz,
    w: Math.abs(Math.cos(ang)) * w + Math.abs(Math.sin(ang)) * d,
    d: Math.abs(Math.sin(ang)) * w + Math.abs(Math.cos(ang)) * d,
    h: 2.3, kind: 'gloo',
  };
  m.obstacles.push(box);
  if (!m.glooWalls) m.glooWalls = [];
  m.glooWalls.push(box);
  e.gloo--;
  if (e.isPlayer) m.events.push({ t: m.t, text: 'Gloo wall up', kind: 'good' });
  return true;
}

export function stanceSpeed(e) {
  if (e.stance === 'prone') return 1.5;
  if (e.stance === 'crouch') return 3.2;
  return 6.4;
}

function steerAround(m, e, gx, gz) {
  let a = Math.atan2(gx - e.x, gz - e.z);
  const probe = 3.2;
  for (const off of [0, 0.55, -0.55, 1.1, -1.1, 1.7, -1.7]) {
    const ta = a + off;
    const px = e.x + Math.sin(ta) * probe, pz = e.z + Math.cos(ta) * probe;
    if (!blocked(m, px, pz, 0.6)) return ta;
  }
  return a;
}

// ---------------- AI ----------------

function botControl(m, e, dt) {
  const ai = e.ai;
  ai.think -= dt;
  if (ai.think <= 0) {
    ai.think = 0.22 + m.rand() * 0.2;
    const resting = ai.restUntil && m.t < ai.restUntil;
    const near = resting ? null : nearestEnemy(m, e, 46);
    ai.target = near && hasLineOfSight(m, e.x, e.z, near.x, near.z) ? near : null;
    if (!ai.target) {
      // hunt: walk at the closest rival we know about, or at gunfire we just heard
      const chase = near || (m.noise && m.t - m.noise.t < 3 && dist2(e.x, e.z, m.noise.x, m.noise.z) < 70 * 70 ? m.noise : null);
      if (chase) ai.goal = { x: chase.x, z: chase.z, chase: true };
    }
    if (ai.target && m.rand() < 0.3) ai.strafe *= -1;
    if (!ai.target) {
      // pick something useful to walk to
      let best = null, bestD = 1e9;
      for (const it of m.loot) {
        if (it.taken) continue;
        if (dist2(e.x, e.z, m.zone.cx, m.zone.cz) > (m.zone.r * 0.9) ** 2) break;
        const d = dist2(e.x, e.z, it.x, it.z);
        const score = d * (it.kind === 'weapon' ? 0.5 : 1);
        if (d < 45 * 45 && score < bestD) { bestD = score; best = it; }
      }
      if (best && !(ai.goal && ai.goal.chase)) ai.goal = { x: best.x, z: best.z };
      else if (!ai.goal || dist2(e.x, e.z, ai.goal.x, ai.goal.z) < 36 || Math.hypot(e.x - ai.goal.x, e.z - ai.goal.z) > 120) {
        const a = m.rand() * TAU, rad = m.rand() * m.zone.r * 0.8;
        ai.goal = { x: m.zone.cx + Math.cos(a) * rad, z: m.zone.cz + Math.sin(a) * rad };
      }
    }
  }
  const z = m.zone;
  const dz = Math.hypot(e.x - z.cx, e.z - z.cz);
  const mustRun = dz > z.r - 12 || (z.closing && dz > z.r * 0.72);
  let gx = null, gz = null;
  if (mustRun) {
    const a = Math.atan2(z.cx - e.x, z.cz - e.z);
    gx = z.cx - Math.cos(a) * 0 - (z.cx - e.x) * 0.35;
    gz = z.cz - (z.cz - e.z) * 0.35;
  } else if (ai.target && ai.target.alive) {
    const t = ai.target;
    const d = Math.hypot(t.x - e.x, t.z - e.z);
    const want = WEAPONS[e.weapon].range * 0.55;
    const a = Math.atan2(t.x - e.x, t.z - e.z);
    if (d > want * 1.3) { gx = t.x; gz = t.z; }
    else if (d < want * 0.6) { gx = e.x - Math.sin(a) * 6; gz = e.z - Math.cos(a) * 6; }
    else { gx = e.x + Math.sin(a + Math.PI / 2 * ai.strafe) * 8; gz = e.z + Math.cos(a + Math.PI / 2 * ai.strafe) * 8; }
  } else if (ai.goal) { gx = ai.goal.x; gz = ai.goal.z; }

  if (ai.target && ai.target.alive) {
    const d = Math.hypot(ai.target.x - e.x, ai.target.z - e.z);
    if (e.hp < 35 && d > 45 && m.rand() < 0.004) e.stance = 'prone';
    else if (d > 40 && m.rand() < 0.004) e.stance = 'crouch';
    else if (m.rand() < 0.004) e.stance = 'stand';
  } else if (e.stance !== 'stand' && m.rand() < 0.01) {
    e.stance = 'stand';
  }
  const speed = (mustRun ? 7.4 : 5.4) * (e.stance === 'prone' ? 0.35 : e.stance === 'crouch' ? 0.65 : 1);
  if (gx !== null) {
    const a = steerAround(m, e, gx, gz);
    const wobble = Math.sin(m.t * 2 + e.id) * 0.25;
    moveEntity(m, e, Math.sin(a + wobble) * speed * dt, Math.cos(a + wobble) * speed * dt);
  }

  // aim
  let wantYaw = e.yaw;
  if (ai.target && ai.target.alive) {
    const t = ai.target;
    wantYaw = Math.atan2(t.x - e.x, t.z - e.z);
    const err = (1 - ai.skill) * 0.16;
    const aimYaw = wantYaw + Math.sin(m.t * 3.1 + e.id * 2) * err;
    e.yaw += clamp(angleDiff(aimYaw, e.yaw), -6 * dt, 6 * dt);
    const d = Math.hypot(t.x - e.x, t.z - e.z);
    if (Math.abs(angleDiff(wantYaw, e.yaw)) < 0.13 && d < WEAPONS[e.weapon].range * 0.92) {
      if (e.mag > 0) shoot(m, e, false);
      else startReload(e);
    }
  } else if (gx !== null) {
    e.yaw += clamp(angleDiff(Math.atan2(gx - e.x, gz - e.z), e.yaw), -4 * dt, 4 * dt);
  }
  if (e.mag === 0) startReload(e);
  if (e.hp < 55 && e.meds > 0) useMed(m, e);
  if (e.gloo > 0 && e.hp < 60 && ai.target && m.rand() < 0.01) deployGloo(m, e);
  pickLoot(m, e);
}

function pickLoot(m, e) {
  for (const it of m.loot) {
    if (it.taken) continue;
    if (dist2(e.x, e.z, it.x, it.z) > 2.4 * 2.4) continue;
    if (it.kind === 'weapon') {
      const cur = WEAPONS[e.weapon];
      const nw = WEAPONS[it.weapon];
      const nextScore = weaponDmg(it.weapon, it.rarity) * (nw.pellets || 1) / nw.rate;
      const curScore = weaponDmg(e.weapon, e.weaponRarity) * (cur.pellets || 1) / cur.rate;
      if (nextScore < curScore) continue;
      e.weapon = it.weapon;
      e.weaponRarity = it.rarity || 0;
      e.mag = weaponMag(it.weapon, it.rarity);
      e.reserve = Math.max(e.reserve, nw.reserve);
      it.taken = true;
    } else if (it.kind === 'ammo') {
      e.reserve += 45; it.taken = true;
    } else if (it.kind === 'medkit') {
      if (e.meds >= 3) continue;
      e.meds++; it.taken = true;
    } else if (it.kind === 'gloo') {
      if (e.gloo >= 3) continue;
      e.gloo = Math.min(3, e.gloo + 1); it.taken = true;
    } else if (it.kind === 'armor') {
      if (e.armor >= 100) continue;
      e.armor = Math.min(100, e.armor + 50); it.taken = true;
    }
    if (it.taken && e.isPlayer) m.events.push({ t: m.t, text: it.kind === 'weapon' ? `Picked up ${WEAPONS[it.weapon].name}` : `Picked up ${it.kind}`, kind: 'good' });
  }
}

// ---------------- tick ----------------

function updateDrop(m, dt, input) {
  m.dropTimer -= dt;
  const glideSpeed = 11;
  for (const e of m.entities) {
    if (!e.gliding) continue;
    let gx = e.dropTarget.x, gz = e.dropTarget.z;
    const dx = gx - e.x, dz = gz - e.z;
    const d = Math.hypot(dx, dz);
    if (e.isPlayer && input) {
      // the player steers with the stick and keeps their chosen landing point
      const mx = input.moveX || 0, mz = input.moveZ || 0;
      const len = Math.hypot(mx, mz);
      if (len > 0.05) {
        e.x = clamp(e.x + (mx / Math.max(1, len)) * glideSpeed * dt, -HALF + 2, HALF - 2);
        e.z = clamp(e.z + (mz / Math.max(1, len)) * glideSpeed * dt, -HALF + 2, HALF - 2);
        if (input.yaw !== undefined) e.yaw = input.yaw;
      }
    } else if (d > 1.2) {
      e.x += (dx / d) * glideSpeed * dt;
      e.z += (dz / d) * glideSpeed * dt;
      e.yaw = Math.atan2(dx, dz);
    }
    e.y -= 9.5 * dt;
    if (e.y <= 0) { e.y = 0; e.gliding = false; e.airborne = false; }
  }
  const gliding = m.entities.some((e) => e.gliding);
  if (!gliding || m.dropTimer <= 0) {
    for (const e of m.entities) { e.y = 0; e.gliding = false; e.airborne = false; }
    m.phase = 'play';
    m.zone.timer = ZONE_PHASES[0].wait;
    m.events.push({ t: m.t, text: 'Landed. Loot up.', kind: 'neutral' });
  }
}

export function countAlive(m) {
  let n = 0;
  for (const e of m.entities) if (e.alive) n++;
  return n;
}

function finish(m) {
  if (m.state === 'over') return;
  m.state = 'over';
  m.result = {
    win: !!(m.player && m.player.alive),
    rank: m.player.alive ? 1 : (m.playerRank || countAlive(m) + 1),
    kills: m.player.kills,
    time: m.t,
  };
}

export function step(m, dt, input) {
  if (m.state !== 'playing') return m;
  dt = Math.min(dt, 0.05);
  m.t += dt;
  if (m.phase === 'drop') {
    updateDrop(m, dt, input);
    return m;
  }
  m.hitMarker = Math.max(0, m.hitMarker - dt);
  m.shake = Math.max(0, m.shake - dt * 2.2);
  updateZone(m, dt);

  for (const e of m.entities) {
    if (!e.alive) continue;
    e.fireCd = Math.max(0, e.fireCd - dt);
    e.healCd = Math.max(0, e.healCd - dt);
    if (e.reloadT > 0) {
      e.reloadT -= dt;
      if (e.reloadT <= 0) {
        const w = WEAPONS[e.weapon];
        const need = weaponMag(e.weapon, e.weaponRarity) - e.mag;
        // the pistol is the fallback gun: its reserve tops itself back up rather than ever
        // leaving a player holding a magazine they have no way to refill
        if (e.weapon === 'pistol' && e.reserve < need) e.reserve = PISTOL_RESERVE;
        const take = Math.min(need, e.reserve);
        e.mag += take; e.reserve -= take;
      }
    }
    // a picked-up gun that is empty and has no reserve left hands the pistol back,
    // so no entity can ever be stuck holding a weapon that cannot fire
    if (e.mag === 0 && e.reserve <= 0 && e.weapon !== 'pistol') {
      e.weapon = 'pistol'; e.weaponRarity = 0; e.reloadT = 0;
      e.mag = WEAPONS.pistol.mag; e.reserve = PISTOL_RESERVE;
      if (e.isPlayer) m.events.push({ t: m.t, text: 'Out of ammo - pistol back in hand', kind: 'neutral' });
    }
    if (e.airborne) {
      e.vy -= 22 * dt;
      e.y += e.vy * dt;
      if (e.y <= 0) { e.y = 0; e.vy = 0; e.airborne = false; }
    }
    // three kinds of entity share this loop: the local player, a human driven by a guest's
    // input arriving over the network, and a bot. All three use the same movement and weapon code.
    const remoteIn = e.remote ? (e.netInput || null) : null;
    const useInput = (e.isPlayer && !m.playerAuto && input) || remoteIn;
    if (e.gliding) continue;
    if (useInput) {
      const inp = e.isPlayer ? input : remoteIn;
      let mx = inp.moveX || 0, mz = inp.moveZ || 0;
      const len = Math.hypot(mx, mz);
      if (len > 1) { mx /= len; mz /= len; }
      const speed = stanceSpeed(e) * (e.airborne ? 0.85 : 1);
      if (len > 0.05) moveEntity(m, e, mx * speed * dt, mz * speed * dt);
      if (inp.crouch) e.stance = 'crouch';
      if (inp.prone) e.stance = 'prone';
      if (inp.stand) e.stance = 'stand';
      if (inp.jump && !e.airborne && e.stance !== 'prone') { e.vy = 7.4; e.airborne = true; }
      if (typeof inp.yaw === 'number') e.yaw = inp.yaw;
      if (typeof inp.pitch === 'number') e.pitch = inp.pitch;
      if (inp.reload) startReload(e);
      if (inp.gloo) deployGloo(m, e);
      if (inp.heal) useMed(m, e);
      if (inp.fire) shoot(m, e, inp.aimAssist !== false);
      if (e.mag === 0) startReload(e);
      pickLoot(m, e);
    } else {
      botControl(m, e, dt);
    }
    // zone damage
    const dz = Math.hypot(e.x - m.zone.cx, e.z - m.zone.cz);
    if (dz > m.zone.r) {
      applyDamage(m, e, zoneDamageRate(m) * dt, null);
      if (!e.alive) continue;
    }
    if (e.hp < 100 && m.t - e.lastHitT > 6) e.hp = Math.min(100, e.hp + 2.5 * dt);
  }

  for (let i = m.bullets.length - 1; i >= 0; i--) {
    const b = m.bullets[i];
    b.t += dt;
    if (b.t > b.life) m.bullets.splice(i, 1);
  }
  // sudden death keeps a stalemate from running forever
  if (m.t > 210 && countAlive(m) > 1) {
    const rate = m.t > 240 ? 14 : 6;
    for (const e of m.entities) if (e.alive) applyDamage(m, e, rate * dt, null);
  }
  if (m.events.length > 8) m.events.splice(0, m.events.length - 8);

  if (countAlive(m) <= 1) {
    const last = m.entities.find((e) => e.alive);
    if (last && !last.isPlayer) {
      m.events.push({ t: m.t, text: `${last.name} wins the round`, kind: 'neutral' });
    }
    finish(m);
  }
  return m;
}
