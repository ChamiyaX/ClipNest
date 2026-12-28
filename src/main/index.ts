import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, powerSaveBlocker, protocol, safeStorage, session, shell, Tray } from 'electron';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { randomUUID } from 'node:crypto';
import type { Api, Events } from '../shared/api'; import type { Asset, GpuReport, MediaInfo, Task } from '../shared/types'; import { formatDuration } from '../shared/time';
import { dataDir, dataRoot, dirSize, ffmpegPath, ffprobePath, freeSpace, initPaths, setBinDir } from './paths'; import { Db } from './db'; import { Repo } from './repo'; import { SCHEMAS } from './schemas'; import { log } from './logger';
import { audioLength, needsProxy, probe } from './probe'; import { detectGpu, sampleUsage } from './gpu'; import { makeProxy, makeThumbs, makeWave, measureMusic, musicFile, proxyFile, saveFrame, thumbDir, waveFile } from './mediaJobs'; import { RenderQueue } from './renderQueue'; import { createOverlayRenderer } from './overlayWindow'; import { makeHandler } from './serve'; import { killAll, run } from './proc';
import { decodeText, parseSubtitles } from '../shared/subtitles'; import { BRAND } from '../shared/brand'; import { Credentials } from './credentials'; import { Accounts } from './publish/accounts'; import { PublishQueue } from './publish/queue'; import { youtube } from './publish/youtube'; import { facebook, instagram } from './publish/meta'; import { creatorInfo, tiktok } from './publish/tiktok';

