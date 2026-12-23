import type { ReactElement, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Settings } from '../../contracts';
import { mockActions, mockState, type DeepPartial } from '../../dev/fixtures';
import { Select } from '../controls/Select';
import { CalibrateView } from './CalibrateView';
import type { PopoverState } from './model';

const state = (settings: Partial<Settings> = {}, over: DeepPartial<PopoverState> = {}) =>
  mockState({ view: 'calibrate', ...over, snapshot: { settings } });
/** The text of the selected camera option. */
const shown = (s: PopoverState) =>
  renderToStaticMarkup(<CalibrateView state={s} actions={mockActions} />).match(/<option[^>]*selected=""[^>]*>([^<]*)/)?.[1];

type Props = { children?: ReactNode };
function find(node: ReactNode, type: unknown): ReactElement | null {
  if (Array.isArray(node)) return node.map((n) => find(n, type)).find(Boolean) ?? null;
  const el = node as ReactElement<Props> | null;
  if (typeof el !== 'object' || el === null) return null;
  return el.type === type ? el : find(el.props.children, type);
}

describe('Camera source', () => {
  it('shows the camera in use when none is chosen, and picking another is a change', () => {
    const s = state({}, { activeCamera: { deviceId: 'studio', label: 'Studio Display Camera' } });
    expect(shown(s)).toBe('Studio Display Camera');

    const patchSettings = vi.fn();
    const view = CalibrateView({ state: s, actions: { ...mockActions, patchSettings } });
    const select = find(view, Select) as ReactElement<{ value: string; onChange(v: string): void }>;
    expect(select.props.value).toBe('studio');
    select.props.onChange('facetime');
    expect(patchSettings).toHaveBeenCalledWith({ cameraId: 'facetime', cameraLabel: 'FaceTime HD Camera' });
  });

  it('prefers the camera in use to the chosen one, and finds it by label', () => {
    const activeCamera = { deviceId: 'rotated', label: 'Logitech Brio' };
    expect(shown(state({ cameraId: 'studio' }, { activeCamera }))).toBe('Logitech Brio');
  });

  it('shows the chosen camera while none is in use, also after its id changed', () => {
    expect(shown(state({ cameraId: 'brio' }))).toBe('Logitech Brio');
    expect(shown(state({ cameraId: 'rotated', cameraLabel: 'Logitech Brio' }))).toBe('Logitech Brio');
  });

  it('shows a placeholder rather than guessing', () => {
    expect(shown(state())).toBe('Select a camera');
    expect(shown(state({ cameraId: 'gone', cameraLabel: 'Gone' }))).toBe('Select a camera');
  });
});
