// The overlay windows (orb, blur, notch). Each mirrors the popover's snapshot and draws nothing unless its style is
// the chosen one. Rust shows and hides the windows themselves.
import { StrictMode, useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { useStore } from 'zustand';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { EVENTS, type Command, type NotificationStyle, type Snapshot } from '../contracts';
import type { Native } from '../native';
import { tauriBus, type Bus } from '../state/bus';
import { startMirror } from '../state/mirror';
import { EdgeVignette } from '../ui/blur/EdgeVignette';
import { Notch } from '../ui/notch/Notch';
import { Orb } from '../ui/orb/Orb';

type Mirror = ReturnType<typeof startMirror>['store'];
type NotchSize = Awaited<ReturnType<Native['notchInfo']>>;

/** The snapshot while `style` is the chosen one, else null. */
function useActive(mirror: Mirror, style: NotificationStyle): Snapshot | null {
  const snapshot = useStore(mirror, (s) => s.snapshot);
  return snapshot?.settings.style === style ? snapshot : null;
}

const listen = <T,>(bus: Bus, event: string, cb: (p: T) => void) =>
  bus.listen<T>(event, cb).catch((e: unknown) => console.warn(`could not listen to ${event}`, e));

function OrbWindow({ mirror, hover, bus }: { mirror: Mirror; hover: StoreApi<{ inside: boolean }>; bus: Bus }) {
  const snapshot = useActive(mirror, 'orb');
  const inside = useStore(hover, (s) => s.inside);
  if (!snapshot) return null;
  const send = (c: Command) => {
    bus.emit(EVENTS.command, c).catch((e: unknown) => console.warn('could not send the command', e));
  };
  return <Orb snapshot={snapshot} hovered={inside} onCommand={send} />;
}

function BlurWindow({ mirror }: { mirror: Mirror }) {
  const snapshot = useActive(mirror, 'blur');
  if (!snapshot) return null;
  return (
    <div className="fixed inset-0">
      <EdgeVignette snapshot={snapshot} />
    </div>
  );
}

/** Mounted only while the capsule is shown, so the clock runs only then. */
function Capsule({ snapshot, notch }: { snapshot: Snapshot; notch: NotchSize }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  return <Notch snapshot={snapshot} now={now} notch={notch} />;
}

/** `notch` is undefined until Rust has answered, so that nothing is first drawn behind the camera. */
function NotchWindow({ mirror, screen }: { mirror: Mirror; screen: StoreApi<{ notch?: NotchSize }> }) {
  const snapshot = useActive(mirror, 'notch');
  const notch = useStore(screen, (s) => s.notch);
  return snapshot && notch !== undefined ? <Capsule snapshot={snapshot} notch={notch} /> : null;
}

export async function startOverlay(label: string, native: Native): Promise<void> {
  const bus = tauriBus();
  const mirror = startMirror(bus).store;

  let content;
  if (label === 'orb') {
    const hover = createStore<{ inside: boolean }>(() => ({ inside: false }));
    await listen<{ inside: boolean }>(bus, EVENTS.orbHover, ({ inside }) => hover.setState({ inside }));
    content = <OrbWindow mirror={mirror} hover={hover} bus={bus} />;
  } else if (label === 'blur-overlay') {
    content = <BlurWindow mirror={mirror} />;
  } else if (label === 'notch') {
    const screen = createStore<{ notch?: NotchSize }>(() => ({}));
    let asked = 0;
    const measure = async () => {
      const mine = ++asked;
      const notch = await native.notchInfo();
      if (mine === asked) screen.setState({ notch });
    };
    await listen(bus, EVENTS.displayChanged, () => void measure());
    void measure();
    content = <NotchWindow mirror={mirror} screen={screen} />;
  } else {
    throw new Error(`unknown window "${label}"`);
  }

  ReactDOM.createRoot(document.getElementById('root') as HTMLElement).render(<StrictMode>{content}</StrictMode>);
}
