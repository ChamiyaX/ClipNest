import { BrowserWindow, ipcMain } from 'electron'; import path from 'node:path'; import type { OverlayRenderer } from './renderQueue';
/** A hidden page draws text and images with the same code and engine as the on-screen preview, so exports match it. */
export function createOverlayRenderer(preloadDir: string): { render: OverlayRenderer; dispose: () => void } {
  let win: Promise<BrowserWindow> | null = null, live: BrowserWindow | null = null, seq = 0; const jobs = new Map<number, { ok: (v: any) => void; no: (e: Error) => void }>();
  const own = (e: Electron.IpcMainEvent) => live && e.sender === live.webContents;
  ipcMain.on('overlay:done', (e, id, result, error) => { if (!own(e)) return; const j = jobs.get(id); jobs.delete(id); if (error) j?.no(new Error(error)); else j?.ok(result); });
  const open = () => win ??= new Promise<BrowserWindow>((ok, no) => {
    const w = (live = new BrowserWindow({ show: false, width: 400, height: 300, webPreferences: { preload: path.join(preloadDir, 'overlay.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } }));
    const reset = (m: string) => { win = null; if (live === w) live = null; const e = new Error(m); jobs.forEach((j) => j.no(e)); jobs.clear(); no(e); if (!w.isDestroyed()) w.destroy(); };
    const t = setTimeout(() => reset('The design renderer did not start.'), 30000);
    const ready = (e: Electron.IpcMainEvent) => { if (e.sender !== w.webContents) return; clearTimeout(t); ipcMain.removeListener('overlay:ready', ready); ok(w); };
    ipcMain.on('overlay:ready', ready); w.webContents.on('render-process-gone', () => reset('The design renderer stopped unexpectedly.')); w.on('closed', () => { win = null; if (live === w) live = null; });
    w.webContents.on('will-navigate', (e) => e.preventDefault()); w.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); void w.loadURL('wvs://app/overlay.html');
  });
  return {
    async render(spec) { const w = await open(), id = ++seq; return new Promise((ok, no) => { const t = setTimeout(() => { jobs.delete(id); no(new Error('Drawing the design took too long.')); }, 60000); jobs.set(id, { ok: (v) => { clearTimeout(t); ok(v); }, no: (e) => { clearTimeout(t); no(e); } }); w.webContents.send('overlay:job', id, spec); }); },
    dispose() { live?.destroy(); },
  };
}
