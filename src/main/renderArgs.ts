import type { ClipFx, ExportSettings, GpuReport, MediaInfo } from '../shared/types'; import type { TransitionKind } from '../shared/types'; import { colorSteps, defaultFx, fades, hasFrameEdit, outDuration } from '../shared/fx';
import type { VideoGeometry } from '../shared/design'; import { DUCK, DUCK_RAMP } from '../shared/media'; import { SLIDE, type LayerTiming } from '../shared/draw'; import { fpsOf } from '../shared/time';

export type Plan = 'gpu-scale' | 'hybrid' | 'cpu';
export const PLAN_LABEL: Record<Plan, string> = {
  'gpu-scale': 'NVIDIA decode + GPU scaling + NVENC (compositing on CPU)', hybrid: 'NVIDIA decode + NVENC (scaling and compositing on CPU)', cpu: 'CPU only (x264)',
};
export interface OverlayFile { path: string; anim: null | LayerTiming }
export interface MusicSpec { path: string; at: number; volume: number; loop: boolean; fadeOut: number }
/** An extra video or sound. Times are seconds in the finished clip, sizes are output pixels. */
export interface TrackSpec { path: string; from: number; to: number; in: number; volume: number; sound: boolean; duck: boolean; opacity: number; front: boolean; info: MediaInfo | null; box: { x: number; y: number; w: number; h: number } }
/** Subtitles as a list of pictures with their times. */
export interface SubtitleSpec { list: string; y: number }
export interface RenderSpec {
  info: MediaInfo; start: number; end: number; settings: ExportSettings; geo: VideoGeometry | null; overlays: OverlayFile[]; out: string; plan: Plan;
  fx?: ClipFx; music?: MusicSpec | null; tracks?: TrackSpec[]; subtitles?: SubtitleSpec | null;
  /** One piece of a joined video: whole frames, and always an uncompressed sound track, so pieces fit together exactly. */
  piece?: boolean;
  /** Frames kept apart for the transitions at each end of a joined piece. */
  ends?: { head: number; tail: number; headOut: string; tailOut: string };
}
/** Length of the rendered file. */
export function outputLength(r: Pick<RenderSpec, 'info' | 'settings' | 'start' | 'end' | 'fx' | 'piece'>): number {
  const d = outDuration({ start: r.start, end: r.end, fx: r.fx ?? defaultFx() }); if (!r.piece) return d;
  const [a, b] = outputRate(r.info, r.settings); return (Math.max(1, Math.round((d * a) / b)) * b) / a;
}
const isHdr = (i: MediaInfo) => i.colorTransfer === 'smpte2084' || i.colorTransfer === 'arib-std-b67';
const hd = (i: MediaInfo) => Math.max(i.width, i.height) >= 1280;
function matrix(i: MediaInfo): string {
  if (i.colorSpace === 'bt709') return 'bt709';
  if (/bt2020/.test(i.colorSpace)) return 'bt2020';
  if (/smpte170m|bt470bg/.test(i.colorSpace)) return 'smpte170m';
  return hd(i) ? 'bt709' : 'smpte170m';
}
const fullRange = (i: MediaInfo) => i.colorRange === 'pc' || i.pixFmt.startsWith('yuvj');

/** Best plan first. GPU scaling only pays off above 1080p, where it avoids copying large frames. */
export function choosePlans(i: MediaInfo, s: ExportSettings, g: GpuReport | null, hardware: boolean, fallback: boolean, disabled: ReadonlySet<Plan> = new Set(), fx: ClipFx = defaultFx()): Plan[] {
  const p: Plan[] = [];
  if (hardware && s.encoder === 'auto' && g?.nvenc) {
    const eightBit = i.pixFmt === 'yuv420p' && ['h264', 'hevc', 'vp9'].includes(i.vcodec);
    if (g.scaleCuda && !hasFrameEdit(fx) && eightBit && !i.rotation && !i.interlaced && !isHdr(i) && matrix(i) === 'bt709' && !fullRange(i) && i.width * i.height > 1920 * 1088) p.push('gpu-scale');
    p.push('hybrid');
  }
  const usable = fallback ? p.filter((x) => !disabled.has(x)) : p;
  if (!p.length || fallback) usable.push('cpu');
  return usable;
}
export function outputRate(i: MediaInfo, s: ExportSettings): [number, number] { return s.fps === 'source' ? [i.fpsNum, i.fpsDen] : [s.fps, 1]; }
const CQ = { high: 19, balanced: 23, small: 28 }, CRF = { high: 18, balanced: 21, small: 25 }, MAXR = { high: 20, balanced: 12, small: 6 };
export function estimateBytes(duration: number, s: ExportSettings): number {
  const mbps = (s.quality === 'bitrate' ? s.bitrateMbps * 1.2 : { high: 14, balanced: 8, small: 4 }[s.quality]) * (s.width / 1080) ** 2;
  return (duration * (mbps * 1e6 + (s.audio ? s.audioKbps * 1000 : 0))) / 8;
}
const f6 = (n: number) => n.toFixed(6);
/** Scales to 8-bit BT.709 whatever the file uses. */
const toSdr = (i: MediaInfo, w: number, h: number) => isHdr(i) ? [`scale=${w}:${h}:flags=bicubic`, 'zscale=t=linear:npl=100', 'format=gbrpf32le', 'zscale=p=bt709', 'tonemap=hable:desat=0', 'zscale=t=bt709:m=bt709:r=tv']
  : [`scale=${w}:${h}:flags=bicubic:in_color_matrix=${matrix(i)}:in_range=${fullRange(i) ? 'pc' : 'tv'}:out_color_matrix=bt709:out_range=tv`];

