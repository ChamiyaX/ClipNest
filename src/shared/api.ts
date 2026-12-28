import type * as T from './types'; import type { CreatorInfo } from '../main/publish/tiktok'; import type { EnqueueCheck } from '../main/renderQueue';
export interface PublishCheck { error: string | null; duplicate: boolean; native: boolean }
export interface Api {
  'app.init'(): { settings: T.AppSettings; gpu: T.GpuReport | null; version: string; lastProjectId: string | null; ffmpegOk: boolean };
  'app.flushed'(): void;
  'app.openUrl'(url: string): void;
  'app.openLogs'(): void;
  'app.openLicenses'(): void;
  'settings.set'(p: Partial<T.AppSettings>): T.AppSettings;
  'dialog.folder'(): string | null;
  'gpu.detect'(): T.GpuReport;
  'usage.sample'(): T.UsageSample;
  'diagnostics.save'(): string | null;
  'storage.info'(): T.StorageInfo;
  'storage.clearCache'(): T.StorageInfo;
  'fonts.list'(): string[];
  'projects.list'(): T.ProjectSummary[];
  'projects.create'(name: string): string;
  'projects.open'(id: string): T.Project;
  'projects.save'(id: string, doc: T.ProjectDoc): number;
  'projects.rename'(id: string, name: string): void;
  'projects.archive'(id: string, v: boolean): void;
  'projects.delete'(id: string): void;
  'media.import'(projectId: string, path: string | null): T.SourceMedia | null;
  'media.relink'(projectId: string): T.SourceMedia | null;
  'media.makeProxy'(sourceId: string): void;
  /** How much each second of the video sounds like music, from 0 to 1. Empty when it was canceled. */
  'media.music'(sourceId: string): number[];
  'media.saveFrame'(projectId: string, time: number): string | null;
  'tasks.list'(): T.Task[];
  'tasks.cancel'(id: string): void;
  'assets.list'(): T.Asset[];
  'assets.import'(paths: string[] | null, copy: boolean, kind: 'image' | 'any' | 'audio' | 'video'): T.Asset[];
  /** Measures the file and prepares a preview copy when the player needs one. */
  'assets.ready'(id: string): T.Asset;
  'assets.usage'(id: string): string[];
  'assets.delete'(id: string): void;
  'assets.relink'(id: string): T.Asset | null;
  'assets.reveal'(id: string): void;
  'subtitles.import'(path: string | null): { name: string; cues: T.Cue[] } | null;
  'voice.save'(data: Uint8Array, name: string): T.Asset;
  'templates.list'(): T.Template[];
  'templates.save'(name: string, d: T.Design): void;
  'templates.delete'(id: string): void;
  'render.state'(): T.RenderQueueState;
  'render.history'(): T.RenderJob[];
  'render.check'(projectId: string, clipIds: string[], join: boolean): EnqueueCheck;
  'render.enqueue'(projectId: string, clipIds: string[], join: boolean): number;
  'render.pause'(v: boolean): void;
  'render.cancel'(ids: string[]): void;
  'render.retry'(ids: string[]): void;
  'render.clear'(): void;
  'render.play'(id: string): void;
  'render.reveal'(id: string): void;
  'render.openDir'(projectId: string): void;
  'accounts.list'(): T.SocialAccount[];
  'accounts.platforms'(): T.PlatformInfo[];
  'accounts.setKeys'(p: T.Platform, clientId: string | null, clientSecret: string | null): void;
  'accounts.connect'(p: T.Platform): T.SocialAccount[];
  'accounts.cancelConnect'(): void;
  'accounts.disconnect'(id: string): void;
  'accounts.creatorInfo'(id: string): CreatorInfo;
  'publish.state'(): T.PublishQueueState;
  'publish.history'(): T.HistoryEvent[];
  'publish.check'(items: T.PublishItemInput[]): PublishCheck[];
  'publish.add'(items: T.PublishItemInput[]): string;
  'publish.pause'(v: boolean): void;
  'publish.action'(id: string, a: 'pause' | 'resume' | 'cancel' | 'retry' | 'publishNow' | 'markManual'): void;
  'publish.reschedule'(id: string, at: number): void;
  'publish.clear'(): void;
  'publish.manual'(renderJobId: string, caption: string): void;
}
export interface Events {
  render: null; renderProgress: { id: string; progress: number; speed: string | null }; publish: null; publishProgress: { id: string; progress: number; message: string | null };
  accounts: null; tasks: T.Task[]; source: T.SourceMedia; gpu: T.GpuReport; flush: null; navigate: string; assets: null;
}
export const EVENTS: (keyof Events)[] = ['render', 'renderProgress', 'publish', 'publishProgress', 'accounts', 'tasks', 'source', 'gpu', 'flush', 'navigate', 'assets'];