const IMG = ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif', 'avif'], VID = ['mp4', 'mov', 'mkv', 'm4v', 'webm', 'avi', 'mts', 'm2ts', 'ts', 'wmv', 'flv', 'mpg', 'mpeg', '3gp'], AUD = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac'];
const root = process.env.WVS_DATA_DIR || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'ClipNest');
initPaths(root); app.setPath('userData', path.join(root, 'cache', 'app')); app.setAppUserModelId('com.helacode.clipnest');
setBinDir(app.isPackaged ? path.join(process.resourcesPath, 'ffmpeg') : path.join(app.getAppPath(), 'vendor', 'ffmpeg'));
protocol.registerSchemesAsPrivileged([{ scheme: 'wvs', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);

let win: BrowserWindow | null = null, tray: Tray | null = null, repo!: Repo, renders!: RenderQueue, publishing!: PublishQueue, accounts!: Accounts, gpu: GpuReport | null = null, overlay!: ReturnType<typeof createOverlayRenderer>;
let quitting = false, flushDone: (() => void) | null = null, blocker: number | null = null; const tasks = new Map<string, Task & { ac: AbortController }>();
const dist = path.join(app.getAppPath(), 'dist'), icon = path.join(dist, 'main', 'icon.png');
const send = <K extends keyof Events>(e: K, v: Events[K]) => { if (win && !win.isDestroyed()) win.webContents.send(`ev:${e}`, v); };
const taskList = (): Task[] => [...tasks.values()].map(({ ac: _, ...t }) => t);

async function task(id: string, label: string, projectId: string | undefined, f: (p: (n: number) => void, s: AbortSignal) => Promise<void>) {
  if (tasks.has(id) && !tasks.get(id)!.error) return; const t = { id, label, projectId, progress: 0 as number | null, ac: new AbortController() } as Task & { ac: AbortController }; tasks.set(id, t); let last = 0;
  send('tasks', taskList());
  try { await f((n) => { t.progress = n; if (Date.now() - last > 200) { last = Date.now(); send('tasks', taskList()); } }, t.ac.signal); tasks.delete(id); }
  catch (e) { if (t.ac.signal.aborted) tasks.delete(id); else { log('error', 'task', e); t.error = `${label} failed.`; setTimeout(() => { if (tasks.get(id) === t) { tasks.delete(id); send('tasks', taskList()); } }, 15000); } }
  send('tasks', taskList());
}
function sourceJobs(sid: string, pid?: string) {
  const s = repo.source(sid); if (!s || s.missing) return;
  if (!s.thumbs || !fs.existsSync(thumbDir(sid))) void task(`thumbs-${sid}`, 'Creating timeline pictures', pid, async (p, sig) => { const n = await makeThumbs(sid, s.info, p, sig); repo.updateSource(sid, { thumbs: n }); const x = repo.source(sid); if (x) send('source', x); });
  if (!s.wave && s.info.acodec) void task(`wave-${sid}`, 'Reading the sound', pid, async (p, sig) => { await makeWave(sid, s.info, p, sig); const x = repo.source(sid); if (x) send('source', x); });
  if (s.proxy === 'needed') proxyJob(sid, pid);
  if (s.proxy === 'ready' && !fs.existsSync(proxyFile(sid))) { repo.updateSource(sid, { proxy: needsProxy(s.info) ? 'needed' : 'none' }); if (needsProxy(s.info)) proxyJob(sid, pid); }
}
function proxyJob(sid: string, pid?: string) {
  const s = repo.source(sid); if (!s || s.missing) return;
  void task(`proxy-${sid}`, 'Creating preview copy', pid, async (p, sig) => { await makeProxy(sid, s.info, !!gpu?.nvenc && repo.settings().hardware, p, sig); repo.updateSource(sid, { proxy: 'ready' }); const x = repo.source(sid); if (x) send('source', x); });
}
function dropSourceCache(sid: string) { tasks.get(`thumbs-${sid}`)?.ac.abort(); tasks.get(`wave-${sid}`)?.ac.abort(); fs.rmSync(waveFile(sid), { force: true }); tasks.get(`music-${sid}`)?.ac.abort(); fs.rmSync(musicFile(sid), { force: true }); tasks.get(`proxy-${sid}`)?.ac.abort(); fs.rmSync(thumbDir(sid), { recursive: true, force: true }); fs.rmSync(proxyFile(sid), { force: true }); }
const pick = async (title: string, name: string, ext: string[], multi = false) => { const r = await dialog.showOpenDialog(win!, { title, filters: [{ name, extensions: ext }, { name: 'All files', extensions: ['*'] }], properties: multi ? ['openFile', 'multiSelections'] : ['openFile'] }); return r.canceled ? [] : r.filePaths; };

async function importAsset(file: string, copy: boolean): Promise<Asset> {
  const st = await fs.promises.stat(file).catch(() => null); if (!st?.isFile()) throw new Error(`"${path.basename(file)}" could not be found.`);
  const ext = path.extname(file).slice(1).toLowerCase(), image = IMG.includes(ext), audio = AUD.includes(ext); if (!image && !audio && !VID.includes(ext)) throw new Error(`"${path.basename(file)}" is not a supported image, video or sound file.`);
  const old = repo.assetByPath(file); if (old && !copy) return old;
  let w = 0, h = 0, len: number | null = null, copyNeeded = false; if (audio) { if (!(len = await audioLength(file))) throw new Error(`"${path.basename(file)}" could not be read as a sound file.`); } else if (image) { const s = await imageSize(file); w = s.w; h = s.h; } else { const i = await probe(file); w = i.displayWidth; h = i.displayHeight; len = i.duration; copyNeeded = needsProxy(i); }
  const id = randomUUID(); let dest = file; if (copy) { dest = dataDir('media-library', `${id}.${ext}`); await fs.promises.copyFile(file, dest); }
  return repo.addAsset({ id, kind: image ? 'image' : audio ? 'audio' : 'video', name: path.basename(file), path: dest, managed: copy, width: w, height: h, size: st.size }, len, copyNeeded);
}
/** Extra videos are played by the app, so formats it cannot play get a preview copy. The original is always used for rendering. */
async function readyAsset(id: string): Promise<Asset> {
  let a = repo.assetById(id); if (!a || a.missing) throw new Error('This file was moved or deleted.'); if (a.kind === 'image') return a;
  const i = a.kind === 'video' && (!a.duration || !a.playable) ? await probe(a.path) : null; if (!a.duration) { repo.measureAsset(id, i ? i.duration : await audioLength(a.path), !!i && needsProxy(i)); a = repo.assetById(id)!; }
  if (i && !a.playable) void task(`asset-${id}`, 'Creating preview copy', undefined, async (p, sig) => { await makeProxy(id, i, !!gpu?.nvenc && repo.settings().hardware, p, sig); send('assets', null); });
  return a;
}
function dropAssetCopy(id: string) { tasks.get(`asset-${id}`)?.ac.abort(); fs.rmSync(proxyFile(id), { force: true }); }
async function saveVoice(data: Uint8Array, name: string): Promise<Asset> {
  const id = randomUUID(), raw = dataDir('media-library', `${id}.webm`), out = dataDir('media-library', `${id}.wav`); await fs.promises.mkdir(path.dirname(out), { recursive: true });
  try {
    await fs.promises.writeFile(raw, data); await run(ffmpegPath(), ['-v', 'error', '-nostdin', '-y', '-i', raw, '-map', '0:a:0', '-af', 'aresample=async=1:first_pts=0', '-ac', '1', '-ar', '48000', '-c:a', 'pcm_s16le', out]);
    const len = await audioLength(out); if (!len) throw new Error('empty'); return repo.addAsset({ id, kind: 'audio', name, path: out, managed: true, width: 0, height: 0, size: fs.statSync(out).size }, len);
  } catch (e) { log('error', 'voice', e); fs.rmSync(out, { force: true }); throw new Error('The recording could not be saved. Check the free space on your drive and try again.'); } finally { fs.rmSync(raw, { force: true }); }
}
async function readSubtitles(f: string) {
  const st = await fs.promises.stat(f).catch(() => null); if (!st?.isFile()) throw new Error('The file could not be found.'); if (st.size > 10e6) throw new Error('This file is too large to be a subtitle file.');
  const cues = parseSubtitles(decodeText(await fs.promises.readFile(f))).slice(0, 50000); if (!cues.length) throw new Error(`No subtitles were found in "${path.basename(f)}". Use an SRT or VTT file.`); return { name: path.basename(f), cues };
}
async function imageSize(f: string) {
  try { const s = JSON.parse((await run(ffprobePath(), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', f], { timeout: 20000 })).stdout).streams[0]; if (s.width && s.height) return { w: s.width as number, h: s.height as number }; } catch { /* reported below */ }
  throw new Error(`"${path.basename(f)}" could not be read as an image.`);
}
async function redetect() { gpu = await detectGpu(); renders.setGpu(gpu); send('gpu', gpu); return gpu; }
const storage = async () => { const c = await Promise.all(['thumbs', 'proxies', 'waves', 'render'].map((d) => dirSize(dataDir('cache', d)))); return { cacheBytes: c.reduce((a, b) => a + b, 0), libraryBytes: await dirSize(dataDir('media-library')), dataDir: dataRoot(), freeBytes: await freeSpace(dataRoot()) }; };
const outputOf = (id: string) => { const j = renders.job(id); return j?.outputExists ? j.outputPath : null; };
const needOutput = (id: string) => { const o = outputOf(id); if (!o) throw new Error('The rendered file was moved or deleted.'); return o; };
const URL_OK = /^https:\/\/([\w-]+\.)*(youtube\.com|google\.com|facebook\.com|instagram\.com|tiktok\.com)(\/|$)/;
let fonts: string[] | null = null;

const handlers: { [K in keyof Api]: (...a: Parameters<Api[K]>) => ReturnType<Api[K]> | Promise<ReturnType<Api[K]>> } = {
  'app.init': () => ({ settings: repo.settings(), gpu, version: app.getVersion(), lastProjectId: repo.getKey<string>('lastProject'), ffmpegOk: fs.existsSync(ffmpegPath()) && fs.existsSync(ffprobePath()) }),
  'app.flushed': () => { flushDone?.(); }, 'app.openUrl': async (u) => { if (!URL_OK.test(u) && !(BRAND.website && u === BRAND.website) && !(BRAND.email && u === `mailto:${BRAND.email}`)) throw new Error('This link is not allowed.'); await shell.openExternal(u); }, 'app.openLogs': async () => { await shell.openPath(dataDir('logs')); }, 'app.openLicenses': async () => { const e = await shell.openPath(path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'THIRD-PARTY-NOTICES.txt')); if (e) throw new Error('The license file could not be opened.'); },
  'settings.set': (p) => { const s = repo.setSettings(p); if (p.theme) theme(); renders.pump(); return s; },
  'dialog.folder': async () => { const r = await dialog.showOpenDialog(win!, { title: 'Choose a folder', properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? null : r.filePaths[0]; },
  'gpu.detect': redetect, 'usage.sample': sampleUsage,
  'diagnostics.save': async () => {
    const r = await dialog.showSaveDialog(win!, { title: 'Save diagnostic report', defaultPath: 'clipnest-diagnostics.txt' }); if (r.canceled || !r.filePath) return null;
    const enc = await run(ffmpegPath(), ['-hide_banner', '-encoders']).then((x) => x.stdout.split('\n').filter((l) => /h264|hevc/.test(l)).join('\n')).catch(String);
    const last = renders.history().slice(0, 20).map((j) => `${j.status}\t${j.processing ?? '-'}\t${j.error ?? j.warning ?? ''}`).join('\n');
    await fs.promises.writeFile(r.filePath, [`ClipNest ${app.getVersion()}`, `Windows ${os.release()} ${os.arch()}`, `CPU ${os.cpus()[0]?.model} x${os.cpus().length}`, `RAM ${Math.round(os.totalmem() / 2 ** 30)} GB`, `Electron ${process.versions.electron}`, '', JSON.stringify(await redetect(), null, 2), '', 'Encoders', enc, '', 'Recent renders', last].join('\r\n')); return r.filePath;
  },
  'storage.info': storage,
  'storage.clearCache': async () => { if (renders.busy) throw new Error('Wait for the current render to finish first.'); for (const t of tasks.values()) t.ac.abort(); for (const d of ['thumbs', 'proxies', 'waves', 'render']) await fs.promises.rm(dataDir('cache', d), { recursive: true, force: true }); return storage(); },
  'fonts.list': async () => {
    fonts ??= await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', '[Console]::OutputEncoding=[Text.Encoding]::UTF8;Add-Type -AssemblyName System.Drawing;(New-Object System.Drawing.Text.InstalledFontCollection).Families|%{$_.Name}'], { timeout: 20000 }).then((r) => r.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)).catch(() => null);
    return fonts?.length ? fonts : ['Arial', 'Arial Black', 'Calibri', 'Georgia', 'Impact', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Verdana'];
  },
  'projects.list': () => repo.listProjects(), 'projects.create': (n) => repo.createProject(n), 'projects.open': (id) => { const p = repo.loadProject(id); repo.setKey('lastProject', id); if (p.source) sourceJobs(p.source.id, id); for (const a of new Set(p.doc.clips.flatMap((c) => c.media.map((m) => m.assetId)))) void readyAsset(a).catch(() => {}); return p; },
  'projects.save': (id, d) => { repo.saveDoc(id, d); return Date.now(); }, 'projects.rename': (id, n) => repo.renameProject(id, n), 'projects.archive': (id, v) => repo.archiveProject(id, v),
  'projects.delete': (id) => { const s = repo.deleteProject(id); if (repo.getKey('lastProject') === id) repo.setKey('lastProject', null); if (s) dropSourceCache(s.id); },
  'media.import': async (pid, file) => {
    const f = file ?? (await pick('Choose a video', 'Videos', VID))[0]; if (!f) return null;
    const info = await probe(f), old = repo.projectSource(pid), sid = repo.addSource(info); repo.setProjectSource(pid, sid); if (old && !repo.db.get('SELECT 1 FROM projects WHERE source_id=?', old.id)) { repo.db.run('DELETE FROM source_media WHERE id=?', old.id); dropSourceCache(old.id); }
    sourceJobs(sid, pid); return repo.source(sid);
  },
  'media.relink': async (pid) => {
    const s = repo.projectSource(pid); if (!s) return null; const f = (await pick(`Find "${s.info.name}"`, 'Videos', VID))[0]; if (!f) return null; const i: MediaInfo = await probe(f);
    if (i.duration < s.info.duration - 0.1) { const need = repo.loadDoc(pid).clips.reduce((a, c) => Math.max(a, c.end), 0); if (i.duration < need - 0.05) throw new Error(`That video is ${formatDuration(i.duration)} long, but your clips need at least ${formatDuration(need)}. Choose the original file.`); }
    if (Math.abs(i.duration - s.info.duration) > 0.1 || i.width !== s.info.width || i.fpsNum * s.info.fpsDen !== s.info.fpsNum * i.fpsDen) { const r = await dialog.showMessageBox(win!, { type: 'warning', message: 'This looks like a different video', detail: 'Its length, size or frame rate does not match the original. Your cuts may land in the wrong places.', buttons: ['Use it anyway', 'Cancel'], defaultId: 1, cancelId: 1 }); if (r.response) return null; }
    dropSourceCache(s.id); repo.updateSource(s.id, { info: i, thumbs: 0, proxy: needsProxy(i) ? 'needed' : 'none' }); sourceJobs(s.id, pid); return repo.source(s.id);
  },
  'media.makeProxy': (sid) => proxyJob(sid),
  'media.music': async (sid) => {
    const s = repo.source(sid), f = musicFile(sid), id = `music-${sid}`; if (!s || s.missing) throw new Error('The source video has been moved or deleted.'); if (!s.info.acodec) throw new Error('This video has no sound.');
    if (!fs.existsSync(f)) { void task(id, 'Looking for songs', repo.getKey('lastProject') ?? undefined, (p, sig) => measureMusic(sid, s.info, p, sig)); const mine = tasks.get(id); while (tasks.get(id) === mine && mine && !mine.error) await new Promise((r) => setTimeout(r, 150)); if (mine?.error) throw new Error('The sound could not be read.'); }
    return fs.existsSync(f) ? (JSON.parse(await fs.promises.readFile(f, 'utf8')) as number[]) : [];
  },
  'media.saveFrame': async (pid, at) => {
    const s = repo.projectSource(pid); if (!s || s.missing) throw new Error('The source video has been moved or deleted.');
    const r = await dialog.showSaveDialog(win!, { title: 'Save this frame', defaultPath: `${path.parse(s.info.name).name} ${at.toFixed(2)}s.png`, filters: [{ name: 'PNG image', extensions: ['png'] }] }); if (r.canceled || !r.filePath) return null;
    await saveFrame(s.info, at, r.filePath); return r.filePath;
  },
  'tasks.list': taskList, 'tasks.cancel': (id) => { tasks.get(id)?.ac.abort(); },
  'assets.list': () => repo.assets(),
  'assets.import': async (paths, copy, kind) => { const f = paths ?? (await pick(kind === 'image' ? 'Choose images' : kind === 'audio' ? 'Choose a sound file' : kind === 'video' ? 'Choose a video' : 'Choose media', kind === 'image' ? 'Images' : kind === 'audio' ? 'Sound files' : kind === 'video' ? 'Videos' : 'Images, videos and sound', kind === 'image' ? IMG : kind === 'audio' ? AUD : kind === 'video' ? VID : [...IMG, ...VID, ...AUD], kind === 'image' || kind === 'any')); const out: Asset[] = []; for (const x of f) out.push(await importAsset(x, copy)); return out; },
  'assets.ready': readyAsset, 'subtitles.import': async (p) => { const f = p ?? (await pick('Choose a subtitle file', 'Subtitles', ['srt', 'vtt']))[0]; return f ? readSubtitles(f) : null; }, 'voice.save': saveVoice,
  'assets.usage': (id) => repo.assetUsage(id), 'assets.delete': (id) => { const a = repo.assetById(id); repo.deleteAsset(id); dropAssetCopy(id); if (a?.managed && path.dirname(a.path) === dataDir('media-library')) fs.rmSync(a.path, { force: true }); },
  'assets.relink': async (id) => { const a = repo.assetById(id); if (!a) return null; const f = (await pick(`Find "${a.name}"`, 'Media', a.kind === 'image' ? IMG : a.kind === 'audio' ? AUD : VID))[0]; if (!f) return null; const s = a.kind === 'image' ? await imageSize(f) : a.kind === 'audio' ? { w: 0, h: 0 } : await probe(f).then((i) => ({ w: i.displayWidth, h: i.displayHeight })); dropAssetCopy(id); repo.relinkAsset(id, f, fs.statSync(f).size, s.w, s.h); return a.kind === 'image' ? repo.assetById(id) : readyAsset(id); },
  'assets.reveal': (id) => { const a = repo.assetById(id); if (a) shell.showItemInFolder(a.path); },
  'templates.list': () => repo.templates(), 'templates.save': (n, d) => repo.addTemplate(n, d), 'templates.delete': (id) => repo.deleteTemplate(id),
  'render.state': () => renders.state(), 'render.history': () => renders.history(), 'render.check': (p, c, j) => renders.check(p, c, j), 'render.enqueue': (p, c, j) => renders.enqueue(p, c, j), 'render.pause': (v) => renders.setPaused(v), 'render.cancel': (i) => renders.cancel(i), 'render.retry': (i) => renders.retry(i), 'render.clear': () => renders.clearFinished(),
  'render.play': async (id) => { const e = await shell.openPath(needOutput(id)); if (e) throw new Error(e); }, 'render.reveal': (id) => shell.showItemInFolder(needOutput(id)),
  'render.openDir': async (pid) => { const p = repo.loadProject(pid), d = renders.outputDir(p.doc.export, p.name); fs.mkdirSync(d, { recursive: true }); await shell.openPath(d); },
  'accounts.list': () => accounts.list(), 'accounts.platforms': () => accounts.platforms(), 'accounts.setKeys': (p, i, s) => { if (!i) return accounts.setKeys(p, null); const old = accounts.keys(p); if (!s && !old) throw new Error('Enter the client secret.'); accounts.setKeys(p, { clientId: i, clientSecret: s ?? old!.clientSecret }); },
  'accounts.connect': async (p) => { const r = await accounts.connect(p); win?.show(); win?.focus(); return r; }, 'accounts.cancelConnect': () => accounts.cancelConnect(), 'accounts.disconnect': (id) => accounts.disconnect(id), 'accounts.creatorInfo': async (id) => creatorInfo(await accounts.token(id)),
  'publish.state': () => publishing.state(), 'publish.history': () => publishing.history(), 'publish.check': (i) => publishing.check(i), 'publish.add': (i) => publishing.add(i), 'publish.pause': (v) => publishing.setPaused(v), 'publish.action': (id, a) => publishing.action(id, a), 'publish.reschedule': (id, at) => publishing.reschedule(id, at), 'publish.clear': () => publishing.clearFinished(),
  'publish.manual': (id, c) => { clipboard.writeText(c); shell.showItemInFolder(needOutput(id)); },
};
function theme() { const d = repo.settings().theme === 'dark'; win?.setTitleBarOverlay({ color: d ? '#121316' : '#f1f1ee', symbolColor: d ? '#c9cbd1' : '#33363d', height: 40 }); win?.setBackgroundColor(d ? '#121316' : '#f1f1ee'); }
function awake() { const want = renders.busy || publishing.state().jobs.some((j) => j.status === 'uploading' || j.status === 'scheduled'); if (want && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension'); if (!want && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null; } }
const flush = () => new Promise<void>((r) => { if (!win || win.isDestroyed() || win.webContents.isCrashed()) return r(); const t = setTimeout(r, 4000); flushDone = () => { clearTimeout(t); flushDone = null; r(); }; send('flush', null); });
function show() { if (!win) createWindow(); else { win.show(); if (win.isMinimized()) win.restore(); win.focus(); } }
function background() {
  if (!tray) { tray = new Tray(nativeImage.createFromPath(icon).resize({ width: 16, height: 16 })); tray.setToolTip('ClipNest is working in the background'); tray.setContextMenu(Menu.buildFromTemplate([{ label: 'Open ClipNest', click: show }, { type: 'separator' }, { label: 'Quit', click: () => void quit() }])); tray.on('click', show); }
  win?.hide();
}
async function quit() { if (quitting) return; await flush(); quitting = true; publishing.stop(); await Promise.race([renders.stop(), new Promise((r) => setTimeout(r, 5000))]); for (const t of tasks.values()) t.ac.abort(); killAll(); tray?.destroy(); overlay.dispose(); repo.setKey('cleanExit', true); repo.db.close(); app.exit(0); }
function createWindow() {
  win = new BrowserWindow({ width: 1440, height: 900, minWidth: 1080, minHeight: 680, show: false, title: 'ClipNest', icon, titleBarStyle: 'hidden', titleBarOverlay: { color: '#121316', symbolColor: '#c9cbd1', height: 40 }, backgroundColor: '#121316',
    webPreferences: { preload: path.join(dist, 'preload', 'index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: false } });
  theme(); win.once('ready-to-show', () => win?.show()); win.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.on('render-process-gone', (_, d) => { log('error', 'ui', `renderer gone: ${d.reason}`); if (!quitting && d.reason !== 'clean-exit') win?.reload(); });
  let asking = false;
  win.on('close', (e) => {
    if (quitting) return; e.preventDefault(); if (asking) return; asking = true;
    void (async () => {
      const n = publishing.pendingLocal(), busy = renders.busy || (renders.hasQueued() && !renders.paused);
      if (!busy && !n) return quit();
      const r = await dialog.showMessageBox(win!, { type: 'question', message: 'Work is still in progress', detail: [busy ? 'Clips are still rendering.' : '', n ? `${n} post${n > 1 ? 's are' : ' is'} waiting to be published. Scheduled posts only go out while this app is running.` : ''].filter(Boolean).join('\n'), buttons: ['Keep running in background', 'Quit anyway', 'Cancel'], defaultId: 0, cancelId: 2 });
      if (r.response === 0) { await flush(); background(); } else if (r.response === 1) await quit();
    })().finally(() => { asking = false; });
  });
  void win.loadURL('wvs://app/index.html');
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', show); app.on('window-all-closed', () => { /* quitting is explicit */ }); app.on('before-quit', (e) => { if (!quitting && repo) { e.preventDefault(); void quit(); } });
  process.on('uncaughtException', (e) => log('error', 'main', e)); process.on('unhandledRejection', (e) => log('error', 'main', e));
  void app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    try { repo = new Repo(new Db(dataDir('database', 'studio.sqlite'))); } catch (e) { log('error', 'db', e); dialog.showErrorBox('ClipNest could not open its data', `${e instanceof Error ? e.message : e}\n\nYour files are in ${dataRoot()}`); app.exit(1); return; }
    if (repo.getKey('cleanExit') === false) log('warn', 'main', 'previous session did not close normally; state recovered from the last autosave'); repo.setKey('cleanExit', false);
    fs.rmSync(dataDir('cache', 'render'), { recursive: true, force: true });
    // The only permission this app ever uses is the microphone, for voice recording in its own window.
    const own = (w: Electron.WebContents | null) => !!win && !win.isDestroyed() && w === win.webContents;
    session.defaultSession.setPermissionRequestHandler((w, p, cb, d) => { const t = (d as Electron.MediaAccessPermissionRequest).mediaTypes; cb(p === 'media' && own(w) && d.isMainFrame && !!t?.length && t.every((x) => x === 'audio')); });
    session.defaultSession.setPermissionCheckHandler((w, p, _, d) => p === 'media' && own(w) && d.mediaType === 'audio');
    protocol.handle('wvs', makeHandler(() => repo, path.join(dist, 'renderer'), outputOf));
    overlay = createOverlayRenderer(path.join(dist, 'preload')); renders = new RenderQueue(repo, overlay.render);
    const cred = new Credentials({ available: () => safeStorage.isEncryptionAvailable(), encrypt: (s) => safeStorage.encryptString(s), decrypt: (b) => safeStorage.decryptString(b) });
    accounts = new Accounts(repo, cred, { youtube: youtube(), facebook: facebook(), instagram: instagram(), tiktok: tiktok() }, (u) => shell.openExternal(u), () => send('accounts', null)); publishing = new PublishQueue(repo, accounts);
    renders.on('change', () => { send('render', null); awake(); }); renders.on('progress', (p) => send('renderProgress', p)); publishing.on('change', () => { send('publish', null); awake(); }); publishing.on('progress', (p) => send('publishProgress', p));
    ipcMain.handle('api', async (e, m: string, a: unknown) => {
      try {
        if (!win || e.sender !== win.webContents || e.senderFrame !== win.webContents.mainFrame || !e.senderFrame?.url.startsWith('wvs://app/')) throw new Error('Request refused.');
        if (!Object.hasOwn(SCHEMAS, m)) throw new Error('Unknown request.'); const k = m as keyof Api, p = SCHEMAS[k].safeParse(a);
        if (!p.success) { log('warn', 'ipc', `${m}: ${p.error.message}`); throw new Error(`Some values are not valid (${p.error.issues[0].path.slice(1).join('.') || m}: ${p.error.issues[0].message}).`); }
        return { ok: true, value: await (handlers[k] as any)(...p.data) };
      } catch (x) { log('warn', 'api', `${m}: ${x instanceof Error ? x.message : x}`); return { ok: false, error: x instanceof Error ? x.message : String(x) }; }
    });
    createWindow(); publishing.start(); void redetect().then(() => renders.pump());
  });
}
