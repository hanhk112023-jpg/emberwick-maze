// Emberwick — The Cartographer's Maze.
// A complete offline maze game: procedural labyrinths, a lantern that pushes back
// the dark, a parchment map that fills in as you explore, ember shards to gather,
// wisps that hunt by scent, and a marked gate out of every depth. Every run is
// timed and every step counted. Keyboard, mouse pathfinding, dash, pause, sound.

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const W = canvas.width, H = canvas.height;
const VIEW_W = 724;                 // play field; the rest is the cartographer's panel
const TILE = 46;
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot') || '';

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const PALETTES = [
  { name: 'The Verdigris Deep', floorA: '#17352f', floorB: '#122b27', wall: '#2e5d4f', wallTop: '#4d8a6d', wallEdge: '#0c1f1a', accent: '#ffd98a', glow: '#ffb84d' },
  { name: 'The Violet Undercroft', floorA: '#2a2140', floorB: '#221a36', wall: '#4a3a75', wallTop: '#7563a8', wallEdge: '#171126', accent: '#e6c8ff', glow: '#c99aff' },
  { name: 'The Ember Vaults', floorA: '#3a2418', floorB: '#2f1c12', wall: '#6e4023', wallTop: '#a06a3a', wallEdge: '#1d1007', accent: '#ffc46b', glow: '#ff8a3d' },
  { name: 'The Drowned Galleries', floorA: '#14303e', floorB: '#102733', wall: '#26586e', wallTop: '#41849c', wallEdge: '#081a23', accent: '#a8ecff', glow: '#57c8e8' },
];

// ---------------------------------------------------------------- maze model
// Each cell carries a wall bitmask: 1 north, 2 east, 4 south, 8 west.
const DIRS = [
  { dx: 0, dy: -1, bit: 1, opp: 4 },
  { dx: 1, dy: 0, bit: 2, opp: 8 },
  { dx: 0, dy: 1, bit: 4, opp: 1 },
  { dx: -1, dy: 0, bit: 8, opp: 2 },
];

function generateMaze(cols, rows, rng) {
  const cells = new Uint8Array(cols * rows).fill(15);
  const seen = new Uint8Array(cols * rows);
  const stack = [[0, 0]];
  seen[0] = 1;
  while (stack.length) {
    const [x, y] = stack[stack.length - 1];
    const options = DIRS.filter(d => {
      const nx = x + d.dx, ny = y + d.dy;
      return nx >= 0 && ny >= 0 && nx < cols && ny < rows && !seen[ny * cols + nx];
    });
    if (!options.length) { stack.pop(); continue; }
    const d = options[(rng() * options.length) | 0];
    const nx = x + d.dx, ny = y + d.dy;
    cells[y * cols + x] &= ~d.bit;
    cells[ny * cols + nx] &= ~d.opp;
    seen[ny * cols + nx] = 1;
    stack.push([nx, ny]);
  }
  // Knock out a few extra walls so the maze has loops to escape a wisp through.
  const loops = Math.floor(cols * rows * 0.045);
  for (let i = 0; i < loops; i++) {
    const x = (rng() * cols) | 0, y = (rng() * rows) | 0;
    const d = DIRS[(rng() * 4) | 0];
    const nx = x + d.dx, ny = y + d.dy;
    if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
    cells[y * cols + x] &= ~d.bit;
    cells[ny * cols + nx] &= ~d.opp;
  }
  return cells;
}

function bfsDistances(cells, cols, rows, sx, sy) {
  const dist = new Int32Array(cols * rows).fill(-1);
  const prev = new Int32Array(cols * rows).fill(-1);
  const queue = [sy * cols + sx];
  dist[sy * cols + sx] = 0;
  for (let head = 0; head < queue.length; head++) {
    const cur = queue[head], cx = cur % cols, cy = (cur / cols) | 0;
    for (const d of DIRS) {
      if (cells[cur] & d.bit) continue;
      const nx = cx + d.dx, ny = cy + d.dy;
      if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
      const n = ny * cols + nx;
      if (dist[n] !== -1) continue;
      dist[n] = dist[cur] + 1; prev[n] = cur; queue.push(n);
    }
  }
  return { dist, prev };
}

function bfsPath(cells, cols, rows, sx, sy, tx, ty) {
  const { dist, prev } = bfsDistances(cells, cols, rows, sx, sy);
  const target = ty * cols + tx;
  if (dist[target] < 0) return [];
  const path = [];
  for (let cur = target; cur !== -1; cur = prev[cur]) path.push([cur % cols, (cur / cols) | 0]);
  return path.reverse();
}

// ------------------------------------------------------------------- audio
const Sound = {
  ctx: null, muted: false,
  ensure() {
    if (!this.ctx) {
      try { this.ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { /* no audio */ }
    }
    if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
  },
  tone(freq, dur = 0.14, type = 'sine', gain = 0.08, slide = 0) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator(), g = this.ctx.createGain();
    osc.type = type; osc.frequency.setValueAtTime(freq, t);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(g).connect(this.ctx.destination);
    osc.start(t); osc.stop(t + dur + 0.02);
  },
  step() { this.tone(150 + Math.random() * 40, 0.05, 'triangle', 0.018); },
  shard() { this.tone(880, 0.16, 'sine', 0.07); setTimeout(() => this.tone(1318, 0.22, 'sine', 0.06), 70); },
  hurt() { this.tone(220, 0.3, 'sawtooth', 0.06, -140); },
  dash() { this.tone(420, 0.18, 'triangle', 0.05, 380); },
  gate() { [523, 659, 784, 1046].forEach((f, i) => setTimeout(() => this.tone(f, 0.3, 'sine', 0.07), i * 110)); },
  wisp() { this.tone(1180, 0.4, 'sine', 0.022, -520); },
};

// -------------------------------------------------------------------- game
const game = {
  state: 'title',            // title | play | paused | cleared | over | victory
  depth: 1, seed: 1, rng: Math.random,
  cols: 0, rows: 0, cells: null, palette: PALETTES[0],
  player: null, wisps: [], shards: [], exit: { x: 0, y: 0 },
  explored: new Set(), particles: [], floaters: [],
  time: 0, totalTime: 0, steps: 0, totalSteps: 0, shardCount: 0,
  hearts: 3, stamina: 1, invuln: 0, path: [], camX: 0, camY: 0,
  message: '', messageT: 0, best: Number(localStorage.getItem('emberwick-best') || 0),
  keys: new Set(), lastCell: '', wispWarned: 0,
};

