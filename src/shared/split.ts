import type { Clip, Span, SplitSettings } from './types'; import { keptSpans } from './songs';
import { defaultFx, outDuration } from './fx';
import { freshMedia, mergeMedia, splitMedia, withRange } from './media';
import { type Rate, snap, fromFrame, toFrame } from './time';

/** A leftover too short to be a clip of its own (under half a second) stays attached to the last clip. Nothing is dropped. */
export const STRAY = 0.5;
export const newId = () => crypto.randomUUID();
export const makeClip = (start: number, end: number, n: number): Clip => ({
  id: newId(), start, end, name: `Clip ${n}`, partNumber: n, labelOverride: null, showLabel: true, overrides: {}, allowOverlap: false, fx: defaultFx(), transition: null, media: [],
});
export const intervalSeconds = (s: SplitSettings) => s.value * (s.unit === 'minutes' ? 60 : 1);

export function validateSplit(s: SplitSettings, duration: number, r: Rate): string | null {
  const iv = intervalSeconds(s);
  if (!Number.isFinite(iv) || iv <= 0) return 'Enter a duration greater than zero.';
  if (iv < Math.max(0.5, 2 / (r.fpsNum / r.fpsDen))) return 'Clips must be at least half a second long.';
  if (duration / iv > 5000) return 'That would create more than 5000 clips. Choose a longer duration.';
  if (s.mergeShort && (!Number.isFinite(s.minLast) || s.minLast < 0)) return 'The minimum last clip length must be zero or more.';
  return null;
}
/** Boundaries including 0 and the source end. Every boundary is computed from its index, so there is no drift. */
export function autoBoundaries(duration: number, s: SplitSettings, r: Rate): number[] {
  const iv = intervalSeconds(s); const b = [0];
  for (let i = 1; i * iv < duration - STRAY; i++) { const t = snap(i * iv, r); if (t > b[b.length - 1]) b.push(t); }
  const tail = duration - b[b.length - 1];
  if (b.length > 1 && s.mergeShort && tail < s.minLast) b.pop();
  b.push(duration);
  return b;
}
/** Every new clip as a stretch of the source. Each kept part is split by itself, so no clip runs across a deleted song. */
export function autoSpans(duration: number, s: SplitSettings, r: Rate): Span[] {
  const whole = (b: number[], at = 0) => b.slice(1).map((e, i) => ({ start: at + b[i], end: at + e })); if (!s.skip?.length) return whole(autoBoundaries(duration, s, r));
  return keptSpans(duration, s.skip).flatMap((k) => { const a = k.start ? snap(k.start, r) : 0, e = k.end >= duration ? duration : snap(k.end, r); return whole(autoBoundaries(e - a, s, r), a).map((x) => ({ start: x.start === a ? a : snap(x.start, r), end: Math.abs(x.end - e) < 1e-6 ? e : snap(x.end, r) })); });
}
export function autoSplit(duration: number, s: SplitSettings, r: Rate, firstNumber = 1): Clip[] {
  return autoSpans(duration, s, r).map((x, i) => ({ ...makeClip(x.start, x.end, firstNumber + i), name: `Clip ${i + 1}` }));
}
const near = (a: number, b: number, r: Rate) => Math.abs(a - b) < 0.5 * fromFrame(1, r);

export type Edit = { clips: Clip[]; error?: undefined } | { clips?: undefined; error: string };

