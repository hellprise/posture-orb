import type { Level, Mode } from '../../engine/core/types';
import { pillText } from './labels';

const DOT: Record<Level, string> = { good: 'bg-good', mild: 'bg-mild', severe: 'bg-severe' };

export function Header({ mode, level }: { mode: Mode; level: Level }) {
  return (
    <header className="flex shrink-0 items-center justify-between border-b border-raised bg-panel-header px-4 py-3">
      <h1 className="text-[15px] font-semibold text-muted">PostureOrb</h1>
      <span className="flex h-7 items-center gap-2 rounded-full border border-line-strong bg-raised px-3 text-[12px]">
        <span
          aria-hidden="true"
          className={`size-[7px] rounded-full transition-colors duration-[600ms] ${mode === 'monitoring' ? DOT[level] : 'bg-idle'}`}
        />
        {pillText(mode)}
      </span>
    </header>
  );
}