function startDepth(depth, seed) {
  game.depth = depth;
  game.seed = seed;
  game.rng = mulberry32(seed * 7919 + depth * 104729);
  game.palette = PALETTES[(depth - 1) % PALETTES.length];
  game.cols = 17 + depth * 2;
  game.rows = 13 + depth;
  game.cells = generateMaze(game.cols, game.rows, game.rng);
  const { dist } = bfsDistances(game.cells, game.cols, game.rows, 0, 0);
  let far = 0;
  for (let i = 0; i < dist.length; i++) if (dist[i] > dist[far]) far = i;
  game.exit = { x: far % game.cols, y: (far / game.cols) | 0 };
  game.player = { x: 0.5, y: 0.5, vx: 0, vy: 0, face: 1, bob: 0, moving: false };
  game.explored = new Set();
  game.path = [];
  game.time = 0; game.steps = 0; game.invuln = 0; game.stamina = 1;
  game.lastCell = '0,0';
  // Ember shards prefer dead ends, where a cartographer would stash them.
  const deadEnds = [], open = [];
  for (let y = 0; y < game.rows; y++) for (let x = 0; x < game.cols; x++) {
    const walls = game.cells[y * game.cols + x];
    const count = [1, 2, 4, 8].filter(b => walls & b).length;
    if ((x || y) && !(x === game.exit.x && y === game.exit.y))
      (count === 3 ? deadEnds : open).push([x, y]);
  }
  const shuffle = a => a.sort(() => game.rng() - 0.5);
  const spots = [...shuffle(deadEnds), ...shuffle(open)];
  game.shards = spots.slice(0, 6 + depth).map(([x, y]) => ({ x, y, taken: false, phase: game.rng() * 6.28 }));
  // Wisps start far from the entrance and multiply as you descend.
  const farCells = [];
  for (let i = 0; i < dist.length; i++) if (dist[i] > 14) farCells.push(i);
  shuffle(farCells);
  game.wisps = farCells.slice(0, Math.min(2 + depth, 7)).map(i => ({
    x: (i % game.cols) + 0.5, y: ((i / game.cols) | 0) + 0.5,
    tx: (i % game.cols) + 0.5, ty: ((i / game.cols) | 0) + 0.5,
    phase: game.rng() * 6.28, speed: 1.55 + depth * 0.12,
  }));
  markExplored();
  snapCamera();
}

function newRun(seed) {
  game.totalTime = 0; game.totalSteps = 0; game.shardCount = 0; game.hearts = 3;
  startDepth(1, seed);
  game.state = 'play';
  say('Depth I — ' + game.palette.name + '. The gate is marked on your map.');
}

function say(text) { game.message = text; game.messageT = 4.2; }

function markExplored() {
  const px = Math.floor(game.player.x), py = Math.floor(game.player.y);
  for (let y = py - 3; y <= py + 3; y++) for (let x = px - 3; x <= px + 3; x++) {
    if (x < 0 || y < 0 || x >= game.cols || y >= game.rows) continue;
    if (Math.hypot(x - px, y - py) <= 3.4) game.explored.add(y * game.cols + x);
  }
}

function snapCamera() {
  game.camX = clampCam(game.player.x * TILE - VIEW_W / 2, game.cols * TILE - VIEW_W);
  game.camY = clampCam(game.player.y * TILE - H / 2, game.rows * TILE - H);
}
function clampCam(v, max) { return max <= 0 ? max / 2 : Math.max(0, Math.min(max, v)); }

// Wall collision: the player is a circle of radius r in cell units.
function collides(x, y, r = 0.30) {
  const cx = Math.floor(x), cy = Math.floor(y);
  for (let gy = cy - 1; gy <= cy + 1; gy++) for (let gx = cx - 1; gx <= cx + 1; gx++) {
    if (gx < 0 || gy < 0 || gx >= game.cols || gy >= game.rows) {
      if (x < r || y < r || x > game.cols - r || y > game.rows - r) return true;
      continue;
    }
    const walls = game.cells[gy * game.cols + gx];
    // Treat each wall as a thin box on the cell edge.
    const boxes = [];
    if (walls & 1) boxes.push([gx - 0.09, gy - 0.09, gx + 1.09, gy + 0.09]);
    if (walls & 4) boxes.push([gx - 0.09, gy + 0.91, gx + 1.09, gy + 1.09]);
    if (walls & 8) boxes.push([gx - 0.09, gy - 0.09, gx + 0.09, gy + 1.09]);
    if (walls & 2) boxes.push([gx + 0.91, gy - 0.09, gx + 1.09, gy + 1.09]);
    for (const [x0, y0, x1, y1] of boxes) {
      const nx = Math.max(x0, Math.min(x1, x)), ny = Math.max(y0, Math.min(y1, y));
      if (Math.hypot(x - nx, y - ny) < r) return true;
    }
  }
  return false;
}

function burst(x, y, color, n = 16, speed = 2.4) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * 6.283, s = (0.4 + Math.random()) * speed;
    game.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 0.6, life: 0.7 + Math.random() * 0.5, color, r: 2 + Math.random() * 3 });
  }
}
function floater(x, y, text, color = '#ffd98a') {
  game.floaters.push({ x, y, text, color, life: 1.6 });
}

