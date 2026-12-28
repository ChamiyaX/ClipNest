import { contextBridge, ipcRenderer } from 'electron';
contextBridge.exposeInMainWorld('overlay', {
  onJob: (cb: (id: number, spec: unknown) => void) => { ipcRenderer.on('overlay:job', (_, id, spec) => cb(id, spec)); ipcRenderer.send('overlay:ready'); },
  done: (id: number, result: unknown, error: string | null) => ipcRenderer.send('overlay:done', id, result, error),
});
