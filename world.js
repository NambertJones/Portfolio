// The 3D world behind the page: a tall core of blocks, with an island on top
// and lava at the bottom. Scrolling flies the camera down and around it.
import * as THREE from './vendor/three.module.min.js';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const phone = matchMedia('(max-width: 860px)');

// Repeatable pseudo-random value from 0 to 1 for a grid position
function noise(x, y = 0, z = 0) {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

/* ---------- Building geometry ---------- */
// Face directions, each with two axes that wind counter-clockwise seen from outside
const FACES = [
  { d: [1, 0, 0], u: [0, 1, 0], v: [0, 0, 1] },
  { d: [-1, 0, 0], u: [0, 0, 1], v: [0, 1, 0] },
  { d: [0, 1, 0], u: [0, 0, 1], v: [1, 0, 0] },
  { d: [0, -1, 0], u: [1, 0, 0], v: [0, 0, 1] },
  { d: [0, 0, 1], u: [1, 0, 0], v: [0, 1, 0] },
  { d: [0, 0, -1], u: [0, 1, 0], v: [1, 0, 0] },
];
const CORNERS = [[0, 0], [1, 0], [1, 1], [0, 1]];
const colorCache = new Map();
const color = (hex) => {
  if (!colorCache.has(hex)) colorCache.set(hex, new THREE.Color(hex));
  return colorCache.get(hex);
};

class Mesher {
  position = []; normal = []; color = []; uv = []; index = [];

  // shades: brightness of each corner
  quad(points, normal, c, shades = [1, 1, 1, 1], uvs = CORNERS) {
    const n = this.position.length / 3;
    points.forEach((p, i) => {
      this.position.push(...p);
      this.normal.push(...normal);
      this.color.push(c.r * shades[i], c.g * shades[i], c.b * shades[i]);
      this.uv.push(...uvs[i]);
    });
    if (shades[0] + shades[2] >= shades[1] + shades[3]) this.index.push(n, n + 1, n + 2, n, n + 2, n + 3);
    else this.index.push(n + 1, n + 2, n + 3, n + 1, n + 3, n);
  }

  box(x, y, z, w, h, d, hex) {
    const min = [x, y, z], size = [w, h, d], c = color(hex);
    for (const f of FACES) {
      const points = CORNERS.map(([a, b]) => min.map((m, i) =>
        m + size[i] * (Math.max(0, f.d[i]) + f.u[i] * a + f.v[i] * b)));
      this.quad(points, f.d, c);
    }
    return this;
  }

  build() {
    const g = new THREE.BufferGeometry();
    for (const [name, size] of [['position', 3], ['normal', 3], ['color', 3], ['uv', 2]]) {
      g.setAttribute(name, new THREE.Float32BufferAttribute(this[name], size));
    }
    g.setIndex(this.index);
    return g;
  }
}

// A 16-pixel grain, so blocks read as textured rather than flat
function grainTexture() {
  const data = new Uint8Array(16 * 16 * 4);
  for (let i = 0; i < 256; i++) {
    const v = 214 + Math.floor(noise(i, 5) * 5) * 10;
    data.set([v, v, v, 255], i * 4);
  }
  const t = new THREE.DataTexture(data, 16, 16);
  t.magFilter = THREE.NearestFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}

const matte = new THREE.MeshLambertMaterial({ vertexColors: true });
const grainy = new THREE.MeshLambertMaterial({ vertexColors: true, map: grainTexture() });
const glowing = new THREE.MeshBasicMaterial({ vertexColors: true });

function mesh(mesher, material = matte) {
  const m = new THREE.Mesh(mesher.build(), material);
  m.castShadow = m.receiveShadow = material !== glowing;
  return m;
}
// parts: [x, y, z, width, height, depth, colour]
function boxes(parts, material) {
  const g = new Mesher();
  for (const p of parts) g.box(...p);
  return mesh(g, material);
}
function group(...children) {
  const g = new THREE.Group();
  g.add(...children);
  return g;
}

/* ---------- The core ---------- */
const HALF = 16, BOTTOM = -124, TOP = 14;
const SPAN = HALF * 2, LAYERS = TOP - BOTTOM;
const cells = new Uint8Array(SPAN * SPAN * LAYERS);
const TYPES = [null, 'grass', 'dirt', 'stone', 'deep', 'snow', 'sand', 'water', 'log', 'leaf', 'wall', 'roof', 'plank', 'rail', 'gold', 'cyan', 'red', 'ember', 'window'];
const BLOCK_COLORS = {
  grass: '#6dbb45', dirt: '#8a5b3c', stone: '#8d96a3', deep: '#4a5470', snow: '#f7fbff', sand: '#f0d996',
  water: '#3484d6', log: '#6e492d', leaf: '#37863e', wall: '#faf0dc', roof: '#c81d3a', plank: '#b98a55',
  rail: '#79808c', gold: '#ffcf40', cyan: '#4fe0dc', red: '#e0304c', ember: '#ff7f32', window: '#8ed1f7',
};
const typeId = Object.fromEntries(TYPES.map((t, i) => [t, i]));
const at = (x, y, z) => (x < -HALF || x >= HALF || z < -HALF || z >= HALF || y < BOTTOM || y >= TOP ? -1 : (x + HALF) + SPAN * ((z + HALF) + SPAN * (y - BOTTOM)));
const get = (x, y, z) => { const i = at(x, y, z); return i < 0 ? 0 : cells[i]; };
const set = (x, y, z, type) => { const i = at(x, y, z); if (i >= 0) cells[i] = type ? typeId[type] : 0; };

// Alcoves cut into the core, one per stop. Each is a quarter turn further round.
const DIRS = [[0, 1], [1, 0], [0, -1], [-1, 0]];
const ALCOVES = [
  { name: 'forge', floor: -15, side: 1 },
  { name: 'tamil', floor: -28, side: 2 },
  { name: 'badges', floor: -41, side: 3 },
  { name: 'cake', floor: -54, side: 0 },
  { name: 'fish', floor: -67, side: 1 },
  { name: 'agents', floor: -80, side: 2 },
  { name: 'mine', floor: -93, side: 3 },
  { name: 'ore', floor: -106, side: 0 },
];
// The rail loop around the gym
const rail = [];
for (let i = -4; i < 4; i++) rail.push([i, -4]);
for (let i = -4; i < 4; i++) rail.push([4, i]);
for (let i = 4; i > -4; i--) rail.push([i, 4]);
for (let i = 4; i > -4; i--) rail.push([-4, i]);

function fillCore() {
  for (let y = BOTTOM; y <= 0; y++) {
    for (let x = -13; x <= 13; x++) {
      for (let z = -13; z <= 13; z++) {
        const lip = y > -4 ? 10.6 + y * 0.35 : 8.6;
        const bulge = Math.sin(y * 0.23 + Math.atan2(z, x) * 2) * 0.7;
        if (Math.hypot(x, z) > lip + bulge + noise(x, y * 0.5 | 0, z) * 1.3) continue;
        const wobble = y + noise(x, z) * 4;
        let type = wobble > -33 ? 'dirt' : wobble > -84 ? 'stone' : 'deep';
        if (y === 0) type = 'grass';
        const vein = noise(x >> 1, y >> 1, z >> 1);
        if (y < -6 && vein > 0.965 && noise(x, y, z) > 0.35) {
          type = y > -34 ? 'stone' : y > -60 ? 'gold' : y > -86 ? 'red' : noise(x >> 1, y >> 1) > 0.5 ? 'cyan' : 'ember';
        }
        set(x, y, z, type);
      }
    }
  }
  for (const { floor, side } of ALCOVES) {
    const [dx, dz] = DIRS[side];
    for (let out = 1; out <= 12; out++) {
      for (let across = -7; across <= 7; across++) {
        const x = dx * out + dz * across, z = dz * out - dx * across;
        const arch = 8 - Math.max(0, Math.abs(across) - 3);
        if (Math.abs(across) <= 4) for (let y = floor; y < floor + arch; y++) set(x, y, z, null);
        // Clear the approach, so nothing blocks the view in
        if (out >= 8) for (let y = floor; y < floor + 7; y++) set(x, y, z, null);
        const rim = 10.5 - Math.max(0, Math.abs(across) - 2) * 0.6;
        if (out <= rim && Math.abs(across) <= 5) for (const drop of [1, 2]) if (drop === 1 || out < rim - 1) {
          set(x, floor - drop, z, floor > -34 ? 'dirt' : floor > -86 ? 'stone' : 'deep');
        }
        if (out <= rim && Math.abs(across) <= 4) set(x, floor - 1, z, floor > -90 ? 'plank' : 'deep');
      }
    }
  }
}

function buildIsland() {
  for (let x = -11; x <= 11; x++) {
    for (let z = -11; z <= 11; z++) {
      const hill = Math.round(8 - Math.hypot(x + 6, z + 6) * 1.7 + noise(z, x) * 1.2);
      if (!get(x, 0, z) || hill < 1) continue;
      for (let y = 0; y <= hill; y++) set(x, y, z, y === hill && hill >= 6 ? 'snow' : y === hill && hill < 2 ? 'grass' : 'stone');
    }
  }
  // The gym
  for (let x = -2; x <= 1; x++) {
    for (let z = -2; z <= 1; z++) {
      for (let y = 1; y <= 3; y++) set(x, y, z, 'wall');
      set(x, 4, z, 'roof');
    }
  }
  for (const [x, z] of [[-1, -1], [0, -1], [-1, 0], [0, 0]]) set(x, 5, z, 'roof');
  set(1, 2, 0, 'window'); set(1, 2, -1, 'window');
  set(-1, 1, 1, 'log'); set(-1, 2, 1, 'log'); set(0, 2, 1, 'window');

  for (const [x, z, h] of [[7, -5, 4], [-7, 5, 4], [7, 3, 3], [2, -8, 3]]) {
    for (let y = 1; y <= h; y++) set(x, y, z, 'log');
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) {
      set(x + a, h + 1, z + b, 'leaf');
      if (!a || !b) set(x + a, h + 2, z + b, 'leaf');
    }
    set(x, h + 3, z, 'leaf');
  }
  // A stream that runs off the front edge
  for (let z = 6; z <= 12; z++) {
    for (const x of [0, 3]) if (get(x, 0, z)) set(x, 0, z, 'sand');
    for (const x of [1, 2]) if (get(x, 0, z)) set(x, 0, z, 'water');
  }
  for (const [x, z] of rail) {
    for (let y = 1; y < 9; y++) set(x, y, z, null);
    set(x, 0, z, 'plank');
  }
}

