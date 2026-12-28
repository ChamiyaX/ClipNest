import fs from 'node:fs'; import { dataDir, safeName } from './paths';
export interface Cipher { available(): boolean; encrypt(s: string): Buffer; decrypt(b: Buffer): string }
export interface AppKeys { clientId: string; clientSecret: string }
export interface Tokens { accessToken: string; refreshToken?: string; expiresAt?: number; scope?: string }
/** Secrets live in files encrypted with Windows DPAPI for the current Windows user; never in the database. */
export class Credentials {
  constructor(private c: Cipher) {}
  private file = (k: string) => dataDir('credentials', `${safeName(k)}.bin`);
  set(k: string, v: unknown) {
    if (!this.c.available()) throw new Error('Windows secure storage is not available, so account details cannot be saved safely.');
    const f = this.file(k); fs.writeFileSync(`${f}.tmp`, this.c.encrypt(JSON.stringify(v))); fs.renameSync(`${f}.tmp`, f);
  }
  get<T>(k: string): T | null { try { return JSON.parse(this.c.decrypt(fs.readFileSync(this.file(k)))); } catch { return null; } }
  delete(k: string) { fs.rmSync(this.file(k), { force: true }); }
}
