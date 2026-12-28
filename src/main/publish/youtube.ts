import fs from 'node:fs'; import type { Adapter, PublishCtx, PublishResult } from './adapter'; import { api, describe, kindFor, PublishError, sendFile, sleep, type Res } from './http';
const B = { auth: 'https://accounts.google.com/o/oauth2/v2/auth', token: 'https://oauth2.googleapis.com/token', revoke: 'https://oauth2.googleapis.com/revoke', api: 'https://www.googleapis.com' };
const url = (id: string) => `https://www.youtube.com/shorts/${id}`;
function check(r: Res, what: string) {
  if (r.status < 300) return r.json;
  const reason = r.json?.error?.errors?.[0]?.reason ?? '';
  if (/quotaExceeded|uploadLimitExceeded|rateLimitExceeded/.test(reason)) throw new PublishError('permanent', 'The YouTube daily upload quota for this app or channel is used up. Try again tomorrow.');
  if (reason === 'youtubeSignupRequired') throw new PublishError('permanent', 'This Google account has no YouTube channel yet.');
  throw new PublishError(kindFor(r.status), `${what} failed: ${describe(r, r.json?.error?.message)}`);
}
export function youtube(b = B, wait = 2000): Adapter {
  const bearer = async (c: PublishCtx) => ({ Authorization: `Bearer ${await c.token()}` });
  /** Asks the upload session how much it has. A finished session returns the video itself. */
  async function sessionStatus(c: PublishCtx, s: string): Promise<{ offset: number } | { video: any } | 'gone'> {
    const r = await api(s, { method: 'PUT', headers: { ...(await bearer(c)), 'Content-Range': `bytes */${c.size}` }, signal: c.signal });
    if (r.status === 308) { const m = /bytes=0-(\d+)/.exec(r.headers.get('range') ?? ''); return { offset: m ? +m[1] + 1 : 0 }; }
    if (r.status === 200 || r.status === 201) return { video: r.json };
    if (r.status === 404 || r.status === 410) return 'gone';
    throw new PublishError(kindFor(r.status), `YouTube upload check failed: ${describe(r)}`);
  }
  async function poll(c: PublishCtx, id: string): Promise<PublishResult> {
    const r = check(await api(`${b.api}/youtube/v3/videos?part=status,processingDetails&id=${encodeURIComponent(id)}`, { headers: await bearer(c), signal: c.signal }), 'Status check');
    const v = r.items?.[0]; if (!v) throw new PublishError('permanent', 'YouTube no longer lists this video. It may have been removed.');
    const s = v.status ?? {};
    if (s.uploadStatus === 'failed' || s.uploadStatus === 'rejected' || s.uploadStatus === 'deleted') throw new PublishError('permanent', `YouTube ${s.uploadStatus} the video: ${s.failureReason ?? s.rejectionReason ?? 'no reason given'}.`);
    if (s.uploadStatus !== 'processed') return { status: 'processing', remoteId: id, url: url(id), message: 'YouTube is processing the video.' };
    if (s.publishAt && s.privacyStatus === 'private') return { status: 'scheduled_remote', remoteId: id, url: url(id), message: 'Scheduled on YouTube. It goes public even if this PC is off.' };
    const want = c.options.privacy ?? 'private';
    return { status: 'published', remoteId: id, url: url(id), message: !c.publishAt && s.privacyStatus && s.privacyStatus !== want ? `YouTube set this video to "${s.privacyStatus}" instead of "${want}". Check it in YouTube Studio.` : `Visibility: ${s.privacyStatus ?? want}` };
  }
  return {
    platform: 'youtube', nativeWindow: { min: 5 * 60e3, max: 365 * 864e5 },
    auth: { port: 0, host: '127.0.0.1', path: '', url: (k, redirect_uri, state, p) => `${b.auth}?${new URLSearchParams({ client_id: k.clientId, redirect_uri, response_type: 'code', scope: 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly', state, code_challenge: p.base64url, code_challenge_method: 'S256', access_type: 'offline', prompt: 'consent select_account' })}` },
    async exchange(k, code, redirect_uri, p) {
      const t = check(await api(b.token, { form: { client_id: k.clientId, client_secret: k.clientSecret, code, code_verifier: p.verifier, grant_type: 'authorization_code', redirect_uri } }), 'Google sign-in');
      const ch = check(await api(`${b.api}/youtube/v3/channels?part=snippet&mine=true`, { headers: { Authorization: `Bearer ${t.access_token}` } }), 'Reading your channel');
      if (!ch.items?.length) throw new Error('This Google account has no YouTube channel yet. Create one, then connect again.');
      return ch.items.map((c: any) => ({ remoteId: c.id, name: c.snippet?.title ?? 'YouTube channel', handle: c.snippet?.customUrl ?? null, meta: {}, tokens: { accessToken: t.access_token, refreshToken: t.refresh_token, expiresAt: Date.now() + t.expires_in * 1000, scope: t.scope } }));
    },
    async refresh(k, t) {
      if (!t.refreshToken) throw new PublishError('auth', 'Sign in to YouTube again.');
      const r = await api(b.token, { form: { client_id: k.clientId, client_secret: k.clientSecret, grant_type: 'refresh_token', refresh_token: t.refreshToken } });
      if (r.json?.error === 'invalid_grant' || r.json?.error === 'invalid_client') throw new PublishError('auth', 'YouTube access was revoked or has expired. Reconnect the account.');
      const j = check(r, 'Refreshing YouTube access'); return { ...t, accessToken: j.access_token, refreshToken: j.refresh_token ?? t.refreshToken, expiresAt: Date.now() + j.expires_in * 1000 };
    },
    async revoke(_k, t) { await api(b.revoke, { form: { token: t.refreshToken ?? t.accessToken } }); },
    validate: ({ caption, options: o }) => {
      if (!o.title?.trim()) return 'YouTube needs a title.';
      if ([...o.title].length > 100) return 'YouTube titles can have up to 100 characters.';
      if (/[<>]/.test(o.title + caption)) return 'YouTube does not allow < or > in titles and descriptions.';
      if (Buffer.byteLength(caption) > 5000) return 'YouTube descriptions can have up to 5000 bytes.';
      return ['public', 'unlisted', 'private'].includes(o.privacy ?? '') ? (typeof o.madeForKids === 'boolean' ? null : 'Choose whether the video is made for kids.') : 'Choose who can see the YouTube video.';
    },
    async publish(c) {
      let video: any = null, offset = 0;
      if (c.state.session) {
        const s = await sessionStatus(c, c.state.session);
        if (s === 'gone') { if (c.state.sentAll) throw new PublishError('review', 'The upload may have finished, but YouTube no longer confirms it. Check YouTube Studio before trying again.'); c.save({ session: null }); }
        else if ('video' in s) video = s.video; else offset = s.offset;
      }
      if (!video && !c.state.session) {
        const r = await api(`${b.api}/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status`, {
          headers: { ...(await bearer(c)), 'X-Upload-Content-Length': String(c.size), 'X-Upload-Content-Type': 'video/mp4' }, signal: c.signal,
          json: { snippet: { title: c.options.title, description: c.caption }, status: { privacyStatus: c.publishAt ? 'private' : c.options.privacy, ...(c.publishAt ? { publishAt: new Date(c.publishAt).toISOString() } : {}), selfDeclaredMadeForKids: !!c.options.madeForKids } } });
        check(r, 'Starting the YouTube upload');
        const loc = r.headers.get('location'); if (!loc) throw new PublishError('transient', 'YouTube did not open an upload session.');
        c.save({ session: loc, sentAll: false });
      }
      for (let tries = 0; !video; ) {
        const from = offset;
        try {
          const r = await sendFile(c.state.session, { method: 'PUT', file: c.file, start: from, end: c.size, signal: c.signal, headers: { ...(await bearer(c)), 'Content-Type': 'video/mp4', ...(from ? { 'Content-Range': `bytes ${from}-${c.size - 1}/${c.size}` } : {}) },
            onProgress: (n) => { if (from + n >= c.size && !c.state.sentAll) c.save({ sentAll: true }); c.progress((from + n) / c.size, 'Uploading to YouTube'); } });
          if (r.status === 200 || r.status === 201) { video = r.json; break; }
          if (r.status < 500 && r.status !== 308) check({ ...r, headers: new Headers() } as Res, 'YouTube upload');
        } catch (e) { if (!(e instanceof PublishError) || e.kind !== 'transient') throw e; }
        if (++tries > 5) throw new PublishError('transient', 'The YouTube upload kept getting interrupted. Retry continues where it stopped.');
        await sleep(wait * 2 ** (tries - 1), c.signal);
        let s: Awaited<ReturnType<typeof sessionStatus>>;
        try { s = await sessionStatus(c, c.state.session); } catch (e) { if (e instanceof PublishError && e.kind === 'transient') continue; throw e; }
        if (s === 'gone') throw new PublishError('review', 'YouTube closed the upload session early. Check YouTube Studio before trying again.');
        if ('video' in s) video = s.video; else { if (s.offset > offset) tries = 0; offset = s.offset; }
      }
      if (!video?.id) throw new PublishError('review', 'YouTube accepted the file but returned no video ID. Check YouTube Studio.');
      c.save({ remoteId: video.id }); let note: string | null = null;
      if (c.options.coverSec != null) {
        try { const f = await c.cover(c.options.coverSec), r = await sendFile(`${b.api}/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(video.id)}&uploadType=media`, { method: 'POST', file: f, start: 0, end: fs.statSync(f).size, headers: { ...(await bearer(c)), 'Content-Type': 'image/jpeg' }, signal: c.signal }); if (r.status >= 300) note = 'The video was uploaded, but YouTube did not accept the cover. Custom covers need a verified channel.'; }
        catch (e) { if (c.signal.aborted) throw e; note = 'The video was uploaded, but the cover could not be set.'; }
      }
      return { status: 'processing', remoteId: video.id, url: url(video.id), message: note ?? 'Uploaded. YouTube is processing the video.' };
    }, poll,
  };
}