// Only faces that touch air become geometry. Corners darken where blocks meet.
function meshCore() {
  const g = new Mesher();
  const AO = [0.5, 0.7, 0.86, 1];
  const grass = color(BLOCK_COLORS.grass), tint = new THREE.Color();
  for (let y = BOTTOM; y < TOP; y++) for (let z = -HALF; z < HALF; z++) for (let x = -HALF; x < HALF; x++) {
    const id = get(x, y, z);
    if (!id) continue;
    const type = TYPES[id], vary = 0.9 + noise(x, y, z) * 0.16;
    for (const f of FACES) {
      const [nx, ny, nz] = [x + f.d[0], y + f.d[1], z + f.d[2]];
      if (get(nx, ny, nz)) continue;
      const shades = CORNERS.map(([a, b]) => {
        const s = a * 2 - 1, t = b * 2 - 1;
        const solid = (i, j) => (get(nx + f.u[0] * i + f.v[0] * j, ny + f.u[1] * i + f.v[1] * j, nz + f.u[2] * i + f.v[2] * j) ? 1 : 0);
        const p = solid(s, 0), q = solid(0, t);
        return AO[p && q ? 0 : 3 - p - q - solid(s, t)] * vary;
      });
      const points = CORNERS.map(([a, b]) => [0, 1, 2].map((i) =>
        [x, y, z][i] + Math.max(0, f.d[i]) + f.u[i] * a + f.v[i] * b));
      const isGrassSide = type === 'grass' && f.d[1] === 0;
      tint.copy(isGrassSide || (type === 'grass' && f.d[1] < 0) ? color(BLOCK_COLORS.dirt) : color(BLOCK_COLORS[type]));
      g.quad(points, f.d, tint, shades);
      if (isGrassSide) {
        // A strip of turf along the top of the side face
        const strip = points.map((p) => p.map((v, i) => (i === 1 && v === y ? y + 0.62 : v + f.d[i] * 0.012)));
        g.quad(strip, f.d, grass, shades);
      }
    }
  }
  return mesh(g, grainy);
}

/* ---------- Models for each stop ---------- */
const PALETTE = {
  k: '#26375f', w: '#ffffff', r: '#d9233f', o: '#ff7f32', y: '#ffcf40', g: '#3f8f3a', l: '#8fd45f',
  b: '#2f7fd6', c: '#a5e0ff', s: '#c4ccd8',
};
const BADGES = [
  ['...kkkkkk...', '..kyyyyyyk..', '.kyyyryyyyk.', 'kyyyrryyyyyk', 'kyyyrrryryyk', 'kyyrrorrryyk', 'kyyrroorryyk', 'kyyroyyoryyk', 'kyyyoyyoyyyk', '.kyyyyyyyyk.', '..kyyyyyyk..', '...kkkkkk...'],
  ['.....kk.....', '....kwwk....', '...kwwwwk...', '..kwwwwggk..', '.kwwwggllgk.', 'kwwwgllgggwk', 'kwwgllglggwk', '.kwglgllgwk.', '..kggllgwk..', '...kgwwwk...', '....kwwk....', '.....kk.....'],
  ['kkkkkkkkkkkk', 'kssssssssssk', 'kssssbbssssk', 'kssssbbssssk', 'ksssbbbbsssk', 'kssbcbbbbssk', 'kssbcbbbbssk', 'kssbbbbbbssk', '.kssbbbbssk.', '..kssssssk..', '...kssssk...', '....kkkk....'],
];

