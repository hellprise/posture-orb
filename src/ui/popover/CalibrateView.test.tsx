import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS } from '../../contracts';
import { mockActions, mockState, type DeepPartial } from '../../dev/fixtures';
import { CalibrateView } from './CalibrateView';
import { CameraOff } from './CameraOff';
import type { PopoverState } from './model';

const render = (over?: DeepPartial<PopoverState>) =>
  renderToStaticMarkup(<CalibrateView state={mockState(over)} actions={mockActions} />);
const button = (html: string, text: string) =>
  [...html.matchAll(/<button[^>]*>.*?<\/button>/g)].map((m) => m[0]).find((b) => b.includes(`>${text}<`) || b.endsWith(`${text}</button>`));

describe('CalibrateView', () => {
  it.each([
    [{ phase: 'opening', secondsLeft: 3 }, 'Starting camera…'],
    [{ phase: 'capturing', secondsLeft: 2 }, 'Sit upright · 2'],
    [{ phase: 'saved', secondsLeft: 0 }, 'Neutral posture saved'],
    [{ phase: 'failed', secondsLeft: 0 }, 'Could not see your face. Try again.'],
  ] as const)('reports the phase of %j', (calibration, text) => {
    expect(render({ calibration })).toContain(text);
  });

  it('draws the preview box with the guide and the live badge', () => {
    const html = render();
    expect(html).toContain('aria-label="Webcam preview with a face guide"');
    expect(html).toContain('data-preview');
    expect(html).toContain('LIVE');
  });

  it.each([
    ['opening', true],
    ['capturing', true],
    ['saved', false],
    ['failed', false],
  ] as const)('disables Redo while %s: %s', (phase, disabled) => {
    expect(button(render({ calibration: { phase } }), 'Redo')?.includes('disabled=""')).toBe(disabled);
  });

  it('keeps Save & Back enabled while capturing', () => {
    expect(button(render({ calibration: { phase: 'capturing' } }), 'Save &amp; Back')).not.toContain('disabled=""');
  });

  it('lists the cameras, naming the unlabelled ones by position, and selects the stored one', () => {
    const html = render({
      cameras: [
        { deviceId: 'a', label: '' },
        { deviceId: 'b', label: 'Logitech Brio' },
        { deviceId: 'c', label: '' },
      ],
      snapshot: { settings: { ...DEFAULT_SETTINGS, cameraId: 'b' } },
    });
    expect(html).toContain('Camera source');
    expect(html).toContain('>Camera 1</option>');
    expect(html).toContain('<option value="b" selected="">Logitech Brio</option>');
    expect(html).toContain('>Camera 3</option>');
  });

  it('disables the camera select when there is no camera to choose', () => {
    const html = render({ cameras: [] });
    expect(html).toMatch(/<select[^>]*disabled=""/);
    expect(html).toContain('>No camera found</option>');
    expect(render()).not.toMatch(/<select[^>]*disabled=""/);
  });

  it('keeps the LIVE label readable over the video', () => {
    expect(render()).toMatch(/<span class="[^"]*rounded-full[^"]*bg-\[rgba\(9,11,15,\.6\)\][^"]*">(<span[^>]*><\/span>)LIVE/);
  });

  it('marks the current sensitivity', () => {
    const html = render({ snapshot: { settings: { ...DEFAULT_SETTINGS, sensitivity: 'strict' } } });
    expect(button(html, 'Strict')).toContain('aria-pressed="true"');
    expect(button(html, 'Balanced')).toContain('aria-pressed="false"');
    expect(button(html, 'Gentle')).toContain('aria-pressed="false"');
  });

  it.each([false, true])('has a Launch at Login switch (%s)', (launchAtLogin) => {
    const html = render({ launchAtLogin });
    const sw = html.match(/<button[^>]*role="switch"[^>]*>.*?<\/button>/)?.[0];
    expect(sw).toContain('Launch at Login');
    expect(sw).toContain(`aria-checked="${launchAtLogin}"`);
  });

  it('shows the camera-off block instead of the preview without a camera', () => {
    const html = render({ snapshot: { mode: 'no-camera' } });
    expect(html).toContain('Open camera settings');
    expect(html).not.toContain('data-preview');
    expect(html).not.toContain('LIVE');
    expect(html).toContain('Camera source');
    expect(html).toContain('Save &amp; Back');
  });
});

describe('CameraOff', () => {
  /** The first element of the tree with a click handler; CameraOff has no hooks, so it can be called directly. */
  function clickable(node: ReactNode): ReactElement<{ onClick(): void }> | undefined {
    if (Array.isArray(node)) return node.map(clickable).find(Boolean);
    if (!isValidElement<{ onClick?(): void; children?: ReactNode }>(node)) return undefined;
    if (node.props.onClick) return node as ReactElement<{ onClick(): void }>;
    return clickable(node.props.children);
  }

  it.each([false, true])('opens the camera settings (compact: %s)', (compact) => {
    const openCameraSettings = vi.fn();
    clickable(CameraOff({ compact, actions: { ...mockActions, openCameraSettings } }))?.props.onClick();
    expect(openCameraSettings).toHaveBeenCalledOnce();
  });
});
