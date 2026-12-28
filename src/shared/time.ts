export interface Rate { fpsNum: number; fpsDen: number }
export const fpsOf = (r: Rate) => r.fpsNum / r.fpsDen;
export const toFrame = (t: number, r: Rate) => Math.round((t * r.fpsNum) / r.fpsDen);
export const fromFrame = (f: number, r: Rate) => (f * r.fpsDen) / r.fpsNum;
/** Snap a time to the nearest frame boundary; always derived from the absolute time, so errors never accumulate. */
export const snap = (t: number, r: Rate) => fromFrame(toFrame(t, r), r);

export function formatTime(t: number, ms = true): string {
  if (!Number.isFinite(t) || t < 0) t = 0;
  const total = Math.round(t * 1000);
  const h = Math.floor(total / 3600000), m = Math.floor(total / 60000) % 60, s = Math.floor(total / 1000) % 60;
  const p = (n: number, l = 2) => String(n).padStart(l, '0');
  return `${p(h)}:${p(m)}:${p(s)}${ms ? '.' + p(total % 1000, 3) : ''}`;
}
/** Accepts "90", "1:30", "01:02:03.500". Returns null when not a valid time. */
export function parseTime(s: string): number | null {
  const v = s.trim().replace(',', '.');
  if (!/^\d+(:\d{1,2}){0,2}(\.\d+)?$/.test(v)) return null;
  const parts = v.split(':').map(Number);
  if (parts.slice(1).some((x) => x >= 60)) return null;
  return parts.reduce((a, b) => a * 60 + b, 0);
}
export function formatDuration(t: number): string {
  const s = Math.round(t); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
  return h ? `${h}h ${m}m ${x}s` : m ? `${m}m ${x}s` : t < 10 ? `${t.toFixed(1)}s` : `${x}s`;
}
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const u = ['KB', 'MB', 'GB', 'TB']; let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < u.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${u[i]}`;
}
