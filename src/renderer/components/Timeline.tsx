import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'; import { Blend, FastForward, Mic, Music, Video as VideoIcon, Rewind, Snowflake } from 'lucide-react';
import type { Clip, ClipFx, ClipMedia, Cue, SourceMedia, TextLayer } from '../../shared/types'; import { cutPoints, moveCut, reorder, type CutPoint } from '../../shared/split'; import { formatTime, fromFrame } from '../../shared/time'; import { isPlainFx, outDuration } from '../../shared/fx'; import { sequence, snapTo, sourceTime, trimEdge, type SeqItem } from '../../shared/sequence'; import { resolveDesign } from '../../shared/design'; import { clipLabel } from '../../shared/numbering'; import { mediaWindow, placeMedia, placedMedia } from '../../shared/media'; import { cuePieces } from '../../shared/subtitles'; import { patchCue } from './Extras'; import { edit, editClips, go, patchClip, useS } from '../store';
const RATE = 20, NEAR = 8;
export interface TimelineProps { source: SourceMedia; clips: Clip[]; zoom: number; onZoom: (by: number) => void; onSeek: (t: number) => void; onMenu: (e: React.MouseEvent, m: { clip?: string; marker?: string; join?: string }) => void; onRazor: (t: number, id?: string) => void }
/** Loudness of the whole source, 20 values a second. */
function useWave(s: SourceMedia) {
  const [data, setData] = useState<Uint8Array | null>(null);
  useEffect(() => { let on = true; setData(null); if (s.wave) void fetch(`/media/wave/${s.id}`).then((r) => (r.ok ? r.arrayBuffer() : null)).then((b) => { if (on && b) setData(new Uint8Array(b)); }).catch(() => {}); return () => { on = false; }; }, [s.id, s.wave]);
  return data;
}
/** Draws `w` pixels. `at` gives the source time of a pixel. */
function Wave({ data, left, w, h, at, gain = 1, dep }: { data: Uint8Array | null; left: number; w: number; h: number; at: (x: number) => number; gain?: number; dep: string }) {
  const cv = useRef<HTMLCanvasElement>(null), theme = useS((s) => s.settings.theme);
  useLayoutEffect(() => {
    const c = cv.current!, k = devicePixelRatio, W = Math.max(1, Math.round(w * k)), H = Math.round(h * k); c.width = W; c.height = H; if (!data) return;
    const x = c.getContext('2d')!; x.fillStyle = getComputedStyle(c).color;
    for (let i = 0; i < W; i++) { const p = at(i / k) * RATE, q = at((i + 1) / k) * RATE, lo = Math.floor(Math.min(p, q)), hi = Math.max(lo + 1, Math.floor(Math.max(p, q))); let m = 0; for (let n = Math.max(0, lo); n < hi && n < data.length; n++) if (data[n] > m) m = data[n]; const y = Math.max(1, Math.min(1, (m / 255) * gain) * (H - 2)); x.fillRect(i, (H - y) / 2, 1, y); }
  }, [data, left, w, h, gain, dep, theme]);
  return <canvas ref={cv} className="wave" aria-label="Sound level" style={{ left, width: w, height: h }} />;
}
const STEPS = [0.1, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 1800, 3600];
/** Scrolling, zooming and pointer handling shared by both views. */
function useView(total: number, time: number, zoom: number, onZoom: (by: number) => void) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(800), [left, setLeft] = useState(0), pps = (w / Math.max(0.001, total)) * zoom, prev = useRef(pps), held = useRef(false);
  useLayoutEffect(() => { const o = new ResizeObserver(([e]) => setW(e.contentRect.width)); o.observe(box.current!); return () => o.disconnect(); }, []);
  // Keep the playhead in place while zooming.
  useLayoutEffect(() => { const b = box.current!; if (prev.current !== pps) { if (!held.current) { const x = time * prev.current - b.scrollLeft; b.scrollLeft = time * pps - Math.min(Math.max(x, 0), w); } prev.current = pps; setLeft(b.scrollLeft); } }, [pps]);
  useEffect(() => { const b = box.current!, x = time * pps; if (!held.current && (x < b.scrollLeft || x > b.scrollLeft + w)) b.scrollLeft = x - w * 0.2; }, [time]);
  const zoomBy = useRef(onZoom); zoomBy.current = onZoom;
  useEffect(() => { const b = box.current!, f = (e: WheelEvent) => { if (e.ctrlKey) { e.preventDefault(); zoomBy.current(e.deltaY < 0 ? 1.25 : 0.8); } else if (!e.deltaX) { e.preventDefault(); b.scrollLeft += e.deltaY; } }; b.addEventListener('wheel', f, { passive: false }); return () => b.removeEventListener('wheel', f); }, []);
  const at = (x: number) => Math.max(0, Math.min(total, (x - box.current!.getBoundingClientRect().left + box.current!.scrollLeft) / pps));
  /** `move` gets the pixels dragged and starts after three, so a click stays a click. */
  const drag = (e: React.PointerEvent, o: { move: (dx: number, m: PointerEvent) => void; up?: (moved: boolean, m: PointerEvent) => void; now?: boolean; /** The dragged bar may be replaced while it moves, so the timeline itself follows the pointer. */ steady?: boolean }) => {
    if (e.button) return; e.preventDefault(); e.stopPropagation(); const el = o.steady ? box.current! : (e.currentTarget as HTMLElement), x0 = e.clientX, s0 = box.current!.scrollLeft; let go = !!o.now; held.current = true; el.setPointerCapture(e.pointerId);
    const mv = (m: PointerEvent) => { const dx = m.clientX - x0 + box.current!.scrollLeft - s0; if (!go && Math.abs(dx) < 3) return; go = true; o.move(dx, m); }, up = (m: PointerEvent) => { held.current = false; el.removeEventListener('pointermove', mv); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); o.up?.(go, m); };
    el.addEventListener('pointermove', mv); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up); if (o.now) o.move(0, e.nativeEvent);
  };
  return { box, w, left, setLeft, pps, at, drag, width: total * pps, t0: left / pps, t1: (left + w) / pps };
}
type View = ReturnType<typeof useView>;
function Ruler({ v, total, onDown }: { v: View; total: number; onDown: (e: React.PointerEvent) => void }) {
  const step = STEPS.find((s) => s * v.pps >= 84) ?? 7200, ticks: number[] = []; for (let i = Math.floor(v.t0 / step); i * step <= Math.min(total, v.t1); i++) ticks.push(i * step);
  return <div className="ruler" onPointerDown={onDown}>{ticks.map((t) => <span key={t} style={{ left: t * v.pps }}>{formatTime(t, step < 1)}</span>)}</div>;
}
const Flag = ({ m, x, onSeek, onMenu }: { m: { id: string; label: string }; x: number; onSeek: () => void; onMenu: TimelineProps['onMenu'] }) => <button type="button" className="marker" style={{ left: x }} title={`${m.label}. Right-click to rename or delete.`} aria-label={m.label} onPointerDown={(e) => e.stopPropagation()} onClick={onSeek} onContextMenu={(e) => onMenu(e, { marker: m.id })} />;
/** Thumbnails for the visible part of `width` pixels. */
function tiles(from: number, to: number, width: number) { const o: number[] = []; for (let i = Math.max(0, Math.floor(from / 72)); i * 72 < Math.min(width, to); i++) o.push(i); return o; }
const Thumb = ({ s, i, t, w }: { s: SourceMedia; i: number; t: number; w?: number }) => <img alt="" draggable={false} style={{ left: i * 72, width: w ?? 72 }} src={`/media/thumb/${s.id}/${Math.max(0, Math.min(s.thumbs - 1, Math.floor((t / s.info.duration) * s.thumbs)))}`} onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} onLoad={(e) => { e.currentTarget.style.visibility = ''; }} />;

