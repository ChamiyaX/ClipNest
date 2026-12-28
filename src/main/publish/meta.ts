import { createHmac } from 'node:crypto'; import type { Adapter, FoundAccount, PublishCtx, PublishResult } from './adapter'; import type { AppKeys } from '../credentials'; import { api, describe, kindFor, PublishError, sendFile, sleep, type Res } from './http'; import { FIXED_PORT } from './oauth';
export const GRAPH_VERSION = 'v27.0';
const B = { dialog: 'https://www.facebook.com', graph: 'https://graph.facebook.com', rupload: 'https://rupload.facebook.com' };
function check(r: Res, what: string) {
  const e = r.json?.error; if (r.status < 300 && !e) return r.json;
  if (e?.code === 190 || e?.code === 102) throw new PublishError('auth', 'Facebook access was revoked or has expired. Reconnect the account.');
  if (e?.code === 10 || (e?.code >= 200 && e?.code < 300)) throw new PublishError('permanent', `${what} was refused: this account or app does not have the required permission. ${describe(r, e.message)}`);
  if ([4, 17, 32, 613].includes(e?.code)) throw new PublishError('permanent', `${what}: the platform's posting limit has been reached. Try again later.`);
  throw new PublishError(e?.is_transient || [1, 2].includes(e?.code) ? 'transient' : kindFor(r.status), `${what} failed: ${describe(r, e?.error_user_msg ?? e?.message)}`);
}
const proof = (t: string, k: AppKeys) => createHmac('sha256', k.clientSecret).update(t).digest('hex');
function base(b: typeof B, platform: 'facebook' | 'instagram', scopes: string[]) {
  const G = `${b.graph}/${GRAPH_VERSION}`;
  const get = async (c: PublishCtx, p: string, q: Record<string, string>, what: string) => { const t = await c.token(); return check(await api(`${G}/${p}?${new URLSearchParams({ ...q, appsecret_proof: proof(t, c.keys) })}`, { headers: { Authorization: `Bearer ${t}` }, signal: c.signal }), what); };
  const post = async (c: PublishCtx, p: string, f: Record<string, string>, what: string) => { const t = await c.token(); return check(await api(`${G}/${p}`, { headers: { Authorization: `Bearer ${t}` }, form: { ...f, appsecret_proof: proof(t, c.keys) }, signal: c.signal }), what); };
  const upload = async (c: PublishCtx, u: string, label: string) => {
    const host = new URL(u), ok = new URL(b.rupload); if (host.host !== ok.host) throw new PublishError('permanent', 'The platform returned an unexpected upload address.');
    const r = await sendFile(u, { method: 'POST', file: c.file, start: 0, end: c.size, signal: c.signal, headers: { Authorization: `OAuth ${await c.token()}`, offset: '0', file_size: String(c.size), 'Content-Type': 'application/octet-stream' }, onProgress: (n) => c.progress((n / c.size) * 0.95, label) });
    if (r.status >= 300 || r.json?.success === false || r.json?.debug_info) throw new PublishError(r.json?.debug_info?.retriable === false ? 'permanent' : kindFor(r.status < 300 ? 500 : r.status), `Upload failed: ${describe(r, r.json?.debug_info?.message)}`);
  };
  return { G, get, post, upload,
    auth: { port: FIXED_PORT, host: 'localhost' as const, path: '/callback/', url: (k: AppKeys, redirect_uri: string, state: string) => `${b.dialog}/${GRAPH_VERSION}/dialog/oauth?${new URLSearchParams({ client_id: k.clientId, redirect_uri, state, response_type: 'code', scope: scopes.join(',') })}` },
    async exchange(k: AppKeys, code: string, redirect_uri: string): Promise<FoundAccount[]> {
      const short = check(await api(`${G}/oauth/access_token`, { form: { client_id: k.clientId, client_secret: k.clientSecret, redirect_uri, code } }), 'Facebook sign-in');
      const long = check(await api(`${G}/oauth/access_token`, { form: { grant_type: 'fb_exchange_token', client_id: k.clientId, client_secret: k.clientSecret, fb_exchange_token: short.access_token } }), 'Facebook sign-in');
      const t = long.access_token, pages = check(await api(`${G}/me/accounts?${new URLSearchParams({ fields: 'id,name,access_token,tasks,instagram_business_account{id,username,name}', limit: '100', appsecret_proof: proof(t, k) })}`, { headers: { Authorization: `Bearer ${t}` } }), 'Reading your Pages').data ?? [];
      if (platform === 'facebook') {
        const ok = pages.filter((p: any) => p.access_token && (!p.tasks || p.tasks.includes('CREATE_CONTENT')));
        if (!ok.length) throw new Error('No Facebook Page you can post to was shared. Reels can only be published to Pages, not personal profiles.');
        return ok.map((p: any) => ({ remoteId: p.id, name: p.name, handle: null, meta: {}, tokens: { accessToken: p.access_token } }));
      }
      const ig = pages.filter((p: any) => p.access_token && p.instagram_business_account);
      if (!ig.length) throw new Error('No Instagram professional account was found. Switch the account to Business or Creator and link it to a Facebook Page, then connect again.');
      return ig.map((p: any) => ({ remoteId: p.instagram_business_account.id, name: p.instagram_business_account.name || p.instagram_business_account.username, handle: `@${p.instagram_business_account.username}`, meta: { pageName: p.name }, tokens: { accessToken: p.access_token } }));
    },
    // Page tokens from a long-lived login do not expire on a timer; a revoked one surfaces as an auth error.
    async refresh() { throw new PublishError('auth', 'Facebook access has expired. Reconnect the account.'); return undefined as never; },
  };
}
export function facebook(b = B): Adapter {
  const x = base(b, 'facebook', ['pages_show_list', 'pages_read_engagement', 'pages_manage_posts']);
  const status = async (c: PublishCtx, id: string) => (await x.get(c, id, { fields: 'status' }, 'Status check')).status ?? {};
  const link = async (c: PublishCtx, id: string) => { try { const p = (await x.get(c, id, { fields: 'permalink_url' }, 'Link')).permalink_url; return p ? new URL(p, 'https://www.facebook.com').href : `https://www.facebook.com/reel/${id}`; } catch { return `https://www.facebook.com/reel/${id}`; } };
  async function poll(c: PublishCtx, id: string): Promise<PublishResult> {
    const s = await status(c, id), pub = s.publishing_phase ?? {};
    if (s.video_status === 'error' || s.video_status === 'upload_failed' || s.video_status === 'expired' || pub.status === 'error' || s.processing_phase?.status === 'error')
      throw new PublishError('permanent', `Facebook could not publish the reel: ${(pub.errors ?? s.processing_phase?.errors ?? [])[0]?.message ?? s.video_status ?? 'no reason given'}.`);
    if (pub.publish_status === 'published') return { status: 'published', remoteId: id, url: await link(c, id), message: null };
    if (pub.publish_status === 'scheduled') return { status: 'scheduled_remote', remoteId: id, url: null, message: 'Scheduled on Facebook. It is published even if this PC is off.' };
    return { status: 'processing', remoteId: id, url: null, message: 'Facebook is processing the reel.' };
  }
  return {
    platform: 'facebook', nativeWindow: { min: 11 * 60e3, max: 28 * 864e5 }, auth: x.auth, exchange: x.exchange, refresh: x.refresh, poll,
    validate: ({ duration }) => (duration < 3 || duration > 90 ? 'Facebook Reels must be between 3 and 90 seconds long.' : null),
    async publish(c) {
      let id: string | null = c.state.videoId ?? null;
      if (id && c.state.finishing) {
        // The last request may or may not have arrived: ask before sending anything again.
        const p = (await status(c, id)).publishing_phase ?? {};
        if (['published', 'scheduled'].includes(p.publish_status) || ['in_progress', 'completed'].includes(p.status)) return poll(c, id);
      }
      if (!id || !c.state.uploaded) {
        const s = await x.post(c, `${c.remoteAccountId}/video_reels`, { upload_phase: 'start' }, 'Starting the Facebook upload'); id = s.video_id as string;
        c.save({ videoId: id, uploaded: false, finishing: false });
        await x.upload(c, s.upload_url ?? `${b.rupload}/video-upload/${GRAPH_VERSION}/${id}`, 'Uploading to Facebook'); c.save({ uploaded: true });
      }
      c.signal.throwIfAborted(); c.save({ finishing: true });
      await x.post(c, `${c.remoteAccountId}/video_reels`, { upload_phase: 'finish', video_id: id, description: c.caption, ...(c.publishAt ? { video_state: 'SCHEDULED', scheduled_publish_time: String(Math.floor(c.publishAt / 1000)) } : { video_state: 'PUBLISHED' }) }, 'Publishing the reel');
      c.save({ remoteId: id }); return { status: 'processing', remoteId: id, url: null, message: 'Uploaded. Facebook is processing the reel.' };
    },
  };
}
export function instagram(b = B, wait = 15000): Adapter {
  const x = base(b, 'instagram', ['instagram_basic', 'instagram_content_publish', 'pages_show_list', 'pages_read_engagement']);
  const code = async (c: PublishCtx, id: string) => (await x.get(c, id, { fields: 'id,status,status_code' }, 'Status check')) as { status_code: string; status?: string };
  const link = async (c: PublishCtx, id: string) => { try { return (await x.get(c, id, { fields: 'permalink' }, 'Link')).permalink ?? null; } catch { return null; } };
  const lost = { status: 'published' as const, remoteId: '', url: null, message: 'Instagram confirms this reel is published. Its link was not returned.' };
  return {
    platform: 'instagram', nativeWindow: null, auth: x.auth, exchange: x.exchange, refresh: x.refresh,
    validate: ({ duration, caption }) => (duration < 3 || duration > 900 ? 'Instagram Reels must be between 3 seconds and 15 minutes long.' : [...caption].length > 2200 ? 'Instagram captions can have up to 2200 characters.' : (caption.match(/#[\p{L}\p{N}_]+/gu) ?? []).length > 30 ? 'Instagram allows up to 30 hashtags.' : null),
    async publish(c) {
      let id: string | null = c.state.containerId ?? null;
      if (id && c.state.uploaded) {
        const s = await code(c, id);
        if (s.status_code === 'PUBLISHED') return { ...lost, remoteId: id };
        if (s.status_code === 'EXPIRED' || s.status_code === 'ERROR') id = null;
      } else id = null;
      if (!id) {
        const s = await x.post(c, `${c.remoteAccountId}/media`, { media_type: 'REELS', upload_type: 'resumable', caption: c.caption, ...(c.options.coverSec != null ? { thumb_offset: String(Math.round(c.options.coverSec * 1000)) } : {}) }, 'Starting the Instagram upload');
        id = s.id as string; c.save({ containerId: id, uploaded: false });
        await x.upload(c, s.uri ?? `${b.rupload}/ig-api-upload/${GRAPH_VERSION}/${id}`, 'Uploading to Instagram'); c.save({ uploaded: true });
      }
      for (let n = 0; ; n++) {
        const s = await code(c, id);
        if (s.status_code === 'FINISHED') break;
        if (s.status_code === 'PUBLISHED') return { ...lost, remoteId: id };
        if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') { c.save({ containerId: null, uploaded: false }); throw new PublishError('permanent', `Instagram could not process the video. ${s.status ?? ''}`.trim()); }
        if (n > 40) throw new PublishError('transient', 'Instagram is still processing the video. Retry continues from here.');
        c.progress(0.96, 'Instagram is processing the video'); await sleep(wait, c.signal);
      }
      const r = await x.post(c, `${c.remoteAccountId}/media_publish`, { creation_id: id }, 'Publishing the reel');
      c.save({ remoteId: r.id }); return { status: 'published', remoteId: r.id, url: await link(c, r.id), message: null };
    },
    async poll(c, id) { return { status: 'published', remoteId: id, url: await link(c, id), message: null }; },
  };
}
