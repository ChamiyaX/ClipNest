import { contextBridge, ipcRenderer, webUtils } from 'electron'; import { EVENTS } from '../shared/api';
// One validated entry point; the main process checks the method name, arguments and sender of every call.
contextBridge.exposeInMainWorld('wvs', {
  call: async (m: unknown, ...a: unknown[]) => { const r = await ipcRenderer.invoke('api', String(m), a); if (r.ok) return r.value; throw new Error(r.error); },
  on: (e: string, cb: (v: unknown) => void) => {
    if (!(EVENTS as string[]).includes(e)) throw new Error('Unknown event');
    const h = (_: unknown, v: unknown) => cb(v); ipcRenderer.on(`ev:${e}`, h); return () => { ipcRenderer.removeListener(`ev:${e}`, h); };
  },
  pathOf: (f: File) => webUtils.getPathForFile(f),
});
