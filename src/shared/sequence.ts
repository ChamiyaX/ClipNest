import type { Clip, Marker, TransitionKind } from './types';
import { outDuration } from './fx';
import { newId, type Edit } from './split';
import { freshMedia, mergeMedia, splitMedia, withRange } from './media';
import { type Rate, fromFrame, snap } from './time';

export const TRANSITIONS: [TransitionKind, string][] = [['fade', 'Dissolve'], ['fadeblack', 'Through black'], ['fadewhite', 'Through white'], ['wipeleft', 'Wipe'], ['slideleft', 'Slide left'], ['slideup', 'Slide up'], ['circleopen', 'Circle']];
/** Overlap between clips of these lengths. Two transitions can never meet inside one clip. Works in seconds or frames. */
export const overlap = (want: number, a: number, b: number) => Math.min(want, 0.45 * Math.min(a, b));
/** A clip on the finished timeline. `lead` is how long it overlaps the clip before it. */
export interface SeqItem { clip: Clip; index: number; start: number; dur: number; lead: number; kind: TransitionKind | null }
export interface Sequence { items: SeqItem[]; total: number }
export function sequence(clips: Clip[]): Sequence {
  const items: SeqItem[] = []; let end = 0;
  clips.forEach((clip, index) => {
    const dur = outDuration(clip), p = items[index - 1], t = p?.clip.transition, lead = t ? overlap(t.dur, p.dur, dur) : 0;
    items.push({ clip, index, start: end - lead, dur, lead, kind: t?.kind ?? null }); end += dur - lead;
  });
  return { items, total: end };
}
/** The clip that owns this moment. During a transition that is the incoming one. */
export function itemAt(s: Sequence, t: number): SeqItem | null {
  let a = 0, b = s.items.length - 1; if (b < 0) return null;
  while (a < b) { const m = (a + b + 1) >> 1; if (s.items[m].start <= t + 1e-6) a = m; else b = m - 1; }
  return s.items[a];
}
/** Source time shown `t` seconds into a clip. */
export const sourceTime = (c: Clip, t: number) => (c.fx.freeze ? c.start : c.fx.reverse ? c.end - t * c.fx.speed : c.start + t * c.fx.speed);
/** Seconds into the finished clip. A frozen clip has no source time of its own, so its position is `hold`. */
export const clipTime = (c: Clip, time: number, hold = 0) => Math.max(0, c.fx.freeze ? hold : (c.fx.reverse ? c.end - time : time - c.start) / c.fx.speed);

