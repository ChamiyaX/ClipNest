import fs from 'node:fs'; import path from 'node:path';
import type { MediaInfo } from '../shared/types'; import { ffprobePath } from './paths'; import { run } from './proc';
const rate = (s?: string): [number, number] | null => { const m = /^(\d+)\/(\d+)$/.exec(s ?? ''); return m && +m[1] > 0 && +m[2] > 0 ? [+m[1], +m[2]] : null; };

export function parseProbe(file: string, size: number, j: any): MediaInfo {
  const v = (j.streams ?? []).find((s: any) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const a = (j.streams ?? []).find((s: any) => s.codec_type === 'audio');
  if (!v) throw new Error('This file has no video track.');
  const fd = Number(j.format?.duration) || 0; let duration = Number(v.duration) || 0;
  // A video track can be shorter than its container; trust it only when it is plausible.
  if (!duration || duration > fd + 1) duration = fd;
  if (!(duration > 0)) throw new Error('The length of this video could not be read. The file may be damaged or still recording.');
  const avg = rate(v.avg_frame_rate), r = rate(v.r_frame_rate);
  let fps = avg ?? r ?? [30, 1];
  if (r && avg && Math.abs(r[0] / r[1] - avg[0] / avg[1]) / (avg[0] / avg[1]) < 0.002) fps = r;
  if (fps[0] / fps[1] > 240 || fps[0] / fps[1] < 1) fps = [30, 1];
  const rot = Math.round(Number(v.side_data_list?.find((s: any) => s.rotation !== undefined)?.rotation ?? 0));
  const rotation = ((rot % 360) + 360) % 360, sar = /^(\d+):(\d+)$/.exec(v.sample_aspect_ratio ?? '');
  const ratio = sar && +sar[1] && +sar[2] ? +sar[1] / +sar[2] : 1;
  let dw = Math.round(v.width * ratio), dh = v.height; if (rotation % 180 === 90) [dw, dh] = [dh, dw];
  return {
    path: file, name: path.basename(file), size, duration, container: j.format?.format_name ?? '', width: v.width, height: v.height, displayWidth: dw, displayHeight: dh, rotation,
    fpsNum: fps[0], fpsDen: fps[1], vcodec: v.codec_name ?? '', pixFmt: v.pix_fmt ?? '', bitrate: Number(j.format?.bit_rate) || 0,
    colorSpace: v.color_space ?? '', colorTransfer: v.color_transfer ?? '', colorRange: v.color_range ?? '', interlaced: /^(tt|bb|tb|bt)$/.test(v.field_order ?? ''),
    acodec: a?.codec_name ?? null, audioRate: Number(a?.sample_rate) || 0, audioChannels: a?.channels ?? 0,
  };
}
export async function probe(file: string): Promise<MediaInfo> {
  const st = await fs.promises.stat(file).catch(() => null);
  if (!st?.isFile()) throw new Error('The file could not be found.');
  let out: string;
  try { out = (await run(ffprobePath(), ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], { timeout: 60000 })).stdout; }
  catch { throw new Error('This file could not be read as a video. It may be damaged or in an unsupported format.'); }
  return parseProbe(file, st.size, JSON.parse(out));
}
/** True when the built-in player cannot be trusted with the original, so a preview copy is needed. */
export function needsProxy(i: MediaInfo): boolean {
  const v = i.vcodec === 'h264' ? /^yuvj?420p$/.test(i.pixFmt) : ['vp8', 'vp9', 'av1'].includes(i.vcodec) && !/1[02]/.test(i.pixFmt);
  const a = !i.acodec || ['aac', 'mp3', 'opus', 'vorbis', 'flac'].includes(i.acodec);
  return !v || !a || !/mov|mp4|matroska|webm/.test(i.container);
}
/** Length of a sound file in seconds, or 0 when it has no readable sound. */
export async function audioLength(file: string): Promise<number> {
  try { const j = JSON.parse((await run(ffprobePath(), ['-v', 'error', '-select_streams', 'a:0', '-show_entries', 'stream=codec_type:format=duration', '-of', 'json', file], { timeout: 30000 })).stdout); return j.streams?.length ? Number(j.format?.duration) || 0 : 0; } catch { return 0; }
}