export function buildArgs(r: RenderSpec): string[] {
  const { info: i, settings: s, plan } = r, outW = s.width, outH = (s.width * 16) / 9, fx = r.fx ?? defaultFx(), dur = outputLength(r);
  const [n, d] = outputRate(i, s), rate = `${n}/${d}`, k = outW / 1080;
  // Seeking a quarter frame early makes frame selection immune to timestamp rounding.
  const ss = Math.max(0, r.start - 0.25 / fpsOf(i));
  const a = ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-progress', 'pipe:1', '-stats_period', '0.5'];
  if (plan !== 'cpu') a.push('-hwaccel', 'cuda');
  if (plan === 'gpu-scale') a.push('-hwaccel_output_format', 'cuda');
  a.push('-ss', f6(ss), '-t', f6(r.end - r.start), '-i', i.path);
  for (const o of r.overlays) a.push('-framerate', rate, '-i', o.path);

  const g = r.geo ?? { scaleW: 2, scaleH: 2, cropX: 0, cropY: 0, cropped: false, box: { x: 0, y: 0, w: 2, h: 2 } };
  const v: string[] = [], c = fx.crop;
  if (i.interlaced) v.push('bwdif=mode=send_frame');
  if (fx.speed !== 1) v.push(`setpts=PTS/${f6(fx.speed)}`);
  if (fx.freeze) v.push('trim=end_frame=1', 'setpts=0'); else v.push(`fps=${rate}:start_time=0`);
  if (c.l || c.t || c.r || c.b) v.push(`crop=w=max(2\\,floor(iw*${f6(1 - c.l - c.r)}/2)*2):h=max(2\\,floor(ih*${f6(1 - c.t - c.b)}/2)*2):x=floor(iw*${f6(c.l)}/2)*2:y=floor(ih*${f6(c.t)}/2)*2`);
  if (fx.rotate) v.push(fx.rotate === 90 ? 'transpose=clock' : fx.rotate === 270 ? 'transpose=cclock' : 'hflip,vflip');
  if (fx.flipH) v.push('hflip');
  if (fx.flipV) v.push('vflip');
  if (plan === 'gpu-scale') v.push(`scale_cuda=${g.scaleW}:${g.scaleH}:format=nv12`, 'hwdownload', 'format=nv12');
  else v.push(...toSdr(i, g.scaleW, g.scaleH));
  v.push('format=yuv420p');
  const color = colorSteps(fx);
  if (color.length) v.push('scale=in_color_matrix=bt709:in_range=tv:out_range=pc', 'format=gbrap', ...color.map((m) => `colorchannelmixer=${m.map((row, y) => row.map((x, k) => `${'rgb'[y]}${'rgba'[k]}=${f6(x)}`).join(':')).join(':')}`), 'scale=out_color_matrix=bt709:out_range=tv', 'format=yuv420p');
  if (fx.freeze) v.push('loop=loop=-1:size=1:start=0', `setpts=N*${d}/(${n}*TB)`, `fps=${rate}:start_time=0`, `trim=duration=${f6(dur + 0.5)}`);
  const [vin, vout] = fades(dur, fx.videoIn, fx.videoOut);
  if (vin) v.push(`fade=t=in:st=0:d=${f6(vin)}`);
  if (vout) v.push(`fade=t=out:st=${f6(dur - vout)}:d=${f6(vout)}`);
  if (g.cropped) v.push(`crop=${g.box.w}:${g.box.h}:${g.cropX}:${g.cropY}`);
  v.push('setsar=1', `pad=${outW}:${outH}:${g.box.x}:${g.box.y}:color=black`);
  const graph = [`[0:v:0]${v.join(',')}[b0]`], tracks = r.tracks ?? [], first = 1 + r.overlays.length; let last = 'b0', made = 0;
  const lay = (input: string, opts: string) => { const out = `b${++made}`; graph.push(`[${last}][${input}]overlay=${opts}[${out}]`); last = out; };
  for (const x of tracks) a.push('-ss', f6(x.in), '-t', f6(x.to - x.from + 0.2), '-i', x.path);
  if (r.subtitles) a.push('-f', 'concat', '-safe', '0', '-i', r.subtitles.list);
  const film = (front: boolean) => tracks.forEach((x, z) => {
    if (!x.info || x.front !== front) return; const lo = Math.round((x.from * n) / d), hi = Math.max(lo + 1, Math.round((x.to * n) / d)), T = (q: number) => f6(((q - 0.5) * d) / n);
    graph.push(`[${first + z}:v:0]${[...(x.info.interlaced ? ['bwdif=mode=send_frame'] : []), `fps=${rate}:start_time=0`, ...toSdr(x.info, x.box.w, x.box.h), 'setsar=1', 'format=yuva420p', ...(x.opacity < 1 ? [`colorchannelmixer=aa=${f6(x.opacity)}`] : []), `setpts=PTS+${f6((lo * d) / n)}/TB`].join(',')}[x${z}]`);
    lay(`x${z}`, `x=${x.box.x}:y=${x.box.y}:eof_action=repeat:format=yuv420:enable='gte(t,${T(lo)})*lt(t,${T(hi)})'`);
  });
  film(false);
  r.overlays.forEach((o, x) => {
    const f = ['scale=out_color_matrix=bt709:out_range=tv', 'format=yuva420p']; let y = '0', on = '';
    if (o.anim) {
      const from = o.anim.from ?? 0, to = Math.min(o.anim.to ?? dur, dur), t = Math.max(0.001, Math.min(o.anim.dur, (to - from) / 2));
      if (o.anim.from != null || o.anim.to != null) on = `:enable='gte(t,${f6(from)})*lt(t,${f6(to)})'`;
      if (o.anim.type !== 'none') f.push('loop=loop=-1:size=1:start=0', 'setpts=N', `trim=duration=${f6(dur + 1)}`, `fade=t=in:st=${f6(from)}:d=${f6(t)}:alpha=1`, `fade=t=out:st=${f6(Math.max(0, to - t))}:d=${f6(t)}:alpha=1`);
      if (o.anim.type === 'slide') y = `'if(lt(t,${f6(from + t)}),${SLIDE * k}*(1-(t-${f6(from)})/${f6(t)}),0)'`;
    }
    graph.push(`[${x + 1}:v]${f.join(',')}[o${x}]`); lay(`o${x}`, `x=0:y=${y}:eof_action=repeat:format=yuv420${on}`);
  });
  film(true);
  if (r.subtitles) { graph.push(`[${first + tracks.length}:v]scale=out_color_matrix=bt709:out_range=tv,format=yuva420p[sub]`); lay('sub', `x=0:y=${r.subtitles.y}:eof_action=repeat:format=yuv420`); }
  const sound = audioGraph(r, fx, dur, first, first + tracks.length + (r.subtitles ? 1 : 0)); a.push(...sound.inputs); graph.push(...sound.graph);
  // A joined piece with transitions is written as up to three files: its start, middle and end.
  const e = r.ends && (r.ends.head || r.ends.tail) ? r.ends : null, cuts: { v: string; a: string; out: string }[] = [];
  if (e) {
    const N = Math.round((dur * n) / d), at = (f: number) => Math.round((f * d * 48000) / n), segs = ([[0, e.head, e.headOut], [e.head, N - e.tail, r.out], [N - e.tail, N, e.tailOut]] as [number, number, string][]).filter(([x, y]) => y > x);
    graph.push(`[${last}]tpad=stop_mode=clone:stop_duration=1,split=${segs.length}${segs.map((_, x) => `[s${x}]`).join('')}`, `[aout]asplit=${segs.length}${segs.map((_, x) => `[t${x}]`).join('')}`);
    segs.forEach(([x, y, out], z) => { graph.push(`[s${z}]trim=start_frame=${x}:end_frame=${y},setpts=PTS-STARTPTS[sv${z}]`, `[t${z}]atrim=start_sample=${at(x)}:end_sample=${at(y)},asetpts=PTS-STARTPTS[sa${z}]`); cuts.push({ v: `[sv${z}]`, a: `[sa${z}]`, out }); });
  }
  a.push('-filter_complex', graph.join(';'));
  if (e) { for (const c of cuts) a.push('-map', c.v, ...(c.out === r.out ? encoder(s, plan, n, d) : ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '6', '-pix_fmt', 'yuv420p', ...BT709]), '-map', c.a, ...PCM, '-map_metadata', '-1', '-f', 'mov', c.out); return a; }
  a.push('-map', `[${last}]`, ...encoder(s, plan, n, d));
  if (sound.graph.length) a.push('-map', '[aout]', ...(r.piece ? PCM : ['-c:a', 'aac', '-b:a', `${s.audioKbps}k`, '-ar', '48000', '-ac', '2'])); else a.push('-an');
  a.push('-t', f6(dur), '-map_metadata', '-1', ...(r.piece ? ['-f', 'mov'] : ['-movflags', '+faststart', '-f', 'mp4']), r.out);
  return a;
}
const BT709 = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'], PCM = ['-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2'];
function encoder(s: ExportSettings, plan: Plan, n: number, d: number): string[] {
  const a: string[] = [];
  const gop = String(Math.max(2, Math.round((n / d) * 2)));
  const q = s.quality;
  if (plan === 'cpu') {
    a.push('-c:v', 'libx264', '-preset', 'fast', '-profile:v', 'high');
    if (q === 'bitrate') a.push('-b:v', `${s.bitrateMbps}M`, '-maxrate', `${s.bitrateMbps * 1.5}M`, '-bufsize', `${s.bitrateMbps * 2}M`); else a.push('-crf', String(CRF[q]), '-maxrate', `${MAXR[q]}M`, '-bufsize', `${MAXR[q] * 2}M`);
  } else {
    a.push('-c:v', 'h264_nvenc', '-preset', 'p5', '-tune', 'hq', '-profile:v', 'high', '-rc', 'vbr', '-spatial-aq', '1');
    if (q === 'bitrate') a.push('-b:v', `${s.bitrateMbps}M`, '-maxrate', `${s.bitrateMbps * 1.5}M`, '-bufsize', `${s.bitrateMbps * 2}M`); else a.push('-cq', String(CQ[q]), '-b:v', '0', '-maxrate', `${MAXR[q]}M`, '-bufsize', `${MAXR[q] * 2}M`);
  }
  a.push('-g', gop, '-pix_fmt', 'yuv420p', ...BT709);
  return a;
}
/** Blends the end of one piece with the start of the next. Both files last exactly `frames`. */
export function transitionArgs(from: string, to: string, kind: TransitionKind, frames: number, i: MediaInfo, s: ExportSettings, plan: Plan, out: string): string[] {
  const [n, d] = outputRate(i, s), len = f6((frames * d) / n), rate = `fps=${n}/${d}:start_time=0,format=yuv420p`;
  return ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-i', from, '-i', to, '-filter_complex', `[0:v]${rate}[a];[1:v]${rate}[b];[a][b]xfade=transition=${kind}:duration=${len}:offset=0,trim=end_frame=${frames},setsar=1[v];[0:a]afade=t=out:st=0:d=${len}:curve=tri[x];[1:a]afade=t=in:st=0:d=${len}:curve=tri[y];[x][y]amix=inputs=2:duration=longest:normalize=0[s]`,
    '-map', '[v]', ...encoder(s, plan, n, d), '-map', '[s]', ...PCM, '-map_metadata', '-1', '-f', 'mov', out];
}
/** FFmpeg reverses a clip in memory, so it is done in short chunks, last one first. */
export function reverseArgs(i: MediaInfo, start: number, frames: number, out: string): string[] {
  const at = Math.max(0, start - 0.25 / fpsOf(i)), len = (frames * i.fpsDen) / i.fpsNum;
  return ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-ss', f6(at), '-t', f6(len + 1), '-i', i.path, '-map', '0:v:0', '-an', '-vf', `${i.interlaced ? 'bwdif=mode=send_frame,' : ''}fps=${i.fpsNum}/${i.fpsDen}:start_time=0,tpad=stop_mode=clone:stop_duration=${f6(len)},trim=end_frame=${frames},reverse`, '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '6', '-f', 'mov', out];
}
/** Original sound with speed, volume and fades, mixed with the music and any added sounds. Those start at input `firstTrack`. */
function audioGraph(r: RenderSpec, fx: ClipFx, dur: number, firstTrack: number, next: number): { inputs: string[]; graph: string[] } {
  const inputs: string[] = [], graph: string[] = [], own = r.settings.audio && !!r.info.acodec && fx.volume > 0 && !fx.freeze, FMT = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo';
  const mix: string[] = [], quiet = (r.tracks ?? []).filter((x) => x.duck && x.sound && x.volume > 0).map((x) => `min(clip((t-${f6(x.from)})/${DUCK_RAMP}+1,0,1),clip((${f6(x.to)}-t)/${DUCK_RAMP}+1,0,1))`);
  const duck = quiet.length ? `,volume='1-${1 - DUCK}*${quiet.reduce((x, y) => `max(${x},${y})`)}':eval=frame` : ''; let loud = false;
  if (own) {
    const f = ['aresample=async=1:first_pts=0'], [i, o] = fades(dur, fx.audioIn, fx.audioOut);
    // One atempo step sounds best between half and double speed.
    for (let s = fx.speed; s !== 1;) { const x = Math.max(0.5, Math.min(2, s)); f.push(`atempo=${f6(x)}`); s = Math.abs(s / x - 1) < 1e-6 ? 1 : s / x; }
    f.push(FMT); if (fx.volume !== 1) f.push(`volume=${f6(fx.volume)}`);
    if (i) f.push(`afade=t=in:st=0:d=${f6(i)}:curve=tri`); if (o) f.push(`afade=t=out:st=${f6(dur - o)}:d=${f6(o)}:curve=tri`);
    graph.push(`[0:a:0]${f.join(',')},apad,atrim=duration=${f6(dur)}${duck}[a0]`); mix.push('[a0]'); loud ||= fx.volume > 1;
  }
  if (r.music) {
    const m = r.music, o = Math.min(m.fadeOut, dur); 
    // With -ss, FFmpeg loops back to the seek point. Skipping in the filter instead repeats the whole track.
    inputs.push(...(m.loop ? ['-stream_loop', '-1'] : ['-ss', f6(m.at)]), '-i', m.path);
    graph.push(`[${next}:a:0]asetpts=N/SR/TB,${m.loop && m.at > 0 ? `atrim=start=${f6(m.at)},asetpts=N/SR/TB,` : ''}${FMT},volume=${f6(m.volume)},apad,atrim=duration=${f6(dur)}${o > 0 ? `,afade=t=out:st=${f6(dur - o)}:d=${f6(o)}:curve=tri` : ''}${duck}[a1]`); mix.push('[a1]'); loud ||= m.volume > 1;
  }
  (r.tracks ?? []).forEach((x, z) => {
    if (!x.sound || x.volume <= 0) return; const wait = Math.round(x.from * 48000);
    graph.push(`[${firstTrack + z}:a:0]aresample=async=1:first_pts=0,${FMT},volume=${f6(x.volume)},atrim=duration=${f6(x.to - x.from)}${wait ? `,adelay=${wait}S:all=1` : ''},apad,atrim=duration=${f6(dur)}[c${z}]`); mix.push(`[c${z}]`); loud ||= x.volume > 1;
  });
  // The limiter only matters when boosted or mixed sound would clip.
  const LIM = 'alimiter=limit=0.98:level=0:latency=1';
  if (mix.length > 1) graph.push(`${mix.join('')}amix=inputs=${mix.length}:duration=longest:normalize=0,${LIM}[aout]`);
  else if (mix.length) graph.push(`${mix[0]}${loud ? LIM : 'anull'}[aout]`);
  else if (r.piece || (r.settings.audio && r.info.acodec)) graph.push(`anullsrc=r=48000:cl=stereo,atrim=duration=${f6(dur)}[aout]`);
  return { inputs, graph };
}
export function joinArgs(list: string, s: ExportSettings, out: string): string[] {
  return ['-hide_banner', '-nostdin', '-y', '-v', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'copy', '-c:a', 'aac', '-b:a', `${s.audioKbps}k`, '-map_metadata', '-1', '-movflags', '+faststart', '-f', 'mp4', out];
}
