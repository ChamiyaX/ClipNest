import type { Clip, Cue, Subtitles, TextLayer } from './types';
import { outDuration } from './fx';
import { defaultLayer } from './design';
import { newId } from './split';

export const subtitleStyle = (): TextLayer => defaultLayer({ id: 'subtitles', name: 'Subtitles', text: '', size: 56, weight: 700, y: 1170, width: 960, strokeWidth: 6, shadowBlur: 8 });
export const defaultSubtitles = (): Subtitles => ({ cues: [], visible: true, style: subtitleStyle() });

/** Subtitle files are often saved in an old Windows encoding. */
export function decodeText(b: Uint8Array): string {
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1252').decode(b); }
}
const STAMP = String.raw`(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?`, LINE = new RegExp(String.raw`^\s*${STAMP}\s*-->\s*${STAMP}`);
const seconds = (m: RegExpExecArray, i: number) => +(m[i] ?? 0) * 3600 + +m[i + 1] * 60 + +m[i + 2] + +(m[i + 3] ?? '0').padEnd(3, '0') / 1000;
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', nbsp: ' ', quot: '"', lrm: '', rlm: '' };
const clean = (s: string) => s.replace(/\{\\[^}]*\}/g, '').replace(/<\/?[a-zA-Z0-9][^<>]*>/g, '').replace(/&(amp|lt|gt|nbsp|quot|lrm|rlm);/g, (_, k) => ENT[k]).trim();
/** Reads SRT and WebVTT. Damaged entries are skipped, the rest are kept. */
export function parseSubtitles(text: string): Cue[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r\n|\r|\n/), out: Cue[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = LINE.exec(lines[i]); if (!m) continue; const start = seconds(m, 1), end = seconds(m, 5), body: string[] = [];
    while (i + 1 < lines.length && lines[i + 1].trim() && !LINE.test(lines[i + 1])) body.push(lines[++i]);
    // Without a blank line between entries, the number of the next one looks like text.
    if (i + 1 < lines.length && LINE.test(lines[i + 1]) && /^\d+$/.test(body.at(-1)?.trim() ?? '')) body.pop();
    const t = body.map(clean).filter(Boolean).join('\n').slice(0, 2000); if (t && end > start) out.push({ id: newId(), start, end, text: t });
  }
  return out.sort((a, b) => a.start - b.start);
}
export interface CuePiece { cue: Cue; from: number; to: number }
/** Subtitles inside a clip, in seconds of the finished clip. They follow its cuts, speed and direction. */
export function cuePieces(c: Clip, cues: Cue[]): CuePiece[] {
  const dur = outDuration(c), out: CuePiece[] = [];
  for (const q of cues) {
    if (q.start >= c.end) break;
    if (c.fx.freeze) { if (q.start <= c.start + 1e-6 && q.end > c.start) out.push({ cue: q, from: 0, to: dur }); continue; }
    const a = Math.max(q.start, c.start), b = Math.min(q.end, c.end); if (b - a < 0.01) continue;
    out.push({ cue: q, from: (c.fx.reverse ? c.end - b : a - c.start) / c.fx.speed, to: (c.fx.reverse ? c.end - a : b - c.start) / c.fx.speed });
  }
  return out;
}
export interface SubSegment { from: number; to: number; text: string }
/** The same, as one line of text after another. Subtitles shown together are stacked. */
export function subSegments(c: Clip, cues: Cue[]): SubSegment[] {
  const p = cuePieces(c, cues), edges = [...new Set(p.flatMap((x) => [x.from, x.to]))].sort((a, b) => a - b), out: SubSegment[] = []; let first = 0; const s = [...p].sort((a, b) => a.from - b.from);
  for (let i = 0; i + 1 < edges.length; i++) {
    const from = edges[i], to = edges[i + 1]; if (to - from < 0.001) continue; while (first < s.length && s[first].to <= from) first++;
    const on = []; for (let k = first; k < s.length && s[k].from <= from + 1e-9; k++) if (s[k].to > from + 1e-9) on.push(s[k]); const text = on.map((x) => x.cue.text).filter((x) => x.trim()).join('\n'); if (!text) continue;
    const last = out.at(-1); if (last && last.text === text && from - last.to < 0.001) last.to = to; else out.push({ from, to, text });
  }
  return out;
}
export const sortCues = (c: Cue[]) => [...c].sort((a, b) => a.start - b.start);
