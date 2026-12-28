import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import { randomUUID } from 'node:crypto';
import type { Db } from './db';
import type { AppSettings, Asset, Clip, Design, MediaInfo, Project, ProjectDoc, ProjectSummary, SourceMedia, Template, TextLayer } from '../shared/types';
import { defaultDesign, defaultDoc, defaultExport, defaultNumbering, defaultSplit, docAssetIds } from '../shared/design';
import { defaultFx, defaultMusic, isPlainFx } from '../shared/fx'; import { defaultSubtitles } from '../shared/subtitles'; import { proxyFile, waveFile } from './mediaJobs';
import { cutPoints } from '../shared/split';
import { needsProxy } from './probe';
const J = JSON.stringify, P = (s: string) => JSON.parse(s);

export class Repo {
  constructor(readonly db: Db) {}
  // settings
  settings(): AppSettings {
    const d: AppSettings = { theme: 'dark', hardware: true, cpuFallback: true, concurrency: 1, copyAssets: false, firstRunDone: false, stopBatchOnFail: true, songMin: 90, songMax: 180, songSense: 'normal',
      defaultOutputDir: path.join(os.homedir(), 'Videos', 'ClipNest') };
    for (const r of this.db.all('SELECT key,value FROM app_settings')) if (r.key in d) (d as any)[r.key] = P(r.value);
    return d;
  }
  setSettings(p: Partial<AppSettings>) { this.db.tx(() => { for (const [k, v] of Object.entries(p)) this.setKey(k, v); }); return this.settings(); }
  setKey(k: string, v: unknown) { this.db.run('INSERT INTO app_settings VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', k, J(v)); }
  getKey<T>(k: string): T | null { const r = this.db.get('SELECT value FROM app_settings WHERE key=?', k); return r ? P(r.value) : null; }

