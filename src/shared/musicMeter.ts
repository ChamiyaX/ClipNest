/** Tells music from speech and noise. Music holds notes and keeps a beat, speech glides and pauses. Works on mono sound at METER_RATE. */
export const METER_RATE = 11025;
const N = 1024, HOP = 512, FPS = METER_RATE / HOP, LOW = 10, HIGH = 380, SPAN = 8, BLOCK = Math.round(FPS * 2), WIDE = Math.round(FPS * 6);
const cos = new Float64Array(N / 2), sin = new Float64Array(N / 2), win = new Float64Array(N), rev = new Uint16Array(N);
for (let i = 0; i < N / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / N); sin[i] = Math.sin((2 * Math.PI * i) / N); }
for (let i = 0; i < N; i++) { win[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N); let r = 0; for (let b = 0; b < 10; b++) if (i & (1 << b)) r |= 1 << (9 - b); rev[i] = r; }
function fft(re: Float64Array, im: Float64Array) {
  for (let size = 2; size <= N; size *= 2) for (let i = 0, half = size / 2, step = N / size; i < N; i += size) for (let j = 0; j < half; j++) {
    const a = i + j, b = a + half, c = cos[j * step], s = sin[j * step], x = re[b] * c + im[b] * s, y = im[b] * c - re[b] * s; re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
  }
}
export class MusicMeter {
  private rest = new Float32Array(N); private have = 0; private re = new Float64Array(N); private im = new Float64Array(N); private db = new Float64Array(N / 2); private last = new Float64Array(N / 2);
  /** Peaks of the last frames, which bins held a note in each block, and the strength of each onset. */
  private peaks: Uint8Array[] = []; private held: Float32Array[] = []; private onset: number[] = []; private loud: number[] = [];
  push(x: Float32Array) { for (let i = 0; i < x.length;) { const n = Math.min(N - this.have, x.length - i); this.rest.set(x.subarray(i, i + n), this.have); this.have += n; i += n; if (this.have === N) { this.frame(); this.rest.copyWithin(0, HOP); this.have = N - HOP; } } }
  private frame() {
    const { re, im, db, last } = this; let e = 0; for (let i = 0; i < N; i++) { const v = this.rest[i]; e += v * v; re[rev[i]] = v * win[i]; im[i] = 0; } fft(re, im); e = Math.sqrt(e / N);
    let flux = 0; for (let k = 1; k < N / 2; k++) { db[k] = 10 * Math.log10(re[k] * re[k] + im[k] * im[k] + 1e-7); const d = db[k] - last[k]; if (d > 0) flux += Math.min(d, 20); last[k] = db[k]; }
    const p = new Uint8Array(N / 2); if (e > 0.0015) { let sum = 0; for (let k = LOW - SPAN; k <= LOW + SPAN; k++) sum += db[k]; for (let k = LOW; k < HIGH; k++) { if (db[k] > sum / (2 * SPAN + 1) + 5 && db[k] >= db[k - 1] && db[k] >= db[k + 1]) p[k] = 1; sum += db[k + SPAN + 1] - db[k - SPAN]; } }
    this.peaks.push(p); this.onset.push(e > 0.0015 ? flux / (N / 2) : 0); this.loud.push(e);
    if (this.peaks.length === BLOCK) { const h = new Float32Array(N / 2); for (const q of this.peaks) for (let k = LOW; k < HIGH; k++) if (q[k] || q[k - 1] || q[k + 1]) h[k] += 1 / BLOCK; this.held.push(h); this.peaks = []; }
  }
  /** Music strength from 0 to 1 for every second. */
  finish(seconds: number): number[] {
    const tone = this.held.map((h, b) => {
      // A hum or an engine holds the same note all the time. Only notes that come and go count.
      const from = Math.max(0, b - 8), to = Math.min(this.held.length, b + 9), v: number[] = [];
      for (let k = LOW; k < HIGH; k++) { if (h[k] < 0.4 || h[k] < h[k - 1] || h[k] < h[k + 1]) continue; let m = 0; for (let j = from; j < to; j++) m += this.held[j][k]; if (m / (to - from) < 0.85) v.push(h[k]); }
      v.sort((x, y) => y - x); let s = 0; for (let i = 0; i < 8; i++) s += v[i] ?? 0; return s / 8;
    });
    const beat = (f: number) => {
      const a = Math.max(0, f - (WIDE >> 1)), x = this.onset.slice(a, a + WIDE); if (x.length < WIDE) return 0; const mean = x.reduce((p, q) => p + q, 0) / x.length; for (let i = 0; i < x.length; i++) x[i] -= mean;
      let z = 1e-9; for (const q of x) z += q * q;
      if (Math.sqrt(z / x.length) < 0.6) return 0; // Nothing starts or stops here, such as a steady fan. Music measures 1.7 or more.
      let top = 0; for (let lag = Math.round(FPS * 0.3); lag <= FPS * 1.05; lag++) { let s = 0; for (let i = lag; i < x.length; i++) s += x[i] * x[i - lag]; top = Math.max(top, (s / z) * (x.length / (x.length - lag))); } return Math.min(1, top);
    };
    const heard = this.loud.filter((v) => v > 0.003).sort((x, y) => x - y), floor = Math.max(0.003, (heard[heard.length >> 1] ?? 0) * 0.15), part = (v: number, lo: number, hi: number) => Math.max(0, Math.min(1, (v - lo) / (hi - lo)));
    return Array.from({ length: Math.ceil(seconds) }, (_, t) => {
      const f = Math.round((t + 0.5) * FPS), a = this.loud.slice(Math.max(0, f - (WIDE >> 1)), f + (WIDE >> 1)); if (!a.length || a.reduce((p, q) => p + q, 0) / a.length < floor) return 0;
      return Math.min(1, 0.4 * part(tone[Math.floor(f / BLOCK)] ?? 0, 0.6, 0.85) + 0.65 * part(beat(f), 0.25, 0.6));
    });
  }
}
