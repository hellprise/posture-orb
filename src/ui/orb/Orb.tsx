import { useEffect, useRef } from 'react';
import { orbLayout, type Command, type Snapshot } from '../../contracts';
import { motion, orbStateFor, startLoop } from './loop';
import { createOrbState, drawOrb, ORB_CANVAS, type OrbAnim, type OrbParams } from './renderers';

const BUTTON =
  'flex size-9 cursor-pointer items-center justify-center rounded-full border border-line-strong bg-raised focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

const ICON = { 'aria-hidden': true, width: 13, height: 13, viewBox: '0 0 24 24' } as const;
const STROKE = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

interface OrbControlsProps {
  paused: boolean;
  hovered: boolean;
  box: { x: number; y: number; w: number; h: number };
  onCommand(c: Command): void;
}

/** The strip beside the orb. Invisible buttons take no focus and no clicks. */
export function OrbControls({ paused, hovered, box, onCommand }: OrbControlsProps) {
  const tabIndex = hovered ? undefined : -1;
  return (
    <div
      className={`absolute flex justify-center gap-1.5 transition-[opacity,visibility] duration-200 ${hovered ? 'opacity-100' : 'invisible opacity-0'}`}
      style={{ left: box.x, top: box.y, width: box.w, height: box.h }}
    >
      <button
        type="button"
        tabIndex={tabIndex}
        aria-label={paused ? 'Resume monitoring' : 'Pause monitoring'}
        className={`${BUTTON} ${paused ? 'text-accent' : 'text-fg'}`}
        onClick={() => onCommand({ type: 'togglePause' })}
      >
        {paused ? (
          <svg {...ICON} fill="currentColor">
            <path d="M8 5l11 7-11 7z" />
          </svg>
        ) : (
          <svg {...ICON} {...STROKE} strokeWidth="2.6">
            <path d="M8 5v14M16 5v14" />
          </svg>
        )}
      </button>
      <button
        type="button"
        tabIndex={tabIndex}
        aria-label="Recalibrate"
        className={`${BUTTON} text-fg`}
        onClick={() => onCommand({ type: 'openCalibrate' })}
      >
        <svg {...ICON} {...STROKE} strokeWidth="2.2">
          <path d="M20 12a8 8 0 1 1-2.3-5.7M20 4v4h-4" />
        </svg>
      </button>
    </div>
  );
}

/** Fills the 300×200 orb window. `hovered` comes from outside: the window ignores the cursor. */
export function Orb({ snapshot, hovered, onCommand }: { snapshot: Snapshot; hovered: boolean; onCommand(c: Command): void }) {
  const { mode, level, settings } = snapshot;
  const { cx, cy, strip } = orbLayout(settings.orbCorner);

  const canvas = useRef<HTMLCanvasElement>(null);
  const anim = useRef<OrbAnim>(null);
  // The loop outlives renders, so it reads the latest props from here.
  const latest = useRef(snapshot);
  const changedAt = useRef(0);

  useEffect(() => {
    latest.current = snapshot;
  });

  useEffect(() => {
    changedAt.current = performance.now();
  }, [mode, level, settings.orbLook, settings.glow]);

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

    const currentMotion = () => {
      const { mode, level, settings } = latest.current;
      return motion({
        mode,
        level,
        changedMsAgo: performance.now() - changedAt.current,
        vibration: settings.vibration,
        reducedMotion: reduced.matches,
      });
    };

    return startLoop({
      interval: () => currentMotion().interval,
      draw: (dt, T) => {
        const { mode, level, settings } = latest.current;
        const params: OrbParams = {
          state: orbStateFor(mode, level),
          look: settings.orbLook,
          glow: settings.glow,
          vib: currentMotion().vib,
          dpr: window.devicePixelRatio || 1,
        };
        anim.current ??= createOrbState(params);
        drawOrb(ctx, anim.current, params, dt, T);
      },
    });
  }, []);

  return (
    <div className="relative h-[200px] w-[300px] overflow-hidden">
      <canvas
        ref={canvas}
        role="img"
        aria-label="Posture orb"
        className="pointer-events-none absolute"
        style={{ left: cx - ORB_CANVAS / 2, top: cy - ORB_CANVAS / 2, width: ORB_CANVAS, height: ORB_CANVAS }}
      />
      <OrbControls paused={mode === 'paused'} hovered={hovered} box={strip} onCommand={onCommand} />
    </div>
  );
}
