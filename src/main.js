import { Game } from "./game.js";
import { unlockAudio, isMuted, setMuted } from "./audio.js";
import { todayKey, seedFromKey } from "./rng.js";

const $ = (id) => document.getElementById(id);
const canvas = $("game");

const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } },
};

let mode = "endless";
let lastResult = null;

const game = new Game(canvas, {
  onScore: (s) => { $("score").textContent = s; },
  onHearts: (h, max) => { $("hearts").textContent = "❤️".repeat(Math.max(0, h)) + "🖤".repeat(max - Math.max(0, h)); },
  onCombo: (c) => { $("combo").textContent = c >= 3 ? `${c}× combo` : ""; },
  onOver: (r) => setTimeout(() => showOver(r), 700),
});

function refreshMenu() {
  const key = todayKey();
  $("dailyDate").textContent = key.slice(5).replace("-", "/");
  $("bestScore").textContent = store.get("tk.best", 0);
  const d = store.get("tk.daily", {});
  $("bestDaily").textContent = d.key === key ? d.score : "–";
  $("muteBtn").textContent = `Sound: ${isMuted() ? "off" : "on"}`;
}

function show(id) {
  for (const o of ["menu", "pause", "over"]) $(o).classList.toggle("hidden", o !== id);
  $("hud").classList.toggle("hidden", id !== null);
}

function startGame(m) {
  unlockAudio();
  mode = m;
  show(null);
  $("hud").classList.remove("hidden");
  game.start(m === "daily" ? seedFromKey(todayKey()) : undefined);
}

function showOver(r) {
  lastResult = r;
  const best = store.get("tk.best", 0);
  let isBest = false;
  if (r.score > best) { store.set("tk.best", r.score); isBest = true; }
  if (mode === "daily") {
    const key = todayKey();
    const d = store.get("tk.daily", {});
    if (d.key !== key || r.score > d.score) store.set("tk.daily", { key, score: r.score });
  }
  $("finalScore").textContent = r.score;
  $("newBest").classList.toggle("hidden", !isBest);
  const mins = Math.floor(r.time / 60), secs = Math.floor(r.time % 60);
  $("stats").innerHTML =
    `${mode === "daily" ? `Daily Storm ${todayKey()}<br>` : ""}` +
    `Survived ${mins}:${String(secs).padStart(2, "0")} · Blocks ${r.blocks} · Perfect ${r.perfects}<br>` +
    `Best combo ${r.bestCombo} · Wisps zapped ${r.zaps}`;
  show("over");
  $("hud").classList.add("hidden");
}

function toast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.remove("hidden");
  clearTimeout(toast.h);
  toast.h = setTimeout(() => t.classList.add("hidden"), 1800);
}

async function share() {
  if (!lastResult) return;
  const label = mode === "daily" ? `Daily Storm ${todayKey()}` : "Endless";
  const text = `🌊 Tide Keeper (${label}): ${lastResult.score} pts, ${lastResult.perfects} perfect blocks, best combo ${lastResult.bestCombo} 🌊`;
  const url = location.href.split("#")[0].split("?")[0];
  try {
    if (navigator.share) { await navigator.share({ title: "Tide Keeper", text, url }); return; }
    await navigator.clipboard.writeText(`${text}\n${url}`);
    toast("Copied to clipboard");
  } catch { /* user cancelled */ }
}

function pause() {
  if (!game.running || game.paused) return;
  game.paused = true;
  show("pause");
}
function resume() {
  game.paused = false;
  show(null);
  $("hud").classList.remove("hidden");
}

// ---------- Input ----------
// A swipe raises the wall on the side you swipe toward.
// A short tap zaps a wisp / fires the beam, or else raises the wall on the tapped side.
const SWIPE_PX = 22;
let ptr = null;

function dirFromVector(dx, dy) {
  if (Math.abs(dx) > Math.abs(dy)) return dx > 0 ? 1 : 3;
  return dy > 0 ? 2 : 0;
}

canvas.addEventListener("pointerdown", (e) => {
  unlockAudio();
  ptr = { id: e.pointerId, x: e.clientX, y: e.clientY, used: false };
});
canvas.addEventListener("pointermove", (e) => {
  if (!ptr || ptr.id !== e.pointerId || ptr.used) return;
  const dx = e.clientX - ptr.x, dy = e.clientY - ptr.y;
  if (Math.hypot(dx, dy) >= SWIPE_PX) {
    ptr.used = true; // trigger immediately on swipe, don't wait for release
    game.raiseWall(dirFromVector(dx, dy));
  }
});
canvas.addEventListener("pointerup", (e) => {
  if (!ptr || ptr.id !== e.pointerId) return;
  const p = ptr;
  ptr = null;
  if (p.used) return;
  if (game.tap(e.clientX, e.clientY)) return;
  game.raiseWall(dirFromVector(e.clientX - game.cx, e.clientY - game.cy));
});
canvas.addEventListener("pointercancel", () => { ptr = null; });
canvas.addEventListener("contextmenu", (e) => e.preventDefault());

const KEYS = { ArrowUp: 0, KeyW: 0, ArrowRight: 1, KeyD: 1, ArrowDown: 2, KeyS: 2, ArrowLeft: 3, KeyA: 3 };
window.addEventListener("keydown", (e) => {
  if (e.code in KEYS) { e.preventDefault(); game.raiseWall(KEYS[e.code]); return; }
  if (e.code === "Space") { e.preventDefault(); game.fireBeam(); return; }
  if (e.code === "Escape" || e.code === "KeyP") { game.paused ? resume() : pause(); }
});

document.addEventListener("visibilitychange", () => { if (document.hidden) pause(); });

// ---------- Buttons ----------
$("playBtn").onclick = () => startGame("endless");
$("dailyBtn").onclick = () => startGame("daily");
$("retryBtn").onclick = () => startGame(mode);
$("menuBtn").onclick = () => { refreshMenu(); show("menu"); $("hud").classList.add("hidden"); };
$("shareBtn").onclick = share;
$("pauseBtn").onclick = pause;
$("resumeBtn").onclick = resume;
$("quitBtn").onclick = () => { game.running = false; game.paused = false; refreshMenu(); show("menu"); $("hud").classList.add("hidden"); };
$("muteBtn").onclick = () => { setMuted(!isMuted()); refreshMenu(); };

if (new URLSearchParams(location.search).has("debug")) window.__game = game;

refreshMenu();
show("menu");
$("hud").classList.add("hidden");

// Offline support / installable app.
if ("serviceWorker" in navigator && location.protocol === "https:") {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
