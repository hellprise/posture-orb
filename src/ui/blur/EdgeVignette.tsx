import type { Snapshot } from '../../contracts';

/** 35 % alpha, as in the design's inset shadow. */
const ALPHA = '59';

/**
 * A tinted vignette over its container. A transparent window cannot blur other apps, so there is no backdrop filter
 * (spec §5.6).
 */
export function EdgeVignette({ snapshot }: { snapshot: Snapshot }) {
  const { mode, level, settings } = snapshot;
  const severe = level === 'severe';
  const tint = (severe ? settings.blurSevere : settings.blurMild) + ALPHA;
  const opacity = mode !== 'monitoring' || level === 'good' ? 0 : severe ? 1 : 0.7;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0"
      style={{
        backgroundImage: `radial-gradient(ellipse at center, transparent ${severe ? '30%' : '55%'}, ${tint} 100%)`,
        boxShadow: `inset 0 0 180px 40px ${tint}`,
        opacity,
        transition: 'opacity .9s, box-shadow .6s',
      }}
    />
  );
}
