import { create } from 'zustand'; import type { ReactNode } from 'react';
import type { AppSettings, Asset, Clip, ClipFx, Design, DesignSection, GpuReport, PlatformInfo, ProjectDoc, PublishQueueState, RenderQueueState, SocialAccount, SourceMedia, Task } from '../shared/types';
import { defaultDoc, resolveDesign } from '../shared/design'; import { isSequential, renumber } from '../shared/numbering'; import { makeClip, type Edit } from '../shared/split'; import { call, on } from './bridge';

export type Page = 'home' | 'projects' | 'editor' | 'design' | 'library' | 'queue' | 'publish' | 'history' | 'settings';
export interface Toast { id: number; kind: 'info' | 'ok' | 'error'; text: string; action?: { label: string; run: () => void } }
export interface Dialog { title: string; body: ReactNode; confirm: string; cancel?: string; danger?: boolean; input?: { label: string; value: string }; resolve: (v: string | null) => void }
interface Open { id: string; name: string; source: SourceMedia | null }
interface S {
  page: Page; settings: AppSettings; gpu: GpuReport | null; version: string; ffmpegOk: boolean; lastProjectId: string | null; ready: boolean;
  project: Open | null; doc: ProjectDoc; past: ProjectDoc[]; future: ProjectDoc[]; save: 'saved' | 'dirty' | 'saving' | 'error'; savedAt: number;
  selected: Set<string>; activeId: string | null; time: number; scope: 'shared' | 'clip'; clipboard: Design | null;
  tasks: Task[]; renders: RenderQueueState; publish: PublishQueueState; accounts: SocialAccount[]; platforms: PlatformInfo[]; assets: Asset[]; toasts: Toast[]; dialog: Dialog | null; renderOpen: boolean; vol: number; fxClip: ClipFx | null;
  /** Seconds into a freeze frame, whose source time does not move. */ hold: number; razor: boolean; snap: boolean; tlView: 'edit' | 'source'; clipCopies: Clip[];
  /** Tool shown beside the video instead of the clip list. */ panel: '' | 'media' | 'subs' | 'voice' | 'songs'; mediaId: string | null; cueId: string | null; /** What the editor shows: the video alone or the finished 9:16 picture. */ look: 'source' | 'final';
}
export const useS = create<S>(() => ({
  page: 'home', settings: { theme: 'dark', hardware: true, cpuFallback: true, concurrency: 1, copyAssets: false, firstRunDone: true, stopBatchOnFail: true, songMin: 90, songMax: 180, songSense: 'normal', defaultOutputDir: '' }, gpu: null, version: '', ffmpegOk: true, lastProjectId: null, ready: false,
  project: null, doc: defaultDoc(), past: [], future: [], save: 'saved', savedAt: 0, selected: new Set(), activeId: null, time: 0, scope: 'shared', clipboard: null,
  tasks: [], renders: { paused: false, jobs: [] }, publish: { paused: false, jobs: [] }, accounts: [], platforms: [], assets: [], toasts: [], dialog: null, renderOpen: false, vol: 1, fxClip: null, hold: 0, razor: false, snap: true, tlView: 'edit', clipCopies: [], panel: '', mediaId: null, cueId: null, look: 'source',
}));
const set = useS.setState, get = useS.getState;
let tid = 0;
export function toast(text: string, kind: Toast['kind'] = 'info', action?: Toast['action']) { const id = ++tid; set((s) => ({ toasts: [...s.toasts.filter((t) => t.text !== text).slice(-1), { id, kind, text, action }] })); setTimeout(() => dismiss(id), kind === 'error' ? 9000 : action ? 7000 : 3000); }
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }));
/** Runs an action and shows a readable message when it fails. */
export async function attempt<T>(f: () => Promise<T> | T): Promise<T | undefined> { try { return await f(); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); return undefined; } }
const ask = (d: Omit<Dialog, 'resolve'>) => new Promise<string | null>((resolve) => set({ dialog: { ...d, resolve: (v) => { set({ dialog: null }); resolve(v); } } }));
export const confirm = async (title: string, body: ReactNode, yes: string, danger = false) => (await ask({ title, body, confirm: yes, danger })) !== null;
export const prompt = (title: string, label: string, value = '', yes = 'Save') => ask({ title, body: null, confirm: yes, input: { label, value } });
export const go = (page: Page) => set({ page });

