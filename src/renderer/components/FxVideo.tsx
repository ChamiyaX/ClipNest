import { useId, type RefObject } from 'react'; import type { ClipFx } from '../../shared/types'; import { colorSteps } from '../../shared/fx';
/** The source video with crop, rotation, colour and fades applied the way FFmpeg applies them. The element tree never changes shape, so edits do not reload the video. */
export function FxVideo({ fx, alpha, src, video, onClick }: { fx: ClipFx; alpha: number; src?: string; video?: RefObject<HTMLVideoElement | null>; onClick?: () => void }) {
  const id = `fx${useId().replace(/\W/g, '')}`, steps = colorSteps(fx), { l, t, r, b } = fx.crop, side = fx.rotate % 180 !== 0;
  return <div className="fxv">{steps.length > 0 && <svg width="0" height="0" aria-hidden="true"><filter id={id} colorInterpolationFilters="sRGB" x="0" y="0" width="1" height="1">{steps.map((m, i) => <feColorMatrix key={i} type="matrix" values={[...m.map((row) => [row[0], row[1], row[2], 0, row[3]].join(' ')), '0 0 0 1 0'].join(' ')} />)}</filter></svg>}
    <div className="fxr" style={{ width: side ? 'var(--h)' : '100%', height: side ? 'var(--w)' : '100%', opacity: alpha, transform: `translate(-50%,-50%) scale(${fx.flipH ? -1 : 1},${fx.flipV ? -1 : 1}) rotate(${fx.rotate}deg)`, filter: steps.length ? `url(#${id})` : undefined }}>
      <video ref={video} src={src} preload="auto" muted={!video} onClick={onClick} style={{ width: `${100 / (1 - l - r)}%`, height: `${100 / (1 - t - b)}%`, left: `${(-100 * l) / (1 - l - r)}%`, top: `${(-100 * t) / (1 - t - b)}%` }} /></div></div>;
}
