import { statusText } from '../../alerts/copy';
import type { Snapshot } from '../../contracts';
import type { Level } from '../../engine/core/types';
import { clock } from '../clock';
import { pillText } from '../popover/labels';

/** Width, height, colour and bar period of the capsule per level; `idle` is every mode but monitoring. No period: still bars. */
const LOOK: Record<Level | 'idle', { w: number; h: number; colour: string; period?: string }> = {
  good: { w: 250, h: 34, colour: '#10B981' },
  mild: { w: 330, h: 40, colour: '#F59E0B', period: '2s' },
  severe: { w: 370, h: 44, colour: '#EF4444', period: '1.1s' },
  idle: { w: 250, h: 34, colour: '#6B7482' },
};

const BARS = [
  { height: 10, delay: '0s' },
  { height: 18, delay: '-0.3s' },
  { height: 13, delay: '-0.6s' },
  { height: 18, delay: '-0.9s' },
  { height: 9, delay: '-1.2s' },
];

/** Width of each strip beside the camera notch. */
const EAR = 52;

function Bars({ colour, period }: { colour: string; period?: string }) {
  return (
    <div aria-hidden="true" className="flex h-[18px] items-center gap-[3px]">
      {BARS.map((bar, i) => (
        <span
          key={i}
          className={`w-[3px] rounded-[2px] ${period ? 'animate-bars motion-reduce:animate-none' : ''}`}
          style={{
            height: bar.height,
            background: colour,
            ...(period && { animationDuration: period, animationDelay: bar.delay }),
          }}
        />
      ))}
    </div>
  );
}

/**
 * The capsule alone, hanging from the top centre of the 460×120 notch window. CSS transitions only. `notch` is the
 * camera notch it has to leave free: calm, it shows in two ears beside it; slouching, in a row below it.
 */
export function Notch({
  snapshot,
  now,
  notch = null,
}: {
  snapshot: Snapshot;
  now: number;
  notch?: { width: number; height: number } | null;
}) {
  const { mode, level, levelSince } = snapshot;
  const monitoring = mode === 'monitoring';
  const { w, h, colour, period } = LOOK[monitoring ? level : 'idle'];
  const slouching = monitoring && level !== 'good';
  const elapsed = clock(Math.floor((now - levelSince) / 1000));
  const eared = notch !== null && !slouching;
  const size = notch === null ? { width: w, height: h } : eared
    ? { width: notch.width + 2 * EAR, height: notch.height }
    : { width: w, height: notch.height + h };

  const row = (
    <>
      <Bars colour={colour} period={period} />
      <span className="text-[12px] font-medium whitespace-nowrap">
        {monitoring ? (
          <>
            {statusText(level)} · <span className="font-num tabular-nums">{elapsed}</span>
          </>
        ) : (
          pillText(mode)
        )}
      </span>
    </>
  );

  return (
    <div className="flex h-[120px] w-[460px] items-start justify-center font-ui leading-[1.35] text-[#E6EAF0]">
      <div
        className={`flex overflow-hidden rounded-b-[18px] bg-black ${
          notch === null
            ? 'items-center justify-center gap-3'
            : eared
              ? 'items-center justify-between'
              : 'flex-col justify-end'
        }`}
        style={{
          ...size,
          boxShadow: slouching ? `0 6px 28px ${colour}66` : '0 0 0 transparent',
          transition: 'width .55s cubic-bezier(.3,1.3,.4,1), height .55s cubic-bezier(.3,1.3,.4,1), box-shadow .6s',
        }}
      >
        {notch === null ? (
          row
        ) : eared ? (
          <>
            <div data-ear="left" className="flex shrink-0 justify-center" style={{ width: EAR }}>
              <Bars colour={colour} />
            </div>
            <div data-ear="right" className="flex shrink-0 justify-center text-[12px] font-medium" style={{ width: EAR }}>
              {monitoring && <span className="font-num tabular-nums">{elapsed}</span>}
            </div>
          </>
        ) : (
          <div className="flex shrink-0 items-center justify-center gap-3" style={{ height: h }}>
            {row}
          </div>
        )}
      </div>
    </div>
  );
}
