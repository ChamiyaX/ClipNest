import { DatabaseSync } from 'node:sqlite'; import fs from 'node:fs'; import path from 'node:path'; import { log } from './logger';

/** Append only. Each entry moves the schema from version i to i+1. */
export const MIGRATIONS: string[] = [`
CREATE TABLE source_media(id TEXT PRIMARY KEY, path TEXT NOT NULL, info TEXT NOT NULL, thumbs INTEGER NOT NULL DEFAULT 0, proxy TEXT NOT NULL DEFAULT 'none', created_at INTEGER NOT NULL);
CREATE TABLE projects(id TEXT PRIMARY KEY, name TEXT NOT NULL, source_id TEXT REFERENCES source_media(id), numbering TEXT NOT NULL, split TEXT NOT NULL, export TEXT NOT NULL,
  archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE clips(id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, position INTEGER NOT NULL, start REAL NOT NULL, end REAL NOT NULL, name TEXT NOT NULL,
  part_number INTEGER NOT NULL, label_override TEXT, show_label INTEGER NOT NULL, allow_overlap INTEGER NOT NULL, PRIMARY KEY(project_id,id), CHECK(end>start));
CREATE TABLE split_points(project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, time REAL NOT NULL, left_clip TEXT NOT NULL, right_clip TEXT NOT NULL);
CREATE INDEX split_points_p ON split_points(project_id);
CREATE TABLE designs(id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, clip_id TEXT, sections TEXT NOT NULL, has_layers INTEGER NOT NULL);
CREATE INDEX designs_p ON designs(project_id);
CREATE TABLE design_layers(design_id INTEGER NOT NULL REFERENCES designs(id) ON DELETE CASCADE, position INTEGER NOT NULL, layer_id TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(design_id,position));
CREATE TABLE templates(id TEXT PRIMARY KEY, name TEXT NOT NULL, design TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE media_assets(id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, path TEXT NOT NULL, managed INTEGER NOT NULL, width INTEGER, height INTEGER, size INTEGER, created_at INTEGER NOT NULL);
CREATE TABLE render_jobs(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, project_name TEXT NOT NULL, clip_id TEXT NOT NULL, clip_name TEXT NOT NULL, label TEXT NOT NULL, part_number INTEGER NOT NULL, part_total INTEGER NOT NULL,
  duration REAL NOT NULL, snapshot TEXT NOT NULL, settings TEXT NOT NULL, output_path TEXT NOT NULL, status TEXT NOT NULL, error TEXT, processing TEXT, warning TEXT, size INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER, hidden INTEGER NOT NULL DEFAULT 0);
CREATE INDEX render_jobs_s ON render_jobs(status, created_at);
CREATE TABLE social_accounts(id TEXT PRIMARY KEY, platform TEXT NOT NULL, remote_id TEXT NOT NULL, name TEXT NOT NULL, handle TEXT, status TEXT NOT NULL, status_message TEXT, meta TEXT NOT NULL, connected_at INTEGER NOT NULL, UNIQUE(platform, remote_id));
CREATE TABLE publish_jobs(id TEXT PRIMARY KEY, batch_id TEXT NOT NULL, seq INTEGER NOT NULL, account_id TEXT NOT NULL, account_name TEXT NOT NULL, platform TEXT NOT NULL, render_job_id TEXT NOT NULL,
  clip_name TEXT NOT NULL, label TEXT NOT NULL, file_path TEXT NOT NULL, caption TEXT NOT NULL, options TEXT NOT NULL, run_at INTEGER, status TEXT NOT NULL, message TEXT, error TEXT,
  remote_id TEXT, url TEXT, state TEXT NOT NULL DEFAULT '{}', attempts INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE INDEX publish_jobs_s ON publish_jobs(status, run_at, seq);
CREATE TABLE publish_history(id INTEGER PRIMARY KEY, job_id TEXT NOT NULL, at INTEGER NOT NULL, platform TEXT NOT NULL, account_name TEXT NOT NULL, clip_name TEXT NOT NULL, status TEXT NOT NULL, message TEXT, url TEXT);
CREATE TABLE app_settings(key TEXT PRIMARY KEY, value TEXT NOT NULL);
`, `
ALTER TABLE clips ADD COLUMN fx TEXT;
ALTER TABLE projects ADD COLUMN music TEXT;
`, `
ALTER TABLE clips ADD COLUMN transition TEXT;
ALTER TABLE projects ADD COLUMN markers TEXT;
`, `
ALTER TABLE clips ADD COLUMN media TEXT;
ALTER TABLE projects ADD COLUMN subtitles TEXT;
ALTER TABLE media_assets ADD COLUMN duration REAL;
ALTER TABLE media_assets ADD COLUMN needs_proxy INTEGER;
`];

export class Db {
  readonly raw: DatabaseSync;
  private depth = 0;
  constructor(readonly file: string, migrations = MIGRATIONS) {
    const existed = file !== ':memory:' && fs.existsSync(file) && fs.statSync(file).size > 0;
    this.raw = new DatabaseSync(file);
    this.raw.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=4000;');
    const v = (this.raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
    if (v > migrations.length) throw new Error('This data was created by a newer version of ClipNest. Please install the latest version.');
    if (v < migrations.length) {
      if (existed && v > 0) this.backup(`before-v${migrations.length}`);
      for (let i = v; i < migrations.length; i++) this.tx(() => { this.raw.exec(migrations[i]); this.raw.exec(`PRAGMA user_version=${i + 1}`); });
      log('info', 'db', `schema at version ${migrations.length}`);
    }
  }
  backup(tag: string) {
    const out = path.join(path.dirname(this.file), `backup-${tag}-${Date.now()}.sqlite`);
    this.raw.prepare('VACUUM INTO ?').run(out); return out;
  }
  all<T = any>(sql: string, ...p: any[]) { return this.raw.prepare(sql).all(...p) as T[]; }
  get<T = any>(sql: string, ...p: any[]) { return this.raw.prepare(sql).get(...p) as T | undefined; }
  run(sql: string, ...p: any[]) { return this.raw.prepare(sql).run(...p); }
  tx<T>(f: () => T): T {
    if (this.depth) return f();
    this.raw.exec('BEGIN IMMEDIATE'); this.depth++;
    try { const r = f(); this.raw.exec('COMMIT'); return r; } catch (e) { this.raw.exec('ROLLBACK'); throw e; } finally { this.depth--; }
  }
  close() { this.raw.close(); }
}
