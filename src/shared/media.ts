import type { Clip, ClipMedia } from './types';
import type { Sequence } from './sequence';

/**
 * Extra videos and sounds belong to clips, because clips are also rendered as separate files. `at` counts from the start of the
 * finished clip and may be negative: something that runs across a cut has a copy, with the same ID, in every clip it covers.
 */
export interface MediaWindow { from: number; to: number; /** Position in the file when it appears. */ in: number }
/** The part of an item seen or heard inside a clip that lasts `dur`. */
export function mediaWindow(m: ClipMedia, dur: number): MediaWindow | null {
  const from = Math.max(0, m.at), to = Math.min(dur, m.at + m.dur);
  return to - from > 0.02 ? { from, to, in: m.in + from - m.at } : null;
}
export const DUCK = 0.25, DUCK_RAMP = 0.2;
/** Times when other sound is turned down. */
export const duckWindows = (media: ClipMedia[], dur: number) => media.filter((m) => m.duck && m.volume > 0).flatMap((m) => mediaWindow(m, dur) ?? []);
/** 1 normally, DUCK while a voice plays, with a short ramp at each side. FFmpeg uses the same formula. */
export function duckAt(media: ClipMedia[], dur: number, t: number): number {
  const c = (x: number) => Math.max(0, Math.min(1, x)); let k = 0;
  for (const w of duckWindows(media, dur)) k = Math.max(k, Math.min(c((t - w.from) / DUCK_RAMP + 1), c((w.to - t) / DUCK_RAMP + 1)));
  return 1 - (1 - DUCK) * k;
}
const move = (m: ClipMedia[], by: number) => (by ? m.map((x) => ({ ...x, at: x.at + by })) : m);
const within = (m: ClipMedia[], dur: number) => m.filter((x) => mediaWindow(x, dur));
/** Items for the two halves of a clip cut `d` seconds in. `gap` is a pause added between the halves. */
export function splitMedia(m: ClipMedia[], d: number, rest: number, gap = 0): [ClipMedia[], ClipMedia[], ClipMedia[]] {
  // Something already playing continues through the pause. Something that starts later moves with its half.
  const across = m.filter((x) => x.at < d - 0.02), later = m.filter((x) => x.at >= d - 0.02);
  return [within(m, d), gap ? within(move(across, -d), gap) : [], within([...move(across, -d - gap), ...move(later, -d)], rest)];
}
/** Items for two clips that become one. Copies of the same item become one again. */
export function mergeMedia(a: ClipMedia[], b: ClipMedia[], d: number): ClipMedia[] {
  const out = [...a]; for (const x of move(b, d)) if (!out.some((y) => y.id === x.id && Math.abs(y.at - x.at) < 0.1)) out.push(x); return out;
}
/** Changes the range of a clip. When its beginning moves, its extra media stay with the same pictures. */
export function withRange(c: Clip, r: { start?: number; end?: number }): Clip {
  const n = { ...c, ...r }; if (!c.media.length || c.fx.freeze) return n;
  return { ...n, media: move(c.media, (c.fx.reverse ? n.end - c.end : c.start - n.start) / c.fx.speed) };
}
export const dropMedia = (clips: Clip[], id: string): Clip[] => clips.map((c) => (c.media.some((m) => m.id === id) ? { ...c, media: c.media.filter((m) => m.id !== id) } : c));
export const patchMedia = (clips: Clip[], id: string, p: Partial<ClipMedia>): Clip[] => clips.map((c) => (c.media.some((m) => m.id === id) ? { ...c, media: c.media.map((m) => (m.id === id ? { ...m, ...p } : m)) } : c));
/** Puts an item `time` seconds into the finished video, in every clip it covers there. */
export function placeMedia(clips: Clip[], s: Sequence, item: ClipMedia, time: number): Clip[] {
  const at = new Map(s.items.map((x) => [x.clip.id, x]));
  return dropMedia(clips, item.id).map((c) => { const x = at.get(c.id); if (!x) return c; const m = { ...item, at: time - x.start }; return mediaWindow(m, x.dur) ? { ...c, media: [...c.media, m] } : c; });
}
export interface Placed { item: ClipMedia; time: number }
/** Every item once, with its place in the finished video. */
export function placedMedia(s: Sequence): Placed[] {
  const seen = new Set<string>(), out: Placed[] = [];
  for (const x of s.items) for (const m of x.clip.media) if (!seen.has(m.id) && mediaWindow(m, x.dur)) { seen.add(m.id); out.push({ item: m, time: x.start + m.at }); }
  return out;
}
/** Copies of a clip get their own items, so changing one does not change the other. */
export const freshMedia = (c: Clip, id: () => string): Clip => ({ ...c, media: c.media.map((m) => ({ ...m, id: id() })) });
const even = (n: number) => Math.round(n / 2) * 2;
/** Where an extra video sits, in output pixels. Shared by the preview and FFmpeg. */
export function mediaBox(m: Pick<ClipMedia, 'x' | 'y' | 'width'>, aw: number, ah: number, outW: number) {
  const k = outW / 1080, w = Math.max(2, even(m.width * k)), h = Math.max(2, even((m.width * k * ah) / aw)); return { x: even(m.x * k - w / 2), y: even(m.y * k - h / 2), w, h };
}