// Pixel art pushed out into blocks. The rim and the emblem stand proud of the plate.
function badge(rows, size) {
  const g = new Mesher(), n = rows.length, plate = rows[6][1] === 'k' ? 'w' : rows[6][1];
  rows.forEach((row, j) => [...row].forEach((ch, i) => {
    if (ch === '.') return;
    const depth = ch === plate ? 1.6 : 2.6;
    g.box((i - n / 2) * size, (n / 2 - j - 1) * size, -depth * size / 2, size, size, depth * size, PALETTE[ch]);
  }));
  return mesh(g);
}

const spin = (obj, speed) => (t) => { obj.rotation.y = t * speed; };

const MODELS = {
  // A phone with its processor lifted out, streaming tokens
  forge() {
    const phoneBody = boxes([
      [-1.9, 0, -0.25, 3.8, 6.8, 0.5, '#1b2440'], [-2, 0.2, -0.2, 4, 6.4, 0.4, '#39466e'],
    ]);
    const lines = [];
    for (let i = 0; i < 13; i++) {
      let x = -1.45;
      while (x < 0.9) {
        const w = 0.25 + noise(i, x) * 0.6;
        lines.push([x, 5.95 - i * 0.42, 0.29, Math.min(w, 1.45 - x), 0.2, 0.02, i % 4 === 0 ? '#ffcf40' : i % 3 === 0 ? '#8fd45f' : '#a5e0ff']);
        x += w + 0.14;
      }
    }
    const screen = boxes([[-1.65, 0.35, 0.25, 3.3, 6.1, 0.03, '#0c1530'], ...lines], glowing);
    const device = group(phoneBody, screen);
    device.position.set(-1.3, 0.1, -2.3);
    device.rotation.set(-0.1, 0.3, 0);

    const pins = [];
    for (let i = -3; i <= 3; i++) {
      pins.push([i * 0.36 - 0.09, -0.25, 1.45, 0.18, 0.18, 0.4, '#ffcf40'], [i * 0.36 - 0.09, -0.25, -1.85, 0.18, 0.18, 0.4, '#ffcf40'],
        [1.45, -0.25, i * 0.36 - 0.09, 0.4, 0.18, 0.18, '#ffcf40'], [-1.85, -0.25, i * 0.36 - 0.09, 0.4, 0.18, 0.18, '#ffcf40']);
    }
    const cores = [];
    for (let i = 0; i < 9; i++) cores.push([-0.86 + (i % 3) * 0.62, 0.3, -0.86 + (i / 3 | 0) * 0.62, 0.48, 0.12, 0.48, i === 4 ? '#ffffff' : '#ff9a4d']);
    const chip = group(boxes([[-1.5, -0.3, -1.5, 3, 0.45, 3, '#c81d3a'], [-1.1, 0.15, -1.1, 2.2, 0.15, 2.2, '#26375f'], ...pins]), boxes(cores, glowing));
    chip.position.set(1.7, 2.1, 0.6);
    const tokens = Array.from({ length: 16 }, (_, i) => boxes([[-0.13, -0.13, -0.13, 0.26, 0.26, 0.26, i % 3 ? '#ffcf40' : '#ffffff']], glowing));
    const from = new THREE.Vector3(1.7, 2.6, 0.6), to = new THREE.Vector3(-0.9, 4.4, -1.8);
    return {
      object: group(device, chip, ...tokens),
      update(t) {
        chip.rotation.set(0.5, t * 0.5, 0.12);
        chip.position.y = 2.1 + Math.sin(t * 1.6) * 0.14;
        tokens.forEach((token, i) => {
          const p = (t * 0.55 + i / tokens.length) % 1;
          token.position.lerpVectors(from, to, p);
          token.position.y += Math.sin(p * Math.PI) * 1.7;
          token.position.x += Math.sin(p * Math.PI) * Math.sin(i * 2.4) * 0.5;
          token.scale.setScalar(Math.sin(p * Math.PI) + 0.01);
          token.rotation.set(t * 2 + i, t + i, 0);
        });
      },
    };
  },

  // Two server racks, with their lights ticking
  tamil() {
    const lights = [];
    const racks = [-2.2, 1.1].map((x, r) => {
      const parts = [[-1.3, 0, -1.2, 2.6, 6, 2.4, '#26375f'], [-1.4, 5.9, -1.3, 2.8, 0.25, 2.6, '#c81d3a'], [-1.4, 0, -1.3, 2.8, 0.25, 2.6, '#c81d3a']];
      for (let i = 0; i < 6; i++) {
        parts.push([-1.12, 0.5 + i * 0.9, 1.15, 2.24, 0.7, 0.18, '#6c7ba6'], [-0.98, 0.72 + i * 0.9, 1.32, 0.9, 0.08, 0.04, '#26375f'], [-0.98, 0.9 + i * 0.9, 1.32, 0.9, 0.08, 0.04, '#26375f']);
      }
      const rack = group(boxes(parts));
      for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) {
        const light = boxes([[0.1 + j * 0.25, 0.75 + i * 0.9, 1.3, 0.17, 0.2, 0.08, j === 3 ? '#ffcf40' : '#7cff6b']], glowing);
        light.userData.seed = i * 4 + j + r * 31;
        lights.push(light);
        rack.add(light);
      }
      rack.position.set(x, 0, -1.6);
      rack.rotation.y = r ? -0.12 : 0.18;
      return rack;
    });
    const pig = boxes([
      [-0.7, 0.4, -0.9, 1.4, 1, 1.8, '#f5b6c6'], [-0.55, 0.8, 0.75, 1.1, 1, 0.8, '#f5b6c6'], [-0.28, 1, 1.5, 0.56, 0.36, 0.15, '#e8748f'],
      [-0.45, 1.42, 1.53, 0.2, 0.18, 0.05, '#14213d'], [0.25, 1.42, 1.53, 0.2, 0.18, 0.05, '#14213d'],
      ...[[-0.65, -0.85], [0.25, -0.85], [-0.65, 0.4], [0.25, 0.4]].map(([x, z]) => [x, 0, z, 0.4, 0.42, 0.4, '#e8a0b4']),
    ]);
    pig.position.set(0.3, 0, 1.6);
    return {
      object: group(...racks, pig),
      update(t) {
        const tick = Math.floor(t * 8);
        for (const l of lights) l.visible = noise(l.userData.seed, tick >> (l.userData.seed % 3)) > 0.35;
        const hop = Math.abs(Math.sin(t * 3)) * (Math.sin(t * 0.7) > 0 ? 0.5 : 0);
        pig.position.y = hop;
        pig.rotation.y = 0.5 + Math.sin(t * 0.7) * 0.5;
      },
    };
  },

  // Three badges turning over a plinth
  badges() {
    const plinths = boxes([[-3.5, 0, -1.4, 2, 1.1, 2, '#6a7384'], [-1, 0, -2.4, 2, 2.3, 2, '#8d96a3'], [1.5, 0, -1.4, 2, 1.1, 2, '#6a7384']]);
    const items = BADGES.map((rows, i) => {
      const b = badge(rows, 0.2);
      b.position.set([-2.5, 0, 2.5][i], [2.7, 4, 2.7][i], [-0.4, -1.4, -0.4][i]);
      return b;
    });
    return {
      object: group(plinths, ...items),
      update(t) {
        items.forEach((b, i) => {
          b.rotation.y = Math.sin(t * 0.9 + i * 0.9) * 0.9;
          b.position.y = [2.7, 4, 2.7][i] + Math.sin(t * 1.5 + i * 2) * 0.12;
        });
      },
    };
  },

  // A layer cake made of small blocks, with a candle
  cake() {
    const g = new Mesher(), s = 0.36;
    const layer = (radius, y, pick) => {
      for (let x = -9; x <= 9; x++) for (let z = -9; z <= 9; z++) {
        const d = Math.hypot(x, z);
        if (d > radius || (d < radius - 1.6 && !pick.top)) continue;
        const c = pick(x, z, d);
        if (c) g.box((x - 0.5) * s, y * s, (z - 0.5) * s, s, s, s, c);
      }
    };
    const solid = (c, top = false) => Object.assign(() => c, { top });
    layer(8.6, 0, solid('#dfe6f0', true));
    const tiers = [[7, 1], [4.6, 8]];
    for (const [r, base] of tiers) {
      ['#8a5a3b', '#8a5a3b', '#f3d9a6', '#8a5a3b'].forEach((c, i) => layer(r, base + i, solid(c)));
      layer(r, base + 4, (x, z) => (noise(x, z, base) > 0.45 ? '#f7a8bd' : '#8a5a3b'));
      layer(r, base + 5, solid('#f7a8bd', true));
      layer(r, base + 6, Object.assign((x, z, d) => (d > r - 1.3 && (x + z) % 3 === 0 ? '#ffffff' : null), { top: true }));
    }
    for (let i = 0; i < 6; i++) {
      const a = i / 6 * Math.PI * 2;
      g.box(Math.cos(a) * 1.15 - 0.2, 14 * s, Math.sin(a) * 1.15 - 0.2, 0.4, 0.4, 0.4, '#d9233f');
    }
    g.box(-0.13, 14 * s, -0.13, 0.26, 1, 0.26, '#8ed1f7');
    const flame = boxes([[-0.15, 0, -0.15, 0.3, 0.45, 0.3, '#ffcf40'], [-0.08, 0.45, -0.08, 0.16, 0.2, 0.16, '#ffffff']], glowing);
    flame.position.y = 14 * s + 1.02;
    const cake = group(mesh(g), flame);
    cake.position.z = -0.6;
    cake.scale.setScalar(0.92);
    return {
      object: group(cake),
      update(t) {
        spin(cake, 0.35)(t);
        flame.scale.y = 1 + Math.sin(t * 11) * 0.12 + Math.sin(t * 7.3) * 0.12;
      },
    };
  },

  // A fish eyeing a hook
  fish() {
    const g = new Mesher(), s = 0.27;
    for (let x = -8; x <= 8; x++) for (let y = -6; y <= 6; y++) for (let z = -4; z <= 4; z++) {
      const inside = (a, b, c) => (a / 7.6) ** 2 + (b / 5.2) ** 2 + (c / 3.4) ** 2 <= 1;
      if (!inside(x, y, z)) continue;
      if (inside(x + 1, y, z) && inside(x - 1, y, z) && inside(x, y + 1, z) && inside(x, y - 1, z) && inside(x, y, z + 1) && inside(x, y, z - 1)) continue;
      const stripe = x === 1 || x === 2 || x === -3;
      g.box(x * s, y * s, z * s, s, s, s, stripe ? '#ffffff' : y > 2 ? '#ff7f32' : y < -2 ? '#ffe08a' : '#ffa53d');
    }
    for (const side of [-1, 1]) {
      const z = side > 0 ? 2.6 * s : -3.2 * s;
      g.box(4 * s, 0.4 * s, z, 2 * s, 2 * s, 1.4 * s, '#ffffff');
      g.box(4.9 * s, 0.8 * s, side > 0 ? 3.5 * s : -3.7 * s, 1 * s, 1.1 * s, 0.9 * s, '#14213d');
    }
    for (let i = 0; i < 4; i++) g.box((-1 - i) * s, (5 + (i < 2 ? 1 : 0)) * s, 0, s * 2, s * 1.4, s, '#d9233f');
    const tail = new Mesher();
    for (let i = 0; i < 5; i++) for (const k of [-1, 1]) tail.box(-i * s - s, (k > 0 ? i * 0.9 : -i * 0.9 - 1) * s, 0, s * 1.4, s * 1.8, s, i > 2 ? '#d9233f' : '#ff7f32');
    const tailMesh = mesh(tail);
    tailMesh.position.x = -7.2 * s;
    const fish = group(mesh(g), tailMesh);

    const hook = boxes([[-0.1, -0.2, -0.1, 0.2, 5, 0.2, '#dfe6f0'], [-0.1, -0.4, -0.1, 1, 0.2, 0.2, '#dfe6f0'], [0.7, -0.4, -0.1, 0.2, 0.9, 0.2, '#dfe6f0'], [0.5, 0.3, -0.1, 0.25, 0.2, 0.2, '#dfe6f0']]);
    // The bait is a link
    const bait = boxes([[-0.55, 0.9, -0.2, 1.1, 0.75, 0.4, '#ffffff'], [-0.4, 1.2, 0.18, 0.8, 0.12, 0.04, '#2f7fd6']]);
    const lure = group(hook, bait);
    lure.position.set(2.9, 2.7, -0.2);
    const bubbles = Array.from({ length: 12 }, (_, i) => {
      const b = boxes([[-0.1, -0.1, -0.1, 0.2, 0.2, 0.2, '#c9f1ff']], glowing);
      b.position.set(-3.5 + noise(i) * 7, 0, -2 + noise(i, 2) * 4);
      return b;
    });
    const weeds = [-3.6, -2.8, 3.5].map((x, i) => {
      const w = boxes(Array.from({ length: 5 + i }, (_, j) => [(j % 2) * 0.2, j * 0.5, 0, 0.35, 0.5, 0.35, j % 2 ? '#3f8f3a' : '#6dbb45']));
      w.position.set(x, 0, -2 + i * 0.7);
      return w;
    });
    return {
      object: group(fish, lure, ...bubbles, ...weeds),
      update(t) {
        fish.position.set(-0.9 + Math.sin(t * 0.8) * 0.45, 3.1 + Math.sin(t * 1.3) * 0.2, 0.3);
        fish.rotation.y = Math.sin(t * 1.6) * 0.1 - 0.15;
        tailMesh.rotation.y = Math.sin(t * 6) * 0.5;
        lure.rotation.z = Math.sin(t * 1.1) * 0.06;
        bubbles.forEach((b, i) => { b.position.y = (t * (0.7 + noise(i, 4) * 0.6) + noise(i, 9) * 7) % 7; });
        weeds.forEach((w, i) => { w.rotation.z = Math.sin(t * 1.2 + i) * 0.08; });
      },
    };
  },

  // A team of agents around a table
  agents() {
    const table = boxes([[-1.5, 1.2, -1.5, 3, 0.3, 3, '#8a5a3b'], [-0.4, 0, -0.4, 0.8, 1.2, 0.8, '#6e492d'], [-0.6, 1.5, -0.4, 1.2, 0.06, 0.9, '#ffffff'], [-0.45, 1.56, -0.2, 0.9, 0.02, 0.1, '#8d96a3'], [-0.45, 1.56, 0.05, 0.6, 0.02, 0.1, '#8d96a3']]);
    const eyes = [];
    const bots = ['#d9233f', '#ffcf40', '#2f7fd6', '#6dbb45'].map((c, i) => {
      const body = boxes([[-0.6, 0.5, -0.4, 1.2, 1.2, 0.8, c], [-0.75, 1.85, -0.6, 1.5, 1.2, 1.2, '#dfe6f0'], [-0.6, 2, 0.55, 1.2, 0.8, 0.1, '#14213d'],
        [-0.06, 3.05, -0.06, 0.12, 0.4, 0.12, '#8d96a3'], [-0.45, 0, -0.25, 0.35, 0.5, 0.5, '#8d96a3'], [0.1, 0, -0.25, 0.35, 0.5, 0.5, '#8d96a3']]);
      const face = boxes([[-0.38, 2.25, 0.63, 0.24, 0.3, 0.04, '#7fe3e0'], [0.14, 2.25, 0.63, 0.24, 0.3, 0.04, '#7fe3e0'], [-0.15, 3.4, -0.15, 0.3, 0.3, 0.3, c]], glowing);
      eyes.push(face);
      const bot = group(body, face), a = (i - 1.5) * 0.95 + Math.PI;
      bot.position.set(Math.sin(a) * 2.9, 0, Math.cos(a) * 2.4 + 0.6);
      bot.rotation.y = a + Math.PI;
      return bot;
    });
    const ideas = bots.map((b, i) => boxes([[-0.2, -0.2, -0.2, 0.4, 0.4, 0.4, ['#ff6b7f', '#ffe08a', '#6db4ff', '#a6e67f'][i]]], glowing));
    const o = group(table, ...bots, ...ideas);
    o.position.z = 0.3;
    return {
      object: o,
      update(t) {
        bots.forEach((b, i) => { b.position.y = Math.max(0, Math.sin(t * 2 + i * 1.6)) * 0.22; });
        // Each agent sends its work to the middle of the table
        ideas.forEach((m, i) => {
          const p = (t * 0.45 + i * 0.25) % 1;
          m.position.set(bots[i].position.x * (1 - p), 3.6 + Math.sin(p * Math.PI) * 1.4 - p * 1.8, bots[i].position.z * (1 - p));
          m.rotation.set(t * 2, t * 1.4, 0);
          m.scale.setScalar(Math.min(1, (1 - p) * 4) * Math.min(1, p * 6) + 0.01);
        });
      },
    };
  },

  // A mine track, one cart for each internship
  mine() {
    const track = [[-7, 0.12, -0.75, 14, 0.12, 0.16, '#c4ccd8'], [-7, 0.12, 0.6, 14, 0.12, 0.16, '#c4ccd8']];
    for (let x = -7; x < 7; x += 0.9) track.push([x, 0, -1, 0.4, 0.14, 2, '#6e492d']);
    const props = [];
    for (const x of [-4.2, 3.8]) props.push([x, 0, -3, 0.5, 6, 0.5, '#8a5a3b']);
    props.push([-4.6, 6, -3.1, 9.3, 0.6, 0.7, '#6e492d']);
    const lantern = group(boxes([[-0.3, 0, -0.3, 0.6, 0.12, 0.6, '#26375f'], [-0.3, 0.75, -0.3, 0.6, 0.12, 0.6, '#26375f'], [-0.05, 0.85, -0.05, 0.1, 0.9, 0.1, '#26375f']]), boxes([[-0.22, 0.12, -0.22, 0.44, 0.63, 0.44, '#ffcf40']], glowing));
    lantern.position.set(0, 4.3, -2.7);
    const carts = [['#4fe0dc', '#d9233f'], ['#ffcf40', '#2f7fd6'], ['#8fd45f', '#ff7f32']].map(([ore, paint], c) => {
      const load = [];
      for (let i = 0; i < 9; i++) load.push([-0.85 + (i % 3) * 0.58, 1.35 + noise(i, c) * 0.35, -0.75 + (i / 3 | 0) * 0.5, 0.5, 0.5, 0.45, ore]);
      return boxes([[-1.05, 0.55, -0.9, 2.1, 0.95, 1.8, paint], [-1.15, 1.4, -1, 2.3, 0.18, 0.2, '#dfe6f0'], [-1.15, 1.4, 0.8, 2.3, 0.18, 0.2, '#dfe6f0'],
        ...[[-0.8, -0.95], [0.4, -0.95], [-0.8, 0.75], [0.4, 0.75]].map(([x, z]) => [x, 0.2, z, 0.45, 0.45, 0.2, '#26375f']), ...load]);
    });
    const o = group(boxes([...track, ...props]), lantern, ...carts);
    return {
      object: o,
      update(t) {
        carts.forEach((c, i) => {
          c.position.x = (i - 1) * 2.7 + Math.sin(t * 0.6) * 0.7;
          c.position.y = Math.abs(Math.sin(t * 7 + i)) * 0.03;
        });
        lantern.rotation.z = Math.sin(t * 1.4) * 0.12;
      },
    };
  },

  // Crystals growing from the floor and walls
  ore() {
    const crystals = [];
    const add = (x, z, h, w, c, tiltX, tiltZ) => {
      const m = boxes([[-w / 2, 0, -w / 2, w, h, w, c], [-w * 0.32, h, -w * 0.32, w * 0.64, w * 0.5, w * 0.64, c]]);
      m.material = new THREE.MeshLambertMaterial({ vertexColors: true, emissive: c, emissiveIntensity: 0.4 });
      m.position.set(x, -0.2, z);
      m.rotation.set(tiltX, 0.6, tiltZ);
      crystals.push(m);
    };
    add(0, -1.4, 5.2, 1.5, '#4fe0dc', -0.08, 0.04); add(-1.6, -1, 3.6, 1.1, '#4fe0dc', 0, 0.35); add(1.5, -1.1, 3.2, 1, '#38b6e8', 0, -0.4);
    add(-3.1, -0.2, 2.6, 0.9, '#ff7ab0', 0.1, 0.3); add(3.1, 0, 2.7, 0.9, '#ffcf40', 0.1, -0.28); add(-0.7, 0.8, 1.7, 0.7, '#38b6e8', 0.4, 0.15);
    add(1, 1, 1.3, 0.6, '#4fe0dc', 0.4, -0.2); add(-2.5, 1.4, 1.1, 0.5, '#ff7ab0', 0.3, 0.2); add(2.6, 1.6, 1.2, 0.5, '#ffcf40', 0.3, -0.2);
    const sparks = Array.from({ length: 14 }, (_, i) => {
      const s = boxes([[-0.07, -0.07, -0.07, 0.14, 0.14, 0.14, i % 2 ? '#c8fffd' : '#ffe9a8']], glowing);
      s.position.set(-4 + noise(i, 1) * 8, 0, -2 + noise(i, 2) * 4.5);
      return s;
    });
    return {
      object: group(...crystals, ...sparks),
      update(t) {
        crystals.forEach((c, i) => { c.material.emissiveIntensity = 0.38 + Math.sin(t * 1.4 + i * 1.3) * 0.16; });
        sparks.forEach((s, i) => {
          s.position.y = (t * 0.4 + noise(i, 3) * 6.5) % 6.5;
          s.scale.setScalar(0.5 + Math.abs(Math.sin(t * 2 + i)));
        });
      },
    };
  },
};

