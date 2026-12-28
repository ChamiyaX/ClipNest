import fs from 'node:fs'; import path from 'node:path'; import { randomUUID } from 'node:crypto'; import { EventEmitter } from 'node:events';
import type { Repo } from './repo'; import type { Transition } from '../shared/types'; import { overlap, sequence } from '../shared/sequence'; import { mediaBox, mediaWindow } from '../shared/media'; import { subSegments, type SubSegment } from '../shared/subtitles';
import type { Clip, ClipFx, ClipMedia, Design, TextLayer, ExportSettings, GpuReport, MediaInfo, MusicSettings, ProjectDoc, RenderJob, RenderQueueState } from '../shared/types';
import { assetIds, resolveDesign, videoGeometry } from '../shared/design'; import { defaultFx, editedSize, musicPosition, outDuration } from '../shared/fx'; import type { LayerTiming } from '../shared/draw'; import { layerText, clipLabel } from '../shared/numbering';
import { dataDir, ffmpegPath, freeSpace, safeName } from './paths'; import { run, ProcError } from './proc'; import { audioLength, probe } from './probe'; import { log } from './logger';
import { buildArgs, choosePlans, estimateBytes, joinArgs, outputLength, outputRate, reverseArgs, transitionArgs, PLAN_LABEL, type MusicSpec, type OverlayFile, type Plan, type RenderSpec, type SubtitleSpec, type TrackSpec } from './renderArgs';

export interface OverlaySpec { design: Design; texts: Record<string, string>; srcW: number; srcH: number; outW: number;
  /** Draw these subtitles instead of the design: pictures `from` to `to` of the list, all cropped to the same strip. */ sub?: { style: TextLayer; texts: string[]; from: number; to: number } }
export type OverlayRenderer = (s: OverlaySpec) => Promise<{ png: Uint8Array; anim: null | LayerTiming; y?: number }[]>;
interface Part { start: number; end: number; design: Design; texts: Record<string, string>; fx?: ClipFx; transition?: Transition | null; media?: ClipMedia[]; subs?: { style: TextLayer; lines: SubSegment[] } }
/** Everything a job needs, frozen when it is queued. `parts` is set for a joined video. */
interface Snapshot extends Part { sourceId: string; info: MediaInfo; music?: MusicSettings; parts?: Part[] }
export interface EnqueueCheck { count: number; estimate: number; free: number; collisions: number; outputDir: string; missingAssets: string[] }

export class RenderQueue extends EventEmitter {
  paused = false;
  private active = new Map<string, { ac: AbortController; progress: number; speed: string | null }>();
  private disabled = new Set<Plan>(); private stopping = false; private idle: (() => void)[] = [];
  gpu: GpuReport | null = null;
  constructor(private repo: Repo, private overlay: OverlayRenderer) {
    super();
    const { db } = repo;
    for (const r of db.all("SELECT id,output_path FROM render_jobs WHERE status='rendering'")) fs.rmSync(this.partial(r.output_path, r.id), { force: true });
    db.run("UPDATE render_jobs SET status='interrupted',error='The app closed while this clip was rendering.' WHERE status='rendering'");
    // Leftover work waits for the user instead of surprising them with a busy PC at startup.
    this.paused = !!db.get("SELECT 1 FROM render_jobs WHERE status='queued'");
  }
  setGpu(g: GpuReport) { this.gpu = g; this.disabled.clear(); this.emit('change'); }
  private partial = (out: string, id: string) => path.join(path.dirname(out), `.${id}.partial.mp4`);