/** The whole source video with its cuts. Dragging a cut moves both clips beside it. */
export function SourceTimeline({ source, clips, zoom, onZoom, onSeek, onMenu, onRazor, cut, onCut }: TimelineProps & { cut: CutPoint | null; onCut: (c: CutPoint | null) => void }) {
  const dur = source.info.duration, time = useS((s) => s.time), v = useView(dur, time, zoom, onZoom), { pps, t0, t1, left, w } = v, activeId = useS((s) => s.activeId), selected = useS((s) => s.selected), markers = useS((s) => s.doc.markers), razor = useS((s) => s.razor), data = useWave(source);
  const points = useMemo(() => cutPoints(clips, source.info), [clips]), min = 2 / pps, snap = (t: number, extra: number[] = []) => (useS.getState().snap ? snapTo(t, [...markers.map((m) => m.time), ...extra], NEAR / pps) : t);
  const scrub = (e: React.PointerEvent) => { onCut(null); v.drag(e, { now: true, move: (_, m) => onSeek(snap(v.at(m.clientX), points.map((p) => p.time))) }); }, film = (e: React.PointerEvent) => { if (razor && !e.button) { e.preventDefault(); onRazor(v.at(e.clientX)); } else scrub(e); };
  return <div className={`timeline ${razor ? 'razor' : ''}`} ref={v.box} onScroll={(e) => v.setLeft(e.currentTarget.scrollLeft)}>
    <div className={`tl-inner ${source.info.acodec ? 'snd' : ''}`} style={{ width: v.width }}>
      <Ruler v={v} total={dur} onDown={scrub} />
      <div className="film" onPointerDown={film}>{source.thumbs > 0 && tiles(left, left + w, v.width).map((i) => <Thumb key={i} s={source} i={i} t={((i + 0.5) * 72) / pps} />)}</div>
      {source.info.acodec && <div className="sound" onPointerDown={film}>{data && <Wave data={data} left={left} w={Math.min(w, v.width)} h={34} at={(x) => (left + x) / pps} dep={`${left} ${pps}`} />}</div>}
      <div className="blocks">{clips.map((c) => (c.end < t0 || c.start > t1 || (c.end - c.start < min && c.id !== activeId) ? null : <button key={c.id} type="button" className={`block ${c.id === activeId ? 'active' : ''} ${selected.has(c.id) ? 'sel' : ''} ${c.allowOverlap ? 'dup' : ''} ${isPlainFx(c.fx) ? '' : 'fx'}`} style={{ left: c.start * pps, width: Math.max(2, (c.end - c.start) * pps - 1) }} title={`${c.name}: ${formatTime(c.start)} to ${formatTime(c.end)}`} onContextMenu={(e) => onMenu(e, { clip: c.id })} onClick={() => { useS.setState({ activeId: c.id }); onCut(null); onSeek(c.start); }}>{(c.end - c.start) * pps > 26 ? c.partNumber : ''}</button>))}</div>
      {!razor && points.map((p) => (p.time < t0 || p.time > t1 ? null : <div key={p.rightId} role="button" tabIndex={-1} aria-label={`Cut at ${formatTime(p.time)}`} title={`Cut at ${formatTime(p.time)}. Drag to move.`} className={`cut ${cut?.rightId === p.rightId ? 'on' : ''}`} style={{ left: p.time * pps }}
        onPointerDown={(e) => { if (e.button) return; onCut(p); const now = useS.getState().time; v.drag(e, { move: (dx) => { const t = snap(p.time + dx / pps, [now]); editClips((cs) => moveCut(cs, p, t, source.info), { key: `cut${p.rightId}` }); onSeek(Math.max(0, t)); } }); }} />))}
      {markers.map((m) => (m.time < t0 || m.time > t1 ? null : <Flag key={m.id} m={m} x={m.time * pps} onSeek={() => onSeek(m.time)} onMenu={onMenu} />))}
      <div className="playhead" style={{ left: time * pps }} />
    </div></div>;
}

