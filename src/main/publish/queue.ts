import fs from 'node:fs'; import { randomUUID } from 'node:crypto'; import { EventEmitter } from 'node:events';
import type { Repo } from '../repo'; import type { HistoryEvent, PublishItemInput, PublishJob, PublishQueueState, PublishStatus } from '../../shared/types';
import type { Accounts } from './accounts'; import type { PublishCtx, PublishResult } from './adapter'; import { PublishError } from './http'; import { dataDir } from '../paths'; import { extractFrame } from '../mediaJobs'; import { log } from '../logger';
const LATE = 10 * 60e3, POLL = 20000, BLOCK = 30 * 60e3, GIVE_UP = 24 * 3600e3;

export class PublishQueue extends EventEmitter {
  paused: boolean; private current: { id: string; ac: AbortController } | null = null; private live = new Map<string, { p: number; m: string | null }>();
  private timer: NodeJS.Timeout | null = null; private polled = new Map<string, number>(); private polling = false; private stopping = false;
  constructor(private repo: Repo, private accounts: Accounts, private now = () => Date.now(), private pollEvery = POLL) {
    super(); this.paused = repo.getKey<boolean>('publishPaused') ?? false; const { db } = repo;
    // An upload cut off by a restart continues from its saved state; adapters ask the platform before re-sending anything.
    db.run("UPDATE publish_jobs SET status='queued',message='Continuing after the app was restarted.' WHERE status='uploading'");
    for (const r of db.all("SELECT * FROM publish_jobs WHERE (status='scheduled' AND run_at<?) OR (status='queued' AND updated_at<?)", now() - LATE, now() - LATE))
      this.set(r.id, 'missed', { message: 'The app was not running at the planned time. Choose Publish now or a new time.' });
  }
  start() { this.timer ??= setInterval(() => this.tick(), 5000); this.tick(); }
  stop() { this.stopping = true; if (this.timer) clearInterval(this.timer); this.current?.ac.abort(); }
  private row = (r: any): PublishJob => ({ id: r.id, batchId: r.batch_id, seq: r.seq, accountId: r.account_id, accountName: r.account_name, platform: r.platform, renderJobId: r.render_job_id, clipName: r.clip_name, label: r.label, filePath: r.file_path, caption: r.caption, options: JSON.parse(r.options), runAt: r.run_at, status: r.status,
    progress: this.live.get(r.id)?.p ?? 0, message: this.live.get(r.id)?.m ?? r.message, error: r.error, remoteId: r.remote_id, url: r.url, attempts: r.attempts, createdAt: r.created_at, updatedAt: r.updated_at });
  state(): PublishQueueState { return { paused: this.paused, jobs: this.repo.db.all('SELECT * FROM publish_jobs ORDER BY created_at DESC, seq LIMIT 1000').map(this.row) }; }
  history(): HistoryEvent[] { return this.repo.db.all('SELECT * FROM publish_history ORDER BY id DESC LIMIT 1000').map((r) => ({ id: r.id, jobId: r.job_id, at: r.at, platform: r.platform, accountName: r.account_name, clipName: r.clip_name, status: r.status, message: r.message, url: r.url })); }
  private set(id: string, status: PublishStatus, x: { message?: string | null; error?: string | null; url?: string | null; remoteId?: string } = {}) {
    const { db } = this.repo; db.tx(() => {
      db.run('UPDATE publish_jobs SET status=?,message=?,error=?,url=COALESCE(?,url),remote_id=COALESCE(?,remote_id),updated_at=? WHERE id=?', status, x.message ?? null, x.error ?? null, x.url ?? null, x.remoteId ?? null, this.now(), id);
      const r = db.get('SELECT * FROM publish_jobs WHERE id=?', id);
      if (r) db.run('INSERT INTO publish_history(job_id,at,platform,account_name,clip_name,status,message,url) VALUES(?,?,?,?,?,?,?,?)', id, this.now(), r.platform, r.account_name, r.label || r.clip_name, status, x.error ?? x.message ?? null, r.url);
    }); this.live.delete(id); this.emit('change');
  }
  /** Everything the review screen must show before the user confirms. */
  check(items: PublishItemInput[]) {
    return items.map((i) => {
      const a = this.accounts.get(i.accountId), r = this.repo.db.get('SELECT * FROM render_jobs WHERE id=?', i.renderJobId); let error: string | null = null;
      if (!a) error = 'This account is no longer connected.'; else if (a.status !== 'connected') error = 'Reconnect this account first.';
      else if (!r || r.status !== 'done' || !fs.existsSync(r.output_path)) error = 'The rendered file is missing. Render the clip again.';
      else if (i.runAt !== null && i.runAt < this.now() - 60000) error = 'The scheduled time is in the past.';
      else error = this.accounts.adapters[a.platform].validate({ duration: r.duration, size: fs.statSync(r.output_path).size, caption: i.caption, options: i.options, publishAt: i.runAt });
      const dup = a && r ? this.repo.db.get(`SELECT p.status FROM publish_jobs p JOIN render_jobs j ON j.id=p.render_job_id WHERE p.account_id=? AND j.clip_id=? AND j.project_id=? AND p.status NOT IN('failed','canceled','manual_done') LIMIT 1`, i.accountId, r.clip_id, r.project_id) : null;
      return { error, duplicate: !!dup, native: !!a && this.isNative(a.platform, i.runAt) };
    });
  }
  private isNative(p: PublishJob['platform'], runAt: number | null) { const w = this.accounts.adapters[p].nativeWindow; return !!w && runAt !== null && runAt - this.now() >= w.min && runAt - this.now() <= w.max; }
  /** Called only from the confirmed review screen. */
  add(items: PublishItemInput[]) {
    const bad = this.check(items).find((c) => c.error); if (bad) throw new Error(bad.error!);
    const batch = randomUUID(), now = this.now();
    this.repo.db.tx(() => items.forEach((i, seq) => {
      const a = this.accounts.get(i.accountId)!, r = this.repo.db.get('SELECT * FROM render_jobs WHERE id=?', i.renderJobId), id = randomUUID();
      this.repo.db.run(`INSERT INTO publish_jobs(id,batch_id,seq,account_id,account_name,platform,render_job_id,clip_name,label,file_path,caption,options,run_at,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,'queued',?,?)`,
        id, batch, seq, a.id, a.name, a.platform, r.id, r.clip_name, r.label, r.output_path, i.caption, JSON.stringify(i.options), i.runAt, now, now);
      const native = this.isNative(a.platform, i.runAt);
      this.set(id, i.runAt === null || native ? 'queued' : 'scheduled', { message: native ? 'Will be uploaded now and scheduled on the platform.' : i.runAt ? 'Waiting for its time. Keep this app running.' : null });
    }));
    this.tick(); return batch;
  }
  setPaused(v: boolean) { this.paused = v; this.repo.setKey('publishPaused', v); this.emit('change'); this.tick(); }
  action(id: string, act: 'pause' | 'resume' | 'cancel' | 'retry' | 'publishNow' | 'markManual') {
    const r = this.repo.db.get('SELECT * FROM publish_jobs WHERE id=?', id); if (!r) return; const s = r.status as PublishStatus, any = (...x: PublishStatus[]) => x.includes(s);
    if (act === 'pause' && any('queued', 'scheduled')) this.set(id, 'paused', { message: 'Paused by you.' });
    else if (act === 'resume' && any('paused')) this.set(id, r.run_at && r.run_at > this.now() && !this.isNative(r.platform, r.run_at) ? 'scheduled' : 'queued');
    else if (act === 'cancel') { if (this.current?.id === id) this.current.ac.abort(); else if (any('queued', 'scheduled', 'paused', 'missed', 'failed')) this.set(id, 'canceled'); }
    else if (act === 'retry' && any('failed', 'needs_review', 'canceled')) {
      // After "check the platform first", the user has confirmed nothing was posted, so the old session is dropped.
      if (s === 'needs_review') this.repo.db.run("UPDATE publish_jobs SET state='{}',remote_id=NULL WHERE id=?", id);
      if (r.run_at && r.run_at < this.now()) this.repo.db.run('UPDATE publish_jobs SET run_at=NULL WHERE id=?', id);
      this.set(id, 'queued', { message: 'Trying again.' });
    } else if (act === 'publishNow' && any('scheduled', 'missed', 'paused', 'queued')) { this.repo.db.run('UPDATE publish_jobs SET run_at=NULL WHERE id=?', id); this.set(id, 'queued'); }
    else if (act === 'markManual' && any('failed', 'needs_review', 'missed', 'paused', 'canceled')) this.set(id, 'manual_done', { message: 'You marked this as posted by hand. The app did not verify it.' });
    this.tick();
  }
  reschedule(id: string, at: number) {
    const r = this.repo.db.get("SELECT * FROM publish_jobs WHERE id=? AND status IN('scheduled','missed','paused','queued','failed')", id); if (!r) throw new Error('This item can no longer be rescheduled.');
    if (at < this.now()) throw new Error('Choose a time in the future.');
    this.repo.db.run('UPDATE publish_jobs SET run_at=? WHERE id=?', at, id); this.set(id, this.isNative(r.platform, at) ? 'queued' : 'scheduled'); this.tick();
  }
  clearFinished() { this.repo.db.run("DELETE FROM publish_jobs WHERE status IN('canceled','manual_done')"); this.emit('change'); }
  pendingLocal() { return this.repo.db.get("SELECT count(*) n FROM publish_jobs WHERE status IN('queued','scheduled','uploading')")!.n as number; }
  usesFile(p: string) { return !!this.repo.db.get("SELECT 1 FROM publish_jobs WHERE file_path=? AND status IN('queued','scheduled','uploading','paused')", p); }

