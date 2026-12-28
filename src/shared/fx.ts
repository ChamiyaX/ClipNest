import type { Clip, ClipFx, MusicSettings } from './types';

export const defaultFx = (): ClipFx => ({
  speed: 1, volume: 1, audioIn: 0, audioOut: 0, videoIn: 0, videoOut: 0, brightness: 0, contrast: 0, saturation: 0, warmth: 0,
  rotate: 0, flipH: false, flipV: false, crop: { l: 0, t: 0, r: 0, b: 0 }, music: true, reverse: false, freeze: 0,
});
export const defaultMusic = (): MusicSettings => ({ assetId: null, volume: 0.3, start: 0, loop: true, fadeOut: 2 });
export const isPlainFx = (f: ClipFx) => JSON.stringify({ ...defaultFx(), ...f }) === JSON.stringify(defaultFx());
/** Length of the exported clip, after the speed change. */
export const outDuration = (c: Pick<Clip, 'start' | 'end' | 'fx'>) => c.fx.freeze || (c.end - c.start) / c.fx.speed;
export const hasFrameEdit = (f: ClipFx) => f.rotate !== 0 || f.flipH || f.flipV || Object.values(f.crop).some((v) => v > 0);
/** Picture size after cropping and rotating. The designer, the preview and FFmpeg all place this. */
export function editedSize(f: ClipFx, w: number, h: number): { w: number; h: number } {
  const cw = Math.max(2, Math.round(w * (1 - f.crop.l - f.crop.r))), ch = Math.max(2, Math.round(h * (1 - f.crop.t - f.crop.b)));
  return f.rotate % 180 ? { w: ch, h: cw } : { w: cw, h: ch };
}
/** Centred crop to a width:height ratio of the finished picture. */
export function cropTo(ratio: number | null, w: number, h: number, rotate: number): ClipFx['crop'] {
  if (!ratio) return { l: 0, t: 0, r: 0, b: 0 };
  const want = rotate % 180 ? 1 / ratio : ratio, have = w / h;
  const x = want < have ? (1 - want / have) / 2 : 0, y = want > have ? (1 - have / want) / 2 : 0;
  return { l: x, r: x, t: y, b: y };
}
/**
 * Colour is two affine steps on RGB: [saturation and warmth], then [contrast and brightness]. The preview runs them as SVG
 * feColorMatrix and FFmpeg as colorchannelmixer, with the same numbers. Rows are r, g, b, offset. No entry exceeds 2, FFmpeg's limit.
 */
export function colorSteps(f: ClipFx): number[][][] {
  const out: number[][][] = [];
  if (f.saturation || f.warmth) {
    const s = 1 + (f.saturation / 100) * (f.saturation > 0 ? 0.7 : 1), L = [0.2126, 0.7152, 0.0722], gain = [1 + 0.0015 * f.warmth, 1, 1 - 0.0015 * f.warmth];
    out.push([0, 1, 2].map((r) => [...[0, 1, 2].map((c) => gain[r] * ((1 - s) * L[c] + (r === c ? s : 0))), 0]));
  }
  if (f.contrast || f.brightness) {
    const c = 1 + f.contrast / 200, o = 0.5 - 0.5 * c + 0.003 * f.brightness;
    out.push([0, 1, 2].map((r) => [0, 1, 2].map((x) => (r === x ? c : 0)).concat(o)));
  }
  return out;
}
/** 0 to 1 at `t` seconds into a clip that lasts `dur`, fading in and out. */
export function fadeAt(t: number, dur: number, fin: number, fout: number): number {
  const [i, o] = fades(dur, fin, fout), c = (x: number) => Math.max(0, Math.min(1, x));
  return Math.min(i ? c(t / i) : 1, o ? c((dur - t) / o) : 1);
}
/** Fades never overlap: long ones shrink to fit a short clip. */
export function fades(dur: number, fin: number, fout: number): [number, number] {
  const k = fin + fout > dur ? dur / (fin + fout) : 1; return [fin * k, fout * k];
}
/** Where the music file is `t` seconds after it began, or null when it has ended. */
export function musicPosition(m: MusicSettings, t: number, length: number): number | null {
  const p = m.start + t; if (!(length > 0)) return p;
  return p < length ? p : m.loop ? p % length : null;
}
