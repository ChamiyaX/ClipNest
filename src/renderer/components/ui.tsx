import { isValidElement, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react'; import { X, type LucideIcon } from 'lucide-react'; import { formatTime, parseTime } from '../../shared/time';
export function Btn({ icon: I, kind = 'plain', small, children, className = '', tip, ...p }: { icon?: LucideIcon; kind?: 'primary' | 'plain' | 'ghost' | 'danger'; small?: boolean; tip?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" title={tip} aria-label={!children ? tip : undefined} className={`btn ${kind} ${small ? 'small' : ''} ${children ? '' : 'icon'} ${className}`} {...p}>{I && <I size={small ? 15 : 17} aria-hidden />}{children}</button>;
}
// A label must not wrap button groups: the browser would send clicks on the label text to the first button.
export function Field({ label, hint, error, children, row }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode; row?: boolean }) {
  const T = isValidElement(children) && children.type === Seg ? "div" : "label";
  return <T className={`field ${row ? "row" : ""}`}><span className="lab">{label}</span>{children}{error ? <span className="err">{error}</span> : hint ? <span className="hint">{hint}</span> : null}</T>;
}
export function Num({ value, onChange, min = -1e9, max = 1e9, step = 1, unit, label, disabled }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; unit?: string; label?: string; disabled?: boolean }) {
  const show = (v: number) => String(Math.round(v * 1000) / 1000), [t, setT] = useState(show(value)), focus = useRef(false);
  useEffect(() => { if (!focus.current) setT(show(value)); }, [value]);
  const commit = (s: string) => { const v = parseFloat(s.replace(',', '.')); if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, v))); };
  return <span className="num"><input type="text" inputMode="decimal" aria-label={label} disabled={disabled} value={t} onFocus={(e) => { focus.current = true; e.target.select(); }} onChange={(e) => setT(e.target.value)}
    onBlur={() => { focus.current = false; if (t !== show(value)) commit(t); const v = parseFloat(t.replace(',', '.')); setT(show(Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : value)); }}
    onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const v = Math.min(max, Math.max(min, (parseFloat(t) || 0) + (e.key === 'ArrowUp' ? 1 : -1) * step * (e.shiftKey ? 10 : 1))); setT(show(v)); onChange(v); } }} />{unit && <i>{unit}</i>}</span>;
}
export function Slide({ label, value, onChange, min, max, step = 1, unit, scale = 1, disabled }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step?: number; unit?: string; scale?: number; disabled?: boolean }) {
  return <div className="slide"><span className="lab">{label}</span><input type="range" aria-label={label} disabled={disabled} min={min} max={max} step={step} value={value * scale} onChange={(e) => onChange(+e.target.value / scale)} /><Num label={`${label} value`} disabled={disabled} value={value * scale} min={min} max={max} step={step} unit={unit} onChange={(v) => onChange(v / scale)} /></div>;
}
export function Color({ label, value, onChange, disabled }: { label: string; value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const [t, setT] = useState(value); useEffect(() => setT(value), [value]);
  return <div className="slide color"><span className="lab">{label}</span><input type="color" aria-label={label} disabled={disabled} value={value} onChange={(e) => onChange(e.target.value)} /><input className="hex" aria-label={`${label} hex code`} disabled={disabled} value={t} maxLength={7} onChange={(e) => { setT(e.target.value); if (/^#[0-9a-f]{6}$/i.test(e.target.value)) onChange(e.target.value.toLowerCase()); }} onBlur={() => setT(value)} /></div>;
}
export function Time({ value, onCommit, label, disabled }: { value: number; onCommit: (t: number) => void; label: string; disabled?: boolean }) {
  const [t, setT] = useState(formatTime(value)), [bad, setBad] = useState(false); useEffect(() => { setT(formatTime(value)); setBad(false); }, [value]);
  const done = () => { if (t === formatTime(value)) return setBad(false); const v = parseTime(t); if (v === null) return setBad(true); setBad(false); onCommit(v); setT(formatTime(value)); };
  return <input className={`time ${bad ? 'bad' : ''}`} aria-label={label} aria-invalid={bad} title={bad ? 'Use hours:minutes:seconds, for example 00:01:30.500' : label} disabled={disabled} value={t} onChange={(e) => setT(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setT(formatTime(value)); setBad(false); } }} />;
}
export function Seg<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: [T, ReactNode, string?][]; label: string }) { return <div className="seg" role="radiogroup" aria-label={label}>{options.map(([v, n, tip]) => <button type="button" key={v} role="radio" aria-checked={v === value} title={tip} className={v === value ? 'on' : ''} onClick={() => onChange(v)}>{n}</button>)}</div>; }
export function Toggle({ label, checked, onChange, hint, disabled }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: ReactNode; disabled?: boolean }) { const id = useId(); return <div className={`toggle ${disabled ? 'off' : ''}`}><button type="button" id={id} role="switch" aria-checked={checked} aria-label={label} disabled={disabled} className={checked ? 'on' : ''} onClick={() => onChange(!checked)}><i /></button><label htmlFor={id}>{label}{hint && <small>{hint}</small>}</label></div>; }
export const Bar = ({ value, label }: { value: number | null; label?: string }) => <div className={`bar ${value === null ? 'busy' : ''}`} role="progressbar" aria-label={label ?? 'Progress'} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value === null ? undefined : Math.round(value * 100)}><i style={{ width: `${(value ?? 0.35) * 100}%` }} /></div>;
export const Empty = ({ icon: I, title, children, action }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) => <div className="empty"><I size={34} strokeWidth={1.4} aria-hidden /><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
export const Tag = ({ tone = '', children, tip }: { tone?: 'ok' | 'bad' | 'warn' | 'info' | ''; children: ReactNode; tip?: string }) => <span className={`tag ${tone}`} title={tip}>{children}</span>;
export function Modal({ title, onClose, children, foot, wide }: { title: string; onClose: () => void; children: ReactNode; foot?: ReactNode; wide?: boolean }) {
  const r = useRef<HTMLDivElement>(null), [prev] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => { (r.current?.querySelector<HTMLElement>('[autofocus],.body input:not([readonly]),.foot .primary,.foot .danger') ?? r.current)?.focus(); return () => prev?.focus?.(); }, []);
  return <div className="scrim" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Escape') onClose(); if (e.key === 'Tab' && r.current) { const f = [...r.current.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled),select,textarea')]; if (!f.length) return; if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); } } }}>
    <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={r}><header><h2>{title}</h2><Btn kind="ghost" icon={X} tip="Close" onClick={onClose} /></header><div className="body">{children}</div>{foot && <div className="foot">{foot}</div>}</div></div>;
}
