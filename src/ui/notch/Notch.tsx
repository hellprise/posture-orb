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

/** The capsule alone, hanging from the top centre of the 460×90 notch window. CSS transitions only. */
export function Notch({ snapshot, now }: { snapshot: Snapshot; now: number }) {
  const { mode, level, levelSince } = snapshot;
  const monitoring = mode === 'monitoring';
  const { w, h, colour, period } = LOOK[monitoring ? level : 'idle'];
  const slouching = monitoring && level !== 'good';
  const elapsedSec = Math.floor((now - levelSince) / 1000);

  return (
    <div className="flex h-[90px] w-[460px] items-start justify-center font-ui leading-[1.35] text-[#E6EAF0]">
      <div
        className="flex items-center justify-center gap-3 overflow-hidden rounded-b-[18px] bg-black"
        style={{
          width: w,
          height: h,
          boxShadow: slouching ? `0 6px 28px ${colour}66` : '0 0 0 transparent',
          transition: 'width .55s cubic-bezier(.3,1.3,.4,1), height .55s cubic-bezier(.3,1.3,.4,1), box-shadow .6s',
        }}
      >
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
        <span className="text-[12px] font-medium whitespace-nowrap">
          {monitoring ? (
            <>
              {statusText(level)} · <span className="font-num tabular-nums">{clock(elapsedSec)}</span>
            </>
          ) : (
            pillText(mode)
          )}
        </span>
      </div>
    </div>
  );
}
