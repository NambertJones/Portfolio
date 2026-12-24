const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;

// Repeatable pseudo-random value from 0 to 1 for a grid position.
function noise(x, y = 0, z = 0) {
  const n = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return n - Math.floor(n);
}

/* ---------- The island ----------
   Everything moves once per tick, as on a game server. At 5 TPS the
   world is therefore both jerky and four times slower than at 20. */
function startWorld() {
  const canvas = document.getElementById('world');
  const stage = document.getElementById('stage');
  const ctx = canvas.getContext('2d');
  const SIZE = 13;
  const MAX_HEIGHT = 8;
  const COLORS = {
    grass: [109, 187, 69], dirt: [134, 88, 58], stone: [139, 148, 161], snow: [247, 251, 255],
    water: [52, 132, 214], sand: [240, 217, 150], log: [110, 73, 45], leaf: [55, 134, 62],
    wall: [250, 240, 220], roof: [200, 29, 58], placed: [255, 207, 64],
  };
  const blocks = new Map();
  const key = (x, y, z) => `${x},${y},${z}`;
  const put = (x, y, z, type) => blocks.set(key(x, y, z), type);
  const has = (x, y, z) => blocks.has(key(x, y, z));

  // Terrain, with a mountain at the back and a tapering underside
  for (let x = 0; x < SIZE; x++) {
    for (let y = 0; y < SIZE; y++) {
      const d = Math.hypot(x - 6, y - 6);
      if (d > 6.7 + noise(x, y) * 0.7) continue;
      const hill = Math.max(0, Math.round(5.2 - Math.hypot(x - 2.3, y - 2.3) * 1.75 + noise(y, x)));
      const depth = Math.max(1, Math.round((7 - d) * 0.85 + noise(x, y, 3) * 1.6));
      for (let z = -depth; z <= hill; z++) {
        let type = z < -1 ? 'stone' : 'dirt';
        if (z === hill) type = hill >= 4 ? 'snow' : hill >= 2 ? 'stone' : 'grass';
        else if (hill >= 2 && z > 0) type = 'stone';
        put(x, y, z, type);
      }
    }
  }
  // A stream that runs off the front edge
  for (const y of [11, 12]) if (has(6, y, 0)) put(6, y, 0, 'water');
  for (const [x, y] of [[5, 11], [7, 11], [5, 12], [7, 12]]) if (has(x, y, 0)) put(x, y, 0, 'sand');
  let fallY = SIZE;
  while (!has(6, fallY - 1, 0)) fallY--;

  // The gym
  for (let x = 6; x <= 8; x++) {
    for (let y = 6; y <= 8; y++) {
      for (let z = 1; z <= 2; z++) put(x, y, z, 'wall');
      put(x, y, 3, 'roof');
    }
  }
  put(7, 7, 4, 'roof');

  for (const [x, y, h] of [[11, 3, 3], [2, 9, 3], [11, 8, 2], [8, 1, 2]]) {
    if (!has(x, y, 0)) continue;
    for (let z = 1; z <= h; z++) put(x, y, z, 'log');
    for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) put(x + dx, y + dy, h + 1, 'leaf');
    put(x, y, h + 2, 'leaf');
  }

  // The rail loop around the gym
  const rail = [];
  for (let x = 4; x < 10; x++) rail.push([x, 4]);
  for (let y = 4; y < 10; y++) rail.push([10, y]);
  for (let x = 10; x > 4; x--) rail.push([x, 10]);
  for (let y = 10; y > 4; y--) rail.push([4, y]);
  const rails = new Set(rail.map(([x, y]) => `${x},${y}`));
  for (const [x, y] of rail) {
    for (let z = 1; z <= MAX_HEIGHT; z++) blocks.delete(key(x, y, z));
    put(x, y, 0, 'grass');
  }

  let width, height, unit, originX, originY, tick = 0;
  let topFaces = [];
  const project = (x, y, z) => [originX + (x - y) * unit, originY + (x + y) * unit / 2 - z * unit * 1.08];
  const rgb = (c, shade) => `rgb(${c.map(v => Math.min(255, v * shade) | 0)})`;

  function poly(color, ...points) {
    ctx.beginPath();
    points.forEach((p, i) => (i ? ctx.lineTo(...p) : ctx.moveTo(...p)));
    ctx.closePath();
    ctx.fillStyle = ctx.strokeStyle = color;
    ctx.fill();
    ctx.stroke();
  }

  // An axis-aligned box. Only the three sides that face the viewer are drawn.
  function box(x, y, z, dx, dy, dz, c, shade = 1, top = true, left = true, right = true) {
    const X = x + dx, Y = y + dy, Z = z + dz;
    if (left) poly(rgb(c, shade * 0.8), project(x, Y, Z), project(X, Y, Z), project(X, Y, z), project(x, Y, z));
    if (right) poly(rgb(c, shade * 0.62), project(X, y, Z), project(X, Y, Z), project(X, Y, z), project(X, y, z));
    if (top) poly(rgb(c, shade), project(x, y, Z), project(X, y, Z), project(X, Y, Z), project(x, Y, Z));
  }

  function drawBlock(x, y, z, type) {
    const top = !has(x, y, z + 1), left = !has(x, y + 1, z), right = !has(x + 1, y, z);
    if (!top && !left && !right) return;
    let shade = 0.94 + noise(x, y, z) * 0.1;
    if (type === 'water') shade += Math.sin(tick / 5 + y) * 0.08;
    if (type === 'grass') {
      box(x, y, z, 1, 1, 0.7, COLORS.dirt, shade, false, left, right);
      box(x, y, z + 0.7, 1, 1, 0.3, COLORS.grass, shade, top, left, right);
    } else {
      box(x, y, z, 1, 1, 1, COLORS[type], shade, top, left, right);
    }
    if (top) {
      topFaces.push([x, y, z]);
      if (z === 0 && rails.has(`${x},${y}`)) {
        box(x + 0.12, y + 0.12, z + 1, 0.76, 0.76, 0.04, COLORS.log);
        box(x + 0.32, y + 0.32, z + 1.04, 0.36, 0.36, 0.04, [205, 212, 222]);
      }
    }
    if (type === 'wall' && z === 1 && x === 7 && y === 8) {
      poly('#6e492d', project(7.25, 9, 2.6), project(7.75, 9, 2.6), project(7.75, 9, 1), project(7.25, 9, 1));
    }
    if (type === 'wall' && z === 2 && x === 8 && y === 7) {
      poly('#8ed1f7', project(9, 7.2, 2.8), project(9, 7.8, 2.8), project(9, 7.8, 2.1), project(9, 7.2, 2.1));
    }
  }

  function movers() {
    const list = [];
    const along = (t) => {
      const p = ((t % rail.length) + rail.length) % rail.length, i = Math.floor(p), f = p - i;
      const [ax, ay] = rail[i], [bx, by] = rail[(i + 1) % rail.length];
      return [ax + (bx - ax) * f, ay + (by - ay) * f];
    };
    [0, 1.1, 2.2].forEach((gap, i) => {
      const [x, y] = along(tick * 0.16 - gap);
      list.push({ x, y, draw() {
        box(x + 0.14, y + 0.14, 1.12, 0.72, 0.72, 0.5, i ? [70, 84, 116] : COLORS.roof);
        box(x + 0.24, y + 0.24, 1.62, 0.52, 0.52, 0.25, i ? COLORS.placed : COLORS.wall);
      } });
    });
    // Two small animals that hop back and forth
    for (const m of [{ x: 5, y: 7, axis: 'y', c: [245, 182, 198], s: 0 }, { x: 7, y: 5, axis: 'x', c: [255, 255, 255], s: 40 }]) {
      const swing = (Math.sin((tick + m.s) / 26) + 1) / 2 * 2;
      const x = m.x + (m.axis === 'x' ? swing : 0), y = m.y + (m.axis === 'y' ? swing : 0);
      const z = 1 + Math.abs(Math.sin((tick + m.s) / 3)) * 0.35;
      list.push({ x, y, draw() {
        box(x + 0.25, y + 0.25, z, 0.5, 0.5, 0.45, m.c);
        box(x + 0.4, y + 0.4, z + 0.45, 0.35, 0.35, 0.3, m.c);
      } });
    }
    // A mover belongs to the front-most cell it touches, so ground never covers it
    for (const m of list) m.cell = `${Math.ceil(m.x - 0.15)},${Math.ceil(m.y - 0.15)}`;
    return list;
  }

  function drawClouds() {
    const s = Math.max(12, unit * 0.62);
    const span = width + s * 24;
    for (const [start, row, len] of [[0.05, 0.1, 9], [0.48, 0.05, 7], [0.8, 0.2, 10], [0.3, 0.88, 8]]) {
      const x = Math.round(((start * span + tick * 0.35) % span) - s * 12), y = Math.round(row * height);
      ctx.fillStyle = '#d3eefd';
      ctx.fillRect(x, y + s, s * len, s);
      ctx.fillStyle = '#fff';
      ctx.fillRect(x + s, y, s * (len - 3), s);
      ctx.fillRect(x, y + s, s * len, s * 0.6);
    }
  }

  function draw() {
    ctx.clearRect(0, 0, width, height);
    drawClouds();
    ctx.lineWidth = 0.6;
    topFaces = [];
    const moving = movers();
    for (let sum = 0; sum <= SIZE * 2; sum++) {
      for (let x = Math.max(0, sum - SIZE); x <= Math.min(sum, SIZE); x++) {
        const y = sum - x;
        for (let z = -9; z <= MAX_HEIGHT; z++) {
          const type = blocks.get(key(x, y, z));
          if (type) drawBlock(x, y, z, type);
        }
        if (x === 6 && y === fallY) {
          for (let i = 0; i < 22; i++) {
            const shade = 0.95 + (((i + tick) % 6) < 2 ? 0.45 : 0);
            box(6.1, y, 0.7 - i * 0.3, 0.8, 0.18, 0.3, COLORS.water, shade, i === 0);
          }
        }
        for (const m of moving) if (m.cell === `${x},${y}`) m.draw();
      }
    }
  }

  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const area = canvas.getBoundingClientRect(), spot = stage.getBoundingClientRect();
    ({ width, height } = area);
    canvas.width = width * ratio;
    canvas.height = height * ratio;
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    unit = Math.min(spot.width / 27, spot.height / 22);
    originX = spot.left - area.left + spot.width / 2;
    originY = spot.top - area.top + spot.height / 2 - unit * 5;
    draw();
  }

  canvas.addEventListener('click', (event) => {
    const area = canvas.getBoundingClientRect();
    const px = event.clientX - area.left, py = event.clientY - area.top;
    // Later faces are nearer, so search from the end
    for (let i = topFaces.length - 1; i >= 0; i--) {
      const [x, y, z] = topFaces[i];
      const [cx, cy] = project(x + 0.5, y + 0.5, z + 1);
      if (Math.abs(px - cx) / unit + Math.abs(py - cy) / (unit / 2) > 1) continue;
      if (z < MAX_HEIGHT && !(z === 0 && rails.has(`${x},${y}`))) put(x, y, z + 1, 'placed');
      draw();
      return;
    }
  });

  let tps = 20, last = 0, visible = true, playing = !reducedMotion;
  document.querySelectorAll('input[name=tps]').forEach((input) => {
    if (input.checked) tps = Number(input.value);
    input.addEventListener('change', () => { tps = Number(input.value); playing = true; });
  });
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; }).observe(canvas);
  new ResizeObserver(resize).observe(canvas);
  resize();
  requestAnimationFrame(function frame(now) {
    if (visible && playing && now - last >= 1000 / tps - 4) {
      last = now;
      tick++;
      draw();
    }
    requestAnimationFrame(frame);
  });
}

