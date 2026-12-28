import http from 'node:http'; import type { AddressInfo } from 'node:net'; import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
export const FIXED_PORT = 53682;
export interface Pkce { verifier: string; base64url: string; hex: string }
export function pkce(): Pkce {
  const verifier = randomBytes(48).toString('base64url'), h = createHash('sha256').update(verifier).digest();
  return { verifier, base64url: h.toString('base64url'), hex: h.toString('hex') };
}
export interface LoopbackOpts { port: number; host: 'localhost' | '127.0.0.1'; path: string; open: (url: string) => void | Promise<void>; buildUrl: (redirect: string, state: string) => string; signal?: AbortSignal; timeoutMs?: number }
const page = (t: string, b: string) => `<!doctype html><meta charset=utf-8><title>${t}</title><body style="font:16px Segoe UI,sans-serif;background:#16181c;color:#eee;display:grid;place-items:center;height:100vh;margin:0"><div style="text-align:center"><h1 style="font-weight:600">${t}</h1><p>${b}</p></div>`;
/** Sign-in happens in the user's own browser. A one-shot local listener receives the result. */
export async function authorize(o: LoopbackOpts): Promise<{ code: string; redirect: string }> {
  const state = randomBytes(24).toString('base64url'); let ok!: (c: string) => void, no!: (e: Error) => void;
  const result = new Promise<string>((a, b) => { ok = a; no = b; }); result.catch(() => {});
  const handler: http.RequestListener = (q, s) => {
    const u = new URL(q.url ?? '/', 'http://localhost');
    if (u.pathname.replace(/\/$/, '') !== o.path.replace(/\/$/, '')) { s.writeHead(404).end(); return; }
    const send = (c: number, t: string, b: string) => s.writeHead(c, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'close' }).end(page(t, b));
    const got = Buffer.from(u.searchParams.get('state') ?? ''), want = Buffer.from(state);
    if (got.length !== want.length || !timingSafeEqual(got, want)) { send(400, 'Sign-in not accepted', 'This link does not belong to the current sign-in.'); return; }
    const code = u.searchParams.get('code');
    if (code) { send(200, 'You are connected', 'You can close this tab and return to ClipNest.'); ok(code); }
    else { send(200, 'Sign-in was canceled', 'You can close this tab.'); no(new Error(u.searchParams.get('error') === 'access_denied' ? 'Sign-in was canceled.' : `The platform refused the sign-in: ${(u.searchParams.get('error_description') ?? u.searchParams.get('error') ?? 'unknown reason').slice(0, 200)}`)); }
  };
  const a = http.createServer(handler), b = http.createServer(handler);
  await new Promise<void>((r, j) => { a.once('error', () => j(new Error(`Port ${o.port} is in use by another program. Close it and try again.`))); a.listen(o.port, '127.0.0.1', r); });
  const port = (a.address() as AddressInfo).port;
  if (o.host === 'localhost') await new Promise<void>((r) => { b.once('error', () => r()); b.listen(port, '::1', r); });
  const timer = setTimeout(() => no(new Error('Sign-in timed out. Please try again.')), o.timeoutMs ?? 300000);
  o.signal?.addEventListener('abort', () => no(new Error('Sign-in was canceled.')), { once: true });
  const redirect = `http://${o.host}:${port}${o.path}`;
  try { await o.open(o.buildUrl(redirect, state)); return { code: await result, redirect }; }
  finally { clearTimeout(timer); a.close(); b.close(); a.closeIdleConnections(); b.closeIdleConnections(); }
}
