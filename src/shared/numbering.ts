import type { Clip, Numbering } from './types';

const KNOWN = ['number', 'total', 'name'];
/** Returns a readable problem with the format, or null when it is valid. */
export function validateFormat(f: string): string | null {
  if (!f.trim()) return 'Enter a format, for example "PART {number}".';
  const rest = f.replace(/\{([^{}]*)\}/g, (_, k: string) => (KNOWN.includes(k) ? '' : `\u0000${k}\u0000`));
  const bad = rest.match(/\u0000(.*?)\u0000/);
  if (bad) return `"{${bad[1]}}" is not a known placeholder. Use {number}, {total} or {name}.`;
  if (/[{}]/.test(rest)) return 'A curly bracket is not closed. Placeholders look like {number}.';
  if (!f.includes('{number}')) return 'Include {number} so every clip gets its own part number.';
  return null;
}
export function fillPlaceholders(f: string, n: number, total: number, pad: number, name = ''): string {
  const p = (x: number) => String(x).padStart(Math.max(1, pad), '0');
  return f.replace(/\{(number|total|name)\}/g, (_, k) => (k === 'number' ? p(n) : k === 'total' ? p(total) : name));
}
export const autoLabel = (c: Clip, n: Numbering) => fillPlaceholders(n.format, c.partNumber, n.total, n.pad, c.name);
export const clipLabel = (c: Clip, n: Numbering) => c.labelOverride ?? autoLabel(c, n);
export const isSequential = (clips: Clip[], n: Numbering) => clips.every((c, i) => c.partNumber === n.start + i);

/**
 * Explicit renumber. Only the given ids are touched (all when omitted). Selected clips are numbered
 * by their place in the full sequence. Manual labels survive unless `resetOverrides`.
 */
export function renumber(clips: Clip[], n: Numbering, opts: { ids?: Set<string>; resetOverrides?: boolean } = {}) {
  const out = clips.map((c, i) => (!opts.ids || opts.ids.has(c.id))
    ? { ...c, partNumber: n.start + i, labelOverride: opts.resetOverrides ? null : c.labelOverride } : c);
  return { clips: out, numbering: { ...n, total: clips.length ? n.start + clips.length - 1 : 0 } };
}

/** The text a layer shows on a clip. Hiding the part label empties it without deleting the layer. */
export function layerText(l: { kind: 'part' | 'text' | 'image'; text: string }, c: Clip, n: Numbering): string {
  if (l.kind === 'part') return c.showLabel ? clipLabel(c, n) : '';
  if (l.kind === 'image') return '';
  return fillPlaceholders(l.text, c.partNumber, n.total, n.pad, c.name);
}