/** Cut at `t`. Cuts the preferred clip if it contains t, otherwise the first that does. */
export function cutAt(clips: Clip[], time: number, r: Rate, preferId?: string | null): Edit {
  const t = snap(time, r), f = fromFrame(1, r);
  const inside = (c: Clip) => t >= c.start + f * 0.99 && t <= c.end - f * 0.99;
  const target = clips.find((c) => c.id === preferId && inside(c)) ?? clips.find(inside);
  if (!target) return { error: 'There is already a cut here, or no clip covers this time.' };
  const i = clips.indexOf(target), rev = target.fx.reverse;
  // A reversed clip plays its later footage first.
  const b: Clip = { ...structuredClone(target), id: newId(), ...(rev ? { end: t } : { start: t }), name: `Clip ${clips.length + 1}`, labelOverride: null, fx: { ...structuredClone(target.fx), videoIn: 0, audioIn: 0 } };
  // The fades stay at the outer ends, not at the new cut.
  const a: Clip = { ...target, ...(rev ? { start: t } : { end: t }), transition: null, fx: { ...target.fx, videoOut: 0, audioOut: 0 } }; [a.media, , b.media] = splitMedia(target.media, outDuration(a), outDuration(b));
  return { clips: [...clips.slice(0, i), a, b, ...clips.slice(i + 1)] };
}
export interface CutPoint { time: number; leftId: string; rightId: string }
/** Cut points are the boundaries shared by two clips. */
export function cutPoints(clips: Clip[], r: Rate): CutPoint[] {
  const s = clips.filter((c) => !c.allowOverlap).sort((a, b) => a.start - b.start); const out: CutPoint[] = [];
  for (let i = 1; i < s.length; i++) if (near(s[i - 1].end, s[i].start, r)) out.push({ time: s[i].start, leftId: s[i - 1].id, rightId: s[i].id });
  return out;
}
export function moveCut(clips: Clip[], p: CutPoint, time: number, r: Rate): Edit {
  const L = clips.find((c) => c.id === p.leftId), R = clips.find((c) => c.id === p.rightId);
  if (!L || !R) return { error: 'This cut no longer exists.' };
  const f = fromFrame(1, r); const t = snap(Math.min(Math.max(time, L.start + f), R.end - f), r);
  return { clips: clips.map((c) => (c.id === L.id ? withRange(c, { end: t }) : c.id === R.id ? withRange(c, { start: t }) : c)) };
}
/** Removing a cut joins the two clips; the left clip keeps its identity and design. */
export function removeCut(clips: Clip[], p: CutPoint): Edit {
  const R = clips.find((c) => c.id === p.rightId); if (!R) return { error: 'This cut no longer exists.' };
  const media = (c: Clip) => (c.fx.reverse ? mergeMedia(R.media, c.media, outDuration({ ...R, fx: c.fx })) : mergeMedia(c.media, R.media, outDuration(c)));
  return { clips: clips.filter((c) => c.id !== p.rightId).map((c) => (c.id === p.leftId ? { ...c, end: R.end, media: media(c), transition: R.transition, fx: { ...c.fx, videoOut: R.fx.videoOut, audioOut: R.fx.audioOut } } : c)) };
}
/** Numeric start/end edit. A neighbour touching the edited edge moves with it; any other overlap is refused. */
export function setRange(clips: Clip[], id: string, start: number, end: number, duration: number, r: Rate): Edit {
  const c = clips.find((x) => x.id === id); if (!c) return { error: 'Clip not found.' };
  if (!Number.isFinite(start) || !Number.isFinite(end)) return { error: 'Enter a valid time, for example 00:01:30.' };
  if (start < 0) return { error: 'Start cannot be before the beginning of the video.' };
  if (end > duration + 0.001) return { error: 'End is past the end of the video.' };
  const s = near(start, c.start, r) ? c.start : snap(start, r);
  const e = near(end, c.end, r) ? c.end : end >= duration - fromFrame(1, r) / 2 ? duration : snap(end, r);
  if (toFrame(e, r) - toFrame(s, r) < 1) return { error: 'End must be after start.' };
  let out = clips.map((x) => (x.id === id ? withRange(x, { start: s, end: e }) : x));
  if (c.allowOverlap) return { clips: out };
  for (const p of cutPoints(clips, r)) {
    if (p.leftId === id && e !== c.end) out = out.map((x) => (x.id === p.rightId ? withRange(x, { start: e }) : x));
    if (p.rightId === id && s !== c.start) out = out.map((x) => (x.id === p.leftId ? withRange(x, { end: s }) : x));
  }
  const f = fromFrame(1, r);
  if (out.some((x) => x.end - x.start < f * 0.9)) return { error: 'That would leave a neighbouring clip with no length.' };
  const hit = out.find((x) => x.id !== id && !x.allowOverlap && x.start < e - f / 2 && x.end > s + f / 2);
  if (hit) return { error: `That overlaps "${hit.name}". Duplicate the clip if you want overlapping footage.` };
  return { clips: out };
}
export function duplicateClip(clips: Clip[], id: string, nextNumber: number): Clip[] {
  const i = clips.findIndex((c) => c.id === id); if (i < 0) return clips;
  const d: Clip = { ...freshMedia(structuredClone(clips[i]), newId), id: newId(), name: `${clips[i].name} copy`, partNumber: nextNumber, allowOverlap: true };
  return [...clips.slice(0, i + 1), d, ...clips.slice(i + 1)];
}
/** Move a set of clips so they sit before `beforeId` (or at the end when null). */
export function reorder(clips: Clip[], ids: Set<string>, beforeId: string | null): Clip[] {
  if (beforeId && ids.has(beforeId)) return clips;
  const moving = clips.filter((c) => ids.has(c.id)), rest = clips.filter((c) => !ids.has(c.id));
  const at = beforeId ? rest.findIndex((c) => c.id === beforeId) : rest.length;
  return [...rest.slice(0, at), ...moving, ...rest.slice(at)];
}
