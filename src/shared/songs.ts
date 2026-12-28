import type { Clip, Span } from './types'; import { outDuration } from './fx'; import { cutAt, newId, STRAY } from './split'; import { type Rate, fromFrame, snap } from './time';
export type Sense = 'low' | 'normal' | 'high';
export interface SongRules { min: number; max: number; sense: Sense }
const LIMIT: Record<Sense, number> = { low: 0.65, normal: 0.5, high: 0.3 };
/** Stretches of music in `score` (one value a second). Longer and shorter ones are counted, so nothing disappears silently. */
export function findSongs(score: number[], r: SongRules, duration: number): { songs: Span[]; longer: number; shorter: number } {
  const n = score.length, sum = [0]; for (const v of score) sum.push(sum[sum.length - 1] + v);
  const on = score.map((_, i) => { const a = Math.max(0, i - 4), b = Math.min(n, i + 5); return (sum[b] - sum[a]) / (b - a) >= LIMIT[r.sense]; }), runs: Span[] = [];
  for (let i = 0; i < n; i++) if (on[i]) { const p = runs[runs.length - 1]; if (p && i - p.end <= 8) p.end = i + 1; else runs.push({ start: i, end: i + 1 }); }
  const all = runs.map((x) => ({ start: x.start, end: Math.min(duration, x.end) })).filter((x) => x.end - x.start >= 15), len = (x: Span) => x.end - x.start;
  // The edges are a few seconds uncertain, so the limits are too.
  return { songs: all.filter((x) => len(x) >= r.min - 4 && len(x) <= r.max + 4), longer: all.filter((x) => len(x) > r.max + 4).length, shorter: all.filter((x) => len(x) < r.min - 4).length };
}
/** Seconds of `s` that the clips still use. */
export function usedIn(clips: Clip[], s: Span): number { const x = clips.map((c) => ({ start: Math.max(c.start, s.start), end: Math.min(c.end, s.end) })).filter((c) => c.end > c.start).sort((a, b) => a.start - b.start); let sum = 0, to = -1; for (const c of x) { const a = Math.max(c.start, to); if (c.end > a) { sum += c.end - a; to = c.end; } } return sum; }
/** Takes these parts of the source out of every clip. A clip that continues on both sides becomes two. */
export function removeSpans(clips: Clip[], spans: Span[], r: Rate): Clip[] {
  const f = fromFrame(1, r); let out = clips, made = 0;
  for (const s of spans) { const a = snap(s.start, r), b = snap(s.end, r);
    out = out.flatMap((c) => {
      if (c.end <= a + f / 2 || c.start >= b - f / 2) return [c];
      let bits = [c]; for (const t of [a, b]) bits = cutAt(bits, t, r).clips ?? bits;
      const keep = bits.filter((x) => { const mid = (x.start + x.end) / 2; return (mid < a || mid > b) && (x.fx.freeze > 0 || outDuration(x) >= STRAY); });
      return keep.map((x, i) => (i ? { ...x, id: x.id === c.id ? newId() : x.id, name: `${c.name} part ${++made + 1}`.slice(0, 300) } : x));
    });
  }
  return out;
}
/** Joins touching spans and puts them in order. */
export function joinSpans(s: Span[]): Span[] { const out: Span[] = []; for (const x of [...s].sort((a, b) => a.start - b.start)) { const p = out[out.length - 1]; if (p && x.start <= p.end + 0.05) p.end = Math.max(p.end, x.end); else out.push({ ...x }); } return out; }
/** What is left of the source without `skip`. */
export function keptSpans(duration: number, skip: Span[] = []): Span[] { const out: Span[] = []; let at = 0; for (const x of joinSpans(skip)) { if (x.start - at >= STRAY) out.push({ start: at, end: x.start }); at = Math.max(at, x.end); } if (duration - at >= STRAY) out.push({ start: at, end: duration }); return out; }
