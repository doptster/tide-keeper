// Tiny synthesized sound effects: no audio files to download.
let ctx = null;
let master = null;
let muted = false;
try { muted = localStorage.getItem("tk.muted") === "1"; } catch { /* storage blocked */ }

export function isMuted() { return muted; }
export function setMuted(m) {
  muted = m;
  try { localStorage.setItem("tk.muted", m ? "1" : "0"); } catch { /* storage blocked */ }
  if (master) master.gain.value = m ? 0 : 0.5;
}

export function unlockAudio() {
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.5;
    master.connect(ctx.destination);
  }
  if (ctx.state === "suspended") ctx.resume();
}

function tone(freq, dur, type = "sine", vol = 0.3, slideTo = null) {
  if (!ctx || muted) return;
  const t = ctx.currentTime;
  const o = ctx.createOscillator();
  const g = ctx.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(vol, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g).connect(master);
  o.start(t);
  o.stop(t + dur + 0.02);
}

function noise(dur, vol = 0.3, freq = 800) {
  if (!ctx || muted) return;
  const t = ctx.currentTime;
  const len = Math.floor(ctx.sampleRate * dur);
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const f = ctx.createBiquadFilter();
  f.type = "lowpass";
  f.frequency.value = freq;
  const g = ctx.createGain();
  g.gain.value = vol;
  src.connect(f).connect(g).connect(master);
  src.start(t);
}

export const sfx = {
  wall: () => tone(180, 0.08, "triangle", 0.15),
  block: (combo) => { noise(0.18, 0.35, 900); tone(330 + Math.min(combo, 12) * 30, 0.12, "sine", 0.18); },
  perfect: (combo) => { noise(0.15, 0.3, 1400); tone(660 + Math.min(combo, 12) * 40, 0.25, "sine", 0.22); tone(990 + Math.min(combo, 12) * 40, 0.25, "sine", 0.12); },
  hit: () => { noise(0.45, 0.6, 400); tone(110, 0.4, "sawtooth", 0.18, 50); },
  zap: () => tone(1200, 0.12, "square", 0.08, 300),
  charged: () => { tone(520, 0.15, "sine", 0.15); setTimeout(() => tone(780, 0.2, "sine", 0.15), 110); },
  beam: () => { tone(200, 0.9, "sawtooth", 0.12, 1600); noise(0.9, 0.2, 2500); },
  over: () => tone(300, 1.0, "triangle", 0.2, 60),
};
