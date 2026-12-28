// Second video track, voice recordings and subtitles.
import { describe, expect, it } from 'vitest';
import { cutAt, makeClip, moveCut, cutPoints, removeCut, setRange, duplicateClip } from '../src/shared/split'; import { freezeAt, joinNext, sequence, trimEdge } from '../src/shared/sequence';
import { duckAt, mediaBox, mediaWindow, placeMedia, placedMedia } from '../src/shared/media'; import { cuePieces, decodeText, parseSubtitles, subSegments } from '../src/shared/subtitles'; import { defaultDoc, docAssetIds } from '../src/shared/design'; import { SCHEMAS } from '../src/main/schemas'; import { Db } from '../src/main/db'; import { Repo } from '../src/main/repo';
import type { Clip, ClipMedia } from '../src/shared/types';
const R = { fpsNum: 30, fpsDen: 1 }, item = (o: Partial<ClipMedia> = {}): ClipMedia => ({ id: 'm', kind: 'audio', assetId: 'a', at: 0, in: 0, dur: 4, volume: 1, duck: true, place: 'inside', x: 540, y: 960, width: 1080, opacity: 1, ...o });
const ok = (e: { clips?: Clip[]; error?: string }) => { expect(e.error).toBeUndefined(); return e.clips!; }, abs = (cs: Clip[]) => sequence(cs).items.flatMap((x) => x.clip.media.map((m) => [+(x.start + m.at).toFixed(4), m.in]));
describe('extra media', () => {
  it('covers every clip under it and moves as one', () => {
    let cs = [makeClip(0, 5, 1), makeClip(5, 10, 2), makeClip(10, 15, 3)]; cs = placeMedia(cs, sequence(cs), item({ dur: 7 }), 3);
    expect(cs.map((c) => c.media.map((m) => m.at))).toEqual([[3], [-2], []]); expect(mediaWindow(cs[1].media[0], 5)).toEqual({ from: 0, to: 5, in: 2 }); expect(placedMedia(sequence(cs))).toHaveLength(1);
    cs = placeMedia(cs, sequence(cs), cs[0].media[0], 9); expect(cs.map((c) => c.media.map((m) => m.at))).toEqual([[], [4], [-1]]); expect(placedMedia(sequence(cs))[0].time).toBe(9);
  });
  it('stays in place through cuts, joins and trims', () => {
    for (const reverse of [false, true]) for (const speed of [1, 2]) {
      const c = makeClip(0, 20, 1); c.fx = { ...c.fx, reverse, speed }; const D = 20 / speed; c.media = [item({ at: D * 0.3, dur: D * 0.4 }), item({ id: 'late', at: D * 0.8, dur: 1 })];
      const cut = ok(cutAt([c], 10, R)); expect(cut[0].media.map((m) => m.id)).toEqual(['m']); expect(cut[1].media.map((m) => m.id)).toEqual(['m', 'late']); expect(new Set(abs(cut).map((x) => x[0]))).toEqual(new Set([D * 0.3, D * 0.8]));
      const back = ok(joinNext(cut, cut[0].id, R)); expect(back[0].media.map((m) => m.id)).toEqual(['m', 'late']); expect(back[0].media[1].at).toBeCloseTo(D * 0.8);
      const p = cutPoints(cut, R)[0], merged = ok(removeCut(cut, p)); if (!reverse) expect(merged[0].media).toHaveLength(2);
      // Trimming two seconds of footage off the front brings the media forward.
      const t = ok(trimEdge([c], c.id, reverse ? 'end' : 'start', reverse ? 18 : 2, 20, R)); expect(t[0].media[0].at).toBeCloseTo(D * 0.3 - 2 / speed); expect(ok(trimEdge([c], c.id, reverse ? 'start' : 'end', reverse ? 2 : 18, 20, R))[0].media[0].at).toBeCloseTo(D * 0.3);
      expect(ok(moveCut(cut, p, 12, R)).flatMap((x) => x.media)).toHaveLength(3);
    }
    const c = { ...makeClip(5, 10, 1), media: [item({ at: 1 })] }; expect(ok(setRange([c], c.id, 6, 10, 20, R))[0].media[0].at).toBeCloseTo(0);
  });
  it('plays through a freeze frame, while later items move along', () => {
    const c = { ...makeClip(0, 10, 1), media: [item({ at: 3, dur: 6 }), item({ id: 'late', at: 8, dur: 1 })] }, f = ok(freezeAt([c], c.id, 5, 2, R, 10)); expect(f).toHaveLength(3); expect(f[1].media[0].at).toBe(-2); expect(f[2].media.map((m) => [m.id, m.at])).toEqual([['m', -4], ['late', 3]]);
  });
  it('gives copies their own items', () => { const c = { ...makeClip(0, 5, 1), media: [item()] }, d = duplicateClip([c], c.id, 2); expect(d[1].media[0].id).not.toBe('m'); });
  it('turns other sound down with a ramp', () => { const m = [item({ at: 2, dur: 3 })]; expect(duckAt(m, 10, 1)).toBe(1); expect(duckAt(m, 10, 3)).toBe(0.25); expect(duckAt(m, 10, 1.9)).toBeCloseTo(0.625); expect(duckAt(m, 10, 6)).toBe(1); expect(duckAt([item({ duck: false })], 10, 1)).toBe(1); });
  it('uses even sizes', () => expect(mediaBox({ x: 541, y: 960, width: 501 }, 1920, 1080, 720)).toEqual({ x: 194, y: 546, w: 334, h: 188 }));
});
describe('subtitles', () => {
  it('reads SRT and VTT with their quirks', () => {
    const srt = '\uFEFF1\r\n00:00:01,500 --> 00:00:03,000\r\n<i>Hello</i> &amp; {\\an8}welcome\r\nසිංහල පෙළ\r\n\r\n2\r\n00:00:04,000 --> 00:00:03,000\r\nbroken\r\n\r\n3\r\n01:00:00,000 --> 01:00:02,250\r\nLast'; const a = parseSubtitles(srt);
    expect(a.map((c) => [c.start, c.end, c.text])).toEqual([[1.5, 3, 'Hello & welcome\nසිංහල පෙළ'], [3600, 3602.25, 'Last']]);
    expect(parseSubtitles('WEBVTT\n\nNOTE hi\n\nintro\n00:01.000 --> 00:02.000 align:start\n<v Bob>One\n\n00:02.500 --> 00:03.000\nTwo').map((c) => [c.start, c.end, c.text])).toEqual([[1, 2, 'One'], [2.5, 3, 'Two']]);
    expect(parseSubtitles('1\n00:00:01,000 --> 00:00:02,000\nA\n2\n00:00:03,000 --> 00:00:04,000\nB').map((c) => c.text)).toEqual(['A', 'B']); expect(parseSubtitles('nothing')).toEqual([]);
  });
  it('reads common encodings', () => { expect(decodeText(new Uint8Array([0x63, 0x61, 0x66, 0xe9]))).toBe('café'); expect(decodeText(new Uint8Array([0xff, 0xfe, 0xb8, 0x0d]))).toBe('ම'.replace('ම', '\u0db8')); expect(decodeText(new TextEncoder().encode('සිංහල'))).toBe('සිංහල'); });
  it('follows cuts, speed, direction and stills', () => {
    const cues = [{ id: 'a', start: 1, end: 3, text: 'A' }, { id: 'b', start: 2, end: 4, text: 'B' }, { id: 'c', start: 8, end: 12, text: 'C' }], c = makeClip(0, 10, 1);
    expect(subSegments(c, cues)).toEqual([{ from: 1, to: 2, text: 'A' }, { from: 2, to: 3, text: 'A\nB' }, { from: 3, to: 4, text: 'B' }, { from: 8, to: 10, text: 'C' }]);
    c.fx.speed = 2; expect(cuePieces(c, cues).map((p) => [p.from, p.to])).toEqual([[0.5, 1.5], [1, 2], [4, 5]]); c.fx.speed = 1; c.fx.reverse = true; expect(cuePieces(c, cues).map((p) => [p.from, p.to])).toEqual([[7, 9], [6, 8], [0, 2]]);
    const s = makeClip(2.5, 2.54, 1); s.fx.freeze = 3; expect(subSegments(s, cues)).toEqual([{ from: 0, to: 3, text: 'A\nB' }]);
  });
});
it('saves everything and accepts it over IPC', () => {
  const r = new Repo(new Db(':memory:')), id = r.createProject('x'), d = r.loadDoc(id); expect(d.subtitles).toEqual(defaultDoc().subtitles); const c = { ...makeClip(0, 5, 1), media: [item({ at: -1.5 })] }; d.clips = [c]; d.subtitles.cues = [{ id: 'q', start: 1, end: 2, text: 'හෙලෝ' }]; d.subtitles.style.size = 80;
  expect(SCHEMAS['projects.save'].safeParse([id, d]).error).toBeUndefined(); r.saveDoc(id, d); expect(r.loadDoc(id)).toEqual(d); expect(docAssetIds(d).has('a')).toBe(true); expect(SCHEMAS['voice.save'].safeParse([new Uint8Array(0), 'v']).success).toBe(false); expect(SCHEMAS['voice.save'].safeParse([new Uint8Array(4), 'Voice 1']).success).toBe(true);
});