// ---- document editing, undo and autosave
let timer: ReturnType<typeof setTimeout> | null = null, chain: Promise<unknown> = Promise.resolve(), lastKey = '', lastAt = 0;
function schedule() { set({ save: 'dirty' }); if (timer) clearTimeout(timer); timer = setTimeout(() => void saveNow(), 600); }
export function saveNow(): Promise<boolean> {
  if (timer) { clearTimeout(timer); timer = null; }
  const run = async () => {
    const { project, doc, save } = get(); if (!project || save === 'saved') return true; set({ save: 'saving' });
    try { const at = await call('projects.save', project.id, doc); if (get().doc === doc) set({ save: 'saved', savedAt: at }); return true; }
    catch (e) { set({ save: 'error' }); toast(`Your changes could not be saved. ${e instanceof Error ? e.message : ''}`, 'error', { label: 'Try again', run: () => void saveNow() }); return false; }
  };
  const p = chain.then(run); chain = p; return p;
}
/** `key` merges a burst of similar edits (dragging, typing) into one undo step. */
export function edit(f: (d: ProjectDoc) => ProjectDoc, key = '') {
  const { doc, past } = get(), next = f(doc); if (next === doc) return; const now = Date.now(), merge = !!key && key === lastKey && now - lastAt < 900; lastKey = key; lastAt = now;
  set({ doc: next, past: merge ? past : [...past.slice(-99), doc], future: [] }); fixSelection(); schedule();
}
function fixSelection() { const { doc, selected, activeId } = get(), ids = new Set(doc.clips.map((c) => c.id)); const sel = new Set([...selected].filter((i) => ids.has(i))); set({ selected: sel.size === selected.size ? selected : sel, activeId: activeId && ids.has(activeId) ? activeId : doc.clips[0]?.id ?? null }); }
export function undo() { const { past, future, doc } = get(); if (!past.length) return; lastKey = ''; set({ doc: past[past.length - 1], past: past.slice(0, -1), future: [doc, ...future] }); fixSelection(); schedule(); }
export function redo() { const { past, future, doc } = get(); if (!future.length) return; lastKey = ''; set({ doc: future[0], past: [...past, doc], future: future.slice(1) }); fixSelection(); schedule(); }
/** Applies a split edit. New cuts keep the 1, 2, 3… sequence only if it was intact; manual labels always survive. */
export function editClips(f: (c: Clip[]) => Edit | Clip[], opts: { keepSequence?: boolean; key?: string } = {}): boolean {
  const { doc } = get(), r = f(doc.clips), out = Array.isArray(r) ? { clips: r, error: undefined } : r; if (!out.clips) { toast(out.error!, 'error'); return false; }
  const clips = out.clips; edit((d) => (opts.keepSequence && isSequential(d.clips, d.numbering) ? { ...d, ...renumber(clips, d.numbering) } : { ...d, clips }), opts.key); return true;
}
export const active = (s: S) => s.doc.clips.find((c) => c.id === s.activeId) ?? null;
export const targetIds = (s: S) => (s.selected.size ? s.selected : new Set(s.activeId ? [s.activeId] : []));
export const scopeDesign = (s: S): Design => { const c = active(s); return s.scope === 'clip' && c ? resolveDesign(s.doc.shared, c.overrides) : s.doc.shared; };
export function editSection<K extends DesignSection>(k: K, f: (v: Design[K]) => Design[K], key = '') {
  const s = get(), id = s.activeId;
  if (s.scope === 'shared' || !id) edit((d) => ({ ...d, shared: { ...d.shared, [k]: f(d.shared[k]) } }), key && `shared:${key}`);
  else edit((d) => ({ ...d, clips: d.clips.map((c) => (c.id === id ? { ...c, overrides: { ...c.overrides, [k]: f(resolveDesign(d.shared, c.overrides)[k]) } } : c)) }), key && `${id}:${key}`);
}
export const patchClip = (id: string, p: Partial<Clip>, key = '') => edit((d) => ({ ...d, clips: d.clips.map((c) => (c.id === id ? { ...c, ...p } : c)) }), key && `${id}:${key}`);