  state(): RenderQueueState {
    return { paused: this.paused, jobs: this.repo.db.all('SELECT * FROM render_jobs WHERE hidden=0 ORDER BY created_at DESC, rowid DESC LIMIT 1000').map((r) => this.toJob(r)) };
  }
  history(): RenderJob[] { return this.repo.db.all("SELECT * FROM render_jobs WHERE status NOT IN('queued','rendering') ORDER BY finished_at DESC, rowid DESC LIMIT 1000").map((r) => this.toJob(r)); }
  job(id: string) { const r = this.repo.db.get('SELECT * FROM render_jobs WHERE id=?', id); return r ? this.toJob(r) : null; }
  private toJob(r: any): RenderJob {
    const a = this.active.get(r.id);
    return { id: r.id, projectId: r.project_id, projectName: r.project_name, clipId: r.clip_id, clipName: r.clip_name, label: r.label, partNumber: r.part_number, partTotal: r.part_total, duration: r.duration, status: r.status,
      progress: r.status === 'done' ? 1 : a?.progress ?? 0, speed: a?.speed ?? null, outputPath: r.output_path, outputExists: r.status === 'done' && fs.existsSync(r.output_path), error: r.error, processing: r.processing, warning: r.warning, size: r.size,
      createdAt: r.created_at, startedAt: r.started_at, finishedAt: r.finished_at, settings: JSON.parse(r.settings) };
  }
  outputDir(s: ExportSettings, projectName: string) { return s.outputDir ?? path.join(this.repo.settings().defaultOutputDir, safeName(projectName)); }
  private fileBase(s: ExportSettings, project: string, n: number, name: string) {
    return safeName(s.filePattern.replace(/\{(project|number|name)\}/g, (_, k) => (k === 'project' ? project : k === 'number' ? String(n).padStart(3, '0') : name)), 160);
  }
  private prepare(projectId: string, clipIds: string[]) {
    const p = this.repo.loadProject(projectId);
    if (!p.source) throw new Error('Import a video first.');
    if (p.source.missing) throw new Error('The source video has been moved or deleted. Relink it, then render again.');
    const ids = new Set(clipIds), clips = p.doc.clips.filter((c) => ids.has(c.id));
    if (!clips.length) throw new Error('Select at least one clip to render.');
    return { p, source: p.source, clips, dir: this.outputDir(p.doc.export, p.name) };
  }
  private joinedBase = (project: string) => safeName(`${project}_FULL`, 160);
  async check(projectId: string, clipIds: string[], join = false): Promise<EnqueueCheck> {
    const { p, clips, dir } = this.prepare(projectId, clipIds), s = p.doc.export, missing = new Set<string>();
    for (const c of clips) { const d = resolveDesign(p.doc.shared, c.overrides); for (const a of [...assetIds(d), ...(p.doc.music.assetId && c.fx.music ? [p.doc.music.assetId] : []), ...c.media.filter((m) => mediaWindow(m, outDuration(c))).map((m) => m.assetId)]) { const x = this.repo.assetById(a); if (!x || x.missing) missing.add(x?.name ?? 'Deleted file'); } }
    return { count: clips.length, outputDir: dir, missingAssets: [...missing], estimate: Math.round(clips.reduce((n, c) => n + estimateBytes(outDuration(c), s), 0) * (join ? 2 : 1)), free: await freeSpace(dir),
      collisions: join ? +fs.existsSync(path.join(dir, `${this.joinedBase(p.name)}.mp4`)) : clips.filter((c) => fs.existsSync(path.join(dir, `${this.fileBase(s, p.name, c.partNumber, c.name)}.mp4`))).length };
  }
  enqueue(projectId: string, clipIds: string[], join = false): number {
    const { p, source, clips, dir } = this.prepare(projectId, clipIds), s = p.doc.export;
    fs.mkdirSync(dir, { recursive: true });
    const reserved = new Set(this.repo.db.all("SELECT output_path o FROM render_jobs WHERE status IN('queued','rendering')").map((r) => r.o.toLowerCase()));
    const part = (c: Clip, doc: ProjectDoc): Part => { const design = resolveDesign(doc.shared, c.overrides), lines = doc.subtitles.visible ? subSegments(c, doc.subtitles.cues) : []; return { media: c.media, ...(lines.length ? { subs: { style: doc.subtitles.style, lines } } : {}), start: c.start, end: c.end, design, fx: c.fx, transition: c.transition, texts: Object.fromEntries(design.layers.map((l) => [l.id, layerText(l, c, doc.numbering)])) }; };
    this.repo.db.tx(() => {
      for (const c of join ? clips.slice(0, 1) : clips) {
        const base = join ? this.joinedBase(p.name) : this.fileBase(s, p.name, c.partNumber, c.name);
        let out = path.join(dir, `${base}.mp4`);
        for (let n = 2; reserved.has(out.toLowerCase()) || (s.collision === 'rename' && fs.existsSync(out)); n++) out = path.join(dir, `${base}_${n}.mp4`);
        reserved.add(out.toLowerCase());
        const snap: Snapshot = { ...part(c, p.doc), sourceId: source.id, info: source.info, music: p.doc.music, ...(join ? { parts: clips.map((x) => part(x, p.doc)) } : {}) };
        this.repo.db.run(`INSERT INTO render_jobs(id,project_id,project_name,clip_id,clip_name,label,part_number,part_total,duration,snapshot,settings,output_path,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,'queued',?)`,
          randomUUID(), p.id, p.name, ...(join ? ['joined', `${clips.length} clips joined`, p.name, 1, 1, sequence(clips).total] : [c.id, c.name, clipLabel(c, p.doc.numbering), c.partNumber, p.doc.numbering.total, outDuration(c)]), JSON.stringify(snap), JSON.stringify(s), out, Date.now());
      }
    });
    this.emit('change'); this.pump(); return join ? 1 : clips.length;
  }
  setPaused(v: boolean) { this.paused = v; this.emit('change'); this.pump(); }
  cancel(ids: string[]) {
    for (const id of ids) {
      this.repo.db.run("UPDATE render_jobs SET status='canceled',finished_at=? WHERE id=? AND status='queued'", Date.now(), id);
      this.active.get(id)?.ac.abort();
    }
    this.emit('change');
  }
  retry(ids: string[]) {
    for (const id of ids) {
      const r = this.repo.db.get("SELECT * FROM render_jobs WHERE id=? AND status IN('failed','canceled','interrupted')", id); if (!r) continue;
      const s: ExportSettings = JSON.parse(r.settings); let out: string = r.output_path;
      if (s.collision === 'rename') { const b = out.replace(/\.mp4$/, ''); for (let n = 2; fs.existsSync(out) || this.repo.db.get("SELECT 1 FROM render_jobs WHERE output_path=? AND id<>? AND status IN('queued','rendering')", out, id); n++) out = `${b}_${n}.mp4`; }
      this.repo.db.run("UPDATE render_jobs SET status='queued',error=NULL,warning=NULL,processing=NULL,finished_at=NULL,hidden=0,output_path=? WHERE id=?", out, id);
    }
    this.emit('change'); this.pump();
  }
  /** Clears finished rows from the queue view. History and output files are kept. */
  clearFinished() { this.repo.db.run("UPDATE render_jobs SET hidden=1 WHERE status NOT IN('queued','rendering')"); this.emit('change'); }
  get busy() { return this.active.size > 0; }
  hasQueued() { return !!this.repo.db.get("SELECT 1 FROM render_jobs WHERE status='queued'"); }
  async stop() { this.stopping = true; for (const a of this.active.values()) a.ac.abort(); if (this.active.size) await new Promise<void>((r) => this.idle.push(r)); }
  pump() {
    if (this.stopping || this.paused) return;
    const max = Math.max(1, Math.min(4, this.repo.settings().concurrency));
    while (this.active.size < max) {
      const r = this.repo.db.get("SELECT * FROM render_jobs WHERE status='queued' ORDER BY created_at,rowid LIMIT 1"); if (!r) return;
      this.repo.db.run("UPDATE render_jobs SET status='rendering',started_at=? WHERE id=?", Date.now(), r.id);
      const a = { ac: new AbortController(), progress: 0, speed: null }; this.active.set(r.id, a);
      void this.exec(r, a).finally(() => { this.active.delete(r.id); this.emit('change'); if (!this.active.size) { this.idle.forEach((f) => f()); this.idle = []; } this.pump(); });
      this.emit('change');
    }
  }
  private async music(m?: MusicSettings): Promise<{ set: MusicSettings; path: string; length: number } | null> {
    if (!m?.assetId || m.volume <= 0) return null; const x = this.repo.assetById(m.assetId);
    if (!x || x.missing) throw new Error('The background music file is missing. Find it in the Media Library or choose another one, then render again.');
    return { set: m, path: x.path, length: await audioLength(x.path) };
  }
  /** Extra videos and sounds that are visible or audible inside one clip. */
  private async tracks(p: Part, dur: number, s: ExportSettings, known: Map<string, MediaInfo | null>): Promise<TrackSpec[]> {
    const out: TrackSpec[] = [];
    for (const m of p.media ?? []) {
      const w = mediaWindow(m, dur); if (!w) continue; const x = this.repo.assetById(m.assetId); if (!x || x.missing) throw new Error(`An added video or sound is missing${x ? `: "${x.name}"` : ''}. Find it in the Media Library or remove it, then render again.`);
      if (!known.has(x.id)) known.set(x.id, m.kind === 'video' ? await probe(x.path) : null); const info = known.get(x.id)!;
      out.push({ path: x.path, ...w, volume: m.volume, sound: m.kind === 'audio' || !!info?.acodec, duck: m.duck, opacity: m.opacity, front: m.place === 'front', info, box: info ? mediaBox(m, info.displayWidth, info.displayHeight, s.width) : { x: 0, y: 0, w: 2, h: 2 } });
    }
    return out;
  }
  /** Draws each subtitle once, then lists the pictures with their times for FFmpeg. */
  private async subtitles(p: Part, dur: number, outW: number, tmp: string, n: number, signal: AbortSignal): Promise<SubtitleSpec | null> {
    if (!p.subs) return null; const { style, lines } = p.subs, texts = ['', ...new Set(lines.map((l) => l.text))], dir = path.join(tmp, `s${n}`); let y = 0; await fs.promises.mkdir(dir, { recursive: true });
    for (let from = 0; from < texts.length; from += 40) {
      const pics = await this.overlay({ design: p.design, texts: {}, srcW: 2, srcH: 2, outW, sub: { style, texts, from, to: Math.min(texts.length, from + 40) } }); signal.throwIfAborted();
      for (const [k, o] of pics.entries()) { y = o.y ?? 0; await fs.promises.writeFile(path.join(dir, `${from + k}.png`), o.png); }
    }
    const rows = ['ffconcat version 1.0'], add = (k: number, len: number) => rows.push(`file '${k}.png'`, 'option framerate 1000', `duration ${len.toFixed(6)}`); let t = 0;
    for (const l of lines) { if (l.from - t > 0.0005) { add(0, l.from - t); t = l.from; } if (l.to - t > 0.0005) { add(texts.indexOf(l.text), l.to - t); t = l.to; } }
    add(0, Math.max(0.1, dur - t)); const list = path.join(dir, 'list.txt'); await fs.promises.writeFile(list, rows.join('\n')); return { list, y };
  }
  /** Tries each plan in turn. Stops early when another plan could not help. */
  private async encode(id: string, spec: Omit<RenderSpec, 'plan'>, plans: Plan[], a: { ac: AbortController; progress: number; speed: string | null }, before: number, total: number, failed: Plan[]): Promise<{ used: Plan | null; err?: unknown }> {
    let err: unknown;
    for (const plan of plans) {
      try {
        let buf = '';
        await run(ffmpegPath(), buildArgs({ ...spec, plan }), { signal: a.ac.signal, onStdout: (d) => {
          buf += d; const lines = buf.split('\n'); buf = lines.pop()!;
          for (const l of lines) { const m = /^(out_time_us|speed)=\s*(\S+)/.exec(l); if (!m) continue; if (m[1] === 'speed') a.speed = m[2] === 'N/A' ? null : m[2]; else if (+m[2] >= 0) a.progress = Math.min(0.99, (before + +m[2] / 1e6) / total); }
          this.emit('progress', { id, progress: a.progress, speed: a.speed });
        } });
        return { used: plan };
      } catch (e) {
        if (a.ac.signal.aborted) throw e;
        err = e; const text = e instanceof ProcError ? e.stderr : ''; log('warn', 'render', `${id} ${plan} failed: ${text || e}`);
        if (/No space left|Permission denied/i.test(text)) break;
        if (!failed.includes(plan)) failed.push(plan);
      }
    }
    return { used: null, err };
  }
  /** Writes the clip backwards to a temporary file. The rest of the pipeline then treats it as ordinary footage. */
  private async reversed(i: MediaInfo, p: Part, tmp: string, n: number, signal: AbortSignal): Promise<MediaInfo> {
    const N = Math.max(1, Math.round(((p.end - p.start) * i.fpsNum) / i.fpsDen)), size = Math.max(4, Math.min(60, Math.floor(400e6 / (i.width * i.height * 3)))), files: string[] = [], out = path.join(tmp, `r${n}.mov`), list = path.join(tmp, `r${n}.txt`), wav = path.join(tmp, `r${n}.wav`);
    for (let end = N; end > 0; end -= size) { const from = Math.max(0, end - size), f = `r${n}-${files.length}.mov`; await run(ffmpegPath(), reverseArgs(i, p.start + (from * i.fpsDen) / i.fpsNum, end - from, path.join(tmp, f)), { signal }); files.push(f); }
    await fs.promises.writeFile(list, files.map((f) => `file '${f}'`).join('\n')); const B = ['-hide_banner', '-nostdin', '-y', '-v', 'error'], len = String((N * i.fpsDen) / i.fpsNum);
    if (i.acodec) await run(ffmpegPath(), [...B, '-ss', String(p.start), '-t', len, '-i', i.path, '-map', '0:a:0', '-af', `aresample=48000:async=1:first_pts=0,apad,atrim=duration=${len},areverse`, '-ac', '2', '-c:a', 'pcm_s16le', wav], { signal });
    await run(ffmpegPath(), [...B, '-f', 'concat', '-safe', '0', '-i', list, ...(i.acodec ? ['-i', wav] : []), '-map', '0:v:0', ...(i.acodec ? ['-map', '1:a:0'] : []), '-c', 'copy', out], { signal });
    for (const f of files) await fs.promises.rm(path.join(tmp, f), { force: true }); await fs.promises.rm(wav, { force: true });
    const o = await probe(out); return { ...o, fpsNum: i.fpsNum, fpsDen: i.fpsDen, colorSpace: i.colorSpace, colorTransfer: i.colorTransfer, colorRange: i.colorRange, interlaced: false, rotation: 0, displayWidth: i.displayWidth, displayHeight: i.displayHeight };
  }
  private async exec(r: any, a: { ac: AbortController; progress: number; speed: string | null }) {
    const s: ExportSettings = JSON.parse(r.settings), snap: Snapshot = JSON.parse(r.snapshot), part = this.partial(r.output_path, r.id), tmp = dataDir('cache', 'render', r.id);
    const finish = (st: string, x: { error?: string; processing?: string; warning?: string | null; size?: number } = {}) =>
      this.repo.db.run('UPDATE render_jobs SET status=?,error=?,processing=?,warning=?,size=?,finished_at=? WHERE id=?', st, x.error ?? null, x.processing ?? null, x.warning ?? null, x.size ?? 0, Date.now(), r.id);
    try {
      const info = this.repo.source(snap.sourceId)?.info ?? snap.info;
      if (!fs.existsSync(info.path)) throw new Error('The source video has been moved or deleted. Relink it in the editor, then retry.');
      fs.mkdirSync(path.dirname(r.output_path), { recursive: true }); fs.mkdirSync(tmp, { recursive: true });
      if ((await freeSpace(path.dirname(r.output_path))) < Math.max(200e6, estimateBytes(r.duration, s) * 0.5)) throw new Error('There is not enough free space on the output drive. Free some space or choose another folder, then retry.');
      const st = this.repo.settings(), parts = snap.parts ?? [snap], piece = !!snap.parts, failed: Plan[] = [], music = await this.music(snap.music);
      const lengths = parts.map((p) => outputLength({ info, settings: s, start: p.start, end: p.end, fx: p.fx, piece })), rate = outputRate(info, s), fr = rate[0] / rate[1];
      // Transitions are whole frames, so the pieces still fit together exactly.
      const cross = parts.map((p, n) => { const f = piece && p.transition && n < parts.length - 1 ? Math.floor(overlap(Math.round(p.transition.dur * fr), Math.round(lengths[n] * fr), Math.round(lengths[n + 1] * fr))) : 0; return f < 2 ? 0 : f; });
      const total = lengths.reduce((x, y) => x + y, 0) - cross.reduce((x, y) => x + y, 0) / fr, reversed = new Map<number, MediaInfo>(), known = new Map<string, MediaInfo | null>(), subs = new Map<number, SubtitleSpec | null>();
      const plansOf = (p: Part) => choosePlans(info, s, this.gpu, st.hardware, st.cpuFallback, this.disabled, p.fx ?? defaultFx());
      // Joined pieces must share one encoder, so a GPU failure restarts the whole video on the CPU.
      const rounds: ((p: Part) => Plan[])[] = !piece ? [plansOf] : [(p) => { const x = plansOf(p); return x[0] === 'cpu' ? x : x.filter((y) => y !== 'cpu'); }, ...(st.cpuFallback && plansOf(parts[0])[0] !== 'cpu' ? [() => ['cpu'] as Plan[]] : [])];
      let used: Plan | null = null, lastErr: unknown, joined: string[] = [];
      for (const round of rounds) {
        let before = 0; used = null; const files: string[] = [];
        for (const [n, p] of parts.entries()) {
          if (p.fx?.reverse && !p.fx.freeze && !reversed.has(n)) reversed.set(n, await this.reversed(info, p, tmp, n, a.ac.signal));
          const back = reversed.get(n), head = n ? cross[n - 1] : 0, tail = cross[n], name = (k: string) => path.join(tmp, `${n}${k}.mov`);
          const size = editedSize(p.fx ?? defaultFx(), info.displayWidth, info.displayHeight);
          const imgs = await this.overlay({ design: p.design, texts: p.texts, srcW: size.w, srcH: size.h, outW: s.width }); a.ac.signal.throwIfAborted();
          const overlays: OverlayFile[] = await Promise.all(imgs.map(async (o, k) => { const f = path.join(tmp, `${n}-${k}.png`); await fs.promises.writeFile(f, o.png); return { path: f, anim: o.anim }; }));
          const at = music && (p.fx?.music ?? true) ? musicPosition(music.set, piece ? before : 0, music.length) : null;
          const mus: MusicSpec | null = at === null ? null : { path: music!.path, at, volume: music!.set.volume, loop: music!.set.loop, fadeOut: !piece || n === parts.length - 1 ? music!.set.fadeOut : 0 };
          const tracks = await this.tracks(p, lengths[n], s, known); if (!subs.has(n)) subs.set(n, await this.subtitles(p, lengths[n], s.width, tmp, n, a.ac.signal));
          const spec = { tracks, subtitles: subs.get(n), info: back ?? info, start: back ? 0 : p.start, end: back ? p.end - p.start : p.end, settings: s, geo: videoGeometry(p.design, size.w, size.h, s.width), overlays, fx: p.fx, music: mus, piece, ...(head || tail ? { ends: { head, tail, headOut: name('h'), tailOut: name('t') } } : {}), out: piece ? name('') : part };
          const r1 = await this.encode(r.id, spec, round(p), a, before, total, failed); lastErr = r1.err;
          for (const o of overlays) await fs.promises.rm(o.path, { force: true });
          if (!r1.used) { used = null; break; } used = r1.used;
          if (head) { await run(ffmpegPath(), transitionArgs(path.join(tmp, `${n - 1}t.mov`), name('h'), parts[n - 1].transition!.kind, head, info, s, used, name('x')), { signal: a.ac.signal }); files.push(`${n}x.mov`); }
          files.push(`${n}.mov`); before += lengths[n] - tail / fr;
        }
        if (used) { joined = files; break; } a.progress = 0;
      }
      if (!used) throw new Error(explain(lastErr, failed.some((p) => p !== 'cpu') && !st.cpuFallback));
      if (piece) {
        const list = path.join(tmp, 'list.txt'); await fs.promises.writeFile(list, joined.map((f) => `file '${f}'`).join('\n'));
        await run(ffmpegPath(), joinArgs(list, s, part), { signal: a.ac.signal });
      }
      // Only blame the GPU path once another path has proved the clip itself is fine.
      for (const p of failed) this.disabled.add(p);
      const o = await probe(part);
      if (o.width !== s.width || o.height !== (s.width * 16) / 9 || Math.abs(o.duration - total) > 0.25) throw new Error(`The rendered file did not pass its check (${o.width}×${o.height}, ${o.duration.toFixed(2)}s).`);
      await fs.promises.rename(part, r.output_path);
      log('info', 'render', `${r.id} done using ${used} (${PLAN_LABEL[used]})`);
      finish('done', { processing: PLAN_LABEL[used], size: o.size, warning: failed.length ? `${PLAN_LABEL[failed[0]]} failed, so ${used === 'cpu' ? 'the CPU' : 'another GPU mode'} was used. Run diagnostics in Settings to test the GPU again.` : null });
      this.emit('done', r.id);
    } catch (e) {
      if (a.ac.signal.aborted) finish(this.stopping ? 'interrupted' : 'canceled', this.stopping ? { error: 'The app closed while this clip was rendering.' } : {});
      else { log('error', 'render', e); finish('failed', { error: e instanceof Error ? e.message : String(e) }); }
    } finally {
      await fs.promises.rm(part, { force: true }).catch(() => {}); await fs.promises.rm(tmp, { recursive: true, force: true }).catch(() => {});
    }
  }
}
function explain(e: unknown, gpuOnly: boolean): string {
  const s = e instanceof ProcError ? e.stderr : String(e);
  if (/No space left/i.test(s)) return 'The output drive is full. Free some space, then retry.';
  if (/Permission denied/i.test(s)) return 'Windows did not allow writing to the output folder. Choose another folder.';
  if (gpuOnly) return 'GPU encoding failed and CPU fallback is turned off. Turn on CPU fallback in Settings, then retry.';
  return `FFmpeg could not render this clip. ${s.trim().split('\n').slice(-2).join(' ').slice(0, 300)}`;
}
