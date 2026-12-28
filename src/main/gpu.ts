import os from 'node:os'; import type { GpuReport, UsageSample } from '../shared/types'; import { ffmpegPath } from './paths'; import { run, ProcError } from './proc'; import { log } from './logger';

export async function detectGpu(): Promise<GpuReport> {
  const r: GpuReport = { checkedAt: Date.now(), gpuName: null, driver: null, vramMb: null, ffmpegVersion: '', nvenc: false, nvencError: null, nvdec: false, scaleCuda: false, mode: '', notes: [] };
  const ff = (a: string[], timeout = 30000) => run(ffmpegPath(), ['-hide_banner', ...a], { timeout });
  await run('nvidia-smi', ['--query-gpu=name,driver_version,memory.total', '--format=csv,noheader,nounits'], { timeout: 10000 }).then(({ stdout }) => {
    const [n, d, m] = stdout.trim().split('\n')[0].split(',').map((s) => s.trim()); r.gpuName = n; r.driver = d; r.vramMb = Number(m) || null;
  }).catch(() => r.notes.push('No NVIDIA graphics card or driver was found.'));
  try { r.ffmpegVersion = (await ff(['-version'])).stdout.split('\n')[0].trim(); }
  catch (e) { r.notes.push('The bundled FFmpeg could not start. Reinstall the application.'); r.mode = 'Unavailable'; log('error', 'gpu', e); return r; }
  if (r.gpuName) {
    // A real one-frame encode is the only trustworthy test: listing encoders says nothing about the driver.
    try { await ff(['-v', 'error', '-f', 'lavfi', '-i', 'color=black:s=1080x1920:r=30:d=0.2', '-c:v', 'h264_nvenc', '-f', 'null', '-']); r.nvenc = true; }
    catch (e) { r.nvencError = e instanceof ProcError ? e.stderr.trim().split('\n').slice(-3).join(' ') : String(e); r.notes.push('NVENC did not pass its test. Updating the NVIDIA driver usually fixes this.'); }
    try { r.nvdec = /\bcuda\b/.test((await ff(['-hwaccels'])).stdout); r.scaleCuda = r.nvdec && /\bscale_cuda\b/.test((await ff(['-filters'])).stdout); } catch { /* stays false */ }
  }
  r.mode = r.nvenc ? 'NVIDIA GPU encode and decode, CPU for text and compositing' : 'CPU (x264)';
  log('info', 'gpu', r); return r;
}
let last = os.cpus().map((c) => c.times);
export async function sampleUsage(): Promise<UsageSample> {
  const now = os.cpus().map((c) => c.times); let busy = 0, all = 0;
  now.forEach((t, i) => { const p = last[i]; if (!p) return; const tot = Object.values(t).reduce((a, b) => a + b, 0) - Object.values(p).reduce((a, b) => a + b, 0); all += tot; busy += tot - (t.idle - p.idle); }); last = now;
  const u: UsageSample = { cpu: all ? Math.round((busy / all) * 100) : 0, ramUsedMb: Math.round((os.totalmem() - os.freemem()) / 1048576), ramTotalMb: Math.round(os.totalmem() / 1048576), gpu: null, vramUsedMb: null, vramTotalMb: null, encoder: null };
  try {
    const n = (await run('nvidia-smi', ['--query-gpu=utilization.gpu,memory.used,memory.total,utilization.encoder', '--format=csv,noheader,nounits'], { timeout: 5000 })).stdout.trim().split('\n')[0].split(',').map((x) => { const v = parseInt(x, 10); return Number.isNaN(v) ? null : v; });
    [u.gpu, u.vramUsedMb, u.vramTotalMb, u.encoder] = n;
  } catch { /* not an NVIDIA PC */ }
  return u;
}
