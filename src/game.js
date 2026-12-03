import { makeRng } from "./rng.js";
import { sfx } from "./audio.js";

// Directions: 0 = up, 1 = right, 2 = down, 3 = left.
const DIR_ANGLE = [-Math.PI / 2, 0, Math.PI / 2, Math.PI];
const WALL_TIME = 0.42;      // seconds a wall stays up
const PERFECT_WINDOW = 0.16; // raise within this long before impact = perfect
const MAX_HEARTS = 3;
const BEAM_MAX = 10;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

export class Game {
  constructor(canvas, hooks) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.hooks = hooks; // { onScore, onHearts, onCombo, onOver }
    this.running = false;
    this.paused = false;
    this.ambientT = 0;
    this.resize();
    window.addEventListener("resize", () => this.resize());
    this.rain = Array.from({ length: 90 }, () => ({ x: Math.random(), y: Math.random(), s: 0.6 + Math.random() * 0.8 }));
    this.last = performance.now();
    requestAnimationFrame((t) => this.frame(t));
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.W = w;
    this.H = h;
    this.cx = w / 2;
    this.cy = h * 0.54;
    const m = Math.min(w, h);
    this.R = m * 0.085;          // island radius
    this.wallR = this.R * 2.0;   // sea wall ring radius
    this.spawnD = Math.hypot(w, h) * 0.55 + this.R;
  }

  start(seed) {
    this.rng = makeRng(seed ?? (Math.random() * 2 ** 32) >>> 0);
    this.t = 0;
    this.score = 0;
    this.combo = 0;
    this.bestCombo = 0;
    this.blocks = 0;
    this.perfects = 0;
    this.zaps = 0;
    this.hearts = MAX_HEARTS;
    this.charge = 0;
    this.waves = [];
    this.wisps = [];
    this.particles = [];
    this.popups = [];
    this.walls = [0, 0, 0, 0];   // remaining time for each wall
    this.wallRaisedAt = [-9, -9, -9, -9];
    this.spawnTimer = 1.2;
    this.wispTimer = 18;
    this.lastArrival = 0;
    this.lastDir = -1;
    this.shake = 0;
    this.flash = 0;
    this.beamT = 0;
    this.hitFlash = 0;
    this.running = true;
    this.paused = false;
    this.hooks.onScore(0);
    this.hooks.onHearts(this.hearts, MAX_HEARTS);
    this.hooks.onCombo(0);
  }

  // Difficulty ramps from 0 to 1 over ~3 minutes.
  get level() { return clamp(this.t / 180, 0, 1); }

  raiseWall(dir) {
    if (!this.running || this.paused) return;
    for (let i = 0; i < 4; i++) this.walls[i] = 0; // only one wall at a time
    this.walls[dir] = WALL_TIME;
    this.wallRaisedAt[dir] = this.t;
    sfx.wall();
    if (navigator.vibrate) navigator.vibrate(8);
  }

  // Returns true if the tap was used for something (wisp or beam).
  tap(x, y) {
    if (!this.running || this.paused) return false;
    // Beam: tap the lighthouse when charged.
    if (this.charge >= BEAM_MAX && Math.hypot(x - this.cx, y - this.cy) < this.R * 1.5) {
      this.fireBeam();
      return true;
    }
    for (const w of this.wisps) {
      if (w.dead) continue;
      if (Math.hypot(x - w.x, y - w.y) < w.r * 2.2) {
        this.zapWisp(w);
        return true;
      }
    }
    return false;
  }

  fireBeam() {
    if (this.charge < BEAM_MAX) return;
    this.charge = 0;
    this.beamT = 1.0;
    this.flash = 1;
    sfx.beam();
    if (navigator.vibrate) navigator.vibrate([20, 40, 60]);
    let cleared = 0;
    for (const w of this.waves) {
      if (w.dead) continue;
      w.dead = true;
      cleared++;
      const [px, py] = this.polar(w.dir, w.d);
      this.burst(px, py, "#bfe8ff", 14);
    }
    for (const w of this.wisps) {
      if (w.dead) continue;
      w.dead = true;
      cleared++;
      this.burst(w.x, w.y, "#d7a6ff", 14);
    }
    const pts = 50 + cleared * 30;
    this.addScore(pts);
    this.popup(this.cx, this.cy - this.R * 2.6, `BEAM +${pts}`, "#ffe9a8", 1.3);
  }

  zapWisp(w) {
    w.dead = true;
    this.zaps++;
    this.charge = Math.min(BEAM_MAX, this.charge + 1);
    if (this.charge === BEAM_MAX) sfx.charged();
    this.addScore(25);
    this.burst(w.x, w.y, "#d7a6ff", 16);
    this.popup(w.x, w.y - 20, "+25", "#e7c9ff");
    sfx.zap();
  }

  addScore(n) {
    this.score += n;
    this.hooks.onScore(this.score);
  }

  polar(dir, d) {
    const a = DIR_ANGLE[dir];
    return [this.cx + Math.cos(a) * d, this.cy + Math.sin(a) * d];
  }

  spawnWave() {
    const L = this.level;
    const travel = lerp(2.5, 1.15, L);  // seconds from spawn to impact
    const gap = lerp(0.95, 0.4, L);     // min seconds between impacts
    let dir = Math.floor(this.rng() * 4);
    // Later on, sometimes repeat a direction for quick double hits.
    if (this.lastDir >= 0 && this.rng() < lerp(0.1, 0.3, L)) dir = this.lastDir;
    const arrival = Math.max(this.t + travel, this.lastArrival + gap);
    const dist = this.spawnD - this.wallR;
    const big = L > 0.35 && this.rng() < lerp(0, 0.18, L);
    this.waves.push({ dir, d: this.spawnD, speed: dist / (arrival - this.t), arrival, big, wob: this.rng() * 6 });
    this.lastArrival = arrival;
    this.lastDir = dir;
    this.spawnTimer = gap * lerp(1.0, 1.7, this.rng());
  }

  spawnWisp() {
    const corner = Math.floor(this.rng() * 4);
    const a = -Math.PI * 3 / 4 + corner * (Math.PI / 2) + (this.rng() - 0.5) * 0.5;
    const d = this.spawnD;
    this.wisps.push({
      a, d,
      x: this.cx + Math.cos(a) * d,
      y: this.cy + Math.sin(a) * d,
      r: this.R * 0.38,
      speed: lerp(this.R * 1.2, this.R * 2.2, this.level),
      ph: this.rng() * 6,
    });
    this.wispTimer = lerp(9, 4.5, this.level) * lerp(0.8, 1.3, this.rng());
  }

  damage() {
    this.hearts--;
    this.combo = 0;
    this.hooks.onCombo(0);
    this.hooks.onHearts(this.hearts, MAX_HEARTS);
    this.shake = 0.5;
    this.hitFlash = 1;
    sfx.hit();
    if (navigator.vibrate) navigator.vibrate([40, 30, 80]);
    if (this.hearts <= 0) this.gameOver();
  }

  gameOver() {
    this.running = false;
    sfx.over();
    this.hooks.onOver({
      score: this.score,
      bestCombo: this.bestCombo,
      blocks: this.blocks,
      perfects: this.perfects,
      zaps: this.zaps,
      time: this.t,
    });
  }

  update(dt) {
    this.t += dt;
    for (let i = 0; i < 4; i++) this.walls[i] = Math.max(0, this.walls[i] - dt);

    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) this.spawnWave();
    this.wispTimer -= dt;
    if (this.wispTimer <= 0) this.spawnWisp();

    for (const w of this.waves) {
      if (w.dead) continue;
      w.d -= w.speed * dt;
      if (w.d <= this.wallR) {
        w.dead = true;
        const [px, py] = this.polar(w.dir, this.wallR);
        if (this.walls[w.dir] > 0) {
          const early = this.t - this.wallRaisedAt[w.dir];
          const perfect = early <= PERFECT_WINDOW;
          this.combo++;
          this.blocks++;
          this.bestCombo = Math.max(this.bestCombo, this.combo);
          const mult = 1 + Math.floor(this.combo / 5);
          let pts = (w.big ? 20 : 10) * mult;
          if (perfect) {
            pts *= 2;
            this.perfects++;
            this.popup(px, py, `PERFECT +${pts}`, "#ffe08a");
            sfx.perfect(this.combo);
          } else {
            this.popup(px, py, `+${pts}`, "#ffffff");
            sfx.block(this.combo);
          }
          const before = this.charge;
          this.charge = Math.min(BEAM_MAX, this.charge + (perfect ? 2 : 1));
          if (before < BEAM_MAX && this.charge === BEAM_MAX) sfx.charged();
          this.addScore(pts);
          this.hooks.onCombo(this.combo);
          this.burst(px, py, perfect ? "#fff1b8" : "#cdefff", perfect ? 22 : 12);
          // A big wave knocks the wall down.
          if (w.big) this.walls[w.dir] = 0;
        } else {
          this.burst(px, py, "#7fc8ff", 20);
          this.damage();
          if (!this.running) return;
        }
      }
    }
    this.waves = this.waves.filter((w) => !w.dead);

    for (const w of this.wisps) {
      if (w.dead) continue;
      w.d -= w.speed * dt;
      w.ph += dt * 4;
      const wob = Math.sin(w.ph) * 0.12;
      w.x = this.cx + Math.cos(w.a + wob) * w.d;
      w.y = this.cy + Math.sin(w.a + wob) * w.d;
      if (w.d <= this.R * 1.15) {
        w.dead = true;
        this.burst(w.x, w.y, "#b47cff", 18);
        this.damage();
        if (!this.running) return;
      }
    }
    this.wisps = this.wisps.filter((w) => !w.dead);

    // Score trickles in over time just for surviving.
    this.survive = (this.survive || 0) + dt;
    if (this.survive >= 1) { this.survive -= 1; this.addScore(1); }
  }

  burst(x, y, color, n) {
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = 60 + Math.random() * 220;
      this.particles.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 60, life: 0.5 + Math.random() * 0.5, max: 1, color, r: 1.5 + Math.random() * 3 });
    }
  }

  popup(x, y, text, color, size = 1) {
    this.popups.push({ x, y, text, color, life: 1, size });
  }

  frame(now) {
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    this.ambientT += dt;
    if (this.running && !this.paused) this.update(dt);
    if (!this.paused) this.updateFx(dt);
    this.render();
    requestAnimationFrame((t) => this.frame(t));
  }

  updateFx(dt) {
    for (const p of this.particles || []) {
      p.life -= dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vy += 400 * dt;
      p.vx *= 0.98;
    }
    if (this.particles) this.particles = this.particles.filter((p) => p.life > 0);
    for (const p of this.popups || []) { p.life -= dt * 0.9; p.y -= 40 * dt; }
    if (this.popups) this.popups = this.popups.filter((p) => p.life > 0);
    this.shake = Math.max(0, (this.shake || 0) - dt);
    this.flash = Math.max(0, (this.flash || 0) - dt * 1.5);
    this.hitFlash = Math.max(0, (this.hitFlash || 0) - dt * 2);
    this.beamT = Math.max(0, (this.beamT || 0) - dt);
    for (const r of this.rain) {
      r.y += dt * 1.4 * r.s;
      r.x -= dt * 0.25 * r.s;
      if (r.y > 1.05) { r.y = -0.05; r.x = Math.random() * 1.2; }
      if (r.x < -0.05) r.x += 1.1;
    }
  }

  // ---------- Rendering ----------

  render() {
    const { ctx, W, H } = this;
    const storm = this.running ? this.level : 0.15;
    ctx.save();
    if (this.shake > 0) {
      const s = this.shake * 14;
      ctx.translate((Math.random() - 0.5) * s, (Math.random() - 0.5) * s);
    }

    // Sea
    const g = ctx.createRadialGradient(this.cx, this.cy, this.R, this.cx, this.cy, Math.hypot(W, H) * 0.7);
    g.addColorStop(0, `rgb(${lerp(28, 18, storm)}, ${lerp(84, 52, storm)}, ${lerp(130, 92, storm)})`);
    g.addColorStop(1, `rgb(${lerp(10, 6, storm)}, ${lerp(28, 14, storm)}, ${lerp(58, 34, storm)})`);
    ctx.fillStyle = g;
    ctx.fillRect(-20, -20, W + 40, H + 40);

    this.drawSwell(storm);
    this.drawLightCone();
    this.drawWaves();
    this.drawWalls();
    this.drawIsland();
    this.drawWisps();
    this.drawParticles();
    this.drawRain(storm);
    this.drawPopups();
    this.drawBeamMeter();

    if (this.beamT > 0) {
      ctx.fillStyle = `rgba(255, 240, 190, ${this.beamT * 0.35})`;
      ctx.fillRect(-20, -20, W + 40, H + 40);
    }
    if (this.hitFlash > 0) {
      const v = ctx.createRadialGradient(this.cx, this.cy, Math.min(W, H) * 0.3, this.cx, this.cy, Math.hypot(W, H) * 0.6);
      v.addColorStop(0, "rgba(255,40,60,0)");
      v.addColorStop(1, `rgba(255,40,60,${this.hitFlash * 0.45})`);
      ctx.fillStyle = v;
      ctx.fillRect(-20, -20, W + 40, H + 40);
    }
    ctx.restore();
  }

  drawSwell(storm) {
    const { ctx } = this;
    ctx.strokeStyle = `rgba(160, 210, 255, ${0.05 + storm * 0.04})`;
    ctx.lineWidth = 2;
    const step = this.R * 1.1;
    const off = (this.ambientT * this.R * 0.25) % step;
    for (let r = this.wallR + off; r < this.spawnD; r += step) {
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }

  drawLightCone() {
    const { ctx } = this;
    const a = this.ambientT * 0.9;
    const len = this.spawnD;
    const charged = this.running && this.charge >= BEAM_MAX;
    const alpha = charged ? 0.2 + Math.sin(this.ambientT * 8) * 0.06 : 0.09;
    ctx.save();
    ctx.translate(this.cx, this.cy - this.R * 0.9);
    ctx.rotate(a);
    const grad = ctx.createLinearGradient(0, 0, len, 0);
    grad.addColorStop(0, `rgba(255, 236, 170, ${alpha * 2})`);
    grad.addColorStop(1, "rgba(255, 236, 170, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(len, -len * 0.16);
    ctx.lineTo(len, len * 0.16);
    ctx.closePath();
    ctx.fill();
    ctx.restore();

    if (this.beamT > 0) {
      ctx.save();
      ctx.translate(this.cx, this.cy - this.R * 0.9);
      for (let i = 0; i < 4; i++) {
        ctx.rotate(Math.PI / 2 + (1 - this.beamT) * 2);
        const gr = ctx.createLinearGradient(0, 0, len, 0);
        gr.addColorStop(0, `rgba(255, 248, 210, ${this.beamT})`);
        gr.addColorStop(1, "rgba(255, 248, 210, 0)");
        ctx.fillStyle = gr;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(len, -len * 0.25);
        ctx.lineTo(len, len * 0.25);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }
  }

  drawWaves() {
    if (!this.waves) return;
    const { ctx } = this;
    const span = 0.62; // half-angle in radians
    for (const w of this.waves) {
      const a = DIR_ANGLE[w.dir];
      const thick = this.R * (w.big ? 0.95 : 0.6);
      const near = clamp(1 - (w.d - this.wallR) / (this.spawnD - this.wallR), 0, 1);
      // Body
      ctx.lineCap = "round";
      ctx.strokeStyle = w.big ? "rgba(70, 150, 230, 0.85)" : "rgba(90, 175, 245, 0.75)";
      ctx.lineWidth = thick;
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, w.d + thick / 2, a - span, a + span);
      ctx.stroke();
      // Foam crest
      ctx.strokeStyle = `rgba(235, 248, 255, ${0.7 + near * 0.3})`;
      ctx.lineWidth = this.R * (w.big ? 0.28 : 0.18);
      ctx.beginPath();
      const segs = 18;
      for (let i = 0; i <= segs; i++) {
        const t = a - span + (i / segs) * span * 2;
        const r = w.d + Math.sin(i * 1.7 + this.ambientT * 6 + w.wob) * this.R * 0.06;
        const x = this.cx + Math.cos(t) * r;
        const y = this.cy + Math.sin(t) * r;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Edge warning chevron while the wave is still off-screen.
      const [ex, ey] = this.polar(w.dir, w.d);
      const off = ex < 0 || ex > this.W || ey < 0 || ey > this.H;
      if (off) {
        const ix = clamp(ex, 24, this.W - 24);
        const iy = clamp(ey, 90, this.H - 24);
        ctx.save();
        ctx.translate(ix, iy);
        ctx.rotate(a + Math.PI);
        ctx.fillStyle = w.big ? "rgba(255, 210, 110, 0.95)" : "rgba(220, 240, 255, 0.85)";
        ctx.beginPath();
        ctx.moveTo(12, 0);
        ctx.lineTo(-8, -10);
        ctx.lineTo(-8, 10);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      }
    }
  }

  drawWalls() {
    const { ctx } = this;
    const span = 0.72;
    for (let i = 0; i < 4; i++) {
      const a = DIR_ANGLE[i];
      const up = this.walls ? this.walls[i] / WALL_TIME : 0;
      // Faint guide ring segment so players know where walls appear.
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(200, 220, 240, 0.12)";
      ctx.lineWidth = this.R * 0.14;
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.wallR, a - span, a + span);
      ctx.stroke();
      if (up <= 0) continue;
      const rise = clamp(up * 3, 0, 1); // quick pop up, slow fade
      ctx.strokeStyle = `rgba(120, 104, 92, ${rise})`;
      ctx.lineWidth = this.R * 0.5 * rise;
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.wallR - this.R * 0.15, a - span, a + span);
      ctx.stroke();
      ctx.strokeStyle = `rgba(214, 196, 170, ${rise})`;
      ctx.lineWidth = this.R * 0.2 * rise;
      ctx.beginPath();
      ctx.arc(this.cx, this.cy, this.wallR - this.R * 0.05, a - span, a + span);
      ctx.stroke();
    }
  }

  drawIsland() {
    const { ctx, cx, cy, R } = this;
    // Shallow water ring
    ctx.fillStyle = "rgba(120, 210, 220, 0.35)";
    ctx.beginPath(); ctx.arc(cx, cy, R * 1.3, 0, Math.PI * 2); ctx.fill();
    // Sand
    ctx.fillStyle = "#e8d29a";
    ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
    // Grass
    ctx.fillStyle = "#5f9e5a";
    ctx.beginPath(); ctx.arc(cx - R * 0.08, cy - R * 0.08, R * 0.72, 0, Math.PI * 2); ctx.fill();

    // Lighthouse
    const bw = R * 0.42, tw = R * 0.28, h = R * 1.3;
    const base = cy + R * 0.25;
    const top = base - h;
    ctx.fillStyle = "#f4f1ea";
    ctx.beginPath();
    ctx.moveTo(cx - bw / 2, base);
    ctx.lineTo(cx + bw / 2, base);
    ctx.lineTo(cx + tw / 2, top);
    ctx.lineTo(cx - tw / 2, top);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#d9463b";
    for (let i = 0; i < 2; i++) {
      const y0 = base - h * (0.18 + i * 0.36);
      const y1 = y0 - h * 0.17;
      const w0 = lerp(bw, tw, (base - y0) / h), w1 = lerp(bw, tw, (base - y1) / h);
      ctx.beginPath();
      ctx.moveTo(cx - w0 / 2, y0); ctx.lineTo(cx + w0 / 2, y0);
      ctx.lineTo(cx + w1 / 2, y1); ctx.lineTo(cx - w1 / 2, y1);
      ctx.closePath(); ctx.fill();
    }
    // Lamp room
    const charged = this.running && this.charge >= BEAM_MAX;
    const pulse = charged ? 0.6 + Math.sin(this.ambientT * 8) * 0.4 : 0.5;
    const glow = ctx.createRadialGradient(cx, top - R * 0.18, 0, cx, top - R * 0.18, R * (charged ? 1.4 : 0.8));
    glow.addColorStop(0, `rgba(255, 230, 140, ${0.8 * pulse + 0.2})`);
    glow.addColorStop(1, "rgba(255, 230, 140, 0)");
    ctx.fillStyle = glow;
    ctx.beginPath(); ctx.arc(cx, top - R * 0.18, R * 1.4, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = "#ffe48a";
    ctx.fillRect(cx - tw * 0.45, top - R * 0.3, tw * 0.9, R * 0.26);
    ctx.fillStyle = "#33302c";
    ctx.beginPath();
    ctx.moveTo(cx - tw * 0.65, top - R * 0.3);
    ctx.lineTo(cx + tw * 0.65, top - R * 0.3);
    ctx.lineTo(cx, top - R * 0.55);
    ctx.closePath(); ctx.fill();

    if (charged) {
      ctx.fillStyle = "rgba(255, 240, 190, 0.95)";
      ctx.font = `700 ${Math.round(R * 0.32)}px system-ui, sans-serif`;
      ctx.textAlign = "center";
      ctx.fillText("TAP!", cx, cy + R * 1.75);
    }
  }

  drawWisps() {
    if (!this.wisps) return;
    const { ctx } = this;
    for (const w of this.wisps) {
      const g = ctx.createRadialGradient(w.x, w.y, 0, w.x, w.y, w.r * 2.2);
      g.addColorStop(0, "rgba(230, 200, 255, 0.95)");
      g.addColorStop(0.4, "rgba(160, 100, 240, 0.7)");
      g.addColorStop(1, "rgba(120, 60, 200, 0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(w.x, w.y, w.r * 2.2, 0, Math.PI * 2); ctx.fill();
      // Eyes
      ctx.fillStyle = "#1c0b33";
      const e = w.r * 0.28;
      ctx.beginPath(); ctx.arc(w.x - e * 1.3, w.y - e * 0.3, e * 0.55, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(w.x + e * 1.3, w.y - e * 0.3, e * 0.55, 0, Math.PI * 2); ctx.fill();
    }
  }

  drawParticles() {
    if (!this.particles) return;
    const { ctx } = this;
    for (const p of this.particles) {
      ctx.globalAlpha = clamp(p.life, 0, 1);
      ctx.fillStyle = p.color;
      ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  drawRain(storm) {
    const { ctx, W, H } = this;
    ctx.strokeStyle = `rgba(200, 225, 255, ${0.12 + storm * 0.2})`;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const n = Math.floor(this.rain.length * (0.35 + storm * 0.65));
    for (let i = 0; i < n; i++) {
      const r = this.rain[i];
      const x = r.x * W, y = r.y * H;
      ctx.moveTo(x, y);
      ctx.lineTo(x - 4 * r.s, y + 14 * r.s);
    }
    ctx.stroke();
  }

  drawPopups() {
    if (!this.popups) return;
    const { ctx } = this;
    ctx.textAlign = "center";
    for (const p of this.popups) {
      ctx.globalAlpha = clamp(p.life * 1.5, 0, 1);
      ctx.font = `800 ${Math.round(16 * p.size + this.R * 0.12)}px system-ui, sans-serif`;
      ctx.fillStyle = "rgba(0,0,0,0.4)";
      ctx.fillText(p.text, p.x + 1, p.y + 2);
      ctx.fillStyle = p.color;
      ctx.fillText(p.text, p.x, p.y);
    }
    ctx.globalAlpha = 1;
  }

  drawBeamMeter() {
    if (!this.running) return;
    const { ctx, cx } = this;
    const y = this.H - Math.max(28, this.H * 0.05);
    const segW = 15, gap = 4;
    const total = BEAM_MAX * segW + (BEAM_MAX - 1) * gap;
    let x = cx - total / 2;
    for (let i = 0; i < BEAM_MAX; i++) {
      ctx.fillStyle = i < this.charge ? "#ffd36b" : "rgba(255,255,255,0.15)";
      ctx.fillRect(x, y, segW, 8);
      x += segW + gap;
    }
    ctx.fillStyle = "rgba(255,255,255,0.6)";
    ctx.font = "600 12px system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.fillText("BEAM", cx, y - 6);
  }
}