function update(dt) {
  if (game.state !== 'play') return;
  game.time += dt; game.totalTime += dt;
  game.messageT = Math.max(0, game.messageT - dt);
  game.invuln = Math.max(0, game.invuln - dt);
  const p = game.player;

  // --- movement: keys win; otherwise follow a clicked path.
  let mx = 0, my = 0;
  if (game.keys.has('arrowleft') || game.keys.has('a')) mx -= 1;
  if (game.keys.has('arrowright') || game.keys.has('d')) mx += 1;
  if (game.keys.has('arrowup') || game.keys.has('w')) my -= 1;
  if (game.keys.has('arrowdown') || game.keys.has('s')) my += 1;
  if (mx || my) game.path = [];
  else if (game.path.length) {
    const [tx, ty] = game.path[0];
    const dx = tx + 0.5 - p.x, dy = ty + 0.5 - p.y;
    if (Math.hypot(dx, dy) < 0.09) game.path.shift();
    else { mx = dx; my = dy; }
  }
  const dashing = (game.keys.has('shift') || game.keys.has(' ')) && game.stamina > 0.05 && (mx || my);
  game.stamina = Math.max(0, Math.min(1, game.stamina + (dashing ? -dt * 0.55 : dt * 0.34)));
  const speed = dashing ? 6.4 : 3.55;
  const len = Math.hypot(mx, my) || 1;
  p.moving = !!(mx || my);
  if (p.moving) {
    if (mx) p.face = mx > 0 ? 1 : -1;
    const nx = p.x + (mx / len) * speed * dt;
    const ny = p.y + (my / len) * speed * dt;
    if (!collides(nx, p.y)) p.x = nx;
    if (!collides(p.x, ny)) p.y = ny;
    p.bob += dt * (dashing ? 15 : 10);
    if (dashing && Math.random() < 0.75)
      game.particles.push({ x: p.x, y: p.y + 0.22, vx: -mx / len * 0.7, vy: 0.35, life: 0.42, color: game.palette.glow, r: 3.4 });
  }
  const cellKey = Math.floor(p.x) + ',' + Math.floor(p.y);
  if (cellKey !== game.lastCell) {
    game.lastCell = cellKey; game.steps++; game.totalSteps++;
    Sound.step(); markExplored();
  }

  // --- shards
  for (const s of game.shards) {
    if (!s.taken && Math.hypot(s.x + 0.5 - p.x, s.y + 0.5 - p.y) < 0.46) {
      s.taken = true; game.shardCount++;
      burst(s.x + 0.5, s.y + 0.5, '#ffb84d', 20);
      floater(s.x + 0.5, s.y + 0.1, '+1 ember shard');
      Sound.shard();
      if (game.shardCount % 5 === 0 && game.hearts < 5) { game.hearts++; say('Five shards kindle a new heart.'); }
    }
  }

  // --- wisps hunt by scent: BFS toward the player when close, wander otherwise.
  const pcx = Math.floor(p.x), pcy = Math.floor(p.y);
  for (const w of game.wisps) {
    w.phase += dt * 3;
    const dx = w.tx - w.x, dy = w.ty - w.y, d = Math.hypot(dx, dy);
    if (d < 0.06) {
      const wx = Math.floor(w.x), wy = Math.floor(w.y);
      const near = Math.abs(wx - pcx) + Math.abs(wy - pcy) <= 7;
      let next = null;
      if (near) {
        const path = bfsPath(game.cells, game.cols, game.rows, wx, wy, pcx, pcy);
        if (path.length > 1) next = path[1];
        if (game.time - game.wispWarned > 6) { game.wispWarned = game.time; Sound.wisp(); }
      }
      if (!next) {
        const opts = DIRS.filter(dir => !(game.cells[wy * game.cols + wx] & dir.bit));
        const dir = opts[(Math.random() * opts.length) | 0];
        if (dir) next = [wx + dir.dx, wy + dir.dy];
      }
      if (next) { w.tx = next[0] + 0.5; w.ty = next[1] + 0.5; }
    } else {
      w.x += (dx / d) * w.speed * dt;
      w.y += (dy / d) * w.speed * dt;
    }
    if (game.invuln <= 0 && Math.hypot(w.x - p.x, w.y - p.y) < 0.44) {
      game.hearts--; game.invuln = 1.6;
      burst(p.x, p.y, '#ff7a6b', 22);
      floater(p.x, p.y - 0.5, game.hearts > 0 ? 'The wisp bites!' : 'The dark takes you…', '#ff9a8a');
      Sound.hurt();
      const away = Math.atan2(p.y - w.y, p.x - w.x);
      const kx = p.x + Math.cos(away) * 0.7, ky = p.y + Math.sin(away) * 0.7;
      if (!collides(kx, ky)) { p.x = kx; p.y = ky; }
      if (game.hearts <= 0) { game.state = 'over'; return; }
    }
  }

  // --- the gate
  if (Math.floor(p.x) === game.exit.x && Math.floor(p.y) === game.exit.y &&
      Math.hypot(game.exit.x + 0.5 - p.x, game.exit.y + 0.5 - p.y) < 0.42) {
    burst(p.x, p.y, game.palette.accent, 42, 3.4);
    Sound.gate();
    game.state = game.depth >= 5 ? 'victory' : 'cleared';
    if (game.state === 'victory') {
      const score = Math.max(0, 10000 - Math.floor(game.totalTime) * 6 - game.totalSteps + game.shardCount * 120);
      if (score > game.best) { game.best = score; localStorage.setItem('emberwick-best', String(score)); }
    }
  }

  // --- particles & floaters
  for (const pt of game.particles) { pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vy += 2.2 * dt; pt.life -= dt; }
  game.particles = game.particles.filter(pt => pt.life > 0);
  for (const f of game.floaters) { f.y -= dt * 0.55; f.life -= dt; }
  game.floaters = game.floaters.filter(f => f.life > 0);

  // --- camera eases after the cartographer
  const tx = clampCam(p.x * TILE - VIEW_W / 2, game.cols * TILE - VIEW_W);
  const ty = clampCam(p.y * TILE - H / 2, game.rows * TILE - H);
  game.camX += (tx - game.camX) * Math.min(1, dt * 6);
  game.camY += (ty - game.camY) * Math.min(1, dt * 6);
}

// ------------------------------------------------------------------ drawing
function roundRect(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}
function fmtTime(s) {
  const m = Math.floor(s / 60), sec = Math.floor(s % 60);
  return m + ':' + String(sec).padStart(2, '0');
}
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];