/* ---------- Things that only move on a server tick ---------- */
function islandLife(scene) {
  let tick = 0;
  const ties = [], metal = [];
  for (const [x, z] of rail) {
    ties.push([x + 0.1, 1, z + 0.1, 0.8, 0.06, 0.8, '#6e492d']);
    metal.push([x + 0.32, 1.05, z + 0.32, 0.36, 0.05, 0.36, '#c4ccd8']);
  }
  scene.add(boxes([...ties, ...metal]));

  const carts = ['#d9233f', '#26375f', '#26375f'].map((c, i) => boxes([[-0.42, 0.12, -0.42, 0.84, 0.55, 0.84, c], [-0.28, 0.67, -0.28, 0.56, 0.3, 0.56, i ? '#ffcf40' : '#faf0dc']]));
  const animals = [['#f5b6c6', 3, 1.5, 0], ['#ffffff', -2.5, 3, 40]].map(([c, x, z, seed]) => {
    const a = boxes([[-0.35, 0.15, -0.45, 0.7, 0.55, 0.9, c], [-0.27, 0.45, 0.3, 0.54, 0.5, 0.45, c], [-0.2, 0.7, 0.74, 0.1, 0.1, 0.03, '#14213d'], [0.1, 0.7, 0.74, 0.1, 0.1, 0.03, '#14213d']]);
    a.userData = { x, z, seed };
    return a;
  });
  // The waterfall is a stack of slabs whose colours shift down each tick
  let edge = 12;
  while (!get(1, 0, edge)) edge--;
  const falls = Array.from({ length: 26 }, (_, i) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.5, 0.22), new THREE.MeshLambertMaterial());
    m.position.set(2, 0.72 - i * 0.5, edge + 1.13);
    return m;
  });
  const clouds = Array.from({ length: 9 }, (_, i) => {
    const w = 5 + noise(i) * 5;
    const m = new THREE.Mesh(new Mesher().box(0, 0, 0, w, 1, 3.2, '#ffffff').box(1, 0.9, 0.6, w * 0.55, 1, 2, '#ffffff').build(), new THREE.MeshLambertMaterial({ vertexColors: true, emissive: '#8fb4cc', emissiveIntensity: 0.5 }));
    m.userData = { start: i / 9, r: 20 + noise(i, 3) * 12 };
    m.position.y = -5 + noise(i, 5) * 17;
    return m;
  });
  scene.add(...carts, ...animals, ...falls, ...clouds);

  const along = (p) => {
    p = ((p % rail.length) + rail.length) % rail.length;
    const i = Math.floor(p), f = p - i, a = rail[i], b = rail[(i + 1) % rail.length];
    return [a[0] + (b[0] - a[0]) * f + 0.5, a[1] + (b[1] - a[1]) * f + 0.5];
  };
  return () => {
    tick++;
    carts.forEach((c, i) => { const [x, z] = along(tick * 0.17 - i * 1.02); c.position.set(x, 1, z); });
    animals.forEach((a) => {
      const { x, z, seed } = a.userData, swing = Math.sin((tick + seed) / 26);
      a.position.set(x, 1 + Math.abs(Math.sin((tick + seed) / 3)) * 0.35, z + swing * 1.2);
      a.rotation.y = Math.cos((tick + seed) / 26) > 0 ? 0 : Math.PI;
    });
    falls.forEach((m, i) => m.material.color.set(((i - tick) % 6 + 6) % 6 < 2 ? '#7cc0ff' : '#3484d6'));
    clouds.forEach((c) => {
      // Clouds cross behind the island, out of the camera's way, and shrink at each end
      const p = (c.userData.start + tick * 0.0003) % 1, a = Math.PI * (0.65 + p * 1.1);
      c.position.x = Math.sin(a) * c.userData.r;
      c.position.z = Math.cos(a) * c.userData.r;
      c.scale.setScalar(Math.min(1, p * 8, (1 - p) * 8) + 0.001);
    });
  };
}

