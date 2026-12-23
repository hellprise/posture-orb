import { STEP_SEC, STRETCH_STEPS } from '../../engine/core/stretch';
import { Button } from '../controls/Button';
import { HeadGlyph } from './HeadGlyph';
import type { PopoverActions, PopoverState, StretchUi } from './model';

/** Shown until the engine reports the first step. */
const NOT_STARTED: StretchUi = {
  index: 0,
  stepLeftSec: STEP_SEC,
  totalLeftSec: STEP_SEC * STRETCH_STEPS.length,
  reached: false,
  rollDeg: 0,
  tuck: 0,
};

/** Where the dashed outline asks the head to go, per step. */
const TARGETS = [
  { rollDeg: -22, tuck: 0 },
  { rollDeg: 22, tuck: 0 },
  { rollDeg: 0, tuck: 1 },
] as const;

/** `m:ss` */
function clock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export function StretchView({ state, actions }: { state: PopoverState; actions: PopoverActions }) {
  const { index, stepLeftSec, totalLeftSec, reached, rollDeg, tuck } = state.stretch ?? NOT_STARTED;
  const percent = Math.min(100, Math.max(0, ((STEP_SEC - stepLeftSec + 1) / STEP_SEC) * 100));

  return (
    <div className="flex animate-view flex-col gap-3.5 motion-reduce:animate-none">
      <div className="flex items-baseline justify-between">
        <h2 className="text-[13px] font-semibold">Guided Neck Stretch</h2>
        <span className="font-num text-accent tabular-nums">{clock(totalLeftSec)}</span>
      </div>

      <ol className="grid grid-cols-3 gap-[3px] rounded-lg bg-sunken p-[3px]">
        {STRETCH_STEPS.map((step, i) => (
          <li
            key={step.id}
            aria-current={i === index ? 'step' : undefined}
            className={`flex h-7 items-center justify-center rounded-[5px] text-[11.5px] font-medium whitespace-nowrap transition-colors duration-300 ${
              i === index ? 'bg-button text-fg' : 'text-muted'
            }`}
          >
            {i + 1} · {step.title}
          </li>
        ))}
      </ol>

      <div className="relative h-[156px] overflow-hidden rounded-[10px] border border-raised bg-sunken">
        <svg
          viewBox="0 14 346 156"
          role="img"
          aria-label="Target head position and your current position"
          className="absolute inset-0 size-full"
        >
          <path d="M113 146 Q173 122 233 146" fill="none" strokeWidth="2" strokeLinecap="round" className="stroke-line-strong" />
          <HeadGlyph
            {...TARGETS[index]}
            strokeWidth="1.5"
            strokeDasharray="4 5"
            className="stroke-muted transition-transform duration-500 ease-[ease]"
          />
          <HeadGlyph
            rollDeg={rollDeg}
            tuck={tuck}
            strokeWidth="2.5"
            strokeLinecap="round"
            className={`[transition:transform_100ms_linear,stroke_.3s] ${reached ? 'stroke-accent' : 'stroke-fg'}`}
          />
        </svg>
        <span
          className={`absolute inset-x-0 bottom-2 flex items-center justify-center gap-1.5 text-[12px] font-medium transition-colors duration-300 ${
            reached ? 'text-accent' : 'text-muted'
          }`}
        >
          <svg
            aria-hidden="true"
            width="12"
            height="12"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={`transition-opacity duration-300 ${reached ? 'opacity-100' : 'opacity-0'}`}
          >
            <path d="M5 12.5l4.5 4.5L19 7.5" />
          </svg>
          {reached ? 'Angle reached · hold' : 'Camera tracking · follow the outline'}
        </span>
      </div>

      <div className="flex flex-col gap-[7px]">
        <div className="flex items-baseline justify-between">
          <span className="font-semibold">
            Step <span className="font-num tabular-nums">{index + 1}</span> of 3 · {STRETCH_STEPS[index].title}
          </span>
          <span className="font-num text-[12px] text-muted tabular-nums">{clock(stepLeftSec)}</span>
        </div>
        <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-[3px] bg-raised">
          <div className="h-full rounded-[3px] bg-accent transition-[width] duration-1000 ease-linear" style={{ width: `${percent}%` }} />
        </div>
      </div>

      <Button size="lg" onClick={() => actions.openView('main')}>
        Stop
      </Button>
    </div>
  );
}
