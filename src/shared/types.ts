export type FitMode = 'fit' | 'fill';
export interface Crop { l: number; t: number; r: number; b: number }
export interface RegionImage {
  assetId: string | null; fit: FitMode; scale: number; x: number; y: number; crop: Crop;
  opacity: number; radius: number; borderWidth: number; borderColor: string; shadow: number;
  bgColor: string | null;
}
export type LayerAnim = 'none' | 'fade' | 'slide';
export interface TextLayer {
  id: string; kind: 'part' | 'text' | 'image'; name: string; text: string;
  /** Image layers only. */ assetId?: string | null;
  /** Seconds into the clip. Null or missing means the whole clip. */ from?: number | null; to?: number | null;
  font: string; size: number; weight: number; italic: boolean; color: string;
  align: 'left' | 'center' | 'right';
  x: number; y: number; width: number; lineHeight: number;
  bgColor: string; bgOpacity: number; bgPad: number; bgRadius: number;
  strokeColor: string; strokeWidth: number;
  shadowColor: string; shadowBlur: number; shadowX: number; shadowY: number;
  rotation: number; opacity: number; visible: boolean; locked: boolean;
  anim: LayerAnim; animDur: number;
}
export interface VideoBox { fit: FitMode; scale: number; x: number; y: number; radius: number }
export interface Design {
  background: { color: string; assetId: string | null };
  layout: { topH: number; bottomH: number };
  top: RegionImage; bottom: RegionImage; video: VideoBox; layers: TextLayer[];
}
export type DesignSection = keyof Design;
export type DesignOverrides = Partial<Design>;

/** Edits to one clip's picture and sound. Colour values run from -100 to 100, fades are in seconds. */
export interface ClipFx {
  speed: number; volume: number; audioIn: number; audioOut: number; videoIn: number; videoOut: number;
  brightness: number; contrast: number; saturation: number; warmth: number;
  rotate: 0 | 90 | 180 | 270; flipH: boolean; flipV: boolean; crop: Crop; music: boolean;
  reverse: boolean; /** Above zero, the clip is a still of its first frame for this many seconds. */ freeze: number;
}
export type TransitionKind = 'fade' | 'fadeblack' | 'fadewhite' | 'wipeleft' | 'slideleft' | 'slideup' | 'circleopen';
/** Used between this clip and the next one in a joined video. */
export interface Transition { kind: TransitionKind; dur: number }
export interface Marker { id: string; /** Source time. */ time: number; label: string }
/** An extra video or sound on top of a clip. See media.ts for how `at` works. */
export interface ClipMedia {
  id: string; kind: 'video' | 'audio'; assetId: string; at: number; /** Seconds skipped at the start of the file. */ in: number; dur: number; volume: number;
  /** Turns other sound down while this plays. */ duck: boolean;
  /** Inside the video area, under images and text, or in front of everything except subtitles. */ place: 'inside' | 'front';
  /** Centre and width on the 1080×1920 canvas. */ x: number; y: number; width: number; opacity: number;
}
/** Times are in the source video, so subtitles follow every cut and speed change. */
export interface Cue { id: string; start: number; end: number; text: string }
export interface Subtitles { cues: Cue[]; visible: boolean; style: TextLayer }
export interface MusicSettings { assetId: string | null; volume: number; start: number; loop: boolean; fadeOut: number }
export interface Clip {
  id: string; start: number; end: number; name: string;
  partNumber: number; labelOverride: string | null; showLabel: boolean;
  overrides: DesignOverrides; allowOverlap: boolean; fx: ClipFx; transition: Transition | null; media: ClipMedia[];
}
export interface Numbering { format: string; start: number; pad: number; total: number }
export type Quality = 'high' | 'balanced' | 'small' | 'bitrate';
export interface ExportSettings {
  outputDir: string | null; width: 720 | 1080 | 1440; fps: 'source' | 24 | 25 | 30 | 50 | 60;
  quality: Quality; bitrateMbps: number; encoder: 'auto' | 'cpu'; audio: boolean; audioKbps: number;
  filePattern: string; collision: 'rename' | 'overwrite';
}
/** A stretch of the source video, in seconds. */
export interface Span { start: number; end: number }
export interface SplitSettings { value: number; unit: 'seconds' | 'minutes'; mergeShort: boolean; minLast: number; /** Parts the automatic split leaves out, such as deleted songs. */ skip?: Span[] }
export interface ProjectDoc {
  clips: Clip[]; shared: Design; numbering: Numbering; split: SplitSettings; export: ExportSettings; music: MusicSettings; markers: Marker[]; subtitles: Subtitles;
}
export interface MediaInfo {
  path: string; name: string; size: number; duration: number; container: string;
  width: number; height: number; displayWidth: number; displayHeight: number; rotation: number;
  fpsNum: number; fpsDen: number; vcodec: string; pixFmt: string; bitrate: number;
  colorSpace: string; colorTransfer: string; colorRange: string; interlaced: boolean;
  acodec: string | null; audioRate: number; audioChannels: number;
}
export interface SourceMedia { id: string; info: MediaInfo; missing: boolean; thumbs: number; proxy: 'none' | 'needed' | 'ready'; wave: boolean }
export interface ProjectSummary {
  id: string; name: string; createdAt: number; updatedAt: number; archived: boolean;
  duration: number; clipCount: number; sourceId: string | null; missing: boolean;
}
export interface Project { id: string; name: string; updatedAt: number; source: SourceMedia | null; doc: ProjectDoc }
export interface Asset { id: string; kind: 'image' | 'video' | 'audio'; name: string; path: string; managed: boolean; width: number; height: number; size: number; missing: boolean; createdAt: number;
  /** Seconds. Zero for images, and for files not measured yet. */ duration: number; /** False while a video still needs a preview copy. */ playable: boolean }
