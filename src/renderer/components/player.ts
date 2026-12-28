import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'; import type { Clip, SourceMedia } from '../../shared/types'; import { fpsOf, fromFrame } from '../../shared/time'; import { fadeAt, musicPosition, outDuration } from '../../shared/fx'; import { clipTime, itemAt, sequence, sourceTime, type SeqItem } from '../../shared/sequence'; import { duckAt, mediaWindow } from '../../shared/media'; import { call } from '../bridge'; import { active, useS } from '../store';
// Volume above 100% needs a gain node; a media element can only be connected once.
let audio: AudioContext | null = null; const gains = new WeakMap<HTMLMediaElement, GainNode>();
function gain(el: HTMLMediaElement, v: number) { audio ??= new AudioContext(); let g = gains.get(el); if (!g) { g = audio.createGain(); audio.createMediaElementSource(el).connect(g).connect(audio.destination); gains.set(el, g); } if (audio.state === 'suspended') void audio.resume(); g.gain.value = v; }
let music: HTMLAudioElement | null = null, musicId = '';
const stopMusic = () => { if (music && !music.paused) music.pause(); };
/** Sound of added videos and recordings, one element per item. The pictures are separate, silent elements in the preview. */
const sounds = new Map<string, { el: HTMLAudioElement; asset: string }>();
const stopTracks = () => sounds.forEach((s) => { if (!s.el.paused) s.el.pause(); });
const dropSound = (id: string) => { const s = sounds.get(id)!; s.el.pause(); s.el.removeAttribute('src'); s.el.load(); gains.get(s.el)?.disconnect(); sounds.delete(id); };
function playTracks(list: { c: Clip; t: number; mix: number }[]) {
  const on = new Map<string, { asset: string; at: number; v: number; wait: boolean }>();
  for (const { c, t, mix } of list) for (const m of c.media) { const w = m.volume > 0 ? mediaWindow(m, outDuration(c)) : null; if (!w || t < w.from - 2 || t >= w.to) continue; const old = on.get(m.id), wait = t < w.from; if (old && !old.wait && wait) continue; on.set(m.id, { asset: m.assetId, at: wait ? w.in : m.in + t - m.at, v: (old && !old.wait ? old.v : 0) + mix * m.volume, wait }); }
  for (const [id, s] of sounds) { if (!on.has(id) && !s.el.paused) s.el.pause(); if (!on.has(id) && sounds.size > 12) dropSound(id); }
  for (const [id, o] of on) {
    if (sounds.get(id) && sounds.get(id)!.asset !== o.asset) dropSound(id); let s = sounds.get(id); if (!s) { s = { el: new Audio(`/media/play/${o.asset}`), asset: o.asset }; s.el.preload = 'auto'; sounds.set(id, s); } const { el } = s;
    if (el.readyState > 0 && !el.seeking && Math.abs(el.currentTime - o.at) > (o.wait ? 0.02 : 0.15)) el.currentTime = o.at; if (o.wait) { if (!el.paused) el.pause(); continue; } gain(el, useS.getState().vol * o.v); if (el.paused && !el.ended) void el.play().catch(() => {});
  }
}
const stopSound = () => { stopMusic(); stopTracks(); };
/** The clip whose edits apply at source time `t`: the current clip when it covers that moment, otherwise the first that does. */
export function clipAt(t: number): Clip | null { const s = useS.getState(), a = active(s), has = (c: Clip) => t >= c.start - 0.001 && t < c.end - 0.001; return a && has(a) ? a : s.doc.clips.find((c) => !c.fx.freeze && has(c)) ?? null; }
/** Speed, volume and fades of one clip, `t` seconds in. `mix` is its share during a transition. */
function clipSound(v: HTMLVideoElement, c: Clip | null, t: number, mix = 1) {
  const fx = c?.fx, rate = fx?.speed ?? 1; if (v.playbackRate !== rate) v.playbackRate = rate;
  gain(v, useS.getState().vol * mix * (fx ? fx.volume * fadeAt(t, outDuration(c!), fx.audioIn, fx.audioOut) * duckAt(c!.media, outDuration(c!), t) : 1));
}
/** Keeps the music at `t` seconds into a file that lasts `dur`. */
function playMusic(on: boolean, t: number, dur: number, duck = 1) {
  const { vol, doc } = useS.getState(), m = doc.music; if (!on || !m.assetId) return stopMusic();
  music ??= new Audio(); if (musicId !== m.assetId) { music.src = `/media/asset/${m.assetId}`; musicId = m.assetId; } music.loop = m.loop;
  const p = musicPosition(m, t, Number.isFinite(music.duration) ? music.duration : 0); if (p === null) return stopMusic();
  if (music.readyState > 0 && Math.abs(music.currentTime - p) > 0.3) music.currentTime = p; gain(music, vol * m.volume * duck * fadeAt(t, dur, 0, m.fadeOut)); if (music.paused) void music.play().catch(() => {});
}
// The browser cannot play these two at all, so a clock drives them.
const clocked = (c: Clip) => c.fx.freeze > 0 || c.fx.reverse;
/**
 * Video control shared by the editor and the designer. Times are aligned to the frame on screen.
 * Without `clips` it plays the source video. With `clips` it plays them in order as the finished video would. Clips take turns on
 * two video elements, so the next one is ready before it is needed and both can show during a transition. `layout` must change
 * when the page replaces those elements.
 */
