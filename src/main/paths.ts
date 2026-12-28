import path from 'node:path'; import fs from 'node:fs';
let root = '';
const DIRS = ['database', 'projects', 'templates', 'media-library', 'cache', 'logs', 'credentials'] as const;
export function initPaths(dir: string) { root = dir; for (const d of DIRS) fs.mkdirSync(path.join(root, d), { recursive: true }); }
export const dataRoot = () => root;
export const dataDir = (d: (typeof DIRS)[number], ...rest: string[]) => path.join(root, d, ...rest);

let bin = '';
export const setBinDir = (d: string) => { bin = d; };
export const ffmpegPath = () => path.join(bin, 'ffmpeg.exe');
export const ffprobePath = () => path.join(bin, 'ffprobe.exe');

export async function dirSize(dir: string): Promise<number> {
  let n = 0;
  for (const e of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) {
    const p = path.join(dir, e.name);
    n += e.isDirectory() ? await dirSize(p) : (await fs.promises.stat(p).catch(() => ({ size: 0 }))).size;
  }
  return n;
}
/** Free bytes on the volume of `p`, walking up to the nearest folder that exists. */
export async function freeSpace(p: string): Promise<number> {
  let d = path.resolve(p);
  while (!fs.existsSync(d) && path.dirname(d) !== d) d = path.dirname(d);
  const s = await fs.promises.statfs(d); return s.bavail * s.bsize;
}
export function safeName(s: string, max = 100): string {
  let v = s.normalize('NFC').replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim();
  v = [...v].slice(0, max).join('').replace(/[. ]+$/, '');
  if (!v || /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(v)) v = `_${v}`;
  return v;
}
