import type { Design, RegionImage, TextLayer } from './types';
import { H, W, place, regionRect, videoGeometry, type Rect } from './design';

export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type Img = CanvasImageSource & { width: number; height: number };
export interface DrawInput {
  design: Design; outW: number; srcW: number; srcH: number;
  images: Map<string, Img>; textOf: (l: TextLayer) => string;
  /** Preview only: clip time for animated layers. */
  time?: number; duration?: number;
}
const fontOf = (l: TextLayer) => `${l.italic ? 'italic ' : ''}${l.weight} ${l.size}px "${l.font.replace(/["\\]/g, '')}", "Segoe UI", sans-serif`;

export interface TextBox { lines: string[]; w: number; h: number; lh: number }
export function layoutText(ctx: Ctx, l: TextLayer, text: string): TextBox {
  ctx.save(); ctx.font = fontOf(l);
  const lines: string[] = [];
  for (const para of text.split(/\r?\n/)) {
    let cur = '';
    for (const word of para.split(' ')) {
      const next = cur ? `${cur} ${word}` : word;
      if (cur && ctx.measureText(next).width > l.width) { lines.push(cur); cur = word; } else cur = next;
    }
    lines.push(cur);
  }
  const w = Math.max(0, ...lines.map((x) => ctx.measureText(x).width)), lh = l.size * l.lineHeight;
  ctx.restore();
  return { lines, w, h: lh * lines.length, lh };
}
function rr(ctx: Ctx, r: Rect, radius: number) {
  ctx.beginPath(); ctx.roundRect(r.x, r.y, r.w, r.h, Math.max(0, Math.min(radius, r.w / 2, r.h / 2)));
}
function drawRegion(ctx: Ctx, r: Rect, p: RegionImage, img: Img | undefined) {
  if (r.h <= 0) return;
  if (p.bgColor) { ctx.fillStyle = p.bgColor; ctx.fillRect(r.x, r.y, r.w, r.h); }
  if (!img) return;
  const sx = img.width * p.crop.l, sy = img.height * p.crop.t;
  const sw = Math.max(1, img.width * (1 - p.crop.l - p.crop.r)), sh = Math.max(1, img.height * (1 - p.crop.t - p.crop.b));
  const full = place(r, sw, sh, p);
  ctx.save();
  ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
  // The visible card: borders, corners and shadow follow what the viewer sees, not the hidden overflow.
  const v: Rect = { x: Math.max(full.x, r.x), y: Math.max(full.y, r.y), w: 0, h: 0 };
  v.w = Math.min(full.x + full.w, r.x + r.w) - v.x; v.h = Math.min(full.y + full.h, r.y + r.h) - v.y;
  if (v.w <= 0 || v.h <= 0) { ctx.restore(); return; }
  ctx.globalAlpha = p.opacity;
  if (p.shadow > 0) {
    ctx.save(); ctx.shadowColor = 'rgba(0,0,0,.65)'; const k = ctx.getTransform().a; ctx.shadowBlur = p.shadow * k; ctx.shadowOffsetY = (p.shadow / 3) * k;
    ctx.fillStyle = '#000'; rr(ctx, v, p.radius); ctx.fill(); ctx.restore();
  }
  ctx.save(); rr(ctx, v, p.radius); ctx.clip();
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, sw, sh, full.x, full.y, full.w, full.h); ctx.restore();
  if (p.borderWidth > 0) {
    const b = p.borderWidth; ctx.strokeStyle = p.borderColor; ctx.lineWidth = b;
    rr(ctx, { x: v.x + b / 2, y: v.y + b / 2, w: v.w - b, h: v.h - b }, p.radius - b / 2); ctx.stroke();
  }
  ctx.restore();
}
/** Background and region images with a transparent window where the video shows through. */
export function drawBase(ctx: Ctx, i: DrawInput) {
  const { design: d } = i, k = i.outW / W, geo = videoGeometry(d, i.srcW, i.srcH, i.outW);
  ctx.save(); ctx.scale(k, k);
  ctx.fillStyle = d.background.color; ctx.fillRect(0, 0, W, H);
  const bg = d.background.assetId ? i.images.get(d.background.assetId) : undefined;
  if (bg) { const r = place({ x: 0, y: 0, w: W, h: H }, bg.width, bg.height, { fit: 'fill', scale: 1, x: 0, y: 0 }); ctx.imageSmoothingQuality = 'high'; ctx.drawImage(bg, r.x, r.y, r.w, r.h); }
  drawRegion(ctx, regionRect(d, 'top'), d.top, d.top.assetId ? i.images.get(d.top.assetId) : undefined);
  drawRegion(ctx, regionRect(d, 'bottom'), d.bottom, d.bottom.assetId ? i.images.get(d.bottom.assetId) : undefined);
  ctx.restore();
  if (geo) {
    ctx.save(); ctx.globalCompositeOperation = 'destination-out'; ctx.fillStyle = '#000';
    if (d.video.radius > 0) { rr(ctx, geo.box, d.video.radius * k); ctx.fill(); }
    else ctx.fillRect(geo.box.x, geo.box.y, geo.box.w, geo.box.h);
    ctx.restore();
  }
}
export const SLIDE = 80;
export function animState(l: TextLayer, t: number, dur: number) {
  const from = l.from ?? 0, to = Math.min(l.to ?? dur, dur);
  if ((l.from != null || l.to != null) && (t < from || t >= to)) return { alpha: 0, dy: 0 };
  if (l.anim === 'none') return { alpha: 1, dy: 0 };
  const d = Math.min(l.animDur, (to - from) / 2), clamp = (x: number) => Math.max(0, Math.min(1, x));
  if (d <= 0) return { alpha: 1, dy: 0 };
  return { alpha: Math.min(clamp((t - from) / d), clamp((to - t) / d)), dy: l.anim === 'slide' ? SLIDE * (1 - clamp((t - from) / d)) : 0 };
}
function drawSticker(ctx: Ctx, i: DrawInput, l: TextLayer) {
  const img = l.assetId ? i.images.get(l.assetId) : undefined; if (!img) return;
  const k = i.outW / W, a = i.time === undefined ? { alpha: 1, dy: 0 } : animState(l, i.time, i.duration ?? 1e9), h = (l.width * img.height) / img.width;
  ctx.save(); ctx.scale(k, k); ctx.translate(l.x, l.y + a.dy); ctx.rotate((l.rotation * Math.PI) / 180); ctx.globalAlpha = l.opacity * a.alpha;
  if (l.bgRadius > 0) { rr(ctx, { x: -l.width / 2, y: -h / 2, w: l.width, h }, l.bgRadius); ctx.clip(); }
  ctx.imageSmoothingQuality = 'high'; ctx.drawImage(img, -l.width / 2, -h / 2, l.width, h); ctx.restore();
}
export function drawLayer(ctx: Ctx, i: DrawInput, l: TextLayer) {
  if (!l.visible) return;
  if (l.kind === 'image') { drawSticker(ctx, i, l); return; }
  const text = i.textOf(l); if (!text.trim()) return;
  const k = i.outW / W, box = layoutText(ctx, l, text);
  const a = i.time === undefined ? { alpha: 1, dy: 0 } : animState(l, i.time, i.duration ?? 1e9);
  // Compose the layer opaquely first so outline, fill and background never double-blend.
  ctx.save(); ctx.scale(k, k); ctx.translate(l.x, l.y + a.dy); ctx.rotate((l.rotation * Math.PI) / 180);
  const op = l.opacity * a.alpha;
  if (l.bgOpacity > 0) {
    ctx.globalAlpha = op * l.bgOpacity; ctx.fillStyle = l.bgColor;
    const x = l.align === 'left' ? -l.width / 2 : l.align === 'right' ? l.width / 2 - box.w : -box.w / 2;
    rr(ctx, { x: x - l.bgPad, y: -box.h / 2 - l.bgPad / 2, w: box.w + l.bgPad * 2, h: box.h + l.bgPad }, l.bgRadius); ctx.fill();
  }
  ctx.globalAlpha = op; ctx.font = fontOf(l); ctx.textAlign = l.align; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  const x = l.align === 'left' ? -l.width / 2 : l.align === 'right' ? l.width / 2 : 0;
  const each = (f: (s: string, y: number) => void) => box.lines.forEach((s, n) => f(s, -box.h / 2 + box.lh * (n + 0.5)));
  const shadow = (on: boolean) => {
    ctx.shadowColor = on ? l.shadowColor : 'transparent'; ctx.shadowBlur = on ? l.shadowBlur * k : 0;
    ctx.shadowOffsetX = on ? l.shadowX * k : 0; ctx.shadowOffsetY = on ? l.shadowY * k : 0;
  };
  const hasShadow = l.shadowBlur > 0;
  if (l.strokeWidth > 0) { shadow(hasShadow); ctx.strokeStyle = l.strokeColor; ctx.lineWidth = l.strokeWidth * 2; each((s, y) => ctx.strokeText(s, x, y)); }
  shadow(hasShadow && l.strokeWidth <= 0); ctx.fillStyle = l.color; each((s, y) => ctx.fillText(s, x, y));
  ctx.restore();
}
export function drawAll(ctx: Ctx, i: DrawInput) { drawBase(ctx, i); i.design.layers.forEach((l) => drawLayer(ctx, i, l)); }

export interface LayerTiming { type: 'none' | 'fade' | 'slide'; dur: number; from?: number | null; to?: number | null }
export const isTimed = (l: TextLayer) => l.anim !== 'none' || l.from != null || l.to != null;
/** Static neighbours share one image; every animated layer gets its own so FFmpeg can move and fade it. */
export type OverlayGroup = { base: boolean; layers: TextLayer[]; anim: null | LayerTiming };
export function overlayGroups(d: Design): OverlayGroup[] {
  const out: OverlayGroup[] = [{ base: true, layers: [], anim: null }];
  for (const l of d.layers) {
    if (!l.visible) continue;
    if (isTimed(l)) out.push({ base: false, layers: [l], anim: { type: l.anim, dur: l.animDur, from: l.from, to: l.to } });
    else if (out[out.length - 1].anim) out.push({ base: false, layers: [l], anim: null });
    else out[out.length - 1].layers.push(l);
  }
  return out;
}
