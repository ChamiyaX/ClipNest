import { spawn, type ChildProcess } from 'node:child_process';
export class ProcError extends Error { constructor(m: string, readonly stderr: string, readonly code: number | null) { super(m); } }
const live = new Set<ChildProcess>();
export const killAll = () => { for (const c of live) c.kill('SIGKILL'); };
/** Runs a program with an argument array (never through a shell). */
export function run(cmd: string, args: string[], o: { signal?: AbortSignal; onStdout?: (s: string) => void; timeout?: number; low?: boolean } = {}): Promise<{ stdout: string; stderr: string }> {
  return new Promise((res, rej) => {
    if (o.signal?.aborted) return rej(new DOMException('Canceled', 'AbortError'));
    const c = spawn(cmd, args, { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'] }); live.add(c);
    let out = '', err = ''; let timedOut = false;
    const t = o.timeout ? setTimeout(() => { timedOut = true; c.kill('SIGKILL'); }, o.timeout) : null;
    const abort = () => c.kill('SIGKILL'); o.signal?.addEventListener('abort', abort);
    c.stdout.setEncoding('utf8'); c.stderr.setEncoding('utf8');
    c.stdout.on('data', (d: string) => { if (o.onStdout) o.onStdout(d); else out += d; });
    c.stderr.on('data', (d: string) => { err = (err + d).slice(-16000); });
    const done = () => { live.delete(c); if (t) clearTimeout(t); o.signal?.removeEventListener('abort', abort); };
    c.on('error', (e) => { done(); rej(e); });
    c.on('close', (code) => {
      done();
      if (o.signal?.aborted) rej(new DOMException('Canceled', 'AbortError'));
      else if (code === 0) res({ stdout: out, stderr: err });
      else rej(new ProcError(timedOut ? 'The operation timed out.' : `Process exited with code ${code}`, err, code));
    });
  });
}
