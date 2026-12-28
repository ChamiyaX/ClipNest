import type { Adapter, PublishCtx, PublishResult } from './adapter'; import type { AppKeys, Tokens } from '../credentials'; import { api, describe, kindFor, PublishError, sendFile, type Res } from './http'; import { FIXED_PORT } from './oauth';
const B = { auth: 'https://www.tiktok.com/v2/auth/authorize/', api: 'https://open.tiktokapis.com' };
const MB = 1024 * 1024;
const FRIENDLY: Record<string, string> = {
  unaudited_client_can_only_post_to_private_accounts: 'Your TikTok developer app has not been audited yet. Until then, set the TikTok account to private and choose "Only me".',
  spam_risk_too_many_posts: 'TikTok\'s daily posting limit for this account has been reached. Try again tomorrow.', spam_risk_user_banned_from_posting: 'TikTok is not allowing this account to post right now.',
  reached_active_user_cap: 'Your TikTok developer app reached its daily user limit. Try again tomorrow.', privacy_level_option_mismatch: 'This account does not allow the chosen privacy option. Choose another one.',
};
function check(r: Res, what: string) {
  const code = r.json?.error?.code; if (r.status < 300 && (!code || code === 'ok')) return r.json?.data ?? r.json;
  if (code === 'access_token_invalid') throw new PublishError('auth', 'TikTok access has expired. Reconnect the account.');
  if (code === 'scope_not_authorized') throw new PublishError('auth', 'TikTok posting permission is missing. Reconnect and allow posting.');
  if (FRIENDLY[code]) throw new PublishError('permanent', FRIENDLY[code]);
  throw new PublishError(r.status < 300 ? 'permanent' : kindFor(r.status), `${what} failed: ${describe(r, r.json?.error?.message || code)}`);
}
/** Equal chunks with the remainder folded into the last one, as TikTok requires. */
export function chunkPlan(size: number, target = 32 * MB): { chunk: number; count: number } {
  return size <= 64 * MB ? { chunk: size, count: 1 } : { chunk: target, count: Math.floor(size / target) };
}
export interface CreatorInfo { nickname: string; username: string; privacyOptions: string[]; commentDisabled: boolean; duetDisabled: boolean; stitchDisabled: boolean; maxDuration: number }
export async function creatorInfo(token: string, b = B): Promise<CreatorInfo> {
  const d = check(await api(`${b.api}/v2/post/publish/creator_info/query/`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json; charset=UTF-8' } }), 'Reading TikTok account options');
  return { nickname: d.creator_nickname, username: d.creator_username, privacyOptions: d.privacy_level_options ?? [], commentDisabled: !!d.comment_disabled, duetDisabled: !!d.duet_disabled, stitchDisabled: !!d.stitch_disabled, maxDuration: d.max_video_post_duration_sec ?? 600 };
}
export function tiktok(b = B): Adapter {
  const post = async (c: PublishCtx, p: string, json: unknown, what: string) => check(await api(`${b.api}${p}`, { headers: { Authorization: `Bearer ${await c.token()}` }, json, signal: c.signal }), what);
  const status = (c: PublishCtx, id: string) => post(c, '/v2/post/publish/status/fetch/', { publish_id: id }, 'Status check');
  const tok = async (form: Record<string, string>): Promise<any> => {
    const r = await api(`${b.api}/v2/oauth/token/`, { form });
    if (r.json?.error && typeof r.json.error === 'string') throw new PublishError('auth', `TikTok sign-in was refused: ${r.json.error_description ?? r.json.error}`);
    if (r.status >= 300 || !r.json?.access_token) throw new PublishError(kindFor(r.status), `TikTok sign-in failed: ${describe(r)}`); return r.json;
  };
  const toTokens = (t: any): Tokens => ({ accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + t.expires_in * 1000, scope: t.scope });
  const k = (a: AppKeys) => ({ client_key: a.clientId, client_secret: a.clientSecret });
  async function poll(c: PublishCtx, id: string): Promise<PublishResult> {
    const s = await status(c, id);
    if (s.status === 'FAILED') throw new PublishError('permanent', `TikTok could not publish the video: ${String(s.fail_reason ?? 'no reason given').replace(/_/g, ' ')}.`);
    if (s.status !== 'PUBLISH_COMPLETE') return { status: 'processing', remoteId: id, url: null, message: 'TikTok is processing the video. This can take a few minutes.' };
    const pid = (s.publicaly_available_post_id ?? [])[0], u = c.meta.username as string | undefined;
    return { status: 'published', remoteId: pid ? String(pid) : id, url: pid && u ? `https://www.tiktok.com/@${encodeURIComponent(u)}/video/${pid}` : null, message: pid ? null : 'Published. TikTok only returns a link for public posts that passed review.' };
  }
  return {
    platform: 'tiktok', nativeWindow: null, poll,
    auth: { port: FIXED_PORT, host: '127.0.0.1', path: '/callback/', url: (a, redirect_uri, state, p) => `${b.auth}?${new URLSearchParams({ client_key: a.clientId, scope: 'user.info.basic,video.publish', response_type: 'code', redirect_uri, state, code_challenge: p.hex, code_challenge_method: 'S256' })}` },
    async exchange(a, code, redirect_uri, p) {
      const t = await tok({ ...k(a), code, grant_type: 'authorization_code', redirect_uri, code_verifier: p.verifier });
      if (!String(t.scope).includes('video.publish')) throw new Error('Posting permission was not granted. Connect again and allow posting.');
      const i = await creatorInfo(t.access_token, b);
      return [{ remoteId: t.open_id, name: i.nickname, handle: `@${i.username}`, meta: { username: i.username }, tokens: toTokens(t) }];
    },
    async refresh(a, t) { if (!t.refreshToken) throw new PublishError('auth', 'Sign in to TikTok again.'); return toTokens(await tok({ ...k(a), grant_type: 'refresh_token', refresh_token: t.refreshToken })); },
    async revoke(a, t) { await api(`${b.api}/v2/oauth/revoke/`, { form: { ...k(a), token: t.accessToken } }); },
    validate: ({ caption, options: o, size }) => {
      if (!o.privacy) return 'Choose who can see the TikTok video.';
      if (caption.length > 2200) return 'TikTok captions can have up to 2200 characters.';
      if (o.brandContent && o.privacy === 'SELF_ONLY') return 'Branded content cannot be set to "Only me" on TikTok.';
      return size > 4 * 1024 * MB ? 'TikTok accepts files up to 4 GB.' : null;
    },
    async publish(c) {
      if (c.state.publishId) {
        const s = await status(c, c.state.publishId);
        // An incomplete upload can never be posted, so only that state may start over.
        if (s.status !== 'PROCESSING_UPLOAD' || c.state.sentAll) { c.save({ remoteId: c.state.publishId }); return poll(c, c.state.publishId); }
      }
      const info = await creatorInfo(await c.token(), b), o = c.options;
      if (c.duration > info.maxDuration) throw new PublishError('permanent', `This account can post videos up to ${info.maxDuration} seconds long.`);
      if (!info.privacyOptions.includes(o.privacy!)) throw new PublishError('permanent', FRIENDLY.privacy_level_option_mismatch);
      const { chunk, count } = chunkPlan(c.size);
      const d = await post(c, '/v2/post/publish/video/init/', {
        post_info: { title: c.caption, privacy_level: o.privacy, disable_comment: info.commentDisabled || !o.allowComment, disable_duet: info.duetDisabled || !o.allowDuet, disable_stitch: info.stitchDisabled || !o.allowStitch, brand_content_toggle: !!o.brandContent, brand_organic_toggle: !!o.brandOrganic, ...(o.coverSec != null ? { video_cover_timestamp_ms: Math.round(o.coverSec * 1000) } : {}) },
        source_info: { source: 'FILE_UPLOAD', video_size: c.size, chunk_size: chunk, total_chunk_count: count } }, 'Starting the TikTok upload');
      c.save({ publishId: d.publish_id, sentAll: false });
      for (let n = 0; n < count; n++) {
        const start = n * chunk, end = n === count - 1 ? c.size : start + chunk;
        if (n === count - 1) c.save({ sentAll: true });
        const r = await sendFile(d.upload_url, { method: 'PUT', file: c.file, start, end, signal: c.signal, headers: { 'Content-Type': 'video/mp4', 'Content-Range': `bytes ${start}-${end - 1}/${c.size}` }, onProgress: (x) => c.progress((start + x) / c.size, 'Uploading to TikTok') });
        if (r.status !== 201 && r.status !== 206 && r.status !== 200) { if (n === count - 1) c.save({ sentAll: false }); throw new PublishError(kindFor(r.status), `TikTok upload failed: ${describe(r)}`); }
      }
      c.save({ remoteId: d.publish_id }); return { status: 'processing', remoteId: d.publish_id, url: null, message: 'Uploaded. TikTok is processing the video. This can take a few minutes.' };
    },
  };
}
