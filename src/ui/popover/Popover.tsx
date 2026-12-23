import { useState } from 'react';
import { CalibrateView } from './CalibrateView';
import { Footer } from './Footer';
import { Header } from './Header';
import { MainView } from './MainView';
import type { PopoverActions, PopoverState } from './model';
import { StretchView } from './StretchView';

/**
 * Fills its window: fixed width, transparent around the rounded corners. Height follows the content up to the viewport;
 * beyond that the body scrolls between the header and the footer.
 */
export function Popover({ state, actions }: { state: PopoverState; actions: PopoverActions }) {
  // Held here so that it survives leaving the Main view.
  const [expanded, setExpanded] = useState(true);

  return (
    <div className="popover flex max-h-dvh w-[380px] flex-col overflow-hidden rounded-[14px] border border-raised bg-panel font-ui text-[13px] leading-[1.35] text-fg">
      <Header mode={state.snapshot.mode} level={state.snapshot.level} />
      {/* Keyed by view, so that each view starts scrolled to the top. */}
      <main key={state.view} className="min-h-0 overflow-y-auto px-4 pt-3.5 pb-4 [scrollbar-color:var(--color-line-strong)_transparent] [scrollbar-width:thin]">
        {state.view === 'main' && (
          <MainView state={state} actions={actions} expanded={expanded} onExpandedChange={setExpanded} />
        )}
        {state.view === 'calibrate' && <CalibrateView state={state} actions={actions} />}
        {state.view === 'stretch' && <StretchView state={state} actions={actions} />}
      </main>
      <Footer onQuit={actions.quit} />
    </div>
  );
}