function drawWorld(now) {
  const pal = game.palette, p = game.player;
  ctx.save();
  ctx.beginPath(); ctx.rect(0, 0, VIEW_W, H); ctx.clip();
  ctx.fillStyle = '#05090e'; ctx.fillRect(0, 0, VIEW_W, H);
  const x0 = Math.max(0, Math.floor(game.camX / TILE) - 1);
  const y0 = Math.max(0, Math.floor(game.camY / TILE) - 1);
  const x1 = Math.min(game.cols - 1, x0 + Math.ceil(VIEW_W / TILE) + 2);
  const y1 = Math.min(game.rows - 1, y0 + Math.ceil(H / TILE) + 2);
  const sx = cx => cx * TILE - game.camX, sy = cy => cy * TILE - game.camY;

  // floors, with a deterministic speckle so stone reads as stone
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    ctx.fillStyle = (x + y) % 2 ? pal.floorA : pal.floorB;
    ctx.fillRect(sx(x), sy(y), TILE, TILE);
    const h = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    const frac = h - Math.floor(h);
    ctx.fillStyle = 'rgba(255,255,255,0.045)';
    ctx.fillRect(sx(x) + 6 + frac * 30, sy(y) + 8 + ((frac * 7) % 1) * 28, 3, 2);
    ctx.fillRect(sx(x) + 10 + ((frac * 13) % 1) * 26, sy(y) + 30 - frac * 14, 2, 2);
  }
  // charted path from a click
  if (game.path.length) {
    ctx.strokeStyle = 'rgba(255,217,138,0.55)'; ctx.lineWidth = 3; ctx.setLineDash([2, 9]);
    ctx.lineCap = 'round'; ctx.beginPath();
    ctx.moveTo(sx(p.x), sy(p.y));
    for (const [cx, cy] of game.path) ctx.lineTo(sx(cx + 0.5), sy(cy + 0.5));
    ctx.stroke(); ctx.setLineDash([]);
  }
  // the gate out
  const ex = sx(game.exit.x + 0.5), ey = sy(game.exit.y + 0.5);
  const pulse = 1 + Math.sin(now / 380) * 0.10;
  const gateGlow = ctx.createRadialGradient(ex, ey, 2, ex, ey, 44 * pulse);
  gateGlow.addColorStop(0, 'rgba(255,240,200,0.95)');
  gateGlow.addColorStop(0.35, pal.glow + 'aa');
  gateGlow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = gateGlow;
  ctx.beginPath(); ctx.arc(ex, ey, 44 * pulse, 0, 6.283); ctx.fill();
  ctx.strokeStyle = pal.accent; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.ellipse(ex, ey, 13 * pulse, 19 * pulse, 0, 0, 6.283); ctx.stroke();
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.ellipse(ex, ey, 7 * pulse, 12 * pulse, 0, 0, 6.283); ctx.stroke();
  ctx.fillStyle = '#fff6dd';
  ctx.font = '700 11px Georgia'; ctx.textAlign = 'center';
  ctx.fillText('THE GATE', ex, ey - 27 * pulse);

  // ember shards
  for (const s of game.shards) {
    if (s.taken) continue;
    const gx = sx(s.x + 0.5), gy = sy(s.y + 0.5) + Math.sin(now / 420 + s.phase) * 3;
    const g = ctx.createRadialGradient(gx, gy, 1, gx, gy, 20);
    g.addColorStop(0, 'rgba(255,190,90,0.8)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(gx, gy, 20, 0, 6.283); ctx.fill();
    ctx.save(); ctx.translate(gx, gy); ctx.rotate(Math.sin(now / 600 + s.phase) * 0.35);
    ctx.fillStyle = '#ffb84d';
    ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(6, 0); ctx.lineTo(0, 10); ctx.lineTo(-6, 0); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#ffe9bd';
    ctx.beginPath(); ctx.moveTo(0, -10); ctx.lineTo(6, 0); ctx.lineTo(0, 0); ctx.lineTo(-6, 0); ctx.closePath(); ctx.fill();
    ctx.restore();
  }

  // walls: raised blocks with a lit top edge, drawn after the floor
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const walls = game.cells[y * game.cols + x];
    const px = sx(x), py = sy(y), t = 9;
    ctx.fillStyle = pal.wallEdge;
    if (walls & 1) ctx.fillRect(px - t, py - t, TILE + 2 * t, 2 * t);
    if (walls & 4) ctx.fillRect(px - t, py + TILE - t, TILE + 2 * t, 2 * t);
    if (walls & 8) ctx.fillRect(px - t, py - t, 2 * t, TILE + 2 * t);
    if (walls & 2) ctx.fillRect(px + TILE - t, py - t, 2 * t, TILE + 2 * t);
  }
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const walls = game.cells[y * game.cols + x];
    const px = sx(x), py = sy(y), t = 7;
    ctx.fillStyle = pal.wall;
    if (walls & 1) ctx.fillRect(px - t, py - t, TILE + 2 * t, 2 * t - 3);
    if (walls & 4) ctx.fillRect(px - t, py + TILE - t, TILE + 2 * t, 2 * t - 3);
    if (walls & 8) ctx.fillRect(px - t, py - t, 2 * t - 3, TILE + 2 * t);
    if (walls & 2) ctx.fillRect(px + TILE - t, py - t, 2 * t - 3, TILE + 2 * t);
    ctx.fillStyle = pal.wallTop;
    if (walls & 1) ctx.fillRect(px - t, py - t, TILE + 2 * t, 3);
    if (walls & 8) ctx.fillRect(px - t, py - t, 3, TILE + 2 * t);
  }

  // wisps
  for (const w of game.wisps) {
    const wx = sx(w.x), wy = sy(w.y) + Math.sin(w.phase) * 4;
    const g = ctx.createRadialGradient(wx, wy, 1, wx, wy, 30);
    g.addColorStop(0, 'rgba(190,240,255,0.95)');
    g.addColorStop(0.4, 'rgba(110,200,235,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(wx, wy, 30, 0, 6.283); ctx.fill();
    ctx.fillStyle = '#eaf9ff';
    ctx.beginPath(); ctx.ellipse(wx, wy, 10, 13, 0, 0, 6.283); ctx.fill();
    ctx.fillStyle = '#12303e';
    const look = Math.sign(p.x - w.x) * 2.4;
    ctx.beginPath(); ctx.arc(wx - 3.6 + look, wy - 2, 1.9, 0, 6.283); ctx.fill();
    ctx.beginPath(); ctx.arc(wx + 3.6 + look, wy - 2, 1.9, 0, 6.283); ctx.fill();
    ctx.strokeStyle = 'rgba(18,48,62,0.8)'; ctx.lineWidth = 1.6;
    ctx.beginPath(); ctx.arc(wx + look, wy + 5, 3, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
  }

  // the cartographer, lantern in hand
  const px = sx(p.x), py = sy(p.y) + (p.moving ? Math.abs(Math.sin(p.bob)) * -3 : Math.sin(now / 500) * 1.2);
  ctx.fillStyle = 'rgba(0,0,0,0.4)';
  ctx.beginPath(); ctx.ellipse(px, sy(p.y) + 16, 13, 5, 0, 0, 6.283); ctx.fill();
  if (game.invuln > 0 && Math.floor(now / 110) % 2 === 0) ctx.globalAlpha = 0.45;
  ctx.fillStyle = '#7a4a21';                                    // cloak
  ctx.beginPath();
  ctx.moveTo(px - 11, py + 16); ctx.quadraticCurveTo(px - 13, py - 6, px, py - 15);
  ctx.quadraticCurveTo(px + 13, py - 6, px + 11, py + 16);
  ctx.quadraticCurveTo(px, py + 20, px - 11, py + 16); ctx.fill();
  ctx.fillStyle = '#96602e';
  ctx.beginPath();
  ctx.moveTo(px - 7, py + 15); ctx.quadraticCurveTo(px - 8, py - 4, px, py - 12);
  ctx.quadraticCurveTo(px + 8, py - 4, px + 7, py + 15);
  ctx.quadraticCurveTo(px, py + 18, px - 7, py + 15); ctx.fill();
  ctx.fillStyle = '#f2c894';                                    // face
  ctx.beginPath(); ctx.arc(px, py - 9, 7.4, 0, 6.283); ctx.fill();
  ctx.fillStyle = '#5d3a17';                                    // hood brim
  ctx.beginPath(); ctx.ellipse(px, py - 14.5, 10.5, 5.4, 0, Math.PI, 6.283); ctx.fill();
  ctx.fillStyle = '#2c1c0d';
  ctx.beginPath(); ctx.arc(px - 2.8 + p.face * 1.4, py - 9, 1.25, 0, 6.283); ctx.fill();
  ctx.beginPath(); ctx.arc(px + 2.8 + p.face * 1.4, py - 9, 1.25, 0, 6.283); ctx.fill();
  const lx = px + p.face * 15, ly = py + 5 + Math.sin(now / 300) * 1.6;
  ctx.strokeStyle = '#3a2a18'; ctx.lineWidth = 2.4;
  ctx.beginPath(); ctx.moveTo(px + p.face * 7, py + 2); ctx.lineTo(lx, ly - 7); ctx.stroke();
  ctx.fillStyle = '#2c1c0d'; ctx.fillRect(lx - 5, ly - 7, 10, 13);
  ctx.fillStyle = '#ffd98a'; ctx.fillRect(lx - 3.4, ly - 5, 6.8, 9);
  ctx.fillStyle = '#fff3cf'; ctx.fillRect(lx - 1.6, ly - 3.4, 3.2, 5.6);
  ctx.globalAlpha = 1;

  // particles and floating words
  for (const pt of game.particles) {
    ctx.globalAlpha = Math.max(0, Math.min(1, pt.life * 1.6));
    ctx.fillStyle = pt.color;
    ctx.beginPath(); ctx.arc(sx(pt.x), sy(pt.y), pt.r, 0, 6.283); ctx.fill();
  }
  ctx.globalAlpha = 1;
  ctx.font = 'italic 600 15px Georgia'; ctx.textAlign = 'center';
  for (const f of game.floaters) {
    ctx.globalAlpha = Math.max(0, Math.min(1, f.life));
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, sx(f.x), sy(f.y));
  }
  ctx.globalAlpha = 1;

  // darkness: explored stone stays dim, the unknown stays black, lantern is warm
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const d = Math.hypot(x + 0.5 - p.x, y + 0.5 - p.y);
    const seen = game.explored.has(y * game.cols + x);
    let alpha;
    if (d < 3.1) alpha = 0;
    else if (d < 5.6) alpha = (d - 3.1) / 2.5 * (seen ? 0.34 : 0.68);
    else alpha = seen ? 0.42 : 0.78;
    if (alpha > 0.01) {
      ctx.fillStyle = 'rgba(3,7,12,' + alpha.toFixed(3) + ')';
      ctx.fillRect(sx(x), sy(y), TILE, TILE);
    }
  }
  const lantern = ctx.createRadialGradient(px, py, 30, px, py, 215);
  lantern.addColorStop(0, 'rgba(255,190,90,0.20)');
  lantern.addColorStop(0.55, 'rgba(255,160,60,0.07)');
  lantern.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = lantern; ctx.fillRect(0, 0, VIEW_W, H);
  const vig = ctx.createRadialGradient(VIEW_W / 2, H / 2, H * 0.42, VIEW_W / 2, H / 2, H * 0.95);
  vig.addColorStop(0, 'rgba(0,0,0,0)'); vig.addColorStop(1, 'rgba(0,0,0,0.5)');
  ctx.fillStyle = vig; ctx.fillRect(0, 0, VIEW_W, H);
  ctx.restore();
}

