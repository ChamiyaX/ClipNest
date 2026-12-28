import type { Clip, Design, DesignOverrides, DesignSection, ExportSettings, Numbering, ProjectDoc, RegionImage, SplitSettings, TextLayer, VideoBox } from './types';
import { newId } from './split'; import { defaultMusic } from './fx'; import { defaultSubtitles } from './subtitles';

export const W = 1080, H = 1920;
export const defaultRegion = (): RegionImage => ({
  assetId: null, fit: 'fill', scale: 1, x: 0, y: 0, crop: { l: 0, t: 0, r: 0, b: 0 }, opacity: 1, radius: 0,
  borderWidth: 0, borderColor: '#ffffff', shadow: 0, bgColor: null,
});
export const defaultLayer = (o: Partial<TextLayer> = {}): TextLayer => ({
  id: newId(), kind: 'text', name: 'Text', text: 'Your text', font: 'Segoe UI', size: 72, weight: 700, italic: false,
  color: '#ffffff', align: 'center', x: W / 2, y: 1600, width: 960, lineHeight: 1.15, bgColor: '#000000', bgOpacity: 0, bgPad: 24, bgRadius: 16,
  strokeColor: '#000000', strokeWidth: 0, shadowColor: '#000000', shadowBlur: 0, shadowX: 0, shadowY: 4,
  rotation: 0, opacity: 1, visible: true, locked: false, anim: 'none', animDur: 0.5, ...o,
});
export const defaultDesign = (): Design => ({
  background: { color: '#101114', assetId: null }, layout: { topH: 656, bottomH: 656 },
  top: defaultRegion(), bottom: defaultRegion(), video: { fit: 'fit', scale: 1, x: 0, y: 0, radius: 0 },
  layers: [defaultLayer({ kind: 'part', name: 'Part number', text: '', size: 110, weight: 800, y: 520, strokeWidth: 10, shadowBlur: 12 })],
});
export const defaultNumbering = (): Numbering => ({ format: 'PART {number}', start: 1, pad: 1, total: 0 });
export const defaultSplit = (): SplitSettings => ({ value: 60, unit: 'seconds', mergeShort: false, minLast: 5 });
export const defaultExport = (): ExportSettings => ({
  outputDir: null, width: 1080, fps: 'source', quality: 'high', bitrateMbps: 10, encoder: 'auto', audio: true, audioKbps: 192,
  filePattern: '{project}_PART_{number}', collision: 'rename',
});
export const defaultDoc = (): ProjectDoc => ({ clips: [], shared: defaultDesign(), numbering: defaultNumbering(), split: defaultSplit(), export: defaultExport(), music: defaultMusic(), markers: [], subtitles: defaultSubtitles() });

export const resolveDesign = (shared: Design, o: DesignOverrides): Design => ({ ...shared, ...o });
export const SECTION_LABEL: Record<DesignSection, string> = {
  background: 'Background', layout: 'Region heights', top: 'Top image', bottom: 'Bottom image', video: 'Video position', layers: 'Text and stickers',
};
export const overrideNames = (c: Clip) => (Object.keys(c.overrides) as DesignSection[]).map((k) => SECTION_LABEL[k]);

export interface Rect { x: number; y: number; w: number; h: number }
export type RegionKey = 'top' | 'center' | 'bottom';
export function regionRect(d: Design, k: RegionKey): Rect {
  const { topH, bottomH } = d.layout;
  if (k === 'top') return { x: 0, y: 0, w: W, h: topH };
  if (k === 'bottom') return { x: 0, y: H - bottomH, w: W, h: bottomH };
  return { x: 0, y: topH, w: W, h: H - topH - bottomH };
}
/** Placement of content of size sw×sh in a region, in canvas units, before clipping to the region. */
export function place(r: Rect, sw: number, sh: number, p: { fit: 'fit' | 'fill'; scale: number; x: number; y: number }): Rect {
  const base = p.fit === 'fit' ? Math.min(r.w / sw, r.h / sh) : Math.max(r.w / sw, r.h / sh);
  const w = sw * base * p.scale, h = sh * base * p.scale;
  return { x: r.x + (r.w - w) / 2 + p.x, y: r.y + (r.h - h) / 2 + p.y, w, h };
}
const even = (n: number) => Math.round(n / 2) * 2;
export interface VideoGeometry { scaleW: number; scaleH: number; cropX: number; cropY: number; box: Rect; cropped: boolean }
/** Integer, chroma-aligned geometry shared by the preview and the FFmpeg graph. Null when the video is fully outside its region. */
export function videoGeometry(d: Design, sw: number, sh: number, outW: number): VideoGeometry | null {
  const k = outW / W, reg = regionRect(d, 'center'), full = place(reg, sw, sh, d.video);
  const F = { x: even(full.x * k), y: even(full.y * k), w: Math.max(2, even(full.w * k)), h: Math.max(2, even(full.h * k)) };
  const R = { x: 0, y: even(reg.y * k), r: outW, b: even((reg.y + reg.h) * k) };
  const x = Math.max(F.x, R.x), y = Math.max(F.y, R.y), x2 = Math.min(F.x + F.w, R.r), y2 = Math.min(F.y + F.h, R.b);
  if (x2 - x < 2 || y2 - y < 2) return null;
  const box = { x, y, w: x2 - x, h: y2 - y };
  return { scaleW: F.w, scaleH: F.h, cropX: x - F.x, cropY: y - F.y, box, cropped: box.w !== F.w || box.h !== F.h };
}
export const MIN_REGION = 100;
export function setLayout(topH: number, bottomH: number): Design['layout'] {
  const t = Math.round(Math.min(Math.max(topH, 0), H - MIN_REGION));
  return { topH: t, bottomH: Math.round(Math.min(Math.max(bottomH, 0), H - MIN_REGION - t)) };
}
export function assetIds(d: DesignOverrides): string[] {
  return [d.background?.assetId, d.top?.assetId, d.bottom?.assetId, ...(d.layers ?? []).map((l) => l.assetId)].filter((x): x is string => !!x);
}
export const docAssetIds = (doc: ProjectDoc) => new Set([...[doc.shared, ...doc.clips.map((c) => c.overrides)].flatMap(assetIds), ...(doc.music.assetId ? [doc.music.assetId] : []), ...doc.clips.flatMap((c) => c.media.map((m) => m.assetId))]);
export function replaceAsset(doc: ProjectDoc, from: string, to: string | null): ProjectDoc {
  const fix = <T extends DesignOverrides>(d: T): T => {
    const o = { ...d };
    for (const k of ['background', 'top', 'bottom'] as const) if (o[k]?.assetId === from) (o as any)[k] = { ...o[k], assetId: to };
    if (o.layers) o.layers = o.layers.map((l) => (l.assetId === from ? { ...l, assetId: to } : l));
    return o;
  };
  return { ...doc, shared: fix(doc.shared), clips: doc.clips.map((c) => ({ ...c, overrides: fix(c.overrides) })) };
}
export const resetVideo = (fit: VideoBox['fit'], v: VideoBox): VideoBox => ({ ...v, fit, scale: 1, x: 0, y: 0 });
