import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react'; import type { Asset, Clip, ClipMedia, Design, Numbering, SourceMedia } from '../../shared/types'; import { drawAll, drawLayer, isTimed, type DrawInput, type Img } from '../../shared/draw'; import { H, W, assetIds, place, regionRect, videoGeometry } from '../../shared/design'; import { layerText } from '../../shared/numbering'; import { defaultFx, editedSize, fadeAt, outDuration } from '../../shared/fx'; import { clipTime } from '../../shared/sequence'; import { mediaBox, mediaWindow, patchMedia } from '../../shared/media'; import { subSegments } from '../../shared/subtitles'; import { editClips, useS } from '../store'; import { FxVideo } from './FxVideo';
const PLAIN = defaultFx();
const cache = new Map<string, HTMLImageElement>();
export const forgetImage = (id: string) => cache.delete(id);
function useImages(d: Design) {
  const [, bump] = useState(0), ids = assetIds(d), out = new Map<string, Img>();
  useEffect(() => { let on = true; for (const id of ids) if (!cache.has(id)) { const i = new Image(); cache.set(id, i); i.src = `/media/asset/${id}`; i.decode().then(() => on && bump((n) => n + 1)).catch(() => { cache.delete(id); }); } else if (!cache.get(id)!.complete) cache.get(id)!.decode().then(() => on && bump((n) => n + 1)).catch(() => {}); return () => { on = false; }; }, [ids.join()]);
  for (const id of ids) { const i = cache.get(id); if (i?.complete && i.naturalWidth) out.set(id, i); } return out;
}
const pc = (a: number, b: number) => `${(a / b) * 100}%`, boxStyle = (b: { x: number; y: number; w: number; h: number }) => ({ left: pc(b.x, W), top: pc(b.y, H), width: pc(b.w, W), height: pc(b.h, H) });
/** One added video. It is loaded shortly before it is needed and always silent: the player handles sound. */
function Track({ m, asset, t, dur, playing }: { m: ClipMedia; asset: Asset; t: number; dur: number; playing: boolean }) {
  const v = useRef<HTMLVideoElement>(null), w = mediaWindow(m, dur), near = !!w && t >= w.from - 2 && t < w.to + 0.5, on = !!w && t >= w.from - 1e-4 && t < w.to - 1e-4, want = w ? Math.min(w.in + Math.max(0, t - w.from), w.in + w.to - w.from - 0.001) : 0;
  const sync = () => { const e = v.current; if (!e || e.readyState < 1) return; const off = Math.abs(e.currentTime - want - 0.004); if (playing && on) { if (e.paused && !e.ended) void e.play().catch(() => {}); if (off > 0.25 && !e.seeking) e.currentTime = want + 0.004; } else { if (!e.paused) e.pause(); if (off > 0.01 && !e.seeking) e.currentTime = want + 0.004; } };
  useEffect(sync); return near ? <video ref={v} className="track" data-media={m.id} muted preload="auto" src={`/media/play/${m.assetId}`} onLoadedMetadata={sync} onSeeked={sync} style={{ ...boxStyle(mediaBox(m, asset.width, asset.height, W)), opacity: m.opacity, visibility: on ? 'visible' : 'hidden' }} /> : null;
}
/** Lets the selected video be dragged on the picture. */
function Handle({ m, asset }: { m: ClipMedia; asset: Asset }) {
  const down = (e: React.PointerEvent) => { if (e.button) return; e.preventDefault(); e.stopPropagation(); const el = e.currentTarget as HTMLElement, k = el.parentElement!.clientWidth / W, x = e.clientX, y = e.clientY; el.setPointerCapture(e.pointerId);
    const mv = (q: PointerEvent) => { const near = (v: number, c: number) => (!q.altKey && Math.abs(v - c) < 14 ? c : Math.round(v)); editClips((cs) => patchMedia(cs, m.id, { x: near(m.x + (q.clientX - x) / k, W / 2), y: near(m.y + (q.clientY - y) / k, H / 2) }), { key: `pos${m.id}` }); }, up = () => { el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); };
  return <div className="mhandle" role="presentation" title="Drag to move this video" style={boxStyle(mediaBox(m, asset.width, asset.height, W))} onPointerDown={down} onClick={(e) => e.stopPropagation()} />;
}
/** The video sits under a canvas that has a window cut out for it: the same arrangement FFmpeg uses for export. */
export function Composite({ design, clip, numbering, source, src, video, time, at, playing = false, keep, movable }: { design: Design; clip: Clip | null; numbering: Numbering; source: SourceMedia; src?: string; video?: RefObject<HTMLVideoElement | null>; time?: number; /** Seconds into the finished clip, when that is known better than from `time`. */ at?: number; playing?: boolean; /** Keep the video element even when there is nothing to show in it. */ keep?: boolean; movable?: boolean }) {
  const cv = useRef<HTMLCanvasElement>(null), images = useImages(design), fx = clip?.fx ?? PLAIN, { w: sw, h: sh } = editedSize(fx, source.info.displayWidth, source.info.displayHeight), g = videoGeometry(design, sw, sh, W), full = place(regionRect(design, 'center'), sw, sh, design.video);
  const hold = useS((s) => s.hold), animated = design.layers.some((l) => isTimed(l) && l.visible), dur = clip ? outDuration(clip) : 1, rel = at ?? (clip && time !== undefined ? clipTime(clip, time, hold) : 0);
  useLayoutEffect(() => {
    const ctx = cv.current!.getContext('2d')!; ctx.clearRect(0, 0, W, H);
    const i: DrawInput = { design, outW: W, srcW: sw, srcH: sh, images, textOf: (l) => (clip ? layerText(l, clip, numbering) : l.kind === 'part' ? 'PART 1' : l.text), ...(animated && clip && time !== undefined ? { time: rel, duration: dur } : {}) };
    drawAll(ctx, i);
  }, [design, clip, numbering, sw, sh, [...images.keys()].join(), animated ? rel : 0, animated ? dur : 0]);
  const assets = useS((s) => s.assets), subs = useS((s) => s.doc.subtitles), chosen = useS((s) => (movable && s.panel === 'media' ? s.mediaId : null)), live = clip && time !== undefined;
  const films = live ? clip.media.flatMap((m) => { const asset = m.kind === 'video' ? assets.find((a) => a.id === m.assetId && a.playable && !a.missing) : null; return asset ? [{ m, asset }] : []; }) : [], film = (place: ClipMedia['place']) => films.filter((x) => x.m.place === place).map((x) => <Track key={x.m.id} {...x} t={rel} dur={dur} playing={playing} />), held = films.find((x) => x.m.id === chosen && rel >= x.m.at && rel < x.m.at + x.m.dur);
  const segs = useMemo(() => (live && subs.visible ? subSegments(clip, subs.cues) : []), [live, clip, subs.cues, subs.visible]), said = segs.find((s) => rel >= s.from - 1e-4 && rel < s.to - 1e-4)?.text ?? '', sv = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => { const ctx = sv.current?.getContext('2d'); if (!ctx) return; ctx.clearRect(0, 0, W, H); if (said) drawLayer(ctx, { design, outW: W, srcW: 2, srcH: 2, images: new Map(), textOf: () => said }, subs.style); }, [said, subs.style, segs.length > 0]);
  return <div className="composite">{(g || keep) && <div className="vbox" style={g ? boxStyle(g.box) : { display: 'none' }}>
    {src || keep ? <div className="vfull" style={g ? { left: pc(-g.cropX, g.box.w), top: pc(-g.cropY, g.box.h), width: pc(g.scaleW, g.box.w), height: pc(g.scaleH, g.box.h) } : {}}><FxVideo fx={fx} alpha={time === undefined ? 1 : fadeAt(rel, dur, fx.videoIn, fx.videoOut)} src={src} video={video} /></div> : <div className="novideo" data-w={full.w}>Preview is being prepared</div>}</div>}
    {film('inside')}<canvas ref={cv} width={W} height={H} />{film('front')}{segs.length > 0 && <canvas ref={sv} width={W} height={H} data-sub={said} />}{held && <Handle {...held} />}</div>;
}