function drawPanel(now) {
  const pal = game.palette, x = VIEW_W;
  const grad = ctx.createLinearGradient(x, 0, W, H);
  grad.addColorStop(0, '#e8d9b0'); grad.addColorStop(0.5, '#dcc491'); grad.addColorStop(1, '#c9ab6d');
  ctx.fillStyle = grad; ctx.fillRect(x, 0, W - x, H);
  ctx.fillStyle = 'rgba(90,64,28,0.25)';
  for (let i = 0; i < 46; i++) {
    const fx = x + ((Math.sin(i * 91.7) * 43758.5) % 1 + 1) % 1 * (W - x);
    const fy = ((Math.sin(i * 57.3) * 24634.6) % 1 + 1) % 1 * H;
    ctx.fillRect(fx, fy, 2, 2);
  }
  ctx.strokeStyle = '#8a6a34'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(x + 1.5, 0); ctx.lineTo(x + 1.5, H); ctx.stroke();

  ctx.textAlign = 'center'; ctx.fillStyle = '#4a3410';
  ctx.font = '700 19px Georgia';
  ctx.fillText('DEPTH ' + (ROMAN[game.depth - 1] || game.depth), x + (W - x) / 2, 38);
  ctx.font = 'italic 14.5px Georgia'; ctx.fillStyle = '#6d5222';
  ctx.fillText(pal.name, x + (W - x) / 2, 60);

  // the parchment map, filling in as you explore
  let mapX = x + 22, mapY = 78;
  const mapW = W - x - 44, mapH = 214;
  ctx.fillStyle = '#f4e8c8'; roundRect(mapX - 6, mapY - 6, mapW + 12, mapH + 12, 8); ctx.fill();
  ctx.strokeStyle = '#8a6a34'; ctx.lineWidth = 1.6; roundRect(mapX - 6, mapY - 6, mapW + 12, mapH + 12, 8); ctx.stroke();
  const cell = Math.min(mapW / game.cols, mapH / game.rows);
  const cw = cell, ch = cell;
  mapX += (mapW - cw * game.cols) / 2;
  mapY += (mapH - ch * game.rows) / 2;
  for (let cy = 0; cy < game.rows; cy++) for (let cx = 0; cx < game.cols; cx++) {
    if (!game.explored.has(cy * game.cols + cx)) continue;
    ctx.fillStyle = 'rgba(122,90,40,0.16)';
    ctx.fillRect(mapX + cx * cw, mapY + cy * ch, cw, ch);
    const walls = game.cells[cy * game.cols + cx];
    ctx.strokeStyle = '#5d431a'; ctx.lineWidth = 2;
    ctx.beginPath();
    if (walls & 1) { ctx.moveTo(mapX + cx * cw, mapY + cy * ch); ctx.lineTo(mapX + (cx + 1) * cw, mapY + cy * ch); }
    if (walls & 4) { ctx.moveTo(mapX + cx * cw, mapY + (cy + 1) * ch); ctx.lineTo(mapX + (cx + 1) * cw, mapY + (cy + 1) * ch); }
    if (walls & 8) { ctx.moveTo(mapX + cx * cw, mapY + cy * ch); ctx.lineTo(mapX + cx * cw, mapY + (cy + 1) * ch); }
    if (walls & 2) { ctx.moveTo(mapX + (cx + 1) * cw, mapY + cy * ch); ctx.lineTo(mapX + (cx + 1) * cw, mapY + (cy + 1) * ch); }
    ctx.stroke();
  }
  for (const s of game.shards) {
    if (s.taken || !game.explored.has(s.y * game.cols + s.x)) continue;
    ctx.fillStyle = '#d98a1f';
    ctx.beginPath(); ctx.arc(mapX + (s.x + 0.5) * cw, mapY + (s.y + 0.5) * ch, 2.6, 0, 6.283); ctx.fill();
  }
  // the gate is always marked — a cartographer plans the way out first
  const gx = mapX + (game.exit.x + 0.5) * cw, gy = mapY + (game.exit.y + 0.5) * ch;
  const gp = 1 + Math.sin(now / 380) * 0.25;
  ctx.save(); ctx.translate(gx, gy); ctx.rotate(Math.PI / 4);
  ctx.fillStyle = '#b8321f'; ctx.fillRect(-4.6 * gp, -4.6 * gp, 9.2 * gp, 9.2 * gp);
  ctx.fillStyle = '#ffd98a'; ctx.fillRect(-2.2 * gp, -2.2 * gp, 4.4 * gp, 4.4 * gp);
  ctx.restore();
  ctx.fillStyle = '#b8321f'; ctx.font = '700 10.5px Georgia';
  ctx.fillText('GATE', gx, gy < 96 ? gy + 18 : gy - 11);
  const p = game.player;
  ctx.fillStyle = '#1d4e89';
  ctx.beginPath(); ctx.arc(mapX + p.x * cw, mapY + p.y * ch, 4.4, 0, 6.283); ctx.fill();
  ctx.strokeStyle = '#fff6dd'; ctx.lineWidth = 1.8;
  ctx.beginPath(); ctx.arc(mapX + p.x * cw, mapY + p.y * ch, 4.4, 0, 6.283); ctx.stroke();
  const charted = Math.round(game.explored.size / (game.cols * game.rows) * 100);
  ctx.fillStyle = '#6d5222'; ctx.font = 'italic 13px Georgia';
  ctx.fillText('charted ' + charted + '% of this depth', x + (W - x) / 2, 78 + mapH + 30);
  // a brass compass whose needle leans toward the gate, however dark the way
  const compX = x + 44, compY = 78 + mapH + 52;
  ctx.fillStyle = '#f4e8c8';
  ctx.beginPath(); ctx.arc(compX, compY, 17, 0, 6.283); ctx.fill();
  ctx.strokeStyle = '#8a6a34'; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(compX, compY, 17, 0, 6.283); ctx.stroke();
  const bearing = Math.atan2(game.exit.y + 0.5 - p.y, game.exit.x + 0.5 - p.x);
  ctx.save(); ctx.translate(compX, compY); ctx.rotate(bearing);
  ctx.fillStyle = '#b8321f';
  ctx.beginPath(); ctx.moveTo(13, 0); ctx.lineTo(-4, -4.4); ctx.lineTo(-4, 4.4); ctx.closePath(); ctx.fill();
  ctx.fillStyle = '#5d431a';
  ctx.beginPath(); ctx.moveTo(-11, 0); ctx.lineTo(-4, -3.4); ctx.lineTo(-4, 3.4); ctx.closePath(); ctx.fill();
  ctx.restore();
  ctx.fillStyle = '#4a3410';
  ctx.beginPath(); ctx.arc(compX, compY, 2.6, 0, 6.283); ctx.fill();
  const gateDist = Math.round(Math.hypot(game.exit.x + 0.5 - p.x, game.exit.y + 0.5 - p.y));
  ctx.textAlign = 'left'; ctx.font = 'italic 13.5px Georgia'; ctx.fillStyle = '#6d5222';
  ctx.fillText('the gate lies ' + gateDist + ' paces off', compX + 26, compY + 5);
  ctx.textAlign = 'center';

  // ledger: time, steps, shards, hearts, stamina
  const lx = x + 30; let ly = 78 + mapH + 84;
  ctx.textAlign = 'left'; ctx.fillStyle = '#4a3410';
  const row = (label, value) => {
    ctx.font = '15px Georgia'; ctx.fillStyle = '#6d5222'; ctx.fillText(label, lx, ly);
    ctx.font = '700 19px Georgia'; ctx.fillStyle = '#3d2a0c'; ctx.textAlign = 'right';
    ctx.fillText(value, W - 30, ly); ctx.textAlign = 'left'; ly += 32;
  };
  row('Time', fmtTime(game.time));
  row('Steps', String(game.steps));
  row('Ember shards', String(game.shardCount));
  ctx.font = '15px Georgia'; ctx.fillStyle = '#6d5222'; ctx.fillText('Hearts', lx, ly);
  for (let i = 0; i < 5; i++) {
    const hx = W - 30 - i * 24, hy = ly - 6;
    ctx.fillStyle = i < game.hearts ? '#c0392b' : 'rgba(90,64,28,0.28)';
    ctx.beginPath();
    ctx.moveTo(hx, hy + 7);
    ctx.bezierCurveTo(hx - 10, hy - 3, hx - 4, hy - 11, hx, hy - 4);
    ctx.bezierCurveTo(hx + 4, hy - 11, hx + 10, hy - 3, hx, hy + 7);
    ctx.fill();
  }
  ly += 26;
  ctx.font = '15px Georgia'; ctx.fillStyle = '#6d5222'; ctx.fillText('Dash', lx, ly + 4);
  ctx.fillStyle = 'rgba(90,64,28,0.3)'; roundRect(lx + 52, ly - 7, W - x - 112, 11, 5); ctx.fill();
  ctx.fillStyle = '#d98a1f'; roundRect(lx + 52, ly - 7, (W - x - 112) * game.stamina, 11, 5); ctx.fill();
  ly += 40;
  ctx.strokeStyle = 'rgba(138,106,52,0.6)'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(lx, ly - 14); ctx.lineTo(W - 30, ly - 14); ctx.stroke();
  ctx.font = '13.5px Georgia'; ctx.fillStyle = '#6d5222';
  const lines = [
    'WASD / arrows — walk',
    'Shift — dash (watch the bar)',
    'Click a corridor — chart a path',
    'Wisps hunt by scent — outrun them',
    'through the loops. Five shards',
    'kindle a heart.',
  ];
  for (const line of lines) { ctx.fillText(line, lx, ly + 6); ly += 21; }
}