// ---- projects
export async function openProject(id: string, page: Page = 'editor') {
  if (!(await leave())) return; const p = await attempt(() => call('projects.open', id)); if (!p) return; lastKey = '';
  set({ project: { id: p.id, name: p.name, source: p.source }, doc: p.doc, past: [], future: [], save: 'saved', savedAt: p.updatedAt, selected: new Set(), activeId: p.doc.clips[0]?.id ?? null, time: 0, hold: 0, razor: false, clipCopies: [], panel: '', mediaId: null, cueId: null, look: p.doc.subtitles.cues.length || p.doc.clips.some((c) => c.media.length) ? 'final' : 'source', scope: 'shared', page, lastProjectId: id });
}
export async function leave() { return get().save === 'saved' || (await saveNow()) || confirm('Changes are not saved', 'Your latest changes could not be saved. If you continue, they will be lost.', 'Continue without saving', true); }
export async function newProject(path?: string) {
  const def = path ? path.split(/[\\/]/).pop()!.replace(/\.[^.]+$/, '') : ''; const name = await prompt('New project', 'Project name', def || 'My video', 'Create project'); if (!name?.trim()) return;
  const id = await attempt(() => call('projects.create', name.trim())); if (!id) return; await openProject(id); if (get().project?.id === id) await importVideo(path ?? null);
}
export async function importVideo(path: string | null) {
  const { project, doc } = get(); if (!project) return;
  if (project.source && !(await confirm('Replace the source video?', 'Your cuts, clips and subtitles belong to the current video and will be removed. The shared design is kept.', 'Replace video', true))) return;
  void doc; if (!(await saveNow())) return; const s = await attempt(() => call('media.import', project.id, path)); if (!s || get().project?.id !== project.id) return;
  set((x) => ({ project: { ...x.project!, source: s }, past: [], future: [], time: 0, hold: 0, clipCopies: [], panel: '', mediaId: null, cueId: null })); const whole = makeClip(0, s.info.duration, 1);
  set((x) => ({ doc: { ...x.doc, markers: [], subtitles: { ...x.doc.subtitles, cues: [] }, split: { ...x.doc.split, skip: undefined }, clips: [{ ...whole, partNumber: x.doc.numbering.start }], numbering: { ...x.doc.numbering, total: x.doc.numbering.start } }, activeId: whole.id, selected: new Set() })); schedule(); void saveNow();
  toast('Video added. Choose how to split it.', 'ok');
}
export const refresh = {
  async renders() { set({ renders: await call('render.state') }); }, async publish() { set({ publish: await call('publish.state') }); }, async assets() { set({ assets: await call('assets.list') }); },
  async accounts() { const [accounts, platforms] = await Promise.all([call('accounts.list'), call('accounts.platforms')]); set({ accounts, platforms }); },
};
export async function saveSettings(p: Partial<AppSettings>) { const s = await attempt(() => call('settings.set', p)); if (s) set({ settings: s }); }
let begun = false;
export async function boot() {
  if (begun) return; begun = true;
  on('render', () => void refresh.renders()); on('publish', () => void refresh.publish()); on('accounts', () => void refresh.accounts()); on('tasks', (tasks) => set({ tasks })); on('gpu', (gpu) => set({ gpu })); on('assets', () => void refresh.assets());
  on('renderProgress', (p) => set((s) => ({ renders: { ...s.renders, jobs: s.renders.jobs.map((j) => (j.id === p.id ? { ...j, progress: p.progress, speed: p.speed } : j)) } })));
  on('publishProgress', (p) => set((s) => ({ publish: { ...s.publish, jobs: s.publish.jobs.map((j) => (j.id === p.id ? { ...j, progress: p.progress, message: p.message } : j)) } })));
  on('source', (src) => set((s) => (s.project?.source?.id === src.id ? { project: { ...s.project, source: src } } : {}))); on('flush', () => void saveNow().finally(() => call('app.flushed')));
  const i = await call('app.init'); set({ settings: i.settings, gpu: i.gpu, version: i.version, lastProjectId: i.lastProjectId, ffmpegOk: i.ffmpegOk });
  await Promise.all([refresh.renders(), refresh.publish(), refresh.accounts(), refresh.assets(), call('tasks.list').then((tasks) => set({ tasks }))]); set({ ready: true });
}
