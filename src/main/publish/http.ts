import fs from 'node:fs'; import http from 'node:http'; import https from 'node:https'; import { redact } from '../logger';
export type ErrKind = 'auth' | 'permanent' | 'transient' | 'review';
export class PublishError extends Error { constructor(readonly kind: ErrKind, m: string) { super(m); } }
export interface Res { status: number; headers: Headers; json: any; text: string }

// Redirects are returned, not followed: YouTube answers 308 to mean "resume here", and tokens must never follow a redirect.
export async function api(url: string, o: { method?: string; headers?: Record<string, string>; json?: unknown; form?: Record<string, string>; signal?: AbortSignal } = {}): Promise<Res> {
  const headers: Record<string, string> = { ...o.headers }; let body: string | undefined;
  if (o.json !== undefined) { headers['Content-Type'] = 'application/json; charset=UTF-8'; body = JSON.stringify(o.json); }
  if (o.form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(o.form).toString(); }
  let r: Response, text: string;
  try {
    const t = AbortSignal.timeout(60000);
    r = await fetch(url, { method: o.method ?? (body === undefined ? 'GET' : 'POST'), headers, body, signal: o.signal ? AbortSignal.any([o.signal, t]) : t, redirect: 'manual' }); text = await r.text();
  } catch (e) { if (o.signal?.aborted) throw e; throw new PublishError('transient', 'The platform could not be reached. Check the internet connection.'); }
  let json: any = null; try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: r.status, headers: r.headers, json, text };
}
/** Streams part of a file with an exact Content-Length, so large videos never sit in memory. */
export function sendFile(url: string, o: { method: string; headers: Record<string, string>; file: string; start: number; end: number; signal?: AbortSignal; onProgress?: (sent: number) => void }): Promise<{ status: number; headers: http.IncomingHttpHeaders; json: any; text: string }> {
  return new Promise((res, rej) => {
    const u = new URL(url), len = o.end - o.start; let settled = false;
    const fail = (e: unknown) => { if (settled) return; settled = true; rs.destroy(); req.destroy(); rej(o.signal?.aborted ? new DOMException('Canceled', 'AbortError') : e instanceof PublishError ? e : new PublishError('transient', 'The upload connection was interrupted.')); };
    const req = (u.protocol === 'http:' ? http : https).request(u, { method: o.method, headers: { ...o.headers, 'Content-Length': len } }, (r) => {
      let text = ''; r.setEncoding('utf8'); r.on('data', (d) => { text += d; }); r.on('error', fail);
      r.on('end', () => { if (settled) return; settled = true; rs.destroy(); let json = null; try { json = JSON.parse(text); } catch { /* not JSON */ } res({ status: r.statusCode ?? 0, headers: r.headers, json, text }); });
    });
    const rs = len > 0 ? fs.createReadStream(o.file, { start: o.start, end: o.end - 1, highWaterMark: 262144 }) : fs.createReadStream(o.file, { start: 0, end: 0 });
    req.setTimeout(120000, () => fail(new Error('timeout'))); req.on('error', fail); rs.on('error', () => fail(new PublishError('permanent', 'The rendered file could not be read.')));
    o.signal?.addEventListener('abort', () => fail(new Error('abort')), { once: true });
    let sent = 0; rs.on('data', (d) => { sent += d.length; o.onProgress?.(sent); }); rs.pipe(req);
  });
}
export const describe = (r: { status: number; text: string }, msg?: string) => redact(`${msg ?? r.text.slice(0, 200) ?? ''} (HTTP ${r.status})`.trim());
export const kindFor = (s: number): ErrKind => (s === 401 ? 'auth' : s === 429 || s >= 500 ? 'transient' : 'permanent');
export const sleep = (ms: number, signal?: AbortSignal) => new Promise<void>((r, j) => {
  if (signal?.aborted) return j(new DOMException('Canceled', 'AbortError'));
  const t = setTimeout(r, ms); signal?.addEventListener('abort', () => { clearTimeout(t); j(new DOMException('Canceled', 'AbortError')); }, { once: true });
});