const find = (clips: Clip[], id: string) => clips.findIndex((c) => c.id === id);
/** Moves one edge without moving any neighbour. It stops at footage another clip already uses. */
export function trimEdge(clips: Clip[], id: string, side: 'start' | 'end', time: number, duration: number, r: Rate): Edit {
  const c = clips[find(clips, id)]; if (!c) return { error: 'Clip not found.' };
  if (c.fx.freeze) return { error: 'Drag the right edge of a freeze frame to change how long it lasts.' };
  const f = fromFrame(1, r), others = c.allowOverlap ? [] : clips.filter((x) => x.id !== id && !x.allowOverlap);
  const lo = Math.max(0, ...others.filter((x) => x.end <= c.start + f / 2).map((x) => x.end)), hi = Math.min(duration, ...others.filter((x) => x.start >= c.end - f / 2).map((x) => x.start));
  const v = side === 'start' ? Math.max(lo, Math.min(snap(time, r), c.end - f)) : Math.min(hi, Math.max(snap(time, r), c.start + f));
  return { clips: clips.map((x) => (x.id === id ? withRange(x, { [side]: v }) : x)) };
}
/** Adds a still picture of the frame at `time`, splitting the clip around it. */
export function freezeAt(clips: Clip[], id: string, time: number, seconds: number, r: Rate, duration: number): Edit {
  const i = find(clips, id), c = clips[i]; if (!c) return { error: 'Choose a clip first.' };
  if (c.fx.freeze) return { error: 'This is already a freeze frame.' };
  const f = fromFrame(1, r), t = Math.max(c.start, Math.min(snap(time, r), c.end - f)), at = Math.max(0, Math.min(t, duration - f));
  const still: Clip = { ...structuredClone(c), id: newId(), start: at, end: at + f, name: `${c.name} still`, labelOverride: null, allowOverlap: true, transition: null, media: [], fx: { ...structuredClone(c.fx), freeze: seconds, reverse: false, speed: 1, audioIn: 0, audioOut: 0, videoIn: 0, videoOut: 0 } };
  const cut = c.fx.reverse ? t + f : t;
  if (cut - c.start < f * 0.9 || c.end - cut < f * 0.9) { const after = c.fx.reverse ? cut - c.start < f * 0.9 : c.end - cut < f * 0.9; return { clips: after ? [...clips.slice(0, i), { ...c, transition: null }, { ...still, transition: c.transition }, ...clips.slice(i + 1)] : [...clips.slice(0, i), still, ...clips.slice(i)] }; }
  const low = { start: c.start, end: cut }, high = { start: cut, end: c.end }, [one, two] = c.fx.reverse ? [high, low] : [low, high];
  const a: Clip = { ...c, ...one, transition: null, fx: { ...c.fx, videoOut: 0, audioOut: 0 } }, b: Clip = { ...structuredClone(c), ...two, id: newId(), name: `Clip ${clips.length + 1}`, labelOverride: null, fx: { ...structuredClone(c.fx), videoIn: 0, audioIn: 0 } };
  [a.media, still.media, b.media] = splitMedia(c.media, outDuration(a), outDuration(b), seconds);
  return { clips: [...clips.slice(0, i), a, still, b, ...clips.slice(i + 1)] };
}
/** Joins a clip with the one after it when they are one continuous piece of the source. */
export function joinNext(clips: Clip[], id: string, r: Rate): Edit {
  const i = find(clips, id), a = clips[i], b = clips[i + 1], near = (x: number, y: number) => Math.abs(x - y) < 0.5 * fromFrame(1, r);
  if (!a || !b) return { error: 'There is no clip after this one.' };
  if (a.fx.freeze || b.fx.freeze || a.fx.reverse !== b.fx.reverse || !(a.fx.reverse ? near(b.end, a.start) : near(a.end, b.start))) return { error: 'Only clips that follow each other in the video can become one clip. To put any clips in one file, choose "One joined video" when rendering.' };
  return { clips: [...clips.slice(0, i), { ...a, start: Math.min(a.start, b.start), end: Math.max(a.end, b.end), media: mergeMedia(a.media, b.media, outDuration(a)), transition: b.transition, fx: { ...a.fx, videoOut: b.fx.videoOut, audioOut: b.fx.audioOut } }, ...clips.slice(i + 2)] };
}
/** Copies placed after `afterId`. They may reuse footage, so they are allowed to overlap. */
export function pasteClips(clips: Clip[], copied: Clip[], afterId: string | null): { clips: Clip[]; ids: string[] } {
  let n = Math.max(0, ...clips.map((c) => c.partNumber)); const i = afterId ? find(clips, afterId) + 1 : clips.length;
  const add = copied.map((c) => ({ ...freshMedia(structuredClone(c), newId), id: newId(), name: `${c.name} copy`.slice(0, 300), partNumber: ++n, allowOverlap: true }));
  return { clips: [...clips.slice(0, i), ...add, ...clips.slice(i)], ids: add.map((c) => c.id) };
}
/** Moves the chosen clips one place earlier or later, keeping their order. */
export function nudge(clips: Clip[], ids: Set<string>, by: -1 | 1): Clip[] {
  const o = by < 0 ? [...clips] : [...clips].reverse();
  for (let i = 1; i < o.length; i++) if (ids.has(o[i].id) && !ids.has(o[i - 1].id)) [o[i - 1], o[i]] = [o[i], o[i - 1]];
  return by < 0 ? o : o.reverse();
}
export const addMarker = (m: Marker[], time: number): Marker[] => [...m, { id: newId(), time, label: `Marker ${m.length + 1}` }].sort((a, b) => a.time - b.time);
/** The nearest of `points` within `reach`, otherwise `t`. */
export function snapTo(t: number, points: number[], reach: number): number { let best = t, d = reach; for (const p of points) if (Math.abs(p - t) < d) { d = Math.abs(p - t); best = p; } return best; }
