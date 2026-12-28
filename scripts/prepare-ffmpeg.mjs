// Copies ffmpeg.exe and ffprobe.exe from an installed FFmpeg into vendor/ffmpeg, together with its license.
import fs from 'node:fs'; import path from 'node:path'; import { execFileSync } from 'node:child_process';
const arg = process.argv[2]; let bin = arg;
if (!bin) { try { bin = path.dirname(fs.realpathSync(execFileSync('where.exe', ['ffmpeg'], { encoding: 'utf8' }).split(/\r?\n/)[0])); } catch { console.error('FFmpeg was not found. Install it (winget install Gyan.FFmpeg) or run: npm run prepare:ffmpeg -- <folder with ffmpeg.exe>'); process.exit(1); } }
const out = 'vendor/ffmpeg'; fs.mkdirSync(out, { recursive: true });
for (const f of ['ffmpeg.exe', 'ffprobe.exe']) fs.copyFileSync(path.join(bin, f), path.join(out, f));
for (const f of ['LICENSE', 'README.txt']) { const p = path.join(bin, '..', f); if (fs.existsSync(p)) fs.copyFileSync(p, path.join(out, f === 'LICENSE' ? 'FFMPEG-LICENSE.txt' : 'FFMPEG-README.txt')); }
console.log(execFileSync(path.join(out, 'ffmpeg.exe'), ['-version'], { encoding: 'utf8' }).split('\n')[0]);