function overlay(title, lines, prompt) {
  ctx.fillStyle = 'rgba(4,10,16,0.66)'; ctx.fillRect(0, 0, VIEW_W, H);
  const bw = 520, bh = 150 + lines.length * 30, bx = (VIEW_W - bw) / 2, by = (H - bh) / 2;
  const grad = ctx.createLinearGradient(bx, by, bx, by + bh);
  grad.addColorStop(0, '#f0dfae'); grad.addColorStop(1, '#d9bd7f');
  ctx.fillStyle = grad; roundRect(bx, by, bw, bh, 16); ctx.fill();
  ctx.strokeStyle = '#8a6a34'; ctx.lineWidth = 2.5; roundRect(bx, by, bw, bh, 16); ctx.stroke();
  ctx.strokeStyle = 'rgba(138,106,52,0.55)'; ctx.lineWidth = 1;
  roundRect(bx + 10, by + 10, bw - 20, bh - 20, 11); ctx.stroke();
  ctx.textAlign = 'center'; ctx.fillStyle = '#4a3410';
  ctx.font = '700 34px Georgia';
  ctx.fillText(title, VIEW_W / 2, by + 58);
  ctx.font = '16.5px Georgia'; ctx.fillStyle = '#5d431a';
  lines.forEach((line, i) => ctx.fillText(line, VIEW_W / 2, by + 98 + i * 30));
  if (prompt) {
    ctx.font = '700 17px Georgia'; ctx.fillStyle = '#b8321f';
    ctx.fillText(prompt, VIEW_W / 2, by + bh - 26);
  }
}

