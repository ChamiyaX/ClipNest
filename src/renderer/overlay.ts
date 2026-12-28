import type { OverlaySpec } from '../main/renderQueue'; import { drawBase, drawLayer, layoutText, overlayGroups, type Img } from '../shared/draw'; import { W, assetIds } from '../shared/design';
/** Subtitle pictures cover only the strip that some subtitle uses, so long videos stay quick to render. */
async function subtitles(s: OverlaySpec, sub: NonNullable<OverlaySpec['sub']>) {
  const k = s.outW / W, H = (s.outW * 16) / 9, m = new OffscreenCanvas(8, 8).getContext('2d')!, l = sub.style, edge = l.strokeWidth * 2 + l.shadowBlur * 2 + Math.abs(l.shadowY) + l.bgPad + 8; let half = 0;
  for (const t of sub.texts) if (t) half = Math.max(half, layoutText(m, l, t).h / 2 + edge); const y = Math.max(0, Math.floor(((l.y - half) * k) / 2) * 2), h = Math.max(2, Math.min(H, Math.ceil(((l.y + half) * k) / 2) * 2) - y), out = [];
  for (const text of sub.texts.slice(sub.from, sub.to)) { const c = new OffscreenCanvas(s.outW, h), ctx = c.getContext('2d')!; if (text) { ctx.translate(0, -y); drawLayer(ctx, { design: s.design, outW: s.outW, srcW: 2, srcH: 2, images: new Map(), textOf: () => text }, l); } out.push({ png: new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()), anim: null, y }); }
  return out;
}
declare global { interface Window { overlay: { onJob(cb: (id: number, s: OverlaySpec) => void): void; done(id: number, r: unknown, e: string | null): void } } }
window.overlay.onJob(async (id, s) => {
  try {
    if (s.sub) return window.overlay.done(id, await subtitles(s, s.sub), null);
    const images = new Map<string, Img>();
    await Promise.all(assetIds(s.design).map(async (a) => { const i = new Image(); i.src = `/media/asset/${a}`; try { await i.decode(); } catch { throw new Error('An image used in this design is missing. Relink or replace it, then render again.'); } images.set(a, i); }));
    const out = [];
    for (const g of overlayGroups(s.design)) {
      const c = new OffscreenCanvas(s.outW, (s.outW * 16) / 9), ctx = c.getContext('2d')!;
      const input = { design: s.design, outW: s.outW, srcW: s.srcW, srcH: s.srcH, images, textOf: (l: { id: string }) => s.texts[l.id] ?? '' };
      if (g.base) drawBase(ctx, input); g.layers.forEach((l) => drawLayer(ctx, input, l));
      out.push({ png: new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()), anim: g.anim });
    }
    window.overlay.done(id, out, null);
  } catch (e) { window.overlay.done(id, null, e instanceof Error ? e.message : String(e)); }
});
