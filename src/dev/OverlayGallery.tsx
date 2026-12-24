// Preview of the overlay windows' content (orb, notch and vignette) on the gallery's snapshot.
import { useEffect, useRef, useState } from 'react';
import type { Command, OrbLook, Snapshot } from '../contracts';
import { EdgeVignette } from '../ui/blur/EdgeVignette';
import { Notch } from '../ui/notch/Notch';
import { orbStateFor, startLoop } from '../ui/orb/loop';
import { Orb } from '../ui/orb/Orb';
import { createOrbState, drawOrb, type OrbAnim, type OrbParams } from '../ui/orb/renderers';

const LOOKS: OrbLook[] = ['dots', 'lines', 'liquid', 'wave', 'blob', 'quiet'];

const CAMERA_NOTCH = { width: 185, height: 32 };

/** One look, always at 30 FPS. */
function Look({ look, snapshot }: { look: OrbLook; snapshot: Snapshot }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const anim = useRef<OrbAnim>(null);
  const latest = useRef(snapshot);

  useEffect(() => {
    latest.current = snapshot;
  });

  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx) return;
    return startLoop({
      interval: () => 33,
      draw: (dt, T) => {
        const { mode, level, settings } = latest.current;
        const params: OrbParams = {
          state: orbStateFor(mode, level),
          look,
          glow: settings.glow,
          vib: settings.vibration,
          dpr: window.devicePixelRatio || 1,
        };
        anim.current ??= createOrbState(params);
        drawOrb(ctx, anim.current, params, dt, T);
      },
    });
  }, [look]);

  return (
    <figure className="flex flex-col items-center">
      <canvas ref={canvas} className="size-[200px]" />
      <figcaption className="text-[12px] text-muted">{look}</figcaption>
    </figure>
  );
}

export function OverlayGallery({ snapshot, onCommand }: { snapshot: Snapshot; onCommand(c: Command): void }) {
  // Stands in for the Rust hover poller.
  const [hovered, setHovered] = useState(false);

  const [now, setNow] = useState(() => Date.now());
  // The mock's `levelSince` is 0: count from the last level or mode change instead.
  const [since, setSince] = useState(now);
  useEffect(() => {
    setSince(Date.now());
  }, [snapshot.mode, snapshot.level]);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="flex flex-col items-center gap-4 font-ui">
      <Notch snapshot={{ ...snapshot, levelSince: since }} now={now} />
      {/* The same on a screen with a camera notch, drawn as a dashed outline. */}
      <div className="relative">
        <Notch snapshot={{ ...snapshot, levelSince: since }} now={now} notch={CAMERA_NOTCH} />
        <div
          className="pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 border border-dashed border-line-strong"
          style={CAMERA_NOTCH}
        />
      </div>
      {/* Stands in for the screen. */}
      <div className="relative h-[450px] w-[720px] overflow-hidden rounded-[10px] bg-[#0B0D10]">
        <EdgeVignette snapshot={snapshot} />
      </div>
      <div className="flex flex-wrap justify-center">
        {LOOKS.map((look) => (
          <Look key={look} look={look} snapshot={snapshot} />
        ))}
      </div>
      <div
        className="rounded-[10px] border border-dashed border-line-strong"
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
      >
        <Orb snapshot={snapshot} hovered={hovered} onCommand={onCommand} />
      </div>
    </div>
  );
}