function draw(now) {
  drawWorld(now);
  drawPanel(now);
  if (game.messageT > 0 && game.state === 'play') {
    ctx.globalAlpha = Math.min(1, game.messageT);
    ctx.font = 'italic 600 17px Georgia'; ctx.textAlign = 'center';
    const w = ctx.measureText(game.message).width + 44;
    ctx.fillStyle = 'rgba(10,18,24,0.78)';
    roundRect((VIEW_W - w) / 2, H - 52, w, 36, 18); ctx.fill();
    ctx.fillStyle = '#ffe9bd';
    ctx.fillText(game.message, VIEW_W / 2, H - 28);
    ctx.globalAlpha = 1;
  }
  if (game.state === 'title') {
    overlay('EMBERWICK', [
      'Five depths of uncharted dark, one lantern,',
      'and a map that only exists where you have walked.',
      'Gather ember shards, dodge the wisps,',
      'and reach the marked gate on every depth.',
      game.best ? 'Best expedition score: ' + game.best : 'Your first expedition awaits.',
    ], 'Press ENTER or click to descend');
  } else if (game.state === 'paused') {
    overlay('PAUSED', ['The lantern waits. The wisps, politely, also wait.'], 'Press P to continue');
  } else if (game.state === 'cleared') {
    overlay('DEPTH ' + ROMAN[game.depth - 1] + ' CHARTED', [
      'Time ' + fmtTime(game.time) + '  ·  Steps ' + game.steps + '  ·  Shards ' + game.shardCount,
      'Below: ' + PALETTES[game.depth % PALETTES.length].name + ',',
      'a larger maze and hungrier wisps.',
    ], 'Press ENTER to descend');
  } else if (game.state === 'over') {
    overlay('THE DARK KEEPS YOU', [
      'You charted ' + Math.round(game.explored.size / (game.cols * game.rows) * 100) + '% of depth ' + ROMAN[game.depth - 1] + '.',
      'Time ' + fmtTime(game.totalTime) + '  ·  Steps ' + game.totalSteps + '  ·  Shards ' + game.shardCount,
      'Somewhere above, another cartographer lights a lantern.',
    ], 'Press ENTER to try again');
  } else if (game.state === 'victory') {
    const score = Math.max(0, 10000 - Math.floor(game.totalTime) * 6 - game.totalSteps + game.shardCount * 120);
    overlay('THE MAP IS WHOLE', [
      'All five depths charted and the last gate behind you.',
      'Time ' + fmtTime(game.totalTime) + '  ·  Steps ' + game.totalSteps + '  ·  Shards ' + game.shardCount,
      'Expedition score: ' + score + (game.best ? '  ·  Best: ' + game.best : ''),
      'Emberwick is yours, cartographer.',
    ], 'Press ENTER for a new expedition');
  }
}