export interface Template { id: string; name: string; design: Design; createdAt: number }

export type RenderStatus = 'queued' | 'rendering' | 'done' | 'failed' | 'canceled' | 'interrupted';
export interface RenderJob {
  id: string; projectId: string; projectName: string; clipId: string; clipName: string; label: string; partNumber: number; partTotal: number;
  duration: number; status: RenderStatus; progress: number; speed: string | null; outputPath: string; outputExists: boolean;
  error: string | null; processing: string | null; warning: string | null; size: number;
  createdAt: number; startedAt: number | null; finishedAt: number | null; settings: ExportSettings;
}
export interface RenderQueueState { paused: boolean; jobs: RenderJob[] }

export type Platform = 'youtube' | 'facebook' | 'instagram' | 'tiktok';
export interface SocialAccount {
  id: string; platform: Platform; name: string; handle: string | null; status: 'connected' | 'expired';
  statusMessage: string | null; connectedAt: number; meta: Record<string, unknown>;
}
export type PublishStatus = 'queued' | 'scheduled' | 'paused' | 'uploading' | 'processing' | 'published'
  | 'scheduled_remote' | 'failed' | 'needs_review' | 'missed' | 'canceled' | 'manual_done';
export interface PublishOptions {
  title?: string; privacy?: string; madeForKids?: boolean; coverSec?: number | null;
  allowComment?: boolean; allowDuet?: boolean; allowStitch?: boolean; brandOrganic?: boolean; brandContent?: boolean;
}
export interface PublishItemInput { renderJobId: string; accountId: string; caption: string; options: PublishOptions; runAt: number | null }
export interface PublishJob {
  id: string; batchId: string; seq: number; accountId: string; accountName: string; platform: Platform;
  renderJobId: string; clipName: string; label: string; filePath: string; caption: string; options: PublishOptions;
  runAt: number | null; status: PublishStatus; progress: number; message: string | null; error: string | null;
  remoteId: string | null; url: string | null; attempts: number; createdAt: number; updatedAt: number;
}
export interface PublishQueueState { paused: boolean; jobs: PublishJob[] }
export interface HistoryEvent { id: number; jobId: string; at: number; platform: Platform; accountName: string; clipName: string; status: string; message: string | null; url: string | null }
export interface PlatformInfo {
  platform: Platform; label: string; configured: boolean; clientId: string | null; needsSecret: boolean; redirectHint: string;
  nativeSchedule: boolean; scheduleNote: string; requirements: string[]; consoleUrl: string; captionLimit: number; cover: string;
}
export interface AppSettings {
  theme: 'dark' | 'light'; hardware: boolean; cpuFallback: boolean; concurrency: number; defaultOutputDir: string;
  copyAssets: boolean; firstRunDone: boolean; stopBatchOnFail: boolean;
  /** Which stretches of music count as a song, in seconds. */ songMin: number; songMax: number; songSense: 'low' | 'normal' | 'high';
}
export interface GpuReport {
  checkedAt: number; gpuName: string | null; driver: string | null; vramMb: number | null;
  ffmpegVersion: string; nvenc: boolean; nvencError: string | null; nvdec: boolean; scaleCuda: boolean;
  mode: string; notes: string[];
}
export interface UsageSample { cpu: number; ramUsedMb: number; ramTotalMb: number; gpu: number | null; vramUsedMb: number | null; vramTotalMb: number | null; encoder: number | null }
export interface StorageInfo { cacheBytes: number; libraryBytes: number; dataDir: string; freeBytes: number }
export interface Task { id: string; label: string; progress: number | null; projectId?: string; error?: string }
