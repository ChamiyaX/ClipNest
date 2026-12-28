import fs from 'node:fs'; import path from 'node:path'; import { Readable } from 'node:stream'; import type { Repo } from './repo'; import { proxyFile, thumbFile, waveFile } from './mediaJobs';
const MIME: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.bmp': 'image/bmp', '.gif': 'image/gif', '.avif': 'image/avif', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/mp4', '.mkv': 'video/x-matroska', '.webm': 'video/webm', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.wav': 'audio/wav', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.flac': 'audio/flac' };
export const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self'; font-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
/** The UI only ever names media by ID. Real paths are looked up here, so a page cannot ask for arbitrary files. */
export function makeHandler(repo: () => Repo, uiDir: string, outputOf: (id: string) => string | null) {
  return async (req: Request): Promise<Response> => {
    const u = new URL(req.url); if (u.host !== 'app') return new Response(null, { status: 404 });
    const p = decodeURIComponent(u.pathname), m = /^\/media\/(source|proxy|play|asset|output|thumb|wave)\/([\w-]+)(?:\/(\d+))?$/.exec(p); let file: string | null;
    if (m) {
      const [, k, id, n] = m, r = repo();
      file = k === 'source' ? r.source(id)?.info.path ?? null : k === 'proxy' ? proxyFile(id) : k === 'play' ? (fs.existsSync(proxyFile(id)) ? proxyFile(id) : r.assetById(id)?.path ?? null) : k === 'asset' ? r.assetById(id)?.path ?? null : k === 'output' ? outputOf(id) : k === 'wave' ? waveFile(id) : thumbFile(id, Number(n ?? 0));
    } else { file = path.join(uiDir, p === '/' ? 'index.html' : p); if (path.relative(uiDir, file).startsWith('..')) file = null; }
    const st = file ? await fs.promises.stat(file).catch(() => null) : null;
    if (!file || !st?.isFile()) return new Response(null, { status: 404 });
    const h: Record<string, string> = { 'Content-Type': MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream', 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff', 'Cache-Control': m ? 'no-cache' : 'no-store' };
    if (h['Content-Type'].startsWith('text/html')) h['Content-Security-Policy'] = CSP;
    let a = 0, b = st.size - 1, status = 200; const rg = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') ?? '');
    if (rg && (rg[1] || rg[2])) {
      if (rg[1]) { a = +rg[1]; if (rg[2]) b = Math.min(b, +rg[2]); } else a = Math.max(0, st.size - +rg[2]);
      if (a > b) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${st.size}` } });
      status = 206; h['Content-Range'] = `bytes ${a}-${b}/${st.size}`;
    }
    h['Content-Length'] = String(st.size ? b - a + 1 : 0);
    if (req.method === 'HEAD' || !st.size) return new Response(null, { status, headers: h });
    const s = fs.createReadStream(file, { start: a, end: b, highWaterMark: 1 << 18 }); req.signal.addEventListener('abort', () => s.destroy()); s.on('error', () => {});
    return new Response(Readable.toWeb(s) as ReadableStream, { status, headers: h });
  };
}