  // projects
  listProjects(): ProjectSummary[] {
    return this.db.all(`SELECT p.*, s.path spath, json_extract(s.info,'$.duration') dur, (SELECT count(*) FROM clips c WHERE c.project_id=p.id) n
      FROM projects p LEFT JOIN source_media s ON s.id=p.source_id ORDER BY p.updated_at DESC`).map((r) => ({
      id: r.id, name: r.name, createdAt: r.created_at, updatedAt: r.updated_at, archived: !!r.archived, duration: r.dur ?? 0, clipCount: r.n,
      sourceId: r.source_id, missing: !!r.spath && !fs.existsSync(r.spath) }));
  }
  createProject(name: string): string {
    const id = randomUUID(), now = Date.now(), d = defaultDoc();
    this.db.tx(() => {
      this.db.run('INSERT INTO projects(id,name,numbering,split,export,created_at,updated_at) VALUES(?,?,?,?,?,?,?)', id, name, J(d.numbering), J(d.split), J(d.export), now, now);
      this.saveDoc(id, d);
    });
    return id;
  }
  saveDoc(id: string, doc: ProjectDoc) {
    const { db } = this;
    db.tx(() => {
      const src = this.projectSource(id);
      const r = db.run('UPDATE projects SET numbering=?,split=?,export=?,music=?,markers=?,subtitles=?,updated_at=? WHERE id=?', J(doc.numbering), J(doc.split), J(doc.export), J(doc.music), J(doc.markers), J(doc.subtitles), Date.now(), id);
      if (!r.changes) throw new Error('This project no longer exists.');
      for (const t of ['clips', 'split_points', 'designs']) db.run(`DELETE FROM ${t} WHERE project_id=?`, id);
      const ins = db.raw.prepare('INSERT INTO clips(id,project_id,position,start,end,name,part_number,label_override,show_label,allow_overlap,fx,transition,media) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)');
      doc.clips.forEach((c, i) => {
        ins.run(c.id, id, i, c.start, c.end, c.name, c.partNumber, c.labelOverride, +c.showLabel, +c.allowOverlap, isPlainFx(c.fx) ? null : J(c.fx), c.transition ? J(c.transition) : null, c.media.length ? J(c.media) : null);
        if (Object.keys(c.overrides).length) this.putDesign(id, c.id, c.overrides);
      });
      this.putDesign(id, null, doc.shared);
      if (src) for (const p of cutPoints(doc.clips, src.info)) db.run('INSERT INTO split_points VALUES(?,?,?,?)', id, p.time, p.leftId, p.rightId);
    });
  }
  private putDesign(pid: string, clipId: string | null, d: Partial<Design>) {
    const { layers, ...rest } = d;
    const did = this.db.run('INSERT INTO designs(project_id,clip_id,sections,has_layers) VALUES(?,?,?,?)', pid, clipId, J(rest), layers ? 1 : 0).lastInsertRowid;
    layers?.forEach((l, i) => this.db.run('INSERT INTO design_layers VALUES(?,?,?,?,?)', did, i, l.id, l.kind, J(l)));
  }
  loadDoc(id: string): ProjectDoc {
    const p = this.db.get('SELECT * FROM projects WHERE id=?', id); if (!p) throw new Error('This project no longer exists.');
    const layers = new Map<number, TextLayer[]>();
    for (const l of this.db.all('SELECT l.design_id,l.data FROM design_layers l JOIN designs d ON d.id=l.design_id WHERE d.project_id=? ORDER BY l.design_id,l.position', id)) {
      if (!layers.has(l.design_id)) layers.set(l.design_id, []); layers.get(l.design_id)!.push(P(l.data));
    }
    let shared = defaultDesign(); const ov = new Map<string, Partial<Design>>();
    for (const d of this.db.all('SELECT * FROM designs WHERE project_id=?', id)) {
      const v = { ...P(d.sections), ...(d.has_layers ? { layers: layers.get(d.id) ?? [] } : {}) };
      if (d.clip_id) ov.set(d.clip_id, v); else shared = { ...shared, ...v };
    }
    const clips: Clip[] = this.db.all('SELECT * FROM clips WHERE project_id=? ORDER BY position', id).map((c) => ({
      id: c.id, start: c.start, end: c.end, name: c.name, partNumber: c.part_number, labelOverride: c.label_override, showLabel: !!c.show_label, allowOverlap: !!c.allow_overlap, overrides: ov.get(c.id) ?? {}, fx: { ...defaultFx(), ...(c.fx ? P(c.fx) : {}) }, transition: c.transition ? P(c.transition) : null, media: c.media ? P(c.media) : [] }));
    return { clips, shared, numbering: { ...defaultNumbering(), ...P(p.numbering) }, split: { ...defaultSplit(), ...P(p.split) }, export: { ...defaultExport(), ...P(p.export) }, music: { ...defaultMusic(), ...(p.music ? P(p.music) : {}) }, markers: p.markers ? P(p.markers) : [], subtitles: { ...defaultSubtitles(), ...(p.subtitles ? P(p.subtitles) : {}) } };
  }
  loadProject(id: string): Project {
    const doc = this.loadDoc(id), p = this.db.get('SELECT * FROM projects WHERE id=?', id);
    return { id, name: p.name, updatedAt: p.updated_at, source: this.projectSource(id), doc };
  }
  renameProject(id: string, name: string) { this.db.run('UPDATE projects SET name=?,updated_at=? WHERE id=?', name, Date.now(), id); }
  archiveProject(id: string, v: boolean) { this.db.run('UPDATE projects SET archived=? WHERE id=?', +v, id); }
  deleteProject(id: string): SourceMedia | null {
    const s = this.projectSource(id);
    return this.db.tx(() => {
      this.db.run('DELETE FROM projects WHERE id=?', id);
      if (s && !this.db.get('SELECT 1 FROM projects WHERE source_id=?', s.id)) { this.db.run('DELETE FROM source_media WHERE id=?', s.id); return s; }
      return null;
    });
  }
  // source media
  addSource(info: MediaInfo): string {
    const id = randomUUID();
    this.db.run('INSERT INTO source_media VALUES(?,?,?,0,?,?)', id, info.path, J(info), needsProxy(info) ? 'needed' : 'none', Date.now()); return id;
  }
  source(id: string): SourceMedia | null {
    const r = this.db.get('SELECT * FROM source_media WHERE id=?', id);
    return r ? { id: r.id, info: P(r.info), missing: !fs.existsSync(r.path), thumbs: r.thumbs, proxy: r.proxy, wave: fs.existsSync(waveFile(r.id)) } : null;
  }
  projectSource(pid: string) { const r = this.db.get('SELECT source_id s FROM projects WHERE id=?', pid); return r?.s ? this.source(r.s) : null; }
  setProjectSource(pid: string, sid: string) { this.db.run('UPDATE projects SET source_id=?,updated_at=? WHERE id=?', sid, Date.now(), pid); }
  updateSource(id: string, p: { info?: MediaInfo; thumbs?: number; proxy?: string }) {
    if (p.info) this.db.run('UPDATE source_media SET info=?,path=? WHERE id=?', J(p.info), p.info.path, id);
    if (p.thumbs !== undefined) this.db.run('UPDATE source_media SET thumbs=? WHERE id=?', p.thumbs, id);
    if (p.proxy) this.db.run('UPDATE source_media SET proxy=? WHERE id=?', p.proxy, id);
  }
  // assets
  private asset = (r: any): Asset => ({ id: r.id, kind: r.kind, name: r.name, path: r.path, managed: !!r.managed, width: r.width ?? 0, height: r.height ?? 0, size: r.size ?? 0, createdAt: r.created_at, missing: !fs.existsSync(r.path), duration: r.duration ?? 0, playable: !r.needs_proxy || fs.existsSync(proxyFile(r.id)) });
  assets() { return this.db.all('SELECT * FROM media_assets ORDER BY created_at DESC').map(this.asset); }
  assetById(id: string) { const r = this.db.get('SELECT * FROM media_assets WHERE id=?', id); return r ? this.asset(r) : null; }
  assetByPath(p: string) { const r = this.db.get('SELECT * FROM media_assets WHERE path=? COLLATE NOCASE', p); return r ? this.asset(r) : null; }
  addAsset(a: Omit<Asset, 'createdAt' | 'missing' | 'duration' | 'playable'>, duration: number | null = null, needsCopy = false) { this.db.run('INSERT INTO media_assets VALUES(?,?,?,?,?,?,?,?,?,?,?)', a.id, a.kind, a.name, a.path, +a.managed, a.width, a.height, a.size, Date.now(), duration, +needsCopy); return this.assetById(a.id)!; }
  relinkAsset(id: string, p: string, size: number, w: number, h: number) { this.db.run('UPDATE media_assets SET path=?,managed=0,size=?,width=?,height=?,duration=NULL,needs_proxy=NULL WHERE id=?', p, size, w, h, id); }
  measureAsset(id: string, duration: number, needsCopy: boolean) { this.db.run('UPDATE media_assets SET duration=?,needs_proxy=? WHERE id=?', duration, +needsCopy, id); }
  deleteAsset(id: string) { this.db.run('DELETE FROM media_assets WHERE id=?', id); }
  assetUsage(id: string): string[] {
    const used = this.db.all('SELECT id,name FROM projects')
      .filter((p) => docAssetIds(this.loadDoc(p.id)).has(id)).map((p) => `project "${p.name}"`);
    return [...used, ...this.db.all('SELECT name FROM templates WHERE instr(design,?)>0', id).map((t) => `template "${t.name}"`)];
  }
  // templates
  templates(): Template[] { return this.db.all('SELECT * FROM templates ORDER BY created_at DESC').map((r) => ({ id: r.id, name: r.name, design: { ...defaultDesign(), ...P(r.design) }, createdAt: r.created_at })); }
  addTemplate(name: string, d: Design) { this.db.run('INSERT INTO templates VALUES(?,?,?,?)', randomUUID(), name, J(d), Date.now()); }
  deleteTemplate(id: string) { this.db.run('DELETE FROM templates WHERE id=?', id); }
}