/* ---------- Stepped edges between layers ---------- */
function drawEdge(canvas) {
  const ctx = canvas.getContext('2d'), cell = 12, rows = 4;
  const cols = Math.ceil(canvas.clientWidth / cell);
  const { top, under, fleck } = canvas.dataset;
  canvas.width = cols * cell;
  canvas.height = rows * cell;
  canvas.style.width = `${cols * cell}px`;
  for (let x = 0; x < cols; x++) {
    const drop = 1 + Math.floor(noise(x, top.length + parseInt(top.slice(1, 3), 16)) * 3);
    for (let y = 0; y < rows; y++) {
      ctx.fillStyle = y < drop ? top : noise(x, y, 9) > 0.8 ? fleck : under;
      ctx.fillRect(x * cell, y * cell, cell, cell);
    }
  }
}

/* ---------- Pixel art ---------- */
const PALETTE = {
  k: '#14213d', w: '#ffffff', r: '#c81d3a', o: '#ff7f32', y: '#ffcf40', g: '#3f8f3a', l: '#8fd45f',
  b: '#2f7fd6', c: '#a5e0ff', n: '#8a5a3b', t: '#f3d9a6', p: '#e8748f', s: '#c4ccd8',
};
const ART = {
  flame: ['...kkkkkk...', '..kyyyyyyk..', '.kyyyryyyyk.', 'kyyyrryyyyyk', 'kyyyrrryryyk', 'kyyrrorrryyk', 'kyyrroorryyk', 'kyyroyyoryyk', 'kyyyoyyoyyyk', '.kyyyyyyyyk.', '..kyyyyyyk..', '...kkkkkk...'],
  leaf: ['.....kk.....', '....kwwk....', '...kwwwwk...', '..kwwwwggk..', '.kwwwggllgk.', 'kwwwgllgggwk', 'kwwgllglggwk', '.kwglgllgwk.', '..kggllgwk..', '...kgwwwk...', '....kwwk....', '.....kk.....'],
  drop: ['kkkkkkkkkkkk', 'kssssssssssk', 'kssssbbssssk', 'kssssbbssssk', 'ksssbbbbsssk', 'kssbcbbbbssk', 'kssbcbbbbssk', 'kssbbbbbbssk', '.kssbbbbssk.', '..kssssssk..', '...kssssk...', '....kkkk....'],
  cake: ['.......y........', '.......o........', '.......w........', '.....r.w..r.....', '...wwwwwwwwww...', '..wwwwwwwwwwww..', '..wpwwwpwwwpww..', '..ppnnppnnpppn..', '..nnnnnnnnnnnn..', '..tttttttttttt..', '..nnnnnnnnnnnn..', '..nnnnnnnnnnnn..', 'ssssssssssssssss', '..ssssssssssss..'],
  fish: ['...........s........', '...........s........', '...........s........', '......oooo.s........', '....oooooooos....o..', '...ooyyyyyyoso..oo..', '..owwyyyyyyyosoooo..', '..owkyyyyyyyyoooo...', '.oowwyyyyyyyyoooo...', '..oyyyyyyyyyosoooo..', '.s.ooyyyyyyoso..oo..', '.ss.oooooooos....o..', '..s...oooo.ss.......', '..sssssssssss.......'],
};
function pixelArt(name) {
  const rows = ART[name];
  let rects = '';
  rows.forEach((row, y) => [...row].forEach((ch, x) => {
    if (ch !== '.') rects += `<rect x="${x}" y="${y}" width="1" height="1" fill="${PALETTE[ch]}"/>`;
  }));
  return `<svg viewBox="0 0 ${rows[0].length} ${rows.length}" shape-rendering="crispEdges" aria-hidden="true">${rects}</svg>`;
}

