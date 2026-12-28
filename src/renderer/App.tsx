import { Component, useEffect, useState, type ReactNode } from 'react';
import { Clapperboard, Clock3, FolderOpen, House, Images, ListVideo, Palette, Redo2, Scissors, Send, Settings as Cog, Undo2, X, Check, CircleAlert, Info, CloudOff, LoaderCircle, Film } from 'lucide-react';
import { boot, dismiss, go, redo, saveNow, undo, useS, type Page } from './store'; import { Btn, Modal } from './components/ui'; import { typing } from './components/player'; import { RenderDialog } from './components/RenderDialog';
import { Home, Projects } from './pages/Home'; import { Editor } from './pages/Editor'; import { DesignPage } from './pages/Design'; import { Library } from './pages/Library'; import { Queue } from './pages/Queue'; import { Publish } from './pages/Publish'; import { History } from './pages/History'; import { Settings } from './pages/Settings';
const NAV: [Page, string, typeof House][] = [['home', 'Home', House], ['projects', 'Projects', FolderOpen], ['editor', 'Editor', Scissors], ['design', 'Design', Palette], ['library', 'Media Library', Images], ['queue', 'Render Queue', ListVideo], ['publish', 'Publish', Send], ['history', 'History', Clock3], ['settings', 'Settings', Cog]];
class Guard extends Component<{ children: ReactNode; k: string }, { e: Error | null }> {
  state = { e: null as Error | null }; static getDerivedStateFromError(e: Error) { return { e }; } componentDidUpdate(p: { k: string }) { if (p.k !== this.props.k && this.state.e) this.setState({ e: null }); }
  render() { return this.state.e ? <div className="page"><h1>This screen ran into a problem</h1><p className="muted">Your project is saved. Open another screen, or try again.</p><pre className="muted">{this.state.e.message}</pre><Btn kind="primary" onClick={() => this.setState({ e: null })}>Try again</Btn></div> : this.props.children; }
}
function SaveStatus() {
  const save = useS((s) => s.save), at = useS((s) => s.savedAt);
  const m = { saved: [Check, at ? `Saved ${new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : 'Saved'], dirty: [LoaderCircle, 'Saving soon'], saving: [LoaderCircle, 'Saving'], error: [CloudOff, 'Not saved. Click to retry'] } as const, [I, t] = m[save];
  return <button type="button" className={`savestate ${save}`} title="Changes save automatically. Click or press Ctrl+S to save now." onClick={() => void saveNow()}><I size={14} />{t}</button>;
}
function Prompt() {
  const d = useS((s) => s.dialog), [v, setV] = useState(''); useEffect(() => setV(d?.input?.value ?? ''), [d]); if (!d) return null; const ok = () => { if (!d.input || v.trim()) d.resolve(d.input ? v : ''); };
  return <Modal title={d.title} onClose={() => d.resolve(null)} foot={<><Btn onClick={() => d.resolve(null)}>{d.cancel ?? 'Cancel'}</Btn><Btn kind={d.danger ? 'danger' : 'primary'} disabled={!!d.input && !v.trim()} onClick={ok}>{d.confirm}</Btn></>}>{d.body}{d.input && <label className="field"><span className="lab">{d.input.label}</span><input autoFocus value={v} maxLength={200} onFocus={(e) => e.target.select()} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') ok(); }} /></label>}</Modal>;
}
export function App() {
  const { page, project, settings, toasts, past, future, renderOpen, ready, ffmpegOk } = useS(), active = useS((s) => s.renders.jobs.filter((j) => j.status === 'queued' || j.status === 'rendering').length), pubs = useS((s) => s.publish.jobs.filter((j) => ['queued', 'uploading', 'processing', 'scheduled'].includes(j.status)).length), tasks = useS((s) => s.tasks);
  useEffect(() => { void boot(); }, []); useEffect(() => { document.documentElement.dataset.theme = settings.theme; }, [settings.theme]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (!e.ctrlKey || e.altKey) return; const c = e.key.toLowerCase(); if (c === 's') { e.preventDefault(); void saveNow(); } if (typing(e) || !useS.getState().project) return; if (c === 'z' && !e.shiftKey) { e.preventDefault(); undo(); } if (c === 'y' || (c === 'z' && e.shiftKey)) { e.preventDefault(); redo(); } };
    const no = (e: DragEvent) => e.preventDefault(); addEventListener('keydown', k); addEventListener('dragover', no); addEventListener('drop', no); return () => { removeEventListener('keydown', k); removeEventListener('dragover', no); removeEventListener('drop', no); };
  }, []);
  if (!ready) return <div className="boot"><Clapperboard size={34} strokeWidth={1.4} /></div>;
  return <div className="app">
    <header className="titlebar"><div className="brand"><Clapperboard size={17} />ClipNest</div>{project && <div className="proj nodrag"><Film size={14} /><b title={project.name}>{project.name}</b><SaveStatus /><Btn small kind="ghost" icon={Undo2} tip="Undo (Ctrl+Z)" disabled={!past.length} onClick={undo} /><Btn small kind="ghost" icon={Redo2} tip="Redo (Ctrl+Y)" disabled={!future.length} onClick={redo} /></div>}</header>
    <nav className="rail" aria-label="Main">{NAV.map(([p, n, I]) => <button type="button" key={p} className={page === p ? 'on' : ''} aria-current={page === p ? 'page' : undefined} onClick={() => go(p)}><I size={19} strokeWidth={1.7} aria-hidden /><span>{n}</span>{p === 'queue' && active > 0 && <em>{active}</em>}{p === 'publish' && pubs > 0 && <em>{pubs}</em>}</button>)}
      <div className="tasks">{tasks.map((t) => <div key={t.id} className={t.error ? 'bad' : ''}><small>{t.error ?? t.label}</small>{!t.error && <div className="bar"><i style={{ width: `${(t.progress ?? 0) * 100}%` }} /></div>}</div>)}</div></nav>
    <main>{!ffmpegOk && <div className="banner bad"><CircleAlert size={16} />Part of the application is missing (FFmpeg). Reinstall ClipNest to import and render videos.</div>}<Guard k={page}>{page === 'home' ? <Home /> : page === 'projects' ? <Projects /> : page === 'editor' ? <Editor /> : page === 'design' ? <DesignPage /> : page === 'library' ? <Library /> : page === 'queue' ? <Queue /> : page === 'publish' ? <Publish /> : page === 'history' ? <History /> : <Settings />}</Guard></main>
    {renderOpen && project && <RenderDialog />}<Prompt />
    <div className="toasts" role="status" aria-live="polite">{toasts.map((t) => <div key={t.id} className={`toast ${t.kind}`}>{t.kind === 'error' ? <CircleAlert size={17} /> : t.kind === 'ok' ? <Check size={17} /> : <Info size={17} />}<span>{t.text}</span>{t.action && <Btn small onClick={() => { dismiss(t.id); t.action!.run(); }}>{t.action.label}</Btn>}<Btn small kind="ghost" icon={X} tip="Dismiss" onClick={() => dismiss(t.id)} /></div>)}</div></div>;
}
