import { describe, expect, it } from 'vitest';
import { METER_RATE as R, MusicMeter } from '../src/shared/musicMeter'; import { findSongs, joinSpans, keptSpans, removeSpans, usedIn } from '../src/shared/songs'; import { autoSpans, autoSplit, makeClip } from '../src/shared/split'; import { defaultSplit } from '../src/shared/design'; import type { Clip } from '../src/shared/types';
const r = { fpsNum: 25, fpsDen: 1 }, at = (c: Clip[]) => c.map((x) => [x.start, x.end]), block = (n: number, v: number) => Array<number>(n).fill(v), rules = { min: 90, max: 180, sense: 'normal' as const };
describe('finding songs', () => {
  it('lists music of the chosen length and counts the rest', () => {
    const f = findSongs([...block(60, 0), ...block(120, 0.9), ...block(60, 0.1), ...block(30, 1), ...block(60, 0), ...block(300, 1), ...block(60, 0)], rules, 690); expect(f.songs).toHaveLength(1); expect(Math.abs(f.songs[0].start - 60)).toBeLessThanOrEqual(4); expect(Math.abs(f.songs[0].end - 180)).toBeLessThanOrEqual(4); expect(f).toMatchObject({ longer: 1, shorter: 1 });
  });
  it('bridges a short pause and follows the sensitivity', () => { const s = [...block(30, 0), ...block(50, 0.9), ...block(6, 0), ...block(50, 0.9), ...block(30, 0)]; expect(findSongs(s, rules, 166).songs).toHaveLength(1); const quiet = [...block(30, 0), ...block(100, 0.4), ...block(30, 0)]; expect(findSongs(quiet, rules, 160).songs).toHaveLength(0); expect(findSongs(quiet, { ...rules, sense: 'high' }, 160).songs).toHaveLength(1); expect(findSongs([], rules, 10).songs).toEqual([]); });
  it('hears music, but not noise, hum, silence or broken bursts', () => {
    let seed = 3; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5, sec = 30, x = new Float32Array(sec * 5 * R), hz = [220, 277.2, 329.6, 440, 293.7, 370, 246.9, 311.1];
    for (let i = 0; i < x.length; i++) { const t = i / R, part = Math.floor(t / sec), q = t % 0.5, n = Math.floor(t / 0.5) % 8;
      if (part === 0) x[i] = 0.2 * Math.exp(-q * 3) * [1, 2, 3].reduce((s, h) => s + Math.sin(6.2832 * hz[n] * h * t) / h, 0) + 0.12 * Math.sin(6.2832 * hz[Math.floor(t / 2) % 8] * 2 * t) + 0.3 * Math.exp(-q * 40) * rnd(); else if (part === 1) x[i] = 0.4 * rnd(); else if (part === 2) x[i] = 0.2 * Math.sin(6.2832 * 100 * t) + 0.1 * Math.sin(6.2832 * 300 * t); else if (part === 4) x[i] = rnd() * (Math.sin(t * 7.3) * Math.sin(t * 4.1 + 1) > 0.25 ? 0.6 : 0); }
    const m = new MusicMeter(); for (let i = 0; i < x.length; i += 5000) m.push(x.subarray(i, i + 5000)); const s = m.finish(sec * 5), avg = (p: number) => s.slice(p * sec + 5, (p + 1) * sec - 5).reduce((a, b) => a + b, 0) / (sec - 10); expect(s).toHaveLength(150); expect(avg(0)).toBeGreaterThan(0.6); for (const p of [1, 2, 3, 4]) expect(avg(p)).toBeLessThan(0.35);
  });
});
describe('deleting songs', () => {
  it('cuts a song out of the clips it touches', () => {
    const cs = [makeClip(0, 100, 1), makeClip(100, 200, 2), makeClip(200, 300, 3)], out = removeSpans(cs, [{ start: 80, end: 220 }], r); expect(at(out)).toEqual([[0, 80], [220, 300]]); expect(out.map((c) => c.id)).toEqual([cs[0].id, expect.any(String)]); expect(at(cs)).toEqual([[0, 100], [100, 200], [200, 300]]);
    const mid = removeSpans([makeClip(0, 300, 1)], [{ start: 50, end: 100 }, { start: 150, end: 200 }], r); expect(at(mid)).toEqual([[0, 50], [100, 150], [200, 300]]); expect(new Set(mid.map((c) => c.id)).size).toBe(3); expect(removeSpans([makeClip(10, 20, 1)], [{ start: 0, end: 30 }], r)).toEqual([]); expect(at(removeSpans([makeClip(0, 100, 1)], [{ start: 0.2, end: 50 }], r))).toEqual([[50, 100]]);
  });
  it('handles reversed, sped up, overlapping and frozen clips', () => {
    const c = makeClip(0, 100, 1), rev = { ...c, fx: { ...c.fx, reverse: true, speed: 2 } }; expect(at(removeSpans([rev], [{ start: 40, end: 60 }], r))).toEqual([[60, 100], [0, 40]]);
    const copy = { ...makeClip(30, 90, 2), allowOverlap: true }, still = { ...makeClip(50, 50.04, 3), fx: { ...c.fx, freeze: 2 } }, away = { ...makeClip(10, 10.04, 4), fx: { ...c.fx, freeze: 2 } }; expect(at(removeSpans([c, copy, still, away], [{ start: 40, end: 60 }], r))).toEqual([[0, 40], [60, 100], [30, 40], [60, 90], [10, 10.04]]);
  });
  it('keeps an added sound in place on both sides', () => { const c = { ...makeClip(0, 100, 1), media: [{ id: 'm', kind: 'audio' as const, assetId: 'a', at: 70, in: 0, dur: 10, volume: 1, duck: false, place: 'inside' as const, x: 0, y: 0, width: 1, opacity: 1 }] }, out = removeSpans([c], [{ start: 40, end: 60 }], r); expect(out[0].media).toEqual([]); expect(out[1].media[0].at).toBeCloseTo(10); });
  it('leaves deleted songs out of a new split', () => {
    const skip = [{ start: 100, end: 200 }, { start: 200, end: 210 }], sp = { ...defaultSplit(), value: 60, unit: 'seconds' as const, mergeShort: false, skip }; expect(joinSpans(skip)).toEqual([{ start: 100, end: 210 }]); expect(keptSpans(300, skip)).toEqual([{ start: 0, end: 100 }, { start: 210, end: 300 }]); expect(autoSpans(300, sp, r)).toEqual([{ start: 0, end: 60 }, { start: 60, end: 100 }, { start: 210, end: 270 }, { start: 270, end: 300 }]); expect(autoSplit(300, { ...sp, skip: undefined }, r)).toHaveLength(5);
    expect(usedIn([makeClip(0, 100, 1), makeClip(50, 120, 2)], { start: 90, end: 200 })).toBe(30);
  });
});
