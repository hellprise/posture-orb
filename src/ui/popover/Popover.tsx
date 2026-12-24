import { useLayoutEffect, useRef, useState } from 'react';
import { CalibrateView } from './CalibrateView';
import { Footer } from './Footer';
import { Header } from './Header';
import { MainView } from './MainView';
import type { PopoverActions, PopoverState } from './model';
import { StretchView } from './StretchView';

/**
 * Fills its window: fixed width, transparent around the rounded corners. Height follows the content up to the viewport;
 * beyond that the body scrolls between the header and the footer.
 * `onHeight` hears the height that would need no scrolling: measured from the content, never from the box, which
 * follows the window.
 */
export function Popover({
  state,
  actions,
  onHeight,
}: {
  state: PopoverState;
  actions: PopoverActions;
  onHeight?(height: number): void;
}) {
  // Held here so that it survives leaving the Main view.
  const [expanded, setExpanded] = useState(true);
  const top = useRef<HTMLDivElement>(null);
  const main = useRef<HTMLElement>(null);

  const measure = () => {
    if (!onHeight || !top.current || !main.current) return;
    const footer = main.current.nextElementSibling as HTMLElement;
    // 2 px: the border.
    onHeight(top.current.offsetHeight + main.current.scrollHeight + footer.offsetHeight + 2);
  };

  // After every render: a hidden window may not paint, and then no observer is called.
  useLayoutEffect(measure);
  // For what changes without a render, such as a font that arrives late.
  useLayoutEffect(() => {
    if (!onHeight || !top.current || !main.current?.firstElementChild) return;
    const observer = new ResizeObserver(measure);
    observer.observe(top.current);
    observer.observe(main.current.firstElementChild);
    return () => observer.disconnect();
  }, [state.view, onHeight]);

  return (
    <div className="popover flex max-h-dvh w-[380px] flex-col overflow-hidden rounded-[14px] border border-raised bg-panel font-ui text-[13px] leading-[1.35] text-fg">
      <div ref={top} className="shrink-0">
        <Header mode={state.snapshot.mode} level={state.snapshot.level} />
        {state.readout !== null && <div className="truncate px-4 py-1 font-num text-[10px] text-muted">{state.readout}</div>}
      </div>
      {/* Keyed by view, so that each view starts scrolled to the top. */}
      <main ref={main} key={state.view} className="min-h-0 overflow-y-auto px-4 pt-3.5 pb-4 [scrollbar-color:var(--color-line-strong)_transparent] [scrollbar-width:thin]">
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
