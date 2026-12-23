import { Button } from '../controls/Button';
import type { PopoverActions } from './model';

/** Shown while there is no usable camera. `compact` is the one-line version of the Main view. */
export function CameraOff({ actions, compact = false }: { actions: PopoverActions; compact?: boolean }) {
  return (
    <div
      className={`rounded-[10px] border border-raised bg-sunken ${
        compact
          ? 'flex items-center justify-between gap-2 py-2 pr-2 pl-3'
          : 'flex h-[176px] flex-col items-center justify-center gap-2 px-4 text-center'
      }`}
    >
      <span className="font-semibold">Camera is off</span>
      {!compact && <span className="text-[12px] text-muted">No camera was found, or access to it is blocked.</span>}
      <Button size="sm" onClick={() => actions.openCameraSettings()}>
        Open camera settings
      </Button>
    </div>
  );
}
