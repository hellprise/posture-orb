import { CHART_FROM_HOUR, CHART_TO_HOUR, formatHm } from '../../engine/core/stats';
import type { HourStat } from '../../contracts';

const HOURS = Array.from({ length: CHART_TO_HOUR - CHART_FROM_HOUR + 1 }, (_, i) => CHART_FROM_HOUR + i);
const AXIS = ['09', '12', '15', '18', '20'];

/** One hour fills the column. */
const barHeight = (sec: number) => `${Math.min(1, sec / 3600) * 100}%`;

export function UprightChart({ hours, uprightTodaySec }: { hours: HourStat[]; uprightTodaySec: number }) {
  return (
    <section className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between">
        <h2 className="text-[13px] font-semibold">Today's Upright Time</h2>
        <span className="font-num text-accent tabular-nums">{formatHm(uprightTodaySec)}</span>
      </div>
      <div aria-hidden="true" className="flex h-12 items-end gap-1.5">
        {HOURS.map((hour) => {
          const stat = hours.find((h) => h.hour === hour);
          return (
            <div key={hour} data-hour={hour} className="flex h-full flex-1 flex-col justify-end gap-0.5">
              <span className="rounded-[2px] bg-slouch" style={{ height: barHeight(stat?.slouchSec ?? 0) }} />
              <span className="rounded-[2px] bg-accent" style={{ height: barHeight(stat?.uprightSec ?? 0) }} />
            </div>
          );
        })}
      </div>
      <div className="flex justify-between font-num text-[11px] text-muted tabular-nums">
        {AXIS.map((h) => (
          <span key={h}>{h}</span>
        ))}
      </div>
    </section>
  );
}