function lavaLake(scene) {
  const size = 34, step = 2, count = size * size;
  const lake = new THREE.InstancedMesh(new THREE.BoxGeometry(step, 2, step), new THREE.MeshBasicMaterial(), count);
  const m = new THREE.Matrix4(), c = new THREE.Color();
  const hot = new THREE.Color('#ffd24a'), warm = new THREE.Color('#ff7a1f'), crust = new THREE.Color('#a32a10');
  lake.position.y = -119;
  const surface = new THREE.Group();
  scene.add(surface);
  surface.add(lake);
  const embers = Array.from({ length: 40 }, (_, i) => {
    const e = boxes([[-0.12, -0.12, -0.12, 0.24, 0.24, 0.24, i % 2 ? '#ffb13d' : '#ff7f32']], glowing);
    const a = noise(i) * Math.PI * 2, r = 11 + noise(i, 2) * 10;
    e.position.set(Math.sin(a) * r, 0, Math.cos(a) * r);
    surface.add(e);
    return e;
  });
  return (t, visible) => {
    surface.visible = visible;
    if (!visible) return;
    for (let i = 0; i < count; i++) {
      const x = i % size - size / 2, z = (i / size | 0) - size / 2;
      const wave = Math.sin(x * 0.55 + t * 0.8) + Math.sin(z * 0.6 - t * 0.6) + Math.sin((x + z) * 0.4 + t * 0.5);
      m.setPosition(x * step, Math.round(wave * 3) / 9, z * step);
      lake.setMatrixAt(i, m);
      const heat = wave / 6 + 0.5 + (noise(x, z) - 0.5) * 0.35;
      c.copy(heat > 0.5 ? warm : crust).lerp(heat > 0.5 ? hot : warm, heat > 0.5 ? Math.min(1, (heat - 0.5) * 2) : Math.max(0, heat * 2));
      lake.setColorAt(i, c);
    }
    lake.instanceMatrix.needsUpdate = true;
    lake.instanceColor.needsUpdate = true;
    embers.forEach((e, i) => { e.position.y = -118 + (t * (0.8 + noise(i, 5)) + noise(i, 6) * 24) % 24; });
  };
}