export function usePlayer(source: SourceMedia | null, clips: Clip[] | null = null, all = false, layout = '') {
  const a = useRef<HTMLVideoElement>(null), b = useRef<HTMLVideoElement>(null), els = [a, b] as [RefObject<HTMLVideoElement | null>, RefObject<HTMLVideoElement | null>], [playing, setPlaying] = useState(false), [failed, setFailed] = useState(false), activeId = useS((s) => s.activeId);
  const seq = useMemo(() => (clips?.length ? sequence(clips) : null), [clips]), live = useRef(seq); live.current = seq;
  const st = useRef({ cur: 0, p: 0, id: '', on: false, raf: 0, last: 0, seq: null as typeof seq }).current, frame = source ? fromFrame(1, source.info) : 0.04, isAll = useRef(all); isAll.current = all;
  const shown = (t: number) => Math.min(source!.info.duration, fromFrame(Math.floor(t * fpsOf(source!.info) + 0.01), source!.info));
  const slot = (i: number) => (isAll.current ? els[i % 2] : a).current;
  /** Where the element must be to show a clip `t` seconds in. A quarter frame early or late never shows the wrong frame. */
  const target = (c: Clip, t: number) => (c.fx.reverse && !c.fx.freeze ? Math.max(c.start + frame / 4, sourceTime(c, t) - frame * 0.75) : Math.min(sourceTime(c, t) + frame / 4, c.end - frame / 2));
  const put = (i: number, t: number) => { const v = slot(i), x = live.current!.items[i]; if (!v || !x) return; const to = Math.min(target(x.clip, Math.max(0, t)), source!.info.duration - 0.001); if (Math.abs(v.currentTime - to) > 0.002) v.currentTime = to; };
  const publish = (x: SeqItem) => { const t = Math.max(0, Math.min(x.dur, st.p - x.start)), c = x.clip, time = c.fx.freeze ? c.start : c.fx.reverse ? Math.max(c.start, Math.min(c.end, sourceTime(c, t))) : Math.max(c.start, shown(sourceTime(c, t) + frame * 0.02)); st.id = c.id; useS.setState(isAll.current ? { time, hold: c.fx.freeze ? t : 0, activeId: c.id } : { time, hold: c.fx.freeze ? t : 0 }); };
  const stop = () => { st.on = false; cancelAnimationFrame(st.raf); setPlaying(false); a.current?.pause(); b.current?.pause(); stopSound(); };
  const seekSeq = useCallback((p: number) => {
    const s = live.current; if (!s) return; st.p = Math.max(0, Math.min(p, s.total)); const x = itemAt(s, st.p)!; st.cur = x.index; put(x.index, st.p - x.start);
    if (isAll.current) { const near = st.p < x.start + x.lead ? x.index - 1 : x.index + 1; if (s.items[near]) { if (near > x.index) slot(near)?.pause(); put(near, near < x.index ? st.p - s.items[near].start : 0); } }
    publish(x);
  }, [source?.id]);
  /** Goes to a source time: inside the current clip if it has it, otherwise the first clip that does. */
  const seek = useCallback((t: number) => {
    if (!source) return; const s = live.current;
    if (s) { const has = (x: SeqItem) => t >= x.clip.start - 0.001 && t < x.clip.end + 0.001, x = s.items[st.cur] && has(s.items[st.cur]) ? s.items[st.cur] : s.items.find((y) => !y.clip.fx.freeze && has(y)); return seekSeq(x ? x.start + Math.min(x.dur - 0.001, clipTime(x.clip, t)) : 0); }
    const v = a.current, c = Math.max(0, Math.min(t, source.info.duration)); if (v) v.currentTime = Math.min(c + 0.25 * frame, source.info.duration - 0.001); useS.setState({ time: c, hold: 0 });
  }, [source?.id, seekSeq]);
  const tick = (now: number) => {
    const s = live.current; if (!st.on || !s) return; const dt = Math.min(0.1, (now - st.last) / 1000); st.last = now; let x = s.items[st.cur]; if (!x) return stop();
    const run = (y: SeqItem, own: boolean) => {
      const v = slot(y.index); if (!v) return; const c = y.clip;
      if (clocked(c)) { if (!v.paused) v.pause(); if (own) st.p += dt; if (c.fx.reverse && !c.fx.freeze && !v.seeking) put(y.index, st.p - y.start); return; }
      if (v.paused && !v.ended && v.currentTime < c.end - frame / 2) void v.play().catch(() => {});
      if (own) st.p = v.ended || v.currentTime >= c.end - 0.01 ? y.start + y.dur : y.start + Math.max(0, clipTime(c, v.currentTime - frame / 4));
    };
    run(x, true); const next = s.items[st.cur + 1];
    if (st.p >= (next ? next.start : s.total) - 0.004) {
      if (!next) { stop(); seekSeq(isAll.current ? s.total : 0); return; }
      if (!next.lead) slot(x.index)?.pause(); st.cur++; x = next; st.p = Math.max(st.p, x.start); run(x, false);
    }
    const prev = s.items[st.cur - 1], k = x.lead ? Math.min(1, (st.p - x.start) / x.lead) : 1, v = slot(x.index); if (v) clipSound(v, x.clip, st.p - x.start, clocked(x.clip) ? 0 : k);
    if (prev && k < 1) { run(prev, false); const w = slot(prev.index); if (w) clipSound(w, prev.clip, st.p - prev.start, 1 - k); }
    else if (isAll.current && s.items[st.cur + 1]) { const w = slot(st.cur + 1); if (w) { if (!w.paused) w.pause(); if (!w.seeking) put(st.cur + 1, 0); } } else if (isAll.current) slot(st.cur + 1)?.pause();
    playMusic(x.clip.fx.music, st.p, s.total, duckAt(x.clip.media, x.dur, st.p - x.start)); playTracks([...(prev && k < 1 ? [{ c: prev.clip, t: st.p - prev.start, mix: 1 - k }] : []), { c: x.clip, t: st.p - x.start, mix: k }]); publish(x); st.raf = requestAnimationFrame(tick);
  };
  const tickRef = useRef(tick); tickRef.current = tick;
  const start = () => { st.on = true; st.last = performance.now(); setPlaying(true); cancelAnimationFrame(st.raf); const go = (n: number) => tickRef.current(n); st.raf = requestAnimationFrame(go); };
  // Edits, a newly chosen clip, or a change of view: stay at the same place in the clip where possible.
  useEffect(() => {
    if (!source) return; if (!seq) { if (st.seq) { stop(); st.seq = null; seek(useS.getState().time); } return; }
    const id = all ? activeId : seq.items[0].clip.id, x = seq.items.find((y) => y.clip.id === id); if (!st.seq) { a.current?.pause(); st.id = ''; }
    if (st.seq === seq && st.id === id) return; const fresh = !st.seq, same = st.id === id; st.seq = seq; if (!x) return seekSeq(0);
    const { time, hold } = useS.getState(), inside = time >= x.clip.start - 0.001 && time < x.clip.end + 0.001;
    seekSeq(x.start + ((same || fresh || !all) && inside ? Math.min(clipTime(x.clip, time, hold), Math.max(0, x.dur - 0.001)) : 0));
  }, [seq, activeId, all, source?.id]);
  useEffect(() => {
    const v = a.current, w = b.current; if (!v) return; let raf = 0;
    const loop = () => { if (live.current) return; const c = clipAt(v.currentTime); useS.setState({ time: shown(v.currentTime), hold: 0 }); const t = c ? (v.currentTime - c.start) / c.fx.speed : 0; clipSound(v, c, t); playMusic(!!c && c.fx.music, t, c ? outDuration(c) : 0, c ? duckAt(c.media, outDuration(c), t) : 1); playTracks(c && !c.fx.reverse && !c.fx.freeze ? [{ c, t, mix: 1 }] : []); raf = requestAnimationFrame(loop); };
    const pl = () => { if (live.current) return; setPlaying(true); cancelAnimationFrame(raf); raf = requestAnimationFrame(loop); }, pa = () => { cancelAnimationFrame(raf); if (live.current) return; setPlaying(false); stopSound(); };
    const ready = () => { setFailed(false); if (live.current) seekSeq(st.p); else v.currentTime = useS.getState().time + 0.25 * frame; };
    const bad = () => { setFailed(true); if (source && source.proxy === 'none' && !source.missing) void call('media.makeProxy', source.id).catch(() => {}); };
    v.addEventListener('play', pl); v.addEventListener('pause', pa); v.addEventListener('loadedmetadata', ready); v.addEventListener('error', bad); w?.addEventListener('loadedmetadata', ready); if (v.readyState > 0) ready();
    return () => { cancelAnimationFrame(raf); if (st.on) stop(); stopSound(); v.removeEventListener('play', pl); v.removeEventListener('pause', pa); v.removeEventListener('loadedmetadata', ready); v.removeEventListener('error', bad); w?.removeEventListener('loadedmetadata', ready); };
  }, [source?.id, source?.proxy, source?.missing, layout]);
  const toggle = useCallback(() => {
    const v = a.current; if (!v || !v.duration) return; const s = live.current;
    if (s) { if (st.on) return stop(); if (st.p >= s.total - 0.02) seekSeq(0); return start(); }
    if (v.paused) void v.play().catch(() => {}); else v.pause();
  }, [seek]);
  const step = useCallback((n: number) => { if (!source) return; const s = live.current; if (s) { if (st.on) stop(); const x = s.items[st.cur]; seekSeq(Math.round((st.p + (n * frame) / (x && !x.clip.fx.freeze ? x.clip.fx.speed : 1)) * 1e6) / 1e6); return; } a.current?.pause(); const f = Math.round(useS.getState().time * fpsOf(source.info)) + n; seek(fromFrame(f, source.info)); }, [seek, source?.id]);
  const src = !source || source.missing ? undefined : source.proxy === 'ready' ? `/media/proxy/${source.id}` : source.proxy === 'needed' ? undefined : `/media/source/${source.id}`;
  return { ref: a, refs: els, playing, failed, seek, seekSeq, toggle, step, src, seq };
}
export const typing = (e: KeyboardEvent) => { const t = e.target as HTMLElement; return !!t.closest?.('input:not([type=range]):not([type=checkbox]),textarea,select,[contenteditable],[role=dialog]'); };
