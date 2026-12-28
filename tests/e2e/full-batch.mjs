// Renders every clip of the two-hour video in the packaged app and checks each file.
// Usage: node tests/e2e/full-batch.mjs <packaged .exe>   (needs WVS_E2E_DIR, see run.mjs)
import { _electron } from 'playwright-core'; import path from 'node:path'; import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
const dir = process.env.WVS_E2E_DIR, exe = process.argv[2], data = path.join(dir, `data-full-${Date.now()}`), out = path.join(data, 'out');
const env = { ...process.env, WVS_DATA_DIR: data }; delete env.ELECTRON_RUN_AS_NODE;
const app = await _electron.launch({ executablePath: exe, args: [], env, timeout: 60000 });
let w; while (!w) { w = app.windows().find((x) => x.url().includes('index.html')); await new Promise((r) => setTimeout(r, 200)); }
const B = (n) => w.getByRole('button', { name: n, exact: true }), call = (m, ...a) => w.evaluate(([m, a]) => window.wvs.call(m, ...a), [m, a]);
await w.waitForSelector('nav.rail'); await call('settings.set', { defaultOutputDir: out });
await app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, path.join(dir, 'long.mp4'));
await B('New project').click(); await w.getByLabel('Project name').fill('Full batch'); await B('Create project').click(); await B('Split into 120 clips').click(); await w.getByText('120 clips', { exact: true }).waitFor();
await B('Render clips').first().click(); await w.getByRole('radio', { name: /^All/ }).click(); await B('Render 120 clips').click();
const t = Date.now(); let jobs = []; for (;;) { await new Promise((r) => setTimeout(r, 5000)); jobs = (await call('render.state')).jobs; if (jobs.length && jobs.every((j) => !['queued', 'rendering'].includes(j.status))) break; }
const count = {}; for (const j of jobs) count[j.status] = (count[j.status] ?? 0) + 1; console.log('jobs', jobs.length, count, 'minutes', ((Date.now() - t) / 60000).toFixed(1));
let total = 0, bad = 0; for (const j of jobs.filter((j) => j.outputPath)) { const p = JSON.parse(execFileSync('vendor/ffmpeg/ffprobe.exe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', j.outputPath])), v = p.streams.find((s) => s.codec_type === 'video'), a = p.streams.find((s) => s.codec_type === 'audio'); total += +v.duration; if (v.width !== 1080 || v.height !== 1920 || v.codec_name !== 'h264' || a?.codec_name !== 'aac' || Math.abs(v.duration - 60) > 0.2) { bad++; console.log('unexpected', path.basename(j.outputPath), v.width, v.height, v.duration, a?.codec_name); } }
console.log('files', fs.readdirSync(out, { recursive: true }).filter((f) => f.endsWith('.mp4')).length, 'unexpected', bad, 'total seconds', total.toFixed(2)); await app.close(); process.exit(bad || count.done !== 120 ? 1 : 0);