/* ---------- Camera stops ----------
   turn: angle around the core. lookY and out: the point to look at.
   w and h: the size of what must fit in the free part of the screen. */
const quarter = Math.PI / 2;
const STOPS = {
  hero: { turn: 0.75, lookY: 2, out: 0, rise: 0.62, w: 27, h: 25, sky: '#8ed1f7' },
  about: { turn: 0.2, lookY: 0.5, out: 6, rise: 0.12, w: 18, h: 13, sky: '#a9dcf8' },
};
const alcoveStop = (name, skyColor, extra = {}) => {
  const a = ALCOVES.find((x) => x.name === (extra.of || name));
  STOPS[name] = { turn: 0, lookY: a.floor + 3.4, out: 7, rise: 0.2, w: 11.5, h: 10.5, sky: skyColor, side: a.side, lean: 0.35, ...extra };
};
alcoveStop('forge', '#2b1a12');
alcoveStop('race', '#2b1a12', { of: 'forge', lean: -0.4, rise: 0.36, w: 8.5, h: 8, lookY: -11.7 });
alcoveStop('tamil', '#30201a');
alcoveStop('badges', '#39424f');
alcoveStop('cake', '#4a3b4b', { rise: 0.32 });
alcoveStop('fish', '#0f3d4c', { lean: -0.2, rise: 0.1 });
alcoveStop('agents', '#2f394d', { rise: 0.4 });
alcoveStop('mine', '#262d3f');
alcoveStop('events', '#262d3f', { of: 'mine', lean: -0.55, rise: 0.3 });
alcoveStop('ore', '#141b30');
alcoveStop('certs', '#141b30', { of: 'ore', lean: -0.4, rise: 0.1 });
STOPS.lava = { turn: 0, lookY: -115, out: 9, rise: 0.36, w: 26, h: 22, sky: '#5a1a08' };

