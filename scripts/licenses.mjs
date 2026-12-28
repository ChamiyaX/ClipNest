// Writes THIRD-PARTY-NOTICES.txt for everything that ships in the installer.
import fs from 'node:fs'; import path from 'node:path';
const seen = new Map(), add = (n) => { if (seen.has(n)) return; const d = path.join('node_modules', n); if (!fs.existsSync(d)) return; const p = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')), f = fs.readdirSync(d).find((x) => /^licen[sc]e/i.test(x)); seen.set(n, `${n} ${p.version} (${p.license})\n${f ? fs.readFileSync(path.join(d, f), 'utf8').trim() : p.homepage ?? ''}`); Object.keys(p.dependencies ?? {}).forEach(add); };
['react', 'react-dom', 'zustand', 'zod', 'lucide-react'].forEach(add);
const ff = 'vendor/ffmpeg/FFMPEG-README.txt', head = `ClipNest includes the following third-party software.

FFmpeg
The files ffmpeg.exe and ffprobe.exe in resources\\ffmpeg are unmodified builds from https://www.gyan.dev/ffmpeg/builds/, started as separate programs.
They are licensed under the GNU General Public License version 3 (see resources\\ffmpeg\\FFMPEG-LICENSE.txt).
Source code: https://ffmpeg.org/download.html and https://github.com/FFmpeg/FFmpeg. Build details: resources\\ffmpeg\\FFMPEG-README.txt${fs.existsSync(ff) ? '' : ' (missing)'}
FFmpeg is a trademark of Fabrice Bellard, originator of the FFmpeg project.

Electron ${JSON.parse(fs.readFileSync('node_modules/electron/package.json', 'utf8')).version} (MIT), Chromium and Node.js
Licenses: LICENSE.electron.txt and LICENSES.chromium.html in the application folder.
`; fs.writeFileSync('THIRD-PARTY-NOTICES.txt', [head, ...seen.values()].join(`\n${'-'.repeat(70)}\n\n`)); console.log(`Notices written for ${seen.size} packages.`);