/** Clips in the order they play, at their finished length, with tracks for text, sound and music. `time` and `onSeek` use that finished time. */
export function EditTimeline({ source, clips, zoom, onZoom, onSeek, onMenu, onRazor, time, onSound }: TimelineProps & { time: number; onSound: () => void }) {
  const seq = useMemo(() => sequence(clips), [clips]), v = useView(seq.total, time, zoom, onZoom), { pps, t0, t1, left, w } = v, doc = useS((s) => s.doc), activeId = useS((s) => s.activeId), selected = useS((s) => s.selected), razor = useS((s) => s.razor), data = useWave(source), [drop, setDrop] = useState<number | null>(null), i = source.info, track = useS((s) => s.assets.find((a) => a.id === s.doc.music.assetId)), rate = fromFrame(1, i);
  const marks = useMemo(() => doc.markers.flatMap((m) => { const x = seq.items.find((y) => !y.clip.fx.freeze && m.time >= y.clip.start && m.time < y.clip.end); return x ? [{ m, at: x.start + (x.clip.fx.reverse ? x.clip.end - m.time : m.time - x.clip.start) / x.clip.fx.speed }] : []; }), [doc.markers, seq]);
  const snap = (t: number, points: number[]) => (useS.getState().snap ? snapTo(t, points, NEAR / pps) : t), edges = () => [...seq.items.map((x) => x.start), seq.total, ...marks.map((m) => m.at)], later = (t: number) => requestAnimationFrame(() => onSeek(t));
  const scrub = (e: React.PointerEvent) => v.drag(e, { now: true, move: (_, m) => onSeek(snap(v.at(m.clientX), edges())) });
  // During a transition the next clip covers the end of this one, so its bars stop where the next begins and the edge stays reachable.
  const shown = (x: SeqItem) => x.dur - (seq.items[x.index + 1]?.lead ?? 0);
  const seen = seq.items.filter((x) => x.start + x.dur >= t0 && x.start <= t1), text = seen.map((x) => ({ x, layers: x.dur * pps > 46 ? resolveDesign(doc.shared, x.clip.overrides).layers.filter((l) => l.visible && (l.kind !== 'part' || x.clip.showLabel)).slice(-3).reverse() : [] })), rows = Math.max(1, ...text.map((t) => t.layers.length));
  const body = (e: React.PointerEvent, x: SeqItem) => {
    if (e.button) return; const t = v.at(e.clientX); if (razor) { e.preventDefault(); return onRazor(sourceTime(x.clip, Math.max(0, t - x.start)), x.clip.id); }
    const where = (m: PointerEvent) => { const p = v.at(m.clientX); let n = seq.items.findIndex((y) => p < y.start + y.dur / 2); if (n < 0) n = seq.items.length; return n; };
    v.drag(e, { move: (_, m) => setDrop(where(m)), up: (moved, m) => {
      setDrop(null); if (m.type === 'pointercancel') return;
      if (moved) { const s = useS.getState(), ids = s.selected.has(x.clip.id) ? s.selected : new Set([x.clip.id]), n = where(m); let k = n; while (k < clips.length && ids.has(clips[k].id)) k++; useS.setState({ activeId: x.clip.id }); editClips((cs) => reorder(cs, ids, cs[k]?.id ?? null)); return; }
      if (e.ctrlKey) { const s = new Set(useS.getState().selected); if (s.has(x.clip.id)) s.delete(x.clip.id); else s.add(x.clip.id); useS.setState({ selected: s }); return; }
      if (selected.size) useS.setState({ selected: new Set() }); if (mediaId) useS.setState({ mediaId: null, panel: '' }); onSeek(Math.min(t, x.start + x.dur - 0.001));
    } });
  };
  const trim = (e: React.PointerEvent, x: SeqItem, side: 'left' | 'right') => {
    const c = x.clip, end = x.start + x.dur, points = [...marks.map((m) => m.at), time], key = `trim${side}${c.id}`; useS.setState({ activeId: c.id });
    v.drag(e, { move: (dx) => {
      const p = side === 'right' ? snap(end + dx / pps, points) : x.start + dx / pps, d = p - (side === 'right' ? end : x.start);
      if (c.fx.freeze) { const freeze = Math.max(0.1, Math.min(60, c.fx.freeze + d)); patchClip(c.id, { fx: { ...c.fx, freeze } }, key); return later(x.start + freeze - rate); }
      const edge = (side === 'left') !== c.fx.reverse ? 'start' : 'end'; if (!editClips((cs) => trimEdge(cs, c.id, edge, c[edge] + (c.fx.reverse ? -d : d) * c.fx.speed, i.duration, i), { key })) return;
      const now = useS.getState().doc.clips.find((y) => y.id === c.id)!; later(side === 'left' ? x.start : x.start + outDuration(now) - rate);
    } });
  };
  const fx = (c: Clip, p: Partial<ClipFx>, key: string) => patchClip(c.id, { fx: { ...c.fx, ...p } }, key);
  const setLayer = (c: Clip, l: TextLayer, p: Partial<TextLayer>) => edit((d) => { const f = (ls: TextLayer[]) => ls.map((y) => (y.id === l.id ? { ...y, ...p } : y)); return c.overrides.layers ? { ...d, clips: d.clips.map((y) => (y.id === c.id ? { ...y, overrides: { ...y.overrides, layers: f(y.overrides.layers!) } } : y)) } : { ...d, shared: { ...d.shared, layers: f(d.shared.layers) } }; }, `time${l.id}`);
  const layerDrag = (e: React.PointerEvent, x: SeqItem, l: TextLayer, side: 'from' | 'to' | 'both') => { if (l.locked || (side === 'both' && l.from == null && l.to == null)) return; const a = Math.min(l.from ?? 0, x.dur - 0.1), b = Math.min(l.to ?? x.dur, x.dur), r = (n: number) => Math.round(n * 20) / 20; v.drag(e, { move: (dx) => { const d = dx / pps; if (side === 'from') setLayer(x.clip, l, { from: r(Math.max(0, Math.min(b - 0.1, a + d))), to: l.to ?? null }); else if (side === 'to') { const t = r(Math.max(a + 0.1, Math.min(x.dur, b + d))); setLayer(x.clip, l, { from: l.from ?? null, to: t >= x.dur - 0.03 ? null : t }); } else { const n = Math.max(0, Math.min(x.dur - (b - a), a + d)); setLayer(x.clip, l, { from: r(n), to: r(n + b - a) }); } } }); };
  const cues = doc.subtitles.cues, extra = useMemo(() => {
    const all = placedMedia(seq), rows = (kind: ClipMedia['kind']) => { const ends: number[] = [], row = new Map<string, number>(); for (const p of all.filter((y) => y.item.kind === kind).sort((a, b) => a.time - b.time)) { let r = ends.findIndex((z) => z <= p.time + 0.01); if (r < 0) r = ends.length; ends[r] = p.time + p.item.dur; row.set(p.item.id, r); } return { row, n: ends.length }; };
    return { video: rows('video'), audio: rows('audio') };
  }, [seq]), said = useMemo(() => seq.items.flatMap((x) => cuePieces(x.clip, cues).map((p) => ({ x, ...p }))), [seq, cues]);
  const mediaId = useS((s) => (s.panel === 'media' ? s.mediaId : null)), cueId = useS((s) => (s.panel === 'subs' ? s.cueId : null)), assets = useS((s) => s.assets), len = (m: ClipMedia) => assets.find((a) => a.id === m.assetId)?.duration || m.in + m.dur;
  const mediaDrag = (e: React.PointerEvent, x: SeqItem, m: ClipMedia, side: 'l' | 'r' | 'all') => {
    const T = x.start + m.at, points = [...edges(), time], put = (n: ClipMedia, t: number) => editClips((cs) => placeMedia(cs, sequence(cs), n, t), { key: `mv${side}${m.id}` });
    v.drag(e, { steady: true, move: (dx) => {
      const d = dx / pps; if (side === 'l') { const t = Math.max(0, T - m.in, Math.min(T + m.dur - 0.1, snap(T + d, points))); return put({ ...m, in: m.in + t - T, dur: m.dur - (t - T) }, t); }
      if (side === 'r') return put({ ...m, dur: Math.max(0.1, Math.min(len(m) - m.in, snap(T + m.dur + d, points) - T)) }, T);
      const a = snap(T + d, points), b = snap(T + m.dur + d, points) - m.dur; put(m, Math.max(0, Math.min(seq.total - 0.1, a !== T + d ? a : b)));
    }, up: () => useS.setState({ mediaId: m.id, panel: 'media' }) });
  };
  const cueDrag = (e: React.PointerEvent, x: SeqItem, q: Cue, side: 'l' | 'r' | 'all') => {
    const f = x.clip.fx, start = (side === 'l') !== f.reverse; v.drag(e, { steady: true, move: (dx) => {
      if (f.freeze) return; const d = (dx / pps) * f.speed * (f.reverse ? -1 : 1), r = (n: number) => Math.round(n * 1000) / 1000; if (side === 'all') { const s = Math.max(0, Math.min(i.duration - (q.end - q.start), q.start + d)); return patchCue(q.id, { start: r(s), end: r(s + q.end - q.start) }, 'drag'); }
      patchCue(q.id, start ? { start: r(Math.max(0, Math.min(q.end - 0.1, q.start + d))) } : { end: r(Math.min(i.duration, Math.max(q.start + 0.1, q.end + d))) }, 'drag');
    }, up: () => { useS.setState({ cueId: q.id, panel: 'subs' }); const now = useS.getState().doc.subtitles.cues.find((c) => c.id === q.id), p = now && cuePieces(x.clip, [now])[0]; if (p) onSeek(x.start + p.from + 0.001); } });
  };
  const extras = (kind: 'video' | 'audio', h: number) => { const { row, n } = extra[kind], I = kind === 'video' ? VideoIcon : Mic; return n ? lane(kind === 'video' ? 'over' : 'voice', n * h + 4, seen.flatMap((x) => x.clip.media.filter((m) => m.kind === kind).map((m) => {
    const p = mediaWindow(m, x.dur); if (!p) return null; const to = Math.min(p.to, shown(x)), W = (to - p.from) * pps, first = m.at >= -0.01, last = m.at + m.dur <= x.dur + 0.02, a = assets.find((y) => y.id === m.assetId); if (W < 1) return null;
    return <div key={`${x.clip.id}${m.id}`} role="button" tabIndex={-1} aria-label={`${a?.name ?? 'Missing file'} on the timeline`} className={`tmedia ${kind} ${mediaId === m.id ? 'active' : ''} ${first ? 'first' : ''} ${last ? 'last' : ''}`} style={{ left: (x.start + p.from) * pps, width: Math.max(3, W), top: 2 + (row.get(m.id) ?? 0) * h, height: h - 2 }} title={`${a?.name ?? 'Missing file'}. Drag to move, drag an edge to trim, click for settings.`} onPointerDown={(e) => mediaDrag(e, x, m, 'all')}>
      {first && W > 40 && <span><I size={11} aria-hidden />{a?.name ?? 'Missing file'}</span>}{first && W > 20 && <div className="edge l" onPointerDown={(e) => mediaDrag(e, x, m, 'l')} />}{last && W > 20 && <div className="edge r" onPointerDown={(e) => mediaDrag(e, x, m, 'r')} />}</div>; }))) : null; };
  let drawn = -9; // Zoomed out, subtitles are closer than a pixel, so only some are drawn.
  const extraH = (extra.video.n ? extra.video.n * 26 + 4 : 0) + (extra.audio.n ? extra.audio.n * 22 + 4 : 0) + (cues.length ? 22 : 0);
  const at = (x: SeqItem): [number, number] => [Math.max(0, left - x.start * pps - 40), Math.min(x.dur * pps, left + w - x.start * pps + 40)], sound = !!i.acodec;
  const lane = (n: string, h: number, kids: ReactNode) => <div className={`lane ${n}`} style={{ height: h }} onPointerDown={scrub}>{kids}</div>;
  return <div className={`timeline edit ${razor ? 'razor' : ''}`} ref={v.box} onScroll={(e) => v.setLeft(e.currentTarget.scrollLeft)}>
    <div className="tl-inner" style={{ width: v.width, height: 22 + 62 + rows * 18 + 6 + (sound ? 42 : 0) + 24 + extraH }}>
      <Ruler v={v} total={seq.total} onDown={scrub} />
      {lane('video', 62, seen.map((x) => { const c = x.clip, W = shown(x) * pps, [p, q] = at(x), on = c.id === activeId; if (W < 2 && !on) return null; return <div key={c.id} role="button" tabIndex={-1} aria-label={`${c.name} on the timeline`} className={`tclip ${on ? 'active' : ''} ${selected.has(c.id) ? 'sel' : ''}`} style={{ left: x.start * pps, width: Math.max(2, W - 1), borderWidth: W < 16 ? 1 : 2 }} title={`${c.name}, ${formatTime(x.dur)} long. Drag to move, drag an edge to trim, right-click for more.`} onPointerDown={(e) => body(e, x)} onContextMenu={(e) => onMenu(e, { clip: c.id })}>
        {source.thumbs > 0 && W > 4 && <div className="pics">{tiles(p, q, W).map((n) => <Thumb key={n} s={source} i={n} t={sourceTime(c, Math.min(x.dur, ((n + 0.5) * 72) / pps))} />)}</div>}
        {W > 34 && <span className="cap"><b>{W > 90 ? (c.showLabel ? clipLabel(c, doc.numbering).split('\n')[0] : c.name) : c.partNumber}</b>{c.fx.freeze > 0 && <Snowflake size={11} aria-label="Freeze frame" />}{c.fx.reverse && <Rewind size={11} aria-label="Plays backwards" />}{!c.fx.freeze && c.fx.speed !== 1 && <i><FastForward size={11} aria-hidden />{Math.round(c.fx.speed * 100) / 100}×</i>}</span>}
        {W > 24 && !razor && <>{!c.fx.freeze && <div className="edge l" aria-label={`Trim start of ${c.name}`} onPointerDown={(e) => trim(e, x, 'left')} />}<div className="edge r" aria-label={`Trim end of ${c.name}`} onPointerDown={(e) => trim(e, x, 'right')} /></>}</div>; }))}
      {!razor && seen.map((x) => { const p = seq.items[x.index - 1]; if (!p || Math.min(p.dur, x.dur) * pps < 56) return null; return <button key={`j${x.clip.id}`} type="button" className={`joint ${x.lead ? 'on' : ''}`} style={{ left: (x.start + x.lead / 2) * pps, ...(x.lead ? { width: Math.max(20, x.lead * pps) } : {}) }} aria-label={`Transition after ${p.clip.name}`} title={x.lead ? 'Change the transition' : 'Add a transition here'} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => onMenu(e, { join: p.clip.id })}><Blend size={12} /></button>; })}
      {extras('video', 26)}
      {lane('text', rows * 18 + 6, text.flatMap(({ x, layers }) => layers.map((l, n) => { const a = Math.min(l.from ?? 0, x.dur), b = Math.min(l.to ?? x.dur, shown(x)), own = !!x.clip.overrides.layers, W = (b - a) * pps - 2; return b <= a ? null : <div key={`${x.clip.id}${l.id}`} className={`tlayer ${l.kind}`} style={{ left: (x.start + a) * pps, width: Math.max(4, W), top: 3 + n * 18 }} title={`${l.name}. Drag to change when it shows${own ? ' in this clip' : ' in every clip that uses the shared design'}. Double-click to edit it in Design.`} onPointerDown={(e) => layerDrag(e, x, l, 'both')} onDoubleClick={() => { useS.setState({ activeId: x.clip.id, scope: own ? 'clip' : 'shared' }); go('design'); }}>
        <span>{l.kind === 'text' ? l.text.split('\n')[0] : l.name}</span>{W > 24 && !l.locked && <><div className="edge l" onPointerDown={(e) => layerDrag(e, x, l, 'from')} /><div className="edge r" onPointerDown={(e) => layerDrag(e, x, l, 'to')} /></>}</div>; })))}
      {cues.length > 0 && lane(`subs ${doc.subtitles.visible ? '' : 'off'}`, 22, said.map(({ x, cue, from, to }, n) => { if (!n) drawn = -9; const l = (x.start + from) * pps, W = (Math.min(to, shown(x)) - from) * pps - 1; if (x.start + to < t0 || x.start + from > t1 || W <= -1 || (W < 3 && l < drawn + 3)) return null; drawn = l; return <div key={`${x.clip.id}${cue.id}`} className={`tcue ${cueId === cue.id ? 'active' : ''}`} style={{ left: l, width: Math.max(1, W) }} title={`${cue.text}\nDrag to move, drag an edge to change its length, click to edit.`} onPointerDown={(e) => cueDrag(e, x, cue, 'all')}>{W > 22 && <span>{cue.text}</span>}{W > 22 && !x.clip.fx.freeze && <><div className="edge l" onPointerDown={(e) => cueDrag(e, x, cue, 'l')} /><div className="edge r" onPointerDown={(e) => cueDrag(e, x, cue, 'r')} /></>}</div>; }))}
      {sound && lane('audio', 42, seen.map((x) => { const c = x.clip, W = shown(x) * pps, [p, q] = at(x), big = W > 60 && !c.fx.freeze, y = 38 * (1 - c.fx.volume / 2); return W < 3 ? null : <div key={c.id} className={`taudio ${c.id === activeId ? 'active' : ''}`} style={{ left: x.start * pps, width: W - 1 }}>
        {data && !c.fx.freeze && c.fx.volume > 0 && q > p && <Wave data={data} left={p} w={q - p} h={38} gain={c.fx.volume} at={(z) => sourceTime(c, (p + z) / pps)} dep={`${p} ${pps} ${c.start} ${c.end} ${c.fx.speed} ${c.fx.reverse}`} />}
        {big && <><svg width={W} height="38" aria-hidden="true"><path d={`M0 0L${c.fx.audioIn * pps} 0L0 38ZM${W} 0L${W - c.fx.audioOut * pps} 0L${W} 38Z`} /></svg>
          <div className="vol" style={{ top: y - 3 }} title={`Volume ${Math.round(c.fx.volume * 100)}%. Drag up or down.`} aria-label={`Volume of ${c.name}`} onPointerDown={(e) => { const y0 = e.clientY, v0 = c.fx.volume; useS.setState({ activeId: c.id }); v.drag(e, { now: true, move: (_, m) => { const n = Math.max(0, Math.min(2, v0 + ((y0 - m.clientY) / 38) * 2)); fx(c, { volume: Math.abs(n - 1) < 0.06 ? 1 : Math.round(n * 100) / 100 }, `vol${c.id}`); } }); }} />
          <div className="fade" style={{ left: c.fx.audioIn * pps }} title="Drag to fade the sound in" aria-label={`Fade in ${c.name}`} onPointerDown={(e) => { const f = c.fx.audioIn; v.drag(e, { move: (dx) => fx(c, { audioIn: Math.round(Math.max(0, Math.min(10, x.dur / 2, f + dx / pps)) * 20) / 20 }, `fi${c.id}`) }); }} />
          <div className="fade" style={{ left: W - c.fx.audioOut * pps }} title="Drag to fade the sound out" aria-label={`Fade out ${c.name}`} onPointerDown={(e) => { const f = c.fx.audioOut; v.drag(e, { move: (dx) => fx(c, { audioOut: Math.round(Math.max(0, Math.min(10, x.dur / 2, f - dx / pps)) * 20) / 20 }, `fo${c.id}`) }); }} /></>}</div>; }))}
      {extras('audio', 22)}
      <div className="lane music" style={{ height: 24 }}>{doc.music.assetId ? seen.map((x) => <button type="button" key={x.clip.id} className={`tmusic ${x.clip.fx.music ? '' : 'off'}`} style={{ left: x.start * pps, width: Math.max(1, x.dur * pps) }} title={`${track?.name ?? 'Music'}: ${x.clip.fx.music ? 'on' : 'off'} in ${x.clip.name}. Click for music settings, double-click to turn it ${x.clip.fx.music ? 'off' : 'on'} here.`} onClick={() => { if (activeId !== x.clip.id) useS.setState({ activeId: x.clip.id }); onSound(); }} onDoubleClick={() => fx(x.clip, { music: !x.clip.fx.music }, '')} />) : null}
        <button type="button" className="mname" style={{ left: left + 8 }} onClick={onSound}><Music size={12} />{doc.music.assetId ? track?.name ?? 'Missing music file' : 'Add music'}</button></div>
      {drop !== null && <div className="dropline" style={{ left: (seq.items[drop]?.start ?? seq.total) * pps }} />}
      {marks.map(({ m, at: t }) => (t < t0 || t > t1 ? null : <Flag key={m.id} m={m} x={t * pps} onSeek={() => onSeek(t)} onMenu={onMenu} />))}
      <div className="playhead" style={{ left: time * pps }} />
    </div></div>;
}