function start() {
  const canvas = document.getElementById('world');
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(STOPS.hero.sky);
  scene.fog = new THREE.Fog(STOPS.hero.sky, 30, 70);
  const camera = new THREE.PerspectiveCamera(32, 1, 1, 160);

  const hemi = new THREE.HemisphereLight('#ffffff', '#8a90b0', 1.7);
  const sun = new THREE.DirectionalLight('#fff4e0', 2.3);
  sun.castShadow = true;
  sun.shadow.mapSize.setScalar(phone.matches ? 1024 : 2048);
  Object.assign(sun.shadow.camera, { left: -19, right: 19, top: 19, bottom: -19, near: 1, far: 90 });
  sun.shadow.normalBias = 0.05;
  sun.shadow.bias = -0.0005;
  const lamp = new THREE.PointLight('#ffd9a0', 60, 16, 1.6);
  scene.add(hemi, sun, sun.target, lamp);

  fillCore();
  buildIsland();
  const core = meshCore();
  scene.add(core);
  const models = ALCOVES.map((a) => {
    const model = MODELS[a.name](), [dx, dz] = DIRS[a.side];
    // Cells span whole numbers, so the core's middle is at 0.5
    model.object.position.set(dx * 6.8 + 0.5, a.floor, dz * 6.8 + 0.5);
    model.object.rotation.y = a.side * quarter;
    scene.add(model.object);
    return { ...model, floor: a.floor };
  });
  // Loose rocks drifting around the core give the descent some depth
  const rocks = Array.from({ length: 46 }, (_, i) => {
    const y = -8 - i * 2.3, base = y > -34 ? '#8a5b3c' : y > -86 ? '#8d96a3' : '#4a5470', g = new Mesher();
    const s = 0.5 + noise(i, 1) * 0.6;
    for (let k = 0; k < 7; k++) g.box((noise(i, k) * 3 | 0) * s, (noise(i, k, 1) * 2 | 0) * s, (noise(i, k, 2) * 3 | 0) * s, s, s, s, k ? base : BLOCK_COLORS.gold);
    const m = mesh(g, grainy), r = 14 + noise(i, 7) * 9;
    // Keep to the far side of the nearest alcove
    const near = ALCOVES.reduce((p, q) => (Math.abs(q.floor + 3 - y) < Math.abs(p.floor + 3 - y) ? q : p));
    const a = near.side * quarter + 1.3 + noise(i, 8) * (Math.PI * 2 - 2.6);
    m.position.set(Math.sin(a) * r, y, Math.cos(a) * r);
    m.userData = { y, i };
    scene.add(m);
    return m;
  });
  const tickIsland = islandLife(scene);
  const moveLava = lavaLake(scene);
  tickIsland();

  /* Where each stop sits on the page */
  const panels = [...document.querySelectorAll('[data-stop]')];
  let stops = [], width = 1, height = 1;
  function measure() {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, phone.matches ? 1.75 : 2) * quality);
    renderer.setSize(width, height, false);
    const view = innerHeight, isPhone = phone.matches;
    let turns = 0, last = 0;
    stops = panels.map((el) => {
      const r = el.getBoundingClientRect(), top = r.top + scrollY, name = el.dataset.stop;
      const s = { ...STOPS[name], name };
      if (s.side !== undefined) {
        // Keep turning the same way from one alcove to the next
        const step = (((s.side - last) % 4) + 4) % 4;
        turns += step;
        last = s.side;
        s.turn = turns * quarter + s.lean;
        s.face = turns * quarter;
      } else if (name === 'lava') {
        s.turn = s.face = (turns + 1) * quarter;
      } else s.face = s.turn;
      // The camera settles between "from" and "to", and travels outside them
      if (name === 'hero') [s.from, s.to] = [0, view * 0.12];
      else if (isPhone) [s.from, s.to] = [top - view * 0.95, top - view * 0.35];
      else {
        const middle = top + r.height / 2 - view / 2, half = Math.max(view * 0.1, (r.height - view) / 2 + view * 0.1);
        [s.from, s.to] = [middle - half, middle + half];
      }
      // Fit the subject in the part of the screen that the text leaves free
      const [freeW, freeH, x, y] = isPhone
        ? name === 'hero' ? [1, 0.5, 0, -0.22] : [1, 0.62, 0, 0.04]
        : [0.52, 0.86, 0.23, 0];
      const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      s.distance = Math.max(s.h / (2 * tan * freeH), s.w / (2 * tan * (width / height) * freeW));
      s.x = x; s.y = y;
      return s;
    });
    const end = document.documentElement.scrollHeight - view;
    const final = stops[stops.length - 1];
    final.to = Math.min(final.to, end);
    final.from = Math.min(final.from, end);
    stops.forEach((s, i) => { if (i && s.from <= stops[i - 1].to) s.from = stops[i - 1].to + 1; });
    stops.forEach((s) => { s.skyColor = new THREE.Color(s.sky); });
  }

  const mix = THREE.MathUtils.lerp;
  const pose = {};
  function readPose(scroll) {
    let i = 0;
    while (i < stops.length - 1 && scroll > stops[i].to) i++;
    const b = stops[i], a = stops[Math.max(0, i - 1)];
    let p = scroll >= b.from || a === b ? 1 : (scroll - a.to) / (b.from - a.to);
    if (reducedMotion) p = p < 0.5 ? 0 : 1;
    const e = p * p * (3 - 2 * p);
    for (const k of ['turn', 'face', 'lookY', 'out', 'rise', 'distance', 'x', 'y']) pose[k] = mix(a[k], b[k], e);
    // Swing wide between alcoves so the camera clears the core
    if (a.lookY !== b.lookY && !reducedMotion) pose.distance += Math.sin(p * Math.PI) * 7;
    // While settled, a slow turn keeps the scene answering the scroll
    if (!reducedMotion) {
      const sway = (s) => THREE.MathUtils.clamp((scroll - s.from) / Math.max(1, s.to - s.from), 0, 1) * 0.24 - 0.12;
      pose.turn += mix(sway(a), sway(b), e);
    }
    scene.background.copy(a.skyColor).lerp(b.skyColor, e);
  }

  const look = new THREE.Vector3(), offset = new THREE.Vector3();
  function placeCamera() {
    look.set(Math.sin(pose.face) * pose.out + 0.5, pose.lookY, Math.cos(pose.face) * pose.out + 0.5);
    offset.set(Math.sin(pose.turn) * Math.cos(pose.rise), Math.sin(pose.rise), Math.cos(pose.turn) * Math.cos(pose.rise));
    camera.position.copy(look).addScaledVector(offset, pose.distance);
    camera.aspect = width / height;
    camera.setViewOffset(width, height, -pose.x * width, pose.y * height, width, height);
    camera.lookAt(look);
    scene.fog.color.copy(scene.background);
    scene.fog.near = pose.distance + 8;
    scene.fog.far = pose.distance + 48;
    const depth = THREE.MathUtils.clamp(-pose.lookY / 14, 0, 1);
    hemi.intensity = mix(1.7, 1.25, depth);
    sun.intensity = mix(2.4, 1.7, depth);
    // The sun follows from over the viewer's left shoulder
    const s = pose.turn - 0.75;
    sun.target.position.copy(look);
    sun.position.set(look.x + Math.sin(s) * 26, look.y + 27, look.z + Math.cos(s) * 26);
    lamp.position.set(Math.sin(pose.face) * 8, pose.lookY + 3, Math.cos(pose.face) * 8);
    lamp.intensity = 60 * depth;
  }

  let quality = 1, slow = 0;
  let eased = scrollY, tps = 20, lastTick = 0, lastFrame = 0, time = 2.2;
  function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - lastFrame) / 1000);
    lastFrame = now;
    watchSpeed(dt);
    eased = reducedMotion ? scrollY : eased + (scrollY - eased) * (1 - Math.exp(-dt * 7));
    draw(now, dt);
  }
  let playing = !reducedMotion;
  // Slower graphics chips get fewer pixels instead of a jerky scroll
  function watchSpeed(dt) {
    slow = dt > 0.03 ? slow + 1 : Math.max(0, slow - 1);
    if (slow < 40 || quality <= 0.5) return;
    slow = 0;
    quality -= 0.25;
    measure();
  }
  function draw(now, dt) {
    readPose(eased);
    placeCamera();
    if (playing) time += dt;
    if (playing && pose.lookY > -14 && now - lastTick >= 1000 / tps - 4) { lastTick = now; tickIsland(); }
    for (const m of models) {
      m.object.visible = Math.abs(m.floor + 3 - pose.lookY) < 22;
      if (m.object.visible) m.update(time);
    }
    for (const r of rocks) {
      // They grow in once the camera is underground, clear of the opening text
      const grown = THREE.MathUtils.clamp((-2 - pose.lookY) / 8, 0, 1);
      r.visible = grown > 0 && Math.abs(r.userData.y - pose.lookY) < 30;
      r.scale.setScalar(grown || 1);
      r.position.y = r.userData.y + Math.sin(time * 0.6 + r.userData.i) * 0.5;
      r.rotation.y = time * 0.12 + r.userData.i;
    }
    moveLava(time, pose.lookY < -85);
    renderer.render(scene, camera);
  }

  document.querySelectorAll('input[name=tps]').forEach((input) => {
    if (input.checked) tps = Number(input.value);
    input.addEventListener('change', () => { tps = Number(input.value); playing = true; });
  });

  // Click the island to place a block
  const ray = new THREE.Raycaster(), pointer = new THREE.Vector2(), placed = [];
  document.querySelector('.hero').addEventListener('click', (event) => {
    if (event.target.closest('a, button, label, input, p, h1')) return;
    pointer.set(event.clientX / width * 2 - 1, 1 - event.clientY / height * 2);
    ray.setFromCamera(pointer, camera);
    const hit = ray.intersectObjects([core, ...placed], false)[0];
    if (!hit) return;
    const p = hit.point.clone().addScaledVector(hit.face.normal, 0.5).floor();
    if (p.y > 0 && rail.some(([x, z]) => x === p.x && z === p.z)) return;
    const block = mesh(new Mesher().box(0, 0, 0, 1, 1, 1, ['#ffcf40', '#e0304c', '#4fe0dc'][placed.length % 3]), grainy);
    block.position.copy(p);
    scene.add(block);
    placed.push(block);
  });

  measure();
  new ResizeObserver(measure).observe(document.body);
  addEventListener('resize', measure);
  document.fonts?.ready.then(measure);
  draw(0, 0);
  requestAnimationFrame(frame);
}

if (document.documentElement.classList.contains('has-3d')) {
  try {
    start();
  } catch (error) {
    // No 3D: fall back to the flat page
    console.error(error);
    document.documentElement.classList.remove('has-3d');
  }
}