// -------------------------------------------------------------------- input
addEventListener('keydown', e => {
  const key = e.key.toLowerCase();
  if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(key)) e.preventDefault();
  Sound.ensure();
  if (key === 'enter') {
    if (game.state === 'title' || game.state === 'over' || game.state === 'victory')
      newRun((Math.random() * 1e9) | 0);
    else if (game.state === 'cleared') {
      startDepth(game.depth + 1, game.seed);
      game.state = 'play';
      say('Depth ' + ROMAN[game.depth - 1] + ' — ' + game.palette.name + '.');
    }
    return;
  }
  if (key === 'p' && (game.state === 'play' || game.state === 'paused'))
    game.state = game.state === 'play' ? 'paused' : 'play';
  if (key === 'm') { Sound.muted = !Sound.muted; say(Sound.muted ? 'Sound off.' : 'Sound on.'); }
  if (key === 'r' && game.state === 'play') newRun((Math.random() * 1e9) | 0);
  game.keys.add(key);
});
addEventListener('keyup', e => game.keys.delete(e.key.toLowerCase()));

canvas.addEventListener('click', e => {
  Sound.ensure();
  if (game.state === 'title' || game.state === 'over' || game.state === 'victory') {
    newRun((Math.random() * 1e9) | 0); return;
  }
  if (game.state !== 'play') return;
  const rect = canvas.getBoundingClientRect();
  const mx = (e.clientX - rect.left) * (W / rect.width);
  const my = (e.clientY - rect.top) * (H / rect.height);
  if (mx > VIEW_W) return;
  const tx = Math.floor((mx + game.camX) / TILE), ty = Math.floor((my + game.camY) / TILE);
  if (tx < 0 || ty < 0 || tx >= game.cols || ty >= game.rows) return;
  const path = bfsPath(game.cells, game.cols, game.rows,
    Math.floor(game.player.x), Math.floor(game.player.y), tx, ty);
  if (path.length > 1) { game.path = path.slice(1); Sound.tone(660, 0.09, 'triangle', 0.04); }
});

// ------------------------------------------------------------- shot staging
// ?shot=title|play|deep|victory&seed=N stages a deterministic scene so the
// screenshots are real renders of this code in a browser.
function stageShot() {
  const seed = Number(params.get('seed') || 7);
  if (SHOT === 'title') {
    game.shardCount = 0; startDepth(1, seed); game.state = 'title';
    placeMidMaze(0.4); exploreAround(0.3); return;
  }
  if (SHOT === 'deep') {
    game.hearts = 4; game.shardCount = 9; game.totalTime = 214; game.totalSteps = 388;
    startDepth(3, seed); game.state = 'play'; game.time = 96; game.steps = 141;
    placeMidMaze(0.55); exploreAround(0.42); collectSome(3);
    return;
  }
  if (SHOT === 'victory') {
    game.hearts = 4; game.shardCount = 17; game.totalTime = 402; game.totalSteps = 913;
    startDepth(5, seed); game.state = 'victory'; game.time = 88; game.steps = 176;
    placeMidMaze(0.8); exploreAround(0.6); collectSome(4);
    return;
  }
  // play
  game.hearts = 3; game.shardCount = 4; game.totalTime = 83; game.totalSteps = 117;
  startDepth(1, seed); game.state = 'play'; game.time = 83; game.steps = 117;
  placeMidMaze(0.42); exploreAround(0.34); collectSome(2);
  say('A wisp has your scent — dash with Shift!');
}
function placeMidMaze(fraction) {
  const { dist } = bfsDistances(game.cells, game.cols, game.rows, 0, 0);
  const max = dist[game.exit.y * game.cols + game.exit.x];
  let best = 0, bestDiff = 1e9;
  for (let i = 0; i < dist.length; i++) {
    const cx = i % game.cols, cy = (i / game.cols) | 0;
    const fromGate = Math.hypot(cx - game.exit.x, cy - game.exit.y);
    const fromStart = Math.hypot(cx, cy);
    if (fromGate < 5 || fromStart < 4) continue;
    const diff = Math.abs(dist[i] - max * fraction)
      + Math.abs(cx - game.cols / 2) * 0.6 + Math.abs(cy - game.rows / 2) * 0.6;
    if (diff < bestDiff) { bestDiff = diff; best = i; }
  }
  game.player.x = (best % game.cols) + 0.5;
  game.player.y = ((best / game.cols) | 0) + 0.5;
  game.lastCell = Math.floor(game.player.x) + ',' + Math.floor(game.player.y);
  // bring one wisp into lantern range for the portrait
  if (game.wisps.length) {
    const path = bfsPath(game.cells, game.cols, game.rows,
      Math.floor(game.player.x), Math.floor(game.player.y), game.exit.x, game.exit.y);
    const spot = path[Math.min(4, path.length - 1)] || [game.exit.x, game.exit.y];
    game.wisps[0].x = game.wisps[0].tx = spot[0] + 0.5;
    game.wisps[0].y = game.wisps[0].ty = spot[1] + 0.5;
  }
  markExplored(); snapCamera();
}
function exploreAround(fraction) {
  // Reveal the true route from the entrance to the player, as a walked map would.
  const path = bfsPath(game.cells, game.cols, game.rows, 0, 0,
    Math.floor(game.player.x), Math.floor(game.player.y));
  const upto = Math.max(1, Math.floor(path.length * Math.min(1, fraction + 0.66)));
  for (const [x, y] of path.slice(0, upto))
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const nx = x + dx, ny = y + dy;
      if (nx >= 0 && ny >= 0 && nx < game.cols && ny < game.rows)
        game.explored.add(ny * game.cols + nx);
    }
  markExplored();
}
function collectSome(n) {
  let done = 0;
  for (const s of game.shards) if (done < n && game.explored.has(s.y * game.cols + s.x)) { s.taken = true; done++; }
}

if (SHOT) stageShot();
else { startDepth(1, 7); game.state = 'title'; exploreAround(0.3); }

let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  update(dt);
  draw(now);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
