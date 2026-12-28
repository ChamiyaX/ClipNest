import type { Platform, PublishOptions } from '../../shared/types'; import type { AppKeys, Tokens } from '../credentials'; import type { Pkce } from './oauth';
export interface FoundAccount { remoteId: string; name: string; handle: string | null; tokens: Tokens; meta: Record<string, unknown> }
export interface PublishCtx {
  file: string; size: number; duration: number; caption: string; options: PublishOptions; remoteAccountId: string; meta: Record<string, unknown>; keys: AppKeys;
  token(): Promise<string>;
  /** Saved after every step, so a restart continues instead of posting twice. */
  state: Record<string, any>; save(p: Record<string, unknown>): void;
  progress(p: number, msg?: string): void; signal: AbortSignal; publishAt: number | null; cover(sec: number): Promise<string>;
}
export interface PublishResult { status: 'published' | 'processing' | 'scheduled_remote'; remoteId: string; url: string | null; message: string | null }
export interface Adapter {
  platform: Platform;
  auth: { port: number; host: 'localhost' | '127.0.0.1'; path: string; url(keys: AppKeys, redirect: string, state: string, p: Pkce): string };
  exchange(keys: AppKeys, code: string, redirect: string, p: Pkce): Promise<FoundAccount[]>;
  refresh(keys: AppKeys, t: Tokens): Promise<Tokens>;
  revoke?(keys: AppKeys, t: Tokens): Promise<void>;
  validate(c: { duration: number; size: number; caption: string; options: PublishOptions; publishAt: number | null }): string | null;
  /** Epoch-ms window the platform accepts for its own scheduling, or null when it has none. */
  nativeWindow: { min: number; max: number } | null;
  publish(c: PublishCtx): Promise<PublishResult>;
  poll(c: PublishCtx, remoteId: string): Promise<PublishResult>;
}
