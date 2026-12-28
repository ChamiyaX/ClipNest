import { randomUUID } from 'node:crypto'; import type { Repo } from '../repo'; import type { AppKeys, Credentials, Tokens } from '../credentials'; import type { Platform, PlatformInfo, SocialAccount } from '../../shared/types';
import type { Adapter } from './adapter'; import { authorize, FIXED_PORT, pkce } from './oauth'; import { PublishError } from './http'; import { log } from '../logger';
const keyName = (p: Platform) => `app-${p === 'facebook' || p === 'instagram' ? 'meta' : p}`;

export class Accounts {
  private pending: AbortController | null = null; private refreshing = new Map<string, Promise<string>>();
  constructor(private repo: Repo, private cred: Credentials, readonly adapters: Record<Platform, Adapter>, private open: (u: string) => void | Promise<void>, private changed: () => void) {}
  keys(p: Platform) { return this.cred.get<AppKeys>(keyName(p)); }
  setKeys(p: Platform, k: AppKeys | null) { if (k) this.cred.set(keyName(p), k); else this.cred.delete(keyName(p)); this.changed(); }
  private row = (r: any): SocialAccount => ({ id: r.id, platform: r.platform, name: r.name, handle: r.handle, status: r.status, statusMessage: r.status_message, connectedAt: r.connected_at, meta: JSON.parse(r.meta) });
  list() { return this.repo.db.all('SELECT * FROM social_accounts ORDER BY platform,name').map(this.row); }
  get(id: string) { const r = this.repo.db.get('SELECT * FROM social_accounts WHERE id=?', id); return r ? { ...this.row(r), remoteId: r.remote_id as string } : null; }
  async connect(p: Platform): Promise<SocialAccount[]> {
    const k = this.keys(p), a = this.adapters[p]; if (!k) throw new Error('Add your developer app details for this platform first.');
    this.pending?.abort(); const ac = (this.pending = new AbortController()), pk = pkce();
    try {
      const { code, redirect } = await authorize({ ...a.auth, open: this.open, buildUrl: (r, s) => a.auth.url(k, r, s, pk), signal: ac.signal });
      const found = await a.exchange(k, code, redirect, pk), ids: string[] = [];
      for (const f of found) {
        const old = this.repo.db.get('SELECT id FROM social_accounts WHERE platform=? AND remote_id=?', p, f.remoteId), id = old?.id ?? randomUUID();
        this.cred.set(`account-${id}`, f.tokens); // token first: a row must never exist without its credentials
        this.repo.db.run(`INSERT INTO social_accounts VALUES(?,?,?,?,?,'connected',NULL,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,handle=excluded.handle,status='connected',status_message=NULL,meta=excluded.meta,connected_at=excluded.connected_at`, id, p, f.remoteId, f.name, f.handle, JSON.stringify(f.meta), Date.now());
        ids.push(id);
      }
      log('info', 'accounts', `connected ${ids.length} ${p} account(s)`); this.changed(); return this.list().filter((x) => ids.includes(x.id));
    } finally { if (this.pending === ac) this.pending = null; }
  }
  cancelConnect() { this.pending?.abort(); }
  async disconnect(id: string) {
    const a = this.get(id), t = this.cred.get<Tokens>(`account-${id}`); if (!a) return;
    const k = this.keys(a.platform), ad = this.adapters[a.platform];
    if (t && k && ad.revoke) await ad.revoke(k, t).catch((e) => log('warn', 'accounts', e));
    this.cred.delete(`account-${id}`); this.repo.db.run('DELETE FROM social_accounts WHERE id=?', id); this.changed();
  }
  expire(id: string, m: string) { this.repo.db.run("UPDATE social_accounts SET status='expired',status_message=? WHERE id=?", m, id); this.changed(); }
  /** A valid access token, refreshed when near expiry. Parallel callers share one refresh, since refresh tokens rotate. */
  async token(id: string): Promise<string> {
    const a = this.get(id), t = this.cred.get<Tokens>(`account-${id}`);
    if (!a) throw new PublishError('auth', 'This account was disconnected.');
    if (!t) { this.expire(id, 'Saved sign-in could not be read. Reconnect the account.'); throw new PublishError('auth', 'Saved sign-in could not be read. Reconnect the account.'); }
    if (!t.expiresAt || t.expiresAt > Date.now() + 120000) return t.accessToken;
    let r = this.refreshing.get(id);
    if (!r) {
      r = (async () => {
        const k = this.keys(a.platform); if (!k) throw new PublishError('auth', 'The developer app details for this platform are missing.');
        const n = await this.adapters[a.platform].refresh(k, t); this.cred.set(`account-${id}`, n); return n.accessToken;
      })().finally(() => this.refreshing.delete(id));
      this.refreshing.set(id, r);
    }
    try { return await r; } catch (e) { if (e instanceof PublishError && e.kind === 'auth') this.expire(id, e.message); throw e; }
  }
  platforms(): PlatformInfo[] {
    const meta = `http://localhost:${FIXED_PORT}/callback/`, base = (p: Platform) => { const k = this.keys(p); return { platform: p, configured: !!k, clientId: k?.clientId ?? null, needsSecret: true }; };
    return [
      { ...base('youtube'), label: 'YouTube Shorts', redirectHint: 'Not needed. Choose "Desktop app" as the client type.', nativeSchedule: true, scheduleNote: 'YouTube publishes scheduled videos itself, even if this PC is off.', captionLimit: 5000, cover: 'Cover frame supported on verified channels.',
        consoleUrl: 'https://console.cloud.google.com/apis/credentials', requirements: ['A Google Cloud project with "YouTube Data API v3" turned on', 'An OAuth client of type "Desktop app"', 'Your Google account added as a test user, or a verified app', 'Google may keep uploads from unaudited projects private'] },
      { ...base('facebook'), label: 'Facebook Reels', redirectHint: meta, nativeSchedule: true, scheduleNote: 'Facebook publishes reels scheduled 11 minutes to 28 days ahead by itself. Other times need this app running.', captionLimit: 2200, cover: 'Facebook chooses the cover.',
        consoleUrl: 'https://developers.facebook.com/apps/', requirements: ['A Facebook Page you manage (personal profiles are not supported)', 'A Meta developer app with Facebook Login', 'Permissions: pages_show_list, pages_read_engagement, pages_manage_posts', 'App review before people outside your app can use it', 'Videos of 3 to 90 seconds'] },
      { ...base('instagram'), label: 'Instagram Reels', redirectHint: meta, nativeSchedule: false, scheduleNote: 'Instagram has no scheduling for apps. This PC must be on, online and running this app at the chosen time.', captionLimit: 2200, cover: 'Cover frame supported.',
        consoleUrl: 'https://developers.facebook.com/apps/', requirements: ['An Instagram Business or Creator account linked to a Facebook Page', 'The same Meta developer app as Facebook, with Facebook Login for Business', 'Permissions: instagram_basic, instagram_content_publish, pages_show_list, pages_read_engagement', 'App review before people outside your app can use it'] },
      { ...base('tiktok'), label: 'TikTok', redirectHint: `http://127.0.0.1:${FIXED_PORT}/callback/`, nativeSchedule: false, scheduleNote: 'TikTok has no scheduling for apps. This PC must be on, online and running this app at the chosen time.', captionLimit: 2200, cover: 'Cover frame supported.',
        consoleUrl: 'https://developers.tiktok.com/apps/', requirements: ['A TikTok developer app with Login Kit (Desktop) and Content Posting API with Direct Post', 'Scopes: user.info.basic, video.publish', 'Until TikTok audits the app, posts can only be "Only me" from a private account'] },
    ];
  }
}
