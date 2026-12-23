import { isValidElement, type ReactElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, type OrbCorner } from '../../contracts';
import { mockState } from '../../dev/fixtures';
import type { Mode } from '../../engine/core/types';
import { Orb, OrbControls } from './Orb';

const render = ({ corner = 'tl', mode = 'monitoring', hovered = false }: { corner?: OrbCorner; mode?: Mode; hovered?: boolean } = {}) =>
  renderToStaticMarkup(
    <Orb
      snapshot={mockState({ snapshot: { mode, settings: { ...DEFAULT_SETTINGS, orbCorner: corner } } }).snapshot}
      hovered={hovered}
      onCommand={() => {}}
    />,
  );

describe('Orb', () => {
  it.each([
    ['tl', 'left:0', 'left:136px'],
    ['bc', 'left:0', 'left:136px'],
    ['tr', 'left:100px', 'left:72px'],
    ['br', 'left:100px', 'left:72px'],
  ] as const)('places the canvas and the strip for %s', (corner, canvas, strip) => {
    const html = render({ corner });
    expect(html).toMatch(/<div class="relative h-\[200px\] w-\[300px\]/);
    expect(html).toMatch(new RegExp(`<canvas[^>]*style="${canvas};top:0;width:200px;height:200px"`));
    expect(html).toContain(`style="${strip};top:82px;width:92px;height:36px"`);
    expect(html).toContain('aria-label="Posture orb"');
  });

  it('hides the controls, and takes them out of the tab order, until hovered', () => {
    const hidden = render();
    expect(hidden).toContain('invisible opacity-0');
    expect(hidden.match(/tabindex="-1"/g)).toHaveLength(2);
    expect(hidden).not.toContain(':hover');
    const shown = render({ hovered: true });
    expect(shown).not.toContain('invisible');
    expect(shown).toContain('opacity-100');
    expect(shown).not.toContain('tabindex');
  });

  it('labels the first button after the mode', () => {
    expect(render()).toContain('aria-label="Pause monitoring"');
    expect(render({ mode: 'paused' })).toContain('aria-label="Resume monitoring"');
    expect(render({ mode: 'paused' })).not.toContain('Pause monitoring');
    expect(render()).toContain('aria-label="Recalibrate"');
  });
});

describe('OrbControls', () => {
  const clicks = (node: ReactNode): (() => void)[] => {
    if (Array.isArray(node)) return node.flatMap(clicks);
    if (!isValidElement(node)) return [];
    const { onClick, children } = (node as ReactElement<{ onClick?(): void; children?: ReactNode }>).props;
    return onClick ? [onClick] : clicks(children);
  };

  it('sends togglePause and openCalibrate', () => {
    const onCommand = vi.fn();
    const buttons = clicks(OrbControls({ paused: false, hovered: true, box: { x: 0, y: 0, w: 92, h: 36 }, onCommand }));
    buttons.forEach((click) => click());
    expect(onCommand.mock.calls).toEqual([[{ type: 'togglePause' }], [{ type: 'openCalibrate' }]]);
  });
});