  tick() {
    if (this.stopping) return; void this.pollAll();
    if (this.current || this.paused) return; const { db } = this.repo, now = this.now();
    db.run("UPDATE publish_jobs SET status='queued' WHERE status='scheduled' AND run_at<=?", now);
    // Strict order inside a batch for each account, including waiting while the previous part is still processing.
    const r = db.get(`SELECT * FROM publish_jobs j WHERE status='queued' AND NOT EXISTS(SELECT 1 FROM publish_jobs e WHERE e.batch_id=j.batch_id AND e.account_id=j.account_id AND e.seq<j.seq AND (e.status='queued' OR (e.status='processing' AND e.updated_at>?)))
      ORDER BY created_at,seq LIMIT 1`, now - BLOCK);
    if (!r) return; const ac = new AbortController(); this.current = { id: r.id, ac };
    db.run('UPDATE publish_jobs SET attempts=attempts+1 WHERE id=?', r.id); this.set(r.id, 'uploading', { message: 'Starting' });
    void this.exec(r, ac).finally(() => { this.current = null; this.tick(); });
  }
  private ctx(r: any, signal: AbortSignal): PublishCtx {
    const a = this.accounts.get(r.account_id); if (!a) throw new PublishError('auth', 'This account was disconnected.');
    const keys = this.accounts.keys(r.platform); if (!keys) throw new PublishError('auth', 'The developer app details for this platform are missing.');
    const state = JSON.parse(this.repo.db.get('SELECT state FROM publish_jobs WHERE id=?', r.id)!.state); let last = 0;
    return { file: r.file_path, size: fs.existsSync(r.file_path) ? fs.statSync(r.file_path).size : 0, duration: this.repo.db.get('SELECT duration d FROM render_jobs WHERE id=?', r.render_job_id)?.d ?? 0, caption: r.caption, options: JSON.parse(r.options), remoteAccountId: a.remoteId, meta: a.meta, keys, state, signal,
      token: () => this.accounts.token(a.id), publishAt: this.isNative(r.platform, r.run_at) ? r.run_at : null,
      save: (p) => { Object.assign(state, p); this.repo.db.run('UPDATE publish_jobs SET state=?,remote_id=COALESCE(?,remote_id) WHERE id=?', JSON.stringify(state), (p.remoteId as string) ?? null, r.id); },
      progress: (p, m) => { this.live.set(r.id, { p, m: m ?? null }); if (Date.now() - last > 250) { last = Date.now(); this.emit('progress', { id: r.id, progress: p, message: m ?? null }); } },
      cover: async (sec) => { const f = dataDir('cache', `cover-${r.id}.jpg`); await extractFrame(r.file_path, sec, f); return f; } };
  }
  private apply(r: any, x: PublishResult) { this.set(r.id, x.status, { message: x.message, url: x.url, remoteId: x.remoteId }); this.polled.set(r.id, this.now()); }
  private fail(r: any, e: unknown) {
    const kind = e instanceof PublishError ? e.kind : 'permanent', m = e instanceof Error ? e.message : String(e); log('warn', 'publish', `${r.platform} ${r.id} ${kind}: ${m}`);
    if (kind === 'auth') this.accounts.expire(r.account_id, m);
    this.set(r.id, kind === 'review' ? 'needs_review' : 'failed', { error: m });
    if (this.repo.settings().stopBatchOnFail) for (const l of this.repo.db.all("SELECT id FROM publish_jobs WHERE batch_id=? AND account_id=? AND seq>? AND status IN('queued','scheduled')", r.batch_id, r.account_id, r.seq))
      this.set(l.id, 'paused', { message: 'Paused because an earlier part did not publish. Fix it, then resume.' });
  }
  private async exec(r: any, ac: AbortController) {
    try {
      if (!fs.existsSync(r.file_path)) throw new PublishError('permanent', 'The rendered file was moved or deleted. Render the clip again.');
      const c = this.ctx(r, ac.signal); this.apply(r, await this.accounts.adapters[r.platform as PublishJob['platform']].publish(c));
    } catch (e) {
      if (!ac.signal.aborted) this.fail(r, e);
      else if (this.stopping) this.live.delete(r.id); // stays "uploading"; the next start resumes it
      else {
        const st = JSON.parse(this.repo.db.get('SELECT state FROM publish_jobs WHERE id=?', r.id)!.state);
        if (st.finishing || st.sentAll || st.remoteId) this.set(r.id, 'needs_review', { error: 'Canceled at the last moment. The platform may already have the video, so check there before trying again.' }); else this.set(r.id, 'canceled');
      }
    }
  }
  private async pollAll() {
    if (this.polling) return; this.polling = true;
    try {
      for (const r of this.repo.db.all("SELECT * FROM publish_jobs WHERE status='processing'")) {
        if (this.stopping) return; if (this.now() - (this.polled.get(r.id) ?? 0) < this.pollEvery) continue; this.polled.set(r.id, this.now());
        try {
          const x = await this.accounts.adapters[r.platform as PublishJob['platform']].poll(this.ctx(r, new AbortController().signal), r.remote_id);
          if (x.status !== 'processing') this.apply(r, x);
          else if (this.now() - r.updated_at > GIVE_UP) this.set(r.id, 'needs_review', { error: 'The platform has been processing this video for over a day. Check it there.' });
        } catch (e) {
          if (e instanceof PublishError && e.kind === 'transient') continue;
          if (e instanceof PublishError && e.kind === 'auth') { this.accounts.expire(r.account_id, e.message); this.set(r.id, 'needs_review', { error: 'Uploaded, but the final status could not be read because access expired. Check the platform.' }); } else this.fail(r, e);
        }
      }
    } finally { this.polling = false; }
  }
}
