import fs from 'node:fs'; import { dataDir, dataRoot } from './paths';
const KEYS = 'access_token|refresh_token|client_secret|appsecret_proof|fb_exchange_token|input_token|code_verifier|code|token|password|authorization|upload_id|upload_token';
export function redact(s: string): string {
  return s
    .replace(/\b(Bearer|OAuth)\s+[\w\-.~+/=|]+/gi, '$1 [redacted]')
    .replace(new RegExp(`((?:${KEYS})["']?\\s*[=:]\\s*["']?)([^"'&\\s,}]{6,})`, 'gi'), '$1[redacted]')
    .replace(/\b(ya29\.|1\/\/|EAA|act\.|rft\.|GOCSPX-)[\w\-.!*]+/g, '$1[redacted]');
}
export function log(level: 'info' | 'warn' | 'error', area: string, msg: unknown) {
  const text = redact(msg instanceof Error ? msg.stack ?? msg.message : typeof msg === 'string' ? msg : JSON.stringify(msg));
  const line = `${new Date().toISOString()} ${level.toUpperCase()} [${area}] ${text}\n`;
  if (process.env.WVS_VERBOSE) process.stdout.write(line);
  if (!dataRoot()) return;
  const f = dataDir('logs', 'app.log');
  try { if (fs.existsSync(f) && fs.statSync(f).size > 5e6) fs.renameSync(f, dataDir('logs', 'app.old.log')); fs.appendFileSync(f, line); } catch { /* logging must never break the app */ }
}
