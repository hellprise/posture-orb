import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../contracts';
import { mockState } from '../../dev/fixtures';
import type { Level, Mode } from '../../engine/core/types';
import { EdgeVignette } from './EdgeVignette';

const render = (mode: Mode, level: Level) =>
  renderToStaticMarkup(
    <EdgeVignette
      snapshot={mockState({ snapshot: { mode, level, settings: { ...DEFAULT_SETTINGS, blurMild: '#0096FF', blurSevere: '#EC4899' } } }).snapshot}
    />,
  );

/** The two layers as `{ tint, hole, opacity }`, mild first. */
const layers = (mode: Mode, level: Level) =>
  [...render(mode, level).matchAll(/style="([^"]*radial-gradient[^"]*)"/g)].map(([, style]) => ({
    hole: style.match(/transparent (\d+%)/)?.[1],
    tint: style.match(/(#[0-9A-F]{6})59 100%/)?.[1],
    shadow: style.match(/inset 0 0 180px 40px (#[0-9A-F]{6})59/)?.[1],
    opacity: Number(style.match(/opacity:([\d.]+)/)?.[1]),
  }));

const MILD = { hole: '55%', tint: '#0096FF', shadow: '#0096FF' };
const SEVERE = { hole: '30%', tint: '#EC4899', shadow: '#EC4899' };

describe('EdgeVignette', () => {
  it.each([
    ['good', 0, 0],
    ['mild', 0.7, 0],
    ['severe', 0, 1],
  ] as const)('keeps each tint on its own layer and only fades it at %s', (level, mild, severe) => {
    expect(layers('monitoring', level)).toEqual([
      { ...MILD, opacity: mild },
      { ...SEVERE, opacity: severe },
    ]);
  });

  it.each(['paused', 'away', 'call', 'calibrating', 'stretching', 'no-camera', 'needs-calibration'] as const)(
    'is invisible in mode %s',
    (mode) => {
      expect(layers(mode, 'severe')).toEqual([
        { ...MILD, opacity: 0 },
        { ...SEVERE, opacity: 0 },
      ]);
    },
  );

  it('lets the cursor through and blurs nothing', () => {
    const html = render('monitoring', 'severe');
    expect(html).toContain('pointer-events-none');
    expect(html.match(/transition:opacity \.9s, box-shadow \.6s/g)).toHaveLength(2);
    expect(html).not.toContain('backdrop');
  });
});
