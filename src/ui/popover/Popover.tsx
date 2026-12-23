import { Footer } from './Footer';
import { Header } from './Header';
import { MainView } from './MainView';
import type { PopoverActions, PopoverState } from './model';

/** Fills its window: fixed width, height by content, transparent around the rounded corners. */
export function Popover({ state, actions }: { state: PopoverState; actions: PopoverActions }) {
  return (
    <div className="popover flex w-[380px] flex-col overflow-hidden rounded-[14px] border border-raised bg-panel font-ui text-[13px] leading-[1.35] text-fg">
      <Header mode={state.snapshot.mode} level={state.snapshot.level} />
      <main className="px-4 pt-3.5 pb-4">
        {state.view === 'main' && <MainView state={state} actions={actions} />}
        {/* Placeholders until the Calibrate and Stretch views exist. */}
        {state.view === 'calibrate' && <h2 className="font-semibold">Calibrate neutral posture</h2>}
        {state.view === 'stretch' && <h2 className="font-semibold">Guided Neck Stretch</h2>}
      </main>
      <Footer onQuit={actions.quit} />
    </div>
  );
}
