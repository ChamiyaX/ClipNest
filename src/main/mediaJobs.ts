import fs from 'node:fs'; import path from 'node:path'; import type { MediaInfo } from '../shared/types'; import { dataDir, ffmpegPath } from './paths'; import { run } from './proc'; import { METER_RATE, MusicMeter } from '../shared/musicMeter';
export const thumbDir = (sid: string) => dataDir('cache', 'thumbs', sid);
export const thumbFile = (sid: string, n: number) => path.join(thumbDir(sid), `${n}.jpg`);
export const proxyFile = (sid: string) => dataDir('cache', 'proxies', `${sid}.mp4`);
export const thumbCount = (d: number) => Math.max(8, Math.min(80, Math.round(d / 10)));

export async function makeThumbs(sid: string, i: MediaInfo, onEach: (p: number) => void, signal?: AbortSignal): Promise<number> {
  const n = thumbCount(i.duration); await fs.promises.mkdir(thumbDir(sid), { recursive: true });
  let next = 0, done = 0;
  const work = async () => {
    while (next < n) {
      const k = next++;
      await run(ffmpegPath(), ['-v', 'error', '-nostdin', '-y', '-ss', String(((k + 0.5) * i.duration) / n), '-i', i.path, '-frames:v', '1', '-vf', 'scale=240:-2', '-q:v', '4', thumbFile(sid, k)], { signal, timeout: 60000 }).catch((e) => { if (signal?.aborted) throw e; });
      onEach(++done / n);
    }
  };
  await Promise.all([work(), work()]);
  if (!fs.readdirSync(thumbDir(sid)).length) throw new Error('Preview images could not be created.');
  return n;
}
/** Small, frequently keyframed copy for smooth scrubbing. Timestamps are kept so cuts still line up. */
export async function makeProxy(sid: string, i: MediaInfo, nvenc: boolean, onProgress: (p: number) => void, signal?: AbortSignal) {
  const out = proxyFile(sid), part = `${out}.partial`; await fs.promises.mkdir(path.dirname(out), { recursive: true });
  const go = (hw: boolean) => run(ffmpegPath(), ['-v', 'error', '-nostdin', '-y', '-progress', 'pipe:1', ...(hw ? ['-hwaccel', 'cuda'] : []), '-i', i.path, '-map', '0:v:0', '-map', '0:a:0?',
    '-vf', "scale='min(960,iw)':-2,format=yuv420p", '-fps_mode', 'passthrough', ...(hw ? ['-c:v', 'h264_nvenc', '-preset', 'p2', '-cq', '30', '-b:v', '0'] : ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '28']), '-g', '30', '-bf', '0',
    '-c:a', 'aac', '-b:a', '128k', '-ac', '2', '-movflags', '+faststart', '-f', 'mp4', part], { signal, onStdout: (d) => { const m = [...d.matchAll(/out_time_us=(\d+)/g)].pop(); if (m) onProgress(Math.min(0.99, +m[1] / 1e6 / i.duration)); } });
  try {
    try { await go(nvenc); } catch (e) { if (signal?.aborted || !nvenc) throw e; await go(false); }
    await fs.promises.rename(part, out);
  } finally { await fs.promises.rm(part, { force: true }).catch(() => {}); }
}
export async function extractFrame(file: string, sec: number, out: string) {
  await run(ffmpegPath(), ['-v', 'error', '-nostdin', '-y', '-ss', String(Math.max(0, sec)), '-i', file, '-frames:v', '1', '-q:v', '3', out], { timeout: 30000 });
}
export const waveFile = (sid: string) => dataDir('cache', 'waves', `${sid}.bin`);
/** One loudness byte for every 1/20 second, drawn under the timeline. */
export const WAVE_RATE = 20;
export async function makeWave(sid: string, i: MediaInfo, onProgress: (p: number) => void, signal?: AbortSignal) {
  const out = waveFile(sid), raw = `${out}.raw`, per = 200; await fs.promises.mkdir(path.dirname(out), { recursive: true });
  try {
    await run(ffmpegPath(), ['-v', 'error', '-nostdin', '-y', '-progress', 'pipe:1', '-i', i.path, '-map', '0:a:0', '-vn', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', String(WAVE_RATE * per), '-c:a', 'pcm_s16le', '-f', 's16le', raw], { signal, onStdout: (d) => { const m = /out_time_us=(\d+)/.exec(d); if (m) onProgress(Math.min(0.99, +m[1] / 1e6 / i.duration)); } });
    const peaks: number[] = []; let max = 0, n = 0, odd: Buffer | null = null;
    for await (const c of fs.createReadStream(raw, { highWaterMark: 1 << 20 })) {
      const b: Buffer = odd ? Buffer.concat([odd, c as Buffer]) : (c as Buffer); odd = b.length % 2 ? b.subarray(b.length - 1) : null;
      for (let k = 0; k + 1 < b.length; k += 2) { const v = Math.abs(b.readInt16LE(k)); if (v > max) max = v; if (++n === per) { peaks.push(Math.min(255, Math.round(max / 128))); max = n = 0; } }
    }
    await fs.promises.writeFile(out, Uint8Array.from(peaks));
  } finally { await fs.promises.rm(raw, { force: true }).catch(() => {}); }
}
export const musicFile = (sid: string) => dataDir('cache', 'waves', `${sid}.music.json`);
/** Measures how much each second sounds like music. */
export async function measureMusic(sid: string, i: MediaInfo, onProgress: (p: number) => void, signal?: AbortSignal) {
  const out = musicFile(sid), raw = `${out}.raw`; await fs.promises.mkdir(path.dirname(out), { recursive: true });
  try {
    await run(ffmpegPath(), ['-v', 'error', '-nostdin', '-y', '-progress', 'pipe:1', '-i', i.path, '-map', '0:a:0', '-vn', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', String(METER_RATE), '-c:a', 'pcm_s16le', '-f', 's16le', raw], { signal, onStdout: (d) => { const m = /out_time_us=(\d+)/.exec(d); if (m) onProgress(Math.min(0.8, (0.8 * +m[1]) / 1e6 / i.duration)); } });
    const meter = new MusicMeter(), size = (await fs.promises.stat(raw)).size; let done = 0, odd: Buffer | null = null;
    for await (const c of fs.createReadStream(raw, { highWaterMark: 1 << 18 })) {
      signal?.throwIfAborted(); const b: Buffer = odd ? Buffer.concat([odd, c as Buffer]) : (c as Buffer); odd = b.length % 2 ? b.subarray(b.length - 1) : null;
      const x = new Float32Array(b.length >> 1); for (let k = 0; k < x.length; k++) x[k] = b.readInt16LE(k * 2) / 32768; meter.push(x); done += (c as Buffer).length; onProgress(0.8 + (0.19 * done) / size); await new Promise((r) => setImmediate(r));
    }
    await fs.promises.writeFile(out, JSON.stringify(meter.finish(i.duration).map((v) => Math.round(v * 100) / 100)));
  } finally { await fs.promises.rm(raw, { force: true }).catch(() => {}); }
}
export async function saveFrame(i: MediaInfo, at: number, out: string) {
  await run(ffmpegPath(), ['-v', 'error', '-nostdin', '-y', '-ss', Math.max(0, Math.min(at, i.duration - i.fpsDen / i.fpsNum)).toFixed(6), '-i', i.path, '-frames:v', '1', '-update', '1', out], { timeout: 60000 });
}
