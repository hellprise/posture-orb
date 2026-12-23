import type { Snapshot } from '../../contracts';

/** 35 % alpha, as in the design's inset shadow. */
const ALPHA = '59';

function Layer({ tint, hole, opacity }: { tint: string; hole: string; opacity: number }) {
  return (
    <div
      className="absolute inset-0"
      style={{
        backgroundImage: `radial-gradient(ellipse at center, transparent ${hole}, ${tint}${ALPHA} 100%)`,
        boxShadow: `inset 0 0 180px 40px ${tint}${ALPHA}`,
        opacity,
        transition: 'opacity .9s, box-shadow .6s',
      }}
    />
  );
}

/**
 * A tinted vignette over its container. A transparent window cannot blur other apps, so there is no backdrop filter
 * (spec §5.6). Mild and severe are separate layers that only fade: a gradient cannot transition, so changing one
 * layer's tint would flash the new colour at full opacity.
 */
export function EdgeVignette({ snapshot }: { snapshot: Snapshot }) {
  const { mode, level, settings } = snapshot;
  const shown = mode === 'monitoring' ? level : 'good';

  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0">
      <Layer tint={settings.blurMild} hole="55%" opacity={shown === 'mild' ? 0.7 : 0} />
      <Layer tint={settings.blurSevere} hole="30%" opacity={shown === 'severe' ? 1 : 0} />
    </div>
  );
}