/* ---------- Token race ---------- */
function setUpRace() {
  const words = 'This change reads the config file on every request. Move the read to startup and pass the parsed result in, so each request skips the disk. The new test covers a missing file but not an empty one, so add that case before you merge.'.split(' ');
  const lanes = [[document.getElementById('cpu'), 5], [document.getElementById('npu'), 20]];
  const show = (seconds) => lanes.forEach(([el, rate]) => {
    el.textContent = words.slice(0, Math.floor(seconds * rate)).join(' ');
  });
  const button = document.getElementById('run');
  show(1.6);
  button.addEventListener('click', () => {
    const start = performance.now();
    button.disabled = true;
    const timer = setInterval(() => {
      const seconds = (performance.now() - start) / 1000;
      show(seconds);
      if (seconds * 5 >= words.length) {
        clearInterval(timer);
        button.disabled = false;
        button.textContent = 'Race again';
      }
    }, 50);
  });
}

document.querySelectorAll('[data-art]').forEach((el) => {
  el.innerHTML = el.dataset.art.split(' ').map(pixelArt).join('');
});
document.querySelectorAll('.bar').forEach((el) => {
  el.innerHTML = Array.from({ length: 20 }, (_, i) => `<i${i < el.dataset.on ? ' class="on"' : ''}></i>`).join('');
});
const edges = [...document.querySelectorAll('.edge')];
const drawEdges = () => edges.forEach((edge) => { edge.style.width = ''; drawEdge(edge); });
drawEdges();
addEventListener('resize', drawEdges);
setUpRace();
startWorld();
