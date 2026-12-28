import type { Api, Events } from '../shared/api';
declare global { interface Window { wvs: { call(m: string, ...a: unknown[]): Promise<any>; on(e: string, cb: (v: any) => void): () => void; pathOf(f: File): string } } }
export const call = <K extends keyof Api>(m: K, ...a: Parameters<Api[K]>): Promise<ReturnType<Api[K]>> => window.wvs.call(m, ...a);
export const on = <K extends keyof Events>(e: K, cb: (v: Events[K]) => void) => window.wvs.on(e, cb);
export const pathOf = (f: File) => window.wvs.pathOf(f);
